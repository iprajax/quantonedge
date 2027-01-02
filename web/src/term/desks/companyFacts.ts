/** What the prices, lists and feeds say about one stock: who it is, where it stands, and how it scores. */
import { indexReturn } from '../../core/indexHistory';
import { formatNewsTime } from '../../core/marketRefresher';
import { MIN_CLOSES } from '../../core/stockHistory';
import type { CardBlock, CardPayload, CardRow, TableRow } from '../../types';
import { inr, level, pct, r2, toneOf } from '../format';
import {
  crore, industryOf, isFund, listed, loadHistory, niceDate, note, olderPrice, plural, quoteOf, sectorOf, sentence, seriesOf,
  shortHistory, snapOf, volatilityOf, type Sector, type Series, type Snap,
} from '../kit';
import { maxDrawdown, mean, sma, spanReturn, spanStart } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { clientName, dealRow, dealsOf, nameOf } from './askDesk';
import { asShown, historyOf, type Asked } from './companyBase';
import { hasMoney, moneyBlocks, moneyLines, moneyOf, moneyPlaces, moneyWords, MONEY_SOURCES, placesNote } from './companyMoney';
import { filingWords, wireAbout } from './companyWire';

const SIZE_LISTS: [string, string][] = [
  ['Nifty 50', '50 of the largest'],
  ['Nifty Next 50', 'the 50 after the Nifty 50'],
  ['Nifty Midcap 150', 'mid-sized companies'],
  ['Nifty Smallcap 250', 'smaller companies'],
];
const sizeOf = (sym: string, ctx: RunContext) => SIZE_LISTS.find(([list]) => ctx.panel.indexMembers?.[list]?.includes(sym));
const closedAt = (s: Snap, ctx: RunContext) => `${inr(s.last)}${s.stale ? ` (${olderPrice(s, ctx).mark})` : ` on ${niceDate(s.date)} (${pct(s.r1d, 2)})`}`;

// ─── Who it is ──────────────────────────────────────────────────────────────

/** Everything the exchange directory and NSE's lists say about a company. */
export async function profileCard({ sym, ctx }: Asked): Promise<CardPayload> {
  const u = ctx.universe?.bySymbol.get(sym);
  const q = quoteOf(sym, ctx);
  const s = seriesOf(ctx.panel, sym);
  const name = u?.name || s?.name || sym;
  const industry = industryOf(sym, ctx);
  const size = sizeOf(sym, ctx);
  const ipo = ctx.feeds.ipo?.listed.find((x) => x.symbol === sym);
  const { filings, news } = wireAbout(sym, ctx);
  const traded = (ctx.universe?.list || []).filter((x) => x.ex !== 'BSE' && x.valCr > 0 && !x.fund);
  const fund = isFund(sym, ctx);
  const rank = q?.traded && q.exchange === 'NSE' && !fund ? traded.filter((x) => x.valCr > q.turnoverCr).length + 1 : null;
  const earlier = (ctx.universe?.formerNames || []).filter(([code]) => code === sym).map(([, was]) => was);
  const codes = Object.entries(ctx.universe?.renamed || {}).filter(([, now]) => now === sym).map(([was]) => was);
  const rows: TableRow[] = [
    [fund ? 'Fund' : 'Company', name],
    ...(earlier.length ? [['Earlier name', listed(earlier)]] : []),
    ['Trades on', u?.ex === 'BSE' ? 'BSE only' : u?.ex === 'NSE+BSE' ? 'NSE and BSE' : 'NSE'],
    [u?.ex === 'BSE' ? 'Code' : 'NSE code', `${sym}${codes.length ? ` (was ${listed(codes)})` : ''}`],
    ...(u?.bseCode ? [['BSE number', u.bseCode]] : []),
    ...(fund ? [] : [['Industry', industry || 'Not given: NSE names one only for the leading companies'],
    ['Size', size ? `In the ${size[0]}: ${size[1]}` : 'In none of the Nifty 50, Next 50, Midcap 150 or Smallcap 250']]),
    ...(q ? [['Last close', `${inr(q.close)} on ${niceDate(q.date)}${q.traded ? ` (${pct(q.chg, 2)})` : ', not traded that day'}`]] : []),
    ...(rank ? [['Traded that day', `${crore(q!.turnoverCr)}, number ${rank.toLocaleString('en-IN')} of ${traded.length.toLocaleString('en-IN')} NSE companies by money traded`]] : []),
    ...(ipo ? [['Came to market', `${niceDate(ipo.listed)} at ${inr(ipo.issue)} a share (${ipo.board === 'SME' ? 'SME' : 'main board'} IPO)`]] : []),
    ['Prices held here', s ? `${niceDate(s.dates[0])} to ${niceDate(s.dates[s.dates.length - 1])}, ${s.close.length} sessions` : 'The latest close only'],
  ].map((cells) => ({ cells, tones: ['', ''] }));
  const money = await moneyOf(sym, ctx);
  const lines = await moneyLines(money, ctx);
  rows.splice(-1, 0, ...lines.map((l) => ({ cells: [l.label, `${l.value}${l.value === '—' ? '' : ','} ${l.sub}`.replace(/^— /, '').replace(/^(None), (NSE|no)/, '$1: $2')], tones: ['', l.tone] })));
  const worth = sentence(moneyWords(money));
  const who = fund ? `${name} is a fund whose units trade like a share` : `${name} is ${industry ? `in ${industry}` : 'a listed company'}${size ? ` and one of the ${size[0]}` : ''}`;
  return {
    card: {
      kicker: `Who it is · ${sym}`,
      accent: 'blue',
      headline: who,
      sub: q ? `${inr(q.close)} on ${niceDate(q.date)}. ${named(filings.length, news.length)} in the latest feeds` : 'From the NSE and BSE directory',
      tone: 'blue',
      blocks: [
        { type: 'table', title: 'The facts', headers: ['Fact', sym], rows },
        ...wireRows(sym, ctx, 3),
        note(fund ? 'What the fund holds, its costs and its size are not on the website. Its fund house publishes them each month.' : `What the company sells and who works there are not on the website. Its annual report has them.${lines.length ? '' : ` Market value, P/E, results and dividends here come from NSE, and none of them covers ${sym}.`}`),
      ],
    },
    summary: `${who}. ${q ? `It closed at ${inr(q.close)} on ${niceDate(q.date)}. ` : ''}${worth ? `${worth}. ` : ''}${fund ? 'What it holds' : 'What it sells'} is not on the website.`,
    sources: ['NSE and BSE directory', 'NSE industry and index lists', ...(lines.length ? MONEY_SOURCES : [])],
    symbols: [sym],
    pills: [`/quote ${sym}`, `/snapshot ${sym}`, `/memberships ${sym}`, `/filings ${sym}`, `/peers ${sym}`],
    ...(q ? { _dataDate: q.date } : {}),
  };
}

/** Headlines and filings that name the stock, in one list. Nothing when there are none. */
export function wireRows(sym: string, ctx: RunContext, max: number): CardBlock[] {
  const { filings, news } = wireAbout(sym, ctx);
  const rows: CardRow[] = [
    ...filings.slice(0, max).map((f) => ({ title: filingWords(f, sym, ctx).subject, sub: `${f.source} · ${formatNewsTime(f.pubDate)}`, badge: 'Filing', badgeTone: 'blue', action: f.link })),
    ...news.slice(0, max).map((n) => ({ title: n.title, sub: `${n.source} · ${formatNewsTime(n.pubDate)}`, badge: 'News', badgeTone: 'violet', action: n.link })),
  ];
  return rows.length ? [{ type: 'rows', title: `Lately, on ${nameOf(sym, ctx)}`, rows }] : [];
}

const PERIODS = [['1 week', '1W', 'r1w'], ['1 month', '1M', 'r1m'], ['3 months', '3M', 'r3m'], ['6 months', '6M', 'r6m'], ['1 year', '1Y', 'r1y']] as const;

/** Where the price stands: in its year's range, against its averages, its sector and the market. */
export async function snapshotCard({ sym, ctx }: Asked): Promise<CardPayload> {
  const held = historyOf(sym, 'The place in the year, averages and returns', ctx);
  const money = await moneyOf(sym, ctx);
  const business = await moneyBlocks(money, 'The company behind the price', ctx);
  if ('card' in held) {
    const { card } = held;
    return business.length ? { ...card, card: { ...card.card!, blocks: [...card.card!.blocks, ...business] }, sources: [...card.sources!, ...MONEY_SOURCES] } : card;
  }
  const s = held.snap;
  const index = sectorOf(sym, ctx)?.index ?? null;
  const against = [...(index ? [index] : []), 'Nifty 50'];
  const worth = sentence(moneyWords(money));
  const place = s.hi > s.lo ? ((s.last - s.lo) / (s.hi - s.lo)) * 100 : 50;
  const span = s.hi52 == null ? `since ${niceDate(s.since)}` : 'of the past year';
  const where = s.last === s.lo ? `its lowest close ${span}` : s.last === s.hi ? `its highest close ${span}` : place < 1 ? `just above its lowest close ${span}` : place > 99 ? `just below its highest close ${span}` : `${Math.round(place)}% of the way from the lowest to the highest close ${span}`;
  const returns = PERIODS.map(([label, key, k]) => ({ label, key, values: [s[k], ...against.map((name) => indexReturn(ctx.panel, name, key))] }));
  const drawn = returns.filter((r) => r.values.every((v) => v != null)).slice(1);
  const names = [sym, ...against.map((n) => n.replace(/^Nifty (?!50$)/, ''))];
  const avg = (label: string, v: number | null) => ({ label, value: v == null ? '—' : inr(v), sub: v == null ? shortHistory(s) : `price is ${Math.abs((s.last / v - 1) * 100).toFixed(1)}% ${s.last >= v ? 'above' : 'below'}` });
  return {
    card: {
      kicker: `On one screen · ${sym} · ${niceDate(s.date)}`,
      accent: 'blue',
      headline: `${sym} ${inr(s.last)}: ${where}`,
      sub: `${s.stale ? olderPrice(s, ctx).note : `${pct(s.r1d, 2)} on ${niceDate(s.date)}.`} Lowest ${inr(s.lo)}, highest ${inr(s.hi)}`,
      tone: toneOf(s.r1d) || 'blue',
      blocks: [
        { type: 'gauge', title: `Place in the range ${span}`, value: Math.round(place), label: place < 20 ? 'near the low' : place < 40 ? 'in the lower part' : place <= 60 ? 'around the middle' : place <= 80 ? 'in the upper part' : 'near the high', sub: `${inr(s.last)}, ${Math.abs((s.last / s.hi - 1) * 100).toFixed(1)}% below the high`, left: 'Low', right: 'High' },
        { type: 'kpis', items: [avg('50-day average', s.sma50), avg('200-day average', s.sma200), { label: 'Traded', value: s.turnoverCr == null ? '—' : crore(s.turnoverCr), sub: s.volRatio == null ? undefined : `${s.volRatio.toFixed(1)} times its usual volume` }, { label: 'Taken to delivery', value: level(s.deliveryPct), sub: s.deliveryPct == null ? 'Not published for it' : 'bought to keep, not resold the same day' }] },
        ...business,
        {
          type: 'table',
          title: 'Return over each period',
          headers: ['Period', ...names],
          rows: returns.map((r) => ({ cells: [r.label, ...r.values.map((v) => pct(v))], tones: ['', ...r.values.map((v) => toneOf(v))] })),
        },
        ...(drawn.length > 1 ? [{ type: 'viz' as const, viz: 'groupbars', height: 210, data: { unit: '%', yLabel: 'Return (%)', series: names, items: drawn.map((r) => ({ label: r.label, values: r.values.map((v) => r2(v!)) })) }, caption: `${sym} beside ${index ? 'its sector index and ' : ''}the market.` }] : []),
        note(`An average is the mean close of that many sessions. A price above it has lately done better than its own recent past.${s.r1y == null ? ` Its ${shortHistory(s)}, so longer figures do not exist.` : ''}`),
      ],
    },
    summary: `${sym} closed at ${inr(s.last)} on ${niceDate(s.date)}, ${where}. One year: ${pct(s.r1y)}${index ? `, against ${pct(indexReturn(ctx.panel, index, '1Y'))} for ${index}` : ''} and ${pct(indexReturn(ctx.panel, 'Nifty 50', '1Y'))} for the Nifty 50.${worth ? ` ${worth}.` : ''}`,
    sources: ['NSE closing prices', 'NSE delivery', 'NSE index closes', ...(hasMoney(money) ? MONEY_SOURCES : [])],
    symbols: [sym],
    pills: [`/quote ${sym}`, `/ta ${sym}`, `/peers ${sym}`, `/scorecard ${sym}`, `/profile ${sym}`],
    _dataDate: s.date,
  };
}

// ─── Lists it is in ─────────────────────────────────────────────────────────

export function membershipsCard({ sym, ctx }: Asked): CardPayload {
  const family = (name: string) => (name.startsWith('Nifty Dividend') ? 'Dividend' : 'Size');
  const lists = [
    ...Object.entries(ctx.panel.indexMembers || {}).map(([name, members]) => ({ name, members, family: family(name) })),
    ...Object.entries(ctx.panel.sectorMembers || {}).filter(([name]) => name.startsWith('Nifty ')).map(([name, members]) => ({ name, members, family: /Commodities|PSE|Infrastructure|Energy/.test(name) ? 'Theme' : 'Sector' })),
  ];
  const mine = lists.filter((l) => l.members.includes(sym)).map((l) => ({ ...l, year: indexReturn(ctx.panel, l.name, '1Y'), day: ctx.panel.indices[l.name]?.chg ?? null }));
  const own = snapOf(sym, ctx)?.r1y ?? null;
  const industry = industryOf(sym, ctx);
  const day = ctx.panel.indices['Nifty 50']?.date || ctx.panel.asOf;
  const headline = mine.length ? `${sym} is in ${mine.length} of the ${lists.length} NSE index lists held here` : `${sym} is in none of the ${lists.length} NSE index lists held here`;
  const bars = [...mine.filter((l) => l.year != null).map((l) => ({ label: l.name.replace(/^Nifty (?!50$)/, '').replace('Dividend Opportunities', 'Div Opps'), value: asShown(l.year!), note: l.name })), ...(own != null ? [{ label: sym, value: asShown(own), tone: 'flat', note: 'The stock itself' }] : [])].sort((a, b) => b.value - a.value);
  return {
    card: {
      kicker: `Index memberships · ${sym}`,
      accent: 'blue',
      headline,
      sub: mine.length ? `${listed(mine.map((l) => l.name))}${industry ? `. NSE industry: ${industry}` : ''}` : `The lists are of the larger companies.${industry ? ` NSE industry: ${industry}` : ''}`,
      tone: 'blue',
      blocks: [
        ...(mine.length
          ? [{ type: 'table' as const, title: `Lists with ${sym}, and how each index did to ${niceDate(day)}`, headers: ['Index', 'Stocks', 'Day', '1 year'], rows: mine.map((l) => ({ cells: [l.name, String(l.members.length), pct(l.day, 2), pct(l.year)], tones: ['', '', toneOf(l.day), toneOf(l.year)], action: l.family === 'Dividend' || l.family === 'Size' ? `/chart ${l.name}` : `/peers ${l.name}` })) }]
          : []),
        ...(bars.length > 1 ? [{ type: 'viz' as const, viz: 'divbars', height: 60 + bars.length * 24, data: { unit: '%', digits: 1, xLabel: 'Return over one year', yLabel: 'Index', legend: ['Up', 'Down', sym], items: bars }, caption: `One-year return of each index${own != null ? `, and of ${sym}` : ''}.` }] : []),
        note(`NSE has many more indices. Member lists are held here for ${lists.length}: five by size and dividend, the rest by sector. Joining or leaving an index makes the funds that copy it buy or sell.`),
      ],
    },
    summary: `${headline}${mine.length ? `: ${listed(mine.map((l) => l.name))}` : ''}.`,
    sources: ['NSE index member lists', 'NSE index closes'],
    symbols: [sym],
    pills: [`/peers ${sym}`, `/profile ${sym}`, `/snapshot ${sym}`, '/sectorboard'],
    _dataDate: day,
  };
}

// ─── One page ───────────────────────────────────────────────────────────────

export async function mindmapCard({ sym, ctx }: Asked): Promise<CardPayload> {
  const held = historyOf(sym, 'A map of price, risk and peers', ctx);
  if ('card' in held) return held.card;
  const s = held.snap;
  const sector = sectorOf(sym, ctx);
  await loadSector(sector, ctx);
  const size = sizeOf(sym, ctx);
  const industry = industryOf(sym, ctx);
  const { filings, news } = wireAbout(sym, ctx);
  const deals = dealsOf(sym, ctx);
  const leaf = (name: string, value: string, tone = '', detail = '') => ({ name, value, tone, detail });
  const peers = peersOf(sym, sector, ctx).filter((p) => p.sym !== sym).slice(0, 4);
  const branches = [
    { name: 'Price', color: 'blue', children: [leaf('Close', inr(s.last), '', `On ${niceDate(s.date)}`), leaf('Day', pct(s.r1d, 2), toneOf(s.r1d)), leaf(s.hi52 == null ? 'Highest held' : 'Year high', inr(s.hi), '', `${pct((s.last / s.hi - 1) * 100)} from it`), leaf(s.lo52 == null ? 'Lowest held' : 'Year low', inr(s.lo), '', `${pct((s.last / s.lo - 1) * 100)} from it`)] },
    { name: 'Trend', color: 'green', children: [leaf('3 months', pct(s.r3m), toneOf(s.r3m)), leaf('1 year', pct(s.r1y), toneOf(s.r1y), shortHistory(s)), leaf('200-day avg', s.sma200 == null ? '—' : inr(s.sma200), s.sma200 == null ? '' : s.last >= s.sma200 ? 'up' : 'down', s.sma200 == null ? shortHistory(s) : `Price is ${s.last >= s.sma200 ? 'above' : 'below'} it`)] },
    { name: 'Risk', color: 'saffron', children: [leaf('Yearly swing', level(s.volAnn), '', 'Volatility: how widely the price moves in a year'), leaf('Deepest fall', pct(s.maxDd), s.maxDd == null ? '' : 'down', 'From a high, in the past year'), leaf('Delivered', level(s.deliveryPct), '', 'Share of the day’s trades taken to keep')] },
    { name: 'Where it sits', color: 'violet', children: [leaf('Industry', industry || 'not given'), leaf('Size', size ? size[0] : 'outside the big lists'), ...(sector?.index ? [leaf(sector.index.replace(/^Nifty /, ''), pct(indexReturn(ctx.panel, sector.index, '1Y')), toneOf(indexReturn(ctx.panel, sector.index, '1Y')), 'The sector index over one year')] : [])] },
    ...(peers.length ? [{ name: 'Peers', color: 'pink', children: peers.map((p) => leaf(p.sym, pct(p.r1d, 2), toneOf(p.r1d), `Day’s change, close ${inr(p.last)}`)) }] : []),
    { name: 'News', color: 'blue', children: [leaf('Headlines', String(news.length), '', news[0]?.title), leaf('Filings', String(filings.length), '', filings[0] && filingWords(filings[0], sym, ctx).subject), leaf('Large deals', String(deals.length), '', deals[0] && `${clientName(deals[0].client)} ${deals[0].buy ? 'bought' : 'sold'} ${crore(deals[0].valueCr)}`)] },
  ];
  const money = await moneyOf(sym, ctx);
  const lines = await moneyLines(money, ctx);
  if (lines.length) branches.splice(3, 0, { name: 'The company', color: 'green', children: lines.map((l) => leaf(l.short, l.value, l.tone, `${l.label}: ${l.sub}`)) });
  const missing = `${lines.length ? 'Who owns it is' : 'Results and ownership are'} not on the website`;
  const leaves = branches.reduce((n, b) => n + b.children.length, 0);
  const year = s.r1y == null ? `${pct(s.sinceReturn)} since ${niceDate(s.since)}` : `${pct(s.r1y)} in a year`;
  return {
    card: {
      kicker: `Mind map · ${sym} · ${niceDate(s.date)}`,
      accent: 'blue',
      headline: `${sym} ${inr(s.last)}, ${year}${industry ? `, in ${industry}` : ''}`,
      sub: `${nameOf(sym, ctx)} in ${branches.length} topics. ${missing}`,
      tone: toneOf(s.r1y) || 'blue',
      blocks: [
        { type: 'viz', viz: 'mindmap', height: 60 + leaves * 21, data: { name: sym, sub: nameOf(sym, ctx), children: branches }, caption: 'Tap a topic to fold it, or a figure for its detail.' },
        ...(deals.length ? [{ type: 'rows' as const, title: 'Large deals in the latest file', rows: deals.slice(0, 3).map(dealRow) }] : []),
        ...wireRows(sym, ctx, 3),
      ],
    },
    summary: `${sym} closed at ${inr(s.last)} on ${niceDate(s.date)}: ${year}, yearly volatility ${level(s.volAnn)}, ${named(filings.length, news.length).replace(/^./, (c) => c.toLowerCase())} in the latest feeds. ${lines.length ? `${sentence(moneyWords(money))}. ` : ''}${missing}.`,
    sources: ['NSE closing prices', 'NSE industry and index lists', 'News and exchange feeds', ...(lines.length ? MONEY_SOURCES : [])],
    symbols: [sym],
    pills: [`/snapshot ${sym}`, `/peers ${sym}`, `/why ${sym}`, `/filings ${sym}`],
    _dataDate: s.date,
  };
}

/** The closes of every stock of a sector, without which its members outside the leading stocks would be missing. */
export const loadSector = (sector: Sector | null, ctx: RunContext) => Promise.all((sector?.members || []).map((m) => loadHistory(m, ctx)));

/** The stocks of a sector with prices held, most traded first. The stock asked about is always among them. */
export function peersOf(sym: string, sector: Sector | null, ctx: RunContext): Snap[] {
  const codes = new Set([sym, ...(sector?.members || [])]);
  return [...codes].flatMap((code) => snapOf(code, ctx) ?? []).sort((a, b) => (b.turnoverCr ?? 0) - (a.turnoverCr ?? 0));
}

// ─── Scores ─────────────────────────────────────────────────────────────────

/** 0 to 100 on a fixed band, the same for every stock, so scores can be compared. */
export const onBand = (v: number, from: number, to: number) => Math.round(Math.max(0, Math.min(100, ((v - from) / (to - from)) * 100)));
export const BANDS: { label: string; short: string; from: number; to: number; of: (s: Snap) => number | null; show: (v: number) => string }[] = [
  { label: '1-year return', short: '1-year return', from: -30, to: 50, of: (s) => s.r1y, show: (v) => pct(v) },
  { label: 'Steadiness (yearly volatility)', short: 'Steadiness', from: 60, to: 15, of: (s) => s.volAnn, show: (v) => level(v) },
  { label: 'Deepest fall in a year', short: 'Small falls', from: -50, to: -5, of: (s) => s.maxDd, show: (v) => pct(v) },
  { label: 'Against the 200-day average', short: 'Trend', from: -20, to: 20, of: (s) => (s.sma200 == null ? null : (s.last / s.sma200 - 1) * 100), show: (v) => pct(v) },
  { label: 'Taken to delivery', short: 'Delivery', from: 20, to: 70, of: (s) => s.deliveryPct, show: (v) => level(v) },
];

/** A radar of one year, each measure scored on its own fixed band. A figure that is missing gets no score. */
export async function scorecardCard({ sym, ctx }: Asked): Promise<CardPayload> {
  const held = historyOf(sym, 'Scores for return, steadiness and trend', ctx);
  if ('card' in held) return held.card;
  const { snap: s, subject } = held;
  const wanted = BANDS.filter((b) => !(subject.isIndex && b.short === 'Delivery'));
  const scored = wanted.flatMap((b) => {
    const v = b.of(s);
    return v == null ? [] : [{ ...b, v, score: onBand(v, b.from, b.to) }];
  });
  const missing = wanted.filter((b) => b.of(s) == null).map((b) => (b.short === 'Delivery' ? 'delivery (not published for it)' : b.short.toLowerCase()));
  const byScore = [...scored].sort((a, b) => b.score - a.score);
  const [best, worst] = [byScore[0], byScore[byScore.length - 1]];
  const figures = `1-year return ${pct(s.r1y)}, yearly volatility ${level(s.volAnn)}, deepest fall ${pct(s.maxDd)}`;
  const headline = scored.length < 2 ? `${sym} has too little history to score` : `${sym} scores best on ${best.short.toLowerCase()} (${best.score}) and worst on ${worst.short.toLowerCase()} (${worst.score})`;
  const business = await moneyBlocks(await moneyOf(sym, ctx), 'The company itself, which these scores leave out', ctx);
  const band = (b: (typeof BANDS)[number]) => `${b.show(b.from)} = 0, ${b.show(b.to)} = 100`.replace(/\.0%/g, '%');
  return {
    card: {
      kicker: `Price and delivery scores · ${sym} · ${niceDate(s.date)}`,
      accent: 'blue',
      headline,
      sub: `Each out of 100, from prices and delivery only. Close ${subject.price(s.last)}${s.stale ? ` ${olderPrice(s, ctx).mark}` : ''}`,
      tone: 'blue',
      blocks: [
        ...(scored.length > 2 ? [{ type: 'viz' as const, viz: 'radar', height: 290, data: { max: 100, ringLabel: 'Score (0–100)', axes: scored.map((b) => ({ label: b.short, score: b.score, band: `${b.show(b.v)}, where ${band(b)}` })) }, caption: 'Further out is a higher return, a steadier price, smaller falls, a stronger trend and more shares bought to keep.' }] : []),
        { type: 'table', title: 'How each score is made', headers: ['Measure', 'Now', 'Band', 'Score'], rows: wanted.map((b) => { const hit = scored.find((x) => x.label === b.label); return { cells: [b.label, hit ? b.show(hit.v) : '—', band(b), hit ? String(hit.score) : 'None'], tones: ['', '', '', hit ? (hit.score >= 60 ? 'up' : hit.score < 40 ? 'down' : 'blue') : ''] }; }) },
        note(`The bands are the same for every stock, so two scorecards can be compared.${missing.length ? ` No score for ${listed(missing)}${s.r1y == null ? `: ${shortHistory(s)}` : ''}.` : ''} They describe the past year of the price, and say nothing about what comes next.`),
        ...business,
      ],
    },
    summary: `${headline}. ${sym}: ${figures} (to ${niceDate(s.date)}).`,
    sources: ['NSE closing prices', ...(subject.isIndex ? [] : ['NSE delivery']), ...(business.length ? MONEY_SOURCES : [])],
    ...(subject.isIndex ? { _index: sym } : { symbols: [sym] }),
    pills: subject.isIndex ? [`/ta ${sym}`, `/drawdown ${sym}`, `/returns ${sym}`] : [`/fscore ${sym}`, `/peersmap ${sym}`, `/drawdown ${sym}`, `/corpdna ${sym}`],
    _dataDate: s.date,
  };
}

/** Nine yes-or-no checks. One that cannot be judged is left out of the count, never passed. */
export async function fscoreCard({ sym, ctx }: Asked): Promise<CardPayload> {
  const held = historyOf(sym, 'The nine checks', ctx);
  if ('card' in held) return held.card;
  const s = held.snap;
  const young = shortHistory(s);
  const above = (a: number | null, b: number | null) => (a == null || b == null ? null : (a / b - 1) * 100);
  // `over` is how far past its line the figure is, in percentage points: that is what the chart draws.
  const check = (label: string, short: string, over: number | null, show: string, passes = over != null && over >= 0) => ({ label, short, over, passes, show: over == null ? young || 'Not enough history' : show });
  const checks = [
    check('3-year return of 10% a year', '3-year return', s.cagr3y == null ? null : s.cagr3y - 10, `${pct(s.cagr3y)} a year`),
    check('1-year return above zero', '1-year return', s.r1y, pct(s.r1y), (s.r1y ?? 0) > 0),
    check('Price above its 200-day average', '200-day average', above(s.last, s.sma200), `${inr(s.last)} against ${inr(s.sma200)}`),
    check('Price above its 50-day average', '50-day average', above(s.last, s.sma50), `${inr(s.last)} against ${inr(s.sma50)}`),
    check('50-day average above the 200-day', '50 over 200-day', above(s.sma50, s.sma200), `${inr(s.sma50)} against ${inr(s.sma200)}`),
    check('Within 20% of its year’s high', 'Year’s high', s.distHi52 == null ? null : s.distHi52 + 20, `${pct(s.distHi52)} from ${inr(s.hi52)}`),
    check('Yearly volatility under 32%', 'Volatility', s.volAnn == null ? null : 32 - s.volAnn, level(s.volAnn), (s.volAnn ?? 99) < 32),
    check('Deepest fall in a year under 35%', 'Deepest fall', s.maxDd == null ? null : 35 + s.maxDd, pct(s.maxDd), (s.maxDd ?? -99) > -35),
    { ...check('At least 45% taken to delivery', 'Delivery', s.deliveryPct == null ? null : s.deliveryPct - 45, level(s.deliveryPct)), ...(s.deliveryPct == null ? { show: 'Not published for it' } : {}) },
  ];
  const judged = checks.filter((c) => c.over != null);
  const passed = judged.filter((c) => c.passes).length;
  const left = checks.length - judged.length;
  const share = passed / judged.length;
  const enough = judged.length >= 5;
  const fails = (label: string) => checks.some((c) => c.short === label && c.over != null && !c.passes);
  const swings = fails('Volatility') ? 'large price swings' : '';
  const fall = fails('Deepest fall') ? 'a deep fall in the past year' : '';
  const risk = [swings, fall].filter(Boolean).join(' and ');
  const band = !enough ? 'too little history to sum up' : share >= 0.75 ? (risk ? `a firm trend, with ${risk}` : 'a firm trend and modest risk') : share >= 0.55 ? 'a mixed picture' : risk ? `a weak trend, with ${risk}` : 'a weak trend';
  const tone = !enough ? 'warn' : share >= 0.75 ? 'up' : share >= 0.55 ? 'warn' : 'down';
  const business = await moneyBlocks(await moneyOf(sym, ctx), 'The company itself, which these checks leave out', ctx);
  const missed = judged.filter((c) => !c.passes).map((c) => c.label.toLowerCase());
  return {
    card: {
      kicker: `Price and delivery checks · ${sym} · ${niceDate(s.date)}`,
      accent: tone === 'up' ? 'green' : tone === 'warn' ? 'saffron' : 'red',
      headline: `${sym} passes ${passed} of ${judged.length} checks: ${band}`,
      sub: `${closedAt(s, ctx)}. Uses prices and delivery only, no company accounts`,
      tone,
      blocks: [
        {
          type: 'verdict',
          title: missed.length ? 'What it misses' : 'It misses none of them',
          badge: `${passed} of ${judged.length}`,
          tone,
          summary: `${missed.length ? `${missed.slice(0, 4).join('; ').replace(/^./, (c) => c.toUpperCase())}${missed.length > 4 ? `; and ${missed.length - 4} more` : ''}.` : 'Every check that could be judged is passed.'}${left ? ` ${plural(left, 'check')} could not be judged and ${left === 1 ? 'is' : 'are'} left out of the count.` : ''}`,
        },
        { type: 'table', title: 'Every check', headers: ['Check', sym, 'Result'], rows: checks.map((c) => ({ cells: [c.label, c.show, c.over == null ? 'Not judged' : c.passes ? 'Pass' : 'Miss'], tones: ['', '', c.over == null ? '' : c.passes ? 'up' : 'down'] })) },
        { type: 'viz', viz: 'divbars', height: 60 + judged.length * 24, data: { unit: '%', digits: 1, xLabel: 'Percentage points past the line', yLabel: 'Check', legend: ['Pass', 'Miss'], items: judged.map((c) => ({ label: c.short, value: asShown(c.over!), tone: c.passes ? 'up' : 'down', note: c.show })) }, caption: 'How far each figure is past the line it is checked against. To the right passes.' },
        note('This is not Piotroski’s F-score, which compares two full years of a company’s accounts: for most companies the website has two or three quarters. The lines are fixed and the same for every stock. Passing says the price has been firm and steady, not that the business is sound or the share is cheap.'),
        ...business,
      ],
    },
    summary: `${sym} passes ${passed} of ${judged.length} price and delivery checks (${band}): 1 year ${pct(s.r1y)}, volatility ${level(s.volAnn)}, deepest fall ${pct(s.maxDd)}${s.deliveryPct == null ? '' : `, delivery ${level(s.deliveryPct)}`}, to ${niceDate(s.date)}.${young ? ` Its ${young}.` : ''} No company accounts are used.`,
    symbols: [sym],
    sources: ['NSE closing prices', 'NSE delivery', ...(business.length ? MONEY_SOURCES : [])],
    pills: [`/scorecard ${sym}`, `/ta ${sym}`, `/drawdown ${sym}`, `/delivery ${sym}`],
    _dataDate: s.date,
  };
}

// ─── Traits among peers ─────────────────────────────────────────────────────

const TRAITS: { label: string; short: string; words: string; higher: boolean; of: (s: Series) => number | null; show: (v: number) => string }[] = [
  { label: '1-year return', short: '1 year', words: 'one-year return', higher: true, of: (s) => spanReturn(s.dates, s.close, '1Y'), show: (v) => pct(v) },
  { label: '3-month return', short: '3 mths', words: 'three-month return', higher: true, of: (s) => spanReturn(s.dates, s.close, '3M'), show: (v) => pct(v) },
  { label: 'Yearly volatility', short: 'Steady', words: 'steadiness', higher: false, of: (s) => volatilityOf(s.dates, s.close), show: (v) => level(v) },
  { label: 'Deepest fall in a year', short: 'Falls', words: 'keeping falls small', higher: true, of: (s) => { const at = spanStart(s.dates, '1Y'); return at == null ? null : maxDrawdown(s.close.slice(at)); }, show: (v) => pct(v) },
  { label: 'Against its 200-day average', short: 'Trend', words: 'trend', higher: true, of: (s) => { const avg = sma(s.close, 200); return avg == null ? null : (s.close[s.close.length - 1] / avg - 1) * 100; }, show: (v) => pct(v) },
  { label: 'Traded a day (20-day mean)', short: 'Traded', words: 'money traded', higher: true, of: (s) => (s.valCr.length < 20 ? null : mean(s.valCr.slice(-20))), show: (v) => crore(v) },
];

const upTo = (s: Series, day: string): Series => {
  const n = s.dates.filter((d) => d <= day).length;
  return { ...s, dates: s.dates.slice(0, n), close: s.close.slice(0, n), vol: s.vol.slice(0, n), valCr: s.valCr.slice(0, n) };
};
const yearBefore = (iso: string) => `${Number(iso.slice(0, 4)) - 1}${iso.slice(4)}`;

/** Where a stock ranks among its sector on each measure, now and a year ago: 100 is ahead of every peer, 0 behind them all. */
export async function corpdnaCard({ sym, ctx }: Asked): Promise<CardPayload> {
  const held = historyOf(sym, 'The traits among its peers', ctx);
  if ('card' in held) return held.card;
  const sector = sectorOf(sym, ctx);
  if (!sector) return noSector(sym, ctx);
  await loadSector(sector, ctx);
  const all = sector.members.flatMap((m) => seriesOf(ctx.panel, m) ? [{ sym: m, s: seriesOf(ctx.panel, m)! }] : []);
  const now = held.snap.date;
  const then = yearBefore(now);
  const rank = (t: (typeof TRAITS)[number], day: string) => {
    const values = all.flatMap(({ sym: code, s }) => { const v = t.of(upTo(s, day)); return v == null ? [] : [{ code, v }]; });
    const own = values.find((x) => x.code === sym)?.v;
    if (own == null || values.length < 4) return null;
    const beaten = values.filter((x) => x.code !== sym && (t.higher ? x.v < own : x.v > own)).length;
    return { own, score: Math.round((beaten / (values.length - 1)) * 100), of: values.length };
  };
  const money = await Promise.all([...new Set([sym, ...sector.members])].map((m) => moneyOf(m, ctx)));
  const places = moneyPlaces(money, sym);
  const traits = TRAITS.map((t) => ({ ...t, now: rank(t, now), then: rank(t, then) }));
  const ranked = traits.filter((t) => t.now).sort((a, b) => b.now!.score - a.now!.score);
  if (!ranked.length) return { ...noSector(sym, ctx), summary: `${sym} has too little history to rank against its peers: ${shortHistory(held.snap)}.` };
  const [best, worst] = [ranked[0], ranked[ranked.length - 1]];
  const both = ranked.filter((t) => t.then);
  const moved = [...both].sort((a, b) => Math.abs(b.now!.score - b.then!.score) - Math.abs(a.now!.score - a.then!.score))[0];
  const place = (x: { score: number } | null) => (x ? `${x.score}%` : '—');
  const share = (score: number) => (score === 100 ? 'all' : score === 0 ? 'none' : `${score}%`);
  const headline = `${sym} is ahead of ${share(best.now!.score)} of its peers on ${best.words}, and of ${share(worst.now!.score)} on ${worst.words}`;
  return {
    card: {
      kicker: `Traits among peers · ${sym} · ${niceDate(now)}`,
      accent: 'blue',
      headline,
      sub: `Among ${sector.members.length} ${sector.list} stocks.${moved && moved.now!.score !== moved.then!.score ? ` Biggest change in a year: ${moved.words}, from ahead of ${share(moved.then!.score)} to ${share(moved.now!.score)}` : ''}`,
      tone: 'blue',
      blocks: [
        both.length > 1
          ? { type: 'viz', viz: 'groupbars', height: 225, data: { unit: '', yLabel: '% of peers behind it', xLabel: 'Trait', series: [niceDate(now), niceDate(then)], items: both.map((t) => ({ label: t.short, values: [t.now!.score, t.then!.score] })) }, caption: 'Taller is further ahead of its peers on that trait.' }
          : note(`There is not enough history to rank it a year ago: ${shortHistory(held.snap) || `prices here start ${niceDate(held.snap.since)}`}.`),
        { type: 'table', title: 'The figures behind it', headers: ['Trait', 'Now', 'Ahead of', 'A year ago'], rows: traits.map((t) => ({ cells: [t.label, t.now ? t.show(t.now.own) : '—', place(t.now), place(t.then)], tones: ['', '', t.now ? (t.now.score >= 60 ? 'up' : t.now.score < 40 ? 'down' : '') : '', ''] })) },
        ...places,
        note('Ahead of means the share of its peers that do worse on that trait. For volatility, a lower figure is ahead. The sector list is today’s, also for the year-ago ranks. ' + (places.length ? placesNote(money) : `No results, P/E or dividends of ${sym} are held, so its business is not ranked.`)),
      ],
    },
    summary: `${headline}, among ${sector.members.length} ${sector.list} stocks to ${niceDate(now)}. ${best.label}: ${best.show(best.now!.own)}. ${worst.label}: ${worst.show(worst.now!.own)}.`,
    sources: ['NSE closing prices', 'NSE industry and index lists', ...(places.length ? MONEY_SOURCES : [])],
    symbols: [sym],
    pills: [`/peersmap ${sym}`, `/peers ${sym}`, `/scorecard ${sym}`],
    _dataDate: now,
  };
}

const named = (filings: number, news: number) =>
  filings + news ? `${[filings && plural(filings, 'filing'), news && plural(news, 'headline')].filter(Boolean).join(' and ')} name${filings + news === 1 ? 's' : ''} it` : 'No filing or headline names it';

/** For a question about peers, asked of a stock that is in none of the sector lists. */
export function noSector(sym: string, ctx: RunContext): CardPayload {
  const q = quoteOf(sym, ctx);
  const held = (seriesOf(ctx.panel, sym)?.close.length ?? 0) >= MIN_CLOSES;
  const name = held ? `Type two to four stocks to put side by side, for example /compare ${sym} SBIN.` : '';
  return {
    card: {
      kicker: `Peers · ${sym}`,
      accent: 'saffron',
      headline: `${sym} is in no sector list held here, so it has no peers to compare`,
      sub: `NSE names an industry for the leading companies only.${q ? ` ${sym} closed at ${inr(q.close)} on ${niceDate(q.date)}` : ''}`,
      tone: 'warn',
      blocks: [{ type: 'verdict', title: held ? 'Name the stocks yourself' : 'Name a sector instead', badge: 'No peer list', tone: 'warn', summary: `${name} ${held ? 'Or name' : 'Name'} a sector to see all of it, for example /peers IT.`.trim() }],
    },
    summary: `${sym} is in no sector list held here, so there are no peers to compare it with. ${name || 'To see a sector, name it: /peers IT.'}`,
    sources: ['NSE industry and index lists'],
    symbols: [sym],
    pills: [...(held ? [`/compare ${sym} NIFTY 1y`, `/snapshot ${sym}`] : [`/quote ${sym}`]), '/peers IT', '/sectorboard'],
  };
}

// ─── Lists of peers ─────────────────────────────────────────────────────────

/** The most traded other stock of its sector, for an example of what to type next. Never Infosys, which is not used in examples. */
export const examplePeer = (sym: string, ctx: RunContext): string | undefined => peersOf(sym, sectorOf(sym, ctx), ctx).find((s) => s.sym !== sym && s.sym !== 'INFY')?.sym;

/** The first `max` of a ranked list, with the stock asked about added at the end when it ranks lower. */
export function shown<T extends { sym: string }>(ranked: T[], sym: string, max: number): T[] {
  const top = ranked.slice(0, max);
  const own = ranked.find((x) => x.sym === sym);
  return !own || top.includes(own) ? top : [...top.slice(0, max - 1), own];
}

