/**
 * One list kept in the browser's storage and shared by every open tab.
 *
 * Each tab remembers the list as it was when it last read or wrote it. When another tab has written since, the two
 * sets of changes are put together item by item, so a tab never replaces the other's work with its own older copy.
 *
 * A tab that was opened before this existed writes its own copy over everything. Beside every list there is a mark of
 * its text, which such a tab does not know about: a list without its mark is added to, and nothing counts as deleted.
 */
export type SaveResult = 'saved' | 'trimmed' | 'full' | 'unchanged';

/** An item as both sides last knew it: the object this tab holds, and the text that is in storage. */
type Known<T> = Map<string, { held: T; stored: string }>;
type Merge<T> = (mine: T[]) => T[];

interface SavedListOptions<T> {
  key: string;
  parse: (raw: unknown) => T[];
  idOf: (item: T) => string;
  /** Both tabs changed the same item: `base` is how this tab last saw it, or null if it cannot be relied on. Without this, this tab's version wins. */
  mergeItem?: (mine: T, theirs: T, base: T | null) => T;
  order?: (a: T, b: T) => number;
  /** Items that are not worth storing (an empty chat) stay in this tab only. */
  worthSaving?: (item: T) => boolean;
  /** The text to store for each item, cut down to fit the budget. An item left out of the map is not stored. */
  pack?: (items: T[], budget: number) => { packed: Map<string, string>; trimmed: boolean };
  /** Characters this list may take; the whole site gets about 5.2 million. */
  budget?: number;
}

/** Short text that changes when `raw` does (FNV-1a). */
function markOf(raw: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) h = Math.imul(h ^ raw.charCodeAt(i), 0x01000193);
  return `${raw.length}:${h >>> 0}`;
}

export class SavedList<T> {
  private raw: string | null = null;
  private known: Known<T> = new Map();
  private items: T[] | null = null;

  constructor(private readonly opts: SavedListOptions<T>) {}

  get key(): string {
    return this.opts.key;
  }

  load(): T[] {
    const raw = this.read();
    if (this.items && raw === this.raw) return this.items;
    const items = this.decode(raw) ?? this.opts.parse(undefined);
    this.remember(raw, items, new Map(items.map((i) => [this.opts.idOf(i), JSON.stringify(i)])));
    this.items = items;
    return items;
  }

  /** If another tab has saved since, returns how to fold its changes into this tab's list. */
  pull(): Merge<T> | null {
    const raw = this.read();
    if (raw === this.raw) return null;
    const theirs = this.decode(raw);
    if (!theirs) {
      // The stored copy is gone or unreadable. This tab's list becomes the one to save again.
      this.remember(raw, [], new Map());
      return null;
    }
    const { idOf } = this.opts;
    const before = this.known;
    const stored = new Map(theirs.map((i) => [idOf(i), JSON.stringify(i)]));
    // An item the other tab left alone keeps the object this tab already holds, so it does not count as changed.
    const fresh = theirs.map((i) => {
      const was = before.get(idOf(i));
      return was && was.stored === stored.get(idOf(i)) ? was.held : i;
    });
    this.remember(raw, fresh, stored);
    return this.readMark() === markOf(raw!) ? (mine) => this.merge(before, mine, fresh) : (mine) => this.addTo(mine, fresh);
  }

  /** Call `pull()` first: what is in storage is replaced. */
  save(all: T[]): SaveResult {
    const { idOf, worthSaving, pack, budget = Infinity } = this.opts;
    const items = worthSaving ? all.filter(worthSaving) : all;
    const { known } = this;
    if (this.raw !== null && items.length === known.size && items.every((i) => known.get(idOf(i))?.held === i)) return 'unchanged';
    for (let room = budget; ; room *= 0.7) {
      const { packed, trimmed } = pack
        ? pack(items, room)
        : { packed: new Map(items.map((i) => [idOf(i), JSON.stringify(i)])), trimmed: false };
      const kept = items.filter((i) => packed.has(idOf(i)));
      // The order alone is never a reason to write, or two tabs that hold the same items would keep answering each other.
      const same = this.raw !== null && kept.length === known.size && kept.every((i) => known.get(idOf(i))?.stored === packed.get(idOf(i)));
      const raw = same ? this.raw! : `[${kept.map((i) => packed.get(idOf(i))).join(',')}]`;
      if (same || this.write(raw)) {
        this.remember(raw, kept, packed);
        return trimmed ? 'trimmed' : same ? 'unchanged' : 'saved';
      }
      if (!pack || room < 50_000) return 'full';
    }
  }

  private merge(before: Known<T>, mine: T[], theirs: T[]): T[] {
    const { idOf, mergeItem, order } = this.opts;
    const theirsById = new Map(theirs.map((i) => [idOf(i), i]));
    const mineIds = new Set(mine.map(idOf));
    const added = theirs.filter((i) => {
      if (mineIds.has(idOf(i))) return false;
      // Removed here: it stays removed unless the other tab has worked on it since.
      const was = before.get(idOf(i));
      return !was || was.held !== i;
    });
    const rest = mine.flatMap((i) => {
      const was = before.get(idOf(i));
      const other = theirsById.get(idOf(i));
      if (!other) return was?.held === i ? [] : [i];
      if (was?.held === i) return [other];
      if (was && other === was.held) return [i];
      return [mergeItem ? mergeItem(i, other, was?.held ?? other) : i];
    });
    const all = [...added, ...rest];
    return order ? all.sort(order) : all;
  }

  /** Both lists together, for a list written by a tab that did not look at what was there. */
  private addTo(mine: T[], theirs: T[]): T[] {
    const { idOf, mergeItem, order } = this.opts;
    const theirsById = new Map(theirs.map((i) => [idOf(i), i]));
    const mineIds = new Set(mine.map(idOf));
    const all = [
      ...theirs.filter((i) => !mineIds.has(idOf(i))),
      ...mine.map((i) => {
        const other = theirsById.get(idOf(i));
        return other && other !== i && mergeItem ? mergeItem(i, other, null) : i;
      }),
    ];
    return order ? all.sort(order) : all;
  }

  private remember(raw: string | null, items: T[], stored: Map<string, string>): void {
    this.raw = raw;
    this.known = new Map(items.map((i) => [this.opts.idOf(i), { held: i, stored: stored.get(this.opts.idOf(i)) ?? '' }]));
    this.items = null;
  }

  private decode(raw: string | null): T[] | null {
    if (raw === null) return null;
    try {
      const val: unknown = JSON.parse(raw);
      return Array.isArray(val) ? this.opts.parse(val) : null;
    } catch {
      return null;
    }
  }

  private read(): string | null {
    try {
      return localStorage.getItem(this.opts.key);
    } catch {
      return null;
    }
  }

  private readMark(): string | null {
    try {
      return localStorage.getItem(`${this.opts.key}_mark`);
    } catch {
      return null;
    }
  }

  private write(raw: string): boolean {
    const before = this.readMark();
    try {
      // First, so a tab that hears of the new list finds its mark.
      localStorage.setItem(`${this.opts.key}_mark`, markOf(raw));
      localStorage.setItem(this.opts.key, raw);
      return true;
    } catch {
      if (before !== null) localStorage.setItem(`${this.opts.key}_mark`, before);
      return false;
    }
  }
}
