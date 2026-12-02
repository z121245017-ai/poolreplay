"""Acceptance oracle for the public CLI. Rebuild signals, inventory and LP values from prices."""
import argparse
from decimal import Decimal as D, getcontext
from itertools import product
import json
import math
from pathlib import Path
import statistics
import subprocess
import tempfile
from datetime import date, timezone, datetime

ROOT=Path(__file__).resolve().parents[1]
STEP=86400
ONE,ZERO=D(1),D(0)
getcontext().prec=45

def ensure(condition, message):
    if not condition:
        raise ValueError(message)

def epoch(day):
    return int(datetime.combine(date.fromisoformat(day), datetime.min.time(),tzinfo=timezone.utc).timestamp())

def decimal(v):
    return D(str(v))

def distressed(pool):
    maximum=ZERO
    for bar in pool["candles"]:
        close=bar[4]
        maximum=max(maximum,close)
        if maximum>0 and close<=maximum*D(".2"):
            return True
    return pool["reserveUsd"]<10000

def model_sleeve(pool, begin, end, strat, impact):
    bars=[b for b in pool["candles"] if begin<=b[0]<end]
    cash,base,basis=D(1000),ZERO,ZERO
    last_price,last_stamp=ZERO,None
    nav,ledger,closes=[],[],[]
    indices={b[0]:i for i,b in enumerate(bars)}
    order_budget=D(100)
    network=D("0.001125")
    def order(i,side,reason):
        nonlocal cash,base,basis
        t,opened,_,_,closed,_=bars[i]
        horizon=reason=="HORIZON_CLOSE"
        reference=closed if horizon else opened
        intended=(min(order_budget,cash)-network) if side=="BUY" else base*reference
        if (side=="BUY" and intended<=D("1e-9")) or (side=="SELL" and not base):
            return
        prior=bars[i-1]
        depth=prior[5]/2
        spent_fee,slip,amount=ZERO,ZERO,ZERO
        pnl=None
        if t-prior[0]>=8*STEP or not depth or intended>depth/20:
            status="UNEXECUTABLE_LIQUIDITY"
        elif reference==0 or intended==0:
            status="NO_POSITIVE_PRICE"
        else:
            candidate_fee=intended*D(".003")
            net=intended-candidate_fee
            output=depth-depth**2/(depth+net) if impact=="xyk" else net-net**2/depth
            if side=="SELL" and cash+output<network:
                status="DUST_BELOW_NETWORK_FEE"
            else:
                status="FILLED"
                spent_fee,slip=candidate_fee,net-output
                if side=="BUY":
                    amount=output/reference
                    base+=amount
                    basis+=intended+network
                    cash-=intended+network
                else:
                    amount=base
                    cash+=output-network
                    pnl=output-network-basis
                    base,basis=ZERO,ZERO
        ledger.append(dict(pool=pool["address"],side=side,reason=reason,status=status,barTime=t,time=t+(STEP if horizon else 0),
            signalTime=None if horizon else prior[0]+STEP,signalBarTime=None if horizon else prior[0],units=amount,
            dexFeeUsd=spent_fee,slipUsd=slip,pnlUsd=pnl))
    for t in range(begin,end,STEP):
        if t in indices:
            i=indices[t]
            if closes:
                last=closes[-1]
                if base and last*base<=basis*D(".75"):
                    order(i,"SELL","STOP_CLOSE")
                elif strat=="dca" and (len(closes)-1)%7==0:
                    order(i,"BUY","DCA_EVERY_7")
                elif strat!="dca" and len(closes)>=6:
                    preceding=closes[-6:-1]
                    mean=sum(preceding)/5
                    if strat=="momentum":
                        if not base and last>max(preceding):order(i,"BUY","FIVE_BAR_BREAKOUT")
                        elif base and last<mean:order(i,"SELL","BELOW_MEAN")
                    elif not base and last<mean*D(".95"):order(i,"BUY","FIVE_PCT_BELOW_MEAN")
                    elif base and last>=mean:order(i,"SELL","REVERT_TO_MEAN")
            last_stamp,last_price=t,bars[i][4]
            closes.append(last_price)
            if t+STEP==end and base:order(i,"SELL","HORIZON_CLOSE")
        mark=(last_price if last_stamp is not None and t-last_stamp<7*STEP else ZERO)
        nav.append(cash+base*mark)
    return dict(address=pool["address"],distress=distressed(pool),cash=cash,nav=nav,orders=ledger)

def cli(arguments):
    out=subprocess.run(["node","core/cli.ts",*arguments],cwd=ROOT,check=True,capture_output=True,text=True)
    return json.loads(out.stdout)

def check(receipt=None):
    ds=json.loads((ROOT/"data/solana_pools_snapshot_20261202.json").read_text(),parse_float=D)
    errors={}
    def compare(expected,actual,group,relative=False):
        if expected is None or actual is None:
            ensure(actual is None and expected is None,(group,expected,actual));return
        diff=abs(decimal(expected)-decimal(actual))
        measure=diff/max(ONE,abs(decimal(expected))) if relative else diff
        errors[group]=max(errors.get(group,ZERO),measure)
        ensure(measure<D("1e-8"),(group,expected,actual,measure))
    dates=[("2026-07-05","2026-12-01"),("2026-10-12","2026-10-16"),("2026-10-16","2026-10-17")]
    scenarios=[]
    with tempfile.TemporaryDirectory() as tmp:
        for (start,through),rule,impact in product(dates,["dca","momentum","reversion"],["xyk","linear"]):
            begin,end=epoch(start),epoch(through)+STEP
            args=["export","--from",start,"--through",through,"--params",json.dumps({"strategy":rule,"impactModel":impact}),"--out",tmp]
            cli(args)
            tables=json.loads((Path(tmp)/"statements.json").read_text())
            built=[model_sleeve(pool,begin,end,rule,impact) for pool in ds["pools"]]
            rates=[];counts={}
            for summary in tables["summary"]:
                side=summary["cohort"]
                included=[s for s in built if side=="all" or not s["distress"]]
                cash=sum(s["cash"] for s in included)
                points=[sum(p) for p in zip(*(s["nav"] for s in included))]
                ev=sorted((o for s in included for o in s["orders"]),key=lambda x:(x["time"],x["pool"]))
                actual=[o for o in tables["orders"] if o["cohort"]==side]
                ensure(len(actual)==len(ev),(args,side,"order count"))
                for e,a in zip(ev,actual):
                    for k in ("pool","side","reason","status","time","barTime","signalTime","signalBarTime"):
                        ensure(e[k]==a[k],(side,k,e[k],a[k]))
                    for k in ("units","dexFeeUsd","slipUsd","pnlUsd"):compare(e[k],a[k],"orderValues")
                capital=D(1000)*len(included)
                real_points=[o for o in tables["equity"] if o["cohort"]==side]
                ensure(len(points)==len(real_points),"calendar length")
                peak=capital;dd=ZERO;last=capital;period_returns=[]
                for j,(value,actual_point) in enumerate(zip(points,real_points)):
                    ensure(actual_point["time"]==begin+(j+1)*STEP,"NAV timestamp")
                    compare(value,actual_point["equity"],"equityUsd")
                    peak=max(peak,value);dd=max(dd,(peak-value)/peak)
                    period_returns.append(float((value-last)/last));last=value
                rate=(points[-1]-capital)/capital
                exits=[o["pnlUsd"] for o in ev if o["pnlUsd"] is not None]
                filled=sum(o["status"]=="FILLED" for o in ev)
                sd=statistics.stdev(period_returns)
                metrics={"endingCash":cash,"markedInventoryUsd":points[-1]-cash,"maxDrawdown":dd,"totalReturn":rate,
                    "baseFeeUsd":D("0.000375")*filled,"priorityFeeUsd":D("0.00075")*filled,
                    "dexFeeUsd":sum(o["dexFeeUsd"] for o in ev),"slipUsd":sum(o["slipUsd"] for o in ev),
                    "winRate":D(sum(p>0 for p in exits))/len(exits) if exits else None,
                    "sharpe":statistics.mean(period_returns)*math.sqrt(365)/sd if sd>1e-15 else None,
                    "calmar":math.expm1(math.log1p(float(rate))*365/len(points))/float(dd) if dd>D("1e-15") else None}
                for k,v in metrics.items():compare(v,summary[k],"cohortMetrics",True)
                ensure(summary["blocked"]==len(ev)-filled and summary["exits"]==len(exits),"order dispositions")
                rates.append(rate);counts[side]=len(ev)
            compare(100*(rates[1]-rates[0]),tables["comparison"][0]["gapPP"],"gapPP")
            scenarios.append(dict(fromDay=start,through=through,strategy=rule,impact=impact,intents=counts))
    lp_count=0
    for mint, mode in product([ds["pools"][0]["base"],next(p["base"] for p in ds["pools"] if p["name"].startswith("JUP"))],["full","range"]):
        actual=cli(["lp","--base",mint,"--lp",json.dumps({"mode":mode,"widthPct":20,"protocolPct":12,"feeBps":11})])
        pools=[p for p in ds["pools"] if p["base"]==mint and p["quote"]==ds["pools"][0]["quote"]]
        common=sorted(set.intersection(*[{b[0] for b in p["candles"]} for p in pools]))
        ensure(len(actual["lp"])==len(pools),"venue count")
        for pool,row in zip(pools,actual["lp"]):
            ensure(row["pool"]==pool["address"],"LP identity")
            bars=[b for b in pool["candles"] if common[0]<=b[0]<=common[-1]]
            opened=bars[0][1];ratio=bars[-1][4]/opened;capital=D(1000);w=D("1.2");root=w.sqrt()
            value=capital*ratio.sqrt(); multiplier=ONE
            lower,upper=opened/w,opened*w
            if mode=="range":
                divisor=2*(1-1/root)
                expression=(ratio*(root-1/root) if ratio<1/w else root-1/root if ratio>w else 2*ratio.sqrt()-(1+ratio)/root)
                value=capital*expression/divisor
                multiplier=1/(1-1/root)
            held=capital*(1+ratio)/2
            loss=max(ZERO,held-value)
            share=1/(1+pool["reserveUsd"]/(capital*multiplier));rate=D(".0011")*D(".88")*share
            total=sum(b[5] for b in bars)
            eligible=sum(b[5] for b in bars if mode=="full" or lower<=b[4]<=upper)
            certainly=sum(b[5] for b in bars if mode=="full" or (b[3]>=lower and b[2]<=upper))
            possible=sum(b[5] for b in bars if mode=="full" or (b[2]>=lower and b[3]<=upper))
            n=(common[-1]-common[0])//STEP+1
            certain_out=sum(mode=="range" and (b[2]<lower or b[3]>upper) for b in bars)
            certain_in=sum(mode=="full" or (b[3]>=lower and b[2]<=upper) for b in bars)
            values={"inventoryValue":value,"hodlValue":held,"ilFraction":value/held-1,"feeUsd":eligible*rate,
                "feeLowerUsd":certainly*rate,"feeUpperUsd":possible*rate,"netVsHold":value-held+eligible*rate,
                "breakEvenVolume":loss/(rate*eligible/total) if loss and eligible else ZERO if not loss else None,
                "outsideTimeLower":D(certain_out)/n,"outsideTimeUpper":D(n-certain_in)/n if mode=="range" else ZERO}
            for k,v in values.items():compare(v,row[k],"lpRelativeOrAbsolute",True)
            lp_count+=1
    result=dict(arithmetic="45-digit Decimal reconstruction from frozen price and volume; no imported engine or exported signals",
      replayScenarios=scenarios,lpVenueScenarios=lp_count,maxDiscrepancies={k:float(v) for k,v in errors.items()},
      metricTolerance="1e-8; order values, NAV and gap checked in absolute units; cohort and LP ratios use absolute or relative error",attribution="Data provided by CoinGecko",attributionUrl="https://www.coingecko.com/")
    if receipt:receipt.write_text(json.dumps(result,indent=2)+"\n")
    return result

if __name__=="__main__":
    parser=argparse.ArgumentParser();parser.add_argument("--receipt",type=Path)
    r=check(parser.parse_args().receipt)
    print(len(r["replayScenarios"]),"CLI scenarios;",r["lpVenueScenarios"],"LP venue scenarios;",r["maxDiscrepancies"])
