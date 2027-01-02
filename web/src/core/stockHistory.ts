import { tradedLength } from '../term/quantMath';
import type { MarketPanelData } from '../types';
import type { UniverseIndex } from './universeLoader';

/** Closes a trend, risk or value figure needs. With fewer, only the latest price can be shown. */
export const MIN_CLOSES = 15;

export interface Series {
  name: string;
  dates: string[];
  close: number[];
  vol: number[];
  /** Zero on every day while only the landing page's first prices are loaded, which carry no traded value. */
  valCr: number[];
}

/**
 * A stock's closes with their dates, oldest first. Ends at the last session it traded in: where a stock stops trading, the
 * files repeat its last close with no volume, and those repeats are not closes.
 */
export function seriesOf(panel: MarketPanelData, sym: string): Series | null {
  const s = panel.stocks[sym.toUpperCase()];
  if (!s) return null;
  const out: Series = { name: s.name || panel.names[sym] || sym, dates: [], close: [], vol: [], valCr: [] };
  const end = tradedLength(s.vol);
  for (let i = 0; i < end; i++) {
    const c = s.close[i];
    if (c == null || !(c > 0)) continue;
    out.dates.push(panel.dates[i]);
    out.close.push(c);
    out.vol.push(s.vol[i] || 0);
    out.valCr.push(s.valCr?.[i] || 0);
  }
  return out.close.length ? out : null;
}

/**
 * Whether the shipped files hold enough daily closes of a stock: null until its history file has been loaded, which is
 * only needed for NSE stocks outside the main panel. Stocks listed on BSE alone have a latest price and no history.
 */
export function hasHistory(sym: string, panel?: MarketPanelData | null, universe?: UniverseIndex | null): boolean | null {
  if (panel?.stocks[sym]) return (seriesOf(panel, sym)?.close.length ?? 0) >= MIN_CLOSES;
  return universe?.bySymbol.get(sym)?.ex === 'BSE' ? false : null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-07" as "7 Dec 2026", or "7 Dec" without the year. */
export function niceDate(iso: string, withYear = true): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`;
}
