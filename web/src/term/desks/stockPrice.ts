import type { CardBlock, CardPayload, KpiItem } from '../../types';
import { inr, level, num, pct, r2, toneOf } from '../format';
import { crore, cutPeriod, listed, moved, niceDate, plural, shortHistory } from '../kit';
import { mean, median, rsiSeries, smaSeries, stdev } from '../quantMath';
import { gathered } from './barMath';
import { actionLine, actionsIn, answer, axisOf, busyDay, candleChart, candled, datedIn, dayExtremes, extremes, priceLine, rankWords, size, spanTable, unitOf, windowOf, type Ask, type BarAsk, type Dated, type StockCommand } from './stockShared';
import { rollingVol, shareBelow } from './stockMath';

/** The close and the day's change, or the day it last traded when that is not the latest session. */
// NSE works out an index's change from more decimals than the closes held here have.
const change = (a: Ask) => (a.isIndex ? a.ctx.panel.indices[a.sym]?.chg : null) ?? a.snap.r1d;
const closeLine = (a: Ask) => `${a.price(a.snap.last)} (${a.snap.stale ? `last traded ${a.on}` : pct(change(a), a.isIndex ? 2 : 1)})`;
const yearSpan = (a: Ask) => (a.snap.hi52 == null ? `since ${niceDate(a.snap.since)}` : 'of the past year');

/** How far up its range the close is: 0 at the lowest, 100 at the highest. */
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

/** An index has levels, a share has prices. */
const traded = (a: Ask) => (a.isIndex ? 'level' : 'price');

/** The highest and lowest price of the past year, traded at any time of the day, or of closes alone where no candles are held. */
function yearRange(a: Ask) {
  const b = candled({ ...a, cut: cutPeriod('1Y', a.s.dates, a.s.close) });
  const close = { hi: a.snap.hi, lo: a.snap.lo };
  return b ? { ...dayExtremes(b), what: traded(a), today: b.bars[b.bars.length - 1], close } : { ...close, what: 'close', today: null, close };
}

function quoteCard(a: Ask): CardPayload {
  if (datedIn(a.words, a.snap.date)) return historyCard(a);
  const { snap } = a;
  const { hi, lo, what, today, close } = yearRange(a);
  const before = a.s.close[a.s.close.length - 2];
  const place = placeIn(snap.last, lo, hi);
  const busy = busyDay(a);
  const paid = averagePaid(a);
  const splits = actionsIn(a, a.s.dates[cutPeriod('1Y', a.s.dates, a.s.close).start]);
  const items: KpiItem[] = [
    ...(today ? [
      { label: 'Open', value: a.price(today.open), sub: `${pct((today.open / before - 1) * 100)} from the close before` },
      { label: "Day's high", value: a.price(today.high), sub: `${size((today.high / snap.last - 1) * 100)} above the close` },
      { label: "Day's low", value: a.price(today.low), sub: `${size((today.low / snap.last - 1) * 100)} below the close` },
    ] : []),
    { label: 'Close before', value: a.price(before), sub: snap.stale ? undefined : `${pct(snap.r1d)} since` },
    ...(busy ? [{ label: 'Value traded', value: crore(busy.value), sub: `${busy.word}: ${busy.quieter} of its last ${busy.of} sessions were quieter` }] : snap.turnoverCr ? [{ label: 'Value traded', value: crore(snap.turnoverCr) }] : []),
    ...(snap.deliveryPct != null ? [{ label: 'Taken for delivery', value: level(snap.deliveryPct), sub: 'of shares traded; the rest were bought and sold the same day' }] : []),
    ...(paid ? [{ label: 'Average price paid that day', value: inr(paid), sub: `the close is ${size((snap.last / paid - 1) * 100)} ${snap.last >= paid ? 'above' : 'below'} it` }] : []),
    { label: 'Yearly volatility', value: level(snap.volAnn), sub: snap.volAnn == null ? 'needs 60 sessions' : 'how widely its returns swing' },
  ];
  return answer(a, {
    about: 'Full quote',
    headline: closeLine(a),
    sub: `${dayMove(a)}. ${place <= 0 || place >= 100 ? `The ${place <= 0 ? 'lowest' : 'highest'} ${what}` : `${place.toFixed(0)}% of the way from the lowest to the highest ${what}`} ${yearSpan(a)}`,
    tone: toneOf(snap.r1d),
    blocks: [
      {
        type: 'viz',
        viz: 'gauge',
        height: 150,
        data: {
          title: `${!today ? 'Closes' : a.isIndex ? 'Levels' : 'Prices'} ${yearSpan(a)}`, axis: axisOf(a), unit: unitOf(a), min: r2(lo), max: r2(hi), value: r2(snap.last),
          minLabel: `Lowest ${what}`, maxLabel: `Highest ${what}`, valueLabel: a.on,
          marks: snap.sma200 ? [{ label: '200-day average', value: r2(snap.sma200) }] : [],
        },
        caption: `Where the latest close sits between the lowest and the highest ${what} ${yearSpan(a)}.${today ? ` Its closes alone ran from ${a.price(close.lo)} to ${a.price(close.hi)}.` : ''}`,
      },
      { type: 'kpis', items },
      spanTable(a, `Change to ${a.on}`),
      splits.length > 0 && priceLine({ ...a, cut: cutPeriod('1Y', a.s.dates, a.s.close) }, 200),
    ],
    summary: `${a.name} closed at ${closeLine(a)} on ${a.on}${today ? `, after opening at ${a.price(today.open)} and trading between ${a.price(today.low)} and ${a.price(today.high)}` : ''}. That is ${place <= 0 || place >= 100 ? `its ${place <= 0 ? 'lowest' : 'highest'} ${what} ${yearSpan(a)}` : `${place.toFixed(0)}% of the way from its lowest ${what} ${yearSpan(a)} (${a.price(lo)}) to its highest (${a.price(hi)})`}. It ${moved(a.cut.change ?? 0)} ${a.span}.${busy ? ` ${busy.line}` : ''}`,
    next: ['ta', 'returns', 'chart', 'news', 'fscore'],
    method: `${!today ? 'Highest and lowest are closing prices' : a.isIndex ? 'Highest and lowest are levels reached at any time of the day' : 'Highest and lowest are prices traded at any time of the day, adjusted for splits and bonuses'}.${a.isIndex ? '' : ' Average price paid = value traded ÷ shares traded.'}`,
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
  const bars = a.bars?.filter((b) => b.date <= s.dates[end - 1]) ?? null;
  const late = first === 0 && s.dates[0].slice(0, 7) !== d.from.slice(0, 7) ? `The price history starts on ${niceDate(s.dates[0])}, so this covers only part of ${d.words}.` : '';
  return {
    ...a, s, bars, typed: true, words: '', on: niceDate(s.dates[end - 1]), span: `in ${d.words}`,
    cut: { start, from: s.dates[start], label: d.words, note: late, change: (s.close[end - 1] / s.close[start] - 1) * 100 },
  };
}

/** A row for each session, week or month of the period, so the table stays short enough to read. */
const everyOf = (n: number) => (n <= 23 ? 'day' : n <= 130 ? 'week' : 'month');
/** "Jan ’27" */
const monthOf = (iso: string) => niceDate(iso).replace(/^\d+ /, '').replace(/ 20/, ' ’');

/** The open, high, low and close of each row, newest first. */
function candleTable(a: BarAsk): CardBlock {
  const days = a.bars.slice(a.cut.start + 1);
  const every = everyOf(days.length);
  const rows = every === 'day' ? days : gathered(days, every);
  return {
    type: 'table',
    title: every === 'day' ? `All ${plural(rows.length, 'session')}, newest first` : `Each ${every}, newest first`,
    headers: [every === 'day' ? 'Date' : every === 'week' ? 'Week to' : 'Month', 'Open', 'High', 'Low', 'Close', 'Change'],
    rows: rows.map((b, i) => {
      const change = (b.close / (i ? rows[i - 1].close : a.s.close[a.cut.start]) - 1) * 100;
      return { cells: [every === 'month' ? monthOf(b.date) : niceDate(b.date, false), a.price(b.open), a.price(b.high), a.price(b.low), a.price(b.close), pct(change)], tones: ['', '', '', '', '', toneOf(change)] };
    }).reverse(),
  };
}

/** How much was traded, in how many trades and how much of it was kept, session by session. */
function tradingPanels(a: BarAsk): CardBlock | null {
  const days = a.bars.slice(a.cut.start + 1).map((b, i) => ({ ...b, value: a.s.valCr[a.cut.start + 1 + i] })).filter((_, i, all) => (all.length - 1 - i) % Math.ceil(all.length / 130) === 0);
  if (a.isIndex || days.length < 3) return null;
  const panel = (label: string, v: (b: (typeof days)[number]) => number | null, digits: number, prefix = '', suffix = '') => {
    const held = days.filter((b) => v(b) != null);
    return held.length < 3 ? [] : [{ label, t: held.map((b) => b.date), v: held.map((b) => Number(v(b)!.toFixed(digits))), digits, prefix, suffix }];
  };
  const big = median(days.map((b) => b.trades)) >= 2000;
  return {
    type: 'viz', viz: 'sparkgrid', height: 235,
    data: { cols: 2, yLabel: 'By session', xLabel: 'Date', items: [...panel('Traded, ₹ crore', (b) => b.value, 2), ...panel(big ? 'Trades, thousand' : 'Trades', (b) => b.trades / (big ? 1000 : 1), big ? 1 : 0), ...panel('Rupees in a trade', (b) => (b.value * 1e7) / b.trades, 0, '₹'), ...panel('Taken for delivery', (b) => b.delivery, 1, '', '%')] },
    caption: 'How busy it was over the same days. Each panel has its own scale.',
  };
}

/** The closes of each row, newest first, for an index with no daily highs and lows. */
function closesTable(a: Ask): CardBlock {
  const { dates, close, valCr } = a.s;
  const n = close.length - 1 - a.cut.start;
  const every = everyOf(n);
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
  const bar = (i: number) => a.bars?.find((x) => x.date === dates[i]);
  const its = bar(at);
  return answer({ ...b, cut: { ...a.cut, note: '' } }, {
    about: `Close on ${d.words}`,
    headline: traded ? `${a.price(close[at])} on ${day}` : future ? `No close for ${d.words} yet` : `No trading on ${d.words}`,
    sub: traded
      ? `${change == null ? '' : `It ${moved(change)} that day`}${at < close.length - 1 ? `, and has ${since >= 0 ? 'risen' : 'fallen'} ${size(since)} since, to ${a.price(a.snap.last)} on ${a.on}` : ''}`.replace(/^, and/, 'It')
      : `The last close ${future ? 'held' : 'before it'} is ${a.price(close[at])}, on ${day}`,
    blocks: [
      its ? {
        type: 'kpis',
        items: [
          { label: 'Open', value: a.price(its.open) }, { label: 'High', value: a.price(its.high) }, { label: 'Low', value: a.price(its.low) }, { label: 'Close', value: a.price(its.close) },
          ...(a.isIndex ? [] : [{ label: 'Value traded', value: crore(valCr[at]), sub: `in ${plural(its.trades, 'trade')}` }, ...(its.delivery == null ? [] : [{ label: 'Taken for delivery', value: level(its.delivery) }])]),
        ],
      } : null,
      priceLine({ ...b, cut: { start: Math.max(0, at - 21), from: dates[Math.max(0, at - 21)], label: '', note: '', change: null } }),
      {
        type: 'table',
        title: 'The sessions around it',
        headers: ['Date', ...(its ? ['High', 'Low'] : []), 'Close', 'Change'],
        rows: Array.from({ length: to - from + 1 }, (_, k) => to - k).map((i) => {
          const c = i ? (close[i] / close[i - 1] - 1) * 100 : null;
          return { cells: [niceDate(dates[i]), ...(its ? [a.price(bar(i)?.high), a.price(bar(i)?.low)] : []), a.price(close[i]), pct(c)], tones: ['', ...(its ? ['', ''] : []), '', toneOf(c)], highlight: i === at };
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
  const on = candled(b);
  const x = on ? dayExtremes(on) : extremes(b);
  const what = on ? traded(b) : 'close';
  const values = b.s.valCr.slice(b.cut.start + 1);
  return answer(b, {
    about: on ? `Daily ${traded(b)}s ${b.span}` : `Closes ${b.span}`,
    headline: `${moved(b.cut.change ?? 0).replace(/^./, (c) => c.toUpperCase())} ${b.span}, to ${b.price(last)}`,
    sub: `From ${b.price(close[b.cut.start])} on ${niceDate(b.cut.from)} to ${b.on}. It rose on ${rose} of ${plural(days.length, 'session')}`,
    tone: toneOf(b.cut.change),
    blocks: [
      priceChart(b, 225).block,
      {
        type: 'stats',
        items: [
          { label: `Highest ${what}, ${x.hiOn}`, value: b.price(x.hi) },
          { label: `Lowest ${what}, ${x.loOn}`, value: b.price(x.lo) },
          { label: 'Average close', value: b.price(mean(close.slice(b.cut.start + 1))) },
          ...(b.isIndex ? [] : [{ label: 'Traded on a usual day', value: crore(median(values)) }]),
        ],
      },
      on ? candleTable(on) : closesTable(b),
      on && tradingPanels(on),
    ],
    summary: `${b.name} ${moved(b.cut.change ?? 0)} ${b.span}, from ${b.price(close[b.cut.start])} on ${niceDate(b.cut.from)} to ${b.price(last)} on ${b.on}. Its highest ${what} was ${b.price(x.hi)} (${x.hiOn}) and its lowest ${b.price(x.lo)} (${x.loOn}).`,
    next: ['chart', 'returns', 'quote', 'liquidity'],
    method: `${b.isIndex ? '' : 'Prices are adjusted for splits and bonuses. '}A change is from one close to the next.`,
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

/** Sessions a day's candle each, and a week's candle each, still fit side by side on a phone. */
const DAILY = 66;
const WEEKLY = 330;

/** Candles for a period they fit in, or the closing line for a longer one. What was typed after the stock, "line" or "candles", comes first. */
function priceChart(a: Ask, height: number, typed = ''): { block: CardBlock; candles: boolean } {
  const on = /^line/i.test(typed) ? null : candled(a);
  const days = on ? on.bars.slice(on.cut.start + 1) : [];
  if (days.length < 2 || (days.length > WEEKLY && !typed)) return { block: priceLine(a, height), candles: false };
  const every = days.length <= DAILY ? 'session' : days.length <= WEEKLY ? 'week' : 'month';
  const splits = actionsIn(a).map((x) => ` ${actionLine(a, x)}`).join('');
  const caption = `A candle for each ${every} to ${a.on}: the thin line from its lowest to its highest price, the body from its open to its close. Grey ones closed below their open.${splits}`;
  return { block: candleChart(a, every === 'session' ? days : gathered(days, every), height, caption, every === 'session' ? undefined : every === 'week' ? 'Week to' : 'Month to'), candles: true };
}

function chartCard(asked: Ask): CardPayload {
  const kind = /\b(?:line|candle(?:stick)?s?)\b/i.exec(asked.words)?.[0] ?? '';
  const a = kind ? { ...asked, words: asked.words.replace(kind, '').trim() } : asked;
  const d = datedIn(a.words, a.snap.date);
  if (d?.kind === 'day') return dayCard(a, d);
  const b = (d && cutToDates(a, d)) || a;
  const { close } = b.s;
  const last = close[close.length - 1];
  const on = candled(b);
  const x = on ? dayExtremes(on) : extremes(b);
  const what = on ? traded(b) : 'close';
  const { block, candles } = priceChart(b, 250, kind);
  const none = !candles && /^candle/i.test(kind);
  return answer(b, {
    about: 'Price chart',
    headline: `${b.price(last)}, ${b.cut.change == null ? '' : `${Math.abs(b.cut.change) < 0.05 ? 'unchanged' : `${b.cut.change > 0 ? 'up' : 'down'} ${size(b.cut.change)}`} ${b.span}`}`,
    sub: `Close on ${b.on}${b.snap.stale || b.s !== a.s ? '' : ` (${pct(b.snap.r1d, b.isIndex ? 2 : 1)} on the day)`}. The period starts from ${b.price(close[b.cut.start])} on ${niceDate(b.cut.from)}`,
    tone: toneOf(b.cut.change),
    blocks: [
      block,
      tradedBars(b),
      {
        type: 'stats',
        items: [
          { label: `Highest ${what}, ${x.hiOn}`, value: b.price(x.hi) },
          { label: `Lowest ${what}, ${x.loOn}`, value: b.price(x.lo) },
          { label: 'Below the highest', value: size((last / x.hi - 1) * 100) },
          { label: 'Above the lowest', value: size((last / x.lo - 1) * 100) },
        ],
      },
      none && { type: 'note', text: `There are no candles because ${b.isIndex ? `NSE gives no daily open, high and low for this index${b.bars?.length ? ` before ${niceDate(b.bars[0].date)}` : ''}` : 'the file with its daily opens, highs and lows did not load'}.` },
    ],
    summary: `${b.name} closed at ${b.price(last)} on ${b.on}, ${pct(b.cut.change)} ${b.span}. Highest ${what} ${b.price(x.hi)} on ${x.hiOn}, lowest ${b.price(x.lo)} on ${x.loOn}.`,
    next: [`/chart ${a.sym} 1m`, candles ? `/chart ${a.sym} 1y line` : `/chart ${a.sym} 3m`, `/chart ${a.sym} 3y`, 'ta', 'history', 'drawdown'],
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

export const PRICE_COMMANDS: Record<string, StockCommand> = {
  price: { what: 'its latest closing price', needs: 2, period: '1M', dated: true, card: priceCard },
  quote: { what: 'its latest price and what stands around it', needs: 2, dated: true, bars: 'year', card: quoteCard },
  history: { what: 'its prices day by day', needs: 2, period: '1M', dated: true, bars: 'period', card: historyCard },
  chart: { what: 'its price chart', needs: 2, dated: true, bars: 'period', card: chartCard },
  ta: { what: 'its price against its averages', card: taCard },
};
