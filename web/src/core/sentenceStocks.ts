/**
 * The listed companies named in a plain sentence, in any letter case: "how is sagar defence doing", "sbi ka share price".
 * The whole question is read at once, longest name first, so part of a longer name never stands for another company, and
 * ordinary words ("gold", "trust", "holidays") are not taken for the small companies that use them as a code.
 */
import type { OntologySeed } from '../types';
import { EVERYDAY_WORDS, QUESTION_WORDS, THING_WORDS } from './everydayWords';
import type { StockOntology } from './stockOntology';

export interface NamedStock {
  sym: string;
  /** Where the name stands in the text. */
  start: number;
  end: number;
  typed: string;
}

/** A name that fits several companies ("icici prudential") or none of them exactly ("airtel africa"). */
export interface UnclearName {
  typed: string;
  options: string[];
  start: number;
  end: number;
}

export interface SentenceStocks {
  stocks: NamedStock[];
  unclear: UnclearName[];
}

/** Names people use that are neither the code, the registered name nor in the catalog. */
const EVERYDAY_NAMES: Record<string, string> = {
  'mahindra finance': 'M&MFIN', 'm&m finance': 'M&MFIN', 'adani wilmar': 'AWL', vodafone: 'IDEA', voda: 'IDEA', vi: 'IDEA', 'sbi bank': 'SBIN', boi: 'BANKINDIA', axis: 'AXISBANK', iocl: 'IOC',
  hpcl: 'HINDPETRO', rec: 'RECLTD', nalco: 'NATIONALUM', zee: 'ZEEL', 'zee tv': 'ZEEL', mdl: 'MAZDOCK', 'hindustan lever': 'HINDUNILVR',
  'icici prudential life': 'ICICILIFE', 'icici pru life': 'ICICILIFE', 'icici pru': 'ICICILIFE', 'icici pru amc': 'ICICIAMC', 'icici amc': 'ICICIAMC', 'national stock exchange': 'NSE', 'bombay stock exchange': 'BSE', mamaearth: 'HONASA', 'mama earth': 'HONASA', oyo: 'PRISMOYO', ltimindtree: 'LTM', mindtree: 'LTM',
};

/** Well-known businesses with no share of their own, and the listed company they belong to, if any. Used only while the directory has no such name. */
export const NOT_LISTED: Record<string, string> = {
  'reliance retail': 'RELIANCE', phonepe: '', 'phone pe': '', flipkart: '', zepto: '', zerodha: '', 'tata sons': '', razorpay: '', amul: '', haldiram: '', haldirams: '', byjus: '', "byju's": '',
};
const NOT_LISTED_RE = new RegExp(`\\b(?:${Object.keys(NOT_LISTED).join('|')})\\b`, 'gi');

/** A family or a group people ask for as if it were one company. */
const GROUPS: Record<string, string[]> = { ambani: ['RELIANCE', 'JIOFIN', 'JPL', 'RPOWER', 'RELINFRA', 'AMBANIORGO'] };

/** Phrases that contain a company's words but mean something else. Each is a whole-word match in lower case. */
const NOT_COMPANIES = [
  'reserve bank of india', 'reserve bank', 'central banks', 'central bank policy', 'bank nifty', 'nifty bank', 'stock exchange', 'national stock exchange', 'bombay stock exchange',
  'mutual fund', 'mutual funds', 'india vix', 'home loan', 'home loans', 'life insurance', 'health insurance', 'term insurance', 'general insurance', 'real estate', 'blue chip',
  'power sector', 'private bank', 'private banks', 'psu bank', 'psu banks', 'public sector', 'union budget', 'finance minister', 'time value', 'asset management', 'asset allocation',
  'share india', 'make in india', 'bank holiday', 'bank holidays', 'global market', 'global markets', 'capital gain', 'capital gains', 'indian market', 'indian markets', 'indian stock market',
  'indian economy', 'asian market', 'asian markets', 'us market', 'us markets', 'national pension', 'supreme court', 'middle east', 'golden cross', 'low vol', 'golden ratio', 'yes or no', 'state government',
];
/** After an exchange's name: its own share is meant. */
const OWN_SHARE = /^\s+(?:ltd|limited|(?:share|stock) (?:price|rate|bhav)|ka share|share ka)\b/i;
const NOT_COMPANY_RE = new RegExp(`\\b(?:${[...NOT_COMPANIES].sort((a, b) => b.length - a.length).join('|')})\\b`, 'gi');

/** After a name: this is a question about a share. */
const CUE_AFTER = /^\s*(?:,\s*)?(?:(?:ka|ke|ki|company|ltd\.?|limited|ipo)\s+)*(?:shares?|stocks?|scrip|ltd|limited|price|cmp|ltp|bhav|daam|target|quote|fundamentals|dividend|results?|q[1-4])\b/i;
const CUE_BEFORE = /\b(?:shares?|stocks?|price|quote|cmp|ltp|results?|dividends?|chart|technicals?|analysis|delivery|deals?|filings?)\s+(?:of|for|in)\s+@?$/i;
/** After a group's short name: one of its products or another business, so not the listed company itself. */
const OTHER_BUSINESS =
  /^\s+(?:(?:gold|silver|nifty|bluechip|small\s?cap|mid\s?cap|flexi\s?cap|liquid|index)\s+)*(?:etfs?|bees|mutual|funds?|amc|securities|insurance|pension|nps|credit|debit|cards?|loans?|home|personal|car|fds?|rds?|fixed|savings?|interest|demat|neo|aia|net\s?banking|netbanking|app|login|customer|branch|ifsc|ppf|locker|yono)\b/i;

interface Entry {
  sym: string;
  words: string[];
  /** One of the leading stocks or the curated names, as opposed to the rest of the exchange directory. */
  known: boolean;
}

interface NameIndex {
  size: number;
  exact: Map<string, Entry>;
  codes: Map<string, Entry>;
  byFirst: Map<string, Entry[]>;
  /** One-word names that are only what is left of a longer one: "birla" of Birla Corporation. */
  cut: Set<string>;
  /** The everyday names of more than one word, which the directory spells in another way. */
  spoken: Entry[];
}

const CONNECTORS = new Set(['and', '&', 'of', 'the']);
const LEGAL = new Set(['limited', 'ltd', 'private', 'pvt']);
const ENDINGS = new Set(['company', 'co', 'corporation', 'corp', 'inc']);

/** "Reddy's" and "reddys" are both "reddy"; short words keep their s ("tcs"). */
const stem = (w: string) => (w.length >= 5 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const clean = (w: string) => stem(w.toLowerCase().replace(/[’']s$/, '').replace(/[^a-z0-9&]/g, ''));
const wordsOf = (s: string) =>
  s
    .replace(/\([^)]*\)/g, ' ')
    .split(/[\s/]+/)
    .flatMap((w) => w.split(/-(?=[A-Za-z]{2})/))
    .map(clean)
    .filter((w) => w && !CONNECTORS.has(w));
const keyOf = (words: string[]) => stem(words.join('').replace(/&/g, ''));
const codeKey = (sym: string) => stem(sym.toLowerCase().replace(/[^a-z0-9]/g, ''));
const FUND = /\b(?:etf|bees|mutual fund|sovereign gold|sov(?:e|)rign gold)\b/i;

const indexes = new WeakMap<StockOntology, NameIndex>();

function nameIndex(ontology: StockOntology): NameIndex {
  const all = ontology.all();
  const saved = indexes.get(ontology);
  if (saved && saved.size === all.length) return saved;
  const index: NameIndex = { size: all.length, exact: new Map(), codes: new Map(), byFirst: new Map(), cut: new Set(), spoken: [] };
  const current = (sym: string) => ontology.resolveExact(sym)?.symbol || sym;
  const stocks = all.filter((e) => e.type === 'STOCK' && e.symbol);
  const aliases = new Map<string, Entry>();
  const isKnown = (e: OntologySeed) => e.aliases.some((a) => /[a-z]/.test(a));
  // The directory first, then the leading stocks, so that a shared name means the company most people mean.
  for (const known of [false, true]) {
    for (const e of stocks) {
      if (isKnown(e) !== known) continue;
      const sym = current(e.symbol!);
      const words = wordsOf(e.name).filter((w, k) => k === 0 || !LEGAL.has(w));
      const entry: Entry = { sym, words, known };
      if (!index.codes.has(e.symbol!) || known) index.codes.set(e.symbol!, entry);
      const code = codeKey(e.symbol!);
      if (known || !index.exact.has(code)) index.exact.set(code, entry);
      if (words.length && !FUND.test(e.name)) {
        if (ENDINGS.has(words[words.length - 1])) {
          index.exact.set(keyOf(words.slice(0, -1)), entry);
          if (words.length === 2) index.cut.add(words[0]);
        }
        index.exact.set(keyOf(words), entry);
        if (words.length === 1) index.cut.delete(words[0]);
        const list = index.byFirst.get(words[0]) || [];
        if (!list.some((x) => x.sym === sym)) index.byFirst.set(words[0], [...list, entry]);
      }
      // The catalog's own names come first in the list, so "tata motors" keeps the meaning given there.
      for (const a of known ? e.aliases : []) {
        const key = keyOf(wordsOf(a));
        if (key.length >= 2 && !aliases.has(key)) aliases.set(key, entry);
      }
    }
  }
  for (const [key, entry] of aliases) index.exact.set(key, entry);
  for (const [name, sym] of Object.entries(EVERYDAY_NAMES)) {
    const e = index.codes.get(sym);
    if (!e) continue;
    index.exact.set(keyOf(wordsOf(name)), { ...e, known: true });
    if (name.includes(' ')) index.spoken.push({ ...e, words: wordsOf(name), known: true });
  }
  indexes.set(ontology, index);
  return index;
}

interface Token {
  raw: string;
  word: string;
  /** Nothing but a space stands between this word and the one before it. */
  joined: boolean;
  start: number;
  end: number;
}

function tokensOf(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(/@?[A-Za-z0-9&][A-Za-z0-9&’'.-]*/g)) {
    const raw = m[0].replace(/[.'’-]+$/, '');
    const before = out[out.length - 1];
    const gap = before ? text.slice(before.end, m.index) : ',';
    out.push({ raw, word: raw.replace(/^@/, '').toLowerCase().replace(/[’']s$/, ''), joined: /^\s*$/.test(gap) || (/^\.\s*$/.test(gap) && before.raw.length <= 3), start: m.index, end: m.index + raw.length });
  }
  return out;
}

const inList = (list: Set<string>, w: string) => list.has(w) || list.has(w.replace(/-/g, '')) || list.has(w.replace(/s$/, ''));
const asking = (w: string) => inList(QUESTION_WORDS, w);
const ordinary = (w: string) => asking(w) || inList(THING_WORDS, w);
const everyday = (w: string) => inList(EVERYDAY_WORDS, w);
const startsWith = (name: string[], typed: string[]) =>
  typed.length <= name.length && typed.every((w, i) => name[i] === w || (i === typed.length - 1 && i > 0 && w.length >= 4 && name[i].startsWith(w)));

/** Letters changed, missing, extra or swapped between two words, up to [max] + 1. */
function typoDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = prev;
    prev = row;
  }
  return prev[b.length];
}

/** Questions that are about some company, where a word matching nothing may be a name typed wrongly. */
const COMPANY_TALK = /\b(?:shares?|stocks?|prices?|quote|vs|versus|compare|why|kyu|kyun|fall(?:s|ing|en)?|fell|ris(?:e|es|ing)|results?|dividend|chart|technical|target|bhav|tell me about|analy[sz]e)\b/i;

export function stocksInSentence(text: string, ontology: StockOntology): SentenceStocks {
  const index = nameIndex(ontology);
  // Same length as the text, so positions still match.
  const out: SentenceStocks = { stocks: [], unclear: [] };
  const masked = text
    .replace(NOT_COMPANY_RE, (m, at: number) => (/exchange$/i.test(m) && OWN_SHARE.test(text.slice(at + m.length)) ? m : ' '.repeat(m.length)))
    .replace(NOT_LISTED_RE, (m, at: number) => {
      if (index.exact.has(keyOf(wordsOf(m))) || !(COMPANY_TALK.test(text) || /\b(?:or|ipo|listed)\b/i.test(text))) return m;
      const parent = NOT_LISTED[m.toLowerCase()];
      out.unclear.push({ typed: m, options: parent ? [parent] : [], start: at, end: at + m.length });
      return ' '.repeat(m.length);
    });
  const tokens = tokensOf(masked);
  const shouting = !/[a-z]/.test(text);
  const titled = tokens.length > 2 && tokens.every((t) => /^[@A-Z0-9&]/.test(t.raw));
  let product = false;

  for (let i = 0; i < tokens.length; i++) {
    let longest = 1;
    while (longest < 8 && tokens[i + longest]?.joined) longest++;
    for (let n = longest; n > 0; n--) {
      const part = tokens.slice(i, i + n).filter((t) => !CONNECTORS.has(t.word));
      if (part.length < Math.min(n, 2) || part[0] !== tokens[i] || part[part.length - 1] !== tokens[i + n - 1]) continue;
      const words = part.map((t) => clean(t.word));
      const start = part[0].start;
      const end = part[part.length - 1].end;
      const after = text.slice(end);
      // "solar stocks" is a theme; "solar share price" is a company.
      const theme = n === 1 && everyday(part[0].word) && /^\s+stocks\b/i.test(after);
      const cue = !theme && (CUE_AFTER.test(after) || CUE_BEFORE.test(text.slice(0, start)));
      const otherBusiness = OTHER_BUSINESS.test(after);
      const take = (sym: string) => out.stocks.push({ sym, start, end, typed: text.slice(start, end) });
      const ask = (options: Entry[], until = end) => out.unclear.push({ typed: text.slice(start, until), options: options.map((o) => o.sym), start, end: until });

      if (n === 1) {
        const { raw, word } = part[0];
        const code = index.codes.get(raw.replace(/^@/, '').toUpperCase());
        if (raw.startsWith('@')) {
          if (code) take(code.sym);
          break;
        }
        if (/^\d+$/.test(word)) {
          const bse = /^\d{6}$/.test(word) && (cue || tokens.length === 1) ? ontology.resolveExact(word)?.symbol : null;
          if (bse) take(bse);
          break;
        }
        // BSE and NSE are the exchanges, unless their own share is asked for. Both are listed companies.
        if ((word === 'bse' || word === 'nse') && (OWN_SHARE.test(after) || tokens.length === 1) && index.codes.has(word.toUpperCase())) take(word.toUpperCase());
        if (ordinary(word)) break;
        const capsCode = code && !shouting && raw === raw.toUpperCase() && /[A-Z]/.test(raw) ? code : null;
        if (!cue && !capsCode && (everyday(word) || word.length <= 2)) break;
        const group = GROUPS[word]?.flatMap((s) => index.codes.get(s) ?? []);
        if (group?.length && cue) {
          ask(group);
          break;
        }
        const same = index.byFirst.get(words[0]) || [];
        if (cue && !capsCode && index.cut.has(words[0]) && !index.exact.get(words[0])?.known) {
          const family = [...new Map([...index.codes.values()].filter((e) => e.words.includes(words[0])).map((e) => [e.sym, e])).values()];
          if (family.length > 1) {
            ask(family);
            break;
          }
        }
        // Last, a code the company used before, which the directory of names still knows ("LTIM").
        const earlier = () => (cue || (!shouting && /^[A-Z0-9&-]{3,}$/.test(raw)) ? index.codes.get(ontology.resolveExact(raw)?.symbol || '') : undefined);
        const one = capsCode || index.exact.get(keyOf(words)) || (same.length === 1 ? same[0] : null) || (same.length ? null : earlier());
        // A little-known company needs a longer word, or a mention of shares, before a small-letter word can mean it.
        if (!one ? same.length < 2 || word.length < (cue ? 3 : 4) || !(cue || same.some((x) => x.known)) : !cue && !capsCode && !one.known && word.length < 5) break;
        const next = tokens[i + 1];
        // "tata moters", "airtel africa": a second word that is part of the name, though no company is called that.
        const more = next?.joined && !/\d/.test(next.raw) && !ordinary(next.word) && !everyday(next.word)
          && !index.byFirst.has(clean(next.word)) && !index.exact.has(clean(next.word));
        const typo = more && !otherBusiness ? nearestName(tokens.slice(i, i + 3), index, text, 2) : null;
        if (typo) {
          out.stocks.push(typo);
          i += tokens.slice(i).findIndex((t) => t.end === typo.end);
        } else if (otherBusiness) {
          // "hdfc securities share price": a business of the group that is not listed under that name.
          const firm = /^\s+(?:securities|insurance|aia|pension|amc)\b/i.exec(after);
          if (firm) {
            ask(same.length ? same : [one!], end + firm[0].length);
            i++;
          }
          product = true;
        } else if (one && more && ((!titled && /^[A-Z][a-z]{2,}/.test(next.raw)) || CUE_AFTER.test(text.slice(next.end)))) {
          ask(same.length ? same : [one], next.end);
          i++;
        } else if (one) take(one.sym);
        else ask(same);
        break;
      }

      const key = keyOf(words);
      // "Nifty 1 year return": the number belongs to the time after it, not to a fund called Nifty 1.
      if (/^\d+$/.test(part[part.length - 1].word) && /^\s*-?\s*(?:years?|yrs?|months?|mos?|weeks?|days?|sessions?|saal|[ymwd]|lakhs?|crores?|%|percent)\b/i.test(after)) continue;
      const exact = index.exact.get(key);
      const hits = exact ? [exact] : [...new Map([...(index.byFirst.get(words[0]) || []), ...index.spoken].filter((x) => startsWith(x.words, words)).map((x) => [x.sym, x])).values()];
      if (!hits.length) continue;
      const leading = hits.some((h) => h.known && startsWith(h.words, words));
      if (!exact && !(cue && leading) && (asking(part[0].word) || asking(part[part.length - 1].word))) continue;
      if (everyday(key) && !cue) continue;
      // "best value", "green energy": ordinary words that only together happen to start a small company's name.
      if (!leading && part.every((t) => ordinary(t.word))) continue;
      if (!leading && !cue && part.every((t) => ordinary(t.word) || everyday(t.word)) && !part.every((t) => /^[A-Z]/.test(t.raw))) continue;
      if (otherBusiness) product = true;
      else if (hits.length === 1) take(hits[0].sym);
      else ask(hits);
      i += n - 1;
      break;
    }
  }

  if (!product && !out.stocks.length && !out.unclear.length && COMPANY_TALK.test(text)) {
    const typo = nearestName(tokens, index, text);
    if (typo) out.stocks.push(typo);
  }
  return out;
}

/** "relianse", "tata moters": a leading company whose name is one or two letters away, when only one is that close. */
function nearestName(tokens: Token[], index: NameIndex, text: string, fewest = 1): NamedStock | null {
  for (let n = 3; n >= fewest; n--) {
    for (let i = 0; i + n <= tokens.length && (fewest === 1 || i === 0); i++) {
      const part = tokens.slice(i, i + n);
      if (part.some((t, k) => asking(t.word) || /\d/.test(t.word) || (k > 0 && !t.joined)) || part.every((t) => ordinary(t.word)) || (n === 1 && everyday(part[0].word))) continue;
      const key = keyOf(part.map((t) => clean(t.word)));
      if (key.length < 6) continue;
      const max = key.length >= 9 ? 2 : 1;
      let best = max + 1;
      const near = new Set<string>();
      for (const [name, e] of index.exact) {
        if (!e.known || name.slice(0, 2) !== key.slice(0, 2) || name.length < 6 || everyday(name)) continue;
        const d = typoDistance(key, name, max);
        if (d > max || d > best) continue;
        if (d < best) near.clear();
        best = d;
        near.add(e.sym);
      }
      if (near.size === 1) {
        const start = part[0].start;
        const end = part[n - 1].end;
        return { sym: [...near][0], start, end, typed: text.slice(start, end) };
      }
    }
  }
  return null;
}

/** Leading companies whose name or code is a letter or two from what was typed: "wirpo" is close to Wipro. Nearest first. */
export function closeNames(typed: string, ontology: StockOntology): string[] {
  const tokens = tokensOf(typed);
  if (!tokens.length || tokens.every((t) => ordinary(t.word) || everyday(t.word))) return [];
  const key = keyOf(tokens.map((t) => clean(t.word)));
  const max = key.length >= 8 ? 2 : 1;
  if (key.length < 4) return [];
  const near = new Map<string, number>();
  for (const [name, e] of nameIndex(ontology).exact) {
    if (!e.known || name.length < 4) continue;
    const d = typoDistance(key, name, max);
    if (d > 0 && d <= max && d < (near.get(e.sym) ?? 9)) near.set(e.sym, d);
  }
  return [...near].sort((a, b) => a[1] - b[1]).slice(0, 5).map(([sym]) => sym);
}

/** Everything a question names: the companies above, and the indices, sectors and unlisted names the ontology knows, in order. */
export function entitiesInQuestion(text: string, ontology: StockOntology): OntologySeed[] {
  const skip = /^\/\S*/.exec(text)?.[0].length || 0;
  const { stocks } = stocksInSentence(text.slice(skip), ontology);
  const found = stocks.flatMap((s) => {
    const entity = ontology.resolveExact(s.sym);
    return entity ? [{ start: s.start + skip, end: s.end + skip, entity }] : [];
  });
  const others = ontology
    .findInText(text)
    .filter((m) => m.entity.type !== 'STOCK' && m.start >= skip && !found.some((f) => m.start < f.end && f.start < m.end));
  return [...found, ...others].sort((a, b) => a.start - b.start).map((m) => m.entity).filter((e, i, list) => list.findIndex((x) => x.id === e.id) === i);
}
