import type {
  ChatThread,
  MemoryBullet,
  PersonalizationProfile,
  PinnedArtifact,
  PriceAlert,
  ThemeMode,
} from '../types';
import { DEFAULT_PROFILE } from './personalization';

const KEY_PREFIX = 'kp_web_v1_';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, val: T): void {
  try {
    localStorage.setItem(KEY_PREFIX + key, JSON.stringify(val));
  } catch {
    // Ignore quota errors cleanly
  }
}

export const LocalStore = {
  /** Auto web search: on unless the user turns it off (`/web off`). When off, nothing typed is sent anywhere. */
  getWebSearchAuto(): boolean {
    return readJson<boolean>('web_search_auto', true) !== false;
  },
  setWebSearchAuto(on: boolean): void {
    writeJson('web_search_auto', on);
  },
  getTheme(): ThemeMode {
    return readJson<ThemeMode>('theme', 'dark');
  },
  setTheme(mode: ThemeMode): void {
    writeJson('theme', mode);
  },
  getProfile(): PersonalizationProfile {
    return { ...DEFAULT_PROFILE, ...readJson<Partial<PersonalizationProfile>>('profile', {}) };
  },
  setProfile(p: PersonalizationProfile): void {
    writeJson('profile', p);
  },
  getChats(): ChatThread[] {
    const raw = readJson<unknown>('chats', []);
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((t): t is ChatThread => Boolean(t && typeof t === 'object' && typeof (t as ChatThread).id === 'string'))
      .map((t) => ({
        ...t,
        title: typeof t.title === 'string' && t.title ? t.title : 'Desk Session',
        pinned: Boolean(t.pinned),
        updatedAt: typeof t.updatedAt === 'number' ? t.updatedAt : Date.now(),
        turns: Array.isArray(t.turns)
          ? t.turns
              .filter((m) => Boolean(m && typeof m === 'object' && typeof m.id === 'string'))
              .map((m) => ({
                ...m,
                role: m.role === 'user' ? 'user' : 'assistant',
                text: typeof m.text === 'string' ? m.text : '',
                ts: typeof m.ts === 'number' ? m.ts : Date.now(),
              }))
          : [],
      }));
  },
  setChats(chats: ChatThread[]): void {
    // Prune heavy ephemeral drilldowns & cap stored turns/threads so localStorage stays <400KB and never stalls UI
    const compact = chats.slice(0, 24).map((t) => ({
      ...t,
      turns: t.turns.slice(-36).map((m) => {
        if (!m.card?.card?.blocks) return m;
        const blocks = m.card.card.blocks.map((b) => {
          if (b.type === 'viz' && b.data && 'drilldowns' in b.data) {
            const { drilldowns: _drop, ...rest } = b.data;
            return { ...b, data: rest };
          }
          return b;
        });
        return { ...m, card: { ...m.card, card: { ...m.card.card, blocks } } };
      }),
    }));
    writeJson('chats', compact);
  },
  getWatchlist(): string[] {
    return readJson<string[]>('watchlist', ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'SBIN']);
  },
  setWatchlist(w: string[]): void {
    writeJson('watchlist', Array.from(new Set(w.map((s) => s.toUpperCase()))).slice(0, 40));
  },
  getAlerts(): PriceAlert[] {
    return readJson<PriceAlert[]>('alerts', []);
  },
  setAlerts(a: PriceAlert[]): void {
    writeJson('alerts', a.slice(0, 50));
  },
  getMemory(): MemoryBullet[] {
    return readJson<MemoryBullet[]>('memory', []);
  },
  setMemory(m: MemoryBullet[]): void {
    writeJson('memory', m.slice(0, 60));
  },
  getPinned(): PinnedArtifact[] {
    return readJson<PinnedArtifact[]>('pinned_artifacts', []);
  },
  setPinned(p: PinnedArtifact[]): void {
    writeJson('pinned_artifacts', p.slice(0, 12));
  },
  getModelTip(): { shown: number; lastMs: number; dismissed: boolean } {
    return readJson('model_tip', { shown: 0, lastMs: 0, dismissed: false });
  },
  setModelTip(v: { shown: number; lastMs: number; dismissed: boolean }): void {
    writeJson('model_tip', v);
  },
  /** How each model last did on a brief summary on this device: time taken and lines that passed the source check. */
  getSummaryStats(): Record<string, { ms: number; kept: number; at: number }> {
    return readJson('summary_stats', {});
  },
  setSummaryStat(preset: string, v: { ms: number; kept: number; at: number }): void {
    writeJson('summary_stats', { ...readJson<Record<string, { ms: number; kept: number; at: number }>>('summary_stats', {}), [preset]: v });
  },
  getModelReady(): boolean {
    return readJson<boolean>('gemma_cached', false);
  },
  setModelReady(v: boolean): void {
    writeJson('gemma_cached', v);
  },
  clearAllData(): void {
    try {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith(KEY_PREFIX)) localStorage.removeItem(k);
      }
    } catch {
      // no-op
    }
  },
};
