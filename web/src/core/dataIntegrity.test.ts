import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import { niceDate } from '../term/kit';
import { missingDataFor } from '../term/notOnWeb';
import { fetchCachedJson } from './dataCache';
import { betaVsIndex, indexHistory, indexReturn } from './indexHistory';
import { ipoPipeline } from './ipoBooks';
import { latestTradingDayIst, runScheduledMarketRefresh, setTradingHolidays } from './marketRefresher';
import type { OptionsData } from './optionsData';
import { DEFAULT_PROFILE } from './personalization';
import { niceDate } from './stockHistory';
import { StockOntology } from './stockOntology';
import { STOCK_COUNT_FLOOR } from './stockCount';
import { labelStock, stocksIn } from './stockLookup';
import { parseUniverseData } from './universeLoader';
import { toWebCatalog } from './webCatalog';

const dataDir = path.resolve(__dirname, '../../public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) as T;
const panel = read<MarketPanelData>('market_panel.json');
const feeds = read<LiveFeedsData>('live_feeds.json');
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const options = read<OptionsData>('options.json');
const actions = read<{ applied: { symbol: string; exDate: string; ratio: number; kind: string }[] }>('corporate_actions.json');
const packIndex = read<Record<string, string[]>>('pack_index.json');

const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
const ctx: RunContext = { catalog, panel, feeds, packIndex, ontology, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
const run = async (cmd: string): Promise<CardPayload> => (await runTerminalCommand(cmd, ctx)).card;
const text = (c: CardPayload) => JSON.stringify(c.card);

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = path.join(dataDir, String(input).split('/data/')[1]?.split('?')[0] || '-');
    return fs.existsSync(file) ? new Response(fs.readFileSync(file, 'utf8')) : new Response('', { status: 404 });
  });
});
afterEach(() => vi.restoreAllMocks());

describe('price history', () => {
  it('has no split or bonus left in it as a crash', () => {
    const left = actions.applied.flatMap((a) => {
      const close = panel.stocks[a.symbol]?.close;
      const at = panel.dates.findIndex((d) => d >= a.exDate);
      const [was, now] = [close?.[at - 1], close?.[at]];
      return was && now && Math.abs(now / was - 1) > 0.28 ? [`${a.symbol} ${a.exDate} ${was} -> ${now}`] : [];
    });
    expect(left).toEqual([]);
  });

  it('gives Angel One its real year, not its 10-for-1 split', () => {
    const c = panel.stocks.ANGELONE.close;
    expect(c[c.length - 1]! / c[c.length - 251]! - 1).toBeGreaterThan(-0.6);
  });

  it('keeps every index series lined up with the dates', () => {
    for (const [name, idx] of Object.entries(panel.indices)) if (idx.series) expect(idx.series.length, name).toBe(panel.dates.length);
    expect(indexHistory(panel, 'Nifty 50').close.length).toBeGreaterThan(panel.dates.length * 0.98);
  });
});

describe('beta and index returns', () => {
  it('measures beta on matching dates', () => {
    for (const sym of ['RELIANCE', 'SBIN']) {
      const b = betaVsIndex(panel, sym)!;
      expect(b.sessions).toBeGreaterThan(200);
      expect(b.beta, sym).toBeGreaterThan(0.6);
      expect(b.beta, sym).toBeLessThan(1.8);
    }
  });

  it('recovers a known beta, and refuses when history is short', () => {
    const dates = Array.from({ length: 120 }, (_, i) => String(i));
    const moves = dates.map((_, i) => Math.sin(i) / 100);
    const grow = (k: number) => moves.reduce<number[]>((out, m) => [...out, (out[out.length - 1] ?? 100) * (1 + k * m)], []);
    const make = (series: (number | null)[]) => ({ dates, stocks: { X: { close: grow(1.5) } }, indices: { 'Nifty 50': { series } } }) as unknown as MarketPanelData;
    expect(betaVsIndex(make(grow(1)), 'X')!.beta).toBeCloseTo(1.5, 6);
    expect(betaVsIndex(make(grow(1).map((v, i) => (i < 80 ? null : v))), 'X')).toBeNull();
  });

  it('uses one year for a one-year return', async () => {
    // From the close on the same date a year earlier, or the last one before it, as return tables in the press do.
    const { dates, close } = indexHistory(panel, 'Nifty 50');
    const last = dates[dates.length - 1];
    const aYearAgo = `${Number(last.slice(0, 4)) - 1}${last.slice(4)}`;
    const base = dates.filter((d) => d <= aYearAgo).length - 1;
    const oneYear = (close[close.length - 1] / close[base] - 1) * 100;
    expect(indexReturn(panel, 'Nifty 50', '1Y')).toBeCloseTo(oneYear, 8);
    expect(text(await run('/niftyrot'))).toContain(`"y":${Math.round(oneYear * 100) / 100}`);
  });
});

describe('cards answer with their own data', () => {
  it('never puts another company\'s recorded chart on a stock card', async () => {
    const wrong: string[] = [];
    for (const c of catalog.commands.filter((x) => x.groupTitle === 'Stock')) {
      const card = await run(`/${c.id} RELIANCE`);
      for (const b of card.card?.blocks || []) {
        const of = b.type === 'viz' ? /^Archived reference \(([A-Z0-9&-]+) ·/.exec(b.caption || '')?.[1] : undefined;
        if (of && of !== 'RELIANCE' && panel.stocks[of]) wrong.push(`/${c.id}: ${of}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it('says so first when the web version lacks the data', async () => {
    for (const id of ['shareholding', 'salesgrowth', 'peband', 'divhistory']) {
      expect(missingDataFor(id), id).toBeTruthy();
      const first = (await run(`/${id} RELIANCE`)).card?.blocks[0];
      expect(first?.type === 'verdict' && first.badge, id).toBe('Data not available');
    }
  });

  it('shows FII and DII totals with the date NSE gave', async () => {
    const card = await run('/fiidii');
    const latest = feeds.fiidii![0];
    expect(card.card?.headline).toContain(niceDate(new Date(`${latest.date} 12:00 UTC`).toISOString().slice(0, 10)));
    expect(text(card)).not.toContain('Archived reference');
  });

  it('has no invented company events', async () => {
    const card = text(await run('/events RELIANCE'));
    for (const a of actions.applied.filter((x) => x.symbol === 'RELIANCE')) expect(card).toContain(a.exDate);
    expect(card).not.toMatch(/Annual General Meeting|Results Window|Interim Dividend/);
  });
});

describe('opening the right company', () => {
  // The daily files change, so the two companies these tests lean on are pinned: one real, one that will never have a history.
  const directory = read<UniverseData>('universe_latest.json');
  const pinned = [
    ['SDE', 'Sagar Defence Engineering Limited', 'NSE+BSE', '545094', 94.19, -0.8, 0, 0],
    ['ZZNEW', 'Zephyrline Testing Limited', 'NSE', '', 94.19, 0, 0, 0],
  ] as unknown as UniverseData['rows'];
  const universe = parseUniverseData({ ...directory, rows: [...directory.rows, ...pinned.filter((p) => !directory.rows.some((r) => r[0] === p[0]))] });
  const all = new StockOntology();
  all.seed(catalog.ontology, panel.names, []);
  all.registerUniverse(universe);
  const full: RunContext = { ...ctx, ontology: all, universe };
  const open = async (cmd: string): Promise<CardPayload> => (await runTerminalCommand(cmd, full)).card;
  const names = (s: string) => stocksIn(s, full).symbols;

  it('links a row to the code in its brackets, not to a company that starts with the same word', () => {
    expect(labelStock('Sagar Defence Engineering (SDE)', full)).toBe('SDE');
    const wrong = feeds.ipo!.listed.filter((x) => universe.bySymbol.has(x.symbol)).filter((x) => labelStock(`${x.name.replace(/ Limited$/i, '')} (${x.symbol})`, full) !== x.symbol);
    expect(wrong).toEqual([]);
  });

  it('leaves labels that are not a stock unlinked', () => {
    for (const s of ['Oswal Cables (₹100–₹106)', 'Market', 'Value today', 'Current Ratio', 'Indian Equities', 'MOTILAL OSWAL SELECT OPP', 'Midcap 150']) expect(labelStock(s, full), s).toBeNull();
    for (const [s, sym] of [['SBIN', 'SBIN'], ['Tata Steel', 'TATASTEEL'], ['RELIANCE · Reliance Industries', 'RELIANCE'], ['★ INFY', 'INFY']]) expect(labelStock(s, full), s).toBe(sym);
  });

  it('reads whole company names in a command', () => {
    expect(names('sagar defence')).toEqual(['SDE']);
    expect(names('Tata Steel 12 11')).toEqual(['TATASTEEL']);
    expect(names('tata steel vs jsw steel 1y')).toEqual(['TATASTEEL', 'JSWSTEEL']);
    expect(names('hdfc bank and icici bank')).toEqual(['HDFCBANK', 'ICICIBANK']);
    expect(names('500325')).toEqual(['RELIANCE']);
    expect(names('sagar something')).toEqual([]);
  });

  it('opens that company, or says none matches', async () => {
    expect((await open('/ta sagar defence')).card?.headline).toContain('SDE');
    expect((await open('/stockbeta Tata Steel')).card?.kicker).toContain('TATASTEEL');
    expect((await open('/monthheat NIFTY')).card?.kicker).toContain('Nifty 50');
    for (const cmd of ['/stockbeta', '/quote', '/dcf', '/events', '/shareholding', '/move 10', '/deepcompare SBIN']) expect((await open(`${cmd} notacompany`)).error, cmd).toContain('notacompany');
  });

  it('does not pass off other companies as the answer for a new listing', async () => {
    expect((await open('/anomalies ZZNEW')).summary).toMatch(/ZZNEW.*No price history/);
    const compared = await open('/deepcompare ZZNEW BSE');
    expect(compared.summary).toMatch(/ZZNEW.*No price history/);
    expect(text(compared)).not.toContain('BSE Limited');
    expect((await open('/news ZZNEW')).card?.headline).toMatch(/^Nothing about Zephyrline Testing/);
  });

  it('never prices a stock it has no price for', async () => {
    expect((await open('/move 10 ZZNEW')).summary).toContain('₹103.61');
  });
});

describe('options', () => {
  it('answers every options command from NSE\'s file', async () => {
    for (const id of ['optionchain', 'pcr', 'maxpain', 'oichange', 'oiwall', 'oiladder', 'oishift', 'strikeheat', 'expiries', 'straddle', 'expmove', 'ivsmile', 'ivsmirk', 'ivterm', 'gex']) {
      const card = await run(`/${id}`);
      expect(card.card?.kicker, id).toContain(niceDate(options.asOf));
      expect(text(card), id).not.toContain('Archived reference');
    }
  });

  it('puts max pain at the lowest point of the pay-out curve', async () => {
    for (const [sym, { expiries }] of Object.entries(options.chains)) {
      for (const e of expiries) {
        const low = Math.min(...e.pain.map((p) => p[1]));
        const at = e.pain.find((p) => p[0] === e.maxPain);
        if (at) expect(at[1], `${sym} ${e.expiry}`).toBe(low);
      }
    }
    expect((await run('/maxpain')).summary).toContain(`max pain is ${options.chains.NIFTY.expiries[0].maxPain.toLocaleString('en-IN')}`);
  });
});

describe('IPO list', () => {
  const book = (start: string, end: string) => ({ symbol: 'X', name: 'X Limited', board: 'Mainboard' as const, start, end, low: 1, high: 2, lot: 10 });
  const at = (iso: string) => Date.parse(`${iso}T06:00:00Z`);
  const phase = (now: string) => {
    const p = ipoPipeline({ ipo: { books: [book('2027-01-05', '2027-01-07')], listed: [] } } as unknown as LiveFeedsData, at(now));
    return [p.upcoming.length, p.open.length, p.awaiting.length];
  };
  it('moves an issue from upcoming to open to closed by date', () => {
    expect(phase('2027-01-04')).toEqual([1, 0, 0]);
    expect(phase('2027-01-07')).toEqual([0, 1, 0]);
    expect(phase('2027-01-08')).toEqual([0, 0, 1]);
  });
  it('drops an issue once it has listed', () => {
    const listed = [{ symbol: 'X' }];
    expect(ipoPipeline({ ipo: { books: [book('2027-01-05', '2027-01-07')], listed } } as unknown as LiveFeedsData, at('2027-01-06')).open).toEqual([]);
  });
});

describe('checking for new data', () => {
  const late = Date.parse('2027-01-04T15:30:00Z'); // Monday, 9 pm IST
  const asked: string[] = [];
  const serve = (version: object | null) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      asked.push(url.split('?')[0].split('/').pop()!);
      if (url.includes('data_version.json') && version) return new Response(JSON.stringify(version));
      if (url.includes('market_panel.json')) return new Response(JSON.stringify({ ...panel, asOf: '2027-01-04' }));
      if (url.includes('live_feeds.json')) return new Response(JSON.stringify({ ...feeds, deliveryDate: '2027-01-04' }));
      return new Response('', { status: 404 });
    });
  const check = () => runScheduledMarketRefresh({ forceTaskId: 'daily-prices', nowMs: late, currentPanel: { ...panel, asOf: '2027-01-01' }, currentFeeds: { ...feeds, deliveryDate: '2027-01-01' } });
  beforeEach(() => void (asked.length = 0));

  it('downloads nothing big while there is nothing newer', async () => {
    serve({ panelAsOf: '2027-01-01', deliveryDate: '2027-01-01', generatedAt: '2020-01-01T00:00:00Z' });
    expect((await check()).stillBehindToday).toBe(true);
    expect(asked.filter((f) => f === 'data_version.json')).toHaveLength(3);
    expect(asked).not.toContain('market_panel.json');
    expect(asked).not.toContain('live_feeds.json');
  });

  it('downloads once when the version file names a newer session', async () => {
    serve({ panelAsOf: '2027-01-04', deliveryDate: '2027-01-04', generatedAt: '2027-01-04T15:00:00Z' });
    expect((await check()).panelAsOf).toBe('2027-01-04');
    expect(asked.filter((f) => f === 'market_panel.json')).toHaveLength(1);
  });

  it('does not wait for data on an NSE holiday', () => {
    const republicDay = Date.parse('2027-01-26T15:30:00Z');
    setTradingHolidays(feeds.holidays!.map((h) => h.date));
    expect(latestTradingDayIst(republicDay)).toBe('2027-01-25');
  });
});

describe('saved copies of the data', () => {
  const saved = new Map<string, string>();
  const full = (u: string) => new URL(u, 'https://x.test/quantonedge/').href;
  const path_ = (u: string) => full(u).split('?')[0];
  const fakeCache = {
    match: async (u: string, o?: { ignoreSearch?: boolean }) => {
      const hit = [...saved.keys()].find((k) => (o?.ignoreSearch ? path_(k) === path_(u) : k === full(u)));
      return hit ? new Response(saved.get(hit)) : undefined;
    },
    put: async (u: string, r: Response) => void saved.set(full(u), await r.text()),
    keys: async (u: string) => [...saved.keys()].filter((k) => path_(k) === path_(u)).map((url) => ({ url })),
    delete: async (k: { url: string }) => saved.delete(k.url),
  };
  beforeEach(() => {
    saved.clear();
    vi.stubGlobal('caches', { open: async () => fakeCache });
    vi.stubGlobal('location', { href: 'https://x.test/quantonedge/' });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('downloads once per date, keeps one copy, and uses it offline', async () => {
    let online = true;
    const net = vi.spyOn(globalThis, 'fetch').mockImplementation(async (u) => {
      if (!online) throw new TypeError('offline');
      return new Response(JSON.stringify({ asOf: String(u).split('v=')[1] }));
    });
    const load = async (v: string) => {
      const d = await fetchCachedJson<{ asOf: string }>('./data/market_panel.json', v);
      await new Promise((r) => setTimeout(r, 5));
      return d.asOf;
    };
    expect([await load('2027-01-01'), await load('2027-01-01')]).toEqual(['2027-01-01', '2027-01-01']);
    expect(net).toHaveBeenCalledTimes(1);
    expect(await load('2027-01-04')).toBe('2027-01-04');
    expect([...saved.keys()].map((k) => k.split('v=')[1])).toEqual(['2027-01-04']);
    online = false;
    expect(await load('2027-01-05')).toBe('2027-01-04');
  });
});

it('keeps the fixed stock-count wording true', () => {
  expect(panel.universeCount).toBeGreaterThanOrEqual(STOCK_COUNT_FLOOR);
});
