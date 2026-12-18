/**
 * 1:1 port of Android's PageStack.kt — browser-like Back / Forward / Latest / History navigation
 * over every answer turn in the chat, restoring each page's own suggestion pills & context.
 */
export interface PageEntry {
  id: number;
  title: string;
  question: string;
  turnId: string;
  pills: string[];
  about: string[];
}

export type StripItem =
  | { kind: 'back'; title: string }
  | { kind: 'forward'; title: string }
  | { kind: 'latest' }
  | { kind: 'pill'; text: string }
  | { kind: 'history'; count: number; at: number | null };

export function shortTitle(title: string, n = 20): string {
  const t = title.replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n - 1);
  const word = cut.lastIndexOf(' ');
  const base = word >= Math.floor((n * 3) / 5) ? cut.slice(0, word) : cut;
  return base.replace(/[\s·,:-]+$/, '') + '…';
}

export class PageStack {
  private list: PageEntry[] = [];
  private nextId = 1;
  private cursor = -1;
  private readonly max: number;

  constructor(max = 80) {
    this.max = max;
  }

  get pages(): readonly PageEntry[] {
    return this.list;
  }
  get size(): number {
    return this.list.length;
  }
  get current(): PageEntry | undefined {
    return this.list[this.cursor];
  }
  get latest(): PageEntry | undefined {
    return this.list[this.list.length - 1];
  }
  get previous(): PageEntry | undefined {
    return this.cursor > 0 ? this.list[this.cursor - 1] : undefined;
  }
  get next(): PageEntry | undefined {
    return this.cursor >= 0 && this.cursor < this.list.length - 1 ? this.list[this.cursor + 1] : undefined;
  }
  get navigating(): boolean {
    return this.cursor >= 0 && this.cursor < this.list.length - 1;
  }

  push(title: string, question: string, turnId: string, pills: string[] = [], about: string[] = []): PageEntry {
    const p: PageEntry = { id: this.nextId++, title: shortTitle(title, 44), question, turnId, pills, about };
    this.list.push(p);
    while (this.list.length > this.max) this.list.shift();
    this.cursor = this.list.length - 1;
    return p;
  }

  updateCurrentPills(pills: string[]): void {
    const cur = this.current;
    if (cur) cur.pills = pills;
  }

  back(): PageEntry | undefined {
    if (!this.previous) return undefined;
    this.cursor--;
    return this.current;
  }

  forward(): PageEntry | undefined {
    if (!this.next) return undefined;
    this.cursor++;
    return this.current;
  }

  toLatest(): PageEntry | undefined {
    if (!this.list.length) return undefined;
    this.cursor = this.list.length - 1;
    return this.current;
  }

  jump(id: number): PageEntry | undefined {
    const idx = this.list.findIndex((p) => p.id === id);
    if (idx < 0) return undefined;
    this.cursor = idx;
    return this.current;
  }

  clear(): void {
    this.list = [];
    this.cursor = -1;
  }

  strip(limit = 6): StripItem[] {
    const cur = this.current;
    if (!cur) return [];
    const out: StripItem[] = [];
    if (this.previous) out.push({ kind: 'back', title: shortTitle(this.previous.title) });
    if (this.next) out.push({ kind: 'forward', title: shortTitle(this.next.title) });
    if (this.cursor < this.list.length - 2) out.push({ kind: 'latest' });
    for (const p of cur.pills.slice(0, limit)) out.push({ kind: 'pill', text: p });
    if (this.list.length >= 3) out.push({ kind: 'history', count: this.list.length, at: this.navigating ? this.cursor + 1 : null });
    return out;
  }
}
