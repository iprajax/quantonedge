import type { MarketPanelData, UniverseData, UniverseStock } from '../types';

export interface UniverseIndex {
  asOf: string;
  bseDate: string;
  nseCount: number;
  bseOnlyCount: number;
  total: number;
  coreCount: number;
  list: UniverseStock[];
  bySymbol: Map<string, UniverseStock>;
  byBseCode: Map<string, UniverseStock>;
  namesMap: Record<string, string>;
}

interface ShardPayload {
  shard: string;
  asOf: string;
  dates: string[];
  stocks: Record<
    string,
    {
      n: string;
      o: number;
      c: (number | null)[];
      v: number[];
    }
  >;
}

// v2: prices are split-adjusted from here on.
const SHARD_CACHE_NAME = 'qoe-history-shards-v2';
export const ALL_SHARDS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''), '0'];

const loadedShards = new Set<string>();
const inflightShards = new Map<string, Promise<boolean>>();

export function shardKeyFor(sym: string): string {
  const ch = (sym || '').trim().slice(0, 1).toUpperCase();
  return ch >= 'A' && ch <= 'Z' ? ch : '0';
}

export function parseUniverseData(raw: UniverseData): UniverseIndex {
  const list: UniverseStock[] = [];
  const bySymbol = new Map<string, UniverseStock>();
  const byBseCode = new Map<string, UniverseStock>();
  const namesMap: Record<string, string> = {};

  for (const r of raw.rows || []) {
    const sym = String(r[0] || '').toUpperCase();
    if (!sym) continue;
    const item: UniverseStock = {
      sym,
      name: String(r[1] || sym),
      ex: (r[2] === 'NSE+BSE' || r[2] === 'BSE' ? r[2] : 'NSE') as UniverseStock['ex'],
      bseCode: String(r[3] || ''),
      close: Number(r[4] || 0),
      chg: Number(r[5] || 0),
      vol: Number(r[6] || 0),
      valCr: Number(r[7] || 0),
      delivPct: Number(r[8] || 0),
      sector: String(r[9] || ''),
      shard: String(r[10] || shardKeyFor(sym)),
    };
    list.push(item);
    bySymbol.set(sym, item);
    if (item.bseCode) byBseCode.set(item.bseCode, item);
    namesMap[sym] = item.name;
  }

  return {
    asOf: raw.asOf || '',
    bseDate: raw.bseDate || '',
    nseCount: raw.nseCount || list.filter((x) => x.ex !== 'BSE').length,
    bseOnlyCount: raw.bseOnlyCount || list.filter((x) => x.ex === 'BSE').length,
    total: raw.total || list.length,
    coreCount: raw.coreCount || 520,
    list,
    bySymbol,
    byBseCode,
    namesMap,
  };
}

function hydrateShardIntoPanel(shard: ShardPayload, panel: MarketPanelData): number {
  const nDays = panel.dates.length;
  // Matched by date, not position: the two files can cover different sessions for a while after a refresh.
  const at = new Map(panel.dates.map((d, i) => [d, i]));
  const slot = shard.dates.map((d) => at.get(d) ?? -1);
  let added = 0;
  for (const [sym, sd] of Object.entries(shard.stocks || {})) {
    if (panel.stocks[sym]) continue;
    const offset = Math.max(0, Number(sd.o || 0));
    const close: (number | null)[] = new Array(nDays).fill(null);
    const vol: number[] = new Array(nDays).fill(0);
    const valCr: number[] = new Array(nDays).fill(0);
    for (let i = 0; i < sd.c.length; i++) {
      const to = slot[offset + i] ?? -1;
      if (to < 0) continue;
      const c = sd.c[i];
      const v = sd.v[i] || 0;
      close[to] = c;
      vol[to] = v;
      valCr[to] = c && v ? Math.round(((c * v) / 1e7) * 100) / 100 : 0;
    }
    panel.stocks[sym] = { name: sd.n || sym, close, vol, valCr };
    panel.names[sym] = sd.n || sym;
    added++;
  }
  return added;
}

/**
 * Lazy-loads the A-Z static 3-year history shard for any NSE stock outside the Nifty 500 core panel.
 * Deduplicates in-flight fetches and persists fetched shards in browser Cache API for instant offline reuse.
 */
export async function ensureHistoryShard(shard: string, panel: MarketPanelData): Promise<boolean> {
  const key = shardKeyFor(shard);
  if (loadedShards.has(key)) return true;
  const inflight = inflightShards.get(key);
  if (inflight) return inflight;

  const task = (async () => {
    const url = `./data/history/${key}.json`;
    try {
      let data: ShardPayload | null = null;
      if (typeof caches !== 'undefined') {
        try {
          const cache = await caches.open(SHARD_CACHE_NAME);
          const hit = await cache.match(url);
          if (hit) {
            const parsed = (await hit.json()) as ShardPayload;
            if (parsed?.asOf === panel.asOf) {
              data = parsed;
            }
          }
        } catch {
          // ignore cache read issues
        }
      }

      if (!data) {
        const res = await fetch(url);
        if (!res.ok) return false;
        const clone = res.clone();
        data = (await res.json()) as ShardPayload;
        if (typeof caches !== 'undefined') {
          try {
            const cache = await caches.open(SHARD_CACHE_NAME);
            await cache.put(url, clone);
          } catch {
            // quota exceeded — in-memory still works
          }
        }
      }

      if (data?.stocks) {
        hydrateShardIntoPanel(data, panel);
        loadedShards.add(key);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      inflightShards.delete(key);
    }
  })();

  inflightShards.set(key, task);
  return task;
}

export async function ensureSymbolHistory(sym: string, panel: MarketPanelData): Promise<boolean> {
  const clean = (sym || '').trim().toUpperCase();
  if (!clean) return false;
  if (panel.stocks[clean]) return true;
  await ensureHistoryShard(shardKeyFor(clean), panel);
  return Boolean(panel.stocks[clean]);
}

export function getLoadedShardCount(): number {
  return loadedShards.size;
}

export async function getCachedShardCount(): Promise<number> {
  if (typeof caches === 'undefined') return loadedShards.size;
  try {
    const cache = await caches.open(SHARD_CACHE_NAME);
    const keys = await cache.keys();
    return keys.length;
  } catch {
    return loadedShards.size;
  }
}

/** Downloads and caches all 27 A-Z 3-year shards locally for 100% offline access to all 3,450+ NSE stocks. */
export async function cacheAllHistoryShards(
  panel: MarketPanelData,
  onProgress?: (done: number, total: number, shard: string) => void,
): Promise<{ cached: number; totalStocks: number }> {
  let done = 0;
  for (const sh of ALL_SHARDS) {
    await ensureHistoryShard(sh, panel);
    done++;
    onProgress?.(done, ALL_SHARDS.length, sh);
  }
  return { cached: done, totalStocks: Object.keys(panel.stocks).length };
}
