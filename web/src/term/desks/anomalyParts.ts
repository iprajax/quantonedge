import type { MoverRow } from '../../types';
import { r2 } from '../format';
import { seriesOf, type DataCtx, type Snap } from '../kit';

/** Small pieces the cards of the detector and strategy commands share. */

/** "1 stock", "1,204 stocks" */
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

/** A stock in a list of movers: its last month as a line, its price, and its change over that month. */
export const monthRow = (s: Snap, sub: string, ctx: DataCtx): MoverRow => ({
  symbol: s.sym,
  sub,
  price: s.last,
  change: s.r1m == null ? null : r2(s.r1m),
  spark: seriesOf(ctx.panel, s.sym)?.close.slice(-22),
});

/** How many stocks are listed one by one before the rest are only named. */
export const LISTED = 10;

/** "Also: A, B, C and 12 more." for the stocks after those listed. Empty when there are none. */
export function alsoNote(symbols: string[], listed = LISTED, named = 40): string {
  const rest = symbols.slice(listed);
  return rest.length ? `Also: ${rest.slice(0, named).join(', ')}${rest.length > named ? ` and ${rest.length - named} more` : ''}.` : '';
}
