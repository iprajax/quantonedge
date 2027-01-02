import type { CardBlock, CardPayload, IpoBook, IpoFeed, IpoListing, TableRow } from '../types';
import { QUESTION_WORDS, THING_WORDS } from '../core/everydayWords';
import { ipoPipeline } from '../core/ipoBooks';
import { formatIsoDate, formatNewsTime, toIstParts } from '../core/marketRefresher';
import { stocksIn } from '../core/stockLookup';
import { inr, pct, r2, shortInr, toneOf } from './format';
import { shortCells } from './desks/sectorKit';
import { loadHistory, niceDate, quoteOf, seriesOf, subjectOf } from './kit';
import { recordedSection } from './recorded';
import type { RunContext } from './terminalEngine';

export const IPO_COMMANDS = new Set(['ipo', 'gmp', 'ipopipe', 'ipodemand', 'iposize', 'ipocal', 'listings', 'ipogains', 'ipoyear', 'ipovintage', 'smeipo']);

type Board = IpoBook['board'];
const BOARDS: Board[] = ['Mainboard', 'SME'];

/**
 * The smallest bid an individual may place: one lot on the main board; on the SME board at least two lots worth more than ₹2 lakh
 * (NSE circular IPO68604). SEBI approved lowering the SME limit to ₹1 lakh in December 2026 without a date: change it here once it applies.
 */
const SMALLEST_BID: Record<Board, { lots: number; above: number }> = { Mainboard: { lots: 1, above: 0 }, SME: { lots: 2, above: 200_000 } };

interface Application {
  lots: number;
  shares: number;
  cost: number;
  /** "2 lots = 3,200 shares (₹2,59,200)". */
  words: string;
}

/** What one person must pay at least, at the upper price. Null until the lot and the price band are out. */
export function minApplication(b: IpoBook): Application | null {
  if (!b.lot || !b.high) return null;
  const { lots: least, above } = SMALLEST_BID[b.board];
  const lots = Math.max(least, Math.floor(above / (b.lot * b.high)) + (above ? 1 : 0));
  const shares = lots * b.lot;
  const cost = shares * b.high;
  return { lots, shares, cost, words: `${lots} ${lots === 1 ? 'lot' : 'lots'} = ${shares.toLocaleString('en-IN')} shares (${inr(cost)})` };
}

const times = (n: number | undefined) => (n == null ? '—' : `${n.toFixed(2)}×`);
const band = (b: IpoBook) => (b.low && b.high ? (b.low === b.high ? `₹${b.high}` : `₹${b.low}–₹${b.high}`) : 'price not out');
const plain = (x: { name: string }) => x.name.replace(/\s+(?:Limited|Ltd\.?)$/i, '');
const shortDate = (iso: string) => niceDate(iso).replace(/ \d{4}$/, '');
/** Rough chance of getting any shares when more individuals apply than there are lots, and each asks for the minimum. */
const odds = (b: IpoBook) => (b.demand?.retail ? Math.min(100, Math.round(100 / Math.max(1, b.demand.retail))) : null);
/** As many whole words as fit beside a bar: "Transline Technologies" becomes "Transline". */
const cutName = (name: string) => name.split(' ').reduce((s, word) => (`${s} ${word}`.length > 14 ? s : `${s} ${word}`));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0;
}

function today(nowMs: number): string {
  const p = toIstParts(nowMs);
  return formatIsoDate(p.year, p.month, p.day);
}

// ─── Finding an IPO by name ─────────────────────────────────────────────────

const set = (s: string) => new Set(s.split(' '));
/** Words many company names share: none of them tells one IPO from another. */
const NAME_WORDS = set('limited ltd private pvt industries industry solutions solution holdings services service enterprises products systems system works manufacturing group management agro food foods projects labs international global shree shri sri retail');
/** Words people use around an IPO's name. */
const ASKING_WORDS = set('mainboard main board sme emerge allotment allotted allot apply applying applied application subscribe subscribed subscription demand bid bids bidding odds judge chance chances qib nii hni grey gray market band status size sizes worth detail details calendar pipeline oversubscribed undersubscribed subscribing schedule timeline quota upi asba demat registrar refund live');
const PERIOD_WORD = /^(?:\d+(?:st|nd|rd|th)?[a-z]?|\d*(?:days?|weeks?|months?|quarters?|years?|yrs?))$/i;
const wordsOf = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const asking = (w: string) => QUESTION_WORDS.has(w) || ASKING_WORDS.has(w);
const telling = (w: string) => w.length > 2 && !asking(w) && !NAME_WORDS.has(w) && !THING_WORDS.has(w);

interface Found {
  book?: IpoBook;
  listing?: IpoListing;
  /** Two or more that fit equally well. */
  several?: (IpoBook | IpoListing)[];
  /** The words that look like a name, when no IPO has it. */
  unknown?: string;
  /** Words too common to name one IPO. */
  vague?: string;
  /** A year or a length of time. */
  period?: string;
}

/**
 * The IPO named in a text, among the issues in play and the listings of the last 180 days. Only a whole code or whole words of the
 * name count, and one of them must be the word that sets the name apart: "food industry" alone names nobody. A name made only of
 * everyday words, such as Alpha Food, needs its first word and one more.
 */
export function findIpo(text: string, ipo: IpoFeed | undefined): Found {
  const typed = text.replace(/[^\p{L}\p{N}&.\- ]+/gu, ' ').split(/\s+/).filter(Boolean);
  const all: (IpoBook | IpoListing)[] = [...(ipo?.books || []), ...(ipo?.listed || [])];
  const give = (x: IpoBook | IpoListing): Found => ('listed' in x ? { listing: x } : { book: x });
  const byCode = all.find((x) => typed.length === 1 && x.symbol === typed[0].toUpperCase()) || all.find((x) => typed.some((w) => telling(w.toLowerCase()) && x.symbol === w.toUpperCase()));
  if (byCode) return give(byCode);

  const words = [...new Set(wordsOf(text))].filter((w) => !asking(w));
  const joined = words.slice(1).map((w, i) => words[i] + w);
  const scored = all
    .map((x) => {
      const name = wordsOf(x.name);
      const key = name.find(telling);
      const hits = name.filter((w) => words.includes(w) || joined.includes(w));
      return { x, hits: hits.length, fits: key ? hits.includes(key) || hits.filter(telling).length > 1 : hits.length > 1 && hits.includes(name[0]) };
    })
    .filter((s) => s.fits)
    .sort((a, b) => b.hits - a.hits);
  if (scored.length) {
    const best = scored.filter((s) => s.hits === scored[0].hits).map((s) => s.x);
    return best.length > 1 ? { several: best } : give(best[0]);
  }
  const left = typed.filter((w) => wordsOf(w).some((p) => !asking(p)));
  if (left.length && left.every((w) => PERIOD_WORD.test(w))) return { period: typed.filter((w) => PERIOD_WORD.test(w)).join(' ') };
  return left.some((w) => wordsOf(w).some(telling)) ? { unknown: left.join(' ') } : left.length ? { vague: left.join(' ') } : {};
}

/**
 * The company named in a question, "Oswal Cables" in "should I apply for Oswal Cables IPO". Only words right before "IPO" and the like,
 * or after "of" or "for", count as a name. Empty when the question is about IPOs in general.
 */
export function ipoNameIn(text: string): string {
  const typed = text.replace(/[^\p{L}\p{N}&.\- ]+/gu, ' ').split(/\s+/).filter(Boolean);
  const low = typed.map((w) => w.toLowerCase());
  const at = low.findIndex(telling);
  if (at < 0) return '';
  let end = at + 1;
  while (end < low.length && !asking(low[end])) end++;
  const named = /^(?:ipos?|gmp|listing|listed|issue|allotment|(?:over)?subscri\w*|demand|price|shares?)$/.test(low[end] || '') || /^(?:of|for|in|is|about|by|on|apply|did|has|was|the|called)$/.test(low[at - 1] || '');
  return named ? typed.slice(at, end).join(' ') : '';
}

// ─── Dates ──────────────────────────────────────────────────────────────────

/** The nth working day after a date: a day NSE traded, or for days ahead a weekday that is not a listed holiday. */
function workingDayAfter(iso: string, n: number, ctx: RunContext): string {
  const traded = new Set(ctx.panel.dates);
  const shut = new Set((ctx.feeds.holidays || []).map((h) => h.date));
  const at = new Date(`${iso}T00:00:00Z`);
  for (let left = n; left > 0; ) {
    at.setUTCDate(at.getUTCDate() + 1);
    const d = at.toISOString().slice(0, 10);
    const weekend = at.getUTCDay() % 6 === 0;
    if (d <= ctx.panel.asOf ? traded.has(d) : !weekend && !shut.has(d)) left--;
  }
  return at.toISOString().slice(0, 10);
}

// ─── Blocks ─────────────────────────────────────────────────────────────────

const GREY_MARKET: CardBlock = {
  type: 'verdict',
  title: 'Grey-market premium is not shown',
  badge: 'No official source',
  tone: 'warn',
  summary: 'It is a price quoted privately before a share lists. No exchange publishes it and nobody can check it, so there is no figure for it here. Below is what NSE does publish.',
};

const NO_VALUATION = "NSE's IPO list has no sales or profit, so a P/E or a fair value cannot be worked out here. They are in the company's offer document (the red herring prospectus) on the NSE, BSE and SEBI websites.";

function demandChart(books: IpoBook[], asOf: string): CardBlock | null {
  const one = books.length === 1 ? books[0] : null;
  const items = one
    ? [
        { label: 'Institutions (QIB)', times: one.demand?.qib },
        { label: 'Large bids (NII)', times: one.demand?.nii },
        { label: 'Retail', times: one.demand?.retail },
        { label: 'Whole issue', times: one.demand?.total, bold: true },
      ]
    : books.map((b) => ({ label: plain(b), times: b.demand?.total, sub: `QIB ${times(b.demand?.qib)} · Retail ${times(b.demand?.retail)}` }));
  const known = items.filter((i) => i.times != null);
  if (!known.length) return null;
  return {
    type: 'viz',
    viz: 'subscribe',
    height: Math.min(320, 90 + known.length * 34),
    data: { xLabel: 'Times subscribed (×)', items: known },
    caption: `Shares bid for against shares on offer, NSE and BSE together (NSE, ${niceDate(asOf)}). 1× means every share has a bid.`,
  };
}

const INITIALS: CardBlock = { type: 'note', text: 'QIB: institutions such as mutual funds and banks. NII: individuals and firms bidding more than ₹2 lakh. Retail: individuals bidding up to ₹2 lakh.' };

function gainsByMonth(listed: IpoListing[], pricesAsOf: string): CardBlock {
  const by = new Map<string, IpoListing[]>();
  for (const x of listed) by.set(x.listed.slice(0, 7), [...(by.get(x.listed.slice(0, 7)) || []), x]);
  return {
    type: 'viz',
    viz: 'divbars',
    height: 70 + by.size * 25,
    data: {
      unit: '%', digits: 1, xLabel: 'Middle change from issue price', yLabel: 'Listed in', legend: ['Above issue', 'Below issue'],
      items: [...by.entries()].sort().map(([m, xs]) => ({ label: niceDate(`${m}-01`).slice(2), value: r2(median(xs.map((x) => x.gain))), note: `${plural(xs.length, 'listing')}, ${xs.filter((x) => x.gain > 0).length} above issue` })),
    },
    caption: `The middle IPO of each month's listings, from issue price to the close of ${niceDate(pricesAsOf)}.`,
  };
}

/** One dot per listing, main board and SME apart. */
function gainsDots(listed: IpoListing[], pricesAsOf: string, of: 'gain' | 'firstGain' = 'gain'): CardBlock {
  const rows = BOARDS.flatMap((board) => {
    const xs = listed.filter((x) => x.board === board);
    if (!xs.length) return [];
    const mid = median(xs.map((x) => x[of]));
    const dots = xs.map((x) => ({ v: x[of], tone: x[of] >= 0 ? 'up' : 'down', label: x.symbol, note: `${inr(x.issue)} → ${inr(of === 'gain' ? x.last : x.firstClose)} · listed ${niceDate(x.listed)}` }));
    return [{ label: board, value: pct(mid), tone: mid >= 0 ? 'up' : 'down', mark: mid, note: plural(xs.length, 'listing'), dots }];
  });
  return {
    type: 'viz',
    viz: 'dotplot',
    height: 90 + rows.length * 65,
    data: {
      scale: 'linear', unit: '%', digits: 1, zero: 0, zeroLabel: 'Issue price', clamp: [-100, 200], markLabel: 'middle one', valueLabel: 'Middle', xLabel: 'Change from issue price', yLabel: 'Board',
      legend: [['At or above issue', 'up'], ['Below issue', 'down']], rows,
    },
    caption: `One dot per IPO listed in the last 180 days: its ${of === 'gain' ? `close on ${niceDate(pricesAsOf)}` : 'close on its first day'} against issue price. The tick is the middle one.`,
  };
}

const listingRow = (x: IpoListing): TableRow => ({
  cells: [`${plain(x)} (${x.symbol})`, `${inr(x.last)} (${pct(x.gain)})`, `${inr(x.firstClose)} (${pct(x.firstGain)})`, inr(x.issue), shortDate(x.listed)],
  tones: ['blue', toneOf(x.gain), toneOf(x.firstGain), '', ''],
  action: `/ipo ${x.symbol}`,
});

function listingsTable(title: string, rows: IpoListing[]): CardBlock {
  return { type: 'table', title, headers: ['IPO', 'Now', 'First close', 'Issue', 'Listed'], rows: rows.map(listingRow) };
}

/** "Mainboard: 67 of 110 are above issue price; the middle one is +10.7% (+9.8% on its first day)". */
function baseRates(ipo: IpoFeed, boards: Board[] = BOARDS): string {
  return boards
    .flatMap((b) => {
      const s = ipo.stats[b];
      return s ? [`${b}: ${s.aboveIssue} of ${s.count} are above issue price; the middle one is ${pct(s.medianNow)} (${pct(s.medianFirstDay)} on its first day)`] : [];
    })
    .join('. ');
}

type Stage = 'Open' | 'Upcoming' | 'Waiting to list';
interface InPlay {
  b: IpoBook;
  s: Stage;
}

function playTable(books: InPlay[], ctx: RunContext): CardBlock[] {
  if (!books.length) return [];
  return [
    {
      type: 'table',
      title: 'Issues in play (tap one for its details)',
      headers: ['Issue', 'Status', 'Minimum', 'Demand', 'Bidding'],
      rows: books.map(({ b, s }) => {
        const least = minApplication(b);
        return {
          cells: [`${plain(b)} (${band(b)})`, s === 'Waiting to list' ? `Closed, lists by ${shortDate(workingDayAfter(b.end, 3, ctx))}` : s, least ? `${inr(least.cost)} (${plural(least.lots, 'lot')})` : 'Lot not out', times(b.demand?.total), `${shortDate(b.start)} – ${shortDate(b.end)}`],
          tones: ['blue', s === 'Open' ? 'up' : '', '', (b.demand?.total || 0) >= 1 ? 'up' : '', ''],
          action: `/ipo ${b.symbol}`,
          highlight: s === 'Open',
        };
      }),
    },
  ];
}

const DUE = 'Under SEBI rules shares are allotted one working day after bidding closes and list within three, so "due" dates are worked out from that. The company announces the real one.';

// ─── Cards ──────────────────────────────────────────────────────────────────

interface Desk {
  ipo: IpoFeed;
  ctx: RunContext;
  now: string;
  books: InPlay[];
  listed: IpoListing[];
  board: Board | null;
  /** Notes that go first: a name not found, or words not used. */
  notes: CardBlock[];
}

interface Draft {
  kicker?: string;
  headline: string;
  sub: string;
  tone?: string;
  blocks: (CardBlock | null | undefined | false)[];
  summary: string;
  pills: string[];
  symbols?: string[];
}

function ipoCard(d: Draft, { ipo }: Pick<Desk, 'ipo'>): CardPayload {
  return {
    card: {
      kicker: `${d.kicker || 'NSE IPOs'} · ${niceDate(ipo.asOf)}`,
      accent: d.tone === 'up' ? 'green' : d.tone === 'down' ? 'red' : d.tone === 'warn' ? 'saffron' : 'blue',
      headline: d.headline,
      sub: d.sub,
      tone: d.tone || 'blue',
      blocks: d.blocks.filter((b): b is CardBlock => Boolean(b)).map(shortCells),
    },
    summary: d.summary,
    sources: [`NSE IPO lists (${ipo.asOf})`, `NSE closes (${ipo.pricesAsOf})`],
    pills: [...new Set(d.pills)],
    ...(d.symbols ? { symbols: d.symbols } : {}),
  };
}

const CARDS: Record<string, (desk: Desk) => CardPayload | Promise<CardPayload>> = {
  ipo: overview, gmp: greyMarket, ipopipe: pipeline, ipodemand: demand, iposize: sizes, ipocal: calendar, listings: latestListings, ipogains: gains, ipoyear: perYear, smeipo: smeBoard,
};

export async function buildIpoCard(id: string, arg: string, ctx: RunContext, nowMs: number = Date.now()): Promise<CardPayload> {
  const ipo = ctx.feeds.ipo;
  if (!ipo?.asOf || !ipo.listed.length) {
    return {
      card: { kicker: 'NSE IPOs', accent: 'blue', headline: 'The IPO list has not loaded', sub: 'The NSE IPO list is missing from the data this page received. Run /sync to try again.', blocks: [] },
      summary: 'The NSE IPO list is not available right now.',
      sources: ['NSE IPO lists'],
      pills: ['/sync', '/news ipo'],
    };
  }
  if (id === 'ipovintage') return vintage(arg, ipo, ctx);
  const { open, upcoming, awaiting } = ipoPipeline(ctx.feeds, nowMs);
  const play: InPlay[] = [...open.map((b) => ({ b, s: 'Open' as const })), ...upcoming.map((b) => ({ b, s: 'Upcoming' as const })), ...awaiting.map((b) => ({ b, s: 'Waiting to list' as const }))];
  const found = arg.trim() ? findIpo(arg, ipo) : {};
  const stage = play.find((p) => p.b === found.book);
  if (found.listing) return listedIpo(found.listing, id, ipo, ctx);
  if (stage) return issueInPlay(stage, id, ipo, ctx, today(nowMs));

  const board: Board | null = id === 'smeipo' || /\bsme\b/i.test(arg) ? 'SME' : /\bmain\s?-?board\b/i.test(arg) ? 'Mainboard' : null;
  const keep = (x: { board: Board }) => !board || x.board === board;
  const notes: CardBlock[] = [];
  if (found.several) {
    const rows = found.several.map((x) => ({ cells: [x.name, x.symbol, 'listed' in x ? `Listed ${niceDate(x.listed)}` : `Bids ${shortDate(x.start)} – ${shortDate(x.end)}`], tones: ['blue', '', ''], action: `/${id === 'gmp' ? 'gmp' : 'ipo'} ${x.symbol}` }));
    notes.push({ type: 'table', title: `${rows.length} IPOs fit "${arg.trim()}". Tap the one you mean`, headers: ['IPO', 'Code', 'Stage'], rows });
  }
  if (found.unknown) notes.push(notFound(found.unknown, ipo, ctx));
  if (found.period) notes.push({ type: 'note', text: `"${found.period}" was not used: this card cannot be cut to a period. NSE's list covers the last 180 days, and /ipovintage takes a year.` });
  if (found.vague && !(id === 'ipodemand' && /^retail$/i.test(found.vague))) notes.push({ type: 'note', text: `"${found.vague}" was not used: it names no single IPO. Type the first word of the company's name or its NSE code, or "sme" or "mainboard" for one board.` });
  const card = await CARDS[id]({ ipo, ctx, now: today(nowMs), books: play.filter((p) => keep(p.b)), listed: ipo.listed.filter(keep), board, notes });
  if (!found.unknown || !card.card) return card;
  const said = `No IPO named "${found.unknown}" is among the issues in play or the listings of the last 180 days`;
  return { ...card, card: { ...card.card, headline: said, sub: `What NSE's list does have is below. ${card.card.headline}.`, accent: 'saffron', tone: 'warn' }, summary: `${said}. ${card.summary}` };
}

function notFound(name: string, ipo: IpoFeed, ctx: RunContext): CardBlock {
  const sym = stocksIn(name, ctx).symbols[0];
  const q = sym ? quoteOf(sym, ctx) : null;
  return {
    type: 'verdict',
    title: `No IPO named "${name}" here`,
    badge: 'Not found',
    tone: 'warn',
    summary: q
      ? `${q.name} (${q.sym}) is already trading and did not list in the last 180 days. It closed at ${inr(q.close)} on ${niceDate(q.date)}: /stock ${q.sym} opens it.`
      : `This list covers the ${plural(ipo.books.length, 'issue')} in play and ${ipo.listed.length} listings since ${niceDate(ipo.listed.reduce((m, x) => (x.listed < m ? x.listed : m), ipo.asOf))}. A company that has not fixed its dates with NSE is not in it. /news ${name} may have more.`,
  };
}

const countWords = (books: InPlay[], board: Board | null) => {
  const n = (s: Stage) => books.filter((b) => b.s === s).length;
  const kind = board === 'SME' ? 'SME IPO' : board === 'Mainboard' ? 'main-board IPO' : 'IPO';
  return { n, line: `${n('Open') ? plural(n('Open'), kind) : `No ${kind}`} open · ${n('Upcoming')} upcoming · ${n('Waiting to list')} waiting to list` };
};

function overview({ ipo, ctx, now, books, listed, board, notes }: Desk): CardPayload {
  const { line } = countWords(books, board);
  const rates = baseRates(ipo, board ? [board] : BOARDS);
  const stories = ctx.feeds.news.filter((n) => /\bipos?\b|drhp|red herring|preliminary papers/i.test(n.title)).slice(0, 5);
  return {
    ...ipoCard(
      {
        headline: line,
        sub: `Worked out for today, ${niceDate(now)}, from the list NSE published on ${niceDate(ipo.asOf)}`,
        blocks: [
          ...notes,
          ...playTable(books, ctx),
          demandChart(books.map((x) => x.b), ipo.asOf),
          listed.length > 0 && listingsTable(`The latest 8 of ${listed.length} listings in 180 days (closes of ${niceDate(ipo.pricesAsOf)})`, listed.slice(0, 8)),
          { type: 'verdict', title: 'How the last 180 days of IPOs have done', badge: niceDate(ipo.pricesAsOf), tone: 'blue', summary: `${rates || 'No listings in the last 180 days'}.` },
          stories.length > 0 && { type: 'rows', title: 'IPO headlines', rows: stories.map((n) => ({ title: n.title, sub: `${n.source} · ${formatNewsTime(n.pubDate)}`, badge: 'News', badgeTone: 'blue', action: n.link || '/news ipo' })) },
          { type: 'note', text: `${NO_VALUATION} ${DUE}` },
        ],
        summary: `${line} (NSE, ${niceDate(ipo.asOf)}). ${rates}.`,
        pills: [...books.slice(0, 2).map((x) => `/ipo ${x.b.symbol}`), '/ipodemand', '/ipogains', '/smeipo', '/news ipo'],
      },
      { ipo },
    ),
    nothingToday: !books.length,
  };
}

/** One issue that has not listed yet. */
function issueInPlay({ b, s }: InPlay, id: string, ipo: IpoFeed, ctx: RunContext, now: string): CardPayload {
  const allotBy = workingDayAfter(b.end, 1, ctx);
  const listBy = workingDayAfter(b.end, 3, ctx);
  const phase = s === 'Open' ? `Open for bids until ${niceDate(b.end)}` : s === 'Upcoming' ? `Opens for bids on ${niceDate(b.start)}` : `Closed on ${niceDate(b.end)}, waiting to list`;
  const least = minApplication(b);
  const firstDays = ipo.listed.filter((x) => x.board === b.board).map((x) => x.firstGain).sort((p, q) => p - q);
  const quarter = firstDays.length >> 2;
  const cases: [string, number][] = [['The worst', firstDays[0]], ['1 in 4 did this or worse', firstDays[quarter - 1]], ['The middle one', median(firstDays)], ['1 in 4 did this or better', firstDays[firstDays.length - quarter]], ['The best', firstDays[firstDays.length - 1]]];
  const d = b.demand;
  const demandWords = d?.total != null ? `Bids came for ${times(d.total)} the shares on offer: institutions ${times(d.qib)}, large bids ${times(d.nii)}, retail ${times(d.retail)}.` : `NSE's list gives no demand figures for this issue.`;
  const lead = id === 'gmp' ? 'Grey-market premium is not shown. ' : id === 'iposize' ? 'The size of this issue in rupees is not in the data here. ' : '';
  return ipoCard(
    {
      kicker: `${b.symbol} · ${b.board} IPO · NSE`,
      headline: id === 'gmp' ? `${plain(b)}: no grey-market figure is shown here` : id === 'ipodemand' ? (d?.total != null ? `${plain(b)}: ${times(d.total)} subscribed` : `${plain(b)}: no demand figures in NSE's list`) : id === 'iposize' ? `${plain(b)}: its issue size is not in the data here` : `${plain(b)} · ${band(b)}`,
      sub: `${phase}.${least ? ` Minimum application: ${least.words}.` : ''}`,
      blocks: [
        id === 'gmp' && GREY_MARKET,
        {
          type: 'kpis',
          items: [
            { label: 'Price band', value: band(b), sub: b.lot ? `Lot of ${b.lot.toLocaleString('en-IN')} shares` : 'Lot not out' },
            { label: 'Minimum application', value: least ? inr(least.cost) : '—', sub: least ? `${plural(least.lots, 'lot')}, ${least.shares.toLocaleString('en-IN')} shares at ₹${b.high}` : 'Lot not out' },
            { label: 'Total demand', value: times(d?.total), sub: d?.total != null ? `QIB ${times(d.qib)} · NII ${times(d.nii)}` : 'Not in the list' },
            { label: 'Retail demand', value: times(d?.retail), sub: odds(b) != null ? `About ${odds(b)} in 100 would get shares` : 'Not in the list' },
            { label: 'Bidding', value: `${shortDate(b.start)} – ${shortDate(b.end)}`, sub: s },
            { label: 'Due to list by', value: shortDate(listBy), sub: `Allotment by ${shortDate(allotBy)}` },
          ],
        },
        demandChart([b], ipo.asOf),
        d?.total != null && INITIALS,
        least && quarter > 1 && {
          type: 'table',
          title: `${inr(least.cost)} after a first day like the last ${firstDays.length} ${b.board} IPOs`,
          headers: ['First day like', 'Price', 'Value', 'Gain or loss'],
          rows: cases.map(([label, g]) => ({
            cells: [`${label} (${pct(g)})`, inr(r2(b.high! * (1 + g / 100))), inr(Math.round(least.cost * (1 + g / 100))), g ? `${g > 0 ? '+' : '−'}${inr(Math.abs(Math.round((least.cost * g) / 100)))}` : 'None'],
            tones: ['', '', '', toneOf(g)],
            highlight: label.includes('middle'),
          })),
        },
        { type: 'note', text: `${id === 'iposize' ? 'NSE’s list gives the price band and lot, not the number of shares or the rupees raised. ' : ''}${least && quarter > 1 ? `The first-day table is the record of the last 180 days, not a forecast for this issue. ` : ''}${odds(b) != null ? 'The chance of getting shares assumes every retail bid is for the minimum. ' : ''}${NO_VALUATION} ${DUE}` },
      ],
      summary: `${lead}${plain(b)} IPO (${band(b)}, ${b.board}): ${phase.charAt(0).toLowerCase()}${phase.slice(1)}. ${demandWords}${least ? ` Minimum application: ${least.words}.` : ''} Allotment ${allotBy < now ? 'was' : 'is'} due by ${niceDate(allotBy)} and listing ${listBy < now ? 'was' : 'is'} due by ${niceDate(listBy)}.`,
      pills: ['/ipo', '/ipodemand', b.board === 'SME' ? '/smeipo' : '/ipogains', '/listings', `/news ${plain(b).split(' ').slice(0, 2).join(' ')}`],
    },
    { ipo },
  );
}

/** One IPO that has listed in the last 180 days. */
async function listedIpo(x: IpoListing, id: string, ipo: IpoFeed, ctx: RunContext): Promise<CardPayload> {
  await loadHistory(x.symbol, ctx);
  const s = seriesOf(ctx.panel, x.symbol);
  const from = s ? s.dates.findIndex((d) => d >= x.listed) : -1;
  const path = s && from >= 0 && s.close.length - from > 2 ? { t: s.dates.slice(from), v: s.close.slice(from) } : null;
  const peers = ipo.listed.filter((o) => o.board === x.board);
  const rank = peers.filter((o) => o.gain > x.gain).length + 1;
  const since = r2((x.last / x.firstClose - 1) * 100);
  const near = peers.filter((o) => o.symbol !== x.symbol).sort((a, b) => Math.abs(Date.parse(a.listed) - Date.parse(x.listed)) - Math.abs(Date.parse(b.listed) - Date.parse(x.listed))).slice(0, 6);
  return ipoCard(
    {
      kicker: `${x.symbol} · Listed ${x.board} IPO · NSE`,
      headline: id === 'gmp' ? `${plain(x)} has listed: no grey-market figure is shown here` : `${plain(x)} · ${pct(x.gain)} from issue price`,
      sub: `${x.board} · listed on ${niceDate(x.listed)} and closed its first day ${pct(x.firstGain)}. Bidding is over; it now trades like any other stock.`,
      tone: toneOf(x.gain) || 'blue',
      blocks: [
        id === 'gmp' && GREY_MARKET,
        {
          type: 'kpis',
          items: [
            { label: 'Issue price', value: inr(x.issue), sub: x.board },
            { label: 'First close', value: inr(x.firstClose), change: x.firstGain, sub: niceDate(x.listed) },
            { label: `Close, ${shortDate(ipo.pricesAsOf)}`, value: inr(x.last), change: x.gain, sub: 'From issue price' },
            { label: 'Since the first close', value: pct(since), sub: `Number ${rank} of ${peers.length} ${x.board} IPOs from issue price` },
          ],
        },
        path && {
          type: 'viz',
          viz: 'overlay',
          height: 220,
          data: { t: path.t, price: path.v, name: x.symbol, unit: '₹', yLabel: 'Close (₹)', xLabel: 'Date', lines: [], levels: [{ label: 'Issue price', short: 'Issue', value: x.issue, color: 'saffron', fit: true }] },
          caption: `Closes from ${niceDate(path.t[0])} to ${niceDate(path.t[path.t.length - 1])} against the issue price of ${inr(x.issue)}.`,
        },
        near.length > 0 && listingsTable(`${x.board} IPOs that listed around the same time`, near),
        { type: 'note', text: `Subscription figures are kept only until an issue lists.${id === 'iposize' ? ' The rupees raised are not in the data here.' : ''} ${NO_VALUATION}` },
      ],
      symbols: [x.symbol],
      summary: `${id === 'gmp' ? 'Grey-market premium is not shown. ' : ''}${x.name} listed on ${niceDate(x.listed)} at an issue price of ${inr(x.issue)}. It closed at ${inr(x.last)} on ${niceDate(ipo.pricesAsOf)}, ${pct(x.gain)} from issue (${pct(x.firstGain)} on its first day).`,
      pills: [`/stock ${x.symbol}`, '/listings', '/ipogains', '/ipo'],
    },
    { ipo },
  );
}

function greyMarket({ ipo, books, listed, notes }: Desk): CardPayload {
  const rates = baseRates(ipo);
  const wrong = listed.filter((x) => x.firstGain < 0).length;
  return ipoCard(
    {
      kicker: 'Grey-market premium',
      headline: 'Grey-market premium is not shown here',
      sub: `No exchange publishes it. What can be checked: ${listed.length - wrong} of ${listed.length} IPOs closed their first day at or above issue price in the last 180 days, and ${wrong} closed below.`,
      tone: 'warn',
      blocks: [
        ...notes,
        GREY_MARKET,
        demandChart(books.map((x) => x.b), ipo.asOf),
        gainsDots(listed, ipo.pricesAsOf, 'firstGain'),
        {
          type: 'table',
          title: 'Listings of the last 180 days against issue price',
          headers: ['Board', 'Listed', 'Up day one', 'Middle', 'Up now', 'Middle now'],
          rows: BOARDS.flatMap((b) => {
            const xs = listed.filter((x) => x.board === b);
            return xs.length ? [{ cells: [b, String(xs.length), String(xs.filter((x) => x.firstGain > 0).length), pct(median(xs.map((x) => x.firstGain))), String(xs.filter((x) => x.gain > 0).length), pct(median(xs.map((x) => x.gain)))], tones: ['blue', '', '', toneOf(median(xs.map((x) => x.firstGain))), '', toneOf(median(xs.map((x) => x.gain)))], action: b === 'SME' ? '/smeipo' : '/ipogains mainboard' }] : [];
          }),
        },
      ],
      summary: `Grey-market premium is not shown, because no official source publishes it. Last 180 days on NSE: ${rates}.`,
      pills: [...books.slice(0, 2).map((x) => `/ipo ${x.b.symbol}`), '/ipodemand', '/ipogains', '/ipo'],
    },
    { ipo },
  );
}

function pipeline({ ipo, ctx, now, books, listed, board, notes }: Desk): CardPayload {
  const { n } = countWords(books, board);
  const recentFrom = new Date(Date.parse(now) - 30 * 86_400_000).toISOString().slice(0, 10);
  const recent = listed.filter((x) => x.listed >= recentFrom);
  const parts = board ? [board] : BOARDS;
  const stage = (label: string, xs: { board: Board }[], note: string) => ({ label, value: xs.length, parts: parts.map((p) => xs.filter((x) => x.board === p).length), note });
  const inStage = (s: Stage) => books.filter((b) => b.s === s).map((x) => x.b);
  const months = [...new Set(listed.map((x) => x.listed.slice(0, 7)))].sort();
  const first = listed.reduce((m, x) => (x.listed < m ? x.listed : m), ipo.asOf);
  return ipoCard(
    {
      kicker: 'IPO pipeline',
      headline: `${n('Upcoming')} upcoming, ${n('Open')} open, ${n('Waiting to list')} waiting to list, ${recent.length} listed in 30 days`,
      sub: `From the list NSE published on ${niceDate(ipo.asOf)}. An issue appears once its dates are fixed, so companies still waiting for SEBI are not counted.`,
      blocks: [
        ...notes,
        {
          type: 'viz',
          viz: 'funnel',
          height: 230,
          data: {
            unit: 'issues',
            parts: parts.map((p) => [p === 'SME' ? 'SME board' : 'Main board', p === 'SME' ? 'saffron' : 'blue']),
            stages: [stage('Upcoming', inStage('Upcoming'), 'Dates fixed, bidding not begun'), stage('Open for bids', inStage('Open'), 'Can be applied for now'), stage('Waiting to list', inStage('Waiting to list'), 'Bidding closed'), stage('Listed', recent, 'In the last 30 days')],
          },
          caption: `Issues at each stage on ${niceDate(now)}.`,
        },
        ...playTable(books, ctx),
        {
          type: 'viz',
          viz: 'groupbars',
          height: 210,
          data: { unit: '', yLabel: 'Listings', xLabel: 'Month listed', series: parts.map((p) => (p === 'SME' ? 'SME board' : 'Main board')), items: months.map((m) => ({ label: niceDate(`${m}-01`).slice(2).slice(0, 4).trim(), values: parts.map((p) => listed.filter((x) => x.board === p && x.listed.startsWith(m)).length) })) },
          caption: `IPOs that listed on NSE in each month. The list goes back 180 days, so the first bar counts only from ${niceDate(first)}.`,
        },
        recent.length > 0 && listingsTable(`Listed in the last 30 days: ${recent.length}${recent.length > 8 ? ', latest 8' : ''}`, recent.slice(0, 8)),
        { type: 'note', text: `${DUE} The size of each issue in rupees is not in NSE's list.` },
      ],
      summary: `On ${niceDate(now)}: ${n('Upcoming')} IPOs upcoming, ${n('Open')} open, ${n('Waiting to list')} waiting to list, and ${recent.length} listed in the last 30 days (${parts.map((p) => `${recent.filter((x) => x.board === p).length} ${p}`).join(', ')}).`,
      pills: ['/ipocal', '/ipodemand', '/listings', '/ipogains', '/smeipo'],
    },
    { ipo },
  );
}

function demand({ ipo, ctx, books, board, notes }: Desk): CardPayload {
  const ranked = books.filter((x) => x.b.demand?.total != null).sort((a, b) => b.b.demand!.total! - a.b.demand!.total!);
  const without = books.filter((x) => x.b.demand?.total == null);
  if (!ranked.length) {
    return {
      ...ipoCard(
        {
          kicker: 'IPO demand',
          headline: books.length ? 'NSE gives no demand figures for the issues in play' : `No ${board === 'SME' ? 'SME ' : ''}IPO is open, coming or waiting to list`,
          sub: 'How many times an issue was bid for is published from the first day of bidding until it lists.',
          blocks: [...notes, ...playTable(books, ctx), { type: 'note', text: `${baseRates(ipo)}.` }],
          summary: 'There are no subscription figures in NSE’s list right now.',
          pills: ['/ipo', '/ipogains', '/listings'],
        },
        { ipo },
      ),
      nothingToday: true,
    };
  }
  const [top] = ranked;
  const d = top.b.demand!;
  const row = ({ b, s }: InPlay): TableRow => ({ cells: [plain(b), times(b.demand?.total), times(b.demand?.qib), times(b.demand?.nii), times(b.demand?.retail), s], tones: ['blue', (b.demand?.total || 0) >= 1 ? 'up' : 'down', '', '', '', ''], action: `/ipodemand ${b.symbol}` });
  return ipoCard(
    {
      kicker: 'IPO demand',
      headline: `${plain(top.b)} drew the most bids: ${times(d.total)} the shares on offer`,
      sub: `Most subscribed of ${ranked.length} issues in play. Institutions bid ${times(d.qib)}, large bidders ${times(d.nii)} and retail ${times(d.retail)}.`,
      blocks: [
        ...notes,
        demandChart([top.b], ipo.asOf),
        ranked.length > 1 && demandChart(ranked.map((x) => x.b), ipo.asOf),
        { type: 'table', title: 'Times subscribed, by kind of bidder (tap an issue)', headers: ['Issue', 'Whole', 'QIB', 'NII', 'Retail', 'Status'], rows: ranked.map(row) },
        without.length > 0 && { type: 'note', text: `NSE's list gives no demand figures for ${without.map((x) => plain(x.b)).join(', ')}.` },
        INITIALS,
        { type: 'note', text: 'High demand lowers the chance of getting shares. It does not say how the share will do after listing.' },
      ],
      summary: `${plain(top.b)} is the most subscribed IPO in play: ${times(d.total)} overall, institutions ${times(d.qib)}, large bids ${times(d.nii)}, retail ${times(d.retail)} (NSE, ${niceDate(ipo.asOf)}).${ranked.length > 1 ? ` Then ${ranked.slice(1).map((x) => `${plain(x.b)} ${times(x.b.demand!.total)}`).join(', ')}.` : ''}`,
      pills: [...ranked.slice(0, 3).map((x) => `/ipodemand ${x.b.symbol}`), '/ipo', '/ipogains'],
    },
    { ipo },
  );
}

async function sizes({ ipo, ctx, books, notes }: Desk): Promise<CardPayload> {
  const past = await recordedSection('iposize', '', 'Sizes of issues in play then', ctx, (viz) => viz === 'dotplot' || viz === 'donut');
  const card = ipoCard(
    {
      kicker: 'IPO sizes',
      headline: 'The size of each issue in rupees is not in the daily data',
      sub: `NSE's IPO list gives the price band and the lot, not the number of shares.${past.length ? ' The last sizes held are the dated charts below.' : ''} The offer document states it.`,
      tone: 'warn',
      blocks: [...notes, ...past, ...playTable(books, ctx), { type: 'note', text: DUE }],
      summary: `Issue sizes in rupees are not in the data this website gets each day.${past.length ? ' It shows the sizes last recorded instead, with their date.' : ''} ${books.length ? `The table has the price band and the least amount to apply for of the ${plural(books.length, 'issue')} in play.` : 'No issue is in play today.'}`,
      pills: ['/ipo', '/ipopipe', '/ipodemand', '/smeipo'],
    },
    { ipo },
  );
  return books.length ? card : { ...card, nothingToday: true };
}

function calendar({ ipo, ctx, now, books, listed, board, notes }: Desk): CardPayload {
  const { line } = countWords(books, board);
  const rows = [...books].sort((a, b) => a.b.end.localeCompare(b.b.end)).map(({ b, s }) => ({ b, s, allotted: workingDayAfter(b.end, 1, ctx), due: workingDayAfter(b.end, 3, ctx) }));
  const next = rows.filter((r) => r.due >= now).sort((a, b) => a.due.localeCompare(b.due))[0];
  const nextOpen = rows.filter((r) => r.s === 'Upcoming').sort((a, b) => a.b.start.localeCompare(b.b.start))[0];
  const closing = rows.find((r) => r.s === 'Open');
  const days = [...new Set(listed.map((x) => x.listed))].sort().reverse().slice(0, 8);
  const colour: Record<Stage, string> = { Open: 'blue', Upcoming: 'saffron', 'Waiting to list': 'muted' };
  const what = closing ? `Next to close: ${plain(closing.b)} on ${niceDate(closing.b.end)}` : nextOpen ? `Next to open: ${plain(nextOpen.b)} on ${niceDate(nextOpen.b.start)}` : next ? `Next listings are due by ${niceDate(next.due)}` : 'Nothing is scheduled in NSE’s list';
  return {
    ...ipoCard(
      {
        kicker: 'IPO calendar',
        headline: what,
        sub: `${line}.`,
        blocks: [
          ...notes,
          rows.length > 0 && {
            type: 'viz',
            viz: 'gantt',
            height: 80 + rows.length * 40,
            data: {
              today: now, xLabel: 'Date', yLabel: 'Issue', legend: [['Bids', 'blue'], ['Listing due', 'green', true]],
              rows: rows.map(({ b, s, due }) => ({ label: cutName(plain(b)), sub: band(b), from: b.start, to: b.end, end: due, color: colour[s] === 'muted' ? 'blue' : colour[s], note: `Bids ${shortDate(b.start)} – ${shortDate(b.end)}, due to list by ${shortDate(due)}` })),
            },
            caption: 'Each bar is the bidding window, which ends on the day shown; the line after it runs to the day the share is due to list.',
          },
          rows.length > 0 && {
            type: 'table',
            title: 'Dates of each issue',
            headers: ['Issue', 'Opens', 'Closes', 'Lists by', 'Allotment by', 'Status'],
            rows: rows.map(({ b, s, allotted, due }) => ({ cells: [plain(b), shortDate(b.start), shortDate(b.end), shortDate(due), shortDate(allotted), s], tones: ['blue', '', '', '', '', s === 'Open' ? 'up' : ''], action: `/ipo ${b.symbol}` })),
          },
          days.length > 0 && {
            type: 'table',
            title: `The last ${days.length} days with a listing`,
            headers: ['Listed on', 'IPOs', 'Names'],
            rows: days.map((day) => {
              const xs = listed.filter((x) => x.listed === day);
              return { cells: [niceDate(day), String(xs.length), xs.map(plain).join(', ')] };
            }),
          },
          { type: 'note', text: DUE },
        ],
        summary: `${what}. ${line}.${rows.length ? ` ${rows.map((r) => `${plain(r.b)}: bids ${shortDate(r.b.start)} – ${shortDate(r.b.end)}, due to list by ${niceDate(r.due)}`).join('. ')}.` : ''}`,
        pills: [...rows.slice(0, 2).map((r) => `/ipo ${r.b.symbol}`), '/ipopipe', '/listings', '/eventcal'],
      },
      { ipo },
    ),
    nothingToday: !rows.length,
  };
}

function latestListings({ ipo, listed, board, notes }: Desk): CardPayload {
  const latest = listed.slice(0, 12);
  const [x] = latest;
  if (!x) return ipoCard({ headline: 'No IPO has listed in the last 180 days', sub: 'NSE’s list is empty for this board.', blocks: notes, summary: 'No listings in the last 180 days.', pills: ['/ipo'] }, { ipo });
  const kept = latest.filter((l) => l.gain >= l.firstGain).length;
  const up = latest.filter((l) => l.firstGain > 0).length;
  return ipoCard(
    {
      kicker: 'Latest listings',
      headline: `Newest: ${plain(x)}, listed ${niceDate(x.listed)}, now ${pct(x.gain)} from issue price`,
      sub: `Of the latest ${latest.length}${board ? ` ${board}` : ''} listings, ${up} closed their first day above issue price. ${kept} are higher now than at that first close.`,
      tone: toneOf(x.gain) || 'blue',
      blocks: [
        ...notes,
        {
          type: 'viz',
          viz: 'dotplot',
          height: 90 + latest.length * 26,
          data: {
            scale: 'linear', unit: '%', digits: 1, zero: 0, zeroLabel: 'Issue price', clamp: [-60, 120], join: true, link: true, xLabel: 'Change from issue price', yLabel: 'Listing', valueLabel: 'Now', legend: [['First close', 'blue', true], ['Now, above issue', 'up'], ['Now, below issue', 'down']],
            rows: latest.map((l) => ({ label: l.symbol, value: pct(l.gain), tone: toneOf(l.gain), dots: [{ v: l.firstGain, label: l.symbol, note: `First close ${inr(l.firstClose)}`, tone: 'blue', ring: true }, { v: l.gain, label: l.symbol, note: `Now ${inr(l.last)}`, tone: l.gain >= 0 ? 'up' : 'down', big: true }] })),
          },
          caption: `From the first day's close (ring) to the close of ${niceDate(ipo.pricesAsOf)} (dot), both against issue price.`,
        },
        listingsTable(`The latest ${latest.length} of ${listed.length} listings in 180 days`, latest),
        { type: 'note', text: 'The price a share opened at on its first day is not in the data here, only closes, so a gain at the opening bell is not shown.' },
      ],
      summary: `The newest listing is ${plain(x)} (${niceDate(x.listed)}): issue price ${inr(x.issue)}, first close ${inr(x.firstClose)} (${pct(x.firstGain)}), ${inr(x.last)} on ${niceDate(ipo.pricesAsOf)} (${pct(x.gain)}). Of the latest ${latest.length}, ${up} closed day one above issue price.`,
      pills: [`/ipo ${x.symbol}`, '/ipogains', '/listings sme', '/listings mainboard', '/newlisted'],
    },
    { ipo },
  );
}

function gains({ ipo, listed, board, notes }: Desk): CardPayload {
  const count = (least: number) => listed.filter((x) => (least ? x.gain >= least : x.gain > 0));
  const ranked = [...listed].sort((a, b) => b.gain - a.gain);
  const parts = board ? [board] : BOARDS;
  const stage = (label: string, xs: IpoListing[]) => ({ label, value: xs.length, parts: parts.map((p) => xs.filter((x) => x.board === p).length) });
  const [best, worst] = [ranked[0], ranked[ranked.length - 1]];
  const above = count(0).length;
  const mid = median(listed.map((x) => x.gain));
  const kind = board ? `${board} IPOs` : 'IPOs';
  return ipoCard(
    {
      kicker: 'IPOs since listing',
      headline: `${above} of ${listed.length} ${kind} of the last 180 days are above issue price`,
      sub: `The middle one is ${pct(mid)}.${board ? ` Best: ${plain(best)}, ${pct(best.gain)}. Worst: ${plain(worst)}, ${pct(worst.gain)}.` : ` ${parts.map((p) => `${p}: ${count(0).filter((x) => x.board === p).length} of ${listed.filter((x) => x.board === p).length} above`).join('. ')}.`}`,
      tone: toneOf(mid) || 'blue',
      blocks: [
        ...notes,
        {
          type: 'viz',
          viz: 'funnel',
          height: 220,
          data: { unit: 'IPOs', share: true, parts: parts.map((p) => [p === 'SME' ? 'SME board' : 'Main board', p === 'SME' ? 'saffron' : 'blue']), stages: [stage('Listed in 180 days', listed), stage('Above issue price', count(0)), stage('Up 25% or more', count(25)), stage('Doubled', count(100))] },
          caption: `Closes of ${niceDate(ipo.pricesAsOf)} against issue price.`,
        },
        gainsDots(listed, ipo.pricesAsOf),
        gainsByMonth(listed, ipo.pricesAsOf),
        listingsTable('The 6 best since issue', ranked.slice(0, 6)),
        listingsTable('The 6 worst since issue', ranked.slice(-6).reverse()),
        { type: 'note', text: 'These are gains for someone who was allotted shares at the issue price. Many applicants get none, and buyers on the first day paid another price.' },
      ],
      summary: `${above} of ${listed.length} ${kind} listed in the last 180 days are above issue price on ${niceDate(ipo.pricesAsOf)}; the middle one is ${pct(mid)}. Best: ${plain(best)} (${pct(best.gain)}). Worst: ${plain(worst)} (${pct(worst.gain)}).`,
      pills: [`/ipo ${best.symbol}`, ...BOARDS.filter((b) => b !== board).map((b) => `/ipogains ${b.toLowerCase()}`), '/listings', '/ipovintage'],
    },
    { ipo },
  );
}

async function perYear({ ipo, ctx, listed, notes }: Desk): Promise<CardPayload> {
  const past = await recordedSection('ipoyear', '', 'IPOs that opened in each year and month', ctx, (viz) => viz !== 'donut');
  const first = listed.reduce((m, x) => (x.listed < m ? x.listed : m), ipo.asOf);
  const months = [...new Set(listed.map((x) => x.listed.slice(0, 7)))].sort();
  const on = (m: string, b: Board) => listed.filter((x) => x.listed.startsWith(m) && x.board === b).length;
  const busiest = months.map((m) => ({ m, n: on(m, 'Mainboard') + on(m, 'SME') })).sort((a, b) => b.n - a.n)[0];
  const monthWords = (m: string) => niceDate(`${m}-01`).slice(2);
  return ipoCard(
    {
      kicker: 'IPOs over time',
      headline: `${listed.length} IPOs listed on NSE since ${niceDate(first)}; ${monthWords(busiest.m)} was busiest with ${busiest.n}`,
      sub: `The daily list goes back 180 days, so whole years cannot be counted from it.${past.length ? ' The counts for 2022 to 2026 below were recorded earlier and carry their date.' : ''}`,
      blocks: [
        ...notes,
        {
          type: 'viz',
          viz: 'groupbars',
          height: 210,
          data: { unit: '', yLabel: 'Listings', xLabel: 'Month listed', series: ['Main board', 'SME board'], items: months.map((m) => ({ label: monthWords(m).trim().slice(0, 3), values: [on(m, 'Mainboard'), on(m, 'SME')] })) },
          caption: `IPOs by the month they listed, ${niceDate(first)} to ${niceDate(ipo.asOf)}.`,
        },
        ...past,
        { type: 'table', title: 'Listings by month, and how many are above issue price', headers: ['Month', 'Main board', 'SME', 'Above'], rows: [...months].reverse().map((m) => ({ cells: [monthWords(m), String(on(m, 'Mainboard')), String(on(m, 'SME')), `${listed.filter((x) => x.listed.startsWith(m) && x.gain > 0).length} of ${on(m, 'Mainboard') + on(m, 'SME')}`] })) },
      ],
      summary: `${listed.length} IPOs listed on NSE from ${niceDate(first)} to ${niceDate(ipo.asOf)}: ${listed.filter((x) => x.board === 'Mainboard').length} on the main board and ${listed.filter((x) => x.board === 'SME').length} on the SME board. ${monthWords(busiest.m)} had most (${busiest.n}).${past.length ? ' Yearly counts since 2022 come from a dated recording.' : ''}`,
      pills: ['/ipovintage', '/ipogains', '/ipopipe', '/listings'],
    },
    { ipo },
  );
}

/** How the IPOs of one year have done since. Only listings of the last 180 days are held. */
function vintage(arg: string, ipo: IpoFeed, ctx: RunContext): CardPayload {
  const years = [...new Set(ipo.listed.map((x) => x.listed.slice(0, 4)))].sort().reverse();
  const count = (y: string) => ipo.listed.filter((x) => x.listed.startsWith(y)).length;
  const typed = /\b(?:19|20)\d\d\b/.exec(arg)?.[0];
  const odd = arg.replace(/\b(?:19|20)\d\d\b/, ' ').split(/\s+/).filter((w) => w && !QUESTION_WORDS.has(w.toLowerCase()) && !/^(?:sme|main-?board|board)$/i.test(w)).join(' ');
  const year = typed || [...years].sort((a, b) => count(b) - count(a))[0];
  const board: Board | null = /\bsme\b/i.test(arg) ? 'SME' : /\bmain\s?-?board\b/i.test(arg) ? 'Mainboard' : null;
  const notes: CardBlock[] = odd ? [{ type: 'note', text: `"${odd}" was not understood, so it is not used. Type a year, and sme or mainboard.` }] : [];
  const listed = ipo.listed.filter((x) => x.listed.startsWith(year || '-') && (!board || x.board === board));
  const first = ipo.listed.reduce((m, x) => (x.listed < m ? x.listed : m), ipo.asOf);
  if (!listed.length) {
    return ipoCard(
      {
        kicker: `IPOs of ${year}`,
        headline: `How the IPOs of ${year} have done is not known here`,
        sub: `NSE's IPO list reaches back 180 days, to ${niceDate(first)}, so it holds no issue prices from ${year}.`,
        tone: 'warn',
        blocks: [...notes, { type: 'table', title: 'What is held', headers: ['Listed in', 'IPOs', 'Above issue price now'], rows: years.map((y) => ({ cells: [y, String(count(y)), String(ipo.listed.filter((x) => x.listed.startsWith(y) && x.gain > 0).length)], tones: ['blue', '', ''], action: `/ipovintage ${y}` })) }, listingsTable('The latest listings', ipo.listed.slice(0, 6))],
        summary: `The issue prices of IPOs from ${year} are not held here. The list covers listings since ${niceDate(first)}: try /ipovintage ${years[0]}. For a company you know, /ret shows its price change.`,
        pills: [`/ipovintage ${years[0]}`, '/ipogains', '/ipoyear'],
      },
      { ipo },
    );
  }
  const nifty = subjectOf('Nifty 50', ctx)!.series;
  const market = (from: string) => {
    const at = nifty.dates.findIndex((d) => d >= from);
    return at < 0 ? null : (nifty.close[nifty.close.length - 1] / nifty.close[at] - 1) * 100;
  };
  const rows = listed.map((x) => ({ x, since: (x.last / x.firstClose - 1) * 100, market: market(x.listed) }));
  const beat = rows.filter((r) => r.market != null && r.since > r.market).length;
  const popped = rows.filter((r) => r.x.firstGain > 0);
  const kept = popped.filter((r) => r.since > 0).length;
  const ranked = [...listed].sort((a, b) => b.gain - a.gain);
  const ends = ranked.length > 16 ? [...ranked.slice(0, 8), ...ranked.slice(-8)] : ranked;
  const whole = first.slice(0, 4) === year && first > `${year}-01-31`;
  const above = listed.filter((x) => x.gain > 0).length;
  const kind = board ? `${board} IPOs` : 'IPOs';
  const far = [...rows].sort((a, b) => Math.abs(b.x.firstGain) + Math.abs(b.since) - Math.abs(a.x.firstGain) - Math.abs(a.since)).slice(0, 40);
  return ipoCard(
    {
      kicker: `IPOs of ${year}`,
      headline: `${above} of ${listed.length} ${kind} listed in ${year} are above issue price`,
      sub: `${whole ? `The list starts on ${niceDate(first)}, so earlier ones are not counted. ` : ''}After the first day's close, ${beat} did better than the Nifty 50.`,
      tone: above * 2 >= listed.length ? 'up' : 'down',
      blocks: [
        ...notes,
        {
          type: 'viz',
          viz: 'quadrant',
          height: 290,
          data: { xLabel: 'First day, from issue price', yLabel: 'Since the first close', xUnit: '%', yUnit: '%', xMid: 0, yMid: 0, quads: ['FELL, THEN ROSE', 'ROSE, KEPT RISING', 'FELL, KEPT FALLING', 'ROSE, THEN FELL'], points: far.map((r) => ({ label: r.x.symbol, x: r2(r.x.firstGain), y: r2(r.since), note: `Listed ${niceDate(r.x.listed)}` })) },
          caption: `${popped.length} of ${listed.length} closed day one above issue price; ${kept} of those have risen further since that close.${far.length < listed.length ? ` The chart shows the ${far.length} with the largest moves.` : ''}`,
        },
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + ends.length * 19,
          data: { unit: '%', digits: 1, xLabel: 'Change from issue price', yLabel: 'IPO', legend: ['Above issue', 'Below issue'], items: ends.map((x) => ({ label: x.symbol, value: x.gain, note: `${plain(x)} · first day ${pct(x.firstGain)}` })) },
          caption: ends.length < ranked.length ? `The 8 best and 8 worst of ${ranked.length}, to ${niceDate(ipo.pricesAsOf)}.` : `All ${ranked.length}, to ${niceDate(ipo.pricesAsOf)}.`,
        },
        gainsDots(listed, ipo.pricesAsOf),
        listingsTable('The 6 best', ranked.slice(0, 6)),
        { type: 'note', text: 'Issue prices are what people who were allotted shares paid. The Nifty 50 is measured from the same day as each first close.' },
      ],
      summary: `${above} of ${listed.length} ${kind} listed in ${year}${whole ? ` since ${niceDate(first)}` : ''} are above issue price on ${niceDate(ipo.pricesAsOf)}. ${popped.length} closed day one higher, and ${kept} of those rose further. ${beat} did better than the Nifty 50 after their first close. Best: ${plain(ranked[0])} (${pct(ranked[0].gain)}).`,
      pills: [`/ipo ${ranked[0].symbol}`, `/ipovintage ${year} ${board === 'SME' ? 'mainboard' : 'sme'}`, '/ipogains', '/ipoyear'],
    },
    { ipo },
  );
}

function smeBoard({ ipo, ctx, books, listed, notes }: Desk): CardPayload {
  const { line } = countWords(books, 'SME');
  const rows = listed.map((x) => ({ x, q: quoteOf(x.symbol, ctx) }));
  const traded = rows.map((r) => (r.q?.traded && r.q.date === ipo.pricesAsOf ? r.q.turnoverCr : 0));
  const thin = traded.filter((v) => v < 1).length;
  const ranked = [...listed].sort((a, b) => b.gain - a.gain);
  const ends = ranked.length > 14 ? [...ranked.slice(0, 7), ...ranked.slice(-7)] : ranked;
  const above = listed.filter((x) => x.gain > 0).length;
  const value = (k: number) => (traded[k] ? shortInr(traded[k] * 1e7) : 'No trade');
  const dots = rows.flatMap((r, k) => (traded[k] > 0 ? [{ v: Math.max(0.01, r2(traded[k])), label: r.x.symbol, note: `${shortInr(traded[k] * 1e7)} · ${pct(r.x.gain)} from issue`, tone: r.x.gain >= 0 ? 'up' : 'down' }] : []));
  const example = books.map((p) => minApplication(p.b)).find(Boolean);
  return ipoCard(
    {
      kicker: 'SME IPOs',
      headline: line,
      sub: `${above} of ${listed.length} SME listings of the last 180 days are above issue price; the middle one is ${pct(median(listed.map((x) => x.gain)))}. ${thin} of them traded under ₹1 crore on ${niceDate(ipo.pricesAsOf)}.`,
      tone: 'blue',
      blocks: [
        ...notes,
        ...playTable(books, ctx),
        dots.length > 0 && {
          type: 'viz',
          viz: 'dotplot',
          height: 170,
          data: { scale: 'log', unit: '₹ Cr', digits: 2, xLabel: '₹ crore traded, in steps of ten times', yLabel: 'Board', valueLabel: 'Middle', markLabel: 'middle one', legend: [['Above issue', 'up'], ['Below issue', 'down']], rows: [{ label: 'SME', value: shortInr(median(dots.map((d) => d.v)) * 1e7), mark: r2(median(dots.map((d) => d.v))), dots }] },
          caption: `Money traded on ${niceDate(ipo.pricesAsOf)} in each SME share listed in the last 180 days.${dots.length < listed.length ? ` ${listed.length - dots.length} did not trade.` : ''} Where little trades, selling can be slow.`,
        },
        listed.length > 0 && {
          type: 'viz',
          viz: 'divbars',
          height: 56 + ends.length * 19,
          data: { unit: '%', digits: 1, xLabel: 'Change from issue price', yLabel: 'IPO', legend: ['Above issue', 'Below issue'], items: ends.map((x) => ({ label: x.symbol, value: x.gain, note: plain(x) })) },
          caption: ends.length < ranked.length ? `The 7 best and 7 worst of ${ranked.length} SME listings.` : `All ${ranked.length} SME listings.`,
        },
        listed.length > 0 && {
          type: 'table',
          title: `The latest 12 of ${listed.length} SME listings`,
          headers: ['IPO', 'Now', 'Issue', 'Listed', 'Traded'],
          rows: rows.slice(0, 12).map(({ x }, k) => ({ cells: [`${plain(x)} (${x.symbol})`, `${inr(x.last)} (${pct(x.gain)})`, inr(x.issue), shortDate(x.listed), value(k)], tones: ['blue', toneOf(x.gain), '', '', ''], action: `/ipo ${x.symbol}` })),
        },
        { type: 'note', text: `One person must apply for at least ${SMALLEST_BID.SME.lots} lots worth more than ₹${SMALLEST_BID.SME.above / 1e5} lakh in an SME issue${example ? `, such as ${example.words}` : ''}. SME shares also trade in lots, not one by one. ${DUE}` },
      ],
      summary: `${line}. ${above} of ${listed.length} SME IPOs of the last 180 days are above issue price, the middle one ${pct(median(listed.map((x) => x.gain)))}. ${thin} traded under ₹1 crore on ${niceDate(ipo.pricesAsOf)}.`,
      pills: [...books.slice(0, 2).map((x) => `/ipo ${x.b.symbol}`), '/ipogains sme', '/ipovintage sme', '/ipo'],
    },
    { ipo },
  );
}

// ─── For the on-device model ────────────────────────────────────────────────

/** Facts for the on-device model when the question is about IPOs. */
export function ipoFacts(query: string, ctx: Pick<RunContext, 'feeds'>, nowMs: number = Date.now()): string {
  const ipo = ctx.feeds.ipo;
  if (!ipo?.asOf) return 'NSE IPO list: not available right now.';
  const { open, upcoming, awaiting } = ipoPipeline(ctx.feeds, nowMs);
  const line = (b: IpoBook, s: string) => {
    const least = minApplication(b);
    return `${b.name} (${b.symbol}, ${b.board}, ${s}, bidding ${b.start} to ${b.end}): price band ${band(b)}, lot ${b.lot ?? 'not published'}${least ? `, minimum application ${least.words}` : ''}, demand total ${times(b.demand?.total)}, QIB ${times(b.demand?.qib)}, retail ${times(b.demand?.retail)}.`;
  };
  const { listing, unknown } = findIpo(query, ipo);
  return [
    `NSE IPO list read on ${ipo.asOf}: ${open.length} open, ${upcoming.length} upcoming, ${awaiting.length} waiting to list.`,
    `Last 180 days: ${baseRates(ipo) || 'no listings'}.`,
    ...(listing
      ? [`${listing.name} (${listing.symbol}) is already listed (${listing.listed}): issue price ${inr(listing.issue)}, close ${inr(listing.last)} on ${ipo.pricesAsOf} (${pct(listing.gain)}). Applications are closed.`]
      : unknown && /[A-Z]/.test(unknown)
        ? [`No IPO called "${unknown}" is in this list.`]
        : []),
    ...open.slice(0, 4).map((b) => line(b, 'open')),
    ...upcoming.slice(0, 2).map((b) => line(b, 'upcoming')),
    ...awaiting.slice(0, 2).map((b) => line(b, 'waiting to list')),
    'Grey-market premium, issue size and company profits are not in this list.',
  ].join('\n');
}
