import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_VISUALS } from '../components/HexVizHero';
import { deskCard } from '../term/desks';
import { coreSnaps, isFund, marketBreadth, olderPrice, quoteOf, readInputs, readNumbers, readPeriod, seriesOf, shorten, snapOf } from '../term/kit';
import { spanReturn } from '../term/quantMath';
import { RECORDED } from '../term/recorded';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { drawnBy } from './drawnBy';
import drawable from './drawableVisuals.json';
import { DEFAULT_PROFILE } from './personalization';
import { labelStock, stocksIn } from './stockLookup';
import { StockOntology } from './stockOntology';
import { coreSymbols, ensureSymbolHistory, parseUniverseData } from './universeLoader';
import { NEEDS_HOLDINGS, toWebCatalog } from './webCatalog';

const dataDir = path.resolve(__dirname, '../../public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) as T;
const androidCatalog = read<CatalogData>('catalog.json');
const catalog = toWebCatalog(androidCatalog);
const feeds = read<LiveFeedsData>('live_feeds.json');
const packIndex = read<Record<string, string[]>>('pack_index.json');
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));

/** A context of its own for each test: opening a stock adds its history to the panel. */
function freshContext(): RunContext {
  const panel = read<MarketPanelData>('market_panel.json');
  const ontology = new StockOntology();
  ontology.seed(catalog.ontology, panel.names, []);
  ontology.registerUniverse(universe);
  return { catalog, panel, feeds, packIndex, ontology, universe, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
}
const ctx = freshContext();
const run = async (cmd: string, c: RunContext = ctx): Promise<CardPayload> => (await runTerminalCommand(cmd, c)).card;
const text = (c: CardPayload) => JSON.stringify([c.card, c.summary, c.error]);
const closes = (sym: string) => ctx.panel.stocks[sym].close.filter((x): x is number => x != null);

/** Wilder's RSI over the whole history, written out again here so the engine is not its own judge. */
function wilder(c: number[], n = 14): number {
  let up = 0;
  let down = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    const k = i <= n ? 1 / n : 1;
    up = i <= n ? up + Math.max(d, 0) * k : (up * (n - 1) + Math.max(d, 0)) / n;
    down = i <= n ? down + Math.max(-d, 0) * k : (down * (n - 1) + Math.max(-d, 0)) / n;
  }
  return 100 - 100 / (1 + up / down);
}

const shards: Record<string, { asOf: string } & Record<string, unknown>> = {};
beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = String(input).split('/data/')[1]?.split('?')[0] || '-';
    if (shards[file]) return new Response(JSON.stringify(shards[file]));
    return fs.existsSync(path.join(dataDir, file)) ? new Response(fs.readFileSync(path.join(dataDir, file), 'utf8')) : new Response('', { status: 404 });
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const k of Object.keys(shards)) delete shards[k];
});

describe('one set of figures', () => {
  it('gives the same RSI, 1-year return and volatility on every card', async () => {
    for (const sym of ['SBIN', 'RELIANCE', 'HDFCBANK']) {
      const snap = snapOf(sym, ctx)!;
      expect(snap.rsi14, sym).toBeCloseTo(wilder(closes(sym)), 6);
      const rsi = snap.rsi14!.toFixed(1);
      const year = Math.abs(snap.r1y!).toFixed(1);
      expect((await run(`/rsi ${sym}`)).card?.headline).toBe(`RSI ${rsi}`);
      expect((await run(`/ta ${sym}`)).summary).toContain(`RSI ${rsi}`);
      expect((await run(`/ta ${sym}`)).summary).toContain(`${year}%`);
      for (const cmd of ['/ta', '/returns', '/scorecard']) expect((await run(`${cmd} ${sym}`)).summary, cmd).toContain(`volatility ${snap.volAnn!.toFixed(1)}%`);
    }
  });

  it('starts a year at the close on the same date a year earlier', () => {
    const dates = ['2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02', '2026-06-01', '2027-01-01'];
    expect(spanReturn(dates, [90, 95, 100, 120, 130, 150], '1Y')).toBeCloseTo(50, 9);
    expect(spanReturn(dates.slice(3), [120, 130, 150], '1Y')).toBeNull();

    const snap = snapOf('SBIN', ctx)!;
    const c = ctx.panel.stocks.SBIN.close;
    const from = `${Number(snap.date.slice(0, 4)) - 3}${snap.date.slice(4)}`;
    const base = c[ctx.panel.dates.filter((d) => d <= from).length - 1]!;
    expect(snap.cagr3y).toBeCloseTo(((snap.last / base) ** (1 / 3) - 1) * 100, 6);
  });

  it('leaves out every figure the history is too short for', async () => {
    const young = coreSnaps(ctx).filter((s) => s.r1y == null);
    for (const s of young) {
      for (const k of ['cagr3y', 'hi52', 'lo52', 'distHi52', 'maxDd', 'sharpe', 'calmar'] as const) expect(s[k], `${s.sym} ${k}`).toBeNull();
      if (s.sessions < 200) expect(s.sma200, s.sym).toBeNull();
      if (s.sessions < 50) expect(s.sma50, s.sym).toBeNull();
      if (s.sessions < 60) expect(s.volAnn, s.sym).toBeNull();
    }
    const s = young.find((x) => x.sessions >= 15 && x.sessions < 200);
    if (!s) return;
    const card = await run(`/returns ${s.sym}`);
    expect(text(card)).toContain(`${s.sessions} sessions`);
    expect(text(card)).not.toMatch(/1Y return [+−-]\d/);
    expect((await run(`/ta ${s.sym}`)).summary).toMatch(/200-day —/);
  });

  it('never takes a fund for a stock', async () => {
    expect(coreSnaps(ctx).filter((s) => s.isFund)).toEqual([]);
    expect(coreSnaps(ctx, true).filter((s) => s.isFund).map((s) => s.sym)).toContain('GOLDBEES');
    for (const cmd of ['/lowvol', '/overbought', '/vcp', '/delivleaders', '/delivdist', '/tape', '/anomalies']) {
      const card = await run(cmd);
      const shown = (card.card?.blocks || []).flatMap((b) => (b.type === 'table' || b.type === 'rows' ? b.rows : [])).flatMap((r) => /^\/(?:ta|quote|anomalies) (\S+)$/.exec(r.action || '')?.[1] || []);
      expect(shown.filter((sym) => isFund(sym, ctx)), cmd).toEqual([]);
    }
  });
});

describe('breadth', () => {
  it('counts rises and falls as the exchange does, the same on every card', async () => {
    const changes = coreSymbols(ctx.panel).filter((s) => !isFund(s, ctx)).flatMap((s) => {
      const c = ctx.panel.stocks[s].close;
      const held = closes(s);
      return c[c.length - 1] == null || held.length < 2 ? [] : [held[held.length - 1] - held[held.length - 2]];
    });
    const { leading, all } = marketBreadth(ctx);
    expect(leading.rose).toBe(changes.filter((d) => d > 0).length);
    expect(leading.fell).toBe(changes.filter((d) => d < 0).length);
    const nse = universe.list.filter((u) => u.ex !== 'BSE' && u.vol > 0);
    expect(all?.total).toBe(nse.length);
    expect(all?.rose).toBe(nse.filter((u) => u.chg > 0).length);
    for (const cmd of ['/mood', '/breadth', '/heatmap', '/adline', '/report']) {
      const said = text(await run(cmd));
      expect(said, cmd).toContain(`${leading.rose}`);
      expect(said, cmd).toContain(`${leading.fell}`);
    }
  });

  it('does not change when other stocks are opened', async () => {
    const c = freshContext();
    const core = coreSymbols(c.panel).length;
    const outside = universe.list.filter((u) => u.ex !== 'BSE' && u.vol > 0 && !c.panel.stocks[u.sym]).slice(0, 3).map((u) => u.sym);
    const before = [await run('/mood', c), await run('/anomalies', c)].map((x) => x.summary);
    for (const sym of outside) await run(`/quote ${sym}`, c);
    expect(outside.filter((sym) => c.panel.stocks[sym])).not.toEqual([]);
    expect(coreSymbols(c.panel)).toHaveLength(core);
    expect([await run('/mood', c), await run('/anomalies', c)].map((x) => x.summary)).toEqual(before);
  });

  it('does not open a stock for a word that is not one', async () => {
    const c = freshContext();
    const held = Object.keys(c.panel.stocks).length;
    for (const cmd of ['/screen momentum', '/learn what is a stop loss', '/sector IT']) await run(cmd, c);
    expect(Object.keys(c.panel.stocks)).toHaveLength(held);
  });
});

describe('the right subject', () => {
  it('answers about the index that was named', async () => {
    const show = (name: string) => ctx.panel.indices[name].close.toLocaleString('en-IN', { maximumFractionDigits: 2 });
    for (const [typed, name] of [['NIFTY', 'Nifty 50'], ['nifty 50', 'Nifty 50'], ['bank nifty', 'Nifty Bank'], ['banknifty', 'Nifty Bank'], ['finnifty', 'Nifty Financial Services']]) {
      for (const cmd of ['/quote', '/ta', '/chart', '/rsi', '/drawdown', '/var', '/mtf', '/returns']) {
        const card = await run(`${cmd} ${typed}`);
        expect(card.card?.kicker, `${cmd} ${typed}`).toContain(name);
        if (cmd !== '/var') expect(text(card), `${cmd} ${typed}`).toContain(show(name));
      }
    }
    expect((await run('/quote sensex')).error).toContain('sensex');
    expect((await run('/compare NIFTY SBIN')).card?.kicker).toBe('Nifty 50 vs SBIN');
    expect(text(await run('/volvs NIFTY SBIN'))).toMatch(/Side by side.*Nifty 50.*SBIN/);
  });

  it('says so when a question is only for companies', async () => {
    for (const cmd of ['/dcf NIFTY', '/fscore NIFTY', '/events nifty 50']) {
      const card = await run(cmd);
      expect(card.card?.headline, cmd).toMatch(/is about a company, and Nifty 50 is an index/);
      expect(card.card?.blocks.some((b) => b.type === 'viz'), cmd).toBe(false);
    }
  });

  it('follows a company to its new code, by old code and old name', async () => {
    for (const typed of ['LTIM', 'ltimindtree', 'mindtree']) expect(stocksIn(typed, ctx).symbols, typed).toEqual(['LTM']);
    for (const [typed, sym] of [['tata motors', 'TMPV'], ['icici prudential', 'ICICILIFE'], ['hdfc standard life', 'HDFCLIFE']]) expect(stocksIn(typed, ctx).symbols, typed).toEqual([sym]);
    expect(stocksIn('hyderabad', ctx).symbols).toEqual([]);
    for (const [old, now] of Object.entries(universe.renamed)) expect(ctx.ontology.resolveExact(old)?.symbol, old).toBe(now);
    expect(ctx.ontology.all().filter((e) => e.peers?.some((p) => universe.renamed[p])).map((e) => e.id)).toEqual([]);
    expect((await run('/compare LTIM TCS')).card?.kicker).toBe('LTM vs TCS');
  });

  it('gives only the latest price of a stock with no history', async () => {
    const bseOnly = universe.list.find((u) => u.ex === 'BSE' && u.vol > 0 && u.close > 0 && stocksIn(u.sym, ctx).symbols[0] === u.sym)!;
    const close = quoteOf(bseOnly.sym, ctx)!.close;
    for (const cmd of ['/returns', '/rsi', '/stockbeta', '/ta', '/seasonality']) {
      const card = await run(`${cmd} ${bseOnly.sym}`);
      expect(card.card?.headline, cmd).toContain(close.toLocaleString('en-IN', { maximumFractionDigits: 2 }));
      expect(card.card?.blocks.some((b) => b.type === 'viz'), cmd).toBe(false);
      expect(text(card), cmd).toMatch(/No price history/);
    }
  });

  it('shows a recorded chart only of what was asked, with its date', async () => {
    for (const c of catalog.commands.filter((x) => x.groupTitle === 'Stock')) {
      for (const b of (await run(`/${c.id} SBIN`)).card?.blocks || []) {
        if (b.type === 'viz' && b.caption?.startsWith(RECORDED)) expect(b.caption, c.id).toMatch(new RegExp(`^${RECORDED} \\(SBIN · 2026-\\d{2}-\\d{2}\\)`));
      }
    }
    for (const cmd of ['/fire', '/fire 1.5 lakh', '/regime80c 2000000']) expect(text(await run(cmd)), cmd).not.toContain(RECORDED);
  });

  it('reads a heading as a heading', () => {
    for (const s of ['NSE Delivery %', 'BSE Code', 'NSE delivery', 'BSE']) expect(labelStock(s, ctx), s).toBe(s === 'BSE' ? 'BSE' : null);
  });
});

describe('histories by letter', () => {
  it('opens the stock again after the prices were replaced, and dates an older file honestly', async () => {
    const dates = Array.from({ length: 40 }, (_, i) => `2026-0${1 + Math.floor(i / 28)}-${String(1 + (i % 28)).padStart(2, '0')}`);
    const makePanel = () => ({ asOf: dates[39], days: 40, dates, stocks: {}, names: {}, indices: {} }) as unknown as MarketPanelData;
    const file = (n: number) => ({ shard: 'Z', asOf: dates[n - 1], dates: dates.slice(0, n), stocks: { ZZTEST: { n: 'Test', o: 0, c: dates.slice(0, n).map((_, i) => 100 + i), v: dates.slice(0, n).map(() => 10) } } });
    const lastOf = (panel: MarketPanelData) => {
      const s = seriesOf(panel, 'ZZTEST')!;
      return [s.dates[s.dates.length - 1], s.close[s.close.length - 1]];
    };

    shards['history/Z.json'] = file(39);
    const panel = makePanel();
    await ensureSymbolHistory('ZZTEST', panel);
    expect(lastOf(panel)).toEqual([dates[38], 138]);
    expect(snapOf('ZZTEST', { panel })).toMatchObject({ stale: true, r1d: null, date: dates[38] });

    // "Last traded" is for a stock that has stopped trading, not for a file that is a day behind.
    const directory = (vol: number) => parseUniverseData({ asOf: dates[39], rows: [['ZZTEST', 'Test', 'NSE', '', 139, 0.7, vol, 1, 50, '', '']] } as unknown as UniverseData);
    const words = (vol: number) => olderPrice(snapOf('ZZTEST', { panel, universe: directory(vol) })!, { panel, universe: directory(vol) });
    expect(words(10).note).toMatch(/history here ends on.*it closed at ₹139/);
    expect(words(0).mark).toMatch(/^last traded /);

    shards['history/Z.json'] = file(40);
    await ensureSymbolHistory('ZZTEST', panel);
    expect(lastOf(panel)).toEqual([dates[39], 139]);

    const next = makePanel();
    await ensureSymbolHistory('ZZTEST', next);
    expect(lastOf(next)).toEqual([dates[39], 139]);
  });
});

describe('what people type', () => {
  it('reads Indian amounts, rates and years in any order', () => {
    const amount = (t: string) => readNumbers(t)[0]?.value;
    expect([amount('5 lakh'), amount('₹1,00,000'), amount('50k'), amount('1.5cr'), amount('Rs 20 lacs')]).toEqual([500000, 100000, 50000, 15000000, 2000000]);
    const loan = [['loan', 'amount'], ['rate', 'percent'], ['years', 'years']] as const;
    for (const t of ['50 lakh 8.5% 20 years', '20 years 50 lakh 8.5%', '5000000 8.5 20']) expect(readInputs(t, loan), t).toEqual({ loan: 5000000, rate: 8.5, years: 20 });
  });

  it('works out what was typed, not the example', async () => {
    const months = 240;
    const r = 8.5 / 1200;
    const emi = (5000000 * r * (1 + r) ** months) / ((1 + r) ** months - 1);
    for (const cmd of ['/emi 50 lakh 8.5% 20 years', '/emi 20 years 50 lakh 8.5%']) expect(text(await run(cmd)), cmd).toContain(emi.toLocaleString('en-IN', { maximumFractionDigits: 2 }));
    expect((await run('/fire 1.5 lakh')).summary).toContain('5.40 Cr');
    expect(text(await run('/cashpark 10 lakh'))).toContain('₹10 L');
  });

  it('reads a period, and says when it does not know one', () => {
    expect(readPeriod('6m').key).toBe('6M');
    expect(readPeriod('3 years').key).toBe('3Y');
    expect(readPeriod('this year').key).toBe('YTD');
    expect(readPeriod('')).toMatchObject({ key: '1Y', typed: false });
    expect(readPeriod('hello').unknown).toBe('hello');
  });

  it('works out a price move in either order, also for a code that is a number or starts with one', async () => {
    for (const sym of ['SBIN', '5PAISA']) {
      await run(`/quote ${sym}`);
      const last = closes(sym)[closes(sym).length - 1];
      const to = (last * 1.1).toLocaleString('en-IN', { maximumFractionDigits: 2 });
      for (const cmd of [`/move 10 ${sym}`, `/move ${sym} 10`, `/move ${sym} +10%`]) expect((await run(cmd)).summary, cmd).toContain(`₹${to}`);
    }
    const byNumber = universe.list.find((u) => u.sym === 'RELIANCE')!;
    expect(stocksIn(byNumber.bseCode || '500325', ctx).symbols).toEqual(['RELIANCE']);
    expect((await run('/move 10 500325')).summary).toContain('RELIANCE');
    const nifty = ctx.panel.indices['Nifty 50'].close;
    expect((await run('/move 10 nifty')).card?.headline).toContain((nifty * 1.1).toLocaleString('en-IN', { maximumFractionDigits: 2 }));
  });
});

describe('words', () => {
  it('never cuts a heading in the middle of a word', async () => {
    const long = 'Every listed company whose delivery share has stayed above its own monthly average for five sessions (NSE only)';
    const short = shorten(long, 60);
    expect(short.length).toBeLessThanOrEqual(61);
    expect(long.split(' ')).toEqual(expect.arrayContaining(short.replace('…', '').trim().split(' ')));
    for (const c of catalog.commands) {
      const title = shorten(c.help);
      expect(title, c.id).not.toMatch(/[\s(,;:]$/);
      expect(title.length, c.id).toBeLessThanOrEqual(91);
    }
  });

  it('offers nothing about holdings, and no Infosys', async () => {
    expect(catalog.commands.filter((c) => NEEDS_HOLDINGS.has(c.id) || c.groupTitle === 'Portfolio')).toEqual([]);
    expect(JSON.stringify([catalog.commands, catalog.visuals])).not.toMatch(/\bINFY\b|Infosys/i);
    for (const cmd of ['/holdings', '/pnl', '/stress', '/xray', '/foliobeta']) {
      const card = await run(cmd);
      expect(card.card?.blocks.some((b) => b.type === 'viz'), cmd).toBe(false);
      for (const p of card.pills || []) expect(NEEDS_HOLDINGS.has(p.slice(1).split(' ')[0]), `${cmd} ${p}`).toBe(false);
    }
    expect(Object.keys(packIndex).filter((id) => NEEDS_HOLDINGS.has(id))).toEqual([]);
  });
});

describe('the chart library', () => {
  it('counts what it lists', () => {
    expect(catalog.counts.commands).toBe(catalog.commands.length);
    expect(catalog.counts.visuals).toBe(catalog.visuals.length);
    expect(new Set(catalog.visuals.map((v) => v.num)).size).toBe(catalog.visuals.length);
    expect(catalog.families.map((f) => f.total)).toEqual(catalog.families.map((f) => catalog.visuals.filter((v) => v.family === f.id).length));
    const ids = new Set(catalog.commands.map((c) => c.id));
    expect(catalog.visuals.filter((v) => !ids.has(v.command.slice(1).split(' ')[0]))).toEqual([]);
  });

  it('lists only charts that the command beside them draws', async () => {
    const { list, quiet } = await drawnBy(catalog, freshContext());
    const missing = catalog.visuals.filter((v) => !quiet.includes(v.command) && !list[v.command]?.includes(v.renderer)).map((v) => `${v.command} ${v.renderer}`);
    expect(missing, 'a listed chart is no longer drawn: fix the card, or run npm run visuals').toEqual([]);

    const hero = await drawnBy({ ...catalog, visuals: FIRST_VISUALS }, freshContext());
    expect(FIRST_VISUALS.filter((v) => !hero.quiet.includes(v.command) && !hero.list[v.command]?.includes(v.renderer)).map((v) => v.command)).toEqual([]);
  });

  it('still passes on a day with no banned stocks, no deals and no SME issues', async () => {
    const calm: LiveFeedsData = { ...feeds, foBan: { date: feeds.foBan.date, symbols: [] }, bulkDeals: [], blockDeals: [], ipo: feeds.ipo && { ...feeds.ipo, books: [] } };
    const { list, quiet } = await drawnBy(catalog, { ...freshContext(), feeds: calm });
    const missing = catalog.visuals.filter((v) => !quiet.includes(v.command) && !list[v.command]?.includes(v.renderer)).map((v) => `${v.command} ${v.renderer}`);
    expect(missing).toEqual([]);
  });

  it('has a desk of its own for every command of the catalogue, and none for a word that is no command', async () => {
    const nobody = [];
    for (const { id } of catalog.commands) if (!NEEDS_HOLDINGS.has(id) && !(await deskCard(id, '', ctx))) nobody.push(id);
    expect(nobody).toEqual([]);
    expect(await deskCard('zz-not-a-command', '', ctx)).toBeNull();
    expect(Object.keys(drawable).every((c) => c.startsWith('/'))).toBe(true);
  }, 60_000);
});
