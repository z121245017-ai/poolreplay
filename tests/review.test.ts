import { describe, expect, it } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { replay } from '../core/backtest.ts';
import { checkParams,defaults,dayStart,replayWindow,SOL,USDC,validateDataset } from '../core/types.ts';
import type { Dataset,Pool,Bar } from '../core/types.ts';
import { planPair,lpDefaults,lpCompare } from '../core/lp.ts';
import { csvTable } from '../core/export.ts';
import { fetchLive } from '../core/api.ts';
const ds:Dataset=JSON.parse(readFileSync(new URL('../data/solana_pools_snapshot_20261202.json',import.meta.url),'utf8'));
const D=86400,T=ds.start;
const bars=(closes:number[]):Bar[]=>closes.map((c,i)=>[T+i*D,c,c,c,c,1e6]);
const p=(candles:Bar[]):Pool=>({...ds.pools[0],candles});
const dataset=(pool:Pool,end:number):Dataset=>({...ds,start:T,endExclusive:end,pools:[pool]});
describe('verified coverage and timeline',()=>{
  it('keeps all nine addresses and the $1,000 cash sleeve across a real five-day gap',()=>{
    const win=replayWindow(ds,dayStart('2026-10-12'),dayStart('2026-10-17'));
    const missing=win.pools.at(-1)!;expect(missing.candles).toEqual([]);
    const r=replay(win);expect(r.all.capital).toBe(9000);expect(r.all.marks.find(m=>m.pool===missing.address)).toMatchObject({units:0,observedBars:0,cash:1000});
    expect(r.all.orders.filter(o=>o.pool===missing.address)).toEqual([]);expect(r.survivors?.poolCount).toBe(6);
    expect(r.all.curve.map(c=>c.time-c.barTime)).toEqual(Array(5).fill(D));
  });
  it('keeps one real observation inactive and rejects an unproven empty capture',()=>{
    const end=dayStart('2026-10-18'),win=replayWindow(ds,end-2*D,end);
    expect(win.pools.at(-1)!.candles.length).toBe(1);expect(replay(win).all.orders.filter(o=>o.pool===win.pools.at(-1)!.address)).toHaveLength(0);
    const bad=structuredClone(win);bad.pools.at(-1)!.historyWindow!.sha256='wrong';expect(()=>validateDataset(bad)).toThrow('Unverified');
  });
  it('uses observable close boundaries for signal, terminal order and NAV',()=>{
    const r=replay(dataset(p(bars([1,1,2])),T+3*D));
    expect(r.all.orders[0]).toMatchObject({time:T+D,signalTime:T+D,signalBarTime:T,timing:'open'});
    expect(r.all.orders.at(-1)).toMatchObject({time:T+3*D,barTime:T+2*D,reason:'HORIZON_CLOSE',timing:'close'});
    expect(r.all.curve.at(-1)!.time).toBe(T+3*D);
  });
  it('rejects depth from a dormant feed when it restarts',()=>{
    const bs=bars([1,1,1]);bs[1][0]=T+10*D;bs[2][0]=T+11*D;
    const r=replay(dataset(p(bs),T+12*D));
    expect(r.all.orders[0]).toMatchObject({status:'UNEXECUTABLE_LIQUIDITY',liquidityWarning:'STALE_DEPTH',missingDepthBars:9,units:0});
    expect(r.all.endingCash).toBe(1000);
  });
  it('discloses unrealized marked inventory after a blocked terminal exit',()=>{
    const bs=bars([1,1,3]);bs[1][5]=0;
    const r=replay(dataset(p(bs),T+3*D));expect(r.all.unliquidatedPools).toBe(1);
    expect(r.all.endingCash).toBe(900);expect(r.all.markedInventoryUsd).toBeGreaterThan(0);
    expect(r.all.endingCash+r.all.markedInventoryUsd).toBeCloseTo(r.all.curve.at(-1)!.equity,11);
  });
  it('rejects unknown inherited strategy names, invalid dates and out-of-capture bounds',()=>{
    expect(()=>checkParams({...defaults,strategy:'toString' as never})).toThrow();
    expect(()=>dayStart('2026-02-30')).toThrow();
    expect(()=>replayWindow(ds,T-D,T+D)).toThrow();expect(()=>replayWindow(ds,T,T+D)).toThrow();
  });
});
describe('LP uncertainty, CLI isolation and export contracts',()=>{
  it('bounds occupancy when every close is inside but both bars cross both boundaries',()=>{
    const bs:Bar[]=[[T,1,1.5,.75,1,100],[T+D,1,1.5,.75,1,100]];
    const r=lpCompare([p(bs)],{...lpDefaults,mode:'range'},D)[0];
    expect(r.outsideFraction).toBe(0);expect(r.outsideTimeLower).toBe(0);expect(r.outsideTimeUpper).toBe(1);
    expect(r.feeLowerUsd).toBe(0);expect(r.feeUpperUsd).toBe(r.feeUsd);expect(r.crossingBars).toBe(2);
  });
  it('counts a missing interval as unknown and keeps fully outside volume ineligible',()=>{
    const bs:Bar[]=[[T,1,1,1,1,100],[T+2*D,2,2,2,2,400]];
    const r=lpCompare([p(bs)],{...lpDefaults,mode:'range'},D)[0];
    expect(r.missingBars).toBe(1);expect(r.outsideTimeLower).toBeCloseTo(1/3);expect(r.outsideTimeUpper).toBeCloseTo(2/3);
    expect(r.feeLowerUsd).toBe(r.feeUpperUsd);
  });
  it('includes an explicit disposition for a zero-TVL LP while retaining valid peers',()=>{
    const pair=[ds.pools[0],{...ds.pools[1],reserveUsd:0}];
    const plan=planPair(pair,SOL,lpDefaults,D);expect(plan.rows).toHaveLength(1);
    expect(plan.issues).toEqual([{pool:pair[1].address,reason:'Captured TVL is zero'}]);
  });
  it('runs a valid zero-TVL backtest through the installed CLI',()=>{
    const dir=mkdtempSync(join(tmpdir(),'poolreplay-test-'));try{
      const path=join(dir,'input.json');writeFileSync(path,JSON.stringify(dataset({...p(bars([1,1,1])),reserveUsd:0},T+3*D)));
      const r=spawnSync(process.execPath,['core/cli.ts','backtest','--data',path],{encoding:'utf8'});
      expect(r.status,r.stderr).toBe(0);expect(JSON.parse(r.stdout).summary[0].poolCount).toBe(1);
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
  it('preserves optional columns introduced after the first CSV record',()=>{
    expect(csvTable([{a:1},{a:2,b:3}])).toBe('a,b\r\n"1",""\r\n"2","3"\r\n');
  });
});
describe('live sparse receipt',()=>{
  it('keeps a successfully queried empty hour window and does not invent bars or page beyond it',async()=>{
    const addr=ds.pools[0].address;let count=0;
    const transport:typeof fetch=async(url)=>{count++;const d=String(url).includes('/ohlcv/')?
      {meta:{base:{address:SOL},quote:{address:USDC}},data:{attributes:{ohlcv_list:[]}}}:
      {data:{id:'solana_'+addr,attributes:{address:addr,name:'SOL / USDC',reserve_in_usd:'0'},relationships:{dex:{data:{id:'orca'}},base_token:{data:{id:'solana_'+SOL}},quote_token:{data:{id:'solana_'+USDC}}}}};
      return new Response(JSON.stringify(d));};
    const live=await fetchLive(addr,'hour',100,'',transport,(T+400000)*1000);
    expect(live.source).toBe('public');expect(live.pools[0].candles).toHaveLength(0);expect(replay(live).all.endingCash).toBe(1000);expect(count).toBe(2);
  });
});

describe('standalone LP command and entry prices',()=>{
  it('returns identical, credited rows through standalone LP and export',()=>{
    const dir=mkdtempSync(join(tmpdir(),'poolreplay-lp-'));
    try {
      const cli=(args:string[])=>{const run=spawnSync(process.execPath,['core/cli.ts',...args],{encoding:'utf8'});expect(run.status,run.stderr).toBe(0);return JSON.parse(run.stdout);};
      const plain=cli(['lp']),saved=cli(['lp','--out',dir]);
      expect(plain).toEqual(saved);expect(plain.parameters[0].attributionUrl).toBe('https://www.coingecko.com/');
      expect(plain.lp.every((r:{attribution:string})=>r.attribution==='Data provided by CoinGecko')).toBe(true);
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
  it('starts comparison at the first jointly investable common open',()=>{
    const pool=p(bars([0,2,3]));const peer={...p(bars([1,2,3])),address:ds.pools[1].address};
    const plans=planPair([pool,peer],SOL,lpDefaults,D);
    expect(plans.rows.map(r=>[r.start,r.endExclusive])).toEqual([[T+D,T+3*D],[T+D,T+3*D]]);
    expect(planPair([{...pool,candles:bars([0,0,0])},peer],SOL,lpDefaults,D).rows).toHaveLength(1);
  });
});
