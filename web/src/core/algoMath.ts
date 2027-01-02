import { rsi, tradedLength } from '../term/quantMath';

/** The arithmetic behind the detectors in algoLibrary.ts: plain functions over a stock's closes, volume and turnover. */

export interface SeriesView {
  sym: string;
  name: string;
  dates: string[];
  /** Position of each close in the panel's list of dates; a stock that missed sessions has gaps here. */
  at: number[];
  close: number[];
  vol: number[];
  valCr: number[];
  ret: number[]; // daily simple returns (length = close.length - 1)
  logRet: number[]; // daily log returns
  /** Share of the last session's volume taken to delivery, %. The files hold no history of it. */
  delivPct?: number;
  dayChgPct: number;
  lastClose: number;
  lastValCr: number;
  sector?: string;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function meanArr(xs: readonly number[]): number {
  if (!xs.length) return 0;
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += xs[i];
  return s / xs.length;
}

export function stdevArr(xs: readonly number[], mu?: number): number {
  if (xs.length < 2) return 0;
  const m = mu ?? meanArr(xs);
  let ss = 0;
  for (let i = 0; i < xs.length; i++) {
    const d = xs[i] - m;
    ss += d * d;
  }
  return Math.sqrt(ss / (xs.length - 1));
}

export function medianArr(xs: readonly number[]): number {
  if (!xs.length) return 0;
  const s = Float64Array.from(xs).sort(); // sorts numbers several times faster than an array with a comparison function
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function quantileArr(xs: readonly number[], q: number): number {
  if (!xs.length) return 0;
  const s = Float64Array.from(xs).sort();
  const pos = clamp(q, 0, 1) * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return s[lo];
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/** The last value against the `window` values before it, in standard deviations. 0 when there are too few. */
export function rollingZScore(xs: readonly number[], window: number): number {
  if (xs.length <= window) return 0;
  const last = xs[xs.length - 1];
  const base = xs.slice(-window - 1, -1);
  const m = meanArr(base);
  const sd = stdevArr(base, m);
  return sd > 1e-9 ? (last - m) / sd : 0;
}

/** The same by median and median absolute deviation, which one earlier jump cannot distort. */
export function modifiedZScore(xs: readonly number[], window: number): number {
  if (xs.length <= window) return 0;
  const last = xs[xs.length - 1];
  const base = xs.slice(-window - 1, -1);
  const med = medianArr(base);
  const absDev = base.map((v) => Math.abs(v - med));
  const mad = medianArr(absDev);
  if (mad <= 1e-9) return 0;
  return (0.6745 * (last - med)) / mad;
}

/** How far the last value lies outside the middle half of the `window` values before it, in widths of that half (Tukey). */
export function iqrOutlierScore(xs: readonly number[], window: number): number {
  if (xs.length <= window) return 0;
  const last = xs[xs.length - 1];
  const base = xs.slice(-window - 1, -1);
  const q1 = quantileArr(base, 0.25);
  const q3 = quantileArr(base, 0.75);
  const iqr = Math.max(1e-9, q3 - q1);
  if (last > q3) return (last - q3) / iqr;
  if (last < q1) return (last - q1) / iqr;
  return 0;
}

/** Skewness and excess kurtosis of the last `window` values. */
export function higherMoments(xs: readonly number[], window: number): { skew: number; kurt: number } {
  if (xs.length < Math.max(15, window)) return { skew: 0, kurt: 0 };
  const sub = xs.slice(-window);
  const n = sub.length;
  const m = meanArr(sub);
  const sd = stdevArr(sub, m);
  if (sd <= 1e-9) return { skew: 0, kurt: 0 };
  let m3 = 0;
  let m4 = 0;
  for (let i = 0; i < n; i++) {
    const z = (sub[i] - m) / sd;
    const z2 = z * z;
    m3 += z2 * z;
    m4 += z2 * z2;
  }
  return { skew: m3 / n, kurt: m4 / n - 3 };
}

/** Share of a CUSUM window that sets the normal pace; the rest is checked against it. */
export const CUSUM_BASE = 0.65;

/** Page's CUSUM: how far returns have run above (pos) or below (neg) the pace of the first part of the window. */
export function cusumScores(ret: readonly number[], window: number, kDrift = 0.5): { pos: number; neg: number } {
  if (ret.length < Math.max(20, window)) return { pos: 0, neg: 0 };
  const sub = ret.slice(-window);
  const split = Math.floor(window * CUSUM_BASE);
  const base = sub.slice(0, split);
  const mu = meanArr(base);
  const sd = Math.max(1e-6, stdevArr(base, mu));
  let sPos = 0;
  let sNeg = 0;
  for (let i = split; i < sub.length; i++) {
    const z = (sub[i] - mu) / sd;
    sPos = Math.max(0, sPos + z - kDrift);
    sNeg = Math.max(0, sNeg - z - kDrift);
  }
  return { pos: sPos, neg: sNeg };
}

/** The sessions an EWMA control chart checks; the ones before them in the window set the normal pace. */
export const EWMA_RECENT = 10;

/** Roberts' EWMA control chart: a weighted average of the last sessions against the average of those before, in its own standard deviations. */
export function ewmaControlZ(ret: readonly number[], window: number, lambda = 0.2): number {
  if (ret.length < window) return 0;
  const sub = ret.slice(-window);
  const base = sub.slice(0, -EWMA_RECENT);
  const mu = meanArr(base);
  const sd = Math.max(1e-6, stdevArr(base, mu));
  let ew = mu;
  for (let i = base.length; i < sub.length; i++) {
    ew = lambda * sub[i] + (1 - lambda) * ew;
  }
  const sigmaEw = sd * Math.sqrt(lambda / (2 - lambda));
  return sigmaEw > 1e-9 ? (ew - mu) / sigmaEw : 0;
}

/** Welch t: the average return of the last `fastWin` sessions against that of the `slowWin` before them. */
export function regimeBreakTStat(ret: readonly number[], fastWin: number, slowWin: number): number {
  if (ret.length < fastWin + slowWin) return 0;
  const fast = ret.slice(-fastWin);
  const slow = ret.slice(-(fastWin + slowWin), -fastWin);
  const m1 = meanArr(fast);
  const m2 = meanArr(slow);
  const v1 = Math.pow(stdevArr(fast, m1), 2);
  const v2 = Math.pow(stdevArr(slow, m2), 2);
  const se = Math.sqrt(v1 / fast.length + v2 / slow.length);
  return se > 1e-9 ? (m1 - m2) / se : 0;
}

/** Daily swings of the last `fastWin` sessions over those of the last `slowWin` (ratio of standard deviations). */
export function volRegimeRatio(ret: readonly number[], fastWin: number, slowWin: number): number {
  if (ret.length < Math.max(fastWin + 5, slowWin)) return 1;
  const sdFast = stdevArr(ret.slice(-fastWin));
  const sdSlow = stdevArr(ret.slice(-slowWin));
  return sdSlow > 1e-9 ? sdFast / sdSlow : 1;
}

const HURST_LAGS = [8, 16, 32, 64];

/** What R/S comes to on average for n independent returns (Anis and Lloyd). It is well above √n when n is small. */
function expectedRs(n: number): number {
  // Γ((n-1)/2) / Γ(n/2), built up in steps of two from its value at n = 2 or 3.
  let ratio = n % 2 ? 2 / Math.sqrt(Math.PI) : Math.sqrt(Math.PI);
  for (let k = n % 2 ? 3 : 2; k < n; k += 2) ratio *= (k - 1) / k;
  let sum = 0;
  for (let i = 1; i < n; i++) sum += Math.sqrt((n - i) / i);
  return (ratio / Math.sqrt(Math.PI)) * sum;
}
const EXPECTED_RS = new Map(HURST_LAGS.map((n) => [n, expectedRs(n)]));

/**
 * Hurst exponent by rescaled range, less what the same sum gives for random returns (Anis and Lloyd), so that a random
 * series averages 0.5 at every window. Above 0.5 moves tend to go on, below it they tend to turn back; on windows this
 * short chance alone moves it a long way, which is why each window has its own limit in algoLibrary.ts.
 */
export function hurstExponent(ret: readonly number[], window: number): number {
  if (ret.length < window) return 0.5;
  const sub = ret.slice(-window);
  const lags = HURST_LAGS.filter((l) => l <= Math.floor(sub.length / 2));
  if (lags.length < 2) return 0.5;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const lag of lags) {
    const blocks = Math.floor(sub.length / lag);
    let rsSum = 0;
    let valid = 0;
    for (let b = 0; b < blocks; b++) {
      const seg = sub.slice(b * lag, (b + 1) * lag);
      const m = meanArr(seg);
      let ss = 0;
      let cum = 0;
      let mn = 0;
      let mx = 0;
      for (const v of seg) {
        ss += (v - m) * (v - m);
        cum += v - m;
        if (cum < mn) mn = cum;
        if (cum > mx) mx = cum;
      }
      const sd = Math.sqrt(ss / lag);
      if (sd <= 1e-9) continue;
      rsSum += (mx - mn) / sd;
      valid++;
    }
    if (valid > 0 && rsSum > 0) {
      xs.push(Math.log(lag));
      ys.push(Math.log(rsSum / valid) - Math.log(EXPECTED_RS.get(lag)!));
    }
  }
  if (xs.length < 2) return 0.5;
  const mx = meanArr(xs);
  const my = meanArr(ys);
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) * (xs[i] - mx);
  }
  return 0.5 + num / den;
}

/**
 * Permutation entropy of the last `window` closes (Bandt and Pompe, three closes at a time), from 0 to 1. Low when the
 * same ups and downs keep coming back. A random price averages about 0.97: it runs on in one direction half the time.
 */
export function permutationEntropy(close: readonly number[], window: number): number {
  if (close.length < window) return 1;
  const sub = close.slice(-window);
  const counts = new Map<string, number>();
  let total = 0;
  for (let i = 0; i <= sub.length - 3; i++) {
    const a = sub[i];
    const b = sub[i + 1];
    const c = sub[i + 2];
    const key =
      a <= b && b <= c ? '012'
        : a <= c && c < b ? '021'
          : b < a && a <= c ? '102'
            : b <= c && c < a ? '120'
              : c < a && a <= b ? '201'
                : '210';
    counts.set(key, (counts.get(key) || 0) + 1);
    total++;
  }
  if (!total) return 1;
  let h = 0;
  for (const cnt of counts.values()) {
    const p = cnt / total;
    h -= p * Math.log(p);
  }
  return clamp(h / Math.log(6), 0, 1);
}

/** Kaufman efficiency ratio: the net change over `window` sessions as a share of all the daily changes added up, 0 to 1. */
export function efficiencyRatio(close: readonly number[], window: number): number {
  if (close.length <= window) return 0;
  const sub = close.slice(-(window + 1));
  const net = Math.abs(sub[sub.length - 1] - sub[0]);
  let path = 0;
  for (let i = 1; i < sub.length; i++) path += Math.abs(sub[i] - sub[i - 1]);
  return path > 1e-9 ? net / path : 0;
}

/** Correlation of each return with the one `lag` sessions later, -1 to 1. */
export function autoCorr(ret: readonly number[], window: number, lag = 1): number {
  if (ret.length < window) return 0;
  const sub = ret.slice(-window);
  const n = sub.length - lag;
  const a = sub.slice(0, n);
  const b = sub.slice(lag);
  const ma = meanArr(a);
  const mb = meanArr(b);
  let cov = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma;
    const db = b[i] - mb;
    cov += da * db;
    va += da * da;
    vb += db * db;
  }
  return va > 1e-12 && vb > 1e-12 ? cov / Math.sqrt(va * vb) : 0;
}

/** Lo-MacKinlay variance ratio: the variance of q-day returns over q times that of one-day returns. Near 1 when days are unrelated. */
export function varianceRatio(logRet: readonly number[], window: number, q = 5): number {
  if (logRet.length < window) return 1;
  const sub = logRet.slice(-window);
  const v1 = Math.pow(stdevArr(sub), 2);
  if (v1 <= 1e-12) return 1;
  const qRets: number[] = [];
  for (let i = 0; i <= sub.length - q; i++) {
    let s = 0;
    for (let j = 0; j < q; j++) s += sub[i + j];
    qRets.push(s);
  }
  // Overlapping sums share days; without this factor the ratio of a random series averages below 1 (Lo and MacKinlay).
  const m = q * (sub.length - q + 1) * (1 - q / sub.length);
  const mu = meanArr(sub) * q;
  let ss = 0;
  for (const v of qRets) ss += (v - mu) * (v - mu);
  return ss / m / v1;
}

/** Move per ₹ crore traded in the last session (Amihud), over the median of the `window` sessions before. */
export function amihudShock(ret: readonly number[], valCr: readonly number[], window: number): number {
  if (ret.length <= window) return 1;
  const ratios: number[] = [];
  const off = valCr.length - ret.length;
  const start = ret.length - window - 1;
  for (let i = start; i < ret.length; i++) {
    const v = Math.max(0.05, valCr[i + off] || 0);
    ratios.push(Math.abs(ret[i]) / v);
  }
  const latest = ratios[ratios.length - 1];
  const med = medianArr(ratios.slice(0, -1));
  return med > 1e-9 ? latest / med : 1;
}

/**
 * Pull back to the average, from the regression of each day's change in log price on the price before it (Ornstein-Uhlenbeck).
 * `halfLife`: sessions in which half of a gap closes, 999 when there is no pull. `t`: the Dickey-Fuller statistic; a random
 * price also shows some pull in a short window, and only about 5% of them fall below -2.9.
 */
export function ouPull(close: readonly number[], window: number): { halfLife: number; t: number } {
  const none = { halfLife: 999, t: 0 };
  if (close.length < window) return none;
  const sub = close.slice(-window).map((c) => Math.log(c));
  const n = sub.length - 1;
  const mx = meanArr(sub.slice(0, -1));
  const my = (sub[n] - sub[0]) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (sub[i] - mx) * (sub[i + 1] - sub[i] - my);
    den += (sub[i] - mx) * (sub[i] - mx);
  }
  if (den <= 1e-12) return none;
  const beta = num / den;
  if (beta >= 0) return none;
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const e = sub[i + 1] - sub[i] - my - beta * (sub[i] - mx);
    ss += e * e;
  }
  const se = Math.sqrt(ss / (n - 2) / den);
  return { halfLife: -Math.log(2) / Math.log(Math.max(1e-6, 1 + beta)), t: se > 0 ? beta / se : 0 };
}

/** Beta, yearly alpha with its t-statistic, and the last day's move left unexplained by the index, in standard deviations. */
export function capmResidualStats(
  stockRet: readonly number[],
  benchRet: readonly number[],
  window: number,
): { beta: number; alphaAnn: number; alphaT: number; residZ: number; corr: number } {
  if (Math.min(stockRet.length, benchRet.length) < window) return { beta: 1, alphaAnn: 0, alphaT: 0, residZ: 0, corr: 0 };
  const s = stockRet.slice(-window);
  const b = benchRet.slice(-window);
  const ms = meanArr(s);
  const mb = meanArr(b);
  let cov = 0;
  let vs = 0;
  let vb = 0;
  for (let i = 0; i < s.length; i++) {
    const ds = s[i] - ms;
    const db = b[i] - mb;
    cov += ds * db;
    vs += ds * ds;
    vb += db * db;
  }
  const beta = vb > 1e-12 ? cov / vb : 1;
  const alphaDaily = ms - beta * mb;
  const resids = s.map((rv, i) => rv - (alphaDaily + beta * b[i]));
  const rSd = stdevArr(resids.slice(0, -1));
  const residZ = rSd > 1e-9 ? resids[resids.length - 1] / rSd : 0;
  const corr = vs > 1e-12 && vb > 1e-12 ? cov / Math.sqrt(vs * vb) : 0;
  const seAlpha = vb > 1e-12 ? stdevArr(resids) * Math.sqrt(1 / window + (mb * mb) / vb) : 0;
  return { beta, alphaAnn: alphaDaily * 252 * 100, alphaT: seAlpha > 1e-12 ? alphaDaily / seAlpha : 0, residZ, corr };
}

/** Wilder RSI over period `p`, the same figure every card shows. 50, which sets off no detector, when there are too few closes. */
export function rsiPeriod(close: readonly number[], p = 14): number {
  return rsi(close as number[], p) ?? 50;
}

export function smaLast(xs: readonly number[], p: number): number {
  if (!xs.length) return 0;
  const n = Math.min(xs.length, p);
  let s = 0;
  for (let i = xs.length - n; i < xs.length; i++) s += xs[i];
  return s / n;
}

/** The latest exponential average over every close given, started at the first. */
export function emaLast(xs: readonly number[], p: number): number {
  if (!xs.length) return 0;
  const k = 2 / (p + 1);
  let e = xs[0];
  for (let i = 1; i < xs.length; i++) e += (xs[i] - e) * k;
  return e;
}

/** Sessions in a row up (positive) or down (negative) at the end of the series. A day without change ends both. */
export function returnStreak(ret: readonly number[]): number {
  const sign = Math.sign(ret[ret.length - 1] ?? 0);
  if (!sign) return 0;
  let n = 0;
  for (let i = ret.length - 1; i >= 0 && Math.sign(ret[i]) === sign; i--) n++;
  return n * sign;
}

/** Fewest closes a stock needs before the detectors look at it. */
export const MIN_CLOSES = 30;

/** A stock's traded sessions from the panel's arrays, or null with fewer than MIN_CLOSES of them. */
export function buildSeriesView(
  sym: string,
  name: string,
  allDates: readonly string[],
  rawClose: readonly (number | null)[],
  rawVol: readonly number[],
  rawValCr: readonly number[],
  delivPct?: number,
  sector?: string,
): SeriesView | null {
  const dates: string[] = [];
  const at: number[] = [];
  const close: number[] = [];
  const vol: number[] = [];
  const valCr: number[] = [];
  const end = tradedLength(rawVol);
  for (let i = 0; i < end; i++) {
    const c = rawClose[i];
    if (c != null && c > 0) {
      dates.push(allDates[i]);
      at.push(i);
      close.push(c);
      vol.push(rawVol[i] || 0);
      valCr.push(rawValCr[i] || 0);
    }
  }
  if (close.length < MIN_CLOSES) return null;
  const ret: number[] = [];
  const logRet: number[] = [];
  for (let i = 1; i < close.length; i++) {
    const r = close[i] / close[i - 1] - 1;
    ret.push(r);
    logRet.push(Math.log(close[i] / close[i - 1]));
  }
  const n = close.length;
  return {
    sym,
    name,
    dates,
    at,
    close,
    vol,
    valCr,
    ret,
    logRet,
    delivPct,
    dayChgPct: ret[ret.length - 1] * 100,
    lastClose: close[n - 1],
    lastValCr: valCr[n - 1] || 0,
    sector,
  };
}

/** The part of a stock's history that had happened `n` closes after its first. Each list is cut only when a rule asks for it. */
class PastView implements SeriesView {
  private cut: Partial<Record<'dates' | 'at' | 'close' | 'vol' | 'valCr' | 'ret' | 'logRet', never[]>> = {};
  constructor(private full: SeriesView, private from: number, private n: number) {}
  private part<K extends keyof PastView['cut']>(key: K, end: number): SeriesView[K] {
    return (this.cut[key] ??= this.full[key].slice(this.from, end) as never[]);
  }
  get sym() { return this.full.sym; }
  get name() { return this.full.name; }
  get sector() { return this.full.sector; }
  get dates() { return this.part('dates', this.n); }
  get at() { return this.part('at', this.n); }
  get close() { return this.part('close', this.n); }
  get vol() { return this.part('vol', this.n); }
  get valCr() { return this.part('valCr', this.n); }
  get ret() { return this.part('ret', this.n - 1); }
  get logRet() { return this.part('logRet', this.n - 1); }
  get dayChgPct() { return this.n > 1 ? this.full.ret[this.n - 2] * 100 : 0; }
  get lastClose() { return this.full.close[this.n - 1]; }
  get lastValCr() { return this.full.valCr[this.n - 1]; }
}

/** The same stock as it stood `n` closes after its first, from at most the last `span` of them: nothing in it is later than that day. */
export const viewUpTo = (sv: SeriesView, n: number, span = Infinity): SeriesView => new PastView(sv, Math.max(0, n - span), n);

/** The index's return over the same days as each of the stock's returns. `benchRet[i]` is the index's return into the panel's day i + 1. */
export function benchFor(sv: SeriesView, benchRet: readonly number[]): number[] {
  return sv.at.slice(1).map((to, i) => {
    let growth = 1;
    for (let d = sv.at[i]; d < to; d++) growth *= 1 + (benchRet[d] ?? 0);
    return growth - 1;
  });
}
