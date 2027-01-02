/** Two things NSE counts about a session: the prices found in the opening auction, and in how many trades the shares changed hands. */
import { marketDays, preopen } from '../../core/dataFiles';
import type { CardBlock, CardPayload } from '../../types';
import { inr, pct, r2, toneOf } from '../format';
import { buildTag, count, crore, niceDate, quoteOf } from '../kit';
import { mean } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { closeDay, firstOf, groupNoun, middle, noListCard, readScope, spreadChart, stockTable, unknownNote } from './marketShared';

const AUCTION = 'From 9:00 to 9:08 am NSE collects orders and finds the one price at which most shares change hands. That becomes the opening price at 9:15.';
const shares = (v: number) => (v >= 1e7 ? `${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(2)} lakh` : count(v));

// ─── /preopen ───────────────────────────────────────────────────────────────

interface Opened {
  sym: string;
  price: number;
  gap: number;
  matched: number;
  value: number;
  wanted: number;
  offered: number;
}

export async function preopenCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const [file, scope] = await Promise.all([preopen(buildTag(ctx)), readScope(arg, ctx)]);
  if (!file) return noAuction(unknownNote(scope, 'it is left out', ctx), ctx);
  if (scope.kind === 'nolist') return noListCard('preopen', scope.name, ctx);
  const day = niceDate(file.at.slice(0, 10));
  const all = Object.entries(file.stocks).map(([sym, [price, before, matched, wanted, offered]]): Opened => ({ sym, price, gap: (price / before - 1) * 100, matched, value: (price * matched) / 1e7, wanted, offered }));
  if (scope.kind === 'stock') return openOfOne(scope.name, all.find((o) => o.sym === scope.name), day, file.at.slice(0, 10), ctx);
  const list = all.filter((o) => !scope.members || scope.members.has(o.sym));
  const up = list.filter((o) => o.gap > 0.004).sort((a, b) => b.gap - a.gap);
  const down = list.filter((o) => o.gap < -0.004).sort((a, b) => a.gap - b.gap);
  const noun = scope.members ? groupNoun(scope.name) : 'stocks in the auction';
  const headline = list.length ? `${up.length ? count(up.length) : 'No'} ${up.length === 1 ? 'stock' : 'stocks'} opened higher, ${down.length ? count(down.length) : 'none'} lower` : `None of the ${noun} found an opening price`;
  const usual = middle(list.map((o) => o.gap));
  const big = [...list].filter((o) => o.value > 0).sort((a, b) => b.value - a.value);
  const table = (title: string, rows: Opened[]): CardBlock[] =>
    rows.length ? [stockTable(`${title}: ${firstOf(Math.min(6, rows.length), rows.length)}`, ['Stock', 'Opened at', 'Matched', 'Gap'], rows.slice(0, 6).map((o) => ({ cells: [o.sym, inr(o.price), crore(o.value), pct(o.gap, 2)], tones: ['', '', '', toneOf(o.gap)] })), ctx, '/preopen')] : [];
  return {
    card: {
      kicker: `Opening auction · ${scope.members ? `${scope.name} · ` : ''}${day}`,
      accent: up.length >= down.length ? 'green' : 'red',
      headline,
      sub: `Of ${count(list.length)} ${noun} on ${day}, against the close before. The middle stock: ${pct(usual, 2)}`,
      blocks: [
        ...unknownNote(scope, 'the whole auction is shown', ctx),
        ...(big.length > 2 ? [{ type: 'viz' as const, viz: 'treemap', height: 220, data: { items: big.slice(0, 20).map((o) => ({ label: o.sym, value: r2(o.value), change: r2(o.gap), price: o.price })) }, caption: `The ${Math.min(20, big.length)} stocks with the most money matched in the auction of ${day}. Bigger tile: more money. Colour: the gap from the close before.` }] : []),
        ...spreadChart(list.map((o) => ({ value: r2(o.gap), picked: o.gap > 0 })), { label: 'Opening price against the close before', unit: '%', digits: 1, of: 'All', picked: 'Opened higher' }, [{ x: 0, label: 'No gap' }, { x: usual == null ? null : r2(usual), label: 'Middle', color: 'blue' }], `How far the ${count(list.length)} stocks opened from their close before, on ${day}.`),
        ...table('Biggest gaps up', up),
        ...table('Biggest gaps down', down),
        { type: 'note', text: `${AUCTION} A gap says where a stock opened, not where it went in the day. Read once a day, after the close: the card shows the auction of ${file.at.slice(11)} on ${day}.` },
      ],
    },
    summary: `In the opening auction of ${day}, ${headline.replace(/^N/, 'n')}, of ${count(list.length)} ${noun}; the middle stock ${pct(usual, 2)}.${up[0] ? ` Biggest gap up: ${up[0].sym} ${pct(up[0].gap, 2)}.` : ''}${down[0] ? ` Biggest gap down: ${down[0].sym} ${pct(down[0].gap, 2)}.` : ''}`,
    sources: ['NSE pre-open market'],
    pills: ['/movers', '/status', '/news'],
    _dataDate: file.at.slice(0, 10),
    ...(up.length && down.length ? {} : { nothingToday: true }),
  };
}

function openOfOne(sym: string, o: Opened | undefined, day: string, iso: string, ctx: RunContext): CardPayload {
  const q = quoteOf(sym, ctx);
  const same = q && q.date === iso && q.traded ? q : null;
  const headline = o ? `${sym} opened ${Math.abs(o.gap) < 0.005 ? 'where it had closed' : `${pct(Math.abs(o.gap), 2).slice(1)} ${o.gap > 0 ? 'higher' : 'lower'}`}, at ${inr(o.price)}` : `${sym} found no opening price in the auction of ${day}`;
  const lean = o && o.wanted + o.offered ? (o.wanted / (o.wanted + o.offered)) * 100 : null;
  const sub = o ? `In the opening auction of ${day}, against the close before. ${same ? `It closed the day at ${inr(same.close)} (${pct(same.chg, 2)})` : `${crore(o.value)} changed hands in it`}` : q?.exchange === 'BSE' ? 'It trades only on BSE, and this is the auction of NSE' : 'Buyers and sellers did not meet there, or it was not in the auction';
  return {
    card: {
      kicker: `${sym} · Opening auction · ${day}`,
      accent: !o ? 'blue' : o.gap >= 0 ? 'green' : 'red',
      headline,
      sub,
      blocks: [
        ...(o ? [
          { type: 'kpis' as const, items: [{ label: 'Opened at', value: inr(o.price), change: r2(o.gap) }, { label: 'Shares matched', value: shares(o.matched), sub: crore(o.value) }, { label: 'Shares wanted', value: shares(o.wanted) }, { label: 'Shares offered', value: shares(o.offered) }] },
          ...(lean == null ? [] : [{ type: 'bars' as const, title: 'Orders in the auction, share of all shares asked for', unit: '%', rows: [{ label: 'Wanted to buy', value: Math.round(lean) }, { label: 'Offered to sell', value: 100 - Math.round(lean) }] }]),
        ] : []),
        { type: 'note', text: AUCTION },
      ],
    },
    summary: `${headline}. ${sub}.`,
    sources: ['NSE pre-open market'],
    pills: [`/why ${sym}`, `/quote ${sym}`, '/preopen'],
    _dataDate: iso,
    symbols: [sym],
  };
}

const noAuction = (left: CardBlock[], ctx: RunContext): CardPayload => ({
  card: {
    kicker: 'Opening auction',
    accent: 'blue',
    headline: 'No opening auction has been read yet',
    sub: `The website reads NSE's auction once a day, after the close. The first one is not in; the latest closing prices are of ${closeDay(ctx)}`,
    blocks: [
      ...left,
      { type: 'note', text: AUCTION },
      {
        type: 'rows',
        title: 'What you can see now',
        rows: [
          { title: 'Is the market open today?', sub: 'Trading hours and the next holiday', action: '/status' },
          { title: 'Who rose and fell most', sub: `From close to close, on ${closeDay(ctx)}`, action: '/movers' },
          { title: 'Latest company filings', sub: 'What came out since the last close', action: '/bse' },
        ],
      },
    ],
  },
  summary: `No opening auction (9:00 to 9:08 am) has been read yet, so gaps at the open are not known here. The latest closing prices are of ${closeDay(ctx)}: see /movers.`,
  sources: ['NSE pre-open market'],
  pills: ['/status', '/movers', '/bse'],
  nothingToday: true,
});

// ─── Number of trades ───────────────────────────────────────────────────────

/** How many trades NSE made in the newest session, by month, and in its busiest sessions. */
export async function tradesOfNse(ctx: RunContext): Promise<CardBlock[]> {
  const days = await marketDays(buildTag(ctx));
  const at = (days?.dates.length ?? 0) - 1;
  if (!days || days.dates[at] !== ctx.panel.asOf || days.trades[at] == null) return [];
  const known = days.trades.filter((v) => v != null);
  const busiest = days.dates.map((d, i) => ({ d, n: days.trades[i] ?? 0, stocks: days.stocks[i] ?? 0 })).sort((a, b) => b.n - a.n).slice(0, 5);
  return [
    { type: 'kpis', items: [{ label: 'Trades on NSE', value: count(days.trades[at]!), sub: niceDate(days.dates[at]) }, { label: 'Middle session', value: count(middle(known.slice(-250) as number[])!), sub: 'past year' }, { label: 'Stocks traded', value: count(days.stocks[at]!), sub: 'funds included' }] },
    { type: 'viz', viz: 'combo', height: 200, data: { unit: 'lakh', bars: ['Trades'], barColors: ['blue'], yLabel: 'Trades, lakh', xLabel: 'Month', labels: 'none', items: monthly(days.dates, days.trades).slice(-25).map((m) => ({ label: m.label, bars: [r2(m.value / 1e5)], note: `${m.n} sessions` })) }, caption: 'Trades in an average session of each month, all stocks and funds on NSE.' },
    { type: 'table', title: `Busiest sessions of the ${count(known.length)} since ${niceDate(days.dates[0])}`, headers: ['Session', 'Trades', 'Stocks traded'], rows: busiest.map((b) => ({ cells: [niceDate(b.d), count(b.n), count(b.stocks)] })) },
  ];
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function monthly(dates: string[], values: (number | null)[]): { label: string; value: number; n: number }[] {
  const by = new Map<string, number[]>();
  dates.forEach((d, i) => { if (values[i] != null) by.set(d.slice(0, 7), [...(by.get(d.slice(0, 7)) || []), values[i]!]); });
  return [...by].map(([m, v]) => ({ label: `${MONTH_NAMES[+m.slice(5) - 1]} ${m.slice(2, 4)}`, value: mean(v), n: v.length }));
}

