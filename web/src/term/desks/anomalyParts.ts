import { indexIn } from '../../core/stockLookup';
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

/** Groups people name that are not one index or sector. */
const WIDER: Record<string, string[]> = { psu: ['Nifty PSE'], largecap: ['Nifty 50', 'Nifty Next 50'], 'large cap': ['Nifty 50', 'Nifty Next 50'] };

/** The sector or index that the longest run of these words names, with its stocks and the words on either side of it. */
export function groupNamed(typed: string, ctx: DataCtx): { name: string; members: string[]; before: string; after: string } | null {
  const { indexMembers, sectorMembers } = ctx.panel;
  const words = typed.toLowerCase().split(/\s+/);
  for (let size = words.length; size > 0; size--) {
    for (let at = 0; at + size <= words.length; at++) {
      const phrase = words.slice(at, at + size).join(' ');
      const name = indexIn(phrase, ctx.panel) || Object.keys(sectorMembers).find((k) => k.toLowerCase() === phrase);
      const names = WIDER[phrase.replace('-', ' ')] || (name ? [name] : []);
      const members = names.flatMap((k) => indexMembers?.[k] || sectorMembers[k] || []);
      if (members.length) return { name: names.join(' or '), members, before: words.slice(0, at).join(' '), after: words.slice(at + size).join(' ') };
    }
  }
  return null;
}
