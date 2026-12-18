import type { LiveFeedsData } from '../types';
import type { StockOntology } from '../core/stockOntology';

/** Headlines that are stock tips or listicles: never turned into a suggestion. */
const TIP_RE = /\b(top picks?|stocks? to (buy|sell|watch)|trades? for today|buy or sell|target price|should you (buy|sell)|multibagger|\d+ stocks?\b|scored \d+ on \d+)\b/i;
const MARKET_RE = /\b(sensex|nifty|rbi|repo rate|rupee|fii|fpi|crude|inflation|gdp|sebi|ipo|budget|fed)\b/i;

/** A policy or current-affairs event in a headline: the thing people then ask "what does it mean for stocks" about. */
const AFFAIR_RE =
  /\b(?:trade\s+(?:deal|agreement|pact)|free\s+trade\s+agreement|FTA|Union\s+Budget(?:\s+20\d\d)?|Budget\s+20\d\d|GST\s+(?:Council|rate\s+cut|cut|hike|reform)|PLI\s+scheme|tariffs?|rate\s+(?:hike|cut)|Cabinet\s+(?:approves|nod|clears))\b/i;

/**
 * The event a headline is about, in the headline's own words: "India-EU Trade Deal: 50+ Stocks…" → "India-EU Trade Deal".
 * Takes the matched event words plus the capitalised words just before them (who the deal is with, which budget).
 */
export function affairTopic(title: string): string | null {
  const m = AFFAIR_RE.exec(title);
  if (!m) return null;
  const before = title.slice(0, m.index).trimEnd().split(/\s+/).filter(Boolean);
  const lead: string[] = [];
  for (let i = before.length - 1; i >= 0 && lead.length < 3; i--) {
    const w = before[i].replace(/^[‘'"“(]+/, '');
    if (!/^[A-Z][\w&.'’–-]*$/.test(w) || /[:;,?!]$/.test(before[i])) break;
    lead.unshift(w.replace(/[’']s$/, ''));
  }
  const topic = [...lead, m[0]].join(' ').trim();
  return topic.length >= 6 && topic.length <= 48 ? topic : null;
}

export interface TrendingTopic {
  /** The question a tap sends, in plain words. */
  ask: string;
  headline: string;
  source: string;
  symbol?: string;
}

/**
 * What the synced news feed is talking about right now, as questions a person would ask. Reads only the headlines
 * already on the device — no request is made here.
 */
export function trendingTopics(news: LiveFeedsData['news'] | undefined, ontology: StockOntology, nowMs: number, limit = 4): TrendingTopic[] {
  if (!news?.length) return [];
  const fresh = news
    .map((n) => ({ n, at: Date.parse(n.pubDate) }))
    .filter((x) => Number.isFinite(x.at) && nowMs - x.at < 72 * 3_600_000 && !TIP_RE.test(x.n.title))
    .sort((a, b) => b.at - a.at);
  const out: TrendingTopic[] = [];
  const seen = new Set<string>();
  let marketTaken = false;
  // The current-affairs event the feed mentions most comes first: it is what people ask about.
  const affairs = new Map<string, { count: number; topic: string; headline: string; source: string }>();
  for (const { n } of fresh) {
    const topic = affairTopic(n.title);
    if (!topic) continue;
    const key = topic.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const cur = affairs.get(key);
    if (cur) cur.count++;
    else affairs.set(key, { count: 1, topic, headline: n.title, source: n.source });
  }
  const topAffair = [...affairs.values()].sort((a, b) => b.count - a.count)[0];
  if (topAffair) out.push({ ask: `What does the ${topAffair.topic} mean for sectors and stocks?`, headline: topAffair.headline, source: topAffair.source });
  for (const { n } of fresh) {
    if (out.length >= limit) break;
    const stock = ontology.findInText(n.title).map((m) => m.entity).find((e) => e.type === 'STOCK' && e.symbol);
    if (stock?.symbol) {
      if (seen.has(stock.symbol)) continue;
      seen.add(stock.symbol);
      out.push({ ask: `Why is ${stock.shortName || stock.symbol} in the news?`, headline: n.title, source: n.source, symbol: stock.symbol });
    } else if (!marketTaken && MARKET_RE.test(n.title)) {
      marketTaken = true;
      out.push({ ask: "What's moving the market today?", headline: n.title, source: n.source });
    }
  }
  return out;
}
