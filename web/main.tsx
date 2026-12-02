import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import frozenFile from '../data/solana_pools_snapshot_20261202.json';
import { credit,creditUrl,defaults,dayStart,replayWindow,risk,SOL,USDC,strategyNames,terminalUrl } from '../core/types.ts';
import type { Dataset,Params } from '../core/types.ts';
import { replay } from '../core/backtest.ts';
import { planPair, lpDefaults } from '../core/lp.ts';
import { statements,csv } from '../core/export.ts';
import { Chart } from './Chart.tsx';
import { Controls } from './Controls.tsx';
import { PoolLedger, Orders } from './Ledger.tsx';
import { Live } from './Live.tsx';
import { LP } from './LP.tsx';
import { day,num,pct,signed,usd } from './format.ts';
import './style.css';

const frozen=frozenFile as unknown as Dataset;
const tabs=['Replay','LP lab','Pool ledger','Live data'] as const;
type Tab=typeof tabs[number];
function download(name:string,body:string,format:string) {
  const url=URL.createObjectURL(new Blob([body],{type:format})),a=document.createElement('a');
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
function App() {
  const [tab,setTab]=useState<Tab>('Replay'),[light,setLight]=useState(false),[ds,setDataset]=useState(frozen);
  const [params,setParams]=useState<Params>(defaults),[focus,setFocus]=useState<'all'|'survivors'>('all');
  const [lp,setLP]=useState(lpDefaults),[base,setBase]=useState(SOL),[exports,showExports]=useState(false);
  const [origin,setOrigin]=useState(frozen),[draft,setDraft]=useState<Params>(defaults);
  const dates=(d:Dataset)=>({from:day(d.start),through:day(d.endExclusive-d.intervalSeconds)});
  const [windowDraft,setWindowDraft]=useState(dates(frozen));
  const edited=(Object.keys(params) as (keyof Params)[]).some(k=>params[k]!==draft[k]) ||
    (origin.source==='frozen' && (windowDraft.from!==dates(ds).from || windowDraft.through!==dates(ds).through));
  function apply(p:Params){
    const next=origin.source==='frozen'?replayWindow(origin,dayStart(windowDraft.from),dayStart(windowDraft.through)+86400):origin;
    setDataset(next);setParams(p);
  }
  function replaceData(next:Dataset){const first=next.pools.find(p=>p.quote===USDC);if(first)setBase(first.base);setOrigin(next);setDataset(next);setDraft(params);setWindowDraft(dates(next));}
  const result=useMemo(()=>replay(ds,params),[ds,params]);
  const lpView=useMemo(()=>{try{return {...planPair(ds.pools,base,lp,ds.intervalSeconds),error:''};}
    catch(e){return {rows:[],issues:[],error:(e as Error).message};}},[ds,lp,base]);
  const exportBlocked=edited || !!lpView.error;
  const all=result.all,only=result.survivors,active=focus==='all'?all:only,distressed=ds.pools.filter(p=>risk(p).distressed).length;
  const barCount=ds.pools.reduce((n,p)=>n+p.candles.length,0);
  function exportData(format:'json'|'csv') {
    if(exportBlocked)return;
    const tables=statements(ds,params,result,lp,lpView.rows,base,lpView.issues);
    download('poolreplay-statements.'+format,format==='json'?JSON.stringify(tables,null,2):csv(tables),format==='json'?'application/json':'text/csv');
    showExports(false);
  }
  const source=ds.source==='frozen'?'Frozen real capture':ds.source==='public'?'Live GeckoTerminal':'Live CoinGecko Analyst';
  const digit=(v:number|null|undefined)=>v==null?'—':signed(v*100)+'%';
  const costs=(r:typeof only)=><small className="score-costs">DEX <b>{usd(r?.dexFeeUsd)}</b> · Priority <b>{usd(r?.priorityFeeUsd,4)}</b> · Slippage <b>{usd(r?.slipUsd)}</b></small>;
  const costRows=(r:typeof only)=>r?[pct(r.totalReturn),pct(r.maxDrawdown),pct(r.winRate,1),num(r.sharpe),num(r.calmar),usd(r.dexFeeUsd,3),usd(r.baseFeeUsd,5),usd(r.priorityFeeUsd,5),usd(r.slipUsd,3),String(r.blocked),usd(r.endingCash),usd(r.markedInventoryUsd),String(r.unliquidatedPools)]:Array(13).fill('—');
  const metrics=['Total return','Maximum drawdown','Win rate · closed cycles','Sharpe · annualized','Calmar · annualized','DEX fees','Solana base fees','Solana priority fees','Slippage cost','Blocked order intents','Ending cash','Marked open inventory','Pools with open units'];
  const inc=costRows(all),exc=costRows(only);
  return <div className={'app '+(light?'light':'dark')}><header className="mast"><div className="mast-inner"><div className="brand"><span className="brand-mark" aria-hidden="true"><i/><i/><i/></span>Pool<span>Replay</span></div>
  <nav aria-label="Workspace">{tabs.map(t=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>{setTab(t);showExports(false);window.scrollTo(0,0);}}>{t}</button>)}</nav><button className="theme" onClick={()=>setLight(!light)} aria-label={light?'Switch to dark theme':'Switch to light theme'}>{light?'Dark theme':'Light theme'}</button></div></header>
  <main><div className="contextbar"><div><span className="source-indicator"/><strong>{source}</strong><span className="ctx-time">{ds.capturedUTC.replace('T',' ').slice(0,19)} UTC</span></div><div className="credits"><a href={creditUrl} target="_blank" rel="noreferrer">{credit}</a><a href={terminalUrl} target="_blank" rel="noreferrer">GeckoTerminal</a></div></div>
  {tab==='Replay'&&<><div className="page-title"><div><h1>Cohort replay</h1><p>{strategyNames[params.strategy]} <em> / </em> {day(ds.start)} — {day(ds.endExclusive-ds.intervalSeconds)} UTC</p></div>
  <div className="export"><button disabled={exportBlocked} aria-expanded={exports} onClick={()=>showExports(!exports)}>Export statements <span aria-hidden="true">⌄</span></button>{exports&&!exportBlocked&&<div className="export-menu"><button onClick={()=>exportData('json')}>Download JSON</button><button disabled={exportBlocked} onClick={()=>exportData('csv')}>Download CSV</button></div>}</div></div>
  {edited&&<p className="draft-warning" role="status">Results show the last applied inputs. Apply your edits to enable export.</p>}
  {lpView.error&&<p className="draft-warning">Correct the input in LP lab to export a complete statement.</p>}
  <div className="scoreboard"><article className="score"><div><i className="swatch all"/>All pools</div><strong className="good">{digit(all.totalReturn)}</strong><small>{all.poolCount} pools · Max DD <b>{pct(all.maxDrawdown)}</b></small>{costs(all)}</article>
  <article className="score"><div><i className="swatch only"/>Survivors only</div><strong className="warn">{digit(only?.totalReturn)}</strong><small>{only?.poolCount??0} pools · Max DD <b>{pct(only?.maxDrawdown)}</b></small>{costs(only)}</article>
  <article className="score spread"><div>Survivorship illusion gap</div><strong>{signed(result.gapPP)}<i> pp</i></strong><small>Survivors’ return minus all pools’ return</small></article></div>
  <div className="assumption-strip"><span>DEX <b>{params.feeBps} bps</b></span><span>Priority <b>{num(params.priorityLamports,0)} lamports</b></span><span>Base <b>5,000 lamports</b></span><span>Impact <b>{params.impactModel==='xyk'?'Constant product':'Linear'}</b></span><span>Order <b>{usd(params.positionUsd,0)}</b></span><span>Blocked intents <b>{all.blocked}</b></span></div>
  <div className="research-layout"><div className="stack"><Chart result={result} frame={ds.intervalSeconds}/>
  <section className="panel"><div className="panel-head"><div><h2>Risk &amp; execution costs</h2><p>Fixed {usd(params.sleeveUsd,0)} starting capital per pool. USD costs are cohort totals.</p></div></div>
  <table><thead><tr><th>Metric</th><th>All pools</th><th>Survivors</th></tr></thead><tbody>{metrics.map((m,i)=><tr key={m}><th>{m}</th><td>{inc[i]}</td><td>{exc[i]}</td></tr>)}</tbody></table></section></div>
  <aside className="stack"><Controls params={draft} set={setDraft} onApply={apply} edited={edited} windowDraft={windowDraft} setWindowDraft={setWindowDraft} limits={origin.source==='frozen'?dates(origin):null}/><section className="panel coverage"><h2>Universe coverage</h2><div className="coverage-count"><b>{ds.pools.length}</b> pools <span> / </span><b>{distressed}</b> distressed</div><p>{num(barCount,0)} observed candles. Each selected address keeps its cash sleeve through gaps. Distress uses full-capture drawdown ≥ 80% or captured TVL below $10,000. The universe is a selected sample.</p><button onClick={()=>{setTab('Pool ledger');window.scrollTo(0,0);}}>Inspect pool evidence</button></section></aside></div>
  <div className="cohort-filter"><h2>Trade inspection</h2><div className="seg"><button aria-pressed={focus==='all'} onClick={()=>setFocus('all')}>Include dead / collapsed</button><button aria-pressed={focus==='survivors'} onClick={()=>setFocus('survivors')}>Survivors only</button></div></div>
  <Orders rows={active?.orders??[]}/></>}
  {tab==='LP lab'&&<>{lpView.error&&<p className="draft-warning" role="alert">{lpView.error}. Correct this input to calculate and export.</p>}
  {edited&&<p className="draft-warning">Apply your pending replay inputs before exporting.</p>}<LP params={lp} setParams={setLP} base={base} setBase={setBase} results={lpView.rows} issues={lpView.issues} pools={ds.pools}/><div className="downloads"><button disabled={exportBlocked} onClick={()=>exportData('json')}>Download JSON</button><button disabled={exportBlocked} onClick={()=>exportData('csv')}>Download CSV</button></div></>}
  {tab==='Pool ledger'&&<PoolLedger ds={ds}/>}
  {tab==='Live data'&&<Live frozen={frozen} ds={ds} change={replaceData} openReplay={()=>setTab('Replay')}/>}
  <footer><strong>PoolReplay</strong><span>{ds.source==='frozen'?'Selected historical cohort':'User-selected live pool'} · Solana mainnet</span><a href={terminalUrl} target="_blank" rel="noreferrer">On-chain data provided by GeckoTerminal</a></footer></main></div>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>);
