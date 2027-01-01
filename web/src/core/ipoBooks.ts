import type { IpoBook, LiveFeedsData } from '../types';
import { formatIsoDate, toIstParts } from './marketRefresher';

export interface IpoPipeline {
  open: IpoBook[];
  upcoming: IpoBook[];
  awaiting: IpoBook[];
}

/** Sorts NSE's IPO list by what is true today in India, so a closed issue is never shown as open even if the list is old. */
export function ipoPipeline(feeds: LiveFeedsData | null | undefined, nowMs: number = Date.now()): IpoPipeline {
  const p = toIstParts(nowMs);
  const today = formatIsoDate(p.year, p.month, p.day);
  const listed = new Set((feeds?.ipo?.listed || []).map((x) => x.symbol));
  const out: IpoPipeline = { open: [], upcoming: [], awaiting: [] };
  for (const b of feeds?.ipo?.books || []) {
    if (listed.has(b.symbol)) continue;
    if (b.start > today) out.upcoming.push(b);
    else if (b.end >= today) out.open.push(b);
    else out.awaiting.push(b);
  }
  return out;
}
