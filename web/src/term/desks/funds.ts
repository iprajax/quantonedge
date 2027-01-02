import type { CardPayload } from '../../types';
import type { RunContext } from '../terminalEngine';
import { etfCard } from './fundsEtf';
import { ivCard } from './fundsIv';
import { fundListCard } from './fundsLists';
import { macroCard } from './fundsMacro';
import { optionsCard } from './fundsOptions';
import { positionsCard } from './fundsPositions';
import { schemeCard } from './fundsSchemes';
import { sumsCard } from './fundsSums';
import { worldCard } from './fundsWorld';

/** Options and futures, funds and macro: one file for each. */
export async function fundsDesk(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  for (const desk of [optionsCard, ivCard, positionsCard, schemeCard, fundListCard, etfCard, macroCard, worldCard, sumsCard]) {
    const card = await desk(id, arg, ctx);
    // A card does not offer itself, except to try again when something did not load.
    const self = `/${id} ${arg}`.trim();
    if (card) return card.card?.tone === 'warn' ? card : { ...card, pills: card.pills?.filter((p) => p !== self) };
  }
  return null;
}

/**
 * Cards that are whole as they are, or that put their recorded charts where they belong, with a line saying so. Recordings
 * are added by themselves only to the others, when one is about exactly what was asked.
 */
export const PLACES_OWN_CHARTS: ReadonlySet<string> = new Set([
  'optionchain', 'pcr', 'maxpain', 'straddle', 'oichange', 'oiladder', 'oiwall', 'oishift', 'strikeheat', 'expiries', 'expmove', 'ivsmile', 'ivsmirk', 'ivterm', 'gex',
  'partoi', 'partvol', 'foban', 'banstreak', 'oispurts', 'lotvalue', 'expiryweek', 'vix', 'voldays',
  'amfi', 'mfcat', 'amcmap', 'etfs', 'etfmap', 'sgb', 'cashpark', 'tergap', 'rupeecost',
  'fx', 'fxboard', 'gdp', 'inflation', 'macroclock', 'macroboard', 'indiaworld', 'reserves', 'tradebal',
  'global', 'globalheat', 'usindia', 'emvsindia', 'globalcorr', 'assetquilt', 'crossasset', 'assetcorr', 'bankniftyratio', 'sectorcycles', 'itfx',
  'riskon', 'riskmeter', 'commodities', 'metals', 'crypto', 'yields', 'yieldcurve', 'crudeinr', 'dollarpulse',
]);
