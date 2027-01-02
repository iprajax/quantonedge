import { isOwnFigure } from '../../core/personalization';
import { similarStocks, splitIndex, stocksIn } from '../../core/stockLookup';
import type { CardBlock, CardPayload, PersonalizationProfile } from '../../types';
import { ASSUMED_WHY } from '../../core/whatIfMath';
import { level } from '../format';
import { loadHistory, niceDate, readInputs, readNumbers, subjectOf, type Subject } from '../kit';
import type { RunContext } from '../terminalEngine';

/** What the calculators share: reading what was typed, and showing every figure that went in with where it came from. */

export const MATHS = 'Arithmetic in your browser';

/** Whole rupees: "₹43,391". */
export const rs = (v: number): string => `${v < -0.5 ? '−' : ''}₹${Math.round(Math.abs(v)).toLocaleString('en-IN')}`;
/** "12%", "6.25%": a rate as it was typed. */
export const rate = (v: number): string => `${Number(v.toFixed(2))}%`;
export const spanText = (years: number): string => {
  const months = years * 12;
  // A new listing's 16 days are not "1 month".
  if (months < 3 && Math.abs(months - Math.round(months)) > 0.1) return `${Math.round(years * 365.25)} days`;
  if (years < 1) return `${Math.round(months)} ${Math.round(months) === 1 ? 'month' : 'months'}`;
  return `${Number(years.toFixed(1))} ${years === 1 ? 'year' : 'years'}`;
};
/** A number of months in words: "22 years 5 months". */
export function monthsText(months: number): string {
  const [y, m] = [Math.floor(months / 12), months % 12];
  const say = (n: number, word: string) => (n ? `${n} ${word}${n === 1 ? '' : 's'}` : '');
  return [say(y, 'year'), say(m, 'month')].filter(Boolean).join(' ') || 'less than a month';
}

// ─── What went into a card ──────────────────────────────────────────────────

/** typed: in the command. saved: the visitor's own, from the profile. example: made up so the card has something to show. */
export type From = 'typed' | 'saved' | 'example' | 'assumed' | 'data';
export interface Used {
  what: string;
  value: string;
  from: From;
  why?: string;
}

const FROM: Record<From, [string, string]> = {
  typed: ['You typed', 'up'],
  saved: ['Your profile', 'blue'],
  example: ['Example', 'warn'],
  assumed: ['Assumed', 'warn'],
  data: ['From data', 'blue'],
};

/** A figure for a calculator: typed, else the visitor's own from the profile, else an example. */
export function pick(typed: number | undefined, example: number, profile?: PersonalizationProfile, key?: Parameters<typeof isOwnFigure>[1]): { v: number; from: From } {
  if (typed != null) return { v: typed, from: 'typed' };
  if (profile && key && isOwnFigure(profile, key)) return { v: Number(profile[key]), from: 'saved' };
  return { v: example, from: 'example' };
}
/** The same for a rate that has a usual value: typed or assumed. */
export const assume = (typed: number | undefined, usual: number): { v: number; from: From } => (typed != null ? { v: typed, from: 'typed' } : { v: usual, from: 'assumed' });

/** Every figure used, where each came from, and how to change them. */
export function usedBlocks(used: Used[], how: string): CardBlock[] {
  const made = used.filter((u) => u.from === 'example');
  return [
    {
      type: 'table',
      title: 'Figures used',
      headers: ['Figure', 'Used here', 'Where from'],
      rows: used.map((u) => ({ cells: [u.why ? `${u.what}. ${u.why}` : u.what, u.value, FROM[u.from][0]], tones: ['', '', FROM[u.from][1]] })),
    },
    {
      type: 'note',
      text: [
        made.length ? `Examples, not your figures: ${made.map((u) => (u.what === 'Years' ? u.value : `${u.what.toLowerCase()} ${u.value}`)).join(', ')}.` : '',
        `To change a figure, type it: ${how}`,
      ].filter(Boolean).join(' '),
    },
  ];
}

/** What was typed and could not be read, as the first thing on the card: names that matched nothing, or a sentence about other words. */
export function strayNote(stray: string | string[]): CardBlock[] {
  const text = typeof stray === 'string' ? stray : stray.length ? `No stock or index matches "${stray.join('", "')}", so it is left out.` : '';
  return text ? [{ type: 'note', text }] : [];
}

// ─── Reading what was typed ─────────────────────────────────────────────────

const NUMBER = /(?<![\w.])[-−+]?\s?(?:₹|rs\.?|inr|rupees?)?\s?[-−+]?\d[\d,]*(?:\.\d+)?\s?(?:%|(?:percent|pct|pc|years?|yrs?|yr|y|saal|months?|mths?|mo|m|lakhs?|lacs?|l|crores?|cr|k|thousand|million|mn|billion|bn|rs|rupees?|inr|pm|x|times)(?![a-z]))?(?:\/-)?/gi;
/** Words people put around figures. They change nothing, so they are neither read nor reported. */
const AROUND =
  /\b(?:if|i|we|a|an|the|per|for|at|in|of|into|on|with|from|by|my|me|is|was|were|want|wants?|need|to|and|or|then|vs|do|how|much|what|will|would|be|have|had|has|put|month|monthly|year|yearly|annual|annually|years|months|days?|returns?|rates?|interest|inflation|loan|home|tenure|amount|invest|invested|investing|investment|savings?|sip|swp|emi|fd|fixed|deposit|lumpsum|lump|sum|salary|income|age|aged|old|spend|spending|expenses?|withdraw|withdrawal|withdrawing|corpus|start|started|starting|now|today|worth|value|current|currently|assumed?|assuming|every|each|once|step|stepup|up|raise|raised|goal|target|reach|reaches|become|grow|grows|growth|growing|retire|retirement|dividend|dividends|yield|leverage|margin|maintenance|fall|falls|fell|drop|down|gain|profit|sold|sell|sale|bought|buy|price|deductions?|base|rule|plan|calculator|card|please)\b/gi;

/** What is left once figures and ordinary words are taken out: names, and words nobody understands. */
const leftover = (text: string) => text.replace(NUMBER, ' ').replace(AROUND, ' ').replace(/[₹%+=:;()"'?!,]|(?<![\w&])[-–—/]|[-–—/](?!\w)/g, ' ').replace(/\s+/g, ' ').trim();

/** A sentence naming the words a calculator was given and cannot use. Empty when it read everything. */
export function strayWords(arg: string, known?: RegExp): string {
  const left = leftover(known ? arg.replace(known, ' ') : arg);
  return left ? `"${left}" is not something this calculator uses, so it is left out.` : '';
}

/** readInputs, with every bare number of five digits or more taken as rupees first: in "10 25000 2 lakh" the 25000 is money, and comes before the 2 lakh. */
export const readFigures: typeof readInputs = (text, slots) => readInputs(text.replace(/(?<![\w.,₹]|(?:rs|inr)\.?\s?)(?=\d{5,}(?![\w.%]))/gi, '₹'), slots);

export interface TypedWithName {
  /** The text without the names, so only its figures are left to read. */
  figures: string;
  /** Stock codes and index names, in the order typed. */
  subjects: string[];
  stray: string[];
  /** Set when a name was all that was typed, and it matches nothing. */
  lost?: CardPayload;
}

/** Figures with the stocks or indices named among them: "10000 in nifty 50 for 3 years" is the Nifty 50, and not the number 50. */
export function typedWithName(arg: string, ctx: RunContext, example: string): TypedWithName {
  const words = arg.split(/\s+/).filter(Boolean);
  const subjects: string[] = [];
  const rest: string[] = [];
  const alone = (i: number, end: number) => !leftover([...words.slice(0, i), ...words.slice(end)].join(' '));
  for (let i = 0; i < words.length; ) {
    let end = /^[a-z]/i.test(words[i]) ? Math.min(words.length, i + 6) : i;
    for (; end > i; end--) {
      const phrase = words.slice(i, end).join(' ');
      const hit = splitIndex(phrase, ctx.panel);
      // A bare word such as "bank" or "it" is an index only when it is the one name typed.
      if (hit && !hit.rest && (/nifty|vix/i.test(phrase) || alone(i, end))) {
        subjects.push(hit.name);
        break;
      }
    }
    if (end > i) i = end;
    else rest.push(words[i++]);
  }
  const names = leftover(rest.join(' '));
  const found = names ? stocksIn(names, ctx) : null;
  const all = [...subjects, ...(found?.symbols || [])];
  const [figures, stray] = [rest.join(' '), found?.unknown || []];
  return { figures, subjects: all, stray, ...(stray.length && !all.length && !readNumbers(figures).length ? { lost: noStock(stray[0], example, ctx) } : {}) };
}

// ─── Sums and words several calculators use ─────────────────────────────────

export const NOT_A_FORECAST = 'The same return every year is an assumption. Real returns go up and down, and can be negative.';

/** Year ends up to the last one, which may fall inside a year: 0, 1, 2, 2.5. */
export const yearEnds = (years: number) => [...Array.from({ length: Math.ceil(years) }, (_, i) => i), years];
/** A few of those years for a table: the last one always, and the first. */
export const someYears = (years: number) => [...new Set([1, 5, 10, 15, 20, 25, 30, 40, 50].filter((y) => y < years).concat(years))].slice(-6);

export const monthYear = (iso: string) => niceDate(iso).replace(/^\d+ /, '');
export const yearsUsed = (v: number, from: Used['from'], what = 'Years'): Used => ({ what, value: spanText(v), from });
export const ownYears = (typed: number | undefined, ctx: RunContext) => pick(typed, ctx.profile.horizonYears, ctx.profile, 'horizonYears');
export const ownSip = (typed: number | undefined, ctx: RunContext) => pick(typed, ctx.profile.monthlySip, ctx.profile, 'monthlySip');
export const ownSpend = (typed: number | undefined, ctx: RunContext) => pick(typed, ctx.profile.monthlyExpense, ctx.profile, 'monthlyExpense');
export const inflationUsed = (v: { v: number; from: Used['from'] }): Used => ({ what: 'Price rise a year', value: rate(v.v), from: v.from, why: v.from === 'assumed' ? ASSUMED_WHY.inflation : undefined });

/** About 150 points are enough for a line across a phone or a laptop. */
export const thin = <T,>(points: T[]) => points.filter((_, i) => i % Math.ceil(points.length / 150) === 0 || i === points.length - 1);

export const noHistory = (names: string[]) => `${names.join(' and ')} ${names.length > 1 ? 'have' : 'has'} no price history here`;

/** The stock or index, with its history loaded. */
export async function subject(name: string, ctx: RunContext): Promise<Subject | null> {
  if (!ctx.panel.indices[name]) await loadHistory(name, ctx);
  return subjectOf(name, ctx);
}

// ─── Refusals ───────────────────────────────────────────────────────────────

/** For a name typed alone that matches nothing. */
export const noStock = (typed: string, example: string, ctx: RunContext): CardPayload => {
  const like = similarStocks(typed, ctx).map((u) => `${u.name} (${u.sym})`);
  return { error: `No NSE or BSE stock or index matches "${typed}".`, fix: like.length ? `Names that start the same way: ${like.join(', ')}.` : `Check the spelling or use its NSE code, for example ${example}.` };
};

/** For a calculator given nothing, zero or less where only a positive amount makes sense. */
export const needsAmount = (example: string): CardPayload => ({ error: 'This needs an amount above zero.', fix: `For example ${example}. Amounts such as 50 lakh, 1.5 crore and 10,00,000 all work.` });

/** Null when every rate and number of years can be worked with. */
export function outOfRange(checks: { rates?: number[]; years?: number[]; maxYears?: number }, example: string): CardPayload | null {
  const { rates = [], years = [], maxYears = 60 } = checks;
  const badRate = rates.find((r) => r < 0 || r > 100);
  if (badRate != null) return { error: `A yearly rate of ${level(badRate, badRate % 1 ? 2 : 0)} cannot be used here. It has to be between 0% and 100%.`, fix: `For example ${example}.` };
  const badYears = years.find((y) => y <= 0 || y > maxYears);
  if (badYears != null) return { error: `${spanText(badYears)} cannot be used here. The time has to be between 1 month and ${maxYears} years.`, fix: `For example ${example}.` };
  return null;
}
