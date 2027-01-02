import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as math from '../term/desks/barMath';
import { inr, num, pct } from '../term/format';
import { niceDate } from '../term/kit';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { candlesOf, dayRanges, indexCandles, partOf, rangeOf, type Candle } from './dataFiles';
import { DEFAULT_PROFILE } from './personalization';
import { StockOntology } from './stockOntology';
import { ensureSymbolHistory, parseUniverseData } from './universeLoader';
import { toWebCatalog } from './webCatalog';

const dataDir = path.resolve(__dirname, '../../public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const panel = read<MarketPanelData>('market_panel.json');
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
ontology.registerUniverse(universe);
const ctx: RunContext = { catalog, panel, feeds: read<LiveFeedsData>('live_feeds.json'), packIndex: read<Record<string, string[]>>('pack_index.json'), ontology, universe, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
const run = async (cmd: string): Promise<CardPayload> => (await runTerminalCommand(cmd, ctx)).card;
const text = (c: CardPayload) => JSON.stringify([c.card, c.summary, c.error]);
type Viz = { type: string; viz: string; caption?: string; data: Record<string, unknown> };
const blocks = (c: CardPayload) => (c.card?.blocks ?? []) as unknown as (Viz & { rows?: { cells: string[] }[]; items?: { label: string; value: string }[] })[];
const chart = (c: CardPayload, viz: string) => blocks(c).find((b) => b.viz === viz)!;
const cells = (c: CardPayload, first: string) => blocks(c).flatMap((b) => (b.type === 'table' ? b.rows! : [])).find((r) => r.cells[0].startsWith(first))?.cells;
const stat = (c: CardPayload, label: string) => blocks(c).flatMap((b) => (b.type === 'kpis' ? b.items! : [])).find((s) => s.label === label)?.value;
const day = niceDate(panel.asOf);

/** Names that answer as a missing file. */
let missing: RegExp | null = null;
const serve = () =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = String(input).split('/data/')[1]?.split('?')[0] || '-';
    return fs.existsSync(path.join(dataDir, file)) && !missing?.test(file) ? new Response(fs.readFileSync(path.join(dataDir, file), 'utf8')) : new Response('', { status: 404 });
  });
beforeEach(() => void serve());
afterEach(() => vi.restoreAllMocks());

// A bank, a stock with a 1:1 bonus, an SME stock with two splits, a fund, a stock that began to trade in the last year and one with many days without a trade.
const SPLIT = 'PASHUPATI';
const STOCKS = ['SBIN', 'HDFCBANK', SPLIT, 'NIFTYBEES', 'TATACAP', 'ANONDITA', 'LIQUID1'];
const INDICES = ['Nifty 50', 'Nifty Bank', 'Nifty India Defence'];
beforeAll(async () => {
  serve();
  for (const sym of STOCKS) expect(await ensureSymbolHistory(sym, panel), sym).toBe(true);
});

/** The days of a stock straight from the yearly files, in today's shares. */
function raw(sym: string): Candle[] {
  const { close, vol } = panel.stocks[sym];
  return fs.readdirSync(path.join(dataDir, 'candles')).sort().flatMap((year) => {
    const file = `candles/${year}/${partOf(sym)}.json`;
    const { dates, stocks } = read<{ dates: string[]; stocks: Record<string, Record<'c' | 'o' | 'h' | 'l' | 'n', number[]> & { at: number }> }>(file);
    const s = stocks[sym];
    return (s?.c ?? []).flatMap((paise, k) => {
      const i = panel.dates.indexOf(dates[s.at + k]);
      if (!paise || close[i] == null) return [];
      const now = close[i]! / paise;
      return [{ date: panel.dates[i], open: (paise + s.o[k]) * now, high: (paise + s.h[k]) * now, low: (paise + s.l[k]) * now, close: close[i]!, volume: vol[i]!, trades: s.n[k], delivery: null, band: null }];
    });
  });
}
const avg = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;
/** Wilder's average of the last value, straight from the first. */
const smooth = (v: number[], n: number) => v.slice(n).reduce((held, x) => held + (x - held) / n, avg(v.slice(0, n)));
const ranges = (b: Candle[]) => b.map((d, i) => Math.max(d.high - d.low, i ? Math.abs(d.high - b[i - 1].close) : 0, i ? Math.abs(d.low - b[i - 1].close) : 0));
const typical = (d: Candle) => (d.high + d.low + d.close) / 3;

describe('daily candles', () => {
  it('are the prices of the yearly files, scaled to the shares of today', async () => {
    for (const sym of STOCKS) {
      const mine = raw(sym);
      const theirs = (await candlesOf(sym, panel))!;
      expect(theirs.map((d) => d.date), sym).toEqual(mine.map((d) => d.date));
      theirs.forEach((d, i) => {
        for (const k of ['open', 'high', 'low', 'close'] as const) expect(d[k], `${sym} ${d.date} ${k}`).toBeCloseTo(mine[i][k], 6);
        expect(d.low <= Math.min(d.open, d.close) + 1e-6 && d.high >= Math.max(d.open, d.close) - 1e-6, `${sym} ${d.date}`).toBe(true);
      });
    }
  });

  it('do not jump on the day of a split', async () => {
    const b = (await candlesOf(SPLIT, panel))!;
    for (const d of b.slice(1).map((x, i) => x.open / b[i].close)) expect(Math.abs(d - 1)).toBeLessThan(0.45);
  });

  it('end on the closes of the index', async () => {
    for (const name of INDICES) {
      const b = (await indexCandles(name, panel))!;
      const series = panel.indices[name].series as number[];
      expect(b.at(-1)!.close).toBeCloseTo(series[series.length - 1], 1);
      expect(b.every((d) => d.low <= d.close && d.close <= d.high)).toBe(true);
    }
  });

  it('agree with the file the screens read', async () => {
    const file = (await dayRanges(panel.asOf))!;
    const syms = Object.keys(file.stocks).filter((s, i) => i % 40 === 0 && panel.stocks[s]);
    expect(syms.length).toBeGreaterThan(10);
    for (const sym of [...syms, ...STOCKS.filter((s) => file.stocks[s])]) {
      const b = raw(sym).filter((d) => d.date >= file.dates[0]);
      const r = rangeOf(sym, file)!;
      const end = b.at(-1)!;
      const near = (a: number | null, x: number, of: string) => expect(Math.abs(a! / x - 1), `${sym} ${of}`).toBeLessThan(1e-3);
      near(r.open, end.open, 'open');
      near(r.high, end.high, 'high');
      near(r.low, end.low, 'low');
      expect(r.trades, sym).toBe(end.trades);
      if (r.high20 != null) near(r.high20, Math.max(...b.slice(-21, -1).map((d) => d.high)), 'high20');
      if (r.high55 != null) near(r.high55, Math.max(...b.slice(-56, -1).map((d) => d.high)), 'high55');
    }
  });
});

describe('indicators, worked out again here', () => {
  it('are the same for every kind of stock and for an index', async () => {
    for (const name of [...STOCKS, ...INDICES]) {
      const b = panel.stocks[name] ? raw(name) : (await indexCandles(name, panel))!;
      const end = b.length - 1;
      const close = (a: number | null | undefined, x: number, what: string) => expect(a, `${name} ${what}`).toBeCloseTo(x, 6);
      close(math.atrSeries(b, 14)[end], smooth(ranges(b), 14), 'ATR');

      const moves = b.slice(1).map((d, i) => ({ up: d.high - b[i].high, down: b[i].low - d.low }));
      const plus = moves.map((m) => (m.up > m.down ? Math.max(m.up, 0) : 0));
      const minus = moves.map((m) => (m.down > m.up ? Math.max(m.down, 0) : 0));
      const tr = ranges(b).slice(1);
      const dx = moves.flatMap((_, i) => {
        if (i < 13) return [];
        const [p, m, t] = [plus, minus, tr].map((v) => smooth(v.slice(0, i + 1), 14));
        return [t && p + m ? (Math.abs(p - m) / (p + m)) * 100 : 0];
      });
      const adx = math.adxSeries(b, 14);
      close(adx.adx[end], smooth(dx, 14), 'ADX');
      close(adx.plus[end], (smooth(plus, 14) / smooth(tr, 14)) * 100, '+DI');

      const t = b.slice(-20).map(typical);
      const off = avg(t.map((x) => Math.abs(x - avg(t))));
      close(math.cciSeries(b, 20)[end], off > 1e-9 ? (t[19] - avg(t)) / (0.015 * off) : 0, 'CCI');

      const k = [2, 1, 0].map((back) => {
        const w = b.slice(b.length - back - 14, b.length - back);
        const [hi, lo] = [Math.max(...w.map((d) => d.high)), Math.min(...w.map((d) => d.low))];
        return hi === lo ? 50 : ((w[13].close - lo) / (hi - lo)) * 100;
      });
      const stoch = math.stochSeries(b, 14);
      close(stoch.k[end], k[2], '%K');
      close(stoch.d[end], avg(k), '%D');

      const last = b.slice(-15);
      const flow = last.slice(1).map((d, i) => Math.sign(typical(d) - typical(last[i])) * typical(d) * d.volume);
      const [inward, all] = [flow.filter((x) => x > 0), flow.map(Math.abs)].map((v) => v.reduce((a, x) => a + x, 0));
      close(math.mfiSeries(b, 14)[end], all ? (inward / all) * 100 : 50, 'MFI');
    }
  });

  it('Supertrend keeps to one side of the closes and turns only when one crosses it', () => {
    for (const sym of STOCKS) {
      const b = raw(sym);
      const s = math.supertrend(b, 10, 3);
      b.forEach((d, i) => {
        if (s.up[i] == null) return;
        expect(s.up[i] ? d.close >= s.line[i]! : d.close <= s.line[i]!, `${sym} ${d.date}`).toBe(true);
        if (i && s.up[i - 1] === s.up[i]) expect(s.up[i] ? s.line[i]! >= s.line[i - 1]! : s.line[i]! <= s.line[i - 1]!, `${sym} ${d.date}`).toBe(true);
      });
    }
  });

  it('finds turns of highs and lows, weeks and bricks', () => {
    const bar = (date: string, open: number, high: number, low: number, close: number) => ({ date, open, high, low, close, volume: 10 });
    const b = [bar('2026-12-03', 100, 101, 99, 100), bar('2026-12-04', 100, 112, 100, 110), bar('2026-12-07', 110, 111, 98, 99), bar('2026-12-08', 99, 100, 95, 96), bar('2026-12-09', 96, 108, 96, 107)];
    expect(math.barSwings(b, 10)).toEqual([{ from: 0, to: 1, up: true }, { from: 1, to: 3, up: false }, { from: 3, to: 4, up: true }]);
    expect(math.gathered(b, 'week')).toEqual([{ ...bar('2026-12-04', 100, 112, 99, 110), volume: 20 }, { ...bar('2026-12-09', 110, 111, 95, 107), volume: 30 }]);
    expect(math.renko(b, 5).bricks.map((x) => [x.lo, x.hi, x.up])).toEqual([[100, 105, true], [105, 110, true], [100, 105, false], [105, 110, true]].slice(0, math.renko(b, 5).bricks.length));
  });
});

describe('the cards', () => {
  const IDS = 'chart quote history atr rangestats supertrend pivots heikin candlestats gapcheck gapstats adx cci stoch mfi volprofile rangeexp avwap squeeze breakout swingmap tradesize delivtrend wk52'.split(' ');
  const NO_VOLUME = new Set(['mfi', 'volprofile', 'avwap', 'delivtrend']);

  it('answer for every kind of stock and for an index', async () => {
    for (const name of [...STOCKS, ...INDICES]) {
      for (const id of IDS) {
        const c = await run(`/${id} ${name}`);
        expect(c.error, `/${id} ${name}`).toBeUndefined();
        expect(text(c), `/${id} ${name}`).not.toMatch(/NaN|undefined|Infinity|not held here/);
        if (INDICES.includes(name) && NO_VOLUME.has(id)) expect(c.card!.headline, `/${id} ${name}`).toMatch(/^An index has no /);
        else if (name !== 'Nifty India Defence' || id !== 'tradesize') expect(text(c), `/${id} ${name}`).toContain(day); // no member list for that one
      }
    }
  }, 60_000);

  it('/quote and /history show the prices of the day', async () => {
    for (const sym of ['SBIN', SPLIT, 'NIFTYBEES']) {
      const d = raw(sym).at(-1)!;
      const c = await run(`/quote ${sym}`);
      expect([stat(c, 'Open'), stat(c, "Day's high"), stat(c, "Day's low")], sym).toEqual([d.open, d.high, d.low].map((v) => inr(Math.round(v * 100) / 100)));
      const drawn = (chart(await run(`/history ${sym}`), 'candles').data.points as { t: string; o: number; h: number; l: number; c: number }[]).at(-1)!;
      expect(drawn.t).toBe(d.date);
      for (const [k, v] of [[drawn.o, d.open], [drawn.h, d.high], [drawn.l, d.low], [drawn.c, d.close]]) expect(k, sym).toBeCloseTo(v, 1);
    }
  });

  it('/quote takes the 52-week range from highs and lows and names the closing one', async () => {
    const from = `${Number(panel.asOf.slice(0, 4)) - 1}${panel.asOf.slice(4)}`;
    const start = panel.dates.filter((d) => d <= from).at(-1)!;
    const year = raw('SBIN').filter((d) => d.date >= start);
    const [hi, lo] = [Math.max(...year.map((d) => d.high)), Math.min(...year.map((d) => d.low))];
    const c = await run('/quote SBIN');
    expect(chart(c, 'gauge').data).toMatchObject({ min: Math.round(lo * 100) / 100, max: Math.round(hi * 100) / 100 });
    expect(chart(c, 'gauge').caption).toContain(`Its closes alone ran from ${inr(Math.min(...year.map((d) => d.close)))} to ${inr(Math.max(...year.map((d) => d.close)))}`);
    expect(text(await run('/wk52 SBIN'))).toContain(inr(hi));
  });

  it('/chart draws days, weeks or a line by the length of the period', async () => {
    const b = raw('SBIN');
    const kind = async (words: string) => blocks(await run(`/chart SBIN ${words}`)).filter((x) => x.type === 'viz')[0];
    const month = await kind('1m');
    expect(month.viz).toBe('candles');
    for (const p of month.data.points as { t: string; o: number; h: number; l: number; c: number }[]) {
      const d = b.find((x) => x.date === p.t)!;
      for (const [k, v] of [[p.o, d.open], [p.h, d.high], [p.l, d.low], [p.c, d.close]]) expect(k, p.t).toBeCloseTo(v, 2);
    }
    const weeks = await kind('1y');
    expect([weeks.viz, weeks.data.labelPrefix]).toEqual(['candles', 'Week to']);
    const top = Math.max(...b.filter((d) => d.date >= (weeks.data.points as { t: string }[])[1].t).map((d) => d.high));
    expect(Math.max(...(weeks.data.points as { h: number }[]).slice(1).map((p) => p.h))).toBeCloseTo(top, 1);
    expect((await kind('3y')).viz).toBe('history');
    expect((await kind('line 1m')).viz).toBe('history');
  });

  it('/pivots, /atr and /tradesize state the figures of the formula', async () => {
    const b = raw('SBIN');
    const d = b.at(-1)!;
    const pivot = (d.high + d.low + d.close) / 3;
    const c = await run('/pivots SBIN');
    for (const [name, level] of [['P', pivot], ['R1', 2 * pivot - d.low], ['S1', 2 * pivot - d.high], ['R2', pivot + d.high - d.low], ['S3', d.low - 2 * (d.high - pivot)]] as const) {
      expect(cells(c, name)![1], name).toBe(inr(Math.round(level * 100) / 100));
      expect(cells(c, name)![2], name).toBe(pct((level / d.close - 1) * 100, 2));
    }
    expect((await run('/atr SBIN')).card!.headline).toContain(`ATR ${inr(Math.round(smooth(ranges(b), 14) * 100) / 100)}`);
    const shares = panel.stocks.SBIN.vol.at(-1)!;
    expect((await run('/tradesize SBIN')).card!.sub).toContain(`${num(Math.round(shares / d.trades), 0)} shares each`);
  });

  it('give an index outside the price file its closes from its own file', async () => {
    const name = 'NIFTY SME EMERGE';
    expect(panel.indices[name].series).toBeUndefined();
    const held = read<{ dates: string[]; c: number[] }>('index_days/nifty_sme_emerge.json');
    const at = held.dates.findLastIndex((d) => d <= `${Number(panel.asOf.slice(0, 4)) - 1}${panel.asOf.slice(4)}`);
    const change = (held.c.at(-1)! / held.c[at] - 1) * 100;
    for (const id of ['returns', 'chart']) expect((await run(`/${id} ${name} 1y`)).card!.headline, id).toContain(`${Math.abs(change).toFixed(1)}%`);
    expect(panel.indices[name].series, 'the lists of indices stay as they were').toBeUndefined();
    for (const id of ['indexrange', 'sectorpath', 'sector', 'rrg', 'sectorcorr', 'indexrisk', 'indexval', 'indexyield']) {
      for (const young of ['Nifty Power', 'Nifty 1000', 'Nifty 50 Arbitrage']) {
        const c = await run(`/${id} ${young}`);
        expect(c.error, `/${id} ${young}`).toBeUndefined();
        expect(text(c), `/${id} ${young}`).not.toMatch(/NaN|undefined|past closes are not held/);
      }
    }
  });

  it('show an index in points, not in rupees', async () => {
    for (const id of ['quote', 'chart', 'atr', 'pivots', 'supertrend', 'history']) expect(text(await run(`/${id} NIFTY`)), id).not.toContain('₹');
  });
});

describe('what is missing is said to be missing', () => {
  const NEED = ['supertrend', 'pivots', 'gapcheck', 'gapstats', 'heikin', 'candlestats', 'atr', 'adx', 'cci', 'stoch', 'rangestats'];

  it('an index that NSE gives only a close for', async () => {
    for (const id of NEED) {
      const c = await run(`/${id} Nifty 50 Arbitrage`);
      expect(c.card!.headline, id).toMatch(/^There are no daily highs and lows to show /);
      expect(c.card!.sub, id).toContain('NSE publishes only the close of this index');
    }
    expect(blocks(await run('/chart Nifty 50 Arbitrage 1m'))[0].viz).toBe('annotline');
  });

  it('a file that does not load', async () => {
    missing = /^candles\//;
    vi.resetModules();
    const fresh = (await import('../term/terminalEngine')).runTerminalCommand;
    for (const id of [...NEED, 'mfi', 'tradesize', 'delivtrend', 'chart', 'quote', 'history']) {
      const { card } = await fresh(`/${id} MRF`, ctx);
      expect(card.error, id).toBeUndefined();
      expect(text(card), id).not.toMatch(/NaN|undefined|Infinity/);
    }
    expect((await fresh('/supertrend MRF', ctx)).card.card!.sub).toMatch(/did not load/);
    missing = /^day_ranges/;
    for (const id of ['gapup', 'narrowrange', 'turtle20', 'vcp', 'tradesize']) {
      const { card } = await fresh(`/${id}`, ctx);
      expect(text(card), id).toMatch(/(?:have|has) not arrived yet|did not load/);
    }
    missing = null;
  });
});
