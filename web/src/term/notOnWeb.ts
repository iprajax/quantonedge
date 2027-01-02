import type { CardBlock } from '../types';

/** Stock commands whose question needs data the web version does not carry, and what that data is. */
const NEEDS: [string, RegExp][] = [
  ['quarterly results', /^(flow|qoq|yoy|salesgrowth|margintrend|epstrend|profitbridge|costmix|earnvs)$/],
  ['shareholding filings', /^(shareholding|holdtrend|holdmix|fiishift|promotershift|publicfloat|holdvs)$/],
  ['insider-trading disclosures by company', /^(insider|insiderlanes)$/],
  ['earnings-call filings', /^(concall)$/],
  ['P/E history by company', /^(peband|eyield)$/],
  ['dividend records', /^(ddm|divhistory|divgrowth)$/],
];

export function missingDataFor(id: string): string | null {
  return NEEDS.find(([, ids]) => ids.test(id))?.[0] ?? null;
}

/** The box that says what is missing. It comes first, so nobody takes the figures below it for the answer. */
export const missingBlock = (title: string, summary: string): CardBlock => ({ type: 'verdict', title, badge: 'Data not available', tone: 'warn', summary });
