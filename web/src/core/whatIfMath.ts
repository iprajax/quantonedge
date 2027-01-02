/**
 * 1:1 TypeScript port of Android's Stock.kt, Projection.kt, Dreams.kt & docs/whatif.js.
 * Indian number formatting (1,23,45,678), selling charges and capital-gains tax,
 * benchmark comparisons, regret calculator, Desi units & Masala/Light/Serious tone quips.
 */

export type QuipTone = 'MASALA' | 'LIGHT' | 'SERIOUS';
export type TaxKind = 'LTCG' | 'STCG' | 'SLAB';

function groupIndian(intPart: string): string {
  if (intPart.length <= 3) return intPart;
  const last3 = intPart.slice(-3);
  const rest = intPart
    .slice(0, -3)
    .split('')
    .reverse()
    .join('')
    .match(/.{1,2}/g)!
    .join(',')
    .split('')
    .reverse()
    .join('');
  return `${rest},${last3}`;
}

export function formatIndian(v: number, decimals = 0): string {
  const s = Math.abs(v).toFixed(decimals);
  const [i, f] = s.split('.');
  const neg = v < 0 && /[1-9]/.test(s);
  return `${neg ? '−' : ''}${groupIndian(i)}${decimals > 0 ? '.' + f : ''}`;
}

export function formatInrCompact(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? '−₹' : '₹';
  if (a >= 1e7) return `${sign}${formatIndian(a / 1e7, 2).replace(/\.00$/, '')} Cr`;
  if (a >= 1e5) return `${sign}${(a / 1e5).toFixed(2).replace(/\.00$/, '')} L`;
  return `${sign}${formatIndian(a, 0)}`;
}

export function formatSignedInr(v: number, compact = false): string {
  const sign = v < 0 ? '−' : '+';
  return sign + (compact ? formatInrCompact(Math.abs(v)) : `₹${formatIndian(Math.abs(v), 0)}`);
}

export function formatPct(p: number): string {
  const a = Math.abs(p);
  const body = a % 1 === 0 ? String(a) : a.toFixed(1);
  return `${p < 0 ? '−' : p > 0 ? '+' : ''}${body}%`;
}

export interface DreamProjection {
  pct: number;
  basePrice: number;
  price: number;
  qty: number;
  cost: number;
  now: number;
  value: number;
  profit: number;
  vsNow: number;
  profitPct: number;
}

export function projectMove(opts: {
  qty: number;
  avgPrice: number;
  ltp: number;
  movePct: number;
  fromAvg?: boolean;
}): DreamProjection {
  const { qty, avgPrice, ltp, movePct, fromAvg = false } = opts;
  const basePrice = fromAvg ? avgPrice : ltp;
  const price = basePrice * (1 + movePct / 100);
  const cost = qty * avgPrice;
  const now = qty * ltp;
  const value = qty * price;
  const profit = value - cost;
  return {
    pct: movePct,
    basePrice,
    price,
    qty,
    cost,
    now,
    value,
    profit,
    vsNow: value - now,
    profitPct: cost !== 0 ? (profit / cost) * 100 : 0,
  };
}

/**
 * What every calculator assumes until a figure is typed, in one place so all cards agree. Shares and inflation are round guesses; the
 * others are published rates, each with its date. Update the date with the rate.
 */
/** The newest monthly consumer inflation here: that month's prices against the same month a year before. Update all of it together. */
export const LATEST_CPI = { rate: 6.17, month: 'Nov 2026', year: 2026, source: 'MoSPI' };
export const ASSUMED = { shares: 12, mixed: 8, inflation: 6, ppf: 7.1, savings: 2.5 };
export const ASSUMED_WHY = {
  shares: 'A round guess, not a forecast',
  mixed: 'A round guess for a mix of shares and deposits',
  inflation: `A round guess: it was ${LATEST_CPI.rate}% in the year to ${LATEST_CPI.month} (${LATEST_CPI.source})`,
  ppf: 'Government rate, Oct to Dec 2026',
  savings: 'SBI rate since 15 Jun 2025',
  fd: 'SBI rate for this length, from 15 Dec 2026',
};

/** SBI rates for deposits under ₹3 crore from 15 Dec 2026, each up to (not including) that many days. */
const FD_RATES: [number, number][] = [[46, 3.05], [91, 5], [180, 5.2], [211, 5.65], [365, 5.9], [730, 6.5], [1095, 6.65], [1825, 6.3], [Infinity, 6.05]];
export const fdRate = (years: number): number => FD_RATES.find(([below]) => years * 365.25 < below)![1];

/** A deposit grows every three months, as Indian banks count it. */
export const fdValue = (invested: number, years: number, rate = fdRate(years)): number => invested * Math.pow(1 + rate / 400, years * 4);

/** Worth of ₹1 paid at the start of every month, at a yearly rate applied as a twelfth each month. */
export const perRupee = (yearly: number, months: number) => {
  const i = yearly / 1200;
  return i === 0 ? months : ((Math.pow(1 + i, months) - 1) / i) * (1 + i);
};
/** Worth of ₹1 put in once, at the same monthly rate. */
export const once = (yearly: number, months: number) => Math.pow(1 + yearly / 1200, months);

/** The same money at each published rate, and what it must become just to keep up with prices. */
export function benchmarkRows(invested: number, years: number, fd = fdRate(years)) {
  const at = (rate: number) => invested * Math.pow(1 + rate / 100, years);
  return [
    { name: 'Bank FD', rate: fd, value: fdValue(invested, years, fd), why: ASSUMED_WHY.fd },
    { name: 'PPF', rate: ASSUMED.ppf, value: at(ASSUMED.ppf), why: ASSUMED_WHY.ppf },
    { name: 'Savings', rate: ASSUMED.savings, value: at(ASSUMED.savings), why: ASSUMED_WHY.savings },
    { name: 'Price rise', rate: ASSUMED.inflation, value: at(ASSUMED.inflation), why: ASSUMED_WHY.inflation },
  ];
}

// ─── Tax on shares ──────────────────────────────────────────────────────────

/** The rules below are those of this year. Budget 2026 left the rates as they were. */
export const TAX_YEAR = '2026-27';
export const TAX_SOURCE = 'Income-tax Act 2025, sections 72, 196 and 198, for tax year 2026-27';
export const LTCG_EXEMPT = 125000;
export const LTCG_RATE = 12.5;
export const STCG_RATE = 20;
/** Health and education cess, added to every income tax. */
export const CESS = 4;
/** What a depository charges a seller, per company and day. This is one large broker's figure; others differ by a few rupees. */
export const DP_CHARGE = 15.34;

const STT_RATE = 0.001;

export function sellCharges(sellValue: number): number {
  if (sellValue <= 0) return 0;
  const txn = sellValue * 0.0000297;
  const sebi = (sellValue * 10) / 1e7;
  const gst = (txn + sebi) * 0.18;
  return sellValue * STT_RATE + txn + sebi + gst + DP_CHARGE;
}

/** Tax with cess on a gain from which the charges that may be deducted are already taken. Surcharge (income above ₹50 lakh) is left out. */
export function capitalGainsTax(gain: number, kind: TaxKind, slab = 30): number {
  if (gain <= 0) return 0;
  const before = kind === 'LTCG' ? (Math.max(0, gain - LTCG_EXEMPT) * LTCG_RATE) / 100 : (gain * (kind === 'STCG' ? STCG_RATE : slab)) / 100;
  return before * (1 + CESS / 100);
}

/** The share-transaction tax may not be deducted from a capital gain; it may when trading is the person's business (SLAB). */
export function inHandAfterTax(gain: number, sellValue: number, kind: TaxKind, slab = 30): {
  charges: number;
  stt: number;
  tax: number;
  inHand: number;
  taxable: number;
} {
  const charges = sellCharges(sellValue);
  const stt = Math.max(0, sellValue) * STT_RATE;
  const taxable = Math.max(0, gain - (kind === 'SLAB' ? charges : charges - stt));
  const tax = capitalGainsTax(taxable, kind, slab);
  return { charges, stt, tax, inHand: gain - charges - tax, taxable };
}

export function yearsToGoal(now: number, goal: number, ratePct: number): number | null {
  if (now <= 0 || ratePct <= 0) return null;
  if (goal <= now) return 0;
  return Math.log(goal / now) / Math.log(1 + ratePct / 100);
}

export function formatYears(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v < 1 / 12) return 'under a month';
  if (v < 1) return `${Math.ceil(v * 12)} months`;
  return `${v.toFixed(1).replace(/\.0$/, '')} yrs`;
}

export function regretCalc(qty: number, pastPrice: number, ltp: number) {
  const paid = qty * pastPrice;
  const now = qty * ltp;
  const gain = now - paid;
  return { qty, paid, now, gain, gainPct: paid > 0 ? (gain / paid) * 100 : 0 };
}

export interface DesiItem {
  one: string;
  many: string;
  emoji: string;
  price: number;
}

export const DESI_ITEMS: DesiItem[] = [
  { one: 'cutting chai', many: 'cutting chais', emoji: '☕', price: 15 },
  { one: 'plate of biryani', many: 'plates of biryani', emoji: '🍛', price: 300 },
  { one: 'Ballia → Sealdah ticket on Bhrigu Express', many: 'Ballia → Sealdah tickets on Bhrigu Express', emoji: '🚆', price: 1200 },
  { one: 'family trip to Ballia on Pawan Express (3AC)', many: 'family trips to Ballia on Pawan Express (3AC)', emoji: '🚂', price: 18000 },
  { one: 'bhains for the village', many: 'bhainses for the village', emoji: '🐃', price: 90000 },
  { one: 'plot in Ballia', many: 'plots in Ballia', emoji: '🌾', price: 600000 },
  { one: 'plot in Jhumri Telaiya', many: 'plots in Jhumri Telaiya', emoji: '🏡', price: 1200000 },
  { one: 'big fat Indian wedding', many: 'big fat Indian weddings', emoji: '💍', price: 5000000 },
  { one: 'Mumbai 1BHK (Virar side)', many: 'Mumbai 1BHKs (Virar side)', emoji: '🏢', price: 12000000 },
  { one: 'private island (imaginary)', many: 'private islands (imaginary)', emoji: '🏝️', price: 500000000 },
];

export function describeDesiUnits(amount: number): string | null {
  const a = Math.abs(amount);
  const base = DESI_ITEMS[0];
  if (a < base.price) return null;
  const fits = DESI_ITEMS.slice(1).filter((i) => i.price <= a);
  const big = fits.length ? fits[fits.length - 1] : null;
  const count = (n: number, it: DesiItem) => `${formatIndian(n, 0)} ${n === 1 ? it.one : it.many} ${it.emoji}`;
  const parts: string[] = [];
  if (big) parts.push(count(Math.floor(a / big.price), big));
  parts.push(count(Math.floor(a / base.price), base));
  return `≈ ${parts.join('  ·  ')}${amount < 0 ? ' less' : ''}`;
}

export function quipFor(gain: number, pct: number, tone: QuipTone): string | null {
  if (tone === 'SERIOUS') return null;
  if (tone === 'LIGHT') {
    if (gain < 0 && pct <= -20) return "A deep dip — still a paper loss until you sell.";
    if (gain < 0) return 'A dip, not a verdict. Prices move both ways.';
    if (gain < 500) return 'A small start. Small gains compound.';
    if (pct < 5) return 'Steady — still close to fixed-deposit territory.';
    if (pct < 15) return 'Solid — ahead of most savings options.';
    if (pct < 30) return 'A strong move. Good time to revisit your written plan calmly.';
    if (pct < 100) return 'An excellent run. This is where a written plan helps most.';
    return 'Doubled — remember, it is notional until you sell.';
  }
  if (gain < 0 && pct <= -20) return 'Notional loss hai, dil pe mat lo. Dil bhi notional hai. 💔';
  if (gain < 0) return "Relax — it's only a loss if you sell. Or open Kite. 🙈";
  if (gain < 500) return 'Itne mein ek cutting chai aur do Parle-G. Party kab hai? ☕';
  if (pct < 5) return 'FD wale uncle abhi bhi has rahe hain. 👴';
  if (pct < 15) return 'Sharma ji ke bete se thoda kam, par chalega. 📈';
  if (pct < 30) return 'Ab Ballia mein plot ki baat shuru karo. 🌾';
  if (pct < 100) return 'Rishtedaar ab tips maangne aayenge. Phone silent pe rakho. 📵';
  return "Paisa double! Warren Buffett is taking notes. (He isn't.) 🧓";
}

export function fdQuip(beatFd: boolean, tone: QuipTone): string | null {
  if (tone === 'SERIOUS') return null;
  if (tone === 'LIGHT') {
    return beatFd
      ? 'Ahead of a fixed deposit — the extra equity risk has paid off so far.'
      : 'A fixed deposit would have done better over this period. Worth knowing.';
  }
  return beatFd
    ? 'FD wale uncle chupchaap apni passbook dekh rahe hain. 👴📒'
    : 'FD wale uncle: "Maine kaha tha na?" 👴☝️';
}

const SUM_UNIT = String.raw`(?:hundred|thousand|haza+r|lakhs?|lacs?|lakhon|crores?|cr|million|mn|billion|bn|k|l|m)`;
const RUPEES = String.raw`(?:rupees|rupa(?:ye|ya|iya|iye|y)|rs|inr)`;
const NUMBER_WORD = String.raw`(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|half|ek|do|teen|chaar|paanch|das|bees|pachaas|sau)`;
const BIG_UNIT = String.raw`(?:hundred|thousand|haza+r|lakhs?|lacs?|crores?|million|billion)`;
/** Sums in words: "fifty thousand rupees", "two and a half lakh". */
const SUM_IN_WORDS = new RegExp(String.raw`\b(?:a\s+)?${NUMBER_WORD}(?:[\s-]+(?:and|a|${NUMBER_WORD}|${BIG_UNIT}))*?[\s-]+(?:${BIG_UNIT}(?:[\s-]+(?:${NUMBER_WORD}|${BIG_UNIT}))*(?:\s+(?:of\s+)?${RUPEES})?|${RUPEES})\b`, 'gi');
const SUM_AFTER_RUPEES = new RegExp(String.raw`(?:₹|\b${RUPEES}\.?)\s*\d[\d,]*(?:\.\d+)?(?:\s*${SUM_UNIT}\b)*(?:\/-)?`, 'gi');
const SUM_BEFORE_RUPEES = new RegExp(String.raw`\b\d[\d,]*(?:\.\d+)?\s*(?:${SUM_UNIT}\s*)*${RUPEES}\b`, 'gi');

/** Takes emails, PAN, Aadhaar, card and phone numbers, rupee amounts and long numbers out of the words a web search sends. */
export function sanitizeWebQuery(q: string): string {
  return q
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, ' ')
    .replace(/\b[a-z]{5}\d{4}[a-z]\b/gi, ' ')
    .replace(/(\+91[\s-]*|\b0|\b)[6-9]\d{4}[\s-]?\d{5}\b/g, ' ')
    // Twelve or sixteen digits in groups of four, unless they are years.
    .replace(/\b(?!(?:(?:19|20)\d\d[\s-]){2})\d{4}([\s-])\d{4}\1\d{4}(?:\1\d{4})?\b/g, ' ')
    .replace(SUM_AFTER_RUPEES, ' ')
    .replace(SUM_BEFORE_RUPEES, ' ')
    .replace(SUM_IN_WORDS, ' ')
    .replace(/\b\d[\d,]*(\.\d+)?(\s*(lakhs?|lacs?|crores?|cr|thousand|k|l)\b)+/gi, ' ')
    .replace(/\b\d{1,2}(,\d{2})*,\d{3}\b/g, ' ')
    .replace(/\b[\d,]*\d{5,}[\d,]*\b/g, ' ')
    .replace(/["<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}
