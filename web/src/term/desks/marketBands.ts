/** NSE's price bands: how far each stock may move in a day, which stocks closed at the edge, how many touch it each session, and which bands changed. */
import { candlesOf, factsOf, marketDays, stockFacts, type Candle, type FactsFile, type MarketDays } from '../../core/dataFiles';
import type { CardBlock, CardPayload, UniverseStock } from '../../types';
import { inr, level, pct, r2, toneOf } from '../format';
import { buildTag, count, crore, isFund, listed, loadHistory, niceDate, plural, quoteOf } from '../kit';
import type { RunContext } from '../terminalEngine';
import { notTraded } from './marketMovers';
import { closeDay, firstOf, groupNoun, middle, noListCard, readScope, sessionStocks, stockTable, unknownNote, type Scope } from './marketShared';

const SIZES = [2, 5, 10, 20];
const RULE = 'A price band, also called a circuit limit, is the most NSE lets a stock move in one day, up or down from the close before.';
const NONE_FIXED = 'Stocks with futures and options have no fixed band: trading pauses at 10%, then NSE widens the range.';
const YEAR = 250;

export const noFile = (what: string): CardPayload => ({ error: `${what} did not load.`, fix: 'Check your connection and try again.' });

/** Each stock's band on a past day: the newest list, with every change made after that day taken back. */
export function bandsOn(file: FactsFile, day: string): (sym: string) => number | null {
  const before = new Map<string, number>();
  const later = Object.entries(file.bandChanges || {}).filter(([date]) => date > day).sort(([a], [b]) => b.localeCompare(a));
  for (const [, rows] of later) for (const [sym, old] of rows) before.set(sym, old);
  return (sym) => before.get(sym) ?? factsOf(sym, file).band;
}

/** Whether a price is a whole number of 5-paise steps, as far as a move of two decimals can tell. */
const inFives = (price: number, slack = 0) => Math.abs(price * 20 - Math.round(price * 20)) <= 20 * slack + 1e-6;

/** NSE's smallest price step. Under ₹250 it is 1 paisa, but 5 paise on the board for small companies, whose prices are all in fives. */
const stepAt = (before: number, close = before) => (before < 250 ? (inFives(before, before * 5e-5) && inFives(close) ? 0.05 : 0.01) : before < 1000 ? 0.05 : before < 5000 ? 0.1 : before < 10000 ? 0.5 : before < 20000 ? 1 : 5);

/**
 * The band a stock closed at the edge of, or null when it closed inside it. The list is for the next session, so a move wider than the band on it
 * was made under the wider band before. A limit is cut to a whole price step, so a close at it can be that much short of the exact percent.
 */
export function closedAtBand(u: Pick<UniverseStock, 'close' | 'chg'>, band: number | null): number | null {
  const move = Math.abs(u.chg);
  if (!band || !move) return null;
  const before = u.close / (1 + u.chg / 100);
  const slack = (stepAt(before, u.close) / before) * 100 + 0.006;
  const at = (b: number) => b - move >= -0.006 && b - move <= slack;
  const then = move <= band + 0.006 ? band : SIZES.find((b) => b >= move - 0.006);
  return then && at(then) ? then : null;
}

interface Hit extends UniverseStock {
  band: number;
}
const closers = (list: UniverseStock[], file: FactsFile, ctx: RunContext): Hit[] => {
  const bandOf = bandsOn(file, ctx.panel.asOf);
  return list.flatMap((u) => {
    const band = closedAtBand(u, bandOf(u.sym));
    return band ? [{ ...u, band }] : [];
  }).sort((a, b) => b.valCr - a.valCr);
};

const hitTable = (title: string, hits: Hit[], ctx: RunContext, most = 8): CardBlock[] =>
  hits.length ? [stockTable(`${title}: ${firstOf(Math.min(most, hits.length), hits.length)}, most traded first`, ['Stock', 'Close', 'Traded', 'Band', 'Move'], hits.slice(0, most).map((u) => ({ cells: [u.sym, inr(u.close), crore(u.valCr), `${u.band}%`, pct(u.chg, 2)], tones: ['', '', '', '', toneOf(u.chg)] })), ctx, '/why')] : [];

// ─── /bands and /circuits ───────────────────────────────────────────────────

/** Touches by session over half a year, with the middle session of the past year to compare the latest with. */
function touchesChart(days: MarketDays): CardBlock[] {
  const from = Math.max(0, days.dates.length - 125);
  const usual = (v: (number | null)[]) => count(middle(v.slice(-YEAR).filter((x): x is number => x != null)) ?? 0);
  return [
    {
      type: 'viz',
      viz: 'multiline',
      height: 190,
      data: { t: days.dates.slice(from), yLabel: 'Stocks', xLabel: 'Session', series: [{ name: 'Touched upper limit', v: days.upper.slice(from), color: 'green' }, { name: 'Touched lower limit', v: days.lower.slice(from), color: 'red' }] },
      caption: `Stocks that touched a limit in each session since ${niceDate(days.dates[from])}, by NSE's list. In the middle session of the past year ${usual(days.upper)} touched the upper and ${usual(days.lower)} the lower one. The list also marks stocks with futures and options, whose range moves with the price.`,
    },
  ];
}

export async function limitsCard(id: 'bands' | 'circuits', arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'nolist') return noListCard(id, scope.name, ctx);
  const [file, days] = await Promise.all([stockFacts(buildTag(ctx)), marketDays(buildTag(ctx))]);
  if (!file || !days) return noFile("NSE's price bands");
  if (scope.kind === 'stock') return bandOfOne(id, scope, file, ctx);
  const day = closeDay(ctx);
  const { list: all, whole } = sessionStocks(ctx);
  const list = all.filter((u) => !scope.members || scope.members.has(u.sym));
  const noun = scope.members ? groupNoun(scope.name) : whole ? 'NSE companies' : 'leading NSE stocks';
  const hits = closers(list, file, ctx);
  const up = hits.filter((u) => u.chg > 0);
  const down = hits.filter((u) => u.chg < 0);
  const at = days.dates.indexOf(ctx.panel.asOf);
  const touched = at < 0 || days.upper[at] == null || scope.members ? null : { up: days.upper[at]!, down: days.lower[at]!, both: days.both?.[at] ?? 0, of: days.stocks[at]! };
  const closed = `${up.length} closed at the upper limit and ${down.length} at the lower`;
  const headline = id === 'bands' && touched ? `${count(touched.up)} stocks touched their upper price limit, ${count(touched.down)} their lower` : hits.length ? `${plural(hits.length, 'stock')} closed at ${hits.length === 1 ? 'its' : 'their'} price limit: ${up.length} up, ${down.length} down` : 'No stock closed at its price limit';
  const sub = touched ? (id === 'bands' ? `On ${day}, of ${count(touched.of)} stocks and funds traded on NSE. ${closed}` : `On ${day}, of ${count(list.length)} ${noun}. During the day ${count(touched.up)} touched the upper limit and ${count(touched.down)} the lower`) : `On ${day}, of ${count(list.length)} ${noun}`;
  const dots = hits.filter((u) => u.hi52).slice(0, 80).map((u, i) => ({ label: u.sym, x: r2((u.close / u.hi52! - 1) * 100), size: u.valCr, color: u.chg > 0 ? 'green' : 'red', note: `${pct(u.chg, 2)} on the day`, tag: i < 5 }));
  const sides = touched && id === 'bands' ? touched : { up: up.length, down: down.length, both: 0 };
  const split: CardBlock[] = id === 'bands'
    ? [{ type: 'viz', viz: 'donut', height: 165, data: { centre: count(sides.up + sides.down - sides.both), centreLabel: touched ? 'touched one' : 'at a limit', nameLabel: touched ? 'Touched its' : 'Closed at its', valueLabel: 'Stocks', unit: '', items: [{ label: sides.both ? 'Upper only' : 'Upper limit', value: sides.up - sides.both, color: 'green' }, { label: sides.both ? 'Lower only' : 'Lower limit', value: sides.down - sides.both, color: 'red' }, ...(sides.both ? [{ label: 'Both in one day', value: sides.both, color: 'saffron' }] : [])] }, caption: touched ? `Stocks that touched a limit on ${day}, by NSE's list. One that touched both is counted once.` : `Stocks that closed at a limit on ${day}.` }]
    : [{ type: 'viz', viz: 'butterfly', height: 170, data: { left: 'Down', right: 'Up', unit: 'stocks', yLabel: 'Band, %', xLabel: 'Stocks', rows: SIZES.map((b) => ({ strike: b, left: down.filter((u) => u.band === b).length, right: up.filter((u) => u.band === b).length })) }, caption: `Stocks that closed at their limit on ${day}, by the size of their band: down on the left, up on the right.` }];
  return {
    card: {
      kicker: `Price limits · ${scope.members ? `${scope.name} · ` : ''}${day}`,
      accent: 'saffron',
      headline,
      sub,
      blocks: [
        ...unknownNote(scope, 'the whole of NSE is shown', ctx),
        ...(sides.up + sides.down ? split : []),
        ...(touched ? touchesChart(days) : []),
        ...hitTable('Closed at the upper limit', up, ctx),
        ...hitTable('Closed at the lower limit', down, ctx),
        ...(id === 'circuits' && dots.length > 4
          ? [{ type: 'viz' as const, viz: 'strip', height: 170, data: { xLabel: 'Below the 52-week high', unit: '%', digits: 0, sizeLabel: 'Bigger dot: more traded', legend: [['Up', 'green'], ['Down', 'red']], rows: [{ label: 'Closed at a limit', points: dots }] }, caption: `How far ${dots.length < hits.length ? `${dots.length} of the ${hits.length} closed` : 'each of them closed'} below the highest close of the past year. Right: near the high.` }]
          : []),
        { type: 'note', text: `${RULE} At the upper limit there are buyers but hardly anyone selling; at the lower one it is the other way round. ${NONE_FIXED} The bands are NSE's list of ${niceDate(file.dates.band!)}.` },
      ],
    },
    summary: `${headline} on ${day}${touched ? '' : `, of ${count(list.length)} ${noun}`}.${id === 'bands' && touched ? ` ${closed}.` : touched ? ` ${count(touched.up)} touched the upper and ${count(touched.down)} the lower limit during the day.` : ''}${hits.length ? ` Most traded of those that closed there: ${listed(hits.slice(0, 4).map((u) => `${u.sym} (${pct(u.chg, 2)})`))}.` : ''}`,
    sources: ['NSE price bands', 'NSE daily files'],
    pills: [id === 'bands' ? '/circuits' : '/bands', '/pricebands', '/bandchanges', '/movers'],
    _dataDate: ctx.panel.asOf,
    ...(up.length && down.length ? {} : { nothingToday: true }),
  };
}

// ─── One stock ──────────────────────────────────────────────────────────────

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Whether NSE's mark for a touched limit is one. For stocks without a fixed band it marks days on which the price hardly moved, so the day's
 * highest or lowest price has to be at 2%, 5%, 10% or 20% as well.
 */
function atEdge(c: Candle, before: number | undefined): boolean {
  if (!c.band || !before) return false;
  const reached = ((c.band === 'up' ? c.high : 2 * before - c.low) / before - 1) * 100;
  return SIZES.some((b) => reached <= b + 0.05 && reached >= b - (Math.max(0.05, stepAt(before)) / before) * 100 - 0.05);
}
const changeWords = (was: number, now: number) => (now ? (was ? `${was}% to ${now}%` : `no fixed band to ${now}%`) : `${was}% to no fixed band`);

async function bandOfOne(id: string, scope: Scope, file: FactsFile, ctx: RunContext): Promise<CardPayload> {
  const sym = scope.name;
  const q = quoteOf(sym, ctx);
  const f = factsOf(sym, file);
  if (!q || q.exchange === 'BSE' || f.band == null) return q && q.exchange === 'NSE' ? noBand(sym, file, ctx) : notTraded(id, sym, ctx);
  await loadHistory(sym, ctx);
  const candles = (await candlesOf(sym, ctx.panel, YEAR)) || [];
  const day = niceDate(q.date);
  const hit = q.traded ? closedAtBand(q, bandsOn(file, q.date)(sym)) : null;
  const edge = (side: 1 | -1) => {
    const step = stepAt(q.close);
    const exact = (q.close * (1 + (side * f.band!) / 100)) / step;
    return (side > 0 ? Math.floor(exact + 1e-6) : Math.ceil(exact - 1e-6)) * step;
  };
  const before = new Map(candles.map((c, i) => [c.date, candles[i - 1]?.close]));
  const touches = f.band ? candles.filter((c) => atEdge(c, before.get(c.date))) : [];
  const up = touches.filter((c) => c.band === 'up').length;
  const down = touches.length - up;
  const sessions = (n: number) => (n ? plural(n, 'session') : 'none');
  const often = f.band && candles.length ? `Of its ${plural(candles.length, 'session')} since ${niceDate(candles[0].date)}, it touched ${touches.length ? `the upper limit in ${sessions(up)} and the lower limit in ${sessions(down)}` : 'a price limit in none'}` : '';
  const derivatives = f.limitShares != null;
  const headline = hit ? `${sym} closed at its ${hit}% ${q.chg > 0 ? 'upper' : 'lower'} price limit` : f.band ? `${sym} may move ${f.band}% in a day` : `${sym} has no fixed price limit`;
  const sub = f.band ? `Up to ${inr(edge(1))} or down to ${inr(edge(-1))} in the next session, from its close of ${inr(q.close)} on ${day}` : `${derivatives ? 'It has futures and options, so trading pauses at 10% and NSE then widens the range' : 'NSE lists it without a band'}. It closed at ${inr(q.close)} on ${day}`;
  const months = [...new Set(candles.map((c) => c.date.slice(0, 7)))].map((m) => ({ m, up: touches.filter((c) => c.date.startsWith(m) && c.band === 'up').length, down: touches.filter((c) => c.date.startsWith(m) && c.band === 'down').length }));
  const recent = touches.slice(-8).reverse();
  const changes = Object.entries(file.bandChanges || {}).flatMap(([date, rows]) => rows.filter(([s]) => s === sym).map(([, was, now]) => ({ date, was, now }))).reverse();
  return {
    card: {
      kicker: `${sym} · ${q.name} · Price band`,
      accent: hit || (f.band && f.band <= 5) ? 'saffron' : 'blue',
      headline,
      sub,
      blocks: [
        ...unknownNote(scope, `this is about ${sym} only`, ctx),
        { type: 'kpis', items: [{ label: 'Band', value: f.band ? `${f.band}%` : 'None fixed', sub: `list of ${niceDate(file.dates.band!)}` }, ...(f.band ? [{ label: 'Upper limit', value: inr(edge(1)), sub: 'next session' }, { label: 'Lower limit', value: inr(edge(-1)), sub: 'next session' }] : []), { label: 'Last move', value: pct(q.chg, 2), sub: day }] },
        ...(touches.length
          ? [
              { type: 'viz' as const, viz: 'combo', height: 190, data: { unit: '', bars: ['Upper limit', 'Lower limit'], barColors: ['green', 'red'], stacked: true, yLabel: 'Sessions', xLabel: 'Month', items: months.map(({ m, up: u, down: d }) => ({ label: `${MONTH_NAMES[+m.slice(5) - 1]} ${m.slice(2, 4)}`, bars: [u, d] })) }, caption: `Sessions in which ${sym} touched a price limit, by month.` },
              { type: 'table' as const, title: `Last times it touched a limit: ${firstOf(recent.length, touches.length)}`, headers: ['Date', 'Limit', 'Close', 'Day'], rows: recent.map((c) => { const was = before.get(c.date); const move = was ? (c.close / was - 1) * 100 : null; return { cells: [niceDate(c.date), c.band === 'up' ? 'Upper' : 'Lower', inr(c.close), pct(move, 2)], tones: ['', c.band!, '', toneOf(move)] }; }) },
            ]
          : []),
        ...(changes.length ? [{ type: 'rows' as const, title: 'Its band changed', rows: changes.map((c) => ({ title: `From ${changeWords(c.was, c.now)}`, sub: niceDate(c.date), badge: c.now && (c.now < c.was || !c.was) ? 'Narrower' : 'Wider', badgeTone: c.now && (c.now < c.was || !c.was) ? 'warn' : 'up' })) }] : []),
        { type: 'note', text: `${often ? `${often}. ` : ''}${RULE} ${f.band ? `The limits above are its close plus and minus ${f.band}%, to a whole price step.` : ''}`.trim() },
      ],
    },
    summary: `${headline}. ${sub}.${often ? ` ${often}.` : ''}`,
    sources: ['NSE price bands', 'NSE daily files'],
    pills: [`/why ${sym}`, `/riskflags ${sym}`, '/pricebands', '/circuits'],
    symbols: [sym],
    _dataDate: q.date,
  };
}

const noBand = (sym: string, file: FactsFile, ctx: RunContext): CardPayload => ({
  card: {
    kicker: `${sym} · Price band`,
    accent: 'blue',
    headline: `NSE's band list of ${niceDate(file.dates.band!)} does not name ${sym}`,
    sub: `It closed at ${inr(quoteOf(sym, ctx)!.close)} on ${niceDate(quoteOf(sym, ctx)!.date)}`,
    blocks: [{ type: 'note', text: RULE }],
  },
  summary: `NSE's list of price bands of ${niceDate(file.dates.band!)} does not name ${sym}.`,
  sources: ['NSE price bands'],
  pills: [`/quote ${sym}`, '/pricebands'],
  symbols: [sym],
});

// ─── /pricebands ────────────────────────────────────────────────────────────

const COLORS: Record<number, string> = { 2: 'red', 5: 'saffron', 10: 'violet', 20: 'blue', 0: 'muted' };
const bandName = (b: number) => (b ? `${b}%` : 'None fixed');

/** How many stocks may move how far, and how little of the trading is in the tightly held ones. */
export async function pricebandsCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'nolist') return noListCard('pricebands', scope.name, ctx);
  const file = await stockFacts(buildTag(ctx));
  if (!file?.dates.band) return noFile("NSE's price bands");
  if (scope.kind === 'stock') return bandOfOne('pricebands', scope, file, ctx);
  const on = niceDate(file.dates.band);
  const list = sessionStocks(ctx).list.flatMap((u) => { const band = factsOf(u.sym, file).band; return band == null || (scope.members && !scope.members.has(u.sym)) ? [] : [{ ...u, band }]; });
  const noun = scope.members ? groupNoun(scope.name) : 'companies that traded on NSE';
  const money = list.reduce((a, u) => a + u.valCr, 0);
  const groups = [20, 10, 5, 2, 0].map((band) => { const part = list.filter((u) => u.band === band); return { band, n: part.length, money: part.reduce((a, u) => a + u.valCr, 0), part }; }).filter((g) => g.n);
  const tight = list.filter((u) => u.band === 2 || u.band === 5);
  const share = (n: number, of: number) => (of ? (n / of) * 100 : 0);
  const tightMoney = share(tight.reduce((a, u) => a + u.valCr, 0), money);
  const common = [...groups].sort((a, b) => b.n - a.n)[0];
  const headline = tight.length ? `${count(tight.length)} of ${count(list.length)} ${noun} may move 5% or less in a day` : `None of the ${count(list.length)} ${noun} is held to 5% or less a day`;
  return {
    card: {
      kicker: `Price bands · ${scope.members ? `${scope.name} · ` : ''}list of ${on}`,
      accent: 'blue',
      headline,
      sub: `${common.band ? `Most common: ${common.band}%` : 'Most have no fixed band'} (${plural(common.n, 'stock')}). The tightly held ones made ${level(tightMoney)} of the money traded on ${closeDay(ctx)}`,
      blocks: [
        ...unknownNote(scope, 'the whole of NSE is shown', ctx),
        { type: 'viz', viz: 'donut', height: 190, data: { centre: count(list.length), centreLabel: 'stocks', nameLabel: 'May move in a day', valueLabel: 'Stocks', unit: '', items: groups.map((g) => ({ label: bandName(g.band), value: g.n, color: COLORS[g.band] })) }, caption: `Stocks by price band, NSE's list of ${on}. None fixed: stocks with futures and options.` },
        { type: 'viz', viz: 'groupbars', height: 190, data: { unit: '%', yLabel: 'Share', xLabel: 'Price band', series: ['Of the stocks', 'Of the money traded'], items: groups.map((g) => ({ label: bandName(g.band), values: [r2(share(g.n, list.length)), r2(share(g.money, money))] })) }, caption: `Each band's share of the stocks, beside its share of the ${crore(money)} traded on ${closeDay(ctx)}.` },
        ...(tight.length ? [stockTable(`Most traded stocks held to 5% or less: ${firstOf(Math.min(8, tight.length), tight.length)}`, ['Stock', 'Band', 'Traded', 'Move'], tight.sort((a, b) => b.valCr - a.valCr).slice(0, 8).map((u) => ({ cells: [u.sym, `${u.band}%`, crore(u.valCr), pct(u.chg, 2)], tones: ['', 'warn', '', toneOf(u.chg)] })), ctx, '/pricebands')] : []),
        { type: 'note', text: `${RULE} NSE narrows it for stocks that swing wildly or are under watch, and then buyers or sellers can be missing for days. ${NONE_FIXED} Type /pricebands and a stock for its own limits.` },
      ],
    },
    summary: `${headline}, by NSE's list of ${on}. By band: ${listed(groups.map((g) => `${bandName(g.band).toLowerCase()} ${count(g.n)}`))}. The stocks held to 5% or less made ${level(tightMoney)} of the money traded on ${closeDay(ctx)}.`,
    sources: ['NSE price bands', 'NSE daily files'],
    pills: ['/circuits', '/bandchanges', '/bands', '/foban'],
  };
}

// ─── /bandchanges ───────────────────────────────────────────────────────────

/** The stocks whose band NSE made narrower or wider, newest day first. */
export async function bandChangesCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'nolist') return noListCard('bandchanges', scope.name, ctx);
  const file = await stockFacts(buildTag(ctx));
  if (!file?.dates.band) return noFile("NSE's price bands");
  if (scope.kind === 'stock') return bandOfOne('bandchanges', scope, file, ctx);
  const days = Object.entries(file.bandChanges || {}).map(([date, rows]) => ({ date, rows: rows.filter(([s]) => !scope.members || scope.members.has(s)) })).sort((a, b) => b.date.localeCompare(a.date));
  if (!days.length) return noFile('The list of changed price bands');
  const narrower = ([, was, now]: [string, number, number]) => now > 0 && (now < was || !was);
  const since = niceDate(days[days.length - 1].date);
  const span = days.length > 1 ? `from ${since} to ${niceDate(days[0].date)}` : `on ${since}`;
  const all = days.flatMap((d) => d.rows.map((r) => ({ date: d.date, sym: r[0], was: r[1], now: r[2], tight: narrower(r) })));
  const tight = all.filter((x) => x.tight).length;
  const who = scope.members ? ` among the ${groupNoun(scope.name)}` : '';
  const headline = all.length ? `NSE changed ${plural(all.length, 'price band')} ${span}: ${tight} narrower, ${all.length - tight} wider` : `NSE changed no price band${who} ${span}`;
  const bands = [20, 10, 5, 2, 0].map((b) => ({ b, n: Object.keys(file.stocks).filter((s) => (!scope.members || scope.members.has(s)) && !isFund(s, ctx) && factsOf(s, file).band === b).length })).filter((x) => x.n);
  const held = bands.reduce((a, x) => a + x.n, 0);
  return {
    card: {
      kicker: `Price-band changes · ${days.length > 1 ? `to ${niceDate(days[0].date)}` : since}`,
      accent: 'saffron',
      headline,
      sub: all.length ? `${scope.members ? `${groupNoun(scope.name)[0].toUpperCase()}${groupNoun(scope.name).slice(1)}. ` : ''}A narrower band slows a stock that swings wildly; a wider one is given back when it calms down` : `The record here starts on ${since}`,
      blocks: [
        ...unknownNote(scope, 'every change is shown', ctx),
        ...(days.length > 1 && all.length ? [{ type: 'viz' as const, viz: 'stackcal', height: 200, data: { noun: 'changes', keys: [{ label: 'Narrower', color: 'saffron' }, { label: 'Wider', color: 'blue' }], days: days.map((d) => { const n = d.rows.filter(narrower).length; return { date: d.date, values: [n, d.rows.length - n] }; }).reverse() }, caption: 'Price bands changed on each day. Dashed: no list for that day.' }] : []),
        ...(all.length ? [stockTable(`Changed: ${firstOf(Math.min(15, all.length), all.length)}, newest first`, ['Stock', 'Was', 'Now', 'From'], all.slice(0, 15).map((x) => ({ cells: [x.sym, bandName(x.was), bandName(x.now), niceDate(x.date)], tones: ['', '', x.tight ? 'warn' : 'up', ''] })), ctx, '/pricebands')] : []),
        { type: 'viz', viz: 'donut', height: 190, data: { centre: count(held), centreLabel: 'stocks', nameLabel: 'May move in a day', valueLabel: 'Stocks', unit: '', items: bands.map((x) => ({ label: bandName(x.b), value: x.n, color: COLORS[x.b] })) }, caption: `The bands after the changes: ${scope.members ? groupNoun(scope.name) : 'NSE companies'}, list of ${niceDate(file.dates.band)}.` },
        { type: 'note', text: `${RULE} ${NONE_FIXED} The record here starts on ${since}.` },
      ],
    },
    summary: `${headline}.${all.length ? ` Newest: ${listed(all.slice(0, 5).map((x) => `${x.sym} from ${changeWords(x.was, x.now)}`))}.` : ''}`,
    sources: ['NSE price bands'],
    pills: ['/pricebands', '/circuits', '/riskflags', '/regmap'],
    ...(all.length ? {} : { nothingToday: true }),
  };
}
