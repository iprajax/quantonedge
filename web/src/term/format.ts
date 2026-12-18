export function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function num(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  const s = abs.toLocaleString('en-IN', {
    minimumFractionDigits: abs >= 1000 ? 0 : digits,
    maximumFractionDigits: abs >= 1000 ? 2 : digits,
  });
  return v < 0 ? `−${s}` : s;
}

export function inr(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const sign = v < 0 ? '−' : '';
  return `${sign}₹${num(Math.abs(v), Math.abs(v) >= 1000 ? 0 : 2)}`;
}

export function shortInr(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const sign = v < 0 ? '−₹' : '₹';
  const a = Math.abs(v);
  if (a >= 1e7) return `${sign}${(a / 1e7).toFixed(2).replace(/\.00$/, '')} Cr`;
  if (a >= 1e5) return `${sign}${(a / 1e5).toFixed(2).replace(/\.00$/, '')} L`;
  return `${sign}${Math.round(a).toLocaleString('en-IN')}`;
}

export function pct(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return '—';
  const sign = v > 0 ? '+' : v < 0 ? '−' : '';
  return `${sign}${Math.abs(v).toFixed(digits)}%`;
}

export function toneOf(v: number | null | undefined): 'up' | 'down' | '' {
  if (v == null || !Number.isFinite(v)) return '';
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
  dcf: (a) => `DCF valuation · ${a.split(' ')[0] || 'BSE'}`,
  fscore: (a) => `Quality F-Score · ${a.split(' ')[0] || 'BSE'}`,
  pairs: (a) => `Pairs spread · ${a.replace(/\s+/g, ' / ')}`,
  montecarlo: () => 'Monte Carlo wealth fan',
  delivery: (a) => (a ? `${a} delivery %` : 'NSE delivery scanner'),
  delivleaders: () => 'High-delivery leaders',
  delivdist: () => 'Delivery distribution',
  intradaychurn: () => 'Intraday churn map',
  bulktape: () => 'Bulk deals tape',
  blocktape: () => 'Block deals tape',
  correlation: () => 'Correlation heat grid',
  artifacts: (a) => (a ? `Visuals · ${a}` : '1,012 visual artifacts'),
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
  anomalies: (a) => (a ? `652-Algo Anomalies · ${a}` : '652-Algo Live Anomaly Scan'),
  anomaly: (a) => (a ? `652-Algo Anomalies · ${a}` : '652-Algo Live Anomaly Scan'),
  algo: (a) => (a ? `Algo Scan · ${a}` : '652-Algo Live Anomaly Scan'),
  algos: (a) => (a ? `652 Algos · ${a}` : '652 Anomaly Detectors'),
  scan: (a) => (a ? `Anomaly Scan · ${a}` : '652-Algo Live Anomaly Scan'),
  detect: (a) => (a ? `Detect Anomalies · ${a}` : '652-Algo Live Anomaly Scan'),
  runalgo: (a) => (a ? `Run Algo · ${a}` : 'Run Quant Algorithm'),
};

const DYNAMIC_NSE_BSE_CMDS = new Set([
  'deepcompare', 'compare', 'pairs', 'dcf', 'fscore', 'ta', 'chart', 'price',
  'quote', 'rsi', 'macd', 'drawdown', 'var', 'fib', 'pivots', 'mtf', 'why',
  'scorecard', 'move', 'events', 'results', 'breakeven', 'alert', 'delivery', 'anomalies', 'runalgo',
]);

/**
 * Rewrites legacy INFY example commands on dynamic NSE & BSE commands into broad NSE & BSE
 * examples (RELIANCE HDFCBANK / BSE) without mutating pre-baked single-stock static packs.
 */
export function normalizeNseBseExample(raw: string): string {
  const t = raw.trim();
  if (!t || !/\bINFY\b/i.test(t)) return t;
  const cmdId = t.replace(/^\//, '').split(/\s+/)[0].toLowerCase();
  if (!DYNAMIC_NSE_BSE_CMDS.has(cmdId)) return t;
  if (/\bINFY\s+TCS\b/i.test(t)) {
    return t.replace(/\bINFY\s+TCS\b/i, 'RELIANCE HDFCBANK');
  }
  return t.replace(/\bINFY\b/gi, 'BSE');
}

export const REMOVED_PORTFOLIO_CMDS = new Set([
  'holdings', 'xray', 'stress', 'risk', 'healthscore', 'harvest', 'rebalplan', 'divladder', 'positions', 'margins', 'orders', 'mf',
]);

/** True if a visual command is purely broad NSE & BSE (normalized away from INFY & non-portfolio). */
export function isNseBseShowcaseCommand(raw: string): boolean {
  const norm = normalizeNseBseExample(raw);
  const cmdId = norm.replace(/^\//, '').split(/\s+/)[0].toLowerCase();
  return !/\bINFY\b/i.test(norm) && !REMOVED_PORTFOLIO_CMDS.has(cmdId);
}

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
