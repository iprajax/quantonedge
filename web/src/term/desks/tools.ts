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

/** Calculators, learning, help, and the cards about what this browser holds. Null hands the command on to the older code. */
export async function toolsDesk(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  if (SAVED_COMMANDS.has(id)) return buildSavedCard(id, arg, ctx);
  return CARDS[id]?.(arg, ctx) ?? null;
}
