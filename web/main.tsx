import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import capture from '../data/solana_pools_snapshot_20261202.json?raw';
import { digestCapture, validationReport } from '../core/report.ts';
import { Icon, Presets, Comparison, Report, Spark, sameParams, saveFile } from './Workbench.tsx';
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

const frozen=JSON.parse(capture) as Dataset;
const fingerprint=digestCapture(capture).catch(()=>null);
const tabs=['Replay','LP lab','Pool ledger','Live data'] as const;
type Tab=typeof tabs[number];
function App() {
  const [digest,setDigest]=useState<string|null|undefined>(undefined);
  useEffect(()=>{void fingerprint.then(setDigest);},[]);
  const [baseline,pin]=useState<Params>(defaults);
  const [formKey,resetForm]=useState(0);
  const [tab,setTab]=useState<Tab>('Replay'),[light,setLight]=useState(false),[ds,setDataset]=useState(frozen);
  const [params,setParams]=useState<Params>(defaults),[focus,setFocus]=useState<'all'|'survivors'>('all');
  const [lp,setLP]=useState(lpDefaults),[base,setBase]=useState(SOL),[exports,showExports]=useState(false);
  const [origin,setOrigin]=useState(frozen),[draft,setDraft]=useState<Params>(defaults);
  const dates=(d:Dataset)=>({from:day(d.start),through:day(d.endExclusive-d.intervalSeconds)});
  const [windowDraft,setWindowDraft]=useState(dates(frozen));
  const edited=!sameParams(params,draft) ||
    (origin.source==='frozen' && (windowDraft.from!==dates(ds).from || windowDraft.through!==dates(ds).through));
  function apply(p:Params){
    const next=origin.source==='frozen'?replayWindow(origin,dayStart(windowDraft.from),dayStart(windowDraft.through)+86400):origin;
    // Validate the new path before replacing the last readable result.
    replay(next,p);
    setDataset(next);setParams(p);
  }
  function choose(next:Dataset,p:Params){
    setWindowDraft(dates(next));setDataset(next);setParams(p);setDraft(p);resetForm(k=>k+1);showExports(false);
  }
  function replaceData(next:Dataset){
    replay(next,params);replay(next,defaults);
    pin(defaults);const first=next.pools.find(p=>p.quote===USDC);if(first)setBase(first.base);setOrigin(next);setDataset(next);setDraft(params);setWindowDraft(dates(next));}
  const result=useMemo(()=>replay(ds,params),[ds,params]);
  const lpView=useMemo(()=>{try{return {...planPair(ds.pools,base,lp,ds.intervalSeconds),error:''};}
    catch(e){return {rows:[],issues:[],error:(e as Error).message};}},[ds,lp,base]);
  const exportBlocked=edited || !!lpView.error;
  const reference=useMemo(()=>replay(ds,baseline),[ds,baseline]);
  const report=useMemo(()=>validationReport({ds,params,result,baseline,reference,lp,baseMint:base,
    plan:lpView,digest:digest??null}),[ds,params,result,baseline,reference,lp,base,lpView,digest]);
  const all=result.all,only=result.survivors,active=focus==='all'?all:only,distressed=ds.pools.filter(p=>risk(p).distressed).length;
  const barCount=ds.pools.reduce((n,p)=>n+p.candles.length,0);
  function exportData(format:'json'|'csv') {
    if(exportBlocked)return;
    const tables=statements(ds,params,result,lp,lpView.rows,base,lpView.issues);
    saveFile('poolreplay-statements.'+format,format==='json'?JSON.stringify(tables,null,2):csv(tables),format==='json'?'application/json':'text/csv');
    showExports(false);
  }
  const source=ds.source==='frozen'?'Frozen capture':ds.source==='public'?'Live GeckoTerminal':'Live CoinGecko Analyst';
  const digit=(v:number|null|undefined)=>v==null?'—':signed(v*100)+'%';
  const costRows=(r:typeof only)=>r?[pct(r.totalReturn),pct(r.maxDrawdown),pct(r.winRate,1),num(r.sharpe),num(r.calmar),usd(r.dexFeeUsd,3),usd(r.baseFeeUsd,5),usd(r.priorityFeeUsd,5),usd(r.slipUsd,3),String(r.blocked),usd(r.endingCash),usd(r.markedInventoryUsd),String(r.unliquidatedPools)]:Array(13).fill('—');
  const metrics=['Total return','Maximum drawdown','Win rate · closed cycles','Sharpe · annualized','Calmar · annualized','DEX fees','Solana base fees','Solana priority fees','Slippage cost','Blocked order intents','Ending cash','Marked open inventory','Pools with open units'];
  const inc=costRows(all),exc=costRows(only);
  return <div className={'app '+(light?'light':'dark')}><header className="mast"><div className="mast-inner"><div className="brand"><span className="brand-mark" aria-hidden="true"><i/><i/><i/></span>Pool<span>Replay</span></div>
  <nav aria-label="Workspace">{tabs.map(t=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>{setTab(t);showExports(false);window.scrollTo(0,0);}}>{t}</button>)}</nav><div className="contextbar"><div><span className="source-indicator"/><strong>{source}</strong><span className="ctx-time">{ds.pools.length} pools · {num(barCount,0)} candles · Solana</span></div><div className="credits"><a href={creditUrl} target="_blank" rel="noreferrer">{credit}</a><a href={terminalUrl} target="_blank" rel="noreferrer">GeckoTerminal</a></div></div><button className="theme" onClick={()=>setLight(!light)} aria-label={light?'Switch to dark theme':'Switch to light theme'}><Icon name={light?'moon':'sun'}/></button></div></header>
  <main>
  {tab==='Replay'&&<><div className="page-title"><div><h1>Cohort replay</h1><p>{strategyNames[params.strategy]} <em> / </em> {day(ds.start)} — {day(ds.endExclusive-ds.intervalSeconds)} UTC</p></div>
  <div className="export-actions"><div className="export">
    <button disabled={exportBlocked} aria-expanded={exports&&!exportBlocked} onClick={()=>showExports(!exports)}>
      <Icon name="download"/>Export statements<Icon name="caret"/></button>
    {exports&&!exportBlocked&&<div className="export-menu"><button onClick={()=>exportData('json')}>Download JSON</button><button onClick={()=>exportData('csv')}>Download CSV</button></div>}
  </div><Report report={report} disabled={exportBlocked || digest===undefined}/></div></div>
  {origin.source==='frozen'&&<Presets origin={origin} ds={ds} params={params} choose={choose}/>}
  {edited&&<p className="draft-warning" role="status">Results show the last applied inputs. Apply your edits to enable export.</p>}
  {lpView.error&&<p className="draft-warning">Correct the input in LP lab to export a complete statement.</p>}
  <div className="scoreboard"><article className="score"><div><i className="swatch all"/>All pools</div><div className="value"><strong className="good">{digit(all.totalReturn)}</strong><Spark result={result} series="all"/></div><small>{all.poolCount} pools · Max DD <b>{pct(all.maxDrawdown)}</b><span className="blocked-count"> · {all.blocked} blocked</span></small></article>
  <article className="score"><div><i className="swatch only"/>Survivors only</div><div className="value"><strong className="warn">{digit(only?.totalReturn)}</strong><Spark result={result} series="survivors"/></div><small>{only?.poolCount??0} pools · Max DD <b>{pct(only?.maxDrawdown)}</b><span className="blocked-count"> · {only?.blocked??0} blocked</span></small></article>
  <article className="score spread"><div>Survivorship illusion gap</div><div className="value"><strong>{signed(result.gapPP)}{result.gapPP!==null&&<i> pp</i>}</strong><Spark result={result} series="gap"/></div><small>Survivors’ return minus all pools’ return</small></article></div>
  <div className="research-layout">
  <Comparison report={report} pin={pin} disabled={edited}/>
  <Chart result={result} frame={ds.intervalSeconds}/>
  <section className="panel risk-panel"><div className="panel-head"><div><h2>Risk &amp; execution costs</h2><p>Fixed {usd(params.sleeveUsd,0)} starting capital per pool. USD costs are cohort totals.</p></div></div>
  <table><thead><tr><th>Metric</th><th>All pools</th><th>Survivors</th></tr></thead><tbody>{metrics.map((m,i)=><tr key={m}><th>{m}</th><td>{inc[i]}</td><td>{exc[i]}</td></tr>)}</tbody></table></section>
  <Controls key={formKey} revert={()=>choose(ds,params)} params={draft} set={setDraft} onApply={apply} edited={edited} windowDraft={windowDraft} setWindowDraft={setWindowDraft} limits={origin.source==='frozen'?dates(origin):null}/><section className="panel coverage"><h2>Applied assumptions</h2>
  <div className="assumption-strip"><span>DEX <b>{params.feeBps} bps</b></span><span>Priority <b>{num(params.priorityLamports,0)} lamports</b></span><span>Base <b>5,000 lamports</b></span><span>Impact <b>{params.impactModel==='xyk'?'Constant product':'Linear'}</b></span><span>Order <b>{usd(params.positionUsd)}</b></span><span>Blocked intents <b>{all.blocked}</b></span></div>
  <h2>Universe coverage</h2><div className="coverage-count"><b>{ds.pools.length}</b> pools <span> / </span><b>{distressed}</b> distressed</div><p>Captured {ds.capturedUTC.replace('T',' ').slice(0,19)} UTC. {num(barCount,0)} observed candles. Each selected address keeps its cash sleeve through gaps. Distress uses full-capture drawdown ≥ 80% or captured TVL below $10,000. The universe is a selected sample.</p><button onClick={()=>{setTab('Pool ledger');window.scrollTo(0,0);}}>Inspect pool evidence</button></section></div>
  <div className="cohort-filter"><h2>Trade inspection</h2><div className="seg"><button aria-pressed={focus==='all'} onClick={()=>setFocus('all')}>Include dead / collapsed</button><button aria-pressed={focus==='survivors'} onClick={()=>setFocus('survivors')}>Survivors only</button></div></div>
  <Orders rows={active?.orders??[]}/></>}
  {tab==='LP lab'&&<>{lpView.error&&<p className="draft-warning" role="alert">{lpView.error}. Correct this input to calculate and export.</p>}
  {edited&&<p className="draft-warning">Apply your pending replay inputs before exporting.</p>}<LP params={lp} setParams={setLP} base={base} setBase={setBase} results={lpView.rows} issues={lpView.issues} pools={ds.pools}/><div className="downloads"><button disabled={exportBlocked} onClick={()=>exportData('json')}>Download JSON</button><button disabled={exportBlocked} onClick={()=>exportData('csv')}>Download CSV</button></div></>}
  {tab==='Pool ledger'&&<PoolLedger ds={ds}/>}
  {tab==='Live data'&&<Live frozen={frozen} ds={ds} change={replaceData} openReplay={()=>setTab('Replay')}/>}
  <footer><strong>PoolReplay</strong><span>{ds.source==='frozen'?'Selected historical cohort':'User-selected live pool'} · Solana mainnet</span><a href={terminalUrl} target="_blank" rel="noreferrer">On-chain data provided by GeckoTerminal</a></footer></main></div>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>);
