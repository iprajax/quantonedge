/**
 * Client-side loader & BM25/keyword search for the 500 community strategy screens
 * extracted from Android's Strategy Knowledge Bank (web/public/data/knowledge_bank.json).
 * Zero backend · lazy-loaded once on demand and cached in memory.
 */
export interface KnowledgeScreen {
  name: string;
  query: string;
  themes: string[];
  url?: string;
}

export interface KnowledgeBankData {
  source: string;
  count: number;
  screens: KnowledgeScreen[];
}

let cachedBank: KnowledgeBankData | null = null;
let inflight: Promise<KnowledgeBankData> | null = null;

export async function loadKnowledgeBank(): Promise<KnowledgeBankData> {
  if (cachedBank) return cachedBank;
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const res = await fetch('./data/knowledge_bank.json');
      if (res.ok) {
        const json = (await res.json()) as KnowledgeBankData;
        if (Array.isArray(json.screens)) {
          cachedBank = json;
          return json;
        }
      }
    } catch {
      // Fallback for non-browser / test environments
    }
    cachedBank = { source: 'Knowledge Bank', count: 0, screens: [] };
    return cachedBank;
  })();

  return inflight;
}

export function getCachedKnowledgeBank(): KnowledgeBankData | null {
  return cachedBank;
}

export function searchKnowledgeScreens(
  screens: KnowledgeScreen[],
  rawQuery: string,
  theme = 'ALL',
  limit = 40,
): KnowledgeScreen[] {
  const q = rawQuery.trim().toLowerCase();
  const terms = q.split(/\s+/).filter((t) => t.length > 1);
  const byTheme = theme === 'ALL' ? screens : screens.filter((s) => s.themes?.includes(theme));
  if (!terms.length) return byTheme.slice(0, limit);

  return byTheme
    .map((s) => {
      const nameL = s.name.toLowerCase();
      const queryL = s.query.toLowerCase();
      const themeL = (s.themes || []).join(' ').toLowerCase();
      let score = 0;
      if (nameL.includes(q)) score += 12;
      for (const t of terms) {
        if (nameL.includes(t)) score += 5;
        if (themeL.includes(t)) score += 4;
        if (queryL.includes(t)) score += 2;
      }
      return { s, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.s);
}
