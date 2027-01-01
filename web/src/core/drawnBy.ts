import type { CatalogData } from '../types';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';

/** What a card has to contain for a catalogued chart or table to count as drawn. */
const rendererOf = (b: { type: string; viz?: string }) => (b.type === 'viz' ? b.viz! : `block:${b.type}`);

/**
 * Runs the example of every catalogued chart and table, and returns which of them the card really contains, by command.
 * `quiet` names the commands whose card has nothing to list today (an empty ban list, a screen no stock passes): a chart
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
      drawn = new Set((card.card?.blocks || []).map(rendererOf));
      cards.set(v.command, drawn);
      if (card.nothingToday) quiet.add(v.cmd);
    }
    if (drawn.has(v.renderer) && !list[v.cmd]?.includes(v.renderer)) (list[v.cmd] ||= []).push(v.renderer);
  }
  return { list, quiet: [...quiet] };
}
