import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  WEB_MAX_RESULTS,
  WEB_MIN_RESULTS,
  WEB_SEARCH_HOSTS,
  buildWebAnswerPrompt,
  buildWebContext,
  buildWebQueries,
  buildWebResultsCard,
  cleanWebAnswer,
  clearWebSearchCache,
  coveredLocally,
  decideWebSearch,
  extractiveSummary,
  parseBingNews,
  parseDuckDuckGo,
  parseNews,
  parseWikipedia,
  rankWebResults,
  searchWeb,
  verifyWebAnswer,
  webPrivacyNote,
} from './webSearch';
import { NEWS_FEED_HOSTS } from './newsFeeds';
import { webSwitch } from './webIntent';

/** Real responses, recorded on 17 Dec 2026 from the three endpoints the browser calls. Nothing here is made up. */
const FIX = path.resolve(__dirname, '__fixtures__/web');
const load = (name: string) => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'));
const NOW = Date.parse('2026-12-17T12:00:00Z');

/** A fetch that answers from the recordings and notes every URL asked for. */
/** Recorded real feeds (the first 80 items of each, 18 Dec 2026). The two feeds not recorded answer 503, as a feed that is down would. */
const FEED_FIXTURES: Record<string, string> = {
  'www.cnbctv18.com/commonfeeds/v1/cne/rss/economy.xml': 'feed_cnbctv18_economy.xml',
  'www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml': 'feed_cnbctv18_market.xml',
  'www.firstpost.com/commonfeeds/v1/mfp/rss/business.xml': 'feed_firstpost_business.xml',
};

function recordedFetch(map: { ddg?: string; wiki?: string; news?: string; bing?: string; bingImpact?: string; feeds?: boolean }, calls: string[] = [], fail: string[] = []) {
  return async (url: string): Promise<Response> => {
    calls.push(url);
    const u = new URL(url);
    const host = u.host;
    if (NEWS_FEED_HOSTS.includes(host)) {
      const fx = map.feeds === false ? undefined : FEED_FIXTURES[`${host}${u.pathname}`];
      if (!fx || fail.includes(host)) return new Response('', { status: 503 });
      return new Response(fs.readFileSync(path.join(FIX, fx), 'utf8'), { status: 200, headers: { 'content-type': 'application/xml' } });
    }
    const feed = host === WEB_SEARCH_HOSTS.rssReader ? decodeURIComponent(url.split('rss_url=')[1] || '') : '';
    const isBing = feed.includes(`${WEB_SEARCH_HOSTS.bingNews}/news`);
    const pick =
      host === WEB_SEARCH_HOSTS.duckduckgo
        ? map.ddg
        : host === WEB_SEARCH_HOSTS.wikipedia
          ? map.wiki
          : isBing
            ? /impact(?:\+|%20|\s)sectors/.test(decodeURIComponent(feed)) && map.bingImpact
              ? map.bingImpact
              : map.bing
            : feed
              ? map.news
              : undefined;
    if (!pick || fail.includes(host)) return new Response('', { status: 503 });
    return new Response(fs.readFileSync(path.join(FIX, pick), 'utf8'), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

beforeEach(() => clearWebSearchCache());

describe('when to use the web', () => {
  const yes: [string, string][] = [
    ['search the web for HDFC Bank board changes', 'explicit'],
    ['google Atomberg funding', 'explicit'],
    ['look up the SEBI order on finfluencers', 'explicit'],
    ['why is HDFC Bank falling today', 'news'],
    ['why did Reliance fall', 'news'],
    ['latest news on TCS', 'news'],
    ['what happened in the RBI policy this week', 'news'],
    ['who is the CEO of HDFC Bank', 'knowledge'],
    ['when was BSE founded', 'knowledge'],
    ['what is the current repo rate', 'mixed'],
  ];
  it.each(yes)('"%s" → %s', (q, kind) => {
    const d = decideWebSearch(q, { stockEntities: 1 });
    expect(d.use).toBe(true);
    expect(d.kind).toBe(kind);
    expect(d.reason.length).toBeGreaterThan(10);
  });

  const no = [
    '/ta HDFCBANK',
    '@@open-models',
    'hi',
    'is TCS expensive',
    'compare HDFCBANK and ICICIBANK',
    'I have ₹5 lakh, where does it go',
    'my SIP is 40000 a month, is that enough',
    'I am 32 and in the 30% slab',
    'what is the GMP of the next IPO',
    'calculate CAGR from 100 to 250 in 5 years',
    'should I look at RELIANCE',
  ];
  it.each(no)('"%s" stays on the device', (q) => {
    expect(decideWebSearch(q, { stockEntities: 1 }).use).toBe(false);
  });

  it('a "what is X" the local playbooks cover stays local; one they do not goes to the web', () => {
    expect(decideWebSearch('what is momentum investing', { localPlaybookHits: 2 }).use).toBe(false);
    const d = decideWebSearch('what is securities transaction tax', { localPlaybookHits: 0 });
    expect(d).toMatchObject({ use: true, kind: 'knowledge' });
  });

  it('knows which questions a local playbook already covers', () => {
    const topics = ['momentum Momentum 12-1 trend relative strength', 'rsi RSI oversold mean reversion', 'piotroski Piotroski F-Score quality'];
    expect(coveredLocally('what is momentum investing', topics)).toBe(true);
    expect(coveredLocally('explain the Piotroski F-score', topics)).toBe(true);
    expect(coveredLocally('what is RSI', topics)).toBe(true);
    expect(coveredLocally('what is securities transaction tax', topics)).toBe(false);
    expect(coveredLocally('what is a demat account', topics)).toBe(false);
    expect(coveredLocally('what is the share price', topics)).toBe(false);
  });

  it('"tell me about" a listed company stays with the desk; about anything else it is a lookup', () => {
    expect(decideWebSearch('tell me about HDFC Bank', { stockEntities: 1 }).use).toBe(false);
    expect(decideWebSearch('tell me about Atomberg', { stockEntities: 0 })).toMatchObject({ use: true, kind: 'knowledge' });
  });

  it('an explicit ask wins even when the text is personal — the query builder strips the personal parts', () => {
    expect(decideWebSearch('search the web for my bank HDFC Bank news').kind).toBe('explicit');
  });
});

describe('switching the web search on and off in words', () => {
  it('takes an order about the setting', () => {
    for (const q of ['turn off web search', 'do not search online', 'disable auto web search', 'stop searching the web', 'switch off the web', 'Please turn web search off', "don't look things up online", 'no web search']) {
      expect(webSwitch(q), q).toBe('off');
    }
    for (const q of ['turn on web search', 'switch the web search back on', 'enable web search', 'web search on']) expect(webSwitch(q), q).toBe('on');
    expect(webSwitch('how do I turn off web search?')).toBe('about');
  });

  it('leaves questions alone', () => {
    for (const q of ['search the web for SBI results', 'why did SBI turn off web search', 'web search for the repo rate', 'which internet stocks are on a run', 'internet companies in India', 'turn off the fan']) {
      expect(webSwitch(q), q).toBeNull();
    }
  });
});

describe('building the queries', () => {
  it('leads with the company name and turns a move into a "shares" news search', () => {
    const q = buildWebQueries('why is HDFC Bank falling today?', 'news', { entityName: 'HDFC Bank Limited', entityAliases: ['hdfc bank', 'hdfcbank'] });
    expect(q.entity).toBe('HDFC Bank');
    expect(q.topic).toBe('HDFC Bank');
    expect(q.news).toBe('"HDFC Bank" shares');
    expect(q.newsWindowDays).toBe(7);
    expect(q.terms).toEqual(['hdfc', 'bank', 'fall']);
  });

  it('strips the search phrasing and the question scaffolding', () => {
    expect(buildWebQueries('search the web for Atomberg funding', 'explicit').wiki).toBe('Atomberg funding');
    expect(buildWebQueries('what is securities transaction tax?', 'knowledge').topic).toBe('securities transaction tax');
    expect(buildWebQueries('what is the current repo rate', 'mixed').topic).toBe('repo rate');
    expect(buildWebQueries('explain the Piotroski F-score in simple words', 'knowledge').topic).toBe('Piotroski F-score');
  });

  it('a follow-up that only says "it" is searched for the company the chat is about', () => {
    const q = buildWebQueries('why did it fall this week', 'news', { activeEntityName: 'Reliance Industries Ltd' });
    expect(q.entity).toBe('Reliance Industries');
    expect(q.news).toBe('"Reliance Industries" shares');
    // …but a question that names nothing and has no pronoun is not silently pinned to an old company.
    expect(buildWebQueries('latest RBI policy news', 'news', { activeEntityName: 'Reliance Industries Ltd' }).entity).toBeUndefined();
  });

  it('never lets an amount, a phone number or an email into any query', () => {
    const q = buildWebQueries('search the web for HDFC Bank dividend, I hold ₹3,62,500 worth, mail a@b.com call 9876543210 about 12 lakh', 'explicit', {
      entityName: 'HDFC Bank',
    });
    for (const sent of [q.topic, q.wiki, q.news, q.display]) {
      expect(sent).not.toMatch(/3,62,500|362500|9876543210|a@b\.com|₹|lakh/i);
    }
    expect(q.news).toContain('"HDFC Bank"');
    expect(q.news).toContain('dividend');
  });
});

describe('reading the three sources (recorded responses)', () => {
  it('DuckDuckGo: the abstract, with the facts row the question asks for first', () => {
    const r = parseDuckDuckGo(load('ddg_hdfc_bank.json'), ['hdfc', 'bank', 'ceo']);
    expect(r[0]).toMatchObject({ source: 'duckduckgo', part: 'abstract', title: 'HDFC Bank', url: 'https://en.wikipedia.org/wiki/HDFC_Bank' });
    expect(r[0].facts?.[0]).toMatch(/^Key people: /);
    expect(r[0].factsAsked).toBe(1);
    expect(r[0].snippet).toMatch(/[.…]$/);
    expect(r.filter((x) => x.part === 'related').length).toBeGreaterThanOrEqual(2);
    for (const x of r) {
      expect(x.url).toMatch(/^https:\/\//);
      expect(x.title).not.toMatch(/<|>/);
      expect(x.snippet).not.toMatch(/<a |<\/a>/);
    }
  });

  it('DuckDuckGo returns nothing for a sentence — which is why two more sources are asked', () => {
    expect(parseDuckDuckGo(load('ddg_empty.json'))).toEqual([]);
    expect(parseDuckDuckGo(null)).toEqual([]);
    expect(parseDuckDuckGo('nonsense')).toEqual([]);
  });

  it('Wikipedia: titles, links and snippets with the highlight markup removed', () => {
    const r = parseWikipedia(load('wiki_repo_rate.json'));
    expect(r.length).toBe(6);
    expect(r.map((x) => x.title)).toContain('Reserve Bank of India');
    expect(r[0].url).toBe('https://en.wikipedia.org/wiki/Repurchase_agreement');
    for (const x of r) expect(x.snippet).not.toMatch(/searchmatch|<span/);
    expect(parseWikipedia({})).toEqual([]);
  });

  it('Bing News: a line of the article, the publisher\'s own https link, and no slug-only tag pages', () => {
    const r = parseBingNews(load('bingnews_repo_rate.json'));
    expect(r.length).toBeGreaterThanOrEqual(8);
    for (const x of r) {
      expect(x.url).toMatch(/^https:\/\//);
      expect(x.url).not.toMatch(/bing\.com\/news\/apiclick/);
      expect(x.site).toBe(new URL(x.url).host.replace(/^www\./, ''));
      expect(x.title).toMatch(/\s/);
      expect(x.snippet.length).toBeGreaterThan(20);
      expect(x.publishedMs).toBeLessThan(NOW);
    }
    expect(r.some((x) => /hiked the repo rate by 50 bps to 6%/.test(x.snippet))).toBe(true);
  });

  it('the reader\'s "feed host is rate limiting" reply is read as no results, not as an error', () => {
    expect(parseNews(load('gnews_rate_limited.json'))).toEqual([]);
    expect(parseBingNews(load('gnews_rate_limited.json'))).toEqual([]);
  });

  it('news: publisher split from the headline, dates read as UTC', () => {
    const r = parseNews(load('gnews_repo_rate.json'));
    expect(r.length).toBe(10);
    const hindu = r.find((x) => x.site === 'The Hindu');
    expect(hindu?.title).toMatch(/^RBI hikes repo rate by 50 bps to 6%/);
    expect(hindu?.title).not.toMatch(/The Hindu$/);
    for (const x of r) {
      expect(x.url).toMatch(/^https:\/\/news\.google\.com\//);
      expect(x.publishedMs).toBeGreaterThan(Date.parse('2026-11-15T00:00:00Z'));
      expect(x.publishedMs).toBeLessThan(NOW);
    }
    expect(parseNews({ status: 'error' })).toEqual([]);
  });
});

describe('ranking and filtering', () => {
  it('drops buy/sell tips and live-quote pages from real headlines, and says how many', () => {
    const q = buildWebQueries('why is HDFC Bank falling today', 'news', { entityName: 'HDFC Bank', entityAliases: ['hdfc bank'] });
    const { results, dropped } = rankWebResults(parseNews(load('gnews_hdfc_bank.json')), q, 'news', NOW);
    const titles = results.map((r) => r.title).join('\n');
    expect(titles).not.toMatch(/Stock Of The Day|Tgt|price target|top pick|stocks to watch/i);
    expect(titles).not.toMatch(/Share Price - Live|Stock Price, News, Quote/i);
    expect(dropped.tips).toBeGreaterThanOrEqual(3);
    expect(dropped.boilerplate).toBeGreaterThanOrEqual(2);
    // What is left is actual reporting about the company, each headline naming it.
    expect(results.length).toBeGreaterThanOrEqual(3);
    for (const r of results) expect(r.title).toMatch(/HDFC Bank/i);
    expect(results.map((r) => r.n)).toEqual(results.map((_, i) => i + 1));
  });

  it('a result that shares no specific word with the question is thrown out', () => {
    const q = buildWebQueries('what is the current repo rate', 'mixed');
    const { results, dropped } = rankWebResults(parseDuckDuckGo(load('ddg_piotroski.json')), q, 'mixed', NOW);
    expect(results).toEqual([]);
    expect(dropped.offTopic).toBeGreaterThan(0);
  });

  it('never keeps more than the maximum, and merges the same story from two outlets', () => {
    const q = buildWebQueries('what is the current repo rate', 'mixed');
    const raw = [...parseNews(load('gnews_repo_rate.json')), ...parseWikipedia(load('wiki_repo_rate.json')), ...parseNews(load('gnews_repo_rate.json'))];
    const { results, dropped } = rankWebResults(raw, q, 'mixed', NOW);
    expect(results.length).toBeLessThanOrEqual(WEB_MAX_RESULTS);
    expect(results.length).toBeGreaterThanOrEqual(WEB_MIN_RESULTS);
    expect(dropped.duplicates).toBeGreaterThan(0);
    expect(new Set(results.map((r) => r.url)).size).toBe(results.length);
    const scores = results.map((r) => r.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });
});

describe('the whole search', () => {
  it('a "current figure" question: 5–8 results, mixing dated news with background', async () => {
    const calls: string[] = [];
    const q = buildWebQueries('what is the current repo rate', 'mixed');
    const out = await searchWeb(q, 'mixed', { fetchImpl: recordedFetch({ ddg: 'ddg_repo_rate.json', wiki: 'wiki_repo_rate.json', news: 'gnews_repo_rate.json', bing: 'bingnews_repo_rate.json' }, calls), nowMs: NOW });
    expect(out.results.length).toBeGreaterThanOrEqual(WEB_MIN_RESULTS);
    expect(out.results.length).toBeLessThanOrEqual(WEB_MAX_RESULTS);
    expect(out.results.some((r) => r.part === 'article')).toBe(true);
    expect(out.results.some((r) => r.part !== 'article')).toBe(true);
    expect(out.results.filter((r) => r.part === 'article').length).toBeLessThanOrEqual(WEB_MAX_RESULTS - 2);
    // The articles that carry a line of text (Bing News) are what make the question answerable.
    expect(out.results.some((r) => r.source === 'bing' && /6\s?(?:%|per cent)/.test(`${r.title} ${r.snippet}`))).toBe(true);
    // The results that state the figure itself come first.
    expect(`${out.results[0].title} ${out.results[0].snippet}`).toMatch(/repo rate[^.]{0,40}6\s?(?:%|per cent)/i);
    expect(out.runs.map((r) => r.source)).toEqual(['feeds', 'duckduckgo', 'wikipedia', 'news', 'bing']);
    // Four search calls (both news searches go through the one reader) plus the five publisher feeds — over https, to known hosts only.
    const searchCalls = calls.filter((u) => !NEWS_FEED_HOSTS.includes(new URL(u).host));
    const feedCalls = calls.filter((u) => NEWS_FEED_HOSTS.includes(new URL(u).host));
    expect(searchCalls.length).toBe(4);
    expect(feedCalls.length).toBe(5);
    // The feeds are fetched whole: no search word, no query string at all, goes to a publisher.
    for (const u of feedCalls) expect(new URL(u).search).toBe('');
    for (const u of calls) {
      expect(u).toMatch(/^https:\/\//);
      expect([WEB_SEARCH_HOSTS.duckduckgo, WEB_SEARCH_HOSTS.wikipedia, WEB_SEARCH_HOSTS.rssReader, ...NEWS_FEED_HOSTS]).toContain(new URL(u).host);
    }
    expect(decodeURIComponent(calls.find((u) => u.includes('duckduckgo'))!)).toContain('q=repo rate');
  });

  it('a company fact: DuckDuckGo answers first, and the news search is not sent when it is not needed', async () => {
    const calls: string[] = [];
    const q = buildWebQueries('who is the CEO of HDFC Bank', 'knowledge', { entityName: 'HDFC Bank', entityAliases: ['hdfc bank'] });
    const out = await searchWeb(q, 'knowledge', { fetchImpl: recordedFetch({ ddg: 'ddg_hdfc_bank.json', wiki: 'wiki_hdfc_bank.json', news: 'gnews_hdfc_bank.json', bing: 'bingnews_hdfc_bank.json' }, calls), nowMs: NOW });
    expect(out.results[0]).toMatchObject({ source: 'duckduckgo', part: 'abstract', title: 'HDFC Bank' });
    expect(out.results[0].facts?.[0]).toMatch(/^Key people: /);
    expect(extractiveSummary(out.results, out.queries).split('\n')[0]).toMatch(/^- Key people: .* \[1\]$/);
    // A page that merely contains the name (a namesake, a list) scores well below the company's own page.
    const namesake = out.results.find((r) => /Sri Lanka/.test(r.title));
    expect(namesake).toBeDefined();
    expect(out.results[0].score - namesake!.score).toBeGreaterThan(1.5);
    // Enough came back from the two reference sources, so the news search was never sent.
    expect(calls.some((u) => u.includes(WEB_SEARCH_HOSTS.rssReader))).toBe(false);
    expect(out.results.length).toBeGreaterThanOrEqual(WEB_MIN_RESULTS);
    expect(new Set(out.results.map((r) => r.url)).size).toBe(out.results.length);
  });

  it('one source down: the others still answer, and the failure is recorded, not hidden', async () => {
    const q = buildWebQueries('what is the current repo rate', 'mixed');
    const out = await searchWeb(q, 'mixed', {
      fetchImpl: recordedFetch({ ddg: 'ddg_repo_rate.json', wiki: 'wiki_repo_rate.json', news: 'gnews_repo_rate.json', bing: 'bingnews_repo_rate.json' }, [], [WEB_SEARCH_HOSTS.duckduckgo]),
      nowMs: NOW,
    });
    expect(out.runs.find((r) => r.source === 'duckduckgo')).toMatchObject({ ok: false, got: 0 });
    expect(out.results.length).toBeGreaterThanOrEqual(WEB_MIN_RESULTS);
  });

  it('a slow source does not hold up the answer once five results are in; it is recorded as not received', async () => {
    const fast = recordedFetch({ ddg: 'ddg_hdfc_bank.json', wiki: 'wiki_hdfc_bank.json', news: 'gnews_hdfc_bank.json', bing: 'bingnews_hdfc_bank.json' });
    const slowDdg = async (url: string) => {
      if (new URL(url).host === WEB_SEARCH_HOSTS.duckduckgo) await new Promise((r) => setTimeout(r, 400));
      return fast(url);
    };
    const q = buildWebQueries('why is HDFC Bank falling today', 'news', { entityName: 'HDFC Bank', entityAliases: ['hdfc bank'] });
    const t0 = Date.now();
    const out = await searchWeb(q, 'news', { fetchImpl: slowDdg, nowMs: NOW, softWaitMs: 40 });
    expect(Date.now() - t0).toBeLessThan(350);
    expect(out.runs.find((r) => r.source === 'duckduckgo')).toMatchObject({ ok: false, got: 0 });
    expect(out.results.length).toBeGreaterThanOrEqual(WEB_MIN_RESULTS);
    expect(out.results.every((r) => r.part === 'article')).toBe(true);
    // A partial search is not remembered: asking again goes back to every source.
    const again = await searchWeb(q, 'news', { fetchImpl: fast, nowMs: NOW + 1000 });
    expect(again.fromCache).toBe(false);
    expect(again.results.some((r) => r.source === 'duckduckgo')).toBe(true);
  });

  it('everything down: an empty, honest outcome — never a thrown error or invented results', async () => {
    const q = buildWebQueries('latest news on TCS', 'news', { entityName: 'Tata Consultancy Services' });
    const out = await searchWeb(q, 'news', { fetchImpl: async () => { throw new TypeError('Failed to fetch'); }, nowMs: NOW });
    expect(out.results).toEqual([]);
    expect(out.runs.every((r) => !r.ok)).toBe(true);
  });

  it('the same question inside ten minutes is answered from memory, with no new request', async () => {
    const calls: string[] = [];
    const f = recordedFetch({ ddg: 'ddg_repo_rate.json', wiki: 'wiki_repo_rate.json', news: 'gnews_repo_rate.json', bing: 'bingnews_repo_rate.json' }, calls);
    const q = buildWebQueries('what is the current repo rate', 'mixed');
    await searchWeb(q, 'mixed', { fetchImpl: f, nowMs: NOW });
    const n = calls.length;
    const again = await searchWeb(q, 'mixed', { fetchImpl: f, nowMs: NOW + 60_000 });
    expect(again.fromCache).toBe(true);
    expect(calls.length).toBe(n);
    await searchWeb(q, 'mixed', { fetchImpl: f, nowMs: NOW + 11 * 60_000 });
    expect(calls.length).toBeGreaterThan(n);
  });
});

describe('answering from the results', () => {
  const run = async () => {
    const q = buildWebQueries('what is the current repo rate', 'mixed');
    return searchWeb(q, 'mixed', { fetchImpl: recordedFetch({ ddg: 'ddg_repo_rate.json', wiki: 'wiki_repo_rate.json', news: 'gnews_repo_rate.json', bing: 'bingnews_repo_rate.json' }), nowMs: NOW });
  };

  it('the model reads numbered sources with site and date, within the size budget', async () => {
    const out = await run();
    const ctx = buildWebContext(out.results, 1400);
    const lines = ctx.split('\n');
    expect(lines.length).toBe(out.results.length);
    lines.forEach((l, i) => expect(l.startsWith(`[${i + 1}] `)).toBe(true));
    expect(ctx).toMatch(/\d{1,2} Dec 2026/);
    expect(ctx.length).toBeLessThan(2400);
    const prompt = buildWebAnswerPrompt('what is the current repo rate', out.results.length);
    expect(prompt).toContain(`ONE of the ${out.results.length} numbered results`);
    expect(prompt).toContain('• <what result 2 says> [2]');
  });

  it('with no model loaded, the summary is lines lifted from the sources, each cited', async () => {
    const out = await run();
    const s = extractiveSummary(out.results, out.queries);
    const lines = s.split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const l of lines) {
      const n = Number(/\[(\d)\]$/.exec(l)?.[1]);
      expect(n).toBeGreaterThanOrEqual(1);
      const src = out.results[n - 1];
      // Every line is text that really is in that source — nothing composed.
      const body = l.replace(/^- /, '').replace(/\.? \[\d\]$/, '').replace(`${src.title}: `, '');
      for (const part of body.split(' — ')) {
        expect(`${src.title} ${src.snippet} ${(src.facts || []).join('; ')}`).toContain(part.replace(/…$/, '').slice(0, 60));
      }
    }
  });

  describe('checking the model against its sources', () => {
    const hdfc = async () => {
      const q = buildWebQueries('why is HDFC Bank falling today', 'news', { entityName: 'HDFC Bank', entityAliases: ['hdfc bank'] });
      return searchWeb(q, 'news', { fetchImpl: recordedFetch({ ddg: 'ddg_hdfc_bank.json', wiki: 'wiki_hdfc_bank.json', news: 'gnews_hdfc_bank.json', bing: 'bingnews_hdfc_bank.json' }), nowMs: NOW });
    };
    const numberOf = (out: Awaited<ReturnType<typeof hdfc>>, re: RegExp) => out.results.find((r) => re.test(r.title))!.n;

    it('removes what a small model made up (this is what Qwen3.5 0.8B really wrote for these sources)', async () => {
      const out = await hdfc();
      const wrote =
        'As of December 13th, 2026, HDFC Bank shares were reportedly shedding their initial gains due to market conditions favoring other sectors, which align with findings indicating that shares have closed marginally below previous prices based on earlier trading data [2]. ' +
        'While some sources suggest potential future adjustments if earnings reports improve, this specific drop does not reflect current fundamental performance alone but rather reactive volatility observed during recent sessions where similar declines occurred across multiple listed entities before closing out [3], [5]. ' +
        'Furthermore, while HDFC Bank is noted as a major public entity under various indices, it remains important to note that investment decisions regarding such companies should be made independently by investors who seek accurate analysis of their actual risk profile without relying solely on external predictions or speculation [4], [8].';
      const v = verifyWebAnswer(wrote, out.results, out.queries);
      expect(v.kept).toBe(0);
      expect(v.removed).toBe(3);
      expect(v.text).toBe('');
    });

    it('keeps the faithful bullets the same model wrote once shown the format, reading "Result 2 states that…" as a citation', async () => {
      const out = await hdfc();
      const flat = numberOf(out, /holds flat/);
      const shed = numberOf(out, /shed early gains/);
      const esg = numberOf(out, /hovers near ₹874/);
      // Qwen3.5 0.8B's real output shape for these sources, with the result numbers of this run.
      const wrote =
        `• Result ${flat} states that HDFC Bank shares have held flat because early gains have faded over time.\n` +
        `• Result ${shed} indicates that shares have shed their earlier gains to trade at a marginally lower price level compared to current bids.\n` +
        `• Result ${esg} notes that the stock has been hovering very closely around the ₹874 mark on trading charts.`;
      const v = verifyWebAnswer(wrote, out.results, out.queries);
      expect(v.kept).toBe(3);
      expect(v.removed).toBe(0);
      const lines = v.text.split('\n');
      expect(lines[0]).toBe(`• HDFC Bank shares have held flat because early gains have faded over time. [${flat}]`);
      expect(lines[1]).toMatch(new RegExp(`^• Shares have shed their earlier gains .* \\[${shed}\\]$`));
      expect(lines[2]).toMatch(new RegExp(`₹874 mark on trading charts\\. \\[${esg}\\]$`));
    });

    it('removes a statement that names someone the cited source does not', async () => {
      const out = await hdfc();
      const shed = numberOf(out, /shed early gains/);
      const v = verifyWebAnswer(`• HDFC Bank shares shed early gains to close marginally lower after Bernstein cut its rating [${shed}]`, out.results, out.queries);
      expect(v).toMatchObject({ kept: 0, removed: 1 });
    });

    it('keeps a faithful restatement, with its citation', async () => {
      const out = await hdfc();
      const shed = numberOf(out, /shed early gains/);
      const esg = numberOf(out, /hovers near ₹874/);
      const v = verifyWebAnswer(
        `- HDFC Bank shares closed marginally lower after shedding early gains [${shed}].\n- The stock slipped as an ESG rating was disclosed, hovering near ₹874 [${esg}].`,
        out.results,
        out.queries,
      );
      expect(v.kept).toBe(2);
      expect(v.removed).toBe(0);
      expect(v.text.split('\n')).toEqual([
        `• HDFC Bank shares closed marginally lower after shedding early gains. [${shed}]`,
        `• The stock slipped as an ESG rating was disclosed, hovering near ₹874. [${esg}]`,
      ]);
    });

    it('removes a statement whose number is not in the cited source, and one citing the wrong source', async () => {
      const out = await hdfc();
      const shed = numberOf(out, /shed early gains/);
      const esg = numberOf(out, /hovers near ₹874/);
      const v = verifyWebAnswer(
        `- HDFC Bank shares closed 4.2% lower after shedding early gains [${shed}].\n- The stock slipped as an ESG rating was disclosed, hovering near ₹874 [${shed}].\n- HDFC Bank shares slipped as its ESG rating was disclosed [${esg}].`,
        out.results,
        out.queries,
      );
      expect(v.kept).toBe(1);
      expect(v.removed).toBe(2);
      expect(v.text).toBe(`HDFC Bank shares slipped as its ESG rating was disclosed. [${esg}]`);
    });

    it('a statement with no citation survives only when one source clearly says it, and is given that number', async () => {
      const out = await hdfc();
      const shed = numberOf(out, /shed early gains/);
      const v = verifyWebAnswer('HDFC Bank shares shed early gains to close marginally lower.\nInvestors should always diversify across sectors and review their risk profile.', out.results, out.queries);
      expect(v.kept).toBe(1);
      expect(v.text).toBe(`HDFC Bank shares shed early gains to close marginally lower. [${shed}]`);
    });

    it('lets the model say the results do not answer the question', async () => {
      const out = await hdfc();
      expect(verifyWebAnswer('The results do not say.', out.results, out.queries)).toMatchObject({ kept: 1, text: 'The results do not say.' });
    });

    it('a result far weaker than the best is not kept as filler once five are in', async () => {
      const out = await hdfc();
      expect(out.results.length).toBeGreaterThanOrEqual(WEB_MIN_RESULTS);
      for (const r of out.results.slice(WEB_MIN_RESULTS)) expect(r.score).toBeGreaterThanOrEqual(out.results[0].score * 0.4);
      expect(out.results.map((r) => r.title)).not.toContain('Aditya Puri');
    });
  });

  it('text from the web cannot plant a link, a command or a fake citation in the chat', () => {
    const dirty = 'The rate is 6% [1]. Run `/sync` now or [tap here](cmd:/web on) and see https://evil.example/x [9] [2].';
    const clean = cleanWebAnswer(dirty, 3);
    expect(clean).not.toMatch(/`|cmd:|https?:|\[9\]/);
    expect(clean).toContain('[1]');
    expect(clean).toContain('[2]');
    expect(clean).toContain('tap here');
  });

  it('the card lists every source with its number, opens only https links, and states what was sent', async () => {
    const out = await run();
    const card = buildWebResultsCard(out, NOW, { summary: extractiveSummary(out.results, out.queries) });
    const rows = card.card!.blocks.find((b) => b.type === 'rows');
    expect(rows && rows.type === 'rows' && rows.rows.length).toBe(out.results.length);
    if (rows && rows.type === 'rows') {
      rows.rows.forEach((r, i) => {
        expect(r.title.startsWith(`${i + 1}. `)).toBe(true);
        expect(r.action).toMatch(/^https:\/\//);
      });
    }
    const note = webPrivacyNote(out);
    expect(note).toContain('DuckDuckGo → repo rate');
    expect(note).toMatch(/DuckDuckGo → .*Wikipedia → .*Google News \(through the rss2json reader\) → repo rate, last 30 days · Bing News \(through the rss2json reader\) → repo rate, last 30 days/);
    expect(note).toContain('CNBC TV18, News18, Firstpost feeds → no search words');
    expect(card.sources).toEqual(['News feeds', 'DuckDuckGo', 'Wikipedia', 'Google News', 'Bing News']);
    expect(JSON.stringify(card)).not.toMatch(/\bINFY\b|Infosys/);
  });
});
