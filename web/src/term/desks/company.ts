import type { CardPayload } from '../../types';
import type { RunContext } from '../terminalEngine';

/** Answers the commands this desk has rebuilt. Null hands the command on to the older code. */
export async function companyDesk(_id: string, _arg: string, _ctx: RunContext): Promise<CardPayload | null> {
  return null;
}
