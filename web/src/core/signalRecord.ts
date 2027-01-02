/**
 * What came after a detector's past signals, next to what came after any other day, and how many stocks would pass it by
 * chance. A signal only ever sees the closes up to its own day.
 */
import type { MarketPanelData } from '../types';
import type { AlgoContext, AlgoSpec } from './algoLibrary';
import { MIN_CLOSES, medianArr, viewUpTo, type SeriesView } from './algoMath';

/** Sessions after a signal over which the stock is compared with the Nifty 50: about a month. */
export const SESSIONS_AFTER = 20;

export interface Outcome {
  /** Days of a stock counted */
  days: number;
  /** % of them after which the stock did better than the Nifty 50 */
  beat: number;
  /** The middle one of the stocks' returns less the index's, % */
  median: number;
}

export interface SignalRecord {
  from: string;
  to: string;
  /** True when every day was looked at, false when only a part of them, spread evenly */
  everyDay: boolean;
  signals: Outcome;
  /** Every day that was looked at, signal or not */
  anyDay: Outcome;
  /** False when the gap between the two is no larger than luck often gives, or there are too few signals to tell */
  clear: boolean;
}

/** Each round looks at every stock once in this many sessions, a few days later than the round before. */
const STRIDE = 20;
const ROUND_STARTS = Array.from({ length: STRIDE }, (_, i) => (i * 7) % STRIDE);
/** Rounds stop at this many signals, or before reading more than this many closes: a second or two on a phone. */
const ENOUGH_SIGNALS = 400;
const CLOSES_READ = 6e6;

/** Lets the page draw and answer taps between slices of work. */
const SLICE_MS = 40;
export const breathe = () => new Promise<void>((resolve) => setTimeout(resolve));
/** Call it between steps of a long piece of work: it breathes when a slice is over. */
function slices(): () => Promise<void> | void {
  let from = performance.now();
  return () => {
    if (performance.now() - from > SLICE_MS) return breathe().then(() => void (from = performance.now()));
  };
}

/** Stocks whose prices make a jump that is not a gain or a loss are left out of anything measured over time. */
export function withoutJumps(views: Iterable<SeriesView>, panel: MarketPanelData): SeriesView[] {
  return [...views].filter((sv) => panel.priceNotes?.[sv.sym]?.now == null);
}

const outcomeOf = (ahead: number[]): Outcome => ({
  days: ahead.length,
  beat: (ahead.filter((v) => v > 0).length / Math.max(1, ahead.length)) * 100,
  median: medianArr(ahead) * 100,
});

/** Null for a rule whose past cannot be checked, without index history, or when it never fired. */
export async function signalRecord(algo: AlgoSpec, views: SeriesView[], ctx: AlgoContext): Promise<SignalRecord | null> {
  if (algo.lastSessionOnly || !ctx.benchRet.length) return null;
  const index = [1];
  for (const r of ctx.benchRet) index.push(index[index.length - 1] * (1 + r));
  const start = Math.max(algo.needs, MIN_CLOSES);
  const signals: number[] = [];
  const all: number[] = [];
  const month: number[] = [];
  let [from, to, read] = ['', '', 0];
  const pause = slices();

  let rounds = 0;
  while (rounds < STRIDE && signals.length < ENOUGH_SIGNALS && read + read / Math.max(1, rounds) <= CLOSES_READ) {
    const shift = ROUND_STARTS[rounds++];
    for (const [i, sv] of views.entries()) {
      await pause();
      // Each stock starts a day later than the one before, so every date is covered.
      for (let n = start + ((i + shift) % STRIDE); n + SESSIONS_AFTER <= sv.close.length; n += STRIDE) {
        const end = n - 1 + SESSIONS_AFTER;
        const ahead = sv.close[end] / sv.close[n - 1] - index[sv.at[end]] / index[sv.at[n - 1]];
        const date = sv.dates[n - 1];
        if (!from || date < from) from = date;
        if (date > to) to = date;
        all.push(ahead);
        read += algo.wholeHistory ? n : algo.needs;
        if (!algo.evaluate(viewUpTo(sv, n, algo.wholeHistory ? undefined : algo.needs), ctx).triggered) continue;
        signals.push(ahead);
        month.push(Math.floor(sv.at[n - 1] / SESSIONS_AFTER));
      }
    }
  }
  if (!signals.length) return null;

  // Signals close together in time share the same market, so they are weighed by month and not one by one.
  const anyDay = outcomeOf(all);
  const gaps = new Map<number, number>();
  signals.forEach((v, k) => gaps.set(month[k], (gaps.get(month[k]) || 0) + (v > 0 ? 1 : 0) - anyDay.beat / 100));
  const total = [...gaps.values()].reduce((a, b) => a + b, 0);
  const spread = Math.sqrt([...gaps.values()].reduce((a, b) => a + b * b, 0));
  return { from, to, everyDay: rounds === STRIDE, signals: outcomeOf(signals), anyDay, clear: gaps.size >= 10 && signals.length >= 30 && Math.abs(total) >= 2 * spread };
}

/** Small seeded generator, so the same closes always give the same answer (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The same stock with its days, each with its volume and turnover, in a random order. */
export function shuffled(sv: SeriesView, random: () => number): SeriesView {
  const order = sv.ret.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const close = [sv.close[0]];
  for (const i of order) close.push(close[close.length - 1] * (1 + sv.ret[i]));
  const ret = order.map((i) => sv.ret[i]);
  return {
    ...sv,
    close,
    ret,
    logRet: order.map((i) => sv.logRet[i]),
    vol: [sv.vol[0], ...order.map((i) => sv.vol[i + 1])],
    valCr: [sv.valCr[0], ...order.map((i) => sv.valCr[i + 1])],
    dayChgPct: ret[ret.length - 1] * 100,
    lastClose: close[close.length - 1],
  };
}

const ROUNDS = 3;

/** How many of these stocks pass on average when each one's days are put in random order: what luck alone gives. */
export async function passesByChance(algo: AlgoSpec, views: SeriesView[], ctx: AlgoContext): Promise<number> {
  const random = seeded(7);
  const pause = slices();
  let passed = 0;
  for (const sv of views) {
    await pause();
    for (let r = 0; r < ROUNDS; r++) if (algo.evaluate(shuffled(sv, random), ctx).triggered) passed++;
  }
  return passed / ROUNDS;
}
