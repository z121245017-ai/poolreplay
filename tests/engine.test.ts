import { describe,it,expect } from 'vitest';
import { replay,execution } from '../core/backtest.ts';
import { checkParams,defaults,risk,USDC,SOL } from '../core/types.ts';
import type { Bar,Dataset,Pool } from '../core/types.ts';
import { il,lpCompare,lpDefaults } from '../core/lp.ts';
// Deliberately synthetic mathematical counterexamples, never a production data source.
const T=1704067200, D=86400;
function pool(prices:number[],address='control',reserveUsd=100000):Pool {
  return {address,name:'unit fixture',dex:'fixture',base:SOL,quote:USDC,reserveUsd,createdUTC:'2023-01-01T00:00:00Z',
    sources:[{url:'fixture',sha256:'test',capturedUTC:'2023-01-01T00:00:00Z'}],candles:prices.map((p,i)=>[T+i*D,p,p,p,p,1e6])};
}
function ds(...p:Pool[]):Dataset {return {source:'frozen',title:'mathematical test only',start:T,endExclusive:T+(Math.max(...p.map(x=>x.candles.length),2))*D,intervalSeconds:D,capturedUTC:'2024-02-01T00:00:00Z',pools:p};}
const neutral={...defaults,feeBps:0,priorityLamports:0,stopPct:0};
describe('market inputs and indexing',()=>{
  for (const [name,bars] of Object.entries({empty:[],one:[[T,1,1,1,1,1]],negative:[[T,-1,1,-1,1,1],[T+D,1,1,1,1,1]],
    duplicate:[[T,1,1,1,1,1],[T,1,1,1,1,1]],unordered:[[T+D,1,1,1,1,1],[T,1,1,1,1,1]],nan:[[T,NaN,1,1,1,1],[T+D,1,1,1,1,1]]})) {
    it('rejects '+name,()=>{const p=pool([1,1]);p.candles=bars as Bar[];expect(()=>replay(ds(p))).toThrow();});
  }
  it('rejects invalid parameters, empty universe, duplicate addresses and zero denominators',()=>{
    expect(()=>replay(ds())).toThrow();expect(()=>replay(ds(pool([1,2]),pool([2,3])))).toThrow();
    for(const v of [NaN,Infinity,0,-1]) expect(()=>checkParams({...defaults,sleeveUsd:v})).toThrow();
    expect(()=>execution('BUY',10,1,0,0,'xyk')).toThrow();expect(()=>execution('BUY',10,0,100,0,'xyk')).toThrow();
  });
  it('blocks known zero liquidity and zero previous volume without charging fees',()=>{
    for(const p of [pool([1,1,1],'zero',0),pool([1,1,1])]){if(p.reserveUsd)p.candles[0][5]=0;
      const r=replay(ds(p));expect(r.all.orders[0].status).toBe('UNEXECUTABLE_LIQUIDITY');expect(r.all.dexFeeUsd+r.all.slipUsd+r.all.priorityFeeUsd).toBe(0);}
  });
  it('uses only lagged volume at fills, and separately records rejected reserve use',()=>{
    const p=pool([1,1,1,1]);p.candles[0][5]=1;p.candles[1][5]=1e10;const r=replay(ds(p));
    expect(r.all.orders[0]).toMatchObject({status:'UNEXECUTABLE_LIQUIDITY',depthUsd:0.5,barIndex:1,signalBarTime:T,signalTime:T+D,units:0});
  });
  it('does not use capture-time zero TVL to reject historical fills',()=>{
    const p=pool([1,1,1],'later',0);p.sources[0].capturedUTC='2026-12-02T00:00:00Z';
    expect(replay(ds(p)).all.orders[0].status).toBe('FILLED');
  });
});
describe('portfolio arithmetic',()=>{
  it.each([0,0.01])('strictly exposes a collapse to %s with exact sleeve weighting',terminal=>{
    const winner=pool([1,1,1,1],'liquid'),dead=pool([1,1,terminal,terminal],'tail');
    const a=replay(ds(winner,dead),neutral), w=replay(ds(winner),neutral).all.totalReturn,d=replay(ds(dead),neutral).all.totalReturn;
    expect(risk(dead).distressed).toBe(true);expect(a.all.totalReturn).toBeLessThan(a.survivors!.totalReturn);
    expect(a.all.totalReturn).toBeCloseTo((w+d)/2,13);expect(a.gapPP).toBeCloseTo(100*(w-d)/2,12);
  });
  it.each(['xyk','linear'] as const)('makes matched flat-market costs and size impact monotone under %s',impactModel=>{
    const p=pool(Array(12).fill(1));for(const b of p.candles)b[5]=100000;
    const run=(feeBps:number,positionUsd:number)=>replay(ds(p),{...neutral,feeBps,positionUsd,impactModel}).all;
    const low=run(1,50), costly=run(40,50),large=run(1,200);
    expect(low.orders.map(o=>o.side+o.status)).toEqual(costly.orders.map(o=>o.side+o.status));
    expect(low.orders.map(o=>o.side+o.status)).toEqual(large.orders.map(o=>o.side+o.status));
    expect(costly.totalReturn).toBeLessThan(low.totalReturn);expect(large.totalReturn).toBeLessThan(low.totalReturn);
    expect(large.orders[0].slipBps!).toBeGreaterThan(low.orders[0].slipBps!);
    expect(low.capital*(-low.totalReturn)).toBeCloseTo(low.dexFeeUsd+low.baseFeeUsd+low.priorityFeeUsd+low.slipUsd,9);
  });
  it('conserves cash and units against an independent two-swap constant product computation',()=>{
    const p=pool([2,2,3]);const r=replay(ds(p),defaults).all;const fee=0.003,n=0.001125,gross=100-n,depth=500000;
    const net=gross*(1-fee),tokens=(depth/2)*net/(depth+net);
    const received=depth*(tokens*3*(1-fee))/(depth+tokens*3*(1-fee));
    expect(r.orders[0].units).toBeCloseTo(tokens,11);expect(r.curve.at(-1)!.equity).toBeCloseTo(900+received-n,10);
    expect(r.winRate).toBe(1);expect(r.exits).toBe(1);
  });
  it('uses the previous close for stop signals and the next real open for execution',()=>{
    const p=pool([2,2,1,0.6,0.5]);const r=replay(ds(p));
    expect(r.all.orders.find(o=>o.reason==='STOP_CLOSE')).toMatchObject({side:'SELL',signalBarTime:T+2*D,signalTime:T+3*D,time:T+3*D,mid:0.6});
  });
  it.each(['momentum','reversion'] as const)('has actual next-bar entry/exit paths for %s',strategy=>{
    const p=pool(strategy==='momentum'?[1,1,1,1,1,2,2,0.5,0.5]:[1,1,1,1,1,0.7,0.8,1.2,1]);
    const r=replay(ds(p),{...neutral,strategy}).all;expect(r.orders[0].side).toBe('BUY');expect(r.orders[0].barIndex).toBe(6);expect(r.orders.at(-1)!.side).toBe('SELL');
  });
  it('marks unseen intervals without manufacturing candle fills or hindsight sales',()=>{
    const p=pool([1,1]);const f=ds(p);f.endExclusive=T+7*D;const r=replay(f,{...neutral,staleBars:2});
    expect(r.all.orders).toHaveLength(1);expect(r.all.marks[0].mark).toContain('zero recovery');expect(r.all.curve.at(-1)!.equity).toBe(900);
    expect(p.candles).toHaveLength(2);
  });
  it('returns undefined ratios for flat NAV and a missing survivors universe',()=>{
    const p=pool([1,1],'zero',0);const r=replay(ds(p));expect(r.survivors).toBeNull();expect(r.gapPP).toBeNull();expect(r.all.sharpe).toBeNull();expect(r.all.calmar).toBeNull();expect(r.all.winRate).toBeNull();
  });
});
describe('LP inventory identities',()=>{
  it.each([0,0.25,1,2,4,16])('matches independently derived hold and invariant wealth at %s×',r=>{
    const expected=100*Math.sqrt(r)/(50+50*r)-1;expect(Math.abs(il(r)-expected)).toBeLessThan(1e-12);
    expect(lpCompare([pool([1,r])],lpDefaults)[0].ilFraction).toBeCloseTo(expected,12);
  });
  it('recovers the requested benchmarks and invalid input guards',()=>{expect(il(2)).toBeCloseTo(-0.05719095841793664,12);expect(il(4)).toBeCloseTo(-0.2,12);
    expect(()=>il(-1)).toThrow();expect(()=>lpCompare([pool([0,1])],lpDefaults)).toThrow();expect(()=>lpCompare([pool([1,1],'a',0)],lpDefaults)).toThrow();});
  it('values concentrated inventory on both boundaries and excludes outside bars',()=>{
    const up=lpCompare([pool([1,4])],{...lpDefaults,mode:'range'})[0],down=lpCompare([pool([1,.25])],{...lpDefaults,mode:'range'})[0];
    expect(up.outsideFraction).toBe(.5);expect(up.eligibleVolume).toBe(1e6);
    expect(up.inventoryValue).toBeCloseTo(down.inventoryValue*4,9);expect(up.share).toBeGreaterThan(0);expect(up.share).toBeLessThan(1);
    expect(up.breakEvenVolume!*(up.feeUsd/up.volume)).toBeCloseTo(-up.divergenceUsd,9);
  });
  it('rejects mismatched pairs and exposes unreachable fee break-even',()=>{
    const a=pool([1,2]),b={...pool([1,2],'b'),base:'other'};expect(()=>lpCompare([a,b],lpDefaults)).toThrow();
    expect(lpCompare([a],{...lpDefaults,feeBps:0})[0].breakEvenVolume).toBeNull();
  });
});
