import type { CardPayload } from '../../types';
import { SAVED_COMMANDS, buildSavedCard } from '../savedCards';
import type { RunContext } from '../terminalEngine';
import { SITE } from './toolsHelp';
import { PLANS } from './toolsPlans';
import { PRICES } from './toolsPrices';
import { SAVING } from './toolsSaving';
import { TAXES } from './toolsTax';
import { FOLLOWED } from './toolsWatch';

const CARDS: Record<string, (arg: string, ctx: RunContext) => CardPayload | Promise<CardPayload>> = { ...SAVING, ...PLANS, ...PRICES, ...TAXES, ...FOLLOWED, ...SITE };

/** Keeps "₹3.63 L" on one line in the narrow columns of a phone. */
function unbroken(c: CardPayload): CardPayload {
  for (const b of c.card?.blocks || []) {
    if (b.type === 'table') for (const r of b.rows) r.cells = r.cells.map((x) => x?.replace(/^([−+]?₹[\d.,]+) (L|Cr)$/, '$1\u00a0$2'));
  }
  return c;
}

/** Calculators, learning, help, and the cards about what this browser holds. Null hands the command on to the older code. */
export async function toolsDesk(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  if (SAVED_COMMANDS.has(id)) return buildSavedCard(id, arg, ctx);
  const card = await CARDS[id]?.(arg, ctx);
  return card ? unbroken(card) : null;
}
