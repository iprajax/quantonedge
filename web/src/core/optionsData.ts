import { fetchCachedJson } from './dataCache';

/** [strike, call OI, call OI change, call close, put OI, put OI change, put close]; a close is null when it did not trade. */
export type StrikeRow = [number, number, number, number | null, number, number, number | null];

export interface OptionExpiry {
  expiry: string;
  pcr: number;
  maxPain: number;
  callOi: number;
  putOi: number;
  callWall: number;
  putWall: number;
  strikes: StrikeRow[];
  /** [level, what open options would be worth there in ₹ crore]; the lowest point is max pain. */
  pain: [number, number][];
}

export interface OptionsData {
  asOf: string;
  source: string;
  /** `expiries` holds prices for the nearest ones, `expiryDates` every expiry NSE lists. */
  chains: Record<string, { spot: number; expiries: OptionExpiry[]; expiryDates?: string[] }>;
}

/** End-of-day option chains, downloaded only when an options command asks for them. Null if they cannot be loaded. */
export async function loadOptions(buildTag: string): Promise<OptionsData | null> {
  try {
    const d = await fetchCachedJson<OptionsData>('./data/options.json', buildTag);
    return d?.chains ? d : null;
  } catch {
    return null;
  }
}
