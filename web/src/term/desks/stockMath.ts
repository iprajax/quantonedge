/** Figures from a list of daily closes that only the cards about one stock need. Shared ones are in quantMath.ts. */
import { dailyReturns, drawdownSeries, mean } from '../quantMath';

/** The value a share q of the numbers lies below, between neighbours where it falls between two of them. */
export function quantile(values: number[], q: number): number {
  const v = [...values].sort((a, b) => a - b);
  const at = (v.length - 1) * q;
  const i = Math.floor(at);
  return v[i] + (v[Math.min(i + 1, v.length - 1)] - v[i]) * (at - i);
}

export const median = (values: number[]): number => quantile(values, 0.5);

/** How many % of the numbers are below v. */
export const shareBelow = (values: number[], v: number): number => (values.filter((x) => x < v).length / values.length) * 100;

/** Standard deviation of a sample (divided by n − 1), for short windows. */
export function sampleStdev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1));
}

export const moment = (values: number[], k: number): number => {
  const m = mean(values);
  return mean(values.map((v) => (v - m) ** k));
};

/** Yearly volatility in % of the n daily changes up to each close, null until there are n of them. */
export function rollingVol(close: number[], n: number): (number | null)[] {
  const r = dailyReturns(close);
  return close.map((_, i) => (i < n ? null : sampleStdev(r.slice(i - n, i)) * Math.sqrt(252) * 100));
}

/** A fall from a high: where it began, its lowest close, and the close that got back to the high (null while still below it). */
export interface Fall {
  peak: number;
  low: number;
  back: number | null;
  depth: number;
}

export function falls(close: number[]): Fall[] {
  const dd = drawdownSeries(close);
  const out: Fall[] = [];
  let peak = 0;
  let low = -1;
  dd.forEach((v, i) => {
    if (v < 0) {
      if (low < 0 || v < dd[low]) low = i;
      return;
    }
    if (low >= 0) out.push({ peak, low, back: i, depth: dd[low] });
    peak = i;
    low = -1;
  });
  if (low >= 0) out.push({ peak, low, back: null, depth: dd[low] });
  return out.sort((a, b) => a.depth - b.depth);
}

export interface MonthMove {
  year: number;
  /** 1 to 12. */
  month: number;
  change: number;
  /** Positions of the close it is measured from and of the month's last close, and whether the month is still running. */
  from: number;
  at: number;
  running: boolean;
}

/** Each calendar month's change, from the last close of the month before. The month the history starts in has none. */
export function monthMoves(dates: string[], close: number[]): MonthMove[] {
  const ends = dates.flatMap((d, i) => (i === dates.length - 1 || dates[i + 1].slice(0, 7) !== d.slice(0, 7) ? [i] : []));
  return ends.slice(1).map((at, k) => ({
    year: Number(dates[at].slice(0, 4)),
    month: Number(dates[at].slice(5, 7)),
    change: (close[at] / close[ends[k]] - 1) * 100,
    from: ends[k],
    at,
    running: at === dates.length - 1,
  }));
}

export interface YearMove {
  year: number;
  /** Position of the close the year is measured from, and of its last close. */
  from: number;
  to: number;
  change: number;
  /** False for the year now running, and for a year the history starts in the middle of. */
  whole: boolean;
}

/** Each calendar year's change, from the last close of the year before, or from the first close held. */
export function yearMoves(dates: string[], close: number[]): YearMove[] {
  const years = [...new Set(dates.map((d) => d.slice(0, 4)))];
  return years.flatMap((y, k) => {
    const first = dates.findIndex((d) => d.startsWith(y));
    const to = k === years.length - 1 ? dates.length - 1 : dates.findIndex((d) => d.startsWith(years[k + 1])) - 1;
    const from = Math.max(0, first - 1);
    return to > from ? [{ year: Number(y), from, to, change: (close[to] / close[from] - 1) * 100, whole: k > 0 && k < years.length - 1 }] : [];
  });
}

/** Runs of closes that moved the same way. An unchanged close ends a run. */
export function runs(close: number[]): { up: boolean; start: number; end: number; days: number }[] {
  const out: { up: boolean; start: number; end: number; days: number }[] = [];
  for (let i = 1; i < close.length; i++) {
    const d = Math.sign(close[i] - close[i - 1]);
    const last = out[out.length - 1];
    if (!d) continue;
    if (last && last.end === i - 1 && last.up === d > 0) {
      last.end = i;
      last.days += 1;
    } else out.push({ up: d > 0, start: i - 1, end: i, days: 1 });
  }
  return out;
}

/** Highest and lowest of the n closes before each close, leaving that close out. Null until there are n of them. */
export function channel(close: number[], n: number): { hi: (number | null)[]; lo: (number | null)[] } {
  const at = (f: (...v: number[]) => number) => close.map((_, i) => (i < n ? null : f(...close.slice(i - n, i))));
  return { hi: at(Math.max), lo: at(Math.min) };
}

/** Closes that are the highest or lowest of the w sessions on each side of them. */
export function turningPoints(close: number[], w: number): { at: number; high: boolean }[] {
  const out: { at: number; high: boolean }[] = [];
  for (let i = w; i < close.length - w; i++) {
    const near = close.slice(i - w, i + w + 1);
    if (close[i] === Math.max(...near)) out.push({ at: i, high: true });
    else if (close[i] === Math.min(...near)) out.push({ at: i, high: false });
  }
  return out;
}

/** Positions to draw: at most `max` of them, evenly spaced, always with the last. */
export function spaced(n: number, max = 170): number[] {
  const step = Math.ceil(n / max);
  return Array.from({ length: n }, (_, i) => i).filter((i) => (n - 1 - i) % step === 0);
}

/** Share of a bell curve further than k standard deviations out on one side (Abramowitz and Stegun 26.2.17). */
export function bellTail(k: number): number {
  const t = 1 / (1 + 0.2316419 * k);
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return (Math.exp((-k * k) / 2) / Math.sqrt(2 * Math.PI)) * poly;
}

/** Daily volatility in % after each close, where each new day counts for 1 − lambda of it. Starts from the first 60 days. */
export function weightedVol(close: number[], lambda: number): (number | null)[] {
  const r = close.slice(1).map((c, i) => Math.log(c / close[i]));
  const seed = Math.min(60, r.length);
  let v = mean(r.slice(0, seed).map((x) => x * x));
  return close.map((_, i) => {
    if (i < seed) return null;
    if (i > seed) v = lambda * v + (1 - lambda) * r[i - 1] ** 2;
    return Math.sqrt(v) * 100;
  });
}

/** Counts of the values in equal steps from lo to hi. Anything beyond an end is counted in the end bar. */
export function binned(values: number[], lo: number, hi: number, n: number): { x0: number; x1: number; count: number }[] {
  const wide = (hi - lo) / n;
  const counts = Array.from({ length: n }, () => 0);
  for (const v of values) counts[Math.max(0, Math.min(n - 1, Math.floor((v - lo) / wide)))] += 1;
  return counts.map((count, i) => ({ x0: Number((lo + i * wide).toFixed(2)), x1: Number((lo + (i + 1) * wide).toFixed(2)), count }));
}

/** % change n sessions after each of these days, for the days that are followed by that many. */
export const later = (close: number[], at: number[], n: number): number[] => at.filter((i) => i + n < close.length).map((i) => (close[i + n] / close[i] - 1) * 100);

/** Moves between closes from which the price turned back by at least min %. The last one may still be going on. */
export function swings(close: number[], min: number): { from: number; to: number }[] {
  const points: number[] = [];
  let [hi, lo, way] = [0, 0, 0];
  for (let i = 1; i < close.length; i++) {
    if (close[i] > close[hi]) hi = i;
    if (close[i] < close[lo]) lo = i;
    if (way >= 0 && close[i] <= close[hi] * (1 - min / 100)) {
      points.push(hi);
      [way, lo] = [-1, i];
    } else if (way <= 0 && close[i] >= close[lo] * (1 + min / 100)) {
      points.push(lo);
      [way, hi] = [1, i];
    }
  }
  if (way) points.push(way > 0 ? hi : lo);
  return points.slice(1).map((to, k) => ({ from: points[k], to }));
}
