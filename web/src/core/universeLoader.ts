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

/** Shards in memory, kept per panel: a sync installs a new panel object, which starts without them. */
const shardsByPanel = new WeakMap<MarketPanelData, Map<string, Promise<ShardPayload | null>>>();

function shardsOf(panel: MarketPanelData): Map<string, Promise<ShardPayload | null>> {
  let m = shardsByPanel.get(panel);
  if (!m) shardsByPanel.set(panel, (m = new Map()));
  return m;
}

/** The leading stocks that ship in the panel. Opening any other stock never changes this list. */
export function coreSymbols(panel: MarketPanelData): string[] {
  return Object.keys(panel.stocks).filter((s) => !panel.stocks[s].lookedUp);
}

export function shardKeyFor(sym: string): string {
  const ch = (sym || '').trim().slice(0, 1).toUpperCase();
  return ch >= 'A' && ch <= 'Z' ? ch : '0';
}

export function parseUniverseData(raw: UniverseData): UniverseIndex {
  const list: UniverseStock[] = [];
  const bySymbol = new Map<string, UniverseStock>();
  const byBseCode = new Map<string, UniverseStock>();
  const namesMap: Record<string, string> = {};
  const fundAt = (raw.fields || []).indexOf('fund');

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
      ...(fundAt >= 0 ? { fund: Boolean(Number(r[fundAt])) } : {}),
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

/** Adds one stock's history to the panel. Matched by date, not position: the two files can cover different sessions for a while. */
function addToPanel(sym: string, shard: ShardPayload, panel: MarketPanelData): void {
  const sd = shard.stocks?.[sym];
  if (!sd) return;
  const at = new Map(panel.dates.map((d, i) => [d, i]));
  const offset = Math.max(0, Number(sd.o || 0));
  const close: (number | null)[] = new Array(panel.dates.length).fill(null);
  const vol: number[] = new Array(panel.dates.length).fill(0);
  const valCr: number[] = new Array(panel.dates.length).fill(0);
  for (let i = 0; i < sd.c.length; i++) {
    const to = at.get(shard.dates[offset + i]);
    if (to == null) continue;
    const c = sd.c[i];
    const v = sd.v[i] || 0;
    close[to] = c;
    vol[to] = v;
    valCr[to] = c && v ? Math.round(((c * v) / 1e7) * 100) / 100 : 0;
  }
  panel.stocks[sym] = { name: sd.n || sym, lookedUp: true, close, vol, valCr };
  panel.names[sym] = sd.n || sym;
}

/**
 * One letter's file of 3-year histories: the saved copy when it is as new as the panel, else a download. The date in the
 * address keeps the browser from handing back yesterday's file. An older file is used only when nothing newer can be had,
 * and is then neither saved nor remembered, so the next question asks again.
 */
async function fetchShard(key: string, panel: MarketPanelData): Promise<ShardPayload | null> {
  const url = `./data/history/${key}.json`;
  const cache = typeof caches === 'undefined' ? null : await caches.open(SHARD_CACHE_NAME).catch(() => null);
  const saved = (await cache?.match(url).then((r) => r?.json()).catch(() => null)) as ShardPayload | null | undefined;
  if (saved && saved.asOf >= panel.asOf) return saved;
  try {
    const res = await fetch(`${url}?v=${panel.asOf}`);
    if (!res.ok) return saved ?? null;
    const copy = res.clone();
    const data = (await res.json()) as ShardPayload;
    if (data.asOf >= panel.asOf) await cache?.put(url, copy).catch(() => undefined); // no space left: memory still has it
    return data;
  } catch {
    return saved ?? null;
  }
}

function loadShard(key: string, panel: MarketPanelData): Promise<ShardPayload | null> {
  const loaded = shardsOf(panel);
  const known = loaded.get(key);
  if (known) return known;
  const task = fetchShard(key, panel).then((data) => {
    if (!data || data.asOf < panel.asOf) loaded.delete(key);
    return data;
  });
  loaded.set(key, task);
  return task;
}

/** Makes sure the panel has this stock's history, loading its letter's file if needed. False when none is held for it. */
export async function ensureSymbolHistory(sym: string, panel: MarketPanelData): Promise<boolean> {
  const clean = (sym || '').trim().toUpperCase();
  if (!clean) return false;
  const key = shardKeyFor(clean);
  const have = panel.stocks[clean];
  if (have && (!have.lookedUp || shardsOf(panel).has(key))) return true;
  const shard = await loadShard(key, panel);
  if (shard) addToPanel(clean, shard, panel);
  return Boolean(panel.stocks[clean]);
}

export function getLoadedShardCount(panel: MarketPanelData): number {
  return shardsOf(panel).size;
}

/** How many letter files are saved in this browser. */
export async function getCachedShardCount(): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  try {
    const cache = await caches.open(SHARD_CACHE_NAME);
    return (await cache.keys()).length;
  } catch {
    return 0;
  }
}

/** Saves every letter's 3-year histories in this browser, so any NSE stock opens offline. Counts only files that are really saved. */
export async function cacheAllHistoryShards(
  panel: MarketPanelData,
  onProgress?: (done: number, total: number, shard: string) => void,
): Promise<{ cached: number; totalStocks: number }> {
  let totalStocks = 0;
  for (const [i, key] of ALL_SHARDS.entries()) {
    const shard = await fetchShard(key, panel);
    totalStocks += Object.keys(shard?.stocks || {}).length;
    onProgress?.(i + 1, ALL_SHARDS.length, key);
  }
  return { cached: await getCachedShardCount(), totalStocks };
}
