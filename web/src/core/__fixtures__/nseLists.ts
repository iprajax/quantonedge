import type { FactsFile, FactSource, MarketDays, StockFacts } from '../dataFiles';
import lists from './nseLists.json';

/**
 * NSE's watch lists, margins, short sales and opening auction come with the nightly run, and a data folder can be older than their
 * first one. These put NSE's own lists of 10 and 11 December 2026 into the files, or take the lists out, so that tests see a card in
 * both states whatever the folder holds. Only for tests and for `npm run visuals`, which asks what a card draws, not what it says.
 */
const COLUMNS: Partial<Record<FactSource, (keyof StockFacts)[]>> = { asm: ['asm'], gsm: ['gsm'], esm: ['esm'], var: ['varMargin', 'allMargin'], short: ['soldShort'] };
type Source = 'asm' | 'gsm' | 'esm' | 'var' | 'short';
const SOURCES = Object.keys(COLUMNS) as Source[];

function facts(file: FactsFile, put: boolean, which: Source[]): FactsFile {
  const at = (c: keyof StockFacts) => file.fields.indexOf(c);
  const clear = which.flatMap((s) => COLUMNS[s]!.map(at));
  const stocks = Object.fromEntries(Object.entries(file.stocks).map(([sym, row]) => [sym, row.map((v, i) => (clear.includes(i) ? null : v))]));
  const dates = { ...file.dates };
  for (const s of which) {
    delete dates[s];
    if (!put) continue;
    dates[s] = lists[s].on;
    for (const [sym, row] of Object.entries(lists[s].rows)) COLUMNS[s]!.forEach((c, k) => { (stocks[sym] ||= file.fields.map(() => null))[at(c)] = row[k]; });
  }
  return { ...file, stocks, dates };
}

/** A data file's text with the sample lists in it; null for a file that holds none of them. `missing`: only where the file has no list of its own. */
export function withLists(path: string, text: string | null, missing = false): string | null {
  if (path === 'preopen.json') return missing && text ? text : JSON.stringify(lists.preopen);
  if (!text) return null;
  if (path === 'stock_facts.json') {
    const file = JSON.parse(text) as FactsFile;
    return JSON.stringify(facts(file, true, missing ? SOURCES.filter((s) => !file.dates[s]) : SOURCES));
  }
  if (path !== 'market_days.json') return null;
  const file = JSON.parse(text) as MarketDays;
  const sold = new Map(lists.soldShort as [string, number][]);
  return missing && file.soldShort ? text : JSON.stringify({ ...file, soldShort: file.dates.map((d) => sold.get(d) ?? null) });
}

/** The same files before the first nightly run. Undefined for a file that is then not there. */
export function withoutLists(path: string, text: string): string | undefined {
  if (path === 'preopen.json') return undefined;
  if (path === 'stock_facts.json') return JSON.stringify(facts(JSON.parse(text) as FactsFile, false, SOURCES));
  if (path === 'market_days.json') return JSON.stringify({ ...(JSON.parse(text) as MarketDays), soldShort: undefined });
  return text;
}
