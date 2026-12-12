import { useId, useState, useRef, useEffect } from 'react';
import { equityIndex, type Replay } from '../core/backtest.ts';
import { num, stamp } from './format.ts';
export function Chart({result,frame}:{result:Replay;frame:number}) {
  const [lens,setLens]=useState<'equity'|'drawdown'>('equity'),[cursor,setCursor]=useState<number|null>(null);
  const chartRef=useRef<SVGSVGElement>(null),[width,setWidth]=useState(780);
  useEffect(()=>{const el=chartRef.current;if(!el)return;const obs=new ResizeObserver(()=>setWidth(Math.max(200,el.clientWidth)));obs.observe(el);return ()=>obs.disconnect();},[]);
  const id=useId().replaceAll(':',''), a=result.all,b=result.survivors;
  function data(s:typeof a) {let peak=s.capital;return s.curve.map(pt=>{peak=Math.max(peak,pt.equity);return lens==='equity'?equityIndex(pt.equity,s.capital):100*(pt.equity/peak-1);});}
  const one=data(a),two=b?data(b):[], values=[...one,...two,lens==='equity'?100:0],rawMin=Math.min(...values),rawMax=Math.max(...values);
  const step=Math.max((rawMax-rawMin)/3,0.001);const power=10**Math.floor(Math.log10(step));
  const tick=[1,2,2.5,5,10].map(x=>x*power).find(x=>x>=step)??10*power;
  const low=Math.floor(rawMin/tick)*tick, high=Math.max(low+tick,Math.ceil(rawMax/tick)*tick);
  const ticks=Array.from({length:Math.round((high-low)/tick)+1},(_,i)=>low+i*tick);
  const digits=Math.max(0,Math.min(10,-Math.floor(Math.log10(tick))+(tick/power===2.5?1:0)));
  const w=width,h=width<450?185:220,l=Math.max(38,...ticks.map(t=>num(t,digits).length*7+10)),r=10,top=12,bottom=26;
  const labelCount=Math.min(one.length,Math.max(2,Math.min(5,Math.floor((w-l-r)/(frame===1?90:68)))));
  const indexes=Array.from({length:labelCount},(_,i)=>Math.round(i*(one.length-1)/(labelCount-1)));
  const x=(i:number)=>l+i/(one.length-1)*(w-l-r),y=(v:number)=>h-bottom-(v-low)/(high-low)*(h-top-bottom);
  const path=(s:number[])=>s.map((v,i)=>(i?'L':'M')+x(i).toFixed(2)+' '+y(v).toFixed(2)).join(' ');
  const ci=cursor===null?null:Math.min(cursor,one.length-1);
  const label=(i:number)=>{const d=new Date(a.curve[i].time*1000);return frame>=86400?d.toLocaleDateString('en-GB',{month:'short',day:'numeric',timeZone:'UTC'}):d.toISOString().slice(11,frame===1?19:16);};
  return <section className="panel chart-panel"><div className="panel-head"><div><h2>Equity comparison</h2><p>{lens==='equity'?'Indexed to 100':'From running peak'} · {a.curve.length} {frame===86400?'daily':''} closes · UTC</p></div><div className="seg"><button aria-pressed={lens==='equity'} onClick={()=>setLens('equity')}>Equity</button><button aria-pressed={lens==='drawdown'} onClick={()=>setLens('drawdown')}>Drawdown</button></div></div>
  <div className="chart-read"><span><i className="swatch all"/>All pools</span><span><i className="swatch only"/>Survivors only</span><strong>{ci===null?'':stamp(a.curve[ci].time)+' UTC'}</strong></div>
  <svg ref={chartRef} className="chart" viewBox={'0 0 '+w+' '+h} preserveAspectRatio="none" role="slider" tabIndex={0} aria-label="Inspect historical equity curves" aria-valuemin={0} aria-valuemax={one.length-1} aria-valuenow={ci??one.length-1}
  aria-valuetext={ci===null?'End of window':label(ci)+' all '+num(one[ci])+' survivors '+num(two[ci])}
  onPointerMove={e=>{const rect=e.currentTarget.getBoundingClientRect();const fraction=((e.clientX-rect.left)/rect.width*w-l)/(w-l-r);
    setCursor(Math.max(0,Math.min(one.length-1,Math.round(fraction*(one.length-1)))));}}
  onPointerLeave={()=>setCursor(null)} onKeyDown={e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();setCursor(e.key==='Home'?0:e.key==='End'?one.length-1:Math.max(0,Math.min(one.length-1,(ci??one.length-1)+(e.key==='ArrowLeft'?-1:1))));}}}>
  <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop stopColor="var(--a)" stopOpacity=".24"/><stop offset="1" stopColor="var(--a)" stopOpacity=".015"/></linearGradient></defs>
  {ticks.map(t=><g key={t}><line x1={l} x2={w-r} y1={y(t)} y2={y(t)} className="gridline"/><text x={l-7} y={y(t)+4} textAnchor="end">{num(t,digits)}</text></g>)}
  <path d={path(one)+' L'+x(one.length-1)+' '+(h-bottom)+' L'+l+' '+(h-bottom)+' Z'} fill={'url(#'+id+')'}/>
  {two.length>0&&<path d={path(two)} className="line only"/>}<path d={path(one)} className="line all"/>
  {indexes.map(i=><text key={i} x={x(i)} y={h-5} textAnchor={i===0?'start':i===one.length-1?'end':'middle'}>{label(i)}</text>)}
  {ci!==null&&<g><line x1={x(ci)} x2={x(ci)} y1={top} y2={h-bottom} className="cursor"/><circle cx={x(ci)} cy={y(one[ci])} r="4" fill="var(--a)"/>{two.length>0&&<circle cx={x(ci)} cy={y(two[ci])} r="4" fill="var(--b)"/>}</g>}</svg>
  <div className="chart-foot"><span>{ci===null?'Inspect with pointer or keys':label(ci)+' UTC'}</span><span>All <b>{num(one[ci??one.length-1])}</b> · Survivors <b>{num(two[ci??one.length-1])}</b></span></div></section>;
}
