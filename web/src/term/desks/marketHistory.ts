/** What the leading stocks did on each day since the price history starts: counted once, then read by every mood and breadth card. */
import { spanStart } from '../quantMath';
import { coreSnaps, type DataCtx } from '../kit';

export const AVERAGES = [20, 50, 100, 200] as const;
export type Average = (typeof AVERAGES)[number];

/** One entry per session. Null where the history is still too short for the figure. */
export interface MarketHistory {
  dates: string[];
  stocks: number;
  rose: number[];
  fell: number[];
  /** Rupees (₹ crore) traded in the stocks that rose, and in those that fell. */
  roseCr: number[];
  fellCr: number[];
  /** % of stocks above their own average of that many days. */
  above: Record<Average, (number | null)[]>;
  /** Stocks at the highest or lowest close of the year to that day. */
  highs: (number | null)[];
  lows: (number | null)[];
  /** ₹100 spread equally over all the stocks, every day. */
  average: number[];
  /** Standard deviation of the day's returns across stocks, in points. */
  spread: number[];
  /** Each stock's close by session, null before its history starts or on a day without a trade. */
  closes: Map<string, (number | null)[]>;
}

const held = new WeakMap<object, Map<string, MarketHistory>>();

/** The day-by-day record of all leading stocks, or of the leading ones in `members`. */
export function marketHistory(ctx: DataCtx, name = '', members: Set<string> | null = null): MarketHistory {
  const mine = held.get(ctx.panel) || new Map<string, MarketHistory>();
  held.set(ctx.panel, mine);
  const key = `${name}|${ctx.universe?.asOf || ''}`;
  const hit = mine.get(key);
  if (hit) return hit;
  const syms = coreSnaps(ctx).flatMap((s) => (!members || members.has(s.sym) ? [s.sym] : []));
  const made = build(syms, ctx);
  mine.set(key, made);
  return made;
}

function build(syms: string[], ctx: DataCtx): MarketHistory {
  const { dates } = ctx.panel;
  const n = dates.length;
  const zeros = () => new Array<number>(n).fill(0);
  const rose = zeros();
  const fell = zeros();
  const roseCr = zeros();
  const fellCr = zeros();
  const sum = zeros();
  const squares = zeros();
  const counted = zeros();
  const over = Object.fromEntries(AVERAGES.map((k) => [k, { n: zeros(), of: zeros() }])) as Record<Average, { n: number[]; of: number[] }>;
  const highs = zeros();
  const lows = zeros();
  const aged = zeros();
  const closes = new Map<string, (number | null)[]>();
  const yearAgo = yearStarts(dates);

  for (const sym of syms) {
    const { close, vol, valCr } = ctx.panel.stocks[sym];
    const first = close.findIndex((c) => c != null);
    if (first < 0) continue;
    closes.set(sym, close.map((c, i) => (vol[i] > 0 ? c : null)));
    const total = new Array<number>(n + 1).fill(0);
    const top: number[] = [];
    const bottom: number[] = [];
    let from = first;
    for (let t = first; t < n; t++) {
      const c = close[t]!;
      total[t + 1] = total[t] + c;
      while (top.length && close[top[top.length - 1]]! <= c) top.pop();
      while (bottom.length && close[bottom[bottom.length - 1]]! >= c) bottom.pop();
      top.push(t);
      bottom.push(t);
      const start = yearAgo[t];
      if (start != null && start >= first) {
        from = start;
        while (top[0] < from) top.shift();
        while (bottom[0] < from) bottom.shift();
      }
      if (!(vol[t] > 0)) continue;
      for (const k of AVERAGES) {
        if (t - first + 1 < k) continue;
        over[k].of[t]++;
        if (c > (total[t + 1] - total[t + 1 - k]) / k) over[k].n[t]++;
      }
      if (start != null && start >= first) {
        aged[t]++;
        if (close[top[0]]! <= c) highs[t]++;
        if (close[bottom[0]]! >= c) lows[t]++;
      }
      if (t === first) continue;
      const r = (c / close[t - 1]! - 1) * 100;
      counted[t]++;
      sum[t] += r;
      squares[t] += r * r;
      if (r > 0) {
        rose[t]++;
        roseCr[t] += valCr[t] || 0;
      } else if (r < 0) {
        fell[t]++;
        fellCr[t] += valCr[t] || 0;
      }
    }
  }

  const average = zeros();
  average[0] = 100;
  for (let t = 1; t < n; t++) average[t] = average[t - 1] * (1 + (counted[t] ? sum[t] / counted[t] : 0) / 100);
  return {
    dates,
    stocks: closes.size,
    rose,
    fell,
    roseCr,
    fellCr,
    above: Object.fromEntries(AVERAGES.map((k) => [k, over[k].n.map((v, t) => (over[k].of[t] ? (v / over[k].of[t]) * 100 : null))])) as MarketHistory['above'],
    highs: highs.map((v, t) => (aged[t] ? v : null)),
    lows: lows.map((v, t) => (aged[t] ? v : null)),
    average,
    spread: squares.map((v, t) => (counted[t] > 1 ? Math.sqrt(Math.max(0, v - sum[t] ** 2 / counted[t]) / (counted[t] - 1)) : 0)),
    closes,
  };
}

/** For each session, the last one on or before the same date a year earlier. */
function yearStarts(dates: string[]): (number | null)[] {
  const last = spanStart(dates, '1Y');
  let at = -1;
  return dates.map((d, t) => {
    if (t === dates.length - 1) return last;
    const from = `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
    while (dates[at + 1] <= from) at++;
    return at >= 0 ? at : null;
  });
}

/** Average of the `n` values up to each position; null until there are that many. */
export function rolling(values: (number | null)[], n: number): (number | null)[] {
  return values.map((_, i) => {
    const part = values.slice(i - n + 1, i + 1);
    return i + 1 < n || part.some((v) => v == null) ? null : (part as number[]).reduce((a, v) => a + v, 0) / n;
  });
}

/** Share of the stocks that moved which rose, in %. */
export const risingShare = (h: MarketHistory): (number | null)[] => h.rose.map((up, t) => (up + h.fell[t] ? (up / (up + h.fell[t])) * 100 : null));

// ─── Mood ───────────────────────────────────────────────────────────────────

export const MOOD_PARTS = [
  ['breadth', 'Above 50-day average', 'Share of stocks above their 50-day average'],
  ['trend', 'Trend', 'The average stock against its 125-day average: 8% below scores 0, 8% above scores 100'],
  ['momentum', 'Past month', 'The average stock over 21 sessions: a fall of 8% scores 0, a rise of 8% scores 100'],
  ['highs', 'New highs', 'New 52-week highs as a share of new highs and lows together; 50 when there are none'],
  ['calm', 'Calm', "How calm the last 20 sessions were next to the past year's: 100 is the calmest"],
  ['advancers', 'Rising stocks', 'Share of moving stocks that rose, averaged over five sessions'],
] as const;
export type MoodPart = (typeof MOOD_PARTS)[number][0];
export interface Mood {
  score: number;
  parts: Record<MoodPart, number>;
}

export const MOOD_BANDS = [
  { from: 0, to: 25, label: 'Extreme fear', color: 'red' },
  { from: 25, to: 45, label: 'Fear', color: 'saffron' },
  { from: 45, to: 55, label: 'Neutral', color: 'muted' },
  { from: 55, to: 75, label: 'Greed', color: 'blue' },
  { from: 75, to: 100, label: 'Extreme greed', color: 'green' },
] as const;
export const moodWord = (score: number) => MOOD_BANDS.find((b) => score < b.to)?.label || 'Extreme greed';

const scaled = (v: number) => Math.max(0, Math.min(100, ((v + 8) / 16) * 100));
const moods = new WeakMap<MarketHistory, (Mood | null)[]>();

/** The mood at each session: the plain average of six parts, each from 0 (fear) to 100 (greed). Null until all six can be worked out. */
export function moodHistory(h: MarketHistory): (Mood | null)[] {
  const done = moods.get(h);
  if (done) return done;
  const slow = rolling(h.average, 125);
  const share = rolling(risingShare(h), 5);
  const daily = h.average.map((v, t) => (t ? v / h.average[t - 1] - 1 : null));
  const swings = daily.map((_, t) => {
    const part = daily.slice(t - 19, t + 1);
    if (t < 20 || part.some((v) => v == null)) return null;
    const m = (part as number[]).reduce((a, v) => a + v, 0) / 20;
    return Math.sqrt((part as number[]).reduce((a, v) => a + (v - m) ** 2, 0) / 19);
  });
  const out = h.dates.map((_, t): Mood | null => {
    const above = h.above[50][t];
    const year = swings.slice(Math.max(0, t - 251), t + 1).filter((v): v is number => v != null);
    const now = swings[t];
    if (above == null || slow[t] == null || share[t] == null || h.highs[t] == null || now == null || year.length < 200) return null;
    const extremes = h.highs[t]! + h.lows[t]!;
    const parts = {
      breadth: above,
      trend: scaled((h.average[t] / slow[t]! - 1) * 100),
      momentum: scaled((h.average[t] / h.average[t - 21] - 1) * 100),
      highs: extremes ? (h.highs[t]! / extremes) * 100 : 50,
      calm: 100 - (year.filter((v) => v <= now).length / year.length) * 100,
      advancers: share[t]!,
    };
    return { parts, score: Object.values(parts).reduce((a, v) => a + v, 0) / 6 };
  });
  moods.set(h, out);
  return out;
}

// ─── Regime ─────────────────────────────────────────────────────────────────

/** The market's state in a few words, from how many stocks are above their 200-day and 50-day averages. */
export function regimeOf(above200: number, above50: number): { label: string; why: string; tone: 'up' | 'down' | 'warn' | 'blue' } {
  if (above200 >= 60 && above50 >= 55) return { label: 'Broad uptrend', why: 'at least 60% of stocks are above their 200-day average and 55% above their 50-day', tone: 'up' };
  if (above200 <= 40 && above50 <= 45) return { label: 'Broad downtrend', why: 'no more than 40% of stocks are above their 200-day average and 45% above their 50-day', tone: 'down' };
  if (above50 > above200 + 10) return { label: 'Recovering', why: 'more stocks are above their 50-day average than their 200-day, by over 10 points', tone: 'up' };
  if (above50 < above200 - 10) return { label: 'Weakening', why: 'fewer stocks are above their 50-day average than their 200-day, by over 10 points', tone: 'warn' };
  return { label: 'Mixed', why: 'neither the short nor the long trend covers a clear majority of stocks', tone: 'blue' };
}
