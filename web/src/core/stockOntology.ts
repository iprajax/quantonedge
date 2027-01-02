import type { OntologySeed } from '../types';
import type { UniverseIndex } from './universeLoader';

export interface EntityMention {
  start: number;
  end: number;
  entity: OntologySeed;
}

const STOP_SYMBOLS = new Set([
  'THE', 'AND', 'FOR', 'ARE', 'NOT', 'YOU', 'ALL', 'CAN', 'HER', 'WAS', 'ONE', 'OUR', 'OUT',
  'DAY', 'GET', 'HAS', 'HIM', 'HIS', 'HOW', 'ITS', 'MAY', 'NEW', 'NOW', 'OLD', 'SEE', 'TWO',
  'WAY', 'WHO', 'NSE', 'SEBI', 'RBI', 'IPO', 'GMP', 'SIP', 'LTP', 'NAV', 'ETF', 'CAGR',
  'ROE', 'ROA', 'EPS', 'PAT', 'GDP', 'CPI', 'FII', 'DII', 'PRO', 'PCR', 'VIX', 'ATR', 'ADX',
  'RSI', 'OBV', 'MFI', 'ROC', 'CCI', 'DCF', 'DDM', 'WACC', 'VAR', 'CVAR', 'USD', 'INR', 'EUR',
  'GBP', 'JPY', 'FD', 'PE', 'PB', 'VS', 'OR', 'IN', 'ON', 'AT', 'TO', 'BY', 'OF', 'UP', 'AI',
  'LLM', 'GPU', 'WEB', 'PWA', 'CSV', 'PDF', 'MAX', 'MIN', 'AVG', 'STD', 'VOL', 'BUY', 'SELL',
  'HOLD', 'PASS', 'MISS', 'DONE', 'LIVE', 'EVEN', 'TIE', 'HIGH', 'LOW', 'BULL', 'BEAR', 'BASE',
]);

const AMBIGUOUS_SINGLE = new Set([
  'it', 'auto', 'bank', 'banks', 'metal', 'metals', 'media', 'energy', 'oil', 'gas', 'realty', 'infra',
  'pharma', 'power', 'steel', 'gold', 'silver', 'credit', 'cred', 'boat', 'grow', 'watch', 'alert',
  'idea', 'page', 'star', 'sun', 'delta', 'metro', 'prime', 'first', 'hero', 'force', 'blue',
  'green', 'red', 'white', 'black', 'india', 'indian', 'global', 'national', 'united', 'state', 'central',
  'general', 'modern', 'smart', 'royal', 'supreme', 'advance', 'premier', 'standard', 'vision', 'world',
  'future', 'capital', 'finance', 'markets', 'market', 'stock', 'stocks', 'share', 'shares', 'price',
  'news', 'today', 'latest', 'chart', 'report', 'plan', 'brief', 'health', 'trend', 'score', 'risk', 'quality',
  'nse', 'bse', 'ipo', 'gmp', 'sip', 'fd', 'pe', 'pb', 'roe', 'fii', 'dii', 'etf', 'rbi', 'sebi',
]);

export function normKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/'s\b/g, '')
    .replace(/[^a-z0-9&+\- ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function compactKey(s: string): string {
  return normKey(s).replace(/[\s-]/g, '');
}

function stripCorp(s: string): string {
  return normKey(s)
    .replace(/\b(limited|ltd|private|pvt|corporation|corp|company|co|india|ind|industries|inds|enterprises|technologies|tech|holdings|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Names left with one word that other companies carry too: "mahindra" must not mean Tech Mahindra, nor "cements" India Cements. */
function sharedWords(names: string[]): Set<string> {
  const count = new Map<string, number>();
  for (const n of names) for (const w of new Set(normKey(n).split(' '))) count.set(w, (count.get(w) || 0) + 1);
  return new Set([...count].filter(([, n]) => n > 1).map(([w]) => w));
}

const askedName = (raw?: string | null) => (raw || '').trim().replace(/^[@★]+/, '').trim().replace(/[?!.,]+$/, '').trim();

const baseName = (norm: string) =>
  norm.replace(/\b(ipo|gmp|stock|stocks|share|shares|sector|index|news|price|chart|ltd|limited)\b/g, ' ').replace(/\s+/g, ' ').trim();

/** A company's name as people say it: "AVIVA INDUSTRIES LTD." is AVIVA INDUSTRIES. */
const everydayName = (name: string): string => name.replace(/\b(?:Limited|Ltd|Private|Pvt)\b\.?/gi, '').replace(/\s+/g, ' ').trim();

/**
 * 1:1 port of Android's StockOntology.kt (including alias-hijack protection & auto-healing).
 * Runs 100% in-browser; learns newly queried IPOs/companies into IndexedDB.
 */
export class StockOntology {
  private entities = new Map<string, OntologySeed>();
  private bySymbol = new Map<string, string>();
  private byNorm = new Map<string, string>();
  private byCompact = new Map<string, string>();
  private oldNames = new Set<string>();
  private funds = new Set<string>();
  private phraseIndex: [string, string][] = [];
  private dirty = true;

  seed(list: OntologySeed[], names: Record<string, string> = {}, holdings: string[] = []): void {
    const holdSet = new Set(holdings.map((h) => h.toUpperCase()));
    for (const e of list) this.register({ ...e, holding: e.holding || (e.symbol ? holdSet.has(e.symbol.toUpperCase()) : false) });
    const shared = sharedWords(Object.values(names));
    for (const [rawSym, rawName] of Object.entries(names)) {
      const sym = rawSym.trim().toUpperCase();
      if (!sym || STOP_SYMBOLS.has(sym)) continue;
      const existing = this.entities.get(sym);
      const cleanName = rawName.trim() || sym;
      const stripped = stripCorp(cleanName);
      const extra = stripped.length >= 4 && !shared.has(stripped) ? [stripped] : [];
      if (existing) {
        this.register({
          ...existing,
          type: existing.type === 'IPO' ? 'STOCK' : existing.type,
          symbol: existing.symbol || sym,
          status: existing.type === 'IPO' ? 'LISTED' : existing.status,
          name: existing.name === sym ? cleanName : existing.name,
          holding: existing.holding || holdSet.has(sym),
          aliases: Array.from(new Set([...existing.aliases, normKey(cleanName), ...extra])),
        });
      } else {
        this.register({
          id: sym,
          type: 'STOCK',
          name: cleanName,
          shortName: everydayName(cleanName) || sym,
          symbol: sym,
          aliases: Array.from(new Set([normKey(cleanName), ...extra])),
          sector: null,
          peers: [],
          status: 'LISTED',
          holding: holdSet.has(sym),
        });
      }
    }
    // Seed BSE Limited cleanly with peers (remains in AMBIGUOUS_SINGLE so prose "NSE & BSE" doesn't over-link)
    if ('BSE' in names) {
      this.register({
        id: 'BSE',
        type: 'STOCK',
        name: names.BSE || 'BSE Limited',
        shortName: 'BSE Ltd',
        symbol: 'BSE',
        aliases: ['bse limited', 'bse ltd'],
        sector: 'Capital Markets',
        peers: ['MCX', 'HDFCBANK'],
        status: 'LISTED',
        holding: holdSet.has('BSE'),
      });
    }
    this.rebuildIndex();
  }

  /** Moves what was known under a company's earlier code to the code it trades under now. */
  private followNewCodes({ renamed, bySymbol }: UniverseIndex): void {
    const current = (sym: string) => (bySymbol.has(renamed[sym]) ? renamed[sym] : sym);
    for (const e of [...this.entities.values()]) {
      if (e.peers?.some((p) => current(p) !== p)) this.entities.set(e.id, { ...e, peers: e.peers.map(current) });
      if (!e.symbol || current(e.symbol) === e.symbol) continue;
      const { name, sector, sym } = bySymbol.get(current(e.symbol))!;
      this.list({ ...this.entities.get(e.id)!, name, shortName: everydayName(name), aliases: [...e.aliases, normKey(e.name)] }, sym, sector);
    }
  }

  /** Lets a company be found by a code or name it had before, unless that is another company's now. */
  private addOldNames({ renamed, formerNames }: UniverseIndex): void {
    const point = (m: Map<string, string>, key: string, sym: string) => {
      if (this.entities.has(sym) && !m.has(key)) m.set(key, sym);
    };
    for (const [old, now] of Object.entries(renamed)) {
      point(this.bySymbol, old, now);
      point(this.byNorm, normKey(old), now);
    }
    for (const [sym, name] of formerNames) {
      const full = normKey(name);
      for (const key of [full, full.replace(/ (?:company |co )?(?:limited|ltd)$/, '')]) {
        if (!this.byNorm.has(key)) this.oldNames.add(key);
        point(this.byNorm, key, sym);
        point(this.byCompact, compactKey(key), sym);
      }
    }
    this.dirty = true;
  }

  /**
   * Registers the full NSE & BSE ticker directory (including BSE scrip codes) for instant O(1)
   * resolve() and @SYMBOL lookup without bloating multi-word prose scanning.
   */
  registerUniverse(universe: UniverseIndex): void {
    this.followNewCodes(universe);
    const shared = sharedWords(universe.list.map((u) => u.name));
    const unlisted = new Map([...this.entities.values()].filter((e) => e.type === 'IPO').flatMap((e) => [e.id, e.id.replace(/IPO$/, ''), normKey(e.name), ...e.aliases].map((k) => [k, e] as const)));
    for (const u of universe.list) {
      const sym = u.sym.toUpperCase();
      if (!sym) continue;
      if (u.fund) this.funds.add(sym);
      // A company the catalog knew as an IPO and the exchanges now list.
      const was = unlisted.get(sym) || unlisted.get(normKey(u.name).replace(/ (?:limited|ltd)$/, ''));
      if (was) this.list(was, sym, u.sector);
      if (!this.entities.has(sym)) {
        const cleanName = u.name || sym;
        const shortName = everydayName(cleanName) || sym;
        const ent: OntologySeed = {
          id: sym,
          type: 'STOCK',
          name: cleanName,
          shortName,
          symbol: sym,
          aliases: u.bseCode ? [u.bseCode] : [],
          sector: u.sector || null,
          peers: [],
          status: 'LISTED',
          holding: false,
        };
        this.entities.set(sym, ent);
        if (!this.bySymbol.has(sym)) this.bySymbol.set(sym, sym);
        const nk = normKey(cleanName);
        if (nk.length >= 4 && !this.byNorm.has(nk)) this.byNorm.set(nk, sym);
        const stripped = stripCorp(cleanName);
        if (stripped.length >= 4 && !shared.has(stripped) && !this.byNorm.has(stripped)) this.byNorm.set(stripped, sym);
        const ck = compactKey(cleanName);
        if (ck.length >= 4 && !this.byCompact.has(ck)) this.byCompact.set(ck, sym);
      }
      if (u.bseCode && !this.bySymbol.has(u.bseCode)) {
        this.bySymbol.set(u.bseCode, this.bySymbol.get(sym) || sym);
      }
    }
    this.addOldNames(universe);
  }

  private list(was: OntologySeed, sym: string, sector: string): void {
    const aliases = [...was.aliases, normKey(was.name), normKey(was.id), ...(this.entities.get(sym)?.aliases || [])];
    const now: OntologySeed = { ...was, id: sym, symbol: sym, type: 'STOCK', status: 'LISTED', sector: was.sector || sector || null, aliases: Array.from(new Set(aliases)) };
    this.entities.delete(was.id);
    this.entities.set(sym, now);
    for (const code of [was.id, sym]) this.bySymbol.set(code, sym);
    for (const a of now.aliases) {
      this.byNorm.set(a, sym);
      this.byCompact.set(compactKey(a), sym);
    }
    this.dirty = true;
  }

  markHoldings(symbols: string[]): void {
    const set = new Set(symbols.map((s) => s.toUpperCase()));
    for (const [id, ent] of this.entities) {
      const isHold = !!(ent.symbol && set.has(ent.symbol.toUpperCase()));
      if (ent.holding !== isHold) {
        this.entities.set(id, { ...ent, holding: isHold });
      }
    }
  }

  register(e: OntologySeed): void {
    // Auto-heal: never let a bare stub overwrite a seeded canonical stock alias (e.g. INFOSYS -> INFY)
    const isStub = e.name.toUpperCase() === e.id.toUpperCase() && !e.sector && (!e.peers || e.peers.length === 0);
    if (isStub && e.type === 'STOCK' && !this.entities.has(e.id)) {
      const canon = this.resolve(e.id);
      if (canon && canon.type === 'STOCK' && canon.id !== e.id) return;
    }
    const existing = this.entities.get(e.id);
    const merged: OntologySeed = existing
      ? {
          ...existing,
          ...e,
          name: existing.name !== existing.id ? existing.name : e.name,
          symbol: existing.symbol || e.symbol,
          sector: existing.sector || e.sector,
          peers: Array.from(new Set([...(existing.peers || []), ...(e.peers || [])])).slice(0, 8),
          aliases: Array.from(new Set([...(existing.aliases || []), ...(e.aliases || [])].map(normKey).filter(Boolean))),
          holding: !!(existing.holding || e.holding),
        }
      : e;
    this.entities.set(merged.id, merged);
    const bind = (m: Map<string, string>, k: string) => {
      if (!isStub || !m.has(k)) m.set(k, merged.id);
    };
    if (merged.symbol) {
      const sym = merged.symbol.toUpperCase();
      bind(this.bySymbol, sym);
      if (!this.byNorm.has(normKey(sym))) this.byNorm.set(normKey(sym), merged.id);
      if (!this.byCompact.has(compactKey(sym))) this.byCompact.set(compactKey(sym), merged.id);
    }
    const keys = [merged.name, merged.shortName, ...(merged.aliases || [])];
    for (const raw of keys) {
      const n = normKey(raw);
      if (n.length >= 2) bind(this.byNorm, n);
      const c = compactKey(raw);
      if (c.length >= 3) bind(this.byCompact, c);
    }
    this.dirty = true;
  }

  /** The entity with exactly this code, name or alias; failing that, the shortest name that starts with it, companies before funds. */
  resolve(raw?: string | null): OntologySeed | undefined {
    return this.resolveExact(raw) || this.resolveStart(raw);
  }

  resolveExact(raw?: string | null): OntologySeed | undefined {
    const q = askedName(raw);
    if (!q) return undefined;
    const up = q.toUpperCase();
    const symId = this.bySymbol.get(up);
    if (symId) return this.entities.get(symId);
    const n = normKey(q);
    if (!n) return undefined;
    const nId = this.byNorm.get(n);
    if (nId) return this.entities.get(nId);
    const c = compactKey(q);
    if (c.length >= 3) {
      const cId = this.byCompact.get(c);
      if (cId) return this.entities.get(cId);
    }
    const stripped = stripCorp(q);
    if (stripped.length >= 3) {
      const sId = this.byNorm.get(stripped) || this.byCompact.get(compactKey(stripped));
      if (sId) return this.entities.get(sId);
    }
    const base = baseName(n);
    if (base.length >= 3 && base !== n) {
      const bId = this.byNorm.get(base) || this.byCompact.get(compactKey(base));
      if (bId) return this.entities.get(bId);
    }
    return undefined;
  }

  private resolveStart(raw?: string | null): OntologySeed | undefined {
    const base = baseName(normKey(askedName(raw)));
    if (base.length >= 5) {
      let best: { length: number; id: string } | null = null;
      for (const [k, id] of this.byNorm) {
        if (!k.startsWith(base + ' ') && !(base.length >= 6 && k.startsWith(base))) continue;
        // One word of an earlier name is too little to go by: "hyderabad" is not BirlaNu, once Hyderabad Industries.
        if (this.oldNames.has(k) && !base.includes(' ')) continue;
        const length = k.length + (this.funds.has(id) ? 1000 : 0);
        if (!best || length < best.length) best = { length, id };
      }
      if (best) return this.entities.get(best.id);
    }
    return undefined;
  }

  peersOf(e: OntologySeed, limit = 5): string[] {
    const out = new Set<string>();
    for (const p of e.peers || []) if (p !== e.symbol) out.add(p);
    if (out.size < limit && e.sector) {
      const sec = this.resolve(e.sector);
      for (const p of sec?.peers || []) if (p !== e.symbol) out.add(p);
    }
    return Array.from(out).slice(0, limit);
  }

  all(): OntologySeed[] {
    return Array.from(this.entities.values());
  }

  private rebuildIndex(): void {
    const pairs: [string, string][] = [];
    for (const [phrase, id] of this.byNorm) {
      const e = this.entities.get(id);
      if (!e) continue;
      const single = !phrase.includes(' ');
      if (single) {
        if (phrase.length < 4 || AMBIGUOUS_SINGLE.has(phrase)) continue;
        if (e.type === 'STOCK' && phrase === e.symbol?.toLowerCase() && !e.aliases.includes(phrase) && !e.holding) continue;
      } else if (phrase.length < 5) continue;
      pairs.push([phrase, id]);
    }
    pairs.sort((a, b) => b[0].length - a[0].length);
    this.phraseIndex = pairs;
    this.dirty = false;
  }

  /** Finds all clickable typed entity mentions in prose/headlines (longest non-overlapping first). */
  findInText(text: string): EntityMention[] {
    if (!text) return [];
    if (this.dirty) this.rebuildIndex();
    const low = text.toLowerCase();
    const used = new Uint8Array(text.length);
    const hits: EntityMention[] = [];
    const isWord = (c: string) => /[A-Za-z0-9&]/.test(c);
    const claim = (start: number, end: number, entity: OntologySeed) => {
      for (let i = start; i < end; i++) if (used[i]) return;
      for (let i = start; i < end; i++) used[i] = 1;
      hits.push({ start, end, entity });
    };

    for (const [phrase, id] of this.phraseIndex) {
      const len = phrase.length;
      if (len > low.length) continue;
      let from = 0;
      while (from <= low.length - len) {
        const idx = low.indexOf(phrase, from);
        if (idx < 0) break;
        const end = idx + len;
        const leftOk = idx === 0 || !isWord(text[idx - 1]);
        const rightOk = end === text.length || !isWord(text[end]);
        if (leftOk && rightOk) {
          const e = this.entities.get(id);
          if (e) {
            const single = !phrase.includes(' ');
            const ok = !single || phrase.length >= 6 || /[A-Z]/.test(text[idx]) || e.type === 'IPO' || e.type === 'COMPANY';
            if (ok) claim(idx, end, e);
          }
        }
        from = idx + 1;
      }
    }

    const caps = /(?<![A-Za-z0-9@&-])@?([A-Z][A-Z0-9&-]{1,14})(?![A-Za-z0-9&-])/g;
    let m: RegExpExecArray | null;
    while ((m = caps.exec(text)) !== null) {
      const sym = m[1];
      if (STOP_SYMBOLS.has(sym)) continue;
      if (AMBIGUOUS_SINGLE.has(sym.toLowerCase()) && !m[0].startsWith('@')) continue;
      const id = this.bySymbol.get(sym);
      if (id) {
        const e = this.entities.get(id);
        if (e) claim(m.index, m.index + m[0].length, e);
      }
    }
    return hits.sort((a, b) => a.start - b.start);
  }

  contextPrompt(query: string, maxEntities = 3): string {
    const seen = new Set<string>();
    const found = this.findInText(query)
      .map((m) => m.entity)
      .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
      .slice(0, maxEntities);
    if (!found.length) return '';
    return (
      '(On-device entity graph:\n' +
      found
        .map((e) => {
          const peers = this.peersOf(e, 4);
          return `- ${e.name} [${e.type}${e.symbol ? `, NSE:${e.symbol}` : ''}${e.holding ? ', USER HOLDING' : ''}${e.sector ? `, sector:${e.sector}` : ''}${peers.length ? `, peers:${peers.join(',')}` : ''}]`;
        })
        .join('\n') +
      ')'
    );
  }
}
