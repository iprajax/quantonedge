import type { MarketPanelData } from '../types';
import { normKey, type StockOntology } from './stockOntology';
import type { UniverseIndex } from './universeLoader';

export interface LookupCtx {
  panel?: MarketPanelData | null;
  universe?: UniverseIndex | null;
  ontology: StockOntology;
}

const OPTION = /^(?:[+-]?[\d.,]+%?|\d+[dwmy]|daily|weekly|monthly|yearly)$/i;
const JOINER = /^(?:vs\.?|versus|and|with|or|,|&)$/i;

const isListed = (sym: string, ctx: LookupCtx) => Boolean(ctx.panel?.stocks?.[sym] || ctx.universe?.bySymbol.has(sym));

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
  /** Words that look like a name but match no stock. */
  unknown: string[];
  /** The text with each name replaced by its code. */
  text: string;
}

/**
 * The stocks named in typed text, longest name first, so "Tata Steel vs JSW Steel 1y" gives TATASTEEL and JSWSTEEL. Part of
 * a longer name never stands for the whole: "sagar defence" must not become Sagar Cements because both start with "sagar".
 */
export function stocksIn(typed: string, ctx: LookupCtx): StocksInText {
  const words = typed.replace(/,/g, ' , ').split(/\s+/).filter(Boolean);
  const out: StocksInText = { symbols: [], unknown: [], text: '' };
  const parts: string[] = [];
  const found = (sym: string) => {
    if (!out.symbols.includes(sym)) out.symbols.push(sym);
    parts.push(sym);
  };
  let i = 0;
  while (i < words.length) {
    const isNumber = OPTION.test(words[i]) && !ctx.universe?.byBseCode.has(words[i]);
    if (isNumber || JOINER.test(words[i])) {
      parts.push(words[i++]);
      continue;
    }
    let stop = i + 1;
    while (stop < words.length && !OPTION.test(words[stop]) && !JOINER.test(words[stop])) stop++;
    const whole = words.slice(i, stop).join(' ');
    let sym: string | null = null;
    let end = words.length;
    for (; end > i && !sym; end--) {
      sym = exactStock(words.slice(i, end).join(' '), ctx);
      if (sym) break;
      if (end === stop && (sym = partialStock(whole, ctx))) break;
    }
    if (sym) {
      found(sym);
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

/** The index meant by "NIFTY", "bank nifty" or "Nifty IT", as the price data names it. */
export function indexIn(typed: string, panel: MarketPanelData): string | null {
  const q = normKey(typed.split(/\s+/).filter((w) => !OPTION.test(w) || w === '50').join(' ')).replace(/\s/g, '');
  const name = { nifty: 'nifty50', banknifty: 'niftybank', finnifty: 'niftyfinancialservices', vix: 'indiavix' }[q] || q;
  return Object.keys(panel.indices).find((k) => normKey(k).replace(/\s/g, '') === name) || null;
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
  if (plain.length < 2) return null;
  if (/^[A-Z0-9&-]{2,20}$/.test(plain)) return /[A-Z]/.test(plain) ? exactStock(plain, ctx) : null;
  const whole = exactStock(plain, ctx);
  if (whole) {
    const name = normKey(ctx.ontology.resolveExact(whole)?.name || ctx.universe?.bySymbol.get(whole)?.name || '');
    // "Power" or "Market" in a cell is a word, unless a company is really called that.
    return plain.includes(' ') || plain.toUpperCase() !== whole || name.startsWith(normKey(plain)) ? whole : null;
  }
  const lead = /^([A-Z0-9&-]{2,20})(?=\s*(?:[×÷·:(/|—–+−%₹\d]|$)|\s+[A-Z]?[a-z])/.exec(plain)?.[1];
  return lead && /[A-Z]/.test(lead) && isListed(lead, ctx) ? lead : null;
}
