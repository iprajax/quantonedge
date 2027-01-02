import type { LiveFeedsData } from '../types';

type Deal = LiveFeedsData['bulkDeals'][number];

/** Bulk and block deals together, largest first. NSE reports a large trade in both lists; it is one trade and is counted once. */
export function allDeals(feeds: Pick<LiveFeedsData, 'bulkDeals' | 'blockDeals'>): Deal[] {
  const key = (d: Deal) => [d.symbol, d.client, d.buy, d.qty, d.price].join('|');
  const bulk = new Set(feeds.bulkDeals.map(key));
  return [...feeds.bulkDeals, ...feeds.blockDeals.filter((d) => !bulk.has(key(d)))].sort((a, b) => b.valueCr - a.valueCr);
}
