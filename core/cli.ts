import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import { defaults, SOL, dayStart, replayWindow, validateDataset } from './types.ts';
import type { Dataset, Params } from './types.ts';
import { replay } from './backtest.ts';
import { planPair, lpDefaults } from './lp.ts';
import type { LPParams } from './lp.ts';
import { statements, csv, csvTable, lpStatements } from './export.ts';
const {values,positionals}=parseArgs({allowPositionals:true,options:{data:{type:'string'},out:{type:'string'},params:{type:'string'},lp:{type:'string'},base:{type:'string'},from:{type:'string'},through:{type:'string'},help:{type:'boolean'}}});
const [cmd]=positionals;
if(values.help || !['backtest','lp','export'].includes(cmd)) {
  console.log('node core/cli.ts backtest|lp|export [--data path] [--params JSON] [--lp JSON] [--base mint] [--from YYYY-MM-DD --through YYYY-MM-DD] [--out directory]');
  process.exit(values.help?0:1);
}
function config<T extends object>(base:T,raw?:string):T {
  const input=raw?JSON.parse(raw):{};
  if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(k=>!Object.hasOwn(base,k))) throw new Error('Unknown parameter');
  return {...base,...input};
}
const original:Dataset=JSON.parse(readFileSync(values.data??new URL('../data/solana_pools_snapshot_20261202.json',import.meta.url),'utf8'));
validateDataset(original);
const ds=values.from||values.through?replayWindow(original,values.from?dayStart(values.from):original.start,
  values.through?dayStart(values.through)+86400:original.endExclusive):original;
const p:Params=config(defaults,values.params), lp:LPParams=config(lpDefaults,values.lp);
const base=values.base??SOL;
if(cmd==='lp' && !values.out){
  const plan=planPair(ds.pools,base,lp,ds.intervalSeconds);
  console.log(JSON.stringify(lpStatements(lp,plan.rows,base,plan.issues),null,2));
  process.exit(0);
}
const result=replay(ds,p);
const plan=cmd==='backtest'&&!values.out?{rows:[],issues:[]}:planPair(ds.pools,base,lp,ds.intervalSeconds);
const tables=statements(ds,p,result,lp,plan.rows,base,plan.issues);
if (cmd==='export' && !values.out) throw new Error('Specify --out directory');
if (values.out) {
  const path=resolve(values.out); mkdirSync(path,{recursive:true});
  writeFileSync(join(path,'statements.json'),JSON.stringify(tables,null,2)+'\n');
  writeFileSync(join(path,'statements.csv'),csv(tables));
  for (const [name,rows] of Object.entries(tables)) writeFileSync(join(path,name+'.csv'),csvTable(rows));
}
console.log(JSON.stringify(cmd==='lp'?{parameters:tables.lpParameters,lp:tables.lp,issues:tables.lpIssues}:{parameters:tables.parameters,summary:tables.summary,comparison:tables.comparison},null,2));
