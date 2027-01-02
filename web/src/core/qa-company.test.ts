import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TickerWheel } from '../components/TickerWheel';
import { viewFromProvenance } from '../state/provenanceState';
import { buildContextPills, pillLabel } from '../term/contextPills';
import { quoteOf } from '../term/kit';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CardBlock, CardPayload, CatalogData, LiveFeedsData, MarketPanelData, TableRow, UniverseData } from '../types';
import { DEFAULT_PROFILE } from './personalization';
import { StockOntology } from './stockOntology';
import { coreSymbols, parseUniverseData } from './universeLoader';
import { toWebCatalog } from './webCatalog';

const webDir = path.resolve(__dirname, '../..');
const dataDir = path.join(webDir, 'public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const feeds = read<LiveFeedsData>('live_feeds.json');
const packIndex = read<Record<string, string[]>>('pack_index.json');
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const panel = read<MarketPanelData>('market_panel.json');

/** A context of its own: opening a stock adds its history to the panel. Feeds can be swapped for a small fixture. */
function context(over: Partial<LiveFeedsData> = {}): RunContext {
  const own = read<MarketPanelData>('market_panel.json');
  const ontology = new StockOntology();
  ontology.seed(catalog.ontology, own.names, []);
  ontology.registerUniverse(universe);
  return { catalog, panel: own, feeds: { ...feeds, ...over }, packIndex, ontology, universe, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
}
const ctx = context();
const run = async (cmd: string, c: RunContext = ctx): Promise<CardPayload> => (await runTerminalCommand(cmd, c)).card;
const text = (c: CardPayload) => JSON.stringify([c.card, c.summary, c.error, c.fix]);
const blocks = (c: CardPayload): CardBlock[] => c.card?.blocks || [];
const vizOf = (c: CardPayload, viz: string) => (blocks(c).find((b) => b.type === 'viz' && b.viz === viz) as Extract<CardBlock, { type: 'viz' }> | undefined)?.data as Record<string, any> | undefined;
const rowsOf = (c: CardPayload, at = 0): TableRow[] => (blocks(c).filter((b) => b.type === 'table')[at] as Extract<CardBlock, { type: 'table' }>).rows;
const figure = (s: string) => Number(s.replace(/−/g, '-').replace(/[^\d.-]/g, ''));

// ─── The same figures worked out again from the data file, so the cards are not their own judge ───

type Point = [string, number];
const dated = (dates: string[], values: (number | null)[]): Point[] => dates.flatMap((d, i) => (values[i] ? [[d, values[i]] as Point] : []));
const stock = (sym: string) => dated(panel.dates, panel.stocks[sym].close);
const index = (name: string) => dated(panel.dates, panel.indices[name].series!);
const end = (s: Point[]) => s[s.length - 1];
const lastYear = (s: Point[]) => {
  const last = end(s)[0];
  const from = `${Number(last.slice(0, 4)) - 1}${last.slice(4)}`;
  return s.slice(s.filter(([d]) => d <= from).length - 1);
};
const change = (s: Point[]) => (end(s)[1] / s[0][1] - 1) * 100;
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const shared = (a: Point[], b: Point[]) => { const on = new Map(b); return a.flatMap(([d, v]) => (on.has(d) ? [{ d, a: v, b: on.get(d)! }] : [])); };
function beta(a: Point[], b: Point[]): number {
  const both = shared(a, b);
  const moves = both.slice(1).map((p, i) => ({ y: p.a / both[i].a - 1, x: p.b / both[i].b - 1 })).slice(-252);
  const [mx, my] = [avg(moves.map((m) => m.x)), avg(moves.map((m) => m.y))];
  return avg(moves.map((m) => (m.x - mx) * (m.y - my))) / avg(moves.map((m) => (m.x - mx) ** 2));
}

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = path.join(dataDir, String(input).split('/data/')[1]?.split('?')[0] || '-');
    return fs.existsSync(file) ? new Response(fs.readFileSync(file, 'utf8')) : new Response('', { status: 404 });
  });
});
afterEach(() => vi.restoreAllMocks());

const FACTS = ['profile', 'snapshot', 'memberships', 'mindmap', 'scorecard', 'fscore', 'corpdna', 'storyline', 'vintage', 'peers', 'peersmap', 'why', 'dcf', 'wacc', 'ddm', 'peband', 'eyield'];
const FILINGS = ['announcements', 'filings', 'companyacts', 'actlanes', 'actcal', 'whatdoes'];
const ACCOUNTS = ['flow', 'qoq', 'yoy', 'salesgrowth', 'margintrend', 'epstrend', 'profitbridge', 'costmix', 'shareholding', 'holdtrend', 'holdmix', 'fiishift', 'promotershift', 'publicfloat', 'divhistory', 'divgrowth', 'concall', 'insider', 'insiderlanes'];
const PAIRS = ['compare', 'deepcompare', 'pairs', 'earnvs', 'holdvs'];
/** A stock that trades on the BSE only, so no history is held for it. */
const bseOnly = universe.list.find((u) => u.ex === 'BSE' && u.close > 0 && /^[A-Z]{4,}$/.test(u.sym))!.sym;

describe('every company command answers for what was typed', () => {
  it('gives each command its own answer about the stock asked, and never a generic card', async () => {
    const seen = new Map<string, string>();
    for (const id of [...FACTS, ...FILINGS, ...ACCOUNTS, ...PAIRS]) {
      const card = await run(`/${id} ${PAIRS.includes(id) ? 'SBIN TATASTEEL' : 'SBIN'}`);
      expect(card.card, id).toBeTruthy();
      expect(card.general, id).toBeUndefined();
      expect(text(card), id).toMatch(/SBIN|State Bank of India/);
      expect(text(card), id).not.toMatch(/\bNaN\b|undefined|Infinity|\[object/);
      if (FACTS.includes(id)) {
        expect(seen.get(card.summary!), id).toBeUndefined();
        seen.set(card.summary!, id);
      }
    }
  });

  it('asks for a name when none is typed, and names a word it does not know', async () => {
    for (const id of [...FACTS, ...FILINGS, ...ACCOUNTS, ...PAIRS]) {
      const empty = await run(`/${id}`);
      expect(empty.error, id).toMatch(/Name|needs/);
      expect(text(empty), id).not.toMatch(/INFY|Infosys/i);
      expect((await run(`/${id} zzzqq`)).error, id).toContain('zzzqq');
    }
  });

  it('says plainly that an index is not a company, and a fund is not either', async () => {
    for (const id of [...FILINGS, ...ACCOUNTS, 'profile', 'snapshot', 'dcf', 'fscore', 'why']) expect(text(await run(`/${id} NIFTY`)), id).toContain('is an index');
    for (const id of [...ACCOUNTS, 'dcf', 'fscore', 'wacc', 'ddm', 'peband', 'eyield', 'corpdna', 'peersmap']) {
      for (const fund of ['GOLDBEES', 'NIFTYBEES']) expect((await run(`/${id} ${fund}`)).card?.headline, id).toBe(`${fund} is a fund, not a company`);
    }
  });

  it('says so, with the last price, when a stock has no history', async () => {
    const q = quoteOf(bseOnly, ctx)!;
    for (const id of ['mindmap', 'scorecard', 'fscore', 'wacc', 'snapshot', 'storyline', 'peersmap', 'vintage', 'corpdna', 'compare', 'deepcompare', 'pairs']) {
      const card = await run(`/${id} ${bseOnly}${['compare', 'deepcompare', 'pairs'].includes(id) ? ' SBIN' : ''}`);
      expect(card.card?.headline, id).toBe(`${/^(.*) cannot be worked out/.exec(card.card!.headline!)?.[1]} cannot be worked out for ${bseOnly}`);
      expect(card.card?.sub, id).toContain(`₹${q.close.toLocaleString('en-IN', { maximumFractionDigits: 2 }).slice(0, 4)}`);
      expect(blocks(card).some((b) => b.type === 'viz'), id).toBe(false);
    }
  });
});

describe('two stocks or more', () => {
  // The leading stock with the shortest usable history, so the two lists of closes differ in length.
  const young = coreSymbols(panel).filter((s) => shared(stock(s), stock('SBIN')).length >= 60).sort((a, b) => stock(a).length - stock(b).length)[0];

  it('/pairs divides closes of the same day, whichever stock comes first', async () => {
    expect(stock(young).length).toBeLessThan(panel.dates.length);
    for (const [a, b] of [['SBIN', young], [young, 'SBIN'], ['IDEA', 'MRF']]) {
      const ratios = shared(stock(a), stock(b)).map((p) => p.a / p.b).slice(-60);
      const usual = avg(ratios);
      const z = (ratios[ratios.length - 1] - usual) / Math.sqrt(avg(ratios.map((r) => (r - usual) ** 2)));
      const rows = rowsOf(await run(`/pairs ${a} ${b}`));
      const value = (label: string) => figure(rows.find((r) => r.cells[0] === label)!.cells[1]);
      expect(value('Ratio now') / ratios[ratios.length - 1], `${a}/${b}`).toBeCloseTo(1, 2);
      expect(value('Usual ratio') / usual, `${a}/${b}`).toBeCloseTo(1, 2);
      expect(value('Z-score'), `${a}/${b}`).toBeCloseTo(z, 1);
      expect(value('Ratio now')).toBeGreaterThan(0);
    }
  });

  it('/compare uses every stock typed, over the period typed, from one shared day', async () => {
    const card = await run('/compare SBIN HDFCBANK ICICIBANK 1y');
    const rows = rowsOf(card);
    expect(rows.map((r) => r.cells[0]).sort()).toEqual(['HDFCBANK', 'ICICIBANK', 'SBIN']);
    for (const r of rows) expect(figure(r.cells[1]), r.cells[0]).toBeCloseTo(change(lastYear(stock(r.cells[0]))), 0);
    expect(text(await run('/compare SBIN HDFCBANK 6mo'))).not.toBe(text(await run('/compare SBIN HDFCBANK')));
    expect(text(await run('/compare SBIN HDFCBANK ICICIBANK AXISBANK KOTAKBANK'))).toMatch(/KOTAKBANK[^"]*(?:left out|not used)|(?:left out|not used)[^"]*KOTAKBANK/i);
    expect(text(await run('/compare SBIN HDFCBANK zzzqq'))).toContain('zzzqq');
    expect(text(await run('/compare SBIN HDFCBANK 10y'))).toContain('You asked for 10 years');
  });

  it('asks for a second stock instead of adding one', async () => {
    for (const id of ['compare', 'deepcompare', 'pairs']) for (const arg of ['SBIN', 'SBIN SBIN']) expect((await run(`/${id} ${arg}`)).error, `/${id} ${arg}`).toContain('needs a second');
  });

  it('/deepcompare marks as many better figures as its headline counts', async () => {
    const card = await run('/deepcompare RELIANCE HDFCBANK');
    const ticks = (col: number) => rowsOf(card).filter((r) => r.cells[col].endsWith('✓')).length;
    const [, count, of] = /on (\d+) of (\d+) measures/.exec(card.card!.headline!)!;
    expect(Math.max(ticks(1), ticks(2))).toBe(Number(count));
    expect(ticks(1) + ticks(2)).toBeLessThanOrEqual(Number(of));
  });
});

describe('peers', () => {
  it('lists every member of the sector, and always the stock itself', async () => {
    for (const [cmd, name] of [['/peers IT', 'Nifty IT'], ['/peers bank', 'Nifty Bank']]) {
      const shown = rowsOf(await run(cmd)).map((r) => r.cells[0]);
      expect(shown.sort(), cmd).toEqual(panel.sectorMembers![name].filter((s) => ctx.panel.stocks[s]).sort());
    }
    for (const sym of ['SBIN', 'RELIANCE']) {
      expect(rowsOf(await run(`/peers ${sym}`)).find((r) => r.highlight)?.cells[0]).toBe(sym);
      expect(rowsOf(await run(`/peersmap ${sym}`)).some((r) => r.cells[0] === sym)).toBe(true);
    }
  });

  it('loads the members that are not among the leading stocks, whichever card is opened first', async () => {
    const psu = panel.sectorMembers!['Nifty PSU Bank'];
    const outside = psu.filter((s) => !panel.stocks[s]);
    const c = context();
    const names = rowsOf(await run('/vintage SBIN', c)).map((r) => r.cells[0]);
    expect(names.sort()).toEqual(psu.filter((s) => c.panel.stocks[s]).sort());
    expect(names).toEqual(expect.arrayContaining(outside));
  });

  it('/memberships names every list the stock is in', async () => {
    const lists = [...Object.entries(panel.indexMembers || {}), ...Object.entries(panel.sectorMembers!).filter(([n]) => n.startsWith('Nifty '))].filter(([, m]) => m.includes('SBIN')).map(([n]) => n);
    const card = await run('/memberships SBIN');
    expect(rowsOf(card).map((r) => r.cells[0]).sort()).toEqual([...new Set(lists)].sort());
    for (const r of rowsOf(card)) expect(figure(r.cells[3]), r.cells[0]).toBeCloseTo(change(lastYear(index(r.cells[0]))), 0);
  });
});

describe('the nine checks', () => {
  const delivery = (sym: string, pct: number): RunContext => {
    const c = context({ delivery: feeds.delivery.filter((d) => d.symbol !== sym) });
    const row = { ...universe.bySymbol.get(sym)!, delivPct: pct };
    return { ...c, universe: { ...universe, bySymbol: new Map(universe.bySymbol).set(sym, row) } };
  };

  it('leaves a missing delivery figure out of the count, and judges a real one', async () => {
    const score = async (pct: number) => {
      const card = await run('/fscore SBIN', delivery('SBIN', pct));
      const [, passed, of] = /passes (\d) of (\d) checks/.exec(card.card!.headline!)!;
      return { passed: Number(passed), of: Number(of), result: rowsOf(card).find((r) => /delivery/.test(r.cells[0]))!.cells[2] };
    };
    const [none, low, high] = [await score(0), await score(5.8), await score(70)];
    expect([none.result, low.result, high.result]).toEqual(['Not judged', 'Miss', 'Pass']);
    expect(low).toMatchObject({ passed: none.passed, of: none.of + 1 });
    expect(high.passed).toBe(none.passed + 1);
    expect(text(await run('/scorecard SBIN', delivery('SBIN', 0)))).not.toMatch(/"Taken to delivery","[\d.]+%"/);
  });

  it('agrees with the closes, and is never called an F-score', async () => {
    const s = stock('SBIN');
    const closes = s.map(([, v]) => v);
    const row = (re: RegExp, card: CardPayload) => rowsOf(card).find((r) => re.test(r.cells[0]))!.cells;
    const card = await run('/fscore SBIN');
    expect(figure(row(/^1-year return/, card)[1])).toBeCloseTo(change(lastYear(s)), 0);
    expect(row(/its 200-day average/, card)[2]).toBe(end(s)[1] >= avg(closes.slice(-200)) ? 'Pass' : 'Miss');
    expect(row(/its 50-day average/, card)[2]).toBe(end(s)[1] >= avg(closes.slice(-50)) ? 'Pass' : 'Miss');
    expect(text(card)).toContain('This is not Piotroski');
    expect(card.card!.kicker).not.toMatch(/f-?score|quality/i);
    expect(catalog.commands.find((c) => c.id === 'fscore')!.help).not.toMatch(/fundamental|profit|valuation|quality/i);
    expect(fs.readFileSync(path.join(webDir, 'src/components/LandingPage.tsx'), 'utf8')).not.toMatch(/piotroski|quality scorecard/i);
  });

  it('is not offered for a fund, and nor is a valuation', () => {
    const wheel = (fund: boolean) =>
      renderToStaticMarkup(createElement(TickerWheel, { entity: { id: 'X', type: 'STOCK', name: 'X', shortName: 'X', symbol: 'X', aliases: [] } as never, watched: false, canAnalyse: true, fund, onRun: () => {}, onToggleWatch: () => {}, onClose: () => {} }));
    expect(wheel(false)).toMatch(/9 checks/);
    expect(wheel(true)).not.toMatch(/9 checks|Worth/);
    const entities = [{ id: 'NIFTYBEES', type: 'STOCK', name: 'Nifty fund', shortName: 'Nifty fund', symbol: 'NIFTYBEES', aliases: [] }] as never;
    const pills = buildContextPills({ cardPills: [], trending: [], entities, context: { resumePills: () => [], active: undefined } as never, ontology: ctx.ontology, isFund: () => true, hasHistory: () => true } as never);
    expect(pills.join(' ')).not.toMatch(/\/(dcf|fscore)/);
  });
});

describe('what a share is worth', () => {
  /** Ten years of earnings growing at g, easing to 5% by year ten and staying there, each cut by r. */
  const worth = (g: number, r: number) => {
    let earned = 1;
    let sum = 0;
    for (let y = 1; y <= 10; y++) {
      earned *= 1 + (y <= 5 ? g : g + ((0.05 - g) * (y - 5)) / 5);
      sum += earned / (1 + r) ** y;
    }
    return sum + (earned * 1.05) / (r - 0.05) / (1 + r) ** 10;
  };

  it('uses the growth, return and earnings typed, 0% and a fall included', async () => {
    for (const [g, r] of [[10, 12], [0, 11], [-5, 11], [12, 30]]) {
      const card = await run(`/dcf SBIN ${g} ${r} eps 50`);
      const rows = rowsOf(card).map((x) => ({ growth: figure(x.cells[0]), worth: figure(x.cells[1]) }));
      expect(rows.map((x) => x.growth)).toEqual([g - 4, g, g + 4]);
      expect(rows[1].worth / (50 * worth(g / 100, r / 100)), `${g} ${r}`).toBeCloseTo(1, 3);
      expect(rows[0].worth).toBeLessThan(rows[1].worth);
      expect(rows[1].worth).toBeLessThan(rows[2].worth);
      expect(text(card)).not.toMatch(/Assumed/);
    }
  });

  it('labels what it assumed, says when a figure is out of reach, and never invents the earnings', async () => {
    const bare = await run('/dcf SBIN');
    expect(text(bare)).toMatch(/Assumed, not known: 12% growth and 11.5% a year wanted/);
    expect(text(bare)).toContain('Company accounts are not on the website');
    expect(text(await run('/dcf SBIN 12 60 eps 50'))).toMatch(/60% is outside/);
    for (const id of ['peband', 'eyield', 'ddm']) expect((await run(`/${id} SBIN`)).card!.headline, id).toMatch(/not on the website/);
  });

  it('/peband and /wacc agree with the data file', async () => {
    const last = end(stock('SBIN'))[1];
    expect((await run('/peband SBIN 80')).card!.headline).toContain(`P/E of ${(last / 80).toFixed(1)}`);
    const b = beta(stock('SBIN'), index('Nifty 50'));
    const card = await run('/wacc SBIN');
    expect(card.card!.headline).toContain(`${(6.5 + b * 5.5).toFixed(1)}% a year, with a beta of ${b.toFixed(2)}`);
    expect(text(card)).toContain('Assumed');
  });
});

describe('/why and the deals of the day', () => {
  it('splits the move into parts that add up to it', async () => {
    for (const sym of ['SBIN', 'RELIANCE', 'TCS']) {
      const day = end(stock(sym))[0];
      const at = (s: Point[]) => { const i = s.findIndex(([d]) => d === day); return (s[i][1] / s[i - 1][1] - 1) * 100; };
      const move = at(stock(sym));
      const bars = vizOf(await run(`/why ${sym}`), 'netbars')?.items as { label: string; value: number }[] | undefined;
      if (Math.abs(move) < 0.05) { expect(bars, sym).toBeUndefined(); continue; }
      const part = (label: string) => bars!.find((b) => b.label === label)!.value;
      expect(part('All of it'), sym).toBeCloseTo(move, 1);
      expect(part('Market'), sym).toBeCloseTo(at(index('Nifty 50')) * beta(stock(sym), index('Nifty 50')), 1);
      expect(part('Market') + part('Sector') + part('Its own'), sym).toBeCloseTo(move, 1);
    }
  });

  it('puts the large deals in a stock on its cards, and only its own', async () => {
    const deal = (symbol: string, client: string, buy: boolean, valueCr: number) => ({ date: '01-JAN-2027', symbol, company: symbol, client, buy, qty: 1000, price: 100, valueCr, kind: 'Bulk' });
    const c = context({ bulkDeals: [deal('SBIN', 'Maple Fund', true, 120), deal('SBIN', 'Oak Trust', false, 80), deal('TCS', 'Pine Capital', true, 500)], blockDeals: [] });
    for (const cmd of ['/why', '/ta', '/quote', '/filings', '/mindmap']) {
      const said = text(await run(`${cmd} SBIN`, c));
      expect(said, cmd).toMatch(/Maple Fund/i);
      expect(said, cmd).not.toMatch(/Pine Capital/i);
    }
    expect(text(await run('/ta SBIN', c))).toMatch(/with the market/);
    expect(text(await run('/ta HDFCBANK', c))).not.toMatch(/Large deals/);
  });
});

describe('filings and news', () => {
  const story = (title: string) => ({ title, link: 'https://example.com/a', source: 'Paper', pubDate: '2027-01-01T10:00:00Z', summary: '' });
  const filing = (title: string, summary: string) => ({ title, summary, pubDate: '2027-01-01', source: 'NSE Filing', kind: 'NSE Filing', link: 'https://example.com/f' });
  const c = context({
    news: ['Indian Real Estate draws record money', 'SBI raises deposit rates', 'Polycab, KEI and RR Kabel gain', 'ITC Hotels target price raised', 'Tata Motors sales rise', 'Tata Mutual Fund opens a fund'].map(story),
    filings: [filing('Ramco Industries Limited (RAMCOIND)', 'Change in Management RAMCOIND : Ramco Industries Limited has informed the Exchange about change in Management'), filing('Bharat Electronics Limited (BEL)', 'Award of order BEL : Bharat Electronics Limited has informed the Exchange about a new order')],
    bulkDeals: [],
    blockDeals: [],
  });

  it('lists only the items that name the company', async () => {
    const sbin = text(await run('/filings SBIN', c));
    expect(sbin).toContain('SBI raises deposit rates');
    expect(sbin).not.toMatch(/Real Estate|RAMCO|Tata/i);
    const bel = text(await run('/filings BEL', c));
    expect(bel).toMatch(/Award of order/);
    expect(bel).not.toMatch(/Kabel/);
    expect(text(await run('/companyacts ITC', c))).not.toMatch(/ITC Hotels/);
    expect(text(await run('/whatdoes TATASTEEL', c))).not.toMatch(/Tata Motors|Mutual Fund/);
    for (const sym of ['ITC', 'TATASTEEL', 'INDHOTEL']) expect((await run(`/announcements ${sym}`, c)).card!.headline, sym).toMatch(/^No filing naming/);
  });
});

describe('company accounts', () => {
  it('says they are not on the website, and puts no price figures under their name', async () => {
    for (const id of ACCOUNTS) {
      const card = await run(`/${id} TATASTEEL`);
      expect(card.card!.headline, id).toMatch(/of TATASTEEL are not on the website$/);
      expect(blocks(card).some((b) => b.type === 'viz' || b.type === 'table' || b.type === 'kpis'), id).toBe(false);
      expect(card.pills!.every((p) => !p.startsWith(`/${id} `)), id).toBe(true);
    }
  });

  it('shows a recording only for the company it is about, under its own date', async () => {
    for (const [id, file] of Object.entries(packIndex).filter(([id]) => ACCOUNTS.includes(id)).flatMap(([id, files]) => files.map((f) => [id, f] as const)).filter(([, f]) => !f.includes('INFY'))) {
      const sym = file.slice(id.length + 1).replace('.json', '');
      const card = await run(`/${id} ${sym}`);
      expect(card.card!.kicker, file).toMatch(new RegExp(`${sym} · to \\d{1,2} \\w{3} \\d{4}$`));
      expect(text(card), file).toContain('A recording, not a live figure');
      const view = viewFromProvenance(card.provenance!);
      expect(view.state, file).toBe('OFFLINE_ARCHIVED_PACK');
      expect(view.topRightBadge, file).toMatch(/^Figures to /);
      expect(card.provenance!.dataDate < panel.asOf, file).toBe(true);
    }
  });

  it('points to the recording of a sister command instead of saying there is nothing', async () => {
    for (const [cmd, other] of [['/qoq HDFCBANK', '/flow HDFCBANK'], ['/shareholding HDFCBANK', '/holdmix HDFCBANK'], ['/insiderlanes RELIANCE', '/insider RELIANCE']]) {
      const card = await run(cmd);
      expect(card.card!.headline, cmd).toContain('only as an older recording');
      expect(card.pills, cmd).toContain(other);
    }
  });
});

describe('the questions offered next', () => {
  it('reads two names, an index and a period apart', () => {
    for (const [cmd, label] of [['/compare GOLDBEES NIFTY 1y', 'GOLDBEES vs NIFTY, 1y'], ['/deepcompare SBIN Nifty 50', 'SBIN vs Nifty 50'], ['/compare SBIN HDFCBANK ICICIBANK 6m', 'SBIN vs HDFCBANK vs ICICIBANK, 6m'], ['/deepcompare SBIN PNB', 'SBIN vs PNB'], ['/pairs SBIN PNB', 'SBIN ÷ PNB']]) expect(pillLabel(cmd)).toBe(label);
  });
});
