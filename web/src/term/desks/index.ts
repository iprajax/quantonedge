import type { CardPayload } from '../../types';
import type { RunContext } from '../terminalEngine';
import { anomalyDesk } from './anomaly';
import { eventsDesk } from './events';
import { fundsDesk } from './funds';
import { marketDesk } from './market';
import { stockDesk } from './stock';
import { toolsDesk } from './tools';

const DESKS = [marketDesk, eventsDesk, stockDesk, fundsDesk, toolsDesk, anomalyDesk];

/** The first desk that answers a command, asked before any older code. */
export async function deskCard(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  for (const desk of DESKS) {
    const card = await desk(id, arg, ctx);
    if (card) return card;
  }
  return null;
}
