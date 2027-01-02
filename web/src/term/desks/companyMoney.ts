/** What a company is worth, earns and pays, in one line each, for cards that are about more than its accounts. */
import { factsOf, payouts, stockFacts } from '../../core/dataFiles';
import type { CardBlock, TableRow } from '../../types';
import { inr, level, num } from '../format';
import { buildTag, isFund, listed, niceDate, quoteOf, type DataCtx } from '../kit';
import { median } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { PAYOUT_SOURCE, yieldOn } from './companyPayouts';
import {
  againstBefore, cr, earned, FACTS_SOURCE, incomeOf, marketValues, nameOfQuarter, onDay, perHundred, profitOf, quarterBefore, resultsOf, RESULTS_SOURCE, rupees, spanWord,
  toneOfChange, valueOf, versus, yearBefore, type Results, type Valued,
} from './companyResults';

export const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

export interface Money {
  sym: string;
  v: Valued | null;
  r: Results | null;
  /** Dividends with an ex-date in the twelve months to the close. Null when no list covers the stock. */
  paid: { total12: number; yield12: number } | null;
}
/** Nothing for a fund or an index, which have no accounts, and no dividends for a stock that only trades on the BSE: the list is NSE's. */
export async function moneyOf(sym: string, ctx: RunContext): Promise<Money> {
  if (ctx.panel.indices[sym] || isFund(sym, ctx)) return { sym, v: null, r: null, paid: null };
  const [v, r, file] = await Promise.all([valueOf(sym, ctx), resultsOf(sym, ctx), payouts(buildTag(ctx))]);
  return { sym, v, r: r ?? null, paid: file && v && quoteOf(sym, ctx)?.exchange !== 'BSE' ? yieldOn(file.paid[sym], v.close, v.date) : null };
}
export const MONEY_SOURCES = [RESULTS_SOURCE, FACTS_SOURCE, PAYOUT_SOURCE];
export const hasMoney = (m: Money) => Boolean(m.v?.worth || m.v?.pe || m.r || m.paid?.total12);

export interface MoneyLine { label: string; short: string; value: string; sub: string; tone: string }
/** Market value, P/E, latest profit and dividends. Each that is missing says so. Empty for a stock none of them covers. */
export async function moneyLines(m: Money, ctx: RunContext): Promise<MoneyLine[]> {
  if (!hasMoney(m)) return [];
  const { v, r, paid } = m;
  const all = v?.worth ? await marketValues(ctx) : [];
  const rank = all.findIndex((x) => x.sym === m.sym) + 1;
  const before = r && quarterBefore(r);
  return [
    { label: 'Market value', short: 'Market value', value: cr(v?.worth), sub: v?.worth ? `${rank ? `number ${rank.toLocaleString('en-IN')} of ${all.length.toLocaleString('en-IN')} NSE companies` : 'shares × last close'}` : 'its number of shares is not on NSE’s list', tone: '' },
    { label: `P/E by NSE${v?.peOn ? `, ${niceDate(v.peOn)}` : ''}`, short: 'P/E', value: v?.pe ? num(v.pe) : 'None', sub: v?.pe ? 'price ÷ a year’s earnings a share' : 'NSE’s list has none for it', tone: '' },
    r
      ? { label: `Net profit, ${nameOfQuarter(r.last)}`, short: `Profit ${nameOfQuarter(r.last)}`, value: cr(profitOf(r.last)), sub: before ? againstBefore(profitOf(r.last), profitOf(before), `the ${spanWord(r.last)} before`) : `the ${spanWord(r.last)} before is not held`, tone: before ? toneOfChange(profitOf(r.last), profitOf(before)) : '' }
      : { label: 'Net profit', short: 'Profit', value: '—', sub: 'no results of it are held', tone: '' },
    ...(paid ? [{ label: 'Dividends, 12 months', short: 'Dividends', value: paid.total12 ? `${inr(paid.total12)} a share` : 'None', sub: paid.total12 ? `${level(paid.yield12, 2)} of the price` : 'no ex-date in the last 12 months', tone: '' }] : []),
  ];
}

/** The same four figures under a card that is about the price, set apart from what it scores. */
export async function moneyBlocks(m: Money, title: string, ctx: RunContext): Promise<CardBlock[]> {
  const lines = await moneyLines(m, ctx);
  return lines.length ? [{ type: 'section', title }, { type: 'kpis', items: lines.map(({ label, value, sub }) => ({ label, value, sub })) }] : [];
}
/** "worth ₹9,87,604 Cr, P/E 11.9, earned ₹19,961 Cr in Q2 FY27", for a summary. Empty when nothing is held. */
export function moneyWords({ v, r, paid }: Money): string {
  const words = [v?.worth && `worth ${cr(v.worth)}`, v?.pe && `P/E ${num(v.pe)}`, r && `${earned(profitOf(r.last))} in ${nameOfQuarter(r.last)}`, paid?.total12 && `paid ${level(paid.yield12, 2)} of its price in dividends over 12 months`].filter((x): x is string => Boolean(x));
  return words.length ? listed(words) : '';
}

const shareOfIncome = (m: Money) => (m.r ? perHundred(profitOf(m.r.last), m.r.last) : null);
const dividends = (m: Money) => (!m.paid ? '—' : m.paid.total12 ? level(m.paid.yield12, 2) : 'None');

/** Two to four stocks on size, price and results, one column each. Nothing is marked better: a dearer share can earn its price. */
export function moneyTable(sides: Money[], ctx: RunContext): CardBlock[] {
  if (!sides.some(hasMoney)) return [];
  const quarters = [...new Set(sides.flatMap((m) => (m.r ? [nameOfQuarter(m.r.last)] : [])))];
  const index = (m: Money) => ctx.panel.indices[m.sym];
  const name = (m: Money) => (m.r && quarters.length > 1 ? ` (${nameOfQuarter(m.r.last)})` : '');
  const change = (m: Money, older?: (r: Results) => Results['last'] | undefined) => { const q = m.r && older!(m.r); return q ? versus(profitOf(m.r!.last), profitOf(q)) : '—'; };
  const rows: [string, (m: Money) => string][] = [
    ['Market value', (m) => cr(m.v?.worth)],
    ['P/E by NSE', (m) => (index(m)?.pe ? num(index(m).pe) : m.v ? (m.v.pe ? num(m.v.pe) : 'None') : '—')],
    ['Dividends of 12 months ÷ price', (m) => (index(m)?.dy ? level(index(m).dy, 2) : dividends(m))],
    [`What came in${quarters.length === 1 ? `, ${quarters[0]}` : ''}`, (m) => (m.r ? `${cr(incomeOf(m.r.last))}${name(m)}` : '—')],
    [`Net profit${quarters.length === 1 ? `, ${quarters[0]}` : ''}`, (m) => (m.r ? cr(profitOf(m.r.last)) : '—')],
    ['Profit of each ₹100 that came in', (m) => rupees(shareOfIncome(m))],
    ['Profit against the quarter before', (m) => change(m, quarterBefore)],
    ['Profit against a year earlier', (m) => change(m, yearBefore)],
  ];
  const shown = rows.map(([label, of]) => ({ label, cells: sides.map(of) })).filter((r) => r.cells.some((c) => c !== '—'));
  return [{ type: 'table', title: 'Size, price and results', headers: ['', ...sides.map((m) => m.sym)], rows: shown.map((r) => ({ cells: [r.label, ...r.cells] })) }];
}
export interface Ratios { pe: number | null; worth: number | null; yield12: number | null }
/** P/E, market value (₹ crore) and dividend yield of any NSE company, for lists picked by them. */
export async function ratiosOf(ctx: DataCtx): Promise<(s: { sym: string; last: number; date: string }) => Ratios> {
  const [facts, file] = await Promise.all([stockFacts(buildTag(ctx)), payouts(buildTag(ctx))]);
  return ({ sym, last, date }) => {
    const f = facts && factsOf(sym, facts);
    return { pe: f?.pe ?? null, worth: f?.shares ? (f.shares * last) / 1e7 : null, yield12: file ? yieldOn(file.paid[sym], last, date).yield12 : null };
  };
}

/** What the figures of several companies mean and the day they are for. */
export function moneyTerms(all: Money[]): string {
  const held = all.filter(hasMoney);
  return held.length
    ? `Market value is the number of shares × the last close. P/E is NSE’s own ${onDay(held.find((m) => m.v?.peOn)?.v!.peOn)}: the price for each rupee of a year’s earnings. “None” means its list has no P/E for the stock, often after a loss. Profit is from the filed results${held.some((m) => m.r?.last.basis === 1) ? ', with the companies owned where they are filed that way' : ''}.`
    : '';
}
/** The same for two to four stocks, with what is missing. */
export function moneyNote(sides: Money[]): string {
  const held = sides.filter(hasMoney);
  const young = held.filter((m) => m.r && !yearBefore(m.r)).map((m) => m.sym);
  const without = held.filter((m) => !m.r).map((m) => m.sym);
  return [
    moneyTerms(sides),
    young.length ? `The same quarter a year earlier is not held for ${listed(young)}.` : '',
    without.length ? `No results of ${listed(without)} are held.` : '',
  ].filter(Boolean).join(' ');
}

/** Every company of a sector by market value, with its P/E, latest profit and dividends. */
export function moneyRanking(all: Money[], sym: string, most: number, cut: (ranked: Money[], sym: string, max: number) => Money[]): { block: CardBlock; worth: number; counted: number } | null {
  const ranked = all.filter((m) => m.v?.worth).sort((a, b) => b.v!.worth! - a.v!.worth!);
  if (ranked.length < 2) return null;
  const names = ranked.flatMap((m) => (m.r ? [nameOfQuarter(m.r.last)] : []));
  const usual = [...new Set(names)].sort((a, b) => names.filter((n) => n === b).length - names.filter((n) => n === a).length)[0];
  const rows = cut(ranked, sym, most).map((m): TableRow => ({
    cells: [m.sym, cr(m.v!.worth), m.v!.pe ? num(m.v!.pe) : 'None', m.r ? `${cr(profitOf(m.r.last))}${nameOfQuarter(m.r.last) === usual ? '' : ` (${nameOfQuarter(m.r.last)})`}` : '—', dividends(m)],
    tones: ['', '', '', m.r && profitOf(m.r.last) < 0 ? 'down' : '', ''], highlight: m.sym === sym, action: `/flow ${m.sym}`,
  }));
  return {
    block: { type: 'table', title: `By market value${ranked.length > rows.length ? ` (${rows.length} of ${ranked.length} shown)` : ''}`, headers: ['Stock', 'Market value', 'P/E', `Profit${usual ? ` ${usual}` : ''}`, 'Dividends'], rows },
    worth: ranked.reduce((t, m) => t + m.v!.worth!, 0), counted: ranked.length,
  };
}

/** Where a company stands among the others of its sector on size, price, profit and dividends. */
export function moneyPlaces(all: Money[], sym: string): CardBlock[] {
  const measures: { label: string; of: (m: Money) => number | null; show: (v: number) => string; first: string }[] = [
    { label: 'Market value', of: (m) => m.v?.worth ?? null, show: cr, first: 'largest' },
    { label: 'P/E by NSE', of: (m) => m.v?.pe ?? null, show: (v) => num(v), first: 'highest' },
    { label: 'Profit of each ₹100 that came in', of: shareOfIncome, show: rupees, first: 'highest' },
    { label: 'Dividends of 12 months ÷ price', of: (m) => m.paid?.yield12 ?? null, show: (v) => level(v, 2), first: 'highest' },
  ];
  const rows = measures.flatMap(({ label, of, show, first }): TableRow[] => {
    const held = all.flatMap((m) => { const v = of(m); return v == null ? [] : [{ sym: m.sym, v }]; }).sort((a, b) => b.v - a.v);
    const own = held.find((x) => x.sym === sym);
    if (!own || held.length < 4) return [];
    const place = held.filter((x) => x.v > own.v).length + 1;
    return [{ cells: [label, show(own.v), show(median(held.map((x) => x.v))), `${place === 1 ? first : `${ordinal(place)} ${first}`} of ${held.length}`] }];
  });
  return rows.length ? [{ type: 'table', title: 'The business among the same stocks', headers: ['', sym, 'Middle one', 'Place'], rows }] : [];
}
export const placesNote = (all: Money[]) => `The business figures are today’s only. Results are held for ${all.filter((m) => m.r).length} of the ${all.length} companies. A high or low place is neither good nor bad by itself.`;
