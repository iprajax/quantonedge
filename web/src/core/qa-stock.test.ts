import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isStockDesk } from '../term/desks/stock';
import { falls, runs, swings } from '../term/desks/stockMath';
import { inr, level, num, pct } from '../term/format';
import { niceDate } from '../term/kit';
import { planQuery } from '../term/planner';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { DEFAULT_PROFILE } from './personalization';
import { StockOntology } from './stockOntology';
import { parseUniverseData } from './universeLoader';
import { toWebCatalog } from './webCatalog';

const dataDir = path.resolve(__dirname, '../../public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const feeds = read<LiveFeedsData>('live_feeds.json');
const packIndex = read<Record<string, string[]>>('pack_index.json');
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const panel = read<MarketPanelData>('market_panel.json');
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
ontology.registerUniverse(universe);
const ctx: RunContext = { catalog, panel, feeds, packIndex, ontology, universe, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
const run = async (cmd: string): Promise<CardPayload> => (await runTerminalCommand(cmd, ctx)).card;
const text = (c: CardPayload) => JSON.stringify([c.card, c.summary, c.error]);

/** Files served in place of the real ones, by name. */
const pinned: Record<string, unknown> = {};
beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = String(input).split('/data/')[1]?.split('?')[0] || '-';
    if (pinned[file]) return new Response(JSON.stringify(pinned[file]));
    return fs.existsSync(path.join(dataDir, file)) ? new Response(fs.readFileSync(path.join(dataDir, file), 'utf8')) : new Response('', { status: 404 });
  });
});
afterEach(() => vi.restoreAllMocks());

const COMMANDS = ('chart price quote history ta rsi macd drawdown returns seasonality levels volatility cmvolt kelly var sortino ulcer rs squeeze breakout supertrend fib pivots mtf avwap ' +
  'gapcheck stockbeta skew hurst zscore atr adx stoch cci obv mfi roc winrate cagrbench delivtrend liquidity volprofile heikin candlestats rangeexp swingmap trendage monthheat yearpath ' +
  'dowstats streaks turnofmonth volcone rangestats gapstats volregime volclusters tailrisk volvs').split(' ');
/** Worked out from the day's open, high or low, which the data does not hold. */
const NOT_HELD = ['supertrend', 'pivots', 'gapcheck', 'gapstats', 'heikin', 'candlestats'];
const SYM = 'SBIN';
const dates = panel.dates;
const close = panel.stocks[SYM].close as number[];
const nifty = panel.indices['Nifty 50'].series as number[];
const last = close[close.length - 1];
const day = niceDate(panel.asOf);
const daily = (c: number[]) => c.slice(1).map((v, i) => v / c[i] - 1);
const avg = (v: number[]) => v.reduce((p, x) => p + x, 0) / v.length;
const sd = (v: number[], ddof = 0) => Math.sqrt(v.reduce((p, x) => p + (x - avg(v)) ** 2, 0) / (v.length - ddof));
/** The last close on or before the same date `years` earlier. */
const yearsBack = (years: number) => {
  const from = `${Number(panel.asOf.slice(0, 4)) - years}${panel.asOf.slice(4)}`;
  return dates.findLastIndex((d) => d <= from);
};
type Viz = { type: string; viz: string; caption?: string; data: Record<string, unknown> };
const blocks = (c: CardPayload) => c.card!.blocks as unknown as (Viz & { rows?: { cells: string[] }[]; items?: { label: string; value: string }[] })[];
const charts = (c: CardPayload) => blocks(c).filter((b) => b.type === 'viz');
const row = (c: CardPayload, first: string) => blocks(c).flatMap((b) => (b.type === 'table' ? b.rows! : [])).find((r) => r.cells[0].startsWith(first))?.cells;

describe('a card for each command about one stock', () => {
  it('answers every one from this desk, each with a card of its own', async () => {
    const seen = new Map<string, string>();
    for (const id of COMMANDS) {
      expect(isStockDesk(id), id).toBe(true);
      const c = await run(`/${id} ${SYM}`);
      expect(c.error, id).toBeUndefined();
      expect(c.general, id).toBeFalsy();
      expect(c.card!.kicker, id).toContain('State Bank of India');
      expect(text(c), id).not.toMatch(/NaN|undefined|Infinity|INFY|Infosys|Archived reference/);
      expect(text(c), id).toContain(day);
      const body = JSON.stringify(blocks(c));
      expect(seen.get(body), `${id} shows the card of ${seen.get(body)}`).toBeUndefined();
      seen.set(body, id);
    }
  });

  it('draws no blank chart: every list on one time line is as long as its dates, and has a caption', async () => {
    for (const id of COMMANDS) {
      for (const sym of [SYM, 'NIFTY']) {
        for (const v of charts(await run(`/${id} ${sym}`).then((c) => (c.card ? c : { ...c, card: { blocks: [] } } as unknown as CardPayload)))) {
          expect(v.caption, `/${id} ${sym} ${v.viz}`).toBeTruthy();
          const t = v.data.t as string[] | undefined;
          if (!t) continue;
          expect(t.length, `/${id} ${sym}`).toBeGreaterThan(4);
          for (const k of ['line', 'price', 'signal', 'hist', 'c']) if (v.data[k]) expect((v.data[k] as unknown[]).length, `/${id} ${v.viz} ${k}`).toBe(t.length);
          for (const l of (v.data.lines || v.data.series || []) as { v: unknown[] }[]) expect(l.v.length, `/${id} ${v.viz}`).toBe(t.length);
        }
      }
    }
  });

  it('suggests only commands that exist', async () => {
    const ids = new Set(catalog.commands.map((c) => c.id));
    for (const id of COMMANDS) {
      const c = await run(`/${id} ${SYM}`);
      const actions = blocks(c).flatMap((b) => [...(b.rows ?? []), ...(b.items ?? [])] as { action?: string }[]).map((r) => r.action).filter(Boolean) as string[];
      for (const p of [...(c.pills ?? []), ...actions]) if (p.startsWith('/')) expect(ids.has(p.slice(1).split(' ')[0]), `${id}: ${p}`).toBe(true);
    }
  });

  it('asks which stock when none is typed, and names a word it does not know', async () => {
    for (const id of ['quote', 'ta', 'rsi', 'returns', 'macd', 'volprofile']) {
      const c = await run(`/${id}`);
      expect(c.card!.headline, id).toMatch(/^Which stock\?/);
      expect(text(c), id).not.toContain('BSE Ltd');
      expect((await run(`/${id} notacompany`)).error, id).toContain('notacompany');
    }
    expect(text(await run(`/returns ${SYM} blah 1y`))).toContain('Not understood: “blah”');
  });
});

describe('only what the data holds', () => {
  it('says first that opens, highs and lows are missing, and shows what closes do', async () => {
    for (const id of NOT_HELD) {
      const c = await run(`/${id} ${SYM}`);
      expect(c.card!.headline, id).toMatch(/^The data here can't show /);
      expect(c.card!.sub, id).toContain("only each day's closing price and the value traded are held here");
      expect(blocks(c).length, id).toBeGreaterThan(0);
    }
    for (const id of ['atr', 'stoch', 'cci', 'mfi', 'adx', 'rangeexp', 'rangestats']) expect(text(await run(`/${id} ${SYM}`)), id).toMatch(/high and low, which are not held here/);
  });

  it('says that an index has no trading of its own', async () => {
    for (const id of ['liquidity', 'delivtrend', 'obv', 'mfi', 'avwap', 'volprofile']) {
      const c = await run(`/${id} NIFTY tomato`);
      expect(c.card!.headline, id).toMatch(/^An index has no /);
      expect((c.pills ?? []).join(' '), id).not.toMatch(/\/(?:liquidity|delivtrend|obv|mfi|avwap|volprofile) Nifty/);
    }
  });

  it('offers a stock with few closes only what its closes can answer', async () => {
    const few = Object.entries(panel.stocks).find(([, s]) => { const n = (s.close as (number | null)[]).filter((v) => v != null).length; return n >= 2 && n < 15; });
    if (!few) return;
    const c = await run(`/returns ${few[0]}`);
    expect(c.pills!.join(' ')).not.toMatch(/\/(?:sortino|monthheat|cagrbench|drawdown)/);
    expect(c.pills).toContain(`/history ${few[0]}`);
  });

  it('draws the closes as a line, with the value traded on the same dates', async () => {
    const c = await run(`/chart ${SYM} 1m`);
    expect(text(c)).not.toMatch(/"viz":"candles"/);
    const [line, traded] = charts(c);
    for (const p of line.data.points as { t: string; c: number }[]) expect(p.c, p.t).toBeCloseTo(close[dates.indexOf(p.t)], 2);
    const valCr = panel.stocks[SYM].valCr as number[];
    const shown = traded.data.items as { label: string; bars: number[] }[];
    shown.forEach((b, i) => expect(b.bars[0], b.label).toBeCloseTo(valCr[dates.length - shown.length + i], 1));
    expect(shown[shown.length - 1].label).toBe(niceDate(panel.asOf, false));
  });

  it('gives a stock with no history its own price and says why there is no more', async () => {
    const held = new Set(Object.keys(panel.stocks));
    const bseOnly = universe.list.filter((s) => s.ex === 'BSE' && s.vol > 0 && !held.has(s.sym) && s.close > 20).sort((x, y) => y.valCr - x.valCr).slice(0, 2);
    for (const s of bseOnly) {
      for (const id of ['returns', 'rsi', 'drawdown', 'seasonality', 'stockbeta', 'volatility', 'levels', 'ta', 'supertrend', 'kelly']) {
        const c = await run(`/${id} ${s.sym}`);
        expect(c.card!.headline, `${id} ${s.sym}`).toContain(inr(s.close));
        expect(text(c), `${id} ${s.sym}`).toContain('trades on the BSE only, and price history is held for NSE stocks');
        expect(charts(c), `${id} ${s.sym}`).toEqual([]);
      }
    }
  });
});

describe('the period typed is the period used', () => {
  it.each([['1w', 5], ['1 week', 5], ['1mo', 21], ['1m', 21], ['3 months', 63], ['6mo', 126]])('/returns %s', async (typed, n) => {
    const change = (last / close[close.length - 1 - n] - 1) * 100;
    const c = await run(`/returns ${SYM} ${typed}`);
    expect(c.card!.headline).toContain(pct(Math.abs(change)).slice(1));
    expect(c.card!.sub).toContain(niceDate(dates[dates.length - 1 - n]));
  });

  it.each([['', 1], ['1y', 1], ['2y', 2], ['3y', 3]])('/returns %s, by the calendar', async (typed, years) => {
    const from = yearsBack(years);
    const c = await run(`/returns ${SYM} ${typed}`);
    expect(c.card!.headline).toContain(pct(Math.abs((last / close[from] - 1) * 100)).slice(1));
    expect(c.card!.sub).toContain(niceDate(dates[from]));
    expect(c.card!.sub).toContain(pct((nifty[nifty.length - 1] / nifty[from] - 1) * 100));
  });

  it('takes a calendar year, and says when the history is shorter than asked', async () => {
    const year = Number(panel.asOf.slice(0, 4)) - 1;
    const [from, to] = [dates.findLastIndex((d) => d < `${year}-01-01`), dates.findLastIndex((d) => d < `${year + 1}-01-01`)];
    expect((await run(`/returns ${SYM} ${year}`)).card!.headline).toContain(pct(Math.abs((close[to] / close[from] - 1) * 100)).slice(1));
    const five = await run(`/returns ${SYM} 5y`);
    expect(text(five)).toContain(`The price history starts on ${niceDate(dates[0])}, so this covers less than 5 years.`);
    expect(five.card!.headline).toContain(pct(Math.abs((last / close[0] - 1) * 100)).slice(1));
  });

  it('shows the closes of the day, month or year asked for', async () => {
    const at = dates.length - 40;
    const c = await run(`/history ${SYM} ${niceDate(dates[at])}`);
    expect(c.card!.headline).toContain(inr(close[at]));
    const saturday = dates.map((d) => new Date(`${d}T00:00:00Z`)).find((d) => d.getUTCDay() === 5 && !dates.includes(new Date(d.getTime() + 86_400_000).toISOString().slice(0, 10)))!;
    const closed = new Date(saturday.getTime() + 86_400_000).toISOString().slice(0, 10);
    expect((await run(`/history ${SYM} ${closed}`)).card!.headline).toBe(`No trading on ${niceDate(closed)}`);
  });

  it('widens a period too short to judge by, and says so', async () => {
    for (const id of COMMANDS) {
      for (const typed of ['1w', 'ytd', '1m']) {
        const c = await run(`/${id} ${SYM} ${typed}`);
        expect(c.error, `${id} ${typed}`).toBeUndefined();
        expect(text(c), `${id} ${typed}`).not.toMatch(/NaN|undefined|Infinity|last 1 sessions/);
      }
    }
    for (const [id, used] of [['var', '3 months'], ['volcone', '6 months'], ['turnofmonth', 'year'], ['sortino', 'year']]) {
      expect(text(await run(`/${id} ${SYM} 1w`)), id).toContain(`Only 5 sessions over the past week, too few for this, so it is worked out over the past ${used} instead.`);
    }
  });

  it('says when a period typed changes nothing', async () => {
    for (const id of ['seasonality', 'monthheat', 'yearpath', 'mtf', 'cmvolt', 'delivtrend', ...NOT_HELD]) {
      expect(text(await run(`/${id} ${SYM} 3m`)), id).toContain('A period changes nothing here:');
      expect(text(await run(`/${id} ${SYM}`)), id).not.toContain('A period changes nothing here:');
    }
  });

  it('counts the shares traded within the period, not on the day it is measured from', async () => {
    const { valCr, vol } = panel.stocks[SYM] as unknown as { valCr: number[]; vol: number[] };
    const sum = (v: number[]) => v.slice(-5).reduce((p, x) => p + x, 0);
    expect((await run(`/avwap ${SYM} 1w`)).card!.headline).toContain(inr(Math.round(((sum(valCr) * 1e7) / sum(vol)) * 100) / 100));
  });

  it('names only the words it does not know beside an index', async () => {
    for (const typed of ['NIFTY tomato', 'bank nifty tomato 6m', `${SYM} NIFTY tomato`]) expect(text(await run(`/chart ${typed}`)), typed).toContain('Not understood: “tomato”.');
  });

  it('does not take "lakh" after a number for a company', async () => {
    const c = await run(`/var ${SYM} 5 lakh`);
    expect(c.card!.kicker).toContain('State Bank of India');
    expect(text(c)).toContain('₹5,00,000');
  });
});

describe('the figures, worked out again here', () => {
  const ema = (v: number[], n: number) => v.reduce<number[]>((out, x, i) => [...out, i ? out[i - 1] + (2 / (n + 1)) * (x - out[i - 1]) : x], []);
  const year = close.slice(yearsBack(1));

  it('MACD', async () => {
    const line = ema(close, 12).map((v, i) => v - ema(close, 26)[i]);
    const signal = ema(line, 9);
    const end = line.length - 1;
    const c = await run(`/macd ${SYM}`);
    expect(c.card!.headline).toContain(num(Math.abs(line[end])));
    expect(c.card!.headline).toContain(line[end] >= signal[end] ? 'above its signal line' : 'below its signal line');
    expect(c.card!.sub).toContain(num(Math.abs(signal[end])));
  });

  it('the deepest fall and the worst days', async () => {
    let peak = 0;
    const deepest = Math.min(...close.map((v) => (v / (peak = Math.max(peak, v)) - 1) * 100));
    expect((await run(`/drawdown ${SYM}`)).card!.headline).toContain(pct(deepest));
    const worst = Math.min(...daily(close)) * 100;
    expect((await run(`/tailrisk ${SYM}`)).card!.sub).toContain(`Worst day ${pct(worst)}`);
  });

  it('volatility, and where it stands in its own past year', async () => {
    const r = daily(close);
    const rolling = dates.map((_, i) => (i < 30 ? null : sd(r.slice(i - 30, i), 1) * Math.sqrt(252) * 100));
    const past = rolling.slice(yearsBack(1)) as number[];
    const now = past[past.length - 1];
    const c = await run(`/volatility ${SYM}`);
    expect(c.card!.headline).toContain(level(now));
    expect(c.card!.sub).toContain(`${((past.filter((v) => v < now).length / past.length) * 100).toFixed(0)}% of days`);
    expect(c.card!.sub).toContain(`from ${level(Math.min(...past))} to ${level(Math.max(...past))}`);
    expect(text(c)).toContain(level(sd(daily(year)) * Math.sqrt(252) * 100));
  });

  it('beta', async () => {
    const [own, index] = [daily(year), daily(nifty.slice(yearsBack(1)))];
    const beta = avg(own.map((v, i) => (v - avg(own)) * (index[i] - avg(index)))) / sd(index) ** 2;
    expect((await run(`/stockbeta ${SYM}`)).card!.headline).toContain(`Beta ${num(beta)}`);
  });

  it('Sortino over every session, with the cash rate on both sides', async () => {
    const c3 = close.slice(yearsBack(3));
    const years = (Date.parse(panel.asOf) - Date.parse(dates[yearsBack(3)])) / (365.25 * 86_400_000);
    const rate = ((last / c3[0]) ** (1 / years) - 1) * 100;
    const r = daily(c3);
    const short = Math.sqrt(r.reduce((p, x) => p + Math.min(0, x - 0.065 / 252) ** 2, 0) / r.length) * Math.sqrt(252) * 100;
    const c = await run(`/sortino ${SYM}`);
    expect(Number(/Sortino (−?[\d.]+)/.exec(c.card!.headline)![1].replace('−', '-'))).toBeCloseTo((rate - 6.5) / short, 1);
    expect(text(c)).toContain('cash assumed to earn 6.5% a year; type another rate');
    expect(text(await run(`/sortino ${SYM} 8%`))).toContain('against 8% for cash');
  });

  it('how busy the day was against its own last 250 sessions', async () => {
    const v = (panel.stocks[SYM].valCr as number[]).slice(-250);
    const quieter = v.filter((x) => x < v[v.length - 1]).length;
    expect((await run(`/liquidity ${SYM}`)).card!.sub).toContain(`${quieter} of its last 250 sessions were quieter`);
    for (const id of ['quote', 'ta']) expect(text(await run(`/${id} ${SYM}`)), id).toContain(`${quieter} of its last 250 sessions were quieter`);
  });

  it('calls a Fibonacci level above the price resistance and one below it support, with the 23.6% level in', async () => {
    const [hi, lo] = [Math.max(...year), Math.min(...year)];
    const c = await run(`/fib ${SYM}`);
    for (const f of [0.236, 0.382, 0.5, 0.618, 0.786]) {
      const at = hi - (hi - lo) * f;
      const cells = row(c, `${Number((f * 100).toFixed(1))}%`)!;
      expect(cells[1]).toBe(inr(Math.round(at * 100) / 100));
      expect(cells[3], cells[0]).toBe(Math.abs(at / last - 1) < 0.0005 ? 'At the price' : at > last ? 'Resistance' : 'Support');
    }
  });

  it('the average of the other years, with a leap year counted to its last session', async () => {
    const ends = [2024, 2025, 2026].map((y) => [dates.findLastIndex((d) => d < `${y}-01-01`), dates.findLastIndex((d) => d < `${y + 1}-01-01`)]);
    const [a, b] = ends.slice(0, 2).map(([from, to]) => (close[to] / close[from] - 1) * 100);
    expect((await run(`/yearpath ${SYM} 2026`)).card!.sub).toContain(`The average of 2024 and 2025`);
    if (panel.asOf >= '2026-12-31') expect((await run(`/yearpath ${SYM} 2026`)).card!.sub).toContain(pct((a + b) / 2));
  });
});

describe('words that fit the figure', () => {
  it('does not say that a strong opposite move hardly moves', async () => {
    const vix = panel.indices['India VIX'].series as number[];
    const [own, index] = [daily(vix.slice(yearsBack(1))), daily(nifty.slice(yearsBack(1)))];
    const beta = avg(own.map((v, i) => (v - avg(own)) * (index[i] - avg(index)))) / sd(index) ** 2;
    if (beta <= -0.1) expect((await run('/stockbeta India VIX')).card!.headline).toContain('tends to move against the Nifty 50');
  });

  it('reads the Kelly formula as arithmetic, not as advice', async () => {
    const c = await run(`/kelly ${SYM}`);
    expect(c.card!.sub).toContain('not a suggestion of how much to invest');
    expect(text(c)).not.toMatch(/you should|recommend|half-kelly/i);
  });

  it('marks a split on /ta and /quote with the price in the shares of both days', async () => {
    const ex = dates[dates.length - 30];
    pinned['corporate_actions.json'] = { applied: [{ symbol: SYM, exDate: ex, ratio: 0.5, kind: 'split', text: 'FVSPLT FRM RS 2 TO RE 1' }] };
    const fresh: RunContext = { ...ctx, feeds: { ...feeds, builtAt: 'split-fixture' } as LiveFeedsData };
    for (const id of ['ta', 'quote']) {
      const c = (await runTerminalCommand(`/${id} ${SYM}`, fresh)).card;
      const before = close[dates.length - 31];
      expect(text(c), id).toContain(`on ${niceDate(ex)}: 1 share became 2. The close before it was ${inr(before * 2)} then, which is ${inr(before)} in today's shares.`);
    }
    delete pinned['corporate_actions.json'];
  });
});

describe('small sums behind the cards', () => {
  it('finds falls, swings and runs', () => {
    const c = [100, 110, 99, 88, 112, 111, 100];
    expect(falls(c).map((f) => [f.peak, f.low, f.back])).toEqual([[1, 3, 4], [4, 6, null]]);
    expect(swings(c, 10).map((s) => [s.from, s.to])).toEqual([[1, 3], [3, 4], [4, 6]]);
    expect(runs(c).map((r) => [r.up, r.days])).toEqual([[true, 1], [false, 2], [true, 1], [false, 2]]);
  });
});

describe('plain questions about a price', () => {
  it.each([
    ['sbin price', '/quote SBIN'],
    ['sbin share price in jan 2025', '/history SBIN jan 2025'],
    ['sbin price on 15 march 2026', '/history SBIN 15 march 2026'],
    ['sbin last month', '/history SBIN 1m'],
    ['how much has sbin given in 3 years', '/returns SBIN 3y'],
    ['returns of hdfc bank in 2025', '/returns HDFCBANK 2025'],
    ['how did sbin do in 2024', '/returns SBIN 2024'],
    ['chart of tata steel for 6 months', '/chart TATASTEEL 6m'],
    ['sbin support and resistance', '/levels SBIN'],
    ['sbin volatility', '/volatility SBIN'],
    ['how risky is sbin', '/var SBIN'],
    ['sbin beta', '/stockbeta SBIN'],
    ['beta drugs price', '/quote BETA'],
    ['how much did sbin fall from its high', '/drawdown SBIN'],
    ['nifty returns last 5 years', '/returns NIFTY 5y'],
    ['nifty 50', '/quote NIFTY'],
  ])('%s', (ask, command) => {
    expect(planQuery(ask, ontology, DEFAULT_PROFILE)?.steps[0].command).toBe(command);
  });
});
