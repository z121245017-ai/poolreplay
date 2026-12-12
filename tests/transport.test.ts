import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchLive, loadOrFrozen, query } from '../core/api.ts';
import { SOL, USDC } from '../core/types.ts';
import type { Dataset } from '../core/types.ts';
import snapshot from '../data/solana_pools_snapshot_20261202.json';

const frozen=snapshot as unknown as Dataset;
const address=frozen.pools[0].address, path='/networks/solana/pools/'+address;
const time=Date.UTC(2026,0,4);
const response=(data:unknown)=>new Response(JSON.stringify(data));
const busy=(status=429,delay?:string)=>new Response('busy',{status,headers:delay?{'Retry-After':delay}:{}});
function metadata(){
  return {data:{id:'solana_'+address,attributes:{address,name:'fixture',reserve_in_usd:'2000' as unknown},
    relationships:{dex:{data:{id:'fixture'}},base_token:{data:{id:'solana_'+SOL}},quote_token:{data:{id:'solana_'+USDC}}}}};
}
const candle=(ago:number)=>[time/1000-ago*86400,1,1,1,1,10];
const history=(list:unknown)=>({data:{attributes:{ohlcv_list:list}},meta:{base:{address:SOL},quote:{address:USDC}}});

describe('offline transport and bounded retries',()=>{
  beforeEach(()=>{vi.useFakeTimers(); vi.setSystemTime(time);});
  afterEach(()=>{vi.useRealTimers();});
  it.each([
    {status:429,header:'2',ms:2000},{status:503,header:new Date(time+3000).toUTCString(),ms:3000},
    {status:429,header:undefined,ms:500},{status:429,header:'-5',ms:500}
  ])('respects $status retry after $header',async({status,header,ms})=>{
    const calls:number[]=[];
    const task=query(path,'',async()=>{calls.push(Date.now());return calls.length===1?busy(status,header):response({ok:true});});
    await vi.advanceTimersByTimeAsync(ms-1);expect(calls).toEqual([time]);
    await vi.advanceTimersByTimeAsync(1);
    expect((await task).doc).toEqual({ok:true});
    expect(calls).toEqual([time,time+ms]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('shares the original timeout budget across attempts',async()=>{
    let count=0;
    const task=query(path,'',async(_,init)=>{
      if(++count===1) return busy(429,'1');
      return new Promise<Response>((_,reject)=>init!.signal!.addEventListener('abort',()=>reject(new Error('aborted'))));
    },1300);
    const checked=expect(task).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(1301);await checked;
    expect(count).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('does not cut short Retry-After when the provider requests more than the budget',async()=>{
    const get=vi.fn(async()=>busy(429,'60'));
    const result=await loadOrFrozen(frozen,address,'day',2,'',get);
    expect(get).toHaveBeenCalledOnce();expect(result.dataset).toBe(frozen);expect(result.error).toContain('429');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('returns the original snapshot after two consecutive rate limits',async()=>{
    const get=vi.fn(async()=>busy());
    const task=loadOrFrozen(frozen,address,'day',2,'',get);
    await vi.advanceTimersByTimeAsync(501);
    const result=await task;
    expect(get).toHaveBeenCalledTimes(2);
    expect(result.dataset).toBe(frozen);
    expect(result.error).toContain('rate limit');
  });
  it('reuses the OHLCV cursor and only hashes the successful page',async()=>{
    const calls:string[]=[];
    const task=fetchLive(address,'day',2,'',async url=>{
      calls.push(String(url));
      if(calls.length===1) return response(metadata());
      return calls.length===2?busy():response(history([candle(1),candle(2)]));
    },time);
    // Complete the async WebCrypto digest for metadata before advancing the fake clock.
    await vi.waitFor(()=>expect(calls.length).toBe(2),{interval:5});
    await vi.advanceTimersByTimeAsync(500);
    const pool=(await task).pools[0];
    expect(calls[1]).toBe(calls[2]);expect(pool.sources).toHaveLength(2);
    expect(pool.candles).toEqual([candle(2),candle(1)]);
    expect(pool.sources[1].sha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it('propagates cancellation while waiting without replacing the selected dataset',async()=>{
    const c=new AbortController(), get=vi.fn(async()=>busy());
    const task=loadOrFrozen(frozen,address,'day',2,'',get,c.signal);
    await vi.advanceTimersByTimeAsync(250);c.abort();
    await expect(task).rejects.toThrow('canceled');await vi.advanceTimersByTimeAsync(5000);
    expect(get).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
  });
  it('never dispatches a pre-canceled request',async()=>{
    const get=vi.fn(async()=>response({}));
    await expect(query(path,'',get,1000,AbortSignal.abort())).rejects.toThrow('canceled');
    expect(get).not.toHaveBeenCalled();
  });
  it.each([400,401,403,404,500])('does not retry HTTP %i',async status=>{
    const get=vi.fn(async()=>busy(status));
    await expect(query(path,'',get)).rejects.toThrow(String(status));expect(get).toHaveBeenCalledOnce();
  });
  it('never attaches provider error body text to a fallback',async()=>{
    const result=await loadOrFrozen(frozen,address,'day',2,'',async()=>new Response('provider details',{status:403}));
    expect(result.error).not.toContain('provider details');
    expect(result.dataset).toBe(frozen);
  });
});

describe('malformed provider data',()=>{
  it.each([false,[],{},'0x99',-1,'1e999','   '])('refuses a malformed reserve (%j) before paging',async reserve=>{
    const data=metadata();data.data.attributes.reserve_in_usd=reserve;
    const get=vi.fn(async()=>response(data));
    await expect(fetchLive(address,'day',2,'',get,time)).rejects.toThrow('metadata');
    expect(get).toHaveBeenCalledOnce();
  });
  it('refuses conflicting same-network identifiers',async()=>{
    const m=metadata();m.data.id='solana_'+frozen.pools[1].address;
    await expect(fetchLive(address,'day',2,'',async()=>response(m),time)).rejects.toThrow('metadata');
  });
  it('requires both mint IDs to belong to the selected network',async()=>{
    const m=metadata();m.data.relationships.quote_token.data.id='other_'+USDC;
    await expect(fetchLive(address,'day',2,'',async()=>response(m),time)).rejects.toThrow('mint');
  });
  const invalid:Record<string,unknown>={
    nonArray:'',nullPage:null,dup:[candle(2),candle(2)],zigzag:[candle(3),candle(1),candle(2)],
    forming:[candle(0)],misaligned:[candle(1.5)],tooMany:[candle(4),candle(3),candle(2),candle(1)]
  };
  for(const [name,list] of Object.entries(invalid)) it('rejects OHLCV '+name,async()=>{
    const get:typeof fetch=async url=>response(String(url).includes('/ohlcv/')?history(list):metadata());
    await expect(fetchLive(address,'day',3,'',get,time)).rejects.toThrow(/OHLCV|timestamps|overlapping/);
  });
  it('preserves genuine clock gaps across a newest-first response',async()=>{
    const get:typeof fetch=async url=>response(String(url).includes('/ohlcv/')?history([candle(1),candle(3)]):metadata());
    const result=await fetchLive(address,'day',3,'',get,time);
    expect(result.pools[0].candles).toEqual([candle(3),candle(1)]);
    expect(result.pools[0].historyWindow?.observed).toBe(2);
    expect(result.endExclusive-result.start).toBe(3*86400);
  });
});
