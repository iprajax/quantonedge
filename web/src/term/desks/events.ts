import type { CardPayload } from '../../types';
import type { RunContext } from '../terminalEngine';
import { type Cards, istDay, withDates } from './eventsData';
import { DATE_CARDS } from './eventsDates';
import { DEAL_CARDS } from './eventsDeals';
import { FILING_CARDS } from './eventsFilings';
import { MARKET_CARDS } from './eventsMarket';
import { NEWS_CARDS } from './eventsNews';
import { RESULT_CARDS } from './eventsResults';
import { SURVEIL_CARDS } from './eventsSurveil';

const CARDS: Cards = { ...DATE_CARDS, ...RESULT_CARDS, ...FILING_CARDS, ...SURVEIL_CARDS, ...DEAL_CARDS, ...NEWS_CARDS, ...MARKET_CARDS };

/** Commands answered from today's feeds; askDesk has /holidays. A recorded chart beside them would be about another day. */
export const EVENT_COMMANDS = new Set([...Object.keys(CARDS), 'holidays']);

/** News, filings, the regulator, deals, corporate actions and the calendar. Null hands the command on. */
export async function eventsDesk(id: string, arg: string, ctx: RunContext, nowMs = Date.now()): Promise<CardPayload | null> {
  const card = (await CARDS[id]?.({ id, arg, ctx: await withDates(ctx), nowMs, today: istDay(nowMs) })) ?? null;
  // The badge on a card reads this date as a market close. News of a Saturday has none.
  return card?._dataDate && card._dataDate > ctx.panel.asOf ? { ...card, _dataDate: ctx.panel.asOf } : card;
}
