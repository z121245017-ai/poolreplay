export type Bar = [number, number, number, number, number, number];
export interface Source { url: string; sha256: string; capturedUTC: string; file?: string }
export interface Pool {
  address: string; name: string; dex: string; base: string; quote: string;
  reserveUsd: number; createdUTC: string; candles: Bar[]; sources: Source[];
  historyWindow?: { start:number; endExclusive:number; observed:number; sha256:string };
  cohortDrawdown?: number;
}
export interface Dataset {
  title: string; capturedUTC: string; start: number; endExclusive: number;
  intervalSeconds: number; pools: Pool[]; source: 'frozen' | 'public' | 'analyst';
}
export const SOL = 'So11111111111111111111111111111111111111112';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
export const credit = 'Data provided by CoinGecko';
export const creditUrl = 'https://www.coingecko.com/';
export const terminalUrl = 'https://www.geckoterminal.com/';
export const strategyNames = { dca: 'Liquidity-filtered DCA', momentum: 'Momentum breakout', reversion: 'Mean reversion band' };
export interface Params {
  strategy: keyof typeof strategyNames; sleeveUsd: number; positionUsd: number; feeBps: number;
  impactModel: 'xyk' | 'linear'; depthFactor: number; maxReservePct: number; stopPct: number;
  priorityLamports: number; solUsd: number; staleBars: number;
}
export const defaults: Params = {strategy:'dca', sleeveUsd:1000, positionUsd:100, feeBps:30,
  impactModel:'xyk', depthFactor:0.5, maxReservePct:5, stopPct:25, priorityLamports:10000, solUsd:75, staleBars:7};
export const baseLamports = 5000;
export type Scalar = string | number | boolean | null;
export function finite(value: number, name: string, min = 0, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error('Invalid '+name);
  return value;
}
export function checkParams(p: Params) {
  if (typeof p.strategy!=='string' || !Object.hasOwn(strategyNames,p.strategy) || !['xyk','linear'].includes(p.impactModel)) throw new Error('Unknown strategy or impact model');
  finite(p.sleeveUsd,'sleeve capital',0.01,1e9); finite(p.positionUsd,'order size',0.01,p.sleeveUsd);
  finite(p.feeBps,'fee bps',0,1000); finite(p.depthFactor,'depth factor',0.000001,1000);
  finite(p.maxReservePct,'reserve limit',0.000001,50); finite(p.stopPct,'stop',0,100);
  finite(p.priorityLamports,'priority lamports',0,1e9); finite(p.solUsd,'SOL/USD',0.000001,1e6);
  finite(p.staleBars,'stale bars',1,10000);
  if (!Number.isInteger(p.staleBars) || !Number.isInteger(p.priorityLamports)) throw new Error('Whole bars and lamports required');
}
export function validateBars(bars: Bar[], minimum=2) {
  if (!Array.isArray(bars) || bars.length < minimum) throw new Error('At least two observed candles required');
  let previous = -1;
  for (const bar of bars) {
    if (!Array.isArray(bar) || bar.length !== 6 || !Array.from(bar).every(Number.isFinite)) throw new Error('Invalid OHLCV');
    const [t,o,h,l,c,v] = bar;
    if (!Number.isSafeInteger(t) || t<=previous) throw new Error('Non-monotonic candle timestamps');
    if (l<0 || o<0 || c<0 || h<Math.max(o,c) || l>Math.min(o,c) || v<0) throw new Error('Invalid OHLCV bounds');
    previous=t;
  }
}
export function validateDataset(ds: Dataset) {
  if (!Array.isArray(ds?.pools) || !ds.pools.length) throw new Error('Empty universe');
  if (![ds.start,ds.endExclusive,ds.intervalSeconds].every(Number.isSafeInteger) || ds.intervalSeconds<=0 ||
      ds.start<0 || ds.endExclusive>8.64e12 || ds.endExclusive<=ds.start || (ds.endExclusive-ds.start)%ds.intervalSeconds ||
      (ds.endExclusive-ds.start)/ds.intervalSeconds<2 || (ds.endExclusive-ds.start)/ds.intervalSeconds>10000) throw new Error('Invalid replay calendar');
  for (const pool of ds.pools) {
    if (typeof pool?.address!=='string' || !pool.address.trim() || !Array.isArray(pool.candles) ||
        !Array.isArray(pool.sources) || pool.sources.some(s=>typeof s?.url!=='string' ||
          typeof s.sha256!=='string' || !Number.isFinite(Date.parse(s.capturedUTC))))
      throw new Error('Invalid pool or source');
  }
  if (new Set(ds.pools.map(p=>p.address)).size!==ds.pools.length) throw new Error('Duplicate pool');
  for (const p of ds.pools) {
    const w=p.historyWindow;
    if (w && (w.start!==ds.start || w.endExclusive!==ds.endExclusive || w.observed!==p.candles.length ||
        !p.sources.some(s=>s.sha256===w.sha256 && /^[a-f0-9]{64}$/.test(s.sha256) && s.url.includes('/ohlcv/')))) throw new Error('Unverified history window');
    if (p.cohortDrawdown!==undefined) finite(p.cohortDrawdown,'capture drawdown',0,1);
    validateBars(p.candles,w?0:2); finite(p.reserveUsd,'observed reserve');
    if (p.candles.some(b=>b[0]<ds.start || b[0]>=ds.endExclusive || (b[0]-ds.start)%ds.intervalSeconds)) throw new Error('Candle outside replay grid');
  }
}
export function risk(pool: Pool) {
  let peak=0, drawdown=0;
  for (const [, , , ,close] of pool.candles) {
    peak=Math.max(peak,close); if (peak>0) drawdown=Math.max(drawdown,1-close/peak);
  }
  const windowDrawdown=pool.candles.length>1?drawdown:null;
  drawdown=pool.cohortDrawdown??drawdown;
  const thin=pool.reserveUsd<10000, collapsed=drawdown>=0.8;
  return { thin, collapsed, drawdown, windowDrawdown, distressed:thin||collapsed,
    reason:[thin?'captured TVL < $10k':'',collapsed?'close drawdown ≥ 80%':''].filter(Boolean).join(' + ') || 'above stress thresholds' };
}
export const utc=(t:number)=>new Date(t*1000).toISOString();

export function replayWindow(source:Dataset,start:number,endExclusive:number):Dataset {
  validateDataset(source);
  const step=source.intervalSeconds;
  if (![start,endExclusive].every(Number.isSafeInteger) || start<source.start || endExclusive>source.endExclusive ||
      (start-source.start)%step || (endExclusive-source.start)%step || endExclusive-start<2*step)
    throw new Error('Choose at least two clock intervals inside the captured history');
  if (start===source.start && endExclusive===source.endExclusive) return source;
  const pools=source.pools.map(pool=>{
    const receipt=pool.sources.find(s=>s.url.includes('/ohlcv/') && /^[a-f0-9]{64}$/.test(s.sha256));
    if (!receipt) throw new Error('Window selection needs an OHLCV response receipt');
    const candles=pool.candles.filter(b=>b[0]>=start && b[0]<endExclusive);
    return {...pool,candles,cohortDrawdown:risk(pool).drawdown,historyWindow:{start,endExclusive,observed:candles.length,sha256:receipt.sha256}};
  });
  const window={...source,start,endExclusive,pools}; validateDataset(window); return window;
}
export function dayStart(iso:string):number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new Error('Use a UTC date in YYYY-MM-DD format');
  const time=Date.parse(iso+'T00:00:00Z')/1000;
  if (!Number.isFinite(time) || utc(time).slice(0,10)!==iso) throw new Error('Invalid UTC date');
  return time;
}
