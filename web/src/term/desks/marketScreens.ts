/**
 * Stock screens over the leading stocks. A screen is a list of tests, each with its number: the same list filters the stocks, writes
 * the rule on the card and explains one stock, so the three cannot drift apart. Prices are closes, apart from the screens marked
 * `days`: those read each stock's opens, highs and lows of the last sessions from one small file.
 */
import { dayRanges, rangeOf, type DayRange, type DayRangesFile } from '../../core/dataFiles';
import type { CardBlock, CardPayload } from '../../types';
import { inr, level, num, pct, toneOf } from '../format';
import { CASH_RATE, coreSnaps, count, crore, loadHistory, membersOf, niceDate, sectorSpread, seriesOf, shortHistory, snapOf, type Snap } from '../kit';
import { mean, smaSeries } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { ACCENT, closeDay, cornersChart, firstOf, groupNoun, middle, noListCard, plainName, readScope, spreadChart, stockTable, unknownNote, watched, type Scope, type Tone } from './marketShared';

interface Row extends Snap {
  dates: string[];
  close: number[];
  vol: number[];
  day: DayRange | null;
}

interface Test {
  /** Read after "Passes when": "the close is above its 200-day average". */
  says: string;
  /** Null when the history is too short to tell. */
  of: (x: Row) => number | null;
  ok: (v: number) => boolean;
  show: (v: number, x: Row) => string;
}

interface Screen {
  title: string;
  /** Finishes "116 of 515 leading stocks …". */
  finds: string;
  tone: Tone;
  tests: Test[];
  /** Highest first. */
  rank: (x: Row) => number;
  order: string;
  signal: [string, (x: Row) => string];
  /** What the order is by, for the summary, when the signal column shows something else. */
  ranked?: (x: Row) => string;
  spread: { label: string; unit: string; digits?: number; of: (x: Row) => number | null; marks: { x: number; label: string }[] };
  read: string;
  /** The index whose members are checked, instead of all leading stocks. */
  index?: string;
  /** Reads the day's open, high and low, and the ranges of the last sessions. */
  days?: true;
  /** For a ranking everybody is in: the headline names the first stock instead of counting. */
  lead?: (x: Row) => string;
}

// ─── Measures ───────────────────────────────────────────────────────────────

const NEVER = 9999;
const memo = new WeakMap<Snap, Map<string, number | null>>();
function once(key: string, of: (x: Row) => number | null): (x: Row) => number | null {
  return (x) => {
    const held = memo.get(x) || new Map<string, number | null>();
    if (!held.has(key)) held.set(key, of(x));
    memo.set(x, held);
    return held.get(key)!;
  };
}

/** How many sessions the 50-day average has been on its present side of the 200-day: positive when above, negative when below. 1 is a cross at the latest close. */
const sinceCross = once('cross', (x) => {
  const fast = smaSeries(x.close, 50);
  const slow = smaSeries(x.close, 200);
  const last = x.close.length - 1;
  if (slow[last] == null) return null;
  const above = (i: number) => fast[i]! > slow[i]!;
  let i = last;
  while (i > 0 && slow[i - 1] != null && above(i - 1) === above(last)) i--;
  const sessions = i > 0 && slow[i - 1] != null ? last - i + 1 : NEVER;
  return above(last) ? sessions : -sessions;
});

const spells = (x: Row) => [x.day?.spell3, x.day?.spell2, x.day?.spell1];
/** The close against the highest price of the sessions before, in %. */
const overHigh = (x: Row, k: 'high20' | 'high55') => (x.day?.[k] ? (x.last / x.day[k]! - 1) * 100 : null);
/** The day's highest price over its lowest, in %. */
const dayRange = (x: Row) => (x.day ? (x.day.high / x.day.low - 1) * 100 : null);
/** The opening price against the close before, in %. */
const openGap = (x: Row) => (x.day && x.close.length > 1 ? (x.day.open / x.close[x.close.length - 2] - 1) * 100 : null);
const gapWords = (x: Row) => `${pct(openGap(x), 2)}, ${x.day!.low > x.close[x.close.length - 2] ? 'kept' : 'filled'}`;

/** How many of the 12 complete calendar months before this one ended higher than they began. */
const goodMonths = once('months', (x) => {
  const ends = x.close.filter((_, i) => i + 1 < x.dates.length && x.dates[i + 1].slice(0, 7) !== x.dates[i].slice(0, 7)).slice(-13);
  return ends.length === 13 ? ends.slice(1).filter((c, i) => c > ends[i]).length : null;
});

/** How close six months of closes are to a straight rising line: 1 is a perfect line, and a falling line counts as 0. */
const straightness = once('straight', (x) => {
  const y = x.close.slice(-126);
  if (y.length < 126) return null;
  const my = mean(y);
  const mx = (y.length - 1) / 2;
  let xy = 0;
  let xx = 0;
  let yy = 0;
  y.forEach((v, i) => {
    xy += (i - mx) * (v - my);
    xx += (i - mx) ** 2;
    yy += (v - my) ** 2;
  });
  return xy > 0 && yy > 0 ? (xy * xy) / (xx * yy) : 0;
});

const aboveYear = (x: Row) => (x.r1y == null || x.r1m == null ? null : ((1 + x.r1y / 100) / (1 + x.r1m / 100) - 1) * 100);
const volume20v60 = (x: Row) => (x.vol.length >= 60 ? mean(x.vol.slice(-20)) / mean(x.vol.slice(-60)) : null);
const gap = (x: Row, k: 'sma50' | 'sma200') => (x[k] == null ? null : (x.last / x[k]! - 1) * 100);
const avgGap = (x: Row, a: 'sma50' | 'sma150', b: 'sma150' | 'sma200') => (x[a] == null || x[b] == null ? null : (x[a]! / x[b]! - 1) * 100);

// ─── Tests ──────────────────────────────────────────────────────────────────

const times = (v: number) => `${num(v, 1)}×`;
const ago = (v: number) => {
  const n = Math.abs(v);
  return n >= NEVER ? 'before the prices held' : n === 1 ? 'at this close' : n === 2 ? '1 session ago' : `${n - 1} sessions ago`;
};
const fewer = (v: number, n: number) => v > 0 && v <= n;
const aboveAverage = (days: 50 | 200): Test => ({
  says: `the close is above its ${days}-day average`,
  of: (x) => gap(x, days === 50 ? 'sma50' : 'sma200'),
  ok: (v) => v > 0,
  show: (v) => `${pct(v)} ${v > 0 ? 'above' : 'below'} it`.replace(/^[+−]/, ''),
});
const figure = (k: 'r1d' | 'r1w' | 'r1m' | 'r3m' | 'r6m' | 'r1y' | 'distHi52' | 'distLo52' | 'maxDd' | 'rsi14' | 'rsi2' | 'volRatio' | 'turnoverCr' | 'volAnn' | 'sharpe' | 'calmar', says: string, ok: (v: number) => boolean, show: (v: number) => string = (v) => pct(v)): Test => ({ says, of: (x) => x[k], ok, show });

const FRESH = 20;
const median1y = (rows: Row[]) => middle(rows.flatMap((x) => (x.r1y == null ? [] : [x.r1y]))) ?? 0;

function screensFor(rows: Row[]): Record<string, Screen> {
  const usual = median1y(rows);
  const strongest = (index: string): Screen => ({
    title: `${index}: strongest over six months`,
    finds: 'rose over six months',
    tone: 'up',
    index,
    tests: [figure('r6m', 'the close is higher than six months (126 sessions) ago', (v) => v > 0)],
    rank: (x) => x.r6m ?? -Infinity,
    order: 'biggest six-month gain first',
    signal: ['6 months', (x) => pct(x.r6m)],
    spread: { label: 'Change over 6 months', unit: '%', of: (x) => x.r6m, marks: [] },
    read: `Only the members in NSE's own ${index} list are ranked.`,
  });
  const breakout = (n: number, k: 'high20' | 'high55', which: string): Screen => ({
    title: `Above the ${n}-session high`,
    finds: `closed above the highest price of the ${n} sessions before`,
    tone: 'up',
    days: true,
    tests: [{ says: `the close is above the highest price traded in the ${n} sessions before`, of: (x) => overHigh(x, k), ok: (v) => v > 0, show: (v) => pct(v, 2) }],
    rank: (x) => overHigh(x, k)!,
    order: 'furthest above the old high first',
    signal: ['Above', (x) => pct(overHigh(x, k), 2)],
    spread: { label: `Close against the highest price of the ${n} sessions before`, unit: '%', of: (x) => overHigh(x, k), marks: [{ x: 0, label: 'Old high' }] },
    read: `The ${which} of two breakout rules from the 1980s Turtle traders. They bought as soon as the price passed the old high; this list waits for the close.`,
  });
  return {
    minervini: {
      title: 'Steady uptrend near the high',
      finds: 'are in a steady uptrend near their high',
      tone: 'up',
      tests: [
        aboveAverage(50),
        { says: 'the 50-day average is above the 150-day', of: (x) => avgGap(x, 'sma50', 'sma150'), ok: (v) => v > 0, show: (v) => pct(v) },
        { says: 'the 150-day is above the 200-day', of: (x) => avgGap(x, 'sma150', 'sma200'), ok: (v) => v > 0, show: (v) => pct(v) },
        figure('distHi52', 'the close is within 15% of its 52-week high', (v) => v >= -15),
      ],
      rank: (x) => x.r1y ?? 0,
      order: 'biggest one-year gain first',
      signal: ['From high', (x) => pct(x.distHi52)],
      ranked: (x) => pct(x.r1y),
      spread: { label: 'Below the 52-week high', unit: '%', of: (x) => x.distHi52, marks: [{ x: -15, label: '15% below' }] },
      read: 'This is the order of averages in the trend template of the trader Mark Minervini: price above the short average, short above long.',
    },
    golden: {
      title: 'Fresh golden cross',
      finds: `had their 50-day average cross above the 200-day in the last ${FRESH} sessions`,
      tone: 'up',
      tests: [
        { says: `the 50-day average moved above the 200-day within the last ${FRESH} sessions and is still above it`, of: sinceCross, ok: (v) => fewer(v, FRESH), show: (v) => (v > 0 ? `above, crossed ${ago(v)}` : `below, crossed ${ago(v)}`) },
      ],
      rank: (x) => -sinceCross(x)!,
      order: 'newest cross first',
      signal: ['Crossed', (x) => ago(sinceCross(x)!)],
      spread: { label: '50-day average above or below the 200-day', unit: '%', of: (x) => (x.sma50 == null || x.sma200 == null ? null : (x.sma50 / x.sma200 - 1) * 100), marks: [{ x: 0, label: 'Equal' }] },
      read: 'The 50-day average follows recent prices and the 200-day the longer trend, so a cross says the last months have been better than the year. It comes after the move, not before it.',
    },
    deathcross: {
      title: 'Fresh death cross',
      finds: `had their 50-day average fall below the 200-day in the last ${FRESH} sessions`,
      tone: 'down',
      tests: [
        { says: `the 50-day average fell below the 200-day within the last ${FRESH} sessions and is still below it`, of: sinceCross, ok: (v) => fewer(-v, FRESH), show: (v) => (v < 0 ? `below, crossed ${ago(v)}` : `above, crossed ${ago(v)}`) },
      ],
      rank: (x) => sinceCross(x)!,
      order: 'newest cross first',
      signal: ['Crossed', (x) => ago(sinceCross(x)!)],
      spread: { label: '50-day average above or below the 200-day', unit: '%', of: (x) => (x.sma50 == null || x.sma200 == null ? null : (x.sma50 / x.sma200 - 1) * 100), marks: [{ x: 0, label: 'Equal' }] },
      read: 'The last months have been worse than the year. A cross comes after the fall, not before it.',
    },
    rsi2: {
      title: 'Short dips inside an uptrend',
      finds: 'fell hard for a day or two while above their 200-day average',
      tone: 'warn',
      tests: [figure('rsi2', 'the 2-day RSI is below 10', (v) => v < 10, (v) => num(v, 1)), aboveAverage(200)],
      rank: (x) => -x.rsi2!,
      order: 'lowest 2-day RSI first',
      signal: ['RSI(2)', (x) => num(x.rsi2, 1)],
      spread: { label: '2-day RSI', unit: '', of: (x) => x.rsi2, marks: [{ x: 10, label: 'Below 10' }] },
      read: 'RSI compares recent rises with recent falls on a scale of 0 to 100. Over two days, under 10 means almost only falls.',
    },
    oversold: {
      title: 'Oversold by RSI',
      finds: 'have a 14-day RSI below 34',
      tone: 'warn',
      tests: [figure('rsi14', 'the 14-day RSI is below 34', (v) => v < 34, (v) => num(v, 1))],
      rank: (x) => -x.rsi14!,
      order: 'lowest RSI first',
      signal: ['RSI(14)', (x) => num(x.rsi14, 1)],
      spread: { label: '14-day RSI', unit: '', of: (x) => x.rsi14, marks: [{ x: 34, label: 'Below 34' }] },
      read: 'RSI compares recent rises with recent falls on a scale of 0 to 100. A low number says the fall has been fast, not that it is over.',
    },
    overbought: {
      title: 'Overbought by RSI',
      finds: 'have a 14-day RSI above 72',
      tone: 'up',
      tests: [figure('rsi14', 'the 14-day RSI is above 72', (v) => v > 72, (v) => num(v, 1))],
      rank: (x) => x.rsi14!,
      order: 'highest RSI first',
      signal: ['RSI(14)', (x) => num(x.rsi14, 1)],
      spread: { label: '14-day RSI', unit: '', of: (x) => x.rsi14, marks: [{ x: 72, label: 'Above 72' }] },
      read: 'RSI compares recent rises with recent falls on a scale of 0 to 100. A high number says the rise has been fast, not that it must end.',
    },
    pocketpivot: {
      title: 'Up days on heavy volume',
      finds: 'rose on more than 1.8 times their usual volume, above their 50-day average',
      tone: 'up',
      tests: [figure('r1d', 'the stock rose on the day', (v) => v > 0, (v) => pct(v, 2)), figure('volRatio', 'volume was more than 1.8 times the average of the 20 sessions before', (v) => v > 1.8, times), aboveAverage(50)],
      rank: (x) => x.volRatio!,
      order: 'heaviest volume first',
      signal: ['Volume', (x) => times(x.volRatio!)],
      spread: { label: 'Volume against the 20 sessions before', unit: '×', digits: 1, of: (x) => x.volRatio, marks: [{ x: 1.8, label: '1.8×' }] },
      read: 'Heavy volume on a rise means many more shares than usual changed hands at higher prices.',
    },
    vcp: {
      title: 'Calming down near the high',
      finds: 'are near their high with price swings and volume shrinking',
      tone: 'up',
      days: true,
      tests: [
        aboveAverage(50),
        figure('distHi52', 'the close is within 15% of its 52-week high', (v) => v >= -15),
        {
          says: 'each of the last three 20-session spells had a narrower range, lowest to highest price, than the one before',
          of: (x) => {
            const [a, b, c] = spells(x);
            return a == null || b == null || c == null ? null : Number(a > b && b > c);
          },
          ok: (v) => v === 1,
          show: (_, x) => spells(x).map((v) => level(v)).join(' → '),
        },
        { says: 'average volume over 20 sessions is below that over 60', of: volume20v60, ok: (v) => v < 1, show: (v) => `${num(v)}×` },
      ],
      rank: (x) => -x.day!.spell1!,
      order: 'narrowest range first',
      signal: ['20-day', (x) => level(x.day?.spell1)],
      spread: { label: 'Highest over lowest price, last 20 sessions', unit: '%', of: (x) => x.day?.spell1 ?? null, marks: [] },
      read: 'Traders call this a volatility contraction pattern.',
    },
    turtle20: breakout(20, 'high20', 'shorter'),
    turtle55: breakout(55, 'high55', 'longer'),
    newhighs: {
      title: 'Within 3% of the 52-week high',
      finds: 'closed within 3% of their 52-week high',
      tone: 'up',
      tests: [figure('distHi52', 'the close is within 3% of the highest close of the past year', (v) => v >= -3, (v) => pct(v, 2))],
      rank: (x) => x.distHi52! * 1000 + (x.r1y ?? 0) / 1000,
      order: 'nearest the high first',
      signal: ['From high', (x) => (x.distHi52 === 0 ? 'At the high' : pct(x.distHi52, 2))],
      spread: { label: 'Below the 52-week high', unit: '%', of: (x) => x.distHi52, marks: [{ x: -3, label: '3% below' }] },
      read: "Highs are of closing prices, so a day's brief peak does not count.",
    },
    nearlows: {
      title: 'Within 6% of the 52-week low',
      finds: 'closed within 6% of their 52-week low',
      tone: 'down',
      tests: [figure('distLo52', 'the close is no more than 6% above the lowest close of the past year', (v) => v <= 6, (v) => pct(v, 2))],
      rank: (x) => -x.distLo52! * 1000 - (x.r1y ?? 0) / 1000,
      order: 'nearest the low first',
      signal: ['Above low', (x) => (x.distLo52 === 0 ? 'At the low' : pct(x.distLo52, 2))],
      spread: { label: 'Above the 52-week low', unit: '%', of: (x) => x.distLo52, marks: [{ x: 6, label: '6% above' }] },
      read: "Lows are of closing prices, so a day's brief dip does not count.",
    },
    turnaround: {
      title: 'Recovering from a deep fall',
      finds: 'are more than 25% below their high but back above their 50-day average',
      tone: 'up',
      tests: [figure('distHi52', 'the close is more than 25% below its 52-week high', (v) => v < -25), aboveAverage(50)],
      rank: (x) => gap(x, 'sma50')!,
      order: 'furthest above the 50-day average first',
      signal: ['Above', (x) => pct(gap(x, 'sma50'))],
      spread: { label: 'Above or below the 50-day average', unit: '%', of: (x) => gap(x, 'sma50'), marks: [{ x: 0, label: 'Average' }] },
      read: 'A close above the 50-day average says the last weeks were better than the last two months. Many such recoveries fail.',
    },
    lowvol: {
      title: 'Calmest risers',
      finds: 'rose over the past year; these swung least',
      tone: 'blue',
      tests: [figure('r1y', 'the close is higher than a year ago', (v) => v > 0)],
      rank: (x) => -(x.volAnn ?? Infinity),
      order: 'smallest price swings first',
      signal: ['Swings', (x) => level(x.volAnn)],
      spread: { label: 'Volatility (yearly size of price swings)', unit: '%', of: (x) => x.volAnn, marks: [] },
      read: 'Volatility is the size of a typical year of daily moves, up or down. Smaller means a calmer price.',
    },
    highbeta: {
      title: 'Most volatile stocks',
      finds: 'ranked by the size of their price swings',
      tone: 'warn',
      tests: [figure('volAnn', 'at least 60 sessions of prices are held', () => true, (v) => `${level(v)} a year`)],
      rank: (x) => x.volAnn!,
      order: 'largest price swings first',
      lead: (x) => `${x.sym} swings most: ${level(x.volAnn)} a year`,
      signal: ['Swings', (x) => level(x.volAnn)],
      spread: { label: 'Volatility (yearly size of price swings)', unit: '%', of: (x) => x.volAnn, marks: [] },
      read: 'Volatility is the size of a typical year of daily moves, up or down. It measures risk, not direction.',
    },
    sharpe1y: {
      title: 'Best one-year return for the risk',
      finds: `returned more than cash (${CASH_RATE}%) over the past year`,
      tone: 'up',
      tests: [figure('r1y', `the one-year return is above ${CASH_RATE}%, the cash rate assumed here`, (v) => v > CASH_RATE)],
      rank: (x) => x.sharpe ?? -Infinity,
      order: 'highest Sharpe ratio first',
      signal: ['Sharpe', (x) => num(x.sharpe)],
      spread: { label: 'Sharpe ratio over one year', unit: '', digits: 1, of: (x) => x.sharpe, marks: [{ x: 0, label: 'Same as cash' }] },
      read: `The Sharpe ratio is the return above cash (${CASH_RATE}% a year, an assumption) divided by the size of the price swings. Above 1 is high.`,
    },
    calmar: {
      title: 'Best one-year return for the deepest fall',
      finds: 'rose over the past year; these rose most for how far they fell on the way',
      tone: 'up',
      tests: [figure('r1y', 'the close is higher than a year ago', (v) => v > 0)],
      rank: (x) => x.calmar ?? -Infinity,
      order: 'highest return per unit of deepest fall first',
      signal: ['Ratio', (x) => num(x.calmar)],
      spread: { label: 'One-year return ÷ deepest fall', unit: '', digits: 1, of: (x) => x.calmar, marks: [{ x: 1, label: 'Equal' }] },
      read: 'Also called the Calmar ratio. At 2, the stock gained twice as much in the year as it lost in its deepest fall from a high.',
    },
    mom121: {
      title: 'Strongest over a year, leaving out the last month',
      finds: 'rose over the year that ended a month ago',
      tone: 'up',
      tests: [{ says: 'the close a month (21 sessions) ago was higher than a year ago', of: aboveYear, ok: (v) => v > 0, show: (v) => pct(v) }],
      rank: (x) => aboveYear(x)!,
      order: 'biggest gain first',
      signal: ['12−1 mo', (x) => pct(aboveYear(x))],
      spread: { label: 'Change from a year ago to a month ago', unit: '%', of: aboveYear, marks: [{ x: 0, label: 'No change' }] },
      read: 'Studies of momentum leave out the last month because very recent jumps often partly reverse.',
    },
    mom6m: {
      title: 'Strongest over six months',
      finds: 'rose over six months and are above their 50-day average',
      tone: 'up',
      tests: [figure('r6m', 'the close is higher than six months (126 sessions) ago', (v) => v > 0), aboveAverage(50)],
      rank: (x) => x.r6m!,
      order: 'biggest gain first',
      signal: ['6 months', (x) => pct(x.r6m)],
      spread: { label: 'Change over 6 months', unit: '%', of: (x) => x.r6m, marks: [{ x: 0, label: 'No change' }] },
      read: 'Staying above the 50-day average means the rise has not yet turned down.',
    },
    mom3m: {
      title: 'Strongest over three months',
      finds: 'rose over the past three months',
      tone: 'up',
      tests: [figure('r3m', 'the close is higher than three months (63 sessions) ago', (v) => v > 0)],
      rank: (x) => x.r3m!,
      order: 'biggest gain first',
      signal: ['3 months', (x) => pct(x.r3m)],
      spread: { label: 'Change over 3 months', unit: '%', of: (x) => x.r3m, marks: [{ x: 0, label: 'No change' }] },
      read: 'Compare with the one-year column: a fast quarter after a poor year is a rebound, not a long rise.',
    },
    meanrev: {
      title: 'One-week dips in a long uptrend',
      finds: 'fell more than 4% in a week but are still above their 200-day average',
      tone: 'warn',
      tests: [figure('r1w', 'the stock fell more than 4% over five sessions', (v) => v < -4), aboveAverage(200)],
      rank: (x) => -x.r1w!,
      order: 'biggest fall first',
      signal: ['1 week', (x) => pct(x.r1w)],
      spread: { label: 'Change over 5 sessions', unit: '%', of: (x) => x.r1w, marks: [{ x: -4, label: '4% fall' }] },
      read: 'The long trend is still up; the card cannot say whether the dip ends here.',
    },
    consistent: {
      title: 'Most months in the green',
      finds: 'rose in at least 8 of the last 12 full months',
      tone: 'up',
      tests: [{ says: 'the stock rose in at least 8 of the last 12 complete calendar months', of: goodMonths, ok: (v) => v >= 8, show: (v) => `${v} of 12` }],
      rank: (x) => goodMonths(x)! * 1000 + (x.r1y ?? 0) / 100,
      order: 'most rising months first',
      signal: ['Rose', (x) => `${goodMonths(x)} of 12`],
      spread: { label: 'Rising months out of the last 12', unit: '', of: goodMonths, marks: [{ x: 8, label: '8 or more' }] },
      read: 'It counts months, not size: a stock can rise in most months and still lose ground in one bad one.',
    },
    volbreak: {
      title: 'Volume far above usual',
      finds: 'traded more than 2.5 times their usual volume',
      tone: 'blue',
      tests: [figure('volRatio', 'volume was more than 2.5 times the average of the 20 sessions before', (v) => v > 2.5, times), figure('turnoverCr', 'at least ₹25 Cr was traded', (v) => v >= 25, crore)],
      rank: (x) => x.volRatio!,
      order: 'heaviest volume first',
      signal: ['Volume', (x) => times(x.volRatio!)],
      spread: { label: 'Volume against the 20 sessions before', unit: '×', digits: 1, of: (x) => x.volRatio, marks: [{ x: 2.5, label: '2.5×' }] },
      read: 'Volume says that something drew attention, not which way the price goes next. /why with the stock shows its news and deals.',
    },
    quietacc: {
      title: 'Heavy volume, little price change',
      finds: 'moved less than 2% on more than 1.5 times their usual volume, above their 50-day average',
      tone: 'blue',
      tests: [
        figure('r1d', 'the stock moved less than 2% either way', (v) => Math.abs(v) < 2, (v) => pct(v, 2)),
        figure('volRatio', 'volume was more than 1.5 times the average of the 20 sessions before', (v) => v > 1.5, times),
        aboveAverage(50),
      ],
      rank: (x) => x.volRatio!,
      order: 'heaviest volume first',
      signal: ['Volume', (x) => times(x.volRatio!)],
      spread: { label: 'Volume against the 20 sessions before', unit: '×', digits: 1, of: (x) => x.volRatio, marks: [{ x: 1.5, label: '1.5×' }] },
      read: 'Many shares changed hands without moving the price. Who bought and who sold is not known from this.',
    },
    drawdownrec: {
      title: 'Rose in the year without a deep fall',
      finds: 'rose over the past year and never fell more than 15% from a high',
      tone: 'up',
      tests: [figure('r1y', 'the close is higher than a year ago', (v) => v > 0), figure('maxDd', 'the deepest fall from a high in the past year was under 15%', (v) => v > -15)],
      rank: (x) => x.maxDd!,
      order: 'shallowest fall first',
      signal: ['Fall', (x) => pct(x.maxDd)],
      spread: { label: 'Deepest fall from a high in the past year', unit: '%', of: (x) => x.maxDd, marks: [{ x: -15, label: '15% fall' }] },
      read: 'The fall is measured between closes, from each high to the lowest close after it.',
    },
    laggards: {
      title: 'Biggest falls in a year',
      finds: 'are lower than a year ago',
      tone: 'down',
      tests: [figure('r1y', 'the close is lower than a year ago', (v) => v < 0)],
      rank: (x) => -x.r1y!,
      order: 'biggest fall first',
      signal: ['From high', (x) => pct(x.distHi52)],
      ranked: (x) => pct(x.r1y),
      spread: { label: 'Change over one year', unit: '%', of: (x) => x.r1y, marks: [{ x: 0, label: 'No change' }, { x: usual, label: `Middle ${pct(usual)}` }] },
      read: `The middle leading stock changed ${pct(usual)} over the same year.`,
    },
    largecapmom: strongest('Nifty 50'),
    midcapmom: strongest('Nifty Midcap 150'),
    smallcapmom: strongest('Nifty Smallcap 250'),
    rsleaders: {
      title: 'Well ahead of the typical stock',
      finds: 'beat the middle stock by 25 points or more over a year',
      tone: 'up',
      tests: [{ says: `the one-year return is at least 25 points above that of the middle leading stock (${pct(usual)})`, of: (x) => (x.r1y == null ? null : x.r1y - usual), ok: (v) => v >= 25, show: (v) => `${v < 0 ? '−' : '+'}${num(Math.abs(v), 1)} points` }],
      rank: (x) => x.r1y!,
      order: 'furthest ahead first',
      signal: ['Ahead by', (x) => `${num(x.r1y! - usual, 1)} pts`],
      spread: { label: 'One-year return minus the middle stock', unit: '', of: (x) => (x.r1y == null ? null : x.r1y - usual), marks: [{ x: 25, label: '25 ahead' }] },
      read: 'Half of all stocks are above the middle one by definition, so this asks for a clear lead.',
    },
    narrowrange: {
      title: 'Narrowest day in seven, in an uptrend',
      finds: 'are in an uptrend and had their narrowest day in seven',
      tone: 'blue',
      days: true,
      tests: [
        {
          says: 'the day had the smallest distance from low to high of the last seven sessions',
          of: (x) => (x.day?.narrowest6 == null ? null : x.day.high - x.day.low - x.day.narrowest6),
          ok: (v) => v < 0,
          show: (_, x) => `${inr(x.day!.high - x.day!.low)} now, ${inr(x.day!.narrowest6)} at the narrowest before`,
        },
        aboveAverage(50),
        aboveAverage(200),
      ],
      rank: (x) => -dayRange(x)!,
      order: 'narrowest day first',
      signal: ['Range', (x) => level(dayRange(x), 2)],
      spread: { label: 'Highest over lowest price of the day', unit: '%', digits: 1, of: dayRange, marks: [] },
      read: 'Traders call such a day NR7. It says the price has gone quiet, not which way it goes next.',
    },
    gapup: {
      title: 'Opened with a gap up',
      finds: 'opened 1% or more above the close before',
      tone: 'up',
      days: true,
      tests: [{ says: 'the opening price was 1% or more above the close of the session before', of: openGap, ok: (v) => v >= 1, show: (v, x) => (v > 0 ? gapWords(x) : pct(v, 2)) }],
      rank: (x) => openGap(x)!,
      order: 'biggest gap first',
      signal: ['Gap', gapWords],
      spread: { label: 'Opening price against the close before', unit: '%', digits: 1, of: openGap, marks: [{ x: 1, label: '1% up' }] },
      read: 'A gap is “filled” when the price came back to the close before during the day, and “kept” when it did not. /gapstats with a stock counts how often each happens.',
    },
    steadytrend: {
      title: 'Smoothest six-month rises',
      finds: 'rose over six months in close to a straight line',
      tone: 'up',
      tests: [{ says: 'six months of closes fit a straight rising line with an R² of 0.80 or more', of: straightness, ok: (v) => v >= 0.8, show: (v) => num(v) }],
      rank: (x) => straightness(x)!,
      order: 'straightest line first',
      signal: ['R²', (x) => num(straightness(x))],
      spread: { label: 'R² of the six-month line (falling = 0)', unit: '', digits: 1, of: straightness, marks: [{ x: 0.8, label: '0.80' }] },
      read: 'R² says how well a straight line describes the closes: 1.00 is a perfect line, 0 is no line at all.',
    },
  };
}

const ALL = Object.entries(screensFor([]));
const IDS = new Set(ALL.map(([id]) => id));
const DAYS = new Set(ALL.flatMap(([id, s]) => (s.days ? [id] : [])));
export const isMarketScreen = (id: string) => IDS.has(id);

// ─── Cards ──────────────────────────────────────────────────────────────────

const rowsOf = (snaps: Snap[], ctx: RunContext, days: DayRangesFile | null): Row[] =>
  snaps.flatMap((s) => {
    const series = s.stale ? null : seriesOf(ctx.panel, s.sym);
    return series ? [{ ...s, dates: series.dates, close: series.close, vol: series.vol, day: days && rangeOf(s.sym, days) }] : [];
  });
/** The days' ranges, when they are those of the latest close. */
async function latestRanges(ctx: RunContext): Promise<DayRangesFile | null> {
  const { dates, panelBuiltAt, asOf } = ctx.panel;
  const file = await dayRanges(panelBuiltAt || asOf);
  return file?.dates[file.dates.length - 1] === dates[dates.length - 1] ? file : null;
}

const passes = (x: Row, tests: Test[]) => tests.every((t) => t.ok(t.of(x) ?? NaN));
const known = (x: Row, tests: Test[]) => tests.every((t) => t.of(x) != null);
const ruleOf = (s: Screen) => `${s.tests.map((t) => t.says).join('; ')}.`;

/** One stock against every test of a screen. */
function stockAgainst(screen: Screen, sym: string, ctx: RunContext, id: string, scope: Scope, leading: Row[], days: DayRangesFile | null): CardPayload {
  const snap = snapOf(sym, ctx);
  const name = plainName(ctx.universe?.bySymbol.get(sym)?.name || ctx.panel.names[sym] || sym);
  const x = snap && rowsOf([snap], ctx, days)[0];
  if (!x) {
    const why = snap ? `${sym} last traded on ${niceDate(snap.date)}` : `The website holds only the latest price of ${sym}, no price history`;
    return {
      card: { kicker: `${sym} · ${screen.title}`, accent: 'blue', headline: `${sym} cannot be checked`, sub: `${why}, and this screen needs past closes up to ${closeDay(ctx)}`, blocks: [{ type: 'note', text: `The rule: ${ruleOf(screen)}` }] },
      summary: `${why}, so "${screen.title}" cannot be checked for it.`,
      sources: ['NSE History'],
      pills: [`/quote ${sym}`, `/${id}`],
      symbols: [sym],
    };
  }
  const results = screen.tests.map((t) => ({ t, v: t.of(x) }));
  const ok = results.filter((r) => r.v != null && r.t.ok(r.v)).length;
  const unknown = results.some((r) => r.v == null);
  const all = ok === results.length;
  const outside = screen.index != null && !membersOf(screen.index, ctx)?.includes(sym);
  const listed = leading.filter((l) => !outside && (!screen.index || membersOf(screen.index, ctx)!.includes(l.sym)) && known(l, screen.tests) && passes(l, screen.tests)).sort((a, b) => screen.rank(b) - screen.rank(a) || a.sym.localeCompare(b.sym));
  const place = listed.findIndex((l) => l.sym === sym) + 1;
  const would = listed.filter((l) => screen.rank(l) > screen.rank(x)).length + 1;
  const headline = outside ? `${sym} is not in the ${screen.index}, so it cannot be on this list` : all ? (place ? `${sym} is ${screen.lead ? '' : 'on this list: '}number ${count(place)} of ${count(listed.length)}, ${screen.order}` : `${sym}${screen.lead ? `: ${screen.signal[0].toLowerCase()} ${screen.signal[1](x)}` : ' passes'}. Among the ${count(listed.length)} leading stocks on this list it would be number ${count(would)}, ${screen.order}`) : unknown ? (screen.days && !x.day ? `The high and low of ${sym} on ${closeDay(ctx)} are not held here` : `${sym} has too little price history for this screen`) : `${sym} is not on this list${results.length > 1 ? `: ${ok} of ${results.length} tests passed` : ''}`;
  return {
    card: {
      kicker: `${sym} · ${screen.title}`,
      accent: all && !outside ? ACCENT[screen.tone] : 'blue',
      headline,
      sub: `${name} closed at ${inr(x.last)} on ${closeDay(ctx)} (${pct(x.r1d, 2)})${unknown && shortHistory(x) ? `. Its ${shortHistory(x)}` : ''}`,
      blocks: [
        ...unknownNote(scope, 'it was left out', ctx),
        {
          type: 'table',
          title: 'Each test of the screen',
          headers: ['Test', sym, ''],
          rows: results.map(({ t, v }) => ({ cells: [t.says[0].toUpperCase() + t.says.slice(1), v == null ? '—' : t.show(v, x), v == null ? 'Too new' : t.ok(v) ? 'Yes' : 'No'], tones: ['', '', v == null ? 'warn' : t.ok(v) ? 'up' : 'down'] })),
        },
        ...spreadChart([...leading.filter((l) => l.sym !== sym), x].map((r) => ({ value: screen.spread.of(r), picked: r.sym === sym })), { ...screen.spread, picked: sym, of: 'Leading stocks' }, [{ x: screen.spread.of(x), label: sym, color: 'saffron' }], `${sym} among the leading stocks.`),
        { type: 'note', text: screen.read },
      ],
    },
    summary: `${headline} ("${screen.title}", close of ${closeDay(ctx)}). Tests: ${results.map(({ t, v }) => `${t.says}: ${v == null ? 'too little history' : `${t.ok(v) ? 'yes' : 'no'} (${t.show(v, x)})`}`).join('; ')}.`,
    sources: [screen.days ? 'NSE daily price file' : 'NSE History'],
    pills: [`/${id}`, `/ta ${sym}`, `/quote ${sym}`],
    symbols: [sym],
  };
}

const SHOWN = 12;
const MOST_DOTS = 40;

/** "all" or a number asks for more rows than the first 12: "/oversold all", "/oversold 30 bank", "/oversold top 30". The numbers in "Nifty 50" and "midcap 150" are names. */
function rowsAsked(arg: string): { rows: number; rest: string } {
  const all = /(?:^|\s)all$/i.exec(arg);
  if (all) return { rows: Infinity, rest: arg.slice(0, all.index).trim() };
  const n = /^(?:top\s+|first\s+)?(\d{1,3})\b(?:\s+stocks\b)?/i.exec(arg);
  return n && Number(n[1]) > 0 ? { rows: Number(n[1]), rest: arg.slice(n[0].length).trim() } : { rows: SHOWN, rest: arg };
}

/** The card of one screen, for all leading stocks, one sector or index, or one stock. */
export async function screenCard(id: string, typed: string, ctx: RunContext): Promise<CardPayload> {
  const { rows, rest: arg } = rowsAsked(typed.trim());
  const days = DAYS.has(id) ? await latestRanges(ctx) : null;
  const leading = rowsOf(coreSnaps(ctx), ctx, days);
  const screen = screensFor(leading)[id];
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'nolist') return noListCard(id, scope.name, ctx);
  if (scope.kind === 'stock') {
    await loadHistory(scope.name, ctx);
    return stockAgainst(screen, scope.name, ctx, id, scope, leading, days);
  }
  const group = screen.index ? new Set(membersOf(screen.index, ctx) || []) : scope.members;
  // Members and named stocks are checked even when they are not among the leading ones.
  const more = [...(group || [])].filter((m) => !leading.some((x) => x.sym === m));
  await Promise.all(more.map((m) => loadHistory(m, ctx)));
  const pool = [...leading, ...rowsOf(more.flatMap((m) => snapOf(m, ctx) ?? []), ctx, days)].filter((x) => (!group || group.has(x.sym)) && (!screen.index || !scope.members || scope.members.has(x.sym)));
  const noun = screen.index && scope.members ? `${groupNoun(scope.name)} that are in the ${screen.index}` : screen.index || scope.members ? groupNoun(screen.index || scope.name) : 'leading stocks';
  const checked = pool.filter((x) => known(x, screen.tests));
  const hits = checked.filter((x) => passes(x, screen.tests)).sort((a, b) => screen.rank(b) - screen.rank(a) || a.sym.localeCompare(b.sym));
  const shown = hits.slice(0, rows);
  const dots = shown.slice(0, MOST_DOTS);
  const inTable = dots.length < shown.length ? `The first ${dots.length} stocks in the table` : 'The stocks in the table';
  const mine = watched(ctx);
  const day = closeDay(ctx);
  const young = pool.length - checked.length;
  const headline = !pool.length ? `There are no ${noun}` : !checked.length && screen.days && !days ? `The opens, highs and lows of ${day} have not arrived yet` : !checked.length ? `Too little price history for the ${noun}` : !hits.length ? `None of ${scope.name === 'stocks typed' ? 'the' : count(checked.length)} ${noun} ${screen.finds}` : screen.lead ? screen.lead(hits[0]) : `${count(hits.length)} of ${count(checked.length)} ${noun} ${screen.finds}`;
  const picked = new Set((screen.index || screen.lead ? shown : hits).map((x) => x.sym));
  const typical = middle(checked.flatMap((x) => screen.spread.of(x) ?? []));
  const marks = [...screen.spread.marks.map((m) => ({ ...m, color: 'saffron' })), ...(screen.spread.marks.length > 1 ? [] : [{ x: typical, label: 'Middle stock' }])];
  const blocks: CardBlock[] = [
    ...unknownNote(scope, screen.index ? `the whole ${screen.index} was checked` : scope.members ? 'it was left out' : 'every leading stock was checked', ctx),
    ...(shown.length
      ? [
          stockTable(
            `${firstOf(shown.length, hits.length)}, ${screen.order}`,
            ['Stock', 'Close', screen.signal[0], '1 year'],
            shown.map((x) => ({ cells: [x.sym, inr(x.last), screen.signal[1](x), pct(x.r1y)], tones: [mine.has(x.sym) ? 'warn' : '', '', '', toneOf(x.r1y)] })),
            ctx,
          ),
          ...(shown.length < hits.length ? [{ type: 'rows' as const, rows: [{ title: `Show all ${count(hits.length)}`, action: `/${id} ${[arg, 'all'].filter(Boolean).join(' ')}` }] }] : []),
        ]
      : []),
    ...spreadChart(
      checked.map((x) => ({ value: screen.spread.of(x), picked: picked.has(x.sym) })),
      { ...screen.spread, picked: screen.index || screen.lead ? 'In the table' : undefined, of: scope.members || screen.index ? noun[0].toUpperCase() + noun.slice(1) : 'All leading stocks' },
      marks,
      `${screen.spread.label}, for all ${count(checked.length)} ${noun}. Filled: ${screen.index || screen.lead ? 'the stocks in the table' : 'those on this list'}.`,
    ),
    ...(screen.index
      ? cornersChart(
          dots.map((x) => ({ label: x.sym, x: x.volAnn, y: x.r6m, size: x.turnoverCr })),
          { x: 'Price swings a year', y: 'Change over 6 months', xMid: middle(checked.flatMap((x) => x.volAnn ?? [])) ?? undefined, corners: ['Calm and up', 'Wild and up', 'Calm and down', 'Wild and down'] },
          `${inTable}. Left of the line, the price swings less than that of the middle ${screen.index} stock; a bigger dot had more traded on the day.`,
        )
      : cornersChart(
          dots.map((x) => ({ label: x.sym, x: x.r1y, y: x.r3m, size: x.turnoverCr })),
          { x: 'Change over 1 year', y: 'Over 3 months', corners: ['Recovering', 'Up on both', 'Down on both', 'Slipping lately'] },
          `${inTable} by their change over one year and over three months. A bigger dot had more traded on the day.`,
        )),
    ...(scope.members || screen.index || screen.lead ? [] : sectorSpread(hits.map((x) => x.sym), ctx, screen.tone === 'down' ? 'down' : 'up')),
    { type: 'note', text: `${screen.read}${young ? ` ${young === 1 ? '1 stock was' : `${young} stocks were`} left out: too little price history.` : ''} A filter, not advice.` },
  ];
  return {
    card: {
      kicker: `${screen.title} · ${day}`,
      accent: ACCENT[screen.tone],
      headline,
      sub: `Close of ${day}. ${screen.lead ? `Every one of them with at least 60 sessions of prices is ranked.` : `On this list when ${ruleOf(screen)}`}`,
      tone: screen.tone,
      blocks,
    },
    summary: `${headline} at the close of ${day}.${shown.length ? ` ${screen.order[0].toUpperCase()}${screen.order.slice(1)}: ${shown.slice(0, 5).map((x) => `${x.sym} (${(screen.ranked || screen.signal[1])(x)})`).join(', ')}.` : ''}${screen.lead ? '' : ` Rule: ${ruleOf(screen)}`}`,
    sources: [screen.days ? 'NSE daily price file' : 'NSE History'],
    pills: ['/breadth', ...(['golden', 'deathcross'].includes(id) ? [id === 'golden' ? '/deathcross' : '/golden'] : ['/newhighs', '/nearlows'].filter((p) => p !== `/${id}`)), ...(shown[0] ? [`/ta ${shown[0].sym}`] : []), '/screen'],
    ...(hits.length ? {} : { nothingToday: true }),
  };
}
