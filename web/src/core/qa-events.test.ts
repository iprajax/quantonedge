import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askDesk, clientName } from '../term/desks/askDesk';
import { EVENT_COMMANDS, eventsDesk } from '../term/desks/events';
import { dateIn, marketEvents, stories, termsOf } from '../term/desks/eventsData';
import { snapOf } from '../term/kit';
import { planQuery } from '../term/planner';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CardBlock, CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { allDeals } from './deals';
import { DEFAULT_PROFILE } from './personalization';
import { StockOntology } from './stockOntology';
import { parseUniverseData } from './universeLoader';
import { toWebCatalog } from './webCatalog';

const dataDir = path.resolve(__dirname, '../../public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const feeds = read<LiveFeedsData>('live_feeds.json');
const panel = read<MarketPanelData>('market_panel.json');
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
ontology.registerUniverse(universe);
const ctx: RunContext = { catalog, panel, feeds, packIndex: {}, ontology, universe, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
const run = async (cmd: string, over: Partial<RunContext> = {}): Promise<CardPayload> => (await runTerminalCommand(cmd, { ...ctx, ...over })).card;
const words = (c: CardPayload) => JSON.stringify([c.card, c.summary, c.error]);

/** A small feed of its own, read as if it were noon on Saturday 2 January 2027. */
const NOON = Date.parse('2027-01-02T12:00:00+05:30');
const item = (kind: string, title: string, summary = '', pubDate = '2027-01-01') => ({ kind, source: kind, title, summary, pubDate, link: `https://example.com/${encodeURIComponent(title)}` });
const deal = (symbol: string, client: string, buy: boolean, valueCr: number, kind = 'Bulk') => ({ date: '01-JAN-2027', symbol, company: symbol, client, buy, qty: valueCr * 1e5, price: 100, valueCr, kind });
const pinned: RunContext = {
  ...ctx,
  // No board meetings or dividends but those of this feed; qa-lists.test.ts reads NSE's own lists.
  dated: { meetings: [], asOf: '2027-01-02', paid: null },
  feeds: {
    ...feeds,
    generatedAt: '2027-01-02T00:09:00Z',
    deliveryDate: '2027-01-01',
    ipo: undefined,
    foBan: { date: '04-JAN-2027', symbols: ['SAIL'] },
    holidays: [{ date: '2027-01-26', name: 'Republic Day' }, { date: '2027-03-06', name: 'Mahashivratri' }, { date: '2027-03-22', name: 'Holi' }],
    fiidii: [{ category: 'DII', date: '01-Jan-2027', buyValue: '100', sellValue: '300', netValue: '-200' }, { category: 'FII/FPI', date: '01-Jan-2027', buyValue: '50', sellValue: '20', netValue: '30' }],
    filings: [
      item('Corporate Action', 'ITC Limited - Ex-Date: 07-Jan-2027', 'SERIES:EQ |PURPOSE:INTERIM DIVIDEND - RS 6.50 PER SHARE |FACE VALUE:1 |RECORD DATE:07-Jan-2027'),
      item('Corporate Action', 'Wipro Limited - Ex-Date: 01-Jan-2027', 'SERIES:EQ |PURPOSE:BONUS 1:2 |FACE VALUE:2'),
      item('Board Meeting', 'Asian Paints Limited (ASIANPAINT): board meeting on 19 Jan 2027', 'Financial Results This is to inform you that a meeting will consider the audited financial results'),
      item('Board Meeting', 'Titan Company Limited (TITAN): board meeting on 05 Jan 2027', 'Fund Raising To consider raising of funds by QIP'),
      item('NSE Filing', 'Asian Paints Limited (ASIANPAINT)', 'Board Meeting Intimation ASIAN PAINTS LIMITED has informed the Exchange about Board Meeting to be held on 19-Jan-2027 to consider the financial results'),
      item('NSE Filing', 'Cipla Limited (CIPLA)', 'Trading Window CIPLA : trading window closed from 01-Jan-2027'),
      item('NSE Filing', 'Siemens Limited (SIEMENS)', 'Bagging/Receiving of orders/contracts SIEMENS LIMITED has informed the Exchange about Bagging/Receiving of orders/contracts'),
      item('NSE Filing', 'NTPC Limited (NTPC)', 'Awarding of order(s)/contract(s) NTPC LIMITED has informed the Exchange about Awarding of order(s)/contract(s)'),
      item('BSE Notice', 'Applicability of Graded Surveillance Measure (GSM)'),
      item('NSE Circular', 'Listing of Equity Shares of Example Limited (IPO)'),
    ],
    official: [
      { ...item('x', 'Removal of Additional Disclosure Framework'), source: 'SEBI', link: 'https://www.sebi.gov.in/legal/circulars/jan-2027/a.html' },
      { ...item('x', 'Adjudication Order in the matter of Example Brokers'), source: 'SEBI', link: 'https://www.sebi.gov.in/enforcement/orders/jan-2027/b.html' },
    ],
    news: [
      { title: 'Avenue Supermarts to declare December quarter earnings on January 9', link: 'https://example.com/n1', source: 'Example Wire', pubDate: '2027-01-01T15:52:00Z', summary: '' },
      { title: 'Siemens bags order worth ₹600 crore from Indian Railways', link: 'https://example.com/n2', source: 'Other Wire', pubDate: '2027-01-01T05:00:00Z', summary: '' },
      { title: 'Nifty ends lower on first trading day', link: 'https://example.com/n3', source: 'Example Wire', pubDate: '2027-01-01T10:30:00Z', summary: '' },
    ],
    bulkDeals: [deal('ITC', 'ALPHA TRADING LLP', true, 100), deal('ITC', 'ALPHA TRADING LLP', false, 99), deal('TITAN', 'BETA FUND', true, 40), deal('TITAN', 'ALPHA TRADING LLP', false, 5)],
    blockDeals: [deal('WIPRO', 'GAMMA HOLDINGS', false, 250, 'Block'), deal('WIPRO', 'DELTA MUTUAL FUND', true, 250, 'Block')],
  },
};
const at = async (cmd: string, c = pinned) => {
  const [id, ...arg] = cmd.slice(1).split(' ');
  return (await eventsDesk(id, arg.join(' '), c, NOON))!;
};
const headline = async (cmd: string) => (await at(cmd)).card?.headline || '';
const rowsOf = (c: CardPayload, title: RegExp) => c.card!.blocks.flatMap((b) => (b.type === 'rows' && title.test(b.title || '') ? b.rows : []));
const viz = (c: CardPayload, name: string) => c.card!.blocks.find((b): b is CardBlock & { type: 'viz' } => b.type === 'viz' && b.viz === name);

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = path.join(dataDir, String(input).split('/data/')[1]?.split('?')[0] || '-');
    return fs.existsSync(file) ? new Response(fs.readFileSync(file)) : new Response('', { status: 404 });
  });
});
afterEach(() => vi.restoreAllMocks());

describe('dates in the notices', () => {
  it('reads the day and the terms, and invents neither', () => {
    expect(['13-Jan-2027', 'on Tuesday, 19th January 2027', 'January 18, 2027', 'soon', 'Jan 2027'].map(dateIn)).toEqual(['2027-01-13', '2027-01-19', '2027-01-18', null, null]);
    expect(termsOf('BONUS 1:2').bonus).toEqual([1, 2]);
    expect(termsOf('FACE VALUE SPLIT (SUB-DIVISION) - FROM RS 10/- PER SHARE TO RS 2/- PER SHARE').split).toEqual([10, 2]);
    expect(termsOf('INTERIM DIVIDEND - RS 6.50 PER SHARE').what).toBe('interim dividend of ₹6.50 a share');
    expect(termsOf('DIVIDEND').what).toContain('amount not given');
  });

  it('makes an event of a dated notice only, and one of two notices for the same meeting', () => {
    const events = marketEvents(pinned).filter((e) => e.basis !== 'holiday');
    expect(events.map((e) => [e.date, e.sym, e.kinds[0], e.basis])).toEqual([
      ['2027-01-01', 'WIPRO', 'Bonus', 'ex'],
      ['2027-01-05', 'TITAN', 'Fund raising', 'board'],
      ['2027-01-07', 'ITC', 'Dividend', 'ex'],
      ['2027-01-09', 'DMART', 'Results', 'news'],
      ['2027-01-19', 'ASIANPAINT', 'Results', 'board'],
    ]);
  });

  it("finds every dated notice of today's feed", () => {
    const events = marketEvents(ctx);
    const DATED = /Ex-Date:\s*(\d\d)-(\w{3})-(\d{4})/i;
    for (const f of feeds.filings.filter((x) => x.kind === 'Corporate Action' && DATED.test(x.title))) {
      const [, d, mon, y] = DATED.exec(f.title)!;
      const iso = new Date(`${d} ${mon} ${y} 12:00 UTC`).toISOString().slice(0, 10);
      expect(events.some((e) => e.basis === 'ex' && e.date === iso && e.link === f.link), f.title).toBe(true);
    }
  });
});

describe('what is coming up', () => {
  it('/calendar counts the next 7 days and keeps the rest apart', async () => {
    const card = await at('/calendar');
    expect(card.card?.headline).toBe('3 events in the next 7 days');
    expect(rowsOf(card, /next 7 days/).map((r) => r.title)).toEqual(['Titan Company', 'ITC', 'Avenue Supermarts']);
    expect(rowsOf(card, /After that/).map((r) => r.value)).toEqual(['Tue 19 Jan', 'Tue 26 Jan']);
  });

  it('/results answers for the day, the company or the sector typed', async () => {
    expect(await headline('/results tomorrow')).toBe('No company has a results date listed for tomorrow, Sunday 3 January');
    expect(await headline('/results 19 jan')).toBe('1 company has a results date on Tuesday 19 January');
    expect(await headline('/results ASIANPAINT')).toContain('reports results on Tuesday 19 January 2027');
    const reported = await at('/results DMART');
    expect(reported.card?.headline).toContain('Saturday 9 January 2027');
    expect(reported.card?.sub).toContain("NSE's notice of it is not in the feed");
    expect(words(await at('/results SBIN'))).toMatch(/has not given a date for its next results.*Last filed: interest earned ₹[\d,]+ Cr, profit ₹[\d,]+ Cr/);
  });

  it('/exdates gives the last day to own the share', async () => {
    const card = await at('/exdates');
    expect(card.card?.headline).toBe('1 ex-date coming up');
    expect(rowsOf(card, /Coming up/)[0].sub).toContain('at the close of Wed 6 Jan');
    expect(await headline('/corpactions split')).toMatch(/^No stock split ex-date|^No split ex-date/);
  });

  it('/boardcal and /boardmeets list board meetings only', async () => {
    for (const cmd of ['/boardcal', '/boardmeets']) expect(await headline(cmd), cmd).toBe('2 board meetings coming up');
    expect(await headline('/boardcal results')).toBe('1 board meeting on results coming up');
  });

  it("shows a stock's next event on its own price card", async () => {
    const next = marketEvents(ctx).find((e) => e.sym && e.basis !== 'ipo' && e.date >= new Date().toISOString().slice(0, 10) && panel.stocks[e.sym]);
    if (!next) return;
    expect(rowsOf(await run(`/quote ${next.sym}`), /Coming up/).length).toBeGreaterThan(0);
  });

  it('/holidays counts trading days from the holiday list, for a month or a festival too', async () => {
    const card = (await askDesk('holidays', '', pinned, NOON))!;
    const days = (viz(card, 'netbars')!.data.items as { label: string; value: number }[]).map((i) => i.value);
    const shut = new Set(pinned.feeds.holidays!.map((h) => h.date));
    const weekdays = Array.from({ length: 365 }, (_, i) => new Date(Date.UTC(2027, 0, i + 1))).filter((d) => d.getUTCDay() % 6 !== 0 && !shut.has(d.toISOString().slice(0, 10)));
    expect(days).toEqual(Array.from({ length: 12 }, (_, m) => weekdays.filter((d) => d.getUTCMonth() === m).length));
    expect((await askDesk('holidays', 'march', pinned, NOON))!.card?.headline).toBe('The market shuts on 1 weekday in March 2027');
    expect((await askDesk('holidays', 'holi', pinned, NOON))!.card?.headline).toBe('Holi: Monday 22 March 2027, market closed');
    expect((await askDesk('holidays', '2026', pinned, NOON))!.card?.headline).toContain("2026 holiday list is not in the website's data");
    expect(words(await run('/holidays'))).not.toContain('Archived reference');
  });
});

describe('splits and bonuses of the past', () => {
  it('/splits and /bonuses list every one in the ledger of the last 12 months', async () => {
    const actions = read<{ applied: { symbol: string; exDate: string; text: string }[] }>('corporate_actions.json').applied;
    const made = (re: RegExp) => actions.filter((a) => a.exDate >= '2026-01-02' && a.exDate <= '2027-01-02' && re.test(a.text)).length;
    expect(await headline('/bonuses')).toMatch(new RegExp(`^${made(/bonus/i)} bonus issues in the last 12 months`));
    expect(await headline('/splits')).toMatch(new RegExp(`^${made(/spl\w*t|sub-?\s?division|consol/i)} splits in the last 12 months`));
  });
});

describe('filings', () => {
  it('gives each command its own subject', async () => {
    expect(rowsOf(await at('/orderwins'), /Filed/).map((r) => r.title)).toEqual(['Siemens']);
    expect(words(await at('/orderwins'))).toContain('Given out');
    expect(rowsOf(await at('/fundraise'), /Boards/).map((r) => r.title)).toEqual(['Titan Company']);
    expect(await headline('/mna')).not.toContain('Siemens');
    expect(words(await at('/radar'))).toContain('Left out as routine: Cipla');
    expect(rowsOf(await at('/bse'), /BSE/).map((r) => r.title)).toEqual(['Applicability of Graded Surveillance Measure (GSM)']);
    expect(words(await at('/regmap'))).toContain('Graded Surveillance');
  });

  it("/sebi shows SEBI's own releases, by type", async () => {
    expect(await headline('/sebi')).toMatch(/^2 SEBI releases/);
    expect(await headline('/sebi circulars')).toMatch(/^1 SEBI circular\b/);
    const real = await run('/sebi');
    const sebi = feeds.official!.filter((o) => o.source === 'SEBI');
    if (sebi.length > 1) expect(real.card?.headline).toContain(`${sebi.length} SEBI releases`);
  });

  it('/filingrush counts by the hour only when the feed gives the hour', async () => {
    const filed = (pubDate: string) => [{ title: 'State Bank of India', link: 'https://nsearchives.nseindia.in/corporate/SBIN_1.pdf', source: 'NSE Filing', pubDate, summary: 'Press Release |SUBJECT: Press Release', kind: 'NSE Filing' }];
    expect((await run('/filingrush', { feeds: { ...feeds, filings: filed('2026-12-11T05:40:00Z') } })).card?.headline).toMatch(/^One company filing came in, at .*11:10 am/);
    expect((await run('/filingrush', { feeds: { ...feeds, filings: filed('2026-12-11') } })).card?.headline).toContain("not in the website's data");
  });

  it('says plainly what is not in the data, and never shows deals as insider trades', async () => {
    for (const cmd of ['/insidermap', '/insidernet', '/promoterbuys', '/pitmix']) {
      const card = await run(cmd);
      expect(card.card?.headline, cmd).toContain("not in the website's data");
      for (const d of allDeals(feeds).slice(0, 5)) expect(words(card), cmd).not.toContain(d.client);
    }
  });

  it('/riskflags and /redflags name the sign a stock really shows', async () => {
    expect(await headline('/riskflags SAIL')).toMatch(/^NSE has \d flags? on .*F&O ban/);
    expect(words(await at('/redflags SAIL'))).toContain("On NSE's F&O ban list");
    const sbin = snapOf('SBIN', ctx)!;
    const below = sbin.last < sbin.sma200!;
    expect(words(await run('/redflags SBIN')).includes('below its average close of the last 200 sessions')).toBe(below);
  });
});

describe('bulk and block deals', () => {
  it('writes the names of clients without capitals and company endings', () => {
    expect(clientName('JUMP TRADING FINANCIAL INDIA PRIVATE LIMITED')).toBe('Jump Trading Financial India');
    expect(clientName('HRTI PVT LTD')).toBe('HRTI');
  });

  const real = allDeals(feeds);

  it('tells clients who kept shares from those who bought and sold the same', async () => {
    const card = await at('/dealers');
    expect(card.card?.sub).toContain('3 ended the day holding more or less');
    expect(rowsOf(card, /Ended the day/).map((r) => r.title)).not.toContain('Alpha Trading');
  });

  it('honours the stock, client, side and day typed', async () => {
    expect(await headline('/deals ITC')).toBe('2 bulk and block deals in ITC');
    expect(await headline('/deals gamma')).toContain('by Gamma Holdings');
    expect(await headline('/deals TITAN sell')).toBe('1 sale in Titan Company');
    expect(await headline('/deals SBIN')).toBe('No bulk or block deal in State Bank of India on 1 Jan 2027');
    expect(words(await at('/deals 15 dec'))).toContain('It holds one day, 1 Jan 2027');
    expect(words(await at('/deals xyzzy'))).toContain('\\"xyzzy\\" matches no stock');
  });

  it('/blocktape names no winner when both sides are the same trade', async () => {
    const card = await at('/blocktape');
    expect(card.card?.headline).toBe('₹250 Cr of Wipro changed hands in block deals');
    expect(words(card)).not.toMatch(/Net (?:Buy|Sell)/);
  });

  it("adds up today's deals as the feed gives them", async () => {
    if (!real.length) return;
    const total = real.reduce((t, d) => t + d.valueCr, 0);
    const shown = Number(/₹([\d,.]+) Cr/.exec((await run('/dealvalue')).card?.headline || '')?.[1].replace(/,/g, ''));
    expect(shown).toBeCloseTo(total, 0);
    const sides = new Map<string, { b: number; s: number }>();
    for (const d of real) {
      const x = sides.get(d.symbol) || { b: 0, s: 0 };
      const v = d.valueCr || (d.qty * d.price) / 1e7;
      sides.set(d.symbol, d.buy ? { ...x, b: x.b + v } : { ...x, s: x.s + v });
    }
    const uneven = [...sides.values()].filter((x) => Math.min(x.b, x.s) < 0.9 * Math.max(x.b, x.s));
    const bought = uneven.filter((x) => x.b > x.s).length;
    if (bought && bought < uneven.length) expect((await run('/dealside')).card?.headline).toContain(`buying ${bought} stock${bought === 1 ? '' : 's'} and selling ${uneven.length - bought}`);
  });

  it('says so on a day without deals', async () => {
    const calm = { ...pinned, feeds: { ...pinned.feeds, bulkDeals: [], blockDeals: [] } };
    for (const cmd of ['/deals', '/bulktape', '/blocktape', '/dealvalue', '/dealers', '/dealnet', '/dealheat', '/dealside', '/dealsankey', '/dealsize', '/dealrepeat']) {
      const card = await at(cmd, calm);
      expect(card.card?.headline, cmd).toMatch(/^No (?:bulk|block)/);
      expect(card.nothingToday, cmd).toBe(true);
    }
  });
});

describe('news', () => {
  it('lists the newest first, from every outlet', async () => {
    const at10 = stories(ctx).slice(0, 30).map((s) => s.at);
    expect(at10).toEqual([...at10].sort((a, b) => b - a));
    const rows = rowsOf(await at('/news'), /newest/i);
    expect(rows[0].title).toContain('Avenue Supermarts');
    expect(rows.map((r) => r.title)).toHaveLength(3);
  });

  it('reads the amount and the act from the headline', () => {
    const order = stories(pinned).find((s) => s.syms.includes('SIEMENS'))!;
    expect([order.kind, order.crore]).toEqual(['Orders won', 600]);
    expect(stories(pinned).find((s) => /Nifty ends/.test(s.title))!.kind).toBeNull();
  });

  it('/news for a company or an unknown word says what was found', async () => {
    expect(await headline('/news SIEMENS')).toBe('1 story about Siemens');
    expect(await headline('/news xyzzy')).toMatch(/^Nothing about "xyzzy"/);
    expect(await headline('/buzz SIEMENS')).toBe('Siemens is named in 1 of the latest 3 headlines');
  });
});

describe('the market report and yields', () => {
  it('/report gives the index close and the members that rose', async () => {
    const card = await run('/report');
    const nifty = panel.indices['Nifty 50'];
    expect(card.card?.headline).toContain(`closed at ${nifty.close.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
    const moves = panel.indexMembers!['Nifty 50'].map((s) => panel.stocks[s].close.filter((c): c is number => c != null).slice(-2));
    const fifty = (viz(card, 'breadthbar')!.data.rows as { label: string; up: number; down: number }[])[0];
    expect([fifty.label, fifty.up, fifty.down]).toEqual(['Nifty 50', moves.filter(([a, b]) => b > a).length, moves.filter(([a, b]) => b < a).length]);
  });

  it('/divyield gives the yield NSE publishes for an index, and what a share paid', async () => {
    expect((await run('/divyield')).card?.headline).toContain(`${panel.indices['Nifty 50'].dy!.toFixed(2)}%`);
    const { paid } = read<{ paid: Record<string, [string, string, number, number][]> }>('payouts.json');
    const { close } = panel.stocks.SBIN;
    const from = `${Number(panel.asOf.slice(0, 4)) - 1}${panel.asOf.slice(4)}`;
    const year = paid.SBIN.filter(([day]) => day > from && day <= panel.asOf).reduce((t, p) => t + p[3], 0);
    expect((await run('/divyield SBIN')).card?.headline).toBe(`State Bank of India paid ${((year / close[close.length - 1]!) * 100).toFixed(2)}% of its price in dividends over 12 months`);
  });

  it('/divleaders ranks the members by the period typed', async () => {
    const members = panel.indexMembers!['Nifty Dividend Opportunities 50'];
    const best = members.flatMap((s) => snapOf(s, ctx) || []).filter((s) => s.r3m !== null).sort((a, b) => b.r3m! - a.r3m!)[0];
    const card = await run('/divleaders 3M');
    expect(card.card?.headline).toContain('in three months');
    expect(card.summary).toContain(`${best.sym} `);
  });

  it('/fiidii says it holds one day when a week is asked for', async () => {
    expect(words(await at('/fiidii last week'))).toContain('The website holds one day of these totals, 1 Jan 2027');
    expect(await headline('/fiidii')).toContain('1 Jan 2027');
  });
});

describe('every command here', () => {
  it('answers for a large stock, a small one, an index, a wrong word and nothing', async () => {
    const small = [...universe.bySymbol.values()].find((u) => u.ex === 'BSE' && !panel.stocks[u.sym])!.sym;
    for (const id of EVENT_COMMANDS)
      for (const arg of ['', 'SBIN', small, 'nifty bank', 'xyzzy']) {
        const card = await run(`/${id} ${arg}`.trim());
        expect(Boolean(card.card?.headline || card.error), `/${id} ${arg}`).toBe(true);
        expect(words(card), `/${id} ${arg}`).not.toMatch(/undefined|NaN|\[object|Archived reference/);
        if (arg === 'xyzzy') expect(words(card), `/${id} ${arg}`).toMatch(/xyzzy/i);
      }
  }, 120_000);

  it('gives the results-season chart its bars as the chart reads them', async () => {
    const combo = viz(await at('/earnseason'), 'combo')!.data as { bars: string[]; lines: string[]; items: { bars: number[]; lines: number[] }[] };
    expect(combo.bars).toHaveLength(1);
    expect(combo.items.map((i) => [i.bars, i.lines])).toEqual([[[1], [1]], [[1], [2]]]);
  });

  it('adds up the funds of one house on a chart, and keeps their own rows', async () => {
    const funds = ['BIRCH RIVER GROWTH FUND SERIES I', 'BIRCH RIVER GROWTH FUND SERIES II'].map((c, i) => deal('TITAN', c, true, 20 + i));
    const card = await at('/dealers', { ...pinned, feeds: { ...pinned.feeds, bulkDeals: [...funds, deal('ITC', 'BETA FUND', false, 30)], blockDeals: [] } });
    const bars = viz(card, 'divbars')!.data.items as { label: string; value: number }[];
    expect(bars.map((b) => [b.label, b.value])).toEqual([['Birch River Growth (2)', 41], ['Beta Fund', -30]]);
    expect(rowsOf(card, /Ended the day/)).toHaveLength(3);
  });

  it('never dates a card later than the last close, which its badge names', async () => {
    const late = { ...pinned, feeds: { ...pinned.feeds, news: [{ ...pinned.feeds.news[0], pubDate: '2099-01-02T05:00:00Z' }] } };
    expect((await at('/news', late))._dataDate).toBe(panel.asOf);
  });

  it('a plain question leads to the command that answers it', () => {
    const asked: [string, string][] = [
      ['who is reporting results tomorrow', '/results tomorrow'],
      ['dividends this week', '/divcal this week'],
      ['upcoming splits', '/splits'],
      ['sebi circulars', '/sebi circulars'],
      ['which companies won orders', '/orderwins'],
      ['who bought cupid shares', '/deals CUPID'],
      ['board meetings next week', '/boardmeets next week'],
      ['irctc ex dividend date', '/events IRCTC'],
      ['is sail in f&o ban', '/foban sail'],
      ['is sail in the ban', '/riskflags sail'],
      ['market holidays in march', '/marketopen holidays march'],
    ];
    for (const [q, command] of asked) expect(planQuery(q, ontology)?.steps.map((s) => s.command), q).toEqual([command]);
    for (const q of ['what is a stock split', 'election results', 'bonus from my salary']) expect(planQuery(q, ontology), q).toBeNull();
  });
});
