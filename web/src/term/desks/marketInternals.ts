/** How many stocks take part in a move, day by day: advance-decline line, new highs, averages, thrusts, traded value and spread. */
import { indexHistory } from '../../core/indexHistory';
import type { CardBlock, CardPayload } from '../../types';
import { inr, level, num, pct, r2, toneOf } from '../format';
import { coreSnaps, cutPeriod, niceDate, readPeriod, withFigures, type Snap } from '../kit';
import { emaSeries, spanReturn, spanStart, type Span } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { AVERAGES, marketHistory, risingShare, rolling, type MarketHistory } from './marketHistory';
import { closeDay, count, crore, groupNoun, middle, noListCard, plural, readScope, stockTable, unknownNote } from './marketShared';

const NIFTY = 'Nifty 50';

interface Window {
  h: MarketHistory;
  /** Position of the first session shown, and of the latest. */
  start: number;
  last: number;
  label: string;
  /** "leading stocks" or "stocks in the Nifty Bank". */
  noun: string;
  members: Set<string> | null;
  notes: CardBlock[];
}

const notForOne = (id: string, sym: string, ctx: RunContext): CardPayload => ({
  card: {
    kicker: `/${id} · ${closeDay(ctx)}`,
    accent: 'blue',
    headline: 'This counts many stocks at once, so it cannot be worked out for one',
    sub: `Type a sector or index instead, such as /${id} bank. For ${sym} itself, open its own page`,
    blocks: [{ type: 'rows', rows: [{ title: `${sym}: trend and levels`, action: `/ta ${sym}` }, { title: `${sym} on the day, and why`, action: `/why ${sym}` }] }],
  },
  summary: `/${id} counts many stocks at once and cannot be worked out for ${sym} alone. Try /ta ${sym}.`,
  sources: ['NSE History'],
  pills: [`/ta ${sym}`, `/${id}`],
  symbols: [sym],
});

/** Reads "1y", "6 months bank" or nothing: the span to draw and the stocks to count. A card when neither can be done. */
async function readWindow(id: string, arg: string, ctx: RunContext): Promise<Window | CardPayload> {
  const period = readPeriod(arg, '1Y');
  const scope = await readScope(period.unknown, ctx);
  if (scope.kind === 'nolist') return noListCard(id, scope.name, ctx);
  if (scope.kind === 'stock') return notForOne(id, scope.name, ctx);
  const h = marketHistory(ctx, scope.name, scope.members);
  const noun = scope.members ? groupNoun(scope.name) : 'leading stocks';
  if (h.stocks < 5) {
    return {
      card: { kicker: `/${id} · ${closeDay(ctx)}`, accent: 'blue', headline: `Too few ${noun} have price history here`, sub: `Only ${h.stocks}; a count like this needs at least 5`, blocks: [{ type: 'rows', rows: [{ title: 'The whole market instead', action: `/${id}` }] }] },
      summary: `Only ${h.stocks} ${noun} have price history here, too few for /${id}.`,
      sources: ['NSE History'],
      pills: [`/${id}`],
    };
  }
  const cut = cutPeriod(period.key, h.dates, h.average);
  return {
    h,
    start: cut.start,
    last: h.dates.length - 1,
    label: cut.label,
    noun,
    members: scope.members,
    notes: [...(cut.note ? [{ type: 'note' as const, text: cut.note }] : []), ...unknownNote(scope, 'all leading stocks were counted', ctx)],
  };
}
const isCard = (w: Window | CardPayload): w is CardPayload => 'card' in w;

/** The first position from `start` on where the series has a value. */
const firstOf = (v: (number | null)[], start: number) => {
  const at = v.findIndex((x, i) => i >= start && x != null);
  return at < 0 ? v.length - 1 : at;
};
const clean = (v: (number | null)[], from: number, digits = 1) => v.slice(from).map((x) => (x == null ? null : Math.round(x * 10 ** digits) / 10 ** digits));

const TODAYS_LIST = "Today's list of stocks is used for every past day.";
const SPANS: [string, Span][] = [['1 week', '1W'], ['1 month', '1M'], ['3 months', '3M'], ['6 months', '6M'], ['1 year', '1Y']];

/** The Nifty 50 on the sessions of a market history; a day it did not publish repeats the last value. */
function niftyOn(h: MarketHistory, ctx: RunContext): number[] {
  const { dates, close } = indexHistory(ctx.panel, NIFTY);
  const at = new Map(dates.map((d, i) => [d, close[i]]));
  let last = close[0];
  return h.dates.map((d) => (last = at.get(d) ?? last));
}
const change = (v: number[], from: number, to: number) => (v[from] > 0 ? (v[to] / v[from] - 1) * 100 : null);

// ─── /adline ────────────────────────────────────────────────────────────────

export async function adlineCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const w = await readWindow('adline', arg, ctx);
  if (isCard(w)) return w;
  const { h, last, noun } = w;
  const day = closeDay(ctx);
  let run = 0;
  const line = h.rose.map((up, t) => (run += up - h.fell[t]));
  const slow = rolling(line, 50);
  const from = firstOf(slow, w.start);
  const nifty = niftyOn(h, ctx);
  const gained = line[last] - line[from];
  const index = change(nifty, from, last)!;
  const typical = change(h.average, from, last)!;
  const shown = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${count(Math.abs(v))}`;
  const verdict = index >= 0 ? (gained >= 0 ? 'Most days had more stocks rising, along with the index' : 'The index rose while more stocks fell than rose') : gained >= 0 ? 'The index fell while more stocks rose than fell' : 'More stocks fell than rose, along with the index';
  const t = h.dates.slice(from);
  const both = h.above[50][last];
  const scale = Math.max(...line.slice(from).map(Math.abs)) >= 1000 ? 1000 : 1;
  return {
    card: {
      kicker: `Advance-decline line · ${day}`,
      accent: gained >= 0 ? 'green' : 'red',
      headline: verdict,
      sub: `Since ${niceDate(h.dates[from])}: Nifty 50 ${pct(index)}, the average of ${h.stocks} ${noun} ${pct(typical)}, rises minus falls ${shown(gained)}`,
      tone: gained >= 0 ? 'up' : 'down',
      blocks: [
        ...w.notes,
        {
          type: 'viz',
          viz: 'areaband',
          height: 205,
          data: { t, a: line.slice(from).map((v) => r2(v / scale)), b: clean(slow, from, 0).map((v) => (v == null ? null : r2(v / scale))), aName: 'Advance-decline line', bName: 'Its 50-day average', unit: scale > 1 ? 'K' : '', digits: scale > 1 ? 1 : 0, upLabel: 'Above its average', downLabel: 'Below', yLabel: `Rises minus falls, added up${scale > 1 ? ' (K: thousand)' : ''}`, xLabel: w.label === '1Y' ? 'Past year' : 'Session' },
          caption: `Each day adds the ${noun} that rose and takes away those that fell. Only its direction matters, not its level.`,
        },
        {
          type: 'viz',
          viz: 'sparkgrid',
          height: 130,
          data: {
            cols: 3,
            yLabel: '',
            xLabel: 'Session',
            items: [
              { label: 'Nifty 50', t, v: nifty.slice(from), digits: 0, change: r2(index) },
              { label: 'Average', t, v: h.average.slice(from).map((v) => r2((v / h.average[from]) * 100)), digits: 1, change: r2(typical) },
              { label: 'Net rises', t, v: line.slice(from), digits: 0, change: gained, changeText: shown(gained) },
            ],
          },
          caption: 'When the three point the same way, the move is broad. Average: every stock equally, from 100. Net rises: rises minus falls, added up.',
        },
        {
          type: 'table',
          title: 'Over each span',
          headers: ['Span', 'Nifty 50', 'Average stock', 'Rises − falls'],
          rows: SPANS.flatMap(([label, span]) => {
            const at = spanStart(h.dates, span);
            if (at == null) return [];
            const net = line[last] - line[at];
            return [{ cells: [label, pct(change(nifty, at, last)), pct(change(h.average, at, last)), shown(net)], tones: ['', toneOf(change(nifty, at, last)), toneOf(change(h.average, at, last)), net >= 0 ? 'up' : 'down'] }];
          }),
        },
        { type: 'note', text: `On ${day}, ${h.rose[last]} rose and ${h.fell[last]} fell${both == null ? '' : `, and ${level(both, 0)} are above their 50-day average`}. The average gives every stock the same weight; the Nifty 50 leans on its largest companies.${Math.sign(typical) !== Math.sign(gained) ? ' The average and the count can point different ways: a few large gains can outweigh many small falls.' : ''} ${TODAYS_LIST}` },
      ],
    },
    summary: `${verdict}: since ${niceDate(h.dates[from])} the Nifty 50 changed ${pct(index)}, the average of ${h.stocks} ${noun} ${pct(typical)}, and rises minus falls add up to ${shown(gained)} (close of ${day}). On the day ${h.rose[last]} rose and ${h.fell[last]} fell.`,
    sources: ['NSE History', 'NSE Indices'],
    pills: ['/breadth', '/participation', '/above200', '/mcclellan'],
  };
}

// ─── /hilo ──────────────────────────────────────────────────────────────────

export async function hiloCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const w = await readWindow('hilo', arg, ctx);
  if (isCard(w)) return w;
  const { h, last, noun } = w;
  const day = closeDay(ctx);
  const highs = rolling(h.highs, 10);
  const lows = rolling(h.lows, 10);
  const index = rolling(h.highs.map((v, t) => (v == null ? null : v + h.lows[t]! ? (v / (v + h.lows[t]!)) * 100 : 50)), 10);
  const from = firstOf(index, w.start);
  const now = index[last];
  const t = h.dates.slice(from);
  const at = (edge: 'distHi52' | 'distLo52') =>
    coreSnaps(ctx)
      .filter((s) => !s.stale && s[edge] === 0 && (!w.members || w.members.has(s.sym)))
      .sort((a, b) => (b.turnoverCr ?? 0) - (a.turnoverCr ?? 0));
  const up = at('distHi52');
  const down = at('distLo52');
  const list = (title: string, rows: Snap[], tone: string) =>
    rows.length ? [stockTable(title, ['Stock', 'Close', 'On the day', '1 year'], rows.slice(0, 6).map((s) => ({ cells: [s.sym, inr(s.last), pct(s.r1d, 2), pct(s.r1y)], tones: ['', '', toneOf(s.r1d), tone] })), ctx)] : [];
  const word = now == null ? '' : now >= 70 ? 'highs clearly lead' : now <= 30 ? 'lows clearly lead' : 'neither side clearly leads';
  const headline = h.highs[last] || h.lows[last] ? `${h.highs[last] ?? 0} at a new 52-week high, ${h.lows[last] ?? 0} at a new low` : `None of ${h.stocks} ${noun} closed at a new 52-week high or low`;
  return {
    card: {
      kicker: `New highs and lows · ${day}`,
      accent: (h.highs[last] ?? 0) >= (h.lows[last] ?? 0) ? 'green' : 'red',
      headline,
      sub: `Of ${h.stocks} ${noun} at the close of ${day}. The High-Low Index is ${now == null ? '—' : num(now, 0)} of 100: ${word}`,
      blocks: [
        ...w.notes,
        {
          type: 'viz',
          viz: 'areaband',
          height: 200,
          data: { t, a: clean(highs, from), b: clean(lows, from), aName: 'New highs a day', bName: 'New lows a day', aColor: 'green', bColor: 'red', unit: '', digits: 0, min: 0, upLabel: 'More highs', downLabel: 'More lows', yLabel: 'Stocks, 10-day average', xLabel: 'Session' },
          caption: `New 52-week closing highs and lows a day among ${noun}, averaged over ten sessions, since ${niceDate(h.dates[from])}.`,
        },
        {
          type: 'viz',
          viz: 'oscillator',
          height: 170,
          data: { t, line: clean(index, from), name: 'High-Low Index', color: 'blue', min: 0, max: 100, digits: 0, yLabel: 'Highs, % of both', xLabel: 'Session', thresholds: [{ value: 70, label: '70' }, { value: 30, label: '30' }] },
          caption: 'New highs as a share of new highs and lows together, averaged over ten sessions. Above 70 highs lead, below 30 lows lead.',
        },
        ...list(`At a new high: ${up.length > 6 ? `6 of ${up.length}, most traded first` : 'all'}`, up, 'up'),
        ...list(`At a new low: ${down.length > 6 ? `6 of ${down.length}, most traded first` : 'all'}`, down, 'down'),
        { type: 'note', text: `Highs and lows are of closing prices. /highs counts the whole of NSE for the latest day; this card needs the day-by-day record, which covers the leading stocks. ${TODAYS_LIST}` },
      ],
    },
    summary: `${headline}${h.highs[last] || h.lows[last] ? ` among ${h.stocks} ${noun}` : ''} at the close of ${day}. High-Low Index (10-day): ${now == null ? '—' : num(now, 0)} of 100, so ${word}.${up.length ? ` Highs: ${up.slice(0, 4).map((s) => s.sym).join(', ')}.` : ''}${down.length ? ` Lows: ${down.slice(0, 4).map((s) => s.sym).join(', ')}.` : ''}`,
    sources: ['NSE History'],
    pills: ['/highs', '/newhighs', '/nearlows', '/above200'],
  };
}

// ─── /above200 ──────────────────────────────────────────────────────────────

export async function above200Card(arg: string, ctx: RunContext): Promise<CardPayload> {
  const w = await readWindow('above200', arg, ctx);
  if (isCard(w)) return w;
  const { h, last, noun } = w;
  const day = closeDay(ctx);
  const from = Math.max(firstOf(h.above[200], w.start), firstOf(h.above[50], w.start));
  const slow = h.above[200][last] ?? 0;
  const fast = h.above[50][last] ?? 0;
  const held = withFigures(coreSnaps(ctx), 'sma200').filter((s) => !s.stale && (!w.members || w.members.has(s.sym)));
  const far = held.map((s) => ({ s, v: (s.last / s.sma200 - 1) * 100 })).sort((a, b) => b.v - a.v);
  const bins = Array.from({ length: 16 }, (_, i) => ({ x0: -40 + i * 5, x1: -35 + i * 5, count: 0 }));
  for (const { v } of far) bins[Math.max(0, Math.min(15, Math.floor((v + 40) / 5)))].count++;
  const past = h.above[200].slice(Math.max(0, last - 251), last + 1).flatMap((v) => v ?? []);
  const typical = middle(far.map((x) => x.v));
  const row = ({ s, v }: (typeof far)[number]) => ({ cells: [s.sym, inr(s.last), inr(s.sma200), pct(v)], tones: ['', '', '', v >= 0 ? 'up' : 'down'] });
  const headline = `${level(slow, 0)} of ${noun} are above their 200-day average`;
  return {
    card: {
      kicker: `Stocks above their averages · ${day}`,
      accent: slow >= 50 ? 'green' : 'red',
      headline,
      sub: `${far.filter((x) => x.v > 0).length} of ${far.length} at the close of ${day}, and ${level(fast, 0)} are above the 50-day. Past year: between ${level(Math.min(...past), 0)} and ${level(Math.max(...past), 0)} above the 200-day`,
      blocks: [
        ...w.notes,
        {
          type: 'viz',
          viz: 'areaband',
          height: 200,
          data: { t: h.dates.slice(from), a: clean(h.above[50], from), b: clean(h.above[200], from), aName: 'Above 50-day', bName: 'Above 200-day', unit: '%', digits: 0, min: 0, max: 100, thresholds: [{ value: 50, label: 'Half' }], upLabel: 'Short trend ahead', downLabel: 'Short trend behind', yLabel: '% of stocks', xLabel: 'Session' },
          caption: `Since ${niceDate(h.dates[from])}. When the 50-day share moves ahead of the 200-day share, recent weeks are better than the long trend.`,
        },
        {
          type: 'viz',
          viz: 'thermo',
          height: 150,
          data: {
            max: 100,
            unit: '%',
            mid: 50,
            valueLabel: 'Now',
            markLabel: 'A month ago',
            cols: 4,
            items: AVERAGES.map((k) => ({ label: `${k}-day`, name: `Above the ${k}-day average`, value: Math.round(h.above[k][last] ?? 0), mark: h.above[k][last - 21] == null ? undefined : Math.round(h.above[k][last - 21]!), tone: (h.above[k][last] ?? 0) >= 50 ? 'up' : 'down' })),
          },
          caption: 'Share of stocks above each average now; the tick is a month ago.',
        },
        {
          type: 'viz',
          viz: 'histogram',
          height: 180,
          data: { xLabel: 'Distance from the 200-day average', yLabel: 'Stocks', xUnit: '%', countLabel: 'stocks', bins, markers: [{ x: 0, label: 'Average', color: 'muted' }, ...(typical == null ? [] : [{ x: r2(typical), label: `Middle ${pct(typical)}`, color: 'saffron' }])] },
          caption: `How far each of ${far.length} ${noun} is from its 200-day average. The end bars hold everything beyond them.`,
        },
        stockTable('Furthest above and furthest below', ['Stock', 'Close', '200-day', 'Distance'], [...far.slice(0, 5), ...far.slice(-5)].map(row), ctx),
        { type: 'note', text: `A 200-day average is the mean of the last 200 closes, a common yardstick for the long trend. ${TODAYS_LIST}` },
      ],
    },
    summary: `${headline} (${far.filter((x) => x.v > 0).length} of ${far.length}) and ${level(fast, 0)} above their 50-day, at the close of ${day}. Furthest above: ${far.slice(0, 3).map((x) => `${x.s.sym} (${pct(x.v)})`).join(', ')}; furthest below: ${far.slice(-3).reverse().map((x) => `${x.s.sym} (${pct(x.v)})`).join(', ')}.`,
    sources: ['NSE History'],
    pills: ['/regime', '/breadthmap', '/minervini', '/hilo'],
  };
}

// ─── /thrust ────────────────────────────────────────────────────────────────

/** Sessions where the line got from under 40% to over 61.5% within ten sessions. */
export function thrustDays(line: (number | null)[]): number[] {
  return line.flatMap((v, t) => (v != null && v > 61.5 && (line[t - 1] ?? 100) <= 61.5 && line.slice(Math.max(0, t - 10), t).some((x) => x != null && x < 40) ? [t] : []));
}

export async function thrustCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const w = await readWindow('thrust', arg, ctx);
  if (isCard(w)) return w;
  const { h, last, noun } = w;
  const day = closeDay(ctx);
  const share = risingShare(h);
  const begun = firstOf(share, 1);
  const line: (number | null)[] = [...new Array<null>(begun).fill(null), ...emaSeries(share.slice(begun).map((v) => v ?? 50), 10)].map((v, i) => (i < begun + 10 ? null : v));
  const from = firstOf(line, w.start);
  const now = line[last]!;
  const signals = thrustDays(line);
  const latest = signals[signals.length - 1];
  const recentLow = line.slice(last - 9, last + 1).some((v) => v != null && v < 40);
  const fresh = latest != null && last - latest < 10;
  const state = fresh ? 'Thrust' : recentLow ? 'Possible start of a thrust' : 'No thrust';
  const today = share[last];
  const all = share.slice(begun).flatMap((v) => v ?? []);
  const bins = Array.from({ length: 20 }, (_, i) => ({ x0: i * 5, x1: i * 5 + 5, count: all.filter((v) => v >= i * 5 && (v < i * 5 + 5 || (i === 19 && v === 100))).length }));
  const nifty = niftyOn(h, ctx);
  const headline = `${state}: the ten-day share of rising stocks is ${level(now)}`;
  return {
    card: {
      kicker: `Breadth thrust · ${day}`,
      accent: fresh ? 'green' : recentLow ? 'saffron' : 'blue',
      headline,
      sub: `A thrust is this line going from under 40% to over 61.5% within ten sessions. ${latest == null ? `None since ${niceDate(h.dates[begun + 10])}` : `The last one was on ${niceDate(h.dates[latest])}`}`,
      blocks: [
        ...w.notes,
        {
          type: 'verdict',
          title: state,
          badge: level(now),
          tone: fresh ? 'up' : recentLow ? 'warn' : 'blue',
          summary: fresh ? `The line crossed 61.5% on ${niceDate(h.dates[latest])}, within ten sessions of being under 40%.` : recentLow ? 'The line was under 40% within the last ten sessions. It would need to pass 61.5% before ten are up.' : 'The line has not been under 40% in the last ten sessions, so a thrust cannot complete now.',
          items: [
            { label: 'Rose on the day', detail: `${h.rose[last]} of ${h.rose[last] + h.fell[last]} (${level(today, 0)})`, tone: (today ?? 50) >= 50 ? 'up' : 'down' },
            { label: 'Thrusts in the record', detail: plural(signals.length, 'time') },
          ],
        },
        {
          type: 'viz',
          viz: 'oscillator',
          height: 200,
          data: { t: h.dates.slice(from), line: clean(line, from), name: 'Rising share, ten-day average', color: 'blue', min: 20, max: 80, digits: 0, suffix: '%', yLabel: '% of stocks that rose', xLabel: 'Session', zones: [{ from: 20, to: 40, color: 'red', label: 'Under 40%' }, { from: 61.5, to: 80, color: 'green', label: 'Over 61.5%' }], thresholds: [{ value: 50, label: 'Half' }] },
          caption: `Ten-day average of the share of ${noun} that rose, with recent days counting more, since ${niceDate(h.dates[from])}.`,
        },
        {
          type: 'viz',
          viz: 'histogram',
          height: 170,
          data: { xLabel: 'Share of stocks that rose in a day', yLabel: 'Sessions', xUnit: '%', countLabel: 'sessions', bins, markers: today == null ? [] : [{ x: Math.round(today), label: `${day}: ${level(today, 0)}`, color: 'saffron' }] },
          caption: `All ${count(all.length)} sessions since ${niceDate(h.dates[begun])}. ${level((all.filter((v) => v > (today ?? 0)).length / all.length) * 100, 0)} of them had a larger share rising than the latest one.`,
        },
        ...(signals.length
          ? [
              {
                type: 'table' as const,
                title: 'Every thrust in the record, and the Nifty 50 after it',
                headers: ['Date', 'One month on', 'Three months on'],
                rows: [...signals].reverse().slice(0, 8).map((t) => ({ cells: [niceDate(h.dates[t]), ...[21, 63].map((n) => (t + n <= last ? pct(change(nifty, t, t + n)) : 'Not yet'))] })),
              },
            ]
          : []),
        { type: 'note', text: 'The idea is that a sudden swing from few to many rising stocks is rare. It comes from Martin Zweig in the United States; with a few cases here it proves little.' },
      ],
    },
    summary: `${headline} at the close of ${day}. ${latest == null ? 'There is no thrust in the record held' : `The last thrust was on ${niceDate(h.dates[latest])}`}. On the day ${h.rose[last]} of ${h.rose[last] + h.fell[last]} moving ${noun} rose.`,
    sources: ['NSE History', 'NSE Indices'],
    pills: ['/mcclellan', '/adline', '/breadth', '/above200'],
  };
}

// ─── /mcclellan ─────────────────────────────────────────────────────────────

/** Oscillator and running total from the daily balance of rises and falls, per 1,000 moving stocks. */
export function mcclellan(h: MarketHistory): { osc: number[]; total: number[] } {
  const net = h.rose.map((up, t) => (up + h.fell[t] ? ((up - h.fell[t]) / (up + h.fell[t])) * 1000 : 0)).slice(1);
  const fast = emaSeries(net, 19);
  const slow = emaSeries(net, 39);
  let run = 0;
  const osc = [0, ...fast.map((v, i) => v - slow[i])];
  return { osc, total: osc.map((v) => (run += v)) };
}

export async function mcclellanCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const w = await readWindow('mcclellan', arg, ctx);
  if (isCard(w)) return w;
  const { h, last, noun } = w;
  const day = closeDay(ctx);
  const { osc, total } = mcclellan(h);
  const from = Math.max(w.start, 60);
  const now = osc[last];
  const before = osc[last - 5];
  const slow = rolling(total, 20);
  const own = osc.slice(60).sort((a, b) => a - b);
  const lo = own[Math.floor(own.length * 0.1)];
  const hi = own[Math.floor(own.length * 0.9)];
  const shown = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${count(Math.round(Math.abs(v)))}`;
  const state = now >= 0 ? (now >= before ? 'Rising stocks are gaining ground' : 'Rising stocks still lead, but less than a week ago') : now >= before ? 'Falling stocks still lead, but less than a week ago' : 'Falling stocks are gaining ground';
  const edge = Math.ceil(Math.max(...osc.slice(from).map(Math.abs)) / 50) * 50;
  const t = h.dates.slice(from);
  return {
    card: {
      kicker: `McClellan Oscillator · ${day}`,
      accent: now >= 0 ? 'green' : 'red',
      headline: `${state}: oscillator ${shown(now)}`,
      sub: `Close of ${day}, against ${shown(before)} a week ago. On eight days in ten it lies between ${shown(lo)} and ${shown(hi)}`,
      tone: now >= 0 ? 'up' : 'down',
      blocks: [
        ...w.notes,
        {
          type: 'verdict',
          title: state,
          badge: shown(now),
          tone: now >= 0 ? 'up' : 'down',
          summary: `The running total (Summation Index) is ${slow[last] != null && total[last] >= slow[last]! ? 'above' : 'below'} its 20-day average, so over the past month ${slow[last] != null && total[last] >= slow[last]! ? 'rises' : 'falls'} have had the upper hand.`,
          items: [
            { label: 'Oscillator', detail: `${shown(now)}, a week ago ${shown(before)}` },
            { label: 'Running total', detail: `${shown(total[last])}, a week ago ${shown(total[last - 5])}` },
          ],
        },
        {
          type: 'viz',
          viz: 'oscillator',
          height: 200,
          data: { t, line: osc.slice(from).map(Math.round), name: 'Oscillator', color: 'blue', min: -edge, max: edge, digits: 0, yLabel: 'Per 1,000 stocks', xLabel: 'Session', thresholds: [{ value: 0, label: 'Even' }, { value: Math.round(hi), label: 'Unusually high' }, { value: Math.round(lo), label: 'Unusually low' }] },
          caption: `Above zero, rises have been gaining on falls lately. One day in ten lies beyond each dashed line in the record of ${noun}.`,
        },
        {
          type: 'viz',
          viz: 'areaband',
          height: 190,
          data: { t, a: total.slice(from).map(Math.round), b: clean(slow, from, 0), aName: 'Running total', bName: 'Its 20-day average', unit: '', digits: 0, upLabel: 'Above its average', downLabel: 'Below', yLabel: 'Oscillator, added up', xLabel: 'Session' },
          caption: 'The oscillator added up day after day, called the Summation Index. Read its direction; its level depends on where the record starts.',
        },
        { type: 'note', text: 'Worked out from rises minus falls per 1,000 moving stocks: its 19-day exponential average less its 39-day one. Short and sharp moves show here before they show in the share of stocks above an average.' },
      ],
    },
    summary: `${state} at the close of ${day}: McClellan Oscillator ${shown(now)} against ${shown(before)} a week ago, from ${h.stocks} ${noun}. The running total is ${slow[last] != null && total[last] >= slow[last]! ? 'above' : 'below'} its 20-day average. On the day ${h.rose[last]} rose and ${h.fell[last]} fell.`,
    sources: ['NSE History'],
    pills: ['/adline', '/thrust', '/breadth', '/mood'],
  };
}

// ─── /updownvol ─────────────────────────────────────────────────────────────

export async function updownvolCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const w = await readWindow('updownvol', arg, ctx);
  if (isCard(w)) return w;
  const { h, last, noun } = w;
  const day = closeDay(ctx);
  const share = h.roseCr.map((up, t) => (up + h.fellCr[t] ? (up / (up + h.fellCr[t])) * 100 : null));
  const slow = rolling(share, 10);
  const from = firstOf(slow, w.start);
  const now = share[last]!;
  const nifty = niftyOn(h, ctx);
  const onDay = (t: number) => change(nifty, t - 1, t);
  const lopsided = share.flatMap((v, t) => (t >= from && v != null && (v >= 90 || v <= 10) ? [t] : [])).reverse();
  const headline = `${level(now, 0)} of the money traded was in rising stocks`;
  return {
    card: {
      kicker: `Money in rising and falling stocks · ${day}`,
      accent: now >= 50 ? 'green' : 'red',
      headline,
      sub: `${crore(Math.round(h.roseCr[last]))} in those that rose against ${crore(Math.round(h.fellCr[last]))} in those that fell, among ${h.stocks} ${noun} on ${day}. Ten-day average ${level(slow[last], 0)}`,
      tone: now >= 50 ? 'up' : 'down',
      blocks: [
        ...w.notes,
        {
          type: 'viz',
          viz: 'oscillator',
          height: 200,
          data: { t: h.dates.slice(from), line: clean(slow, from), name: 'Share in rising stocks', color: 'blue', min: 20, max: 80, digits: 0, suffix: '%', yLabel: '% of money traded', xLabel: 'Session', thresholds: [{ value: 50, label: 'Even' }] },
          caption: `Share of the day's traded value that was in stocks that rose, averaged over ten sessions, since ${niceDate(h.dates[from])}.`,
        },
        {
          type: 'viz',
          viz: 'netbars',
          height: 180,
          data: { unit: '₹ thousand Cr', yLabel: 'Rising minus falling, ₹ thousand Cr', xLabel: 'Session', items: Array.from({ length: 10 }, (_, i) => last - 9 + i).map((t) => ({ label: niceDate(h.dates[t]).replace(/ \d{4}$/, ''), value: Math.round((h.roseCr[t] - h.fellCr[t]) / 100) / 10, note: `${level(share[t], 0)} in rising stocks` })) },
          caption: 'Money traded in rising stocks minus that in falling ones, last ten sessions.',
        },
        {
          type: 'table',
          title: 'Last five sessions',
          headers: ['Day', 'In rising', 'In falling', 'Nifty 50'],
          rows: Array.from({ length: 5 }, (_, i) => last - i).map((t) => ({ cells: [niceDate(h.dates[t]).replace(/ \d{4}$/, ''), crore(Math.round(h.roseCr[t])), crore(Math.round(h.fellCr[t])), pct(onDay(t), 2)], tones: ['', '', '', toneOf(onDay(t))] })),
        },
        ...(lopsided.length
          ? [{ type: 'table' as const, title: `One-sided days: 90% or more on one side (${lopsided.length})`, headers: ['Day', 'In rising', 'Nifty 50'], rows: lopsided.slice(0, 6).map((t) => ({ cells: [niceDate(h.dates[t]), level(share[t], 0), pct(onDay(t), 2)], tones: ['', share[t]! > 50 ? 'up' : 'down', toneOf(onDay(t))] })) }]
          : [{ type: 'note' as const, text: `No day since ${niceDate(h.dates[from])} had 90% or more of the money on one side.` }]),
        { type: 'note', text: "A stock's whole traded value counts as rising or falling by its close, so this says where the trading was, not whether buyers or sellers won." },
      ],
    },
    summary: `${headline} on ${day}: ${crore(Math.round(h.roseCr[last]))} against ${crore(Math.round(h.fellCr[last]))} in falling ones, among ${h.stocks} ${noun}. Ten-day average ${level(slow[last], 0)}. On the day ${h.rose[last]} rose and ${h.fell[last]} fell.`,
    sources: ['NSE History', 'NSE Indices'],
    pills: ['/breadth', '/turnovertop', '/thrust', '/fiidii'],
  };
}

// ─── /dispersion ────────────────────────────────────────────────────────────

const STEP = 2.5;
const EDGE = 30;
const quantile = (sorted: number[], q: number) => sorted[Math.round(q * (sorted.length - 1))];
function ridge(label: string, values: number[], note = '') {
  const sorted = [...values].sort((a, b) => a - b);
  const counts = new Array<number>((2 * EDGE) / STEP).fill(0);
  for (const v of values) counts[Math.max(0, Math.min(counts.length - 1, Math.floor((v + EDGE) / STEP)))]++;
  return { label, counts, median: r2(middle(sorted)!), p10: r2(quantile(sorted, 0.1)), p90: r2(quantile(sorted, 0.9)), note, rising: (values.filter((v) => v > 0).length / values.length) * 100 };
}

export async function dispersionCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const w = await readWindow('dispersion', arg, ctx);
  if (isCard(w)) return w;
  const { h, last, noun } = w;
  const day = closeDay(ctx);
  const ends = h.dates.flatMap((d, t) => (t === last || h.dates[t + 1].slice(0, 7) !== d.slice(0, 7) ? [t] : []));
  const monthName = (t: number) => niceDate(h.dates[t]).replace(/^\d+ /, '');
  const closes = [...h.closes.values()].map((v) => {
    let held: number | null = null;
    return v.map((c) => (held = c ?? held));
  });
  const months = ends.slice(1).flatMap((t, i) => {
    const start = ends[i];
    if (t - start < 5) return []; // a month that has barely begun has no spread worth showing
    const moves = closes.flatMap((c) => (c[start] && c[t] ? [(c[t]! / c[start]! - 1) * 100] : []));
    return moves.length < 5 ? [] : [{ t, n: moves.length, ...ridge(monthName(t), moves) }];
  });
  const year = months.slice(-12);
  const now = year[year.length - 1];
  const slow = rolling(h.spread.map((v, t) => (t ? v : null)), 21);
  const from = firstOf(slow, w.start);
  const past = slow.slice(Math.max(0, last - 251)).flatMap((v) => v ?? []);
  const width = (m: { p10: number; p90: number }) => m.p90 - m.p10;
  const wider = year.slice(0, -1).filter((m) => width(m) > width(now)).length;
  const headline = `In ${now.label}, eight stocks in ten changed between ${pct(now.p10)} and ${pct(now.p90)}`;
  return {
    card: {
      kicker: `How far apart stocks moved · ${day}`,
      accent: 'blue',
      headline,
      sub: `${now.n} ${noun}; the middle one changed ${pct(now.median)}. ${wider === 0 ? `The widest spread of the last ${year.length} months` : wider === year.length - 1 ? `The narrowest spread of the last ${year.length} months` : `${wider} of the ${year.length - 1} months before had a wider spread`}`,
      blocks: [
        ...w.notes,
        {
          type: 'viz',
          viz: 'ridgeline',
          height: 60 + year.length * 24,
          data: { xLabel: 'Change in the month', yLabel: 'Month', unit: '%', lo: -EDGE, step: STEP, edge: true, countLabel: 'stocks', zero: { value: 0, label: 'No change' }, rows: year.map(({ label, counts, median, p10, p90 }) => ({ label: label.replace(/ 20/, " '"), counts, median, p10, p90 })) },
          caption: `Each row is one month: where the ${noun} ended up. A wide, flat shape means the choice of stock mattered; a narrow one means most moved together.`,
        },
        {
          type: 'viz',
          viz: 'oscillator',
          height: 170,
          data: { t: h.dates.slice(from), line: clean(slow, from, 2), name: 'Daily spread', color: 'violet', min: Math.floor(Math.min(...clean(slow, from, 2).map((v) => v ?? 9))), max: Math.ceil(Math.max(...clean(slow, from, 2).map((v) => v ?? 0))), digits: 1, suffix: '%', yLabel: 'Spread in a day', xLabel: 'Session', thresholds: [{ value: r2(middle(past)!), label: 'Middle of the year' }] },
          caption: `How far stocks typically were from the average on one day (standard deviation), averaged over 21 sessions. Now ${num(slow[last])} points.`,
        },
        {
          type: 'table',
          title: 'The last six months',
          headers: ['Month', 'Low tenth', 'Middle', 'Top tenth', 'Rose'],
          rows: [...year].reverse().slice(0, 6).map((m) => ({ cells: [m.label.replace(' 20', " '"), `under ${pct(m.p10)}`, pct(m.median), `over ${pct(m.p90)}`, level(m.rising, 0)], tones: ['', 'down', toneOf(m.median), 'up', m.rising >= 50 ? 'up' : 'down'] })),
        },
        ...(now.t === last ? [] : [{ type: 'note' as const, text: `${monthName(last)} has had too few sessions to show yet.` }]),
      ],
    },
    summary: `${headline}; the middle of ${now.n} ${noun} changed ${pct(now.median)} and ${level(now.rising, 0)} rose. Daily spread, averaged over 21 sessions to ${day}: ${num(slow[last])} points.`,
    sources: ['NSE History'],
    pills: ['/participation', '/volrank', '/highbeta', '/breadth'],
  };
}

// ─── /participation ─────────────────────────────────────────────────────────

export async function participationCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const w = await readWindow('participation', arg, ctx);
  if (isCard(w)) return w;
  const { h, noun } = w;
  const day = closeDay(ctx);
  const nifty = indexHistory(ctx.panel, NIFTY);
  const snaps = coreSnaps(ctx).filter((s) => !s.stale && (!w.members || w.members.has(s.sym)));
  const keys = { '1W': 'r1w', '1M': 'r1m', '3M': 'r3m', '6M': 'r6m', '1Y': 'r1y' } as const;
  const spans = SPANS.flatMap(([label, span]) => {
    const index = spanReturn(nifty.dates, nifty.close, span);
    const moves = snaps.flatMap((s) => s[keys[span as keyof typeof keys]] ?? []);
    if (index == null || moves.length < 5) return [];
    const beat = moves.filter((v) => v > index).length;
    return [{ label, index, moves, beat, share: (beat / moves.length) * 100, typical: middle(moves)! }];
  });
  const q = spans.find((s) => s.label === '3 months') || spans[0];
  const level50 = niftyOn(h, ctx);
  const closes = [...h.closes.values()];
  const line = h.dates.map((_, t) => {
    if (t < 63) return null;
    const index = level50[t] / level50[t - 63] - 1;
    let all = 0;
    let beat = 0;
    for (const c of closes) {
      if (c[t] == null || c[t - 63] == null) continue;
      all++;
      if (c[t]! / c[t - 63]! - 1 > index) beat++;
    }
    return all ? (beat / all) * 100 : null;
  });
  const from = firstOf(line, w.start);
  const headline = `${level(q.share, 0)} of ${noun} beat the Nifty 50 over ${q.label}`;
  return {
    card: {
      kicker: `Stocks beating the Nifty 50 · ${day}`,
      accent: q.share >= 50 ? 'green' : 'saffron',
      headline,
      sub: `${q.beat} of ${q.moves.length} at the close of ${day}. The index changed ${pct(q.index)}, the middle stock ${pct(q.typical)}`,
      blocks: [
        ...w.notes,
        {
          type: 'viz',
          viz: 'thermo',
          height: 155,
          data: { max: 100, unit: '%', mid: 50, valueLabel: 'Beat the index', cols: 5, items: spans.map((s) => ({ label: s.label.replace(' months', ' mo').replace(' month', ' mo'), name: `Over ${s.label}`, value: Math.round(s.share), tone: s.share >= 50 ? 'up' : 'warn', note: `${s.beat} of ${s.moves.length}` })) },
          caption: `Share of ${noun} that did better than the Nifty 50 over each span.`,
        },
        {
          type: 'table',
          title: 'Index against the middle stock',
          headers: ['Span', 'Nifty 50', 'Middle stock', 'Beat it'],
          rows: spans.map((s) => ({ cells: [s.label, pct(s.index), pct(s.typical), `${s.beat} of ${s.moves.length}`], tones: ['', toneOf(s.index), toneOf(s.typical), s.share >= 50 ? 'up' : 'warn'] })),
        },
        {
          type: 'viz',
          viz: 'oscillator',
          height: 185,
          data: { t: h.dates.slice(from), line: clean(line, from), name: 'Beat the index over 3 months', color: 'blue', min: 0, max: 100, digits: 0, suffix: '%', yLabel: '% of stocks', xLabel: 'Session', thresholds: [{ value: 50, label: 'Half' }] },
          caption: `The three-month share on each day since ${niceDate(h.dates[from])}. Under half, the index is being carried by fewer stocks.`,
        },
        {
          type: 'viz',
          viz: 'ridgeline',
          height: 60 + spans.length * 28,
          data: { xLabel: 'Ahead of or behind the Nifty 50', yLabel: 'Span', unit: '%', lo: -EDGE, step: STEP, edge: true, countLabel: 'stocks', zero: { value: 0, label: 'Same as index' }, rows: spans.map((s) => { const r = ridge(s.label, s.moves.map((v) => v - s.index)); return { label: s.label, counts: r.counts, median: r.median, p10: r.p10, p90: r.p90 }; }) },
          caption: 'How far stocks finished ahead of the index or behind it, in points.',
        },
      ],
    },
    summary: `${headline} (${q.beat} of ${q.moves.length}) at the close of ${day}. By span: ${spans.map((s) => `${s.label} ${level(s.share, 0)}`).join(', ')}.`,
    sources: ['NSE History', 'NSE Indices'],
    pills: ['/adline', '/rsleaders', '/dispersion', '/niftyrot'],
  };
}

