import type { CatalogData } from '../types';
import { RECORDED } from '../term/recorded';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';

/** The box that says the website lacks the data is not the chart or table the catalogue describes. */
const saysNone = (b: { type: string; badge?: string }) => b.type === 'verdict' && b.badge === 'Data not available';

/** What a card has to contain for a catalogued chart or table to count as drawn. */
const rendererOf = (b: { type: string; viz?: string }) => (b.type === 'viz' ? b.viz! : `block:${b.type}`);

/**
 * Runs the example of every catalogued chart and table, and returns which of them the card really contains, by example.
 * `quiet` names the examples whose card has nothing to list today (an empty ban list, a screen no stock passes): a chart
 * missing from one of those proves nothing.
 */
export async function drawnBy(catalog: CatalogData, ctx: RunContext): Promise<{ list: Record<string, string[]>; quiet: string[] }> {
  const list: Record<string, string[]> = {};
  const quiet = new Set<string>();
  const cards = new Map<string, Set<string>>();
  for (const v of catalog.visuals) {
    let drawn = cards.get(v.command);
    if (!drawn) {
      const { card } = await runTerminalCommand(v.command, ctx);
      const blocks = card.card?.blocks || [];
      // A general card has a table and a line too, but not the ones the catalogue describes: only its recorded charts count.
      drawn = new Set((card.general ? blocks.filter((b) => b.type === 'viz' && b.caption?.startsWith(RECORDED)) : blocks.filter((b) => !saysNone(b as { type: string; badge?: string }))).map(rendererOf));
      cards.set(v.command, drawn);
      if (card.nothingToday && !card.general) quiet.add(v.command);
    }
    if (drawn.has(v.renderer) && !list[v.command]?.includes(v.renderer)) (list[v.command] ||= []).push(v.renderer);
  }
  return { list, quiet: [...quiet] };
}
