import { validateBars, validateDataset } from './types.ts';
import type { Bar, Dataset, Source } from './types.ts';
export const publicBase='https://api.geckoterminal.com/api/v2';
export const proBase='https://pro-api.coingecko.com/api/v3/onchain';
export const intervals={day:86400,hour:3600,minute:60,second:1};
export type Frame=keyof typeof intervals;
export type Transport=typeof fetch;
export function addressOK(addr:string) {
  // Decode base58 length as well as alphabet. Solana account addresses are 32 bytes.
  if (typeof addr!=='string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr)) return false;
  const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n=0n;
  for (const c of addr) n=n*58n+BigInt(alphabet.indexOf(c));
  const zeros=addr.match(/^1*/)?.[0].length??0;
  return zeros+(n===0n?0:Math.ceil(n.toString(2).length/8))===32;
}
// At most one retry per read, within its original timeout. Never shorten a
// provider's requested delay to fit the budget.
function retryDelay(header:string|null) {
  if (!header) return 500;
  if (/^\d+$/.test(header)) return Number(header)*1000;
  const at=Date.parse(header);
  return /GMT$/i.test(header) && Number.isFinite(at)?Math.max(0,at-Date.now()):500;
}
function pause(ms:number,signal:AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);
    signal.addEventListener('abort',abort,{once:true});
  });
}
export async function query(path:string, key:string, transport:Transport=fetch, timeoutMs=12000, signal?:AbortSignal) {
  if (!path.startsWith('/networks/solana/') || path.includes('..')) throw new Error('Invalid endpoint');
  const url=(key?proBase:publicBase)+path;
  const timed=new AbortController(),timer=setTimeout(()=>timed.abort(),timeoutMs);
  const requestSignal=signal?AbortSignal.any([signal,timed.signal]):timed.signal;
  try {
    const deadline=Date.now()+timeoutMs;
    const get=()=>{
      requestSignal.throwIfAborted();
      return transport(url,{headers:key?{'x-cg-pro-api-key':key}:{},signal:requestSignal,
        credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store'});
    };
    let response=await get();
    if (response.status===429 || response.status===503) {
      const delay=retryDelay(response.headers.get('retry-after'));
      if (delay<deadline-Date.now()) {
        await response.body?.cancel();
        await pause(delay,requestSignal);
        response=await get();
      }
    }
    if (!response.ok) throw new Error('HTTP '+response.status+(response.status===429?' · rate limit':''));
    const body=await response.arrayBuffer(), hash=await crypto.subtle.digest('SHA-256',body);
    requestSignal.throwIfAborted();
    const sha256=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    const doc=JSON.parse(new TextDecoder().decode(body));
    const source:Source={url,sha256,capturedUTC:new Date().toISOString()};
    return {doc,source};
  } catch (error) {
    if (signal?.aborted) throw new Error('Request canceled');
    if (timed.signal.aborted) throw new Error('Request timed out');
    throw error;
  } finally {clearTimeout(timer);}
}
export async function fetchLive(address:string, frame:Frame, limit:number, key:string, transport:Transport=fetch, now=Date.now(), signal?:AbortSignal) {
  if (!addressOK(address)) throw new Error('Enter a 32-byte Solana pool address');
  if (typeof frame!=='string' || !Object.hasOwn(intervals,frame) || (frame==='second' && !key)) throw new Error('Second bars require an Analyst key');
  if (!Number.isInteger(limit) || limit<2 || limit>(key?1000:100)) throw new Error('Invalid history length');
  const prefix='/networks/solana/pools/'+address;
  const meta=await query(prefix,key,transport,12000,signal);
  const attr=meta.doc?.data?.attributes, rel=meta.doc?.data?.relationships;
  const reserve=attr?.reserve_in_usd;
  if (attr?.address!==address || meta.doc.data.id!=='solana_'+address ||
      typeof attr.name!=='string' || typeof rel?.dex?.data?.id!=='string' ||
      !(typeof reserve==='number' || (typeof reserve==='string' && /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(reserve.trim()))) ||
      !Number.isFinite(Number(reserve)) || Number(reserve)<0) throw new Error('Missing matching pool metadata');
  const mint=(id:unknown)=>{
    if (typeof id!=='string' || !id.startsWith('solana_') || !addressOK(id.slice(7))) throw new Error('Invalid Solana mint');
    return id.slice(7);
  };
  const base=mint(rel.base_token?.data?.id), quote=mint(rel.quote_token?.data?.id);
  const step=intervals[frame], endExclusive=Math.floor(now/1000/step)*step;
  const sources=[meta.source], candles:Bar[]=[], start=endExclusive-limit*step;
  let before=endExclusive-1,finished=false;
  // The endpoint limits each response to a six-month span. One date cursor is inclusive.
  for (let page=0;page<8 && candles.length<limit;page++) {
    const params=new URLSearchParams({limit:String(limit-candles.length),currency:'usd',token:'base',before_timestamp:String(before),include_empty_intervals:'false'});
    const result=await query(prefix+'/ohlcv/'+frame+'?'+params,key,transport,12000,signal);
    sources.push(result.source);
    if (result.doc.meta?.base?.address!==base || result.doc.meta?.quote?.address!==quote) throw new Error('Candle mint mismatch');
    const list=result.doc.data?.attributes?.ohlcv_list;
    if (!Array.isArray(list) || list.length>limit-candles.length) throw new Error('Invalid OHLCV page');
    const rows:Bar[]=list.slice();
    if (!rows.length) {
      // One response can cover at most six months, including an empty segment.
      before-=179*86400;
      if (!key || before<start) {finished=true;break;}
      continue;
    }
    if (rows.length>1 && rows[0][0]>rows.at(-1)![0]) rows.reverse();
    validateBars(rows,1);
    if (rows.some(b=>b[0]>before || b[0]%step)) throw new Error('Provider returned an unfinished or overlapping bar');
    candles.unshift(...rows);
    before=rows[0][0]-1;
    if (!key || before<start) {finished=true;break;}
  }
  validateBars(candles,0);
  const observed=candles.filter(b=>b[0]>=start);
  if (!finished && before>=start && sources.length===9 && observed.length<limit) throw new Error('Incomplete history after provider pagination limit');
  const ds:Dataset={title:attr.name,source:key?'analyst':'public',capturedUTC:sources.at(-1)!.capturedUTC,start,endExclusive,intervalSeconds:step,
    pools:[{address,name:attr.name,dex:rel.dex.data.id,base,quote,reserveUsd:Number(attr.reserve_in_usd),createdUTC:attr.pool_created_at,
      candles:observed,sources,historyWindow:{start,endExclusive,observed:observed.length,sha256:sources[1].sha256}}]};
  validateDataset(ds); return ds;
}
export async function loadOrFrozen(frozen:Dataset,address:string,frame:Frame,limit:number,key:string,transport:Transport=fetch,signal?:AbortSignal) {
  try {return {dataset:await fetchLive(address,frame,limit,key,transport,Date.now(),signal),error:null};}
  catch (e) {if(signal?.aborted) throw e;return {dataset:frozen,error:(e instanceof Error?e.message:'Request failed')+' · showing the frozen cohort.'};}
}
export async function recentTrades(address:string,key:string,signal?:AbortSignal) {
  if (!addressOK(address)) throw new Error('Invalid pool');
  const {doc}=await query('/networks/solana/pools/'+address+'/trades',key,fetch,12000,signal);
  return doc.data.slice(0,12).map((p:{attributes:{kind:string;volume_in_usd:string;block_timestamp:string}})=>p.attributes);
}
export async function topPools(mint:string,key:string,signal?:AbortSignal) {
  if (!addressOK(mint)) throw new Error('Invalid mint');
  const {doc}=await query('/networks/solana/tokens/'+mint+'/pools?page=1',key,fetch,12000,signal);
  return doc.data.slice(0,8).map((p:{attributes:{address:string;name:string};relationships:{dex:{data:{id:string}}}})=>
    ({address:p.attributes.address,name:p.attributes.name,venue:p.relationships.dex.data.id}));
}
