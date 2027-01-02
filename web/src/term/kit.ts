/**
 * The one place for figures that more than one card shows. A figure that needs more history than the stock has is null,
 * never a stand-in, so cards print "—" (format.ts does that) or the change since the stock listed.
 */
import type { BarRow, CardBlock, CardPayload, LiveFeedsData, MarketPanelData, UniverseStock } from '../types';
import { fetchCachedJson } from '../core/dataCache';
import { indexDaysOf } from '../core/dataFiles';
import { betaVsIndex, indexHistory } from '../core/indexHistory';
import { niceDate, seriesOf, type Series } from '../core/stockHistory';
import { indexIn } from '../core/stockLookup';
import { coreSymbols, ensureSymbolHistory, type UniverseIndex } from '../core/universeLoader';
import { inr, num, pct } from './format';
import { annualizedVol, cagr, correlation, dailyReturns, maxDrawdown, mean, rsi, sma, spanReturn, spanStart, stdev } from './quantMath';

/** What the figures are worked out from. Every RunContext is one. */
export interface DataCtx {
  panel: MarketPanelData;
  feeds?: LiveFeedsData | null;
  universe?: UniverseIndex | null;
}

// ─── History ────────────────────────────────────────────────────────────────

export { niceDate, seriesOf, type Series };

export const NIFTY = 'Nifty 50';
export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Whole days from one date to another. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
/** The days that have a figure. */
export const held = (v: readonly (number | null)[]) => v.filter((x): x is number => x != null);

/** Loads the 3-year history of a stock outside the leading ones. False when none is held (BSE-only and just-listed stocks). */
export function loadHistory(sym: string, ctx: DataCtx): Promise<boolean> {
  const u = ctx.universe?.bySymbol.get(sym);
  return u?.ex === 'BSE' ? Promise.resolve(false) : ensureSymbolHistory(sym, ctx.panel);
}

/** The price file has past closes of the main indices only. The others named get theirs from NSE's index files, for this answer alone. */
export async function withIndexCloses<C extends DataCtx>(names: string[], ctx: C): Promise<C> {
  const { panel } = ctx;
  const bare = [...new Set(names)].filter((n) => panel.indices[n] && !panel.indices[n].series);
  if (!bare.length) return ctx;
  const indices = { ...panel.indices };
  await Promise.all(bare.map(async (name) => {
    const days = await indexDaysOf(name, panel);
    const closes = new Map(days?.dates.map((d, i) => [d, days.c[i]]));
    if (days) indices[name] = { ...indices[name], series: panel.dates.map((d) => closes.get(d) ?? null) };
  }));
  return { ...ctx, panel: { ...panel, indices } };
}

// ─── Funds ──────────────────────────────────────────────────────────────────

const FUND_CODE =
  /BEES$|ETF|.CASE$|LIQ|GOLD(?!STAR)|SILV|SLVR|GILT|GSEC|NIFTY|^NIF|SENSEX|^SNXT|BETA$|AXIS$|.ADD$|GROWW|^(?:HDFC|SBI|ABSL|AONE|BSE\d|MON(?:\d|EXT|Q)|MOM(?:\d|ENT|ID|ETAL)|LOWVOL|MAFANG|MASPTOP|EQUAL|ALPHA|QUALITY|MIDCAP|MID\d|SMALL|LARGEMID|MULTICAP|NEXT50)|.(?:50|100|150|200|250|500)$|^MO(?:VALUE|QUALITY|CAPITAL|DEFENCE|REALTY|HEALTH|ENERGY|LOWVOL|IPO|INFRA|OILGAS|PSE|PSUBANK|PVTBANK|SERVICE|GROWTH|NOPHARMA|MNC)$|^(?:IT|TECH|METAL|ENERGY|INFRA|DEFENCE|INTERNET|CONSUMER|CONS|CHEMICAL|HEALTHCARE|HEALTHY|BFSI|MNC|PSUBANK|PVTBANK|BANKPSU|DIVIDEND|EVINDIA|MAKEINDIA|CAPITALMKT|SELECTIPO|ESG|NV20|MSCIINDIA)$/;

/**
 * True for cash, gilt, gold, silver and index funds, which trade like stocks but are not companies. The directory's own flag
 * decides when it has one. Without it, a fund is a listing with no company name: always so among the leading stocks, but
 * elsewhere some small companies lack a name too, so the code must also look like a fund's.
 */
export function isFund(sym: string, ctx: DataCtx): boolean {
  const u = ctx.universe?.bySymbol.get(sym);
  if (u?.fund != null) return u.fund;
  const held = ctx.panel.stocks[sym];
  const name = held?.name || ctx.panel.names[sym] || u?.name || sym;
  if (name.toUpperCase() !== sym) return /\b(?:ETF|BeES)\b/i.test(name);
  return held && !held.lookedUp ? true : FUND_CODE.test(sym);
}

// ─── Figures ────────────────────────────────────────────────────────────────

export interface Snap {
  sym: string;
  name: string;
  isFund: boolean;
  /** Day of the last close held. `stale` when that is not the panel's latest session: see olderPrice for the words. */
  date: string;
  stale: boolean;
  /** Sessions of history held, the first of them, and the change since it: "since 28 Oct 2026 −3.4%". */
  sessions: number;
  since: string;
  sinceReturn: number | null;
  last: number;
  /** % changes. 1W to 6M are 5, 21, 63 and 126 sessions back; 1Y starts at the last close on or before the same date a year earlier. */
  r1d: number | null;
  r1w: number | null;
  r1m: number | null;
  r3m: number | null;
  r6m: number | null;
  r1y: number | null;
  /** Total and yearly % over three years. Null unless the history goes back that far. */
  r3y: number | null;
  cagr3y: number | null;
  sma20: number | null;
  sma50: number | null;
  sma150: number | null;
  sma200: number | null;
  /** Wilder's RSI over the whole history. */
  rsi14: number | null;
  rsi2: number | null;
  /** Yearly volatility in %, from daily returns of the past year, or of all the history held when that is shorter. Null under 60 sessions. */
  volAnn: number | null;
  /** Deepest fall from a high in the past year, in % (negative). Null when less than a year of history is held. */
  maxDd: number | null;
  /** Highest and lowest close of the past year, and % distance from them. Null when less than a year of history is held: use hi and lo. */
  hi52: number | null;
  lo52: number | null;
  distHi52: number | null;
  distLo52: number | null;
  /** The same over the past year, or since `since` when that is later. */
  hi: number;
  lo: number;
  /** One-year return over cash (6.5%) per unit of volatility, and per unit of the deepest fall. */
  sharpe: number | null;
  calmar: number | null;
  sortino: number | null;
  /** How far the close is from its 20-day average, in standard deviations. */
  z20: number | null;
  /** Value traded in the last session, ₹ crore, and its volume against the average of the 20 sessions before. Null for an index. */
  turnoverCr: number | null;
  volRatio: number | null;
  deliveryPct: number | null;
}

/** Yearly return on cash used as the yardstick in Sharpe and Sortino ratios, %. */
export const CASH_RATE = 6.5;

/** Yearly volatility in %: daily returns of the past year, or of all the history when that is shorter. Null under 60 sessions. */
export function volatilityOf(dates: string[], close: number[]): number | null {
  const year = close.slice(spanStart(dates, '1Y') ?? 0);
  return year.length >= 60 ? annualizedVol(dailyReturns(year)) : null;
}

function figures(sym: string, s: Series, panel: MarketPanelData, fund: boolean, deliveryPct: number | null): Snap {
  const { dates, close, vol } = s;
  const n = close.length;
  const last = close[n - 1];
  const stale = dates[n - 1] !== panel.dates[panel.dates.length - 1];
  const yearAt = spanStart(dates, '1Y');
  const year = close.slice(yearAt ?? 0);
  const hi = Math.max(...year);
  const lo = Math.min(...year);
  const back = (span: Parameters<typeof spanReturn>[2]) => spanReturn(dates, close, span);
  const r1y = back('1Y');
  const volAnn = volatilityOf(dates, close);
  const maxDd = yearAt == null ? null : maxDrawdown(year);
  const r3y = back('3Y');
  const sinceReturn = n > 1 ? (last / close[0] - 1) * 100 : null;
  const daily = dailyReturns(year);
  const downside = Math.sqrt(mean(daily.map((r) => Math.min(0, r - CASH_RATE / 100 / 252) ** 2)) * 252) * 100;
  const recent = close.slice(-20);
  const spread = stdev(recent);
  const usual = n > 20 ? mean(vol.slice(-21, -1)) : 0;
  const at = (v: number | null) => (v ? (last / v - 1) * 100 : null);
  return {
    sym,
    name: s.name,
    isFund: fund,
    date: dates[n - 1],
    stale,
    sessions: n,
    since: dates[0],
    sinceReturn,
    last,
    r1d: stale ? null : back('1D'),
    r1w: back('1W'),
    r1m: back('1M'),
    r3m: back('3M'),
    r6m: back('6M'),
    r1y,
    r3y,
    cagr3y: r3y == null ? null : cagr(100, 100 + r3y, 3),
    sma20: sma(close, 20),
    sma50: sma(close, 50),
    sma150: sma(close, 150),
    sma200: sma(close, 200),
    rsi14: rsi(close, 14),
    rsi2: rsi(close, 2),
    volAnn,
    maxDd,
    hi52: yearAt == null ? null : hi,
    lo52: yearAt == null ? null : lo,
    distHi52: yearAt == null ? null : at(hi),
    distLo52: yearAt == null ? null : at(lo),
    hi,
    lo,
    sharpe: r1y != null && volAnn ? (r1y - CASH_RATE) / volAnn : null,
    calmar: r1y != null && maxDd ? r1y / Math.abs(maxDd) : null,
    sortino: r1y != null && downside > 0 ? (r1y - CASH_RATE) / downside : null,
    z20: n >= 20 && spread > 0 ? (last - mean(recent)) / spread : null,
    turnoverCr: s.valCr[n - 1],
    volRatio: usual > 0 ? vol[n - 1] / usual : null,
    deliveryPct: stale ? null : deliveryPct,
  };
}

function deliveryOf(sym: string, ctx: DataCtx): number | null {
  const row = ctx.feeds?.delivery?.find((d) => d.symbol.toUpperCase() === sym);
  const pct = row?.deliveryPct || ctx.universe?.bySymbol.get(sym)?.delivPct;
  return pct && pct > 0 ? pct : null;
}

/** The figures for any one stock or fund whose history is loaded. Null when no history is held: see quoteOf. */
export function snapOf(sym: string, ctx: DataCtx): Snap | null {
  const code = sym.toUpperCase();
  const s = seriesOf(ctx.panel, code);
  if (!s) return null;
  const snap = figures(code, s, ctx.panel, isFund(code, ctx), deliveryOf(code, ctx));
  // A history file holds close × volume; the directory has the value NSE published.
  const q = quoteOf(code, ctx);
  return q?.traded && q.date === snap.date ? { ...snap, turnoverCr: q.turnoverCr } : snap;
}

const coreCache = new WeakMap<MarketPanelData, { feeds: unknown; universe: unknown; snaps: Snap[] }>();

/**
 * The figures for the leading stocks that ship in the panel, without the cash, gold, silver and index funds among them.
 * Looking up any other stock never changes this list. `withFunds` gives the funds too, marked isFund.
 */
export function coreSnaps(ctx: DataCtx, withFunds = false): Snap[] {
  let hit = coreCache.get(ctx.panel);
  if (!hit || hit.feeds !== ctx.feeds || hit.universe !== ctx.universe) {
    const delivery = new Map((ctx.feeds?.delivery || []).map((d) => [d.symbol.toUpperCase(), d.deliveryPct]));
    const snaps = coreSymbols(ctx.panel).flatMap((sym) => {
      const s = seriesOf(ctx.panel, sym);
      const delivered = delivery.get(sym) || ctx.universe?.bySymbol.get(sym)?.delivPct || null;
      return s ? [figures(sym, s, ctx.panel, isFund(sym, ctx), delivered)] : [];
    });
    hit = { feeds: ctx.feeds, universe: ctx.universe, snaps };
    coreCache.set(ctx.panel, hit);
  }
  return withFunds ? hit.snaps : hit.snaps.filter((s) => !s.isFund);
}

/** Every leading stock, or each stock of a list whose prices are here: the leading ones and the members loaded for this card. */
export function snapsIn(members: Iterable<string> | null, ctx: DataCtx): Snap[] {
  const leading = coreSnaps(ctx);
  if (!members) return leading;
  const known = new Map(leading.map((s) => [s.sym, s]));
  return [...members].flatMap((sym) => {
    const s = known.get(sym) || snapOf(sym, ctx);
    return s && !s.isFund ? [s] : [];
  });
}

/** Snaps that have every figure named, for screens and rankings that compare those figures. */
export type Known<K extends keyof Snap> = Snap & { [P in K]: NonNullable<Snap[P]> };
export function withFigures<K extends keyof Snap>(snaps: Snap[], ...keys: K[]): Known<K>[] {
  return snaps.filter((s): s is Known<K> => keys.every((k) => s[k] != null));
}

export interface Quote {
  sym: string;
  name: string;
  exchange: 'NSE' | 'BSE';
  bseCode: string;
  close: number;
  chg: number;
  date: string;
  /** False when nothing was traded that day, so the close is an older one repeated. */
  traded: boolean;
  turnoverCr: number;
  deliveryPct: number | null;
}

/** The latest price from the directory of all NSE and BSE stocks: the only figures held for BSE-only and just-listed stocks. */
export function quoteOf(sym: string, ctx: DataCtx): Quote | null {
  const u = ctx.universe?.bySymbol.get(sym.toUpperCase());
  if (!u || !(u.close > 0)) return null;
  return {
    sym: u.sym,
    name: u.name,
    exchange: u.ex === 'BSE' ? 'BSE' : 'NSE',
    bseCode: u.bseCode,
    close: u.close,
    chg: u.chg,
    date: (u.ex === 'BSE' && ctx.universe!.bseDate) || ctx.universe!.asOf,
    traded: u.vol > 0,
    turnoverCr: u.valCr,
    deliveryPct: u.delivPct > 0 ? u.delivPct : null,
  };
}

/**
 * For a price older than the market's latest session: `mark` goes beside the price, `note` is a sentence. The directory knows whether
 * the stock has traded since (its history file is behind) or not (it has stopped trading).
 */
export function olderPrice(s: Snap, ctx: DataCtx): { mark: string; note: string } {
  const day = niceDate(s.date);
  const q = quoteOf(s.sym, ctx);
  if (q?.traded && q.date > s.date) return { mark: `on ${day}`, note: `Its price history here ends on ${day}. On ${niceDate(q.date)} it closed at ${inr(q.close)} (${pct(q.chg)}).` };
  return { mark: `last traded ${day}`, note: `Last traded on ${day}, so there is no change for ${niceDate(ctx.panel.asOf)}.` };
}

/** Why a figure is missing, in words: "price history starts 28 Oct 2026 (45 sessions)". Empty when it is over a year long. Not "listed": a renamed or
 * demerged company is older than the code its prices are held under. */
export function shortHistory(s: Snap): string {
  return s.r1y != null ? '' : `price history starts ${niceDate(s.since)} (${s.sessions} sessions)`;
}

// ─── Breadth ────────────────────────────────────────────────────────────────

export interface Breadth {
  rose: number;
  fell: number;
  unchanged: number;
  total: number;
  date: string;
  /** Which stocks were counted, to print beside the figures. */
  label: string;
}

export interface MarketBreadth {
  /** Every NSE security that traded, SME stocks and funds included. Null until the full directory has loaded. */
  all: Breadth | null;
  /** The leading stocks in the panel, without funds. `above50` and `above200` count those above the average, `has200` those old enough to have one. */
  leading: Breadth & { above50: number; has50: number; above200: number; has200: number };
}

function breadthOf(changes: number[], date: string, label: string): Breadth {
  const rose = changes.filter((c) => c > 0).length;
  const fell = changes.filter((c) => c < 0).length;
  const total = changes.length;
  return { rose, fell, unchanged: total - rose - fell, total, date, label: `${total.toLocaleString('en-IN')} ${label}` };
}

export function marketBreadth(ctx: DataCtx): MarketBreadth {
  const traded = ctx.universe?.list.filter((u) => u.ex !== 'BSE' && u.vol > 0) || [];
  const core = coreSnaps(ctx);
  const moved = core.flatMap((s) => (s.r1d == null ? [] : [s.r1d]));
  const above = (k: 'sma50' | 'sma200') => core.filter((s) => s[k] != null && s.last > s[k]!).length;
  const has = (k: 'sma50' | 'sma200') => core.filter((s) => s[k] != null).length;
  return {
    all: traded.length ? breadthOf(traded.map((u) => u.chg), ctx.universe!.asOf, 'NSE securities traded') : null,
    leading: {
      ...breadthOf(moved, ctx.panel.dates[ctx.panel.dates.length - 1], 'leading NSE stocks'),
      above50: above('sma50'),
      has50: has('sma50'),
      above200: above('sma200'),
      has200: has('sma200'),
    },
  };
}

// ─── Reading what was typed ─────────────────────────────────────────────────

export type NumberKind = 'amount' | 'percent' | 'years' | 'plain';
export interface TypedNumber {
  value: number;
  /** `plain` is a bare number, which could be any of the others. */
  kind: NumberKind;
  raw: string;
}

const UNITS: [RegExp, NumberKind, number][] = [
  [/^(?:%|percent|pct|pc)$/i, 'percent', 1],
  [/^(?:y|yrs?|years?|saal)$/i, 'years', 1],
  [/^(?:m|mo|mths?|months?)$/i, 'years', 1 / 12],
  [/^(?:lakhs?|lacs?|l)$/i, 'amount', 1e5],
  [/^(?:crores?|cr)$/i, 'amount', 1e7],
  [/^(?:k|thousand)$/i, 'amount', 1e3],
  [/^(?:million|mn)$/i, 'amount', 1e6],
  [/^(?:billion|bn)$/i, 'amount', 1e9],
  [/^(?:rs|rupees?|inr|pm)$/i, 'amount', 1],
];
const MONEY_SIGN = /₹|rs|inr|rupee/i;

/**
 * Every number in typed text with what it stands for: "50 lakh 8.5% 20y" is an amount, a percentage and a number of years.
 * Codes such as 5PAISA or 360ONE and calendar years ("in 2030") are not numbers here.
 */
export function readNumbers(text: string): TypedNumber[] {
  const out: TypedNumber[] = [];
  const next = /(?<![\w.,])((?:[-−+]\s?)?(?:(?:₹|rs\.?|inr|rupees?)\s?)?[-−+]?)(\d[\d,]*(?:\.\d+)?|\.\d+)(\s?)(%|[a-z]+)?/gi;
  for (let m = next.exec(text); m; m = next.exec(text)) {
    const [raw, sign, digits, gap, word = ''] = m;
    if (/[a-z]-$/i.test(text.slice(0, m.index))) continue; // the 50 of "NIFTY-50"
    const unit = word ? UNITS.find(([re]) => re.test(word)) : undefined;
    if (word && !unit) {
      if (!gap) continue; // "5PAISA"
      next.lastIndex -= word.length;
    }
    // Commas group the digits of one number (10,00,000) or separate several (10000,12,10).
    const list = /^\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d+)?$/.test(digits) ? [digits.replace(/,/g, '')] : digits.split(',').filter(Boolean);
    list.forEach((d, i) => {
      const last = i === list.length - 1;
      const [, kind, times] = (last && unit) || [null, MONEY_SIGN.test(sign) || (list.length === 1 && digits.includes(',')) ? 'amount' : 'plain', 1] as const;
      const value = Number(d) * times * (i === 0 && /[-−]/.test(sign) ? -1 : 1);
      if (kind === 'plain' && value >= 1990 && value < 2100 && /\b(?:in|by|since|till|until|year)\s*$/i.test(text.slice(0, m!.index))) return;
      out.push({ value, kind: kind as NumberKind, raw: list.length === 1 ? raw.trim() : d });
    });
  }
  return out;
}

/** The rupee amounts typed, in order. Empty means none was typed, which is not the same as a typed 0. */
export function readAmounts(text: string): number[] {
  return readNumbers(text).flatMap((n) => (n.kind === 'amount' || n.kind === 'plain' ? [n.value] : []));
}

/**
 * Fits the numbers typed to what a calculator asks for. A number that says what it is ("12%", "15y", "1 lakh") goes to the
 * first empty slot of that kind, whatever the order; bare numbers then fill what is left in the order given. A slot nobody
 * typed stays undefined, so "nothing typed" and "0" stay apart.
 */
export function readInputs<K extends string>(text: string, slots: readonly (readonly [K, Exclude<NumberKind, 'plain'>])[]): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  const typed = readNumbers(text);
  const free = (kind: NumberKind) => slots.find(([k, of]) => !(k in out) && (kind === 'plain' || of === kind))?.[0];
  for (const n of [...typed.filter((t) => t.kind !== 'plain'), ...typed.filter((t) => t.kind === 'plain')]) {
    const slot = free(n.kind);
    if (slot) out[slot] = n.value;
  }
  return out;
}

export type PeriodKey = '1W' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '2Y' | '3Y' | '5Y' | 'MAX';
export const PERIODS: readonly PeriodKey[] = ['1W', '1M', '3M', '6M', 'YTD', '1Y', '2Y', '3Y', '5Y', 'MAX'];

export interface Period {
  key: PeriodKey;
  /** Whether a period was typed at all; if not, `key` is the fallback. */
  typed: boolean;
  /** Words that are not a period, to name on the card. Empty when there are none. */
  unknown: string;
}

/** The period in typed text, with any stock code already taken out: "3m", "3 months", "1 yr", "ytd", "max". */
export function readPeriod(text: string, fallback: PeriodKey = '1Y'): Period {
  let key: PeriodKey | null = null;
  const rest = text
    .replace(/(\d+)\s*(weeks?|w|months?|mths?|mo|m|years?|yrs?|yr|y)\b|\b(ytd|max|all)\b|\bthis year\b/gi, (whole, n: string | undefined, unit: string | undefined, word: string | undefined) => {
      const months = Number(n) === 12 && /^m/i.test(unit || '');
      const read = word ? (/^ytd$/i.test(word) ? 'YTD' : 'MAX') : unit ? (months ? '1Y' : `${Number(n)}${unit[0].toUpperCase()}`) : 'YTD';
      if (!PERIODS.includes(read as PeriodKey) || key) return whole;
      key = read as PeriodKey;
      return ' ';
    })
    .replace(/\b(?:for|over|last|past|the|of|in|chart|returns?)\b|[,?.]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { key: key ?? fallback, typed: key != null, unknown: rest };
}

export interface PeriodCut {
  /** Position of the close the period starts from. */
  start: number;
  from: string;
  /** "3M", or "since 11 Dec 2023" when the history is shorter than the period asked for. */
  label: string;
  /** A sentence saying so, when the period asked for is longer than the history. */
  note: string;
  change: number | null;
}

/** Cuts a history to a period. A period longer than the history gives all of it, labelled with the day it starts. */
export function cutPeriod(key: PeriodKey, dates: string[], close: number[]): PeriodCut {
  const yearStart = `${dates[dates.length - 1].slice(0, 4)}-01-01`;
  const beforeYear = dates.findIndex((d) => d >= yearStart) - 1;
  const at = key === 'MAX' ? 0 : key === 'YTD' ? (beforeYear >= 0 ? beforeYear : null) : spanStart(dates, key);
  const start = at ?? 0;
  const whole = at == null || key === 'MAX';
  return {
    start,
    from: dates[start],
    label: whole ? `since ${niceDate(dates[0])}` : key,
    note: at == null ? `The price history starts on ${niceDate(dates[0])}, so this covers less than ${key === 'YTD' ? 'the year to date' : key}.` : '',
    change: close.length - 1 > start ? (close[close.length - 1] / close[start] - 1) * 100 : null,
  };
}

/** The index meant by "nifty", "bank nifty", "nifty 50 1y", "midcap nifty" or a sector word such as IT, Metal or Auto. */
export function indexFor(text: string, ctx: Pick<DataCtx, 'panel'>): string | null {
  return indexIn(text, ctx.panel);
}

/** An index's figures, worked out as a stock's are. Turnover, volume and delivery do not exist for an index. */
export function indexSnap(name: string, ctx: DataCtx): Snap | null {
  const s = indexSeries(name, ctx.panel);
  return s && { ...figures(name, s, ctx.panel, false, null), turnoverCr: null, volRatio: null };
}

function indexSeries(name: string, panel: MarketPanelData): Series | null {
  const { dates, close } = indexHistory(panel, name);
  const zeros = close.map(() => 0);
  return close.length ? { name, dates, close, vol: zeros, valCr: zeros } : null;
}

/** A stock by its code or an index by its NSE name, for cards that treat both alike. */
export interface Subject {
  code: string;
  name: string;
  isIndex: boolean;
  series: Series;
  snap: Snap;
  /** A price in rupees, or an index level without the sign. "—" for null. */
  price: (v: number | null | undefined) => string;
}

/** Null when no price history is held: see quoteOf. */
export function subjectOf(code: string, ctx: DataCtx): Subject | null {
  const isIndex = Boolean(ctx.panel.indices[code]) && !ctx.panel.stocks[code];
  const series = isIndex ? indexSeries(code, ctx.panel) : seriesOf(ctx.panel, code);
  const snap = isIndex ? indexSnap(code, ctx) : snapOf(code, ctx);
  if (!series || !snap) return null;
  return { code, name: snap.name, isIndex, series, snap, price: (v) => (v == null ? '—' : `${isIndex ? '' : '₹'}${num(v)}`) };
}

/** Correlation of daily returns over the past year, on the sessions both have. Null with fewer than 60 of them. */
export function correlationOf(a: Series, b: Series): number | null {
  const other = new Map(b.dates.map((d, i) => [d, b.close[i]]));
  const from = a.dates[spanStart(a.dates, '1Y') ?? 0];
  const shared = a.dates.flatMap((d, i) => (d >= from && other.has(d) ? [[a.close[i], other.get(d)!]] : []));
  return shared.length > 60 ? correlation(dailyReturns(shared.map((p) => p[0])), dailyReturns(shared.map((p) => p[1]))) : null;
}

// ─── Words ──────────────────────────────────────────────────────────────────

/** A whole number in Indian digits: 1,94,188. */
export const count = (n: number) => Math.round(n).toLocaleString('en-IN');
/** Tiles on a map of stocks. With more, a phone has no room for their names. */
export const MAP_TILES = 20;

export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
/** "20, 50 and 200" */
export const listed = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "rose 4.2%", "fell 1.1%" or "did not move". */
export const moved = (v: number, digits = 1) => (Math.abs(v) < 0.005 ? 'did not move' : `${v > 0 ? 'rose' : 'fell'} ${pct(Math.abs(v), digits).slice(1)}`);
/** A number with its sign, for changes that are not in %. */
export const signed = (v: number, digits = 2) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}`;
/** Money in crore, with no digits after the point once there are hundreds: none of them matters, and it fits a phone's table. */
export const crore = (v: number) => `₹${v >= 100 ? count(v) : num(v, v < 1 ? 2 : 1)} Cr`;
export const note = (text: string): CardBlock => ({ type: 'note', text });
/** The words of a name as a pattern that matches only themselves. */
export const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Keeps a short cell such as "11 of 15" or "+6.3 pts" on one line of a phone. */
export function shortCells(block: CardBlock): CardBlock {
  if (block.type !== 'table') return block;
  return { ...block, rows: block.rows.map((r) => ({ ...r, cells: r.cells.map((c) => (String(c).length < 12 ? String(c).replace(/ /g, '\u00a0') : c)) })) };
}

/** For a calculator given nothing, zero or less where only a positive amount makes sense. */
export const needsAmount = (example: string): CardPayload => ({ error: 'This needs an amount above zero.', fix: `For example ${example}. Amounts such as 50 lakh, 1.5 crore and 10,00,000 all work.` });

const LOOSE_END = /(?:[\s,;:·(–—-]+|\s(?:and|or|a|an|the|by|as|of|with|against|over|to|in|on|for|from|at|vs|than|its|is|above|below|under))$/i;

/**
 * Shortens a headline to whole words, never cutting a number or ending on a joining word. Prefers the last comma or joining
 * word before the limit, so what is left is a complete phrase.
 */
export function shorten(text: string, max = 90): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const bare = clean.replace(/\s*\([^)]*\)/g, '');
  if (bare.length <= max) return bare;
  const head = bare.slice(0, max + 1);
  const joint = Math.max(...[', ', '; ', ' with ', ' against ', ' over ', ' and ', ' — ', ' · '].map((j) => head.lastIndexOf(j)));
  const cut = joint > max * 0.4 ? joint : head.lastIndexOf(' ');
  let out = cut > 0 ? head.slice(0, cut) : bare;
  while (LOOSE_END.test(out)) out = out.replace(LOOSE_END, '');
  return out;
}

// ─── Groups of stocks ───────────────────────────────────────────────────────

/** Every company that traded on NSE in the latest session, from the full directory and without funds. Empty until it has loaded. */
export function tradedCompanies(ctx: DataCtx): UniverseStock[] {
  return (ctx.universe?.list || []).filter((u) => u.ex !== 'BSE' && u.vol > 0 && !isFund(u.sym, ctx));
}

/** The stocks of an index or sector, from NSE's own lists. Null when the site has no list for it. */
export function membersOf(name: string, ctx: Pick<DataCtx, 'panel'>): string[] | null {
  return ctx.panel.indexMembers?.[name] || ctx.panel.sectorMembers[name] || null;
}

/** NSE's 20 industry groups. Each leading stock is in one of them, unlike the sector indices, which overlap. */
export function industries(ctx: Pick<DataCtx, 'panel'>): [string, string[]][] {
  return Object.entries(ctx.panel.sectorMembers).filter(([name]) => !name.startsWith('Nifty'));
}

/**
 * Where the stocks a screen found sit by industry: the share of each industry's leading stocks that is among them, highest first,
 * and a line naming the large industries with none. `tone` colours the bars. Empty for fewer than five stocks, which make no pattern.
 */
export function sectorSpread(found: readonly string[], ctx: DataCtx, tone: 'up' | 'down' = 'up', max = 6): CardBlock[] {
  const hit = new Set(found);
  const leading = new Set(coreSnaps(ctx).map((s) => s.sym));
  const groups = industries(ctx)
    .map(([name, syms]) => {
      const held = syms.filter((s) => leading.has(s));
      return { name, all: held.length, n: held.filter((s) => hit.has(s)).length };
    })
    .filter((g) => g.all >= 5);
  const counted = groups.reduce((a, g) => a + g.n, 0);
  if (counted < 5) return [];
  const rows = groups
    .filter((g) => g.n > 1)
    .sort((a, b) => b.n / b.all - a.n / a.all || b.n - a.n)
    .slice(0, max)
    .map((g): BarRow => ({ label: g.name, value: (tone === 'down' ? -1 : 1) * (g.n / g.all) * 100, text: `${g.n} of ${g.all}` }));
  // With few matches most sectors have none, which says nothing.
  const none = counted < 40 ? [] : groups.filter((g) => g.n === 0 && g.all >= 10).map((g) => g.name);
  if (!rows.length) return [];
  return [
    { type: 'bars', title: 'Sectors with the largest share of their leading stocks on this list', rows },
    ...(none.length ? [{ type: 'note' as const, text: `None from ${none.join(', ')}.` }] : []),
  ];
}

// ─── Splits, bonuses and demergers ──────────────────────────────────────────

export interface CorporateAction {
  symbol: string;
  exDate: string;
  ratio: number;
  kind: 'split' | 'demerger';
  text: string;
}

/** Names the data build on screen, so files from a second build on the same day replace those of the first. */
export function buildTag(ctx: DataCtx): string {
  return ctx.feeds?.builtAt || ctx.feeds?.generatedAt || ctx.panel.asOf;
}

/** The splits, bonuses and demergers the price history was adjusted for. Null if the list cannot be loaded. */
async function loadCorporateActions(tag: string): Promise<{ applied: CorporateAction[] } | null> {
  try {
    return await fetchCachedJson<{ applied: CorporateAction[] }>('./data/corporate_actions.json', tag);
  } catch {
    return null;
  }
}

// ─── A stock's sector, its share of a day's move, its splits ────────────────

/** The index that follows each of NSE's industries. Services, Textiles and Diversified have none that fits. */
const INDUSTRY_INDEX: Record<string, string> = {
  'Financial Services': 'Nifty Financial Services', 'Capital Goods': 'Nifty Capital Goods', 'Construction Materials': 'Nifty Cement', Power: 'Nifty Power',
  'Fast Moving Consumer Goods': 'Nifty FMCG', Chemicals: 'Nifty Chemicals', Healthcare: 'Nifty Healthcare Index', 'Metals & Mining': 'Nifty Metal',
  'Oil Gas & Consumable Fuels': 'Nifty Energy', Realty: 'Nifty Realty', Construction: 'Nifty Construction', 'Information Technology': 'Nifty IT',
  'Automobile and Auto Components': 'Nifty Auto', 'Consumer Durables': 'Nifty Consumer Durables', 'Consumer Services': 'Nifty Consumer Services',
  Telecommunication: 'Nifty Telecommunications', 'Media Entertainment & Publication': 'Nifty Media',
};
/** Lists that mix several industries, and lists that hold a narrower one: used only when nothing closer fits. */
const MIXED_LIST = /^Nifty (?:Commodities|PSE|Infrastructure|Energy)$/;
const WIDE_LIST = /^Nifty (?:Healthcare Index|Financial Services)$/;

export interface Sector {
  /** The list the peers come from, as NSE names it: "Nifty PSU Bank", or the industry "Capital Goods". */
  list: string;
  /** Codes in that list, the stock itself included. */
  members: string[];
  /** The index that shows how the sector did. Null when NSE has none that fits. */
  index: string | null;
}

/** The narrowest sector a stock is counted in: PSU banks before all banks, oil and gas before all commodities. Null when no list has it. */
export function sectorOf(sym: string, ctx: DataCtx): Sector | null {
  const rank = (name: string) => (MIXED_LIST.test(name) ? 3 : !name.startsWith('Nifty ') ? 2 : WIDE_LIST.test(name) ? 1 : 0);
  const lists = Object.entries(ctx.panel.sectorMembers || {})
    .filter(([, members]) => members.includes(sym))
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1].length - b[1].length);
  if (!lists.length) return null;
  const [list, members] = lists[0];
  const index = [INDUSTRY_INDEX[list] || list, ...lists.map(([name]) => name)].find((name) => ctx.panel.indices[name]);
  return { list, members, index: index ?? null };
}

/** The industry NSE puts a company in. Empty outside the larger companies, for which it names none. */
export function industryOf(sym: string, ctx: DataCtx): string {
  return ctx.universe?.bySymbol.get(sym)?.sector || industries(ctx).find(([, members]) => members.includes(sym))?.[0] || '';
}

/** The member list meant by a sector word or an index name: "IT", "bank", "Nifty Metal", "cement". Null when no list is held for it. */
export function sectorNamed(text: string, ctx: DataCtx): Sector | null {
  const groups = { ...ctx.panel.indexMembers, ...ctx.panel.sectorMembers };
  const word = text.trim().toLowerCase().replace(/\s+(?:sector|stocks?|companies|index)$/, '');
  const index = indexFor(text, ctx) || Object.keys(ctx.panel.indices).find((name) => name.toLowerCase() === `nifty ${word}`);
  const list = index
    ? groups[index] ? index : Object.keys(INDUSTRY_INDEX).find((g) => INDUSTRY_INDEX[g] === index && groups[g])
    : Object.keys(groups).find((g) => g.toLowerCase() === word || (word.length > 4 && g.toLowerCase().startsWith(word)));
  if (!list) return null;
  const follows = INDUSTRY_INDEX[list] || list;
  return { list, members: groups[list], index: ctx.panel.indices[follows] ? follows : null };
}

/** % change of an index on one day, from its own closes. Null when it has no close for that day or the session before. */
export function indexDayMove(name: string, date: string, ctx: DataCtx): number | null {
  const { dates, close } = indexHistory(ctx.panel, name);
  const i = dates.indexOf(date);
  return i > 0 ? (close[i] / close[i - 1] - 1) * 100 : null;
}

export interface DaySplit {
  date: string;
  /** The stock's move, %. The three parts below add up to it. */
  move: number;
  market: number;
  /** How far the stock usually moves for each 1% in the Nifty 50, over the past year. Null with under 60 sessions: 1 is then assumed. */
  beta: number | null;
  /** The sector index, its own move, and what that adds to the market part. */
  sector: { name: string; move: number } | null;
  marketPart: number;
  sectorPart: number;
  ownPart: number;
}

/** Splits a stock's move on one day into what the market, its sector and the stock itself account for. Null without an index close for the day. */
export function daySplit(sym: string, move: number, date: string, ctx: DataCtx): DaySplit | null {
  const market = indexDayMove('Nifty 50', date, ctx);
  if (market == null) return null;
  const beta = betaVsIndex(ctx.panel, sym)?.beta ?? null;
  const marketPart = market * (beta ?? 1);
  const index = sectorOf(sym, ctx)?.index;
  const sectorMove = index ? indexDayMove(index, date, ctx) : null;
  const sector = index && sectorMove != null ? { name: index, move: sectorMove } : null;
  return { date, move, market, beta, sector, marketPart, sectorPart: sector ? sector.move - marketPart : 0, ownPart: move - (sector?.move ?? marketPart) };
}

/** The splits, bonuses and demergers of one stock that its price history was adjusted for, latest first. Null if the list cannot be loaded. */
export async function shareChangesOf(sym: string, ctx: DataCtx): Promise<CorporateAction[] | null> {
  const list = await loadCorporateActions(buildTag(ctx));
  return list && (list.applied || []).filter((a) => a.symbol === sym).sort((a, b) => (a.exDate < b.exDate ? 1 : -1));
}
