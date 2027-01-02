import type { MarketPanelData } from '../types';
import type { UniverseIndex } from './universeLoader';

/** Closes a trend, risk or value figure needs. With fewer, only the latest price can be shown. */
export const MIN_CLOSES = 15;

/**
 * Whether the shipped files hold enough daily closes of a stock: null until its history file has been loaded, which is
 * only needed for NSE stocks outside the main panel. Stocks listed on BSE alone have a latest price and no history.
 */
export function hasHistory(sym: string, panel?: MarketPanelData | null, universe?: UniverseIndex | null): boolean | null {
  const s = panel?.stocks[sym];
  if (s) return s.close.reduce<number>((n, c) => n + (c ? 1 : 0), 0) >= MIN_CLOSES;
  return universe?.bySymbol.get(sym)?.ex === 'BSE' ? false : null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "1 Jan 2027", or "1 Jan" without the year. */
export function sayDate(iso: string, withYear = true): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`;
}

/** Daily closes with their dates, oldest first. Days without a price are left out. */
export function closesOf(sym: string, panel: MarketPanelData): { dates: string[]; closes: number[] } {
  const dates: string[] = [];
  const closes: number[] = [];
  panel.stocks[sym]?.close.forEach((c, i) => {
    if (!c) return;
    dates.push(panel.dates[i]);
    closes.push(c);
  });
  return { dates, closes };
}
