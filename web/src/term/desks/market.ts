import type { CardPayload } from '../../types';
import type { RunContext } from '../terminalEngine';
import { above200Card, adlineCard, dispersionCard, hiloCard, mcclellanCard, participationCard, thrustCard, updownvolCard } from './marketInternals';
import { limitsCard, pricebandsCard } from './marketBands';
import { borrowedCard } from './marketBorrowed';
import { activeCard, heatmapCard, highsCard, moversCard, seriesmixCard, turnovertopCard } from './marketMovers';
import { deliveryListCard, delivmapCard, delivscatterCard, tapeCard } from './marketDelivery';
import { breadthCard, briefCard, moodCard, pulseCard, regimeCard } from './marketMood';
import { breadthmapCard, correlationCard, volrankCard, volumeCard, wk52Card } from './marketStocks';
import { isMarketScreen, screenCard } from './marketScreens';
import { tradesizeCard } from './marketTrades';
import { preopenCard } from './marketSession';
import { wholeMarketNote } from './marketShared';

type Answer = (arg: string, ctx: RunContext) => CardPayload | Promise<CardPayload>;

const ANSWERS: Record<string, Answer> = {
  brief: (_, ctx) => briefCard(ctx),
  regime: (_, ctx) => regimeCard(ctx),
  mood: (_, ctx) => moodCard(ctx),
  pulse: (_, ctx) => pulseCard(ctx),
  breadth: breadthCard,
  adline: adlineCard,
  hilo: hiloCard,
  above200: above200Card,
  thrust: thrustCard,
  mcclellan: mcclellanCard,
  updownvol: updownvolCard,
  dispersion: dispersionCard,
  participation: participationCard,
  breadthmap: breadthmapCard,
  volrank: volrankCard,
  wk52: wk52Card,
  volume: volumeCard,
  correlation: correlationCard,
  movers: moversCard,
  active: activeCard,
  turnovertop: turnovertopCard,
  heatmap: heatmapCard,
  highs: (arg, ctx) => highsCard(arg, ctx, wk52Card),
  bands: (arg, ctx) => limitsCard('bands', arg, ctx),
  circuits: (arg, ctx) => limitsCard('circuits', arg, ctx),
  borrowed: borrowedCard,
  preopen: preopenCard,
  tradesize: tradesizeCard,
  delivery: (arg, ctx) => deliveryListCard('delivery', arg, ctx),
  delivleaders: (arg, ctx) => deliveryListCard('delivleaders', arg, ctx),
  delivdist: (arg, ctx) => deliveryListCard('delivdist', arg, ctx),
  intradaychurn: (arg, ctx) => deliveryListCard('intradaychurn', arg, ctx),
  delivmap: delivmapCard,
  delivscatter: delivscatterCard,
  tape: tapeCard,
  pricebands: pricebandsCard,
  seriesmix: (_, ctx) => seriesmixCard(ctx),
};

/** Always about the whole market, whatever is typed after them, with the commands that answer for one stock and for one sector. */
const WHOLE_MARKET: Record<string, [string, string]> = {
  brief: ['ta', 'breadth'],
  regime: ['ta', 'above200'],
  mood: ['ta', 'breadth'],
  pulse: ['ta', 'heatmap'],
  seriesmix: ['active', 'active'],
};

/** Built whole from the latest close, so an old recorded chart would only contradict the card. /status is answered by askDesk. */
export const isLiveMarket = (id: string) => Object.hasOwn(ANSWERS, id) || isMarketScreen(id) || id === 'status';

/** Market mood, movers, breadth and stock screens. Null for any other command. */
export async function marketDesk(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  if (isMarketScreen(id)) return screenCard(id, arg, ctx);
  if (!Object.hasOwn(ANSWERS, id)) return null;
  const made = await ANSWERS[id](arg.trim(), ctx);
  if (!Object.hasOwn(WHOLE_MARKET, id) || !arg.trim() || !made.card) return made;
  return { ...made, card: { ...made.card, blocks: [...(await wholeMarketNote(arg, ...WHOLE_MARKET[id], ctx)), ...(made.card.blocks || [])] } };
}
