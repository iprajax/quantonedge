import type { CardPayload } from '../../types';
import type { RunContext } from '../terminalEngine';
import { anomalyDesk } from './anomaly';
import { askDesk } from './askDesk';
import { companyDesk } from './company';
import { eventsDesk } from './events';
import { fundsDesk } from './funds';
import { marketDesk } from './market';
import { sectorDesk } from './sector';
import { stockDesk } from './stock';
import { toolsDesk } from './tools';

/** askDesk answers plain questions (is the market open, why did it move), so it is asked first. */
const DESKS = [askDesk, marketDesk, sectorDesk, eventsDesk, stockDesk, companyDesk, fundsDesk, toolsDesk, anomalyDesk];

/** The card of the first desk that answers a command, or null for a command no desk knows. */
export async function deskCard(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  // "/constructor" is a property of every lookup table, not a command.
  if (id in {}) return null;
  for (const desk of DESKS) {
    const card = await desk(id, arg, ctx);
    if (card) return card;
  }
  return null;
}
