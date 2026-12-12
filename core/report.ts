import { baseLamports, credit, creditUrl, terminalUrl, utc, validateDataset, risk } from './types.ts';
import type { Dataset, Params, Scalar } from './types.ts';
import type { Replay } from './backtest.ts';
import type { LPParams, planPair } from './lp.ts';
import { csvTable } from './export.ts';
import type { Row } from './export.ts';

// Pinned independently of the bundled bytes. A selected window still cites the full capture.
export const snapshotSHA256='a5e236d08303c6aacf406a31dd6d5b45596d917137164dd54322a49d7dcf0928';
export async function digestCapture(text:string) {
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

const near=(a:number,b:number)=>Number.isFinite(a) && Number.isFinite(b) &&
  Math.abs(a-b)<=1e-8+1e-12*Math.max(Math.abs(a),Math.abs(b));

export function compareRuns(current:Replay,reference:Replay) {
  const changes=(field:string,unit:string,read:(r:Replay)=>number|null)=>{
    const applied=read(current), baseline=read(reference);
    return {field,unit:unit==='pp' && field!=='Survivorship gap'?'%':unit,deltaUnit:unit,applied,baseline,delta:applied===null || baseline===null?null:applied-baseline};
  };
  return [
    changes('Net return','pp',r=>100*r.all.totalReturn),
    changes('Max drawdown','pp',r=>100*r.all.maxDrawdown),
    changes('Slippage','USD',r=>r.all.slipUsd),
    changes('Blocked orders','count',r=>r.all.blocked),
    changes('Survivor return','pp',r=>r.survivors?100*r.survivors.totalReturn:null),
    changes('Survivorship gap','pp',r=>r.gapPP),
    changes('Filled orders','count',r=>r.all.orders.length-r.all.blocked),
    changes('DEX fees','USD',r=>r.all.dexFeeUsd),
    changes('Network fees','USD',r=>r.all.baseFeeUsd+r.all.priorityFeeUsd),
    changes('Final NAV','USD',r=>r.all.curve.at(-1)!.equity)
  ];
}

interface Inputs {
  ds:Dataset; params:Params; result:Replay; baseline:Params; reference:Replay;
  lp:LPParams; baseMint:string; plan:ReturnType<typeof planPair>; digest:string|null;
}
export function validationReport({ds,params,result,baseline,reference,lp,baseMint,plan,digest}:Inputs) {
  const intervals=(ds.endExclusive-ds.start)/ds.intervalSeconds;
  const coverage=ds.pools.map(p=>({
    pool:p.address,observed:p.candles.length,missing:intervals-p.candles.length,
    receipts:p.sources.length,distressed:risk(p).distressed
  }));
  const candles=coverage.reduce((n,p)=>n+p.observed,0);
  const checks:{name:string;passed:boolean;evidence:string}[]=[];
  const check=(name:string,passed:boolean,evidence:string)=>checks.push({name,passed,evidence});
  if (ds.source==='frozen') check('Snapshot SHA-256',digest===snapshotSHA256,'Full bundled capture');
  let valid=true;
  try {validateDataset(ds);} catch {valid=false;}
  check('OHLCV calendar',valid,candles+' observations · '+(intervals*coverage.length-candles)+' missing pool intervals');
  check('Source receipts',ds.pools.every(p=>p.sources.some(s=>s.url.includes('/ohlcv/')) &&
    p.sources.every(s=>/^[a-f0-9]{64}$/.test(s.sha256))),coverage.reduce((n,p)=>n+p.receipts,0)+' SHA-256 references');
  const groups=result.survivors?[result.all,result.survivors]:[result.all];
  const survivors=coverage.filter(p=>!p.distressed).length;
  check('Cohort sizes',result.all.poolCount===ds.pools.length && (result.survivors?.poolCount??0)===survivors &&
    groups.every(g=>near(g.capital,g.poolCount*params.sleeveUsd)),coverage.length+' pools · '+survivors+' survivors');
  check('Equity timeline',groups.every(g=>g.curve.length===intervals && g.curve.every((point,i)=>
    point.barTime===ds.start+i*ds.intervalSeconds && point.time===point.barTime+ds.intervalSeconds &&
    Number.isFinite(point.equity) && point.equity>=0)),intervals+' close boundaries per cohort');
  const byPool=new Map(ds.pools.map(p=>[p.address,p.candles]));
  const orders=groups.flatMap(g=>g.orders);
  check('Order timing & depth',orders.every(o=>{
    const bars=byPool.get(o.pool), bar=bars?.[o.barIndex],prev=bars?.[o.barIndex-1];
    const terminal=o.reason==='HORIZON_CLOSE';
    return !!bar && !!prev && bar[0]===o.barTime && prev[0]===o.depthBarTime && near(o.depthUsd,prev[5]*params.depthFactor) &&
      (terminal?o.time===ds.endExclusive && o.time===bar[0]+ds.intervalSeconds && o.mid===bar[4] && o.signalTime===null:
        o.time===bar[0] && o.mid===bar[1] && o.signalTime===prev[0]+ds.intervalSeconds && o.signalTime<=o.time);
  }),orders.length+' intents across both cohorts');
  const rejected=orders.filter(o=>o.status!=='FILLED');
  check('Blocked orders',rejected.every(o=>o.units===0 && o.execution===null && o.pnlUsd===null &&
    o.dexFeeUsd===0 && o.baseFeeUsd===0 && o.priorityFeeUsd===0 && o.slipUsd===0) &&
    groups.every(g=>g.blocked===g.orders.filter(o=>o.status!=='FILLED').length),rejected.length+' rejected · zero-cost rule');
  const fills=orders.filter(o=>o.status==='FILLED');
  check('Fill accounting',fills.every(o=>{
    const net=o.intendedUsd-o.dexFeeUsd;
    const output=params.impactModel==='xyk'?net/(1+net/o.depthUsd):net*(1-net/o.depthUsd);
    return o.mid>0 && o.units>0 && o.execution!==null && o.execution>0 &&
      o.missingDepthBars<params.staleBars && !o.liquidityWarning &&
      o.intendedUsd/o.depthUsd<=params.maxReservePct/100+Number.EPSILON &&
      near(o.dexFeeUsd,o.intendedUsd*(params.feeBps/10000)) && near(o.baseFeeUsd,baseLamports*params.solUsd/1e9) &&
      near(o.priorityFeeUsd,params.priorityLamports*params.solUsd/1e9) && near(o.slipUsd+output,net) &&
      near(o.units*o.mid,o.side==='BUY'?output:o.intendedUsd) &&
      near(o.execution/o.mid,o.side==='BUY'?net/output:output/net);
  }),fills.length+' fills · price, units, fees & slippage');
  check('Ending NAV',groups.every(g=>{
    const nav=g.curve.at(-1)?.equity;
    return nav!==undefined && g.marks.length===g.poolCount && near(nav,g.endingCash+g.markedInventoryUsd) &&
      near(nav,g.marks.reduce((n,m)=>n+m.cash+m.markedUsd,0)) && near(nav/g.capital-1,g.totalReturn);
  }),'Cash + marked inventory');
  check('LP fee bounds',plan.rows.length>0 && plan.rows.every(r=>r.feeLowerUsd<=r.feeUsd && r.feeUsd<=r.feeUpperUsd &&
    r.outsideTimeLower<=r.outsideTimeUpper && near(r.netVsHold,r.divergenceUsd+r.feeUsd)),
    plan.rows.length+' venues · '+plan.issues.length+' exclusions');
  const summary={
    schema:'poolreplay.validation.v1',status:checks.every(c=>c.passed)?'PASS':'FAIL',
    source:ds.source,capturedUTC:ds.capturedUTC,start:utc(ds.start),endExclusive:utc(ds.endExclusive),
    intervalSeconds:ds.intervalSeconds,intervals,pools:ds.pools.length,candles,
    snapshotSHA256:ds.source==='frozen'?digest:null,expectedSHA256:ds.source==='frozen'?snapshotSHA256:null,
    attribution:credit,attributionUrl:creditUrl,onchainUrl:terminalUrl
  };
  return {summary,params,baseline,lp:{...lp,baseMint},checks,comparison:compareRuns(result,reference),coverage,lpIssues:plan.issues};
}
export type Validation=ReturnType<typeof validationReport>;
export type ReportFormat='json'|'md'|'csv';

function fields(row:Record<string,Scalar>) {return Object.entries(row).map(([field,value])=>({field,value}));}
export function formatReport(report:Validation,format:ReportFormat) {
  if (format==='json') return JSON.stringify(report,null,2)+'\n';
  const {summary,params,baseline,lp,checks,comparison,coverage,lpIssues}=report;
  const sections:Record<string,Row[]>={
    Overview:fields(summary),
    Checks:checks.map(({name,passed,evidence})=>({check:name,result:passed?'PASS':'FAIL',evidence})),
    'Same-window comparison':comparison,
    'Replay inputs':fields({...params}).map(({field,value})=>({field,applied:value,baseline:baseline[field as keyof Params]})),
    'LP inputs':fields(lp),Coverage:coverage,'LP exclusions':lpIssues
  };
  if (format==='csv') return csvTable(Object.entries(sections).flatMap(([section,rows])=>
    rows.map(row=>({section,...row,source_link:creditUrl,onchain_link:terminalUrl})))).replaceAll('\r\n','\n');
  const cell=(v:Scalar)=>v===null?'—':String(v).replaceAll('\\','\\\\').replaceAll('|','\\|')
    .replace(/[\r\n]+/g,' ').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const tables=Object.entries(sections).map(([section,rows])=>{
    if (!rows.length) return '';
    const keys=Object.keys(rows[0]);
    const line=(values:Scalar[])=>'| '+values.map(cell).join(' | ')+' |';
    return ['## '+section,'',line(keys),line(keys.map(()=>'---')),...rows.map(row=>line(keys.map(k=>row[k]))),''].join('\n');
  });
  return ['# PoolReplay validation · '+summary.status,'',
    '['+credit+']('+creditUrl+') · [On-chain data provided by GeckoTerminal]('+terminalUrl+')','',
    'Returns and drawdowns are percentages. Changes are applied minus baseline in percentage points (pp), USD or counts.','',
    ...tables].join('\n').trimEnd()+'\n';
}
