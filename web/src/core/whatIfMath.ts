/**
 * 1:1 TypeScript port of Android's Stock.kt, Projection.kt, Dreams.kt & docs/whatif.js.
 * Exact Indian number formatting (1,23,45,678), STT/SEBI/GST/DP/LTCG(12.5%)/STCG(20%) tax math,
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
  if (a >= 1e7) return `${sign}${(a / 1e7).toFixed(2).replace(/\.00$/, '')} Cr`;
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

export const DEFAULT_BENCH_RATES = {
  savings: 3.0,
  fd: 6.75,
  ppf: 7.1,
  gold: 11.4,
  nifty: 12.2,
  inflation: 5.4,
};

export function benchmarkRows(invested: number, years: number, rates = DEFAULT_BENCH_RATES) {
  const y = Math.max(0.25, years);
  return [
    { name: 'Savings Account', emoji: '🏦', rate: rates.savings, value: invested * Math.pow(1 + rates.savings / 100, y) },
    { name: 'Bank FD', emoji: '🧾', rate: rates.fd, value: invested * Math.pow(1 + rates.fd / 100, y) },
    { name: 'PPF', emoji: '📮', rate: rates.ppf, value: invested * Math.pow(1 + rates.ppf / 100, y) },
    { name: 'Gold', emoji: '🪙', rate: rates.gold, value: invested * Math.pow(1 + rates.gold / 100, y) },
    { name: 'Nifty 50', emoji: '📈', rate: rates.nifty, value: invested * Math.pow(1 + rates.nifty / 100, y) },
    { name: 'Inflation', emoji: '🛒', rate: rates.inflation, value: invested * Math.pow(1 + rates.inflation / 100, y) },
  ];
}

export const LTCG_EXEMPT = 125000;

export function sellCharges(sellValue: number): number {
  if (sellValue <= 0) return 0;
  const stt = sellValue * 0.001;
  const txn = sellValue * 0.0000297;
  const sebi = (sellValue * 10) / 1e7;
  const gst = (txn + sebi) * 0.18;
  return stt + txn + sebi + gst + 15.34;
}

export function capitalGainsTax(gain: number, kind: TaxKind): number {
  if (gain <= 0) return 0;
  if (kind === 'LTCG') return Math.max(0, gain - LTCG_EXEMPT) * 0.125;
  if (kind === 'STCG') return gain * 0.2;
  return gain * 0.3;
}

export function inHandAfterTax(gain: number, sellValue: number, kind: TaxKind): {
  charges: number;
  tax: number;
  inHand: number;
  taxable: number;
} {
  const charges = sellCharges(sellValue);
  const taxable = Math.max(0, gain - charges);
  const tax = capitalGainsTax(taxable, kind);
  const inHand = gain - charges - tax;
  return { charges, tax, inHand, taxable };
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

/** Takes emails, PAN and phone numbers, rupee amounts and long numbers out of the words a web search sends. */
export function sanitizeWebQuery(q: string): string {
  return q
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, ' ')
    .replace(/\b[a-z]{5}\d{4}[a-z]\b/gi, ' ')
    .replace(/(\+91[\s-]*|\b0|\b)[6-9]\d{4}[\s-]?\d{5}\b/g, ' ')
    .replace(/(₹|\brs\.?|\binr)\s*\d[\d,]*(\.\d+)?(\s*(lakhs?|lacs?|crores?|cr|thousand|million|mn|billion|bn|k|l|m)\b)?(\/-)?/gi, ' ')
    .replace(/\b\d[\d,]*(\.\d+)?\s*((lakhs?|lacs?|crores?|cr|thousand|million|billion|k|l)\s*)?(rupees|rs|inr)\b/gi, ' ')
    .replace(/\b\d[\d,]*(\.\d+)?\s*(lakhs?|lacs?|crores?|cr|thousand|k|l)\b/gi, ' ')
    .replace(/\b\d{1,2}(,\d{2})*,\d{3}\b/g, ' ')
    .replace(/\b[\d,]*\d{5,}[\d,]*\b/g, ' ')
    .replace(/["<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}
