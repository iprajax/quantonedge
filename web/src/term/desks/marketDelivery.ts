/** Delivery: how many of the shares traded were kept overnight, in the latest session over the market, and for one stock against its own past year. */
import { candlesOf } from '../../core/dataFiles';
import { allDeals } from '../../core/deals';
import { formatNewsTime, newsTimeMs } from '../../core/marketRefresher';
import { clientName, ddMonYyyy } from './askDesk';
import type { CardBlock, CardPayload, UniverseStock } from '../../types';
import { inr, level, num, pct, r2, toneOf } from '../format';
import { coreSnaps, count, crore, listed, loadHistory, MAP_TILES, niceDate, plural, quoteOf, sectorSpread, shorten, snapOf } from '../kit';
import type { RunContext } from '../terminalEngine';
import { filerOf, filingWords, isFundNotice } from './companyWire';
import { istDay } from './eventsData';
import { notTraded } from './marketMovers';
import {
  bigMoveBlocks, closeDay, cornersChart, firstOf, groupNoun, middle, noListCard, plainName, readScope, sessionStocks, spreadChart, stockTable,
  unknownNote, watched, type Dot,
} from './marketShared';
import { quantile } from '../quantMath';

/** Money traded, in ₹ crore, below which a day's delivery says little: one buyer can be most of it. */
const FLOOR = 10;
const WHAT = 'Delivered means the buyer took the shares home. The rest were bought and sold again the same day.';
const ONE_DAY = 'Type a stock, such as /delivery SBIN, to see its figure against its own past year.';
const SOURCES = ['NSE Archives'];

const kept = (u: UniverseStock) => (u.valCr * u.delivPct) / 100;
const total = (list: UniverseStock[], f: (u: UniverseStock) => number) => list.reduce((a, u) => a + f(u), 0);
const withDelivery = (list: UniverseStock[], floor: number) => list.filter((u) => u.delivPct > 0 && u.valCr >= floor);
const dot = (u: UniverseStock): Dot => ({ label: u.sym, x: u.delivPct, y: u.chg, size: u.valCr, color: u.chg > 0 ? 'green' : u.chg < 0 ? 'red' : 'muted', note: `${crore(u.valCr)} traded` });
const row = (u: UniverseStock) => ({ cells: [u.sym, level(u.delivPct), crore(u.valCr), pct(u.chg, 2)], tones: ['' as const, '' as const, '' as const, toneOf(u.chg)] });
const HEADERS = ['Stock', 'Delivered', 'Traded', 'Move'];

/** What every card here starts from: the stocks asked about that have a delivery figure and enough trading. */
async function pool(id: string, arg: string, ctx: RunContext) {
  const scope = await readScope(arg, ctx);
  const session = sessionStocks(ctx);
  const inScope = scope.members ? session.list.filter((u) => scope.members!.has(u.sym)) : session.list;
  const list = withDelivery(inScope, scope.members ? 0 : FLOOR);
  const noun = scope.members ? groupNoun(scope.name) : `${session.whole ? 'NSE companies' : 'leading NSE stocks'} with at least ₹${FLOOR} Cr traded`;
  return { scope, list, noun, usual: middle(list.map((u) => u.delivPct)), stop: scope.kind === 'nolist' ? noListCard(id, scope.name, ctx) : null };
}

const empty = (id: string, noun: string, ctx: RunContext): CardPayload => ({
  card: { kicker: `Delivery · ${closeDay(ctx)}`, accent: 'blue', headline: `No delivery figures for ${noun} on ${closeDay(ctx)}`, sub: 'NSE gives none for some kinds of shares, and the list may still be loading', blocks: [{ type: 'rows', rows: [{ title: 'The whole of NSE instead', action: `/${id}` }] }] },
  summary: `There are no delivery figures for ${noun} on ${closeDay(ctx)}.`,
  sources: SOURCES,
  pills: [`/${id}`],
  nothingToday: true,
});

// ─── One stock ──────────────────────────────────────────────────────────────

async function deliveryOfOne(sym: string, ctx: RunContext): Promise<CardPayload> {
  await loadHistory(sym, ctx);
  const day = closeDay(ctx);
  const u = ctx.universe?.bySymbol.get(sym) ?? sessionStocks(ctx).list.find((x) => x.sym === sym);
  const q = quoteOf(sym, ctx);
  const snap = snapOf(sym, ctx);
  if (!u || !(u.delivPct > 0) || !(u.vol > 0)) {
    return {
      card: {
        kicker: `${sym} · delivery`,
        accent: 'blue',
        headline: `There is no delivery figure for ${sym} on ${day}`,
        sub: q?.exchange === 'BSE' ? 'It trades on BSE, and the files here hold delivery for NSE only' : q && !q.traded ? 'It did not trade that day' : 'NSE gave none. That is usual for shares where every trade must be delivered',
        blocks: q ? [{ type: 'kpis', items: [{ label: `Close, ${niceDate(q.date)}`, value: inr(q.close), change: q.traded ? q.chg : null }, { label: 'Traded', value: crore(q.turnoverCr), sub: q.exchange }] }] : [],
      },
      summary: `There is no delivery figure for ${sym} on ${day}.${q ? ` It closed at ${inr(q.close)} on ${niceDate(q.date)} (${pct(q.chg, 2)}).` : ''}`,
      sources: q?.exchange === 'BSE' ? ['BSE Archives'] : SOURCES,
      pills: [`/quote ${sym}`, '/delivery'],
      symbols: [sym],
    };
  }
  const list = withDelivery(sessionStocks(ctx).list, FLOOR);
  const usual = middle(list.map((x) => x.delivPct))!;
  const below = (list.filter((x) => x.delivPct < u.delivPct).length / list.length) * 100;
  const fewer = below > 99 && below < 100 ? 'Over 99%' : level(below, 0);
  const word = below >= 75 ? 'more than most stocks' : below < 25 ? 'less than most stocks' : 'about as much as most stocks';
  const headline = `${level(u.delivPct)} of the ${sym} shares traded were delivered, ${word}`;
  const thin = u.valCr < FLOOR;
  const past = ((await candlesOf(sym, ctx.panel, 250)) || []).filter((c) => c.delivery != null && c.date < ctx.panel.asOf).map((c) => c.delivery!);
  const own = past.length >= 20 ? { mid: middle(past)!, lower: past.filter((v) => v < u.delivPct).length } : null;
  const itself = own ? `For ${sym} itself that is ${u.delivPct >= own.mid ? 'above' : 'below'} its middle session of ${level(own.mid)}, and higher than in ${own.lower} of the ${count(past.length)} sessions before it${past.length >= 245 ? ' in the past year' : ''}.` : `${sym} has too few earlier sessions with a figure to compare it with.`;
  const reading =
    below >= 75
      ? `Buyers kept more of the shares than in most stocks.${u.chg > 0 ? ' The price rose as well, so they were willing to pay up.' : u.chg < 0 ? ' The price fell, so the sellers were in more of a hurry.' : ''}`
      : below < 25
        ? 'Most of the trading was people buying and selling again within the day, so the price move says less about what holders think.'
        : 'Neither unusually many nor unusually few buyers kept the shares.';
  return {
    card: {
      kicker: `${sym} · delivery · ${day}`,
      accent: below >= 75 ? 'green' : below < 25 ? 'saffron' : 'blue',
      headline,
      sub: `${plainName(u.name)} on ${day}. ${fewer} of the ${count(list.length)} NSE companies with at least ₹${FLOOR} Cr traded had a smaller share delivered; the middle one had ${level(usual)}`,
      blocks: [
        {
          type: 'kpis',
          items: [
            { label: 'Traded', value: crore(u.valCr) },
            { label: 'Delivered', value: crore(kept(u)), sub: level(u.delivPct) },
            ...(own ? [{ label: 'Its middle session', value: level(own.mid), sub: `of ${count(past.length)} before` }] : []),
            { label: 'Close', value: inr(u.close), change: u.chg },
            ...(snap?.volRatio != null && !snap.stale ? [{ label: 'Volume', value: `${num(snap.volRatio, 1)}×`, sub: 'its 20-day average' }] : []),
          ],
        },
        ...spreadChart(list.map((x) => ({ value: x.delivPct, picked: false })), { label: 'Share delivered', unit: '%', of: 'Stocks' }, [{ x: u.delivPct, label: sym, color: 'saffron' }, { x: usual, label: 'Middle' }], `How many of the ${count(list.length)} companies had each share delivered, and where ${sym} stands.`),
        { type: 'note', text: `${reading} ${thin ? `Only ${crore(u.valCr)} changed hands, so one buyer can be most of it. ` : ''}${itself}` },
      ],
    },
    summary: `${headline} on ${day}: ${crore(kept(u))} of ${crore(u.valCr)}. The middle NSE company with at least ₹${FLOOR} Cr traded had ${level(usual)}. ${itself} The price moved ${pct(u.chg, 2)} to ${inr(u.close)}.`,
    sources: SOURCES,
    pills: [`/delivtrend ${sym}`, `/why ${sym}`, `/volume ${sym}`, '/delivery', '/delivmap'],
    symbols: [sym],
  };
}

// ─── The lists: /delivery, /delivleaders, /delivdist, /intradaychurn ────────

const HIGH = 60;
const LOW = 20;

interface List {
  title: string;
  rule: string;
  passes: (u: UniverseStock) => boolean;
  order: (a: UniverseStock, b: UniverseStock) => number;
  say: (n: number) => string;
  none: string;
  read: string;
  tone: 'up' | 'down';
  accent: 'green' | 'red' | 'saffron' | 'blue';
}
const most = (a: UniverseStock, b: UniverseStock) => b.delivPct - a.delivPct;
const LISTS: Record<string, List> = {
  delivery: {
    title: 'Highest delivery',
    rule: `At least ${HIGH}% of the shares traded were delivered`,
    passes: (u) => u.delivPct >= HIGH,
    order: most,
    say: (n) => `In ${plural(n, 'stock')} at least ${HIGH}% of the shares traded were delivered`,
    none: `No stock had ${HIGH}% of its shares delivered`,
    read: 'A high share means buyers kept what they bought.',
    tone: 'up',
    accent: 'blue',
  },
  delivleaders: {
    title: 'Rose with high delivery',
    rule: `The price rose and at least ${HIGH}% of the shares traded were delivered`,
    passes: (u) => u.chg > 0 && u.delivPct >= HIGH,
    order: most,
    say: (n) => `${plural(n, 'stock')} rose with at least ${HIGH}% of shares delivered`,
    none: `No stock rose with ${HIGH}% of its shares delivered`,
    read: 'Buyers paid more and kept the shares, so the rise was not just fast trading.',
    tone: 'up',
    accent: 'green',
  },
  delivdist: {
    title: 'Fell with high delivery',
    rule: `The price fell and at least ${HIGH}% of the shares traded were delivered`,
    passes: (u) => u.chg < 0 && u.delivPct >= HIGH,
    order: most,
    say: (n) => `${plural(n, 'stock')} fell with at least ${HIGH}% of shares delivered`,
    none: `No stock fell with ${HIGH}% of its shares delivered`,
    read: 'Holders sold their shares for good and took a lower price to do it.',
    tone: 'down',
    accent: 'red',
  },
  intradaychurn: {
    title: 'Mostly same-day trading',
    rule: `Under ${LOW}% of the shares traded were delivered`,
    passes: (u) => u.delivPct < LOW,
    order: (a, b) => a.delivPct - b.delivPct,
    say: (n) => `In ${plural(n, 'stock')} over ${100 - LOW}% of shares were sold again the same day`,
    none: `No stock had under ${LOW}% of its shares delivered`,
    read: 'These prices were set by people who were in and out within the day.',
    tone: 'down',
    accent: 'saffron',
  },
};

export async function deliveryListCard(id: string, arg: string, ctx: RunContext): Promise<CardPayload> {
  const { scope, list, noun, usual, stop } = await pool(id, arg, ctx);
  if (stop) return stop;
  if (scope.kind === 'stock') return deliveryOfOne(scope.name, ctx);
  if (!list.length) return empty(id, noun, ctx);
  const day = closeDay(ctx);
  const want = LISTS[id];
  const hits = list.filter(want.passes).sort(want.order);
  const inHits = new Set(hits.map((u) => u.sym));
  const headline = hits.length ? want.say(hits.length) : want.none;
  const richest = [...list].sort((a, b) => kept(b) - kept(a));
  // The corners need something to compare with, so the busiest stocks outside the list are drawn in grey.
  const others = [...list].filter((u) => !inHits.has(u.sym)).sort((a, b) => b.valCr - a.valCr).slice(0, 25);
  return {
    card: {
      kicker: `${want.title} · ${day}`,
      accent: want.accent,
      headline,
      sub: `Of ${count(list.length)} ${noun} on ${day}. The middle one had ${level(usual)} delivered${scope.members ? '' : '. Funds are left out'}`,
      blocks: [
        ...unknownNote(scope, 'the whole of NSE was checked', ctx),
        ...(id === 'intradaychurn' ? bigMoveBlocks(list, ctx) : []),
        ...(hits.length ? [stockTable(`${want.title}: ${firstOf(Math.min(10, hits.length), hits.length)}, ${id === 'intradaychurn' ? 'lowest' : 'highest'} delivery first`, HEADERS, hits.slice(0, 10).map(row), ctx, '/delivery')] : []),
        ...(id === 'delivery' ? [stockTable('Most money delivered', ['Stock', 'Delivered', 'Share', 'Move'], richest.slice(0, 6).map((u) => ({ cells: [u.sym, crore(kept(u)), level(u.delivPct), pct(u.chg, 2)], tones: ['', '', '', toneOf(u.chg)] })), ctx, '/delivery')] : []),
        ...cornersChart([...others.map((u) => ({ ...dot(u), color: 'muted' })), ...hits.slice(0, 25).map(dot)], { x: 'Share delivered', y: 'Change on the day', xMid: r2(usual ?? 50), yMid: 0, corners: ['Rose, traded fast', 'Rose, kept', 'Fell, traded fast', 'Fell, kept'] }, `Coloured: on this list${hits.length > 25 ? ' (first 25)' : ''}. Grey: the most traded of the others. Right of the line: more delivered than the middle stock.`),
        ...spreadChart(list.map((u) => ({ value: u.delivPct, picked: inHits.has(u.sym) })), { label: 'Share delivered', unit: '%', of: 'All checked' }, [{ x: usual, label: 'Middle' }], `All ${count(list.length)} stocks by the share delivered; the filled part is on this list.`),
        ...sectorSpread(hits.map((u) => u.sym), ctx, want.tone),
        { type: 'note', text: `The rule: ${want.rule[0].toLowerCase()}${want.rule.slice(1)}${scope.members ? '' : `, with at least ₹${FLOOR} Cr traded`}. ${WHAT} ${want.read} ${ONE_DAY}` },
      ],
    },
    summary: `${headline} on ${day}, of ${count(list.length)} ${noun}.${hits.length ? ` ${id === 'intradaychurn' ? 'Lowest' : 'Highest'}: ${hits.slice(0, 5).map((u) => `${u.sym} ${level(u.delivPct)} (${pct(u.chg, 2)})`).join(', ')}.` : ''} The middle stock had ${level(usual)} delivered.`,
    sources: SOURCES,
    pills: [...['/delivery', '/delivleaders', '/delivdist', '/intradaychurn'].filter((p) => p !== `/${id}`), '/delivmap'],
    ...(hits.length ? {} : { nothingToday: true }),
  };
}

// ─── /delivmap and /delivscatter ────────────────────────────────────────────

export async function delivmapCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const { scope, list, noun, stop } = await pool('delivmap', arg, ctx);
  if (stop) return stop;
  if (scope.kind === 'stock') return deliveryOfOne(scope.name, ctx);
  if (!list.length) return empty('delivmap', noun, ctx);
  const day = closeDay(ctx);
  const mine = watched(ctx);
  const sorted = [...list].sort((a, b) => kept(b) - kept(a));
  const share = (total(list, kept) / total(list, (u) => u.valCr)) * 100;
  const tiles = sorted.slice(0, MAP_TILES);
  const busiest = [...list].sort((a, b) => b.valCr - a.valCr).slice(0, 60);
  const headline = `${crore(total(list, kept))} of shares were delivered, ${level(share)} of what was traded`;
  return {
    card: {
      kicker: `Where the delivered money went · ${day}`,
      accent: 'blue',
      headline,
      sub: `${count(list.length)} ${noun} on ${day}. Most delivered: ${sorted[0].sym}, ${crore(kept(sorted[0]))}`,
      blocks: [
        ...unknownNote(scope, 'the whole of NSE is shown', ctx),
        {
          type: 'viz',
          viz: 'treemap',
          height: 265,
          data: { items: tiles.map((u) => ({ label: u.sym, value: r2(kept(u)), change: u.chg, price: u.close, mine: mine.has(u.sym) })) },
          caption: `${tiles.length === list.length ? `All ${list.length}` : `The ${tiles.length} with the most`}. Bigger tile: more rupees of shares delivered. Green rose, red fell on the day.`,
        },
        {
          type: 'viz',
          viz: 'strip',
          height: 190,
          data: { xLabel: 'Share delivered', unit: '%', digits: 0, sizeLabel: 'Bigger dot: more traded', legend: [['Price rose', 'green'], ['Price fell', 'red']], refs: [{ value: r2(share), label: `All ${level(share, 0)}` }], rows: [{ label: '', points: busiest.map((u, i) => ({ label: u.sym, x: u.delivPct, size: u.valCr, color: u.chg >= 0 ? 'green' : 'red', note: `${crore(u.valCr)} traded, ${pct(u.chg, 2)}`, tag: i < 6 })) }] },
          caption: `The ${busiest.length} most traded. Right: kept by buyers. Left: sold again the same day.`,
        },
        stockTable(`Most money delivered: ${firstOf(Math.min(8, list.length), list.length)}`, ['Stock', 'Delivered', 'Share', 'Move'], sorted.slice(0, 8).map((u) => ({ cells: [u.sym, crore(kept(u)), level(u.delivPct), pct(u.chg, 2)], tones: ['', '', '', toneOf(u.chg)] })), ctx, '/delivery'),
        { type: 'note', text: `${WHAT} Delivered money is the day's trading times the share delivered.` },
      ],
    },
    summary: `${headline}, in ${count(list.length)} ${noun} on ${day}. Most delivered: ${sorted.slice(0, 5).map((u) => `${u.sym} ${crore(kept(u))} (${level(u.delivPct)})`).join(', ')}.`,
    sources: SOURCES,
    pills: ['/delivscatter', '/delivery', '/turnovertop', '/intradaychurn'],
  };
}


export async function delivscatterCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const { scope, list, noun, usual, stop } = await pool('delivscatter', arg, ctx);
  if (stop) return stop;
  if (scope.kind === 'stock') return deliveryOfOne(scope.name, ctx);
  if (list.length < 5) return empty('delivscatter', noun, ctx);
  const day = closeDay(ctx);
  const high = list.filter((u) => u.delivPct >= usual!);
  const low = list.filter((u) => u.delivPct < usual!);
  const rose = (l: UniverseStock[]) => (l.filter((u) => u.chg > 0).length / l.length) * 100;
  const gap = rose(high) - rose(low);
  const word = Math.abs(gap) < 5 ? 'Delivery made little difference' : gap > 0 ? 'Stocks that were kept rose more often' : 'Stocks that were kept rose less often';
  const groups = [[0, 20], [20, 35], [35, 50], [50, 65], [65, 101]].flatMap(([from, to]) => {
    const moves = list.filter((u) => u.delivPct >= from && u.delivPct < to).map((u) => u.chg).sort((a, b) => a - b);
    return moves.length < 5 ? [] : [{ label: to > 100 ? `${from}%+` : from ? `${from}–${to}%` : `<${to}%`, lo: quantile(moves, 0.05), q1: quantile(moves, 0.25), med: r2(middle(moves)!), q3: quantile(moves, 0.75), hi: quantile(moves, 0.95), n: moves.length }];
  });
  const busiest = [...list].sort((a, b) => b.valCr - a.valCr).slice(0, 50);
  const corner = (test: (u: UniverseStock) => boolean) => list.filter(test).sort((a, b) => b.valCr - a.valCr);
  const corners: [string, UniverseStock[]][] = [
    ['Rose, kept', corner((u) => u.chg > 0 && u.delivPct >= usual!)],
    ['Rose, traded fast', corner((u) => u.chg > 0 && u.delivPct < usual!)],
    ['Fell, kept', corner((u) => u.chg < 0 && u.delivPct >= usual!)],
    ['Fell, traded fast', corner((u) => u.chg < 0 && u.delivPct < usual!)],
  ];
  const headline = `${word}: ${level(rose(high), 0)} against ${level(rose(low), 0)}`;
  return {
    card: {
      kicker: `Delivery against the price move · ${day}`,
      accent: 'blue',
      headline,
      sub: `Share of stocks that rose on ${day}, among those with more and with less than ${level(usual)} delivered. ${count(list.length)} ${noun}`,
      blocks: [
        ...unknownNote(scope, 'the whole of NSE is shown', ctx),
        ...cornersChart(busiest.map(dot), { x: 'Share delivered', y: 'Change on the day', xMid: r2(usual!), yMid: 0, corners: ['Rose, traded fast', 'Rose, kept', 'Fell, traded fast', 'Fell, kept'] }, `The ${busiest.length} most traded. The upright line is the middle stock, ${level(usual)} delivered. Bigger dot: more traded.`),
        {
          type: 'table',
          title: 'All of them, by corner',
          headers: ['Corner', 'Stocks', 'Most traded'],
          rows: corners.map(([label, l]) => ({ cells: [label, count(l.length), l.slice(0, 2).map((u) => u.sym).join(', ') || '—'], tones: [label.startsWith('Rose') ? 'up' : 'down', '', ''] })),
        },
        ...(groups.length > 1
          ? [
              {
                type: 'viz' as const,
                viz: 'boxplot',
                height: 220,
                data: { yLabel: 'Change on the day', xLabel: 'Share delivered', unit: '%', digits: 1, box: 'Middle half of stocks', whisker: '5th to 95th in 100', ref: { value: 0, label: 'No change' }, groups },
                caption: 'How stocks with little and with much delivery moved. Thick line: the middle stock. Taller box: moves differ more.',
              },
            ]
          : []),
        { type: 'note', text: `${WHAT} One day's pattern; it does not say what happens next.` },
      ],
    },
    summary: `${headline} rose, among stocks with more and with less than ${level(usual)} delivered on ${day} (${count(list.length)} ${noun}). ${corners.map(([label, l]) => `${label}: ${l.length}`).join('; ')}.`,
    sources: SOURCES,
    pills: ['/delivmap', '/delivleaders', '/delivdist', '/intradaychurn'],
  };
}

// ─── /tape ──────────────────────────────────────────────────────────────────

const LOUD = 3;

interface Signals {
  sym: string;
  move: number | null;
  volume: number | null;
  delivery: number | null;
  deals: number | null;
  filings: number;
  kinds: string[];
}

type FeedFiling = RunContext['feeds']['filings'][number];
const filer = (f: FeedFiling, ctx: RunContext) => filerOf(f, ctx)?.sym || '';
const filedOn = (f: FeedFiling) => istDay(newsTimeMs(f.pubDate));

/** What companies filed, newest first. Not among them: notices of the exchanges, the daily value of a fund, and ex-dates, which have a list of their own. */
const companyFilings = (ctx: RunContext) => ctx.feeds.filings.filter((f) => !/circular|notice|corporate action/i.test(f.source) && !isFundNotice(f)).sort((a, b) => (a.pubDate.slice(0, 10) < b.pubDate.slice(0, 10) ? 1 : a.pubDate.slice(0, 10) > b.pubDate.slice(0, 10) ? -1 : 0));
const filingsOfDay = (ctx: RunContext) => companyFilings(ctx).filter((f) => filedOn(f) === ctx.panel.asOf);
/** Filed on a later day: no reason for what happened in the session. */
const filedSince = (ctx: RunContext) => companyFilings(ctx).filter((f) => filedOn(f) > ctx.panel.asOf);

/** Each stock that stood out in the latest session, with what made it stand out. */
function standouts(ctx: RunContext, keep: (sym: string) => boolean): Signals[] {
  const list = new Map(sessionStocks(ctx).list.map((u) => [u.sym, u]));
  const loud = new Map(coreSnaps(ctx).flatMap((s) => (!s.stale && s.volRatio != null && s.volRatio >= LOUD ? [[s.sym, s.volRatio] as const] : [])));
  const ratio = new Map(coreSnaps(ctx).flatMap((s) => (!s.stale && s.volRatio != null ? [[s.sym, s.volRatio] as const] : [])));
  const net = new Map<string, number>();
  for (const d of allDeals(ctx.feeds)) net.set(d.symbol, (net.get(d.symbol) || 0) + (d.buy ? d.valueCr : -d.valueCr));
  const filed = new Map<string, number>();
  for (const f of filingsOfDay(ctx)) {
    const sym = filer(f, ctx);
    if (sym) filed.set(sym, (filed.get(sym) || 0) + 1);
  }
  const names = new Set([...loud.keys(), ...net.keys(), ...filed.keys(), ...[...list.values()].filter((u) => u.valCr >= FLOOR && (u.delivPct >= HIGH || Math.abs(u.chg) >= 5)).map((u) => u.sym)]);
  return [...names]
    .filter((sym) => list.has(sym) && keep(sym))
    .map((sym) => {
      const u = list.get(sym)!;
      const kinds = [
        ...(Math.abs(u.chg) >= 5 && u.valCr >= FLOOR ? ['a big move'] : []),
        ...(loud.has(sym) ? ['heavy volume'] : []),
        ...(u.delivPct >= HIGH && u.valCr >= FLOOR ? ['high delivery'] : []),
        ...(net.has(sym) ? ['a large deal'] : []),
        ...(filed.has(sym) ? ['a filing'] : []),
      ];
      return { sym, move: u.chg, volume: ratio.get(sym) ?? null, delivery: u.delivPct || null, deals: net.get(sym) ?? null, filings: filed.get(sym) || 0, kinds };
    })
    .sort((a, b) => b.kinds.length - a.kinds.length || (list.get(b.sym)!.valCr - list.get(a.sym)!.valCr));
}


function dealRows(deals: ReturnType<typeof allDeals>, max: number): CardBlock {
  return {
    type: 'table',
    title: `Large deals: ${firstOf(Math.min(max, deals.length), deals.length)}, biggest first`,
    headers: ['Stock', 'Who', 'Value', 'Side'],
    rows: deals.slice(0, max).map((d) => ({ cells: [d.symbol, shorten(clientName(d.client), 24), crore(d.valueCr), d.buy ? 'Bought' : 'Sold'], tones: ['', '', '', d.buy ? 'up' : 'down'], action: `/deals ${d.symbol}` })),
  };
}

const filingRow = (f: FeedFiling, ctx: RunContext) => {
  const { subject, gist } = filingWords(f, filer(f, ctx), ctx);
  return { title: f.title, sub: `${f.kind === 'NSE Filing' ? subject : gist || subject} · ${f.pubDate.length > 10 ? formatNewsTime(f.pubDate) : niceDate(f.pubDate)}`, action: f.link || '/bse' };
};

export async function tapeCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const mode = arg.trim().toLowerCase();
  const day = closeDay(ctx);
  if (/^(?:deals?|bulk|block)$/.test(mode)) return tapeDeals(ctx);
  if (/^filings?$/.test(mode)) return tapeFilings(ctx);
  const watch = /^(?:watch|watchlist|mine|folio)$/.test(mode);
  const scope = await readScope(watch ? '' : arg.replace(/^(?:all)$/i, ''), ctx);
  if (scope.kind === 'nolist') return noListCard('tape', scope.name, ctx);
  const mine = watched(ctx);
  const one = scope.kind === 'stock' ? scope.name : '';
  const found = standouts(ctx, (s) => (one ? s === one : watch ? mine.has(s) : !scope.members || scope.members.has(s)));
  const deals = allDeals(ctx.feeds).filter((d) => (one ? d.symbol === one : watch ? mine.has(d.symbol) : !scope.members || scope.members.has(d.symbol)));
  const about = (f: FeedFiling) => (one ? filer(f, ctx) === one : watch ? mine.has(filer(f, ctx)) : !scope.members || scope.members.has(filer(f, ctx)));
  const filings = (one ? companyFilings(ctx) : filingsOfDay(ctx)).filter(about);
  const later = one ? [] : filedSince(ctx).filter(about);
  if (one && !found.length && !deals.length && !filings.length && !sessionStocks(ctx).list.some((u) => u.sym === one)) return notTraded('tape', one, ctx);
  const where = one || (watch ? 'the stocks you watch' : scope.members ? groupNoun(scope.name) : '');
  const top = found.slice(0, 12);
  const many = found.filter((s) => s.kinds.length > 1);
  const headline = one
    ? found.length
      ? `${one} stood out for ${listed(found[0].kinds)}`
      : `Nothing unusual in ${one} on ${day}`
    : found.length
      ? `${plural(found.length, 'stock')} stood out${where ? ` among the ${where.replace(/^the /, '')}` : ''}${many.length ? `; ${count(many.length)} for more than one reason` : ''}`
      : `Nothing stood out among the ${(where || 'NSE stocks').replace(/^the /, '')} on ${day}`;
  return {
    card: {
      kicker: `What stood out${one ? ` · ${one}` : ''} · ${day}`,
      accent: 'blue',
      headline,
      sub: `On ${day}: a move of 5% or more, at least ${LOUD} times the usual volume, ${HIGH}% or more delivered, a bulk or block deal, or a company filing`,
      blocks: [
        ...unknownNote(scope, 'the whole market is shown', ctx),
        ...(top.length
          ? [
              {
                type: 'viz' as const,
                viz: 'tapestrip',
                height: 60 + top.length * 24,
                data: {
                  rowLabel: 'Stock',
                  cols: [
                    { label: 'Move', sub: '%', unit: '%', signed: true, digits: 1, name: "Day's price change" },
                    { label: 'Volume', sub: '× usual', unit: '×', color: 'blue', digits: 1, name: 'Shares traded against the 20 sessions before' },
                    { label: 'Kept', sub: '%', unit: '%', color: 'saffron', digits: 0, name: 'Share of traded shares delivered' },
                    { label: 'Deals', sub: 'net ₹ Cr', unit: '₹ Cr', signed: true, digits: 1, name: 'Bulk and block deals: bought minus sold' },
                    { label: 'Filings', sub: '', unit: '', color: 'violet', digits: 0, name: 'Company filings in the list here' },
                  ],
                  rows: top.map((s) => ({ label: s.sym, mine: mine.has(s.sym), cells: [s.move, s.volume == null ? null : r2(s.volume), s.delivery, s.deals == null ? null : r2(s.deals), s.filings || null], note: `For ${listed(s.kinds)}` })),
                },
                caption: `${one ? 'Its figures on the day.' : found.length > top.length ? `The ${top.length} with the most reasons, then the most traded.` : 'All of them, the most reasons first.'} A dot: nothing here for that stock. Past volume is held for the leading stocks only.`,
              },
            ]
          : []),
        ...(one && !top.length ? ordinary(one, ctx) : []),
        ...(one || !top.length ? [] : [stockTable('Why they stand out', ['Stock', 'Reasons'], top.slice(0, 8).map((s) => ({ cells: [s.sym, listed(s.kinds)] })), ctx, '/why')]),
        ...(deals.length ? [dealRows(deals, one ? 10 : 5)] : []),
        ...(filings.length ? [{ type: 'rows' as const, title: `Company filings${one ? '' : ` on ${day}`}${filings.length > 3 ? `: 3 of ${filings.length}` : ''}`, rows: filings.slice(0, 3).map((f) => filingRow(f, ctx)) }] : []),
        ...(later.length ? [{ type: 'rows' as const, title: `Filed since that day, so no reason for its moves${later.length > 3 ? `: 3 of ${later.length}` : ''}`, rows: later.slice(0, 3).map((f) => filingRow(f, ctx)) }] : []),
        ...(watch && !mine.size ? [{ type: 'note' as const, text: 'You are not watching any stock yet. Add one from its card, then type /tape watch again.' }] : []),
        ...(one || watch ? [] : [{ type: 'note' as const, text: 'Type /tape deals or /tape filings for the full lists, or a stock after /tape.' }]),
      ],
    },
    summary: `${headline}${headline.includes(day) ? '' : ` on ${day}`}.${one || !top.length ? '' : ` ${top.slice(0, 4).map((s) => `${s.sym}: ${listed(s.kinds)}`).join('; ')}.`}${deals.length ? ` ${plural(deals.length, 'large deal')}, the biggest ${deals[0].symbol} ${crore(deals[0].valueCr)} (${deals[0].buy ? 'bought' : 'sold'} by ${clientName(deals[0].client)}).` : ''}`,
    sources: ['NSE Archives', 'NSE History', ...(filings.length || later.length ? ['NSE Filings'] : [])],
    pills: one ? [`/why ${one}`, `/deals ${one}`, '/tape'] : ['/tape deals', '/tape filings', '/volume', '/delivery'],
    ...(one ? { symbols: [one] } : {}),
    ...(found.length ? {} : { nothingToday: true }),
  };
}

/** The same measures for a stock that did not stand out. */
function ordinary(sym: string, ctx: RunContext): CardBlock[] {
  const u = sessionStocks(ctx).list.find((x) => x.sym === sym);
  if (!u) return [{ type: 'note', text: `${sym} did not trade on NSE on ${closeDay(ctx)}, or is a fund; this covers NSE companies.` }];
  const volume = snapOf(sym, ctx)?.volRatio;
  return [{ type: 'kpis', items: [{ label: 'Close', value: inr(u.close), change: u.chg }, { label: 'Volume', value: volume == null ? '—' : `${num(volume, 1)}×`, sub: 'its 20-day average' }, { label: 'Delivered', value: u.delivPct ? level(u.delivPct) : '—' }, { label: 'Traded', value: crore(u.valCr) }] }];
}


function tapeDeals(ctx: RunContext): CardPayload {
  const deals = allDeals(ctx.feeds);
  const when = deals[0] ? niceDate(ddMonYyyy(deals[0].date) || ctx.feeds.deliveryDate) : closeDay(ctx);
  const sum = (buy: boolean) => deals.filter((d) => d.buy === buy).reduce((a, d) => a + d.valueCr, 0);
  const bought = sum(true);
  const sold = sum(false);
  return {
    card: {
      kicker: `Large deals · ${when}`,
      accent: 'blue',
      headline: `${deals.length} bulk and block deals`,
      sub: deals.length ? `In ${new Set(deals.map((d) => d.symbol)).size} stocks on ${when}. The clients named bought ${crore(bought)} and sold ${crore(sold)}` : 'NSE listed none for the latest session',
      blocks: deals.length
        ? [
            dealRows(deals, 14),
            { type: 'note', text: 'A bulk deal is over 0.5% of a company\'s shares traded by one client in a day; a block deal is one large trade agreed in a separate window. NSE often names only one side, so bought and sold need not match.' },
          ]
        : [],
    },
    summary: `${deals.length} bulk and block deals on ${when}: ${crore(bought)} bought and ${crore(sold)} sold by the clients named.${deals[0] ? ` Largest: ${deals[0].symbol} ${crore(deals[0].valueCr)}, ${deals[0].buy ? 'bought' : 'sold'} by ${clientName(deals[0].client)}.` : ''}`,
    sources: ['NSE Archives'],
    pills: ['/tape', '/bulktape', '/blocktape', '/dealnet'],
    ...(deals.length ? {} : { nothingToday: true }),
  };
}

function tapeFilings(ctx: RunContext): CardPayload {
  const all = companyFilings(ctx);
  const day = all[0] ? filedOn(all[0]) : ctx.panel.asOf;
  const latest = all.filter((f) => filedOn(f) === day);
  const older = all.length - latest.length;
  return {
    card: {
      kicker: `Company filings · ${niceDate(day)}`,
      accent: 'blue',
      headline: latest.length ? `${plural(latest.length, 'company filing')} on ${niceDate(day)}` : 'No company filings in the files here',
      sub: older ? `The files here also hold ${older} older ones. They are a sample, not every filing made` : 'The files here hold a sample, not every filing made',
      blocks: latest.length ? [{ type: 'rows', title: latest.length > 15 ? `15 of ${latest.length}` : 'All of them', rows: latest.slice(0, 15).map((f) => filingRow(f, ctx)) }] : [],
    },
    summary: latest.length ? `${plural(latest.length, 'company filing')} on ${niceDate(day)} in the files here: ${latest.slice(0, 3).map((f) => f.title).join('; ')}.` : 'There are no company filings in the files here.',
    sources: ['NSE Filings'],
    pills: ['/tape', '/bse', '/tape deals'],
    ...(latest.length ? {} : { nothingToday: true }),
  };
}
