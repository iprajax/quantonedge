import type { CardPayload, CardRow } from '../../types';
import { level, pct, toneOf } from '../format';
import { mean } from '../quantMath';
import { median, runs } from './stockMath';
import { answer, type Ask, type StockCommand } from './stockShared';
import { turnLevels } from './stockTrend';

/** For a question closes cannot answer: what is missing, and what they do show about the same thing for this stock. */
function notHeld(a: Ask, what: string, needs: string, rows: CardRow[]): CardPayload {
  const lower = (s: string) => s[0].toLowerCase() + s.slice(1);
  return answer(a, {
    about: what[0].toUpperCase() + what.slice(1),
    headline: `The data here can't show ${what}`,
    sub: `${needs}, and only each day's closing price and the value traded are held here. ${a.sym} closed at ${a.price(a.snap.last)} on ${a.on}`,
    tone: 'warn',
    blocks: [{ type: 'rows', title: `What its closes do show`, rows }],
    summary: `${needs}, and only closing prices are held here, so this can't be shown for ${a.name}. Its closes do show: ${rows.map((r) => `${lower(r.title)} ${r.value}`).join('; ')}.`,
    next: rows.map((r) => r.action!).filter((v, i, all) => all.indexOf(v) === i),
  });
}

const runRow = (a: Ask): CardRow => {
  const run = runs(a.s.close).pop();
  const on = run && run.end === a.s.close.length - 1 ? run : null;
  return { title: 'Closes in a row', sub: 'How long the present run is, and how long its runs last', value: on ? `${on.days} ${on.up ? 'up' : 'down'}` : 'Unchanged', tone: on ? (on.up ? 'up' : 'down') : '', action: `/streaks ${a.sym}` };
};
const trendRow = (a: Ask): CardRow => ({ title: 'Against its 50-day average', sub: 'The trend on three time frames', value: a.snap.sma50 == null ? 'Too short' : pct((a.snap.last / a.snap.sma50 - 1) * 100), tone: a.snap.sma50 == null ? '' : toneOf(a.snap.last - a.snap.sma50), action: `/mtf ${a.sym}` });
const moveRow = (a: Ask): CardRow => ({ title: 'Usual move in a day', sub: 'From one close to the next, over the past year', value: level(median(a.s.close.slice(-250).slice(1).map((c, i) => Math.abs(c / a.s.close.slice(-250)[i] - 1) * 100)), 2), action: `/rangestats ${a.sym}` });
const worstRow = (a: Ask): CardRow => {
  const year = a.s.close.slice(-250);
  return { title: 'Biggest fall in a day', sub: 'Its extreme days, from close to close', value: pct(Math.min(...year.slice(1).map((c, i) => (c / year[i] - 1) * 100))), tone: 'down', action: `/tailrisk ${a.sym}` };
};
const channelRow = (a: Ask): CardRow => {
  const near = a.s.close.slice(-21, -1);
  return { title: 'Its range of the 20 sessions before', sub: 'Whether it broke out of it', value: `${a.price(Math.min(...near))} to ${a.price(Math.max(...near))}`, action: `/breakout ${a.sym}` };
};

function pivotsCard(a: Ask): CardPayload {
  const all = turnLevels(a);
  const below = all.filter((l) => l.value < a.snap.last).pop();
  const above = all.find((l) => l.value >= a.snap.last);
  return notHeld(a, 'pivot points', "Pivot points are worked out from the last session's high, low and close", [
    { title: 'Nearest level above', sub: 'Where its close turned before, over the past year', value: above ? a.price(above.value) : 'None', action: `/levels ${a.sym}` },
    { title: 'Nearest level below', sub: 'Where its close turned before, over the past year', value: below ? a.price(below.value) : 'None', action: `/levels ${a.sym}` },
    channelRow(a),
    { title: 'Middle of its one-year range', sub: 'With the other Fibonacci levels', value: a.price((a.snap.hi + a.snap.lo) / 2), action: `/fib ${a.sym}` },
  ]);
}

const supertrendCard = (a: Ask) => notHeld(a, 'the Supertrend line', "Supertrend is drawn from each day's high and low", [
  trendRow(a),
  { title: 'Against its 200-day average', sub: 'How old the long trend is', value: a.snap.sma200 == null ? 'Too short' : pct((a.snap.last / a.snap.sma200 - 1) * 100), tone: a.snap.sma200 == null ? '' : toneOf(a.snap.last - a.snap.sma200), action: `/trendage ${a.sym}` },
  channelRow(a),
]);

const heikinCard = (a: Ask) => notHeld(a, 'Heikin-Ashi candles', "Heikin-Ashi candles are built from each day's open, high, low and close", [
  runRow(a),
  trendRow(a),
  { title: 'Change over the past month', sub: 'Its closing line with the value traded', value: a.snap.r1m == null ? '—' : pct(a.snap.r1m), tone: toneOf(a.snap.r1m), action: `/chart ${a.sym}` },
]);

const overnightCard = (a: Ask) => {
  const mondays = mean(a.s.close.slice(1).flatMap((c, i) => (new Date(a.s.dates[i + 1]).getUTCDay() === 1 ? [(c / a.s.close[i] - 1) * 100] : [])));
  return notHeld(a, 'overnight and daytime moves apart', "Telling them apart needs each day's opening price", [
    { title: `Move on ${a.on}`, sub: 'The night and the day together', value: pct(a.snap.r1d, a.isIndex ? 2 : 1), tone: toneOf(a.snap.r1d), action: `/history ${a.sym}` },
    { title: a.snap.r1y == null ? 'Change since its first close held' : 'Change over the past year', sub: 'All nights and days together', value: pct(a.snap.r1y ?? a.snap.sinceReturn), tone: toneOf(a.snap.r1y ?? a.snap.sinceReturn), action: `/returns ${a.sym}` },
    { title: 'Average Monday', sub: 'It carries the weekend too; see every weekday', value: pct(mondays, 2), tone: toneOf(mondays), action: `/dowstats ${a.sym}` },
  ]);
};

const candlestatsCard = (a: Ask) => {
  const year = a.s.close.slice(-250);
  const up = year.slice(1).filter((c, i) => c > year[i]).length;
  return notHeld(a, 'candle patterns', "Candles need each day's open, high, low and close", [
    { title: 'Days it closed higher', sub: 'How often it rose by the day, week and month', value: `${up} of ${year.length - 1}`, action: `/winrate ${a.sym}` },
    runRow(a),
    moveRow(a),
  ]);
};

const gapCard = (a: Ask) => notHeld(a, 'opening gaps', "A gap is the jump from one day's close to the next day's opening price", [
  { title: `Move on ${a.on}`, sub: 'From the close before, gap included', value: pct(a.snap.r1d), tone: toneOf(a.snap.r1d), action: `/history ${a.sym}` },
  worstRow(a),
  moveRow(a),
]);

const fixed = 'each figure below says what it covers';

export const NOT_HELD_COMMANDS: Record<string, StockCommand> = {
  pivots: { what: 'the levels nearest to its price', needs: 30, fixed, card: pivotsCard },
  supertrend: { what: 'its trend', needs: 30, fixed, card: supertrendCard },
  heikin: { what: 'its trend from day to day', needs: 30, fixed, card: heikinCard },
  candlestats: { what: 'how often it closes higher', needs: 30, fixed, card: candlestatsCard },
  gapcheck: { what: 'its overnight and daytime moves', needs: 30, fixed, card: overnightCard },
  gapstats: { what: 'its jumps from one day to the next', needs: 30, fixed, card: gapCard },
};
