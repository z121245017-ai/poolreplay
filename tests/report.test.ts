import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { digestCapture, formatReport, snapshotSHA256, validationReport } from '../core/report.ts';
import { replay } from '../core/backtest.ts';
import { credit, creditUrl, dayStart, defaults, replayWindow, SOL, terminalUrl } from '../core/types.ts';
import type { Dataset } from '../core/types.ts';
import { lpDefaults, planPair } from '../core/lp.ts';

const bytes=readFileSync(new URL('../data/solana_pools_snapshot_20261202.json',import.meta.url),'utf8');
const capture:Dataset=JSON.parse(bytes);
function inputs(ds=capture) {
  const params={...defaults,depthFactor:.005};
  return {ds,params,result:replay(ds,params),baseline:defaults,reference:replay(ds),
    lp:lpDefaults,baseMint:SOL,plan:planPair(ds.pools,SOL,lpDefaults,ds.intervalSeconds),digest:snapshotSHA256};
}
describe('portable validation report',()=>{
  it('hashes exact source bytes, including the final newline',async()=>{
    expect(await digestCapture(bytes)).toBe(snapshotSHA256);
    expect(await digestCapture(bytes+' ')).not.toBe(snapshotSHA256);
  });
  it('reconciles a liquidity shock against the identical full calendar',()=>{
    const report=validationReport(inputs());
    expect(report.summary).toMatchObject({status:'PASS',intervals:150,candles:1278,pools:9});
    expect(report.comparison.find(c=>c.field==='Blocked orders')).toMatchObject({applied:125,baseline:55,delta:70});
    expect(report.comparison[0].delta).toBeCloseTo(-7.1166914438,8);
    expect(report.coverage.reduce((n,p)=>n+p.missing,0)).toBe(72);
  });
  it('binds a sparse report to the whole capture without inventing missing candles',()=>{
    const ds=replayWindow(capture,dayStart('2026-10-12'),dayStart('2026-10-17'));
    const r=validationReport(inputs(ds));
    expect(r.summary).toMatchObject({intervals:5,status:'PASS',snapshotSHA256});
    expect(r.coverage.find(p=>p.observed===0)).toMatchObject({missing:5,distressed:true});
    expect(r.comparison[0].baseline).toBeCloseTo(-.33023906655,9);
  });
  it('keeps undefined survivor metrics distinct from a zero return',()=>{
    const ds={...capture,pools:capture.pools.slice(-3)};
    const r=validationReport(inputs(ds));
    expect(r.comparison.find(c=>c.field==='Survivor return')).toMatchObject({applied:null,baseline:null,delta:null});
    expect(formatReport(r,'md')).toContain('—');
  });
  it('does not attach a frozen digest to a live source',()=>{
    const data=inputs({...capture,source:'public'});
    const report=validationReport(data);
    expect(report.summary.snapshotSHA256).toBeNull();
    expect(formatReport(report,'json')).not.toContain(snapshotSHA256);
  });
  const mutate:Record<string,(i:ReturnType<typeof inputs>)=>void>={
    'Snapshot SHA-256':i=>{i.digest='0'.repeat(64);},
    'Source receipts':i=>{i.ds.pools[0].sources[0].sha256='incorrect';},
    'OHLCV calendar':i=>{i.ds.pools[0].candles[0][0]++;},
    'Cohort sizes':i=>{i.result.all.poolCount++;},
    'Equity timeline':i=>{i.result.all.curve[1].time--;},
    'Order timing & depth':i=>{i.result.all.orders[0].depthBarTime=null;},
    'Blocked orders':i=>{i.result.all.orders.find(o=>o.status!=='FILLED')!.baseFeeUsd=.01;},
    'Fill accounting':i=>{i.result.all.orders.find(o=>o.status==='FILLED')!.slipUsd+=10;},
    'Ending NAV':i=>{i.result.all.marks[0].cash++;},
    'LP fee bounds':i=>{i.plan.rows[0].feeUpperUsd=-1;}
  };
  for (const [name,corrupt] of Object.entries(mutate)) it('fails closed after corruption of '+name,()=>{
    const data=inputs(structuredClone(capture));corrupt(data);
    const report=validationReport(data);
    expect(report.summary.status).toBe('FAIL');
    expect(report.checks.find(c=>c.name===name)?.passed).toBe(false);
    expect(formatReport(report,'md')).toContain('| '+name+' | FAIL |');
  });
  it.each(['json','md','csv'] as const)('exports reproducible %s with both provider credits',fmt=>{
    const report=validationReport(inputs()),output=formatReport(report,fmt);
    expect(formatReport(validationReport(inputs()),fmt)).toBe(output);
    for(const field of [credit,creditUrl,terminalUrl,snapshotSHA256,'Blocked orders','depthFactor','PASS'])
      expect(output).toContain(field);
    expect(output).not.toMatch(/\r|\n\n$/);
    expect(output).not.toMatch(/NaN|Infinity|undefined|api-key|file:\/\//);
    if(fmt==='json') expect(JSON.parse(output)).toEqual(report);
  });
  it('escapes table separators and protects spreadsheet cells from external strings',()=>{
    const report=validationReport(inputs());
    report.lpIssues=[{pool:'=1+1',reason:'x|y,<tag>"'}];
    expect(formatReport(report,'md')).toContain('x\\|y,&lt;tag&gt;');
    const csv=formatReport(report,'csv');
    expect(csv).toContain("\"'=1+1\"");
    expect(csv).toContain('"x|y,<tag>"""');
  });
});
