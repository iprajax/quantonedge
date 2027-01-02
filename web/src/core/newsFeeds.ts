/**
 * Business-news feeds a browser page can read directly: the publishers serve them with open cross-origin headers, so no
 * reader service sits in between. Each feed is downloaded whole and searched on this device — the question never
 * leaves the browser for these. Checked 18 Dec 2026: 200 items a feed, each with a one- or two-sentence description,
 * about 44 KB a feed over the wire.
 */
import { GENERIC, salientTerms, stemSet } from './webIntent';

export const NEWS_FEEDS = [
  { id: 'cnbctv18-market', publisher: 'CNBC TV18', host: 'www.cnbctv18.com', path: '/commonfeeds/v1/cne/rss/market.xml' },
  { id: 'cnbctv18-economy', publisher: 'CNBC TV18', host: 'www.cnbctv18.com', path: '/commonfeeds/v1/cne/rss/economy.xml' },
  { id: 'cnbctv18-business', publisher: 'CNBC TV18', host: 'www.cnbctv18.com', path: '/commonfeeds/v1/cne/rss/business.xml' },
  { id: 'news18-business', publisher: 'News18', host: 'www.news18.com', path: '/commonfeeds/v1/eng/rss/business.xml' },
  { id: 'firstpost-business', publisher: 'Firstpost', host: 'www.firstpost.com', path: '/commonfeeds/v1/mfp/rss/business.xml' },
] as const;

export const NEWS_FEED_HOSTS: string[] = Array.from(new Set(NEWS_FEEDS.map((f) => f.host)));
export const NEWS_FEED_PUBLISHERS: string[] = Array.from(new Set(NEWS_FEEDS.map((f) => f.publisher)));

export interface FeedArticle {
  title: string;
  url: string;
  summary: string;
  publisher: string;
  publishedMs?: number;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…' };

/** Feed text without its markup, CDATA wrapper and codes such as `&amp;`. */
export function plain(raw: string): string {
  let s = raw.trim();
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(s);
  if (cdata) s = cdata[1];
  // Twice: a feed escapes its markup once, and the text inside may carry entities of its own.
  for (let i = 0; i < 2; i++) {
    s = s
      .replace(/<[^>]*>/g, ' ')
      .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
      .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
  }
  return s.replace(/\s+/g, ' ').trim();
}

function tagOf(item: string, tag: string): string {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(item);
  return m ? m[1] : '';
}

/** Reads an RSS document without a DOM, so the same code runs in the page and in tests. */
export function parseRssXml(xml: string, publisher: string): FeedArticle[] {
  const out: FeedArticle[] = [];
  const items = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
  for (const item of items) {
    const title = plain(tagOf(item, 'title'));
    const url = plain(tagOf(item, 'link'));
    if (!title || !/^https:\/\//i.test(url)) continue;
    const at = Date.parse(plain(tagOf(item, 'pubDate')));
    out.push({ title, url, summary: plain(tagOf(item, 'description')), publisher, publishedMs: Number.isFinite(at) ? at : undefined });
  }
  return out;
}

const CACHE_TTL_MS = 10 * 60_000;
let cached: { at: number; articles: FeedArticle[]; ok: number } | null = null;

export function clearNewsFeedCache(): void {
  cached = null;
}

/** Downloads every feed (in parallel) and returns the articles, newest first. A feed that fails is skipped. */
export async function loadNewsFeeds(
  opts: { fetchImpl?: FetchLike; nowMs?: number; timeoutMs?: number } = {},
): Promise<{ articles: FeedArticle[]; ok: number; asked: number; fromCache: boolean }> {
  const nowMs = opts.nowMs ?? Date.now();
  if (cached && nowMs - cached.at < CACHE_TTL_MS) return { articles: cached.articles, ok: cached.ok, asked: NEWS_FEEDS.length, fromCache: true };
  const fetchImpl: FetchLike = opts.fetchImpl ?? ((u, i) => fetch(u, i));
  const timeoutMs = opts.timeoutMs ?? 6500;
  const one = async (f: (typeof NEWS_FEEDS)[number]): Promise<FeedArticle[] | null> => {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctl?.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`https://${f.host}${f.path}`, { signal: ctl?.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) return null;
      return parseRssXml(await res.text(), f.publisher);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  const lists = await Promise.all(NEWS_FEEDS.map(one));
  const seen = new Set<string>();
  const articles: FeedArticle[] = [];
  for (const list of lists) {
    for (const a of list || []) {
      const key = a.url.replace(/[?#].*$/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      articles.push(a);
    }
  }
  articles.sort((a, b) => (b.publishedMs || 0) - (a.publishedMs || 0));
  const ok = lists.filter(Boolean).length;
  // A partial download is not remembered, so the next search tries the missing feeds again.
  if (ok === NEWS_FEEDS.length) cached = { at: nowMs, articles, ok };
  return { articles, ok, asked: NEWS_FEEDS.length, fromCache: false };
}

/**
 * The articles about the question. With a company named, an article must name it; otherwise it must carry at least
 * two of the question's specific words (or the only one there is). Ranking happens later, with every other source.
 */
export function searchNewsFeeds(articles: FeedArticle[], terms: string[], entity: string | undefined, limit = 40): FeedArticle[] {
  const specific = terms.filter((t) => !GENERIC.has(t));
  if (!specific.length) return [];
  const entityStems = entity ? salientTerms(entity).filter((t) => !GENERIC.has(t)) : [];
  const need = Math.min(2, specific.length);
  const scored: { a: FeedArticle; hits: number }[] = [];
  for (const a of articles) {
    const words = stemSet(`${a.title} ${a.summary}`);
    if (entityStems.length && !entityStems.every((t) => words.has(t))) continue;
    const hits = specific.filter((t) => words.has(t)).length;
    if (hits >= (entityStems.length ? 1 : need)) scored.push({ a, hits });
  }
  scored.sort((x, y) => y.hits - x.hits || (y.a.publishedMs || 0) - (x.a.publishedMs || 0));
  return scored.slice(0, limit).map((s) => s.a);
}
