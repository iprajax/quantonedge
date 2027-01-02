/**
 * Persistent Browser Cache API layer for static & live-synced market JSON payloads.
 * - Eliminates repeat GCS origin fetches for returning visitors when data is fresh.
 * - Persists freshly synced `market_panel.json` & `live_feeds.json` under a `synced-live` slot
 *   and always prefers whichever copy has the newer date and, for the same date, the later build,
 *   so page reloads never go back to older data.
 */

// v3: prices are split-adjusted from here on, so copies saved by an earlier version must not be reused.
const DATA_CACHE_NAME = 'quantonedge-static-data-v3';

/** Orders two sets of prices: by date, then by when they were built, since a date's prices can be corrected later. */
export function panelStamp(p: { asOf?: string; panelAsOf?: string; panelBuiltAt?: string }): string {
  return `${p.asOf || p.panelAsOf || ''}|${p.panelBuiltAt || ''}`;
}

/** When the server built this. A browser refresh moves the feeds' `generatedAt`, and then `builtAt` keeps the server's. */
function builtAt(r: Record<string, unknown>): string {
  return String(r.panelBuiltAt || r.builtAt || r.generatedAt || '');
}

function extractFreshnessStamp(obj: unknown): string {
  if (!obj || typeof obj !== 'object') return '';
  const r = obj as Record<string, unknown>;
  const day = r.asOf || r.deliveryDate;
  return typeof day === 'string' && day ? `${day}|${builtAt(r)}` : builtAt(r);
}

/** Whether saved data is at least as new as the version asked for, which is a date, a build time or just a label. */
function covers(data: unknown, versionTag: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}/.test(versionTag)) return true;
  return (versionTag.length === 10 ? extractFreshnessStamp(data).slice(0, 10) : builtAt(data as Record<string, unknown>)) >= versionTag;
}

export async function putCachedJson<T>(url: string, data: T, versionTag = 'synced-live'): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(DATA_CACHE_NAME);
    const cacheKey = `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(versionTag)}`;
    const body = JSON.stringify(data);
    const res = new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
    await cache.put(cacheKey, res);
  } catch {
    // ignore private browsing / quota limits
  }
}

export async function readCachedJson<T>(url: string, versionTag = 'synced-live'): Promise<T | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(DATA_CACHE_NAME);
    const cacheKey = `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(versionTag)}`;
    const hit = await cache.match(cacheKey);
    if (hit && hit.ok) return (await hit.json()) as T;
  } catch {
    // ignore
  }
  return null;
}

/** Saves the new copy and removes the ones saved for earlier dates. */
async function replaceSaved(cache: Cache, url: string, cacheKey: string, res: Response): Promise<void> {
  try {
    await cache.put(cacheKey, res);
    const keep = [cacheKey, `${url}${url.includes('?') ? '&' : '?'}v=synced-live`].map((k) => new URL(k, location.href).href);
    for (const k of await cache.keys(url, { ignoreSearch: true })) if (!keep.includes(k.url)) await cache.delete(k);
  } catch {
    // ignore private browsing / quota limits
  }
}

export async function fetchCachedJson<T>(url: string, versionTag = 'latest'): Promise<T> {
  const cacheKey = `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(versionTag)}`;
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(DATA_CACHE_NAME);
      const [syncedHit, verHit] = await Promise.all([
        cache.match(`${url}${url.includes('?') ? '&' : '?'}v=synced-live`),
        cache.match(cacheKey),
      ]);
      const syncedData = syncedHit && syncedHit.ok ? ((await syncedHit.json()) as T) : null;
      const verData = verHit && verHit.ok ? ((await verHit.json()) as T) : null;

      if (syncedData && verData) {
        return extractFreshnessStamp(syncedData) >= extractFreshnessStamp(verData) ? syncedData : verData;
      }
      if (verData) return verData;
      if (syncedData && covers(syncedData, versionTag)) return syncedData;

      const res = await fetch(cacheKey).catch(() => null); // the date in the address keeps the browser from reusing an older copy
      if (!res?.ok) {
        const older = await cache.match(url, { ignoreSearch: true }); // offline: the last saved copy, under its own date
        if (older) return (await older.json()) as T;
        throw new Error(res ? `HTTP ${res.status} for ${url}` : `Could not reach ${url}`);
      }
      const clone = res.clone();
      const fresh = (await res.json()) as T;
      void replaceSaved(cache, url, cacheKey, clone);
      if (syncedData && extractFreshnessStamp(syncedData) > extractFreshnessStamp(fresh)) {
        return syncedData;
      }
      return fresh;
    } catch {
      // Fall through to plain fetch if Cache API is blocked (private browsing)
    }
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return (await res.json()) as T;
}

/** Which of these history files (by letter) are saved in this browser for the session `asOf`. Reads only the start of each. */
export async function savedHistoryLetters(letters: string[], asOf: string): Promise<string[]> {
  if (typeof caches === 'undefined') return [];
  const saved = await Promise.all(
    letters.map(async (k) => {
      const reader = (await caches.match(`./data/history/${k}.json`).catch(() => undefined))?.body?.getReader();
      const head = new TextDecoder().decode((await reader?.read())?.value);
      void reader?.cancel();
      return head.slice(0, 200).includes(`"asOf":"${asOf}"`);
    }),
  );
  return letters.filter((_, i) => saved[i]);
}

/** Frees the space used by copies an older version of the app saved. */
export async function dropOldCaches(): Promise<void> {
  if (typeof caches === 'undefined') return;
  await Promise.all(
    ['quantonedge-static-data-v1', 'quantonedge-static-data-v2', 'qoe-history-shards-v1'].map((name) => caches.delete(name).catch(() => false)),
  );
}

export async function clearStaticDataCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(DATA_CACHE_NAME);
    await dropOldCaches();
  } catch {
    // ignore
  }
}
