import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECORDED } from '../term/recorded';
import { planQuery } from '../term/planner';
import { impliedMove } from '../term/desks/fundsShared';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CardBlock, CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import type { OptionsData } from './optionsData';
import { DEFAULT_PROFILE } from './personalization';
import { resolveProvenanceState } from '../state/provenanceState';
import { StockOntology } from './stockOntology';
import { parseUniverseData } from './universeLoader';
import { toWebCatalog } from './webCatalog';
import { LATEST_CPI } from './whatIfMath';

const dataDir = path.resolve(__dirname, '../../public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const feeds = read<LiveFeedsData>('live_feeds.json');
const options = read<OptionsData>('options.json');
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const panel = read<MarketPanelData>('market_panel.json');

function freshContext(): RunContext {
  const own = read<MarketPanelData>('market_panel.json');
  const ontology = new StockOntology();
  ontology.seed(catalog.ontology, own.names, []);
  ontology.registerUniverse(universe);
  return { catalog, panel: own, feeds, packIndex: read('pack_index.json'), ontology, universe, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
}
const ctx = freshContext();
const run = async (cmd: string, c: RunContext = ctx): Promise<CardPayload> => (await runTerminalCommand(cmd, c)).card;
const text = (c: CardPayload) => JSON.stringify([c.card, c.summary, c.error]);
const blocks = (c: CardPayload) => c.card?.blocks ?? [];
type Viz = Extract<CardBlock, { type: 'viz' }>;
const chartsOf = (c: CardPayload, viz?: string) => blocks(c).filter((b): b is Viz => b.type === 'viz' && (!viz || b.viz === viz));
const tablesOf = (c: CardPayload) => blocks(c).filter((b): b is Extract<CardBlock, { type: 'table' }> => b.type === 'table');
const inIndia = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso: string) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const dated = (iso: string) => `${day(iso)} ${iso.slice(0, 4)}`;

/** Closes of an index with their dates, holes left out. */
function closesOf(name: string): { d: string; c: number }[] {
  const s = panel.indices[name].series;
  return s.flatMap((c, i) => (c == null ? [] : [{ d: panel.dates[panel.dates.length - s.length + i], c }]));
}
/** The last close on or before the same day `months` earlier. */
function monthsBack(rows: { d: string; c: number }[], months: number) {
  const end = new Date(`${rows[rows.length - 1].d}T00:00:00Z`);
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months + 1, 0)).getUTCDate();
  const target = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months, Math.min(end.getUTCDate(), last))).toISOString().slice(0, 10);
  return rows.filter((r) => r.d <= target).pop()!;
}

/** NAV histories served in place of mfapi.in, by scheme number, oldest first. */
const navs: Record<string, { name: string; rows: [string, number][] }> = {};
let asked: string[] = [];
const indian = (iso: string) => iso.split('-').reverse().join('-');
beforeEach(() => {
  asked = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    asked.push(url);
    const code = /api\.mfapi\.in\/mf\/(\d+)/.exec(url)?.[1];
    if (code && navs[code]) {
      const q = new URL(url).searchParams;
      const [from, to] = [q.get('startDate') ?? '', q.get('endDate') ?? '9999'];
      const data = navs[code].rows.filter(([d]) => d >= from && d <= to).map(([d, v]) => ({ date: indian(d), nav: String(v) }));
      return new Response(JSON.stringify({ meta: { scheme_name: navs[code].name, fund_house: 'A Mutual Fund', scheme_category: 'Equity Scheme - Flexi Cap Fund' }, data: data.reverse() }));
    }
    const file = url.split('/data/')[1]?.split('?')[0] || '-';
    return fs.existsSync(path.join(dataDir, file)) ? new Response(fs.readFileSync(path.join(dataDir, file), 'utf8')) : new Response('', { status: 404 });
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const k of Object.keys(navs)) delete navs[k];
});
const abroad = () => asked.filter((u) => /^https?:/.test(u) && !u.includes('/data/'));

/** One NAV a day for `days` days up to `end`, growing by `rate` a day, with jumps on given days. */
function history(end: string, days: number, first: number, rate = 0.0003, jumps: Record<number, number> = {}): [string, number][] {
  let v = first;
  return Array.from({ length: days }, (_, i) => {
    const at = new Date(Date.parse(`${end}T00:00:00Z`) - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    v *= (1 + rate) * (jumps[i] ?? 1);
    return [at, Number(v.toFixed(4))];
  });
}
const isoOf = (amfi: string) => {
  const [d, m, y] = amfi.split('-');
  return `${y}-${String(MONTHS.indexOf(m) + 1).padStart(2, '0')}-${d}`;
};
const scheme = (match: RegExp) => feeds.amfiTop.filter((s) => match.test(s.name)).map((s) => ({ ...s, iso: isoOf(s.date) }));

const GROUPS = ['DERIVATIVES', 'FUNDS', 'MACRO'];
const OWN = catalog.commands.filter((c) => GROUPS.includes(c.group));

describe('every command of the three groups', () => {
  it('has a card of its own that names only real commands', async () => {
    expect(OWN.length).toBe(78);
    const known = new Set([...catalog.commands.map((c) => c.id), ...Object.keys(catalog.aliases ?? {})]);
    const wrong: string[] = [];
    for (const c of OWN) {
      const example = (c.usage || `/${c.id}`).replace(/\[[^\]]*\]/g, '').trim();
      const card = await run(example.startsWith(`/${c.id}`) ? example : `/${c.id}`);
      if (!card.card?.headline && !card.error) wrong.push(`/${c.id}: no headline`);
      if (/Panel/.test(card.provenance?.pulledFrom ?? '')) wrong.push(`/${c.id}: names no source of its own`);
      for (const p of [...(card.pills ?? []), ...tablesOf(card).flatMap((t) => t.rows.flatMap((r) => (r.action ? [r.action] : [])))]) {
        const id = /^\/(\S+)/.exec(p)?.[1];
        if (id && !known.has(id)) wrong.push(`/${c.id}: offers ${p}`);
      }
      if (/undefined|NaN|\[object/.test(text(card))) wrong.push(`/${c.id}: broken text`);
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it('dates every recorded chart, and names no colour the site does not draw', async () => {
    for (const c of OWN) for (const b of chartsOf(await run(`/${c.id}`))) {
      expect(b.caption ?? '', c.id).not.toMatch(/saffron|blue|violet/i);
      if (b.caption?.startsWith(RECORDED)) expect(b.caption, c.id).toMatch(/^[^)]*(?:\d{4}-\d{2}-\d{2}|yearly figures to \d{4})\)/);
    }
  }, 60_000);
});

describe('options', () => {
  const near = (code: string) => options.chains[code].expiries[0];

  it('knows the indices by the names people use', async () => {
    for (const [words, code] of [['bank nifty', 'BANKNIFTY'], ['banknifty', 'BANKNIFTY'], ['fin nifty', 'FINNIFTY'], ['midcap nifty', 'MIDCPNIFTY'], ['nifty 50', 'NIFTY'], ['', 'NIFTY']]) {
      const e = near(code);
      const card = await run(`/maxpain ${words}`);
      expect(card.card?.headline, words).toContain(`max pain is ${inIndia(e.maxPain)} for the ${day(e.expiry)} expiry`);
      expect(card.card?.sub, words).toContain(inIndia(options.chains[code].spot));
    }
  });

  it('works the put-call ratio out from the open contracts', async () => {
    const e = near('BANKNIFTY');
    expect((await run('/pcr bank nifty')).card?.headline).toContain((e.putOi / e.callOi).toFixed(2));
  });

  it('lists every expiry NSE lists', async () => {
    const dates = options.chains.NIFTY.expiryDates!.filter((d) => d > options.asOf);
    const table = tablesOf(await run('/expiries NIFTY'))[0];
    expect(table.rows).toHaveLength(dates.length);
    expect(table.rows[0].cells[0].replace(/\u00a0/g, ' ')).toContain(day(dates[0]));
  });

  it('tells Bank Nifty from Nifty in the list of changes', async () => {
    expect((await run('/oispurts bank nifty')).card?.headline).toContain('BANKNIFTY');
    expect((await run('/oispurts')).card?.headline).toContain('the most of');
  });

  it('says so when a name is unknown, or its options are not held', async () => {
    expect((await run('/maxpain wobble')).card?.headline).toBe('No index or share matches "wobble"');
    expect((await run('/expiries sensex')).card?.headline).toBe('Sensex options are not held on this website');
  });
});

describe('who holds what', () => {
  it('gives one colour one meaning and the long share of the file', async () => {
    const fii = feeds.participantOi.find((p) => p.type === 'FII')!;
    const card = await run('/partoi');
    expect(card.card?.headline).toContain(`${((fii.futIdxLong / (fii.futIdxLong + fii.futIdxShort)) * 100).toFixed(1)}% of their index futures long`);
    expect(card.card?.headline).toContain(`net ${fii.futIdxNet < 0 ? 'short' : 'long'} of ${inIndia(Math.abs(fii.futIdxLong - fii.futIdxShort))} contracts`);
    for (const b of chartsOf(card)) expect(JSON.stringify(b.data)).not.toMatch(/saffron|violet/);
  });

  it('counts the ban list in plain words', async () => {
    const list = feeds.foBan.symbols;
    const card = await run('/foban');
    expect(card.card?.headline).toContain(list.length === 1 ? '1 stock is in the F&O ban' : list.length ? `${list.length} stocks are in the F&O ban` : 'No stock is in the F&O ban');
    expect(text(card)).not.toMatch(/Holding|1 stocks/);
    expect(card.provenance?.pulledFrom).toContain('F&O ban list');
  });
});

describe('India VIX', () => {
  const vix = closesOf('India VIX');
  const now = vix[vix.length - 1];

  it('closes, ranks and ranges as the data says', async () => {
    const card = await run('/vix');
    expect(card.card?.headline).toContain(`closed at ${now.c.toFixed(2)} on ${dated(now.d)}`);
    const year = vix.filter((r) => r.d >= monthsBack(vix, 12).d).map((r) => r.c);
    expect(card.summary).toContain(`ran from ${Math.min(...year).toFixed(2)} to ${Math.max(...year).toFixed(2)}`);
    const nifty = closesOf('Nifty 50').pop()!.c;
    expect(card.card?.sub).toContain(`${Math.round((nifty * now.c) / 100 / Math.sqrt(252))} points`);
  });

  it('cuts calm from stormy at the quarters', async () => {
    const sorted = vix.map((r) => r.c).sort((a, b) => a - b);
    const quarter = (q: number) => sorted[Math.floor((sorted.length - 1) * q)];
    const [low, high] = /under ([\d.]+) \(calm\) and a quarter over ([\d.]+)/.exec((await run('/voldays')).card!.sub!)!.slice(1).map(Number);
    expect(Math.abs(low - quarter(0.25))).toBeLessThan(0.1);
    expect(Math.abs(high - quarter(0.75))).toBeLessThan(0.1);
  });

  it('draws the two bank ratios to the latest close', async () => {
    for (const [cmd, other] of [['/bankniftyratio', 'Nifty 50'], ['/sectorcycles', 'Nifty FMCG']]) {
      const [a, b] = [closesOf('Nifty Bank'), closesOf(other)];
      const ratio = (x: { d: string; c: number }[], y: { d: string; c: number }[]) => x[x.length - 1].c / y[y.length - 1].c;
      const then = monthsBack(a, 12).c / monthsBack(b, 12).c;
      const card = await run(cmd);
      expect(card.card?.headline).toContain(`is ${ratio(a, b).toFixed(3)} on ${dated(a[a.length - 1].d)}`);
      expect(card.card?.headline).toContain(`${Math.abs((ratio(a, b) / then - 1) * 100).toFixed(1)}%`);
      const line = chartsOf(card, 'overlay')[0].data as { t: string[]; price: number[] };
      expect(line.t[line.t.length - 1]).toBe(a[a.length - 1].d);
      expect(line.price[0]).toBe(100);
    }
  });
});

describe('mutual funds', () => {
  const [flexi] = scheme(/^Parag Parikh Flexi Cap.*Direct.*Growth/i);
  /** What has been fetched is remembered, so each test takes a fund of its own. */
  const others = scheme(/Flexi Cap.*Direct.*Growth/i).filter((s) => s.code !== flexi.code);
  const give = (at: number, ...h: [number, number, number?, Record<number, number>?]) => {
    const s = others[at];
    navs[s.code] = { name: s.name, rows: history(s.iso, ...h) };
    return s.code;
  };

  it('finds a fund by part of its name and measures a year from a year back', async () => {
    navs[flexi.code] = { name: flexi.name, rows: history(flexi.iso, 800, 60) };
    const rows = navs[flexi.code].rows;
    const back = `${Number(flexi.iso.slice(0, 4)) - 1}${flexi.iso.slice(4)}`;
    const change = (rows[rows.length - 1][1] / rows.filter(([d]) => d <= back).pop()![1] - 1) * 100;
    const card = await run('/fund parag parikh flexi');
    expect(card.card?.kicker).toMatch(/parag parikh flexi cap/i);
    expect(card.card?.headline).toContain(`+${change.toFixed(1)}% over one year`);
    expect(card.provenance?.origin).toBe('live_web');
    const [sent] = abroad();
    expect(sent).toContain(`/mf/${flexi.code}?`);
  });

  it('shows the NAV it holds, and no return, when no history loads', async () => {
    const card = await run(`/fund ${others[0].code}`);
    expect(card.card?.headline).toContain(`₹${inIndia(Number(others[0].nav.toFixed(2)))}`);
    expect(card.card?.headline).not.toContain('year');
    expect(card.provenance?.origin).toBe('dataset');
  });

  it('names words that match no fund, and offers another command only as a pill', async () => {
    for (const cmd of ['/fund zzqx', '/amfi zzqx']) expect((await run(cmd)).card?.headline, cmd).toBe('No direct growth plan matches "zzqx"');
    expect(tablesOf(await run('/amfi zzqx'))).toEqual([]);
  });

  it('leaves out schemes whose NAV stopped', async () => {
    const gone = { code: '100001', name: 'Zzancient Equity Fund - Direct Plan - Growth', nav: 10, date: '01-Jan-2019' };
    const c = { ...freshContext(), feeds: { ...feeds, amfiTop: [...feeds.amfiTop, gone] } };
    expect((await run('/amfi zzancient', c)).card?.headline).toBe('No direct growth plan matches "zzancient"');
    expect((await run('/mfcat', c)).card?.headline).toBe((await run('/mfcat')).card?.headline);
  });

  it('compares two funds typed by number, on days both have', async () => {
    const [a, b] = scheme(/Nifty 50 Index.*Direct.*Growth/i);
    navs[a.code] = { name: a.name, rows: history(a.iso, 1300, 100, 0.0005) };
    navs[b.code] = { name: b.name, rows: history(b.iso, 1300, 50, 0.0002) };
    const card = await run(`/fundcompare ${a.code} ${b.code}`);
    expect(card.card?.headline).toContain('did better over 3 years');
    const worth = /became ₹([\d.]+), against ₹([\d.]+)/.exec(card.card!.headline!)!.slice(1).map(Number);
    expect(worth[0]).toBeGreaterThan(worth[1]);
  });

  it('starts again after a unit was split, so no fund loses nine tenths in a day', async () => {
    const code = give(1, 800, 600, 0.0003, { 700: 0.1 });
    expect(text(await run(`/fund ${code}`))).not.toMatch(/−(?:8|9)\d\.\d%/);
  });

  it('draws the day of the deepest fall that the headline names', async () => {
    const card = await run(`/mfdd ${give(2, 1500, 50, 0.0003, { 801: 0.7, 802: 1.3 })}`);
    const fall = chartsOf(card, 'underwater')[0].data as { t: string[]; dd: number[]; marks: { trough: string } };
    expect(card.card?.headline).toContain(dated(fall.marks.trough));
    expect(fall.dd[fall.t.indexOf(fall.marks.trough)]).toBe(Math.min(...fall.dd));
  });

  it('reads an amount and a number of years after the name', async () => {
    const code = give(3, 1500, 50);
    for (const cmd of [`/sipreal ${code} 5000 3y`, `/sipreal ${code} 5000 3`]) expect((await run(cmd)).card?.headline, cmd).toContain('₹5,000 a month for 3 years');
  });

  it('counts a gold fund as gold, whatever it holds the metal through', async () => {
    const gold = scheme(/\bgold\b/i).filter((s) => !/silver|mining/i.test(s.name));
    const shown = Number(/^(\d+) gold funds/.exec((await run('/mfcat gold')).card!.headline!)![1]);
    expect(shown).toBeGreaterThan(20);
    expect(shown).toBeLessThanOrEqual(gold.length);
  });

  it('asks a second time at another address when the first is refused', async () => {
    const code = give(4, 800, 60);
    const served = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      if (String(input).includes('mfapi') && asked.every((u) => !u.includes('mfapi'))) {
        asked.push(String(input));
        throw new TypeError('Failed to fetch');
      }
      return served(input, init);
    });
    expect((await run(`/mfroll ${code}`)).provenance?.origin).toBe('live_web');
  });
});

describe('gold, bonds and ETFs', () => {
  const rows = universe.list;

  it('quotes the closes of the price file', async () => {
    const gold = rows.find((r) => r.sym === 'GOLDBEES')!;
    const card = await run('/gold');
    expect(card.card?.headline).toContain(`₹${inIndia(gold.close)}`);
    expect(card.card?.headline).toContain('not held');
    const bonds = rows.filter((r) => /^SGB/.test(r.sym));
    expect((await run('/sgb')).card?.sub).toContain(`${bonds.length} series traded`);
  });

  it('filters ETFs by the words typed and names words it cannot use', async () => {
    const card = await run('/etfs gold');
    for (const r of tablesOf(card)[0].rows) expect(rows.find((x) => x.sym === r.cells[0])!.name, r.cells[0]).toMatch(/gold/i);
    expect((await run('/etfs zzqx')).card?.headline).toMatch(/zzqx/);
  });
});

describe('sums on typed figures', () => {
  const after = (gain: number, tax: number) => inIndia(Math.round(gain * (1 - tax * 1.04)));

  it('taxes both sides of /cashpark by the same rules', async () => {
    const typed = await run('/cashpark 1000000 6.5 20');
    expect(typed.card?.headline).toContain(`₹${after(65_000, 0.125)}`);
    expect(typed.card?.headline).toContain(`₹${after(65_000, 0.2)}`);
    const plain = await run('/cashpark');
    expect(text(plain)).toMatch(/example|assum/i);
  });

  it('reads one small figure in /tergap as the cost gap', async () => {
    expect((await run('/tergap 10000 20 0.75')).card?.headline).toContain('gap of 0.75 points');
    expect((await run('/tergap 25000 15 10')).card?.sub).toContain('at 10% a year against');
  });
});

describe('the rupee and the world', () => {
  it('converts both ways, the dirham included', async () => {
    const { aedInr, eurInr } = feeds.fx as unknown as Record<string, number>;
    expect((await run('/fx 100 aed')).card?.headline).toContain(`₹${inIndia(Math.round(aedInr * 100))}`);
    expect((await run('/fx 5000 rupees to euro')).card?.headline).toContain(`${(5000 / eurInr).toFixed(2)} euros`);
    expect((await run('/fx zzqx')).card && text(await run('/fx zzqx'))).toContain('zzqx');
  });

  it('gives growth and inflation with their ten-year averages, and claims no fetch', async () => {
    for (const [cmd, rows] of [['/gdp', feeds.worldBank!.gdp], ['/inflation', feeds.worldBank!.cpi]] as const) {
      const all = [...rows].sort((a, b) => Number(a.year) - Number(b.year));
      const last = all[all.length - 1];
      const ten = all.slice(-10).reduce((a, r) => a + r.value, 0) / 10;
      const card = await run(cmd);
      // The newest month of inflation leads while the yearly figures stop before its year.
      const newer = cmd === '/inflation' && LATEST_CPI.year > Number(last.year);
      expect(card.card?.headline).toContain(newer ? `${LATEST_CPI.rate}% higher in ${LATEST_CPI.month}` : `${Math.abs(last.value).toFixed(2)}% in ${last.year}`);
      if (newer) expect(card.card?.sub).toContain(`${Math.abs(last.value).toFixed(2)}% in ${last.year} as a whole`);
      expect(card.card?.sub).toContain(`${ten.toFixed(2)}%`);
      expect(card.provenance?.origin).toBe('dataset');
      expect(abroad()).toEqual([]);
      const old = all[all.length - 5];
      expect((await run(`${cmd} ${old.year}`)).card?.headline).toContain(`${Math.abs(old.value).toFixed(2)}% in ${old.year}`);
    }
  });

  it('says first that a price is not updated, and dates the one it recorded', async () => {
    for (const id of ['global', 'globalheat', 'commodities', 'crypto', 'yields', 'yieldcurve', 'crudeinr', 'usindia', 'emvsindia']) {
      const card = await run(`/${id}`);
      expect(card.card?.headline, id).toMatch(/not (?:updated|held)/);
      expect(card.card?.sub, id).toMatch(/\d{1,2} [A-Z][a-z]{2} 20\d\d/);
      expect(card.provenance?.origin, id).toBe('dataset');
    }
  });

  it('quotes only the recorded price that was asked for', async () => {
    const gold = (await run('/commodities gold')).card!.sub!;
    expect(gold).toMatch(/Gold \$/);
    expect(gold).not.toMatch(/crude \$/);
  });
});

describe('plain questions about these cards', () => {
  const QUESTIONS = `
what is the nav of sbi small cap fund => /fund sbi small cap
best small cap funds => /mfrank small cap
best mutual funds => /mfcat
what is india vix => /vix
which stocks are in fno ban => /foban
when is nifty expiry => /expiries NIFTY
next bank nifty expiry date => /expiries BANKNIFTY
max pain of bank nifty => /maxpain BANKNIFTY
put call ratio of nifty => /pcr NIFTY
reliance option chain => /optionchain RELIANCE
us bond yields => /yields
100 dollars in rupees => /fx 100 dollars in rupees
dirham rate => /fx dirham
is bitcoin up => /crypto
india forex reserves => /reserves
sovereign gold bond price => /sgb
gold etf price => /etfs gold
gold price today => /gold
gold vs silver => /goldsilver
are fiis short => /partoi
fii data today => /fiidii
what is max pain => /maxpain NIFTY
what is bitcoin => none
tax on crypto => none
funds holding reliance => none`.trim().split('\n').map((l) => l.split(' => '));

  it('open the card that answers them', () => {
    for (const [asked, command] of QUESTIONS) expect(planQuery(asked, ctx.ontology)?.steps[0].command ?? 'none', asked).toBe(command);
  });

  it('carry an amount through to the sum', async () => {
    expect((await run('/fx 100 dollars in rupees')).card?.headline).toContain(`₹${inIndia(Math.round((feeds.fx as unknown as Record<string, number>).usdInr * 100))}`);
  });
});

describe('the badge on a card', () => {
  const at = Date.parse('2027-01-02T03:10:00Z');
  const badge = (dataDate: string) => resolveProvenanceState({ origin: 'dataset', dataDate, nowMs: at }).topRightBadge;

  it('speaks of a market close only on a day the market closed', () => {
    expect(badge('2027-01-01')).toContain('Market Close: 1 Jan');
    expect(badge('2027-01-02')).toBe('Data of 2 Jan');
    expect(badge('2025-12-31')).toContain('31 Dec 2025');
  });
});

describe('the move options allow for', () => {
  const expiry = (strike: number, call: number, put: number) => ({ strikes: [[strike, 0, 0, call, 0, 0, put]] }) as unknown as Parameters<typeof impliedMove>[0];

  it('is the cost of the call and the put when their strike is the price', () => {
    expect(impliedMove(expiry(100, 4, 4), 100)).toBeCloseTo(8, 4);
  });
  it('leaves out what the straddle costs only because its strike is off the price', () => {
    // LLOYDSME on 1 Jan 2027: closed at 1,453.1, and 1,500 is the nearest strike where both traded.
    expect(impliedMove(expiry(1500, 42.35, 77.65), 1453.1)).toBeCloseTo(7.84, 2);
  });
  it('is not given when the straddle costs no more than that distance', () => {
    expect(impliedMove(expiry(120, 0.5, 19), 100)).toBeNull();
  });
});
