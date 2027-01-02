/** Finding a mutual fund by the words typed, its NAV history, and the sums the fund cards share. NAV is the price of one unit. */
import { outsideCallsAllowed } from '../../core/marketRefresher';
import type { LiveFeedsData } from '../../types';

/** One direct growth plan from AMFI's daily list. */
export interface Scheme {
  code: string;
  name: string;
  nav: number;
  /** Day of the NAV, yyyy-mm-dd. */
  date: string;
  words: string[];
}

const MONTH_NO = ' janfebmaraprmayjunjulaugsepoctnovdec';
/** "01-Jan-2027" (AMFI) or "01-01-2027" (mfapi.in) as 2027-01-01. */
const isoDay = (d: string) => {
  const [day, month, year] = d.split('-');
  return `${year}-${/\D/.test(month) ? String((MONTH_NO.indexOf(month.toLowerCase()) + 2) / 3).padStart(2, '0') : month}-${day}`;
};

// ─── Names and words ────────────────────────────────────────────────────────

/** AMFI cuts names at 110 letters, so the last word can be a piece of "Growth Option". */
const PLAN_PART = /^(?:[\s.()-]*\b(?:direct|plan|plans|pla|pl|growth|growt|grow|gro|gr|option|optio|opti|opt|op)\b[\s.()-]*)+$/i;

/** Some names come in capitals throughout. These words stay so. */
const ACRONYM = /^(?:AAA|ASK|BFSI|BNP|BSE|CASE|CPSE|CRISIL|DSP|ELSS|EQQQ|ESG|ETF|FMCG|FMP|FOF|FTSE|HDFC|HFC|HSBC|IBX|IDCW|ICICI|II|III|IPO|IT|ITI|IV|JM|LIC|MF|MNC|MSCI|NASDAQ|NBFC|NJ|NYSE|ONE|PGIM|PSU|REIT|REITS|SBI|SDL|TRUSTMF|US|UTI|V[A-E]?|VI{1,3}|X[IVXL]*)$/;

/** "Sundaram Small Cap Fund" from AMFI's full line, without the plan, the option and the former names. */
export function schemeName(full: string): string {
  return full
    .replace(/\s*\((?:formerly|erstwhile|existing)\b(?:[^()]|\([^()]*\))*\)?/i, '')
    .split(/\s+-\s*|\s*-\s+/)
    .filter((p) => p.trim() && !PLAN_PART.test(p))
    .join(' - ')
    .replace(/^UTI - /, 'UTI ')
    .replace(/\b[A-Z]{2,}\b/g, (w) => (ACRONYM.test(w) ? w : w[0] + w.slice(1).toLowerCase()))
    .replace(/ (?:Of|And|To|In)\b/g, (w) => w.toLowerCase())
    .replace(/\s+/g, ' ')
    .replace(/[\s.-]+$/, '');
}

/** Fund houses whose name is more than one word; any other house is the first word of the scheme's name. */
const HOUSE = /^(?:Aditya Birla Sun Life|Angel One|Bajaj Finserv|Bank of India|Baroda BNP Paribas|Canara Robeco|ICICI Prudential|Invesco India|LIC MF|Mahindra ?Manulife|Mirae Asset|Motilal Oswal|Nippon India|Old Bridge|PGIM India|Parag Parikh|The Wealth Company|WhiteOak Capital|360 ONE)\b/i;
export const houseOf = (s: Scheme): string => HOUSE.exec(s.name)?.[0] ?? s.name.split(' ')[0];

/** Spellings that mean the same thing. */
const SAME: [RegExp, string][] = [
  [/['’]/g, ''],
  [/funds? of funds?|\bfofs?\b/g, ' fof '],
  [/exchange traded funds?/g, ' etf '],
  [/blue\s*chip/g, ' large cap '],
  [/(large|mid|small|flexi|multi|micro)[\s-]*caps?/g, ' $1 cap '],
  [/g-?\s?secs?\b/g, ' gsec '],
  [/trust\s+mf/g, ' trustmf '],
  [/\bppfas\b/g, ' parag parikh '],
  [/\babsl\b/g, ' aditya birla sun life '],
  [/\bpru\b/g, ' prudential '],
  [/([a-z])(\d)/g, '$1 $2'],
];
const IGNORED = new Set('a an and the of for in to on my fund funds mutual mf scheme schemes plan plans direct growth option nav navs price latest open ended'.split(' '));

export function wordsOf(text: string): string[] {
  const plain = SAME.reduce((t, [from, to]) => t.replace(from, to), text.toLowerCase());
  return [...new Set((plain.match(/[a-z0-9]+/g) || []).filter((w) => !IGNORED.has(w)))];
}

const cache = new WeakMap<LiveFeedsData['amfiTop'], Scheme[]>();

/**
 * Every live direct growth plan held. Payout, bonus and unclaimed-money plans are left out, and so are schemes AMFI no longer prices.
 * AMFI lists a few payout plans under the name of the growth plan. Payouts lower the NAV, so the higher of the two is the growth plan.
 */
export function schemesOf(feeds: LiveFeedsData): Scheme[] {
  let all = cache.get(feeds.amfiTop);
  if (!all) {
    const rows = feeds.amfiTop
      .filter((r) => r.nav > 0 && !/\b(?:IDCW|bonus|unclaimed)\b/i.test(r.name))
      .map((r) => ({ code: r.code, name: schemeName(r.name), nav: r.nav, date: isoDay(r.date), words: wordsOf(r.name) }));
    const newest = rows.reduce((d, r) => (r.date > d ? r.date : d), '');
    const best = new Map<string, Scheme>();
    for (const r of rows) if (Date.parse(newest) - Date.parse(r.date) <= 30 * 86_400_000 && !(best.get(r.name)!?.nav >= r.nav)) best.set(r.name, r);
    all = [...best.values()];
    cache.set(feeds.amfiTop, all);
  }
  return all;
}

/** The day most of these NAVs are from. Some funds publish a day later, and liquid funds also for the days of a weekend ahead. */
export function usualDay(list: Scheme[]): string {
  const days = new Map<string, number>();
  for (const s of list) days.set(s.date, (days.get(s.date) ?? 0) + 1);
  return [...days].reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0])[0];
}

export interface Found {
  /** Best match first: the name with the fewest words nobody typed. */
  hits: Scheme[];
  /** Those that are equally close to the words typed. */
  exact: Scheme[];
  /** One fund, when the words point to just one. */
  only: Scheme | null;
  words: string[];
  /** Typed words that are in no fund's name. */
  strange: string[];
  /** When nothing has all the words: the funds with most of them. */
  near: Scheme[];
}

/** The funds whose names have every word typed, as whole words: "quant" is not Quantum, and "hdfc mid cap" puts Large and Mid Cap second. */
export function findSchemes(text: string, feeds: LiveFeedsData): Found {
  const all = schemesOf(feeds);
  const words = wordsOf(text);
  const whole = (w: string, s: Scheme) => s.words.includes(w);
  const begun = (w: string, s: Scheme) => w.length > 2 && s.words.some((x) => x.startsWith(w));
  const tests = words.flatMap((w) => (all.some((s) => whole(w, s)) ? [{ w, test: whole }] : all.some((s) => begun(w, s)) ? [{ w, test: begun }] : []));
  const held = (s: Scheme) => tests.filter((t) => t.test(t.w, s)).length;
  // Words of the name that nobody typed, not counting the fund house: "nifty 50 index" is as close to one house's as to another's.
  const extra = (s: Scheme) => {
    const house = wordsOf(houseOf(s));
    return wordsOf(s.name).filter((w) => !house.includes(w) && !tests.some((t) => t.w === w || (t.test === begun && w.startsWith(t.w)))).length;
  };
  const closest = (a: Scheme, b: Scheme) => extra(a) - extra(b) || a.name.length - b.name.length || Number(a.code) - Number(b.code);
  const hits = tests.length ? all.filter((s) => held(s) === tests.length).sort(closest) : [];
  const near = hits.length
    ? []
    : all.filter((s) => held(s) >= Math.max(1, tests.length - 1)).sort((a, b) => held(b) - held(a) || closest(a, b));
  const most = hits.length ? extra(hits[0]) : 0;
  return {
    hits,
    exact: hits.filter((s) => extra(s) === most),
    only: hits.length && (hits.length === 1 || extra(hits[1]) > most) ? hits[0] : null,
    words,
    strange: words.filter((w) => !tests.some((t) => t.w === w)),
    near,
  };
}

// ─── Kinds of fund ──────────────────────────────────────────────────────────

export type FundGroup = 'Equity' | 'Debt' | 'Hybrid' | 'Index and ETF' | 'Other';
/** The daily list has no category, so the kind is read from the name, where SEBI's rules put it. The first match counts. */
const KINDS: [string, FundGroup, RegExp][] = [
  ['Gold and silver', 'Other', /\bgold silver\b/],
  ['Gold', 'Other', /\bgold\b(?! mining)/],
  ['Silver', 'Other', /\bsilver\b/],
  ['Fund of funds, overseas', 'Other', /\b(?:fof|overseas|off ?shore|feeder|global|international|nasdaq|nyse|china|asean|asian|europe|japan|taiwan|brazil|us|asia)\b/],
  ['ETF', 'Index and ETF', /\betf\b/],
  ['Fixed term, closed series', 'Other', /\b(?:fixed maturity|fixed term|fmp|interval|series)\b/],
  ['Index', 'Index and ETF', /\b(?:index|nifty|sensex|ibx)\b/],
  ['Arbitrage', 'Hybrid', /\barbitrage\b/],
  ['Equity savings', 'Hybrid', /\bequity savings\b/],
  ['Multi asset', 'Hybrid', /\bmulti asset\b/],
  ['Balanced advantage', 'Hybrid', /\b(?:balanced advantage|dynamic asset allocation|dynamic advantage)\b/],
  ['Balanced hybrid', 'Hybrid', /\bbalanced hybrid\b/],
  ['Aggressive hybrid', 'Hybrid', /\baggressive hybrid\b/],
  ['Conservative hybrid', 'Hybrid', /\bconservative hybrid\b/],
  ['Retirement, children, life cycle', 'Other', /\b(?:retirement|childrens?|pension|life cycle|bhavishya)\b/],
  ['ELSS tax saver', 'Equity', /\b(?:elss|tax saver)\b/],
  ['Large and mid cap', 'Equity', /\blarge (?:cap )?mid cap\b/],
  ['Large cap', 'Equity', /\blarge cap\b/],
  ['Mid cap', 'Equity', /\bmid cap\b/],
  ['Small cap', 'Equity', /\bsmall cap\b/],
  ['Multi cap', 'Equity', /\bmulti cap\b/],
  ['Flexi cap', 'Equity', /\bflexi cap\b/],
  ['Focused', 'Equity', /\bfocused\b/],
  ['Value, contra', 'Equity', /\b(?:value|contra)\b/],
  ['Dividend yield', 'Equity', /\bdividend yield\b/],
  ['Overnight', 'Debt', /\bovernight\b/],
  ['Liquid', 'Debt', /\bliquid\b/],
  ['Money market', 'Debt', /\bmoney market\b/],
  ['Corporate bond', 'Debt', /\bcorporate bond\b/],
  ['Credit risk', 'Debt', /\bcredit risk\b/],
  ['Banking and PSU debt', 'Debt', /\bbanking psu\b/],
  ['Sector debt', 'Debt', /\b(?:sectoral|services) debt\b/],
  ['Gilt', 'Debt', /\bgilt\b/],
  ['Floating rate', 'Debt', /\bfloat(?:er|ing)\b/],
  ['Ultra short term', 'Debt', /\b(?:ultra short|low duration)\b/],
  ['Short term', 'Debt', /\bshort (?:term|duration)\b/],
  ['Medium and long term', 'Debt', /\b(?:medium|long|dynamic) (?:long )?(?:term|duration|bond)\b|\bbond\b/],
];
const SECTOR: [string, FundGroup] = ['Sector and theme', 'Equity'];

const kindCache = new WeakMap<Scheme, [string, FundGroup]>();
export function kindOf(s: Scheme): { kind: string; group: FundGroup } {
  let k = kindCache.get(s);
  if (!k) {
    // Words in order, with the ignored ones gone, so "Large & Mid Cap" and "Large and Midcap" read alike.
    const name = ` ${SAME.reduce((t, [from, to]) => t.replace(from, to), s.name.toLowerCase()).replace(/[^a-z0-9]+/g, ' ').replace(/\b(?:and|fund|to)\b/g, ' ').replace(/\s+/g, ' ')} `;
    const hit = KINDS.find(([, , re]) => re.test(name));
    k = hit ? [hit[0], hit[1]] : SECTOR;
    kindCache.set(s, k);
  }
  return { kind: k[0], group: k[1] };
}

/** The kind of fund typed: "small cap", "elss", "large & mid cap". Null when the words are not just a kind. */
export function kindTyped(text: string): string | null {
  const words = wordsOf(text).join(' ');
  if (!words) return null;
  const same = [...KINDS.map(([k]) => k), SECTOR[0]].find((k) => wordsOf(k).join(' ') === words);
  const hit = KINDS.find(([, , re]) => ` ${words} `.replace(re, '').trim() === '');
  return same ?? hit?.[0] ?? null;
}

// ─── History ────────────────────────────────────────────────────────────────

export interface Navs {
  name: string;
  /** What to type to get this fund again: its name, or its number when the site's list does not have it. */
  ask: string;
  house: string;
  category: string;
  dates: string[];
  nav: number[];
}

const fetched = new Map<string, Navs>();

/**
 * NAVs from mfapi.in, a free public copy of AMFI's records, oldest first. Only the scheme's number is sent. Null when it does not
 * answer or when outside calls are switched off; empty when it has no NAV for those days. `shipped` adds the NAV from the site's
 * own list, which can be some days ahead of mfapi.in.
 */
export async function loadNavs(code: string, shipped: Scheme | null, from = '', to = ''): Promise<Navs | null> {
  const key = `${code}|${from}|${to}`;
  const known = fetched.get(key);
  if (known) return known;
  if (!outsideCallsAllowed()) return null;
  const range = from ? `startDate=${from}${to ? `&endDate=${to}` : ''}` : '';
  const reply = (await askMfapi(`${code}?${range}`)) as { meta?: Record<string, string>; data?: { date: string; nav: string }[] } | null;
  if (!reply) return null;
  const rows = (reply.data || []).map((r) => ({ d: isoDay(r.date), v: Number(r.nav) })).filter((r) => r.v > 0).sort((a, b) => (a.d < b.d ? -1 : 1));
  if (rows.length && shipped && !to && shipped.date > rows[rows.length - 1].d) rows.push({ d: shipped.date, v: shipped.nav });
  // A unit that was split or merged shows as a jump no fund makes in a day; only the NAVs after it can be compared.
  let start = 0;
  for (let i = 1; i < rows.length; i++) if (rows[i].v / rows[i - 1].v > 1.5 || rows[i].v / rows[i - 1].v < 0.6) start = i;
  const held = rows.slice(start);
  const navs: Navs = {
    name: schemeName(reply.meta?.scheme_name || '') || shipped?.name || `Scheme ${code}`,
    ask: shipped?.name ?? code,
    house: reply.meta?.fund_house || '',
    category: reply.meta?.scheme_category || '',
    dates: held.map((r) => r.d),
    nav: held.map((r) => r.v),
  };
  fetched.set(key, navs);
  return navs;
}

/**
 * Mutual fund NAVs. mfapi.in keeps copies of its answers, and a copy first made for another program is one that a browser may not read.
 * The number of the try in the address asks for a copy of our own.
 */
export const askMfapi = (path: string): Promise<unknown> => getJson((turn) => `https://api.mfapi.in/mf/${path}${/\?$/.test(path) ? '' : '&'}web=${turn}`);

/** A free service sometimes leaves a request hanging, and answers the same one at once when it is asked again. */
export async function getJson(address: (turn: number) => string): Promise<unknown> {
  for (const [i, patience] of [2_500, 5_000, 8_000].entries()) {
    // It also turns requests away when too many come at once, which a browser sees as a failed request. A short wait helps.
    if (i) await new Promise((done) => setTimeout(done, 1_000 * i));
    try {
      const res = await fetch(address(i + 1), { signal: AbortSignal.timeout(patience) });
      if (res.ok) return await res.json();
      if (res.status !== 429 && res.status < 500) return null;
    } catch {
      // Ask again.
    }
  }
  return null;
}

/** Runs a job for every item, a few at a time, so a free public service is not flooded. */
export async function inTurns<T, R>(items: T[], atOnce: number, job: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(atOnce, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await job(items[i]);
      }
    }),
  );
  return out;
}

// ─── Sums ───────────────────────────────────────────────────────────────────

/** The same day of the month, some months earlier. For a 31st in a short month the text still sorts after that month's last day. */
export const monthsEarlier = (iso: string, months: number): string => {
  const [y, m, d] = iso.split('-');
  const k = Number(y) * 12 + Number(m) - 1 - months;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}-${d}`;
};

export const daysEarlier = (iso: string, days: number): string => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
};

/** Position of the last NAV on or before a day. Null when the history starts later. */
export function onOrBefore(dates: string[], day: string): number | null {
  let lo = 0;
  let hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= day) lo = mid + 1;
    else hi = mid;
  }
  return lo ? lo - 1 : null;
}

/** Position of the first NAV on or after a day. Null when the history ends earlier. */
export function onOrAfter(dates: string[], day: string): number | null {
  const before = onOrBefore(dates, day);
  if (before != null && dates[before] === day) return before;
  const at = (before ?? -1) + 1;
  return at < dates.length ? at : null;
}

export interface Change {
  /** Total change in %. */
  total: number;
  /** The same as a yearly rate, for anything longer than a year. */
  yearly: number | null;
  from: string;
  start: number;
}

/** The change over the months up to the latest NAV. Null when the history is shorter. */
export function changeOver(h: Pick<Navs, 'dates' | 'nav'>, months: number): Change | null {
  const end = h.dates.length - 1;
  const at = onOrBefore(h.dates, monthsEarlier(h.dates[end], months));
  if (at == null) return null;
  const times = h.nav[end] / h.nav[at];
  return { total: (times - 1) * 100, yearly: months > 12 ? (times ** (12 / months) - 1) * 100 : null, from: h.dates[at], start: at };
}

/** The change over `years` ending on each day of the history, as a yearly rate. */
export function rolling(h: Pick<Navs, 'dates' | 'nav'>, years: number): { t: string; v: number }[] {
  const out: { t: string; v: number }[] = [];
  let at = -1;
  for (let i = 0; i < h.dates.length; i++) {
    const day = monthsEarlier(h.dates[i], 12 * years);
    while (h.dates[at + 1] <= day) at++;
    if (at >= 0) out.push({ t: h.dates[i], v: ((h.nav[i] / h.nav[at]) ** (1 / years) - 1) * 100 });
  }
  return out;
}

/** The yearly rate that turns dated payments into the final value: "XIRR" on a fund statement. Payments are amounts put in. */
export function xirr(paid: { t: string; v: number }[], end: string, value: number): number | null {
  const years = paid.map((p) => (Date.parse(end) - Date.parse(p.t)) / (365 * 86_400_000));
  const worth = (rate: number) => paid.reduce((s, p, i) => s + p.v * (1 + rate) ** years[i], 0);
  let lo = -0.99;
  let hi = 10;
  if (!paid.length || years[0] <= 0 || worth(hi) < value || worth(lo) > value) return null;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (worth(mid) < value) lo = mid;
    else hi = mid;
  }
  return lo * 100;
}

export interface Instalments {
  /** Each payment with its date, and the position in the history its units were bought at. */
  paid: { t: string; v: number; at: number }[];
  units: number;
  value: number;
}

/** Buys units for `amount` on the same day of every month from `first`, at that day's NAV or the next one published, `times` times. */
export function instalments(h: Pick<Navs, 'dates' | 'nav'>, first: string, times: number, amount: number, end = h.dates.length - 1): Instalments {
  const paid: Instalments['paid'] = [];
  let units = 0;
  for (let k = 0; k < times; k++) {
    const at = onOrAfter(h.dates, monthsEarlier(first, -k));
    if (at == null || at > end) break;
    paid.push({ t: h.dates[at], v: amount, at });
    units += amount / h.nav[at];
  }
  return { paid, units, value: units * h.nav[end] };
}

export interface Fall {
  high: string;
  low: string;
  back: string | null;
  pct: number;
}

/** Every fall of more than `over` % from a high, with the day of the low and the day the high was regained. */
export function fallsOver(h: Pick<Navs, 'dates' | 'nav'>, over: number): Fall[] {
  const out: Fall[] = [];
  let top = 0;
  let low = 0;
  const close = (back: number | null) => {
    const pct = (h.nav[low] / h.nav[top] - 1) * 100;
    if (pct <= -over) out.push({ high: h.dates[top], low: h.dates[low], back: back == null ? null : h.dates[back], pct });
  };
  for (let i = 1; i < h.nav.length; i++) {
    if (h.nav[i] >= h.nav[top]) {
      if (low > top) close(i);
      top = i;
      low = i;
    } else if (low === top || h.nav[i] < h.nav[low]) low = i;
  }
  if (low > top) close(null);
  return out.sort((a, b) => a.pct - b.pct);
}

/** About `n` evenly spaced items, always with the last one and those to keep: a chart a phone wide cannot show more. */
export function thin<T>(items: T[], n = 160, keep: (item: T) => boolean = () => false): T[] {
  const step = Math.ceil(items.length / n);
  return step <= 1 ? items : items.filter((item, i) => (items.length - 1 - i) % step === 0 || keep(item));
}
