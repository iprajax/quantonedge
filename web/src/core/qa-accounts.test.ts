import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CardBlock, CardPayload, CatalogData, LiveFeedsData, MarketPanelData, TableRow, UniverseData } from '../types';
import { clearDataFiles } from './dataFiles';
import { DEFAULT_PROFILE } from './personalization';
import { StockOntology } from './stockOntology';
import { parseUniverseData } from './universeLoader';
import { toWebCatalog } from './webCatalog';

const dataDir = path.resolve(__dirname, '../../public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) as T;
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const panel = read<MarketPanelData>('market_panel.json');
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
ontology.registerUniverse(universe);
const ctx: RunContext = { catalog, panel, feeds: read<LiveFeedsData>('live_feeds.json'), packIndex: read('pack_index.json'), ontology, universe, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
const run = async (cmd: string): Promise<CardPayload> => (await runTerminalCommand(cmd, ctx)).card;

/** Files served instead of the real ones, to see what a card does when more quarters arrive. */
let swapped: Record<string, unknown> = {};
beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const name = String(input).split('/data/')[1]?.split('?')[0] || '-';
    if (swapped[name]) return new Response(JSON.stringify(swapped[name]));
    return fs.existsSync(path.join(dataDir, name)) ? new Response(fs.readFileSync(path.join(dataDir, name), 'utf8')) : new Response('', { status: 404 });
  });
});
afterEach(() => { vi.restoreAllMocks(); if (Object.keys(swapped).length) { swapped = {}; clearDataFiles(); } });

const text = (c: CardPayload) => JSON.stringify([c.card, c.summary, c.error, c.fix]);
const blocks = (c: CardPayload): CardBlock[] => c.card?.blocks || [];
const vizOf = (c: CardPayload, viz: string, at = 0) => (blocks(c).filter((b) => b.type === 'viz' && b.viz === viz)[at] as Extract<CardBlock, { type: 'viz' }> | undefined)?.data as Record<string, any> | undefined;
const rows = (c: CardPayload, title?: RegExp): TableRow[] => (blocks(c).find((b) => b.type === 'table' && (!title || title.test(b.title || ''))) as Extract<CardBlock, { type: 'table' }> | undefined)?.rows || [];
const figure = (s: string) => Number(s.replace(/−/g, '-').replace(/ \(.*| Cr.*/, '').replace(/[^\d.-]/g, ''));

// ─── The same figures worked out again from the files, so the cards are not their own judge ───

interface Row { end: number; months: number; basis: number; kind: number; left: string | null; [line: string]: any }
interface Shard { fields: string[]; companies: Record<string, unknown[][]> }
const shards = fs.readdirSync(path.join(dataDir, 'company')).filter((f) => f !== 'index.json').map((f) => [f, read<Shard>(`company/${f}`)] as const);
const filed = new Map<string, Row[]>(shards.flatMap(([, { fields, companies }]) => Object.entries(companies).map(([sym, list]) => [sym, list.map((r) => Object.fromEntries(fields.map((f, i) => [f, r[i] ?? null])) as Row)] as const)));
const facts = read<{ fields: string[]; stocks: Record<string, any[]>; dates: Record<string, string> }>('stock_facts.json');
const fact = (sym: string, field: string) => facts.stocks[sym]?.[facts.fields.indexOf(field)] ?? null;
const paid = read<{ paid: Record<string, [string, string, number, number][]> }>('payouts.json').paid;
const months = read<{ dates: string[]; stocks: Record<string, (number | null)[]> }>('pe_months.json');
const closeOf = (sym: string) => universe.list.find((u) => u.sym === sym && u.ex !== 'BSE')!.close;
const worthOf = (sym: string) => (fact(sym, 'shares') * closeOf(sym)) / 1e7;
/** Net profit worked out from the lines of the results, not from the profit line itself. */
const profitFrom = (q: Row) => {
  const n = (k: string) => q[k] ?? 0;
  return n('revenue') + n('otherIncome') - n('materials') - n('employees') - n('finance') - n('depreciation') - n('otherExpenses') - n('provisions') + n('exceptional') - n('tax') + n('afterTax');
};
const whole = (q?: Row): q is Row => Boolean(q && q.profit != null && q.revenue != null);
const back = (end: number, by: number) => { const m = Math.floor(end / 100) * 12 + (end % 100) - 1 - by; return Math.floor(m / 12) * 100 + (m % 12) + 1; };
/** The newest result of a company and the comparable one `by` months earlier; 0 is the quarter or half-year before. */
const partner = (sym: string, by = 0) => {
  const own = filed.get(sym)!.filter(whole);
  const last = own[own.length - 1];
  return { last, older: own.find((q) => q.end === back(last.end, by || last.months) && q.months === last.months && q.basis === last.basis && q.kind === last.kind) };
};
const change = (now: number, then: number) => (now / then - 1) * 100;

const VARIED = ['SBIN', 'HDFCBANK', 'RELIANCE', 'TATASTEEL', 'TCS', 'ITC', 'IDEA', 'MONARCH', 'SUPREMEIND', 'SWIGGY', 'HINDZINC', 'ETERNAL', 'BOSCHLTD', 'PVP', 'LICI', 'GODIGIT', 'J&KBANK', 'MEHTAHITEC', 'MTARTECH', 'AMANTA'];
const RESULTS = ['flow', 'qoq', 'yoy', 'salesgrowth', 'margintrend', 'epstrend', 'profitbridge', 'costmix'];

describe('results by quarter', () => {
  it('has a whole card for every twelfth company, whatever it filed', async () => {
    const some = universe.list.filter((u) => u.ex !== 'BSE' && !u.fund).filter((_, i) => i % 12 === 0).map((u) => u.sym);
    const wrong: string[] = [];
    for (const sym of some) {
      for (const id of [...RESULTS, 'divhistory', 'divgrowth', 'peband', 'eyield', 'dcf', 'ddm']) {
        const card = await run(`/${id} ${sym}`);
        if (card.error || /\bNaN\b|undefined|Infinity|\[object|  |−0\.0%|\. \./.test(text(card)) || blocks(card).some((b) => b.type === 'table' && b.headers?.length && b.rows.some((r) => r.cells.length !== b.headers!.length))) wrong.push(`/${id} ${sym}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it('reads every kind of company without a hole in the card, and names the period, the basis and the day of filing', async () => {
    for (const sym of VARIED) {
      for (const id of RESULTS) {
        const card = await run(`/${id} ${sym}`);
        const said = text(card);
        expect(said, `${id} ${sym}`).not.toMatch(/\bNaN\b|undefined|Infinity|\[object|  /);
        expect(said, `${id} ${sym}`).toMatch(/(?:consolidated|standalone)\), filed with NSE on \d/);
        expect(card.sources, `${id} ${sym}`).toContain('Company results filed with NSE');
      }
    }
  });

  it('/qoq and /yoy give the profit and the change that the filed lines give', async () => {
    let compared = 0;
    for (const sym of VARIED) {
      for (const [id, by] of [['qoq', 0], ['yoy', 12]] as const) {
        const { last, older } = partner(sym, by);
        const card = await run(`/${id} ${sym}`);
        const row = rows(card).find((r) => r.highlight)!;
        const profit = row.cells.find((c, i) => i > 1 && /Cr/.test(c))!;
        expect(Math.abs(figure(profit) - last.profit), `${id} ${sym}`).toBeLessThanOrEqual(Math.max(0.6, Math.abs(last.profit) * 0.005));
        if (last.kind < 4 && last.pbt != null && last.otherExpenses != null) expect(Math.abs(profitFrom(last) - last.profit), `${sym} lines`).toBeLessThan(Math.max(1, Math.abs(last.revenue) * 0.01));
        if (!older) { expect(card.card!.headline, `${id} ${sym}`).toMatch(/is not held, so the change/); expect(vizOf(card, 'divbars'), sym).toBeUndefined(); continue; }
        compared++;
        expect(figure(row.cells[2]), `${id} ${sym} sales`).toBeCloseTo(change(last.revenue, older.revenue), 0);
        if (last.profit > 0 && older.profit > 0 && Math.abs(change(last.profit, older.profit)) < 300) expect(figure(row.cells[4]), `${id} ${sym} profit`).toBeCloseTo(change(last.profit, older.profit), 0);
        const moves = (vizOf(card, 'divbars')!.items as { value: number }[]).reduce((t, x) => t + x.value, 0);
        expect(Math.abs(moves - (last.profit - older.profit)), `${id} ${sym} moves`).toBeLessThan(Math.max(1, Math.abs(last.profit) * 0.01));
      }
    }
    expect(compared).toBeGreaterThan(12);
  });

  it('never sets a consolidated quarter beside a standalone one, or six months beside three', async () => {
    const mixed = [...filed].filter(([, list]) => { const own = list.filter(whole); const [a, b] = own.slice(-2); return b && a.end === back(b.end, 3) && a.months === 3 && b.months === 3 && a.basis !== b.basis; }).map(([sym]) => sym);
    expect(mixed.length).toBeGreaterThan(5);
    for (const sym of mixed.slice(0, 6)) expect((await run(`/qoq ${sym}`)).card!.headline, sym).toMatch(/is not held, so the change/);
    const half = [...filed].find(([, list]) => list.filter(whole).slice(-1)[0]?.months === 6)![0];
    const card = await run(`/qoq ${half}`);
    expect(card.card!.headline).toMatch(/ in H[12] FY\d\d/);
    expect(text(card)).toContain('April to September');
  });

  it('compares with a year earlier by itself once that quarter is in the file', async () => {
    const [file, shard] = shards.find(([, s]) => s.companies.SBIN)!;
    const at = (k: string) => shard.fields.indexOf(k);
    const year = [...shard.companies.SBIN[shard.companies.SBIN.length - 1]];
    year[at('end')] = (year[at('end')] as number) - 100;
    year[at('profit')] = (year[at('profit')] as number) / 2;
    swapped = { [`company/${file}`]: { ...shard, companies: { ...shard.companies, SBIN: [year, ...shard.companies.SBIN] } } };
    clearDataFiles();
    const card = await run('/yoy SBIN');
    expect(card.card!.headline).toMatch(/, (?:100(?:\.0)?% more than|twice)/);
    expect(vizOf(card, 'combo')!.items.length).toBe(3);
  });

  it('/flow, /profitbridge and /costmix add up', async () => {
    for (const sym of ['SBIN', 'RELIANCE', 'IDEA', 'LICI', 'TATASTEEL', 'MONARCH']) {
      const { last } = partner(sym);
      const flow = vizOf(await run(`/flow ${sym}`), 'sankey')!;
      const side = (to: boolean) => (flow.links as { from: string; to: string; value: number }[]).filter((l) => (to ? l.to : l.from) === 'all').reduce((t, l) => t + l.value, 0);
      expect(side(true) / side(false), `flow ${sym}`).toBeCloseTo(1, 3);
      const steps = vizOf(await run(`/profitbridge ${sym}`), 'bridge')!.steps as { value: number; total?: boolean }[];
      const sum = steps.slice(1, -1).reduce((t, s) => t + s.value, steps[0].value);
      expect(Math.abs(sum - last.profit), `bridge ${sym}`).toBeLessThan(Math.max(1, last.revenue * 0.002));
      expect(steps[steps.length - 1].value).toBe(last.profit);
    }
    for (const sym of ['TCS', 'ITC', 'HDFCBANK']) {
      const { last } = partner(sym);
      const split = vizOf(await run(`/costmix ${sym}`), 'combo')!.items.slice(-1)[0];
      const total = (split.bars as number[]).reduce((a, b) => a + b, 0);
      expect(total, `costmix ${sym}`).toBeCloseTo(100 + ((Math.max(0, last.exceptional ?? 0) + Math.max(0, last.afterTax ?? 0)) / (last.revenue + (last.otherIncome ?? 0))) * 100, 0);
    }
  });

  it('calls a bank’s income interest earned, and never gives it a sales margin', async () => {
    for (const id of RESULTS) {
      const said = text(await run(`/${id} SBIN`));
      expect(said, id).not.toMatch(/\bSales (?:₹|fell|rose)|operating margin/i);
    }
    const { last } = partner('SBIN');
    expect(text(await run('/salesgrowth SBIN'))).toContain(`₹${Math.round(last.revenue - last.finance).toLocaleString('en-IN')} Cr`);
    expect(text(await run('/earnvs RELIANCE SBIN'))).toContain('do not mean the same thing');
  });

  it('says it has no results where there are none, and shows none of another company', async () => {
    for (const sym of ['MCX', 'ABBOTINDIA']) {
      expect(filed.has(sym), sym).toBe(false);
      for (const id of RESULTS) {
        const card = await run(`/${id} ${sym}`);
        expect(card.card!.headline, `${id} ${sym}`).toBe(`No results of ${sym} are on the website`);
        expect(blocks(card).some((b) => b.type === 'viz' || b.type === 'table'), `${id} ${sym}`).toBe(false);
      }
    }
    expect((await run('/earnvs MCX SBIN')).card!.headline).toMatch(/MCX/);
  });
});

describe('market value and P/E', () => {
  it('is shares × last close, with the right place among all companies', async () => {
    const all = universe.list.filter((u) => u.ex !== 'BSE' && u.close > 0 && fact(u.sym, 'shares') && !u.fund);
    for (const sym of ['SBIN', 'RELIANCE', 'BOSCHLTD', 'MEHTAHITEC']) {
      const card = await run(`/snapshot ${sym}`);
      const items = blocks(card).flatMap((b) => (b.type === 'kpis' || b.type === 'stats' ? b.items : [])) as { label: string; value: string; sub?: string }[];
      const worth = items.find((i) => i.label === 'Market value')!;
      expect(figure(worth.value) / worthOf(sym), sym).toBeCloseTo(1, 2);
      const place = all.filter((u) => worthOf(u.sym) > worthOf(sym)).length + 1;
      expect(Math.abs(Number(/number ([\d,]+) of/.exec(worth.sub!)![1].replace(/,/g, '')) - place), sym).toBeLessThanOrEqual(sym === 'MEHTAHITEC' ? 12 : 0);
      expect(items.find((i) => i.label.startsWith('P/E by NSE'))!.value, sym).toBe(fact(sym, 'pe') ? fact(sym, 'pe').toFixed(2).replace(/\B(?=(\d{3})+\.)/, ',') : 'None');
    }
  });

  it('/peband and /eyield use NSE’s P/E, and leave the months between the two sets of lists empty', async () => {
    for (const sym of ['SBIN', 'TATASTEEL', 'ITC', 'MONARCH']) {
      const pe = fact(sym, 'pe') as number;
      const card = await run(`/peband ${sym}`);
      expect(card.card!.headline, sym).toMatch(new RegExp(`has a P/E of ${pe.toFixed(2).replace('.', '\\.')},? `));
      expect((await run(`/eyield ${sym}`)).card!.headline, sym).toContain(`${(100 / pe).toFixed(2)}%`);
      const chart = vizOf(card, 'combo')!;
      const at = (label: string) => chart.items.find((g: { label: string }) => g.label === label);
      expect(chart.items.length, sym).toBe(36);
      for (const label of ['Apr 2025', 'Dec 2025', 'Dec 2026']) expect(at(label).bars[0], `${sym} ${label}`).toBeNull();
      expect(at('Mar 2025').bars[0], sym).toBe(months.stocks[sym][months.dates.indexOf('2025-03-21')]);
      expect(chart.lines, sym).not.toContain(sym);
      expect(text(card), sym).toContain('so those months are empty');
    }
  });

  it('sets the P/E by the last four quarters beside it only where four in a row are held', async () => {
    const four = (sym: string) => {
      const own = filed.get(sym)!.filter((q) => whole(q) && q.months === 3);
      const last = own[own.length - 1];
      const run4 = [0, 3, 6, 9].map((by) => own.find((q) => q.end === back(last.end, by) && q.basis === last.basis));
      return run4.every(Boolean) ? run4.reduce((t, q) => t + (q!.ownersProfit ?? q!.profit), 0) : null;
    };
    const sum = four('MONARCH')!;
    expect(rows(await run('/peband MONARCH')).find((r) => /last four quarters/.test(r.cells[0]))!.cells[1]).toBe((worthOf('MONARCH') / sum).toFixed(2));
    for (const sym of ['SBIN', 'TCS', 'TATASTEEL']) {
      expect(four(sym), sym).toBeNull();
      expect(rows(await run(`/peband ${sym}`)).some((r) => /last four quarters/.test(r.cells[0])), sym).toBe(false);
    }
  });

  it('starts /dcf from a year of earnings, and a typed figure wins and is named as typed', async () => {
    const eps = closeOf('SBIN') / fact('SBIN', 'pe');
    expect((await run('/dcf SBIN')).card!.sub).toContain(`₹${eps.toFixed(2)}`);
    const typed = await run('/dcf SBIN 10 12 eps 50');
    expect(typed.card!.sub).toContain('₹50');
    expect(text(typed)).toMatch(/you typed/i);
    expect(text(typed)).not.toContain(`₹${eps.toFixed(2)}`);
    expect(text(await run('/peband SBIN 80'))).toMatch(/you typed/i);
  });

  it('has no P/E for a company NSE gives none, and says so', async () => {
    expect(fact('MCX', 'pe')).toBeNull();
    for (const id of ['peband', 'eyield']) expect((await run(`/${id} MCX`)).card!.headline, id).toMatch(/^MCX has no P\/E on NSE’s list/);
  });
});

describe('dividends', () => {
  const asOf = panel.asOf;
  const from = `${Number(asOf.slice(0, 4)) - 1}${asOf.slice(4)}`;
  const fy = (day: string) => Number(day.slice(2, 4)) + (day.slice(5, 7) > '03' ? 1 : 0);
  const sum = (list: [string, string, number, number][]) => list.reduce((t, p) => t + p[3], 0);

  it('/divhistory adds the last twelve months per share of today, against the close', async () => {
    for (const sym of ['SBIN', 'ITC', 'TCS', 'COFORGE', 'NESTLEIND', 'HINDZINC', 'VEDL']) {
      const total = sum(paid[sym].filter(([day]) => day > from && day <= asOf));
      const card = await run(`/divhistory ${sym}`);
      const [, rupee, share] = /paid ₹([\d,.]+) a share in the last 12 months, ([\d.]+)% of its price/.exec(card.card!.headline)!;
      expect(figure(rupee), sym).toBeCloseTo(total, 1);
      expect(Number(share), sym).toBeCloseTo((total / closeOf(sym)) * 100, 1);
      expect(rows(card, /^Every dividend/).length, sym).toBe(paid[sym].length);
    }
  });

  it('shows what was paid at the time beside an amount from before a split, and only then', async () => {
    const split = rows(await run('/divhistory COFORGE'), /^Every dividend/);
    const before = split.find((r) => r.cells[0] === '9 May 2025')!;
    expect(before.cells.slice(2)).toEqual(['₹3.80', '₹19.00']);
    expect(rows(await run('/divhistory SBIN'), /^Every dividend/)[0].cells.length).toBe(3);
  });

  it('/divgrowth compares whole years only, and never measures from the first year held', async () => {
    for (const sym of ['SBIN', 'ITC', 'COFORGE']) {
      const year = (n: number) => sum(paid[sym].filter(([day, kind]) => fy(day) === n && kind !== 'special'));
      const table = rows(await run(`/divgrowth ${sym}`), /^By financial year/);
      const cell = (n: number) => table.find((r) => r.cells[0] === `FY${n}`)!.cells;
      expect(figure(cell(26)[1]), sym).toBeCloseTo(year(26), 1);
      expect(figure(cell(26)[cell(26).length - 1]), sym).toBeCloseTo(change(year(26), year(25)), 0);
      expect(cell(25)[cell(25).length - 1], sym).toBe('—');
      expect(cell(27)[cell(27).length - 1], sym).toBe('so far');
      expect(cell(24)[cell(24).length - 1], sym).toBe('from 12 Dec 2023');
    }
  });

  it('/ddm starts from the dividends of twelve months', async () => {
    const total = sum(paid.SBIN.filter(([day]) => day > from && day <= asOf));
    const wanted = (total * 1.06) / closeOf('SBIN') * 100 + 6;
    expect((await run('/ddm SBIN 6%')).card!.headline).toContain(`${wanted.toFixed(1)}% a year`);
  });

  it('/divyield sets a stock among the indices, and ranks the stocks of an index', async () => {
    const own = (sum(paid.SBIN.filter(([day]) => day > from && day <= asOf)) / closeOf('SBIN')) * 100;
    const bars = vizOf(await run('/divyield SBIN'), 'netbars')!.items as { label: string; value: number }[];
    expect(bars.find((b) => b.label.includes('SBIN'))!.value).toBeCloseTo(own, 1);
    const list = rows(await run('/divyield NIFTY 50'));
    expect(list.length).toBeGreaterThan(5);
    const yields = list.map((r) => figure(r.cells.find((c) => c.endsWith('%'))!));
    expect(yields).toEqual([...yields].sort((a, b) => b - a));
  });
});

describe('the business on other cards', () => {
  it('/find picks stocks by P/E, market value and dividend yield', async () => {
    const wanted = (sym: string) => fact(sym, 'pe') > 0 && fact(sym, 'pe') < 15;
    const card = await run('/find p/e below 15');
    const list = blocks(card).find((b) => b.type === 'movers') as Extract<CardBlock, { type: 'movers' }>;
    expect(list.rows.length).toBeGreaterThan(5);
    for (const r of list.rows) expect(wanted(r.symbol), r.symbol).toBe(true);
    const [, met, of] = /^(\d+) of ([\d,]+) stocks/.exec(card.card!.headline)!;
    expect(Number(met) / Number(of)).toBeGreaterThan(0.05);
    const large = blocks(await run('/find market value above 5 lakh crore')).find((b) => b.type === 'movers') as Extract<CardBlock, { type: 'movers' }>;
    for (const r of large.rows) expect(worthOf(r.symbol), r.symbol).toBeGreaterThan(5e5);
  });

  it('/peers ranks by market value, and /deepcompare and /compare show size beside price', async () => {
    const list = rows(await run('/peers SBIN'), /^By market value/);
    const worth = list.map((r) => figure(r.cells[1]));
    expect(worth).toEqual([...worth].sort((a, b) => b - a));
    expect(list.find((r) => r.highlight)!.cells[0]).toContain('SBIN');
    for (const cmd of ['/deepcompare SBIN PNB', '/compare SBIN PNB 1y']) {
      const table = rows(await run(cmd), /^Size, price and results/);
      expect(figure(table.find((r) => r.cells[0] === 'Market value')!.cells[1]) / worthOf('SBIN'), cmd).toBeCloseTo(1, 2);
    }
  });

  it('/storyline marks the days results were filed', async () => {
    expect(text(await run('/storyline SBIN'))).toMatch(/results were filed/);
  });

  it('never says that results, a P/E or dividends are missing for a company that has them', async () => {
    for (const id of ['profile', 'snapshot', 'mindmap', 'scorecard', 'fscore', 'corpdna', 'storyline', 'peers', 'shareholding', 'holdvs', 'insider', 'concall']) {
      const said = text(await run(`/${id} ${id === 'holdvs' ? 'SBIN TCS' : 'SBIN'}`));
      expect(said, id).not.toMatch(/(?:accounts|results|profits?|P\/E|market value|dividends?)[^.]{0,40}(?:not on (?:the|this) website|does not (?:hold|have))/i);
    }
  });
});

