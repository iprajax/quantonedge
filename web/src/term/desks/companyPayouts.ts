/** What a company paid its shareholders: every dividend by ex-date and by financial year, its yield, and how it grew. */
import { payouts, type Payouts } from '../../core/dataFiles';
import type { CardPayload, TableRow } from '../../types';
import { inr, level, num, r2 } from '../format';
import { buildTag, daysBetween, isFund, niceDate, note, plural, quoteOf, sectorOf, sentence, seriesOf } from '../kit';
import type { RunContext } from '../terminalEngine';
import { priceOf, worksFor, type Asked } from './companyBase';
import { cr, earningsOf, toneOfChange, valueOf, versus } from './companyResults';

export const PAYOUT_SOURCE = 'NSE corporate actions';
type Payout = Payouts['paid'][string][number];
const [DAY, KIND, AS_PAID, TODAY] = [0, 1, 2, 3] as const;

/** The financial year of a date: 2026 for April 2025 to March 2026. */
const yearOfDay = (day: string) => Number(day.slice(0, 4)) + (day.slice(5, 7) > '03' ? 1 : 0);
const yearName = (year: number) => `FY${String(year % 100).padStart(2, '0')}`;
export const sum = (list: Payout[]) => r2(list.reduce((t, p) => t + p[TODAY], 0));
export const regular = (list: Payout[]) => list.filter((p) => p[KIND] !== 'special');
const yearEarlier = (day: string) => `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`;
const gone = (p: Payout) => `${p[KIND]} dividend`;

export interface PaidYear {
  year: number;
  name: string;
  list: Payout[];
  total: number;
  regular: number;
  /** `partial` years are not complete in the data: the first one starts late, the last one is still running. */
  partial: 'start' | 'now' | null;
}
export interface Paid {
  list: Payout[];
  /** First day covered: where the list of dividends starts, or the stock's own prices. */
  from: string;
  asOf: string;
  years: PaidYear[];
  /** Dividends with an ex-date in the twelve months to the last close, their sum and its share of that close in %. */
  last12: Payout[];
  total12: number;
  yield12: number | null;
  ahead: Payouts['ahead'];
}

const firstDay = (file: Payouts) => Object.values(file.paid).reduce((first, list) => (list[0][DAY] < first ? list[0][DAY] : first), file.asOf);
/** The dividends of one stock in the twelve months to a close, and their share of it. */
export function yieldOn(list: Payout[] | undefined, close: number, day: string): { last12: Payout[]; total12: number; yield12: number } {
  const last12 = (list || []).filter((p) => p[DAY] > yearEarlier(day) && p[DAY] <= day);
  return { last12, total12: sum(last12), yield12: (sum(last12) / close) * 100 };
}

export interface YieldOf { sym: string; close: number; date: string; total12: number; yield12: number; times: number }
/** The dividends of twelve months against the last close of each of these stocks, highest first. Funds and stocks that only trade on the BSE are left out: the list is of NSE companies. */
export async function yieldsOf(syms: Iterable<string>, ctx: RunContext): Promise<YieldOf[]> {
  const file = await payouts(buildTag(ctx));
  return [...syms].flatMap((sym): YieldOf[] => {
    const p = priceOf(sym, ctx);
    if (!file || !p || isFund(sym, ctx) || quoteOf(sym, ctx)?.exchange === 'BSE') return [];
    const { last12, total12, yield12 } = yieldOn(file.paid[sym], p.last, p.date);
    return [{ sym, close: p.last, date: p.date, total12, yield12, times: last12.length }];
  }).sort((a, b) => b.yield12 - a.yield12);
}

/** Null when the list of dividends cannot be loaded. */
export async function paidBy(sym: string, ctx: RunContext): Promise<Paid | null> {
  const file = await payouts(buildTag(ctx));
  if (!file) return null;
  const p = priceOf(sym, ctx);
  const list = file.paid[sym] || [];
  const start = firstDay(file);
  const held = seriesOf(ctx.panel, sym)?.dates[0] ?? start;
  // A stock that came later had no years before: its first one starts with its prices.
  const from = list[0]?.[DAY] < held || daysBetween(start, held) < 10 ? start : held;
  const [first, now] = [yearOfDay(from), yearOfDay(file.asOf)];
  const years = Array.from({ length: now - first + 1 }, (_, i): PaidYear => {
    const year = first + i;
    const own = list.filter((x) => yearOfDay(x[DAY]) === year);
    return { year, name: yearName(year), list: own, total: sum(own), regular: sum(regular(own)), partial: year === now ? 'now' : i === 0 && !/-04-0\d$/.test(from) ? 'start' : null };
  });
  const { last12, total12, yield12 } = p ? yieldOn(list, p.last, p.date) : { last12: [], total12: 0, yield12: null };
  return { list, from, asOf: file.asOf, years, last12, total12, yield12, ahead: file.ahead.filter((x) => x[1] === sym) };
}

export const indexYields = (sym: string, ctx: RunContext) => [sectorOf(sym, ctx)?.index, 'Nifty 50'].flatMap((name) => { const e = name ? ctx.panel.indices[name] : undefined; return name && e?.dy ? [{ name, dy: e.dy, date: e.date || ctx.panel.asOf }] : []; });
const aheadWords = (paid: Paid) => paid.ahead.map(([day, , kind, amount]) => `${inr(amount)} (${kind}), ex-date ${niceDate(day)}`);

/** For a company that has no dividend on NSE's list. */
function nonePaid({ id, sym, ctx }: Asked, paid: Paid): CardPayload {
  const q = quoteOf(sym, ctx);
  const onBse = q?.exchange === 'BSE';
  const headline = onBse ? `Dividends of ${sym} are not on the website` : `No dividend of ${sym} since ${niceDate(paid.from)}`;
  const sub = onBse ? `${sym} trades on the BSE only, and dividends here come from NSE’s list` : `NSE’s list of dividends from that day to ${niceDate(paid.asOf)} has none of ${sym}`;
  return {
    card: {
      kicker: `${id === 'divgrowth' ? 'Dividend growth' : 'Dividends'} · ${sym}`, accent: 'saffron', headline, sub, tone: 'warn',
      blocks: [
        ...(paid.ahead.length ? [{ type: 'rows' as const, title: 'Announced', rows: aheadWords(paid).map((title) => ({ title })) }] : []),
        { type: 'rows', title: 'What does work', rows: worksFor(sym, ctx) },
        note(`${onBse ? '' : 'Earlier dividends, if any, are not held. '}A company may keep its profit to grow, or may have none to share.`),
      ],
    },
    summary: `${headline}. ${sub}.`, sources: [PAYOUT_SOURCE], symbols: [sym], pills: worksFor(sym, ctx).slice(0, 4).map((r) => r.action!), _dataDate: ctx.panel.asOf,
  };
}

const unread = (sym: string): CardPayload => ({ error: `The dividends of ${sym} could not be loaded.`, fix: 'Check the connection and try again.' });
const adjusted = (list: Payout[]) => list.some((p) => Math.abs(p[AS_PAID] - p[TODAY]) > 1e-9);
/** The first year starts late in the data, so it is left out: the step from it would be no change at all. */
const yearChart = (sym: string, paid: Paid) => ({
  type: 'viz' as const, viz: 'stairs', height: 220,
  data: { unit: '₹', yLabel: '₹ a share', xLabel: 'Financial year (April to March)', extraLabel: 'Special', partialLabel: 'so far', items: paid.years.filter((y) => y.partial !== 'start').map((y) => ({ label: y.name, value: y.regular, extra: r2(y.total - y.regular), partial: y.partial === 'now', note: plural(y.list.length, 'dividend') })) },
  caption: `What ${sym} paid on one share in each financial year, by ex-date. ${paid.years.some((y) => y.total > y.regular && y.partial !== 'start') ? 'The percentages leave special dividends out. ' : ''}${paid.years[paid.years.length - 1].name} is up to ${niceDate(paid.asOf)}.`,
});

export async function historyCard(a: Asked): Promise<CardPayload> {
  const { sym, ctx } = a;
  const paid = await paidBy(sym, ctx);
  if (!paid) return unread(sym);
  if (!paid.list.length) return nonePaid(a, paid);
  const v = (await valueOf(sym, ctx))!;
  const { found } = await earningsOf(sym, ctx, v);
  const latest = paid.list[paid.list.length - 1];
  const special = r2(paid.total12 - sum(regular(paid.last12)));
  const split = adjusted(paid.list);
  const headline = paid.last12.length
    ? `${sym} paid ${inr(paid.total12)} a share in the last 12 months, ${level(paid.yield12, 2)} of its price`
    : `${sym} has paid no dividend in the last 12 months`;
  const sub = paid.last12.length
    ? `${plural(paid.last12.length, 'dividend')}${special ? `, ${inr(special)} of it special` : ''}, against the close of ${inr(v.close)} on ${niceDate(v.date)}`
    : `The latest was ${inr(latest[TODAY])} a share, ex-date ${niceDate(latest[DAY])}`;
  const yields = indexYields(sym, ctx);
  const years = paid.years.filter((y) => !y.partial).map((y) => `${y.name}: ${inr(y.total)}`);
  return {
    card: {
      kicker: `Dividends · ${sym}`,
      accent: 'blue',
      headline,
      sub,
      tone: paid.last12.length ? 'blue' : 'warn',
      blocks: [
        ...(paid.ahead.length ? [{ type: 'rows' as const, title: 'Announced: own the share before the ex-date to get it', rows: aheadWords(paid).map((title) => ({ title, badge: 'Ahead', badgeTone: 'blue' })) }] : []),
        {
          type: 'stats',
          items: [
            { label: 'Dividends of 12 months ÷ price', value: level(paid.yield12, 2) },
            ...yields.map((y) => ({ label: `${y.name}, ${niceDate(y.date)}`, value: level(y.dy, 2) })),
            ...(v.shares && paid.total12 ? [{ label: 'On all its shares', value: cr((v.shares * paid.total12) / 1e7) }] : []),
            ...(found && paid.total12 ? [{ label: 'Share of a year’s profit', value: level((paid.total12 / found.eps) * 100, 0) }] : []),
          ],
        },
        yearChart(sym, paid),
        {
          type: 'table', title: `Every dividend since ${niceDate(paid.from)}`, headers: ['Ex-date', 'Kind', 'A share', ...(split ? ['As paid'] : [])],
          rows: [...paid.list].reverse().map((p): TableRow => ({ cells: [niceDate(p[DAY]), sentence(p[KIND]), inr(p[TODAY]), ...(split ? [inr(p[AS_PAID])] : [])], highlight: paid.last12.includes(p) })),
        },
        note(`The ex-date is the first day a buyer no longer gets the dividend. ${split ? 'Its shares were split or a bonus was given, so older amounts are shown per share of today, with the rupees paid at the time beside them. ' : ''}${paid.last12.length ? 'Marked rows are the last 12 months. ' : ''}${found && paid.total12 ? `A year’s profit is ${found.text}. ` : ''}A special dividend is a one-off. A high share of the price can also mean that the price fell.`),
      ],
    },
    summary: `${headline}. ${sub}.${years.length ? ` ${years.join(', ')}.` : ''}`,
    sources: [PAYOUT_SOURCE, 'NSE closing prices'],
    symbols: [sym],
    pills: [`/divgrowth ${sym}`, `/ddm ${sym}`, `/peband ${sym}`, '/divcal', '/divleaders'],
    _dataDate: ctx.panel.asOf,
  };
}

/** The change between the two newest complete years. Null with fewer than two of them. */
export function paidGrowth(paid: Paid): { then: PaidYear; now: PaidYear } | null {
  const full = paid.years.filter((y) => !y.partial);
  return full.length < 2 ? null : { then: full[full.length - 2], now: full[full.length - 1] };
}

export async function growthCard(a: Asked): Promise<CardPayload> {
  const { sym, ctx } = a;
  const paid = await paidBy(sym, ctx);
  if (!paid) return unread(sym);
  if (!paid.list.length) return nonePaid(a, paid);
  const pair = paidGrowth(paid);
  const running = paid.years[paid.years.length - 1];
  const before = paid.years[paid.years.length - 2];
  // The same part of the year before, so a year that is still running is not set against a whole one.
  const then = before && !before.partial ? sum(regular(before.list).filter((p) => p[DAY] <= yearEarlier(paid.asOf))) : null;
  const any = paid.years.some((y) => y.total > y.regular);
  const what = any ? 'regular dividends of ' : '';
  const headline = !pair
    ? `${sym} paid ${what}${inr(running.regular)} a share in ${running.name} so far`
    : pair.now.regular === 0
      ? `${sym} paid no ${any ? 'regular ' : ''}dividend in ${pair.now.name}${pair.then.regular ? `, after ${inr(pair.then.regular)} a share in ${pair.then.name}` : ` or ${pair.then.name}`}`
      : `${sym} paid ${what}${inr(pair.now.regular)} a share in ${pair.now.name}, ${pair.then.regular === 0 ? `after none in ${pair.then.name}` : pair.now.regular === pair.then.regular ? `the same as in ${pair.then.name}` : `${num(Math.abs((pair.now.regular / pair.then.regular - 1) * 100), 1)}% ${pair.now.regular > pair.then.regular ? 'more' : 'less'} than in ${pair.then.name}`}`;
  const sub = `${running.name} up to ${niceDate(paid.asOf)}: ${inr(running.regular)}${then == null ? '' : `, against ${inr(then)} by the same day a year earlier`}`;
  const split = adjusted(paid.list);
  return {
    card: {
      kicker: `Dividend growth · ${sym}`,
      accent: 'blue',
      headline,
      sub,
      tone: pair && pair.now.regular !== pair.then.regular ? (pair.now.regular > pair.then.regular ? 'up' : 'down') : 'blue',
      blocks: [
        yearChart(sym, paid),
        {
          type: 'table', title: 'By financial year, ₹ a share', headers: ['Year', 'Regular', 'Change', ...(any ? ['Special', 'Together'] : [])],
          rows: [...paid.years].reverse().map((y): TableRow => {
            const old = paid.years.find((x) => x.year === y.year - 1);
            const fair = !y.partial && old && !old.partial;
            const change = fair ? versus(y.regular, old.regular) : y.partial === 'start' ? `from ${niceDate(paid.from)}` : y.partial === 'now' ? 'so far' : '—';
            return { cells: [y.name, inr(y.regular), change, ...(any ? [y.total > y.regular ? inr(y.total - y.regular) : '—', inr(y.total)] : [])], tones: ['', '', fair ? toneOfChange(y.regular, old.regular) : ''], highlight: y === pair?.now };
          }),
        },
        note(`Years run from April to March and count each dividend on its ex-date. ${paid.years[0].partial === 'start' ? `${paid.years[0].name} is held only from ${niceDate(paid.from)}, so nothing is measured from it. ` : ''}${any ? 'Special dividends are one-offs, so the change leaves them out. ' : ''}${split ? 'Amounts are per share of today: older ones are adjusted for splits and bonuses. ' : ''}One change between two years is not a trend, and a company can raise or stop its dividend at any time.`),
      ],
    },
    summary: `${headline}. ${sub}.${any && pair ? ` With special dividends: ${inr(pair.then.total)} in ${pair.then.name} and ${inr(pair.now.total)} in ${pair.now.name}.` : ''}`,
    sources: [PAYOUT_SOURCE],
    symbols: [sym],
    pills: [`/divhistory ${sym}`, `/ddm ${sym}`, `/epstrend ${sym}`, `/peband ${sym}`, '/divleaders'],
    _dataDate: ctx.panel.asOf,
  };
}
/** "interim dividend", for a date on a timeline. */
export const payoutName = gone;
