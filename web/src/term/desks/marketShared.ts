/** What the market cards share: the sector, index or stock typed after a command, and the charts and tables several of them draw. */
import { loadOptions } from '../../core/optionsData';
import { similarStocks, stocksIn } from '../../core/stockLookup';
import type { CardBlock, CardPayload, TableRow, UniverseStock } from '../../types';
import { level, pct, r2, toneOf } from '../format';
import { coreSnaps, indexFor, industries, membersOf, niceDate, tradedCompanies, type DataCtx } from '../kit';
import type { RunContext } from '../terminalEngine';
import { crore, plainName } from './askDesk';

export type Tone = 'up' | 'down' | 'warn' | 'blue';
export const ACCENT: Record<Tone, string> = { up: 'green', down: 'red', warn: 'saffron', blue: 'blue' };

export const count = (n: number) => n.toLocaleString('en-IN');
/** Money in crore, without paise once there are hundreds: it fits a phone's table and no smaller digit matters. */
export const big = (v: number) => (v >= 100 ? `₹${count(Math.round(v))} Cr` : crore(v));
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
export const closeDay = (ctx: DataCtx) => niceDate(ctx.panel.asOf);
export const watched = (ctx: RunContext) => new Set(ctx.watchlist.map((s) => s.toUpperCase()));
export const middle = (values: number[]): number | null => {
  const v = [...values].sort((a, b) => a - b);
  return v.length ? (v[Math.floor((v.length - 1) / 2)] + v[Math.ceil((v.length - 1) / 2)]) / 2 : null;
};

// ─── What was typed after the command ───────────────────────────────────────

export interface Scope {
  /** `nolist` is an index whose members the site does not hold. */
  kind: 'all' | 'group' | 'stock' | 'nolist';
  /** "Nifty Bank", "Healthcare", "stocks with futures and options", or the stock's code. */
  name: string;
  members: Set<string> | null;
  /** Words that are no stock, sector or index here. Empty when everything was understood. */
  unknown: string;
}

const FILLER = /\b(?:sector|industry|stocks?|shares?|companies|index|members?|today|in|of|the|only)\b/gi;

/** The sector, index, stock or stocks typed after a market command. Anything not understood is kept to be named on the card. */
export async function readScope(arg: string, ctx: RunContext): Promise<Scope> {
  const typed = arg.replace(/[@,]/g, ' ').replace(/\s+/g, ' ').trim();
  const core = typed.replace(FILLER, ' ').replace(/\s+/g, ' ').trim();
  const all: Scope = { kind: 'all', name: '', members: null, unknown: '' };
  if (!core || /^(?:all|nse|(?:whole )?market|everything)$/i.test(core)) return all;
  if (/^(?:f\s?&?\s?o|fno|futures?|options?|derivatives?)$/i.test(core)) {
    const options = await loadOptions(ctx.feeds.builtAt || ctx.feeds.generatedAt || ctx.panel.asOf);
    if (options) return { ...all, kind: 'group', name: 'stocks with futures and options', members: new Set(Object.keys(options.chains)) };
  }
  const index = indexFor(core.replace(/([a-z])(\d)/gi, '$1 $2'), ctx);
  const list = index && membersOf(index, ctx);
  if (index && list) return { ...all, kind: 'group', name: index, members: new Set(list) };
  const low = core.toLowerCase();
  const industry =
    low.length > 3 && (industries(ctx).find(([name]) => name.toLowerCase() === low) || industries(ctx).find(([name]) => ` ${name.toLowerCase()}`.includes(` ${low}`)));
  if (industry) return { ...all, kind: 'group', name: industry[0], members: new Set(industry[1]) };
  if (index) return { ...all, kind: 'nolist', name: index };
  const found = stocksIn(typed, ctx);
  const unknown = found.unknown.join(' ').replace(FILLER, ' ').trim();
  if (found.symbols.length === 1) return { ...all, kind: 'stock', name: found.symbols[0], unknown };
  if (found.symbols.length) return { ...all, kind: 'group', name: 'stocks typed', members: new Set(found.symbols), unknown };
  return { ...all, unknown: unknown || core };
}

/** "stocks in the Nifty 50", "stocks in Healthcare", "stocks with futures and options". */
export const groupNoun = (name: string) => (name.startsWith('stocks') ? name : `stocks in ${name.startsWith('Nifty') ? 'the ' : ''}${name}`);

/** A line naming the words that were not understood, with what was shown instead. */
export function unknownNote(scope: Scope, instead: string, ctx: RunContext): CardBlock[] {
  if (!scope.unknown) return [];
  const near = scope.unknown.length > 3 ? similarStocks(scope.unknown, ctx, 3).map((s) => s.sym) : [];
  return [{ type: 'note', text: `"${scope.unknown}" is not a stock, sector or index here, so ${instead}.${near.length ? ` Did you mean ${near.join(', ')}?` : ''}` }];
}

/** For the cards that are always about the whole market: names the stock, sector or words typed after them, and where to go for those. */
export async function wholeMarketNote(arg: string, forOne: string, forGroup: string, ctx: RunContext): Promise<CardBlock[]> {
  const scope = await readScope(arg.replace(/\b(?:now|latest|current|daily|weekly|week|markets?|nse|indian?)\b/gi, ' '), ctx);
  if (scope.kind === 'all') return unknownNote(scope, 'the whole market is shown', ctx);
  const one = scope.kind === 'stock';
  const typed = `${!one && scope.name.startsWith('Nifty') ? 'the ' : ''}${scope.name}`;
  return [{ type: 'note', text: `This card is about the whole market, not ${typed}. For ${typed}, type /${one ? forOne : scope.kind === 'nolist' ? 'index' : forGroup}${scope.name === 'stocks typed' ? '' : ` ${scope.name}`}.` }];
}

/** For an index such as the Nifty 500 whose member list is not among the data files. */
export function noListCard(id: string, name: string, ctx: RunContext): CardPayload {
  const have = [...Object.keys(ctx.panel.indexMembers || {}), ...Object.keys(ctx.panel.sectorMembers).filter((n) => n.startsWith('Nifty'))];
  return {
    card: {
      kicker: name,
      accent: 'blue',
      headline: `This website has no list of the stocks in the ${name}`,
      sub: 'It holds the index level, so its chart and returns work, but not which stocks are in it',
      blocks: [
        { type: 'rows', title: 'Indices it can look inside', rows: have.slice(0, 8).map((n) => ({ title: n, sub: `${ctx.panel.indexMembers?.[n]?.length || ctx.panel.sectorMembers[n].length} stocks`, action: `/${id} ${n}` })) },
      ],
    },
    summary: `There is no member list for the ${name} here. /${id} works for ${have.slice(0, 6).join(', ')} and the other sector indices.`,
    sources: ['NSE index lists'],
    pills: [`/index ${name}`, `/${id}`, '/sectorboard'],
  };
}

// ─── Tables ─────────────────────────────────────────────────────────────────

/** A table of stocks that opens each one's own page. The first cell of every row is the stock's code. */
export function stockTable(title: string, headers: string[], rows: TableRow[], ctx: RunContext, open = '/ta'): CardBlock {
  const mine = watched(ctx);
  return { type: 'table', title, headers, rows: rows.map((r) => ({ action: `${open} ${r.cells[0]}`, highlight: mine.has(r.cells[0]), ...r })) };
}

/**
 * The companies that traded on NSE in the latest session, funds left out. Until the full directory has loaded, only the leading
 * ones, and `whole` is false.
 */
export function sessionStocks(ctx: RunContext): { list: UniverseStock[]; whole: boolean } {
  const list = tradedCompanies(ctx);
  if (list.length) return { list, whole: true };
  const leading = coreSnaps(ctx).flatMap((s): UniverseStock[] => {
    const vol = ctx.panel.stocks[s.sym].vol;
    return s.r1d == null
      ? []
      : [{ sym: s.sym, name: s.name, ex: 'NSE', bseCode: '', close: r2(s.last), chg: r2(s.r1d), vol: vol[vol.length - 1], valCr: s.turnoverCr ?? 0, delivPct: s.deliveryPct ?? 0, sector: '', shard: '', ...(s.hi52 != null && s.lo52 != null ? { hi52: r2(s.hi52), lo52: r2(s.lo52) } : {}) }];
  });
  return { list: leading, whole: false };
}

export const firstOf = (shown: number, all: number) => (all > shown ? `${shown} of ${count(all)}` : `All ${all}`);

/** Rupees per share times shares is the day's value, so heavy trade with hardly any of it kept is a day of fast buying and selling. */
export const BIG_MOVE = { chg: 5, crore: 25, delivery: 20 };
export const bigMoves = (stocks: UniverseStock[]) =>
  stocks
    .filter((u) => Math.abs(u.chg) >= BIG_MOVE.chg && u.valCr >= BIG_MOVE.crore && u.delivPct > 0 && u.delivPct < BIG_MOVE.delivery)
    .sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg));

/** Stocks that moved a lot on heavy trading while hardly any of the shares were kept overnight. Empty when there are none. */
export function bigMoveBlocks(stocks: UniverseStock[], ctx: RunContext, max = 5): CardBlock[] {
  const hits = bigMoves(stocks);
  if (!hits.length) return [];
  return [
    stockTable(
      `Big move, little delivery: ${firstOf(Math.min(max, hits.length), hits.length)}`,
      ['Stock', 'Move', 'Traded', 'Delivered'],
      hits.slice(0, max).map((u) => ({ cells: [u.sym, pct(u.chg, 2), big(u.valCr), level(u.delivPct)], tones: ['', toneOf(u.chg), '', 'warn'] })),
      ctx,
      '/delivery',
    ),
    {
      type: 'note',
      text: `These moved ${BIG_MOVE.chg}% or more on at least ₹${BIG_MOVE.crore} Cr of trading, but under ${BIG_MOVE.delivery}% of the shares were delivered. The rest were bought and sold again the same day.`,
    },
  ];
}

// ─── Charts ─────────────────────────────────────────────────────────────────

export interface Measured {
  value: number | null;
  picked: boolean;
}

/** Every stock counted by one measure, with the ones a card picked filled in. The few beyond the ends share the outer bars. */
export function spreadChart(stocks: Measured[], axis: { label: string; unit: string; digits?: number; of?: string; picked?: string }, marks: { x: number | null; label: string; color?: string }[], caption: string): CardBlock[] {
  const known = stocks.filter((s): s is { value: number; picked: boolean } => s.value != null && Number.isFinite(s.value));
  if (known.length < 20) return [];
  const sorted = known.map((s) => s.value).sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.round(q * (sorted.length - 1))];
  const rough = (at(0.97) - at(0.03)) / 16;
  const scale = 10 ** Math.floor(Math.log10(rough || 1));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * scale).find((s) => s >= rough) || scale;
  const lo = Math.floor(at(0.03) / step) * step;
  const bins = Math.max(4, Math.ceil((at(0.97) - lo) / step));
  const of = (v: number) => Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / step)));
  const counted = Array.from({ length: bins }, (_, i) => ({ x0: r2(lo + i * step), x1: r2(lo + (i + 1) * step), count: 0, picks: 0 }));
  for (const s of known) {
    const bin = counted[of(s.value)];
    bin.count++;
    if (s.picked) bin.picks++;
  }
  return [
    {
      type: 'viz',
      viz: 'screenmap',
      height: 200,
      data: {
        xLabel: axis.label,
        yLabel: 'Stocks',
        unit: axis.unit,
        digits: axis.digits ?? 0,
        pickLabel: axis.picked || 'On this list',
        restLabel: axis.of || 'All checked',
        bins: counted.map((b, i) => ({ ...b, ...(i === 0 && sorted[0] < lo ? { open: 'lo' } : {}), ...(i === bins - 1 && sorted[sorted.length - 1] > lo + bins * step ? { open: 'hi' } : {}) })),
        markers: marks.flatMap((m) => (m.x == null ? [] : [{ x: m.x, label: m.label, color: m.color || 'muted' }])),
      },
      caption,
    },
  ];
}

export interface Dot {
  label: string;
  x: number | null;
  y: number | null;
  size?: number | null;
  color?: string;
  note?: string;
}

/** Four corners: two measures with a dividing line on each. */
export function cornersChart(dots: Dot[], axes: { x: string; y: string; xUnit?: string; yUnit?: string; xMid?: number; yMid?: number; corners: [string, string, string, string] }, caption: string): CardBlock[] {
  const points = dots.flatMap((d) => (d.x == null || d.y == null ? [] : [{ ...d, x: r2(d.x), y: r2(d.y), size: d.size ?? undefined }]));
  if (!points.length) return [];
  return [
    {
      type: 'viz',
      viz: 'quadrant',
      height: 220,
      data: { xLabel: axes.x, yLabel: axes.y, xUnit: axes.xUnit ?? '%', yUnit: axes.yUnit ?? '%', xMid: axes.xMid ?? 0, yMid: axes.yMid ?? 0, quads: axes.corners, points },
      caption,
    },
  ];
}

export { crore, plainName };
