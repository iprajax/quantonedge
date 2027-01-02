import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { partOf } from './dataFiles';
import { allDeals } from './deals';
import { MARKET_LABELS, MARKET_WORDING } from './marketWording';
import { DEFAULT_PROFILE } from './personalization';
import { StockOntology } from './stockOntology';
import { parseUniverseData } from './universeLoader';
import { toWebCatalog } from './webCatalog';
import { isLiveMarket } from '../term/desks/market';
import { marketHistory, moodHistory } from '../term/desks/marketHistory';
import { coreSnaps, isFund, marketBreadth, membersOf, niceDate, sectorSpread } from '../term/kit';
import { RECORDED } from '../term/recorded';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CardBlock, CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData, UniverseStock } from '../types';

const dataDir = path.resolve(__dirname, '../../public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const feeds = read<LiveFeedsData>('live_feeds.json');
const packIndex = read<Record<string, string[]>>('pack_index.json');
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));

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
const blocks = (c: CardPayload) => c.card?.blocks || [];
const tables = (c: CardPayload) => blocks(c).filter((b): b is Extract<CardBlock, { type: 'table' }> => b.type === 'table');
const notes = (c: CardPayload) => blocks(c).flatMap((b) => (b.type === 'note' ? [b.text] : [])).join(' ');
const headline = (c: CardPayload) => c.card?.headline || '';
const day = niceDate(ctx.panel.asOf);

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = String(input).split('/data/')[1]?.split('?')[0] || '-';
    return fs.existsSync(path.join(dataDir, file)) ? new Response(fs.readFileSync(path.join(dataDir, file), 'utf8')) : new Response('', { status: 404 });
  });
});

// ─── The rules, written out again from the raw closes so that the cards are not their own judge ─────

const LAST = ctx.panel.dates.length - 1;
const yearBefore = `${Number(ctx.panel.asOf.slice(0, 4)) - 1}${ctx.panel.asOf.slice(4)}`;
const avg = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;
/** Each answer is worked out once. */
const once = <T>(f: (key: string) => T) => {
  const held = new Map<string, T>();
  return (key: string) => held.get(key) ?? (held.set(key, f(key)), held.get(key)!);
};
const middle = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2;
};

interface Raw {
  sym: string;
  c: number[];
  v: number[];
  d: string[];
  crore: number;
  /** Closes since the last session on or before the same date a year earlier; null for a younger stock. */
  year: number[] | null;
}
const raw: Raw[] = Object.entries(ctx.panel.stocks).flatMap(([sym, s]) => {
  const from = s.close.findIndex((x) => x != null);
  if (from < 0 || isFund(sym, ctx) || !(s.vol[LAST] > 0)) return [];
  const d = ctx.panel.dates.slice(from);
  const c = s.close.slice(from) as number[];
  const at = d.filter((x) => x <= yearBefore).length - 1;
  return [{ sym, c, v: s.vol.slice(from), d, crore: s.valCr[LAST] ?? 0, year: at < 0 ? null : c.slice(at) }];
});
const last = (r: Raw) => r.c[r.c.length - 1];
const back = (r: Raw, n: number) => (r.c.length > n ? (last(r) / r.c[r.c.length - 1 - n] - 1) * 100 : NaN);
const sma = (r: Raw, n: number, end = r.c.length) => (end >= n ? avg(r.c.slice(end - n, end)) : NaN);
const heavier = (r: Raw) => (r.v.length > 20 ? r.v[r.v.length - 1] / avg(r.v.slice(-21, -1)) : NaN);
const overYear = (r: Raw) => (r.year ? (last(r) / r.year[0] - 1) * 100 : NaN);
const fromHigh = (r: Raw) => (r.year ? (last(r) / Math.max(...r.year) - 1) * 100 : NaN);
const fromLow = (r: Raw) => (r.year ? (last(r) / Math.min(...r.year) - 1) * 100 : NaN);
function deepest(r: Raw): number {
  let top = 0;
  let worst = 0;
  for (const x of r.year || []) {
    top = Math.max(top, x);
    worst = Math.min(worst, (x / top - 1) * 100);
  }
  return r.year ? worst : NaN;
}
function rsi(r: Raw, n: number): number {
  if (r.c.length <= n) return NaN;
  const moves = r.c.slice(1).map((x, i) => x - r.c[i]);
  let up = avg(moves.slice(0, n).map((m) => Math.max(m, 0)));
  let down = avg(moves.slice(0, n).map((m) => Math.max(-m, 0)));
  for (const m of moves.slice(n)) {
    up = (up * (n - 1) + Math.max(m, 0)) / n;
    down = (down * (n - 1) + Math.max(-m, 0)) / n;
  }
  return down ? 100 - 100 / (1 + up / down) : 100;
}
/** Whether the 50-day average crossed the 200-day, to the side asked, within the last 20 sessions and stayed there. */
function crossed(r: Raw, above: boolean): boolean {
  if (r.c.length < 200) return false;
  const side = (end: number) => sma(r, 50, end) > sma(r, 200, end);
  const n = r.c.length;
  if (side(n) !== above) return false;
  for (let k = 1; k <= 20 && n - k >= 200; k++) if (side(n - k) !== above) return true;
  return false;
}
function goodMonths(r: Raw): number {
  const ends = r.c.filter((_, i) => r.d[i + 1] && r.d[i + 1].slice(0, 7) !== r.d[i].slice(0, 7)).slice(-13);
  return ends.length < 13 ? NaN : ends.filter((x, i) => i > 0 && x > ends[i - 1]).length;
}
function straight(r: Raw): number {
  const y = r.c.slice(-126);
  if (y.length < 126) return NaN;
  const x = y.map((_, i) => i);
  const cov = avg(x.map((a, i) => (a - avg(x)) * (y[i] - avg(y))));
  return cov <= 0 ? 0 : cov ** 2 / (avg(x.map((a) => (a - avg(x)) ** 2)) * avg(y.map((b) => (b - avg(y)) ** 2)));
}
/** Opens, highs and lows of the last 61 sessions, straight from the yearly files and in today's shares. */
interface Day { o: number; h: number; l: number }
const candleFile = once((f: string) => read<{ dates: string[]; stocks: Record<string, Record<'c' | 'o' | 'h' | 'l', number[]> & { at: number }> }>(`candles/${f}.json`));
const ranges = once((sym: string): Day[] => {
  const from = ctx.panel.dates.length - 61;
  return [...new Set(ctx.panel.dates.slice(from).map((d) => d.slice(0, 4)))].flatMap((year) => {
    const { dates, stocks } = candleFile(`${year}/${partOf(sym)}`);
    const s = stocks[sym];
    return (s?.c || []).flatMap((c, k) => {
      const i = ctx.panel.dates.indexOf(dates[s.at + k]);
      if (i < from || !c) return [];
      const now = ctx.panel.stocks[sym].close[i]! / c;
      return [{ o: (c + s.o[k]) * now, h: (c + s.h[k]) * now, l: (c + s.l[k]) * now }];
    });
  });
});
const latest = (r: Raw) => ranges(r.sym)[ranges(r.sym).length - 1];
/** Whether the close is above every price of the n sessions before. */
const over = (r: Raw, n: number) => ranges(r.sym).length > n && last(r) > Math.max(...ranges(r.sym).slice(-1 - n, -1).map((d) => d.h)) + 1e-6;
const spell = (r: Raw, from: number, to?: number) => {
  const part = ranges(r.sym).slice(from, to);
  return Math.max(...part.map((d) => d.h)) / Math.min(...part.map((d) => d.l));
};
const wide = (d: Day) => d.h - d.l;
const typicalYear = middle(raw.flatMap((r) => (r.year ? [overYear(r)] : [])));
const inIndex = (name: string) => (r: Raw) => membersOf(name, ctx)!.includes(r.sym) && back(r, 126) > 0;

const RULES: Record<string, (r: Raw) => boolean> = {
  minervini: (r) => last(r) > sma(r, 50) && sma(r, 50) > sma(r, 150) && sma(r, 150) > sma(r, 200) && fromHigh(r) >= -15,
  golden: (r) => crossed(r, true),
  deathcross: (r) => crossed(r, false),
  rsi2: (r) => rsi(r, 2) < 10 && last(r) > sma(r, 200),
  oversold: (r) => rsi(r, 14) < 34,
  overbought: (r) => rsi(r, 14) > 72,
  pocketpivot: (r) => back(r, 1) > 0 && heavier(r) > 1.8 && last(r) > sma(r, 50),
  vcp: (r) => last(r) > sma(r, 50) && fromHigh(r) >= -15 && ranges(r.sym).length >= 60 && spell(r, -60, -40) > spell(r, -40, -20) && spell(r, -40, -20) > spell(r, -20) && avg(r.v.slice(-20)) < avg(r.v.slice(-60)),
  turtle20: (r) => over(r, 20),
  turtle55: (r) => over(r, 55),
  newhighs: (r) => fromHigh(r) >= -3,
  nearlows: (r) => fromLow(r) <= 6,
  turnaround: (r) => fromHigh(r) < -25 && last(r) > sma(r, 50),
  lowvol: (r) => overYear(r) > 0,
  sharpe1y: (r) => overYear(r) > 6.5,
  calmar: (r) => overYear(r) > 0,
  mom121: (r) => r.year != null && r.c[r.c.length - 22] > r.year[0],
  mom6m: (r) => back(r, 126) > 0 && last(r) > sma(r, 50),
  mom3m: (r) => back(r, 63) > 0,
  meanrev: (r) => back(r, 5) < -4 && last(r) > sma(r, 200),
  consistent: (r) => goodMonths(r) >= 8,
  volbreak: (r) => heavier(r) > 2.5 && r.crore >= 25,
  quietacc: (r) => Math.abs(back(r, 1)) < 2 && heavier(r) > 1.5 && last(r) > sma(r, 50),
  drawdownrec: (r) => overYear(r) > 0 && deepest(r) > -15,
  laggards: (r) => overYear(r) < 0,
  largecapmom: inIndex('Nifty 50'),
  midcapmom: inIndex('Nifty Midcap 150'),
  smallcapmom: inIndex('Nifty Smallcap 250'),
  rsleaders: (r) => overYear(r) - typicalYear >= 25,
  narrowrange: (r) => ranges(r.sym).length > 6 && ranges(r.sym).slice(-7, -1).every((d) => wide(latest(r)) < wide(d) - 1e-6) && last(r) > sma(r, 50) && last(r) > sma(r, 200),
  gapup: (r) => r.c.length > 1 && latest(r).o / r.c[r.c.length - 2] >= 1.01,
  steadytrend: (r) => straight(r) >= 0.8,
};

const listed = (c: CardPayload) => tables(c)[0]?.rows.map((r) => r.cells[0]) || [];
const countIn = (c: CardPayload) => (/^None\b/.test(headline(c)) ? 0 : Number(/^[\d,]+/.exec(headline(c))?.[0].replace(/,/g, '')));

describe('stock screens', () => {
  it.each(Object.keys(RULES))('/%s lists only stocks that pass its rule, and counts all of them', async (id) => {
    const pass = new Set(raw.filter(RULES[id]).map((r) => r.sym));
    const card = await run(`/${id}`);
    expect(countIn(card), headline(card)).toBe(pass.size);
    const rows = pass.size ? listed(card) : [];
    expect(rows).toHaveLength(Math.min(12, pass.size));
    expect(rows.filter((s) => !pass.has(s))).toEqual([]);
    expect(text(card)).toContain(day);
    expect(MARKET_WORDING[id].help).toBeTruthy();
  });

  it('/highbeta ranks by the size of daily moves', async () => {
    const moves = (r: Raw) => (r.year || r.c).slice(1).map((x, i) => x / (r.year || r.c)[i] - 1);
    const swing = (r: Raw) => Math.sqrt(moves(r).reduce((a, m) => a + (m - avg(moves(r))) ** 2, 0) / (moves(r).length - 1));
    const order = raw.filter((r) => moves(r).length >= 59).sort((a, b) => swing(b) - swing(a));
    const card = await run('/highbeta');
    expect(listed(card).slice(0, 5)).toEqual(order.slice(0, 5).map((r) => r.sym));
  });

  it('carries the name its button and help use', async () => {
    for (const id of [...Object.keys(RULES), 'highbeta']) {
      const meta = catalog.commands.find((c) => c.id === id)!;
      expect(meta.help, id).toBe(MARKET_WORDING[id].help);
      const chart = catalog.visuals.find((v) => v.command === `/${id}` && v.renderer === 'block:table');
      if (chart) expect(chart.name.startsWith((await run(`/${id}`)).card!.kicker!.split(' · ')[0]), `${id}: ${chart.name}`).toBe(true);
    }
    expect(MARKET_LABELS.breadth).toBeTruthy();
  });

  it('puts the newest cross first and says how many sessions ago', async () => {
    for (const id of ['golden', 'deathcross']) {
      const ages = tables(await run(`/${id}`))[0]?.rows.map((r) => (r.cells[2] === 'at this close' ? 0 : Number(/^(\d+) sessions? ago$/.exec(r.cells[2])?.[1]))) || [];
      expect(ages, id).toEqual([...ages].sort((a, b) => a - b));
      expect(ages.every((n) => n >= 0 && n < 20), `${id} ${ages}`).toBe(true);
    }
  });

  it('checks a sector, one stock, a stock outside the index and an unknown word', async () => {
    const bank = new Set(membersOf('Nifty Bank', ctx));
    const sector = await run('/mom3m bank');
    expect(countIn(sector)).toBe(raw.filter((r) => bank.has(r.sym) && RULES.mom3m(r)).length);
    expect(headline(sector)).toContain('Nifty Bank');
    const pass = raw.find((r) => RULES.mom3m(r))!;
    const miss = raw.find((r) => back(r, 63) <= 0)!;
    expect(headline(await run(`/mom3m ${pass.sym}`))).toMatch(new RegExp(`^${pass.sym} is on this list: number \\d+ of \\d+`));
    expect(headline(await run(`/mom3m ${miss.sym}`))).toBe(`${miss.sym} is not on this list`);
    const big = membersOf('Nifty 50', ctx)![0];
    expect(headline(await run(`/midcapmom ${big}`))).toBe(`${big} is not in the Nifty Midcap 150, so it cannot be on this list`);
    const odd = await run('/mom3m xyzzy');
    expect(notes(odd)).toContain('"xyzzy" is not a stock, sector or index here');
    expect(countIn(odd)).toBe(raw.filter(RULES.mom3m).length);
  });

  it('shows every sector its matches come from, by share', () => {
    const hits = raw.filter(RULES.laggards).map((r) => r.sym);
    const spread = sectorSpread(hits, ctx, 'down', 99).find((b) => b.type === 'bars');
    const rows = spread?.type === 'bars' ? spread.rows : [];
    expect(rows.length).toBeGreaterThan(3);
    for (const r of rows) {
      const [n, of] = String(r.text).split(' of ').map(Number);
      const members = (membersOf(r.label, ctx) || []).filter((s) => coreSnaps(ctx).some((x) => x.sym === s && !x.stale));
      expect([n, of], r.label).toEqual([members.filter((s) => hits.includes(s)).length, members.length]);
    }
  });
});

// ─── The whole market ───────────────────────────────────────────────────────

const traded = universe.list.filter((u) => u.ex !== 'BSE' && u.vol > 0);
const companies = traded.filter((u) => !isFund(u.sym, ctx));
const fmt = (n: number) => n.toLocaleString('en-IN');
const rose = (list: UniverseStock[]) => list.filter((u) => u.chg > 0).length;
const fell = (list: UniverseStock[]) => list.filter((u) => u.chg < 0).length;

describe('breadth and mood', () => {
  it('counts every NSE security, next to the Nifty 50', async () => {
    for (const cmd of ['/breadth', '/mood', '/pulse']) {
      const t = text(await run(cmd));
      expect(t, cmd).toContain(fmt(rose(traded)));
      expect(t, cmd).toContain(fmt(fell(traded)));
      expect(t, cmd).toContain('Nifty 50');
    }
  });

  it('a stock that fell by a tick is not counted as unchanged', () => {
    for (const u of companies) {
      const c = ctx.panel.stocks[u.sym]?.close;
      if (!c || c[LAST - 1] == null || c[LAST] == null || !(ctx.panel.stocks[u.sym].vol[LAST] > 0)) continue;
      if (Math.abs(u.chg) < 0.01) expect(Math.sign(u.chg), u.sym).toBe(Math.sign(c[LAST]! - c[LAST - 1]!));
    }
  });

  it('the day-by-day record ends at the same count as the day itself', () => {
    const h = marketHistory(ctx);
    const { leading } = marketBreadth(ctx);
    expect([h.rose[LAST], h.fell[LAST]]).toEqual([leading.rose, leading.fell]);
    expect(h.above[50][LAST]).toBeCloseTo((leading.above50 / leading.has50) * 100, 6);
    expect(h.above[200][LAST]).toBeCloseTo((leading.above200 / leading.has200) * 100, 6);
    const aged = raw.filter((r) => r.year);
    expect(h.highs[LAST]).toBe(aged.filter((r) => fromHigh(r) === 0).length);
    expect(h.lows[LAST]).toBe(aged.filter((r) => fromLow(r) === 0).length);
  });

  it('the mood is the plain average of the six parts it lists', async () => {
    const now = moodHistory(marketHistory(ctx))[LAST]!;
    expect(now.score).toBeCloseTo(avg(Object.values(now.parts)), 9);
    const card = await run('/mood');
    expect(headline(card)).toMatch(new RegExp(`^Mood ${Math.round(now.score)} of 100`));
    const parts = tables(card)[0].rows.map((r) => Number(r.cells[2]));
    expect(parts).toHaveLength(6);
    expect(Math.abs(avg(parts) - now.score)).toBeLessThan(1);
    expect(blocks(card).some((b) => b.type === 'gauge' && b.value === Math.round(now.score))).toBe(true);
  });

  it('answers for a sector, and names what a whole-market card leaves out', async () => {
    const snaps = coreSnaps(ctx).filter((s) => membersOf('Nifty Bank', ctx)!.includes(s.sym) && s.r1d != null);
    expect(headline(await run('/breadth bank'))).toBe(`${snaps.filter((s) => s.r1d! > 0).length} of ${snaps.length} stocks in the Nifty Bank rose, ${snaps.filter((s) => s.r1d! < 0).length} fell`);
    for (const id of ['brief', 'regime', 'mood', 'pulse', 'seriesmix', 'preopen', 'pricebands']) {
      expect(notes(await run(`/${id} SBIN`)), id).toContain('not SBIN');
      expect(notes(await run(`/${id} xyzzy`)), id).toContain('"xyzzy"');
      expect(notes(await run(`/${id}`)), id).not.toMatch(/is about the whole market, not|is not a stock/);
    }
  });

  it('measures what the cards about many stocks claim', async () => {
    const at = raw.filter((r) => r.c.length >= 200);
    expect(headline(await run('/above200'))).toContain(`${Math.round((at.filter((r) => last(r) > sma(r, 200)).length / at.length) * 100)}% of leading stocks`);
    const up = raw.filter((r) => back(r, 1) > 0).reduce((a, r) => a + r.crore, 0);
    const down = raw.filter((r) => back(r, 1) < 0).reduce((a, r) => a + r.crore, 0);
    expect(headline(await run('/updownvol'))).toBe(`${Math.round((up / (up + down)) * 100)}% of the money traded was in rising stocks`);
    const index = ctx.panel.indices['Nifty 50'].series!;
    const gain = (index[index.length - 1] / index[index.length - 64] - 1) * 100;
    const old = raw.filter((r) => r.c.length > 63);
    expect(headline(await run('/participation'))).toContain(`${Math.round((old.filter((r) => back(r, 63) > gain).length / old.length) * 100)}% of leading stocks beat`);
  });
});

describe('movers, trading and highs over the whole of NSE', () => {
  const liquid = companies.filter((u) => u.valCr >= 5);

  it('/movers names the real best and worst, without funds', async () => {
    const card = await run('/movers');
    const by = [...liquid].sort((a, b) => b.chg - a.chg);
    expect(headline(card)).toContain(`${by[0].sym} rose most`);
    expect(card.card!.sub).toContain(`${fmt(liquid.length)} NSE companies`);
    expect(card.card!.sub).toContain(`${fmt(rose(liquid))} rose and ${fmt(fell(liquid))} fell`);
    const shown = tables(card).flatMap((t) => t.rows.map((r) => r.cells[0]));
    expect(shown.filter((s) => isFund(s, ctx))).toEqual([]);
  });

  it('/active and /turnovertop use money traded', async () => {
    const by = [...companies].sort((a, b) => b.valCr - a.valCr);
    const total = companies.reduce((a, u) => a + u.valCr, 0);
    const card = await run('/active');
    expect(headline(card)).toContain(by[0].sym);
    expect(listed(card)).toEqual(by.slice(0, 8).map((u) => u.sym));
    expect(card.card!.sub).toContain([...companies].sort((a, b) => b.vol - a.vol)[0].sym);
    const top = by.slice(0, 10).reduce((a, u) => a + u.valCr, 0);
    expect(headline(await run('/turnovertop'))).toBe(`The 10 most traded stocks made ${Math.round((top / total) * 100)}% of all trading`);
  });

  it('/heatmap counts the companies, a sector or an index, and shows no invented turnover', async () => {
    expect(headline(await run('/heatmap'))).toBe(`${fmt(rose(companies))} of ${fmt(companies.length)} NSE companies rose, ${fmt(fell(companies))} fell`);
    const fifty = companies.filter((u) => membersOf('Nifty 50', ctx)!.includes(u.sym));
    expect(headline(await run('/heatmap nifty 50'))).toBe(`${rose(fifty)} of ${fifty.length} stocks in the Nifty 50 rose, ${fell(fifty)} fell`);
    const worth = new Map(traded.map((u) => [u.sym, u.valCr]));
    const own = freshContext();
    await run('/quote KRISHNAGVK', own); // its history joins the leading stocks, which is how a default value once got in
    for (const b of blocks(await run('/heatmap', own))) {
      if (b.type !== 'viz' || b.viz !== 'treemap') continue;
      for (const i of b.data.items as { label: string; value: number }[]) expect(i.value / 1e7, i.label).toBeCloseTo(worth.get(i.label)!, 1);
    }
  });

  it('/highs compares with the closes of the past year', async () => {
    const aged = companies.filter((u) => u.hi52 && u.lo52);
    expect(aged.length).toBeGreaterThan(1000);
    for (const r of raw.filter((x) => x.year)) {
      const u = universe.bySymbol.get(r.sym)!;
      expect(u.hi52, r.sym).toBeCloseTo(Math.max(...r.year!), 1);
      expect(u.lo52, r.sym).toBeCloseTo(Math.min(...r.year!), 1);
    }
    const highs = aged.filter((u) => u.close >= u.hi52!).length;
    const lows = aged.filter((u) => u.close <= u.lo52!).length;
    expect(headline(await run('/highs'))).toBe(highs + lows ? `${highs} closed at a new 52-week high, ${lows} at a new low` : `None of ${fmt(aged.length)} NSE companies closed at a new 52-week high or low`);
  });

  it('/bands says it reads closes, and every stock listed moved by a limit', async () => {
    const card = await run('/bands');
    expect(card.card!.sub).toContain('not among the data files');
    for (const t of tables(card)) for (const r of t.rows) {
      const u = universe.bySymbol.get(r.cells[0])!;
      expect(Math.min(...[5, 10, 20].map((l) => Math.abs(Math.abs(u.chg) - l))), r.cells[0]).toBeLessThan(Math.max(0.05 / u.close, 0.0003) * 100 + 0.02); // one price step
    }
  });

  it('a stock typed after them is the one answered', async () => {
    for (const id of ['movers', 'active', 'highs', 'bands', 'volume', 'wk52', 'delivery', 'volrank', 'tape', 'turnovertop', 'delivmap', 'delivscatter']) {
      const card = await run(`/${id} SBIN`);
      expect(headline(card), id).toContain('SBIN');
      expect(text(card), id).toContain(day);
    }
  });
});

describe('delivery', () => {
  const list = companies.filter((u) => u.valCr >= 10 && u.delivPct > 0);
  const rules: Record<string, (u: UniverseStock) => boolean> = {
    delivery: (u) => u.delivPct >= 60,
    delivleaders: (u) => u.delivPct >= 60 && u.chg > 0,
    delivdist: (u) => u.delivPct >= 60 && u.chg < 0,
    intradaychurn: (u) => u.delivPct < 20,
  };
  it.each(Object.keys(rules))('/%s lists only what its rule says', async (id) => {
    const card = await run(`/${id}`);
    const hits = list.filter(rules[id]);
    if (hits.length) expect(headline(card)).toMatch(new RegExp(`\\b${fmt(hits.length)} stocks?\\b`));
    expect(card.card!.sub).toContain(`${fmt(list.length)} NSE companies`);
    const main = tables(card).find((t) => / delivery first$/.test(t.title || ''));
    expect((main?.rows || []).filter((r) => !rules[id](universe.bySymbol.get(r.cells[0])!)).map((r) => r.cells[0])).toEqual([]);
  });

  it('shows a big move with little delivery by one rule on three cards', async () => {
    const hits = companies.filter((u) => Math.abs(u.chg) >= 5 && u.valCr >= 25 && u.delivPct > 0 && u.delivPct < 20).sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg));
    for (const cmd of ['/movers', '/active', '/intradaychurn']) {
      const table = tables(await run(cmd)).find((t) => t.title?.startsWith('Big move, little delivery'));
      expect(table?.rows.map((r) => r.cells[0]) || [], cmd).toEqual(hits.slice(0, 5).map((u) => u.sym));
    }
  });
});

describe('correlation, volatility and the tape', () => {
  const returns = (sym: string) => {
    const c = raw.find((r) => r.sym === sym)!.year!;
    return c.slice(1).map((x, i) => x / c[i] - 1);
  };
  const correlate = (a: number[], b: number[]) => {
    const [ma, mb] = [avg(a), avg(b)];
    return avg(a.map((x, i) => (x - ma) * (b[i] - mb))) / Math.sqrt(avg(a.map((x) => (x - ma) ** 2)) * avg(b.map((x) => (x - mb) ** 2)));
  };

  it('gives the correlation of the two stocks typed', async () => {
    expect(headline(await run('/correlation SBIN HDFCBANK'))).toContain(correlate(returns('SBIN'), returns('HDFCBANK')).toFixed(2));
  });

  it('never gives the figure of two other stocks for one with too little history', async () => {
    const young = universe.list.find((u) => u.ex !== 'BSE' && u.vol > 0 && !u.hi52 && !ctx.panel.stocks[u.sym] && !isFund(u.sym, ctx))!;
    const c = freshContext();
    const card = await run(`/correlation ${young.sym}`, c);
    const held = c.panel.stocks[young.sym]?.close.filter((x) => x != null).length ?? 0;
    if (held <= 61) expect(headline(card)).toBe(`Not enough price history for ${young.sym}`);
    else expect(headline(card)).toMatch(new RegExp(`^${young.sym} moves most like`));
  });

  it('/volrank is about volatility, not volume', async () => {
    const card = await run('/volrank');
    expect(headline(card)).toContain('swinging');
    expect(tables(card)[0].headers).toEqual(['Stock', 'Now', 'Usual', 'Rank']);
  });

  it('/tape deals counts every deal under its own date', async () => {
    const deals = allDeals(feeds);
    const card = await run('/tape deals');
    expect(headline(card)).toBe(`${deals.length} bulk and block deals`);
    expect(text(card)).not.toContain('undefined');
  });
});

describe('every market command', () => {
  const ids = [...Object.keys(ctx.catalog.commands.reduce<Record<string, 1>>((a, c) => (isLiveMarket(c.id) ? { ...a, [c.id]: 1 } : a), {}))];

  it('is answered by a card of its own, never a recorded one', async () => {
    expect(ids.length).toBeGreaterThan(65);
    for (const id of ids) {
      for (const arg of ['', ' SBIN', ' bank', ' nifty 50', ' tata motors', ' xyzzy']) {
        const card = await run(`/${id}${arg}`);
        const t = text(card);
        expect(card.error, `/${id}${arg}`).toBeFalsy();
        expect(t, `/${id}${arg}`).not.toMatch(/Live Screen|Top Live Movers|undefined|NaN|Infinity/);
        expect(t.includes(RECORDED), `/${id}${arg}`).toBe(false);
        if (arg === ' xyzzy') expect(notes(card), `/${id}${arg}`).toContain('"xyzzy"');
      }
    }
  }, 60_000);

  it('says plainly what the website does not hold', async () => {
    expect(headline(await run('/preopen'))).toMatch(/no opening-auction prices/);
    expect(headline(await run('/pricebands'))).toMatch(/not in the daily data here/);
    expect((await run('/seriesmix')).card!.sub).toMatch(/does not say which board/);
    expect(headline(await run('/movers nifty 500'))).toMatch(/no list of the stocks in the Nifty 500/);
  });

  it('words that are names of built-in properties are only unknown commands', async () => {
    for (const cmd of ['/constructor', '/toString', '/valueOf SBIN', '/__proto__']) expect(await run(cmd), cmd).toBeTruthy();
  });
});
