import { ALGO_COUNT } from '../core/algoCount';
import { MARKET_LABELS } from '../core/marketWording';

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
  partoi: () => 'Who holds index futures',
  partvol: () => 'F&O trading by group',
  foban: () => 'NSE F&O ban list',
  fiidii: () => 'FII & DII cash flows',
  tape: (a) => (a === 'deals' ? 'Bulk and block deals' : a === 'filings' ? 'Company filings' : a ? `What stood out · ${a}` : MARKET_LABELS.tape),
  deepcompare: (a) => `Compare ${a.replace(/\s+/g, ' vs ')}`,
  compare: (a) => `Compare ${a.replace(/\s+/g, ' vs ')}`,
  dcf: (a) => `Worth from growth · ${a.split(' ')[0] || 'BSE'}`,
  fscore: (a) => `Price and delivery checks · ${a.split(' ')[0] || 'BSE'}`,
  pairs: (a) => `Price ratio · ${a.replace(/\s+/g, ' / ')}`,
  montecarlo: () => 'Possible futures of saving monthly',
  delivery: (a) => (a ? `${a} delivery` : 'Highest delivery'),
  wk52: (a) => (a ? `${a} 52-week range` : '52-week highs and lows'),
  bulktape: () => 'Bulk deals tape',
  blocktape: () => 'Block deals tape',
  artifacts: (a) => (a ? `Charts · ${a}` : 'All charts and tables'),
  news: (a) => (a ? `News on ${a}` : 'Market headlines'),
  why: (a) => `Why ${a || 'stock'} moved`,
  ta: (a) => `Technicals · ${a || 'BSE'}`,
  chart: (a) => `Chart ${a || 'BSE'}`,
  quote: (a) => `${a || 'BSE'} quote`,
  var: (a) => `VaR tail risk · ${a || 'BSE'}`,
  fib: (a) => `Fibonacci map · ${a || 'BSE'}`,
  pivots: (a) => `Pivot levels · ${a || 'BSE'}`,
  mtf: (a) => `Multi-timeframe · ${a || 'BSE'}`,
  niftyrot: (a) => (a ? `Large, mid, small caps · ${a}` : 'Large, mid and small caps'),
  sectorboard: (a) => (a ? `All sectors · ${a}` : 'All sectors, every period'),
  sectors: (a) => (a ? `Sectors ranked · ${a}` : 'Sectors ranked'),
  sector: (a) => (a ? `Sector: ${a}` : 'Pick a sector'),
  sectorheat: (a) => (a ? `Sector heat grid · ${a}` : 'Sector heat grid'),
  sectorwidth: (a) => (a ? `Risers and fallers · ${a}` : 'Risers and fallers by sector'),
  sectormovers: (a) => (a ? `Best and worst by sector · ${a}` : 'Best and worst by sector'),
  sectorlead: (a) => (a ? `Sectors vs Nifty · ${a}` : 'Sectors vs Nifty'),
  sectorpath: (a) => (a ? `${a} vs Nifty` : 'One sector vs Nifty'),
  sectorbump: (a) => (a ? `Sector ranks · ${a}` : 'Sector ranks over a year'),
  sectorcorr: (a) => (a ? `Sectors that move together · ${a}` : 'Sectors that move together'),
  sectorvalue: (a) => (a ? `What ${a} costs (P/E)` : 'What sectors cost (P/E)'),
  sectormix: (a) => (a ? `Where money trades · ${a}` : 'Where money trades'),
  rrg: (a) => (a ? `Sector rotation · ${a}` : 'Sector rotation'),
  indices: (a) => (a ? `NSE indices · ${a}` : 'All NSE indices'),
  indexpe: (a) => `P/E of ${a || 'Nifty 50'}`,
  indexval: (a) => (a ? `Index P/Es · ${a}` : 'Index P/Es ranked'),
  indexmap: () => 'Index return vs P/E',
  indexyield: (a) => (a ? `Index dividend yields · ${a}` : 'Index dividend yields'),
  indexladder: (a) => (a ? `Indices by return · ${a}` : 'Indices by return'),
  indexrange: (a) => (a ? `${a}: its range` : 'Indices in their range'),
  indexrisk: (a) => (a ? `${a}: falls and swings` : 'Risk of indices'),
  indexlist: (a) => (a ? `Companies in ${a}` : 'Index member lists'),
  constituents: (a) => `Members of ${a || 'Nifty 50'}`,
  indexmix: (a) => `Industries in ${a || 'Nifty 50'}`,
  ipo: (a) => (a ? `IPO: ${a}` : 'IPOs now'),
  ipopipe: () => 'IPO pipeline',
  ipodemand: (a) => (a ? `Demand for ${a}` : 'IPO demand'),
  ipocal: () => 'IPO dates',
  listings: (a) => (a ? `Latest listings · ${a}` : 'Latest listings'),
  ipogains: (a) => (a ? `IPOs since listing · ${a}` : 'IPOs since listing'),
  ipoyear: () => 'IPOs over time',
  ipovintage: (a) => (a ? `IPOs of ${a}` : 'IPOs by year'),
  smeipo: () => 'SME IPOs',
  yieldcurve: () => 'Yield curve',
  riskon: () => 'Risk-On / Risk-Off',
  fire: () => 'Living off savings',
  cashpark: () => 'Parked cash after tax',
  margincheck: () => 'Buying with borrowed money',
  breakeven: (a) => (/[a-z]/i.test(a) ? `${a} and its one-year high` : 'Getting back after a fall'),
  sip: (a) => `SIP · ${a || 'example'}`,
  swp: (a) => `Monthly withdrawals · ${a || 'example'}`,
  emi: (a) => `Loan EMI · ${a || 'example'}`,
  fd: (a) => `Fixed deposit · ${a || 'example'}`,
  xirr: (a) => `Yearly return · ${a || 'example'}`,
  regime80c: (a) => `Old or new tax regime · ${a || 'example'}`,
  debtladder: () => 'Emergency money in three parts',
  divladder: () => 'Income from dividends',
  stepup: (a) => `SIP with a yearly raise · ${a || 'example'}`,
  deskindex: () => 'Every command',
  sync: () => 'Check for newer data',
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
  const pretty = Object.hasOwn(MARKET_LABELS, id) ? MARKET_LABELS[id] : id.replace(/([a-z])(\d)/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
  return arg ? `${pretty} · ${arg}` : pretty;
}
