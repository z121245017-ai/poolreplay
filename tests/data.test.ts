import { describe,it,expect,vi } from 'vitest';
import { fetchLive,loadOrFrozen,query,addressOK,proBase,publicBase } from '../core/api.ts';
import { credit,creditUrl,defaults,SOL,USDC } from '../core/types.ts';
import type { Dataset } from '../core/types.ts';
import { replay } from '../core/backtest.ts';
import { lpCompare,lpDefaults } from '../core/lp.ts';
import { statements,csv,csvTable } from '../core/export.ts';
import raw from '../data/solana_pools_snapshot_20261202.json';
const frozen=raw as unknown as Dataset,addr=frozen.pools[0].address;
const first=1704067200,end=first+2*86400;
function toResponse(data:unknown){return new Response(JSON.stringify(data),{status:200});}
describe('source contract',()=>{
  it.each([429,500,403])('restores exact frozen data for HTTP %s without generating bars',async status=>{
    const transport=async()=>new Response('',{status});const r=await loadOrFrozen(frozen,addr,'day',100,'',transport);
    expect(r.dataset).toBe(frozen);expect(r.error).toContain(String(status));expect(r.dataset.pools[0].candles).toBe(frozen.pools[0].candles);
  });
  it('times out an abortable request',async()=>{
    const fetcher:typeof fetch=async(_url,init)=>new Promise((_r,reject)=>init!.signal!.addEventListener('abort',()=>reject(new Error('aborted'))));
    await expect(query('/networks/solana/pools/'+addr,'',fetcher,8)).rejects.toThrow('timed out');
  });
  it('labels network failure and unknown addresses without projecting cached data onto the address',async()=>{
    const r=await loadOrFrozen(frozen,'wrong','day',100,'',async()=>{throw new Error('Must not send');});expect(r.dataset.source).toBe('frozen');expect(r.error).toContain('32-byte');expect(r.dataset.pools).toHaveLength(9);
  });
  it.each(['','unit-test-placeholder'])('routes public and keyed requests with header-only credentials',async key=>{
    const urls:string[]=[];
    const transport:typeof fetch=async(url,init)=>{
      const u=String(url);urls.push(u);expect(init?.redirect).toBe('error');expect(init?.credentials).toBe('omit');expect(u).not.toContain('placeholder');
      expect(new Headers(init?.headers).get('x-cg-pro-api-key')).toBe(key||null);
      if(!u.includes('/ohlcv/')) return toResponse({data:{id:'solana_'+addr,attributes:{address:addr,name:'fixture',reserve_in_usd:'1',pool_created_at:'2020-01-01'},
        relationships:{dex:{data:{id:'fixture'}},base_token:{data:{id:'solana_'+SOL}},quote_token:{data:{id:'solana_'+USDC}}}}});
      return toResponse({meta:{base:{address:SOL},quote:{address:USDC}},data:{attributes:{ohlcv_list:[[first+86400,1,1,1,1,2],[first,1,1,1,1,1]]}}});
    };
    const r=await fetchLive(addr,'day',2,key,transport,end*1000);
    expect(urls.every(u=>u.startsWith(key?proBase:publicBase))).toBe(true);expect(urls[1]).toContain('before_timestamp='+String(end-1));expect(r.source).toBe(key?'analyst':'public');
    expect(r.pools[0].sources[1].sha256).toMatch(/^[a-f0-9]{64}$/);expect(r.pools[0].candles[0][0]).toBe(first);
  });
  it('requests native second OHLCV with the Analyst header and excludes the forming second',async()=>{
    const urls:string[]=[];const transport:typeof fetch=async(u,init)=>{
      const url=String(u);urls.push(url);expect(new Headers(init?.headers).get('x-cg-pro-api-key')).toBe('unit-test-placeholder');
      if(!url.includes('ohlcv'))return toResponse({data:{id:'solana_'+addr,attributes:{address:addr,name:'fixture',reserve_in_usd:'10000'},
        relationships:{dex:{data:{id:'fixture'}},base_token:{data:{id:'solana_'+SOL}},quote_token:{data:{id:'solana_'+USDC}}}}});
      return toResponse({meta:{base:{address:SOL},quote:{address:USDC}},data:{attributes:{ohlcv_list:[[first+1,1,1,1,1,10],[first,1,1,1,1,10]]}}});
    };const ds=await fetchLive(addr,'second',2,'unit-test-placeholder',transport,(first+2)*1000+750);
    expect(ds.intervalSeconds).toBe(1);expect(ds.endExclusive).toBe(first+2);expect(urls[1]).toContain('/ohlcv/second?');expect(urls[1]).toContain('before_timestamp='+(first+1));
  });
  it('restores the exact offline cohort on timeout at the composed entry point',async()=>{
    vi.useFakeTimers();
    try{const wait:typeof fetch=async(_u,init)=>new Promise((_r,reject)=>init!.signal!.addEventListener('abort',()=>reject(new Error('aborted'))));
      const pending=loadOrFrozen(frozen,addr,'hour',100,'',wait);await vi.advanceTimersByTimeAsync(12001);
      const r=await pending;expect(r.dataset).toBe(frozen);expect(r.error).toContain('timed out');
    }finally{vi.useRealTimers();}
  });
  it('pages Analyst history exclusively and refuses cross-mint or duplicate candles',async()=>{
    const meta={data:{id:'solana_'+addr,attributes:{address:addr,name:'fixture',reserve_in_usd:'10'},relationships:{dex:{data:{id:'fixture'}},
      base_token:{data:{id:'solana_'+SOL}},quote_token:{data:{id:'solana_'+USDC}}}}};
    async function run(mode:string){let n=0;const urls:string[]=[];const transport:typeof fetch=async u=>{
      const url=String(u);if(!url.includes('/ohlcv/'))return toResponse(meta);urls.push(url);n++;
      const times=n===1?[first+2*86400,first+86400]:[mode==='duplicate'?first+86400:first];
      return toResponse({meta:{base:{address:mode==='mismatch'?'wrong':SOL},quote:{address:USDC}},
        data:{attributes:{ohlcv_list:times.map(t=>[t,1,1,1,1,1])}}});};
      const ds=await fetchLive(addr,'day',3,'fixture-key',transport,(first+3*86400)*1000);return {ds,urls};}
    const r=await run('ok');expect(r.ds.pools[0].candles).toHaveLength(3);expect(r.urls[1]).toContain('before_timestamp='+(first+86400-1));
    await expect(run('duplicate')).rejects.toThrow('overlapping');await expect(run('mismatch')).rejects.toThrow('mint');
  });
  it('stops at eight incomplete Analyst pages without presenting partial history as verified',async()=>{
    let pages=0;
    const transport:typeof fetch=async u=>{
      if(!String(u).includes('/ohlcv/'))return toResponse({data:{id:'solana_'+addr,attributes:{address:addr,name:'fixture',reserve_in_usd:'10'},relationships:{dex:{data:{id:'venue'}},base_token:{data:{id:'solana_'+SOL}},quote_token:{data:{id:'solana_'+USDC}}}}});
      pages++;
      const t=first+(1000-pages)*86400;
      return toResponse({meta:{base:{address:SOL},quote:{address:USDC}},data:{attributes:{ohlcv_list:[[t,1,1,1,1,1]]}}});
    };
    await expect(fetchLive(addr,'day',1000,'unit-test-placeholder',transport,(first+1000*86400)*1000)).rejects.toThrow('Incomplete history');
    expect(pages).toBe(8);
  });
  it('propagates an intentional cancellation without publishing a frozen fallback',async()=>{
    const c=new AbortController();
    const wait:typeof fetch=async(_u,init)=>new Promise((_r,reject)=>init!.signal!.addEventListener('abort',()=>reject(new Error('aborted'))));
    const pending=loadOrFrozen(frozen,addr,'hour',100,'',wait,c.signal);c.abort();
    await expect(pending).rejects.toThrow('canceled');
  });
  it('rejects unsafe URLs, unsupported keyless seconds and malformed base58',async()=>{
    expect(addressOK('1'.repeat(32))).toBe(true);expect(addressOK('1'.repeat(44))).toBe(false);
    await expect(fetchLive(addr,'second',10,'')).rejects.toThrow('Analyst');
    await expect(query('//example.invalid/path','unit-test-placeholder')).rejects.toThrow('endpoint');
  });
});
describe('frozen data & exports',()=>{
  const r=replay(frozen),lp=lpCompare(frozen.pools.filter(p=>p.base===SOL&&p.quote===USDC),lpDefaults);
  const tables=statements(frozen,defaults,r,lpDefaults,lp);
  it('replays raw evidence on a single fixed clock with 3 distressed addresses',()=>{
    expect(r.all.poolCount).toBe(9);expect(r.survivors?.poolCount).toBe(6);expect(r.all.curve).toHaveLength(150);expect(lp).toHaveLength(3);
    expect(tables.candles).toHaveLength(frozen.pools.reduce((n,p)=>n+p.candles.length,0));expect(tables.sources).toHaveLength(18);
    expect(r.gapPP).toBeCloseTo((r.survivors!.totalReturn-r.all.totalReturn)*100,14);
  });
  it('round trips every typed field and table row, including null and quoted punctuation',()=>{
    const input={...tables,tricky:[{str:'x,"y"',nil:null,empty:'',bool:false,num:0,attribution:credit,attributionUrl:creditUrl}]};
    const lines=csv(input).trimEnd().split('\r\n');
    const cells=(line:string)=>Array.from(line.matchAll(/"((?:""|[^"])*)"(?:,|$)/g),m=>m[1].replaceAll('""','"'));
    const [,,source,...keys]=cells(lines.shift()!);expect(source).toBe('source_link');
    const recovered:Record<string,Record<string,unknown>[]>=Object.fromEntries(Object.keys(input).map(k=>[k,[]]));
    for(const text of lines){const [table,i,url,...values]=cells(text);expect(url).toBe(creditUrl);
      recovered[table][Number(i)]=Object.fromEntries(keys.flatMap((k,n)=>values[n]===''?[]:[[k,JSON.parse(values[n])]]));}
    expect(recovered).toEqual(input);expect(csvTable([{pair:'=1+1',fee:-1}])).toContain(`"'=1+1","-1"`);
  });
});
