import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE } from '../core/personalization';
import { StockOntology } from '../core/stockOntology';
import { parseUniverseData } from '../core/universeLoader';
import { toWebCatalog } from '../core/webCatalog';
import type { CardBlock, CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { NO_SUBJECT } from './desks/companyWire';
import { companyFilings, onMarkets } from './desks/eventsData';
import { runTerminalCommand, type RunContext } from './terminalEngine';

const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/data', f), 'utf8')) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const panel = read<MarketPanelData>('market_panel.json');
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
ontology.registerUniverse(universe);

type Filing = LiveFeedsData['filings'][number];
const filing = (title: string, link: string, summary = '', pubDate = `${panel.asOf}T05:00:00Z`): Filing => ({ title, link: `https://nsearchives.nseindia.in/${link}`, source: 'NSE Filing', pubDate, summary, kind: 'NSE Filing' });
const FILED: Filing[] = [
  filing('Cochin Shipyard Limited', 'corporate/xbrl/CIM_1_WebXMLFile_1.xml'),
  filing('Cochin Shipyard Limited', 'corporate/Aswi4739_02012027101854_Cov_Page.pdf', '', `${panel.asOf}T05:10:00Z`),
  filing('D-Link (India) Limited', 'corporate/DLINKINDIA_02012027104205_Volume.pdf', 'Significant increase in volume has been observed in D-Link (India) Limited. |SUBJECT: Significant increase in volume'),
  filing('State Bank of India', 'corporate/SBIN_02012027104205_x.pdf', 'State Bank of India has informed the Exchange about Press Release |SUBJECT: Press Release'),
  filing('Example Mutual Fund', 'corporate/EX_02012027104205_nav.pdf', 'Net Asset Value of the scheme |SUBJECT: Net Asset Value'),
  filing('A Company That Is Not Listed Private Limited', 'content/debt/WDM/X_02012027_y.pdf', 'Trading Window |SUBJECT: Trading Window'),
];
const ctx: RunContext = { catalog, panel, feeds: { ...read<LiveFeedsData>('live_feeds.json'), filings: FILED }, ontology, universe, packIndex: {}, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
const run = async (cmd: string, over: Partial<RunContext> = {}): Promise<CardPayload> => (await runTerminalCommand(cmd, { ...ctx, ...over })).card;
const text = (c: CardPayload) => JSON.stringify([c.card, c.summary, c.error]);
const rowsOf = (c: CardPayload) => (c.card?.blocks || []).flatMap((b: CardBlock) => (b.type === 'rows' ? b.rows : []));

describe('Company filings in the NSE feed', () => {
  it('belong to a company when the title gives only its name', () => {
    expect(companyFilings(ctx).map((f) => f.sym)).toEqual(['COCHINSHIP', 'COCHINSHIP', 'DLINKINDIA', 'SBIN']);
  });

  it('leave out funds and companies that are not listed', () => {
    expect(companyFilings({ ...ctx, feeds: { ...ctx.feeds, filings: FILED.slice(4) } })).toEqual([]);
  });

  it('say so when NSE gives no subject, and are not merged into one', async () => {
    const card = await run('/filings COCHINSHIP');
    expect(card.card?.headline).toMatch(/^2 filings name Cochin Shipyard/);
    const own = rowsOf(card).filter((r) => r.title === NO_SUBJECT);
    expect(own).toHaveLength(2);
    expect(new Set(own.map((r) => r.action || (r as { url?: string }).url)).size).toBe(2);
  });

  it('are counted by what the company did, with those without a subject apart', async () => {
    const acts = text(await run('/acts'));
    expect(acts).toContain('gives no subject');
    expect(acts).not.toContain('Mutual Fund');
  });

  it('never explain the last session when they came on a later day', async () => {
    const next = new Date(Date.parse(panel.asOf) + 86_400_000).toISOString().slice(0, 10);
    const filed = (day: string) => filing('State Bank of India', 'corporate/SBIN_01012027104205_x.pdf', 'State Bank of India has informed the Exchange about Quite Unusual Matter |SUBJECT: Quite Unusual Matter', `${day}T05:00:00Z`);
    const about = async (day: string) => text(await run('/tape SBIN', { feeds: { ...ctx.feeds, filings: [filed(day)] } }));
    expect(companyFilings({ ...ctx, feeds: { ...ctx.feeds, filings: [filed(next)] } })[0].date).toBe(next);
    expect(await about(panel.asOf)).toMatch(/SBIN stood out for [^"]*a filing/);
    expect(await about(next)).not.toMatch(/SBIN stood out for [^"]*a filing/);
  });
});

describe('Lists that are not kept by index', () => {
  it('say that the index was not used', async () => {
    for (const cmd of ['/sebi', '/sebilanes', '/regmap', '/divleaders']) {
      const [plain, narrowed] = [text(await run(cmd)), text(await run(`${cmd} NIFTY 50`))];
      if (plain.includes('"blocks":[{')) expect(narrowed, cmd).toContain('Nifty 50 was not used');
      expect(plain, cmd).not.toContain('was not used');
    }
  });
});

describe('Stories that are not about markets', () => {
  it('are kept out of market news, by the section of the outlet they stand in', () => {
    const film = 'https://www.ndtvprofit.com/entertainment/a-film-star-123';
    expect(onMarkets('A film star shares a new year photo', film, ctx), 'a verb, and no company').toBe(false);
    expect(onMarkets('Star shares fall on results', film, ctx)).toBe(true);
    expect(onMarkets('Sensex ends higher as banks gain', film, ctx)).toBe(true);
    expect(onMarkets('State Bank of India raises deposit rates', film, ctx)).toBe(true);
  });
});
