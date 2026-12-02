import { JUP, SOL, USDC } from '../core/types.ts';
import type { Pool } from '../core/types.ts';
import { lpCompare } from '../core/lp.ts';
import type { LPParams } from '../core/lp.ts';
import { usd, pct, num, venue, compact, day } from './format.ts';
export function LP({params,setParams,base,setBase,results,issues,pools}:{pools:Pool[];issues:{pool:string;reason:string}[];params:LPParams;setParams:(value:LPParams)=>void;base:string;setBase:(v:string)=>void;results:ReturnType<typeof lpCompare>}) {
  const labels=new Map([[SOL,'SOL / USDC'],[JUP,'JUP / USDC']]);
  for(const pool of pools) if(pool.quote===USDC&&!labels.has(pool.base))labels.set(pool.base,pool.name);
  function input(key:'capital'|'feeBps'|'widthPct'|'protocolPct',title:string,min:number,max:number) {
    const value=params[key];
    return <label>{title}<input type="number" required value={Number.isFinite(value)?value:''} min={min} max={max} step="any"
      aria-invalid={!Number.isFinite(value)||value<min||value>max}
      onChange={e=>setParams({...params,[key]:e.currentTarget.valueAsNumber})}/></label>;
  }
  return <><div className="page-title"><div><h1>LP fee vs. IL lab</h1><p>Compare the same token mints across venues against holding the entry inventory.</p></div></div>
  <div className="lab-layout"><div className="panel"><div className="panel-head"><div><h2>Venue comparison</h2><p>{results.length?day(results[0].start)+' — '+day(results[0].end)+' UTC':'No matching captured pools'}</p></div><label className="inline-label">Pair<select aria-label="Pair" value={base} onChange={e=>setBase(e.target.value)}>{[...labels].map(([mint,label])=><option key={mint} value={mint}>{label}</option>)}</select></label></div>
  {issues.map(i=><p key={i.pool} className="lp-issue">{i.pool?i.pool.slice(0,8)+'… · ':''}{i.reason}</p>)}
  {results.map(row=><article className="venue-row" key={row.pool}><div className="venue-head"><div><h3>{venue(row.venue)}</h3><small>{row.bars} observed bars · ${compact(row.volume)} volume</small></div><div className="net"><small>Net vs hold</small><strong className={row.netVsHold>=0?'good':'warn'}>{usd(row.netVsHold)}</strong></div></div>
  <div className="lp-numbers"><span>Modeled fees<b>{usd(row.feeUsd)}</b></span><span>IL vs hold<b>{usd(row.divergenceUsd)} <small>({pct(row.ilFraction)})</small></b></span><span>Break-even volume<b>{row.breakEvenVolume===null?'Unreachable':'$'+compact(row.breakEvenVolume)}</b></span><span>Closes outside<b>{pct(row.outsideFraction,1)}</b></span></div>
  <details><summary>Inventory &amp; range detail</summary><p>Calendar time outside can range from {pct(row.outsideTimeLower,1)} to {pct(row.outsideTimeUpper,1)}. {row.crossingBars} bars crossed a boundary and {row.missingBars} clock intervals lack observations. Fee bounds on observed volume at the assumed rate and liquidity share are {usd(row.feeLowerUsd)}–{usd(row.feeUpperUsd)}.</p><p>Entry {usd(row.entry,4)} · exit {usd(row.exit,4)} · HODL {usd(row.hodlValue)} · LP before fees {usd(row.inventoryValue)} · P&amp;L vs principal {usd(row.netPnl)}. Estimated liquidity share {pct(row.share,4)} on captured TVL ${compact(row.reserveUsd)}. Eligible volume ${compact(row.eligibleVolume)}. {row.lower===null?'Full price range.':'Bounds '+usd(row.lower,4)+' to '+usd(row.upper,4)+'; concentration '+num(row.concentration)+'×.'}</p></details></article>)}
  </div><aside className="panel control"><div className="panel-head"><h2>Planner assumptions</h2></div><label>Liquidity shape<select aria-label="Liquidity shape" value={params.mode} onChange={e=>setParams({...params,mode:e.target.value as LPParams['mode']})}><option value="full">Full-range constant product</option><option value="range">Concentrated interval</option></select></label><div className="fields">{input('capital','LP capital · USD',0.01,1e9)}{input('feeBps','Assumed fee · bps',0,1000)}{input('widthPct','Upper width · %',0.01,10000)}{input('protocolPct','Protocol share · %',0,100)}</div>
  <div className="note"><h3>Measured</h3><p>USD volume and base-token OHLCV. Venues share observed start and end bars.</p><h3>Modeled</h3><p>Constant captured TVL, USDC at $1, user fee tier and active liquidity share. Range accrual uses observed bar closes. High/low data bounds time outside. Missing intervals have unknown occupancy.</p></div></aside></div></>;
}
