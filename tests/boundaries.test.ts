import { describe, expect, it } from 'vitest';
import { equityIndex, execution, replay } from '../core/backtest.ts';
import { checkParams, defaults, replayWindow, risk, validateBars, validateDataset, SOL, USDC } from '../core/types.ts';
import type { Bar, Dataset, Params, Pool } from '../core/types.ts';
import { il, lpCompare, lpDefaults, planPair } from '../core/lp.ts';

const day=86400;
const origin=1704067200;
const at=(n:number)=>origin+n*day;
const bar=(i:number, price=1, volume=1e6):Bar=>[at(i),price,price,price,price,volume];
function sample(candles:Bar[],length=(candles.at(-1)![0]-origin)/day+1):Dataset {
  const capturedUTC='2024-02-01T00:00:00Z';
  const pool:Pool={address:'test',name:'synthetic',base:SOL,quote:USDC,dex:'sandbox',reserveUsd:50000,
    createdUTC:'2023-01-01',candles,sources:[{url:'fixture/ohlcv/day',sha256:'a'.repeat(64),capturedUTC}]};
  return {source:'frozen',title:'synthetic',capturedUTC,start:origin,endExclusive:at(length),intervalSeconds:day,pools:[pool]};
}
const lp=(bars:Bar[],options:Partial<typeof lpDefaults>={})=>lpCompare(sample(bars).pools,{...lpDefaults,...options},day)[0];
const run=(bars:Bar[],overrides:Partial<Params>={},length?:number)=>replay(sample(bars,length),{...defaults,...overrides}).all;
const noCost={priorityLamports:0,feeBps:0,solUsd:200,positionUsd:100.001}; // exactly $100 after base fee
function generator(seed:number) {
  return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
}

describe('lagged depth and missing bars',()=>{
  it.each([
    [3999.99,'UNEXECUTABLE_LIQUIDITY'],[4000,'FILLED'],[4000.01,'FILLED']
  ] as const)('applies the inclusive five percent boundary at prior volume %s',(volume,status)=>{
    const order=run([bar(0,1,volume),bar(1,1,0)],noCost).orders[0];
    expect(order).toMatchObject({intendedUsd:100,depthUsd:volume/2,status});
  });
  it('blocks the next DCA after a volume cliff even if current volume recovers',()=>{
    const bars=Array.from({length:10},(_,i)=>bar(i,1,i===7?1:1e9));
    const r=run(bars);
    expect(r.orders[1]).toMatchObject({time:at(8),depthBarTime:at(7),depthUsd:.5,liquidityWarning:'RESERVE_LIMIT',
      units:0,dexFeeUsd:0,slipUsd:0,baseFeeUsd:0,priorityFeeUsd:0,execution:null});
    expect(r.exits).toBe(1);
    expect(r.orders[2].units).toBeCloseTo(r.orders[0].units,10);
  });
  it('retries a blocked stop only at a later observed open, preserving original basis',()=>{
    const r=run([bar(0),bar(1),bar(2,.5,0),bar(3,.45),bar(5,.4),bar(6,.3)]);
    expect(r.orders[1]).toMatchObject({reason:'STOP_CLOSE',liquidityWarning:'NO_OBSERVED_DEPTH',pnlUsd:null});
    expect(r.orders[2]).toMatchObject({side:'SELL',time:at(5),entryTime:at(1),signalTime:at(4),status:'FILLED'});
    expect(r.endingCash-r.capital).toBeCloseTo(r.orders[2].pnlUsd!,10);
  });
  it('only applies a zero TVL observation from the actual receipt onward',()=>{
    const ds=sample([bar(0),bar(1),bar(2),bar(3)]);
    ds.pools[0].reserveUsd=0;
    ds.pools[0].sources[0].capturedUTC=new Date(at(2)*1000).toISOString();
    const r=replay(ds).all;
    expect(r.orders.map(o=>o.liquidityWarning)).toEqual([null,'KNOWN_ZERO_RESERVE']);
    expect(r.marks[0].units).toBeGreaterThan(0);
  });
  it.each([1,2,7])('ages depth on clock gaps at exactly %i missing intervals',staleBars=>{
    const before=run([bar(0),bar(staleBars)],{staleBars});
    const after=run([bar(0),bar(staleBars+1)],{staleBars});
    expect(before.orders[0].status).toBe('FILLED');
    expect(after.orders[0]).toMatchObject({missingDepthBars:staleBars,liquidityWarning:'STALE_DEPTH'});
    expect(after.endingCash).toBe(after.capital);
  });
  it('marks stale inventory at zero, then recovers on the first real close without an invented exit',()=>{
    const r=run([bar(0),bar(1),bar(5,2)],{staleBars:2},7);
    expect(r.curve.map(v=>v.equity).slice(3,5)).toEqual([900,900]);
    expect(r.curve[5].equity).toBeCloseTo(900+2*r.orders[0].units,10);
    expect(r.orders).toHaveLength(1);
  });
  it.each([0,1])('uses the closing boundary for zero reserve receipts offset by %i second',offset=>{
    const ds=sample([bar(0),bar(1),bar(2)]);
    ds.pools[0].reserveUsd=0;
    ds.pools[0].sources[0].capturedUTC=new Date((at(3)+offset)*1000).toISOString();
    const orders=replay(ds).all.orders;
    expect(orders[0].status).toBe('FILLED');
    expect(orders[1].liquidityWarning).toBe(offset===0?'KNOWN_ZERO_RESERVE':null);
  });
  it('keeps tiny residual inventory distinct from zero when added to a large cash balance',()=>{
    const r=run([bar(0),bar(1,1,0),bar(2,1e-60)]);
    expect(r.markedInventoryUsd).toBeGreaterThan(0);
    expect(r.markedInventoryUsd/1e-60).toBeCloseTo(r.orders[0].units,10);
    expect(r.orders[1].liquidityWarning).toBe('NO_OBSERVED_DEPTH');
  });
  it('never sells at a missing scheduled horizon',()=>{
    const r=run([bar(0),bar(1),bar(2,1.5)],{},4);
    expect(r.exits).toBe(0);
    expect(r.marks[0]).toMatchObject({cash:900,mark:'open / last observed close'});
  });
  it('keeps the full universe classification inside a quiet sub-window',()=>{
    const ds=sample([bar(0,100),bar(1,10),bar(2,11),bar(3,11)]);
    const sliced=replayWindow(ds,at(2),at(4));
    expect(risk(sliced.pools[0])).toMatchObject({collapsed:true,windowDrawdown:0});
    expect(replay(sliced).survivors).toBeNull();
    expect(ds.pools[0].candles).toHaveLength(4);
  });
  it('does not mistake zero observed exit price for zero liquidity',()=>{
    const r=run([bar(0),bar(1),bar(2,0)]);
    expect(r.orders.at(-1)).toMatchObject({status:'NO_POSITIVE_PRICE',liquidityWarning:null,execution:null});
    expect(r.markedInventoryUsd).toBe(0);
    expect(r.unliquidatedPools).toBe(1);
  });
  it('blocks dust when the proceeds cannot pay network costs',()=>{
    const r=run([bar(0),bar(1),bar(2,1e-10)],{sleeveUsd:100});
    expect(r.orders[1]).toMatchObject({status:'DUST_BELOW_NETWORK_FEE',baseFeeUsd:0,pnlUsd:null});
    expect(r.endingCash).toBe(0);
  });
  it('reserves both network fees before issuing an intent',()=>{
    expect(run([bar(0),bar(1)],{priorityLamports:1e9,solUsd:1000}).orders).toEqual([]);
  });
  it('never exports infinite reserve use with subnormal depth',()=>{
    const o=run([bar(0,1,1e-318),bar(1)]).orders[0];
    expect(o).toMatchObject({reserveUsePct:null,liquidityWarning:'RESERVE_LIMIT'});
  });
  it('rejects an overflowing modeled depth',()=>{
    expect(()=>run([bar(0,1,1e307),bar(1)],{depthFactor:1000})).toThrow('depth');
  });
  it('rejects a non-representable mark before reporting a portfolio',()=>{
    expect(()=>run([bar(0),bar(1,1e-250),bar(2,1e100)],{},4)).toThrow('equity');
  });
  it('preserves the timing of sparse orders for seeded missing-candle paths',()=>{
    const random=generator(191);
    for(let n=0;n<40;n++){
      const bars=Array.from({length:40},(_,i)=>bar(i,.1+random(),random()*1e5)).filter((_,i)=>i<2 || random()>.35);
      const r=run(bars,{staleBars:3},40);
      for(const o of r.orders) {
        expect(o.barTime).toBe(bars[o.barIndex][0]);
        expect(o.depthBarTime).toBe(bars[o.barIndex-1][0]);
        if(o.status==='FILLED') expect(o.missingDepthBars).toBeLessThan(3);
      }
      expect(r.curve.at(-1)!.equity).toBeCloseTo(r.endingCash+r.markedInventoryUsd,9);
    }
  });
});

describe('numeric properties of execution',()=>{
  for(const side of ['BUY','SELL'] as const) for(const model of ['xyk','linear'] as const) {
    it(side+' '+model+' retains sub-epsilon impact in deep liquidity',()=>{
      const f=execution(side,1,1e-25,1e30,0,model);
      expect(f.slip/1e-30).toBeCloseTo(1,12);
      expect(f.slipBps/1e-26).toBeCloseTo(1,12);
      expect(f.units*1e-25).toBeCloseTo(1,13);
    });
    it(side+' '+model+' conserves input and bounds impact across seeded scales',()=>{
      const rand=generator(7121);
      for(let i=0;i<96;i++){
        const mid=10**(rand()*80-60), depth=10**(rand()*70-25);
        const gross=depth*(.00001+rand()*.48), bps=rand()*1000;
        const f=execution(side,gross,mid,depth,bps,model);
        expect((f.fee+f.proceeds+f.slip)/gross).toBeCloseTo(1,12);
        expect(f.units*mid/(side==='BUY'?f.proceeds:gross)).toBeCloseTo(1,12);
        expect(f.slipBps).toBeGreaterThan(0);
        expect(side==='BUY'?f.price>mid:f.price<mid).toBe(true);
        expect(execution(side,gross*1.4,mid,depth,bps,model).slipBps).toBeGreaterThan(f.slipBps);
        expect(execution(side,gross,mid,depth*2,bps,model).slip).toBeLessThan(f.slip);
      }
    });
  }
  it.each([1e-24,1e-90,1e-240])('preserves terminal wealth under price rescaling by %s',scale=>{
    const replayScale=(s:number)=>run([bar(0,s),bar(1,s),bar(2,s*1.1),bar(3,s*1.5)]);
    const scaled=replayScale(scale),normal=replayScale(1);
    expect(scaled.endingCash).toBeCloseTo(normal.endingCash,10);
    expect(scaled.orders[0].units*scale).toBeCloseTo(normal.orders[0].units,10);
  });
  it('normalizes large NAV before multiplication when the numerator would overflow',()=>{
    expect(equityIndex(1e307,1e6)/1e303).toBeCloseTo(1,12);
  });
  it('rejects non-representable indexed values before they reach statements',()=>{
    expect(()=>equityIndex(Number.MAX_VALUE,1)).toThrow('equity index');
  });
  it('keeps the Sharpe ratio finite under a very large price jump',()=>{
    const r=run([bar(0),bar(1),bar(2,1e200)],{},4);
    expect(r.sharpe).toBeCloseTo(Math.sqrt(365)/2,10);
  });
  it('avoids intermediate fee overflow at high notional',()=>{
    const f=execution('SELL',1e307,1,1e308,30,'xyk');
    expect(f.fee/1e304).toBeCloseTo(3,12);
    expect((f.proceeds+f.fee+f.slip)/1e307).toBeCloseTo(1,12);
  });
  it('rejects an unrepresentable token balance',()=>{
    expect(()=>execution('BUY',1,1e-319,1e4,0,'linear')).toThrow('numeric range');
  });
  it('rejects a price overflow instead of returning an infinite fill',()=>{
    expect(()=>execution('BUY',1,Number.MAX_VALUE,2,0,'xyk')).toThrow('numeric range');
  });
  it.each([1,1.01,100])('rejects a linear swap exhausting %s times available depth',multiple=>{
    expect(()=>execution('SELL',multiple,1,1,0,'linear')).toThrow('Exhausted depth');
    expect(execution('SELL',multiple,1,1,0,'xyk').proceeds).toBeLessThan(1);
  });
  it('tests depth against net input in the linear model',()=>{
    expect(execution('BUY',100,1,100,100,'linear').proceeds).toBeCloseTo(.99,11);
  });
  const invalid:Record<string,Parameters<typeof execution>>={
    side:['HOLD' as never,1,1,2,0,'linear'], model:['BUY',1,1,2,0,'typo' as never],
    price:['SELL',1,-1,2,0,'xyk'], negativeFee:['BUY',1,1,2,-1,'linear'],
    allFee:['BUY',1,1,2,10000,'xyk'], notional:['SELL',NaN,1,2,0,'xyk'],
    depth:['SELL',1,1,Infinity,0,'xyk']
  };
  for(const [label,args] of Object.entries(invalid)) it('rejects invalid '+label,()=>{
    expect(()=>execution(...args)).toThrow('Invalid fill');
  });
});

describe('volume and LP divergence',()=>{
  it('matches the local quadratic loss near a flat price',()=>{
    const ratio=1+1e-9;
    expect(il(ratio)/((ratio-1)**2)).toBeCloseTo(-.125,9);
    const row=lp([bar(0),bar(1,ratio)],{feeBps:0});
    expect(row.ilFraction).toBe(il(ratio));
    expect(row.netVsHold).toBeLessThan(0);
    expect(row.breakEvenVolume).toBeNull();
  });
  it('accounts for concentration near parity without a spurious LP profit',()=>{
    const p=lp([bar(0),bar(1,1-1e-10)],{mode:'range',widthPct:.01});
    expect(p.ilFraction/il(p.exit)).toBeCloseTo(p.concentration,8);
    expect(p.divergenceUsd).toBeLessThan(0);
  });
  it('bounds IL and preserves reciprocal symmetry over 256 seeded price ratios',()=>{
    const random=generator(811);
    for(let i=0;i<256;i++){
      const ratio=10**(random()*580-290),loss=il(ratio);
      expect(loss).toBeGreaterThanOrEqual(-1);
      expect(loss).toBeLessThanOrEqual(0);
      expect(loss).toBeCloseTo(il(1/ratio),13);
    }
  });
  it.each([Number.MIN_VALUE,Number.MAX_VALUE])('has bounded loss at finite ratio %s',ratio=>{
    expect(il(ratio)).toBe(-1);
  });
  it('keeps huge but finite volume and fee totals at tiny token prices',()=>{
    const result=lp([bar(0,1e-200,3e270),bar(1,2e-200,7e270)]);
    expect(result.volume/1e271).toBeCloseTo(1,12);
    expect(result.feeUsd/result.volume).toBeCloseTo(result.share*.0004,15);
    expect(result.ilFraction).toBeCloseTo(il(2),12);
  });
  it('recovers jointly representable small volumes after a very large observation',()=>{
    const row=lp([bar(0,1,1e16),bar(1,1,1),bar(2,1,1)]);
    expect(row.volume).toBe(10000000000000002);
    expect(row.eligibleVolume).toBe(row.volume);
    expect(row.feeUsd).toBe(row.feeUpperUsd);
  });
  it('returns a planner issue if aggregate volume is not representable',()=>{
    const pools=sample([bar(0,1,1e308),bar(1,1,1e308)]).pools;
    const plan=planPair(pools,SOL,lpDefaults,day);
    expect(plan.rows).toEqual([]);
    expect(plan.issues[0].reason).toContain('volume');
  });
  it('reports unrepresentable break-even volume as unavailable',()=>{
    const ds=sample([bar(0),bar(1,2)]);
    ds.pools[0].reserveUsd=Number.MAX_VALUE;
    expect(lpCompare(ds.pools,lpDefaults)[0].breakEvenVolume).toBeNull();
  });
  it('rejects collapsed floating-point interval bounds',()=>{
    expect(()=>lp([bar(0,Number.MIN_VALUE),bar(1,Number.MIN_VALUE)],{mode:'range'})).toThrow('bounds');
  });
  it('honors 100% protocol take even with positive eligible volume',()=>{
    const r=lp([bar(0),bar(1,2)],{protocolPct:100});
    expect([r.feeLowerUsd,r.feeUsd,r.feeUpperUsd,r.breakEvenVolume]).toEqual([0,0,0,null]);
  });
  it('classifies exact interval endpoints as inclusive',()=>{
    const r=lp([bar(0),bar(1,.8),bar(2,1.25)],{mode:'range'});
    expect(r.outsideFraction).toBe(0);
    expect(r.feeLowerUsd).toBe(r.feeUpperUsd);
  });
  it('checks fee and occupancy bounds on seeded sparse ranges',()=>{
    const random=generator(329);
    for(let i=0;i<60;i++){
      const bars=Array.from({length:9},(_,j)=>bar(j,.2+random()*2,random()*1e9)).filter((_,j)=>j%3!==1);
      bars[2][2]*=2;
      const row=lp(bars,{mode:'range',widthPct:.01+random()*120});
      expect(row.feeUsd).toBeGreaterThanOrEqual(row.feeLowerUsd);
      expect(row.feeUsd).toBeLessThanOrEqual(row.feeUpperUsd);
      expect(row.outsideTimeLower).toBeLessThanOrEqual(row.outsideTimeUpper);
      expect(row.outsideTimeUpper).toBeLessThanOrEqual(1);
      expect(row.divergenceUsd).toBeLessThanOrEqual(0);
    }
  });
});

describe('reject malformed inputs before calculating',()=>{
  const badBars:Record<string,unknown>={
    sparse:[at(2),1,1,1,1,,],missing:[at(2),1,1,1,1],extra:[...bar(2),9],
    stringVolume:[at(2),1,1,1,1,'0'],highBelowOpen:[at(2),3,2,1,1,0],
    lowAboveClose:[at(2),2,2,2,1,0],negativeVolume:bar(2,1,-1),infiniteVolume:bar(2,1,Infinity),
    fractionalTime:[at(1)+.1,1,1,1,1,0],unsafeTime:[2**53,1,1,1,1,1],lateInversion:bar(0)
  };
  for(const [label,candle] of Object.entries(badBars)) it('rejects '+label,()=>{
    expect(()=>validateBars([bar(0),bar(1),candle as Bar])).toThrow();
  });
  const invalid:Record<string,Partial<Params>>={
    coercedStrategy:{strategy:['dca'] as never},fractionalBars:{staleBars:2.5},
    fractionalLamports:{priorityLamports:1.5},oversizedOrder:{positionUsd:1001},negativeSlippageLimit:{maxReservePct:-1},
    infiniteDepth:{depthFactor:Infinity},emptyStop:{stopPct:null as never},negativeSol:{solUsd:-1},excessiveFee:{feeBps:1001}
  };
  for(const [label,value] of Object.entries(invalid)) it('rejects '+label,()=>{
    expect(()=>checkParams({...defaults,...value})).toThrow();
  });
  it('rejects off-grid observations before replay',()=>{
    expect(()=>validateDataset(sample([bar(0),bar(1.5)],3))).toThrow('grid');
  });
  it('rejects calendars that cannot be rendered as ISO dates',()=>{
    const ds=sample([bar(0),bar(1)]);
    ds.start=8.64e12;ds.endExclusive=ds.start+2*day;
    ds.pools[0].candles.forEach((b,i)=>b[0]=ds.start+i*day);
    expect(()=>validateDataset(ds)).toThrow('calendar');
  });
  it('does not allow a blank pool identifier',()=>{
    const ds=sample([bar(0),bar(1)]);ds.pools[0].address='  ';
    expect(()=>validateDataset(ds)).toThrow('pool');
  });
  it('refuses a broken metadata receipt instead of assuming a reserve timestamp',()=>{
    const ds=sample([bar(0),bar(1)]);ds.pools[0].sources[0].capturedUTC='invalid';
    expect(()=>validateDataset(ds)).toThrow('source');
  });
  it('requires the observed count to match a selected history window',()=>{
    const win=replayWindow(sample([bar(0),bar(1),bar(3)]),at(1),at(4));
    win.pools[0].historyWindow!.observed++;
    expect(()=>replay(win)).toThrow('Unverified');
  });
});
