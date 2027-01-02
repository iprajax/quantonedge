/** Pure on-device quantitative & Indian wealth math (zero network, deterministic). */

/** How many sessions count: where a stock stops trading, the files repeat its last close with no volume. */
export function tradedLength(vol: readonly (number | null)[]): number {
  let end = vol.length;
  while (end > 0 && !(vol[end - 1]! > 0)) end--;
  return end || vol.length;
}

export function dailyReturns(closes: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) out.push(closes[i] / closes[i - 1] - 1);
  }
  return out;
}

export function mean(xs: number[]): number {
  if (!xs.length) return 0;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

/** The value a share q of the numbers lies below, between neighbours where it falls between two of them. */
export function quantile(values: number[], q: number): number {
  const v = [...values].sort((a, b) => a - b);
  const at = (v.length - 1) * q;
  const i = Math.floor(at);
  return v[i] + (v[Math.min(i + 1, v.length - 1)] - v[i]) * (at - i);
}

export const median = (values: number[]): number => quantile(values, 0.5);

export function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  let s = 0;
  for (const x of xs) s += (x - m) * (x - m);
  return Math.sqrt(s / xs.length);
}

export function annualizedVol(rets: number[]): number {
  return stdev(rets) * Math.sqrt(252) * 100;
}

export function cagr(start: number, end: number, years: number): number {
  if (start <= 0 || end <= 0 || years <= 0) return 0;
  return (Math.pow(end / start, 1 / years) - 1) * 100;
}

export function drawdownSeries(closes: number[]): number[] {
  let pk = 0;
  return closes.map((c) => {
    if (c > pk) pk = c;
    return pk > 0 ? ((c / pk) - 1) * 100 : 0;
  });
}

export function maxDrawdown(closes: number[]): number {
  const dd = drawdownSeries(closes);
  return dd.length ? Math.min(...dd) : 0;
}

/** The average of the last n closes, or null when there are fewer than n. */
export function sma(closes: number[], n: number): number | null {
  return closes.length >= n ? mean(closes.slice(-n)) : null;
}

/** Short look-backs, counted in trading sessions. A year or more goes by the calendar: see spanStart. */
export const SESSIONS_BACK = { '1D': 1, '1W': 5, '1M': 21, '3M': 63, '6M': 126 } as const;
export type Span = keyof typeof SESSIONS_BACK | '1Y' | '2Y' | '3Y' | '5Y';

/**
 * Position of the close a span is measured from, or null when the history does not go back that far. "1Y" starts at the
 * last close on or before the same date a year earlier: the number of sessions in a year changes from year to year.
 */
export function spanStart(dates: string[], span: Span): number | null {
  const last = dates.length - 1;
  if (last < 0) return null;
  if (span in SESSIONS_BACK) {
    const at = last - SESSIONS_BACK[span as keyof typeof SESSIONS_BACK];
    return at >= 0 ? at : null;
  }
  const from = `${Number(dates[last].slice(0, 4)) - parseInt(span, 10)}${dates[last].slice(4)}`;
  let at = last;
  while (at >= 0 && dates[at] > from) at--;
  return at >= 0 ? at : null;
}

/** % change over a span, or null when the history is shorter than that. */
export function spanReturn(dates: string[], closes: number[], span: Span): number | null {
  const at = spanStart(dates, span);
  return at == null || !(closes[at] > 0) ? null : (closes[closes.length - 1] / closes[at] - 1) * 100;
}

export function smaSeries(closes: number[], n: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= n) sum -= closes[i - n];
    out.push(i >= n - 1 ? sum / n : null);
  }
  return out;
}

export function emaSeries(closes: number[], n: number): number[] {
  if (!closes.length) return [];
  const k = 2 / (n + 1);
  const out: number[] = [closes[0]];
  for (let i = 1; i < closes.length; i++) {
    out.push(closes[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

export function rsiSeries(closes: number[], len = 14): (number | null)[] {
  const out: (number | null)[] = closes.map(() => null);
  if (closes.length <= len) return out;
  let avgG = 0;
  let avgL = 0;
  for (let i = 1; i <= len; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) avgG += d;
    else avgL -= d;
  }
  avgG /= len;
  avgL /= len;
  out[len] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  for (let i = len + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgG = (avgG * (len - 1) + Math.max(0, d)) / len;
    avgL = (avgL * (len - 1) + Math.max(0, -d)) / len;
    out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  }
  return out;
}

/** The latest RSI, by Wilder's smoothing over every close given. Null when there are too few. */
export function rsi(closes: number[], len = 14): number | null {
  return rsiSeries(closes, len)[closes.length - 1] ?? null;
}

export function correlation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 5) return 0;
  const xa = a.slice(-n);
  const xb = b.slice(-n);
  const ma = mean(xa);
  const mb = mean(xb);
  let cov = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i++) {
    const da = xa[i] - ma;
    const db = xb[i] - mb;
    cov += da * db;
    va += da * da;
    vb += db * db;
  }
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : 0;
}

export function dcfValue(fcfPerShare: number, g: number, wacc: number, gt = 0.05): number {
  if (fcfPerShare <= 0 || wacc <= gt + 0.005) return 0;
  let pv = 0;
  let cf = fcfPerShare;
  for (let yr = 1; yr <= 5; yr++) {
    cf *= 1 + g;
    pv += cf / Math.pow(1 + wacc, yr);
  }
  for (let yr = 6; yr <= 10; yr++) {
    const fadeG = g + (gt - g) * ((yr - 5) / 5);
    cf *= 1 + fadeG;
    pv += cf / Math.pow(1 + wacc, yr);
  }
  const tv = (cf * (1 + gt)) / (wacc - gt);
  return pv + tv / Math.pow(1 + wacc, 10);
}

export function impliedGrowth(fcfPerShare: number, marketPrice: number, wacc: number, gt = 0.05): number {
  let lo = -0.15;
  let hi = 0.6;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (dcfValue(fcfPerShare, mid, wacc, gt) < marketPrice) lo = mid;
    else hi = mid;
  }
  return ((lo + hi) / 2) * 100;
}

/** Deterministic seeded PRNG for reproducible Monte Carlo GBM simulation. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function simulateMonteCarlo(
  initial: number,
  monthlySip: number,
  years: number,
  muAnnual = 0.12,
  sigmaAnnual = 0.16,
  paths = 600,
): { finals: number[]; fanPoints: { x: number; p10: number; p25: number; p50: number; p75: number; p90: number }[] } {
  const rand = mulberry32(42 + years * 131 + Math.round(monthlySip));
  const gauss = () => {
    const u1 = Math.max(1e-7, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
  const months = Math.max(12, Math.min(480, years * 12));
  const dt = 1 / 12;
  const drift = (muAnnual - 0.5 * sigmaAnnual * sigmaAnnual) * dt;
  const diff = sigmaAnnual * Math.sqrt(dt);

  const byYear: number[][] = Array.from({ length: years + 1 }, () => []);
  const finals: number[] = [];

  for (let p = 0; p < paths; p++) {
    let v = initial;
    byYear[0].push(v);
    for (let m = 1; m <= months; m++) {
      v += monthlySip;
      v *= Math.exp(drift + diff * gauss());
      if (m % 12 === 0) byYear[m / 12].push(v);
    }
    finals.push(v);
  }
  finals.sort((a, b) => a - b);
  const stepY = years > 15 ? 2 : 1;
  const fanPoints: { x: number; p10: number; p25: number; p50: number; p75: number; p90: number }[] = [];
  for (let yr = 0; yr <= years; yr += stepY) {
    const arr = byYear[yr].slice().sort((a, b) => a - b);
    const at = (q: number) => arr[Math.min(arr.length - 1, Math.floor(arr.length * q))] ?? initial;
    fanPoints.push({ x: yr, p10: at(0.1), p25: at(0.25), p50: at(0.5), p75: at(0.75), p90: at(0.9) });
  }
  if (fanPoints[fanPoints.length - 1]?.x !== years) {
    const arr = byYear[years].slice().sort((a, b) => a - b);
    const at = (q: number) => arr[Math.min(arr.length - 1, Math.floor(arr.length * q))] ?? initial;
    fanPoints.push({ x: years, p10: at(0.1), p25: at(0.25), p50: at(0.5), p75: at(0.75), p90: at(0.9) });
  }
  return { finals, fanPoints };
}
