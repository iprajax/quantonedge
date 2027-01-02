/** A company's filed results as the cards read them: names of quarters, the lines from sales to profit, changes, and its price against its profit. */
import { dataFile, factsOf, quartersOf, stockFacts, type Quarter } from '../../core/dataFiles';
import type { CardPayload } from '../../types';
import { inr, num, pct } from '../format';
import { buildTag, count, crore, isFund, niceDate, note, plural, quoteOf, seriesOf, type DataCtx } from '../kit';
import type { RunContext } from '../terminalEngine';
import { priceOf, worksFor } from './companyBase';

export const RESULTS_SOURCE = 'Company results filed with NSE';
export const FACTS_SOURCE = 'NSE daily P/E and share count lists';

/** Money in crore with its sign in front. */
export const cr = (v: number | null | undefined) => (v == null ? '—' : v === 0 ? '₹0' : `${v < 0 ? '−' : ''}${crore(Math.abs(v))}`);
/** "+₹120 Cr", for a change. */
export const crMove = (v: number) => `${v > 0 ? '+' : ''}${cr(v)}`;

export const rupees = (v: number | null, digits = 1) => (v == null ? '—' : `${v < 0 ? '−' : ''}₹${num(Math.abs(v), v && Math.abs(v) < 0.05 ? 2 : digits)}`);

// ─── Quarters ───────────────────────────────────────────────────────────────

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** Months counted from year 0, so that quarters can be added and taken away. */
const monthsTo = (end: number) => Math.floor(end / 100) * 12 + (end % 100) - 1;
const endAt = (months: number) => Math.floor(months / 12) * 100 + (months % 12) + 1;
/** The last month of the quarter that ended this many months earlier. */
export const earlier = (end: number, months: number) => endAt(monthsTo(end) - months);

/** "Q2 FY27", or "H1 FY27" for a company that reports twice a year. */
export function quarterName(end: number, months = 3): string {
  const month = end % 100;
  const inYear = (month + 8) % 12;
  return `${months === 6 ? `H${inYear < 6 ? 1 : 2}` : `Q${Math.floor(inYear / 3) + 1}`} FY${String((Math.floor(end / 100) + (month > 3 ? 1 : 0)) % 100).padStart(2, '0')}`;
}
/** "July to September 2026" */
export function quarterMonths(end: number, months = 3): string {
  const first = monthsTo(end) - months + 1;
  const [from, to] = [Math.floor(first / 12), Math.floor(end / 100)];
  return `${MONTH_NAMES[((first % 12) + 12) % 12]}${from === to ? '' : ` ${from}`} to ${MONTH_NAMES[(end % 100) - 1]} ${to}`;
}
export const nameOfQuarter = (q: Quarter) => quarterName(q.end, q.months);
export const dayOf = (compact: number) => `${String(compact).slice(0, 4)}-${String(compact).slice(4, 6)}-${String(compact).slice(6)}`;
export const filedOn = (q: Quarter) => niceDate(dayOf(q.filed));
/** "quarter" or "half-year" */
export const spanWord = (q: Quarter) => (q.months === 6 ? 'half-year' : 'quarter');

// ─── A company's results ────────────────────────────────────────────────────

export interface Results {
  sym: string;
  /** Every quarter with amounts, oldest first, of whatever basis. */
  all: Quarter[];
  /** Those that can be set against the newest: the same basis, length and form. */
  run: Quarter[];
  last: Quarter;
  /** Newer quarters whose amounts were left out because they contradict themselves. */
  unread: Quarter[];
}

/** Null when the site holds no results of the company, undefined when the file cannot be loaded. */
export async function resultsOf(sym: string, ctx: DataCtx): Promise<Results | null | undefined> {
  const rows = await quartersOf(sym, buildTag(ctx));
  if (!rows) return undefined;
  const all = rows.filter((q) => q.revenue != null && q.profit != null);
  if (!all.length) return null;
  const last = all[all.length - 1];
  return { sym, all, last, run: all.filter((q) => q.basis === last.basis && q.months === last.months && q.kind === last.kind), unread: rows.filter((q) => q.end > last.end) };
}

export const at = (r: Results, end: number) => r.run.find((q) => q.end === end);
export const quarterBefore = (r: Results, q = r.last) => at(r, earlier(q.end, q.months));
export const yearBefore = (r: Results, q = r.last) => at(r, earlier(q.end, 12));
/** The figure of a quarter, in ₹ crore unless the field is a share or a percentage. */
export const figure = (q: Quarter, field: string) => q[field] as number | null;

export const withSubsidiaries = (q: Quarter) => (q.basis === 1 ? 'with the companies it owns' : 'of the company alone');
export const profitOf = (q: Quarter) => figure(q, 'profit')!;
export const salesOf = (q: Quarter) => figure(q, 'revenue')!;
/** What the cards call the first line: a bank sells no goods. */
export const salesWord = (q: Quarter) => ['', 'Sales', 'Revenue', 'Interest earned', 'Net premium', 'Net premium', 'Insurance revenue'][q.kind];
export const isInsurer = (q: Quarter) => q.kind > 3;
/** Sales and other income together. An insurer's form gives its premium only. */
export const incomeOf = (q: Quarter) => figure(q, 'revenue')! + (figure(q, 'otherIncome') ?? 0);
/** Of each ₹100 that came in, in rupees. Null when nothing came in. */
export const perHundred = (v: number | null, q: Quarter) => (v == null || incomeOf(q) <= 0 ? null : (v / incomeOf(q)) * 100);

export interface Line { key: string; label: string; effect: number }
/** The lines between sales and profit, each with what it adds to profit (costs are negative). They add up to the profit. */
export function linesOf(q: Quarter): Line[] {
  const add = (key: string, label: string, sign = 1): Line[] => { const v = figure(q, key); return v ? [{ key, label, effect: sign * v }] : []; };
  const after = [...add('tax', 'Tax', -1), ...add('afterTax', 'Associates and other items after tax')];
  const first = { key: 'revenue', label: salesWord(q), effect: figure(q, 'revenue')! };
  if (isInsurer(q)) return [first, { key: 'rest', label: 'Claims, costs and other income', effect: figure(q, 'pbt')! - figure(q, 'revenue')! }, ...after];
  const interest = add('finance', q.kind === 3 ? 'Interest paid' : 'Interest', -1);
  return [
    first,
    ...(q.kind === 3 ? interest : []),
    ...add('otherIncome', 'Other income'),
    ...add('materials', 'Materials and goods', -1),
    ...add('employees', 'Staff', -1),
    ...add('otherExpenses', 'Other costs', -1),
    ...add('depreciation', 'Depreciation', -1),
    ...(q.kind === 3 ? [] : interest),
    ...add('provisions', 'Set aside for bad loans', -1),
    ...add('exceptional', 'One-off items'),
    ...after,
  ];
}

/** Profit from the business before interest, depreciation and other income; for a lender, before money set aside for bad loans. Null for insurers. */
export function operatingOf(q: Quarter): number | null {
  const less = (...fields: string[]) => fields.reduce((left, f) => left - (figure(q, f) ?? 0), 0);
  if (isInsurer(q)) return null;
  if (q.kind === 1) return figure(q, 'revenue')! + less('materials', 'employees', 'otherExpenses');
  return incomeOf(q) + less('finance', 'materials', 'employees', 'depreciation', 'otherExpenses');
}

/** The profit that belongs to this company's own shareholders. Null when the filing does not give it and part of the group is owned by others. */
export function ownersOf(q: Quarter, r: Results): number | null {
  if (figure(q, 'ownersProfit') != null) return figure(q, 'ownersProfit');
  if (q.left?.includes('o')) return null;
  const sheet = [...r.run].reverse().find((x) => x.assets != null);
  return q.basis === 0 || (q.kind < 3 && sheet && !sheet.minority) ? figure(q, 'profit') : null;
}

export interface FullYear { rows: Quarter[]; from: string; revenue: number; profit: number; owners: number | null }
/** The last twelve months, where every quarter of them is held. */
export function lastYearOf(r: Results): FullYear | null {
  const rows = Array.from({ length: 12 / r.last.months }, (_, i) => at(r, earlier(r.last.end, i * r.last.months))).reverse();
  if (rows.some((q) => !q)) return null;
  const four = rows as Quarter[];
  const sum = (of: (q: Quarter) => number | null) => four.reduce<number | null>((t, q) => { const v = of(q); return t == null || v == null ? null : t + v; }, 0);
  return { rows: four, from: quarterMonths(r.last.end, 12), revenue: sum((q) => figure(q, 'revenue'))!, profit: sum((q) => figure(q, 'profit'))!, owners: sum((q) => ownersOf(q, r)) };
}

// ─── Changes ────────────────────────────────────────────────────────────────

/** Change in %. Null when there is nothing to measure it from: no older figure, or one of zero or below. */
export const growth = (now: number | null | undefined, then: number | null | undefined) => (now == null || then == null || then <= 0 ? null : (now / then - 1) * 100);
/** The change for a table: in %, or in words where a loss makes a percentage meaningless. */
export function versus(now: number | null | undefined, then: number | null | undefined): string {
  if (now == null || then == null) return '—';
  if (now === then) return 'same';
  if (then > 0) return now < 0 ? 'to a loss' : now / then >= 10 ? `${num(now / then, 0)} times` : pct((now / then - 1) * 100);
  if (now >= 0) return then < 0 ? 'from a loss' : 'from zero';
  return now > then ? 'smaller loss' : 'larger loss';
}
export const toneOfChange = (now: number | null | undefined, then: number | null | undefined) => (now == null || then == null || now === then ? '' : now > then ? 'up' : 'down');
/** "4.7% more than", "a smaller loss than" and the like, to go before "the quarter before". */
export function against(now: number, then: number): string {
  if (then > 0 && now >= 0) { const g = growth(now, then)!; return now / then >= 10 ? `${num(now / then, 0)} times` : Math.abs(g) < 0.05 ? 'about the same as' : `${num(Math.abs(g), 1)}% ${g > 0 ? 'more' : 'less'} than`; }
  if (then > 0) return `after a profit of ${cr(then)}`;
  return now >= 0 ? `after ${then < 0 ? `a loss of ${cr(-then)}` : 'nothing'}` : `a ${now > then ? 'smaller' : 'larger'} loss than`;
}
/** "earned ₹120 Cr" or "lost ₹12 Cr" */
export const earned = (v: number) => (v === 0 ? 'made no profit and no loss' : `${v < 0 ? 'lost' : 'earned'} ${cr(Math.abs(v))}`);
/** "4.7% more than the quarter before" */
export function againstBefore(now: number, then: number, when: string): string {
  const words = against(now, then);
  return words.startsWith('after') ? `${words} ${/^Q|^H/.test(when) ? `in ${when}` : when}` : `${words} ${when}`;
}

// ─── The price against the profit ───────────────────────────────────────────

export interface Valued {
  close: number;
  date: string;
  /** Shares in issue from NSE's list and its date, and the market value in ₹ crore. */
  shares: number | null;
  sharesOn?: string;
  worth: number | null;
  /** NSE's own P/E and the day it is for. */
  pe: number | null;
  peAdjusted: number | null;
  peOn?: string;
}
/** Market value (shares × last close) and NSE's P/E. Null without a price; a figure NSE gives none of is null. */
export async function valueOf(sym: string, ctx: RunContext): Promise<Valued | null> {
  const p = priceOf(sym, ctx);
  const file = p && !isFund(sym, ctx) ? await stockFacts(buildTag(ctx)) : null;
  if (!p) return null;
  const f = file && factsOf(sym, file);
  return { close: p.last, date: p.date, shares: f?.shares ?? null, sharesOn: file?.dates.shares, worth: f?.shares ? (f.shares * p.last) / 1e7 : null, pe: f?.pe ?? null, peAdjusted: f?.peAdjusted ?? null, peOn: file?.dates.pe };
}
/** Every NSE company's market value in ₹ crore, largest first. */
export async function marketValues(ctx: RunContext): Promise<{ sym: string; worth: number }[]> {
  const file = await stockFacts(buildTag(ctx));
  const list = file && ctx.universe?.list.flatMap((u) => { const shares = factsOf(u.sym, file).shares; return shares && u.close > 0 && u.ex !== 'BSE' && !isFund(u.sym, ctx) ? [{ sym: u.sym, worth: (shares * u.close) / 1e7 }] : []; });
  return (list || []).sort((a, b) => b.worth - a.worth);
}
/** "on 1 Jan 2027", or that NSE's list has no date yet. */
export const onDay = (day?: string) => (day ? `on ${niceDate(day)}` : 'on a day that is not known');

export interface Earnings {
  /** Rupees a share over the last twelve months, on today's number of shares. */
  eps: number;
  from: 'results' | 'nse';
  /** The sum behind it, for a sentence. */
  text: string;
}
export interface EarningsFound {
  found: Earnings | null;
  /** Why there is none. */
  why: string;
  /** What to know before trusting a year of profit: a fresh loss, or one-off items in it. */
  care: string;
  /** Earnings per share behind NSE's P/E. */
  byNse: number | null;
  year: FullYear | null;
}
/** Earnings per share of the last twelve months: from four filed quarters where they are held, else what NSE's P/E says. */
export async function earningsOf(sym: string, ctx: RunContext, v: Valued): Promise<EarningsFound> {
  const results = await resultsOf(sym, ctx);
  const year = results ? lastYearOf(results) : null;
  const lost = results && profitOf(results.last) < 0 ? `It lost ${cr(-profitOf(results.last))} in ${nameOfQuarter(results.last)}` : '';
  const oneOff = results?.run.filter((q) => q.end > earlier(results.last.end, 12) && Math.abs(figure(q, 'exceptional') ?? 0) > Math.abs(profitOf(q)) / 5).pop();
  const care = [
    lost && !year ? `${lost}, so the yearly profit behind this figure was made in earlier quarters, which are not held.` : '',
    oneOff ? `A one-off ${figure(oneOff, 'exceptional')! > 0 ? 'gain' : 'cost'} of ${cr(Math.abs(figure(oneOff, 'exceptional')!))} is in its profit for ${nameOfQuarter(oneOff)}, so a usual year can look different.` : '',
  ].filter(Boolean).join(' ');
  const s = seriesOf(ctx.panel, sym);
  const q = quoteOf(sym, ctx);
  const close = (v.peOn && s ? s.close[s.dates.indexOf(v.peOn)] : undefined) ?? (v.peOn && q?.date === v.peOn ? q.close : undefined);
  const byNse = v.pe && v.pe > 0 && close ? close / v.pe : null;
  const rest = { care, byNse, year };
  if (year?.owners != null && v.shares) {
    const eps = (year.owners * 1e7) / v.shares;
    if (eps > 0) return { ...rest, why: '', found: { eps, from: 'results', text: `${inr(eps)} a share (the ${cr(year.owners)} it earned for its shareholders from ${year.from} ÷ ${shareCount(v.shares)} shares)` } };
    return { ...rest, found: null, why: `It lost ${cr(-year.owners)} from ${year.from}` };
  }
  if (byNse) return { ...rest, why: '', found: { eps: byNse, from: 'nse', text: `${inr(byNse)} a share (the close of ${inr(close)} ÷ NSE’s P/E of ${num(v.pe)} ${onDay(v.peOn)})` } };
  return { ...rest, found: null, why: q?.exchange === 'BSE' ? 'It trades on the BSE only, and P/E here comes from NSE’s list' : lost || 'NSE’s list has no P/E for it' };
}

/** "923 crore" or "4.5 lakh", so a share count can be read. */
export const shareCount = (n: number) => (n >= 1e7 ? `${n >= 1e9 ? count(n / 1e7) : num(n / 1e7).replace(/\.?0+$/, '')} crore` : `${num(n / 1e5, 1).replace(/\.0$/, '')} lakh`);

// ─── Cards without results ──────────────────────────────────────────────────

const LEFT: Record<string, string> = { u: 'its amounts are filed in the wrong unit', m: 'its filing does not say clearly whether the amounts cover three or six months' };
/** Why a newer quarter is not used. Empty when there is none. */
export const unreadNote = (r: Results) => r.unread.map((q) => `${nameOfQuarter(q)} is filed but not used here: ${[...(q.left || '')].map((c) => LEFT[c]).find(Boolean) || 'its amounts do not add up'}.`).join(' ');

/** For a company with no results here: says so, with how many companies there are, and what does work. */
export async function noResults(sym: string, what: string, loaded: boolean, ctx: RunContext): Promise<CardPayload> {
  if (!loaded) return { error: `The results of ${sym} could not be loaded.`, fix: 'Check the connection and try again.' };
  const list = await dataFile<{ companies: number; asOf: string }>('company/index.json', buildTag(ctx));
  const q = quoteOf(sym, ctx);
  const onBse = q?.exchange === 'BSE';
  const headline = `No results of ${sym} are on the website`;
  const why = onBse ? `${sym} trades on the BSE only, and results here come from what companies file with NSE` : `${list ? `The website has the results of ${plural(list.companies, 'company', 'companies')}, read from their filings with NSE, and none of ${sym}` : `No filing of ${sym} with NSE has been read`}`;
  const v = await valueOf(sym, ctx);
  return {
    card: {
      kicker: `${what} · ${sym}`,
      accent: 'saffron',
      headline,
      sub: why,
      tone: 'warn',
      blocks: [
        ...(v ? [{ type: 'stats' as const, items: [{ label: `Close, ${niceDate(v.date)}`, value: inr(v.close) }, ...(v.worth ? [{ label: 'Market value', value: cr(v.worth) }] : []), ...(v.pe ? [{ label: `P/E by NSE, ${v.peOn ? niceDate(v.peOn) : 'no date'}`, value: num(v.pe) }] : [])] }] : []),
        { type: 'rows', title: 'What does work', rows: worksFor(sym, ctx) },
        note('Nothing is estimated in place of results that are missing.'),
      ],
    },
    summary: `${headline}. ${why}.`,
    sources: [RESULTS_SOURCE],
    symbols: [sym],
    pills: worksFor(sym, ctx).slice(0, 4).map((r) => r.action!),
    _dataDate: ctx.panel.asOf,
  };
}
