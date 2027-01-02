/**
 * The price rules of the strategy library, each written once: the list of stocks that fit it today and its one-year result
 * both come from the same function, which reads the closes up to one day and no further.
 */
import type { LiveFeedsData, MarketPanelData } from '../types';
import { CASH_RATE, niceDate } from '../term/kit';
import { SESSIONS_BACK, annualizedVol, mean, rsi, spanStart } from '../term/quantMath';
import { buildAlgoContext, getPanelSeriesViews } from './algoRouter';
import { benchFor, medianArr, viewUpTo, type SeriesView } from './algoMath';
import { withoutJumps } from './signalRecord';
import type { UniverseIndex } from './universeLoader';

export interface PriceRule {
  id: string;
  /** The name where a chart has no room for the whole of it */
  short?: string;
  /** What a stock must meet, and how the list is ordered */
  rule: string;
  /** The figure the list is ordered by */
  figure: string;
  hold: number;
  /** Closes a stock needs */
  needs: number;
  /** Higher is a better fit; null when the stock does not meet the rule on its last day */
  score: (sv: SeriesView, benchRet: readonly number[]) => number | null;
  show: (score: number) => string;
}

const { '1W': WEEK, '1M': MONTH, '3M': QUARTER, '6M': HALF } = SESSIONS_BACK;
/** Sessions in a year, with room for a year with more trading days than usual */
const YEAR = 256;

const pc = (v: number, digits = 1) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}%`;
const times = (v: number) => `${v.toFixed(1)}×`;
const ago = (sv: SeriesView, n: number) => sv.close[sv.close.length - 1 - n];
const change = (sv: SeriesView, n: number) => (sv.lastClose / ago(sv, n) - 1) * 100;
const average = (xs: readonly number[], n: number) => mean(xs.slice(-n));
const yearStart = (sv: SeriesView) => spanStart(sv.dates, '1Y');
const aboveLongAverage = (sv: SeriesView) => sv.lastClose > average(sv.close, 200);

/** Slope of the stock's daily moves on the Nifty 50's, over the last `n` sessions. */
function beta(sv: SeriesView, benchRet: readonly number[], n: number): number | null {
  const market = benchFor(sv, benchRet).slice(-n);
  const own = sv.ret.slice(-n);
  const [mm, mo] = [mean(market), mean(own)];
  const spread = market.reduce((a, m) => a + (m - mm) ** 2, 0);
  return spread > 0 ? market.reduce((a, m, i) => a + (m - mm) * (own[i] - mo), 0) / spread : null;
}

export const PRICE_RULES: PriceRule[] = [
  {
    id: 'momentum', short: '12-1 momentum', hold: 20, needs: YEAR, figure: 'Rise over the year to a month ago',
    rule: 'The 20 stocks that rose most from a year ago to a month ago. The latest month is left out.',
    score: (sv) => { const from = yearStart(sv); return from == null ? null : (ago(sv, MONTH) / sv.close[from] - 1) * 100; },
    show: pc,
  },
  {
    id: 'highs', hold: 20, needs: YEAR, figure: 'Distance from the 52-week high',
    rule: 'Of the stocks above their 200-day average, the 20 closest to their highest close of the past year.',
    score: (sv) => { const from = yearStart(sv); return from == null || !aboveLongAverage(sv) ? null : (sv.lastClose / Math.max(...sv.close.slice(from)) - 1) * 100; },
    show: (v) => (v >= 0 ? 'at its high' : pc(v)),
  },
  {
    id: 'lowvol', hold: 20, needs: QUARTER + 1, figure: 'Daily swings over 3 months, as a yearly figure',
    rule: 'The 20 stocks with the smallest daily swings over the last 63 sessions (about three months).',
    score: (sv) => -annualizedVol(sv.ret.slice(-QUARTER)),
    show: (v) => `${(-v).toFixed(1)}% a year`,
  },
  {
    id: 'trend', hold: 20, needs: 200, figure: '3-month return',
    rule: 'Stocks above both their 50- and 200-day averages, with the 50-day above the 200-day. Of these, the 20 with the best 3-month return.',
    score: (sv) => { const [fast, slow] = [average(sv.close, 50), average(sv.close, 200)]; return fast > slow && sv.lastClose > fast ? change(sv, QUARTER) : null; },
    show: pc,
  },
  {
    id: 'reversal', short: 'Pullback', hold: 15, needs: 200, figure: '1-month fall',
    rule: 'Of the stocks above their 200-day average, the 15 that fell most over the last 21 sessions (a month).',
    score: (sv) => { const r = change(sv, MONTH); return r < 0 && aboveLongAverage(sv) ? -r : null; },
    show: (v) => pc(-v),
  },
  {
    id: 'breakout', hold: 15, needs: 51, figure: 'Volume against its 50-day average',
    rule: 'Stocks that closed above every close of the 50 sessions before, on at least twice their average volume. Of these, the 15 with the most unusual volume.',
    score: (sv) => {
      const usual = mean(sv.vol.slice(-51, -1));
      const ratio = usual > 0 ? sv.vol[sv.vol.length - 1] / usual : 0;
      return ratio >= 2 && sv.lastClose > Math.max(...sv.close.slice(-51, -1)) ? ratio : null;
    },
    show: times,
  },
  {
    id: 'mom6', short: '6M momentum', hold: 20, needs: HALF + 1, figure: 'Rise over 6 months to a week ago',
    rule: 'The 20 stocks that rose most from 126 sessions ago (six months) to a week ago. The latest week is left out.',
    score: (sv) => (ago(sv, WEEK) / ago(sv, HALF) - 1) * 100,
    show: pc,
  },
  {
    id: 'sharpe', short: 'Compounders', hold: 20, needs: YEAR, figure: 'Return above cash per unit of swing (Sharpe ratio)',
    rule: `The 20 stocks with the best 1-year return above ${CASH_RATE}% (a cash yardstick) for each unit of yearly volatility: the Sharpe ratio.`,
    score: (sv) => {
      const from = yearStart(sv);
      const swing = from == null ? 0 : annualizedVol(sv.ret.slice(from));
      return swing > 0 ? ((sv.lastClose / sv.close[from!] - 1) * 100 - CASH_RATE) / swing : null;
    },
    show: (v) => v.toFixed(2),
  },
  {
    id: 'lowbeta', hold: 20, needs: HALF + 1, figure: 'Beta to the Nifty 50, 6 months',
    rule: 'The 20 stocks that moved least with the Nifty 50 over the last 126 sessions (six months): the lowest beta.',
    score: (sv, benchRet) => { const b = benchRet.length ? beta(sv, benchRet, HALF) : null; return b == null ? null : -b; },
    show: (v) => (-v).toFixed(2).replace('-', '−'),
  },
  {
    id: 'accumulation', hold: 20, needs: HALF, figure: 'Last month\'s volume against 6 months',
    rule: 'Stocks that rose over 63 sessions (three months). Of these, the 20 whose average volume of the last month is highest against that of six months.',
    score: (sv) => { const usual = average(sv.vol, HALF); return change(sv, QUARTER) > 0 && usual > 0 ? average(sv.vol, MONTH) / usual : null; },
    show: times,
  },
  {
    id: 'rsi', hold: 15, needs: 200, figure: 'RSI (14 days)',
    rule: 'Of the stocks above their 200-day average, the 15 with the lowest 14-day RSI, a gauge of recent rises against falls from 0 to 100.',
    score: (sv) => (aboveLongAverage(sv) ? -rsi(sv.close, 14)! : null),
    show: (v) => (-v).toFixed(0),
  },
  {
    id: 'nolottery', hold: 20, needs: MONTH + 1, figure: 'Biggest one-day rise in a month',
    rule: 'The 20 stocks whose biggest one-day rise in the last 21 sessions (a month) was the smallest.',
    score: (sv) => -Math.max(...sv.ret.slice(-MONTH)) * 100,
    show: (v) => pc(-v),
  },
  {
    id: 'largecap', hold: 30, needs: QUARTER, figure: 'Median value traded in a day',
    rule: 'The 30 stocks with the largest median value traded in a day, over the last 63 sessions (three months).',
    score: (sv) => medianArr(sv.valCr.slice(-QUARTER)),
    show: (v) => `₹${Math.round(v).toLocaleString('en-IN')} Cr`,
  },
  {
    id: 'weekrev', hold: 20, needs: WEEK + 1, figure: '1-week fall',
    rule: 'The 20 stocks that fell most over the last 5 sessions (a week).',
    score: (sv) => { const r = change(sv, WEEK); return r < 0 ? -r : null; },
    show: (v) => pc(-v),
  },
];

export const RULE_BY_ID = new Map(PRICE_RULES.map((r) => [r.id, r]));

export interface RuleMatch {
  sv: SeriesView;
  score: number;
}

/** Everything the rules read: the leading stocks without funds, and the Nifty 50's daily returns. */
export interface RuleData {
  panel: MarketPanelData;
  views: SeriesView[];
  benchRet: readonly number[];
}

export function ruleData(panel: MarketPanelData, feeds: LiveFeedsData | null, universe?: UniverseIndex | null): RuleData {
  return { panel, views: withoutJumps(getPanelSeriesViews(panel, feeds, universe).values(), panel), benchRet: buildAlgoContext(panel, feeds).benchRet };
}

/** How many closes this stock had by a day in the panel's list. */
function closesBy(sv: SeriesView, day: number): number {
  let [lo, hi] = [0, sv.at.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sv.at[mid] <= day) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
const tradedOn = (sv: SeriesView, day: number) => sv.at[closesBy(sv, day) - 1] === day;

/** The stocks that met a rule on one day, best first; equal figures by value traded. By default the last day. */
export function matchesOn(rule: PriceRule, data: RuleData, day = data.panel.dates.length - 1): RuleMatch[] {
  const found = data.views.flatMap((sv): (RuleMatch & { traded: number })[] => {
    const n = closesBy(sv, day);
    if (n < rule.needs || sv.at[n - 1] !== day) return [];
    const score = rule.score(viewUpTo(sv, n), data.benchRet);
    return score == null || !Number.isFinite(score) ? [] : [{ sv, score, traded: sv.valCr[n - 1] }];
  });
  return found.sort((a, b) => b.score - a.score || b.traded - a.traded);
}

export interface RuleYear {
  from: string;
  to: string;
  /** Month ends, then the last close */
  dates: string[];
  /** ₹100 at each of those dates: in the rule, in all the leading stocks equally, and in the Nifty 50 */
  rule: number[];
  all: number[];
  nifty: number[] | null;
  months: { from: string; to: string; change: number; held: number }[];
  /** Stocks replaced at a month end, on average, and how many were held */
  replaced: number;
  held: number;
}

const MONTHS_BACK = 12;

/** Positions of the last session of each month, the newest last. The month still running has none. */
function monthEnds(dates: string[]): number[] {
  return dates.flatMap((d, i) => (i + 1 < dates.length && dates[i + 1].slice(0, 7) !== d.slice(0, 7) ? [i] : []));
}

/**
 * The rule followed for the past year: its stocks bought in equal amounts at each month end and held to the next, chosen from
 * the closes up to that day only. Null when the prices do not go back a year and a month.
 */
export function ruleYear(rule: PriceRule, data: RuleData): RuleYear | null {
  const { dates } = data.panel;
  const ends = monthEnds(dates).slice(-MONTHS_BACK - 1);
  if (ends.length <= MONTHS_BACK || ends[0] + 1 < rule.needs) return null;
  const stops = [...ends, dates.length - 1];
  const index = [1];
  for (const r of data.benchRet) index.push(index[index.length - 1] * (1 + r));

  /** Average growth of some stocks between two days. One that stopped trading keeps its last close. */
  const growth = (stocks: SeriesView[], a: number, b: number) =>
    stocks.length ? mean(stocks.map((sv) => sv.close[closesBy(sv, b) - 1] / sv.close[closesBy(sv, a) - 1])) : 1;

  const out: RuleYear = { from: dates[stops[0]], to: dates[stops[stops.length - 1]], dates: stops.map((p) => dates[p]), rule: [100], all: [100], nifty: data.benchRet.length ? [100] : null, months: [], replaced: 0, held: 0 };
  let before: SeriesView[] = [];
  let changes = 0;
  for (let i = 0; i + 1 < stops.length; i++) {
    const [a, b] = [stops[i], stops[i + 1]];
    const picks = matchesOn(rule, data, a).slice(0, rule.hold).map((m) => m.sv);
    const g = growth(picks, a, b);
    out.rule.push(out.rule[i] * g);
    out.all.push(out.all[i] * growth(data.views.filter((sv) => tradedOn(sv, a)), a, b));
    out.nifty?.push((100 * index[b]) / index[stops[0]]);
    out.months.push({ from: dates[a], to: dates[b], change: (g - 1) * 100, held: picks.length });
    if (i) changes += picks.filter((sv) => !before.includes(sv)).length;
    before = picks;
  }
  out.replaced = changes / Math.max(1, out.months.length - 1);
  out.held = mean(out.months.map((m) => m.held));
  return out;
}

/** What a one-year result leaves out, for every card that shows one. */
export const YEAR_LIMITS =
  'Brokerage, taxes and dividends are left out, and each stock is taken at the same closing price that chose it. The test uses today\'s list of leading stocks, and stocks that did badly enough to drop off it are missing, so it looks better than it was. One year says little about the next.';

/** "31 Dec 2025 to 1 Jan 2027" */
export const yearSpan = (y: RuleYear) => `${niceDate(y.from)} to ${niceDate(y.to)}`;
