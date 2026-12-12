import { baseLamports, SOL, USDC, credit, creditUrl, risk, terminalUrl, utc } from './types.ts';
import type { Dataset, Params, Scalar } from './types.ts';
import { equityIndex, type Replay } from './backtest.ts';
import type { LPParams, lpCompare } from './lp.ts';
export type Row=Record<string,Scalar>;
type Table=Record<string,Row[]>;
const sourceCredit={attribution:credit,attributionUrl:creditUrl,onchainUrl:terminalUrl};
export function lpStatements(lp:LPParams,planner:ReturnType<typeof lpCompare>,baseMint:string,issues:{pool:string;reason:string}[]) {
  return {parameters:[{...lp,baseMint,quoteMint:USDC,quoteUsd:1,shareBasis:'constant captured TVL',rangeActivity:'observed close in interval',
    bounds:'entry/(1+w) to entry*(1+w)',outsideTime:'OHLC envelope bounds on the common calendar; missing intervals are unknown',
    feeBounds:'observed volume only, using assumed fee and liquidity share',...sourceCredit}],
    lp:planner.map(v=>({...v,...sourceCredit})),issues:issues.map(i=>({...i,...sourceCredit}))};
}
export function statements(ds:Dataset,p:Params,result:Replay,lp:LPParams,planner:ReturnType<typeof lpCompare>,lpBaseMint:string=SOL,lpIssues:{pool:string;reason:string}[]=[]):Table {
  const sets=[['all',result.all],['survivors',result.survivors]] as const;
  const base=sourceCredit, lpTables=lpStatements(lp,planner,lpBaseMint,lpIssues);
  const policy={schemaVersion:'1.1',priceNumeraire:'USD-equivalent base token exposure; non-USDC routing and USD conversion costs excluded',
    clock:'barTime is candle open; signalTime is previous close boundary; time is modeled execution or NAV valuation boundary',signal:'previous observed close',orderFill:'next observed open; horizon close if available',
    depth:'previous observed USD volume × depthFactor; one-side USD proxy; reject after staleBars consecutive missing intervals',stalePolicy:'zero mark after staleBars; no invented exit',
    dcaIntervalObservedBars:7,signalLookbackObservedBars:5,reversionEntryBandPct:5,distressTvlUsd:10000,distressDrawdownPct:80,
    annualDays:365,riskFreeRate:0,sharpeDispersion:'sample standard deviation',stopReference:'all-in average entry cost',
    horizon:'sell at scheduled last close when a real bar exists and capacity permits; otherwise disclose residual mark',
    cohort:'capture TVL < 10000 USD or close peak-to-trough >= 80%',weight:'equal fixed-capital sleeves; cohort return divided by cohort initial capital',
    lpTvl:'capture TVL held constant; USDC = USD; venue fees and range are scenarios',baseLamports,...base};
  const rows:Table={parameters:[{source:ds.source,capturedUTC:ds.capturedUTC,start:utc(ds.start),endExclusive:utc(ds.endExclusive),intervalSeconds:ds.intervalSeconds,...p,...policy}],
    lpParameters:lpTables.parameters,lpIssues:lpTables.issues,summary:[],orders:[],equity:[],candles:[],pools:[],sources:[],terminalMarks:[],lp:lpTables.lp,
    comparison:[{gapPP:result.gapPP,...base}]};
  for (const [cohort,set] of sets) {
    if (!set) continue;
    const {curve,orders,marks,...metrics}=set;
    rows.summary.push({cohort,...metrics,...base});
    rows.orders.push(...orders.map(o=>({cohort,...o,utc:utc(o.time),...base})));
    rows.equity.push(...curve.map(b=>({cohort,...b,utc:utc(b.time),index100:equityIndex(b.equity,set.capital),...base})));
    rows.terminalMarks.push(...marks.map(b=>({cohort,...b,...base})));
  }
  for (const pool of ds.pools) {
    rows.pools.push({pool:pool.address,pair:pool.name,venue:pool.dex,base:pool.base,quote:pool.quote,reserveUsd:pool.reserveUsd,observedBars:pool.candles.length,historyStatus:pool.candles.length<2?'insufficient observations / cash sleeve':'observed',...risk(pool),...base});
    rows.sources.push(...pool.sources.map(s=>({pool:pool.address,...s,...base})));
    rows.candles.push(...pool.candles.map(([time,open,high,low,close,volumeUsd])=>({pool:pool.address,time,utc:utc(time),open,high,low,close,volumeUsd,...base})));
  }
  return rows;
}
// One row per JSON record. JSON-typed cells distinguish null, "" and absent properties.
export function csv(tables:Table) {
  const quote=(s:string)=>'"'+s.replaceAll('"','""')+'"';
  const keys=[...new Set(Object.values(tables).flatMap(rows=>rows.flatMap(row=>Object.keys(row))))];
  const lines=[['table','row','source_link',...keys].map(quote).join(',')];
  for (const [name,rows] of Object.entries(tables)) rows.forEach((row,i)=>{
    const cells=keys.map(k=>Object.hasOwn(row,k)?JSON.stringify(row[k]):'');
    lines.push([name,String(i),creditUrl,...cells].map(quote).join(','));
  });
  return lines.join('\r\n')+'\r\n';
}
export function csvTable(rows:Row[]) {
  if (!rows.length) return 'attribution,attributionUrl\r\n';
  const keys=[...new Set(rows.flatMap(r=>Object.keys(r)))];
  // Values from external token symbols may start with spreadsheet formula prefixes.
  const quote=(s:string)=>'"'+s.replaceAll('"','""')+'"';
  return [keys.join(','),...rows.map(row=>keys.map(k=>{
    const v=row[k]; return quote(v==null?'':typeof v==='string' && /^[\t\r\n]|^\s*[=+@\-]/.test(v)?"'"+v:String(v));
  }).join(','))].join('\r\n')+'\r\n';
}
