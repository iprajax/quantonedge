/**
 * Browser-Local Semantic/Exact Response Cache for On-Edge AI.
 * Replays repeat educational, conceptual, or data-grounded replies in <5 ms
 * (0 GPU/CPU work). An answer is found again only for the same question on the same market `dataDate`, with the
 * same model, profile, notes and facts. Strictly browser-local (`localStorage` LRU).
 */

export interface CachedAiReply {
  key: string;
  text: string;
  /** False when there were no facts to check the rupee figures against. */
  checked: boolean;
  removedLines: number;
  preset: string;
  dataDate: string;
  createdAt: number;
  hits: number;
}

const LS_CACHE_KEY = 'kp_web_v1_ai_resp_cache';
const MAX_ENTRIES = 36;
const TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function normalizeKeyPart(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9₹%]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 180);
}

/** A short fingerprint of everything else the answer was made from. The time of day is left out, or no answer would be found again. */
function fingerprint(context: string): string {
  let h = 5381;
  for (const ch of context.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b/gi, '')) h = (Math.imul(h, 33) ^ ch.charCodeAt(0)) >>> 0;
  return h.toString(36);
}

export function buildAiCacheKey(opts: {
  prompt: string;
  preset: string;
  persona: string;
  dataDate: string;
  mode: 'chat' | 'fast_json';
  /** The system prompt, the turn's notes and the facts sent with the question. */
  context?: string;
}): string {
  return `${opts.mode}|${opts.preset}|${opts.persona}|${opts.dataDate}|${fingerprint(opts.context || '')}|${normalizeKeyPart(opts.prompt)}`;
}

function readAll(): CachedAiReply[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LS_CACHE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeAll(entries: CachedAiReply[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LS_CACHE_KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
  } catch {
    // storage full — degrade silently
  }
}

export function lookupAiCache(key: string, nowMs = Date.now()): CachedAiReply | null {
  const all = readAll();
  const hit = all.find((e) => e.key === key && nowMs - e.createdAt <= TTL_MS);
  if (!hit) return null;
  hit.hits = (hit.hits || 0) + 1;
  // Move to front (LRU)
  writeAll([hit, ...all.filter((e) => e.key !== key)]);
  return hit;
}

export function storeAiCache(entry: Omit<CachedAiReply, 'createdAt' | 'hits'>, nowMs = Date.now()): void {
  if (!entry.text || entry.text.trim().length < 12) return;
  const all = readAll().filter((e) => e.key !== entry.key && nowMs - e.createdAt <= TTL_MS);
  all.unshift({
    ...entry,
    createdAt: nowMs,
    hits: 0,
  });
  writeAll(all);
}

export function clearAiCache(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(LS_CACHE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Compacts verbose multi-line NSE/BSE desk context into token-efficient pipe format
 * (~35-40% fewer prefill tokens while keeping every ₹ figure intact for NumberGuard!).
 */
export function compactDeskContext(raw: string): string {
  if (!raw.trim()) return '';
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) =>
      line
        .replace(/Session IST Clock:\s*/i, 'NOW:')
        .replace(/Expected latest trading day:\s*/i, 'EXP_DAY:')
        .replace(/3Y NSE & BSE Panel last updated:\s*/i, 'PANEL:')
        .replace(/Exchange Feeds last updated:\s*/i, 'FEEDS:')
        .replace(/Recent headlines:\s*/i, 'NEWS:')
        .replace(/\s{2,}/g, ' '),
    )
    .join('\n');
}
