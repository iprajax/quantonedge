import type {
  CardBlock,
  ChatThread,
  ChatTurn,
  MemoryBullet,
  PersonalizationProfile,
  PinnedArtifact,
  PriceAlert,
  ThemeMode,
} from '../types';
import { DEFAULT_PROFILE } from './personalization';
import { SavedList } from '../state/savedList';

const KEY_PREFIX = 'kp_web_v1_';
export const LS_CHATS_KEY = `${KEY_PREFIX}chats`;

/** The browser gives a site about 5.2 million characters. Chats leave room for pins, notes, alerts and settings. */
const CHATS_BUDGET = 4_000_000;
export const MAX_WATCH = 40;
export const MAX_ALERTS = 50;
export const MAX_NOTES = 60;
export const MAX_PINS = 12;

const CHART_NOT_KEPT: CardBlock = { type: 'note', text: 'This chart was not kept, to save space. Ask the question again to draw it.' };

function parseChats(raw: unknown): ChatThread[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t): t is ChatThread => Boolean(t && typeof t === 'object' && typeof (t as ChatThread).id === 'string'))
    .map((t) => {
      const turns = Array.isArray(t.turns)
        ? t.turns
            .filter((m) => Boolean(m && typeof m === 'object' && typeof m.id === 'string'))
            .map((m) => ({
              ...m,
              role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
              text: typeof m.text === 'string' ? m.text : '',
              ts: typeof m.ts === 'number' ? m.ts : Date.now(),
            }))
        : [];
      return {
        ...t,
        title: typeof t.title === 'string' && t.title ? t.title : 'Desk Session',
        pinned: Boolean(t.pinned),
        updatedAt: typeof t.updatedAt === 'number' ? t.updatedAt : Date.now(),
        // Earlier versions kept the last 36 messages and said nothing; such a chat starts in the middle of an answer.
        ...(t.cut || (turns.length === 36 && turns[0].role === 'assistant') ? { cut: true } : {}),
        turns,
      };
    });
}

const turnTexts = new WeakMap<ChatTurn, string>();

/** A message as it is stored. The pop-up details of a chart are large and are not kept. */
function turnText(m: ChatTurn): string {
  const known = turnTexts.get(m);
  if (known) return known;
  const text = JSON.stringify(
    withBlocks(m, (b) => {
      if (b.type !== 'viz' || !b.data || !('drilldowns' in b.data)) return b;
      const { drilldowns: _drop, ...rest } = b.data;
      return { ...b, data: rest };
    }),
  );
  turnTexts.set(m, text);
  return text;
}

function withBlocks(m: ChatTurn, change: (b: CardBlock) => CardBlock): ChatTurn {
  if (!m.card?.card?.blocks) return m;
  return { ...m, card: { ...m.card, card: { ...m.card.card, blocks: m.card.card.blocks.map(change) } } };
}

const withoutChart = (m: ChatTurn): ChatTurn => withBlocks(m, (b) => (b.type === 'viz' ? CHART_NOT_KEPT : b));

/** Where each question starts, so a chat is always cut between two questions. */
function questionStarts(turns: ChatTurn[]): number[] {
  return turns.flatMap((m, i) => (m.role === 'user' ? [i] : []));
}

/**
 * The stored text of each chat, cut to fit `budget`. The oldest chats give way first and the open one last; charts go
 * before messages, messages go a whole question and its answer at a time, and the newest question always stays.
 */
export function packChats(threads: ChatThread[], budget: number, openId = ''): { packed: Map<string, string>; trimmed: boolean } {
  const packed = new Map<string, string>();
  let size = 0;
  const put = (t: ChatThread, turns: string[], cut = t.cut) => {
    const { turns: _turns, ...head } = t;
    const text = `${JSON.stringify({ ...head, cut: cut || undefined }).slice(0, -1)},"turns":[${turns.join(',')}]}`;
    size += text.length - (packed.get(t.id)?.length ?? 0);
    packed.set(t.id, text);
  };
  for (const t of threads) put(t, t.turns.map(turnText));
  if (size <= budget) return { packed, trimmed: false };

  const rank = (t: ChatThread) => (t.id === openId ? 2 : t.pinned ? 1 : 0);
  const order = [...threads].sort((a, b) => rank(a) - rank(b) || a.updatedAt - b.updatedAt);
  const lean = new Map<string, string[]>();
  for (const t of order) {
    if (size <= budget) break;
    const newest = questionStarts(t.turns).at(-1) ?? 0;
    lean.set(t.id, t.turns.map((m, i) => (i < newest || t.id !== openId ? JSON.stringify(withoutChart(JSON.parse(turnText(m)) as ChatTurn)) : turnText(m))));
    put(t, lean.get(t.id)!);
  }
  for (const t of order) {
    const texts = lean.get(t.id) ?? t.turns.map(turnText);
    for (const start of questionStarts(t.turns).slice(1)) {
      if (size <= budget) break;
      put(t, texts.slice(start), true);
    }
  }
  for (const t of order.slice(0, -1)) {
    if (size <= budget) break;
    size -= packed.get(t.id)!.length;
    packed.delete(t.id);
  }
  return { packed, trimmed: true };
}

/** The same chat was used in two tabs: both tabs' messages stay, in the order they were written. */
export function mergeThread(mine: ChatThread, theirs: ChatThread, base: ChatThread | null): ChatThread {
  const before = new Map(base?.turns.map((m) => [m.id, m]));
  const mineById = new Map(mine.turns.map((m) => [m.id, m]));
  const theirIds = new Set(theirs.turns.map((m) => m.id));
  const turns = theirs.turns.flatMap((m) => {
    const own = mineById.get(m.id);
    if (!own) return before.has(m.id) ? [] : [m];
    return [own === before.get(m.id) ? m : own];
  });
  turns.push(...mine.turns.filter((m) => !theirIds.has(m.id)));
  return {
    ...theirs,
    title: mine.title !== base?.title ? mine.title : theirs.title,
    pinned: mine.pinned !== base?.pinned ? mine.pinned : theirs.pinned,
    updatedAt: Math.max(mine.updatedAt, theirs.updatedAt),
    turns: turns.sort((a, b) => a.ts - b.ts),
  };
}

export const pinnedThenNewest = (a: ChatThread, b: ChatThread) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt;

export const PROFILE_KEY = `${KEY_PREFIX}profile`;

let openChatId = '';

function byId<T extends { id: string }>(key: string): SavedList<T> {
  return new SavedList<T>({
    key: KEY_PREFIX + key,
    parse: (raw) => (Array.isArray(raw) ? (raw.filter((i) => typeof i?.id === 'string') as T[]) : []),
    idOf: (i) => i.id,
  });
}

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
  chats: new SavedList<ChatThread>({
    key: LS_CHATS_KEY,
    parse: parseChats,
    idOf: (t) => t.id,
    mergeItem: mergeThread,
    order: pinnedThenNewest,
    worthSaving: (t) => t.turns.length > 0,
    pack: (threads, budget) => packChats(threads, budget, openChatId),
    budget: CHATS_BUDGET,
  }),
  alerts: byId<PriceAlert>('alerts'),
  memory: byId<MemoryBullet>('memory'),
  pinned: byId<PinnedArtifact>('pinned_artifacts'),
  watchlist: new SavedList<string>({
    key: `${KEY_PREFIX}watchlist`,
    parse: (raw) =>
      Array.isArray(raw)
        ? Array.from(new Set(raw.filter((s): s is string => typeof s === 'string').map((s) => s.toUpperCase())))
        : [],
    idOf: (s) => s,
  }),
  /** The chat this tab has open. A new tab starts on the one used last. */
  getOpenChat(): string {
    try {
      openChatId = sessionStorage.getItem(`${KEY_PREFIX}open_chat`) ?? '';
    } catch {
      openChatId = '';
    }
    openChatId ||= readJson<string>('open_chat', '');
    return openChatId;
  },
  setOpenChat(id: string): void {
    openChatId = id;
    try {
      sessionStorage.setItem(`${KEY_PREFIX}open_chat`, id);
    } catch {
      // Without session storage a reload opens the chat used last in any tab.
    }
    writeJson('open_chat', id);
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
