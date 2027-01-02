/** Small pieces the options, fund and macro cards share. */
import { loadOptions, type OptionExpiry, type OptionsData } from '../../core/optionsData';
import { stocksIn } from '../../core/stockLookup';
import type { CardBlock, CardPayload } from '../../types';
import { num } from '../format';
import { buildTag, count, MONTHS, niceDate, note, readNumbers, readPeriod, type Period, type PeriodCut, type PeriodKey } from '../kit';
import type { RunContext } from '../terminalEngine';

const DAY_MS = 86_400_000;

export const chart = (viz: string, height: number, data: Record<string, unknown>, caption: string): CardBlock => ({ type: 'viz', viz, height, data, caption });
export const shortDate = (iso: string) => niceDate(iso, false);
/** Keeps a date or an option's name on one line in a narrow table. */
export const oneLine = (text: string) => text.replace(/ /g, '\u00a0');
export const signedCount = (v: number) => (v === 0 ? '0' : `${v > 0 ? '+' : '−'}${count(Math.abs(v))}`);
/** An index level or price without needless decimals: 25,300 and 1,162.5. */
export const plain = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** Trading days after one date up to and including another, leaving out weekends and the holidays NSE has listed. */
export function sessionsBetween(from: string, to: string, ctx: Pick<RunContext, 'feeds'>): number {
  const shut = new Set((ctx.feeds.holidays || []).map((h) => h.date));
  let n = 0;
  for (let t = Date.parse(from) + DAY_MS; t <= Date.parse(to); t += DAY_MS) {
    const day = new Date(t);
    if (day.getUTCDay() % 6 !== 0 && !shut.has(day.toISOString().slice(0, 10))) n++;
  }
  return n;
}

/** Names what was typed and not used, so nothing is dropped in silence. */
export const unread = (words: string[]): CardBlock[] => {
  const all = words.map((w) => w.trim()).filter(Boolean);
  const isSpan = (w: string) => periodTyped(w).typed && !periodTyped(w).unknown;
  const [spans, left] = [all.filter(isSpan), all.filter((w) => !isSpan(w))];
  return [
    ...(spans.length ? [note(`The periods on this card are fixed, so "${spans.join('", "')}" does not change them.`)] : []),
    ...(left.length ? [note(`Not understood, so left out: "${left.join('", "')}".`)] : []),
  ];
};

/** The period typed. One longer than every history here, such as "10y", means all of it. */
export function periodTyped(arg: string): Period & { long: boolean } {
  const long = /\b(?:4|[6-9]|\d\d)\s*-?\s*(?:y|yrs?|years?)\b/i;
  return { ...readPeriod(arg.replace(long, ' max ')), long: long.test(arg) };
}
const SPANS: Partial<Record<PeriodKey, string>> = { '1W': 'a week', '1M': 'a month', '3M': 'three months', '6M': 'six months', '1Y': 'a year', '2Y': 'two years', '3Y': 'three years', '5Y': 'five years' };
/** A period in the middle of a sentence: "in a year", or "since 11 Dec 2023" when it reaches past the first price held. */
export const inSpan = (key: PeriodKey, cut: PeriodCut): string => (cut.label !== key ? cut.label : SPANS[key] ? `in ${SPANS[key]}` : 'so far this year');

/** Says how far back the prices go when a longer period was typed. */
export const startsNote = (period: { long: boolean }, cut: PeriodCut): CardBlock[] => (period.long || cut.note ? [note(`Prices here start on ${niceDate(cut.from)}, so this is as far back as the card can go.`)] : []);

/** The year typed, if it is one of those held, and the words around it. */
export function yearTyped(arg: string, years: number[]): { year: number | null; rest: string; notes: CardBlock[] } {
  const typed = Number(/\b(?:19|20)\d\d\b/.exec(arg)?.[0] ?? 0);
  const held = years.includes(typed);
  return {
    year: held ? typed : null,
    rest: arg.replace(/\b(?:19|20)\d\d\b/, ' ').replace(/\b(?:india|in|for|of|year)\b/gi, ' ').replace(/\s+/g, ' ').trim(),
    notes: typed && !held ? [note(`${typed} is not among the years held here, ${years[0]} to ${years[years.length - 1]}.`)] : [],
  };
}

// ─── Option chains ──────────────────────────────────────────────────────────

/** NSE lists options on these four indices. */
const CHAIN_OF: Record<string, string> = { 'Nifty 50': 'NIFTY', 'Nifty Bank': 'BANKNIFTY', 'Nifty Financial Services': 'FINNIFTY', 'Nifty Midcap Select': 'MIDCPNIFTY' };
const SAID_AS: Record<string, string> = { NIFTY: 'Nifty', BANKNIFTY: 'Bank Nifty', FINNIFTY: 'Fin Nifty', MIDCPNIFTY: 'Midcap Nifty' };
const FILLER = /\b(?:expiry|expiries|expiring|options?|chains?|strikes?|for|of|on|the|at|today|index)\b/gi;

export interface Chain {
  code: string;
  /** "Bank Nifty", or a stock's code. */
  name: string;
  /** The name its price history is held under. */
  history: string;
  spot: number;
  expiries: OptionExpiry[];
  /** Every expiry NSE lists, also those whose prices are not held. */
  dates: string[];
  /** The expiry asked for, or the nearest. */
  e: OptionExpiry;
  asOf: string;
  lot: number;
  /** A strike typed after the name, when it is one of this expiry's. */
  strike: number | null;
  notes: CardBlock[];
}

/** Contracts are traded in whole lots, so the largest number that divides every count of this expiry is the lot size. */
export function lotOf(e: OptionExpiry): number {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  return e.strikes.reduce((g, s) => [s[1], s[2], s[4], s[5]].reduce((h, v) => gcd(h, Math.abs(v)), g), 0) || 1;
}

/** Takes an expiry such as "25 jan" or "feb" out of the text. */
function readExpiry(text: string): { rest: string; day: number | null; month: number } | null {
  const m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]*(${MONTHS.join('|')})[a-z]*\\b(?:[\\s-]*20\\d\\d)?|\\s(${MONTHS.join('|')})(?:uary|ruary|ch|il|e|y|ust|tember|ober|ember)?\\b`, 'i').exec(text);
  return m && { rest: text.replace(m[0], ' '), day: m[1] ? Number(m[1]) : null, month: MONTHS.indexOf((m[2] || m[3]).toLowerCase()) + 1 };
}

const noChain = (id: string, headline: string, sub: string): { none: CardPayload } => ({
  none: {
    card: { kicker: 'NSE options', accent: 'violet', headline, sub, tone: 'warn', blocks: [] },
    summary: `${headline}. ${sub}`,
    sources: ['NSE daily F&O file'],
    pills: [`/${id} NIFTY`, `/${id} BANKNIFTY`, `/${id} SBIN`],
  },
});

export const loadChains = (ctx: RunContext): Promise<OptionsData | null> => loadOptions(buildTag(ctx));

/** The closing price every other card shows. NSE's F&O file carries a slightly different price for some shares, so it is used only when the close is of another day. */
export function closeOf(code: string, data: OptionsData, ctx: RunContext): number {
  const held = ctx.panel.asOf === data.asOf ? ctx.panel.stocks[code]?.close : undefined;
  return held?.[held.length - 1] ?? data.chains[code].spot;
}

/** The option chain of the index or stock typed (Nifty when nothing is), or a card saying why there is none. */
export async function chainFor(id: string, arg: string, ctx: RunContext): Promise<Chain | { none: CardPayload }> {
  const data = await loadChains(ctx);
  if (!data) return noChain(id, 'The options file did not load', 'Check your connection and try again.');
  const typed = arg
    .replace(/\bnifty\s+fin(?:ancials?)?\b(?!\s*serv)/i, 'finnifty')
    .replace(/\bnifty\s+mid(?:\s?cap)?(?:\s+select)?\b(?!\s*(?:\d|cap))/i, 'midcap nifty')
    .replace(/\bnifty[\s-]+50\b/i, 'nifty');
  const when = readExpiry(typed);
  const words = (when?.rest ?? typed).replace(FILLER, ' ').replace(/\s+/g, ' ').trim();
  const found = stocksIn(words, ctx);
  const byCode = words.split(' ').find((w) => data.chains[w.toUpperCase()])?.toUpperCase();
  const subject = found.subjects[0] ?? byCode;
  if (/\b(?:sensex|bankex)\b/i.test(words)) return noChain(id, `${/bankex/i.test(words) ? 'Bankex' : 'Sensex'} options are not held on this website`, 'They trade on BSE. What is held is the NSE file: Nifty, Bank Nifty, Fin Nifty, Midcap Nifty and NSE shares.');
  if (words && !subject && !/^[\d\s.,]+$/.test(words)) return noChain(id, `No index or share matches "${found.unknown[0] || words}"`, 'Use its NSE code or company name.');
  const code = !subject ? 'NIFTY' : ctx.panel.indices[subject] ? CHAIN_OF[subject] : subject;
  if (!code) return noChain(id, `There are no options on ${subject}`, 'NSE lists index options on Nifty 50, Bank Nifty, Fin Nifty and Midcap Nifty only.');
  const chain = data.chains[code];
  if (!chain) return noChain(id, `${code} has no options on NSE`, `On ${niceDate(data.asOf)} options were listed on ${Object.keys(data.chains).length - 4} companies and four indices.`);

  const wanted = when && chain.expiries.find((x) => Number(x.expiry.slice(5, 7)) === when.month && (when.day == null || Number(x.expiry.slice(8)) === when.day));
  const e = wanted || chain.expiries[0];
  const notes: CardBlock[] = [];
  if (when && !wanted) notes.push(note(`Option prices are held for ${chain.expiries.map((x) => shortDate(x.expiry)).join(', ')} only, so this shows ${shortDate(e.expiry)}.`));
  const numbers = readNumbers(words.replace(subject || '', ' ')).map((n) => n.value);
  const strike = numbers.find((n) => e.strikes.some((s) => s[0] === n)) ?? null;
  const others = found.subjects.slice(1).map((s) => CHAIN_OF[s] || s);
  if (others.length) notes.push(note(`One name at a time: this is ${SAID_AS[code] || code}. For the other, type /${id} ${others[0]}.`));
  const leftover = [...(byCode && !found.subjects.length ? [] : found.unknown), ...numbers.filter((n) => n !== strike).map((n) => String(n))];
  return {
    code,
    name: SAID_AS[code] || code,
    history: Object.keys(CHAIN_OF).find((k) => CHAIN_OF[k] === code) || code,
    spot: closeOf(code, data, ctx),
    expiries: chain.expiries,
    dates: chain.expiryDates?.length ? chain.expiryDates : chain.expiries.map((x) => x.expiry),
    e,
    asOf: data.asOf,
    lot: lotOf(e),
    strike,
    notes: [...notes, ...unread(leftover)],
  };
}

/** The call plus the put at the strike nearest the price (or nearest the strike typed), where both traded. */
export function straddleOf(e: OptionExpiry, near: number): { strike: number; call: number; put: number; cost: number } | null {
  const both = e.strikes.filter((s) => s[3] != null && s[6] != null);
  if (!both.length) return null;
  const [strike, , , call, , , put] = both.reduce((a, b) => (Math.abs(b[0] - near) < Math.abs(a[0] - near) ? b : a));
  return { strike, call: call!, put: put!, cost: call! + put! };
}

/** Share of a normal spread that lies below z (Abramowitz and Stegun 26.2.17). */
function below(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const tail = (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - tail : tail;
}

/**
 * How far, in %, the options allow for by the expiry: what a call plus a put exactly at the price would cost, as a share of the price.
 * The strike nearest the price where both traded can be some way off, and its straddle then costs more for that reason alone. So this
 * finds the spread of closes around today's price that makes that straddle worth what it cost. Null when it cost no more than the distance.
 */
export const impliedMove = (e: OptionExpiry, spot: number): number | null => {
  const s = straddleOf(e, spot);
  const off = s ? Math.abs(s.strike - spot) : 0;
  if (!s || s.cost <= off) return null;
  const costs = (spread: number) => 2 * spread * (Math.exp(-((off / spread) ** 2) / 2) / Math.sqrt(2 * Math.PI)) + off * (2 * below(off / spread) - 1);
  let [lo, hi] = [0, s.cost * 2];
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (costs(mid) < s.cost) lo = mid;
    else hi = mid;
  }
  return ((hi * Math.sqrt(2 / Math.PI)) / spot) * 100;
};

export const price = (q: Pick<Chain, 'history' | 'code'>, v: number) => `${q.history === q.code ? '₹' : ''}${num(v)}`;
