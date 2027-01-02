import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import lists from './__fixtures__/nseLists.json';
import { withLists, withoutLists } from './__fixtures__/nseLists';
import { candlesOf, clearDataFiles, factsOf, type FactsFile, type IndexDays, type MarketDays, type Payouts } from './dataFiles';
import { DEFAULT_PROFILE } from './personalization';
import { StockOntology } from './stockOntology';
import { ensureSymbolHistory, parseUniverseData } from './universeLoader';
import { toWebCatalog } from './webCatalog';
import { marketEvents, withDates } from '../term/desks/eventsData';
import { banDays } from '../term/desks/fundsLimits';
import { bandsOn, closedAtBand } from '../term/desks/marketBands';
import { splitSince, standing } from '../term/desks/sectorValues';
import { isFund } from '../term/kit';
import { planQuery } from '../term/planner';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CardBlock, CardPayload, CatalogData, LiveFeedsData, MarketPanelData, TableBlock, UniverseData } from '../types';

/** Cards built from NSE's daily lists and market-wide figures, each main figure worked out again here from the data files. */
const dataDir = path.resolve(__dirname, '../../public/data');
const raw = (f: string) => fs.readFileSync(path.join(dataDir, f), 'utf8');
const read = <T>(f: string): T => JSON.parse(raw(f)) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const feeds = read<LiveFeedsData>('live_feeds.json');
const panel = read<MarketPanelData>('market_panel.json');
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
ontology.registerUniverse(universe);
const ctx: RunContext = { catalog, panel, feeds, packIndex: {}, ontology, universe, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };

const facts = read<FactsFile>('stock_facts.json');
const days = read<MarketDays>('market_days.json');
const paid = read<Payouts>('payouts.json');
const meetings = read<{ asOf: string; ahead: [string, string, string][] }>('meetings.json');
const indexDays = (name: string) => read<IndexDays>(`index_days/${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}.json`);

/** What the data folder holds: as it is, with NSE's sample lists in it, or before any of them came. */
let folder: 'as it is' | 'with lists' | 'without lists' = 'as it is';
const replaced = new Map<string, string>();
const set = (to: typeof folder) => { folder = to; clearDataFiles(); };
beforeEach(() => {
  set('as it is');
  replaced.clear();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const name = String(input).split('/data/')[1]?.split('?')[0] || '-';
    const text = replaced.get(name) ?? (fs.existsSync(path.join(dataDir, name)) ? raw(name) : null);
    const body = folder === 'with lists' ? withLists(name, text) ?? text : folder === 'without lists' && text ? withoutLists(name, text) ?? null : text;
    return body === null ? new Response('', { status: 404 }) : new Response(body);
  });
});

const run = async (cmd: string, c: RunContext = ctx): Promise<CardPayload> => (await runTerminalCommand(cmd, c)).card;
const blocks = (c: CardPayload) => c.card?.blocks || [];
const words = (c: CardPayload) => JSON.stringify([c.card, c.summary, c.error]).replace(/\u00a0/g, ' ');
const head = (c: CardPayload) => c.card?.headline || '';
const table = (c: CardPayload, title: RegExp) => blocks(c).find((b): b is TableBlock => b.type === 'table' && title.test(b.title || ''))!;
const viz = (c: CardPayload, name: string) => blocks(c).find((b): b is Extract<CardBlock, { type: 'viz' }> => b.type === 'viz' && b.viz === name)!.data as Record<string, never>;
const kpi = (c: CardPayload, label: string) => blocks(c).flatMap((b) => (b.type === 'kpis' ? b.items : [])).find((i) => i.label === label)?.value;
const value = (s: string) => Number(s.replace(/−/g, '-').replace(/[^\d.-]/g, ''));
const inr = (n: number) => n.toLocaleString('en-IN');
const middle = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2; };

const companies = universe.list.filter((u) => u.ex !== 'BSE' && u.vol > 0 && !isFund(u.sym, ctx));
const bandOf = (sym: string) => factsOf(sym, facts).band;
const sme = feeds.ipo!.listed.find((l) => l.board === 'SME' && universe.bySymbol.has(l.symbol))!.symbol;
const bseOnly = universe.list.find((u) => u.ex === 'BSE' && !panel.stocks[u.sym])!.sym;

describe('price bands', () => {
  it('/pricebands counts the companies of each band', async () => {
    const card = await run('/pricebands');
    const shown = Object.fromEntries((viz(card, 'donut').items as { label: string; value: number }[]).map((i) => [i.label, i.value]));
    for (const [label, band] of [['20%', 20], ['10%', 10], ['5%', 5], ['2%', 2], ['None fixed', 0]] as const) expect(shown[label], label).toBe(companies.filter((u) => bandOf(u.sym) === band).length);
    expect(head(card)).toContain(`${shown['5%'] + shown['2%']} of ${inr(companies.length)}`);
  });

  it('knows a close at the limit from one inside it, whole price steps and a band of the day before included', () => {
    expect(closedAtBand({ close: 105, chg: 5 }, 5)).toBe(5);
    expect(closedAtBand({ close: 104, chg: 4 }, 5)).toBeNull();
    expect(closedAtBand({ close: 23.46, chg: 4.97 }, 5)).toBe(5); // from 22.35, where 5% is 23.4675
    expect(closedAtBand({ close: 436.95, chg: -4.99 }, 5)).toBe(5);
    expect(closedAtBand({ close: 80, chg: -20 }, 10)).toBe(20);
    expect(closedAtBand({ close: 112, chg: 12 }, 0)).toBeNull();
    const before = bandsOn(facts, '2026-12-31');
    for (const [sym, old, now] of facts.bandChanges!['2027-01-01']) expect([before(sym), bandsOn(facts, '2027-01-01')(sym)], sym).toEqual([old, now]);
  });

  it('/circuits lists closes at the limit only, and the touches are NSE’s count of the day', async () => {
    const card = await run('/circuits');
    const [, all, up, down] = /^(\d+) stocks closed at their price limit: (\d+) up, (\d+) down/.exec(head(card))!.map(Number);
    expect(up + down).toBe(all);
    for (const side of [/upper limit/, /lower limit/]) for (const r of table(card, side).rows) {
      const u = universe.bySymbol.get(r.cells[0])!;
      const band = value(r.cells[3]);
      expect(Math.abs(u.chg), u.sym).toBeLessThanOrEqual(band + 0.01);
      expect(Math.abs(u.chg), u.sym).toBeGreaterThan(band * 0.97);
    }
    expect(card.card!.sub).toContain(`${days.upper[days.upper.length - 1]} touched the upper limit and ${days.lower[days.lower.length - 1]} the lower`);
    expect(head(await run('/bands'))).toBe(`${days.upper[days.upper.length - 1]} stocks touched their upper price limit, ${days.lower[days.lower.length - 1]} their lower`);
  });

  it('a stock shows its own band, the limits that follow and how often it touched them', async () => {
    const card = await run('/pricebands HUBTOWN');
    const u = universe.bySymbol.get('HUBTOWN')!;
    const band = bandOf('HUBTOWN')!;
    expect(head(card)).toBe(`HUBTOWN may move ${band}% in a day`);
    expect(value(kpi(card, 'Upper limit')!)).toBeCloseTo(u.close * (1 + band / 100), 0);
    expect(value(kpi(card, 'Lower limit')!)).toBeCloseTo(u.close * (1 - band / 100), 0);
    await ensureSymbolHistory('HUBTOWN', panel);
    const year = (await candlesOf('HUBTOWN', panel, 250))!;
    expect(words(card)).toContain(`lower limit in ${year.filter((c) => c.band === 'down').length} sessions`);
    expect(head(await run('/pricebands SBIN'))).toContain('no fixed price limit');
    expect(words(await run('/pricebands GOLDTECH'))).toContain('From 10% to 5%');
  });

  it('/bandchanges lists every change held', async () => {
    const all = Object.values(facts.bandChanges!).flat();
    const card = await run('/bandchanges');
    expect(words(card)).toContain(`All ${all.length}, newest first`);
    expect(table(card, /newest first/).rows[0].cells.slice(1, 3)).toEqual([`${all[0][1]}%`, `${all[0][2]}%`]);
  });
});

describe('borrowed money and the F&O limit', () => {
  it('/borrowed gives the money lent in all, by stock and as a part of the company', async () => {
    const at = days.marginEnd!.reduce<number>((k, v, i) => (v == null ? k : i), -1);
    const card = await run('/borrowed');
    expect(head(card)).toContain(`₹${inr(Math.round(days.marginEnd![at]! / 100))} Cr`);
    const held = Object.keys(facts.stocks).map((sym) => ({ sym, ...factsOf(sym, facts) })).filter((f) => f.marginLakh && f.marginShares);
    const most = [...held].sort((a, b) => b.marginLakh! - a.marginLakh!);
    expect(table(card, /Most borrowed/).rows.map((r) => r.cells[0])).toEqual(most.slice(0, 8).map((f) => f.sym));
    const share = held.filter((f) => f.shares).sort((a, b) => b.marginShares! / b.shares! - a.marginShares! / a.shares!)[0];
    const first = table(card, /part of the company/).rows[0].cells;
    expect([first[0], value(first[2])]).toEqual([share.sym, Number(((share.marginShares! / share.shares!) * 100).toFixed(2))]);
    const sbin = await run('/borrowed SBIN');
    expect(head(sbin)).toContain(`₹${Math.round(factsOf('SBIN', facts).marginLakh! / 100)} Cr`);
    expect(words(sbin)).toContain(`Number ${most.findIndex((f) => f.sym === 'SBIN') + 1} of ${inr(most.length)}`);
    expect(words(await run('/margincheck 2 SBIN'))).toContain(`₹${Math.round(factsOf('SBIN', facts).marginLakh! / 100)} Cr`);
    expect(words(await run('/borrowed GOLDBEES'))).not.toContain('of the company');
  });

  it('a ban starts above 95% and ends at 80%, and no run is longer than the record', () => {
    expect(banDays([70, 96, 90, 81, 80, 94], false)).toEqual([false, true, true, true, false, false]);
    expect(banDays([85], true)).toEqual([true]);
    expect(banDays([85], false)).toEqual([false]);
    expect(banDays([85, 79, null], true)).toEqual([null, false, false]);
  });

  it('/foban names the stocks nearest the limit, and /banstreak counts from the first day held', async () => {
    const limits = read<{ dates: string[]; stocks: Record<string, (number | null)[]> }>('limit_days.json');
    const used = Object.entries(limits.stocks).map(([sym, v]) => ({ sym, v: v[v.length - 1]! / 100 })).filter((x) => x.v && !feeds.foBan!.symbols.includes(x.sym)).sort((a, b) => b.v - a.v);
    expect(table(await run('/foban'), /Closest/).rows.slice(0, 5).map((r) => r.cells[0])).toEqual(used.slice(0, 5).map((x) => x.sym));
    const five = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];
    const [sym] = feeds.foBan!.symbols;
    replaced.set('limit_days.json', JSON.stringify({ dates: five, stocks: { [sym]: [7000, 9000, 9600, 9100, 8600], SBIN: [9600, 7900, 1500, 1500, 1500] } }));
    clearDataFiles();
    const card = await run('/banstreak');
    expect(head(card)).toContain(`${sym} for 3 sessions`);
    expect(words(card)).toContain('28 Dec 2026 and holds 5 sessions');
    expect(words(await run('/banstreak SBIN'))).toContain('it was for 1 of');
    expect(viz(card, 'flagmatrix').cols).toHaveLength(5);
  });
});

describe('the lists of the nightly run', () => {
  const LISTS = ['/asmmap', '/gsmlist', '/survmix', '/varmargin', '/shorts'];
  const size = (s: 'asm' | 'gsm' | 'esm') => Object.keys(lists[s].rows).length;

  it('before the first one each card says so, and names no stock', async () => {
    set('without lists');
    for (const cmd of LISTS) {
      const card = await run(cmd);
      expect(head(card), cmd).toMatch(/come in yet/);
      for (const sym of ['CUPID', 'BLISSGVS', 'UNIVAFOODS']) expect(words(card), cmd).not.toContain(sym);
      expect(words(await run(`${cmd} SBIN`)), cmd).toMatch(/not come in yet|not known/);
    }
    expect(head(await run('/preopen'))).toBe('No opening auction has been read yet');
    expect(words(await run('/riskflags CUPID'))).toContain('not come in yet');
  });

  it('with them each card counts NSE’s own list and gives its date', async () => {
    set('with lists');
    const long = Object.values(lists.asm.rows).filter(([s]) => s.startsWith('L')).length;
    const asm = await run('/asmmap');
    expect(words(asm)).toContain(`${size('asm')}`);
    expect(words(asm)).toContain('11 Dec 2026');
    const mix = Object.fromEntries(table(await run('/survmix'), /List by list/).rows.map((r) => [r.cells[0], value(r.cells[1])]));
    expect([mix['Long-term ASM'], mix['Short-term ASM'], mix.GSM, mix.ESM]).toEqual([long, size('asm') - long, size('gsm'), size('esm')]);
    expect(words(await run('/gsmlist'))).toContain(`${size('gsm')}`);
    for (const [cmd, on] of [['/asmmap', lists.asm.on], ['/survmix', [lists.asm.on, lists.gsm.on, lists.esm.on].sort()[0]], ['/varmargin', lists.var.on], ['/shorts', lists.short.on]]) expect((await run(cmd))._dataDate, cmd).toBe(on);
    expect(words(await run('/riskflags CUPID'))).toMatch(/ASM.*stage 1/i);
    const [swing, all] = lists.var.rows.CUPID;
    const margin = words(await run('/varmargin CUPID'));
    for (const v of [swing, all]) expect(margin).toContain(`${v.toFixed(1)}%`);
    // The sample leaves these out, though both trade on NSE: that is not known, and not clear.
    for (const sym of ['GOLDBEES', 'STYLEBAAZA']) {
      expect(lists.var.rows, sym).not.toHaveProperty(sym);
      expect(words(await run(`/varmargin ${sym}`)), sym).toContain('not known here');
      const flags = await run(`/riskflags ${sym}`);
      expect(flags.card!.sub, sym).toBe('Checked: ASM, GSM, ESM, F&O ban, F&O limit, Band.');
      expect(words(flags), sym).toMatch(/"title":"Margin","sub":"NSE's file does not name it[^}]*"badge":"Not known"/);
    }
    const sold = await run('/shorts');
    const most = Object.entries(lists.short.rows).map(([sym, [n]]) => ({ sym, n: n as number, worth: (n as number) * (universe.bySymbol.get(sym)?.close ?? 0) })).sort((a, b) => b.worth - a.worth)[0];
    expect(table(sold, /By stock/).rows[0].cells.slice(0, 2)).toEqual([most.sym, inr(most.n)]);
  });

  it('/preopen shows the gaps of the auction read, for the market and for one stock', async () => {
    set('with lists');
    const gaps = Object.entries(lists.preopen.stocks).map(([sym, [price, before]]) => ({ sym, gap: (price / before - 1) * 100 }));
    const card = await run('/preopen');
    const up = [...gaps].sort((a, b) => b.gap - a.gap)[0];
    expect(head(card)).toContain(`${gaps.filter((g) => g.gap > 0.004).length} stocks opened higher, ${gaps.filter((g) => g.gap < -0.004).length} lower`);
    expect(table(card, /gaps up/).rows[0].cells[0]).toBe(up.sym);
    expect(value(table(card, /gaps up/).rows[0].cells[3])).toBeCloseTo(up.gap, 2);
    expect(card._dataDate).toBe(lists.preopen.at.slice(0, 10));
    expect(head(await run('/preopen ABB'))).toMatch(/ABB opened 1\.27% lower/);
  });
});

describe('trades', () => {
  it('/tradesize counts the market and one stock', async () => {
    const card = await run('/tradesize');
    const held = days.trades.filter((n): n is number => n != null);
    expect(kpi(card, 'Trades on NSE')).toBe(inr(held[held.length - 1]));
    expect(value(kpi(card, 'Middle session')!)).toBe(Math.round(middle(held.slice(-250))));
    const top = days.dates.map((d, i) => ({ d, n: days.trades[i] ?? 0 })).sort((a, b) => b.n - a.n)[0];
    expect(table(card, /Busiest/).rows[0].cells[1]).toBe(inr(top.n));
    const last = (await candlesOf('SBIN', panel, 1))![0];
    expect(JSON.stringify(await run('/tradesize SBIN'))).toContain(inr(last.trades!));
  });
});

describe('what an index costs', () => {
  it('/indexpe places today’s P/E among all sessions held', async () => {
    for (const name of ['Nifty 50', 'Nifty Bank', 'Nifty Insurance', 'Nifty Housing']) {
      const d = indexDays(name);
      const pe = d.pe.filter((v): v is number => v != null && v > 0);
      const below = Math.round((pe.filter((v) => v < pe[pe.length - 1]).length / pe.length) * 100);
      const card = await run(`/indexpe ${name}`);
      expect(head(card), name).toBe(`${name} P/E ${panel.indices[name].pe!.toFixed(2)}`);
      expect(standing(d, 'pe')!.above, name).toBeCloseTo(below, -0.4);
      expect(words(card), name).toContain(middle(pe).toFixed(1));
      expect((viz(card, 'overlay').price as number[]).length, name).toBe(pe.length);
    }
  });

  it('gives a new index no place among too few sessions', async () => {
    expect(standing(indexDays('Nifty 1000'), 'pe')).toBeNull();
    expect(words(await run('/indexpe Nifty 1000'))).not.toMatch(/NaN|higher than in/);
  });

  it('splits a move into profit and P/E that multiply back to it', () => {
    for (const name of ['Nifty 50', 'Nifty IT', 'Nifty Pharma']) {
      const d = indexDays(name);
      const s = splitSince(d, '2026-01-01')!;
      const at = d.dates.filter((x) => x <= '2026-01-01').length - 1;
      expect(s.change, name).toBeCloseTo((d.c[d.c.length - 1] / d.c[at] - 1) * 100, 6);
      expect((1 + s.profit / 100) * (1 + s.pe / 100), name).toBeCloseTo(1 + s.change / 100, 9);
    }
    expect(splitSince(indexDays('Nifty 1000'), '2026-01-01')).toBeNull();
  });

  it('/indexval, /sectorvalue and /indexyield rank each index against its own past', async () => {
    const pct = (name: string, key: 'pe' | 'dy') => standing(indexDays(name), key)!.above;
    const rows = table(await run('/indexval sector'), /own past first/).rows;
    const shares = rows.map((r) => value(r.cells[4]));
    expect(shares).toEqual([...shares].sort((a, b) => b - a));
    expect(shares[0]).toBe(Math.round(pct('Nifty Pharma', 'pe')));
    expect(words(await run('/sectorvalue IT'))).toContain(middle(indexDays('Nifty IT').pe.filter((v): v is number => !!v)).toFixed(1));
    expect(words(await run('/indexyield Pharma'))).toContain(panel.indices['Nifty Pharma'].dy!.toFixed(2));
  });

  it('every index has its past closes when a command names it, and the price file is left as it was', async () => {
    const d = indexDays('Nifty Housing');
    const from = d.dates.filter((x) => x <= '2026-01-01').length - 1;
    const year = (d.c[d.c.length - 1] / d.c[from] - 1) * 100;
    expect(value(head(await run('/returns Nifty Housing')))).toBeCloseTo(Math.abs(year), 1);
    expect(head(await run('/sectorpath Nifty Insurance'))).toContain('since 15 Jun 2026');
    expect(words(await run('/sector Insurance'))).not.toContain('not held here, so there is no chart');
    expect(words(await run('/rrg Insurance'))).toContain('Nifty Insurance cannot be placed');
    expect(panel.indices['Nifty Housing'].series).toBeUndefined();
  });
});

describe('dates', () => {
  it('holds every board meeting NSE lists, and each once', async () => {
    const events = marketEvents(await withDates(ctx)).filter((e) => e.basis === 'board');
    for (const [date, sym] of meetings.ahead) expect(events.filter((e) => e.sym === sym && e.date === date), `${sym} ${date}`).toHaveLength(1);
    const results = meetings.ahead.filter(([, , why]) => /financial results/i.test(why));
    expect(events.filter((e) => e.kinds.includes('Results')).length).toBeGreaterThanOrEqual(results.length);
    const [date, sym] = results.find(([d]) => d > '2027-01-04')!;
    expect(words(await run(`/results ${sym}`))).toContain(new Date(`${date}T00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'UTC' }));
  });

  it('gives each dividend of a company with its amount, and none to a company that paid none', async () => {
    const card = await run('/events BPCL');
    const own = [...paid.paid.BPCL].reverse();
    const shown = table(card, /Dividends/).rows;
    expect(shown).toHaveLength(Math.min(8, new Set(own.map((p) => p[0])).size));
    for (const r of shown) {
      const on = own.filter((p) => new Date(`${p[0]}T00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace('Sept', 'Sep') === r.cells[0]);
      expect(on.length, r.cells[0]).toBeGreaterThan(0);
      for (const p of on) expect(r.cells[1], r.cells[0]).toContain(`₹${p[2]}`);
    }
    expect(words(await run(`/events ${sme}`))).not.toMatch(/Dividends since/);
  });
});

describe('every card here', () => {
  const COMMANDS = ['pricebands', 'bands', 'circuits', 'bandchanges', 'borrowed', 'margincheck', 'foban', 'banstreak', 'tradesize', 'preopen', 'asmmap', 'gsmlist', 'survmix', 'riskflags', 'redflags', 'varmargin', 'shorts', 'indexpe', 'indexval', 'sectorvalue', 'indexmap', 'indexyield', 'indexrange', 'results', 'events', 'divcal', 'boardmeets', 'boardcal', 'earnseason', 'resultswire', 'payouts'];
  // A bank, a stock in the ban, one with a split, one on a watch list, a small company that is newly listed, a fund, one only on BSE, two indices.
  const ABOUT = ['', 'SBIN', 'SAIL', 'BUILDPRO', 'CUPID', sme, 'GOLDBEES', bseOnly, 'Nifty Bank', 'Nifty 1000', 'xyzzy'];
  for (const state of ['with lists', 'without lists'] as const) {
    it(`answers for every kind of stock, ${state}`, async () => {
      set(state);
      for (const id of COMMANDS) for (const arg of ABOUT) {
        const card = await run(`/${id} ${arg}`.trim());
        expect(Boolean(card.card?.headline || card.error), `/${id} ${arg}`).toBe(true);
        expect(words(card), `/${id} ${arg}`).not.toMatch(/undefined|NaN|Infinity|\[object|not in the website's data here/);
      }
    }, 120_000);
  }

  it('is reached by a plain question', () => {
    const asked: [string, string][] = [
      ['what is the price band of SBIN', '/pricebands SBIN'],
      ['price bands changed today', '/bandchanges'],
      ['margin trading in hfcl', '/borrowed HFCL'],
      ['how many shares are bought with borrowed money', '/borrowed'],
      ['most shorted stocks', '/shorts'],
      ['how much margin is needed for SBIN', '/varmargin SBIN'],
      ['which stocks are in surveillance', '/survmix'],
      ['how many trades were made today', '/tradesize'],
      ['pe of nifty insurance', '/indexpe Nifty Insurance'],
      ['nifty defence returns', '/returns Nifty India Defence'],
      ['board meeting of TARC', '/events TARC'],
    ];
    for (const [q, cmd] of asked) expect(planQuery(q, ontology, DEFAULT_PROFILE)?.steps[0].command, q).toBe(cmd);
    expect(planQuery('what is margin trading', ontology, DEFAULT_PROFILE)?.steps[0].command).not.toBe('/borrowed');
  });
});
