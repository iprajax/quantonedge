/** The public stock screens saved by users of Screener.in (data/knowledge_bank.json): their names, rules and themes, loaded when first asked for. */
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
          cachedBank = { ...json, count: json.screens.length, screens: withoutRepeats(json.screens) };
          return cachedBank;
        }
      }
    } catch {
      // Tried again the next time it is asked for.
    }
    inflight = null;
    return { source: '', count: 0, screens: [] };
  })();

  return inflight;
}

/** Many users have saved the same rule under another name. One of each is kept: same rule, ignoring case and spaces. */
export function withoutRepeats(screens: KnowledgeScreen[]): KnowledgeScreen[] {
  const seen = new Set<string>();
  return screens.filter((s) => {
    const rule = s.query.toLowerCase().replace(/\s+/g, '');
    return !seen.has(rule) && Boolean(seen.add(rule));
  });
}

export function getCachedKnowledgeBank(): KnowledgeBankData | null {
  return cachedBank;
}

/** A word without a plural ending. */
const root = (w: string) => (w.length > 3 && /[^su]s$/.test(w) ? w.slice(0, -1) : w);
const wordsIn = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(root);
const FILLER = new Set('a an and for from in of on or screen show stock the to with'.split(' '));

export interface ScreenMatches {
  /** Closest first */
  hits: KnowledgeScreen[];
  /** True when every one of them has all the words that any screen has */
  all: boolean;
  /** Typed words that no screen has */
  unknown: string[];
}

/** The screens that have the typed words, as whole words, in their name, themes or rule. Those with all of them, or failing that with the most. */
export function findScreens(screens: KnowledgeScreen[], rawQuery: string): ScreenMatches {
  const typed = [...new Set(wordsIn(rawQuery))].filter((w) => !FILLER.has(w));
  const scored = screens.map((s) => {
    const [name, themes, rule] = [s.name, s.themes.join(' '), s.query].map((t) => new Set(wordsIn(t)));
    return { s, each: typed.map((w) => (name.has(w) ? 5 : 0) + (themes.has(w) ? 4 : 0) + (rule.has(w) ? 2 : 0)) };
  });
  const known = typed.filter((_, i) => scored.some((x) => x.each[i]));
  const has = (x: (typeof scored)[number]) => x.each.filter(Boolean).length;
  const most = Math.max(0, ...scored.map(has));
  const total = (x: (typeof scored)[number]) => x.each.reduce((a, b) => a + b, 0);
  return {
    hits: most ? scored.filter((x) => has(x) === most).sort((a, b) => total(b) - total(a)).map((x) => x.s) : [],
    all: most === known.length,
    unknown: typed.filter((w) => !known.includes(w)),
  };
}

export function searchKnowledgeScreens(screens: KnowledgeScreen[], rawQuery: string, theme = 'ALL', limit = 40): KnowledgeScreen[] {
  const pool = theme === 'ALL' ? screens : screens.filter((s) => s.themes.includes(theme));
  return (rawQuery.trim() ? findScreens(pool, rawQuery).hits : pool).slice(0, limit);
}
