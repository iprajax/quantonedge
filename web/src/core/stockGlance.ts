import { quoteOf, snapOf, type DataCtx } from '../term/kit';
import type { MarketPanelData } from '../types';
import { seriesOf } from './stockHistory';

export interface StockGlance {
  symbol: string;
  name: string;
  date: string;
  /** False when nothing was traded on that date, so the close is an older one repeated. */
  traded: boolean;
  close: number;
  /** % change from the close before. */
  move: number | null;
  /** % below the highest close of the past year (0 at the high); null without a year of closes. */
  belowHigh: number | null;
  /** Share of the day's volume that was delivered, in %; NSE publishes it, BSE does not. */
  delivery: number | null;
}

/** A stock's latest line for the watchlist. Null when neither the price history nor the stock directory has a price for it. */
export function stockGlance(symbol: string, ctx: DataCtx): StockGlance | null {
  const s = snapOf(symbol, ctx);
  const q = quoteOf(symbol, ctx);
  if (q && (!s || (q.traded && q.date > s.date))) {
    return { symbol, name: q.name, date: q.date, traded: q.traded, close: q.close, move: q.traded ? q.chg : null, belowHigh: null, delivery: q.deliveryPct };
  }
  return s && { symbol, name: s.name, date: s.date, traded: true, close: s.last, move: s.r1d, belowHigh: s.distHi52 == null ? null : -s.distHi52, delivery: s.deliveryPct };
}

export interface SinceThen {
  symbol: string;
  fromDate: string;
  from: number;
  toDate: string;
  to: number;
}

/** How a stock's close moved between an old answer's data date and the latest close; null when nothing newer is known. */
export function sinceThen(symbol: string, dataDate: string, panel: MarketPanelData): SinceThen | null {
  const s = seriesOf(panel, symbol);
  const at = s ? s.dates.filter((d) => d <= dataDate).length - 1 : -1;
  if (!s || at < 0 || at === s.dates.length - 1) return null;
  return { symbol, fromDate: s.dates[at], from: s.close[at], toDate: s.dates.at(-1)!, to: s.close.at(-1)! };
}
