/** Two things NSE counts about a session: the prices found in the opening auction, and in how many trades the shares changed hands. */
import { candlesOf, marketDays, preopen } from '../../core/dataFiles';
import type { CardBlock, CardPayload } from '../../types';
import { inr, pct, r2, shortInr, toneOf } from '../format';
import { buildTag, count, crore, loadHistory, niceDate, plural, quoteOf } from '../kit';
import { mean } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { noFile } from './marketBands';
import { notTraded } from './marketMovers';
import { closeDay, firstOf, groupNoun, middle, noListCard, readScope, sessionStocks, spreadChart, stockTable, unknownNote } from './marketShared';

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

// ─── /tradesize ─────────────────────────────────────────────────────────────

/** Rupees and shares in an average trade: of one stock against its own past year, or how many trades NSE made in each session. */
export async function tradesizeCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'stock') return tradesOfOne(scope.name, ctx);
  const days = await marketDays(buildTag(ctx));
  if (!days) return noFile("NSE's count of trades");
  const at = days.dates.length - 1;
  const day = niceDate(days.dates[at]);
  const trades = days.trades[at]!;
  const year = days.trades.slice(-250).filter((v): v is number => v != null);
  const usual = middle(year)!;
  const from = Math.max(0, days.dates.length - 125);
  const money = (ctx.universe?.list || []).filter((u) => u.ex !== 'BSE').reduce((a, u) => a + u.valCr, 0);
  const each = money && ctx.universe?.asOf === days.dates[at] ? (money * 1e7) / trades : null;
  const headline = `NSE made ${(trades / 1e7).toFixed(2)} crore trades on ${day}`;
  const sub = `${each ? `An average trade was ${shortInr(each)}. ` : ''}${Math.abs(trades / usual - 1) < 0.005 ? 'About as many trades as in' : `${Math.abs((trades / usual - 1) * 100).toFixed(0)}% ${trades > usual ? 'more' : 'fewer'} trades than in`} the middle session of the past year`;
  const busiest = days.dates.map((d, i) => ({ d, n: days.trades[i] || 0 })).sort((a, b) => b.n - a.n).slice(0, 5);
  const known = days.trades.filter((v) => v != null).length;
  return {
    card: {
      kicker: `Number of trades · ${day}`,
      accent: 'blue',
      headline,
      sub,
      blocks: [
        ...unknownNote(scope, 'the whole of NSE is shown', ctx),
        ...(scope.kind === 'group' || scope.kind === 'nolist' ? [{ type: 'note' as const, text: `This counts the whole of NSE, not ${scope.name}. Type one stock for its own trades, such as /tradesize SBIN.` }] : []),
        { type: 'kpis', items: [{ label: 'Trades', value: count(trades), sub: day }, { label: 'Middle session', value: count(usual), sub: 'past year' }, ...(each ? [{ label: 'Average trade', value: shortInr(each), sub: `${crore(money)} in all` }] : []), { label: 'Stocks traded', value: count(days.stocks[at]!), sub: 'funds included' }] },
        { type: 'viz', viz: 'combo', height: 200, data: { unit: 'lakh', bars: ['Trades'], barColors: ['blue'], yLabel: 'Trades, lakh', xLabel: 'Month', labels: 'none', items: monthly(days.dates, days.trades).slice(-25).map((m) => ({ label: m.label, bars: [r2(m.value / 1e5)], note: `${m.n} sessions` })) }, caption: `Trades in an average session of each month, in lakh, up to ${day}.` },
        { type: 'table', title: `Busiest sessions of the ${count(known)} since ${niceDate(days.dates[0])}`, headers: ['Session', 'Trades', 'Stocks traded'], rows: busiest.map((b) => ({ cells: [niceDate(b.d), count(b.n), count(days.stocks[days.dates.indexOf(b.d)]!)] })) },
        { type: 'note', text: `A trade is one buyer and one seller meeting at a price. Small average trades mean many small buyers; large ones mean funds and big investors. ${days.dates[from] ? 'Type /tradesize and a stock for its own average trade.' : ''}`.trim() },
      ],
    },
    summary: `${headline}. ${sub}. The busiest session held was ${niceDate(busiest[0].d)}, with ${count(busiest[0].n)} trades.`,
    sources: ['NSE daily files'],
    pills: ['/turnovertop', '/active', '/delivmap', '/tape deals'],
    _dataDate: days.dates[at],
  };
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function monthly(dates: string[], values: (number | null)[]): { label: string; value: number; n: number }[] {
  const by = new Map<string, number[]>();
  dates.forEach((d, i) => { if (values[i] != null) by.set(d.slice(0, 7), [...(by.get(d.slice(0, 7)) || []), values[i]!]); });
  return [...by].map(([m, v]) => ({ label: `${MONTH_NAMES[+m.slice(5) - 1]} ${m.slice(2, 4)}`, value: mean(v), n: v.length }));
}

async function tradesOfOne(sym: string, ctx: RunContext): Promise<CardPayload> {
  const q = quoteOf(sym, ctx);
  await loadHistory(sym, ctx);
  const candles = ((await candlesOf(sym, ctx.panel, 250)) || []).filter((c) => c.trades > 0 && c.volume > 0);
  if (!q || q.exchange === 'BSE' || !candles.length) return notTraded('tradesize', sym, ctx);
  const size = candles.map((c) => (c.close * c.volume) / c.trades);
  const last = candles[candles.length - 1];
  const now = size[size.length - 1];
  const usual = middle(size)!;
  const enough = candles.length >= 20;
  const rank = (size.filter((v) => v < now).length / (size.length - 1 || 1)) * 100;
  const day = niceDate(last.date);
  const headline = `An average ${sym} trade was ${shortInr(now)} on ${day}`;
  const sub = enough ? `${now >= usual ? 'Larger' : 'Smaller'} than its middle session of the past year, ${shortInr(usual)}. ${count(last.trades)} trades of ${count(last.volume / last.trades)} ${Math.round(last.volume / last.trades) === 1 ? 'share' : 'shares'} each` : `${count(last.trades)} trades of ${count(last.volume / last.trades)} shares each. It has ${plural(candles.length, 'session')} here, too few to call that large or small`;
  const biggest = candles.map((c, i) => ({ c, size: size[i] })).sort((a, b) => b.size - a.size).slice(0, 5);
  const list = sessionStocks(ctx).list;
  return {
    card: {
      kicker: `${sym} · ${q.name} · Trade size`,
      accent: 'blue',
      headline,
      sub,
      blocks: [
        { type: 'kpis', items: [{ label: 'Average trade', value: shortInr(now), sub: day }, { label: 'Trades', value: count(last.trades) }, { label: 'Shares a trade', value: count(last.volume / last.trades) }, ...(enough ? [{ label: 'Larger than', value: `${rank.toFixed(0)}%`, sub: 'of its past year' }] : [])] },
        ...(enough ? [{ type: 'viz' as const, viz: 'multiline', height: 200, data: { t: candles.map((c) => c.date), yLabel: '₹ a trade', xLabel: 'Session', series: [{ name: 'Average trade', v: size.map((v) => Math.round(v)), color: 'blue' }, { name: 'Middle session', v: size.map(() => Math.round(usual)), color: 'muted' }] }, caption: `Rupees in an average ${sym} trade in each session, ${niceDate(candles[0].date)} to ${day}: shares × close ÷ trades.` }] : []),
        ...(enough ? [{ type: 'table' as const, title: 'Sessions with the largest average trades', headers: ['Session', 'Average trade', 'Trades', 'Shares traded'], rows: biggest.map((b) => ({ cells: [niceDate(b.c.date), shortInr(b.size), count(b.c.trades), shares(b.c.volume)] })) }] : []),
        { type: 'note', text: `Large average trades mean funds and big investors were busy; small ones, many small buyers. One big deal can lift a whole day.${list.some((u) => u.sym === sym) && q.turnoverCr ? ` ${crore(q.turnoverCr)} of ${sym} changed hands on ${niceDate(q.date)}.` : ''}` },
      ],
    },
    summary: `${headline}. ${sub}.`,
    sources: ['NSE daily files'],
    pills: [`/delivery ${sym}`, `/tape ${sym}`, `/volume ${sym}`, '/tradesize'],
    symbols: [sym],
    _dataDate: last.date,
  };
}
