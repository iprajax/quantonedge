import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CatalogData, LiveFeedsData, MarketPanelData } from '../types';
import { StockOntology } from '../core/stockOntology';
import { ConversationContext } from '../state/conversationContext';
import { decideWebSearch } from '../core/webIntent';
import { buildContextPills, pillLabel } from './contextPills';
import { affairTopic, trendingTopics } from './trending';

const data = <T,>(f: string): T => JSON.parse(readFileSync(join(__dirname, '../../public/data', f), 'utf8')) as T;
const catalog = data<CatalogData>('catalog.json');
const panel = data<MarketPanelData>('market_panel.json');
const feeds = data<LiveFeedsData>('live_feeds.json');
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names || {}, []);
// The feed's own newest headline is "now", so the test does not age with the calendar.
const NOW = Math.max(...feeds.news.map((n) => Date.parse(n.pubDate)).filter(Number.isFinite)) + 3_600_000;

describe('follow-up suggestions', () => {
  const trending = trendingTopics(feeds.news, ontology, NOW);

  it('trending questions come from the synced headlines, skip tips, and name each stock once', () => {
    expect(trending.length).toBeGreaterThan(0);
    for (const t of trending) {
      expect(feeds.news.some((n) => n.title === t.headline)).toBe(true);
      expect(t.headline).not.toMatch(/top picks|trades? for today|stocks? to buy/i);
      expect(t.ask).not.toMatch(/^\//);
    }
    const syms = trending.map((t) => t.symbol).filter(Boolean);
    expect(new Set(syms).size).toBe(syms.length);
  });

  it('a current-affairs event in the headlines becomes an impact question, in the headline\'s own words', () => {
    expect(affairTopic('India-EU Trade Deal: 50+ Stocks That Could Win Big')).toBe('India-EU Trade Deal');
    expect(affairTopic('India-EU FTA: Key concessions, safeguards & opportunities for India from the ‘mother of all trade deals’')).toBe('India-EU FTA');
    expect(affairTopic('Sensex recovers 655 points from day’s low, Nifty closes above 25,600. What lies ahead?')).toBeNull();
    const affair = trending.find((t) => /mean for sectors and stocks\?$/.test(t.ask));
    expect(affair).toBeTruthy();
    expect(feeds.news.some((n) => n.title === affair!.headline)).toBe(true);
    expect(decideWebSearch(affair!.ask).kind).toBe('impact');
  });

  it('a trending question is one the web search answers', () => {
    for (const t of trending) expect(decideWebSearch(t.ask).use).toBe(true);
    expect(decideWebSearch('Latest news on HDFC Bank').kind).toBe('news');
  });

  it('the question just answered is not offered back; after an impact brief the row leads with what the brief named', () => {
    const affair = trending.find((t) => /mean for sectors and stocks\?$/.test(t.ask))!;
    const base = { entities: [], ontology, context: new ConversationContext(), trending, freshTopic: true };
    expect(buildContextPills(base)).toContain(affair.ask);
    const after = buildContextPills({ ...base, justAsked: `${affair.ask.toLowerCase().replace(/\?$/, '')} ` });
    expect(after).not.toContain(affair.ask);
    expect(after.length).toBeGreaterThan(1);
    const brief = buildContextPills({ ...base, justAsked: affair.ask, cardPills: ['/ta SRF', '/sector Textiles'] });
    expect(brief.slice(0, 2)).toEqual(['/ta SRF', '/sector Textiles']);
    expect(brief.map(pillLabel).slice(0, 2)).toEqual(['SRF chart & trend', 'Textiles sector']);
  });

  it('a stock answer gets a mixed row: its news, two deeper looks, one trending topic — five at most', () => {
    const bse = ontology.resolve('BSE')!;
    const pills = buildContextPills({ cardPills: ['/dcf BSE', '/fscore BSE', '/var BSE', '/mtf BSE'], entities: [bse], ontology, context: new ConversationContext(), lastCommand: '/ta BSE', trending });
    expect(pills.length).toBeLessThanOrEqual(5);
    expect(pills.filter((p) => p.startsWith('/')).length).toBeLessThanOrEqual(4);
    expect(pills.some((p) => /^Latest news on /.test(p))).toBe(true);
    expect(pills.some((p) => trending.some((t) => t.ask === p))).toBe(true);
    expect(pills.some((p) => p.toLowerCase().startsWith('/ta '))).toBe(false);
  });

  it('labels read as questions, not command names', () => {
    expect(pillLabel('/dcf BSE')).toBe('What is BSE worth?');
    expect(pillLabel('/deepcompare RELIANCE TCS')).toBe('RELIANCE vs TCS');
    expect(pillLabel('/pulse')).toBe('How is the market today?');
    expect(pillLabel('/goal 10000000 0 12% 15y')).toBe('Saving for a goal · ₹1 Cr, 15y');
    expect(pillLabel('/sip 19819 12 15')).toBe('Monthly SIP · ₹19,819');
    expect(pillLabel('/anomalies SBIN')).toBe('Anything unusual in SBIN?');
    expect(pillLabel('Latest news on HDFC Bank')).toBe('Latest news on HDFC Bank');
    for (const c of catalog.commands.slice(0, 400)) expect(pillLabel(`/${c.id}`)).not.toMatch(/^[A-Z0-9]{2,}$/);
  });
});
