import { newsTimeMs } from '../../core/marketRefresher';
import { stocksInSentence } from '../../core/sentenceStocks';
import type { LiveFeedsData } from '../../types';
import { codeNow, type UniverseIndex } from '../../core/universeLoader';
import { escaped, isFund, niceDate, sentence, shorten } from '../kit';
import type { RunContext } from '../terminalEngine';

/** The filings and headlines in the latest feeds that name one company, and what each one says. */

export type Filing = LiveFeedsData['filings'][number];
export type Story = LiveFeedsData['news'][number];

// ─── Who filed it ───────────────────────────────────────────────────────────

const bareName = (name: string) => name.toLowerCase().replace(/&/g, ' and ').replace(/\b(?:limited|ltd|the)\b/g, '').replace(/[^a-z0-9]/g, '');
const fullNames = new WeakMap<UniverseIndex, Map<string, string>>();

/** The code of a company from its full registered name: "Cochin Shipyard Limited" is COCHINSHIP, "Cochin" is nobody. */
function codeOfName(name: string, universe: UniverseIndex): string | undefined {
  let codes = fullNames.get(universe);
  if (!codes) {
    codes = new Map();
    for (const u of universe.list) if (!codes.has(bareName(u.name))) codes.set(bareName(u.name), u.sym);
    fullNames.set(universe, codes);
  }
  return codes.get(bareName(name));
}

/** A fund's daily value, which NSE sends in the same feed as what companies file. */
export const isFundNotice = (f: Pick<Filing, 'title' | 'summary'>) => /\bmutual fund\b|\bexchange traded fund\b|\bETF\b/i.test(f.title) || /\bnet asset value\b/i.test(f.summary);

/**
 * The company a filing is from. NSE's feed gives a full name and sometimes no code, so the code is read from the title, then from
 * the full name, then from the name of the document. Null for a fund, or for a company that is not listed.
 */
export function filerOf(f: Pick<Filing, 'title' | 'link' | 'summary'>, ctx: RunContext): { sym: string; company: string } | null {
  if (isFundNotice(f)) return null;
  const coded = /^(.*?)\s*\(([A-Z0-9&-]+)\)(?=:|\s*$)/.exec(f.title);
  if (coded) return { sym: codeNow(coded[2], ctx.universe), company: coded[1] };
  const company = f.title.replace(/\s+-\s+ex-date\b.*$/i, '').trim();
  const { universe } = ctx;
  if (!universe) return null;
  const inLink = codeNow(/\/corporate\/([A-Z0-9&-]+)_\d{8}/.exec(f.link)?.[1] || '', universe);
  const sym = codeOfName(company, universe) ?? (universe.bySymbol.has(inLink) ? inLink : undefined);
  return sym && !isFund(sym, ctx) ? { sym, company } : null;
}


/** Whether a title names this company and not one with a longer name: "ITC Hotels" is not ITC. */
function names(title: string, sym: string, ctx: RunContext): boolean {
  const code = /\(([A-Z0-9&-]{2,})\)/.exec(title)?.[1];
  if (code && ctx.universe?.bySymbol.has(code)) return code === sym;
  const hit = stocksInSentence(title, ctx.ontology).stocks.find((m) => m.sym === sym);
  if (!hit) return false;
  // One ordinary word of a small company's longer name ("Vaishno", "Pradhan") is more often a place or a person.
  const leading = ctx.panel.stocks[sym] && !ctx.panel.stocks[sym].lookedUp;
  const company = (ctx.universe?.bySymbol.get(sym)?.name || '').replace(/\s+(?:limited|ltd\.?)$/i, '');
  return Boolean(leading || /\s/.test(hit.typed.trim()) || hit.typed.toUpperCase() === sym || !/\s/.test(company));
}

export interface Wire {
  filings: Filing[];
  news: Story[];
}

export function wireAbout(sym: string, ctx: RunContext): Wire {
  const seen = new Set<string>();
  const filings = ctx.feeds.filings.filter((f) => {
    const by = /notice|circular/i.test(f.kind) ? null : filerOf(f, ctx);
    if (by ? by.sym !== sym : isFundNotice(f) || !names(f.title, sym, ctx)) return false;
    // NSE lists the same filing once as a document and once as data. Without a subject two filings cannot be told to be the same.
    const { subject } = filingWords(f, sym, ctx);
    const key = `${f.kind}|${f.pubDate.slice(0, 10)}|${subject === NO_SUBJECT ? f.link : subject}`;
    return !seen.has(key) && seen.add(key);
  });
  return { filings, news: ctx.feeds.news.filter((n) => names(n.title, sym, ctx)) };
}

/** "INTERIM DIVIDEND - RS 6/- PER SHARE" as "Interim dividend, ₹6 per share". */
const calm = (s: string) => sentence((s === s.toUpperCase() ? s.toLowerCase() : s).replace(/\brs\.?\s*/gi, '₹').replace(/\/-/g, '').replace(/\s+-\s+/g, ', '));

/** A filing's text. The feed cuts it at 200 letters, often inside a word. */
export function filingText(f: Filing): string {
  const text = f.summary.replace(/\s+/g, ' ').trim();
  return f.summary.length >= 199 ? `${text.replace(/\s+\S*$/, '')}…` : text;
}

/** For a filing whose text in the feed is empty, or names only the rule it is filed under. */
export const NO_SUBJECT = 'Subject not given in NSE\'s feed';
export const OPEN_IT = 'Open the filing to read it';

const ACRONYMS = new Set('SEBI TRAI RBI NSE BSE GST NCLT NCLAT MCA AGM EGM NCD NCDS QIP ESOP CEO CFO MD LODR USA USD PSU NHAI DRDO HAL IPO SME LLP UK UAE EU CSR IT AI LTD'.split(' '));
/** A filing typed in capitals, in ordinary letters. Codes, and short words with a number in them, stay as they are. */
const quiet = (s: string, ctx: RunContext) =>
  s !== s.toUpperCase() ? s : sentence(s.replace(/[A-Z0-9][A-Z0-9&'-]*/g, (w) => (ACRONYMS.has(w) || /\d/.test(w) || (w.length > 2 && ctx.universe?.bySymbol.has(w) && !/^[A-Z]{6,}$/.test(w)) ? w : w.toLowerCase())));

/** The rule a filing is made under says nothing of what it is about: "DISCLOSURE UNDER REGULATIONS 30 & 51 OF SEBI (LODR) REGULATIONS, 2015 - ". */
const UNDER_RULE = /^(?:(?:intimation|disclosures?|submission|announcement|outcome)\s+)?(?:under|pursuant to|in terms of|as per)\s+regulations?\b.*?(?:\bregulations?,?\s*(?:19|20)\d\d|\bLODR\)?(?:,?\s*regulations?)?(?:,?\s*(?:19|20)\d\d)?)[\s.,:–-]*/i;

/** The subject and the rest of NSE's text, from either of the two ways it is laid out. */
export function textParts(f: Filing, ctx: RunContext): { subject: string; body: string } {
  const text = filingText(f);
  const subject = /\|\s*SUBJECT\s*:\s*([^|…]+)$/i.exec(text)?.[1].trim() || '';
  const body = text.replace(/\s*\|\s*SUBJECT\b.*$/i, '').trim();
  return { subject: quiet(subject.replace(UNDER_RULE, ''), ctx), body: quiet(body.replace(UNDER_RULE, ''), ctx) };
}

/** What a filing is about and its gist, without the company name and the standard "has informed the Exchange". */
export function filingWords(f: Filing, sym: string, ctx: RunContext): { subject: string; gist: string } {
  const text = filingText(f);
  const field = (name: string) => new RegExp(`${name}\\s*:\\s*([^|]+)`).exec(text)?.[1].trim() || '';
  if (f.kind === 'Corporate Action') return { subject: calm(field('PURPOSE')), gist: `Ex-date ${/Ex-Date: (\S+)/.exec(f.title)?.[1].replace(/-/g, ' ') || 'not given'}, the day the price adjusts for it` };
  if (f.kind === 'Board Meeting') return { subject: sentence(/:\s*(board meeting on .+)$/i.exec(f.title)?.[1] || 'Board meeting'), gist: shorten(text, 150) };
  if (f.kind === 'Insider Trade') return { subject: 'Insider-trading disclosure', gist: 'Who traded, how much and at what price are in the document' };
  if (f.kind === 'NSE Results') return { subject: `Results filed: ${field('RELATING TO').toLowerCase() || 'a period'}`, gist: field('AUDITED/UNAUDITED') };
  const parts = textParts(f, ctx);
  if (!parts.subject && !parts.body) return { subject: f.kind === 'NSE Filing' ? NO_SUBJECT : f.title, gist: f.kind === 'NSE Filing' ? OPEN_IT : '' };
  if (parts.subject) return { subject: parts.subject, gist: bareName(parts.body) === bareName(parts.subject) ? '' : sentence(shorten(parts.body, 150)) };
  const names = [filerOf(f, ctx)?.company, ctx.universe?.bySymbol.get(sym)?.name].filter((n): n is string => Boolean(n)).map(escaped).join('|');
  const at = new RegExp(`(?:\\b${escaped(sym)}\\s*:\\s*)?\\b(?:${names || escaped(sym)})(?!\\w)|\\b${escaped(sym)}\\s*:`, 'i').exec(parts.body);
  const subject = at?.index ? parts.body.slice(0, at.index).trim().replace(/-XBRL\b/, '').replace(/\s+(?:has been observed\s+)?(?:in|of|by|for)$/i, '').trim() : '';
  const rest = (at ? parts.body.slice(at.index + at[0].length).replace(/^[.\s]+/, '') : parts.body).replace(/^[\s,:-]*(?:has\s+)?(?:informed|submitted to|intimated) the Exchange\s*(?:about|regarding|that)?\s*/i, '').trim();
  if (!subject) return { subject: shorten(rest, 110), gist: rest.length > 110 ? sentence(shorten(rest, 200)) : '' };
  return { subject, gist: rest.toLowerCase() === subject.toLowerCase() ? '' : sentence(shorten(rest, 150)) };
}

const daysOf = (items: { pubDate: string }[]) => items.map((x) => newsTimeMs(x.pubDate)).filter(Number.isFinite).sort((a, b) => a - b).map((ms) => niceDate(new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10)));
/** "on 1 Jan 2027", or "between 30 Apr 2026 and 2 May 2026", for the items given. */
export function spanOf(items: { pubDate: string }[]): string {
  const days = daysOf(items);
  const [from, to] = [days[0], days[days.length - 1]];
  return !days.length ? '' : from === to ? `on ${to}` : `between ${from} and ${to}`;
}
export const lastDay = (items: { pubDate: string }[]): string => daysOf(items).pop() || '';
