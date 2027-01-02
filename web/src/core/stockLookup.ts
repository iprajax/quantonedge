import type { MarketPanelData } from '../types';
import { normKey, type StockOntology } from './stockOntology';
import type { UniverseIndex } from './universeLoader';

export interface LookupCtx {
  panel?: MarketPanelData | null;
  universe?: UniverseIndex | null;
  ontology: StockOntology;
}

const OPTION = /^(?:[+-]?[\d.,]+%?|\d+(?:[dwmy]|mo|yr)s?|ytd|max|days?|weeks?|months?|years?|daily|weekly|monthly|yearly)$/i;
/** What a number before it counts: the "lakh" of "5 lakh" is not Lakhotia Polyesters. */
const UNIT = /^(?:lakhs?|lacs?|crores?|cr|thousand|million|billion|percent|pct|rupees?|rs)$/i;
/** A month beside a number is a date, not June Industries. */
const MONTH = /^(?:january|february|march|april|june|july|august|september|october|november|december)$/i;
/** After a stock, the kind of chart: not Jupiter Life Line Hospitals. */
const CHART_KIND = /^(?:line|candles?|candlesticks?)$/i;
export const JOINER = /^(?:vs\.?|versus|and|with|or|,|&)$/i;

const isListed = (sym: string, ctx: LookupCtx) => Boolean(ctx.panel?.stocks?.[sym] || ctx.universe?.bySymbol.has(sym));

/** What people type for an index, next to the name the price data gives it. */
const INDEX_WORDS: Record<string, string> = {
  nifty: 'Nifty 50', banknifty: 'Nifty Bank', bank: 'Nifty Bank', banks: 'Nifty Bank', banking: 'Nifty Bank',
  finnifty: 'Nifty Financial Services', niftyfin: 'Nifty Financial Services', financialservices: 'Nifty Financial Services',
  midcapnifty: 'Nifty Midcap Select', midcpnifty: 'Nifty Midcap Select', midcap: 'Nifty Midcap 150', smallcap: 'Nifty Smallcap 250',
  niftymidcap: 'Nifty Midcap 150', niftysmallcap: 'Nifty Smallcap 250', microcap: 'Nifty Microcap 250', niftymicrocap: 'Nifty Microcap 250',
  juniornifty: 'Nifty Next 50', next50: 'Nifty Next 50', niftynext: 'Nifty Next 50', vix: 'India VIX',
  it: 'Nifty IT', metal: 'Nifty Metal', metals: 'Nifty Metal', auto: 'Nifty Auto', autos: 'Nifty Auto', pharma: 'Nifty Pharma', fmcg: 'Nifty FMCG',
  energy: 'Nifty Energy', realty: 'Nifty Realty', realestate: 'Nifty Realty', media: 'Nifty Media', psubank: 'Nifty PSU Bank', psubanks: 'Nifty PSU Bank',
  pvtbank: 'Nifty Private Bank', privatebank: 'Nifty Private Bank', privatebanks: 'Nifty Private Bank', niftypvtbank: 'Nifty Private Bank',
  healthcare: 'Nifty Healthcare Index', niftyhealthcare: 'Nifty Healthcare Index', oilgas: 'Nifty Oil & Gas', oilandgas: 'Nifty Oil & Gas',
  infra: 'Nifty Infrastructure', infrastructure: 'Nifty Infrastructure', niftyinfra: 'Nifty Infrastructure', consumerdurables: 'Nifty Consumer Durables',
};

const indexKey = (s: string) => normKey(s).replace(/[\s&-]/g, '');
const indexNames = new WeakMap<MarketPanelData['indices'], Map<string, string>>();

/** The index whose name, usual short name or sector word is exactly this. */
function exactIndex(phrase: string, panel: MarketPanelData): string | null {
  let names = indexNames.get(panel.indices);
  if (!names) {
    names = new Map(Object.keys(panel.indices).map((k) => [indexKey(k), k]));
    for (const [word, name] of Object.entries(INDEX_WORDS)) {
      const real = names.get(indexKey(name));
      if (real) names.set(word, real);
    }
    indexNames.set(panel.indices, names);
  }
  const key = indexKey(phrase);
  // "midcap 100" is the Nifty Midcap 100: the number is part of the name.
  const numbered = /[a-z]{3}.*\d/i.test(phrase) ? names.get(`nifty${key}`) : undefined;
  return names.get(key) || numbered || names.get(indexKey(phrase.replace(/\b(index|sector|stocks?)\b/gi, ' '))) || null;
}

/** A stock whose code, BSE number, name or usual short name is exactly this. */
function exactStock(phrase: string, ctx: LookupCtx): string | null {
  const q = phrase.trim().replace(/^[@★]+/, '').replace(/[?!.,]+$/, '').trim();
  if (!q) return null;
  const up = q.toUpperCase();
  const byBse = ctx.universe?.byBseCode.get(up);
  if (byBse) return byBse.sym;
  if (isListed(up, ctx)) return up;
  const hit = ctx.ontology.resolveExact(q) || (/ and /i.test(q) ? ctx.ontology.resolveExact(q.replace(/ and /gi, ' & ')) : undefined);
  return hit?.type === 'STOCK' && hit.symbol ? hit.symbol : null;
}

/** A stock whose name starts with everything typed ("sagar def" is Sagar Defence), or else has it at the start of a word. */
function partialStock(phrase: string, ctx: LookupCtx): string | null {
  const hit = ctx.ontology.resolve(phrase);
  if (hit) return hit.type === 'STOCK' && hit.symbol ? hit.symbol : null;
  const low = normKey(phrase);
  if (low.length < 4) return null;
  const inName = (name: string) => ` ${normKey(name)}`.includes(` ${low}`);
  const core = Object.entries(ctx.panel?.names || {}).find(([sym, name]) => ctx.panel?.stocks[sym] && inName(name));
  return core?.[0] || ctx.universe?.list.find((u) => inName(u.name))?.sym || null;
}

export interface StocksInText {
  symbols: string[];
  /** Indices named beside or instead of stocks, as the price data names them: "compare NIFTY with SBIN". */
  indices: string[];
  /** Both of these in the order they were typed. */
  subjects: string[];
  /** Words that look like a name but match no stock. */
  unknown: string[];
  /** The text with each name replaced by its code. */
  text: string;
}

/**
 * The index this phrase names. A bare sector word ("IT", "Metal") must stand alone, and must not be a company: several
 * small funds use such words as their code, and nobody typing "IT" means one of them.
 */
function namedIndex(phrase: string, alone: boolean, ctx: LookupCtx): string | null {
  const name = ctx.panel?.indices && exactIndex(phrase, ctx.panel);
  if (!name || /nifty|vix/i.test(phrase)) return name || null;
  const sym = alone ? exactStock(phrase, ctx) : null;
  const company = sym && (ctx.panel!.names[sym] || ctx.universe?.bySymbol.get(sym)?.name || sym).toUpperCase() !== sym;
  return alone && !company ? name : null;
}

/**
 * The stocks named in typed text, longest name first, so "Tata Steel vs JSW Steel 1y" gives TATASTEEL and JSWSTEEL. Part of
 * a longer name never stands for the whole: "sagar defence" must not become Sagar Cements because both start with "sagar".
 */
export function stocksIn(typed: string, ctx: LookupCtx): StocksInText {
  const words = typed.replace(/,/g, ' , ').split(/\s+/).filter(Boolean);
  const out: StocksInText = { symbols: [], indices: [], subjects: [], unknown: [], text: '' };
  const parts: string[] = [];
  const found = (name: string, among: string[]) => {
    if (among.includes(name)) return;
    among.push(name);
    out.subjects.push(name);
  };
  let i = 0;
  while (i < words.length) {
    const isNumber = OPTION.test(words[i]) && !ctx.universe?.byBseCode.has(words[i]);
    if (isNumber || JOINER.test(words[i]) || (UNIT.test(words[i]) && /^[₹\d][\d.]*$/.test(words[i - 1] || '')) || (MONTH.test(words[i]) && (/^\d/.test(words[i - 1] || '') || /^\d/.test(words[i + 1] || ''))) || (i > 0 && CHART_KIND.test(words[i]))) {
      parts.push(words[i++]);
      continue;
    }
    let stop = i + 1;
    while (stop < words.length && !OPTION.test(words[stop]) && !JOINER.test(words[stop])) stop++;
    const whole = words.slice(i, stop).join(' ');
    let sym: string | null = null;
    let index: string | null = null;
    let end = words.length;
    for (; end > i; end--) {
      const phrase = words.slice(i, end).join(' ');
      index = namedIndex(phrase, phrase === whole, ctx);
      if (index) break;
      sym = exactStock(phrase, ctx);
      if (sym) break;
      if (end === stop && (sym = partialStock(whole, ctx))) break;
    }
    if (index) {
      found(index, out.indices);
      parts.push(...words.slice(i, end));
      i = end;
      continue;
    }
    if (sym) {
      found(sym, out.symbols);
      parts.push(sym);
      i = end;
      continue;
    }
    // Nothing starts here. Carry on only to a word typed as a code, as in "chart of SBIN".
    const next = words.slice(i + 1, stop).findIndex((w) => /^@?[A-Z0-9&-]{2,}$/.test(w) && exactStock(w, ctx));
    const skipTo = next >= 0 ? i + 1 + next : stop;
    out.unknown.push(words.slice(i, skipTo).join(' '));
    parts.push(...words.slice(i, skipTo));
    i = skipTo;
  }
  out.text = parts.join(' ');
  return out;
}

/** Listed companies whose name starts with the same word, to offer when a name matches nothing. */
export function similarStocks(phrase: string, ctx: LookupCtx, max = 4): { sym: string; name: string }[] {
  const first = normKey(phrase).split(' ')[0] || '';
  if (first.length < 3) return [];
  return (ctx.universe?.list || []).filter((u) => normKey(u.name).startsWith(first)).slice(0, max).map(({ sym, name }) => ({ sym, name }));
}

/** The index at the start of typed text, and the period words after it: "nifty 50 1y" is the Nifty 50 and "1y". */
export function splitIndex(typed: string, panel: MarketPanelData): { name: string; rest: string } | null {
  const words = typed.trim().split(/\s+/).filter(Boolean);
  for (let end = words.length; end > 0; end--) {
    const name = exactIndex(words.slice(0, end).join(' '), panel);
    if (name) return { name, rest: words.slice(end).join(' ') };
    if (!OPTION.test(words[end - 1])) return null;
  }
  return null;
}

/** The index meant by the whole of "NIFTY", "bank nifty", "nifty 50 1y", "Nifty IT" or "IT sector", as the price data names it. */
export function indexIn(typed: string, panel: MarketPanelData): string | null {
  return splitIndex(typed, panel)?.name ?? null;
}

/**
 * The stock a table cell, row or chart label stands for, or null. Labels become links on their own, so there is no guessing:
 * the code in brackets, the whole label being a stock's code or name, or a code in capitals at the start.
 */
export function labelStock(label: string, ctx: LookupCtx): string | null {
  const text = (label || '').replace(/[★•@]/g, ' ').trim();
  const code = /\(([A-Z0-9&-]{2,20})\)$/.exec(text)?.[1];
  if (code) return isListed(code, ctx) ? code : null;
  const plain = text.replace(/₹[\d,.\s]+/g, ' ').trim();
  if (plain.length < 2 || (ctx.panel?.indices && exactIndex(plain, ctx.panel))) return null;
  if (/^[A-Z0-9&-]{2,20}$/.test(plain)) return /[A-Z]/.test(plain) ? exactStock(plain, ctx) : null;
  const whole = exactStock(plain, ctx);
  if (whole) {
    const name = normKey(ctx.ontology.resolveExact(whole)?.name || ctx.universe?.bySymbol.get(whole)?.name || '');
    // "Power" or "Market" in a cell is a word, unless a company is really called that.
    return plain.includes(' ') || plain.toUpperCase() !== whole || name.startsWith(normKey(plain)) ? whole : null;
  }
  const lead = /^([A-Z0-9&-]{2,20})(?=\s*(?:[×÷·:(/|—–+−%₹\d]|$)|\s+[A-Z]?[a-z])/.exec(plain)?.[1];
  if (!lead || !/[A-Z]/.test(lead) || !isListed(lead, ctx)) return null;
  return /^(?:NSE|BSE)\s+[A-Za-z]/.test(plain) ? null : lead; // "NSE Delivery %" is a heading, not the company
}
