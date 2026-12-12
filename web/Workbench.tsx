import { useRef } from 'react';
import { defaults, dayStart, replayWindow, strategyNames } from '../core/types.ts';
import type { Dataset, Params } from '../core/types.ts';
import type { Replay } from '../core/backtest.ts';
import { formatReport } from '../core/report.ts';
import type { Validation, ReportFormat } from '../core/report.ts';
import { day } from './format.ts';

const icons={
  base:'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  depth:'M3 5h4v5h5v4h5v5h4M3 10v9h9',
  trend:'M3 17l6-6 4 4 8-9M15 6h6v6',
  gap:'M5 5h14a2 2 0 0 1 2 2v12H3V7a2 2 0 0 1 2-2M8 3v4m8-4v4M3 10h18m-13 4h2m4 0h2',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  verify:'M12 2 4 5v6c0 5 5 9 8 11 3-2 8-6 8-11V5zM8.5 11.5l2.5 2.5 5-5',
  sun:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
  moon:'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z',
  pin:'M9 3h10m-8 0-2 7-4 3 13 3-2-5 2-8M11 15l-2 6',
  close:'M6 6l12 12M18 6 6 18',
  check:'M4 12l5 5L20 6',
  caret:'M6 9l6 6 6-6'
};
export function Icon({name}:{name:keyof typeof icons}) {
  return <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]}/></svg>;
}

const presets=[
  {name:'Base case',icon:'base',params:defaults,description:'DCA · 50% of prior volume as depth'},
  {name:'Thin depth',icon:'depth',params:{...defaults,depthFactor:.005},description:'DCA · 0.5% of prior volume as depth'},
  {name:'Breakout',icon:'trend',params:{...defaults,strategy:'momentum'},description:'Momentum · five-close breakout'},
  {name:'Data gap',icon:'gap',params:defaults,description:'12–16 Oct · one venue without candles'}
] as const;
export const sameParams=(a:Params,b:Params)=>(Object.keys(defaults) as (keyof Params)[]).every(k=>a[k]===b[k]);
const gapStart=dayStart('2026-10-12'),gapEnd=dayStart('2026-10-17');
export function Presets({origin,ds,params,choose}:{
  origin:Dataset;ds:Dataset;params:Params;choose:(next:Dataset,p:Params)=>void
}) {
  const selected=presets.find(p=>sameParams(params,p.params) && (p.icon==='gap'?
    ds.start===gapStart && ds.endExclusive===gapEnd:ds.start===origin.start && ds.endExclusive===origin.endExclusive));
  return <div className="preset-row">
    <div className="presets" role="group" aria-label="Scenario presets">
      {presets.map(p=><button key={p.name} aria-pressed={p===selected} title={p.description}
        onClick={()=>choose(p.icon==='gap'?replayWindow(origin,gapStart,gapEnd):origin,p.params)}>
        <Icon name={p.icon}/>{p.name}</button>)}
    </div>
    <span>{selected?.description??'Custom · '+params.depthFactor*100+'% of prior volume as depth'}</span>
  </div>;
}

export function Spark({result,series}:{result:Replay;series:'all'|'survivors'|'gap'}) {
  const {all,survivors}=result;
  if (!survivors && series!=='all') return null;
  const values=all.curve.map((point,i)=>{
    const a=point.equity/all.capital;
    if (series==='all') return a;
    const b=survivors!.curve[i].equity/survivors!.capital;
    return series==='gap'?b-a:b;
  });
  const low=Math.min(...values),range=Math.max(...values)-low;
  const points=values.map((v,i)=>(1+106*i/(values.length-1)).toFixed(2)+','+(range?38-34*(v-low)/range:20).toFixed(2));
  return <svg className={'spark '+series} viewBox="0 0 108 42" aria-hidden="true">
    <path d={'M'+points.join(' L')+' L107 42 H1Z'} fill="currentColor" opacity=".09"/>
    <polyline points={points.join(' ')} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" fill="none"/>
  </svg>;
}

function displayChange(unit:string,value:number|null,absolute:boolean) {
  if (value===null) return '—';
  const sign=absolute || value===0?'':value>0?'+':'−';
  const n=absolute?value:Math.abs(value);
  if (unit==='USD') return sign+'$'+n.toFixed(2);
  return sign+n.toFixed(unit==='count'?0:2)+(unit==='pp'?(absolute?'%':' pp'):'');
}

export function Comparison({report,pin,disabled}:{report:Validation;pin:(p:Params)=>void;disabled:boolean}) {
  const {params,baseline,comparison}=report;
  const pinned=!sameParams(baseline,defaults), unchanged=sameParams(params,baseline);
  return <section className="compare panel" aria-label="Same-window comparison">
    <div className="compare-title"><h2>All pools {unchanged?'·':'vs.'} {pinned?'pinned run':'base case'}</h2>
      <p>{unchanged?'Reference values · same window':pinned?strategyNames[baseline.strategy]+' · $'+baseline.positionUsd+' per order':'Same dates · change from defaults'}</p>
    </div>
    <div className="deltas">{comparison.slice(0,4).map(({field,unit,deltaUnit,delta,baseline})=>
      <div key={field} title={'Reference '+baseline+' '+unit}><small>{field}</small>
        <b>{displayChange(deltaUnit,unchanged?baseline:delta,unchanged)}</b></div>)}</div>
    <div className="pin-actions">
      <button disabled={disabled || sameParams(params,baseline)} onClick={()=>pin(params)}><Icon name="pin"/>Pin current</button>
      {pinned&&<button onClick={()=>pin(defaults)}>Reset reference</button>}
    </div>
  </section>;
}

export function saveFile(name:string,body:string,format:string) {
  const url=URL.createObjectURL(new Blob([body],{type:format})),a=document.createElement('a');
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
const formats={json:'application/json',md:'text/markdown',csv:'text/csv'};
export function Report({report,disabled}:{report:Validation;disabled:boolean}) {
  const ref=useRef<HTMLDialogElement>(null);
  const {summary,checks}=report;
  function download(format:ReportFormat) {
    if (!disabled) saveFile('poolreplay-validation.'+format,formatReport(report,format),formats[format]);
  }
  return <>
    <button className="primary report-open" disabled={disabled} aria-haspopup="dialog" onClick={()=>ref.current?.showModal()}>
      <Icon name="verify"/>Validation report</button>
    <dialog className="validation" ref={ref} aria-labelledby="report-heading">
      <div className="panel-head"><h2 id="report-heading">Validation report</h2>
        <button aria-label="Close report" onClick={()=>ref.current?.close()}><Icon name="close"/></button></div>
      <div className="report-meta"><b className={summary.status==='PASS'?'good':'warn'}>{summary.status}</b>
        <span>{checks.filter(c=>c.passed).length} / {checks.length} checks · {summary.candles} candles</span></div>
      <div className="report-dates">{day(Date.parse(summary.start)/1000)} — {day(Date.parse(summary.endExclusive)/1000-summary.intervalSeconds)} UTC</div>
      <ul>{checks.map(c=><li key={c.name}><span className={c.passed?'good':'warn'} aria-label={c.passed?'Passed':'Failed'}>
        <Icon name={c.passed?'check':'close'}/></span><div><strong>{c.name}</strong><small>{c.evidence}</small></div></li>)}</ul>
      <div className="report-files">{(['json','md','csv'] as const).map(ext=>
        <button key={ext} disabled={disabled} onClick={()=>download(ext)}><Icon name="download"/>{ext==='md'?'Markdown':ext.toUpperCase()}</button>)}</div>
    </dialog>
  </>;
}
