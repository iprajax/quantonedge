import { withWeekday } from './landingData';
import { describeDataFreshness, formatIsoDate, toIstParts } from './marketRefresher';
import { niceDate } from './stockHistory';

export interface DataTime {
  prices: string;
  /** Set when a later trading day has closed since. */
  late: string | null;
  /** When the data build ran, in Indian time. */
  updated: string | null;
}

/** Both times come from the data files. `nowMs` only decides whether the prices are older than the last trading day. */
export function dataTime(asOf: string, builtAt: string | undefined, nowMs: number = Date.now()): DataTime {
  const { fresh, expectedLatest } = describeDataFreshness(asOf, nowMs);
  const at = Date.parse(builtAt || '');
  const t = toIstParts(at);
  return {
    prices: `Closing prices of ${withWeekday(asOf)}`,
    late: fresh ? null : `older than the last trading day, ${withWeekday(expectedLatest)}`,
    updated: Number.isFinite(at)
      ? `data updated ${niceDate(formatIsoDate(t.year, t.month, t.day))}, ${t.hour % 12 || 12}:${String(t.minute).padStart(2, '0')} ${t.hour < 12 ? 'am' : 'pm'} IST`
      : null,
  };
}
