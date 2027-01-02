/** What the index and sector cards share: reading what was typed, the lists of indices and members, and a few repeated blocks. */
import { splitIndex, stocksIn } from '../../core/stockLookup';
import type { CardBlock, CardPayload, IndexEntry, TableRow } from '../../types';
import { num, pct, toneOf } from '../format';
import { coreSnaps, cutPeriod, indexSnap, loadHistory, marketBreadth, niceDate, quoteOf, readPeriod, seriesOf, snapOf, subjectOf, type PeriodKey, type Snap } from '../kit';
import { THEMES } from '../planner';
import { spanReturn, type Span } from '../quantMath';
import type { RunContext } from '../terminalEngine';

export const NIFTY = 'Nifty 50';

/** Commands of the index and sector cards. They call for a recorded chart themselves where one still adds something. */
export const SECTOR_COMMANDS = new Set(
  ('indices sectors sector sectorboard indexlist niftyrot indexpe indexval indexmap indexyield indexladder indexrange indexrisk constituents indexmix rrg sectorheat sectorbump ' +
    'sectorcorr sectorwidth sectorvalue sectorlead sectorpath sectormix sectormovers').split(' '),
);

// ─── Which indices ──────────────────────────────────────────────────────────

export type IndexGroup = 'broad' | 'sector' | 'theme' | 'strategy' | 'bond' | 'derived';

const BOND = /G-?sec|bond|1D Rate/i;
/** Worked out from another index or from futures: two of them move twice as far as the Nifty 50, or the other way. */
const DERIVED = /Arbitrage|Futures|Leverage|Inverse|USD|Dividend Points/i;
const STRATEGY = /Alpha|Volatility|Quality|Value|Momentum|Equal Weight|Dividend|High Beta|Growth|Liquid|Multifactor/i;
const BROAD = /^nifty ?(?:\d+|next \d+|midcap \d+|midcap select|smallcap \d+|midsmallcap ?400.*|largemidcap 250|microcap 250|total market|500 multicap 50:25:25|500 largemidsmall.*|sme emerge|india fpi 150)$/i;
const SECTOR =
  /^nifty ?(?:500 |midsmall )?(?:auto|(?:psu |private )?bank|financial services.*|fmcg|healthcare(?: index)?|it(?: & telecom)?|media|metal|pharma|realty|consumer durables|oil & gas|cement|chemicals|capital goods|capital markets|construction|consumer services|power|telecommunications|insurance|nbfc|hospitals|housing finance|retail|small finance banks.*|sugar & ethanol|commercial & transport services)$/i;

/** The kind of index, going by NSE's own families. Null for the India VIX, which is not a basket of shares. */
export function groupOf(name: string, ctx: RunContext): IndexGroup | null {
  if (name === 'India VIX') return null;
  if (ctx.panel.sectorMembers[name]) return 'sector';
  if (BOND.test(name)) return 'bond';
  if (DERIVED.test(name)) return 'derived';
  if (STRATEGY.test(name)) return 'strategy';
  if (BROAD.test(name)) return 'broad';
  return SECTOR.test(name) ? 'sector' : 'theme';
}

export const GROUP_WORDS: Record<IndexGroup, string> = { broad: 'broad market', sector: 'sector', theme: 'theme', strategy: 'strategy', bond: 'bond', derived: 'futures, inverse and leveraged' };

/** Every index of shares, or those of one group. Bond and futures-based indices only when asked for. */
export function indicesIn(group: IndexGroup | null, ctx: RunContext): string[] {
  return Object.keys(ctx.panel.indices).filter((n) => {
    const g = groupOf(n, ctx);
    return group ? g === group : g != null && g !== 'bond' && g !== 'derived';
  });
}

/** The sector indices with a price history and a member list: what every sector ranking covers. */
export function sectorNames(ctx: RunContext): string[] {
  return Object.keys(ctx.panel.sectorMembers).filter((n) => ctx.panel.indices[n]?.series);
}

/** Indices of shares with a price history, for rankings over a period. */
export function trackedIndices(ctx: RunContext): string[] {
  return indicesIn(null, ctx).filter((n) => ctx.panel.indices[n].series);
}

/** "Auto" for the Nifty Auto. Names that need the word, such as the Nifty 50, keep it. */
export function shortName(name: string): string {
  return name.replace(/^nifty india corporate group index - /i, '').replace(/^nifty\s+(?=[a-z])/i, '').replace(/ index$/i, '');
}

const SHORTER: [RegExp, string][] = [
  [/^India /, ''], [/Small Finance.*/, 'Small finance'], [/Financial Services/, 'Financials'], [/Consumer Durables/, 'Durables'], [/Opportunities /, ''], [/Equal Weight/, 'equal'],
  [/Low[- ]Volatility/, 'low vol'], [/High Dividend Yield/, 'High yield'], [/Infrastructure/, 'Infra'], [/Transportation & /, ''], [/Commercial & Transport Services/, 'Transport, services'],
  [/India /, ''], [/Consumption/, 'consumer'], [/^nifty(?=\d)/i, ''], [/Multifactor /, ''], [/Total Market/, 'All'], [/Momentum Quality/, 'MQ'], [/(Multi|Flexi|Small|Mid)cap ?/, '$1 '],
  [/Momentum/, 'mom.'], [/Select | Corporate/g, ''], [/Automotive/, 'autos'], [/(Non-Cyclical) Consumer/, '$1'], [/ & Telecom/, ''],
];

/** The short name, cut down word by word until it fits beside a bar on a phone. */
export function barName(name: string, most = 17): string {
  return SHORTER.reduce((s, [long, brief]) => (s.length > most ? s.replace(long, brief) : s), shortName(name));
}

const TICKS: Record<string, string> = {
  'Consumer Durables': 'Durables', 'Financial Services': 'Financials', Infrastructure: 'Infra', Commodities: 'Commodity', 'Private Bank': 'Pvt Bank', 'India Consumption': 'Consumption',
  'Services Sector': 'Services', 'India Defence': 'Defence', 'Dividend Opportunities 50': 'Dividend 50', 'Total Market': 'All market',
};

/** The same in ten letters or so, for charts that cut a longer name. */
export function tick(name: string): string {
  const s = shortName(name);
  return TICKS[s] || s.replace(/^(Small|Mid|Micro)cap /, '$1 ').replace(/^Nifty(\d+) (Equal Weight|Low Volatility|Momentum|Value)/, '$1 $2').replace('Equal Weight', 'equal').replace('Low Volatility', 'low vol');
}

export interface IndexRow {
  name: string;
  label: string;
  idx: IndexEntry;
  /** Figures from its past closes; null when none are held. */
  snap: Snap | null;
}

export function indexRows(names: string[], ctx: RunContext): IndexRow[] {
  return names.map((name) => ({ name, label: shortName(name), idx: ctx.panel.indices[name], snap: indexSnap(name, ctx) }));
}

// ─── Members ────────────────────────────────────────────────────────────────

const loose = (s: string) => s.toLowerCase().replace(/^nifty\s+/, '').replace(/[^a-z0-9]/g, '').replace(/s$/, '');

/** NSE's industry groups: lists of leading companies with no index of their own. */
function industryNamed(phrase: string, ctx: RunContext): string | null {
  const key = loose(phrase);
  return Object.keys(ctx.panel.sectorMembers).find((n) => !ctx.panel.indices[n] && loose(n) === key) || null;
}

export interface MemberList {
  codes: string[];
  /** True when this is NSE's list for the index itself; false when it is the industry group of the same name. */
  own: boolean;
}

export function membersOf(name: string, ctx: RunContext): MemberList | null {
  const own = ctx.panel.sectorMembers[name] || ctx.panel.indexMembers?.[name];
  if (own) return { codes: own, own: true };
  const industry = industryNamed(name, ctx);
  return industry ? { codes: ctx.panel.sectorMembers[industry], own: false } : null;
}

/** The industry NSE puts a company in. Known for the companies of the Nifty 500. */
export function industryOf(sym: string, ctx: RunContext): string {
  return Object.keys(ctx.panel.sectorMembers).find((n) => !ctx.panel.indices[n] && ctx.panel.sectorMembers[n].includes(sym)) || ctx.universe?.bySymbol.get(sym)?.sector || 'Not stated';
}

export interface Member {
  sym: string;
  name: string;
  close: number | null;
  /** % change of the last session. Null when it did not trade. */
  day: number | null;
  valCr: number;
  snap: Snap | null;
}

export function memberFigures(codes: string[], ctx: RunContext): Member[] {
  const leading = new Map(coreSnaps(ctx).map((s) => [s.sym, s]));
  return codes.map((sym) => {
    const snap = leading.get(sym) || snapOf(sym, ctx);
    const q = quoteOf(sym, ctx);
    const day = snap?.r1d ?? (q?.traded ? q.chg : null);
    return { sym, name: q?.name || snap?.name || sym, close: snap && !snap.stale ? snap.last : (q?.close ?? snap?.last ?? null), day, valCr: q?.turnoverCr ?? snap?.turnoverCr ?? 0, snap };
  });
}

/** Loads the history of members outside the leading stocks. For a card about one list only: each letter is a file of its own. */
export async function loadMembers(codes: string[], ctx: RunContext): Promise<void> {
  await Promise.all(codes.filter((s) => !ctx.panel.stocks[s]).map((s) => loadHistory(s, ctx)));
}

export function countMoves(changes: (number | null)[]): { rose: number; fell: number; flat: number; total: number } {
  const known = changes.filter((c): c is number => c != null);
  const rose = known.filter((c) => c > 0).length;
  const fell = known.filter((c) => c < 0).length;
  return { rose, fell, flat: known.length - rose - fell, total: known.length };
}

// ─── Periods ────────────────────────────────────────────────────────────────

export type Window = '1D' | PeriodKey;

/** % change over a period, or null when the history is shorter than that. */
export function changeOver(s: { dates: string[]; close: number[] }, w: Window): number | null {
  if (w !== 'MAX' && w !== 'YTD') return spanReturn(s.dates, s.close, w as Span);
  const cut = cutPeriod(w, s.dates, s.close);
  return cut.note ? null : cut.change;
}

export function indexChange(name: string, w: Window, ctx: RunContext): number | null {
  if (w === '1D') return ctx.panel.indices[name]?.chg ?? null;
  const s = subjectOf(name, ctx)?.series;
  return s ? changeOver(s, w) : null;
}

export function memberChange(m: Member, w: Window, ctx: RunContext): number | null {
  if (w === '1D') return m.day;
  const s = seriesOf(ctx.panel, m.sym);
  return s && !m.snap?.stale ? changeOver(s, w) : null;
}

export function overWords(w: Window, ctx: RunContext): string {
  const words: Partial<Record<Window, string>> = {
    '1D': `on ${niceDate(ctx.panel.asOf)}`, '1W': 'over a week', '1M': 'over a month', '3M': 'over 3 months', '6M': 'over 6 months',
    YTD: 'this year so far', '1Y': 'over a year', '2Y': 'over 2 years', '3Y': 'over 3 years', MAX: `since ${niceDate(ctx.panel.dates[0])}`,
  };
  return words[w] || w;
}

// ─── Reading what was typed ─────────────────────────────────────────────────

export interface Place {
  /** Its name in the price data. */
  name: string;
  /** An NSE industry group, which has members but no index. */
  industry?: true;
}

export interface Ask {
  places: Place[];
  /** The period typed; null when none was. */
  window: Window | null;
  group: IndexGroup | null;
  all: boolean;
  vsNifty: boolean;
  /** Words that are none of these. */
  unknown: string;
  /** Said when the period typed is longer than the price history. */
  short: string;
}

/** What people call a sector, next to the name of its index. */
const SAME_AS: Record<string, string> = {
  'information technology': 'Nifty IT', software: 'Nifty IT', tech: 'Nifty IT', technology: 'Nifty IT', 'automobile and auto components': 'Nifty Auto', automobile: 'Nifty Auto', automobiles: 'Nifty Auto', cars: 'Nifty Auto',
  'metals & mining': 'Nifty Metal', 'metals and mining': 'Nifty Metal', steel: 'Nifty Metal', 'fast moving consumer goods': 'Nifty FMCG', 'oil gas & consumable fuels': 'Nifty Oil & Gas', oil: 'Nifty Oil & Gas',
  'media entertainment & publication': 'Nifty Media', pharmaceuticals: 'Nifty Pharma', pharmaceutical: 'Nifty Pharma', medicine: 'Nifty Pharma', property: 'Nifty Realty', finance: 'Nifty Financial Services', services: 'Nifty Services Sector',
};

/** The index or industry a phrase names exactly. */
function placeFor(phrase: string, ctx: RunContext): Place | null {
  const whole = splitIndex(phrase, ctx.panel);
  if (whole && !whole.rest) return { name: whole.name };
  const text = phrase.toLowerCase().replace(/\b(?:sectors?|index|stocks?|shares?|industry)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (ctx.panel.indices[SAME_AS[text]]) return { name: SAME_AS[text] };
  for (const t of [text, `nifty ${text}`, `nifty india ${text}`]) {
    const hit = splitIndex(t, ctx.panel);
    if (hit && !hit.rest) return { name: hit.name };
  }
  const industry = industryNamed(text, ctx);
  if (industry) return { name: industry, industry: true };
  const ent = ctx.ontology.resolveExact(text);
  if (ent?.type !== 'SECTOR' || ent.name.toLowerCase() === text) return null;
  return placeFor(ent.name, ctx);
}

const DAYS: Record<string, string> = { 1: ' 1day ', 5: ' 1w ', 7: ' 1w ', 30: ' 1m ', 31: ' 1m ', 90: ' 3m ', 180: ' 6m ', 365: ' 1y ' };
const GROUPS: [RegExp, IndexGroup][] = [
  [/\b(?:broad(?: market)?|size|market[- ]?cap)\b/i, 'broad'],
  [/\b(?:sectoral|sectors?)\b/i, 'sector'],
  [/\b(?:themes?|thematic)\b/i, 'theme'],
  [/\b(?:strategy|strategies|factors?|smart[- ]?beta)\b/i, 'strategy'],
  [/\b(?:bonds?|g-?secs?|debt)\b/i, 'bond'],
];
const FILLER = /^(?:sectors?|index|indices|indexes|stocks?|shares?|and|vs\.?|versus|the|of|in|for|by|to|nse|market|wise|rank(?:ed|ing)?|best|top|worst|today'?s?|latest|now|performance|,|&)$/i;

/** Reads an index or sector, a period, a group of indices and "vs nifty" or "all" out of typed text, and keeps what it cannot read. */
export function readAsk(arg: string, ctx: RunContext): Ask {
  const ask: Ask = { places: [], window: null, group: null, all: false, vsNifty: false, unknown: '', short: '' };
  const whole = placeFor(arg, ctx);
  if (whole) return { ...ask, places: [whole] };

  let text = ` ${arg.replace(/,/g, ' , ')} `
    .replace(/\bvs\.?\s+(?:the\s+)?nifty(?:\s*50)?\b/i, () => ((ask.vsNifty = true), ' '))
    .replace(/\ball\b/i, () => ((ask.all = true), ' '))
    .replace(/\b(\d+)\s*-?\s*(?:d|days?)\b/gi, (m, n: string) => DAYS[n] || m)
    .replace(/\b(?:today|daily|1\s?day|day)\b/i, () => ((ask.window = '1D'), ' '))
    .replace(/(?<!\d\s?|this\s)\b(?:this\s(?!year))?(week|month|quarter|year)(?:ly)?\b/i, (_, unit: string) => ({ week: ' 1w ', month: ' 1m ', quarter: ' 3m ', year: ' 1y ' })[unit.toLowerCase()]!);
  const period = readPeriod(text);
  if (period.typed) ask.window = period.key;
  if (ask.window === '5Y') {
    ask.window = '3Y';
    ask.short = `Prices here start on ${niceDate(ctx.panel.dates[0])}, so this covers 3 years, not 5.`;
  }

  text = period.unknown;
  const words = text.split(/\s+/).filter(Boolean);
  const left: string[] = [];
  for (let i = 0; i < words.length; ) {
    let end = FILLER.test(words[i]) ? i : words.length;
    let place: Place | null = null;
    for (; end > i && !place; end--) place = placeFor(words.slice(i, end).join(' '), ctx);
    if (place) {
      if (!ask.places.some((p) => p.name === place!.name)) ask.places.push(place);
      i = end + 1;
    } else left.push(words[i++]);
  }
  const rest = left.join(' ');
  for (const [re, group] of GROUPS) if (!ask.group && re.test(rest)) ask.group = group;
  const odd = GROUPS.reduce((t, [re]) => t.replace(re, ' '), rest).split(/\s+/).filter((w) => w && !FILLER.test(w));
  ask.unknown = odd.join(' ');
  if (!ask.places.length && ask.unknown) {
    const theme = THEMES.find(([re]) => re.test(ask.unknown))?.[1];
    if (theme && ctx.panel.indices[theme]) return { ...ask, places: [{ name: theme }], unknown: '' };
  }
  return ask;
}

// ─── Blocks and cards ───────────────────────────────────────────────────────

/** Two decimals, as NSE prints an index's move. */
export const pct2 = (v: number | null | undefined) => pct(v, 2);
export const times = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(1)}×`);
export const day = (ctx: RunContext) => niceDate(ctx.panel.asOf);
/** "₹83,050 Cr". */
export const crore = (v: number) => `₹${v >= 100 ? Math.round(v).toLocaleString('en-IN') : num(v, 1)} Cr`;
export const r1 = (v: number) => Math.round(v * 10) / 10;

/** Notes that belong at the top: words not understood, and a period cut to the history held. */
export function askNotes(ask: Ask, accepts: string): CardBlock[] {
  return [
    ...(ask.unknown ? [{ type: 'note' as const, text: `"${ask.unknown}" was not understood, so it is not used. ${accepts}` }] : []),
    ...(ask.short ? [{ type: 'note' as const, text: ask.short }] : []),
  ];
}

/** A table row of names and % changes, coloured by sign. */
export function changeRow(name: string, cells: (string | number | null)[], action: string, highlight = false): TableRow {
  return {
    cells: [name, ...cells.map((c) => (typeof c === 'string' ? c : pct(c)))],
    tones: ['blue', ...cells.map((c) => (typeof c !== 'string' ? toneOf(c) : /^\+/.test(c) ? 'up' : /^−/.test(c) ? 'down' : ''))],
    action,
    highlight,
  };
}

/** The line of an index next to the Nifty 50, both starting at 100. */
export function againstNifty(names: string[], from: string, ctx: RunContext): CardBlock | null {
  const dates = ctx.panel.dates.filter((d) => d >= from);
  const palette = ['blue', 'green', 'saffron', 'pink', 'violet'];
  const series = [...names, NIFTY].flatMap((name, i) => {
    const s = subjectOf(name, ctx)?.series;
    if (!s) return [];
    const at = new Map(s.dates.map((d, k) => [d, s.close[k]]));
    const first = at.get(from) ?? s.close.find((_, k) => s.dates[k] >= from);
    if (!first) return [];
    let last = first;
    const v = dates.map((d) => Math.round(((last = at.get(d) ?? last) / first) * 10000) / 100);
    return [{ name: shortName(name), color: name === NIFTY ? 'muted' : palette[i % palette.length], v }];
  });
  if (series.length < 2) return null;
  return {
    type: 'viz',
    viz: 'multiline',
    height: 230,
    data: { t: dates, base: 100, yLabel: 'Value of ₹100', xLabel: 'Date', series },
    caption: `What ₹100 became from ${niceDate(from)} to ${day(ctx)}, without dividends.`,
  };
}

/** The day a period starts for the indices. */
export function startOf(w: Window, ctx: RunContext): string {
  const s = subjectOf(NIFTY, ctx)!.series;
  if (w === '1D') return s.dates[s.dates.length - 2];
  return cutPeriod(w, s.dates, s.close).from;
}

interface Draft {
  kicker: string;
  headline: string;
  sub: string;
  tone?: string;
  blocks: (CardBlock | null | undefined | false)[];
  summary: string;
  pills: string[];
  sources?: string[];
  index?: string;
}

/** Keeps a short cell such as "11 of 15" or "+6.3 pts" on one line of a phone. */
export function shortCells(block: CardBlock): CardBlock {
  if (block.type !== 'table') return block;
  return { ...block, rows: block.rows.map((r) => ({ ...r, cells: r.cells.map((c) => (String(c).length < 12 ? String(c).replace(/ /g, '\u00a0') : c)) })) };
}

export function sectorCard(d: Draft, ctx: RunContext): CardPayload {
  return {
    card: {
      kicker: `${d.kicker} · ${day(ctx)}`,
      accent: d.tone === 'down' ? 'red' : d.tone === 'up' ? 'green' : d.tone === 'warn' ? 'saffron' : 'blue',
      headline: d.headline,
      sub: d.sub,
      tone: d.tone || 'blue',
      blocks: d.blocks.filter((b): b is CardBlock => Boolean(b)).map(shortCells),
    },
    summary: d.summary,
    sources: d.sources || [`NSE index closes (${ctx.panel.asOf})`],
    pills: d.pills,
    ...(d.index ? { _index: d.index } : {}),
  };
}

export const close = (idx: IndexEntry) => num(idx.close);

export interface Ranked {
  name: string;
  label: string;
  change: number;
}

export function rankedSectors(w: Window, ctx: RunContext): Ranked[] {
  return sectorNames(ctx)
    .flatMap((name) => {
      const change = indexChange(name, w, ctx);
      return change == null ? [] : [{ name, label: shortName(name), change }];
    })
    .sort((a, b) => b.change - a.change);
}

/** The list to choose from when no sector was named, or none was found. */
/** Why no index opened: a company was typed, or a name that is neither. */
export function notAnIndex(typed: string, ctx: RunContext): string {
  const [sym] = stocksIn(typed, ctx).symbols;
  return sym ? `${sym} is a company, not an index` : `No NSE index is called "${typed}"`;
}

export function pickSector(ask: Ask, headline: string, id: string, ctx: RunContext): CardPayload {
  const rows = indexRows(sectorNames(ctx), ctx).sort((a, b) => b.idx.chg - a.idx.chg);
  const others = Object.keys(ctx.panel.indices).filter((n) => membersOf(n, ctx) && !ctx.panel.indices[n].series).map(shortName);
  return sectorCard(
    {
      kicker: 'NSE sectors',
      headline,
      sub: `${rows.length} sectors with price history. Type one, such as /${id} IT or /${id} bank`,
      tone: ask.unknown ? 'warn' : 'blue',
      blocks: [
        {
          type: 'table',
          title: `Sectors by the day's move (${day(ctx)})`,
          headers: ['Sector', '1D', '1M', '1Y', 'P/E'],
          rows: rows.map((r) => changeRow(r.label, [pct2(r.idx.chg), r.snap?.r1m ?? null, r.snap?.r1y ?? null, times(r.idx.pe)], `/${id} ${r.label}`)),
        },
        id === 'sector' && others.length > 0 && { type: 'note', text: `Also open, with the day's figures and members but no past closes: ${others.join(', ')}.` },
      ],
      summary: `${headline}. ${rows.length} sectors can be opened here.`,
      pills: [...stocksIn(ask.unknown, ctx).symbols.slice(0, 1).map((sym) => `/stock ${sym}`), '/sector IT', '/sector Bank', '/sectors', '/sectorboard'],
    },
    ctx,
  );
}

/** The whole market beside the sectors, for cards about breadth. */
export function wholeMarket(ctx: RunContext): string {
  const { all } = marketBreadth(ctx);
  return all ? `Of ${all.label} on ${niceDate(all.date)}, ${num(all.rose, 0)} rose, ${num(all.fell, 0)} fell and ${all.unchanged} did not change.` : '';
}

/** The smallest sector index a company is counted in, else its industry. */
export function homeOf(sym: string, ctx: RunContext): Place | null {
  const size = (n: string) => ctx.panel.sectorMembers[n].length;
  const index = sectorNames(ctx).filter((n) => ctx.panel.sectorMembers[n].includes(sym)).sort((a, b) => size(a) - size(b))[0];
  if (index) return { name: index };
  const industry = industryOf(sym, ctx);
  return ctx.panel.sectorMembers[industry] ? { name: industry, industry: true } : null;
}

const SHORT_TO_LONG: readonly Window[] = ['1D', '1W', '1M', '3M', '6M', 'YTD', '1Y', '2Y', '3Y', 'MAX'];

/** The period typed when this card can use it, else the card's own, with a line that says so. */
export function windowFrom(ask: Ask, usable: readonly Window[], fallback: Window): { w: Window; notes: CardBlock[] } {
  if (!ask.window || usable.includes(ask.window)) return { w: ask.window || fallback, notes: [] };
  const typed = ask.short ? '5y' : ask.window.toLowerCase();
  const near = usable.filter((u) => SHORT_TO_LONG.indexOf(u) <= SHORT_TO_LONG.indexOf(ask.window!));
  const w = ask.window === 'YTD' ? fallback : near[near.length - 1] || usable[0];
  ask.short = ''; // this note says it
  return { w, notes: [{ type: 'note', text: `This card works with ${usable.map((u) => u.toLowerCase()).join(', ')}, so it shows ${w.toLowerCase()} instead of ${typed}.` }] };
}
