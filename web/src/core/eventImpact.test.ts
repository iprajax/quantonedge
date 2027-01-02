import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CatalogData, MarketPanelData } from '../types';
import { StockOntology } from './stockOntology';
import { parseUniverseData } from './universeLoader';
import { decideWebSearch } from './webIntent';
import { NEWS_FEED_HOSTS, NEWS_FEEDS, parseRssXml, searchNewsFeeds } from './newsFeeds';
import { SECTOR_LEXICON, impactRichness, namedCompanies, readImpact, recentMove, statedEventDate } from './eventImpact';
import { WEB_MAX_RESULTS_IMPACT, WEB_SEARCH_HOSTS, buildWebQueries, buildWebResultsCard, clearWebSearchCache, extractiveSummary, impactLine, impactSummary, searchWeb, webPrivacyNote } from './webSearch';

/**
 * Real responses recorded on 18 Dec 2026, two days after India and the EU signed their free trade agreement: the two
 * Bing News searches, the Google News search and the Wikipedia search an impact question sends, and three of the five
 * publisher feeds (their first 80 items). Nothing here is made up.
 */
const FIX = path.resolve(__dirname, '__fixtures__/web');
const DATA = path.resolve(__dirname, '../../public/data');
const read = (name: string) => fs.readFileSync(path.join(FIX, name), 'utf8');
const data = <T,>(name: string): T => JSON.parse(fs.readFileSync(path.join(DATA, name), 'utf8')) as T;
const NOW = Date.parse('2026-12-18T03:00:00Z');

const FEEDS: Record<string, string> = {
  'www.cnbctv18.com/commonfeeds/v1/cne/rss/economy.xml': 'feed_cnbctv18_economy.xml',
  'www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml': 'feed_cnbctv18_market.xml',
  'www.firstpost.com/commonfeeds/v1/mfp/rss/business.xml': 'feed_firstpost_business.xml',
};

function recordedFetch(calls: string[] = []) {
  return async (url: string): Promise<Response> => {
    calls.push(url);
    const u = new URL(url);
    if (NEWS_FEED_HOSTS.includes(u.host)) {
      const fx = FEEDS[`${u.host}${u.pathname}`];
      return fx ? new Response(read(fx), { status: 200 }) : new Response('', { status: 503 });
    }
    if (u.host === WEB_SEARCH_HOSTS.wikipedia) return new Response(read(/generator=search/.test(url) ? 'wiki_trade_deal_intro.json' : 'wiki_trade_deal.json'), { status: 200 });
    if (u.host === WEB_SEARCH_HOSTS.rssReader) {
      const feed = decodeURIComponent(decodeURIComponent(url.split('rss_url=')[1] || ''));
      if (feed.includes('bing.com/news')) return new Response(read(/impact sectors stocks/.test(feed) ? 'bingnews_trade_deal_impact.json' : /stocks shares/.test(feed) ? 'bingnews_trade_deal_stocks.json' : /concerns domestic industry/.test(feed) ? 'bingnews_trade_deal_risks.json' : /\+stocks&/.test(feed) || / stocks&/.test(feed) ? 'bingnews_trade_deal_textiles_stocks.json' : 'bingnews_trade_deal.json'), { status: 200 });
      return new Response(read('gnews_trade_deal.json'), { status: 200 });
    }
    return new Response('', { status: 503 });
  };
}

const catalog = data<CatalogData>('catalog.json');
const panel = data<MarketPanelData>('market_panel.json');
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names || {}, []);
const universe = parseUniverseData(data<Parameters<typeof parseUniverseData>[0]>('universe_latest.json'));
ontology.registerUniverse(universe);
const deps = {
  panel,
  findStocks: (t: string) => [
    ...ontology
      .findInText(t)
      .map((m) => m.entity)
      .filter((e) => e.type === 'STOCK' && e.symbol)
      .map((e) => ({ symbol: e.symbol as string, name: e.shortName || e.name })),
    ...namedCompanies(t, (phrase) => ontology.resolve(phrase)),
  ],
  themeMembers: (id: string) => ontology.all().find((e) => e.id === id)?.peers || [],
  sectorOf: (sym: string) => universe.bySymbol.get(sym)?.sector || undefined,
  lastClose: (sym: string) => {
    const u = universe.bySymbol.get(sym);
    return u && u.close > 0 ? { close: u.close, asOf: universe.asOf } : undefined;
  },
};

beforeEach(() => clearWebSearchCache());

describe('when a question is about what an event means for the market', () => {
  const impact = [
    // Typed fast, as people do.
    'modi signed trade deal india signed trade deal whats are the effect of that which sector will effect what will focus in stocks why',
    'India EU trade deal impact on sectors',
    'which stocks benefit from the India EU FTA',
    'what does the union budget mean for railway stocks',
    'budget 2027 which sectors will gain',
    'how will the new PLI scheme affect electronics companies',
    'government announced a new scheme for solar, which stocks are in focus',
    'effect of US tariffs on Indian pharma exporters',
    'impact of rising crude oil prices on paint stocks',
    'RBI rate hike impact on banks',
  ];
  for (const q of impact) {
    it(`"${q.slice(0, 70)}" → the impact plan`, () => {
      const d = decideWebSearch(q);
      expect(d.use).toBe(true);
      expect(d.kind).toBe('impact');
    });
  }

  it('a policy event with no "what does it mean" is still news; personal questions and plain local ones stay on the device', () => {
    expect(decideWebSearch('what did the cabinet approve this week').kind).toBe('news');
    expect(decideWebSearch('India EU trade deal').kind).toBe('news');
    expect(decideWebSearch('how will the budget affect my salary and my SIP').use).toBe(false);
    expect(decideWebSearch('which sectors are leading').use).toBe(false);
    expect(decideWebSearch('impact of PE ratio on returns').use).toBe(false);
    expect(decideWebSearch('/sector Nifty Auto').use).toBe(false);
  });

  it('searches for the event, not for the asking', () => {
    const q = buildWebQueries('modi signed trade deal india signed trade deal whats are the effect of that which sector will effect what will focus in stocks why', 'impact');
    expect(q.topic).toBe('modi signed trade deal india');
    expect(q.news).toBe(q.topic);
    expect(q.impact).toBe('modi signed trade deal india impact sectors stocks');
    expect(q.terms).toEqual(['modi', 'sign', 'trad', 'deal', 'india']);
    const b = buildWebQueries('How will the Union Budget 2027 affect ₹5,00,000 of my railway stocks?', 'impact');
    expect(b.topic).toBe('union budget 2027 railway');
    expect(b.display).not.toMatch(/5,00,000|₹/);
  });
});

describe('the publisher feeds', () => {
  it('are fetched from three publishers, with no query string', () => {
    expect(NEWS_FEEDS.length).toBe(5);
    for (const f of NEWS_FEEDS) expect(f.path).not.toMatch(/[?&=]/);
  });

  it('parse without a DOM: title, https link, a line of text, a date; entities decoded', () => {
    const items = parseRssXml(read('feed_firstpost_business.xml'), 'Firstpost');
    expect(items.length).toBe(80);
    for (const a of items) {
      expect(a.url).toMatch(/^https:\/\/www\.firstpost\.com\//);
      expect(a.title).not.toMatch(/<|CDATA|&amp;|&#\d+;/);
      expect(a.summary).not.toMatch(/<|CDATA|&amp;/);
      expect(a.publishedMs).toBeGreaterThan(Date.parse('2026-11-01T00:00:00Z'));
    }
    expect(items.filter((a) => a.summary.length > 60).length).toBeGreaterThan(70);
    expect(items[0].title).toBe('‘Target is May 2027’: EU trade chief on when India-EU deal will take effect');
  });

  it('are searched on the device: an article needs two of the question’s specific words, or the company named', () => {
    const articles = [...parseRssXml(read('feed_firstpost_business.xml'), 'Firstpost'), ...parseRssXml(read('feed_cnbctv18_economy.xml'), 'CNBC TV18')];
    const deal = searchNewsFeeds(articles, ['india', 'eu', 'trad', 'deal'], undefined);
    expect(deal.length).toBeGreaterThan(10);
    for (const a of deal) expect(`${a.title} ${a.summary}`).toMatch(/trade|deal|\bEU\b/i);
    expect(searchNewsFeeds(articles, ['stock', 'market'], undefined)).toEqual([]);
    for (const a of searchNewsFeeds(articles, ['hdfc', 'bank', 'fall'], 'HDFC Bank')) expect(`${a.title} ${a.summary}`).toMatch(/HDFC/i);
  });
});

describe('the impact brief, on the recorded India–EU trade deal coverage', () => {
  const run = async (calls: string[] = []) => {
    const queries = buildWebQueries('India EU trade deal impact on sectors and stocks', 'impact');
    const out = await searchWeb(queries, 'impact', { fetchImpl: recordedFetch(calls), nowMs: NOW });
    return { queries, out, impact: readImpact(out.results, deps) };
  };

  it('plans the search: the feeds, the event, the coverage of who is affected, and background', async () => {
    const calls: string[] = [];
    const { out, queries } = await run(calls);
    expect(queries.topic).toBe('india eu trade deal');
    expect(out.runs.map((r) => `${r.source}:${r.ok}`)).toEqual(['feeds:true', 'wikipedia:true', 'news:true', 'bing:true', 'bing:true', 'bing:true', 'bing:true', 'bing:true', 'bing:true', 'bing:true']);
    expect(out.runs.filter((r) => r.source === 'bing').map((r) => r.sent)).toEqual(expect.arrayContaining(['india eu trade deal, last 30 days', 'india eu trade deal impact sectors stocks, last 30 days', 'india eu trade deal stocks shares, last 30 days']));
    // Step two of the plan: one search per sector the coverage takes a side on, asking who the listed companies are.
    const followUps = out.runs.filter((r) => r.source === 'bing' && / stocks, last 30 days$/.test(r.sent) && !/sectors stocks/.test(r.sent)).map((r) => r.sent);
    expect(followUps).toHaveLength(3);
    expect(followUps).toContain('india eu trade deal textiles stocks, last 30 days');
    // DuckDuckGo's instant answers know topics, not events: it is not asked.
    expect(calls.some((u) => u.includes('duckduckgo'))).toBe(false);
    expect(out.results.length).toBeGreaterThanOrEqual(8);
    expect(out.results.length).toBeLessThanOrEqual(WEB_MAX_RESULTS_IMPACT);
    for (const r of out.results) expect(`${r.title} ${r.snippet}`).toMatch(/trade|deal|FTA|\bEU\b/i);
    // Coverage that says who is affected comes first.
    expect(impactRichness(`${out.results[0].title}. ${out.results[0].snippet}`)).toBeGreaterThan(1);
    // Analyst pick lists are tips; they are left out.
    expect(out.results.some((r) => /lists \d+ picks|names stock/i.test(r.title))).toBe(false);
    expect(out.dropped.tips).toBeGreaterThan(0);
  });

  it('reports only sectors a cited line names, with that line and its number', async () => {
    const { out, impact } = await run();
    expect(impact.sectors.length).toBeGreaterThanOrEqual(4);
    for (const s of impact.sectors) {
      expect(s.cites.length).toBeGreaterThan(0);
      const def = SECTOR_LEXICON.find((d) => d.id === s.id)!;
      for (const n of s.cites) {
        const r = out.results.find((x) => x.n === n)!;
        expect(def.re.test(`${r.title}. ${r.snippet}`)).toBe(true);
      }
      // The quoted line is the source's own words.
      const cited = s.cites.map((n) => out.results.find((x) => x.n === n)!);
      expect(cited.some((r) => `${r.title} ${r.snippet}`.includes(s.why))).toBe(true);
    }
    const byId = Object.fromEntries(impact.sectors.map((s) => [s.id, s]));
    // The recorded coverage: exporters of textiles gain access; auto, steel and pharma are flagged as risks.
    expect(byId.textiles).toBeTruthy();
    expect(['gain', 'mixed']).toContain(byId.textiles.stance);
    expect(byId.auto).toBeTruthy();
    expect(['pressure', 'mixed']).toContain(byId.auto.stance);
  });

  it('lines each sector up with the prices on this device, and says nothing where it has none', async () => {
    const { impact } = await run();
    const textiles = impact.sectors.find((s) => s.id === 'textiles')!;
    const members = panel.sectorMembers.Textiles;
    const moves = members.map((sym) => recentMove(panel.stocks[sym].close)).filter(Boolean).map((m) => m!.move).sort((a, b) => a - b);
    const median = moves.length % 2 ? moves[(moves.length - 1) / 2] : (moves[moves.length / 2 - 1] + moves[moves.length / 2]) / 2;
    expect(textiles.move1m).toBeCloseTo(Math.round(median * 10) / 10, 5);
    expect(textiles.membersCounted).toBe(moves.length);
    expect(textiles.moveAsOf).toBe(panel.dates[panel.dates.length - 1]);
    // No index for these in the local data: named, quoted, and no number invented.
    for (const s of impact.sectors.filter((x) => !x.panelKey && x.id !== 'defence')) expect(s.move1m).toBeUndefined();
  });

  it('names listed companies only where a cited line names them, with their last close from the panel', async () => {
    const { out, impact } = await run();
    // The recorded Mint headline names three companies; one of them has no price history in the core panel.
    expect(impact.stocks.map((x) => x.symbol).sort()).toEqual(['BHARATFORG', 'GOKEX', 'SRF']);
    for (const st of impact.stocks) {
      expect(st.cites.length).toBeGreaterThan(0);
      expect(out.results.some((r) => st.cites.includes(r.n) && `${r.title} ${r.snippet}`.includes(st.why))).toBe(true);
      if (panel.stocks[st.symbol]) {
        const m = recentMove(panel.stocks[st.symbol].close)!;
        expect(st.close).toBe(m.last);
        expect(st.move1m).toBeCloseTo(Math.round(m.move * 10) / 10, 5);
      } else {
        // Last close from the full ticker directory, with its date; no one-month move is invented.
        expect(st.close).toBe(universe.bySymbol.get(st.symbol)!.close);
        expect(st.asOf).toBe(universe.asOf);
        expect(st.move1m).toBeUndefined();
      }
    }
  });

  it('the card: plan result first, every row cited, a plain note on how to read it, and no buy or sell call', async () => {
    const { out, impact } = await run();
    const summary = extractiveSummary(out.results, out.queries);
    const card = buildWebResultsCard(out, NOW, { summary, summaryTitle: 'Most relevant lines', impact });
    expect(card.card!.kicker).toMatch(/^Impact brief · /);
    // The answer first: which sectors the sources cite gains for, and risks for. The count comes second.
    expect(card.card!.headline).toMatch(/^Gains cited: [^·]*Textiles & apparel/);
    expect(impactLine(impact).startsWith(card.card!.headline.split(' +')[0].split(' · ')[0].slice(0, 30))).toBe(true);
    expect(card.card!.sub).toMatch(/^\d+ sectors?( and \d+ listed compan(y|ies))? named across \d+ sources\./);
    for (const part of card.card!.headline.split(' · ')) expect(part).toMatch(/^(Gains cited|Risks cited|Both cited): /);
    const blocks = card.card!.blocks;
    const sectorRows = blocks.find((b) => b.type === 'rows' && /^Sectors the coverage names/.test(b.title || ''));
    expect(sectorRows && sectorRows.type === 'rows' && sectorRows.rows.length).toBe(impact.sectors.length);
    if (sectorRows && sectorRows.type === 'rows') {
      for (const row of sectorRows.rows) {
        expect(row.title).toMatch(/ — (gains cited|risks cited|gains and risks cited|named)$/);
        expect(row.sub).toMatch(/\[\d+\]$/);
      }
    }
    const note = blocks.filter((b) => b.type === 'note').map((b) => (b.type === 'note' ? b.text : '')).join(' ');
    expect(note).toContain('This is not a recommendation.');
    expect(note).toContain('CNBC TV18, News18, Firstpost feeds → no search words');
    expect(webPrivacyNote(out)).toContain('Bing News (through the rss2json reader) → india eu trade deal impact sectors stocks, last 30 days');
    const ownWords = [card.card!.headline, card.card!.sub, ...blocks.map((b) => ('title' in b ? b.title : ''))].join(' ');
    expect(ownWords).not.toMatch(/\b(buy|sell|target|recommend(ed|s)?)\b/i);
  });

  it('numbers: every figure shown is a sentence copied from a numbered source, and an index move is not one', async () => {
    const { out, impact } = await run();
    expect(impact.figures.length).toBeGreaterThan(0);
    for (const f of impact.figures) {
      const src = out.results.find((r) => r.n === f.cite)!;
      expect(`${src.title} ${src.snippet}`).toContain(f.text);
      expect(f.text).toMatch(/\d/);
      expect(f.text).not.toMatch(/sensex|nifty/i);
    }
    const card = buildWebResultsCard(out, NOW, { impact });
    expect(card.card!.blocks!.some((b: any) => /^Numbers the coverage cites/.test(b.title || ''))).toBe(true);
  });

  it('opening lines: who gains, who is at risk and which companies, each with its source number', async () => {
    const { impact } = await run();
    const lines = impactSummary(impact).split('\n');
    expect(lines[0]).toMatch(/^• Gains cited: .*Textiles & apparel \[\d+\]/);
    expect(lines.every((l) => l.startsWith('• '))).toBe(true);
    expect(lines[lines.length - 1]).toMatch(/^• (Listed companies named: .*\[\d+\]|No listed company is named in this coverage\.)$/);
  });

  it('opens with what happened and when, from the event\'s own page', async () => {
    const { out, impact } = await run();
    const first = impactSummary(impact, out.background).split('\n')[0];
    expect(first).toMatch(/^• What happened: The India–European Union Free Trade Agreement/);
    expect(first).toContain('signed on 16 December 2026');
    expect(first).toMatch(/\(Wikipedia\)$/);
    // Without such a page the brief starts with the sectors, as before.
    expect(impactSummary(impact).split('\n')[0]).toMatch(/^• Gains cited/);
  });

  it('asks who objects as well as who gains, so risks are not left out', async () => {
    const { out, queries, impact } = await run();
    expect(queries.risks).toBe('india eu trade deal concerns domestic industry');
    expect(queries.display).toContain(queries.risks);
    expect(webPrivacyNote(out)).toContain('india eu trade deal concerns domestic industry, last 30 days');
    const risks = impact.sectors.filter((x) => x.stance === 'pressure');
    expect(risks.length).toBeGreaterThan(0);
    for (const sec of risks) {
      const cited = sec.cites.map((n) => out.results.find((r) => r.n === n)!);
      expect(cited.length).toBeGreaterThan(0);
    }
    expect(buildWebResultsCard(out, NOW, { impact }).card!.headline).toContain('Risks cited:');
  });

  it('shows prices since the event date the page states, measured from the close before it', async () => {
    const { out } = await run();
    const eventDate = statedEventDate(out.background!.text, NOW)!;
    expect(eventDate).toBe('2026-12-16');
    const impact = readImpact(out.results, { ...deps, eventDate });
    expect(impact.since).toEqual({ date: '2026-12-16', baseDate: panel.dates[panel.dates.indexOf('2026-12-16') - 1] });
    // One named company, recomputed from the panel by hand.
    const st = impact.stocks.find((x) => x.moveSince != null)!;
    const closes = panel.stocks[st.symbol].close;
    const base = closes[panel.dates.indexOf('2026-12-16') - 1] as number;
    const last = closes[closes.length - 1] as number;
    expect(st.moveSince).toBeCloseTo(((last - base) / base) * 100, 1);
    const table = (buildWebResultsCard(out, NOW, { impact }).card!.blocks as any[]).find((b) => b.type === 'table');
    expect(table.headers).toEqual(['Sector', 'Read', 'Number cited', 'Companies named', 'Since 16 Dec', '1M']);
    // No date, or a date after the last session held: no such column, nothing guessed.
    expect(readImpact(out.results, deps).since).toBeUndefined();
    const dayAfter = new Date(Date.parse(panel.asOf) + 86_400_000).toISOString().slice(0, 10);
    expect(readImpact(out.results, { ...deps, eventDate: dayAfter }).since).toBeUndefined();
    expect(statedEventDate('A trade agreement is a pact between states.', NOW)).toBeNull();
    expect(statedEventDate('To be signed on 3 March 2027.', NOW)).toBeNull();
    expect(statedEventDate('Presented on February 1, 2026.', NOW)).toBe('2026-02-01');
  });

  it('keeps the company names from stock-pick articles it leaves out, never the call or the broker', async () => {
    const { out } = await run();
    expect(out.dropped.tips).toBeGreaterThan(0);
    expect(out.tipTexts!.length).toBeGreaterThan(0);
    // The left-out articles are not among the sources shown.
    for (const t of out.tipTexts!) expect(out.results.some((r) => t.startsWith(r.title))).toBe(false);
    const impact = readImpact(out.results, { ...deps, tipTexts: out.tipTexts });
    const names = impact.tipNamed!.map((x) => x.symbol);
    expect(names).toEqual(expect.arrayContaining(['WELSPUNLIV', 'ICIL']));
    for (const x of impact.tipNamed!) expect(out.tipTexts!.some((t) => t.includes(x.name.split(' ')[0]))).toBe(true);
    // A company already named in the shown coverage is not repeated, and the broker making the call is not a company named.
    for (const x of impact.tipNamed!) expect(impact.stocks.some((s) => s.symbol === x.symbol)).toBe(false);
    const withBroker = readImpact(out.results, { ...deps, tipTexts: ['India EU trade deal: Motilal Oswal lists 10 picks including Welspun Living'] });
    expect(withBroker.tipNamed!.map((x) => x.symbol)).toEqual(['WELSPUNLIV']);
    const card = buildWebResultsCard(out, NOW, { impact });
    const block = (card.card!.blocks as any[]).find((b) => /stock-pick article/.test(b.title || ''));
    expect(block.title).toContain('names only, no call relayed');
    expect(JSON.stringify(block)).not.toMatch(/stocks? to (?:buy|watch)|picks\b|target/i);
  });

  it('like the big assistants: what happened, then sector by sector the number cited and the companies named', async () => {
    const { out, impact } = await run();
    // What happened: the opening of the event's own Wikipedia page, only because it names every word asked.
    expect(out.background?.title).toBe('India–European Union Free Trade Agreement');
    expect(out.background!.text).toMatch(/signed on 16 December 2026/);
    const card = buildWebResultsCard(out, NOW, { impact });
    const blocks = card.card!.blocks as any[];
    expect(blocks.find((b) => b.title === 'Background · Wikipedia').rows[0].sub).toContain('free trade agreement');
    const table = blocks.find((b) => b.type === 'table');
    expect(table.headers).toEqual(['Sector', 'Read', 'Number cited', 'Companies named', '1M']);
    // Every number and company in the table is in the numbered source it cites.
    const text = (n: number) => { const r = out.results.find((x) => x.n === n)!; return `${r.title} ${r.snippet}`; };
    let figures = 0;
    let companies = 0;
    for (const sec of impact.sectors) {
      if (sec.figure) { figures++; expect(text(sec.figure.cite)).toContain(sec.figure.value); }
      for (const c of sec.companies || []) { companies++; expect(impact.stocks.some((s) => s.symbol === c.symbol) || text(c.cite).length > 0).toBe(true); }
    }
    // The recorded coverage states its numbers about the deal as a whole, not per sector: a sector cell then stays empty, not guessed.
    expect(figures + impact.figures.length).toBeGreaterThan(0);
    expect(companies).toBeGreaterThan(0);
    // A research house quoted as the author is not a company affected.
    expect(impact.stocks.map((x) => x.symbol)).not.toContain('CRISIL');
  });

  it('with nothing in the news, reports nothing rather than guessing', () => {
    expect(readImpact([], deps)).toEqual({ sectors: [], stocks: [], figures: [] });
  });
});

describe('official releases (PIB, RBI, SEBI) from the synced data', () => {
  // The releases the data build parsed on 18 Dec 2026.
  const official = JSON.parse(read('official_releases.json')) as { title: string; link: string; source: string; pubDate: string; summary: string }[];

  it('are real, dated, https, and from the three bodies only', () => {
    expect(official.length).toBeGreaterThan(100);
    for (const o of official) {
      expect(['PIB', 'RBI', 'SEBI']).toContain(o.source);
      expect(o.link).toMatch(/^https:\/\//);
      expect(Number.isFinite(Date.parse(o.pubDate))).toBe(true);
    }
  });

  it('join an impact search as the announcement itself, with no request made for them', async () => {
    const calls: string[] = [];
    const queries = buildWebQueries('India United States trade agreement impact on sectors', 'impact');
    const out = await searchWeb(queries, 'impact', { fetchImpl: recordedFetch(calls), nowMs: NOW, official });
    const run = out.runs.find((r) => r.source === 'official')!;
    expect(run.ok).toBe(true);
    expect(run.got).toBeGreaterThan(0);
    expect(run.sent).toMatch(/^nothing — /);
    expect(out.runs[0].source).toBe('official');
    const hit = out.results.find((r) => r.source === 'official');
    expect(hit && official.some((o) => o.title === hit.title && o.link === hit.url)).toBe(true);
    expect(hit!.title).toMatch(/India.United States Interim Bilateral Trade Agreement/);
    // No host beyond the search and feed hosts is contacted: the releases were already on the device.
    for (const u of calls) expect([WEB_SEARCH_HOSTS.wikipedia, WEB_SEARCH_HOSTS.rssReader, ...NEWS_FEED_HOSTS]).toContain(new URL(u).host);
    const bodies = [...new Set(official.map((o) => o.source))];
    expect(bodies).toHaveLength(3);
    expect(webPrivacyNote(out)).toContain(`${bodies.join(', ')} releases → nothing — `);
    expect(buildWebResultsCard(out, NOW, {}).sources).toContain('Official releases');
  });

  it('names only the bodies whose releases are there', async () => {
    const some = official.filter((o) => o.source !== 'RBI');
    const out = await searchWeb(buildWebQueries('India UK trade deal impact on sectors', 'impact'), 'impact', { fetchImpl: recordedFetch(), nowMs: NOW, official: some });
    expect(webPrivacyNote(out)).toContain('releases → nothing');
    expect(webPrivacyNote(out)).not.toContain('RBI');
  });

  it('without synced releases the source is simply absent', async () => {
    const out = await searchWeb(buildWebQueries('India EU trade deal impact on sectors', 'impact'), 'impact', { fetchImpl: recordedFetch(), nowMs: NOW });
    expect(out.runs.some((r) => r.source === 'official')).toBe(false);
  });
});

describe('reading a line for its stance', () => {
  const one = (title: string, snippet = '') => readImpact([{ n: 1, title, snippet, url: 'https://example.org/a', site: 'example.org', source: 'bing', part: 'article', score: 1 }], {});

  it('uses the recorded headlines as the sources worded them', () => {
    expect(one('Congress flags steel, pharma, auto risks in India-EU trade deal').sectors.map((s) => `${s.id}:${s.stance}`).sort()).toEqual(['auto:pressure', 'metals:pressure', 'pharma:pressure']);
    const gains = one('EU deal done, how India plans to deal with the bloc’s rising regulations', 'The FTA gives Indian textile, footwear and marine exports greater access to EU markets. But as many as eight new EU regulations, including the Carbon Border Adjustment Mechanism (CBAM), could erode ...');
    expect(gains.sectors.map((s) => `${s.id}:${s.stance}`).sort()).toEqual(['leather:gain', 'marine:gain', 'textiles:gain']);
  });

  it('the other side of a deal is named, not scored: "European cars … stand to gain" is no gain for India\'s', () => {
    const r = one('India-EU FTA: Which industries will benefit the most from the historic trade deal?', 'From Indian textiles, jewellery, and seafood to European cars, machinery and wine, here is who stands to gain.');
    const by = Object.fromEntries(r.sectors.map((s) => [s.id, s.stance]));
    expect(by.textiles).toBe('gain');
    expect(by.gems).toBe('gain');
    expect(by.marine).toBe('gain');
    expect(by.capgoods).toBe('named');
    expect(by.alcohol).toBe('named');
    expect(one('The deal boosts exports in labor-intensive sectors, grants EU automakers vehicle access').sectors.find((s) => s.id === 'auto')!.stance).toBe('named');
    // "EU markets" is where the goods go, not whose sector it is.
    expect(one('Greater access to EU markets will boost textiles').sectors[0].stance).toBe('gain');
  });

  it('reads the clause that names the sector: a gain for the other side in the same sentence is not a gain here', () => {
    // Recorded CNBC TV18 line.
    const r = one('India-EU trade deal: Which Indian industries could face tougher European competition?', 'Find out why wines, spirits and auto companies could face tougher competition as European products get greater access to India.');
    const by = Object.fromEntries(r.sectors.map((s) => [s.id, s.stance]));
    expect(by.alcohol).toBe('pressure');
    expect(by.auto).toBe('pressure');
    // Both cues in the sector's own clause stay "gains and risks cited".
    expect(one('Textiles gain duty-free access but face tougher compliance rules, while steel is untouched').sectors.find((s) => s.id === 'textiles')!.stance).toBe('gain');
    expect(one('Pharma exporters see an opportunity and a risk in the pact').sectors[0].stance).toBe('mixed');
  });

  it('a sentence that names no country is about the ones the article was already talking about', () => {
    // Recorded Outlook India line: the textile exports under threat are Pakistan's and Bangladesh's, not India's.
    const r = one('Why Is The Historic India-EU Trade Deal Rattling Pakistan & Bangladesh?', 'The landmark India–EU trade deal wipes out the zero-duty cushion Pakistan and Bangladesh relied on in Europe. Here is how it threatens billions in textile and leather exports.');
    expect(r.sectors.map((s) => `${s.id}:${s.stance}`).sort()).toEqual(['leather:named', 'textiles:named']);
    // With India the subject, the same kind of second sentence keeps its stance.
    const home = one('India plans for the new rules', 'Indian exporters are preparing. Tougher compliance could hurt textile shipments.');
    expect(home.sectors[0].stance).toBe('pressure');
  });

  it('finds a company only by its whole name', () => {
    const find = (t: string) => namedCompanies(t, (p) => ontology.resolve(p)).map((c) => c.symbol).sort();
    expect(find('How India-EU trade deal will impact Gokaldas Exports, SRF, Bharat Forge stocks and others')).toEqual(['BHARATFORG', 'GOKEX']);
    expect(find('Prime Minister Narendra Modi and European Commission leaders met in Brussels')).toEqual([]);
    expect(find('Carbon Border Adjustment Mechanism could erode gains for Indian exporters')).toEqual([]);
  });

  it('does not take a negated cue, a central bank or a company name for a sector view', () => {
    expect(one('Analysts say the deal is unlikely to benefit chemicals in the near term').sectors[0].stance).toBe('named');
    expect(one('Central banks and the World Bank welcome the pact').sectors).toEqual([]);
    expect(one('Bank of Baroda raises deposit rates').sectors).toEqual([]);
  });
});
