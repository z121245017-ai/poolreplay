import { useState } from 'react';
import { credit,creditUrl,risk } from '../core/types.ts';
import type { Dataset } from '../core/types.ts';
import type { Order } from '../core/backtest.ts';
import { day, stamp, venue, short, usd, num, pct } from './format.ts';
export function PoolLedger({ds}:{ds:Dataset}) {
  return <><div className="page-title"><div><h1>Pool ledger</h1><p>Inspect observed history, cohort membership and original response hashes.</p></div></div>
  <div className="panel"><div className="panel-head"><h2>Capture inventory</h2><span className="meta">{ds.pools.length} Solana pools</span></div>
  {ds.pools.map(p=>{const c=risk(p);return <details className="pool-row" key={p.address}><summary><span><strong>{p.name}</strong><small>{venue(p.dex)} · {short(p.address)}</small></span><span>{p.candles.length} bars</span><span className={c.distressed?'tag amber':'tag mint'}>{c.distressed?'Distressed':'Survivor'}</span></summary>
  <div className="pool-info"><dl><dt>Pool address</dt><dd>{p.address}</dd><dt>Base mint</dt><dd>{p.base}</dd><dt>Quote mint</dt><dd>{p.quote}</dd><dt>Observed dates</dt><dd>{p.candles.length?day(p.candles[0][0])+' to '+day(p.candles.at(-1)![0]):'No observed candles in this verified window'}</dd><dt>Captured TVL</dt><dd>{usd(p.reserveUsd)}</dd><dt>Full-capture close drawdown</dt><dd>{pct(-c.drawdown)}</dd><dt>Window close drawdown</dt><dd>{c.windowDrawdown===null?'Insufficient observations':pct(-c.windowDrawdown)}</dd><dt>Membership evidence</dt><dd>{c.reason}</dd></dl>
  {p.sources.map((s,i)=><div className="source" key={i}><a href={s.url} target="_blank" rel="noreferrer">{i===0?'Pool metadata':'OHLCV response'}</a><span>{s.capturedUTC}</span><code>SHA-256 {s.sha256}</code></div>)}</div></details>;})}</div></>;
}
export function Orders({rows}:{rows:Order[]}) {
  const [filter,set]=useState('All'),[page,setPage]=useState(0);
  const data=rows.filter(r=>filter==='All'||(filter==='Filled'?r.status==='FILLED':r.status!=='FILLED'));
  const limit=6,last=Math.max(0,Math.ceil(data.length/limit)-1),pg=Math.min(page,last);
  return <section className="panel orders"><div className="panel-head"><div><h2>Order ledger</h2><p>{data.length} intents · select a row for fill evidence</p></div><select aria-label="Order status" value={filter} onChange={e=>{set(e.target.value);setPage(0);}}>{['All','Filled','Blocked'].map(x=><option key={x}>{x}</option>)}</select></div>
  {data.slice(pg*limit,(pg+1)*limit).map((o,i)=><details className="order" key={o.pool+o.time+o.side+i}><summary><time>{day(o.time)}</time><strong>{o.pair}</strong><span>{venue(o.venue)}</span><span className={o.status==='FILLED'?'good':'warn'}>{o.status==='FILLED'?o.side:'Blocked'}</span></summary>
  <div className="pool-info"><dl>{Object.entries({Pool:o.pool,Result:o.status,Rule:o.reason,'Candle opens UTC':stamp(o.barTime),'Signal candle opens UTC':o.signalBarTime===null?'—':stamp(o.signalBarTime),'Signal known UTC':o.signalTime===null?'Scheduled horizon':stamp(o.signalTime),'Modeled fill / intent UTC':stamp(o.time),'Execution boundary':o.timing,'Liquidity warning':o.liquidityWarning??'—','Unobserved bars before fill':o.missingDepthBars,'Candle index':o.barIndex,'Entry candle':o.entryBar??'—','Entry UTC':o.entryTime===null?'—':stamp(o.entryTime),'Reference USD':num(o.mid,8),'Execution USD':num(o.execution,8),'Units filled':num(o.units,8),'Intended USD':usd(o.intendedUsd),'Depth USD':usd(o.depthUsd),'Reserve used':o.reserveUsePct===null?'—':num(o.reserveUsePct)+'%','Impact bps':num(o.slipBps),'Slippage USD':usd(o.slipUsd,5),'DEX fee USD':usd(o.dexFeeUsd,5),'Base fee USD':usd(o.baseFeeUsd,7),'Priority USD':usd(o.priorityFeeUsd,7),'Closed P&L':usd(o.pnlUsd)}).map(([k,v])=><div className="dl-pair" key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl><p className="order-credit"><a href={creditUrl} rel="noreferrer" target="_blank">{credit}</a></p></div></details>)}
  {!data.length&&<p className="empty">No matching orders in this cohort.</p>}
  <div className="pager"><button disabled={pg===0} onClick={()=>setPage(pg-1)}>Previous</button><span>{pg+1} / {last+1}</span><button disabled={pg===last} onClick={()=>setPage(pg+1)}>Next</button></div></section>;
}
