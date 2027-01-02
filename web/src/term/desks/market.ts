import type { CardPayload } from '../../types';
import type { RunContext } from '../terminalEngine';
import { isMarketScreen, screenCard } from './marketScreens';

/** Market mood, movers, breadth and stock screens. Null for any other command. */
export async function marketDesk(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  if (isMarketScreen(id)) return screenCard(id, arg, ctx);
  return null;
}
