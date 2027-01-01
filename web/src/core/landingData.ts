import type { IndexEntry, IpoFeed, MarketPanelData } from '../types';

/** The market scan (/anomalies) picks this many detectors; naming a stock runs the whole library. Checked by qa-landing.test.ts. */
export const MARKET_SCAN_DETECTORS = 10;
/** `ALGO_FAMILIES.length`, kept here so the first download does not need the library. Checked by qa-landing.test.ts. */
export const ALGO_FAMILY_COUNT = 13;

/** Figures of the last session, each with the date it belongs to. Written by scripts/landing-core.mjs. */
export interface MarketFacts {
  breadth?: { date: string; up: number; down: number; flat: number };
  /** Net cash-market buying, ₹ crore. */
  flows?: { date: string; fii: number; dii: number };
  fiiFutures?: { date: string; longPct: number; net: number };
  /** `date` is the session the ban applies to. */
  foBan?: { date: string; symbols: string[] };
  ipo?: Pick<IpoFeed, 'asOf' | 'pricesAsOf' | 'books' | 'stats'>;
}

/** landing_core.json */
export interface LandingCore {
  asOf: string;
  universeCount?: number;
  dates: string[];
  indices: Record<string, IndexEntry>;
  stocks: MarketPanelData['stocks'];
  facts?: MarketFacts;
  counts?: { visuals?: number; commands?: number; scanStocks?: number };
}

export type PriceWindow = '1M' | '3M' | '6M' | '1Y';
const WINDOW_MONTHS: Record<PriceWindow, number> = { '1M': 1, '3M': 3, '6M': 6, '1Y': 12 };

/** The same day of the month, `months` earlier; the last day of that month when it is shorter. */
export function monthsBefore(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m - months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

export interface ClosePoint {
  t: string;
  c: number;
}

/** Real closes from the last one on or before the same date `tf` ago, up to the latest. */
export function closesOver(dates: readonly string[], closes: readonly (number | null)[] | undefined, tf: PriceWindow): { points: ClosePoint[]; returnPct: number } | null {
  const all: ClosePoint[] = [];
  closes?.forEach((c, i) => {
    if (c != null && c > 0 && dates[i]) all.push({ t: dates[i], c });
  });
  if (all.length < 2) return null;
  const from = monthsBefore(all[all.length - 1].t, WINDOW_MONTHS[tf]);
  let start = 0;
  for (let i = 0; i < all.length - 1 && all[i].t <= from; i++) start = i;
  const points = all.slice(start);
  return { points, returnPct: (points[points.length - 1].c / points[0].c - 1) * 100 };
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "1 Jan 2027", or "Fri 1 Jan 2027" with the weekday. */
export function dayText(iso: string, weekday = false): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${weekday ? `${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ` : ''}${d} ${MONTHS[m - 1]} ${y}`;
}

/** "−₹684 Cr", as the /fiidii card writes it. */
export function croreText(v: number): string {
  return `${v < 0 ? '−' : '+'}₹${Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr`;
}
