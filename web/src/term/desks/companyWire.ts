import { newsTimeMs } from '../../core/marketRefresher';
import { stocksInSentence } from '../../core/sentenceStocks';
import type { LiveFeedsData } from '../../types';
import { escaped, niceDate, sentence, shorten } from '../kit';
import type { RunContext } from '../terminalEngine';

/** The filings and headlines in the latest feeds that name one company, and what each one says. */

export type Filing = LiveFeedsData['filings'][number];
export type Story = LiveFeedsData['news'][number];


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
    if (!names(f.title, sym, ctx)) return false;
    // NSE lists the same filing once as a document and once as data.
    const key = `${f.kind}|${f.pubDate.slice(0, 10)}|${filingWords(f, sym, ctx).subject}`;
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

/** What a filing is about and its gist, without the company name and the standard "has informed the Exchange". */
export function filingWords(f: Filing, sym: string, ctx: RunContext): { subject: string; gist: string } {
  const text = filingText(f);
  const field = (name: string) => new RegExp(`${name}\\s*:\\s*([^|]+)`).exec(text)?.[1].trim() || '';
  if (f.kind === 'Corporate Action') return { subject: calm(field('PURPOSE')), gist: `Ex-date ${/Ex-Date: (\S+)/.exec(f.title)?.[1].replace(/-/g, ' ') || 'not given'}, the day the price adjusts for it` };
  if (f.kind === 'Board Meeting') return { subject: sentence(/:\s*(board meeting on .+)$/i.exec(f.title)?.[1] || 'Board meeting'), gist: shorten(text, 150) };
  if (f.kind === 'Insider Trade') return { subject: 'Insider-trading disclosure', gist: 'Who traded, how much and at what price are in the document' };
  if (f.kind === 'NSE Results') return { subject: `Results filed: ${field('RELATING TO').toLowerCase() || 'a period'}`, gist: field('AUDITED/UNAUDITED') };
  if (!text) return { subject: f.title, gist: '' };
  const names = [/^(.*?)\s*\([A-Z0-9&-]+\)$/.exec(f.title)?.[1], ctx.universe?.bySymbol.get(sym)?.name].filter((n): n is string => Boolean(n)).map(escaped).join('|');
  const at = new RegExp(`(?:\\b${escaped(sym)}\\s*:\\s*)?\\b(?:${names || escaped(sym)})(?!\\w)|\\b${escaped(sym)}\\s*:`, 'i').exec(text);
  const subject = at?.index ? text.slice(0, at.index).replace(/-XBRL\b/, '').trim() : '';
  const rest = (at ? text.slice(at.index + at[0].length) : text).replace(/^[\s,:-]*(?:has\s+)?(?:informed|submitted to|intimated) the Exchange\s*(?:about|regarding|that)?\s*/i, '').trim();
  return { subject: subject || shorten(rest, 80), gist: rest.toLowerCase() === subject.toLowerCase() ? '' : sentence(shorten(rest, 150)) };
}

const daysOf = (items: { pubDate: string }[]) => items.map((x) => newsTimeMs(x.pubDate)).filter(Number.isFinite).sort((a, b) => a - b).map((ms) => niceDate(new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10)));
/** "on 1 Jan 2027", or "between 30 Apr 2026 and 2 May 2026", for the items given. */
export function spanOf(items: { pubDate: string }[]): string {
  const days = daysOf(items);
  const [from, to] = [days[0], days[days.length - 1]];
  return !days.length ? '' : from === to ? `on ${to}` : `between ${from} and ${to}`;
}
export const lastDay = (items: { pubDate: string }[]): string => daysOf(items).pop() || '';
