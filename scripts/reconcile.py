"""Independent default-run audit. Python stdlib only; no shared TypeScript arithmetic."""
if not __debug__:
    raise RuntimeError("Verification requires Python assertions enabled")
import argparse
import csv
import json
import math
import statistics
from pathlib import Path
from collections import defaultdict

def check(folder):
    root=Path(__file__).resolve().parents[1]
    ds=json.loads((root/"data/solana_pools_snapshot_20261202.json").read_bytes())
    sheets=json.loads((folder/"statements.json").read_bytes())
    allowed={"parameters","lpParameters","lpIssues","summary","orders","equity","candles","pools","sources","terminalMarks","lp","comparison"}
    assert set(sheets)==allowed,"Unexpected statement schema or table"
    source="https://www.coingecko.com/"
    rebuilt={name:[] for name in sheets}
    fields=0
    with (folder/"statements.csv").open(newline="") as fp:
        for row in csv.DictReader(fp):
            table,index,link=row.pop("table"),int(row.pop("row")),row.pop("source_link")
            assert link==source and index==len(rebuilt[table])
            obj={k:json.loads(v) for k,v in row.items() if v!=""}
            rebuilt[table].append(obj);fields+=len(obj)
    assert rebuilt==sheets
    for name,records in sheets.items():
        with (folder/(name+".csv")).open(newline="") as fp:
            flat=list(csv.DictReader(fp))
        assert len(flat)==len(records)
        for expected,row in zip(records,flat):
            assert set(expected)<=set(row) and all(row[k]=="" for k in row.keys()-expected.keys())
            for k,value in expected.items():
                text=row[k]
                if value is None: assert text==""
                elif isinstance(value,bool): assert text==str(value).lower()
                elif isinstance(value,(int,float)): assert float(text)==value
                else: assert text==value or (text=="'"+value and value[0] in "=+@-\t\r")
    p=sheets["parameters"][0];step=ds["intervalSeconds"]; capital=p["sleeveUsd"]
    max_delta=0
    def close(actual,expected,tol=1e-8):
        nonlocal max_delta
        delta=abs(actual-expected);max_delta=max(max_delta,delta)
        assert delta<tol,(actual,expected,delta)
    pools={s["address"]:s for s in ds["pools"]}
    distressed=set()
    for addr,pool in pools.items():
        closes=[b[4] for b in pool["candles"]]
        dd=max(1-price/max(closes[:i+1]) for i,price in enumerate(closes))
        if pool["reserveUsd"]<10000 or dd>=.8:distressed.add(addr)
    curves={};counts={}
    for side in ["all","survivors"]:
        addresses=[a for a in pools if side=="all" or a not in distressed]
        cash={a:capital for a in addresses};units=dict.fromkeys(addresses,0.0)
        events=defaultdict(list);last={};nav=[];wins=[]; blocked=0;fees=[0,0,0,0]
        bars={a:{v[0]:(i,v) for i,v in enumerate(pools[a]["candles"])} for a in addresses}
        for order in sheets["orders"]:
            if order["cohort"]==side:
                assert order["pool"] in addresses
                events[order["barTime"]].append(order)
        basis=dict.fromkeys(addresses,0.0)
        for t in range(ds["start"],ds["endExclusive"],step):
            for o in events[t]:
                addr=o["pool"];i,bar=bars[addr][t];expected_mid=bar[4] if o["reason"]=="HORIZON_CLOSE" else bar[1]
                close(o["mid"],expected_mid);close(o["depthUsd"],pools[addr]["candles"][i-1][5]*p["depthFactor"])
                terminal=o["reason"]=="HORIZON_CLOSE"
                assert o["time"]==t+(step if terminal else 0)
                assert o["signalBarTime"]==(None if terminal else pools[addr]["candles"][i-1][0])
                assert o["signalTime"]==(None if terminal else pools[addr]["candles"][i-1][0]+step)
                if o["status"]!="FILLED":
                    blocked+=1
                    assert o["units"]==o["dexFeeUsd"]==o["baseFeeUsd"]==o["priorityFeeUsd"]==o["slipUsd"]==0
                    assert o["execution"] is None
                    continue
                gross=o["intendedUsd"];fee=gross*p["feeBps"]/10000;net=gross-fee;depth=o["depthUsd"]
                # XYK swap output from independent reserve subtraction, in USD-equivalent units.
                out=depth*(net/(depth+net))
                base=p["baseLamports"]*p["solUsd"]/1e9;priority=p["priorityLamports"]*p["solUsd"]/1e9
                close(o["slipUsd"],net-out);close(o["dexFeeUsd"],fee);close(o["baseFeeUsd"],base);close(o["priorityFeeUsd"],priority)
                for j,v in enumerate([fee,base,priority,net-out]):fees[j]+=v
                if o["side"]=="BUY":
                    close(o["units"],out/expected_mid);cash[addr]-=gross+base+priority
                    basis[addr]+=gross+base+priority;units[addr]+=out/expected_mid
                else:
                    close(o["units"],units[addr]);net_sale=out-base-priority
                    close(o["pnlUsd"],net_sale-basis[addr]);wins.append(net_sale>basis[addr]);basis[addr]=0
                    cash[addr]+=net_sale;units[addr]=0
            for a in addresses:
                if t in bars[a]:last[a]=(t,bars[a][t][1][4])
            nav.append(sum(cash[a]+units[a]*(last[a][1] if a in last and (t-last[a][0])/step<p["staleBars"] else 0) for a in addresses))
        expected=[r["equity"] for r in sheets["equity"] if r["cohort"]==side]
        assert len(nav)==len(expected)
        eq=[v for v in sheets["equity"] if v["cohort"]==side]
        assert all(v["time"]==ds["start"]+(i+1)*step and v["barTime"]==v["time"]-step for i,v in enumerate(eq))
        for n,e in zip(nav,expected):close(n,e)
        start=capital*len(addresses);ret=nav[-1]/start-1;running=start;dd=0
        for n in nav: running=max(running,n);dd=max(dd,1-n/running)
        deltas=[a/b-1 for a,b in zip(nav,[start]+nav[:-1])]
        metric=next(r for r in sheets["summary"] if r["cohort"]==side)
        close(metric["endingCash"],sum(cash.values()));close(metric["markedInventoryUsd"],nav[-1]-sum(cash.values()))
        close(metric["totalReturn"],ret);close(metric["maxDrawdown"],dd);close(metric["winRate"],sum(wins)/len(wins))
        close(metric["sharpe"],statistics.mean(deltas)/statistics.stdev(deltas)*math.sqrt(365*86400/step))
        close(metric["calmar"],((1+ret)**(365*86400/(step*len(nav)))-1)/dd)
        for key,val in zip(["dexFeeUsd","baseFeeUsd","priorityFeeUsd","slipUsd"],fees):close(metric[key],val)
        assert metric["blocked"]==blocked;curves[side]=ret;counts[side]=dict(bars=len(nav),blocked=blocked,closedCycles=len(wins))
    close(sheets["comparison"][0]["gapPP"],100*(curves["survivors"]-curves["all"]))
    lp=sheets["lpParameters"][0]
    for row in sheets["lp"]:
        b=pools[row["pool"]]["candles"];ratio=b[-1][4]/b[0][1];held=lp["capital"]*(1+ratio)/2
        inventory=2*math.sqrt(lp["capital"]/2*(lp["capital"]/2*ratio))
        share=lp["capital"]/(lp["capital"]+pools[row["pool"]]["reserveUsd"])
        fee=sum(v[5] for v in b)*lp["feeBps"]*share/10000
        close(row["feeUsd"],fee);close(row["divergenceUsd"],inventory-held);close(row["netVsHold"],inventory+fee-held)
    return dict(engine="Independent Python standard library; matched CSV and fills against original observations",
        rows={k:len(v) for k,v in sheets.items()},typedFields=fields,rawCandles=len(sheets["candles"]),cohorts=counts,
        maxAbsoluteNumericDelta=max_delta,gapPP=sheets["comparison"][0]["gapPP"],attribution="Data provided by CoinGecko",attributionUrl=source)
if __name__=="__main__":
    arg=argparse.ArgumentParser();arg.add_argument("folder",type=Path);arg.add_argument("--receipt",type=Path)
    args=arg.parse_args();receipt=check(args.folder);content=json.dumps(receipt,indent=2)+"\n"
    if args.receipt:args.receipt.write_text(content)
    print(content)
