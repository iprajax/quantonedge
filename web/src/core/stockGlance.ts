import type { LiveFeedsData, MarketPanelData } from '../types';
import { YEAR_SESSIONS } from './priceAlerts';
import { closesOf } from './stockHistory';
import type { UniverseIndex } from './universeLoader';

export interface StockGlance {
  symbol: string;
  name: string;
  date: string;
  close: number;
  /** % change from the close before. */
  move: number | null;
  /** % below the highest close of the last 252 sessions (0 at the high); null without a year of closes. */
  belowHigh: number | null;
  /** Share of the day's volume that was delivered, in %; NSE publishes it, BSE does not. */
  delivery: number | null;
}

/** A stock's latest line for the watchlist. Null when neither the panel nor the stock directory has a price for it. */
export function stockGlance(symbol: string, panel: MarketPanelData, universe?: UniverseIndex | null, feeds?: LiveFeedsData | null): StockGlance | null {
  const u = universe?.bySymbol.get(symbol);
  const { dates, closes } = closesOf(symbol, panel);
  const name = panel.names[symbol] || u?.name || symbol;
  if (!closes.length && !u?.close) return null;
  const date = closes.length ? dates.at(-1)! : u!.ex === 'BSE' ? universe!.bseDate : universe!.asOf;
  const delivery =
    (universe?.asOf === date && u?.delivPct) || (feeds?.deliveryDate === date && feeds.delivery.find((d) => d.symbol === symbol)?.deliveryPct) || null;
  if (!closes.length) return { symbol, name, date, close: u!.close, move: u!.chg, belowHigh: null, delivery };
  const close = closes.at(-1)!;
  const year = closes.slice(-YEAR_SESSIONS);
  return {
    symbol,
    name,
    date,
    close,
    move: closes.length > 1 ? (close / closes.at(-2)! - 1) * 100 : null,
    belowHigh: year.length === YEAR_SESSIONS ? (1 - close / Math.max(...year)) * 100 : null,
    delivery,
  };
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
  const { dates, closes } = closesOf(symbol, panel);
  const at = dates.filter((d) => d <= dataDate).length - 1;
  if (at < 0 || at === dates.length - 1) return null;
  return { symbol, fromDate: dates[at], from: closes[at], toDate: dates.at(-1)!, to: closes.at(-1)! };
}
