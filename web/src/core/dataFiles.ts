/**
 * The data files a card loads only when it needs them: company results, daily candles, dividends and NSE's daily lists.
 * They are built by scripts/kp/company_accounts.py and scripts/kp/daily_details.py, which describe what each column holds.
 * Every function answers null when a file cannot be had, and asks again the next time.
 */
import type { MarketPanelData } from '../types';
import { shardKeyFor } from './universeLoader';

const files = new Map<string, Promise<unknown>>();

/** Forgets what is loaded, when new data arrives. */
export const clearDataFiles = () => files.clear();

/** One JSON file under data/. `build` is part of its address, so a new day's file is never answered with yesterday's copy. */
export function dataFile<T>(path: string, build?: string): Promise<T | null> {
  const url = `./data/${path}${build ? `?v=${encodeURIComponent(build)}` : ''}`;
  const known = files.get(url) as Promise<T | null> | undefined;
  if (known) return known;
  const task = fetch(url).then((r) => (r.ok ? (r.json() as Promise<T>) : null)).catch(() => null);
  files.set(url, task);
  void task.then((data) => data ?? files.delete(url));
  return task;
}

/** First letter and a digit from 0 to 3: the file a stock is in, under company/ and candles/<year>/. */
export const partOf = (sym: string) => `${shardKeyFor(sym)}${[...sym].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 4}`;

// ─── Candles ────────────────────────────────────────────────────────────────

export interface Candle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Shares traded, adjusted for splits like the prices. */
  volume: number;
  trades: number;
  /** Shares taken for delivery in percent; null where NSE gives none, as for stocks that settle trade by trade. */
  delivery: number | null;
  /** Whether it touched its upper or lower price band that day. */
  band: 'up' | 'down' | null;
}

interface CandleFile {
  dates: string[];
  stocks: Record<string, { at: number; c: number[]; o: (number | null)[]; h: (number | null)[]; l: (number | null)[]; n: number[]; d: (number | null)[]; up?: number[]; dn?: number[] }>;
}

/**
 * The last `sessions` daily candles of a stock whose history is loaded, oldest first; days without a trade are left out. The files
 * hold prices as traded, so each candle is scaled to the split-adjusted close of its day. Null when a year's file is missing.
 */
export async function candlesOf(sym: string, panel: MarketPanelData, sessions = panel.dates.length): Promise<Candle[] | null> {
  const held = panel.stocks[sym];
  if (!held) return null;
  const from = Math.max(0, panel.dates.length - sessions);
  const first = held.close.findIndex((c, i) => i >= from && c != null);
  if (first < 0) return null;
  const years = [...new Set(panel.dates.slice(first).map((d) => d.slice(0, 4)))];
  const loaded = await Promise.all(years.map((y) => dataFile<CandleFile>(`candles/${y}/${partOf(sym)}.json`, y === panel.asOf.slice(0, 4) ? panel.panelBuiltAt || panel.asOf : undefined)));
  if (loaded.some((f) => !f)) return null;
  const at = new Map(panel.dates.map((d, i) => [d, i]));
  const out: Candle[] = [];
  for (const file of loaded as CandleFile[]) {
    const s = file.stocks[sym];
    if (!s) continue;
    const up = new Set(s.up);
    const down = new Set(s.dn);
    s.c.forEach((c, k) => {
      const i = at.get(file.dates[s.at + k]);
      const close = i == null || i < from ? null : held.close[i];
      if (!c || close == null || s.o[k] == null) return;
      const scale = close / c;
      const exact = Math.abs(scale * 100 - 1) < 1e-9;
      const price = (paise: number) => (exact ? paise / 100 : paise * scale);
      out.push({ date: panel.dates[i!], open: price(c + s.o[k]!), high: price(c + s.h[k]!), low: price(c + s.l[k]!), close, volume: held.vol[i!] || 0, trades: s.n[k], delivery: s.d[k] == null ? null : s.d[k]! / 100, band: up.has(s.at + k) ? 'up' : down.has(s.at + k) ? 'down' : null });
    });
  }
  return out;
}

/** An index's sessions, oldest first, as columns that line up with `dates`. */
export interface IndexDays { index: string; dates: string[]; c: number[]; o: (number | null)[]; h: (number | null)[]; l: (number | null)[]; pe: (number | null)[]; pb: (number | null)[]; dy: (number | null)[] }
export const indexDaysOf = (name: string, panel: MarketPanelData) =>
  dataFile<IndexDays>(`index_days/${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}.json`, panel.panelBuiltAt || panel.asOf);

// ─── Company results ────────────────────────────────────────────────────────

/** One quarter as its company filed it, in ₹ crore; `null` is not filed, or filed and not believable. Columns as in company_accounts.py. */
export interface Quarter {
  /** Last month of the quarter, 202609. */
  end: number;
  /** 3, or 6 for companies that report twice a year. */
  months: number;
  /** 1 with the companies it owns, 0 without. */
  basis: number;
  /** 1 company, 2 finance company, 3 bank, 4 life insurer, 5 general insurer, 6 insurer under the 2026 rules. */
  kind: number;
  /** Day it was filed, 20261103. */
  filed: number;
  audited: number;
  id: number;
  left: string | null;
  [figure: string]: number | string | null;
}

/** A company's quarters, oldest first; empty when it has filed none, null when the file cannot be had. */
export async function quartersOf(sym: string, build: string): Promise<Quarter[] | null> {
  const file = await dataFile<{ fields: string[]; companies: Record<string, (number | string | null)[][]> }>(`company/${partOf(sym)}.json`, build);
  return file && (file.companies[sym] || []).map((row) => Object.fromEntries(file.fields.map((f, i) => [f, row[i] ?? null])) as unknown as Quarter);
}

// ─── Dividends and NSE's daily lists ────────────────────────────────────────

/** `paid`: {code: [[ex-date, kind, rupees a share as paid, the same per share of today], …]}, oldest first. `ahead`: [[ex-date, code, kind, rupees], …]. */
export interface Payouts { asOf: string; paid: Record<string, [string, 'interim' | 'final' | 'special', number, number][]>; ahead: [string, string, string, number][] }
export const payouts = (build: string) => dataFile<Payouts>('payouts.json', build);

export interface StockFacts {
  /** Price band in percent, 0 when it has none (stocks with futures and options). */
  band: number | null;
  pe: number | null;
  peAdjusted: number | null;
  shares: number | null;
  face: number | null;
  /** Shares bought with money lent by brokers, and the money in ₹ lakh. */
  marginShares: number | null;
  marginLakh: number | null;
  /** Futures and options: shares all open contracts may cover, shares they cover, and room left for the next day (0: banned). */
  limitShares: number | null;
  openShares: number | null;
  nextDay: number | null;
  /** Additional surveillance, 'L2' long-term stage 2 or 'S1' short-term stage 1; graded (GSM) and enhanced (ESM) stages. */
  asm: string | null;
  gsm: number | null;
  esm: number | null;
  /** Percent of a trade's value to be paid up front: for price swings, and all margins together. */
  varMargin: number | null;
  allMargin: number | null;
  soldShort: number | null;
}
export type FactSource = 'band' | 'pe' | 'shares' | 'margin' | 'limit' | 'asm' | 'gsm' | 'esm' | 'var' | 'short';
export interface FactsFile { fields: (keyof StockFacts)[]; stocks: Record<string, (number | string | null)[]>; dates: Partial<Record<FactSource, string>>; bandChanges?: Record<string, [string, number, number][]> }
/** Every stock's row, with the date of each source: one that has not arrived yet has no date. */
export const stockFacts = (build: string) => dataFile<FactsFile>('stock_facts.json', build);
export const factsOf = (sym: string, file: FactsFile): StockFacts => Object.fromEntries(file.fields.map((f, i) => [f, file.stocks[sym]?.[i] ?? null])) as unknown as StockFacts;

/** By session, null where a figure is not known: stocks traded, trades, stocks that touched their upper band, their lower one, and both, margin lending in ₹ lakh, shares sold short. */
export interface MarketDays { dates: string[]; stocks: (number | null)[]; trades: (number | null)[]; upper: (number | null)[]; lower: (number | null)[]; both?: (number | null)[]; marginEnd?: (number | null)[]; marginAdded?: (number | null)[]; marginClosed?: (number | null)[]; soldShort?: (number | null)[] }
export const marketDays = (build: string) => dataFile<MarketDays>('market_days.json', build);
/** Each stock's P/E on the last session read of a month. Months are missing between March 2025 and January 2027. */
export const peMonths = (build: string) => dataFile<{ dates: string[]; stocks: Record<string, (number | null)[]> }>('pe_months.json', build);
/** Open futures and options by session, in hundredths of a percent of the limit. Starts on 1 January 2027. */
export const limitDays = (build: string) => dataFile<{ dates: string[]; stocks: Record<string, (number | null)[]> }>('limit_days.json', build);
/** Board meetings ahead: [[date, code, purpose], …]. */
export const boardMeetings = (build: string) => dataFile<{ asOf: string; ahead: [string, string, string][] }>('meetings.json', build);
/** The 9:00 to 9:08 auction: [opening price found, previous close, shares matched, shares wanted, shares offered]. */
export const preopen = (build: string) => dataFile<{ at: string; stocks: Record<string, [number, number, number, number, number]> }>('preopen.json', build);

/** An index's days as candles, without volume, from the last day NSE gave no open, high and low for: it began to publish them later than the closes. */
export async function indexCandles(name: string, panel: MarketPanelData): Promise<Candle[] | null> {
  const d = await indexDaysOf(name, panel);
  if (!d) return null;
  const first = d.o.lastIndexOf(null) + 1;
  return d.dates.slice(first).map((date, k) => {
    const i = first + k;
    return { date, open: d.o[i]!, high: d.h[i]!, low: d.l[i]!, close: d.c[i], volume: 0, trades: 0, delivery: null, band: null };
  });
}

// ─── Ranges of the last sessions ────────────────────────────────────────────

/** What a screen over many stocks needs of their last 61 sessions, in rupees of today's shares; null where too few are held. Columns as in `last_ranges` of daily_details.py. */
export interface DayRange {
  open: number;
  high: number;
  low: number;
  /** Highest high of the 20 and 55 sessions before the last one. */
  high20: number | null;
  high55: number | null;
  /** Narrowest high − low of the 6 sessions before the last one. */
  narrowest6: number | null;
  /** Highest high over lowest low in % of three 20-session spells; spell1 ends with the last session. */
  spell3: number | null;
  spell2: number | null;
  spell1: number | null;
  trades: number;
  /** Shares in the average trade, on the last session and over the 20 before it. */
  lot: number;
  lot20: number | null;
  /** % of its shares taken for delivery, on the last session and over the 20 before it. */
  delivery: number | null;
  delivery20: number | null;
}
/** `delivery` has one value a session: how many stocks traded ₹1 crore or more, the delivery share a tenth, a quarter, half … of them were under, and that of all the money traded. */
export interface DayRangesFile { dates: string[]; fields: (keyof DayRange)[]; stocks: Record<string, (number | null)[]>; delivery: Record<'stocks' | 'p10' | 'p25' | 'p50' | 'p75' | 'p90' | 'money', (number | null)[]> }
export const dayRanges = (build: string) => dataFile<DayRangesFile>('day_ranges.json', build);
/** One stock's row; null when it did not trade in the newest session. */
export const rangeOf = (sym: string, file: DayRangesFile): DayRange | null =>
  file.stocks[sym] ? (Object.fromEntries(file.fields.map((f, i) => [f, file.stocks[sym][i]])) as unknown as DayRange) : null;
