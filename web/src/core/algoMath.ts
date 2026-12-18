/**
 * Pure client-side Quantitative Time-Series & Statistical Anomaly Detection Kernel.
 * Zero backend · deterministic math operating directly on real 743-day NSE/BSE closes,
 * volumes, turnover, Nifty 50 benchmark, and today's exchange delivery/deal feeds.
 */

export interface SeriesView {
  sym: string;
  name: string;
  dates: string[];
  close: number[];
  vol: number[];
  valCr: number[];
  ret: number[]; // daily simple returns (length = close.length - 1)
  logRet: number[]; // daily log returns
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
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function quantileArr(xs: readonly number[], q: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const pos = clamp(q, 0, 1) * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return s[lo];
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/** Standard Z-score of last value vs rolling window of preceding values. */
export function rollingZScore(xs: readonly number[], window: number): number {
  if (xs.length < Math.max(6, window)) return 0;
  const sub = xs.slice(-window);
  const last = sub[sub.length - 1];
  const base = sub.slice(0, -1);
  const m = meanArr(base);
  const sd = stdevArr(base, m);
  return sd > 1e-9 ? (last - m) / sd : 0;
}

/** Robust Modified Z-Score using Median Absolute Deviation (MAD) — immune to prior outliers! */
export function modifiedZScore(xs: readonly number[], window: number): number {
  if (xs.length < Math.max(8, window)) return 0;
  const sub = xs.slice(-window);
  const last = sub[sub.length - 1];
  const base = sub.slice(0, -1);
  const med = medianArr(base);
  const absDev = base.map((v) => Math.abs(v - med));
  const mad = medianArr(absDev);
  if (mad <= 1e-9) return 0;
  return (0.6745 * (last - med)) / mad;
}

/** Tukey IQR outlier distance (>1.5 mild outlier, >3.0 extreme outlier). */
export function iqrOutlierScore(xs: readonly number[], window: number): number {
  if (xs.length < Math.max(10, window)) return 0;
  const sub = xs.slice(-window);
  const last = sub[sub.length - 1];
  const base = sub.slice(0, -1);
  const q1 = quantileArr(base, 0.25);
  const q3 = quantileArr(base, 0.75);
  const iqr = Math.max(1e-9, q3 - q1);
  if (last > q3) return (last - q3) / iqr;
  if (last < q1) return (last - q1) / iqr;
  return 0;
}

/** Rolling skewness & excess kurtosis of returns (detects asymmetric fat-tail regimes). */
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

/**
 * Page's Two-Sided CUSUM Structural Break Detector (standardised by rolling vol).
 * Detects persistent mean-shift changepoints even when single-day returns look modest!
 */
export function cusumScores(ret: readonly number[], window: number, kDrift = 0.5): { pos: number; neg: number } {
  if (ret.length < Math.max(20, window)) return { pos: 0, neg: 0 };
  const sub = ret.slice(-window);
  const base = sub.slice(0, Math.floor(window * 0.65));
  const mu = meanArr(base);
  const sd = Math.max(1e-6, stdevArr(base, mu));
  let sPos = 0;
  let sNeg = 0;
  for (let i = Math.floor(window * 0.65); i < sub.length; i++) {
    const z = (sub[i] - mu) / sd;
    sPos = Math.max(0, sPos + z - kDrift);
    sNeg = Math.max(0, sNeg - z - kDrift);
  }
  return { pos: sPos, neg: sNeg };
}

/**
 * EWMA Control Chart Z-statistic (Roberts 1959).
 * Sensitive to small persistent regime shifts (0.5σ–1.5σ) that simple Z-scores miss.
 */
export function ewmaControlZ(ret: readonly number[], window: number, lambda = 0.2): number {
  if (ret.length < Math.max(20, window)) return 0;
  const sub = ret.slice(-window);
  const mu = meanArr(sub.slice(0, Math.max(10, window - 10)));
  const sd = Math.max(1e-6, stdevArr(sub.slice(0, Math.max(10, window - 10)), mu));
  let ew = mu;
  for (let i = 0; i < sub.length; i++) {
    ew = lambda * sub[i] + (1 - lambda) * ew;
  }
  const sigmaEw = sd * Math.sqrt(lambda / (2 - lambda));
  return sigmaEw > 1e-9 ? (ew - mu) / sigmaEw : 0;
}

/** Two-sample Welch T-statistic testing whether recent regime mean broke away from prior baseline. */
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

/** Variance Ratio F-stat (fast realized variance / slow realized variance). */
export function volRegimeRatio(ret: readonly number[], fastWin: number, slowWin: number): number {
  if (ret.length < Math.max(fastWin + 5, slowWin)) return 1;
  const sdFast = stdevArr(ret.slice(-fastWin));
  const sdSlow = stdevArr(ret.slice(-slowWin));
  return sdSlow > 1e-9 ? sdFast / sdSlow : 1;
}

/**
 * Hurst Exponent via Rescaled Range (R/S) across multi-scale sub-blocks.
 * H > 0.60 => persistent trending memory; H < 0.40 => anti-persistent mean-reversion; H ≈ 0.50 => random walk.
 */
export function hurstExponent(ret: readonly number[], window: number): number {
  if (ret.length < Math.max(40, window)) return 0.5;
  const sub = ret.slice(-window);
  const lags = [8, 16, 32, 64].filter((l) => l <= Math.floor(sub.length / 2));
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
      const sd = stdevArr(seg, m);
      if (sd <= 1e-9) continue;
      let cum = 0;
      let mn = 0;
      let mx = 0;
      for (let i = 0; i < seg.length; i++) {
        cum += seg[i] - m;
        if (cum < mn) mn = cum;
        if (cum > mx) mx = cum;
      }
      const rs = (mx - mn) / sd;
      if (rs > 0) {
        rsSum += rs;
        valid++;
      }
    }
    if (valid > 0) {
      xs.push(Math.log(lag));
      ys.push(Math.log(rsSum / valid));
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
  return den > 1e-9 ? clamp(num / den, 0.05, 0.98) : 0.5;
}

/**
 * Permutation Entropy (Bandt-Pompe, order d=3) normalized to [0, 1].
 * Low entropy (<0.72) signals abnormally structured / algorithmic / deterministic flow!
 */
export function permutationEntropy(close: readonly number[], window: number): number {
  if (close.length < Math.max(20, window)) return 1;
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

/** Kaufman Efficiency Ratio: net price displacement / sum of absolute daily paths [0..1]. */
export function efficiencyRatio(close: readonly number[], window: number): number {
  if (close.length <= window) return 0;
  const sub = close.slice(-(window + 1));
  const net = Math.abs(sub[sub.length - 1] - sub[0]);
  let path = 0;
  for (let i = 1; i < sub.length; i++) path += Math.abs(sub[i] - sub[i - 1]);
  return path > 1e-9 ? net / path : 0;
}

/** Lag-k return autocorrelation [-1..1]. */
export function autoCorr(ret: readonly number[], window: number, lag = 1): number {
  if (ret.length < Math.max(20, window + lag)) return 0;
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

/** Lo-MacKinlay Variance Ratio VR(q) = Var(q-day return) / (q * Var(1-day return)). */
export function varianceRatio(logRet: readonly number[], window: number, q = 5): number {
  if (logRet.length < Math.max(window, q * 6)) return 1;
  const sub = logRet.slice(-window);
  const v1 = Math.pow(stdevArr(sub), 2);
  if (v1 <= 1e-12) return 1;
  const qRets: number[] = [];
  for (let i = 0; i <= sub.length - q; i++) {
    let s = 0;
    for (let j = 0; j < q; j++) s += sub[i + j];
    qRets.push(s);
  }
  const vq = Math.pow(stdevArr(qRets), 2);
  return vq / (q * v1);
}

/** Amihud Illiquidity Ratio shock: (|r_t| / valCr_t) divided by rolling median illiquidity. */
export function amihudShock(ret: readonly number[], valCr: readonly number[], window: number): number {
  if (ret.length < window || valCr.length < window + 1) return 1;
  const ratios: number[] = [];
  const off = valCr.length - ret.length;
  const start = ret.length - window;
  for (let i = start; i < ret.length; i++) {
    const v = Math.max(0.05, valCr[i + off] || 0);
    ratios.push(Math.abs(ret[i]) / v);
  }
  const latest = ratios[ratios.length - 1];
  const med = medianArr(ratios.slice(0, -1));
  return med > 1e-9 ? latest / med : 1;
}

/** Ornstein-Uhlenbeck mean-reversion half-life (in trading sessions) on log prices. */
export function ouHalfLife(close: readonly number[], window: number): number {
  if (close.length < Math.max(25, window)) return 999;
  const sub = close.slice(-window).map((c) => Math.log(Math.max(0.01, c)));
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 1; i < sub.length; i++) {
    x.push(sub[i - 1]);
    y.push(sub[i] - sub[i - 1]);
  }
  const mx = meanArr(x);
  const my = meanArr(y);
  let num = 0;
  let den = 0;
  for (let i = 0; i < x.length; i++) {
    num += (x[i] - mx) * (y[i] - my);
    den += (x[i] - mx) * (x[i] - mx);
  }
  const beta = den > 1e-12 ? num / den : 0;
  if (beta >= -0.002) return 999;
  return clamp(-Math.log(2) / beta, 1, 500);
}

/** Rolling CAPM Beta, Alpha & latest Idiosyncratic Residual Z-score vs Nifty 50 benchmark. */
export function capmResidualStats(
  stockRet: readonly number[],
  benchRet: readonly number[],
  window: number,
): { beta: number; alphaAnn: number; residZ: number; corr: number } {
  const n = Math.min(stockRet.length, benchRet.length);
  if (n < Math.max(20, window)) return { beta: 1, alphaAnn: 0, residZ: 0, corr: 0 };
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
  return { beta, alphaAnn: alphaDaily * 252 * 100, residZ, corr };
}

/** Wilder RSI over period `p`. */
export function rsiPeriod(close: readonly number[], p = 14): number {
  if (close.length < p + 2) return 50;
  let gains = 0;
  let losses = 0;
  const start = Math.max(1, close.length - p * 3);
  for (let i = start; i < start + p && i < close.length; i++) {
    const d = close[i] - close[i - 1];
    if (d > 0) gains += d;
    else losses -= d;
  }
  let avgG = gains / p;
  let avgL = losses / p;
  for (let i = start + p; i < close.length; i++) {
    const d = close[i] - close[i - 1];
    avgG = (avgG * (p - 1) + (d > 0 ? d : 0)) / p;
    avgL = (avgL * (p - 1) + (d < 0 ? -d : 0)) / p;
  }
  if (avgL <= 1e-9) return 100;
  const rs = avgG / avgL;
  return 100 - 100 / (1 + rs);
}

export function smaLast(xs: readonly number[], p: number): number {
  if (!xs.length) return 0;
  const n = Math.min(xs.length, p);
  let s = 0;
  for (let i = xs.length - n; i < xs.length; i++) s += xs[i];
  return s / n;
}

export function emaLast(xs: readonly number[], p: number): number {
  if (!xs.length) return 0;
  const k = 2 / (p + 1);
  let e = xs[Math.max(0, xs.length - p * 3)];
  for (let i = Math.max(1, xs.length - p * 3 + 1); i < xs.length; i++) {
    e = xs[i] * k + e * (1 - k);
  }
  return e;
}

/** Consecutive up (>0) or down (<0) trading session streak at end of series. */
export function returnStreak(ret: readonly number[]): number {
  if (!ret.length) return 0;
  const lastSign = ret[ret.length - 1] >= 0 ? 1 : -1;
  let streak = 0;
  for (let i = ret.length - 1; i >= 0; i--) {
    if ((ret[i] >= 0 ? 1 : -1) === lastSign) streak++;
    else break;
  }
  return streak * lastSign;
}

/** Builds a fast SeriesView from raw MarketPanel stock arrays + optional delivery %. */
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
  const close: number[] = [];
  const vol: number[] = [];
  const valCr: number[] = [];
  for (let i = 0; i < allDates.length; i++) {
    const c = rawClose[i];
    if (c != null && c > 0) {
      dates.push(allDates[i]);
      close.push(c);
      vol.push(rawVol[i] || 0);
      valCr.push(rawValCr[i] || 0);
    }
  }
  if (close.length < 30) return null;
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
