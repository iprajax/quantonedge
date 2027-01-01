import type { CardBlock } from '../types';

/** Stock and options commands whose question needs data the web version does not carry, and what that data is. */
const NEEDS: [string, RegExp][] = [
  ['quarterly results', /^(flow|results|qoq|yoy|salesgrowth|margintrend|epstrend|profitbridge|costmix|earnvs)$/],
  ['shareholding filings', /^(shareholding|holdtrend|holdmix|fiishift|promotershift|publicfloat|holdvs)$/],
  ['insider-trading disclosures by company', /^(insider|insiderlanes)$/],
  ['earnings-call filings', /^(concall)$/],
  ['P/E history by company', /^(peband|eyield)$/],
  ['dividend records', /^(ddm|divhistory|divgrowth)$/],
  ['daily opens, highs and lows', /^(atr|adx|stoch|cci|mfi|supertrend|heikin|candlestats|rangeexp|rangestats|gapstats|gapcheck|avwap|volprofile|history)$/],
  ['implied volatility by strike', /^(ivsmile|ivsmirk|ivterm|gex)$/],
  ['past F&O positions', /^(oispurts|lotvalue|banstreak|partvol)$/],
];

export function missingDataFor(id: string): string | null {
  return NEEDS.find(([, ids]) => ids.test(id))?.[0] ?? null;
}

/** Put first on the card, so nobody takes the price figures below for the answer. */
export function notOnWebBlock(id: string, subject: string): CardBlock | null {
  const needs = missingDataFor(id);
  if (!needs) return null;
  return {
    type: 'verdict',
    title: `/${id} can't be answered on the web version`,
    badge: 'Data not available',
    tone: 'warn',
    summary: `This question needs ${needs}, which the web version does not have for ${subject}. What follows is the price data it does have.`,
  };
}
