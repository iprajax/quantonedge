/**
 * The anomaly detectors: rules over a stock's closes, volume and turnover, its moves beside the Nifty 50, and the delivery,
 * bulk-deal and F&O-ban lists of the last session. Each limit is written once and used by both the rule and the text that
 * states it. A rule only ever reads the sessions it is given, so the same one can be run on any past day.
 */
import {
  CUSUM_BASE,
  EWMA_RECENT,
  amihudShock,
  autoCorr,
  benchFor,
  capmResidualStats,
  clamp,
  cusumScores,
  efficiencyRatio,
  emaLast,
  ewmaControlZ,
  higherMoments,
  hurstExponent,
  iqrOutlierScore,
  meanArr,
  medianArr,
  modifiedZScore,
  ouPull,
  permutationEntropy,
  quantileArr,
  regimeBreakTStat,
  returnStreak,
  rollingZScore,
  rsiPeriod,
  smaLast,
  stdevArr,
  varianceRatio,
  volRegimeRatio,
  type SeriesView,
} from './algoMath';

export type AlgoFamilyId =
  | 'STAT_OUTLIER'
  | 'STRUCTURAL_BREAK'
  | 'VOLATILITY_REGIME'
  | 'HURST_ENTROPY'
  | 'MICROSTRUCTURE'
  | 'TODAY_MARKET'
  | 'CROSS_ASSET_ALPHA'
  | 'MOMENTUM_BREAKOUT'
  | 'MEAN_REVERSION'
  | 'OSCILLATOR_DIVERGENCE'
  | 'TAIL_RISK'
  | 'SEASONALITY_STREAK'
  | 'VALUATION_EVENT';

export type AlgoNature = 'statistical' | 'structural' | 'microstructure' | 'regime' | 'cross_asset' | 'pattern';
export type AlgoDirection = 'bullish' | 'bearish' | 'neutral';

export interface AlgoFamilyMeta {
  id: AlgoFamilyId;
  title: string;
  short: string;
  nature: AlgoNature;
  summary: string;
}

export interface AlgoEvalResult {
  triggered: boolean;
  /** How far past its limit: 50 when just past, 75 at twice the limit's distance from normal, never 100. 50 for a yes-or-no rule. */
  score: number;
  /** The measured figure, e.g. "3.2σ" */
  metric: string;
  /** What was found, in one sentence */
  reason: string;
  /** Which way this result is usually read, for a rule that does not point one way by itself. */
  direction?: AlgoDirection;
}

export interface AlgoContext {
  /** Nifty 50 daily returns; item i is the return into the panel's date i + 1. Empty when the index has no history. */
  benchRet: readonly number[];
  todayIso: string;
  /** Symbols in the bulk and block deals of the last session */
  bulkSymbols: ReadonlySet<string>;
  foBanSymbols: ReadonlySet<string>;
}

export interface AlgoSpec {
  id: string;
  name: string;
  family: AlgoFamilyId;
  nature: AlgoNature;
  /** How a hit is usually read. Neutral when the rule measures no direction. */
  direction: AlgoDirection;
  window: number;
  /** Closes a stock needs before the rule can be worked out */
  needs: number;
  /** Reads every close it is given, not only the last `needs` */
  wholeHistory?: true;
  /** The list this rule needs, when that list exists for the last session only: its past cannot be checked */
  lastSessionOnly?: string;
  /** Says something about the order of the daily moves, so chance alone can be measured by shuffling them */
  chanceCheck?: true;
  formula: string;
  description: string;
  tags: string[];
  evaluate: (sv: SeriesView, ctx: AlgoContext) => AlgoEvalResult;
}

export const ALGO_FAMILIES: AlgoFamilyMeta[] = [
  { id: 'STAT_OUTLIER', title: 'Unusual price moves', short: 'Unusual moves', nature: 'statistical', summary: 'A one-day or multi-day move far outside what is normal for that stock' },
  { id: 'STRUCTURAL_BREAK', title: 'Change of pace', short: 'Change of pace', nature: 'structural', summary: 'The average daily move has shifted up or down from what it was before (CUSUM, EWMA and Welch tests)' },
  { id: 'VOLATILITY_REGIME', title: 'Wider or calmer swings', short: 'Volatility', nature: 'regime', summary: 'Daily swings much larger or smaller than usual, Bollinger bands, quiet spells that just ended' },
  { id: 'HURST_ENTROPY', title: 'Trending, choppy or random', short: 'Trend or noise', nature: 'regime', summary: 'Whether the moves tend to go on, turn back or follow no order (Hurst, entropy, efficiency and variance ratios)' },
  { id: 'MICROSTRUCTURE', title: 'Volume and liquidity', short: 'Volume', nature: 'microstructure', summary: 'Volume and ₹ turnover far from normal, heavy trade with little movement, volume that disagrees with the price' },
  { id: 'TODAY_MARKET', title: 'Last session: delivery and big moves', short: 'Last session', nature: 'microstructure', summary: 'High or low delivery with heavy volume, and large one-day moves, in the last session' },
  { id: 'CROSS_ASSET_ALPHA', title: 'Compared with the Nifty 50', short: 'Against Nifty', nature: 'cross_asset', summary: 'Moves the index does not explain, beta, and returns ahead of or behind the Nifty 50' },
  { id: 'MOMENTUM_BREAKOUT', title: 'Momentum and breakouts', short: 'Momentum', nature: 'pattern', summary: 'Strong runs, new highs and lows, average crossovers, moves gathering speed' },
  { id: 'MEAN_REVERSION', title: 'Stretched prices', short: 'Stretched', nature: 'statistical', summary: 'Prices far from their own average, which some traders expect to come back' },
  { id: 'OSCILLATOR_DIVERGENCE', title: 'RSI, MACD and rate of change', short: 'RSI and MACD', nature: 'pattern', summary: 'RSI at an extreme or moving against the price, MACD crossing zero, large changes over a period' },
  { id: 'TAIL_RISK', title: 'Sharp falls and recoveries', short: 'Falls', nature: 'statistical', summary: 'One of the worst or best days in a long while, deep falls from a high, steady climbs' },
  { id: 'SEASONALITY_STREAK', title: 'Streaks and calendar', short: 'Streaks, calendar', nature: 'structural', summary: 'Runs of up or down days, the day after a shock, weekdays and dates that were different in the past' },
  { id: 'VALUATION_EVENT', title: 'Long-term average, turnover and deals', short: 'Turnover, deals', nature: 'cross_asset', summary: 'Price against its 200-day and median price, ₹ turnover bursts, bulk deals, F&O bans, tight ranges near a high' },
];

export const ALGO_FAMILY_MAP: Record<AlgoFamilyId, AlgoFamilyMeta> = Object.fromEntries(
  ALGO_FAMILIES.map((f) => [f.id, f]),
) as Record<AlgoFamilyId, AlgoFamilyMeta>;

const NO_HIT: AlgoEvalResult = { triggered: false, score: 0, metric: '—', reason: '' };

/** `value` passed `limit`; `normal` is where it sits when nothing is going on. */
function hit(value: number, limit: number, normal: number, metric: string, reason: string, direction?: AlgoDirection): AlgoEvalResult {
  const times = Math.max(1, (value - normal) / (limit - normal));
  return { triggered: true, score: Math.round(100 - 50 / times), metric, reason, direction };
}
const yes = (metric: string, reason: string, direction?: AlgoDirection): AlgoEvalResult => ({ triggered: true, score: 50, metric, reason, direction });

const num = (v: number, digits = 1) => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}`;
const signed = (v: number, digits = 1) => `${v > 0 ? '+' : ''}${num(v, digits)}`;
const pc = (v: number, digits = 1) => `${signed(v, digits)}%`;
const price = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const day = (sv: SeriesView) => pc(sv.dayChgPct, 2);
const WAYS = ['bullish', 'bearish'] as const;

/** % change over the last n sessions. */
const change = (sv: SeriesView, n: number) => (sv.lastClose / sv.close[sv.close.length - 1 - n] - 1) * 100;
/** The last session's volume as a multiple of the average of the `w` sessions before it. */
const volumeTimes = (sv: SeriesView, w: number) => {
  const avg = meanArr(sv.vol.slice(-w - 1, -1));
  return avg > 0 ? sv.vol[sv.vol.length - 1] / avg : 0;
};

const benchCache = new WeakMap<SeriesView, { of: readonly number[]; ret: number[] }>();
/** The index's return on each of the stock's own sessions. */
function indexRet(sv: SeriesView, ctx: AlgoContext): number[] {
  const known = benchCache.get(sv);
  if (known?.of === ctx.benchRet) return known.ret;
  const ret = ctx.benchRet.length ? benchFor(sv, ctx.benchRet) : [];
  benchCache.set(sv, { of: ctx.benchRet, ret });
  return ret;
}

/**
 * Limits for the measures of order in a series. On windows this short, chance alone moves them a long way, so each limit is
 * the value that about 1 in 100 random series passes: 20,000 random walks, and 20,000 runs of a real stock's days in shuffled order.
 */
const HURST_LIMITS: Record<number, { trend: number; revert: number }> = {
  48: { trend: 0.89, revert: 0.1 },
  64: { trend: 0.76, revert: 0.22 },
  96: { trend: 0.72, revert: 0.27 },
  128: { trend: 0.68, revert: 0.31 },
  192: { trend: 0.65, revert: 0.34 },
  252: { trend: 0.65, revert: 0.34 },
};
const HURST_FLIPS: [number, number, number][] = [[48, 192, 0.41], [64, 252, 0.31], [48, 128, 0.41], [64, 192, 0.27]];
const ENTROPY_LOW: Record<number, number> = { 20: 0.57, 30: 0.71, 45: 0.78, 60: 0.82, 90: 0.86, 120: 0.88 };
const ENTROPY_HIGH = 0.992;
const STRAIGHT: Record<number, number> = { 10: 0.94, 20: 0.75, 40: 0.56, 60: 0.47 };
const NO_PROGRESS: Record<number, number> = { 10: 0.013, 20: 0.009, 40: 0.007, 60: 0.005 };
const VR_LIMITS: Record<string, [number, number]> = { '2_60': [0.7, 1.3], '2_120': [0.78, 1.22], '5_60': [0.46, 1.8], '5_120': [0.59, 1.54] };

/** Monthly stock derivatives expired on the last Thursday until August 2025 and on the last Tuesday since (NSE). */
const LAST_THURSDAY_EXPIRY = '2025-08';

/** Remembers the answer for each date: the calendar rules ask about the same few hundred for every stock. */
function perDate<T>(of: (date: string) => T): (date: string) => T {
  const known = new Map<string, T>();
  return (date) => {
    if (!known.has(date)) known.set(date, of(date));
    return known.get(date)!;
  };
}

/** 0 for Sunday to 6 for Saturday. */
const weekdayOf = perDate((date) => new Date(`${date}T00:00:00Z`).getUTCDay());

/** Whether a date falls in the seven days ending on that month's derivatives expiry. */
export const inExpiryWeek = perDate((date) => {
  const [y, m, d] = date.split('-').map(Number);
  const weekday = date.slice(0, 7) <= LAST_THURSDAY_EXPIRY ? 4 : 2;
  const last = new Date(Date.UTC(y, m, 0));
  const expiry = last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7);
  return d <= expiry && d > expiry - 7;
});

function buildAlgoLibrary(): AlgoSpec[] {
  const algos: AlgoSpec[] = [];
  const add = (spec: AlgoSpec) => {
    const { evaluate, needs } = spec;
    algos.push({ ...spec, evaluate: (sv, ctx) => (sv.close.length < needs ? NO_HIT : evaluate(sv, ctx)) });
  };

  // ==================== 1. STAT_OUTLIER ====================
  const moveFamily = { family: 'STAT_OUTLIER', nature: 'statistical' } as const;
  const Z_MIN = 2;
  for (const w of [10, 20, 40, 60, 120, 252]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...moveFamily,
        id: `stat_z_${sign > 0 ? 'up' : 'dn'}_${w}`,
        name: `Unusually large one-day ${sign > 0 ? 'rise' : 'fall'} (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 2,
        formula: `Last day's move at least ${Z_MIN} standard deviations ${sign > 0 ? 'above' : 'below'} the average of the ${w} sessions before`,
        description: `The last day's ${sign > 0 ? 'gain' : 'loss'} is far outside what this stock normally does in a day (Z-score).`,
        tags: ['zscore', 'z-score', 'outlier', 'statistical', 'unusual', 'one-day', 'move', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const z = rollingZScore(sv.ret, w);
          return z * sign < Z_MIN ? NO_HIT : hit(z * sign, Z_MIN, 0, `${signed(z)}σ`, `Moved ${day(sv)}, ${num(Math.abs(z))} standard deviations from its average of ${w} sessions.`);
        },
      });
    }
  }

  const MAD_MIN = 2.6;
  for (const w of [15, 30, 60, 120, 252]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...moveFamily,
        id: `stat_mad_${sign > 0 ? 'up' : 'dn'}_${w}`,
        name: `Sharp one-day ${sign > 0 ? 'rise' : 'fall'} against its usual day (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 2,
        formula: `0.6745 × (last move − median move) ÷ median distance from it, over ${w} sessions: ${sign > 0 ? '≥ +' : '≤ −'}${MAD_MIN}`,
        description: `Like the Z-score, but by medians (MAD), so one earlier jump does not hide today's.`,
        tags: ['mad', 'robust', 'modified-z', 'outlier', 'unusual', 'one-day', 'move', sign > 0 ? 'rise' : 'fall', 'spike', dir],
        evaluate: (sv) => {
          const z = modifiedZScore(sv.ret, w);
          return z * sign < MAD_MIN ? NO_HIT : hit(z * sign, MAD_MIN, 0, `${signed(z)} (MAD)`, `Moved ${day(sv)}, ${num(Math.abs(z))} times its usual distance from a normal day over ${w} sessions.`);
        },
      });
    }
  }

  const IQR_MIN = 2;
  for (const w of [20, 40, 60, 120]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...moveFamily,
        id: `stat_iqr_${sign > 0 ? 'up' : 'dn'}_${w}`,
        name: `One-day ${sign > 0 ? 'rise' : 'fall'} far outside its normal band (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 2,
        formula: `Last move more than ${IQR_MIN} band widths ${sign > 0 ? 'above' : 'below'} the middle half of the ${w} moves before (Tukey, IQR)`,
        description: `The middle half of its daily moves is taken as the normal band; the last day ended far outside it.`,
        tags: ['iqr', 'tukey', 'quantile', 'outlier', 'unusual', 'one-day', 'move', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const s = iqrOutlierScore(sv.ret, w);
          return s * sign < IQR_MIN ? NO_HIT : hit(s * sign, IQR_MIN, 0, `${num(Math.abs(s))} band widths`, `Moved ${day(sv)}, ${num(Math.abs(s))} band widths ${sign > 0 ? 'above' : 'below'} the normal band of ${w} sessions.`);
        },
      });
    }
  }

  for (const days of [3, 5, 10, 20]) {
    for (const w of [60, 120]) {
      for (const dir of WAYS) {
        const sign = dir === 'bullish' ? 1 : -1;
        add({
          ...moveFamily,
          id: `stat_cumret_${days}d_${sign > 0 ? 'up' : 'dn'}_${w}`,
          name: `Unusually large ${days}-day ${sign > 0 ? 'rise' : 'fall'} (${w} sessions)`,
          direction: dir,
          window: w,
          needs: w + days + 1,
          formula: `${days}-day change at least ${Z_MIN} standard deviations ${sign > 0 ? 'above' : 'below'} the average ${days}-day change of the ${w} sessions before`,
          description: `Several ordinary days added up to a ${sign > 0 ? 'rise' : 'fall'} that is rare for this stock.`,
          tags: ['cumulative', 'multi-day', 'drift', 'zscore', 'unusual', 'move', sign > 0 ? 'rise' : 'fall', dir],
          evaluate: (sv) => {
            const sums: number[] = [];
            for (let i = sv.close.length - w - 1; i < sv.close.length; i++) sums.push(sv.close[i] / sv.close[i - days] - 1);
            const z = rollingZScore(sums, w);
            return z * sign < Z_MIN ? NO_HIT : hit(z * sign, Z_MIN, 0, `${days} days ${pc(change(sv, days))}`, `Moved ${pc(change(sv, days))} in ${days} sessions, ${num(Math.abs(z))} standard deviations from its average over ${w}.`);
          },
        });
      }
    }
  }

  const FAT_KURT = 3.5;
  const FAT_SKEW = 0.8;
  for (const w of [30, 60, 120, 252]) {
    for (const side of ['pos', 'neg'] as const) {
      const sign = side === 'pos' ? 1 : -1;
      add({
        ...moveFamily,
        id: `stat_fattail_${side}_${w}`,
        name: `A few very large ${sign > 0 ? 'rises' : 'falls'} stand out (${w} sessions)`,
        direction: 'neutral',
        window: w,
        needs: w + 1,
        formula: `Excess kurtosis ≥ ${FAT_KURT} and skewness ${sign > 0 ? '≥ +' : '≤ −'}${FAT_SKEW} over ${w} sessions`,
        description: `Most days were quiet and a few ${sign > 0 ? 'rises' : 'falls'} were far larger than the rest. It describes past days, not the next one.`,
        tags: ['kurtosis', 'skewness', 'fat-tail', 'outlier', 'unusual', 'move'],
        evaluate: (sv) => {
          const { skew, kurt } = higherMoments(sv.ret, w);
          return kurt < FAT_KURT || skew * sign < FAT_SKEW ? NO_HIT : hit(kurt, FAT_KURT, 0, `skew ${signed(skew)}, kurtosis ${num(kurt)}`, `Over ${w} sessions a few ${sign > 0 ? 'rises' : 'falls'} were far larger than its other days (skewness ${signed(skew, 2)}, excess kurtosis ${num(kurt)}).`);
        },
      });
    }
  }

  // ==================== 2. STRUCTURAL_BREAK ====================
  const paceFamily = { family: 'STRUCTURAL_BREAK', nature: 'structural', chanceCheck: true } as const;
  for (const w of [30, 45, 60, 90, 120, 180]) {
    for (const [k, limit] of [[0.35, 7], [0.5, 5]]) {
      for (const dir of WAYS) {
        const up = dir === 'bullish';
        const base = Math.floor(w * CUSUM_BASE);
        add({
          ...paceFamily,
          id: `break_cusum_${up ? 'up' : 'dn'}_${w}_k${Math.round(k * 100)}`,
          name: `Pace has turned ${up ? 'up' : 'down'} (CUSUM, ${w} sessions, slack ${k})`,
          direction: dir,
          window: w,
          needs: w + 1,
          formula: `Running total of how far each of the last ${w - base} moves beat ${up ? '' : 'minus '}the pace of the ${base} before, less ${k} standard deviations a day: ≥ ${limit}`,
          description: `Small ${up ? 'gains' : 'losses'} keep adding up: the stock has been doing ${up ? 'better' : 'worse'} than its own earlier pace (Page's CUSUM).`,
          tags: ['cusum', 'changepoint', 'structural', 'structural-break', 'break', 'mean-shift', 'pace', 'change', dir],
          evaluate: (sv) => {
            const c = cusumScores(sv.ret, w, k);
            const [v, other] = up ? [c.pos, c.neg] : [c.neg, c.pos];
            return v < limit || v <= other ? NO_HIT : hit(v, limit, 0, `CUSUM ${num(v)}`, `Its last ${w - base} sessions ran ${up ? 'above' : 'below'} the pace of the ${base} before: the running total is ${num(v)}, the limit ${limit}.`);
          },
        });
      }
    }
  }

  const EWMA_MIN = 2.6;
  for (const w of [30, 60, 120]) {
    for (const lam of [0.15, 0.3]) {
      for (const dir of WAYS) {
        const sign = dir === 'bullish' ? 1 : -1;
        add({
          ...paceFamily,
          id: `break_ewma_${sign > 0 ? 'up' : 'dn'}_${w}_l${Math.round(lam * 100)}`,
          name: `Recent days ${sign > 0 ? 'above' : 'below'} its normal pace (EWMA, ${w} sessions, weight ${lam})`,
          direction: dir,
          window: w,
          needs: w + 1,
          formula: `Weighted average of the last ${EWMA_RECENT} moves (weight ${lam}) at least ${EWMA_MIN} of its standard deviations ${sign > 0 ? 'above' : 'below'} the average of the ${w - EWMA_RECENT} before`,
          description: `A control chart, as used in factories: it reacts when the last two weeks drift ${sign > 0 ? 'up' : 'down'} from normal.`,
          tags: ['ewma', 'control-chart', 'changepoint', 'structural', 'drift', 'pace', 'change', dir],
          evaluate: (sv) => {
            const z = ewmaControlZ(sv.ret, w, lam);
            return z * sign < EWMA_MIN ? NO_HIT : hit(z * sign, EWMA_MIN, 0, `EWMA ${signed(z)}σ`, `The weighted average of its last ${EWMA_RECENT} moves is ${num(Math.abs(z))} standard deviations ${sign > 0 ? 'above' : 'below'} its earlier pace.`);
          },
        });
      }
    }
  }

  const WELCH_MIN = 2.5;
  for (const [fast, slow] of [[5, 40], [10, 60], [15, 90], [20, 120], [30, 180], [40, 252]]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...paceFamily,
        id: `break_welch_${sign > 0 ? 'up' : 'dn'}_${fast}_${slow}`,
        name: `Last ${fast} sessions ${sign > 0 ? 'better' : 'worse'} than the ${slow} before (Welch test)`,
        direction: dir,
        window: fast + slow,
        needs: fast + slow + 1,
        formula: `Welch t of the average move, last ${fast} sessions against the ${slow} before: ${sign > 0 ? '≥ +' : '≤ −'}${WELCH_MIN}`,
        description: `Compares two stretches of days and asks whether the difference in their averages is larger than the daily noise.`,
        tags: ['welch', 't-stat', 't-test', 'changepoint', 'structural', 'pace', 'change', dir],
        evaluate: (sv) => {
          const t = regimeBreakTStat(sv.ret, fast, slow);
          return t * sign < WELCH_MIN ? NO_HIT : hit(t * sign, WELCH_MIN, 0, `t ${signed(t)}`, `Its last ${fast} sessions averaged ${sign > 0 ? 'more' : 'less'} than the ${slow} before (Welch t ${signed(t, 2)}), a change of ${pc(change(sv, fast))}.`);
        },
      });
    }
  }

  // ==================== 3. VOLATILITY_REGIME ====================
  const swings: Record<number, { wide: number; calm: number }> = { 5: { wide: 1.9, calm: 0.3 }, 10: { wide: 1.7, calm: 0.45 }, 20: { wide: 1.5, calm: 0.6 } };
  for (const [fast, slow] of [[5, 30], [5, 60], [10, 60], [10, 120], [20, 120], [20, 252]]) {
    const { wide, calm } = swings[fast];
    const shared = { family: 'VOLATILITY_REGIME', nature: 'regime', direction: 'neutral', window: slow, needs: slow + 1 } as const;
    add({
      ...shared,
      id: `vol_expand_${fast}_${slow}`,
      name: `Swings much wider than usual (${fast} against ${slow} sessions)`,
      formula: `Standard deviation of daily moves, last ${fast} sessions ÷ last ${slow}: ≥ ${wide}`,
      description: `The stock moves far more each day than it did. That says nothing about the direction.`,
      tags: ['volatility', 'expansion', 'swings', 'wide', 'regime'],
      evaluate: (sv) => {
        const r = volRegimeRatio(sv.ret, fast, slow);
        return r < wide ? NO_HIT : hit(r, wide, 1, `swings ${num(r)}×`, `Daily swings of the last ${fast} sessions are ${num(r)} times those of ${slow}.`);
      },
    });
    add({
      ...shared,
      id: `vol_compress_${fast}_${slow}`,
      name: `Swings much calmer than usual (${fast} against ${slow} sessions)`,
      formula: `Standard deviation of daily moves, last ${fast} sessions ÷ last ${slow}: ≤ ${calm}`,
      description: `The stock has gone quiet. Quiet spells end at some point, in either direction.`,
      tags: ['volatility', 'compression', 'squeeze', 'calm', 'quiet', 'coil', 'vcp', 'regime'],
      evaluate: (sv) => {
        const r = volRegimeRatio(sv.ret, fast, slow);
        return r > calm || r <= 0 ? NO_HIT : hit(-r, -calm, -1, `swings ${num(r, 2)}×`, `Daily swings of the last ${fast} sessions are only ${Math.round(r * 100)}% of those of ${slow}.`);
      },
    });
  }

  const VOL_RUN = 5;
  for (const w of [20, 40, 60, 120]) {
    for (const [mode, limit] of [['spike', 2], ['calm', -1.5]] as const) {
      const sign = Math.sign(limit);
      add({
        family: 'VOLATILITY_REGIME',
        nature: 'regime',
        id: `vol_vov_${mode}_${w}`,
        name: `${VOL_RUN}-day swings at ${sign > 0 ? 'a high' : 'a low'} for ${w} sessions`,
        direction: 'neutral',
        window: w,
        needs: w + VOL_RUN + 1,
        formula: `Standard deviation of the last ${VOL_RUN} moves against its own values over ${w} sessions: ${num(limit)} standard deviations or ${sign > 0 ? 'more' : 'less'}`,
        description: `How ${sign > 0 ? 'rough' : 'calm'} the last week was, measured against every other week of the period.`,
        tags: ['volatility', 'vol-of-vol', 'vov', 'swings', sign > 0 ? 'wide' : 'calm', 'regime'],
        evaluate: (sv) => {
          const vols: number[] = [];
          for (let i = sv.ret.length - w; i <= sv.ret.length; i++) vols.push(stdevArr(sv.ret.slice(i - VOL_RUN, i)));
          const z = rollingZScore(vols, w);
          return z * sign < limit * sign ? NO_HIT : hit(z * sign, limit * sign, 0, `${signed(z)}σ`, `Its last ${VOL_RUN} sessions were ${sign > 0 ? 'rougher' : 'calmer'} than nearly all of the last ${w}: ${num(Math.abs(z))} standard deviations ${sign > 0 ? 'above' : 'below'} the average.`);
        },
      });
    }
  }

  const SQUEEZE_LOOK = 120;
  const SQUEEZE_SHARE = 0.08;
  const BAND = 2;
  /** Bollinger band of the last w closes: average, and the distance of the last close from it in standard deviations. */
  const band = (close: readonly number[], end: number, w: number) => {
    let sum = 0;
    for (let i = end - w; i < end; i++) sum += close[i];
    const mid = sum / w;
    let squares = 0;
    for (let i = end - w; i < end; i++) squares += (close[i] - mid) ** 2;
    const sd = Math.sqrt(squares / w);
    return { width: (2 * BAND * sd) / mid, z: sd > 0 ? (close[end - 1] - mid) / sd : 0 };
  };
  for (const w of [10, 20, 30, 50]) {
    add({
      family: 'VOLATILITY_REGIME',
      nature: 'pattern',
      id: `vol_bb_squeeze_${w}`,
      name: `Bollinger band at its narrowest (${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: w + SQUEEZE_LOOK,
      formula: `Width of the ${w}-session Bollinger band in the lowest ${SQUEEZE_SHARE * 100}% of the ${SQUEEZE_LOOK} sessions before`,
      description: `The price has moved in an unusually tight range. A squeeze often ends with a larger move, but it does not say which way.`,
      tags: ['bollinger', 'squeeze', 'bandwidth', 'narrow', 'volatility'],
      evaluate: (sv) => {
        const widths: number[] = [];
        for (let end = sv.close.length - SQUEEZE_LOOK; end <= sv.close.length; end++) widths.push(band(sv.close, end, w).width);
        const now = widths.pop()!;
        const low = quantileArr(widths, SQUEEZE_SHARE);
        return now > low || low <= 0 ? NO_HIT : hit(-now / low, -1, -2, `band ${num(now * 100)}% wide`, `Its ${w}-session Bollinger band is ${num(now * 100)}% wide, among the narrowest of ${SQUEEZE_LOOK} sessions.`);
      },
    });
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        family: 'VOLATILITY_REGIME',
        nature: 'pattern',
        id: `vol_bb_walk_${sign > 0 ? 'up' : 'dn'}_${w}`,
        name: `Closed ${sign > 0 ? 'above the upper' : 'below the lower'} Bollinger band (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w,
        formula: `Close ${sign > 0 ? 'above' : 'below'} its ${w}-session average ${sign > 0 ? 'plus' : 'minus'} ${BAND} standard deviations of those closes`,
        description: `A strong push ${sign > 0 ? 'up' : 'down'}: the close left the band that holds most closes.`,
        tags: ['bollinger', 'band', 'volatility', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const { z } = band(sv.close, sv.close.length, w);
          return z * sign <= BAND ? NO_HIT : hit(z * sign, BAND, 0, `${signed(z)}σ from average`, `Closed ${num(Math.abs(z))} standard deviations ${sign > 0 ? 'above' : 'below'} its ${w}-session average.`);
        },
      });
    }
  }

  const semi: Record<number, number> = { 20: 2.3, 40: 2, 60: 1.8, 120: 1.65 };
  for (const w of [20, 40, 60, 120]) {
    for (const side of ['panic', 'asymm'] as const) {
      const falls = side === 'panic';
      add({
        family: 'VOLATILITY_REGIME',
        nature: 'statistical',
        id: `vol_semidev_${side}_${w}`,
        name: `${falls ? 'Falls' : 'Rises'} larger than ${falls ? 'rises' : 'falls'} (${w} sessions)`,
        direction: 'neutral',
        window: w,
        needs: w + 1,
        formula: `Typical size (root mean square) of ${falls ? 'down' : 'up'} days ÷ ${falls ? 'up' : 'down'} days over ${w} sessions: ≥ ${semi[w]}`,
        description: `When it ${falls ? 'fell, it fell' : 'rose, it rose'} by more than it moved the other way. It compares the size of the days, not how many there were.`,
        tags: ['semi-deviation', 'asymmetry', 'volatility', 'swings', falls ? 'falls' : 'rises'],
        evaluate: (sv) => {
          const sub = sv.ret.slice(-w);
          const size = (xs: number[]) => Math.sqrt(meanArr(xs.map((r) => r * r)));
          const ups = sub.filter((r) => r > 0);
          const downs = sub.filter((r) => r < 0);
          if (ups.length < 4 || downs.length < 4) return NO_HIT;
          const ratio = falls ? size(downs) / size(ups) : size(ups) / size(downs);
          return ratio < semi[w] ? NO_HIT : hit(ratio, semi[w], 1, `${num(ratio)}× larger`, `Over ${w} sessions its typical ${falls ? 'down' : 'up'} day was ${num(ratio)} times the size of its typical ${falls ? 'up' : 'down'} day.`);
        },
      });
    }
  }

  const QUIET_DAY = 1.4;
  const QUIET_TIMES = 2.8;
  for (const n of [5, 7, 10, 14]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        family: 'VOLATILITY_REGIME',
        nature: 'pattern',
        id: `vol_nr_spring_${n}_${sign > 0 ? 'up' : 'dn'}`,
        name: `Broke a quiet ${n}-day spell ${sign > 0 ? 'upwards' : 'downwards'}`,
        direction: dir,
        window: n,
        needs: n + 2,
        formula: `Median daily move of the ${n} sessions before at most ${QUIET_DAY}%, and a last-day ${sign > 0 ? 'rise' : 'fall'} of at least ${QUIET_TIMES} times that`,
        description: `After days of small moves the stock made a large one.`,
        tags: ['narrow-range', 'nr7', 'quiet', 'squeeze', 'volatility', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const usual = medianArr(sv.ret.slice(-n - 1, -1).map(Math.abs)) * 100;
          const times = usual > 0 ? (sv.dayChgPct * sign) / usual : 0;
          return usual > QUIET_DAY || times < QUIET_TIMES ? NO_HIT : hit(times, QUIET_TIMES, 1, `${num(times)}× a usual day`, `Moved ${day(sv)} after ${n} quiet sessions with a median move of ${num(usual, 2)}%.`);
        },
      });
    }
  }

  // ==================== 4. HURST_ENTROPY ====================
  const orderFamily = { family: 'HURST_ENTROPY', nature: 'regime', chanceCheck: true } as const;
  /** "Moves tend to go on" points the way the price went over the window. */
  const wayOf = (sv: SeriesView, w: number): AlgoDirection => (change(sv, w) > 0 ? 'bullish' : change(sv, w) < 0 ? 'bearish' : 'neutral');
  for (const w of [48, 64, 96, 128, 192, 252]) {
    const { trend, revert } = HURST_LIMITS[w];
    add({
      ...orderFamily,
      id: `hurst_trend_${w}`,
      name: `Moves tend to go on (Hurst, ${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: w + 1,
      formula: `Hurst exponent by R/S over ${w} sessions, corrected for short samples: ≥ ${trend} (random = 0.5)`,
      description: `Suggests that rises were followed by rises and falls by falls. The limit is set so that about 1 random series in 100 passes it.`,
      tags: ['hurst', 'fractal', 'persistence', 'trending', 'trend', 'regime'],
      evaluate: (sv) => {
        const h = hurstExponent(sv.ret, w);
        return h < trend ? NO_HIT : hit(h, trend, 0.5, `Hurst ${num(h, 2)}`, `Hurst ${num(h, 2)} over ${w} sessions (random is 0.50), with the price ${pc(change(sv, w))}.`, wayOf(sv, w));
      },
    });
    add({
      ...orderFamily,
      id: `hurst_revert_${w}`,
      name: `Moves tend to turn back (Hurst, ${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: w + 1,
      formula: `Hurst exponent by R/S over ${w} sessions, corrected for short samples: ≤ ${revert} (random = 0.5)`,
      description: `Suggests that rises were followed by falls and falls by rises. The limit is set so that about 1 random series in 100 passes it.`,
      tags: ['hurst', 'fractal', 'anti-persistent', 'mean-reversion', 'choppy', 'regime'],
      evaluate: (sv) => {
        const h = hurstExponent(sv.ret, w);
        return h > revert ? NO_HIT : hit(-h, -revert, -0.5, `Hurst ${num(h, 2)}`, `Hurst ${num(h, 2)} over ${w} sessions (random is 0.50): its moves tended to cancel out.`);
      },
    });
  }

  for (const [fast, slow, gap] of HURST_FLIPS) {
    for (const mode of ['trend', 'revert'] as const) {
      const sign = mode === 'trend' ? 1 : -1;
      add({
        ...orderFamily,
        id: `hurst_flip_${mode}_${fast}_${slow}`,
        name: `Moves ${sign > 0 ? 'go on' : 'turn back'} more than before (Hurst, ${fast} against ${slow} sessions)`,
        direction: 'neutral',
        window: slow,
        needs: slow + 1,
        formula: `Hurst over ${fast} sessions ${sign > 0 ? 'above' : 'below'} Hurst over ${slow} by ${gap} or more, and ${sign > 0 ? 'above' : 'below'} 0.5`,
        description: `Recent moves ${sign > 0 ? 'follow on from each other' : 'cancel out'} more than they did over the longer stretch. The limit is set so that about 1 random series in 100 passes it.`,
        tags: ['hurst', 'fractal', 'regime-flip', 'flip', sign > 0 ? 'trending' : 'mean-reversion', 'regime'],
        evaluate: (sv) => {
          const hf = hurstExponent(sv.ret, fast);
          const d = hf - hurstExponent(sv.ret, slow);
          return d * sign < gap || (hf - 0.5) * sign <= 0 ? NO_HIT : hit(d * sign, gap, 0, `Hurst ${signed(d, 2)} to ${num(hf, 2)}`, `Hurst went from ${num(hf - d, 2)} over ${slow} sessions to ${num(hf, 2)} over the last ${fast} (random is 0.50).`, sign > 0 ? wayOf(sv, fast) : undefined);
        },
      });
    }
  }

  for (const w of [20, 30, 45, 60, 90, 120]) {
    add({
      ...orderFamily,
      id: `entropy_low_${w}`,
      name: `The same short pattern keeps coming back (entropy, ${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: w,
      formula: `Permutation entropy of three closes at a time over ${w} sessions: ≤ ${ENTROPY_LOW[w]} (a random price averages about 0.95)`,
      description: `Usually a long run of small steps the same way. The limit is set so that about 1 random series in 100 passes it.`,
      tags: ['entropy', 'permutation-entropy', 'order', 'trending', 'regime'],
      evaluate: (sv) => {
        const e = permutationEntropy(sv.close, w);
        return e > ENTROPY_LOW[w] ? NO_HIT : hit(-e, -ENTROPY_LOW[w], -1, `entropy ${num(e, 2)}`, `Entropy ${num(e, 2)} over ${w} sessions: the same ups or downs kept repeating, with the price ${pc(change(sv, w - 1))}.`, wayOf(sv, w - 1));
      },
    });
    add({
      ...orderFamily,
      id: `entropy_chaos_${w}`,
      name: `No pattern at all in the ups and downs (entropy, ${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: w,
      formula: `Permutation entropy of three closes at a time over ${w} sessions: ≥ ${ENTROPY_HIGH} (the most is 1)`,
      description: `Every order of three closes came up equally often, even more evenly than in most random prices. Trend signals mean little here.`,
      tags: ['entropy', 'permutation-entropy', 'noise', 'chaos', 'random', 'choppy', 'regime'],
      evaluate: (sv) => {
        const e = permutationEntropy(sv.close, w);
        return e < ENTROPY_HIGH ? NO_HIT : hit(e, ENTROPY_HIGH, 0.95, `entropy ${num(e, 3)}`, `Entropy ${num(e, 3)} over ${w} sessions: its ups and downs followed no order.`);
      },
    });
  }

  for (const w of [10, 20, 40, 60]) {
    add({
      ...orderFamily,
      id: `kaufman_er_high_${w}`,
      name: `Moved in a nearly straight line (${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: w + 1,
      formula: `Kaufman efficiency ratio, net change ÷ all daily changes added up, over ${w} sessions: ≥ ${STRAIGHT[w]}`,
      description: `The price went one way with few steps back. About 1 random series in 100 looks this straight.`,
      tags: ['kaufman', 'efficiency-ratio', 'efficiency', 'straight', 'trend', 'trending', 'regime'],
      evaluate: (sv) => {
        const er = efficiencyRatio(sv.close, w);
        return er < STRAIGHT[w] ? NO_HIT : hit(er, STRAIGHT[w], 0, `${Math.round(er * 100)}% straight`, `Moved ${pc(change(sv, w))} in ${w} sessions, ${Math.round(er * 100)}% of its daily changes added up (100% is a straight line).`, wayOf(sv, w));
      },
    });
    add({
      ...orderFamily,
      id: `kaufman_er_chop_${w}`,
      name: `Back where it started (${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: w + 1,
      formula: `Kaufman efficiency ratio, net change ÷ all daily changes added up, over ${w} sessions: ≤ ${NO_PROGRESS[w]}`,
      description: `It moved every day and got nowhere. About 1 random series in 40 does the same.`,
      tags: ['kaufman', 'efficiency-ratio', 'efficiency', 'chop', 'choppy', 'sideways', 'range', 'regime'],
      evaluate: (sv) => {
        const er = efficiencyRatio(sv.close, w);
        return er > NO_PROGRESS[w] ? NO_HIT : hit(-er, -NO_PROGRESS[w], -0.2, `net ${pc(change(sv, w), 2)}`, `After ${w} sessions of moves its price is ${pc(change(sv, w), 2)} from where it began.`);
      },
    });
  }

  for (const q of [2, 5]) {
    for (const w of [60, 120]) {
      const [low, high] = VR_LIMITS[`${q}_${w}`];
      add({
        ...orderFamily,
        nature: 'statistical',
        id: `lomackinlay_vr_q${q}_${w}`,
        name: `Daily moves are not random (variance ratio, ${q} days, ${w} sessions)`,
        direction: 'neutral',
        window: w,
        needs: w + 1,
        formula: `Lo-MacKinlay variance ratio of ${q}-day to one-day moves over ${w} sessions: ≤ ${low} or ≥ ${high} (random = 1)`,
        description: `Above 1 the moves tended to go on, below 1 to turn back. About 2 random series in 100 pass one of the limits.`,
        tags: ['variance-ratio', 'lo-mackinlay', 'random', 'random-walk', 'statistical'],
        evaluate: (sv) => {
          const r = varianceRatio(sv.logRet, w, q);
          const metric = `ratio ${num(r, 2)}`;
          if (r >= high) return hit(r, high, 1, metric, `Variance ratio ${num(r, 2)} over ${w} sessions: its moves tended to go on, with the price ${pc(change(sv, w))}.`, wayOf(sv, w));
          return r > low ? NO_HIT : hit(-r, -low, -1, metric, `Variance ratio ${num(r, 2)} over ${w} sessions: its moves tended to turn back.`);
        },
      });
    }
  }

  // ==================== 5. MICROSTRUCTURE ====================
  const volumeFamily = { family: 'MICROSTRUCTURE', nature: 'microstructure' } as const;
  const THIN_TIMES = 5;
  const THICK_SHARE = 0.22;
  const THICK_VOLUME = 1.5;
  for (const w of [20, 40, 60, 120]) {
    add({
      ...volumeFamily,
      id: `micro_amihud_shock_${w}`,
      name: `Moved a lot for the money traded (Amihud, ${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: w + 2,
      formula: `Size of the last move per ₹ crore traded, at least ${THIN_TIMES} times its median of the ${w} sessions before; turnover at least ₹1 crore`,
      description: `The price moved far on little trade, so few orders were standing in the way. Large orders in such a stock move the price.`,
      tags: ['amihud', 'illiquidity', 'illiquid', 'thin', 'liquidity', 'volume'],
      evaluate: (sv) => {
        const t = amihudShock(sv.ret, sv.valCr, w);
        return sv.lastValCr < 1 || t < THIN_TIMES ? NO_HIT : hit(t, THIN_TIMES, 1, `${num(t)}× per ₹ crore`, `Moved ${day(sv)} on ₹${num(sv.lastValCr)} crore: ${num(t)} times its usual move per crore.`);
      },
    });
    add({
      ...volumeFamily,
      id: `micro_amihud_absorb_${w}`,
      name: `Heavy trade, hardly any move (Amihud, ${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: w + 2,
      formula: `Move per ₹ crore traded at most ${THICK_SHARE} of its median of ${w} sessions, volume at least ${THICK_VOLUME} times average, turnover at least ₹5 crore`,
      description: `Buyers and sellers met in size and the price stayed put. It does not show who was buying.`,
      tags: ['amihud', 'absorption', 'stealth', 'quiet', 'liquidity', 'volume'],
      evaluate: (sv) => {
        const t = amihudShock(sv.ret, sv.valCr, w);
        const v = volumeTimes(sv, w);
        return sv.lastValCr < 5 || t > THICK_SHARE || v < THICK_VOLUME ? NO_HIT : hit(v, THICK_VOLUME, 1, `${num(v)}× volume, ${day(sv)}`, `${num(v)} times its usual volume moved the price only ${day(sv)}.`);
      },
    });
  }

  const SPIKE = 2.8;
  const DRY = 0.3;
  for (const w of [10, 20, 40, 60, 120]) {
    add({
      ...volumeFamily,
      id: `micro_rvol_spike_${w}`,
      name: `Volume far above normal (${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: w + 1,
      formula: `Last session's volume at least ${SPIKE} times the average of the ${w} sessions before`,
      description: `Far more shares changed hands than usual. Something drew attention; the volume alone does not say what.`,
      tags: ['rvol', 'relative-volume', 'volume', 'volume-spike', 'spike', 'unusual', 'heavy'],
      evaluate: (sv) => {
        const v = volumeTimes(sv, w);
        return v < SPIKE ? NO_HIT : hit(v, SPIKE, 1, `${num(v)}× volume`, `Volume was ${num(v)} times its ${w}-session average, with the price ${day(sv)}.`);
      },
    });
    add({
      ...volumeFamily,
      id: `micro_rvol_dryup_${w}`,
      name: `Volume dried up in an uptrend (${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: Math.max(50, w + 1),
      formula: `Last session's volume at most ${DRY} times the average of the ${w} sessions before, with the close above its 50-day average`,
      description: `Hardly anyone traded, while the price stayed above its 50-day average.`,
      tags: ['volume-dryup', 'dryup', 'dry', 'quiet', 'vcp', 'volume'],
      evaluate: (sv) => {
        const v = volumeTimes(sv, w);
        return v > DRY || v <= 0 || sv.lastClose <= smaLast(sv.close, 50) ? NO_HIT : hit(-v, -DRY, -1, `${num(v, 2)}× volume`, `Volume was only ${Math.round(v * 100)}% of its ${w}-session average, with the close above its 50-day average.`);
      },
    });
  }

  const HEAVY = 1.8;
  const SMALL_MOVE = 1.3;
  for (const w of [20, 40, 60, 120]) {
    for (const dir of WAYS) {
      const up = dir === 'bullish';
      add({
        ...volumeFamily,
        id: `micro_stealth_${up ? 'accum' : 'dist'}_${w}`,
        name: `Heavy volume with a small ${up ? 'rise' : 'fall'} (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `Volume at least ${HEAVY} standard deviations above its average of ${w} sessions, and a ${up ? 'rise' : 'fall'} of less than ${SMALL_MOVE}%`,
        description: `Often read as quiet ${up ? 'buying (accumulation)' : 'selling (distribution)'}: a lot traded and the price barely ${up ? 'rose' : 'fell'}. The data does not show who traded.`,
        tags: ['stealth', 'quiet', up ? 'accumulation' : 'distribution', 'volume', 'heavy', dir],
        evaluate: (sv) => {
          const z = rollingZScore(sv.vol, w);
          const move = up ? sv.dayChgPct : -sv.dayChgPct;
          return z < HEAVY || move <= 0 || move >= SMALL_MOVE ? NO_HIT : hit(z, HEAVY, 0, `volume ${signed(z)}σ, ${day(sv)}`, `Volume was ${num(z)} standard deviations above average, and the price moved only ${day(sv)}.`);
        },
      });
    }
  }

  const CLIMAX_VOLUME = 2.5;
  for (const w of [20, 40, 60, 120]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...volumeFamily,
        id: `micro_climax_${sign > 0 ? 'buy' : 'sell'}_${w}`,
        name: `Very large ${sign > 0 ? 'rise' : 'fall'} on very heavy volume (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 2,
        formula: `Volume at least ${CLIMAX_VOLUME} and the last ${sign > 0 ? 'rise' : 'fall'} at least ${Z_MIN} standard deviations from their averages of ${w} sessions`,
        description: `Price and volume were both far from normal on the same day.`,
        tags: ['climax', sign > 0 ? 'thrust' : 'capitulation', 'volume', 'heavy', 'unusual', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const v = rollingZScore(sv.vol, w);
          const r = rollingZScore(sv.ret, w) * sign;
          return v < CLIMAX_VOLUME || r < Z_MIN ? NO_HIT : hit(r, Z_MIN, 0, `${day(sv)}, volume ${signed(v)}σ`, `Moved ${day(sv)} (${num(r)} standard deviations) on volume ${num(v)} above its average.`);
        },
      });
    }
  }

  const SURGE_CR = 20;
  for (const w of [10, 20, 60, 120]) {
    for (const [mode, limit] of [['surge', 2.2], ['collapse', -1.4]] as const) {
      const sign = Math.sign(limit);
      add({
        ...volumeFamily,
        id: `micro_turnover_${mode}_${w}`,
        name: `₹ turnover far ${sign > 0 ? 'above' : 'below'} normal (${w} sessions)`,
        direction: 'neutral',
        window: w,
        needs: w + 1,
        formula: `₹ turnover ${num(Math.abs(limit))} standard deviations or more ${sign > 0 ? 'above' : 'below'} its average of ${w} sessions${sign > 0 ? `, and at least ₹${SURGE_CR} crore` : ''}`,
        description: `${sign > 0 ? 'Much more' : 'Much less'} money than usual changed hands in the last session.`,
        tags: ['turnover', 'rupee', 'liquidity', 'volume', mode, sign > 0 ? 'heavy' : 'quiet'],
        evaluate: (sv) => {
          const z = rollingZScore(sv.valCr, w);
          return z * sign < limit * sign || (sign > 0 && sv.lastValCr < SURGE_CR) ? NO_HIT : hit(z * sign, limit * sign, 0, `₹${num(sv.lastValCr)} crore, ${signed(z)}σ`, `₹${num(sv.lastValCr)} crore traded, ${num(Math.abs(z))} standard deviations ${sign > 0 ? 'above' : 'below'} its ${w}-session average, with the price ${day(sv)}.`);
        },
      });
    }
  }

  const OBV_MIN = 18;
  for (const w of [10, 20, 40, 60, 90]) {
    for (const dir of WAYS) {
      const up = dir === 'bullish';
      const sign = up ? 1 : -1;
      const priceLimit = up ? -2 : 3;
      add({
        ...volumeFamily,
        id: `micro_obv_div_${up ? 'bull' : 'bear'}_${w}`,
        name: `Price ${up ? 'down' : 'up'}, but more volume on ${up ? 'up' : 'down'} days (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `Price ${up ? 'down 2%' : 'up 3%'} or more over ${w} sessions while volume on ${up ? 'up' : 'down'} days beat the other days by at least ${OBV_MIN}% of the total (on-balance volume)`,
        description: `Volume and price disagree: the price ${up ? 'fell' : 'rose'}, yet most shares changed hands on ${up ? 'rising' : 'falling'} days.`,
        tags: ['obv', 'on-balance-volume', 'divergence', 'volume', dir],
        evaluate: (sv) => {
          let net = 0;
          let total = 0;
          for (let i = sv.close.length - w; i < sv.close.length; i++) {
            total += sv.vol[i];
            net += Math.sign(sv.close[i] - sv.close[i - 1]) * sv.vol[i];
          }
          const lead = total > 0 ? ((net * sign) / total) * 100 : 0;
          const moved = change(sv, w);
          return (up ? moved > priceLimit : moved < priceLimit) || lead < OBV_MIN ? NO_HIT : hit(lead, OBV_MIN, 0, `price ${pc(moved)}, volume ${pc(lead * sign, 0)}`, `Moved ${pc(moved)} in ${w} sessions, while ${up ? 'up' : 'down'} days had ${Math.round(lead)}% more of the volume.`);
        },
      });
    }
  }

  // ==================== 6. TODAY_MARKET ====================
  const DELIVERY_LIST = 'delivery figures';
  const todayFamily = { family: 'TODAY_MARKET', nature: 'microstructure', window: 20, needs: 21 } as const;
  for (const share of [55, 65, 75]) {
    for (const times of [1.0, 1.5, 2.2]) {
      for (const dir of WAYS) {
        const sign = dir === 'bullish' ? 1 : -1;
        add({
          ...todayFamily,
          id: `today_deliv_${sign > 0 ? 'accum' : 'dist'}_d${share}_v${Math.round(times * 10)}`,
          name: `${sign > 0 ? 'Rise' : 'Fall'} with high delivery (${share}%+, volume ${times}×+)`,
          direction: dir,
          lastSessionOnly: DELIVERY_LIST,
          formula: `Delivery at least ${share}% of volume, volume at least ${times} times its 20-session average, and the price ${sign > 0 ? 'up' : 'down'}`,
          description: `Most of the shares traded were kept, not sold the same day. With a ${sign > 0 ? 'rise' : 'fall'} that is often read as real ${sign > 0 ? 'buying (accumulation)' : 'selling (distribution)'}.`,
          tags: ['today', 'delivery', sign > 0 ? 'accumulation' : 'distribution', sign > 0 ? 'rise' : 'fall', 'last-session', dir],
          evaluate: (sv) => {
            const d = sv.delivPct ?? 0;
            const v = volumeTimes(sv, 20);
            return d < share || sv.dayChgPct * sign <= 0 || v < times ? NO_HIT : hit(d, share, 40, `${num(d)}% delivery, ${num(v)}× volume`, `${num(d)}% of its volume was delivered, on ${num(v)} times its usual volume, with the price ${day(sv)}.`);
          },
        });
      }
    }
  }

  const FLAT = 1.5;
  for (const times of [1.2, 1.6, 2.2]) {
    for (const share of [55, 65]) {
      add({
        ...todayFamily,
        id: `today_stealth_deliv_d${share}_v${Math.round(times * 10)}`,
        name: `High delivery, small move (${share}%+, volume ${times}×+)`,
        direction: 'neutral',
        lastSessionOnly: DELIVERY_LIST,
        formula: `Delivery at least ${share}% of volume, volume at least ${times} times its 20-session average, and a move of less than ${FLAT}% either way`,
        description: `Many shares were kept by their buyers while the price hardly moved. It does not show who was buying.`,
        tags: ['today', 'delivery', 'stealth', 'quiet', 'accumulation', 'last-session'],
        evaluate: (sv) => {
          const d = sv.delivPct ?? 0;
          const v = volumeTimes(sv, 20);
          return d < share || Math.abs(sv.dayChgPct) >= FLAT || v < times ? NO_HIT : hit(d, share, 40, `${num(d)}% delivery, ${num(v)}× volume`, `${num(d)}% of its volume was delivered, on ${num(v)} times its usual volume, while the price moved ${day(sv)}.`);
        },
      });
    }
  }

  for (const share of [25, 30, 35]) {
    for (const times of [1.4, 2.2]) {
      for (const sign of [1, -1]) {
        add({
          ...todayFamily,
          id: `today_churn_d${share}_v${Math.round(times * 10)}_${sign > 0 ? 'up' : 'dn'}`,
          name: `${sign > 0 ? 'Rise' : 'Fall'} with low delivery (${share}% or less, volume ${times}×+)`,
          direction: 'neutral',
          lastSessionOnly: DELIVERY_LIST,
          formula: `Delivery at most ${share}% of volume, volume at least ${times} times its 20-session average, and the price ${sign > 0 ? 'up' : 'down'}`,
          description: `Most shares were bought and sold within the day, so day traders made most of the volume behind this ${sign > 0 ? 'rise' : 'fall'}.`,
          tags: ['today', 'delivery', 'low-delivery', 'churn', 'intraday', sign > 0 ? 'rise' : 'fall', 'last-session'],
          evaluate: (sv) => {
            const d = sv.delivPct ?? 0;
            const v = volumeTimes(sv, 20);
            return !(d > 0) || d > share || sv.dayChgPct * sign <= 0 || v < times ? NO_HIT : hit(-d, -share, -50, `${num(d)}% delivery, ${num(v)}× volume`, `Only ${num(d)}% of its volume was delivered, on ${num(v)} times its usual volume, with the price ${day(sv)}.`);
          },
        });
      }
    }
  }

  for (const limit of [3, 5, 7, 10]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...todayFamily,
        nature: 'statistical',
        window: 1,
        needs: 2,
        id: `today_move_${sign > 0 ? 'up' : 'dn'}_${limit}pct`,
        name: `${sign > 0 ? 'Rose' : 'Fell'} ${limit}% or more in the last session`,
        direction: dir,
        formula: `Last session's change ${sign > 0 ? '≥ +' : '≤ −'}${limit}%`,
        description: `A plain list of the largest ${sign > 0 ? 'gains' : 'losses'} of the day.`,
        tags: ['today', 'mover', 'big-move', 'move', sign > 0 ? 'rise' : 'fall', 'last-session', dir],
        evaluate: (sv) => (sv.dayChgPct * sign < limit ? NO_HIT : hit(sv.dayChgPct * sign, limit, 0, day(sv), `Closed ${day(sv)} on ₹${num(sv.lastValCr)} crore of turnover.`)),
      });
    }
  }

  // ==================== 7. CROSS_ASSET_ALPHA ====================
  const niftyFamily = { family: 'CROSS_ASSET_ALPHA', nature: 'cross_asset' } as const;
  for (const w of [20, 40, 60, 90, 120, 252]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...niftyFamily,
        id: `capm_resid_${sign > 0 ? 'up' : 'dn'}_${w}`,
        name: `${sign > 0 ? 'Rise' : 'Fall'} the Nifty 50 does not explain (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `Last move less what its beta to the Nifty 50 explains, at least ${Z_MIN} standard deviations ${sign > 0 ? 'up' : 'down'} (CAPM residual, ${w} sessions)`,
        description: `The market's own move is taken out first. What is left is about the company.`,
        tags: ['capm', 'residual', 'idiosyncratic', 'nifty', 'alpha', 'unusual', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv, ctx) => {
          const st = capmResidualStats(sv.ret, indexRet(sv, ctx), w);
          return st.residZ * sign < Z_MIN ? NO_HIT : hit(st.residZ * sign, Z_MIN, 0, `${signed(st.residZ)}σ, beta ${num(st.beta)}`, `Moved ${day(sv)}. After the part its beta of ${num(st.beta, 2)} to the Nifty 50 explains, ${num(Math.abs(st.residZ))} standard deviations are left.`);
        },
      });
    }
  }

  const ALPHA_MIN = 35;
  const T_MIN = 2;
  for (const w of [30, 60, 120, 252]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...niftyFamily,
        id: `capm_alpha_${sign > 0 ? 'top' : 'bot'}_${w}`,
        name: `Well ${sign > 0 ? 'ahead of' : 'behind'} the Nifty 50 for its risk (alpha, ${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `Jensen's alpha against the Nifty 50 ${sign > 0 ? '≥ +' : '≤ −'}${ALPHA_MIN}% a year over ${w} sessions, with a t-value of at least ${T_MIN}`,
        description: `Alpha is the return left after the market's share of it. The t-value keeps out stocks whose lead is no larger than their daily noise.`,
        tags: ['alpha', 'jensen-alpha', 'capm', 'nifty', sign > 0 ? 'outperformer' : 'laggard', dir],
        evaluate: (sv, ctx) => {
          const st = capmResidualStats(sv.ret, indexRet(sv, ctx), w);
          return st.alphaAnn * sign < ALPHA_MIN || st.alphaT * sign < T_MIN ? NO_HIT : hit(st.alphaT * sign, T_MIN, 0, `alpha ${pc(st.alphaAnn, 0)} a year`, `Over ${w} sessions its return beyond what its beta of ${num(st.beta, 2)} explains ran at ${pc(st.alphaAnn, 0)} a year (t ${signed(st.alphaT)}).`);
        },
      });
    }
  }

  for (const [w, betaHigh, betaLow] of [[30, 2.1, 0.1], [60, 1.9, 0.3], [120, 1.75, 0.35], [252, 1.65, 0.5]]) {
    for (const mode of ['high', 'low'] as const) {
      const high = mode === 'high';
      add({
        ...niftyFamily,
        id: `capm_beta_${mode}_${w}`,
        name: `Moves ${high ? 'much more' : 'much less'} than the Nifty 50 (beta, ${w} sessions)`,
        direction: 'neutral',
        window: w,
        needs: w + 1,
        formula: `Beta to the Nifty 50 over ${w} sessions ${high ? `≥ ${betaHigh}` : `≤ ${betaLow}`}`,
        description: high ? `When the index moves 1%, this stock has tended to move more than ${betaHigh}%, both ways.` : `This stock has hardly followed the index. It can still swing a lot by itself.`,
        tags: ['beta', high ? 'high-beta' : 'low-beta', 'capm', 'nifty', ...(high ? [] : ['defensive'])],
        evaluate: (sv, ctx) => {
          const bench = indexRet(sv, ctx);
          if (bench.length < w) return NO_HIT;
          const { beta, corr } = capmResidualStats(sv.ret, bench, w);
          const text = `For each 1% move of the Nifty 50 it has moved about ${num(beta, 2)}% over ${w} sessions (correlation ${num(corr, 2)}).`;
          if (high) return beta < betaHigh ? NO_HIT : hit(beta, betaHigh, 1, `beta ${num(beta, 2)}`, text);
          return beta > betaLow ? NO_HIT : hit(-beta, -betaLow, -1, `beta ${num(beta, 2)}`, text);
        },
      });
    }
  }

  const CORR_DROP = 0.35;
  const OWN_WAY = 3;
  for (const [fast, slow] of [[15, 90], [20, 120], [30, 180], [40, 252]]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...niftyFamily,
        id: `corr_decouple_${sign > 0 ? 'up' : 'dn'}_${fast}_${slow}`,
        name: `Stopped following the Nifty 50 and ${sign > 0 ? 'rose' : 'fell'} (${fast} against ${slow} sessions)`,
        direction: dir,
        window: slow,
        needs: slow + 1,
        formula: `Correlation with the Nifty 50 over ${fast} sessions at least ${CORR_DROP} below that over ${slow}, and a ${fast}-session ${sign > 0 ? 'rise' : 'fall'} of ${OWN_WAY}% or more`,
        description: `It used to move with the market and has lately gone its own way.`,
        tags: ['decoupling', 'correlation', 'nifty', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv, ctx) => {
          const bench = indexRet(sv, ctx);
          if (bench.length < slow) return NO_HIT;
          const now = capmResidualStats(sv.ret, bench, fast).corr;
          const drop = capmResidualStats(sv.ret, bench, slow).corr - now;
          return drop < CORR_DROP || change(sv, fast) * sign < OWN_WAY ? NO_HIT : hit(drop, CORR_DROP, 0, `correlation ${num(now, 2)}, was ${num(now + drop, 2)}`, `Its correlation with the Nifty 50 fell from ${num(now + drop, 2)} to ${num(now, 2)} while it moved ${pc(change(sv, fast))} in ${fast} sessions.`);
        },
      });
    }
  }

  for (const [w, lead] of [[5, 7], [10, 10], [20, 14], [40, 20], [60, 25], [120, 35]]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...niftyFamily,
        id: `rs_nifty_${sign > 0 ? 'lead' : 'lag'}_${w}`,
        name: `${sign > 0 ? 'Ahead of' : 'Behind'} the Nifty 50 by ${lead} points (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `${w}-session return ${sign > 0 ? 'at least' : 'at most'} ${sign > 0 ? '+' : '−'}${lead} percentage points from the Nifty 50's`,
        description: `Plain relative strength: the stock's return less the index's over the same days.`,
        tags: ['relative-strength', 'nifty', sign > 0 ? 'leader' : 'laggard', dir],
        evaluate: (sv, ctx) => {
          const bench = indexRet(sv, ctx);
          if (bench.length < w) return NO_HIT;
          const index = (bench.slice(-w).reduce((a, r) => a * (1 + r), 1) - 1) * 100;
          const own = change(sv, w);
          return (own - index) * sign < lead ? NO_HIT : hit((own - index) * sign, lead, 0, `${signed(own - index)} points`, `Moved ${pc(own)} in ${w} sessions, against ${pc(index)} for the Nifty 50.`);
        },
      });
    }
  }

  // ==================== 8. MOMENTUM_BREAKOUT ====================
  const runFamily = { family: 'MOMENTUM_BREAKOUT', nature: 'pattern' } as const;
  for (const w of [10, 20, 40, 60, 120, 252]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...runFamily,
        nature: 'statistical',
        id: `mom_tsmom_${sign > 0 ? 'long' : 'short'}_${w}`,
        name: `Strong ${sign > 0 ? 'rise' : 'fall'} for how much it swings (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `${w}-session log return ÷ (standard deviation of its daily log moves × √${w}): ${sign > 0 ? '≥ +' : '≤ −'}${Z_MIN}`,
        description: `Time-series momentum: the move is ${Z_MIN} times what its daily swings would usually add up to.`,
        tags: ['tsmom', 'momentum', 'trend', 'trend-following', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const moves = sv.logRet.slice(-w);
          const sd = stdevArr(moves) * Math.sqrt(w);
          const v = sd > 0 ? (meanArr(moves) * w * sign) / sd : 0;
          return v < Z_MIN ? NO_HIT : hit(v, Z_MIN, 0, `${pc(change(sv, w))}, ${num(v)}σ`, `Moved ${pc(change(sv, w))} in ${w} sessions, ${num(v)} times what its daily swings usually add up to.`);
        },
      });
    }
  }

  for (const w of [10, 20, 40, 55, 120, 252]) {
    for (const dir of WAYS) {
      const up = dir === 'bullish';
      add({
        ...runFamily,
        id: `mom_donchian_${up ? 'up' : 'dn'}_${w}`,
        name: `Closed at a new ${w}-session ${up ? 'high' : 'low'}`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `Close ${up ? 'above the highest' : 'below the lowest'} close of the ${w} sessions before (Donchian)`,
        description: `By closing prices only: how far it went during the day is not held here.`,
        tags: ['donchian', up ? 'breakout' : 'breakdown', up ? 'new-high' : 'new-low', ...(w === 252 ? ['52-week'] : []), 'momentum', dir],
        evaluate: (sv) => {
          const before = sv.close.slice(-w - 1, -1);
          const edge = up ? Math.max(...before) : Math.min(...before);
          const past = (sv.lastClose / edge - 1) * 100;
          return up ? past <= 0 ? NO_HIT : yes(`${pc(past)} past the old high`, `Closed at ${price(sv.lastClose)}, ${pc(past)} from the highest close of the ${w} sessions before.`) : past >= 0 ? NO_HIT : yes(`${pc(past)} past the old low`, `Closed at ${price(sv.lastClose)}, ${pc(past)} from the lowest close of the ${w} sessions before.`);
        },
      });
    }
  }

  const CROSS_AGO = 3;
  for (const [fast, slow] of [[5, 20], [10, 50], [20, 50], [20, 100], [50, 200], [10, 200]]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...runFamily,
        id: `mom_cross_${sign > 0 ? 'up' : 'dn'}_${fast}_${slow}`,
        name: `${fast}-day average crossed ${sign > 0 ? 'above' : 'below'} the ${slow}-day`,
        direction: dir,
        window: slow,
        needs: slow + CROSS_AGO,
        formula: `Simple average of ${fast} closes ${sign > 0 ? 'above' : 'below'} that of ${slow} now, and not ${CROSS_AGO} sessions ago`,
        description: `${slow === 200 && fast === 50 ? `Known as a ${sign > 0 ? 'golden' : 'death'} cross. ` : ''}The averages crossed in the last ${CROSS_AGO} sessions. They follow the price, so it comes after part of the move.`,
        tags: ['sma', 'crossover', 'cross', ...(slow === 200 && fast === 50 ? [sign > 0 ? 'golden-cross' : 'death-cross'] : []), 'moving-average', 'momentum', 'trend', dir],
        evaluate: (sv) => {
          const gap = (close: number[]) => (smaLast(close, fast) / smaLast(close, slow) - 1) * 100 * sign;
          const now = gap(sv.close);
          return now <= 0 || gap(sv.close.slice(0, -CROSS_AGO)) > 0 ? NO_HIT : yes(`gap ${pc(now * sign, 2)}`, `Its ${fast}-day average crossed ${sign > 0 ? 'above' : 'below'} its ${slow}-day one within the last ${CROSS_AGO} sessions.`);
        },
      });
    }
  }

  for (const w of [10, 20, 40, 60, 120, 252]) {
    const fast = Math.max(3, Math.floor(w / 4));
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...runFamily,
        nature: 'statistical',
        id: `mom_accel_${sign > 0 ? 'up' : 'dn'}_${w}`,
        name: `${sign > 0 ? 'Rise' : 'Fall'} gathering speed (last ${fast} of ${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `Average move of the last ${fast} sessions ${sign > 0 ? 'above' : 'below'} that of all ${w} by at least ${Z_MIN} standard errors, and itself ${sign > 0 ? 'positive' : 'negative'}`,
        description: `The last ${fast} sessions went ${sign > 0 ? 'up' : 'down'} faster than the whole stretch of ${w}.`,
        tags: ['acceleration', 'speed', 'momentum', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const all = sv.ret.slice(-w);
          const recent = meanArr(all.slice(-fast));
          const se = stdevArr(all) * Math.sqrt(1 / fast - 1 / w);
          const t = se > 0 ? ((recent - meanArr(all)) / se) * sign : 0;
          return t < Z_MIN || recent * sign <= 0 ? NO_HIT : hit(t, Z_MIN, 0, `${pc(change(sv, fast))} in ${fast} sessions`, `Moved ${pc(change(sv, fast))} in its last ${fast} sessions, against ${pc(change(sv, w))} over ${w}: ${num(t)} standard errors faster.`);
        },
      });
    }
  }

  // ==================== 9. MEAN_REVERSION ====================
  const stretchFamily = { family: 'MEAN_REVERSION', nature: 'statistical' } as const;
  const HALF_LIFE = 14;
  const PULL_T = -2.9;
  const STRETCH_Z = 1.6;
  for (const w of [40, 60, 90, 120]) {
    for (const dir of WAYS) {
      const below = dir === 'bullish';
      add({
        ...stretchFamily,
        chanceCheck: true,
        id: `mr_ou_${below ? 'oversold' : 'overbought'}_${w}`,
        name: `Swings around its average, and now ${below ? 'below' : 'above'} it (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `Half of a gap closes within ${HALF_LIFE} sessions (Ornstein-Uhlenbeck), Dickey-Fuller t ≤ ${num(PULL_T)}, and the close at least ${STRETCH_Z} standard deviations ${below ? 'below' : 'above'} its average of ${w} sessions`,
        description: `Over these sessions the price kept coming back to its average, and it is now far ${below ? 'below' : 'above'} it. The pull can end at any time.`,
        tags: ['ornstein-uhlenbeck', 'ou', 'half-life', 'mean-reversion', 'reversion', 'stretched', below ? 'oversold' : 'overbought', dir],
        evaluate: (sv) => {
          const z = rollingZScore(sv.close, w) * (below ? -1 : 1);
          if (z < STRETCH_Z) return NO_HIT;
          const { halfLife, t } = ouPull(sv.close, w);
          return halfLife > HALF_LIFE || t > PULL_T ? NO_HIT : hit(z, STRETCH_Z, 0, `${num(z)}σ ${below ? 'below' : 'above'}`, `It is ${num(z)} standard deviations ${below ? 'below' : 'above'} its average of ${w} sessions; gaps like this have closed by half in about ${num(halfLife, 0)} sessions.`);
        },
      });
    }
  }

  const FLUSH = 10;
  const HOT = 92;
  for (const p of [2, 3, 4, 5]) {
    add({
      ...stretchFamily,
      nature: 'pattern',
      id: `mr_connors_rsi${p}_os`,
      name: `Short dip in a long uptrend (RSI ${p} below ${FLUSH})`,
      direction: 'bullish',
      window: 200,
      needs: 201,
      wholeHistory: true,
      formula: `RSI over ${p} sessions below ${FLUSH}, with the close above its 200-day average`,
      description: `Larry Connors' pullback rule: a few days of falls inside a longer rise. Some traders expect a bounce.`,
      tags: ['connors', 'rsi', `rsi${p}`, 'oversold', 'pullback', 'dip', 'mean-reversion', 'reversion', 'bullish'],
      evaluate: (sv) => {
        const r = rsiPeriod(sv.close, p);
        return r >= FLUSH || sv.lastClose <= smaLast(sv.close, 200) ? NO_HIT : hit(-r, -FLUSH, -50, `RSI ${num(r)}`, `RSI over ${p} sessions is ${num(r)}, while the close is above its 200-day average.`);
      },
    });
    add({
      ...stretchFamily,
      nature: 'pattern',
      id: `mr_connors_rsi${p}_ob`,
      name: `Several strong days in a row (RSI ${p} above ${HOT})`,
      direction: 'bearish',
      window: p,
      needs: 50,
      wholeHistory: true,
      formula: `RSI over ${p} sessions above ${HOT}`,
      description: `The last few days were nearly all up. Some traders expect a pause or a fall back; a strong stock can stay here for a while.`,
      tags: ['connors', 'rsi', `rsi${p}`, 'overbought', 'stretched', 'mean-reversion', 'reversion', 'bearish'],
      evaluate: (sv) => {
        const r = rsiPeriod(sv.close, p);
        return r <= HOT ? NO_HIT : hit(r, HOT, 50, `RSI ${num(r)}`, `RSI over ${p} sessions is ${num(r)}.`);
      },
    });
  }

  for (const [w, limit] of [[10, 9], [20, 9], [50, 16], [100, 16], [200, 24]]) {
    for (const side of ['dn', 'up'] as const) {
      const sign = side === 'up' ? 1 : -1;
      add({
        ...stretchFamily,
        id: `mr_rubberband_${side}_${w}`,
        name: `More than ${limit}% ${sign > 0 ? 'above' : 'below'} its ${w}-day average`,
        direction: 'neutral',
        window: w,
        needs: w,
        formula: `Close ${limit}% or more ${sign > 0 ? 'above' : 'below'} its average of ${w} sessions`,
        description: `A long way from its average. That can mean a strong ${sign > 0 ? 'rise' : 'fall'} or one that has gone too far, so it points neither way by itself.`,
        tags: ['rubber-band', 'sma-distance', 'moving-average', 'stretched', 'mean-reversion', 'reversion', sign > 0 ? 'above' : 'below'],
        evaluate: (sv) => {
          const away = (sv.lastClose / smaLast(sv.close, w) - 1) * 100;
          return away * sign < limit ? NO_HIT : hit(away * sign, limit, 0, `${pc(away)} from average`, `Closed ${pc(away)} from its ${w}-day average.`);
        },
      });
    }
  }

  const REVERSAL_MOVE = 1.5;
  for (const w of [30, 60, 90, 120]) {
    for (const dir of WAYS) {
      const dip = dir === 'bullish';
      add({
        ...stretchFamily,
        chanceCheck: true,
        id: `mr_autocorr_${dip ? 'dip' : 'pop'}_${w}`,
        name: `Tends to reverse the next day, and just ${dip ? 'fell' : 'rose'} (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `Correlation of each move with the next ≤ −2 ÷ √${w} over ${w} sessions, and a last-day ${dip ? 'fall' : 'rise'} of ${REVERSAL_MOVE}% or more`,
        description: `On this stock a large day was more often than chance followed by one the other way. The effect is small.`,
        tags: ['autocorrelation', 'lag-1', 'reversal', 'mean-reversion', 'reversion', dip ? 'dip' : 'pop', dir],
        evaluate: (sv) => {
          const limit = -2 / Math.sqrt(w);
          const c = autoCorr(sv.ret, w, 1);
          const move = sv.dayChgPct * (dip ? -1 : 1);
          return c > limit || move < REVERSAL_MOVE ? NO_HIT : hit(-c, -limit, 0, `correlation ${num(c, 2)}, ${day(sv)}`, `Its moves have tended to reverse the next day (correlation ${num(c, 2)} over ${w} sessions), and it just moved ${day(sv)}.`);
        },
      });
    }
  }

  const EDGE = 5;
  for (const w of [20, 40, 60, 120, 252]) {
    for (const dir of WAYS) {
      const low = dir === 'bullish';
      add({
        ...stretchFamily,
        id: `mr_range_extreme_${low ? 'low' : 'high'}_${w}`,
        name: `First step ${low ? 'up from near a low' : 'down from near a high'} (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `The close before the last was among the ${low ? 'lowest' : 'highest'} ${EDGE}% of ${w} closes, and the last day ${low ? 'rose' : 'fell'}`,
        description: `It was at the edge of its range and turned for one day. One day is not yet a change of trend.`,
        tags: ['percentile', 'rank', 'range', 'reversal', 'turn', 'mean-reversion', 'reversion', low ? 'low' : 'high', dir],
        evaluate: (sv) => {
          const closes = sv.close.slice(-w - 1, -1);
          const last = closes[w - 1];
          const share = (closes.filter((c) => (low ? c <= last : c >= last)).length / w) * 100;
          return share > EDGE || (low ? sv.dayChgPct <= 0 : sv.dayChgPct >= 0) ? NO_HIT : yes(`${day(sv)} from a ${w}-session ${low ? 'low' : 'high'}`, `The day before, it closed among the ${low ? 'lowest' : 'highest'} ${EDGE}% of its last ${w} closes; the last day it moved ${day(sv)}.`);
        },
      });
    }
  }

  // ==================== 10. OSCILLATOR_DIVERGENCE ====================
  const rsiFamily = { family: 'OSCILLATOR_DIVERGENCE', nature: 'pattern', wholeHistory: true } as const;
  const RSI_LOW = 28;
  const RSI_HIGH = 74;
  for (const p of [7, 9, 14, 21, 28]) {
    add({
      ...rsiFamily,
      id: `osc_rsi_os_${p}`,
      name: `RSI ${p} below ${RSI_LOW} (oversold)`,
      direction: 'bullish',
      window: p,
      needs: p * 4,
      formula: `RSI over ${p} sessions, by Wilder's smoothing, below ${RSI_LOW}`,
      description: `Falls have outweighed rises by far. Some traders expect a bounce; in a steady decline RSI can stay low for weeks.`,
      tags: ['rsi', 'oversold', 'oscillator', 'bullish'],
      evaluate: (sv) => {
        const r = rsiPeriod(sv.close, p);
        return r >= RSI_LOW ? NO_HIT : hit(-r, -RSI_LOW, -50, `RSI ${num(r)}`, `RSI over ${p} sessions is ${num(r)}.`);
      },
    });
    add({
      ...rsiFamily,
      id: `osc_rsi_ob_${p}`,
      name: `RSI ${p} above ${RSI_HIGH} (overbought)`,
      direction: 'bearish',
      window: p,
      needs: p * 4,
      formula: `RSI over ${p} sessions, by Wilder's smoothing, above ${RSI_HIGH}`,
      description: `Rises have outweighed falls by far. Some traders expect a pause; in a strong rise RSI can stay high for weeks.`,
      tags: ['rsi', 'overbought', 'oscillator', 'bearish'],
      evaluate: (sv) => {
        const r = rsiPeriod(sv.close, p);
        return r <= RSI_HIGH ? NO_HIT : hit(r, RSI_HIGH, 50, `RSI ${num(r)}`, `RSI over ${p} sessions is ${num(r)}.`);
      },
    });
  }

  const RSI_SHIFT = 6;
  for (const w of [10, 15, 20, 30, 45, 60]) {
    for (const dir of WAYS) {
      const up = dir === 'bullish';
      const sign = up ? 1 : -1;
      const priceLimit = up ? 2 : 3;
      add({
        ...rsiFamily,
        id: `osc_rsi_div_${up ? 'bull' : 'bear'}_${w}`,
        name: `Price ${up ? 'lower' : 'higher'} but RSI ${up ? 'higher' : 'lower'} (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 56,
        formula: `Price at least ${priceLimit}% ${up ? 'below' : 'above'} its close of ${w} sessions ago while RSI 14 is at least ${RSI_SHIFT} points ${up ? 'above' : 'below'} its value then`,
        description: `RSI divergence: the ${up ? 'fall' : 'rise'} has lost force, which some traders read as a turn coming.`,
        tags: ['divergence', 'rsi', 'rsi-divergence', 'reversal', 'oscillator', dir],
        evaluate: (sv) => {
          const shift = rsiPeriod(sv.close, 14) - rsiPeriod(sv.close.slice(0, -w), 14);
          const moved = change(sv, w);
          return moved * sign > -priceLimit || shift * sign < RSI_SHIFT ? NO_HIT : hit(shift * sign, RSI_SHIFT, 0, `price ${pc(moved)}, RSI ${signed(shift, 0)}`, `In ${w} sessions the price moved ${pc(moved)} while RSI 14 went ${signed(shift)} points.`);
        },
      });
    }
  }

  const FLIP_AGO = 2;
  for (const [fast, slow] of [[8, 17], [12, 26], [16, 35], [5, 35]]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...rsiFamily,
        id: `osc_macd_${sign > 0 ? 'bull' : 'bear'}_${fast}_${slow}`,
        name: `MACD ${fast}/${slow} turned ${sign > 0 ? 'positive' : 'negative'}`,
        direction: dir,
        window: slow,
        needs: slow * 3,
        formula: `MACD (exponential average of ${fast} sessions less that of ${slow}) ${sign > 0 ? 'above' : 'below'} zero now, and not ${FLIP_AGO} sessions ago`,
        description: `The short average has just moved ${sign > 0 ? 'above' : 'below'} the long one. This is the zero line, not the signal line.`,
        tags: ['macd', 'oscillator', 'crossover', 'zero-line', dir],
        evaluate: (sv) => {
          const macd = (close: number[]) => (emaLast(close, fast) - emaLast(close, slow)) * sign;
          const now = macd(sv.close);
          return now <= 0 || macd(sv.close.slice(0, -FLIP_AGO)) > 0 ? NO_HIT : yes(`MACD ${signed(now * sign, 2)}`, `MACD ${fast}/${slow} went ${sign > 0 ? 'above' : 'below'} zero within the last ${FLIP_AGO} sessions.`);
        },
      });
    }
  }

  for (const [w, limit] of [[5, 8], [10, 12], [20, 16], [40, 25], [60, 30], [120, 45]]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        family: 'OSCILLATOR_DIVERGENCE',
        nature: 'pattern',
        id: `osc_roc_${sign > 0 ? 'up' : 'dn'}_${w}`,
        name: `${sign > 0 ? 'Up' : 'Down'} ${limit}% or more in ${w} sessions`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `Change over ${w} sessions (rate of change) ${sign > 0 ? '≥ +' : '≤ −'}${limit}%`,
        description: `A large ${sign > 0 ? 'rise' : 'fall'} by plain percentage, the same limit for every stock.`,
        tags: ['roc', 'rate-of-change', 'oscillator', 'move', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const r = change(sv, w);
          return r * sign < limit ? NO_HIT : hit(r * sign, limit, 0, pc(r), `Moved ${pc(r)} in ${w} sessions.`);
        },
      });
    }
  }

  // ==================== 11. TAIL_RISK ====================
  const fallFamily = { family: 'TAIL_RISK', nature: 'statistical' } as const;
  const TAIL_MOVE = 2;
  for (const w of [60, 120, 180, 252, 500]) {
    for (const dir of ['bearish', 'bullish'] as const) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...fallFamily,
        id: `tail_${sign > 0 ? 'right99' : 'var99'}_breach_${w}`,
        name: `One of its ${sign > 0 ? 'best' : 'worst'} days in ${w} sessions`,
        direction: dir,
        window: w,
        needs: w + 2,
        formula: `Last move ${sign > 0 ? 'above the 99th' : 'below the 1st'} percentile of the ${w} moves before, and a ${sign > 0 ? 'rise' : 'fall'} of more than ${TAIL_MOVE}%`,
        description: sign > 0 ? `A gain in the best 1% of days.` : `A loss beyond the 99% historical value at risk (VaR): in the worst 1% of days.`,
        tags: ['var', 'value-at-risk', 'tail', 'tail-risk', 'percentile', sign > 0 ? 'rise' : 'fall', ...(sign > 0 ? [] : ['crash', 'risk']), dir],
        evaluate: (sv) => {
          const edge = quantileArr(sv.ret.slice(-w - 1, -1), sign > 0 ? 0.99 : 0.01) * 100;
          return (sv.dayChgPct - edge) * sign <= 0 || sv.dayChgPct * sign <= TAIL_MOVE ? NO_HIT : hit(sv.dayChgPct * sign, Math.max(TAIL_MOVE, edge * sign), 0, day(sv), `Moved ${day(sv)}; only 1 day in 100 of the ${w} before was ${sign > 0 ? 'better' : 'worse'} than ${pc(edge, 2)}.`);
        },
      });
    }
  }

  const NEAR_PEAK = 12;
  for (const [w, limit, rebound] of [[20, 15, 18], [60, 20, 30], [120, 28, 45], [252, 35, 70], [500, 45, 110]]) {
    add({
      ...fallFamily,
      id: `tail_dd_deep_${w}`,
      name: `${limit}% or more below its ${w}-session high`,
      direction: 'bearish',
      window: w,
      needs: w,
      formula: `Close at least ${limit}% below the highest close of ${w} sessions`,
      description: `How far the price stands under its recent peak (drawdown).`,
      tags: ['drawdown', 'fall', 'below-high', 'risk', 'bearish'],
      evaluate: (sv) => {
        const high = Math.max(...sv.close.slice(-w));
        const down = (1 - sv.lastClose / high) * 100;
        return down < limit ? NO_HIT : hit(down, limit, 0, `${num(-down)}% from high`, `Closed ${num(down)}% below its highest close of ${w} sessions, ${price(high)}.`);
      },
    });
    add({
      ...fallFamily,
      id: `tail_dd_recovery_${w}`,
      name: `Well off its low and near its high (${w} sessions)`,
      direction: 'bullish',
      window: w,
      needs: w,
      formula: `Close at least ${rebound}% above the lowest and at most ${NEAR_PEAK}% below the highest close of ${w} sessions`,
      description: `It has climbed a long way from its low of the period and most of the way back to its high.`,
      tags: ['recovery', 'rebound', 'drawdown', 'rise', 'bullish'],
      evaluate: (sv) => {
        const closes = sv.close.slice(-w);
        const up = (sv.lastClose / Math.min(...closes) - 1) * 100;
        const off = (1 - sv.lastClose / Math.max(...closes)) * 100;
        return up < rebound || off > NEAR_PEAK ? NO_HIT : hit(up, rebound, 0, `${pc(up)} from low`, `Closed ${num(up)}% above its lowest and ${num(off)}% below its highest close of ${w} sessions.`);
      },
    });
  }

  for (const [w, rising, falling] of [[30, 2.4, 2], [60, 2, 1.7], [120, 1.7, 1.45], [252, 1.5, 1.25], [500, 1.4, 1.1]]) {
    for (const side of ['pos', 'neg'] as const) {
      const rises = side === 'pos';
      const limit = rises ? rising : falling;
      add({
        ...fallFamily,
        id: `tail_ratio_${side}_${w}`,
        name: `Its ${rises ? 'good' : 'bad'} days were larger than its ${rises ? 'bad' : 'good'} ones (${w} sessions)`,
        direction: 'neutral',
        window: w,
        needs: w + 1,
        formula: `Size of the ${rises ? '95th' : '5th'} percentile move ÷ the ${rises ? '5th' : '95th'} over ${w} sessions: ≥ ${limit}`,
        description: `Compares a good day (better than 19 in 20) with a bad day (worse than 19 in 20). It describes past days, not the next one.`,
        tags: ['tail-ratio', 'tail', 'asymmetry', 'percentile', rises ? 'rises' : 'falls', ...(rises ? [] : ['risk'])],
        evaluate: (sv) => {
          const sub = sv.ret.slice(-w);
          const good = quantileArr(sub, 0.95) * 100;
          const bad = -quantileArr(sub, 0.05) * 100;
          const ratio = rises ? good / bad : bad / good;
          return good <= 0 || bad <= 0 || ratio < limit ? NO_HIT : hit(ratio, limit, 1, `${num(ratio)}× larger`, `Over ${w} sessions a good day was ${pc(good)} and a bad day ${pc(-bad)}.`);
        },
      });
    }
  }

  const CLIMB = 4;
  for (const [w, ulcerHigh, ulcerLow] of [[20, 11, 1.5], [40, 14, 2], [60, 17, 2.5], [120, 21, 3.5], [252, 28, 5]]) {
    for (const mode of ['stress', 'calm'] as const) {
      const calm = mode === 'calm';
      add({
        ...fallFamily,
        id: `tail_ulcer_${mode}_${w}`,
        name: calm ? `Steady climb with small dips (${w} sessions)` : `Spent a long time far below its high (${w} sessions)`,
        direction: calm ? 'bullish' : 'neutral',
        window: w,
        needs: w,
        formula: calm ? `Ulcer index ≤ ${ulcerLow}% and a rise of ${CLIMB}% or more over ${w} sessions` : `Ulcer index ≥ ${ulcerHigh}% over ${w} sessions`,
        description: `The Ulcer index is the typical distance below the highest close so far. ${calm ? 'A low one means the climb hardly ever gave much back.' : 'A high one means deep or long falls, even if the price has since recovered.'}`,
        tags: ['ulcer', 'ulcer-index', 'drawdown', calm ? 'steady' : 'fall', ...(calm ? ['smooth', 'bullish'] : ['risk'])],
        evaluate: (sv) => {
          const closes = sv.close.slice(-w);
          let high = closes[0];
          let sum = 0;
          for (const c of closes) {
            high = Math.max(high, c);
            sum += ((c / high - 1) * 100) ** 2;
          }
          const ulcer = Math.sqrt(sum / w);
          const moved = (sv.lastClose / closes[0] - 1) * 100;
          const metric = `ulcer ${num(ulcer)}%, price ${pc(moved)}`;
          const text = `It moved ${pc(moved)} over ${w} sessions and stood typically ${num(ulcer)}% below its highest close so far.`;
          if (calm) return ulcer > ulcerLow || moved < CLIMB ? NO_HIT : hit(moved, CLIMB, 0, metric, text);
          return ulcer < ulcerHigh ? NO_HIT : hit(ulcer, ulcerHigh, 0, metric, text, moved < 0 ? 'bearish' : undefined);
        },
      });
    }
  }

  // ==================== 12. SEASONALITY_STREAK ====================
  const streakFamily = { family: 'SEASONALITY_STREAK', nature: 'structural' } as const;
  for (const n of [3, 4, 5, 6, 7]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        ...streakFamily,
        id: `seas_streak_${sign > 0 ? 'up' : 'dn'}_${n}d`,
        name: `${sign > 0 ? 'Up' : 'Down'} ${n} sessions in a row or more`,
        direction: dir,
        window: n,
        needs: 30,
        formula: `At least ${n} closes in a row ${sign > 0 ? 'above' : 'below'} the one before; a day without change ends the run`,
        description: `A plain count. By chance alone about 1 stock in ${2 ** n} is in the middle of such a run on any day.`,
        tags: ['streak', 'consecutive', 'run', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const s = returnStreak(sv.ret) * sign;
          return s < n ? NO_HIT : hit(s, n, 0, `${s} days ${sign > 0 ? 'up' : 'down'}`, `Closed ${sign > 0 ? 'higher' : 'lower'} ${s} sessions in a row, ${pc(change(sv, s))} in all.`);
        },
      });
    }
  }

  for (const w of [20, 40, 60, 120]) {
    for (const [mode, limit] of [['cont', 1], ['rev', 1.5]] as const) {
      const goesOn = mode === 'cont';
      add({
        ...streakFamily,
        id: `seas_postshock_${mode}_${w}`,
        name: `The day after a shock: ${goesOn ? 'it went on' : 'it turned back'} (${w} sessions)`,
        direction: 'neutral',
        window: w,
        needs: w + 3,
        formula: `The move before the last was ${Z_MIN} standard deviations or more from its average of ${w} sessions, and the last one went at least ${limit}% ${goesOn ? 'the same way' : 'the other way'}`,
        description: goesOn ? `The large move was followed by more of the same.` : `Part of the large move was taken back the next day.`,
        tags: ['post-shock', 'shock', goesOn ? 'continuation' : 'reversal', 'day-after'],
        evaluate: (sv) => {
          const z = rollingZScore(sv.ret.slice(0, -1), w);
          const move = sv.dayChgPct * Math.sign(z) * (goesOn ? 1 : -1);
          if (Math.abs(z) < Z_MIN || move < limit) return NO_HIT;
          const first = sv.ret[sv.ret.length - 2] * 100;
          return hit(move, limit, 0, `${pc(first)}, then ${day(sv)}`, `Moved ${pc(first)} (${num(Math.abs(z))} standard deviations) the day before, then ${day(sv)}.`, goesOn ? (z > 0 ? 'bullish' : 'bearish') : undefined);
        },
      });
    }
  }

  const SEASON_T = 2;
  const SEASON_NOTE = `With so many stocks and dates tested, about 1 in 40 passes by chance alone.`;
  for (const [i, name] of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].entries()) {
    for (const side of ['up', 'dn'] as const) {
      const sign = side === 'up' ? 1 : -1;
      add({
        ...streakFamily,
        nature: 'statistical',
        chanceCheck: true,
        id: `seas_dow_${name.toLowerCase()}_${side}`,
        name: `${name}s have been ${sign > 0 ? 'good' : 'poor'} days for it`,
        direction: 'neutral',
        window: 252,
        needs: 252,
        wholeHistory: true,
        formula: `Average move on ${name}s ${sign > 0 ? 'above' : 'below'} zero with a t-value of at least ${SEASON_T}, over all the sessions held`,
        description: `Looks back at every ${name} in the data. ${SEASON_NOTE} If many stocks pass together, it was the whole market on ${name}s, not this stock.`,
        tags: ['seasonality', 'season', 'weekday', 'day-of-week', name.toLowerCase(), 'calendar'],
        evaluate: (sv) => {
          const moves = sv.ret.filter((_, k) => weekdayOf(sv.dates[k + 1]) === i + 1);
          const mean = meanArr(moves);
          const sd = stdevArr(moves, mean);
          const t = sd > 0 ? (mean / (sd / Math.sqrt(moves.length))) * sign : 0;
          return t < SEASON_T ? NO_HIT : hit(t, SEASON_T, 0, `${pc(mean * 100, 2)} on average`, `Its ${moves.length} ${name}s averaged ${pc(mean * 100, 2)} (t ${signed(t * sign)}).`);
        },
      });
    }
  }

  const monthDay = perDate((d) => Number(d.slice(8, 10)));
  const calendar: { id: string; name: string; rule: string; has: (date: string, last: string) => boolean }[] = [
    { id: 'cur_month', name: 'This calendar month', rule: 'dates in the same month of the year as the last session', has: (d, last) => d.slice(5, 7) === last.slice(5, 7) },
    { id: 'tom', name: 'The turn of the month', rule: 'the 28th to the 3rd', has: (d) => monthDay(d) >= 28 || monthDay(d) <= 3 },
    { id: 'mid_month', name: 'The middle of the month', rule: 'the 12th to the 18th', has: (d) => monthDay(d) >= 12 && monthDay(d) <= 18 },
    { id: 'q4_dec', name: 'December', rule: 'dates in December', has: (d) => d.slice(5, 7) === '12' },
    { id: 'expiry_week', name: 'The week of the monthly F&O expiry', rule: 'the 7 days ending on the last Tuesday of the month, or the last Thursday up to August 2025', has: inExpiryWeek },
    { id: 'first_week', name: 'The first week of the month', rule: 'the 1st to the 7th', has: (d) => monthDay(d) <= 7 },
  ];
  for (const c of calendar) {
    for (const side of ['up', 'dn'] as const) {
      const sign = side === 'up' ? 1 : -1;
      add({
        ...streakFamily,
        nature: 'statistical',
        chanceCheck: true,
        id: `seas_cal_${c.id}_${side}`,
        name: `${c.name} has been ${sign > 0 ? 'better' : 'worse'} for it than other days`,
        direction: 'neutral',
        window: 252,
        needs: 252,
        wholeHistory: true,
        formula: `Average daily move in the window (${c.rule}) ${sign > 0 ? 'above' : 'below'} that of all other days, Welch t of at least ${SEASON_T}`,
        description: `Looks back over at most about three years, so a month has been seen only two or three times. ${SEASON_NOTE}`,
        tags: ['seasonality', 'season', 'calendar', c.id, ...(c.id === 'expiry_week' ? ['expiry'] : []), ...(c.id === 'tom' ? ['turn-of-month'] : [])],
        evaluate: (sv) => {
          const last = sv.dates[sv.dates.length - 1];
          const inside: number[] = [];
          const outside: number[] = [];
          sv.ret.forEach((r, k) => (c.has(sv.dates[k + 1], last) ? inside : outside).push(r));
          if (inside.length < 20) return NO_HIT;
          const [a, b] = [meanArr(inside), meanArr(outside)];
          const se = Math.sqrt(stdevArr(inside, a) ** 2 / inside.length + stdevArr(outside, b) ** 2 / outside.length);
          const t = se > 0 ? ((a - b) / se) * sign : 0;
          return t < SEASON_T ? NO_HIT : hit(t, SEASON_T, 0, `${pc(a * 100, 2)} a day`, `${inside.length} such days averaged ${pc(a * 100, 2)} a day, against ${pc(b * 100, 2)} on all others (t ${signed(t * sign)}).`);
        },
      });
    }
  }

  // ==================== 13. VALUATION_EVENT ====================
  for (const limit of [15, 25, 35, 50]) {
    for (const side of ['up', 'dn'] as const) {
      const sign = side === 'up' ? 1 : -1;
      add({
        family: 'VALUATION_EVENT',
        nature: 'statistical',
        id: `val_ema200_stretch_${side}_${limit}`,
        name: `${limit}% or more ${sign > 0 ? 'above' : 'below'} its 200-day exponential average`,
        direction: 'neutral',
        window: 200,
        needs: 400,
        wholeHistory: true,
        formula: `Close ${limit}% or more ${sign > 0 ? 'above' : 'below'} its exponential average of 200 sessions`,
        description: `Far from its long-term average price. This says nothing about what the company is worth: that needs its accounts.`,
        tags: ['ema200', 'long-term-average', 'moving-average', 'stretched', 'stretch', sign > 0 ? 'above' : 'below'],
        evaluate: (sv) => {
          const avg = emaLast(sv.close, 200);
          const away = (sv.lastClose / avg - 1) * 100;
          return away * sign < limit ? NO_HIT : hit(away * sign, limit, 0, `${pc(away)} from average`, `Closed ${pc(away)} from its 200-day exponential average of ${price(avg)}.`);
        },
      });
    }
  }

  const KEPT = 55;
  for (const limit of [20, 30, 40, 50]) {
    add({
      family: 'VALUATION_EVENT',
      nature: 'microstructure',
      id: `val_52w_discount_accum_${limit}`,
      name: `${limit}% or more below its year's high, rising with high delivery`,
      direction: 'bullish',
      window: 252,
      needs: 252,
      lastSessionOnly: DELIVERY_LIST,
      formula: `Close at least ${limit}% below the highest close of 252 sessions, delivery at least ${KEPT}% of volume, and the last day up`,
      description: `A beaten-down stock that rose while most of its shares were kept by their buyers.`,
      tags: ['52w', '52-week', 'below-high', 'delivery', 'accumulation', 'today', 'bullish'],
      evaluate: (sv) => {
        const down = (1 - sv.lastClose / Math.max(...sv.close.slice(-252))) * 100;
        const d = sv.delivPct ?? 0;
        return down < limit || d < KEPT || sv.dayChgPct <= 0 ? NO_HIT : hit(down, limit, 0, `${num(-down)}% from high, ${num(d)}% delivery`, `Closed ${num(down)}% below its highest close of a year, ${day(sv)} on the day with ${num(d)}% delivery.`);
      },
    });
  }

  const MEDIAN_Z = 2.2;
  for (const w of [60, 120, 252]) {
    for (const side of ['up', 'dn'] as const) {
      const sign = side === 'up' ? 1 : -1;
      add({
        family: 'VALUATION_EVENT',
        nature: 'statistical',
        id: `val_price_median_z_${side}_${w}`,
        name: `Far ${sign > 0 ? 'above' : 'below'} its middle price (${w} sessions)`,
        direction: 'neutral',
        window: w,
        needs: w,
        formula: `(Close − median close) ÷ (1.4826 × median distance from it) over ${w} sessions: ${sign > 0 ? '≥ +' : '≤ −'}${MEDIAN_Z}`,
        description: `Half of its closes were above the median price and half below. It now stands far from both.`,
        tags: ['median', 'mad', 'stretched', sign > 0 ? 'above' : 'below'],
        evaluate: (sv) => {
          const closes = sv.close.slice(-w);
          const mid = medianArr(closes);
          const spread = medianArr(closes.map((c) => Math.abs(c - mid))) * 1.4826;
          const z = spread > 0 ? ((sv.lastClose - mid) / spread) * sign : 0;
          return z < MEDIAN_Z ? NO_HIT : hit(z, MEDIAN_Z, 0, `${pc((sv.lastClose / mid - 1) * 100)} from median`, `Closed ${pc((sv.lastClose / mid - 1) * 100)} from its median price of ${w} sessions, ${price(mid)}: ${num(z)} times the usual spread.`);
        },
      });
    }
  }

  const GAIN_TO_FALL = 2.8;
  const LOSS_SHARE = 0.9;
  for (const w of [60, 120, 252]) {
    for (const dir of WAYS) {
      const up = dir === 'bullish';
      add({
        family: 'VALUATION_EVENT',
        nature: 'statistical',
        id: `val_cagr_vol_asym_${up ? 'up' : 'dn'}_${w}`,
        name: up ? `Gained much more than its deepest dip (${w} sessions)` : `Fell and hardly recovered (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w,
        formula: up ? `Gain over ${w} sessions at least ${GAIN_TO_FALL} times its deepest fall from a high on the way` : `Loss over ${w} sessions at least ${LOSS_SHARE * 100}% of its deepest fall from a high, and at least 10%`,
        description: up ? `A climb that gave back little along the way.` : `It is still close to the bottom of its deepest fall.`,
        tags: ['drawdown', 'calmar', up ? 'steady' : 'fall', up ? 'rise' : 'decline', dir],
        evaluate: (sv) => {
          const closes = sv.close.slice(-w);
          const moved = (sv.lastClose / closes[0] - 1) * 100;
          let high = closes[0];
          let worst = 0;
          for (const c of closes) {
            high = Math.max(high, c);
            worst = Math.max(worst, (1 - c / high) * 100);
          }
          const metric = `${pc(moved)}, deepest fall ${num(worst)}%`;
          const text = `Moved ${pc(moved)} over ${w} sessions; its deepest fall from a high was ${num(worst)}%.`;
          if (up) return moved <= 0 || moved < GAIN_TO_FALL * worst ? NO_HIT : hit(moved, GAIN_TO_FALL * Math.max(worst, 0.1), 0, metric, text);
          return -moved < 10 || -moved < LOSS_SHARE * worst ? NO_HIT : hit(-moved, 10, 0, metric, text);
        },
      });
    }
  }

  const MONEY_Z = 2.2;
  for (const w of [20, 40, 60, 120]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        family: 'VALUATION_EVENT',
        nature: 'microstructure',
        id: `val_turnover_z_${sign > 0 ? 'up' : 'dn'}_${w}`,
        name: `₹ turnover far above normal on ${sign > 0 ? 'a rise' : 'a fall'} (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `₹ turnover at least ${MONEY_Z} standard deviations above its average of ${w} sessions, and the price ${sign > 0 ? 'up' : 'down'}`,
        description: `Much more money than usual changed hands while the price ${sign > 0 ? 'rose' : 'fell'}.`,
        tags: ['turnover', 'rupee', 'liquidity', 'heavy', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const z = rollingZScore(sv.valCr, w);
          return z < MONEY_Z || sv.dayChgPct * sign <= 0 ? NO_HIT : hit(z, MONEY_Z, 0, `₹${num(sv.lastValCr)} crore, ${day(sv)}`, `₹${num(sv.lastValCr)} crore traded, ${num(z)} standard deviations above its average of ${w} sessions, with the price ${day(sv)}.`);
        },
      });
    }
  }

  for (const w of [20, 60, 120]) {
    for (const times of [2.5, 4, 6]) {
      add({
        family: 'VALUATION_EVENT',
        nature: 'microstructure',
        id: `val_dollar_vol_brk_${w}_${Math.round(times * 10)}x`,
        name: `Rose on ${times} times its usual ₹ turnover (${w} sessions)`,
        direction: 'bullish',
        window: w,
        needs: w + 1,
        formula: `₹ turnover at least ${times} times the average of the ${w} sessions before, and the price up`,
        description: `A rise that a lot of money took part in.`,
        tags: ['turnover', 'rupee', 'heavy', 'rise', 'bullish'],
        evaluate: (sv) => {
          const avg = meanArr(sv.valCr.slice(-w - 1, -1));
          const v = avg > 0 ? sv.lastValCr / avg : 0;
          return v < times || sv.dayChgPct <= 0 ? NO_HIT : hit(v, times, 1, `${num(v)}× turnover, ${day(sv)}`, `₹${num(sv.lastValCr)} crore traded, ${num(v)} times its average of ${w} sessions, with the price ${day(sv)}.`);
        },
      });
    }
  }

  const BUILD = 1.8;
  for (const w of [10, 20, 30, 45]) {
    add({
      family: 'VALUATION_EVENT',
      nature: 'microstructure',
      id: `val_quiet_turnover_build_${w}`,
      name: `A lot of money, little movement (${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: w + 1,
      formula: `₹ turnover at least ${BUILD} times the average of the ${w} sessions before, and a move of less than ${FLAT}% either way`,
      description: `More money than usual changed hands and the price stayed about where it was.`,
      tags: ['turnover', 'rupee', 'stealth', 'quiet', 'accumulation'],
      evaluate: (sv) => {
        const avg = meanArr(sv.valCr.slice(-w - 1, -1));
        const v = avg > 0 ? sv.lastValCr / avg : 0;
        return v < BUILD || Math.abs(sv.dayChgPct) >= FLAT ? NO_HIT : hit(v, BUILD, 1, `${num(v)}× turnover, ${day(sv)}`, `₹${num(sv.lastValCr)} crore traded, ${num(v)} times its average of ${w} sessions, while the price moved ${day(sv)}.`);
      },
    });
  }

  const EASIER = 0.45;
  for (const w of [20, 40, 60]) {
    add({
      family: 'VALUATION_EVENT',
      nature: 'microstructure',
      id: `val_amihud_liq_improve_${w}`,
      name: `Easier to trade than before, and rising (${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: w + 6,
      formula: `Average move per ₹ crore traded, last 5 sessions, at most ${EASIER} of that of the ${w} before (Amihud), with the price up over the 5`,
      description: `The same money now moves the price less than it did, because more is being traded.`,
      tags: ['amihud', 'liquidity', 'turnover'],
      evaluate: (sv) => {
        const per = (from: number, to: number) => {
          const xs: number[] = [];
          for (let i = sv.ret.length - from; i < sv.ret.length - to; i++) if (sv.valCr[i + 1] > 0.05) xs.push(Math.abs(sv.ret[i]) / sv.valCr[i + 1]);
          return meanArr(xs);
        };
        const before = per(w + 5, 5);
        const ratio = before > 0 ? per(5, 0) / before : 1;
        return ratio > EASIER || ratio <= 0 || change(sv, 5) <= 0 ? NO_HIT : hit(-ratio, -EASIER, -1, `${Math.round(ratio * 100)}% of before`, `A crore of trade now moves the price ${Math.round(ratio * 100)}% as much as over the ${w} sessions before; the price is ${pc(change(sv, 5))} in 5 sessions.`);
      },
    });
  }

  const CLEAN_Z = 2.3;
  const CLEAN_ER = 0.65;
  for (const n of [3, 5, 10, 15]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        family: 'VALUATION_EVENT',
        nature: 'structural',
        id: `val_pead_drift_${sign > 0 ? 'up' : 'dn'}_${n}d`,
        name: `Clean ${n}-day ${sign > 0 ? 'rise' : 'fall'} with few steps back`,
        direction: dir,
        window: 60,
        needs: 61,
        formula: `${n}-session ${sign > 0 ? 'rise' : 'fall'} of at least ${CLEAN_Z} × its daily standard deviation (60 sessions) × √${n}, with an efficiency ratio of at least ${CLEAN_ER}`,
        description: `A large move in nearly one direction, as often seen after news or results. The rule does not know whether there was any: see /news.`,
        tags: ['drift', 'run', 'clean', 'straight', 'pead', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const sd = stdevArr(sv.ret.slice(-60)) * Math.sqrt(n) * 100;
          const v = sd > 0 ? (change(sv, n) * sign) / sd : 0;
          const er = efficiencyRatio(sv.close, n);
          return v < CLEAN_Z || er < CLEAN_ER ? NO_HIT : hit(v, CLEAN_Z, 0, `${pc(change(sv, n))} in ${n} days`, `Moved ${pc(change(sv, n))} in ${n} sessions, ${num(v)} times its usual range and ${Math.round(er * 100)}% of the way in a straight line.`);
        },
      });
    }
  }

  for (const n of [5, 10, 20]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        family: 'VALUATION_EVENT',
        nature: 'microstructure',
        id: `val_bulk_deal_follow_${sign > 0 ? 'up' : 'dn'}_${n}d`,
        name: `Bulk or block deal after a ${n}-day ${sign > 0 ? 'rise' : 'fall'}`,
        direction: dir,
        window: n,
        needs: n + 1,
        lastSessionOnly: 'bulk and block deal list',
        formula: `In NSE's bulk or block deals of the last session, with the price ${sign > 0 ? 'up' : 'down'} 2% or more over ${n} sessions`,
        description: `A large trade was reported in a stock that was already ${sign > 0 ? 'rising' : 'falling'}. See /deals for who traded and on which side.`,
        tags: ['bulk-deal', 'block-deal', 'bulk', 'deal', 'deals', 'today', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv, ctx) => {
          const r = change(sv, n);
          return !ctx.bulkSymbols.has(sv.sym) || r * sign < 2 ? NO_HIT : hit(r * sign, 2, 0, `deal, ${pc(r)}`, `In the bulk or block deals of the last session, after moving ${pc(r)} in ${n} sessions.`);
        },
      });
    }
  }

  for (const n of [5, 10, 20]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        family: 'VALUATION_EVENT',
        nature: 'cross_asset',
        id: `val_foban_squeeze_${sign > 0 ? 'up' : 'dn'}_${n}d`,
        name: `In the F&O ban and ${sign > 0 ? 'rising' : 'falling'} (${n} sessions)`,
        direction: dir,
        window: n,
        needs: n + 1,
        lastSessionOnly: 'F&O ban list',
        formula: `On NSE's F&O ban list, with the price ${sign > 0 ? 'up' : 'down'} 1% or more over ${n} sessions`,
        description: `A stock enters the ban when open futures and options reach 95% of the limit for the whole market; until it leaves, positions may only be closed.`,
        tags: ['foban', 'ban', 'mwpl', 'f&o', 'derivatives', 'today', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv, ctx) => {
          const r = change(sv, n);
          return !ctx.foBanSymbols.has(sv.sym) || r * sign < 1 ? NO_HIT : hit(r * sign, 1, 0, `in ban, ${pc(r)}`, `On the F&O ban list, after moving ${pc(r)} in ${n} sessions.`);
        },
      });
    }
  }

  const PUSH = 10;
  const SAME_DAY = 0.5;
  for (const n of [10, 20]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        family: 'VALUATION_EVENT',
        nature: 'structural',
        id: `val_impulse_persist_${sign > 0 ? 'up' : 'dn'}_${n}d`,
        name: `${n}-day ${sign > 0 ? 'rise' : 'fall'} of ${PUSH}% that went on in the last session`,
        direction: dir,
        window: n,
        needs: n + 1,
        formula: `${sign > 0 ? 'Up' : 'Down'} ${PUSH}% or more over ${n} sessions, and more than ${SAME_DAY}% the same way in the last one`,
        description: `A strong ${sign > 0 ? 'rise' : 'fall'} that has not paused yet.`,
        tags: ['impulse', 'continuation', 'momentum', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const r = change(sv, n);
          return r * sign < PUSH || sv.dayChgPct * sign <= SAME_DAY ? NO_HIT : hit(r * sign, PUSH, 0, `${pc(r)}, last day ${day(sv)}`, `Moved ${pc(r)} in ${n} sessions, ${day(sv)} of it on the last day.`);
        },
      });
    }
  }

  const RED_DAY = 0.1;
  const HELD_UP = 0.7;
  for (const w of [5, 10, 20, 40]) {
    const fewest = Math.max(2, Math.floor(w * 0.2));
    add({
      family: 'VALUATION_EVENT',
      nature: 'cross_asset',
      id: `val_down_mkt_leader_${w}d`,
      name: `Rose on days the Nifty 50 fell (${w} sessions)`,
      direction: 'bullish',
      window: w,
      needs: w + 1,
      formula: `Up on at least ${HELD_UP * 100}% of the days the Nifty 50 fell more than ${RED_DAY}%, over ${w} sessions with at least ${fewest} such days, and up in the last session`,
      description: `It held up when the market was weak.`,
      tags: ['leader', 'relative-strength', 'nifty', 'down-market', 'decoupling', 'resilient', 'bullish'],
      evaluate: (sv, ctx) => {
        const bench = indexRet(sv, ctx).slice(-w);
        const own = sv.ret.slice(-w);
        const weak = own.filter((_, i) => bench[i] < -RED_DAY / 100);
        const held = weak.filter((r) => r > 0).length;
        return weak.length < fewest || held / weak.length < HELD_UP || sv.dayChgPct <= 0 ? NO_HIT : hit(held / weak.length, HELD_UP, 0.5, `up on ${held} of ${weak.length} weak days`, `Rose on ${held} of the ${weak.length} days the Nifty 50 fell in ${w} sessions.`);
      },
    });
  }

  const TIGHT = 8;
  const NEAR_HIGH = 10;
  const CALMER = 0.75;
  for (const w of [10, 15, 20, 30]) {
    add({
      family: 'VALUATION_EVENT',
      nature: 'regime',
      id: `val_vcp_tight_base_${w}d`,
      name: `Tight range near its year's high (${w} sessions)`,
      direction: 'neutral',
      window: w,
      needs: 252,
      formula: `Highest close at most ${TIGHT}% above the lowest over ${w} sessions, within ${NEAR_HIGH}% of the highest close of 252, and daily swings at most ${CALMER} of those of 90 sessions`,
      description: `The volatility contraction pattern (VCP) some traders wait for. The range can break either way.`,
      tags: ['vcp', 'minervini', 'tight', 'base', 'range', 'squeeze', 'calm', 'near-high'],
      evaluate: (sv) => {
        const closes = sv.close.slice(-w);
        const range = (Math.max(...closes) / Math.min(...closes) - 1) * 100;
        const off = (1 - sv.lastClose / Math.max(...sv.close.slice(-252))) * 100;
        const calm = volRegimeRatio(sv.ret, w, 90);
        return range > TIGHT || off > NEAR_HIGH || calm > CALMER ? NO_HIT : hit(-calm, -CALMER, -1, `${num(range)}% range, ${num(off)}% below high`, `Its closes stayed within ${num(range)}% for ${w} sessions, ${num(off)}% below its highest close of a year, with swings at ${Math.round(calm * 100)}% of normal.`);
      },
    });
  }

  for (const [w, oneSided] of [[10, 5], [20, 3.5], [40, 3], [60, 2.6]]) {
    for (const dir of WAYS) {
      const up = dir === 'bullish';
      add({
        family: 'VALUATION_EVENT',
        nature: 'microstructure',
        id: `val_up_down_vol_ratio_${up ? 'up' : 'dn'}_${w}d`,
        name: `Most volume came on ${up ? 'up' : 'down'} days (${w} sessions)`,
        direction: dir,
        window: w,
        needs: w + 1,
        formula: `Shares traded on ${up ? 'rising' : 'falling'} days at least ${oneSided} times those on ${up ? 'falling' : 'rising'} days, over ${w} sessions`,
        description: `Often read as steady ${up ? 'buying (accumulation)' : 'selling (distribution)'}. It partly reflects that there were more ${up ? 'rising' : 'falling'} days.`,
        tags: ['up-down-volume', 'volume', up ? 'accumulation' : 'distribution', dir],
        evaluate: (sv) => {
          let ups = 0;
          let downs = 0;
          for (let i = sv.ret.length - w; i < sv.ret.length; i++) {
            if (sv.ret[i] > 0) ups += sv.vol[i + 1];
            else if (sv.ret[i] < 0) downs += sv.vol[i + 1];
          }
          const ratio = up ? ups / downs : downs / ups;
          return !Number.isFinite(ratio) || ratio < oneSided ? NO_HIT : hit(ratio, oneSided, 1, `${num(ratio)}× on ${up ? 'up' : 'down'} days`, `${num(ratio)} times as many shares traded on ${up ? 'rising' : 'falling'} days as on ${up ? 'falling' : 'rising'} ones in ${w} sessions.`);
        },
      });
    }
  }

  const WAS_AIMLESS = 0.3;
  const NEW_MOVE = 3;
  for (const w of [10, 20, 40, 60]) {
    for (const dir of WAYS) {
      const sign = dir === 'bullish' ? 1 : -1;
      add({
        family: 'VALUATION_EVENT',
        nature: 'regime',
        chanceCheck: true,
        id: `val_efficiency_birth_${sign > 0 ? 'up' : 'dn'}_${w}d`,
        name: `New straight ${sign > 0 ? 'rise' : 'fall'} after going nowhere (${w} sessions)`,
        direction: dir,
        window: w * 2,
        needs: w * 2 + 1,
        formula: `Efficiency ratio over ${w} sessions ≥ ${STRAIGHT[w]} with a ${sign > 0 ? 'rise' : 'fall'} of ${NEW_MOVE}% or more, after ${w} sessions at ${WAS_AIMLESS} or less`,
        description: `The stock drifted without direction and then went ${sign > 0 ? 'up' : 'down'} in nearly a straight line.`,
        tags: ['kaufman', 'efficiency', 'straight', 'new-trend', 'trend', sign > 0 ? 'rise' : 'fall', dir],
        evaluate: (sv) => {
          const er = efficiencyRatio(sv.close, w);
          const moved = change(sv, w);
          return er < STRAIGHT[w] || moved * sign < NEW_MOVE || efficiencyRatio(sv.close.slice(0, -w), w) > WAS_AIMLESS ? NO_HIT : hit(er, STRAIGHT[w], 0, `${pc(moved)}, ${Math.round(er * 100)}% straight`, `Moved ${pc(moved)} in ${w} sessions, ${Math.round(er * 100)}% of its daily changes added up, after ${w} sessions without direction.`);
        },
      });
    }
  }

  const SKEW_MIN = 1.1;
  const SKEW_KURT = 1.5;
  for (const w of [30, 60]) {
    for (const side of ['up', 'dn'] as const) {
      const sign = side === 'up' ? 1 : -1;
      add({
        family: 'VALUATION_EVENT',
        nature: 'statistical',
        id: `val_skew_convex_${side}_${w}d`,
        name: `Its largest days were mostly ${sign > 0 ? 'rises' : 'falls'} (skewness, ${w} sessions)`,
        direction: 'neutral',
        window: w,
        needs: w + 1,
        formula: `Skewness ${sign > 0 ? '≥ +' : '≤ −'}${SKEW_MIN} and excess kurtosis ≥ ${SKEW_KURT} over ${w} sessions`,
        description: `The far ends of its daily moves lie on the ${sign > 0 ? 'up' : 'down'} side. It describes past days, not the next one.`,
        tags: ['skewness', 'kurtosis', 'tail', 'asymmetry', sign > 0 ? 'rises' : 'falls'],
        evaluate: (sv) => {
          const { skew, kurt } = higherMoments(sv.ret, w);
          return skew * sign < SKEW_MIN || kurt < SKEW_KURT ? NO_HIT : hit(skew * sign, SKEW_MIN, 0, `skew ${signed(skew)}`, `Over ${w} sessions its largest moves were mostly ${sign > 0 ? 'rises' : 'falls'} (skewness ${signed(skew, 2)}).`);
        },
      });
    }
  }

  return algos;
}

export const ALGO_LIBRARY: AlgoSpec[] = buildAlgoLibrary();
export const ALGO_BY_ID: Map<string, AlgoSpec> = new Map(ALGO_LIBRARY.map((a) => [a.id, a]));
