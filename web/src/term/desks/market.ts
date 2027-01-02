import type { CardPayload } from '../../types';
import type { RunContext } from '../terminalEngine';
import { above200Card, adlineCard, dispersionCard, hiloCard, mcclellanCard, participationCard, thrustCard, updownvolCard } from './marketInternals';
import { activeCard, heatmapCard, highsCard, limitsCard, moversCard, preopenCard, pricebandsCard, seriesmixCard, tradesizeCard, turnovertopCard } from './marketMovers';
import { deliveryListCard, delivmapCard, delivscatterCard, tapeCard } from './marketDelivery';
import { breadthCard, briefCard, moodCard, pulseCard, regimeCard } from './marketMood';
import { breadthmapCard, correlationCard, volrankCard, volumeCard, wk52Card } from './marketStocks';
import { isMarketScreen, screenCard } from './marketScreens';

type Answer = (arg: string, ctx: RunContext) => CardPayload | Promise<CardPayload>;

const ANSWERS: Record<string, Answer> = {
  brief: (_, ctx) => briefCard(ctx),
  regime: (_, ctx) => regimeCard(ctx),
  mood: (_, ctx) => moodCard(ctx),
  pulse: (_, ctx) => pulseCard(ctx),
  breadth: (_, ctx) => breadthCard(ctx),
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
  preopen: (_, ctx) => preopenCard(ctx),
  tradesize: tradesizeCard,
  delivery: (arg, ctx) => deliveryListCard('delivery', arg, ctx),
  delivleaders: (arg, ctx) => deliveryListCard('delivleaders', arg, ctx),
  delivdist: (arg, ctx) => deliveryListCard('delivdist', arg, ctx),
  intradaychurn: (arg, ctx) => deliveryListCard('intradaychurn', arg, ctx),
  delivmap: delivmapCard,
  delivscatter: delivscatterCard,
  tape: tapeCard,
  pricebands: (_, ctx) => pricebandsCard(ctx),
  seriesmix: (_, ctx) => seriesmixCard(ctx),
};

/** The daily files lack what these ask about, so a recorded chart, under its own date, is still the closest thing to an answer. */
const KEEPS_RECORDING = new Set(['pricebands', 'seriesmix', 'tradesize']);

/** Cards built whole from the latest close, which an old recorded chart would only contradict. /status is answered by askDesk. */
export function isLiveMarket(id: string): boolean {
  return (Object.hasOwn(ANSWERS, id) && !KEEPS_RECORDING.has(id)) || isMarketScreen(id) || id === 'status';
}

/** Market mood, movers, breadth and stock screens. Null for any other command. */
export async function marketDesk(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  if (isMarketScreen(id)) return screenCard(id, arg, ctx);
  return Object.hasOwn(ANSWERS, id) ? ANSWERS[id](arg.trim(), ctx) : null;
}
