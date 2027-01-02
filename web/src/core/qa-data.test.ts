import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SetupDataModal } from '../components/SetupDataModal';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CardBlock, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { allDeals } from './deals';
import { REFRESH_TASKS, formatNewsTime, newsTimeMs, readRefreshRuns, runScheduledMarketRefresh } from './marketRefresher';
import { DEFAULT_PROFILE } from './personalization';
import { priceNote } from './priceNotes';
import { StockOntology } from './stockOntology';
import { LocalStore } from './storage';
import { ensureSymbolHistory, parseUniverseData, savedHistoryLetters } from './universeLoader';

interface Ledger {
  applied: { symbol: string; exDate: string; ratio: number; kind: string; text: string }[];
  restarted: { symbol: string; date: string }[];
  steps: { symbol: string; date: string; was: number; now: number; why: string }[];
}
interface Shard {
  asOf: string;
  dates: string[];
  stocks: Record<string, { n: string; o: number; c: (number | null)[]; v: number[] }>;
}

const dataDir = path.resolve(__dirname, '../../public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) as T;
const panel = read<MarketPanelData>('market_panel.json');
const feeds = read<LiveFeedsData>('live_feeds.json');
const catalog = read<CatalogData>('catalog.json');
const directory = read<UniverseData>('universe_latest.json');
const ledger = read<Ledger>('corporate_actions.json');
const shards = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0'].map((k) => read<Shard>(`history/${k}.json`));
const history = new Map(shards.flatMap((s) => Object.entries(s.stocks)));
const { dates } = panel;
const at = (iso: string) => dates.findIndex((d) => d >= iso);

const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
const ctx: RunContext = { catalog, panel, feeds, packIndex: {}, ontology, universe: parseUniverseData(directory), watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
const run = async (cmd: string, over: Partial<RunContext> = {}) => (await runTerminalCommand(cmd, { ...ctx, ...over })).card;
const text = (x: unknown) => JSON.stringify(x);

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = path.join(dataDir, String(input).split('/data/')[1]?.split('?')[0] || '-');
    return fs.existsSync(file) ? new Response(fs.readFileSync(file, 'utf8')) : new Response('', { status: 404 });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('price files', () => {
  it('line up with each other, stock by stock and day by day', () => {
    expect(new Set(dates).size).toBe(dates.length);
    expect([...dates].sort()).toEqual(dates);
    for (const s of shards) {
      expect(s.dates).toEqual(dates);
      for (const [sym, d] of Object.entries(s.stocks)) expect([d.o + d.c.length, d.c.length], sym).toEqual([dates.length, d.v.length]);
    }
    const wrong = Object.entries(panel.stocks).filter(([sym, s]) => {
      const d = history.get(sym)!;
      return [s.close, s.vol, s.valCr].some((a) => a.length !== dates.length) || s.close[dates.length - 1] !== d.c[d.c.length - 1] || Boolean(s.close[d.o]) !== Boolean(d.c[0]);
    });
    expect(wrong.map(([sym]) => sym)).toEqual([]);
  });

  it('include the sessions NSE held on weekends', () => {
    const special = ['2024-01-20', '2024-03-02', '2024-05-18', '2025-02-01', '2026-02-01', '2026-11-08'];
    for (const d of special.filter((x) => x >= dates[0])) expect(dates).toContain(d);
    const budget = dates.indexOf('2026-02-01');
    if (budget > 0) expect(panel.indices['Nifty 50'].series![budget]).toBe(24825.45);
  });

  it('hold no large one-day jump without a reason on record', () => {
    const known = new Set(ledger.steps.map((s) => `${s.symbol} ${s.date}`));
    const unexplained: string[] = [];
    // A jump in the newest sessions may still be waiting for the file that explains it.
    for (const [sym, d] of history) {
      for (let i = 1, was = d.c[0]; i < d.c.length - 5; i++) {
        if (!d.v[i]) continue;
        const move = d.c[i]! / was!;
        if ((move < 0.7 || move > 1.4) && !known.has(`${sym} ${dates[d.o + i]}`)) unexplained.push(`${sym} ${dates[d.o + i]} x${move.toFixed(2)}`);
        was = d.c[i];
      }
    }
    expect(unexplained).toEqual([]);
    expect(ledger.steps.filter((s) => !s.why)).toEqual([]);
  });

  it('carry share consolidations back through the earlier prices', () => {
    const merged = ledger.applied.filter((a) => a.ratio > 1.5 && history.has(a.symbol) && at(a.exDate) > history.get(a.symbol)!.o);
    expect(merged.length).toBeGreaterThan(0);
    for (const a of merged) {
      const d = history.get(a.symbol)!;
      const i = at(a.exDate) - d.o;
      expect(d.c[i]! / d.c[i - 1]!, a.symbol).toBeGreaterThan(0.5);
      expect(d.c[i]! / d.c[i - 1]!, a.symbol).toBeLessThan(2);
    }
  });

  it('keep the earlier prices of a stock whose NSE code changed', () => {
    const listed = new Set(directory.rows.map((r) => r[0]));
    for (const [old, now] of Object.entries(directory.renamed!)) expect([history.has(old), listed.has(now)], `${old} → ${now}`).toEqual([false, true]);
    for (const sym of ['LTM', 'ICICILIFE', 'CCAVENUE']) expect(history.get(sym)!.o, sym).toBe(0);
  });

  it('say in the version file which prices these are', () => {
    const version = read<{ panelAsOf: string; panelBuiltAt: string }>('data_version.json');
    expect([version.panelAsOf, version.panelBuiltAt]).toEqual([panel.asOf, panel.panelBuiltAt]);
  });
});

describe('stock directory', () => {
  const col = (name: string) => directory.fields.indexOf(name);
  it('is as new as the prices and shows the same closes', () => {
    expect(directory.asOf).toBe(panel.asOf);
    expect(directory.bseDate <= panel.asOf).toBe(true);
    const off = directory.rows.filter((r) => r[2] !== 'BSE' && history.get(String(r[0]))!.c.at(-1) !== r[col('close')]);
    expect(off).toEqual([]);
  });
  it('names companies, not codes', () => {
    const nse = directory.rows.filter((r) => r[2] !== 'BSE');
    expect(nse.filter((r) => r[0] === r[1]).length / nse.length).toBeLessThan(0.01);
    expect(text(nse.find((r) => r[0] === 'ORIANA'))).toMatch(/oriana power/i);
  });
});

describe('recent IPOs', () => {
  const { listed, stats } = feeds.ipo!;
  it('leave out a company that traded before its "listing"', () => {
    const early = listed.filter((x) => history.has(x.symbol) && dates[history.get(x.symbol)!.o] < x.listed);
    expect(early.map((x) => x.symbol)).toEqual([]);
  });
  it('are counted from the list shown', () => {
    for (const [board, s] of Object.entries(stats!)) {
      const rows = listed.filter((x) => x.board === board);
      expect([s.count, s.aboveIssue]).toEqual([rows.length, rows.filter((x) => x.gain > 0).length]);
    }
  });
});

describe('fund values', () => {
  it('are positive and recent', () => {
    const days = feeds.amfiTop.map((f) => newsTimeMs(f.date));
    expect(feeds.amfiTop.filter((f) => !(f.nav > 0))).toEqual([]);
    expect(Math.max(...days) - Math.min(...days)).toBeLessThanOrEqual(30 * 86_400_000);
  });
});

describe('bulk and block deals', () => {
  const deal = (client: string, valueCr: number, over = {}) => ({ date: '01-JAN-2027', symbol: 'X', company: 'X', client, buy: true, qty: 10, price: 5, valueCr, kind: 'Bulk', ...over });
  it('count a trade that is in both lists once', () => {
    const both = { bulkDeals: [deal('A', 3), deal('B', 9)], blockDeals: [deal('B', 9, { kind: 'Block' }), deal('B', 9, { buy: false }), deal('C', 5)] };
    expect(allDeals(both).map((d) => [d.client, d.buy, d.valueCr])).toEqual([['B', true, 9], ['B', false, 9], ['C', true, 5], ['A', true, 3]]);
  });
  it('/bulktape reads the bulk list only', async () => {
    const sum = (buy: boolean) => feeds.bulkDeals.filter((d) => d.buy === buy).reduce((a, d) => a + d.valueCr, 0);
    const card = await run('/bulktape');
    expect(card.card!.headline).toBe(`${feeds.bulkDeals.length} bulk deals`);
    const [bought, sold] = [...card.card!.sub!.matchAll(/₹([\d,.]+) Cr/g)].map((m) => Number(m[1].replace(/,/g, '')));
    expect(Math.abs(bought - sum(true))).toBeLessThan(0.51);
    expect(Math.abs(sold - sum(false))).toBeLessThan(0.51);
    expect((await run('/tape deals')).card!.headline).toBe(`${allDeals(feeds).length} bulk and block deals`);
  });
});

describe('notes about prices that could not be adjusted', () => {
  const noted = (over: object) => ({ ...panel, priceNotes: { SBIN: { date: '2026-02-18', why: 'Not adjusted: Rights 8:1', ...over } } });
  const notes = (blocks: CardBlock[]) => blocks.flatMap((b) => (b.type === 'note' && b.text.includes('SBIN') ? [b.text] : []));
  it('stand on that stock\'s card and on no other', async () => {
    const jump = noted({ was: 5.61, now: 1.66 });
    expect(notes((await run('/returns SBIN', { panel: jump })).card!.blocks)).toEqual([expect.stringContaining('went from ₹5.61 to ₹1.66. Not adjusted: Rights 8:1.')]);
    expect(notes((await run('/returns RELIANCE', { panel: jump })).card!.blocks)).toEqual([]);
    expect(priceNote('SBIN', noted({}) as MarketPanelData)).toContain('older prices are not comparable');
  });
  it('cover each jump in the ledger that an action explains, and each history that starts again', () => {
    const want = [...ledger.steps.filter((s) => !s.why.startsWith('No corporate action')), ...ledger.restarted].map((s) => s.symbol);
    expect(Object.keys(panel.priceNotes!).sort()).toEqual([...new Set(want)].sort());
  });
});

describe('news times', () => {
  const now = Date.parse('2027-01-02T04:00:00Z');
  it('are one format, in Indian time', () => {
    for (const raw of ['2027-01-01T17:35:00Z', 'Fri, 01 Jan 2027 23:05:00 +0530', '01-Jan-2027 23:05:10']) expect(formatNewsTime(raw, now)).toBe('1 Jan, 11:05 pm IST');
    for (const raw of ['01-Jan-2027', '2027-01-01']) expect(formatNewsTime(raw, now)).toBe('1 Jan');
    expect(formatNewsTime('2026-12-31T20:00:00+05:30', now)).toBe('31 Dec 2026, 8:00 pm IST');
  });
  it('can be read for everything in the file, and no text holds raw codes', () => {
    const items = [...feeds.news, ...feeds.filings, ...(feeds.official || [])];
    expect(items.filter((i) => i.pubDate && !Number.isFinite(newsTimeMs(i.pubDate)))).toEqual([]);
    expect(items.filter((i) => /&(amp|lt|gt|quot|nbsp|#\d+);/.test(i.title + i.summary))).toEqual([]);
  });
  it('run from the newest story to the oldest', () => {
    const at = feeds.news.map((n) => newsTimeMs(n.pubDate) || 0);
    expect([...at].sort((a, b) => b - a)).toEqual(at);
  });
  it('are printed that way on the cards', async () => {
    const news = [{ title: 'F&O ban list', link: 'https://x.test/a', source: 'Wire', pubDate: '2026-12-31T20:00:00+05:30', summary: '' }];
    expect(text((await run('/news', { feeds: { ...feeds, news } })).card)).toMatch(/Wire · 31 Dec( 2026)?, 8:00 pm IST/);
  });
});

describe('checking for new data', () => {
  const night = Date.parse('2027-01-04T15:30:00Z'); // Monday, 9 pm IST
  const held = { ...panel, asOf: '2027-01-01', panelBuiltAt: '2027-01-02T00:00:00Z' };
  const heldFeeds = { ...feeds, deliveryDate: '2027-01-01', builtAt: '2027-01-02T00:00:00Z', amfiTop: [{ code: '120716', name: 'UTI Nifty 50 Index Fund', nav: 172.9, date: '01-Jan-2027' }] };
  const asked: string[] = [];
  const serve = (answer: (url: string) => unknown) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      asked.push(String(input));
      const a = answer(String(input));
      return a instanceof Response ? a : a ? new Response(JSON.stringify(a)) : new Response('', { status: 404 });
    });
  const check = (over = {}) => runScheduledMarketRefresh({ forceTaskId: 'daily-prices', nowMs: night, userAsked: true, currentPanel: held, currentFeeds: heldFeeds, ...over });
  const version = (over = {}) => ({ panelAsOf: '2027-01-01', panelBuiltAt: '2027-01-02T00:00:00Z', deliveryDate: '2027-01-01', generatedAt: '2027-01-02T00:00:00Z', ...over });
  const names = () => asked.map((u) => u.split('?')[0].split('/').pop());
  beforeEach(() => void (asked.length = 0));

  it('downloads no price file when it is given the one already here', async () => {
    serve((u) => u.includes('data_version') && version());
    await check({ probeLivePublicApi: false });
    expect(names()).toEqual(['data_version.json']);
  });

  it('takes prices that were corrected for the same date', async () => {
    const fixed = { ...held, panelBuiltAt: '2027-01-03T00:00:00Z' };
    serve((u) => (u.includes('data_version') ? version({ panelBuiltAt: fixed.panelBuiltAt }) : u.startsWith('./data/market_panel') && fixed));
    expect((await check({ probeLivePublicApi: false })).panel!.panelBuiltAt).toBe(fixed.panelBuiltAt);
  });

  it('waits for a slow download that keeps arriving, and gives up on one that stops', async () => {
    vi.useFakeTimers();
    const next = JSON.stringify({ ...held, asOf: '2027-01-04', stocks: {}, indices: {} });
    const parts = next.match(/[\s\S]{1,1000}/g)!;
    const slow = (stopAfter: number) => (_: RequestInfo | URL, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          init?.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
          parts.forEach((p, i) => i < stopAfter && setTimeout(() => c.enqueue(new TextEncoder().encode(p)), (i + 1) * 8000));
          if (stopAfter >= parts.length) setTimeout(() => c.close(), (parts.length + 1) * 8000);
        },
      });
      return Promise.resolve(new Response(body));
    };
    const get = async (stopAfter: number) => {
      const file = slow(stopAfter);
      vi.spyOn(globalThis, 'fetch').mockImplementation((u, init) =>
        String(u).includes('data_version') ? Promise.resolve(new Response(JSON.stringify(version({ panelAsOf: '2027-01-04' })))) : file(u, init));
      const p = check({ probeLivePublicApi: false });
      await vi.advanceTimersByTimeAsync((parts.length + 5) * 8000);
      return (await p).panelAsOf;
    };
    expect(parts.length * 8000).toBeGreaterThan(30_000);
    expect(await get(parts.length)).toBe('2027-01-04');
    expect(await get(2)).toBe('2027-01-01');
  });

  const outside = (mf: object) => (u: string) =>
    u.includes('data_version')
      ? version()
      : u.includes('api.mfapi.in')
        ? { meta: { scheme_name: 'A fund' }, data: [mf] }
        : u.includes('rss2json')
          ? { status: 'ok', items: [{ title: 'F&amp;O stocks to watch today', link: 'https://x.test/n', pubDate: '2027-01-04 12:30:00', description: '' }] }
          : u.includes('er-api') && { result: 'success', rates: { INR: 90 } };

  it('keeps the newer of two fund values, and reads the reader\'s times as UTC', async () => {
    serve(outside({ nav: '150.1', date: '24-12-2026' }));
    const older = await check();
    expect(older.feeds!.amfiTop.find((f) => f.code === '120716')).toEqual(heldFeeds.amfiTop[0]);
    expect(older.liveMfNav).toMatchObject({ nav: '172.9', date: '01-Jan-2027' });
    const story = older.feeds!.news.find((n) => n.link === 'https://x.test/n')!;
    expect([story.title, formatNewsTime(story.pubDate, night)]).toEqual(['F&O stocks to watch today', '4 Jan, 6:00 pm IST']);
    serve(outside({ nav: '175.5', date: '04-01-2027' }));
    expect((await check({ nowMs: night + 1 })).feeds!.amfiTop.find((f) => f.code === '120716')).toMatchObject({ nav: 175.5, date: '04-Jan-2027' });
  });

  it('shows no exchange rates unless every one of them arrived', async () => {
    serve(outside({ nav: '1', date: '24-12-2026' }));
    const res = await check();
    expect([res.liveFx, res.feeds!.fx]).toEqual([null, heldFeeds.fx]);
  });

  it('asks only this site once outside services are switched off, and leaves the switch alone', async () => {
    LocalStore.setWebSearchAuto(false);
    serve(outside({ nav: '1', date: '04-01-2027' }));
    await check();
    await run('/fund 119063');
    await run('/gdp', { feeds: { ...feeds, worldBank: { gdp: [], cpi: [] } } as unknown as LiveFeedsData });
    expect(asked.filter((u) => !u.startsWith('./data/'))).toEqual([]);
    expect(LocalStore.getWebSearchAuto()).toBe(false);
  });

  it('stamps only a check that did its work', async () => {
    serve(() => null);
    const res = await check();
    expect(res.note).toContain('Prices not checked');
    expect(readRefreshRuns()).toEqual({});
  });
});

describe('the Setup window', () => {
  const show = (over = {}) =>
    renderToStaticMarkup(
      createElement(SetupDataModal, {
        initialTab: 'setup', panel, feeds, catalog, universe: ctx.universe, memories: [], gpuProbe: null, llmStatus: { state: 'idle' }, activePreset: null,
        onSelectPreset: () => {}, onLoadModel: async () => {}, onUnloadModel: () => {}, onOpenStrategies: () => {}, onOpenMemory: () => {}, onRunCommand: () => {}, onClose: () => {},
        ...over,
      } as unknown as Parameters<typeof SetupDataModal>[0]),
    );

  it('ticks only what is chosen, and counts what the files hold', () => {
    const html = show();
    const boxes = [...html.matchAll(/role="checkbox" aria-checked="(true|false)"/g)].map((m) => m[1]);
    expect(boxes).toContain('false');
    expect(html).toContain(`${panel.coreCount} leading stocks × ${panel.days} sessions`);
    expect(html).toContain(`all ${panel.nseCount!.toLocaleString('en-IN')} NSE stocks`);
    expect(html).not.toMatch(/3,450|289 KB|Refresh\.kt|100% offline/i);
  });

  it('names the times of the data refresh, and offers as many checks as there are', () => {
    const html = show({ initialTab: 'schedule' });
    expect(html).toContain(`Run ${REFRESH_TASKS.length} checks now`);
    expect(html).toContain('refreshed at 7:15 pm, 9:15 pm and 12:15 am');
  });

  it('follows the app\'s own web switch', () => {
    expect(show({ webOn: false })).toContain('This site only');
    expect(show({ webOn: true })).toContain('✓ On');
  });
});

describe('price history files', () => {
  /** A browser cache with one slot per address. */
  const fakeCache = () => {
    const kept = new Map<string, string>();
    const bare = (u: string) => u.split('?')[0];
    const find = (u: string, o?: { ignoreSearch?: boolean }) => [...kept.keys()].filter((k) => (o?.ignoreSearch ? bare(k) === bare(u) : k === u));
    const cache = {
      match: async (u: string, o?: object) => (find(u, o)[0] ? new Response(kept.get(find(u, o)[0])) : undefined),
      keys: async (u: string, o?: object) => find(u, o),
      put: async (u: string, r: Response) => void kept.set(u, await r.text()),
      delete: async (u: string) => kept.delete(u),
    };
    vi.stubGlobal('caches', { open: async () => cache });
    return kept;
  };
  const shard = (close: number) => JSON.stringify({ shard: 'Q', asOf: '2027-01-01', dates: ['2027-01-01'], stocks: { QQ: { n: 'Q Ltd', o: 0, c: [close], v: [1] } } });
  const at = (panelBuiltAt: string) => ({ ...panel, asOf: '2027-01-01', dates: ['2027-01-01'], stocks: {}, names: {}, panelBuiltAt }) as MarketPanelData;
  const closeIn = async (p: MarketPanelData) => {
    await ensureSymbolHistory('QQ', p);
    return p.stocks.QQ?.close[0];
  };

  it('are downloaded again when prices were corrected for the same date, and the last copy serves offline', async () => {
    const kept = fakeCache();
    const [first, fixed, offline] = ['2027-01-02T00:00:00Z', '2027-01-03T00:00:00Z', '2027-01-04T00:00:00Z'].map(at);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (u) => new Response(shard(String(u).includes('01-02') ? 10 : 11)));
    expect(await closeIn(first)).toBe(10);
    expect(await closeIn(at(first.panelBuiltAt!))).toBe(10);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await closeIn(fixed)).toBe(11);
    expect(kept.size).toBe(1);
    expect([await savedHistoryLetters(first), await savedHistoryLetters(fixed)]).toEqual([[], ['Q']]);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    expect(await closeIn(offline)).toBe(11);
  });
});
