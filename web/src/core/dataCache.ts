/**
 * Persistent Browser Cache API layer for static & live-synced market JSON payloads.
 * - Eliminates repeat GCS origin fetches for returning visitors when data is fresh.
 * - Persists freshly synced `market_panel.json` & `live_feeds.json` under a `synced-live` slot
 *   and always prefers whichever copy has the NEWER `asOf` / `deliveryDate` / `generatedAt`
 *   so page reloads NEVER bounce back to older bundled data!
 */

// v3: prices are split-adjusted from here on, so copies saved by an earlier version must not be reused.
const DATA_CACHE_NAME = 'quantonedge-static-data-v3';

function extractFreshnessStamp(obj: unknown): string {
  if (!obj || typeof obj !== 'object') return '';
  const r = obj as Record<string, unknown>;
  if (typeof r.asOf === 'string' && r.asOf) return r.asOf;
  if (typeof r.deliveryDate === 'string' && r.deliveryDate) {
    const gen = typeof r.generatedAt === 'string' ? r.generatedAt : '';
    return `${r.deliveryDate}|${gen}`;
  }
  if (typeof r.generatedAt === 'string' && r.generatedAt) return r.generatedAt;
  return '';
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
      if (syncedData) {
        // Also compare against versionTag if versionTag is an ISO date newer than syncedData
        const sStamp = extractFreshnessStamp(syncedData).slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(versionTag) || sStamp >= versionTag) {
          return syncedData;
        }
      }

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
