/**
 * What the event, filing, deal and news cards share: the days and names a person types, and exchange notices turned into
 * dated events and plain kinds. A date or an amount is read from the text of a notice, or it is left out.
 */
import { fetchCachedJson } from '../../core/dataCache';
import { boardMeetings, payouts } from '../../core/dataFiles';
import { formatIsoDate, newsTimeMs, toIstParts } from '../../core/marketRefresher';
import { stocksInSentence } from '../../core/sentenceStocks';
import { similarStocks, stocksIn } from '../../core/stockLookup';
import type { CardBlock, CardPayload, LiveFeedsData } from '../../types';
import { num, r2 } from '../format';
import { buildTag, MONTHS, niceDate, plural, sentence } from '../kit';
import type { RunContext } from '../terminalEngine';
import { addDays, calmName, longDate, nameOf, plainName, utc, weekday, WEEKDAYS } from './askDesk';
import { MONTH } from '../planner';
import { filerOf, NO_SUBJECT, OPEN_IT, textParts } from './companyWire';

export const istDay = (ms: number): string => {
  const p = toIstParts(ms);
  return formatIsoDate(p.year, p.month, p.day);
};

// ─── What was typed ─────────────────────────────────────────────────────────

/** A run of days. `said` is how a sentence names it: "tomorrow, Sunday 3 January". */
export interface Span {
  from: string;
  to: string;
  said: string;
}

const DAY_WORDS = new RegExp(
  String.raw`\b(?:day after tomorrow|today|tomorrow|yesterday|(?:(?:this|next|last|past|coming)\s+)?(?:week|month)|(?:next|last|past|coming)\s+\d{1,3}\s+(?:days?|weeks?|months?)` +
    String.raw`|(?:(?:this|next|last|coming)\s+)?(?:${WEEKDAYS.join('|')})|\d{4}-\d\d-\d\d|\d{1,2}[/-]\d{1,2}[/-]20\d\d|\d{1,2}(?:st|nd|rd|th)?[\s-]*${MONTH}(?:[\s,-]*20\d\d)?` +
    String.raw`|${MONTH}\s+\d{1,2}(?:st|nd|rd|th)?\b(?:[\s,]+20\d\d)?|(?!may\b)${MONTH}(?:[\s,-]+20\d\d)?|may[\s,-]+20\d\d)\b`,
  'i',
);

const shortDay = (iso: string) => longDate(iso).replace(/^\w+ /, '');
const between = (from: string, to: string) => (from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8))} to ${shortDay(to)}` : `${shortDay(from)} to ${shortDay(to)}`);

/** The days a phrase means. A date typed without its year is the nearest one. `back` is for cards about the past, where "friday" is the last one. */
function spanOf(phrase: string, today: string, back: boolean): Span | null {
  const a = phrase.toLowerCase().replace(/\s+/g, ' ').trim();
  const one = (iso: string, word = ''): Span => ({ from: iso, to: iso, said: `${word && `${word}, `}${longDate(iso, iso.slice(0, 4) !== today.slice(0, 4))}` });
  const near = { today: 0, tomorrow: 1, 'day after tomorrow': 2, yesterday: -1 }[a];
  if (near !== undefined) return one(addDays(today, near), a === 'day after tomorrow' ? 'the day after tomorrow' : a);
  const dayName = WEEKDAYS.findIndex((d) => a.endsWith(d));
  if (dayName >= 0) {
    const ahead = (dayName - weekday(today) + 7) % 7;
    return one(addDays(today, back || a.startsWith('last') ? ahead - (ahead ? 7 : 0) : ahead));
  }
  const many = /^(next|last|past|coming) (\d+) (day|week|month)/.exec(a);
  if (many) {
    const days = Number(many[2]) * { day: 1, week: 7, month: 30 }[many[3]]!;
    const ahead = /next|coming/.test(many[1]);
    const far = addDays(today, ahead ? days : -days);
    return ahead ? { from: today, to: far, said: `the next ${days} days` } : { from: far, to: today, said: `the last ${days} days` };
  }
  const shift = /^(?:next|coming)/.test(a) ? 1 : /^(?:last|past)/.test(a) ? -1 : 0;
  if (a.endsWith('week')) {
    const from = addDays(today, -((weekday(today) + 6) % 7) + shift * 7);
    const to = addDays(from, 6);
    return { from, to, said: `${shift > 0 ? 'next' : shift < 0 ? 'last' : 'this'} week, ${between(from, to)}` };
  }
  const monthOf = (y: number, m: number): Span => {
    const from = formatIsoDate(y + Math.floor(m / 12), ((m % 12) + 12) % 12 + 1, 1);
    const to = addDays(formatIsoDate(y + Math.floor((m + 1) / 12), (((m + 1) % 12) + 12) % 12 + 1, 1), -1);
    return { from, to, said: new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utc(from)) };
  };
  if (a.endsWith('month')) return monthOf(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + shift);
  const typedYear = Number(/\b20\d\d\b/.exec(a)?.[0]) || 0;
  const nearest = (month: number, day: number): string => {
    const years = typedYear ? [typedYear] : [-1, 0, 1].map((d) => Number(today.slice(0, 4)) + d);
    const away = (iso: string) => Math.abs(utc(iso).getTime() - utc(today).getTime());
    return years.map((y) => formatIsoDate(y, month, day)).sort((x, y) => away(x) - away(y))[0];
  };
  const figures = /^(?:(\d{4})-(\d\d)-(\d\d)|(\d{1,2})[/-](\d{1,2})[/-](20\d\d))$/.exec(a);
  const month = figures ? Number(figures[2] || figures[5]) : MONTHS.findIndex((m) => new RegExp(`(?:^|[^a-z])${m}`).test(a)) + 1;
  const day = figures ? Number(figures[3] || figures[4]) : Number(/(?:^|\D)(\d{1,2})(?!\d)/.exec(a.replace(/\b20\d\d\b/, ''))?.[1]) || 0;
  if (!day) return month ? monthOf(Number(nearest(month, 15).slice(0, 4)), month - 1) : null;
  const iso = figures ? formatIsoDate(Number(figures[1] || figures[6]), month, day) : nearest(month, day);
  return utc(iso).getUTCMonth() + 1 === month ? one(iso) : null;
}

export interface Ask {
  span: Span | null;
  /** The words a card knows ("results", "block", "bought"), as typed, in small letters. */
  words: string[];
  stocks: string[];
  /** An index or NSE sector, and its stocks where the list is held. */
  group: string | null;
  members: Set<string> | null;
  /** What is left, which names nothing we hold. */
  unknown: string;
}

const FILLER =
  /\b(?:the|a|an|of|for|in|on|by|to|at|from|about|with|and|or|all|any|every|latest|recent|newest|upcoming|coming|next|current|new|list|show|tell|give|me|my|us|which|who|what|when|is|are|was|were|has|have|had|do|does|did|be|there|market|companies|company|firms?|stocks?|shares?|sector|index|calendar|dates?|please|today'?s|india|indian|nse)\b/gi;

/** Reads a card's typed words: first the days, then the words the card knows, then stocks and sectors. Whatever is left is `unknown`. */
export function readAsk(arg: string, ctx: RunContext, nowMs: number, knows: RegExp | null = null, back = false): Ask {
  const days = DAY_WORDS.exec(arg);
  const span = days ? spanOf(days[0], istDay(nowMs), back) : null;
  const words: string[] = [];
  let rest = days ? `${arg.slice(0, days.index)} ${arg.slice(days.index + days[0].length)}` : arg;
  if (knows) rest = rest.replace(new RegExp(`\\b(?:${knows.source})\\b`, 'gi'), (w) => (words.push(w.toLowerCase()), ' '));
  rest = rest.replace(/[?!]/g, ' ').replace(/\s+/g, ' ').trim();
  const bare = rest.replace(FILLER, ' ').replace(/\s+/g, ' ').trim();
  // "31 feb" is a day that does not exist, so it is named as not understood.
  const noSuchDay = days && !span ? days[0] : '';
  const out: Ask = { span, words, stocks: [], group: null, members: null, unknown: noSuchDay };
  if (!bare || noSuchDay) return out;
  let found = stocksIn(rest, ctx);
  if (found.unknown.length && bare !== rest) found = stocksIn(bare, ctx);
  out.stocks = found.symbols;
  out.unknown = found.unknown.join(' ');
  const lists = ctx.panel.sectorMembers || {};
  const sector = !found.subjects.length && bare.length > 3 && Object.keys(lists).find((k) => k.toLowerCase().replace(/^nifty /, '').startsWith(bare.toLowerCase()));
  out.group = found.indices[0] || sector || null;
  if (sector) out.unknown = '';
  const held = out.group && (lists[out.group] || ctx.panel.indexMembers?.[out.group]);
  out.members = held ? new Set(held) : null;
  return out;
}

/** "this week, 28 December to 3 January" and "tomorrow" need no word before them; "January 2027" and a date do. */
export const during = (span: Span): string => (/^(?:this|next|last|today|tomorrow|yesterday|the day)\b/.test(span.said) ? span.said : `${span.from === span.to ? 'on' : 'in'} ${span.said}`);
export const within = (iso: string, span: Span | null) => !span || (iso >= span.from && iso <= span.to);
export const listed = (names: string[], max = 3) => {
  const some = names.slice(0, max);
  if (names.length > max) return `${some.join(', ')} and ${names.length - max} more`;
  return some.length > 1 ? `${some.slice(0, -1).join(', ')} and ${some[some.length - 1]}` : some[0] || '';
};

/** For typed words that name nothing: the card says so in place of showing something else. */
export function unknownNote(typed: string, id: string, ctx: RunContext, tries: string, lead = `"${typed}" matches no stock, sector or date here, so it was left out.`): CardBlock[] {
  if (!typed) return [];
  const like = similarStocks(typed, ctx).map((u) => `${calmName(plainName(u.name))} (/${id} ${u.sym})`);
  return [{ type: 'note', text: `${lead} ${like.length ? `Names that start the same way: ${like.join(', ')}.` : `Words that work: ${tries}.`}` }];
}

/** An index or sector typed after a list that is not kept by index. */
export const notByIndex = (ask: Ask, why = 'these notices are not sorted by index or sector'): CardBlock[] => (ask.group ? [{ type: 'note', text: `${ask.group} was not used: ${why}.` }] : []);

// ─── Dated events ───────────────────────────────────────────────────────────

/** These names are the ones the agenda chart colours. */
export type EventKind = 'Results' | 'Dividend' | 'Bonus' | 'Stock split' | 'Buyback' | 'Rights issue' | 'Fund raising' | 'Demerger' | 'AGM / EGM' | 'IPO opens' | 'IPO closes' | 'Market holiday' | 'Board meeting' | 'Other';

export interface MarketEvent {
  date: string;
  /** What the date is: the day a share starts trading without the benefit, or the day a board meets. */
  basis: 'ex' | 'board' | 'holiday' | 'ipo' | 'news';
  kinds: EventKind[];
  sym: string | null;
  name: string;
  what: string;
  link: string;
  /** Dividends of the day for each share as it is today, after splits and bonuses since. */
  perShare?: number;
}

/** The same market with NSE's list of board meetings ahead and every dividend since December 2023, which the newest notices do not reach. */
export async function withDates(ctx: RunContext): Promise<RunContext> {
  if (ctx.dated) return ctx;
  const [meetings, paid] = await Promise.all([boardMeetings(buildTag(ctx)), payouts(buildTag(ctx))]);
  return { ...ctx, dated: { meetings: meetings?.ahead || [], asOf: meetings?.asOf || '', paid } };
}

const rupees = (v: string) => `₹${num(Number(v), Number.isInteger(Number(v)) ? 0 : 2)}`;

/** What a corporate action gives, in words, from NSE's short text: "INTERIM DIVIDEND - RS 6/- PER SHARE", "BONUS 1:1", "FV SPLT FRM RS 10 TO RE 1". */
export function termsOf(text: string): { kinds: EventKind[]; what: string; bonus?: [number, number]; split?: [number, number] } {
  const t = text.replace(/\s+/g, ' ').trim();
  const kinds: EventKind[] = [];
  const said: string[] = [];
  const add = (kind: EventKind, words: string) => {
    kinds.push(kind);
    said.push(words);
  };
  const payouts = [...t.matchAll(/\b(interim|final|special)?\s*dividend\s*-?\s*(?:rs?\.?|re\.?|inr|₹)\s*([\d.]*\d)/gi)];
  if (payouts.length) add('Dividend', payouts.map((p) => `${p[1] ? `${p[1].toLowerCase()} ` : ''}dividend of ${rupees(p[2])} a share`).join(' and '));
  else if (/\bdividend\b/i.test(t)) add('Dividend', 'dividend, amount not given in the notice');
  const b = /\bbonus\b[^\d]{0,12}(\d+)\s*:\s*(\d+)/i.exec(t);
  const bonus = b ? ([Number(b[1]), Number(b[2])] as [number, number]) : undefined;
  if (bonus) add('Bonus', `bonus ${bonus[0]}:${bonus[1]}, ${plural(bonus[0], 'free share')} for every ${bonus[1]} held`);
  else if (/\bbonus\b/i.test(t)) add('Bonus', 'bonus issue');
  const face = /\bfro?m\s*r[se]?\.?\s*([\d.]+)\b[^\d]*?\bto\s*r[se]?\.?\s*([\d.]+)/i.exec(t);
  const merged = /(\d+) shares?(?: of rs\.? ?[\d.]+)? became (\d+)/i.exec(t) || (/consolidation/i.test(t) && face ? ['', String(Number(face[2]) / Number(face[1])), '1'] : null);
  let split: [number, number] | undefined;
  if (merged) add('Stock split', `consolidation: every ${merged[1]} shares became ${merged[2]}`);
  else if (/spl(?:i)?t|sub-?\s?division/i.test(t)) {
    split = face && Number(face[2]) > 0 ? [Number(face[1]), Number(face[2])] : undefined;
    const into = split ? split[0] / split[1] : 0;
    add('Stock split', split ? `split: one ₹${split[0]} share becomes ${r2(into)} of ₹${split[1]}` : 'stock split');
  }
  if (/\bbuy\s?-?\s?back\b/i.test(t)) add('Buyback', 'buyback: the company offers to buy some of its shares back');
  const r = /\brights?\b[^\d]{0,12}(\d+)\s*:\s*(\d+)(?:.*?premium\s*(?:of\s*)?rs?\.?\s*([\d.]+))?/i.exec(t);
  if (r) add('Rights issue', `rights issue: ${plural(Number(r[1]), 'new share')} offered for every ${r[2]} held${r[3] ? `, at a premium of ${rupees(r[3])}` : ''}`);
  else if (/\brights?\b/i.test(t)) add('Rights issue', 'rights issue');
  if (/\bdemerger\b/i.test(t)) add('Demerger', 'demerger: part of the business becomes a separate company');
  if (/\b(?:annual|extra\s?ordinary) general meeting\b|\bagm\b|\begm\b/i.test(t)) add('AGM / EGM', 'shareholder meeting');
  if (!kinds.length) add('Other', t.toLowerCase());
  return { kinds, what: said.join('; '), bonus, split };
}

/** The first full date in a text: "13-Jan-2027", "18 Jan 2027", "January 18, 2027" or "19th January 2027". */
export function dateIn(text: string): string | null {
  const m = new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+(${MONTH})[\s,-]+(20\d\d)\b|\b(${MONTH})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d\d)\b`, 'i').exec(text);
  if (!m) return null;
  return formatIsoDate(Number(m[3] || m[6]), MONTHS.indexOf((m[2] || m[4]).slice(0, 3).toLowerCase()) + 1, Number(m[1] || m[5]));
}

const BOARD_KINDS: [EventKind, RegExp, string][] = [
  ['Results', /financial results?|\bresults? for the|unaudited|\baudited/i, 'results'],
  ['Dividend', /\bdividend/i, 'a dividend'],
  ['Bonus', /\bbonus\b/i, 'a bonus issue'],
  ['Stock split', /\bsplit\b|sub-?\s?division/i, 'a stock split'],
  ['Buyback', /buy\s?-?\s?back/i, 'a buyback'],
  ['Rights issue', /\brights issue\b/i, 'a rights issue'],
  ['Fund raising', /fund\s?raising|raising of funds|preferential|\bQIP\b|debentures/i, 'raising money'],
];

const boardEvent = (date: string, sym: string, name: string, text: string, link: string): MarketEvent => {
  const hits = BOARD_KINDS.filter(([, re]) => re.test(text));
  return { date, basis: 'board', kinds: hits.length ? hits.map(([k]) => k) : ['Board meeting'], sym, name, what: hits.length ? `board meets on ${listed(hits.map(([, , w]) => w), 4)}` : /other business/i.test(text) ? 'board meets on other business' : 'board meeting, purpose not given in the notice', link };
};

/** "DMart to declare December quarter earnings on January 9": the day a headline gives for one company's results, if it is still ahead. */
function reportedResults(s: Story): string | null {
  const m = new RegExp(String.raw`\b(?:to|will|set to) (?:declare|announce|report|consider|release|approve|post)\b[^.;|]*?\b(?:results?|earnings)\b[^.;|]*?\bon (?:(${MONTH}) (\d{1,2})|(\d{1,2})(?:st|nd|rd|th)? (${MONTH}))\b`, 'i').exec(s.title);
  if (!m || s.syms.length !== 1) return null;
  const from = istDay(s.at);
  const on = (year: number) => formatIsoDate(year, MONTHS.indexOf((m[1] || m[4]).slice(0, 3).toLowerCase()) + 1, Number(m[2] || m[3]));
  const date = on(Number(from.slice(0, 4))) < from ? on(Number(from.slice(0, 4)) + 1) : on(Number(from.slice(0, 4)));
  return date <= addDays(from, 60) ? date : null;
}

const NSE_PAGE = 'https://www.nseindia.com/companies-listing/corporate-filings-';

/** Dividends from a day on, and those announced: one event for each stock and day. */
function dividendEvents(ctx: RunContext, from: string): MarketEvent[] {
  const paid = ctx.dated?.paid;
  if (!paid) return [];
  const rows = [...Object.entries(paid.paid).flatMap(([sym, list]) => list.map(([date, kind, rs, today]) => ({ sym, date, kind, rs, today }))), ...paid.ahead.map(([date, sym, kind, rs]) => ({ sym, date, kind, rs, today: rs }))].filter((r) => r.date >= from);
  const names = new Map([...new Set(rows.map((r) => r.sym))].map((sym) => [sym, stockName(sym, ctx)]));
  const days = new Map<string, MarketEvent>();
  for (const { sym, date, kind, rs, today } of rows) {
    const what = `${kind ? `${kind} ` : ''}dividend of ${rupees(String(rs))} a share`;
    const known = days.get(`${sym}|${date}`);
    if (known) Object.assign(known, { what: `${known.what} and ${what}`, perShare: known.perShare! + today });
    else days.set(`${sym}|${date}`, { date, basis: 'ex', kinds: ['Dividend'], sym, name: names.get(sym)!, what, link: `${NSE_PAGE}actions`, perShare: today });
  }
  return [...days.values()];
}

/**
 * Every dated event in the data, oldest first: ex-dates, board meetings, trading holidays, IPO bidding dates, and results days that only
 * a headline gives. A company gives notice of a board meeting more than once: the meeting is listed once, with its purpose if any notice gives it.
 * `all`: with every dividend since December 2023, not only those of the last two weeks.
 */
export function marketEvents(ctx: RunContext, all = false): MarketEvent[] {
  const out: MarketEvent[] = [];
  const met = new Map<string, MarketEvent>();
  const board = (e: MarketEvent) => {
    const known = met.get(`${e.sym}|${e.date}`);
    if (!known) {
      out.push(e);
      met.set(`${e.sym}|${e.date}`, e);
    } else if (/purpose not given/.test(known.what)) Object.assign(known, { kinds: e.kinds, what: e.what });
  };
  for (const f of ctx.feeds.filings) {
    const named = /^(.*?)\s*\(([A-Z0-9&-]+)\)(?::\s*board meeting on (.*))?$/.exec(f.title);
    if (f.kind === 'Corporate Action') {
      const [, company, on] = /^(.*?)\s*-\s*Ex-Date:\s*(\S+)/i.exec(f.title) || [];
      const date = on && dateIn(on);
      if (!date) continue;
      const { kinds, what } = termsOf(/PURPOSE:([^|]*)/i.exec(f.summary)?.[1] || '');
      const sym = ctx.ontology.resolveExact(company)?.symbol || null;
      out.push({ date, basis: 'ex', kinds, sym, name: sym ? stockName(sym, ctx) : calmName(plainName(company)), what, link: f.link });
    } else if (f.kind === 'Board Meeting') {
      const sym = named?.[2] || ctx.ontology.resolveExact(f.title)?.symbol;
      const date = dateIn(named?.[3] || f.summary.split('Meeting Date:')[1] || '');
      if (sym && date) board(boardEvent(date, sym, stockName(sym, ctx), f.summary, f.link));
    }
  }
  for (const f of ctx.feeds.filings) {
    const named = /^(.*?)\s*\(([A-Z0-9&-]+)\)$/.exec(f.title);
    const date = f.kind === 'NSE Filing' && named && /^board meeting intimation/i.test(f.summary) ? dateIn(f.summary.split(/to be held on/i)[1] || '') : null;
    if (date) board(boardEvent(date, named![2], stockName(named![2], ctx), f.summary.split(/to be held on/i)[1], f.link));
  }
  for (const [date, sym, why] of ctx.dated?.meetings || []) board(boardEvent(date, sym, stockName(sym, ctx), why, `${NSE_PAGE}board-meetings`));
  const known = new Set(out.filter((e) => e.kinds.includes('Dividend') && e.basis === 'ex').map((e) => `${e.sym}|${e.date}`));
  out.push(...dividendEvents(ctx, all ? '' : addDays(feedDay(ctx), -14)).filter((e) => !known.has(`${e.sym}|${e.date}`)));
  for (const s of stories(ctx)) {
    const date = reportedResults(s);
    if (!date || out.some((e) => e.sym === s.syms[0] && e.kinds.includes('Results'))) continue;
    out.push({ date, basis: 'news', kinds: ['Results'], sym: s.syms[0], name: stockName(s.syms[0], ctx), what: `results (${s.source} reports the date)`, link: s.link });
  }
  for (const h of ctx.feeds.holidays || []) {
    const wd = weekday(h.date);
    if (wd > 0 && wd < 6) out.push({ date: h.date, basis: 'holiday', kinds: ['Market holiday'], sym: null, name: h.name, what: 'NSE and BSE closed for the day', link: '/holidays' });
  }
  for (const b of ctx.feeds.ipo?.books || []) {
    const from = dateIn(b.start) || b.start;
    const to = dateIn(b.end) || b.end;
    if (/^\d{4}-/.test(from)) out.push({ date: from, basis: 'ipo', kinds: ['IPO opens'], sym: b.symbol, name: plainName(b.name), what: 'bidding for the IPO opens', link: `/ipo ${b.symbol}` });
    if (/^\d{4}-/.test(to)) out.push({ date: to, basis: 'ipo', kinds: ['IPO closes'], sym: b.symbol, name: plainName(b.name), what: 'last day to bid for the IPO', link: `/ipo ${b.symbol}` });
  }
  return out.sort((a, b) => (a.date === b.date ? (a.name < b.name ? -1 : 1) : a.date < b.date ? -1 : 1));
}

/** The last trading day before an ex-date: a share must be owned by its close to get the dividend, bonus or split. */
export function holdBy(exDate: string, ctx: RunContext): string {
  const shut = new Set((ctx.feeds.holidays || []).map((h) => h.date));
  let d = addDays(exDate, -1);
  while (weekday(d) === 0 || weekday(d) === 6 || shut.has(d)) d = addDays(d, -1);
  return d;
}

// ─── Splits, bonuses and demergers of the past ──────────────────────────────

export interface PastAction {
  symbol: string;
  exDate: string;
  ratio: number;
  kind: 'split' | 'demerger';
  text: string;
}

/** The actions the price history was adjusted for, newest first. Null when the list cannot be loaded. */
export async function pastActions(ctx: RunContext): Promise<PastAction[] | null> {
  try {
    const d = await fetchCachedJson<{ applied: PastAction[] }>('./data/corporate_actions.json', ctx.feeds.builtAt || ctx.feeds.generatedAt || ctx.panel.asOf);
    return [...d.applied].sort((a, b) => b.exDate.localeCompare(a.exDate));
  } catch {
    return null;
  }
}

// ─── Company filings ────────────────────────────────────────────────────────

export type Act = 'Orders' | 'Deals' | 'Raising money' | 'Returning money' | 'Credit rating' | 'People' | 'Regulator or court' | 'Board and shareholders' | 'Business update' | 'Guarantees and loans' | 'Annual report' | 'Splits and bonuses' | 'Subject not given' | 'Routine';

export interface Filing {
  sym: string;
  name: string;
  /** NSE's own heading for the filing. */
  subject: string;
  /** What the filing says beyond its heading, when it says more. */
  detail: string;
  act: Act;
  date: string;
  /** When it reached NSE, as the feed gives it. Empty when the feed gives only a day. */
  time: string;
  link: string;
}

/** By NSE's heading, first match wins. Whole words: "rating" is also inside "operating". */
const ACTS: [Act, RegExp][] = [
  ['Routine', /^(?:trading window|copy of newspaper|certificate|loss of share|duplicate share|investor|analysts?|schedule of|compliance|statement of investor|esg)/i],
  ['Credit rating', /^credit rating/i],
  ['Orders', /\borders?\b.*\bcontracts?\b|\bcontracts?\b.*\borders?\b/i],
  ['Regulator or court', /\baction\(?s?\)?\b.*\b(?:taken|initiated)|orders? passed|\blitigation|\bdispute|\bpenalt|\bfraud|\bdefaults?\b|\binsolvency|\bshow cause|\bsearch and seizure|\bsuspension/i],
  ['Returning money', /\bbuy\s?-?back|\bdividend|\bbonus\b|\bsplit\b/i],
  ['Raising money', /\brights issue|\bpreferential|\bQIP\b|qualified institutions|raising of funds|fund\s?raising|\ballotment|issu(?:e|ance) of (?:securities|shares|debentures|warrants)/i],
  ['Deals', /\bacquisition|\bsale or disposal|\bmerger|\bamalgamation|\barrangement|\bjoint venture|\btakeover|\bopen offer|\bdivest|\bsubsidiary|\bagreements?\b/i],
  ['People', /\bmanagement\b|\bdirectors?\b|\bretirement|\bresignation|\bappointment|\bcessation|\bauditors?\b|\bpersonnel/i],
  ['Guarantees and loans', /\bguarantee|\bindemnity|\bsurety|\bloan/i],
  ['Annual report', /\bannual report/i],
  ['Board and shareholders', /\bboard meeting|\bshareholders?\b|\bgeneral meeting|\bpostal ballot/i],
];

/** What companies told NSE, in the feed's order. Meetings, ex-dates, results and insider rows are other kinds and are not here. */
export function companyFilings(ctx: RunContext): Filing[] {
  return ctx.feeds.filings.flatMap((f): Filing[] => {
    const by = f.kind === 'NSE Filing' ? filerOf(f, ctx) : null;
    if (!by) return [];
    const { sym, company } = by;
    const row = { sym, name: calmName(plainName(company)), date: istDay(newsTimeMs(f.pubDate)), time: /T\d\d:/.test(f.pubDate) ? f.pubDate : '', link: f.link };
    const { subject: given, body: text } = textParts(f, ctx);
    if (!given && !text) return [{ ...row, subject: NO_SUBJECT, detail: OPEN_IT, act: 'Subject not given' }];
    const at = text.toUpperCase();
    const ends = [` ${sym} :`, ` ${company.toUpperCase()}`].map((mark) => at.indexOf(mark)).filter((i) => i > 0);
    const subject = (given || (ends.length ? text.slice(0, Math.min(...ends)) : text))
      .trim()
      .replace(/-XBRL\b/, '')
      .replace(/\s+(?:has been observed\s+)?(?:in|of|by|for)$/i, '')
      .replace(/\s*\((?:sub-para|para)[^)]*\)\s*$/i, '')
      .trim();
    const more = /has informed the Exchange (?:regarding|about|that)\s+(?:an?\s+)?(.*)$/i.exec(text)?.[1]?.replace(/["“”]/g, '').trim() || '';
    const letters = (a: string) => a.toLowerCase().replace(/\([^)]*\)|[^a-z]/g, '');
    const repeats = letters(subject).includes(letters(more)) || letters(more) === letters(subject).replace('initiated', '');
    const detail = !more || repeats || /pursuant to SEBI|under Regulation 30|^Change in Directors|^Closure of Trading|^Action\(s\) taken/i.test(more) ? '' : more.replace(/^press release dated .*?, titled\s*/i, '');
    return [{ ...row, subject, detail, act: ACTS.find(([, re]) => re.test(subject))?.[0] || 'Business update' }];
  });
}

/** What a filing says, or what its heading means when it says nothing more. */
export const meaning = (f: Filing): string => f.detail || (/^trading window/i.test(f.subject) ? 'Company insiders may not trade its shares until results are out' : '');

/** A company files the same news as text and again as a data form. Counted once: the one that says more stays. */
export function withoutCopies(filings: Filing[]): Filing[] {
  const kept = new Map<string, Filing>();
  for (const f of filings) {
    const key = f.subject === NO_SUBJECT ? f.link : `${f.sym}|${f.act}|${f.act === 'People' ? f.subject.slice(0, 6) : f.subject.toLowerCase().replace(/[^a-z]/g, '').slice(0, 7)}|${f.date}`;
    const had = kept.get(key);
    if (!had || f.detail.length > had.detail.length) kept.set(key, f);
  }
  return [...kept.values()];
}

// ─── News ───────────────────────────────────────────────────────────────────

export type NewsKind = 'Orders won' | 'Sales and output' | 'Results' | 'Deals and stakes' | 'Raising money' | 'Dividends and splits' | 'Regulator or court' | 'Plants and business';

export interface Story {
  title: string;
  link: string;
  source: string;
  summary: string;
  at: number;
  syms: string[];
  /** Companies named in the summary and not in the headline. */
  also: string[];
  /** What the company did, for a story that names one. Null for price talk, tips and the wider economy. */
  kind: NewsKind | null;
  /** 1 or −1 by the first rising or falling word of the headline, 0 when it has none. `word` is that word. */
  tone: 1 | 0 | -1;
  word: string;
  /** The first rupee amount in the headline, in crore. */
  crore: number | null;
}

const RISING = /^(?:rise|rises|rising|rose|up|doubles|skyrockets|jump|jumps|jumped|surge|surges|surged|surging|soar|soars|rally|rallies|gain|gains|climb|climbs|grow|grows|growth|expand|expands|beat|beats|record|rebound|rebounds|rebounded|recover|recovers|bag|bags|bagging|win|wins|secure|secures|securing|upgrade|upgraded|upgrades|highest-ever)$/;
const FALLING = /^(?:fall|falls|falling|fell|down|drop|drops|dropped|slip|slips|slipped|slide|slides|decline|declines|crash|crashes|crashed|plunge|plunges|tumble|tumbles|sink|sinks|slump|slumps|loss|losses|weak|lacklustre|cut|cuts|penalty|fine|fined|raid|arrested|bribery|fraud|probe|default|defaults|downgrade|downgrades|shut|shuts|demands|lower|bearish)$/;

/** The first rising or falling word. "Up" and "down" count only before a figure or a place ("up 19%", "down in Delhi"), not in "steps up". */
function toneWord(title: string): { tone: 1 | 0 | -1; word: string } {
  const text = title.toLowerCase().replace(/\berases? (?:\w+ )?loss(?:es)?\b/g, 'recovers').replace(/\brecord dates?\b/g, '');
  for (const m of text.matchAll(/[a-z]+(?:-[a-z]+)?/g)) {
    const word = m[0];
    if (/^(?:up|down)$/.test(word) && !/^(?:\s+(?:[₹\d]|in\b|from\b|on\b|by\b)|,|$)/.test(text.slice(m.index + word.length))) continue;
    if (RISING.test(word)) return { tone: 1, word };
    if (FALLING.test(word)) return { tone: -1, word };
  }
  return { tone: 0, word: '' };
}

const NEWS_KINDS: [NewsKind, RegExp][] = [
  ['Regulator or court', /\bGST demands?\b|\btax demands?\b|\bpenalty|\bfined?\b|\bCBI\b|\bED raid|\braids?\b|\barrest|\bcourt\b|\bsettles?\b|\bprobe\b|\bbribery\b|\bshow[- ]cause\b/i],
  ['Orders won', /\borders?\b|\bcontracts?\b|\bsecur\w+\b.*\bproject\b/i],
  ['Dividends and splits', /\bdividends?\b|\bbonus\b|\bstock split\b|\bsplit\b|\bbuy\s?back\b|\brecord dates?\b/i],
  ['Plants and business', /\bplants?\b|\bcapacity\b|\boutlets?\b|\blaunch(?:es)?\b|\bforce majeure\b/i],
  ['Deals and stakes', /\bstakes?\b|\bacqui\w+|\bmerge[rs]?\b|\btakeover\b|\bjoint venture\b|\bJV\b|\bpact\b|\bMoU\b|\btie-?up\b|\bblock deals?\b|\boffloads?\b|\bdemerge\w*|\bboard control\b/i],
  ['Raising money', /\bcrore IPO\b|(?<!\bissues )\brais(?:e|es|ing) (?:₹|rs\b|\$|funds?\b|capital\b)|\bQIP\b|\brights issue\b|\bpreliminary papers\b/i],
  ['Results', /\bQ[1-4] results?\b|\bquarterly results?\b|\bnet profit\b|\bnet loss\b/i],
  ['Sales and output', /\bsales\b|\bproduction\b|\boutput\b|\bcargo\b|\bdispatches\b|\bdeposits\b|\badvances\b|\btotal business\b|\bglobal business\b|\brevenue\b|\bbusiness update\b/i],
];
/** A broker giving its view, or a round-up of market gainers: no company did anything. */
const PRICE_TALK = /\b(?:target prices?|price target|best \w+ stock|stocks? to buy|sees? \d+% returns|top gainers|winning streak|gainers and losers)\b/i;
const BROKER_VIEW = /^\s+(?:sees|says|buy|buys|initiates|maintains|upgrades|downgrades|sets|raises target)\b/i;

/** The listed companies a headline names. One ordinary word is not enough for a little-known company ("Vaishno Devi", "Tushar Pradhan"). */
function companiesIn(title: string, ctx: RunContext): string[] {
  const { stocks } = stocksInSentence(title, ctx.ontology);
  const sure = stocks.filter((s) => {
    const after = title.slice(s.end);
    if (stocks.length > 1 && BROKER_VIEW.test(after)) return false;
    return ctx.panel.stocks[s.sym] || /\s/.test(s.typed.trim()) || s.typed === s.sym || /^\s+(?:shares?(?!\s+(?:an?|the|his|her|their|new|first)\b)|stock|ltd|limited|ipo|q[1-4])\b/i.test(after);
  });
  const exchange = /\bBSE\b(?!\s+(?:sensex|smallcap|midcap|\d))/.test(title) ? ['BSE'] : [];
  return [...new Set([...sure.map((s) => s.sym), ...exchange])];
}

const read = new WeakMap<LiveFeedsData['news'], { names: number; stories: Story[] }>();

/** The news feed, newest first, with what each headline says. Kept until the feed or the list of names changes. */
export function stories(ctx: RunContext): Story[] {
  const names = ctx.ontology.all().length;
  const had = read.get(ctx.feeds.news);
  if (had && had.names === names) return had.stories;
  const list = ctx.feeds.news
    .map((n): Story => {
      const syms = companiesIn(n.title, ctx);
      // "Swiggy crashes after rival Zepto raises Rs 444 crore": what the rival did is not what this company did.
      const own = n.title.split(/\b(?:after|as) rival\b/i)[0];
      const kind = PRICE_TALK.test(n.title) ? null : NEWS_KINDS.find(([k, re]) => re.test(own) && (syms.length > 0 || k === 'Raising money'))?.[0] || null;
      const sum = /(?:₹|\bRs\.?)\s?([\d,]+(?:\.\d+)?)[\s-]?(lakh crore|crore|cr\b|lakh\b)/i.exec(n.title);
      const unit = sum ? { 'lakh crore': 1e5, crore: 1, cr: 1, lakh: 0.01 }[sum[2].toLowerCase()] || 1 : 1;
      return { title: n.title, link: n.link, source: n.source, summary: n.summary || '', at: newsTimeMs(n.pubDate), syms, also: companiesIn(n.summary || '', ctx).filter((s) => !syms.includes(s)), kind, ...toneWord(n.title), crore: sum ? Number(sum[1].replace(/,/g, '')) * unit : null };
    })
    .sort((a, b) => (Number.isFinite(b.at) ? b.at : 0) - (Number.isFinite(a.at) ? a.at : 0));
  read.set(ctx.feeds.news, { names, stories: list });
  return list;
}

/** The parts of a news site about films, sport, other countries and the like. */
const ELSEWHERE = /^https?:\/\/[^/]+\/(?:entertainment|sports?|cricket|lifestyle|trending|offbeat|viral|world|india|politics|education|technology|health|travel|videos)\//i;
const MARKET_WORD = /\b(?:nifty|sensex|stock markets?|d-street|dalal street|oil|crude|brent|gold|rupee|rbi|sebi|fiis?|fpis?|tariffs?)\b/i;
/** Whether a story belongs under the state of the market. One from another part of the site does when its headline names a listed company, an index, oil, gold, the rupee or the RBI. */
export const onMarkets = (title: string, link: string, ctx: RunContext): boolean => !ELSEWHERE.test(link) || MARKET_WORD.test(title) || companiesIn(title, ctx).length > 0;

// ─── Words every card here uses ─────────────────────────────────────────────

/** The newest day among these, for "the feed covers 1 Jan 2027". */
export function dayRange(days: string[]): { from: string; to: string; said: string } {
  const sorted = days.filter((d) => /^\d{4}-/.test(d)).sort();
  const from = sorted[0] || '';
  const to = sorted[sorted.length - 1] || '';
  return { from, to, said: !to ? '' : from === to ? niceDate(to) : `${niceDate(from)} to ${niceDate(to)}` };
}

/** "Adani" alone could be any of the group's companies, so such a name is given in full. */
export function stockName(sym: string, ctx: RunContext): string {
  const said = nameOf(sym, ctx);
  const full = ctx.panel.names[sym] || '';
  const family = !/\s/.test(said) && full.startsWith(`${said} `) && Object.values(ctx.panel.names).some((n) => n !== full && n.startsWith(`${said} `));
  return sentence(calmName(family ? plainName(full) : said));
}

/** A card whose subject is in no file here. The first sentence says so; the rest points to what does exist. */
export function notHeld(o: { kicker: string; headline: string; why: string; instead: CardBlock[]; pills: string[]; sources: string[]; date?: string }): CardPayload {
  return {
    card: { kicker: o.kicker, accent: 'saffron', headline: o.headline, sub: o.why, tone: 'warn', blocks: o.instead },
    summary: `${o.headline}. ${o.why}`,
    sources: o.sources,
    pills: o.pills,
    ...(o.date ? { _dataDate: o.date } : {}),
  };
}

// ─── What a card is given ───────────────────────────────────────────────────

export interface Question {
  id: string;
  arg: string;
  ctx: RunContext;
  nowMs: number;
  /** Today in India. It can be a weekend or a holiday, later than the last close. */
  today: string;
}
export type Cards = Record<string, (q: Question) => CardPayload | null | Promise<CardPayload | null>>;

/** "Tue 12 Jan" */
export const dayLabel = (iso: string) => new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(utc(iso)).replace(/,/g, '');
/** The day of the newest filing in the feed. */
export const feedDay = (ctx: RunContext) => dayRange(ctx.feeds.filings.map((f) => istDay(newsTimeMs(f.pubDate)))).to || ctx.panel.asOf;
