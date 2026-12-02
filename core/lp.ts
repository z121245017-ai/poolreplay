import { finite, USDC, validateBars } from './types.ts';
import type { Pool } from './types.ts';
export interface LPParams { capital:number; feeBps:number; widthPct:number; protocolPct:number; mode:'full'|'range' }
export const lpDefaults:LPParams={capital:1000,feeBps:4,widthPct:25,protocolPct:0,mode:'full'};
export function il(r:number) {
  finite(r,'price ratio'); return 2*Math.sqrt(r)/(1+r)-1;
}
function inventory(price:number, lo:number, hi:number) {
  const s=Math.sqrt(Math.min(hi,Math.max(lo,price)));
  return {x:1/s-1/Math.sqrt(hi), y:s-Math.sqrt(lo)};
}
export function validateLP(p:LPParams) {
  finite(p.capital,'LP capital',0.01,1e9); finite(p.feeBps,'LP fee',0,1000);
  finite(p.widthPct,'range width',0.01,10000); finite(p.protocolPct,'protocol share',0,100);
  if (!['full','range'].includes(p.mode)) throw new Error('Unknown LP range mode');
}
export function lpCompare(pools:Pool[], p:LPParams, intervalSeconds=86400) {
  validateLP(p);
  if (!Number.isSafeInteger(intervalSeconds) || intervalSeconds<=0) throw new Error('Invalid LP interval');
  if (!pools.length) return [];
  if (pools.some(x=>x.base!==pools[0].base || x.quote!==USDC)) throw new Error('Match base mint and USDC quote mint');
  for (const pool of pools) validateBars(pool.candles);
  const stamps=pools.map(pool=>new Set(pool.candles.map(b=>b[0])));
  const common=pools[0].candles.map(b=>b[0]).filter(t=>stamps.every(set=>set.has(t)));
  if (common.length<2) throw new Error('Two common observed endpoints required');
  const start=common.find(t=>pools.every(pool=>pool.candles.find(b=>b[0]===t)![1]>0)), end=common.at(-1)!;
  if (start===undefined || start===end) throw new Error('Two common endpoints with a positive entry price required');
  return pools.map(pool=>{
    const bars=pool.candles.filter(b=>b[0]>=start && b[0]<=end);
    const entry=bars[0][1], exit=bars.at(-1)![4];
    finite(entry,'opening LP price',Number.MIN_VALUE); finite(pool.reserveUsd,'TVL',Number.MIN_VALUE);
    const r=finite(exit/entry,'relative LP price'), width=1+p.widthPct/100, lower=entry/width, upper=entry*width;
    let hodl=p.capital*(1+r)/2, inventoryValue=p.capital*Math.sqrt(r), concentration=1;
    if (p.mode==='range') {
      const atStart=inventory(entry,lower,upper), atEnd=inventory(exit,lower,upper);
      const liq=p.capital/(atStart.x*entry+atStart.y);
      inventoryValue=liq*(atEnd.x*exit+atEnd.y); hodl=liq*(atStart.x*exit+atStart.y);
      concentration=1/(1-1/Math.sqrt(width));
    }
    const effective=p.capital*concentration, share=effective/(pool.reserveUsd+effective);
    const rate=p.feeBps/10000*(1-p.protocolPct/100)*share;
    const calendarBars=(end-start)/intervalSeconds+1;
    if (!Number.isSafeInteger(calendarBars) || bars.some(b=>(b[0]-start)%intervalSeconds)) throw new Error('LP calendar mismatch');
    const missingBars=calendarBars-bars.length;
    let volume=0, eligibleVolume=0, outside=0, whollyOutside=0, crossing=0, volumeInside=0, volumePossible=0;
    for (const [, ,high,low,close,v] of bars) {
      volume+=v;
      if (p.mode==='full' || (low>=lower && high<=upper)) {volumeInside+=v;volumePossible+=v;}
      else if (high<lower || low>upper) whollyOutside++;
      else {crossing++; volumePossible+=v;}
      if (p.mode==='full' || (close>=lower && close<=upper)) eligibleVolume+=v;
      else outside++;
    }
    const feeUsd=eligibleVolume*rate, loss=Math.max(0,hodl-inventoryValue), eligibleFraction=volume?eligibleVolume/volume:0;
    return {pool:pool.address,pair:pool.name,venue:pool.dex,start,end,endExclusive:end+intervalSeconds,bars:bars.length,volume,eligibleVolume,
      calendarBars,missingBars,crossingBars:crossing,whollyOutsideBars:whollyOutside,
      outsideTimeLower:whollyOutside/calendarBars,outsideTimeUpper:p.mode==='full'?0:(whollyOutside+crossing+missingBars)/calendarBars,
      feeLowerUsd:volumeInside*rate,feeUpperUsd:volumePossible*rate,
      reserveUsd:pool.reserveUsd,entry,exit,share,concentration,lower:p.mode==='range'?lower:null,upper:p.mode==='range'?upper:null,
      outsideFraction:outside/bars.length,feeUsd,divergenceUsd:inventoryValue-hodl,ilFraction:inventoryValue/hodl-1,
      eligibleBreakEvenVolume:loss===0?0:rate>0?loss/rate:null,
      breakEvenVolume:loss===0?0:rate*eligibleFraction>0?loss/(rate*eligibleFraction):null,
      hodlValue:hodl,inventoryValue,netVsHold:inventoryValue+feeUsd-hodl,netPnl:inventoryValue+feeUsd-p.capital};
  });
}

export function planPair(pools:Pool[],base:string,params:LPParams,intervalSeconds:number) {
  validateLP(params);
  const candidates=pools.filter(p=>p.base===base && p.quote===USDC);
  const issues:{pool:string;reason:string}[]=[];
  const eligible=candidates.filter(p=>{
    const reason=p.candles.length<2?'Fewer than two observed bars':p.reserveUsd<=0?'Captured TVL is zero':!p.candles.slice(0,-1).some(b=>b[1]>0)?'No positive opening price before the final observation':null;
    if (reason) issues.push({pool:p.address,reason});
    return !reason;
  });
  if (!candidates.length) issues.push({pool:'',reason:'No matching base and USDC pool in this dataset'});
  try {return {rows:lpCompare(eligible,params,intervalSeconds),issues};}
  catch(e) {
    const reason=e instanceof Error?e.message:'LP inputs unavailable';
    return {rows:[],issues:[...issues,...eligible.map(p=>({pool:p.address,reason}))]};
  }
}
