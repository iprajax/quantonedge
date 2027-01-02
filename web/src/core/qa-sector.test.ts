import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECORDED } from '../term/recorded';
import { SECTOR_COMMANDS, barName } from '../term/desks/sectorKit';
import { IPO_COMMANDS, buildIpoCard, minApplication } from '../term/ipoDesk';
import { findIpo } from './ipoBooks';
import { NIFTY } from '../term/kit';
import { planQuery } from '../term/planner';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CardBlock, CardPayload, CatalogData, IpoBook, IpoFeed, IpoListing, LiveFeedsData, MarketPanelData, TableBlock, UniverseData } from '../types';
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

const run = async (cmd: string, c: RunContext = ctx): Promise<CardPayload> => (await runTerminalCommand(cmd, c)).card;
const text = (c: CardPayload) => JSON.stringify([c.card, c.summary, c.error, c.pills]).replace(/\u00a0/g, ' ');
const head = (c: CardPayload) => `${c.card!.headline} ${c.card!.sub}`;
const tables = (c: CardPayload) => c.card!.blocks.filter((b): b is TableBlock => b.type === 'table');
const vizzes = (c: CardPayload) => c.card!.blocks.filter((b): b is Extract<CardBlock, { type: 'viz' }> => b.type === 'viz');
const column = (t: TableBlock, h: string) => t.rows.map((r) => r.cells[t.headers.indexOf(h)]);
/** "+18.1%", "−3.3%", "20.6×" or "₹14,946" as a number. */
const value = (s: string) => Number(s.replace(/−/g, '-').replace(/[^\d.-]/g, ''));
const falls = (xs: number[]) => xs.every((x, i) => !i || x <= xs[i - 1]);

// The figures of the data files, worked out again here so the cards are not their own judge.
const SECTORS = Object.keys(panel.sectorMembers).filter((n) => panel.indices[n]?.series);
const lineOf = (name: string) => panel.dates.flatMap((d, i) => (panel.indices[name].series?.[i] != null ? [{ d, v: panel.indices[name].series![i]! }] : []));
const back = (name: string, sessions: number) => {
  const s = lineOf(name);
  return (s[s.length - 1].v / s[s.length - 1 - sessions].v - 1) * 100;
};
const overYear = (name: string) => {
  const s = lineOf(name);
  const last = s[s.length - 1];
  const from = `${Number(last.d.slice(0, 4)) - 1}${last.d.slice(4)}`;
  return (last.v / s.filter((p) => p.d <= from).pop()!.v - 1) * 100;
};
const best = (of: (n: string) => number, names = SECTORS) => [...names].sort((a, b) => of(b) - of(a))[0];
const bare = (name: string) => name.replace(/^Nifty /, '').replace(/ Index$/, '');

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = String(input).split('/data/')[1]?.split('?')[0] || '-';
    return fs.existsSync(path.join(dataDir, file)) ? new Response(fs.readFileSync(path.join(dataDir, file), 'utf8')) : new Response('', { status: 404 });
  });
});
afterEach(() => vi.restoreAllMocks());

describe('every index, sector and IPO command', () => {
  const ids = [...SECTOR_COMMANDS, ...IPO_COMMANDS];

  it('answers with its own card, never an empty table or chart', { timeout: 60_000 }, async () => {
    const seen = new Map<string, string>();
    for (const id of ids) {
      for (const arg of ['', 'zzqq', 'IT', '1y']) {
        const c = await run(`/${id} ${arg}`.trim());
        const where = `/${id} ${arg}`;
        expect(c.error, where).toBeUndefined();
        for (const t of tables(c)) expect(t.rows.length, `${where}: ${t.title}`).toBeGreaterThan(0);
        for (const t of tables(c)) for (const r of t.rows) expect(r.cells.length, `${where}: ${t.title}`).toBe(t.headers.length);
        expect(text(c), where).not.toMatch(/undefined|NaN|\bnull%|Infinity/);
        if (!arg) {
          expect(seen.get(head(c)), `${where} repeats another card`).toBeUndefined();
          seen.set(head(c), id);
        }
      }
    }
  });

  it('names a word it did not understand', { timeout: 60_000 }, async () => {
    for (const id of ids) expect(text(await run(`/${id} zzqq`)), id).toContain('zzqq');
  });

  it('promises in its help no grey-market price, no valuation and no Infosys', () => {
    for (const c of catalog.commands.filter((x) => ids.includes(x.id) || x.id === 'results')) {
      expect(`${c.usage} ${c.help}`, c.id).not.toMatch(/INFY|Infosys/i);
      if (IPO_COMMANDS.has(c.id)) expect(c.help, c.id).not.toMatch(/valuation|fair value/i);
    }
    expect(catalog.commands.find((c) => c.id === 'gmp')!.help).toMatch(/not|no /i);
    const src = path.resolve(__dirname, '..');
    for (const f of fs.readdirSync(src, { recursive: true }) as string[]) {
      if (/\.tsx?$/.test(f) && !/\.test\.ts$/.test(f)) expect(fs.readFileSync(path.join(src, f), 'utf8'), f).not.toMatch(/IPO Valuation/i);
    }
  });
});

describe('sector names and periods', () => {
  it('opens the sector for IT and Metal, never the fund with that code', async () => {
    for (const [typed, name] of [['IT', 'Nifty IT'], ['Metal', 'Nifty Metal'], ['healthcare', 'Nifty Healthcare Index'], ['bank', 'Nifty Bank'], ['Nifty Auto', 'Nifty Auto']]) {
      const c = await run(`/sector ${typed}`);
      expect(c.card!.headline, typed).toContain(name);
      expect(value(c.card!.headline.replace(name, '').split('(')[0]), typed).toBeCloseTo(panel.indices[name].close, 1);
      expect(c.card!.sub, typed).toContain(`of ${panel.sectorMembers[name].length} members rose`);
    }
  });

  it('reads the period typed after a sector, and 1y is not the Nifty 1 index or the Nifty 50', async () => {
    expect((await run('/sector Bank 1m')).card!.headline).toContain('Nifty Bank');
    expect(head(await run('/sector Bank 1m'))).toContain(`${back('Nifty Bank', 21) >= 0 ? '+' : '−'}${Math.abs(back('Nifty Bank', 21)).toFixed(2)}%`);
    expect((await run('/sector 1y')).card!.headline).not.toContain(NIFTY);
  });

  it('finds the sector of a company, and says so when it is in none', async () => {
    expect(head(await run('/sector SBIN'))).toMatch(/SBIN is counted in the Nifty PSU Bank/);
    expect((await run('/indexpe SBIN')).card!.headline).toBe('SBIN is a company, not an index');
  });

  it('opens the sector from its row, bar or tape on other cards', async () => {
    const sectors = new Set(Object.keys(panel.sectorMembers).map((n) => n.replace('Nifty ', '')));
    for (const cmd of ['/sectorboard', '/sectors', '/niftyrot', '/pulse']) {
      const c = await run(cmd);
      const named = c.card!.blocks.flatMap((b) => (b.type === 'table' ? b.rows.map((r) => ({ label: r.cells[0], action: r.action })) : b.type === 'bars' ? b.rows : b.type === 'tape' ? b.items : []));
      const mine = named.map((r) => ({ name: r.label.replace('Nifty ', ''), action: r.action?.replace('Nifty ', '') })).filter((r) => sectors.has(r.name));
      expect(mine.length, cmd).toBeGreaterThan(5);
      for (const r of mine) expect(r.action?.startsWith(`/sector ${r.name}`), `${cmd}: ${r.name} opens ${r.action}`).toBe(true);
    }
  });

  it('uses the longest period a card has when more was typed, and says which', async () => {
    const c = await run('/sectorlead 5y');
    expect(text(c)).toContain('so it shows 1y instead of 5y');
    expect(text(c)).not.toContain('covers 3 years');
    expect(text(await run('/sectors 5y'))).toContain('3 years, not 5');
  });

  it('keeps chart names short enough for a phone', () => {
    const cut = Object.keys(panel.indices).filter((n) => panel.indices[n].series && barName(n, 14).length > 16);
    expect(cut).toEqual([]);
  });
});

describe('rankings follow the name of the command', () => {
  it('/sectors and /sectorboard rank by the period typed', async () => {
    for (const id of ['sectors', 'sectorboard']) {
      expect(head(await run(`/${id} 1m`)), id).toContain(bare(best((n) => back(n, 21))));
      expect(head(await run(`/${id} 1y`)), id).toContain(bare(best(overYear)));
      expect(head(await run(`/${id}`)), id).toContain(bare(best((n) => panel.indices[n].chg)));
    }
  });

  it('/indexladder ranks by the period typed', async () => {
    const t = tables(await run('/indexladder 3m'))[0];
    const moves = column(t, '3M').map(value);
    expect(falls(moves)).toBe(true);
    const tracked = Object.keys(panel.indices).filter((n) => panel.indices[n].series);
    expect(t.rows.length).toBeLessThanOrEqual(tracked.length);
    const top = t.rows[0].action!.replace('/sector ', '');
    expect(moves[0]).toBeCloseTo(back(top, 63), 1);
    expect(back(best((n) => back(n, 63)), 63)).toBeLessThanOrEqual(moves[0] + 0.05);
    expect(falls(column(tables(await run('/indexladder 1y'))[0], '1Y').map(value))).toBe(true);
  });

  it('/indexval, /sectorvalue and /indexyield rank by NSE’s own P/E and yield', async () => {
    const costs = column(tables(await run('/indexval sector'))[0], 'P/E').map(value);
    expect(falls([...costs].reverse())).toBe(true);
    const sectors = tables(await run('/sectorvalue'))[0];
    expect(sectors.rows.length).toBe(SECTORS.length);
    expect(value(column(sectors, 'P/E')[0])).toBeCloseTo(Math.min(...SECTORS.map((n) => panel.indices[n].pe!)), 1);
    const yields = column(tables(await run('/indexyield'))[0], 'Dividend yield').map(value);
    expect(falls(yields)).toBe(true);
  });

  it('/indexpe gives the P/E of the index named', async () => {
    for (const name of [NIFTY, 'Nifty Bank']) expect((await run(`/indexpe ${name}`)).card!.headline).toBe(`${name} P/E ${panel.indices[name].pe!.toFixed(2)}`);
  });

  it('/indexrange places the close between the lowest and highest close of the year', async () => {
    const t = tables(await run('/indexrange'))[0];
    const name = t.rows[0].action!.replace('/indexrange ', '');
    const s = lineOf(name).slice(-253).map((p) => p.v);
    const place = ((s[s.length - 1] - Math.min(...s)) / (Math.max(...s) - Math.min(...s))) * 100;
    expect(Math.abs(value(t.rows[0].cells[t.rows[0].cells.length - 1]) - place)).toBeLessThan(2);
    expect(falls(t.rows.map((r) => value(r.cells[r.cells.length - 1])))).toBe(true);
  });

  it('/indexrisk puts the deepest fall first', async () => {
    const t = tables(await run('/indexrisk'))[0];
    const name = t.rows[0].action!.replace('/indexrisk ', '');
    let high = 0;
    const worst = Math.min(...lineOf(name).map((p) => (p.v / (high = Math.max(high, p.v)) - 1) * 100));
    expect(value(column(t, 'Deepest fall')[0])).toBeCloseTo(worst, 1);
    expect(falls([...column(t, 'Deepest fall').map(value)].reverse())).toBe(true);
  });

  it('puts a typed sector first and marks its row', async () => {
    const c = await run('/indexladder IT');
    expect(c.summary).toMatch(/^IT \(/);
    expect(tables(c)[0].rows.find((r) => r.action === '/sector Nifty IT')!.highlight).toBe(true);
  });
});

describe('breadth and rotation', () => {
  const traded = universe.list.filter((u) => u.ex !== 'BSE' && u.vol > 0);

  it('counts the whole of NSE, with each sector beside it', async () => {
    const c = await run('/sectorwidth');
    const [rose, fell] = [traded.filter((u) => u.chg > 0).length, traded.filter((u) => u.chg < 0).length].map((n) => n.toLocaleString('en-IN'));
    expect(c.card!.headline).toContain(`${rose} of ${traded.length.toLocaleString('en-IN')}`);
    expect(c.card!.headline).toContain(`${fell} fell`);
    const t = tables(c)[0];
    expect(t.rows.length).toBe(SECTORS.length);
    const day = (sym: string) => universe.list.find((u) => u.sym === sym)?.chg;
    const metal = panel.sectorMembers['Nifty Metal'];
    expect(column(t, 'Rose')[column(t, 'Sector').indexOf('Metal')].replace(/\u00a0/g, ' ')).toBe(`${metal.filter((s) => (day(s) ?? 0) > 0).length} of ${metal.length}`);
  });

  it('/niftyrot names each quarter by the signs of the two changes', async () => {
    const c = await run('/niftyrot');
    const map = vizzes(c).find((v) => v.viz === 'quadrant')!.data as { xMid: number; yMid: number; quads: string[] };
    // the chart's order is top left, top right, bottom left, bottom right; across is 3 months, up is a year
    expect([map.xMid, map.yMid, map.quads]).toEqual([0, 0, ['WEAKENING', 'LEADERS', 'LAGGING', 'IMPROVING']]);
    const t = tables(c).find((x) => x.headers.includes('Quarter'))!;
    expect(t.rows.length).toBe(SECTORS.length);
    for (const name of SECTORS) {
      const [q, y] = [back(name, 63), overYear(name)];
      const row = t.rows.find((r) => r.cells[0].replace(/\u00a0/g, ' ') === bare(name))!;
      expect(row.cells[t.headers.indexOf('Quarter')], name).toBe(q >= 0 ? (y >= 0 ? 'Leader' : 'Improving') : y >= 0 ? 'Weakening' : 'Lagging');
    }
  });

  it('/rrg gives its own four quarters in the usual places', async () => {
    const graph = vizzes(await run('/rrg')).find((v) => v.viz === 'rrg')!.data as { centre: number; points: { label: string; tail: unknown[] }[] };
    expect(graph.centre).toBe(100);
    expect(graph.points.length).toBe(SECTORS.length);
  });

  it('/sectormix shares add up to the whole', async () => {
    const t = tables(await run('/sectormix'))[0];
    expect(Math.abs(column(t, 'Share now').map(value).reduce((a, b) => a + b, 0) - 100)).toBeLessThan(1.5);
  });
});

describe('recorded charts', () => {
  it('carry their own day and never call it today', async () => {
    const c = await run('/indexpe Nifty 50');
    const old = vizzes(c).filter((v) => v.caption?.startsWith(RECORDED));
    expect(old.length).toBeGreaterThan(0);
    expect(c.card!.blocks.some((b) => b.type === 'section' && /recorded on \d+ \w+ \d{4}$/.test(b.title))).toBe(true);
    for (const v of old) expect(JSON.stringify([v.data, v.caption])).not.toMatch(/\bnow\b|\btoday\b/i);
  });

  it('are left out for an index that has none of its own', async () => {
    const c = await run('/indexpe Nifty Realty');
    expect(vizzes(c).filter((v) => v.caption?.startsWith(RECORDED))).toEqual([]);
    // Its own past, with the day it was recorded, or a plain word that there is none.
    expect(c.card!.sub).toMatch(/On \d+ \w+ \d{4}, the last day its past was recorded here, the P\/E was [\d.]+|not held here/);
  });
});

describe('IPOs', () => {
  const book = (symbol: string, name: string, more: Partial<IpoBook> = {}): IpoBook => ({ symbol, name, board: 'Mainboard', start: '2026-12-28', end: '2026-12-30', low: 95, high: 100, lot: 150, ...more });
  const listing = (symbol: string, name: string, board: IpoListing['board'], firstGain: number, gain: number): IpoListing => ({ symbol, name, board, listed: '2026-11-10', issue: 100, firstClose: 100 + firstGain, last: 100 + gain, firstGain, gain });
  const main = [-20, -5, 0, 4, 10, 15, 30, 60];
  const ipo: IpoFeed = {
    asOf: '2026-12-29',
    pricesAsOf: '2026-12-28',
    books: [
      book('ALPHAFOOD', 'Alpha Food Industry Limited', { demand: { qib: 2, nii: 3, retail: 4, total: 3 } }),
      book('TINYTECH', 'Tiny Technologies Limited', { board: 'SME', low: 77, high: 81, lot: 1600 }),
    ],
    listed: [...main.map((g, i) => listing(`MAIN${i}`, `Maker ${i} Works Limited`, 'Mainboard', g, g * 2)), listing('GREENCAB', 'Green Cables Limited', 'SME', -10, -40)],
    stats: { Mainboard: { count: 8, aboveIssue: 5, medianFirstDay: 7, medianNow: 14 }, SME: { count: 1, aboveIssue: 0, medianFirstDay: -10, medianNow: -40 } },
  };
  const then = Date.parse('2026-12-29T06:30:00Z');
  const pinned: RunContext = { ...ctx, feeds: { ...feeds, ipo, news: [] } };
  const card = (id: string, arg = '') => buildIpoCard(id, arg, pinned, then);

  it('works out the least one person can apply for', () => {
    // SEBI: two lots worth more than ₹2 lakh on the SME board, one lot on the main board
    expect(minApplication(ipo.books[1])).toMatchObject({ lots: 2, shares: 3200, cost: 259200, words: '2 lots = 3,200 shares (₹2,59,200)' });
    expect(minApplication(book('X', 'X', { board: 'SME', high: 100, lot: 1000 }))).toMatchObject({ lots: 3, cost: 300000 });
    expect(minApplication(ipo.books[0])).toMatchObject({ lots: 1, shares: 150, cost: 15000 });
    expect(minApplication(book('X', 'X', { lot: null }))).toBeNull();
  });

  it('finds an IPO by whole words or its code, never by a fragment', async () => {
    const named = (q: string) => JSON.stringify(findIpo(q, ipo));
    for (const q of ['alpha food', 'ALPHAFOOD', 'alpha food industry ipo']) expect(named(q), q).toContain('ALPHAFOOD');
    for (const q of ['alph', 'food in', 'food industry', 'ndustry', 'tech', 'cab', 'lic']) expect(named(q), q).not.toMatch(/ALPHAFOOD|TINYTECH|GREENCAB/);
    expect((await card('ipo', 'alpha food')).card!.headline).toContain('Alpha Food Industry');
  });

  it('says when a name is not an IPO here and shows what is open', async () => {
    const c = await card('ipo', 'dummyname');
    expect(c.card!.headline).toContain('No IPO named "dummyname"');
    expect(tables(c)[0].rows.map((r) => r.action)).toEqual(['/ipo ALPHAFOOD', '/ipo TINYTECH']);
  });

  it('says which words it did not use', async () => {
    for (const [id, arg, said] of [['ipo', 'food industry', 'food industry'], ['listings', '2 weeks', '2 weeks'], ['ipoyear', '2024', '2024']]) {
      const c = await card(id, arg);
      expect(text(c), `/${id} ${arg}`).toContain(`\\"${said}\\" was not used`);
      expect(c.card!.headline, `/${id} ${arg}`).not.toContain('No IPO named');
    }
  });

  it('gives the minimum application and the real spread of first days', async () => {
    expect(text(await card('ipo', 'tiny technologies'))).toContain('2 lots = 3,200 shares (₹2,59,200)');
    const t = tables(await card('ipo', 'alpha food')).find((x) => x.headers[0] === 'First day like')!;
    expect(column(t, 'Value').map(value)).toEqual([-20, -5, 7, 30, 60].map((g) => 150 * (100 + g)));
    expect(t.rows[2].highlight).toBe(true);
  });

  it('puts the grey-market notice first and shows no premium', async () => {
    for (const arg of ['', 'alpha food', 'MAIN3']) {
      const c = await card('gmp', arg);
      expect(head(c), arg).toMatch(/grey-market/i);
      expect(c.summary, arg).toMatch(/^Grey-market premium is not shown/);
      expect(text(c), arg).not.toMatch(/GMP (of|is|:) ?₹?\d/i);
    }
    expect(text(await card('ipo'))).not.toMatch(/\bGMP\b|grey.market/i);
  });

  it('ranks gains since listing and counts boards apart', async () => {
    const c = await card('ipogains');
    expect(c.card!.headline).toContain(`${main.filter((g) => g > 0).length} of 9 IPOs`);
    expect(tables(c)[0].rows[0].cells[0]).toContain('MAIN7');
    expect((await card('smeipo')).card!.sub).toContain('0 of 1 SME listings');
  });

  it('answers on a day with no issue in play, and when the list is missing', async () => {
    const none: RunContext = { ...pinned, feeds: { ...pinned.feeds, ipo: { ...ipo, books: [] } } };
    for (const id of IPO_COMMANDS) {
      const c = await buildIpoCard(id, '', none, then);
      expect(text(c), id).not.toMatch(/undefined|NaN|Infinity|0 of 0/);
      for (const t of tables(c)) expect(t.rows.length, `${id}: ${t.title}`).toBeGreaterThan(0);
    }
    const gone: RunContext = { ...pinned, feeds: { ...pinned.feeds, ipo: undefined } };
    for (const id of IPO_COMMANDS) expect((await buildIpoCard(id, '', gone, then)).card!.headline, id).toBe('The IPO list has not loaded');
  });

  it('counts only whole working days to the allotment and listing dates', async () => {
    const t = tables(await card('ipocal')).find((x) => x.headers.includes('Lists by'))!;
    // bidding ends Wednesday 30 Dec 2026: allotment a working day later, listing within three
    expect(column(t, 'Allotment by')[0].replace(/\u00a0/g, ' ')).toBe('31 Dec');
    expect(column(t, 'Lists by')[0].replace(/\u00a0/g, ' ')).toBe('4 Jan');
  });
});

describe('plain questions', () => {
  const first = (q: string) => planQuery(q, ontology)?.steps[0].command;
  it.each([
    ['which ipo is open now', '/ipo'],
    ['ipo gmp today', '/gmp'],
    ['sme ipo', '/smeipo'],
    ['ipo calendar', '/ipocal'],
    ['best ipo listings this year', '/ipogains'],
    ['sector rotation', '/rrg'],
    ['best sectors this month', '/sectorboard 1m'],
    ['which is the cheapest sector', '/sectorvalue'],
    ['nifty pe ratio', '/indexpe Nifty 50'],
    ['nifty 50 companies list', '/constituents Nifty 50'],
    ['how is the it sector doing', '/sector IT'],
  ])('%s => %s', (q, cmd) => expect(first(q)).toBe(cmd));
});
