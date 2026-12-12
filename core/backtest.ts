import { baseLamports, checkParams, defaults, finite, risk, validateDataset } from './types.ts';
import type { Bar, Dataset, Params, Pool } from './types.ts';

type Side = 'BUY'|'SELL';
export interface Order {
  pool:string; pair:string; venue:string; side:Side; reason:string; status:string; signalTime:number|null;
  signalBarTime:number|null; barTime:number; timing:'open'|'close'; depthBarTime:number|null;
  missingDepthBars:number; liquidityWarning:string|null; time:number; barIndex:number; entryTime:number|null; entryBar:number|null; mid:number; execution:number|null;
  intendedUsd:number; units:number; dexFeeUsd:number; baseFeeUsd:number; priorityFeeUsd:number; slipUsd:number;
  slipBps:number|null; depthUsd:number; reserveUsePct:number|null; pnlUsd:number|null;
}
export interface Point { barTime:number; time:number; equity:number }
interface Sleeve {pool:Pool; orders:Order[]; curve:Point[]; unliquidatedUnits:number; endingCash:number; markedInventoryUsd:number; endMark:string}
function signal(bars:Bar[], i:number, holding:boolean, average:number, p:Params):[Side,string]|null {
  if (i===0) return null;
  const last=bars[i-1][4];
  if (holding && p.stopPct>0 && last<=average*(1-p.stopPct/100)) return ['SELL','STOP_CLOSE'];
  if (p.strategy==='dca') return (i-1)%7===0 ? ['BUY','DCA_EVERY_7'] : null;
  if (i<6) return null;
  const preceding=bars.slice(i-6,i-1).map(b=>b[4]);
  const sum=preceding.reduce((a,b)=>a+b,0);
  const mean=Number.isFinite(sum)?sum/5:preceding.reduce((a,b)=>a+b/5,0);
  if (p.strategy==='momentum') {
    if (!holding && last>Math.max(...preceding)) return ['BUY','FIVE_BAR_BREAKOUT'];
    if (holding && last<mean) return ['SELL','BELOW_MEAN'];
  } else {
    if (!holding && last<mean*0.95) return ['BUY','FIVE_PCT_BELOW_MEAN'];
    if (holding && last>=mean) return ['SELL','REVERT_TO_MEAN'];
  }
  return null;
}
// Both models measure impact on the fee-adjusted input relative to ONE side of the pool.
export function execution(side:Side, gross:number, mid:number, depth:number, bps:number, model:Params['impactModel']) {
  if (!['BUY','SELL'].includes(side) || !['xyk','linear'].includes(model) ||
      ![gross,mid,depth,bps].every(Number.isFinite) || Math.min(gross,mid,depth)<=0 || bps<0 || bps>=10000)
    throw new Error('Invalid fill inputs');
  const product=gross*bps;
  const fee=Number.isFinite(product)?product/10000:gross*(bps/10000);
  const net=gross-fee, fraction=net/depth;
  const retained=model==='xyk'?1/(1+fraction):1-fraction;
  if (retained<=0) throw new Error('Exhausted depth');
  // Subtracting nearly equal values loses the entire impact in very deep pools.
  // Keep the original evaluation order at ordinary sizes for statement reproducibility.
  const small=fraction<Math.sqrt(Number.EPSILON);
  const impact=model==='xyk'?fraction*retained:fraction;
  const slip=net*(small?impact:1-retained), proceeds=net*retained;
  const price=side==='BUY'?mid/retained:mid*retained;
  const units=(side==='BUY'?proceeds:gross)/mid;
  const slipBps=(small?(side==='BUY'?impact/retained:impact):Math.abs(price/mid-1))*10000;
  if (![fee,slip,price,units,proceeds,slipBps].every(Number.isFinite) || Math.min(units,price,proceeds)<=0)
    throw new Error('Fill outside numeric range');
  return {fee,slip,price,units,proceeds,slipBps};
}
function runSleeve(pool:Pool, ds:Dataset, p:Params):Sleeve {
  const bars=pool.candles, orders:Order[]=[], curve:Point[]=[];
  let cash=p.sleeveUsd, units=0, basis=0, markedInventoryUsd=0, entryTime:number|null=null, entryBar:number|null=null;
  let i=0, lastTime=-Infinity, lastPrice=0, endMark='cash';
  const baseFee=baseLamports*p.solUsd/1e9, priority=p.priorityLamports*p.solUsd/1e9, network=baseFee+priority;
  function act(side:Side, reason:string, bar:Bar, price:number) {
    // A cash reservation makes network costs part of the same fixed buy budget at all fee levels.
    const budget=Math.min(p.positionUsd,cash);
    if ((side==='BUY' && budget<=network+1e-9) || (side==='SELL' && units<=0)) return;
    const gross=side==='BUY'?budget-network:units*price;
    finite(gross,'order value');
    const previous=bars[i-1], depth=finite(previous?previous[5]*p.depthFactor:0,'modeled depth');
    const use=100*gross/depth;
    const usePct=Number.isFinite(use)?use:(gross/depth)*100;
    const threshold=depth*p.maxReservePct;
    const missingDepthBars=previous?(bar[0]-previous[0])/ds.intervalSeconds-1:0;
    const terminal=reason==='HORIZON_CLOSE', time=bar[0]+(terminal?ds.intervalSeconds:0);
    const row:Order={pool:pool.address,pair:pool.name,venue:pool.dex,side,reason,status:'FILLED',
      signalBarTime:terminal?null:previous[0],signalTime:terminal?null:previous[0]+ds.intervalSeconds,
      barTime:bar[0],time,timing:terminal?'close':'open',barIndex:i,entryTime,entryBar,
      depthBarTime:previous?.[0]??null,missingDepthBars,liquidityWarning:null,
      mid:price,execution:null,intendedUsd:gross,units:0,dexFeeUsd:0,baseFeeUsd:0,priorityFeeUsd:0,
      slipUsd:0,slipBps:null,depthUsd:depth,reserveUsePct:depth>0 && Number.isFinite(usePct)?usePct:null,pnlUsd:null};
    const zeroKnown=pool.reserveUsd===0 && pool.sources.length>0 && Date.parse(pool.sources[0].capturedUTC)/1000<=time;
    if (zeroKnown) row.liquidityWarning='KNOWN_ZERO_RESERVE';
    else if (missingDepthBars>=p.staleBars) row.liquidityWarning='STALE_DEPTH';
    else if (depth<=0) row.liquidityWarning='NO_OBSERVED_DEPTH';
    else if (gross>(Number.isFinite(threshold)?threshold/100:depth*(p.maxReservePct/100))) row.liquidityWarning='RESERVE_LIMIT';
    if (row.liquidityWarning) row.status='UNEXECUTABLE_LIQUIDITY';
    else if (price<=0 || gross<=0) row.status='NO_POSITIVE_PRICE';
    else {
      const f=execution(side,gross,price,depth,p.feeBps,p.impactModel);
      if (side==='SELL' && cash+f.proceeds<network) row.status='DUST_BELOW_NETWORK_FEE';
      else {
        Object.assign(row,{execution:f.price,units:f.units,dexFeeUsd:f.fee,baseFeeUsd:baseFee,priorityFeeUsd:priority,slipUsd:f.slip,slipBps:f.slipBps});
        if (side==='BUY') {
          if (units===0) {entryTime=bar[0]; entryBar=i;}
          row.entryTime=entryTime; row.entryBar=entryBar;
          units=finite(units+f.units,'position units'); basis+=budget; cash-=budget;
        } else {
          row.pnlUsd=f.proceeds-network-basis;
          cash+=f.proceeds-network; units=0; basis=0; entryTime=null; entryBar=null;
        }
      }
    }
    orders.push(row);
  }
  for (let t=ds.start;t<ds.endExclusive;t+=ds.intervalSeconds) {
    const bar=bars[i];
    if (bar && bar[0]===t) {
      const next=signal(bars,i,units>0,units?basis/units:0,p);
      if (next) act(next[0],next[1],bar,bar[1]);
      lastTime=t; lastPrice=bar[4];
      if (t===ds.endExclusive-ds.intervalSeconds && units>0) act('SELL','HORIZON_CLOSE',bar,bar[4]);
      i++;
    }
    const stale=(t-lastTime)/ds.intervalSeconds>=p.staleBars;
    endMark=units===0?'cash':stale?'stale / zero recovery':'open / last observed close';
    // Preserve residual inventory smaller than one ULP of the cash balance.
    markedInventoryUsd=units*(stale?0:lastPrice);
    curve.push({barTime:t,time:t+ds.intervalSeconds,equity:finite(cash+markedInventoryUsd,'marked equity')});
  }
  return {pool,orders,curve,unliquidatedUnits:units,endingCash:cash,markedInventoryUsd,endMark};
}
function summarize(sleeves:Sleeve[], p:Params, step:number) {
  if (!sleeves.length) return null;
  const capital=p.sleeveUsd*sleeves.length;
  const curve=sleeves[0].curve.map(({barTime,time},i)=>({barTime,time,equity:finite(sleeves.reduce((v,s)=>v+s.curve[i].equity,0),'cohort equity')}));
  let peak=capital, maxDrawdown=0;
  for (const v of curve) {peak=Math.max(peak,v.equity); maxDrawdown=Math.max(maxDrawdown,1-v.equity/peak);}
  equityIndex(peak,capital);
  const totalReturn=finite(curve.at(-1)!.equity/capital-1,'cohort return',-1);
  const orders=sleeves.flatMap(s=>s.orders).sort((a,b)=>a.time-b.time || (a.pool<b.pool?-1:a.pool>b.pool?1:0));
  const exits=orders.filter(r=>r.pnlUsd!==null);
  const periods=365*86400/step, years=curve.length/periods;
  const r=curve.map((v,i)=>{const previous=i?curve[i-1].equity:capital; return previous>0?v.equity/previous-1:null;});
  // Rescale exceptional paths before squaring. Undefined returns have no Sharpe.
  const scale=Math.max(...r.map(x=>Math.abs(x??0)));
  if (Number.isFinite(scale) && scale>1e150) {
    for (let i=0;i<r.length;i++) if (r[i]!==null) r[i]=r[i]!/scale;
  }
  const mean=r.reduce<number>((a,b)=>a+(b??0),0)/r.length;
  const sd=r.length>1?Math.sqrt(r.reduce<number>((v,x)=>v+((x??0)-mean)**2,0)/(r.length-1)):0;
  const ratio=sd>1e-15 && Number.isFinite(sd) && !r.includes(null)?mean/sd*Math.sqrt(periods):null;
  const growth=Math.expm1(Math.log1p(totalReturn)/years);
  const calmar=maxDrawdown>1e-15 && Number.isFinite(growth/maxDrawdown)?growth/maxDrawdown:null;
  const sum=(k:'dexFeeUsd'|'baseFeeUsd'|'priorityFeeUsd'|'slipUsd')=>finite(orders.reduce((n,o)=>n+o[k],0),k);
  return {poolCount:sleeves.length,capital,totalReturn,endingCash:sleeves.reduce((v,s)=>v+s.endingCash,0),
    markedInventoryUsd:sleeves.reduce((v,s)=>v+s.markedInventoryUsd,0),unliquidatedPools:sleeves.filter(s=>s.unliquidatedUnits>0).length,maxDrawdown,winRate:exits.length?exits.filter(o=>o.pnlUsd!>0).length/exits.length:null,
    sharpe:ratio,calmar, exits:exits.length,blocked:orders.filter(o=>o.status!=='FILLED').length,
    dexFeeUsd:sum('dexFeeUsd'),baseFeeUsd:sum('baseFeeUsd'),priorityFeeUsd:sum('priorityFeeUsd'),slipUsd:sum('slipUsd'),
    curve,orders,marks:sleeves.map(s=>({pool:s.pool.address,units:s.unliquidatedUnits,cash:s.endingCash,markedUsd:s.markedInventoryUsd,observedBars:s.pool.candles.length,mark:s.endMark}))};
}
export function equityIndex(equity:number,capital:number) {
  const scaled=100*equity;
  return finite(Number.isFinite(scaled)?scaled/capital:equity/capital*100,'equity index');
}

export function replay(ds:Dataset, params:Params=defaults) {
  checkParams(params); validateDataset(ds);
  const sleeves=ds.pools.map(p=>runSleeve(p,ds,params));
  const all=summarize(sleeves,params,ds.intervalSeconds)!;
  const survivors=summarize(sleeves.filter(s=>!risk(s.pool).distressed),params,ds.intervalSeconds);
  return {all,survivors,gapPP:survivors?finite(100*(survivors.totalReturn-all.totalReturn),'return gap',-Infinity):null};
}
export type Replay=ReturnType<typeof replay>;
