export function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** For a chart that rounds its own labels: a figure rounded to two decimals here and to one there reads 31.9 beside a 31.8 in the text. */
export const r4 = (v: number): number => Math.round(v * 1e4) / 1e4;

type Maybe = number | null | undefined;
const missing = (v: Maybe): v is null | undefined => v == null || !Number.isFinite(v);

const formatters = new Map<string, Intl.NumberFormat>();
/** Kept, because making one costs far more than using it and a card can need thousands of numbers. */
function formatter(least: number, most: number): Intl.NumberFormat {
  const key = `${least}|${most}`;
  let made = formatters.get(key);
  if (!made) formatters.set(key, (made = new Intl.NumberFormat('en-IN', { minimumFractionDigits: least, maximumFractionDigits: most })));
  return made;
}

export function num(v: Maybe, digits = 2): string {
  if (missing(v)) return '—';
  const abs = Math.abs(v);
  const s = formatter(abs >= 1000 ? 0 : digits, abs >= 1000 ? 2 : digits).format(abs);
  return v < 0 ? `−${s}` : s;
}

export function inr(v: Maybe): string {
  if (missing(v)) return '—';
  const sign = v < 0 ? '−' : '';
  return `${sign}₹${num(Math.abs(v), Math.abs(v) >= 1000 ? 0 : 2)}`;
}

export function shortInr(v: Maybe): string {
  if (missing(v)) return '—';
  const sign = v < 0 ? '−₹' : '₹';
  const a = Math.abs(v);
  if (a >= 1e7) return `${sign}${(a / 1e7).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\.00$/, '')} Cr`;
  if (a >= 1e5) return `${sign}${(a / 1e5).toFixed(2).replace(/\.00$/, '')} L`;
  return `${sign}${Math.round(a).toLocaleString('en-IN')}`;
}

export function pct(v: Maybe, digits = 1): string {
  if (missing(v)) return '—';
  // A move too small for one decimal keeps a second: "−0.02%", not "−0.0%".
  const size = Math.abs(v).toFixed(Math.abs(v) < 0.05 ? Math.max(digits, 2) : digits);
  return `${Number(size) === 0 ? '' : v > 0 ? '+' : '−'}${size}%`;
}

/** A percentage that is a level, not a change: "24.1%". */
export function level(v: Maybe, digits = 1): string {
  return missing(v) ? '—' : `${v.toFixed(digits)}%`;
}

export function toneOf(v: Maybe): 'up' | 'down' | '' {
  if (missing(v)) return '';
  if (v > 0.01) return 'up';
  if (v < -0.01) return 'down';
  return '';
}
