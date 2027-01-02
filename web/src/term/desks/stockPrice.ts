import type { CardBlock, CardPayload, KpiItem } from '../../types';
import { inr, level, num, pct, r2, toneOf } from '../format';
import { cutPeriod, niceDate, shortHistory } from '../kit';
import { mean, rsiSeries, smaSeries, stdev } from '../quantMath';
import {
  actionLine, actionsIn, answer, axisOf, busyDay, crore, datedIn, extremes, listed, moved, plural, priceLine, rankWords, size, spanTable, unitOf, windowOf,
  type Ask, type Dated, type StockCommand,
} from './stockShared';
import { median, rollingVol, shareBelow } from './stockMath';

/** The close and the day's change, or the day it last traded when that is not the latest session. */
// NSE works out an index's change from more decimals than the closes held here have.
const change = (a: Ask) => (a.isIndex ? a.ctx.panel.indices[a.sym]?.chg : null) ?? a.snap.r1d;
const closeLine = (a: Ask) => `${a.price(a.snap.last)} (${a.snap.stale ? `last traded ${a.on}` : pct(change(a), a.isIndex ? 2 : 1)})`;
const yearSpan = (a: Ask) => (a.snap.hi52 == null ? `since ${niceDate(a.snap.since)}` : 'of the past year');

/** How far up its range the close is: 0 at the lowest close, 100 at the highest. */
const placeIn = (v: number, lo: number, hi: number) => (hi > lo ? ((v - lo) / (hi - lo)) * 100 : 50);

/** "13.00 down on 1 Jan 2027" in rupees or points. */
function dayMove(a: Ask): string {
  const { close } = a.s;
  const d = a.snap.last - close[close.length - 2];
  const amount = a.isIndex ? `${num(Math.abs(d))} points` : inr(Math.abs(d));
  return a.snap.stale ? `Last traded on ${a.on}` : Math.abs(d) < 0.005 ? `Unchanged on ${a.on}` : `${d > 0 ? 'Up' : 'Down'} ${amount} on ${a.on}`;
}

// ─── /price and /quote ──────────────────────────────────────────────────────

function priceCard(a: Ask): CardPayload {
  const day = datedIn(a.words, a.snap.date);
  if (day) return historyCard(a);
  const { snap } = a;
  return answer(a, {
    about: 'Latest close',
    headline: closeLine(a),
    sub: `${dayMove(a)}. This is the closing price, not a live one`,
    tone: toneOf(snap.r1d),
    blocks: [
      priceLine(a, 190),
      {
        type: 'kpis',
        items: [
          { label: 'Close before', value: a.price(a.s.close[a.s.close.length - 2]) },
          { label: `Change ${a.span}`, value: pct(a.cut.change), sub: `from ${niceDate(a.cut.from)}` },
          { label: `Highest close ${yearSpan(a)}`, value: a.price(snap.hi), sub: `${size((snap.last / snap.hi - 1) * 100)} ${snap.last < snap.hi ? 'below it' : 'away'}` },
          { label: `Lowest close ${yearSpan(a)}`, value: a.price(snap.lo), sub: `${size((snap.last / snap.lo - 1) * 100)} ${snap.last > snap.lo ? 'above it' : 'away'}` },
        ],
      },
    ],
    summary: `${a.name} closed at ${closeLine(a)} on ${a.on}, and ${moved(a.cut.change ?? 0)} ${a.span}.`,
    next: ['quote', 'chart', 'returns', 'history', 'news'],
  });
}

/** The average price paid in the last session: value traded over shares traded, both as NSE published them. */
function averagePaid(a: Ask): number | null {
  const u = a.ctx.universe?.bySymbol.get(a.sym);
  return u && u.ex !== 'BSE' && !a.snap.stale && u.vol > 0 && u.valCr >= 2 ? (u.valCr * 1e7) / u.vol : null;
}

function quoteCard(a: Ask): CardPayload {
  if (datedIn(a.words, a.snap.date)) return historyCard(a);
  const { snap } = a;
  const place = placeIn(snap.last, snap.lo, snap.hi);
  const busy = busyDay(a);
  const paid = averagePaid(a);
  const splits = actionsIn(a, a.s.dates[cutPeriod('1Y', a.s.dates, a.s.close).start]);
  const items: KpiItem[] = [
    { label: 'Close before', value: a.price(a.s.close[a.s.close.length - 2]), sub: snap.stale ? undefined : `${pct(snap.r1d)} since` },
    ...(busy ? [{ label: 'Value traded', value: crore(busy.value), sub: `${busy.word}: ${busy.quieter} of its last ${busy.of} sessions were quieter` }] : snap.turnoverCr ? [{ label: 'Value traded', value: crore(snap.turnoverCr) }] : []),
    ...(snap.deliveryPct != null ? [{ label: 'Taken for delivery', value: level(snap.deliveryPct), sub: 'of shares traded; the rest were bought and sold the same day' }] : []),
    ...(paid ? [{ label: 'Average price paid that day', value: inr(paid), sub: `the close is ${size((snap.last / paid - 1) * 100)} ${snap.last >= paid ? 'above' : 'below'} it` }] : []),
    { label: 'Yearly volatility', value: level(snap.volAnn), sub: snap.volAnn == null ? 'needs 60 sessions' : 'how widely its returns swing' },
  ];
  return answer(a, {
    about: 'Full quote',
    headline: closeLine(a),
    sub: `${dayMove(a)}. ${place <= 0 || place >= 100 ? `The ${place <= 0 ? 'lowest' : 'highest'} close` : `${place.toFixed(0)}% of the way from the lowest to the highest close`} ${yearSpan(a)}`,
    tone: toneOf(snap.r1d),
    blocks: [
      {
        type: 'viz',
        viz: 'gauge',
        height: 150,
        data: {
          title: `Closes ${yearSpan(a)}`, axis: axisOf(a), unit: unitOf(a), min: r2(snap.lo), max: r2(snap.hi), value: r2(snap.last),
          minLabel: 'Lowest close', maxLabel: 'Highest close', valueLabel: a.on,
          marks: snap.sma200 ? [{ label: '200-day average', value: r2(snap.sma200) }] : [],
        },
        caption: `Where the latest close sits between the lowest and the highest close ${yearSpan(a)}.`,
      },
      { type: 'kpis', items },
      spanTable(a, `Change to ${a.on}`),
      splits.length > 0 && priceLine({ ...a, cut: cutPeriod('1Y', a.s.dates, a.s.close) }, 200),
    ],
    summary: `${a.name} closed at ${closeLine(a)} on ${a.on}, ${place <= 0 || place >= 100 ? `its ${place <= 0 ? 'lowest' : 'highest'} close ${yearSpan(a)}` : `${place.toFixed(0)}% of the way from its lowest close ${yearSpan(a)} (${a.price(snap.lo)}) to its highest (${a.price(snap.hi)})`}. It ${moved(a.cut.change ?? 0)} ${a.span}.${busy ? ` ${busy.line}` : ''}`,
    next: ['ta', 'returns', 'chart', 'news', 'fscore'],
    method: 'Highest and lowest are closing prices: the day\'s own high and low are not held here. Average price paid = value traded ÷ shares traded.',
  });
}

// ─── /history ───────────────────────────────────────────────────────────────

/** The same question cut to a month or a year of the past. Null when no close is held in it. */
export function cutToDates(a: Ask, d: Dated): Ask | null {
  const first = a.s.dates.findIndex((x) => x >= d.from);
  const end = a.s.dates.filter((x) => x <= d.to).length;
  if (first < 0 || end <= first || end < 2) return null;
  const start = Math.max(0, first - 1);
  const s = { ...a.s, dates: a.s.dates.slice(0, end), close: a.s.close.slice(0, end), vol: a.s.vol.slice(0, end), valCr: a.s.valCr.slice(0, end) };
  const late = first === 0 && s.dates[0].slice(0, 7) !== d.from.slice(0, 7) ? `The price history starts on ${niceDate(s.dates[0])}, so this covers only part of ${d.words}.` : '';
  return {
    ...a, s, typed: true, words: '', on: niceDate(s.dates[end - 1]), span: `in ${d.words}`,
    cut: { start, from: s.dates[start], label: d.words, note: late, change: (s.close[end - 1] / s.close[start] - 1) * 100 },
  };
}

/** One row per session, week or month of the period, newest first. */
function closesTable(a: Ask): CardBlock {
  const { dates, close, valCr } = a.s;
  const n = close.length - 1 - a.cut.start;
  const every = n <= 23 ? 'day' : n <= 130 ? 'week' : 'month';
  const week = (d: string) => Math.floor((Date.parse(d) / 86_400_000 + 3) / 7);
  const ends: number[] = [];
  for (let i = close.length - 1; i > a.cut.start; i--) {
    const next = dates[i + 1];
    if (!next || every === 'day' || (every === 'week' ? week(next) !== week(dates[i]) : next.slice(0, 7) !== dates[i].slice(0, 7))) ends.push(i);
  }
  return {
    type: 'table',
    title: every === 'day' ? `All ${plural(ends.length, 'session')}, newest first` : `The last close of each ${every}, newest first`,
    headers: ['Date', 'Close', 'Change', ...(a.isIndex ? [] : [every === 'day' ? 'Value traded' : `Traded in the ${every}`])],
    rows: ends.map((i, k) => {
      const before = ends[k + 1] ?? a.cut.start;
      const change = (close[i] / close[before] - 1) * 100;
      const traded = valCr.slice(before + 1, i + 1).reduce((x, y) => x + y, 0);
      return { cells: [niceDate(dates[i]), a.price(close[i]), pct(change), ...(a.isIndex ? [] : [traded > 0 ? crore(traded) : '—'])], tones: ['', '', toneOf(change), ''] };
    }),
  };
}

/** The close on one day of the past, and what happened since. */
function dayCard(a: Ask, d: Dated): CardPayload {
  const { dates, close, valCr } = a.s;
  const at = dates.filter((x) => x <= d.to).length - 1;
  const b = { ...a, words: '' };
  if (at < 0) {
    return answer(b, {
      about: 'Price on a past day',
      headline: `No price is held for ${d.words}`,
      sub: `The price history here starts on ${niceDate(dates[0])}, at ${a.price(close[0])}`,
      tone: 'warn',
      blocks: [priceLine({ ...b, cut: cutPeriod('MAX', dates, close) })],
      summary: `No price of ${a.sym} is held for ${d.words}: the history starts on ${niceDate(dates[0])}, at ${a.price(close[0])}. It closed at ${a.price(a.snap.last)} on ${a.on}.`,
      next: ['chart', 'returns', 'quote'],
    });
  }
  const traded = dates[at] === d.to;
  const day = niceDate(dates[at]);
  const change = at ? (close[at] / close[at - 1] - 1) * 100 : null;
  const since = (a.snap.last / close[at] - 1) * 100;
  const splits = a.actions.filter((x) => x.exDate > dates[at]);
  const then = splits.reduce((p, x) => p / x.ratio, close[at]);
  const from = Math.max(0, at - 5);
  const to = Math.min(close.length - 1, at + 5);
  const future = d.to > a.snap.date;
  return answer({ ...b, cut: { ...a.cut, note: '' } }, {
    about: `Close on ${d.words}`,
    headline: traded ? `${a.price(close[at])} on ${day}` : future ? `No close for ${d.words} yet` : `No trading on ${d.words}`,
    sub: traded
      ? `${change == null ? '' : `It ${moved(change)} that day`}${at < close.length - 1 ? `, and has ${since >= 0 ? 'risen' : 'fallen'} ${size(since)} since, to ${a.price(a.snap.last)} on ${a.on}` : ''}`.replace(/^, and/, 'It')
      : `The last close ${future ? 'held' : 'before it'} is ${a.price(close[at])}, on ${day}`,
    blocks: [
      priceLine({ ...b, cut: { start: Math.max(0, at - 21), from: dates[Math.max(0, at - 21)], label: '', note: '', change: null } }),
      {
        type: 'table',
        title: 'The sessions around it',
        headers: ['Date', 'Close', 'Change', ...(a.isIndex ? [] : ['Value traded'])],
        rows: Array.from({ length: to - from + 1 }, (_, k) => to - k).map((i) => {
          const c = i ? (close[i] / close[i - 1] - 1) * 100 : null;
          return { cells: [niceDate(dates[i]), a.price(close[i]), pct(c), ...(a.isIndex ? [] : [crore(valCr[i])])], tones: ['', '', toneOf(c), ''], highlight: i === at };
        }),
      },
      splits.length > 0 && { type: 'note', text: `In the shares of that day the close was ${inr(then)}. ${splits.map((x) => actionLine(a, x)).join(' ')}` },
    ],
    summary: traded
      ? `${a.name} closed at ${a.price(close[at])} on ${day}${change == null ? '' : ` (${pct(change)} on the day)`}. It is ${a.price(a.snap.last)} on ${a.on}, ${pct(since)} since.`
      : `${a.name} did not trade on ${d.words}. ${future ? 'The latest close held' : 'The last close before it'} is ${a.price(close[at])}, on ${day}.`,
    next: ['history', 'returns', 'chart'],
  });
}

function historyCard(a: Ask): CardPayload {
  const d = datedIn(a.words, a.snap.date);
  if (d?.kind === 'day') return dayCard(a, d);
  const b = d ? cutToDates(a, d) : a;
  if (!b) {
    return answer({ ...a, words: '' }, {
      about: 'Price history', headline: `No closes are held for ${d!.words}`, sub: `The price history here runs from ${niceDate(a.s.dates[0])} to ${a.on}`, tone: 'warn',
      blocks: [priceLine({ ...a, cut: cutPeriod('MAX', a.s.dates, a.s.close) })],
      summary: `No closes of ${a.sym} are held for ${d!.words}: the history runs from ${niceDate(a.s.dates[0])} to ${a.on}.`,
      next: ['history', 'chart', 'returns'],
    });
  }
  const { close } = b.s;
  const last = close[close.length - 1];
  const days = close.slice(b.cut.start + 1).map((c, i) => (c / close[b.cut.start + i] - 1) * 100);
  const rose = days.filter((x) => x > 0).length;
  const x = extremes(b);
  const traded = b.s.valCr.slice(b.cut.start + 1);
  return answer(b, {
    about: `Closes ${b.span}`,
    headline: `${moved(b.cut.change ?? 0).replace(/^./, (c) => c.toUpperCase())} ${b.span}, to ${b.price(last)}`,
    sub: `From ${b.price(close[b.cut.start])} on ${niceDate(b.cut.from)} to ${b.on}. It rose on ${rose} of ${plural(days.length, 'session')}`,
    tone: toneOf(b.cut.change),
    blocks: [
      priceLine(b),
      {
        type: 'stats',
        items: [
          { label: `Highest close, ${x.hiOn}`, value: b.price(x.hi) },
          { label: `Lowest close, ${x.loOn}`, value: b.price(x.lo) },
          { label: 'Average close', value: b.price(mean(close.slice(b.cut.start + 1))) },
          ...(b.isIndex ? [] : [{ label: 'Traded on a usual day', value: crore(median(traded)) }]),
        ],
      },
      closesTable(b),
    ],
    summary: `${b.name} ${moved(b.cut.change ?? 0)} ${b.span}, from ${b.price(close[b.cut.start])} on ${niceDate(b.cut.from)} to ${b.price(last)} on ${b.on}. Its highest close was ${b.price(x.hi)} (${x.hiOn}) and its lowest ${b.price(x.lo)} (${x.loOn}).`,
    next: ['chart', 'returns', 'quote', 'liquidity'],
    method: 'Closing prices, adjusted for splits and bonuses. The day\'s opens, highs and lows are not held here.',
  });
}

// ─── /chart ─────────────────────────────────────────────────────────────────

/** Value traded under the price line, for the same days: each bar a session, a week or a month. */
function tradedBars(a: Ask): CardBlock | null {
  if (a.isIndex) return null;
  const { dates, valCr } = a.s;
  const n = dates.length - a.cut.start;
  const group = n <= 34 ? (d: string) => d : n <= 140 ? (d: string) => String(Math.floor((Date.parse(d) / 86_400_000 + 3) / 7)) : (d: string) => d.slice(0, 7);
  const bars = new Map<string, { at: number; sum: number; days: number }>();
  for (let i = a.cut.start + (n <= 34 ? 0 : 1); i < dates.length; i++) {
    const k = group(dates[i]);
    const b = bars.get(k) ?? { at: i, sum: 0, days: 0 };
    bars.set(k, { at: i, sum: b.sum + valCr[i], days: b.days + 1 });
  }
  const each = n <= 34 ? 'session' : n <= 140 ? 'week' : 'month';
  return {
    type: 'viz',
    viz: 'combo',
    height: 150,
    data: {
      unit: '₹ Cr', bars: [each === 'session' ? 'Value traded' : `Average value traded a day, by ${each}`], barColors: ['blue'], lines: [], labels: 'none', yLabel: '₹ crore', xLabel: 'Date',
      items: [...bars.values()].map((b) => ({
        label: each === 'month' ? niceDate(dates[b.at]).replace(/^\d+ /, '').replace(/ 20/, ' ’') : niceDate(dates[b.at], false),
        bars: [r2(b.sum / b.days)],
        note: each === 'session' ? '' : `${plural(b.days, 'session')}`,
      })),
    },
    caption: each === 'session' ? 'Value traded on each of the same days.' : `Value traded on an average day of each ${each}, over the same dates.`,
  };
}

function chartCard(a: Ask): CardPayload {
  const d = datedIn(a.words, a.snap.date);
  if (d?.kind === 'day') return dayCard(a, d);
  const b = (d && cutToDates(a, d)) || a;
  const { close } = b.s;
  const last = close[close.length - 1];
  const x = extremes(b);
  return answer(b, {
    about: 'Price chart',
    headline: `${b.price(last)}, ${b.cut.change == null ? '' : `${Math.abs(b.cut.change) < 0.05 ? 'unchanged' : `${b.cut.change > 0 ? 'up' : 'down'} ${size(b.cut.change)}`} ${b.span}`}`,
    sub: `Close on ${b.on}${b.snap.stale || b.s !== a.s ? '' : ` (${pct(b.snap.r1d, b.isIndex ? 2 : 1)} on the day)`}. The line starts at ${b.price(close[b.cut.start])} on ${niceDate(b.cut.from)}`,
    tone: toneOf(b.cut.change),
    blocks: [
      priceLine(b, 235),
      tradedBars(b),
      {
        type: 'stats',
        items: [
          { label: `Highest close, ${x.hiOn}`, value: b.price(x.hi) },
          { label: `Lowest close, ${x.loOn}`, value: b.price(x.lo) },
          { label: 'Below the highest', value: size((last / x.hi - 1) * 100) },
          { label: 'Above the lowest', value: size((last / x.lo - 1) * 100) },
        ],
      },
      { type: 'note', text: `This is a line and not candles because only ${b.isIndex ? 'the close of each day is' : 'the close and the amount traded each day are'} held here, not the open, high and low.` },
    ],
    summary: `${b.name} closed at ${b.price(last)} on ${b.on}, ${pct(b.cut.change)} ${b.span}. Highest close ${b.price(x.hi)} on ${x.hiOn}, lowest ${b.price(x.lo)} on ${x.loOn}.`,
    next: [`/chart ${a.sym} 1m`, `/chart ${a.sym} 6m`, `/chart ${a.sym} 3y`, 'ta', 'history', 'drawdown'],
  });
}

// ─── /ta ────────────────────────────────────────────────────────────────────

function taCard(a: Ask): CardPayload {
  const { snap } = a;
  const { close } = a.s;
  const w = windowOf(a);
  const s20 = smaSeries(close, 20);
  const wide = close.map((_, i) => (i < 19 ? null : 2 * stdev(close.slice(i - 19, i + 1))));
  const upper = close.map((_, i) => (s20[i] == null ? null : s20[i]! + wide[i]!));
  const lower = close.map((_, i) => (s20[i] == null ? null : s20[i]! - wide[i]!));
  const averages: [string, number | null, number][] = [['20-day average', snap.sma20, 20], ['50-day average', snap.sma50, 50], ['200-day average', snap.sma200, 200]];
  const known = averages.filter((x) => x[1] != null);
  const above = known.filter((x) => snap.last >= x[1]!);
  const names = (list: typeof known) => listed(list.map((x) => x[0].replace('-day average', '')));
  const below = known.filter((x) => snap.last < x[1]!);
  const where = !known.length
    ? 'too little history for an average'
    : !below.length ? `above its ${names(above)}-day average${above.length > 1 ? 's' : ''}` : !above.length ? `below its ${names(below)}-day average${below.length > 1 ? 's' : ''}` : `below its ${names(below)}-day, above its ${names(above)}-day average`;
  const tone = !known.length ? '' : !below.length ? 'up' : !above.length ? 'down' : 'warn';
  const last = close.length - 1;
  const inside = close.flatMap((c, i) => (i >= a.cut.start && upper[i] != null ? [c <= upper[i]! && c >= lower[i]!] : []));
  const levels = ([['Highest', snap.hi], ['Upper band', upper[last]], ['20-day', snap.sma20], ['50-day', snap.sma50], ['200-day', snap.sma200], ['Lower band', lower[last]], ['Lowest', snap.lo]] as [string, number | null][])
    .filter((l): l is [string, number] => l[1] != null)
    .sort((x, y) => y[1] - x[1]);
  const busy = busyDay(a);
  const rsi = snap.rsi14;
  const before = rsiSeries(close, 14)[last - 5];
  const vols = rollingVol(close, 30).slice(-252).filter((v): v is number => v != null);
  const marks = actionsIn(a);
  return answer(a, {
    about: 'Price against its averages',
    headline: `${closeLine(a)}, ${where}`,
    sub: `Close on ${a.on}. ${pct(a.cut.change)} ${a.span}${rsi == null ? '' : ` · RSI ${rsi.toFixed(1)}`}`,
    tone,
    blocks: [
      {
        type: 'viz',
        viz: 'overlay',
        height: 245,
        data: {
          t: w.t, price: w.price, name: a.sym, unit: unitOf(a), yLabel: axisOf(a),
          lines: [
            { name: '20-day', color: 'green', v: w.pick(s20) },
            { name: '50-day', color: 'saffron', v: w.pick(smaSeries(close, 50)) },
            { name: '200-day', color: 'violet', v: w.pick(smaSeries(close, 200)) },
          ].filter((l) => l.v.some((v) => v != null)),
          band: { name: 'Bollinger band', upper: w.pick(upper), lower: w.pick(lower) },
        },
        caption: `Close with its averages. The shaded Bollinger band is the 20-day average, two standard deviations either way: ${a.sym} closed inside it on ${((inside.filter(Boolean).length / Math.max(1, inside.length)) * 100).toFixed(0)}% of these days.`,
      },
      marks.length > 0 && priceLine(a, 190),
      {
        type: 'viz',
        viz: 'divbars',
        height: 56 + levels.length * 22,
        data: {
          unit: '%', digits: 1, xLabel: 'Close above (+) or below (−) the level', yLabel: 'Level', legend: ['Close is above it', 'Close is below it'],
          items: levels.map(([label, v]) => ({ label: `${label} ${unitOf(a)}${num(Math.round(v), 0)}`, value: Number(((snap.last / v - 1) * 100).toFixed(1)), note: a.price(v) })),
        },
        caption: `How far the close is from each average, each edge of the band, and its highest and lowest close ${yearSpan(a)}.${known.length < 3 ? ` Its ${shortHistory(snap)}, too few for the ${averages.filter((x) => x[1] == null).map((x) => x[0].replace(' average', '')).join(' and ')} average.` : ''}`,
      },
      {
        type: 'kpis',
        items: [
          { label: 'RSI, 14 days', value: rsi == null ? '—' : rsi.toFixed(1), sub: rsi == null ? 'needs 15 sessions' : `${rsi >= 70 ? 'over 70: has risen fast' : rsi <= 30 ? 'under 30: has fallen fast' : 'between 30 and 70: no extreme'}${before == null ? '' : `, ${before.toFixed(0)} a week before`}` },
          { label: 'Yearly volatility', value: level(snap.volAnn), sub: vols.length > 60 ? `last 30 days ${level(vols[vols.length - 1])}, ${rankWords(shareBelow(vols, vols[vols.length - 1]))}` : undefined },
          ...(busy ? [{ label: 'Value traded', value: crore(busy.value), sub: `${busy.word}: ${busy.quieter} of its last ${busy.of} sessions were quieter` }] : []),
          ...(snap.deliveryPct != null ? [{ label: 'Taken for delivery', value: level(snap.deliveryPct), sub: 'of shares traded' }] : []),
        ],
      },
    ],
    summary: `${a.name} closed at ${closeLine(a)} on ${a.on}, ${where}. 20-day average ${a.price(snap.sma20)}, 50-day ${a.price(snap.sma50)}, 200-day ${a.price(snap.sma200)}. RSI ${rsi == null ? '—' : rsi.toFixed(1)}, yearly volatility ${level(snap.volAnn)}. It ${moved(a.cut.change ?? 0)} ${a.span}.${busy ? ` ${busy.line}` : ''}${marks.length ? ` ${actionLine(a, marks[marks.length - 1])}` : ''}`,
    next: ['mtf', 'rsi', 'macd', 'levels', 'chart', 'fscore'],
    method: 'Averages are of the last 20, 50 and 200 closes. RSI by Wilder\'s method. Volatility is the standard deviation of daily returns over a year × √252.',
  });
}

// ─── /liquidity and /delivtrend ─────────────────────────────────────────────

/** Trading figures belong to shares, so an index has none. */
const notForIndex = (a: Ask, about: string, what: string): CardPayload => answer(a, {
  about,
  headline: `An index has no ${what} of its own`,
  sub: `${a.name} closed at ${a.price(a.snap.last)} on ${a.on}. It is a number worked out from share prices and has no shares of its own. Type a stock, such as /${a.id} SBIN`,
  tone: 'warn',
  blocks: [],
  summary: `${a.name} is an index, so it has no ${what} of its own. It works for a stock, such as /${a.id} SBIN.`,
  next: [`/${a.id} SBIN`, 'chart', 'returns', 'ta'],
});

function liquidityCard(a: Ask): CardPayload {
  if (a.isIndex) return notForIndex(a, 'How much is traded', 'traded value');
  const { dates, valCr, vol } = a.s;
  const busy = busyDay(a)!;
  const start = a.cut.start;
  const w = windowOf(a, 260);
  const usual = median(valCr.slice(start));
  const months = new Map<string, number[]>();
  for (let i = Math.max(0, dates.length - 252); i < dates.length; i++) months.set(dates[i].slice(0, 7), [...(months.get(dates[i].slice(0, 7)) || []), valCr[i]]);
  const groups = [...months].filter(([, v]) => v.length >= 5).slice(-12);
  const q = (v: number[], p: number) => r2([...v].sort((x, y) => x - y)[Math.round((v.length - 1) * p)]);
  const spans = [5, 20, 60, 250].filter((n) => n <= valCr.length);
  const avg = (n: number) => mean(valCr.slice(-n));
  const recent = (avg(20) / usual - 1) * 100;
  return answer(a, {
    about: 'How much is traded',
    headline: `${crore(busy.value)} traded on ${a.on}: ${busy.word.toLowerCase()} for it`,
    sub: `${busy.quieter} of its last ${busy.of} sessions were quieter. A usual day is ${crore(busy.usual)}`,
    tone: busy.word === 'A busy day' ? 'up' : busy.word === 'A quiet day' ? 'warn' : '',
    blocks: [
      {
        type: 'viz',
        viz: 'balance',
        height: 200,
        data: {
          x: 'date', unit: 'num', xLabel: 'Date', yLabel: 'Value traded (₹ crore)',
          series: [{ name: 'Value traded', color: 'blue', points: w.at.map((i) => [dates[i], r2(valCr[i])]) }],
          marker: { value: r2(usual), label: 'Usual' },
        },
        caption: `${w.at.length < dates.length - start ? 'Value traded every few sessions' : 'Value traded each session'} from ${niceDate(a.cut.from)}. The dashed line is the middle value: half the days were busier, half quieter.`,
      },
      {
        type: 'table',
        title: 'An average day',
        headers: ['Last', 'Value a day', 'Shares a day'],
        rows: spans.map((n) => ({ cells: [`${n} sessions`, crore(avg(n)), Math.round(mean(vol.slice(-n))).toLocaleString('en-IN')] })),
      },
      groups.length > 2 && {
        type: 'viz',
        viz: 'boxplot',
        height: 215,
        data: {
          yLabel: '₹ crore a day', xLabel: 'Month', unit: '', digits: 0, box: 'Middle half of days', whisker: 'Busiest and quietest tenth',
          groups: groups.map(([m, v]) => ({ label: niceDate(`${m}-01`).split(' ')[1], lo: q(v, 0.1), q1: q(v, 0.25), med: q(v, 0.5), q3: q(v, 0.75), hi: q(v, 0.9), n: v.length })),
        },
        caption: 'A month to a box, so one wild day does not hide what was usual.',
      },
    ],
    summary: `${a.name}, ${busy.line[0].toLowerCase()}${busy.line.slice(1)} Over the last 20 sessions ${crore(avg(20))} a day changed hands, ${size(recent, 0)} ${recent >= 0 ? 'more' : 'less'} than a usual day ${a.span}.`,
    next: ['delivery', 'quote', 'obv', 'volprofile'],
    method: 'Value traded is the rupee value of all shares that changed hands on NSE that day. "Usual" is the median.',
  });
}

/** Delivery of every NSE share with at least ₹1 crore traded, for the market's spread. */
const delivered = (a: Pick<Ask, 'ctx'>) => (a.ctx.universe?.list || []).filter((u) => u.ex !== 'BSE' && !u.fund && u.delivPct > 0 && u.valCr >= 1);

function delivBins(values: number[]) {
  return Array.from({ length: 10 }, (_, i) => ({ x0: i * 10, x1: i * 10 + 10, count: values.filter((v) => v >= i * 10 && (i === 9 ? v <= 100 : v < i * 10 + 10)).length }));
}

function deliveryTrendCard(a: Ask): CardPayload {
  if (a.isIndex) return notForIndex(a, 'Share of trades taken for delivery', 'delivery figure');
  const all = delivered(a).map((u) => u.delivPct);
  const own = a.snap.deliveryPct;
  const mid = all.length ? median(all) : null;
  const rank = own != null && all.length ? shareBelow(all, own) : null;
  const q = a.ctx.universe?.bySymbol.get(a.sym);
  return answer(a, {
    about: 'Share of trades taken for delivery',
    headline: own == null ? 'No delivery figure is held for it' : `${level(own)} taken for delivery on ${a.on}, one day only`,
    sub: `Delivery of earlier days is not held here, so no trend can be shown${rank == null ? '' : `. It is higher than for ${rank.toFixed(0)}% of NSE stocks that day`}`,
    tone: 'warn',
    blocks: [
      own != null && all.length > 0 && {
        type: 'viz',
        viz: 'histogram',
        height: 195,
        data: { xLabel: 'Shares taken for delivery (%)', yLabel: 'Stocks', xUnit: '%', countLabel: 'stocks', bins: delivBins(all), markers: [{ x: r2(own), label: a.sym, color: 'saffron' }, { x: r2(mid!), label: 'Middle', color: 'blue' }] },
        caption: `${all.length.toLocaleString('en-IN')} NSE stocks with ₹1 crore or more traded on ${niceDate(a.ctx.universe!.asOf)}, by the share of trades that ended in delivery.`,
      },
      own != null && {
        type: 'kpis',
        items: [
          { label: a.sym, value: level(own), sub: 'of shares traded changed owners for more than a day' },
          ...(mid == null ? [] : [{ label: 'The middle NSE stock', value: level(mid), sub: own > mid ? 'so it is above the middle' : 'so it is below the middle' }]),
          ...(q && q.valCr > 0 ? [{ label: 'Taken for delivery, in rupees', value: crore((q.valCr * own) / 100), sub: `of ${crore(q.valCr)} traded` }] : []),
        ],
      },
      { type: 'rows', title: 'What can be shown over time', rows: [{ title: 'Value traded, day by day', sub: 'Whether trading is building up or drying out', action: `/liquidity ${a.sym}` }, { title: 'Volume against price', sub: 'Whether volume came on rising or falling days', action: `/obv ${a.sym}` }] },
    ],
    summary: own == null ? `No delivery figure is held for ${a.sym}.` : `${level(own)} of ${a.sym} shares traded on ${a.on} were taken for delivery, against ${level(mid)} for the middle NSE stock. Only the latest day is held, so there is no trend to show.`,
    next: ['liquidity', 'obv', '/delivleaders', '/delivery'],
  });
}

/** /delivtrend with no stock: the market on the one day held. */
export function deliveryMarketCard(ctx: Ask['ctx']): CardPayload | null {
  const list = delivered({ ctx });
  if (!list.length) return null;
  const all = list.map((u) => u.delivPct);
  const mid = median(all);
  const day = niceDate(ctx.universe!.asOf);
  const big = [...list].sort((x, y) => y.valCr - x.valCr).slice(0, 40).sort((x, y) => y.delivPct - x.delivPct).slice(0, 8);
  return {
    card: {
      kicker: `NSE · Share of trades taken for delivery`,
      accent: 'saffron',
      headline: `${level(mid)} in the middle stock on ${day}, one day only`,
      sub: 'Delivery of earlier days is not held here, so this is a picture of one day and not a trend',
      tone: 'warn',
      blocks: [
        {
          type: 'viz', viz: 'histogram', height: 195,
          data: { xLabel: 'Shares taken for delivery (%)', yLabel: 'Stocks', xUnit: '%', countLabel: 'stocks', bins: delivBins(all), markers: [{ x: r2(mid), label: 'Middle', color: 'blue' }] },
          caption: `All ${all.length.toLocaleString('en-IN')} NSE stocks with ₹1 crore or more traded.`,
        },
        {
          type: 'table', title: 'Highest delivery among the 40 most traded', headers: ['Stock', 'Traded', 'Delivery'],
          rows: big.map((u) => ({ cells: [u.sym, crore(u.valCr), level(u.delivPct)], tones: ['', '', 'blue'], action: `/delivtrend ${u.sym}` })),
        },
      ],
    },
    summary: `On ${day} the middle NSE stock had ${level(mid)} of its traded shares taken for delivery, across ${all.length.toLocaleString('en-IN')} stocks with ₹1 crore or more traded. Only the latest day is held, so there is no trend to show.`,
    sources: ['NSE delivery file'],
    pills: ['/delivleaders', '/delivdist', '/delivtrend SBIN', '/liquidity SBIN'],
    _dataDate: ctx.universe!.asOf,
  };
}

export const PRICE_COMMANDS: Record<string, StockCommand> = {
  price: { what: 'its latest closing price', needs: 2, period: '1M', dated: true, card: priceCard },
  quote: { what: 'its latest price and what stands around it', needs: 2, dated: true, card: quoteCard },
  history: { what: 'its closing prices day by day', needs: 2, period: '1M', dated: true, card: historyCard },
  chart: { what: 'its price as a line', needs: 2, dated: true, card: chartCard },
  ta: { what: 'its price against its averages', card: taCard },
  liquidity: { what: 'how much of it is traded', needs: 60, card: liquidityCard },
  delivtrend: { what: 'how much of its trading is taken for delivery', needs: 2, fixed: 'delivery is held for the last session only', card: deliveryTrendCard },
};
