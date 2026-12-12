import { useState } from 'react';
import { checkParams, strategyNames } from '../core/types.ts';
import type { Params } from '../core/types.ts';
type Dates={from:string;through:string};
export function Controls({params:draft,set,onApply,edited,revert,windowDraft,setWindowDraft,limits}:{
  revert:()=>void;params:Params;set:(p:Params)=>void;onApply:(p:Params)=>void;edited:boolean;windowDraft:Dates;setWindowDraft:(d:Dates)=>void;limits:Dates|null
}) {
  const [error,setError]=useState(''),[saved,mark]=useState(false);
  const fields:[keyof Params,string,number][]=[['positionUsd','Order budget · USD',1],['sleeveUsd','Capital per pool · USD',1],
    ['feeBps','DEX fee · bps',1],['stopPct','Stop from cost · %',1],['priorityLamports','Priority · lamports',1],['solUsd','Fee conversion · $/SOL',0.1],
    ['depthFactor','Depth / prior volume',0.1],['maxReservePct','Reserve limit · %',0.1],['staleBars','Zero mark after · bars',1]];
  const change=(p:Partial<Params>)=>{set({...draft,...p});mark(false);setError('');};
  return <form className="panel control" onSubmit={e=>{e.preventDefault();try{checkParams(draft);onApply({...draft});mark(true);setError('');}
    catch(err){setError((err as Error).message);}}}><div className="panel-head"><h2>Execution assumptions</h2></div>
  <label>Strategy<select aria-label="Strategy" value={draft.strategy} onChange={e=>change({strategy:e.target.value as Params['strategy']})}>{Object.entries(strategyNames).map(([v,s])=><option key={v} value={v}>{s}</option>)}</select></label>
  <div className="fields">{fields.slice(0,4).map(field)}</div>
  <details><summary>Depth &amp; network fees</summary><label>Slippage model<select aria-label="Slippage model" value={draft.impactModel} onChange={e=>change({impactModel:e.target.value as Params['impactModel']})}><option value="xyk">Constant product</option><option value="linear">Linear depth stress</option></select></label><div className="fields">{fields.slice(4).map(field)}</div>
  <p>One side of reserve is modeled from the previous observed bar’s USD volume. Base fee is 5,000 lamports per fill.</p></details>
  {limits&&<details><summary>Replay window · UTC</summary><div className="fields">
  <label>From (inclusive)<input type="date" required min={limits.from} max={limits.through} value={windowDraft.from} onChange={e=>{setWindowDraft({...windowDraft,from:e.target.value});setError('');}}/></label>
  <label>Through (inclusive)<input type="date" required min={limits.from} max={limits.through} value={windowDraft.through} onChange={e=>{setWindowDraft({...windowDraft,through:e.target.value});setError('');}}/></label></div>
  <button type="button" onClick={()=>{setWindowDraft(limits);setError('');}}>Use full capture</button></details>}
  <div className="apply-row"><button className="primary" type="submit">Apply assumptions</button>
    {edited&&<button type="button" onClick={revert}>Revert</button>}</div><div className="feedback" role="status">{error || (edited?'Unapplied inputs.':saved?'Applied to both cohorts.':'')}</div></form>;
  function field([key,title,step]:[keyof Params,string,number]) {
    const value=draft[key] as number, nudge=key==='positionUsd'?10:key==='feeBps'?1:0;
    const adjust=(direction:number)=>change({[key]:Math.round((value+nudge*direction)*1e6)/1e6});
    return <div className="field" key={key}><label htmlFor={key}>{title}</label>
      <div className={nudge?'stepper'+(String(value).length>8?' wide':''):''}>
        {!!nudge&&<button type="button" aria-label={'Decrease '+title} disabled={!Number.isFinite(value)||value<nudge+(key==='positionUsd' ? .01 : 0)} onClick={()=>adjust(-1)}>−</button>}
        <input id={key} type="number" required step="any" inputMode={step===1?'numeric':'decimal'} value={Number.isFinite(value)?value:''}
          onChange={e=>change({[key]:e.target.value===''?NaN:Number(e.target.value)})}/>
        {!!nudge&&<button type="button" aria-label={'Increase '+title} disabled={!Number.isFinite(value)||value+nudge>(key==='positionUsd'?draft.sleeveUsd:1000)} onClick={()=>adjust(1)}>+</button>}
      </div></div>;
  }
}
