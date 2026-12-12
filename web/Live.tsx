import { useEffect, useRef, useState } from 'react';
import { loadOrFrozen, recentTrades, topPools } from '../core/api.ts';
import type { Frame } from '../core/api.ts';
import type { Dataset } from '../core/types.ts';
import { short, venue, usd } from './format.ts';
const keyStore='poolreplay.analyst';
function readKey() {try{return localStorage.getItem(keyStore)??'';}catch{return '';}}
export function Live({frozen,ds,change,openReplay}:{frozen:Dataset;ds:Dataset;change:(d:Dataset)=>void;openReplay:()=>void}) {
  const [allowLive,setAllowLive]=useState(location.protocol!=='file:');
  const [key,setKey]=useState(readKey),[addr,setAddr]=useState(frozen.pools[0].address),[frame,setFrame]=useState<Frame>('day'),[limit,setLimit]=useState(100);
  const [busy,setBusy]=useState(false),[status,msg]=useState(''),[trades,setTrades]=useState<{kind:string;volume_in_usd:string;block_timestamp:string}[]>([]);
  const [siblings,setSiblings]=useState<{name:string;address:string;venue:string}[]>([]);
  const activity=useRef<AbortController|null>(null);
  useEffect(()=>()=>activity.current?.abort(),[]);
  const begin=()=>{activity.current?.abort();const task=new AbortController();activity.current=task;setBusy(true);return task;};
  function storeKey(s:string){setKey(s);try{if(s)localStorage.setItem(keyStore,s);else localStorage.removeItem(keyStore);}catch{msg('Storage unavailable. Key is held for this page only.');}
    if(!s){if(frame==='second')setFrame('minute');setLimit(Math.min(limit,100));}}
  const load=async()=>{
    if (!allowLive) {if(ds.source!=='frozen') change(frozen);msg('Offline mode · showing the frozen cohort. Enable live access to send a request.');return;}
    const task=begin();msg('Reading pool metadata and closed candles…');setTrades([]);setSiblings([]);
    try {const r=await loadOrFrozen(frozen,addr.trim(),frame,limit,key.trim(),fetch,task.signal);
      if(task.signal.aborted)return;change(r.dataset);const n=r.dataset.pools[0].candles.length;
      msg(r.error??('Loaded '+n+' observed candles.'+(n<2?' No eligible trading signal.':'')));
    } catch(e){if(!task.signal.aborted)msg((e as Error).message);}finally{if(!task.signal.aborted)setBusy(false);}};
  async function inspect(kind:'trades'|'pools') {const task=begin();try{
    if(kind==='trades'){const data=await recentTrades(ds.pools[0].address,key.trim(),task.signal);if(!task.signal.aborted)setTrades(data);}
    else {const data=await topPools(ds.pools[0].base,key.trim(),task.signal);if(!task.signal.aborted)setSiblings(data);}
    if(!task.signal.aborted)msg('Read completed.');
  }catch(e){if(!task.signal.aborted)msg((e as Error).message);}finally{if(!task.signal.aborted)setBusy(false);}}
  return <><div className="page-title"><div><h1>Live data</h1><p>Read closed Solana pool candles from GeckoTerminal or CoinGecko Analyst.</p></div></div><div className="lab-layout"><section className="panel control"><div className="panel-head"><h2>Load a pool</h2></div><label>Solana pool address<textarea rows={2} disabled={busy} autoCapitalize="none" spellCheck={false} value={addr} onChange={e=>setAddr(e.target.value)}/></label>
  <div className="fields"><label>Timeframe<select disabled={busy} aria-label="Timeframe" value={frame} onChange={e=>setFrame(e.target.value as Frame)}>{(key?['day','hour','minute','second']:['day','hour','minute']).map(x=><option key={x}>{x}</option>)}</select></label><label>History<select disabled={busy} aria-label="History" value={limit} onChange={e=>setLimit(Number(e.target.value))}>{(key?[50,100,365,1000]:[50,100]).map(n=><option key={n} value={n}>{n} intervals</option>)}</select></label></div>
  {location.protocol==='file:'&&<label className="network-opt"><input type="checkbox" checked={allowLive} disabled={busy}
    onChange={e=>{setAllowLive(e.target.checked);if(!e.target.checked){change(frozen);setSiblings([]);setTrades([]);}msg('');}}/>Allow live requests on this tab</label>}
  <div className="action-row"><button className="primary" disabled={busy} onClick={load}>Load live pool</button><button onClick={()=>{change(frozen);msg('Frozen cohort restored.');setTrades([]);setSiblings([]);}} disabled={busy}>Restore frozen</button></div>
  <p role="status" className="live-status">{status}</p>{ds.source!=='frozen'&&allowLive&&<><button onClick={openReplay}>Open live replay</button><div className="action-row"><button disabled={busy} onClick={()=>inspect('trades')}>Recent swaps</button><button disabled={busy} onClick={()=>inspect('pools')}>Pools for this mint</button></div></>}
  {trades.map((t,i)=><p key={i}>{t.block_timestamp} · {t.kind} · {usd(Number(t.volume_in_usd))}</p>)}{siblings.map(s=><p key={s.address}><button onClick={()=>setAddr(s.address)}>{s.name} · {venue(s.venue)} · {short(s.address)}</button></p>)}</section>
  <aside className="panel control"><div className="panel-head"><h2>API access</h2></div><label>Optional Analyst key<input disabled={busy} type="password" value={key} autoComplete="off" onChange={e=>storeKey(e.target.value)} placeholder="Enter your own key"/></label><p>Stored in this browser. Live Analyst requests send the key in a header to pro-api.coingecko.com.</p>{key&&<button disabled={busy} onClick={()=>storeKey('')}>Clear key</button>}<div className="note"><h3>Offline replay</h3><p>The frozen cohort opens without a key or internet connection. Failed live requests restore the labeled frozen cohort.</p></div></aside></div></>;
}
