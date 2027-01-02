import { ALGO_COUNT } from '../core/algoCount';

export function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

type Maybe = number | null | undefined;
const missing = (v: Maybe): v is null | undefined => v == null || !Number.isFinite(v);

export function num(v: Maybe, digits = 2): string {
  if (missing(v)) return '—';
  const abs = Math.abs(v);
  const s = abs.toLocaleString('en-IN', {
    minimumFractionDigits: abs >= 1000 ? 0 : digits,
    maximumFractionDigits: abs >= 1000 ? 2 : digits,
  });
  return v < 0 ? `−${s}` : s;
}

export function inr(v: Maybe): string {
  if (missing(v)) return '—';
  const sign = v < 0 ? '−' : '';
  return `${sign}₹${num(Math.abs(v), Math.abs(v) >= 1000 ? 0 : 2)}`;
}

export function shortInr(v: Maybe): string {
  if (missing(v)) return '—';
  const sign = v < 0 ? '−₹' : '₹';
  const a = Math.abs(v);
  if (a >= 1e7) return `${sign}${(a / 1e7).toFixed(2).replace(/\.00$/, '')} Cr`;
  if (a >= 1e5) return `${sign}${(a / 1e5).toFixed(2).replace(/\.00$/, '')} L`;
  return `${sign}${Math.round(a).toLocaleString('en-IN')}`;
}

export function pct(v: Maybe, digits = 1): string {
  if (missing(v)) return '—';
  // A move too small for one decimal keeps a second: "−0.02%", not "−0.0%".
  const size = Math.abs(v).toFixed(Math.abs(v) < 0.05 ? Math.max(digits, 2) : digits);
  return `${Number(size) === 0 ? '' : v > 0 ? '+' : '−'}${size}%`;
}

/** A percentage that is a level, not a change: "24.1%". */
export function level(v: Maybe, digits = 1): string {
  return missing(v) ? '—' : `${v.toFixed(digits)}%`;
}

export function toneOf(v: Maybe): 'up' | 'down' | '' {
  if (missing(v)) return '';
  if (v > 0.01) return 'up';
  if (v < -0.01) return 'down';
  return '';
}

const NICE_LABELS: Record<string, (arg: string) => string> = {
  pulse: () => 'Market pulse',
  mood: () => 'Market mood',
  breadth: () => 'NSE breadth',
  partoi: () => 'FII / DII / Pro F&O OI',
  partvol: () => 'Participant F&O volume',
  foban: () => 'NSE F&O ban list',
  fiidii: () => 'FII & DII cash flows',
  tape: (a) =>
    a === 'deals' ? 'Bulk & block deals wire'
      : a === 'filings' ? 'NSE & BSE filings wire'
      : a ? `${a} live wire` : 'Live market tape',
  deepcompare: (a) => `Compare ${a.replace(/\s+/g, ' vs ')}`,
  compare: (a) => `Compare ${a.replace(/\s+/g, ' vs ')}`,
  dcf: (a) => `Worth from growth · ${a.split(' ')[0] || 'BSE'}`,
  fscore: (a) => `Price and delivery checks · ${a.split(' ')[0] || 'BSE'}`,
  pairs: (a) => `Price ratio · ${a.replace(/\s+/g, ' / ')}`,
  montecarlo: () => 'Monte Carlo wealth fan',
  delivery: (a) => (a ? `${a} delivery %` : 'NSE delivery scanner'),
  delivleaders: () => 'High-delivery leaders',
  delivdist: () => 'Delivery distribution',
  intradaychurn: () => 'Intraday churn map',
  bulktape: () => 'Bulk deals tape',
  blocktape: () => 'Block deals tape',
  correlation: () => 'Correlation heat grid',
  artifacts: (a) => (a ? `Visuals · ${a}` : 'All visuals'),
  news: (a) => (a ? `News on ${a}` : 'Market headlines'),
  why: (a) => `Why ${a || 'stock'} moved`,
  ta: (a) => `Technicals · ${a || 'BSE'}`,
  chart: (a) => `Chart ${a || 'BSE'}`,
  quote: (a) => `${a || 'BSE'} quote`,
  var: (a) => `VaR tail risk · ${a || 'BSE'}`,
  fib: (a) => `Fibonacci map · ${a || 'BSE'}`,
  pivots: (a) => `Pivot levels · ${a || 'BSE'}`,
  mtf: (a) => `Multi-timeframe · ${a || 'BSE'}`,
  minervini: () => 'Minervini Stage-2 scan',
  vcp: () => 'VCP breakout scan',
  golden: () => 'Golden Cross scan',
  rsi2: () => 'RSI(2) pullback scan',
  sharpe1y: () => 'Top Sharpe leaders',
  niftyrot: () => 'Sector rotation RRG',
  sectorboard: () => 'All NSE sectors',
  yieldcurve: () => 'Yield curve',
  riskon: () => 'Risk-On / Risk-Off',
  fire: () => 'India FIRE plan',
  cashpark: () => 'Cash parking post-tax',
  margincheck: () => 'Margin survival curve',
  breakeven: () => 'Drawdown recovery math',
  sync: () => 'Sync local data',
  anomalies: (a) => (a ? `${ALGO_COUNT}-Algo Anomalies · ${a}` : 'Market anomaly scan'),
  anomaly: (a) => (a ? `${ALGO_COUNT}-Algo Anomalies · ${a}` : 'Market anomaly scan'),
  algo: (a) => (a ? `Algo Scan · ${a}` : 'Market anomaly scan'),
  algos: (a) => (a ? `${ALGO_COUNT} Algos · ${a}` : `${ALGO_COUNT} Anomaly Detectors`),
  scan: (a) => (a ? `Anomaly Scan · ${a}` : 'Market anomaly scan'),
  detect: (a) => (a ? `Detect Anomalies · ${a}` : 'Market anomaly scan'),
  runalgo: (a) => (a ? `Run Algo · ${a}` : 'Run Quant Algorithm'),
};

/** Clean human-readable label for pills and user chat bubbles (never exposes raw /slash noise). */
export function cleanCommandLabel(cmd: string): string {
  const t = cmd.trim();
  if (!t.startsWith('/')) return t;
  const sp = t.indexOf(' ');
  const id = (sp < 0 ? t.slice(1) : t.slice(1, sp)).toLowerCase();
  const arg = sp < 0 ? '' : t.slice(sp + 1).trim();
  const fn = NICE_LABELS[id];
  if (fn) return fn(arg);
  const pretty = id.replace(/([a-z])(\d)/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
  return arg ? `${pretty} · ${arg}` : pretty;
}
