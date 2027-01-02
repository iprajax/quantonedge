import { spanStart } from '../term/quantMath';
import type { IndexEntry, IpoFeed, MarketPanelData } from '../types';
import { niceDate } from './stockHistory';

/** The market scan (/anomalies) runs this many detectors (STANDARD_SCAN in algoRouter.ts); naming a stock runs the whole library. Checked by qa-landing.test.ts. */
export const MARKET_SCAN_DETECTORS = 10;
/** `ALGO_FAMILIES.length`, kept here so the first download does not need the library. Checked by qa-landing.test.ts. */
export const ALGO_FAMILY_COUNT = 13;

/** Figures of the last session, each with the date it belongs to. Written by scripts/landing-core.mjs. */
export interface MarketFacts {
  breadth?: { date: string; up: number; down: number; flat: number };
  /** Net cash-market buying, ₹ crore. */
  flows?: { date: string; fii: number; dii: number };
  fiiFutures?: { date: string; longPct: number; net: number };
  /** BSE Ltd's last reported quarter (202609), with its owners' profit in ₹ crore, and how many companies' results are held. */
  results?: { symbol: string; quarter: number; profitCr: number; companies: number };
  /** `date` is the session the ban applies to. */
  foBan?: { date: string; symbols: string[] };
  ipo?: Pick<IpoFeed, 'asOf' | 'pricesAsOf' | 'books' | 'stats'>;
}

/** landing_core.json */
export interface LandingCore {
  asOf: string;
  /** The version of the price files to load, as in market_panel.json. */
  panelBuiltAt?: string;
  /** When the data build that wrote these files ran (data_version.json). */
  generatedAt?: string;
  /** NSE holidays from `asOf` on, so that a closed market is not taken for late data. */
  holidays?: string[];
  universeCount?: number;
  dates: string[];
  indices: Record<string, IndexEntry>;
  /** A year of closes and volumes only; the full price file has the rest. */
  stocks: Record<string, Pick<MarketPanelData['stocks'][string], 'close' | 'vol'>>;
  facts?: MarketFacts;
  counts?: { visuals?: number; commands?: number; strategies?: number; screens?: number; scanStocks?: number };
  /** Tells this file from the full one where either can be the prices in hand. */
  _isLandingCore: true;
}

export type PriceWindow = '1M' | '3M' | '6M' | '1Y';

export interface ClosePoint {
  t: string;
  c: number;
}

/** Real closes over a period counted as the cards count it (spanStart), or all of them for a younger stock. The first point's date says from when. */
export function closesOver(dates: readonly string[], closes: readonly (number | null)[] | undefined, tf: PriceWindow): { points: ClosePoint[]; returnPct: number } | null {
  const all: ClosePoint[] = [];
  closes?.forEach((c, i) => {
    if (c != null && c > 0 && dates[i]) all.push({ t: dates[i], c });
  });
  if (all.length < 2) return null;
  const points = all.slice(spanStart(all.map((p) => p.t), tf) ?? 0);
  return { points, returnPct: (points[points.length - 1].c / points[0].c - 1) * 100 };
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Fri 1 Jan 2027" */
export const withWeekday = (iso: string) => `${DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${niceDate(iso)}`;

/** "−₹684 Cr", as the /fiidii card writes it. */
export function croreText(v: number): string {
  return `${v < 0 ? '−' : '+'}₹${Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr`;
}
