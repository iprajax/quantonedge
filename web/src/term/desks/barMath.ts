/**
 * Indicators from daily opens, highs, lows and closes, by their usual definitions. Every list answered lines up with the bars given,
 * null until there are enough of them. Wilder's average is the plain average of the first n values; after that each new value counts 1/n.
 */
import type { Candle } from '../../core/dataFiles';
import { mean } from '../quantMath';

export type Bar = Pick<Candle, 'date' | 'open' | 'high' | 'low' | 'close' | 'volume'>;
type Line = (number | null)[];

export function wilder(values: Line, n: number): Line {
  const from = values.findIndex((v) => v != null);
  let held: number | null = null;
  return values.map((v, i) => {
    if (from < 0 || i < from + n - 1) return null;
    held = held == null ? mean(values.slice(from, from + n) as number[]) : (held * (n - 1) + v!) / n;
    return held;
  });
}

/** True range: from the day's low or the close before, whichever is lower, to the day's high or that close, whichever is higher. */
export const trueRanges = (b: Bar[]): number[] => b.map((d, i) => (i ? Math.max(d.high, b[i - 1].close) - Math.min(d.low, b[i - 1].close) : d.high - d.low));

export const atrSeries = (b: Bar[], n: number): Line => wilder(trueRanges(b), n);

/** Wilder's ADX with the two lines behind it: +DI for the share of the range gained upward, −DI downward. */
export function adxSeries(b: Bar[], n: number): { adx: Line; plus: Line; minus: Line } {
  const range = trueRanges(b);
  const moves = b.map((d, i) => {
    if (!i) return [null, null, null];
    const up = d.high - b[i - 1].high;
    const down = b[i - 1].low - d.low;
    return [range[i], up > down && up > 0 ? up : 0, down > up && down > 0 ? down : 0];
  });
  const [tr, pos, neg] = [0, 1, 2].map((k) => wilder(moves.map((m) => m[k]), n));
  const share = (v: Line) => v.map((x, i) => (x == null ? null : tr[i] ? (x / tr[i]!) * 100 : 0));
  const [plus, minus] = [share(pos), share(neg)];
  const dx = plus.map((p, i) => (p == null ? null : p + minus[i]! ? (Math.abs(p - minus[i]!) / (p + minus[i]!)) * 100 : 0));
  return { adx: wilder(dx, n), plus, minus };
}

const typical = (d: Bar) => (d.high + d.low + d.close) / 3;

export function cciSeries(b: Bar[], n: number): Line {
  const t = b.map(typical);
  return t.map((v, i) => {
    if (i < n - 1) return null;
    const part = t.slice(i - n + 1, i + 1);
    const avg = mean(part);
    const off = mean(part.map((x) => Math.abs(x - avg)));
    return off > 1e-9 ? (v - avg) / (0.015 * off) : 0;
  });
}

/** Highest high and lowest low of the n bars up to and with each. */
export function extent(b: Bar[], n: number): { hi: Line; lo: Line } {
  const at = (f: (...v: number[]) => number, k: 'high' | 'low') => b.map((_, i) => (i < n - 1 ? null : f(...b.slice(i - n + 1, i + 1).map((d) => d[k]))));
  return { hi: at(Math.max, 'high'), lo: at(Math.min, 'low') };
}

/** Highest high and lowest low of the n bars before each, leaving that one out. */
export function channelBefore(b: Bar[], n: number): { hi: Line; lo: Line } {
  const { hi, lo } = extent(b, n);
  return { hi: [null, ...hi.slice(0, -1)], lo: [null, ...lo.slice(0, -1)] };
}

/** %K: where the close stands between the lowest low (0) and the highest high (100) of n bars. %D: its average over `smooth` bars. */
export function stochSeries(b: Bar[], n: number, smooth = 3): { k: Line; d: Line } {
  const { hi, lo } = extent(b, n);
  const k = b.map((d, i) => (hi[i] == null ? null : hi[i] === lo[i] ? 50 : ((d.close - lo[i]!) / (hi[i]! - lo[i]!)) * 100));
  return { k, d: k.map((_, i) => (i < n + smooth - 2 ? null : mean(k.slice(i - smooth + 1, i + 1) as number[]))) };
}

/** Money traded (typical price × shares) on days the typical price rose, in % of that on days it rose or fell, over n bars. */
export function mfiSeries(b: Bar[], n: number): Line {
  const t = b.map(typical);
  return b.map((_, i) => {
    if (i < n) return null;
    let up = 0;
    let down = 0;
    for (let j = i - n + 1; j <= i; j++) {
      if (t[j] > t[j - 1]) up += t[j] * b[j].volume;
      else if (t[j] < t[j - 1]) down += t[j] * b[j].volume;
    }
    return up + down ? (up / (up + down)) * 100 : 50;
  });
}

/** The Supertrend line: under the price while it rises, over it while it falls. It turns when a close crosses it. */
export function supertrend(b: Bar[], n: number, times: number): { line: Line; up: (boolean | null)[] } {
  const atr = atrSeries(b, n);
  let [upper, lower, rising] = [0, 0, true];
  const line: Line = [];
  const up = b.map((d, i) => {
    if (atr[i] == null) {
      line.push(null);
      return null;
    }
    const mid = (d.high + d.low) / 2;
    const [top, bottom] = [mid + times * atr[i]!, mid - times * atr[i]!];
    if (atr[i - 1] == null) [upper, lower, rising] = [top, bottom, d.close >= mid];
    else {
      const before = b[i - 1].close;
      const [oldUpper, oldLower] = [upper, lower];
      upper = top < oldUpper || before > oldUpper ? top : oldUpper;
      lower = bottom > oldLower || before < oldLower ? bottom : oldLower;
      rising = rising ? d.close >= lower : d.close > upper;
    }
    line.push(rising ? lower : upper);
    return rising;
  });
  return { line, up };
}

/** Heikin-Ashi candles: the close is the average of the day's four prices, the open the middle of the candle before. */
export function heikin(b: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (const d of b) {
    const last = out[out.length - 1];
    const close = (d.open + d.high + d.low + d.close) / 4;
    const open = last ? (last.open + last.close) / 2 : (d.open + d.close) / 2;
    out.push({ date: d.date, open, close, high: Math.max(d.high, open, close), low: Math.min(d.low, open, close), volume: d.volume });
  }
  return out;
}

/** Floor-trader pivots and Camarilla levels for the session after one with this high, low and close. */
export function pivotLevels({ high, low, close }: Pick<Bar, 'high' | 'low' | 'close'>) {
  const wide = high - low;
  const pivot = (high + low + close) / 3;
  return {
    pivot,
    r1: 2 * pivot - low, r2: pivot + wide, r3: high + 2 * (pivot - low),
    s1: 2 * pivot - high, s2: pivot - wide, s3: low - 2 * (high - pivot),
    camarilla: { r3: close + (wide * 1.1) / 4, r4: close + (wide * 1.1) / 2, s3: close - (wide * 1.1) / 4, s4: close - (wide * 1.1) / 2 },
  };
}

/** One bar for each week (Monday to Sunday) or month, dated by its last session. */
export function gathered(b: Bar[], by: 'week' | 'month'): Bar[] {
  const key = (iso: string) => (by === 'month' ? iso.slice(0, 7) : String(Math.floor((Date.parse(iso) / 864e5 + 3) / 7)));
  const out: Bar[] = [];
  let now = '';
  for (const d of b) {
    const last = out[out.length - 1];
    if (key(d.date) !== now) out.push({ date: d.date, open: d.open, high: d.high, low: d.low, close: d.close, volume: d.volume });
    else out[out.length - 1] = { ...last, date: d.date, high: Math.max(last.high, d.high), low: Math.min(last.low, d.low), close: d.close, volume: last.volume + d.volume };
    now = key(d.date);
  }
  return out;
}

/** Turns of at least min % between highs and lows, as positions of the bars that hold them. The last swing may still be going on. */
export function barSwings(b: Bar[], min: number): { from: number; to: number; up: boolean }[] {
  const points: number[] = [];
  let [hi, lo, way] = [0, 0, 0];
  for (let i = 1; i < b.length; i++) {
    // A bar that sets a new extreme is not also read as the turn from it: which came first within the day is not known.
    const fresh = way >= 0 && b[i].high > b[hi].high;
    const freshLow = way <= 0 && b[i].low < b[lo].low;
    if (fresh) hi = i;
    if (freshLow) lo = i;
    if (way >= 0 && !fresh && b[i].low <= b[hi].high * (1 - min / 100)) {
      points.push(hi);
      [way, lo] = [-1, i];
    } else if (way <= 0 && !freshLow && b[i].high >= b[lo].low * (1 + min / 100)) {
      points.push(lo);
      [way, hi] = [1, i];
    }
  }
  if (way) points.push(way > 0 ? hi : lo);
  // Turns alternate, so each swing's direction follows from the last one's.
  return points.slice(1).map((to, k) => ({ from: points[k], to, up: (points.length - k) % 2 === 0 ? way > 0 : way < 0 }));
}

/** Renko bricks: one for each full step of the close, and one the other way only after it has come back two. `turn` is the close that would do that. */
export function renko(b: Bar[], brick: number): { bricks: { lo: number; hi: number; up: boolean; t: string }[]; turn: number } {
  const bricks: { lo: number; hi: number; up: boolean; t: string }[] = [];
  let [lo, hi] = [b[0].close, b[0].close];
  for (const { close, date } of b) {
    while (close >= hi + brick) {
      [lo, hi] = [hi, hi + brick];
      bricks.push({ lo, hi, up: true, t: date });
    }
    while (close <= lo - brick) {
      [lo, hi] = [lo - brick, lo];
      bricks.push({ lo, hi, up: false, t: date });
    }
  }
  const last = bricks[bricks.length - 1];
  return { bricks, turn: last?.up === false ? hi + brick : lo - brick };
}
