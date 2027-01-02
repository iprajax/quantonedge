import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROFILE } from '../core/personalization';
import { checkAlert } from '../core/priceAlerts';
import { stocksInSentence } from '../core/sentenceStocks';
import { StockOntology } from '../core/stockOntology';
import { MAX_NOTES } from '../core/storage';
import { parseUniverseData } from '../core/universeLoader';
import { toWebCatalog } from '../core/webCatalog';
import type { CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { planQuery } from './planner';
import { runTerminalCommand, type RunContext } from './terminalEngine';

const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/data', f), 'utf8')) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const panel = read<MarketPanelData>('market_panel.json');
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
ontology.registerUniverse(universe);
const ctx = (over: Partial<RunContext> = {}): RunContext => ({ catalog, panel, feeds: read<LiveFeedsData>('live_feeds.json'), ontology, universe, packIndex: read('pack_index.json'), watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE, ...over });
const run = async (cmd: string, over?: Partial<RunContext>): Promise<CardPayload> => (await runTerminalCommand(cmd, ctx(over))).card;
const first = (q: string, active?: string) => planQuery(q, ontology, DEFAULT_PROFILE, active)?.steps[0].command ?? 'none';
const note = (q: string, active?: string) => planQuery(q, ontology, DEFAULT_PROFILE, active)?.caution ?? '';
const table = (rows: string) => rows.trim().split('\n').map((l) => l.trim().split(' => ') as [string, string]);

describe('Plain sentences open the card that answers them', () => {
  it.each(table(`
    add ITC to my watchlist => /watch add ITC
    remove TCS from my watchlist => /watch remove TCS
    clear my watchlist => /watch remove all
    show my watchlist => /watch
    alert me when SBIN goes above 1200 => /alert SBIN above 1200
    tell me when reliance falls below 1100 => /alert RELIANCE below 1100
    alert me if tcs drops 5% => /alert TCS moves 5
    set an alert for TCS at 3500 => /alert TCS 3500
    show my alerts => /alert
    remember that I like dividend stocks => /remember I like dividend stocks
    show my notes => /memory
    delete all my chats => /answer chats
    is my data safe => /answer data
    who are you => /answer about
    my name is Asha => /answer saved Name: Asha`))('saved things: %s', (q, command) => expect(first(q)).toBe(command));

  it.each(table(`
    how much to invest monthly to get 50 lakh in 10 years => /goal 5000000 0 12% 10y
    monthly sip for 2 crore in 20 years => /goal 20000000 0 12% 20y
    how much sip for 50 lakh => /goal 5000000 0 12% 10y
    how much should I save every month for 20 lakh in 5 years => /goal 2000000 0 12% 5y
    sip of 5000 for 10 years => /sip 5000 12 10
    5000 per month for 10 years how much will i get => /sip 5000 12 10
    step up sip 10000 for 20 years => /stepup 10000 10% 12% 20y
    fd of 5 lakh for 3 years => /fd 500000 3y
    swp of 50000 from 1 crore => /swp 10000000 50000
    how long will 50 lakh last if I withdraw 40000 a month => /swp 5000000 40000
    what will 10 lakh be in 20 years at 10% => /grow 1000000 10% 20y
    how much corpus for 80000 monthly expense => /fire 80000
    liquid fund vs fd => /cashpark
    tax on 50000 profit from shares sold in 6 months => /tax 50000 6 months
    tax if i sell shares after 8 months with 1 lakh profit => /tax 100000 8 months
    intraday profit tax 50000 => /tax 50000 slab 30%
    loss of 50000 in shares tax => /tax 50000 loss
    do i pay tax on dividends => /answer dividend-tax`))('money: %s', (q, command) => expect(first(q)).toBe(command));

  it.each(table(`
    stocks with rsi below 30 => /oversold
    shares with pe under 20 => /find p/e below 20
    bank stocks with high dividend yield => /find high dividend yield Banking
    largest stocks by market cap => /find market value above 1 lakh crore
    stocks with high roe => /answer accounts roe
    stock below 52 week low => /highs
    auto stocks near 52 week high => /newhighs Auto
    top losers of the week => /movers losers 1w
    top gainers this month => /movers gainers 1m
    biggest losers in the nifty 50 => /movers Nifty 50 losers
    top losers in pharma => /movers Pharma losers
    aaj konse stocks upar gaye => /movers gainers
    most active stocks => /active
    which stock will go up tomorrow => /movers
    which ipo listed below issue price => /ipogains
    how many ipos in december => /listings
    what is in nifty 50 => /constituents Nifty 50
    us market today => /global
    google share price => /answer abroad google
    difference between nse and bse => /answer exchanges
    bse vs nse => /answer exchanges
    bse share price => /quote BSE`))('the market: %s', (q, command) => expect(first(q)).toBe(command));

  it.each(table(`
    nifty 1 year return => /returns NIFTY 1y
    nifty 1 week chart => /chart NIFTY 1w
    tcs vs nifty 1 year => /returns TCS 1y
    buy 100 shares of sbi at 1000 what is profit => /move 0 SBIN 100 1000
    sbi lot size => /lotvalue SBIN
    fii holding in reliance => /shareholding RELIANCE
    what does zomato do => /profile ETERNAL
    1 lakh in reliance 5 years ago => /lumpsum RELIANCE 100000 5y
    is tcs risky => /var TCS
    bank nifty kaha hai => /quote BANKNIFTY
    midcap nifty => /quote Nifty Midcap Select`))('one share or index: %s', (q, command) => expect(first(q)).toBe(command));

  it('says in the first line when a figure is not held here', () => {
    for (const [q, what] of [['book value of reliance', 'book value'], ['face value of sbi', 'face value']]) expect(note(q), q).toMatch(new RegExp(`^We do not have .*${what}`));
    expect(note('how much did fii sell in december')).toContain('latest session only');
    expect(first('sbi pe kya news hai')).toBe('none');
    for (const [q, command] of [['reliance pe ratio', '/peband RELIANCE'], ['eps of tcs', '/epstrend TCS'], ['market cap of reliance', '/snapshot RELIANCE'], ['debt of vodafone idea', '/wacc IDEA'], ['tcs profit', '/flow TCS'], ['profit margin of tcs', '/margintrend TCS'], ['sales growth of itc', '/salesgrowth ITC'], ['when are tcs results', '/results TCS'], ['itc dividend date', '/events ITC'], ['dividend yield of itc', '/divyield ITC']]) expect.soft(first(q), q).toBe(command);
  });

  it('takes a follow-up to be about the stock of the answer above, and says so', () => {
    expect(first('and its dividend', 'SBIN')).toBe('/divhistory SBIN');
    expect(first('aur uska rsi', 'SBIN')).toBe('/rsi SBIN');
    expect(first('what are its risks', 'SBIN')).toBe('/var SBIN');
    expect(note('what are its risks', 'SBIN')).toMatch(/^For State Bank of India, from the answer above\./);
    expect(first('top gainers today', 'SBIN')).toBe('/movers gainers');
    expect(first('how is the stock market today', 'SBIN')).toBe('/pulse');
  });
});

describe('Names that are not one listed company', () => {
  it('asks which one, or says there is none', async () => {
    expect(first('reliance retail share price')).toBe('/which reliance retail');
    expect(first('paytm or phonepe')).toBe('/which phonepe');
    expect(first('birla share price')).toBe('/which birla');
    expect(first('ambani company share price')).toBe('/which ambani');
    expect(stocksInSentence('icici prudential share price', ontology).unclear[0].options).toEqual(expect.arrayContaining(['ICICILIFE', 'ICICIAMC']));
    const retail = await run('/which reliance retail');
    expect(retail.card?.headline).toContain('not listed on its own');
    expect(retail.card?.sub).toContain('part of Reliance Industries');
    expect((await run('/which phonepe')).card?.headline).toContain('not listed on NSE or BSE');
  });

  it('reads brand names and small slips, and offers the nearest name for the rest', async () => {
    expect(first('mamaearth share price')).toBe('/quote HONASA');
    expect(first('asain paints share price')).toBe('/quote ASIANPAINT');
    expect(first('wirpo price')).toBe('/which wirpo');
    expect((await run('/which wirpo')).card?.sub).toBe('Did you mean Wipro?');
  });

  it('does not take a length of time for the number in a fund name', () => {
    expect(stocksInSentence('nifty 1 month return', ontology).stocks).toEqual([]);
  });
});

describe('The watchlist', () => {
  it('adds and removes stocks through the page, and says what happened', async () => {
    const onWatch = vi.fn();
    const added = await run('/watch add ITC and sbi', { watchlist: ['TCS'], onWatch });
    expect(onWatch).toHaveBeenCalledWith(['ITC', 'SBIN'], true);
    expect(added.card?.headline).toBe('ITC and SBIN added to your watchlist');
    expect(added.card?.sub).toContain('3 stocks');
    const gone = await run('/watchlist remove TCS', { watchlist: ['TCS', 'ITC'], onWatch });
    expect(onWatch).toHaveBeenLastCalledWith(['TCS'], false);
    expect(gone.card?.headline).toBe('TCS taken off your watchlist');
  });

  it('claims no change where there was none', async () => {
    const onWatch = vi.fn();
    expect((await run('/watch add ITC', { watchlist: ['ITC'], onWatch })).card?.headline).toBe('ITC is already in your watchlist');
    expect((await run('/watch remove TCS', { watchlist: ['ITC'], onWatch })).card?.headline).toBe('TCS is not in your watchlist');
    expect((await run('/watch add zzqqx', { onWatch })).error).toContain('zzqqx');
    expect(onWatch).not.toHaveBeenCalled();
    expect((await run('/watch add ITC')).card?.headline).toBe('Your watchlist was not changed');
  });

  it('follows a stock whose code has changed', async () => {
    const [old, now] = Object.entries(universe.renamed).find(([, code]) => universe.bySymbol.has(code) && panel.stocks[code])!;
    const alert = { id: '1', symbol: old, op: 'above' as const, value: 1, createdAt: Date.now() };
    expect(checkAlert(alert, panel, universe).last?.close).toBeGreaterThan(0);
    const list = await run('/alert', { alerts: [alert] });
    expect(JSON.stringify(list.card)).toContain(`${now} above`);
    const onWatch = vi.fn();
    await run(`/watch remove ${now}`, { watchlist: [old], onWatch });
    expect(onWatch).toHaveBeenCalledWith([old], false);
  });
});

describe('Alerts, notes and lists over time', () => {
  it('takes the side of the last close when an alert has no direction', async () => {
    const close = universe.bySymbol.get('SBIN')!.close;
    expect((await run(`/alert SBIN ${Math.round(close * 2)}`)).card?.headline).toContain('SBIN above');
    expect((await run(`/alert SBIN ${Math.round(close / 2)}`)).card?.headline).toContain('SBIN below');
  });

  it('does not say a note was saved when there was no room for it', async () => {
    const full = Array.from({ length: MAX_NOTES }, (_, i) => ({ id: String(i), text: `note ${i}`, source: 'chat', createdAt: 0 }));
    expect((await run('/answer saved Name: Asha', { memories: full as never })).card?.headline).toContain('Not saved');
    expect((await run('/answer saved Name: Asha')).card?.headline).toBe('Saved: Name: Asha');
  });

  it('ranks movers over the time asked for', async () => {
    const week = await run('/movers losers 1w');
    expect(week.card?.kicker).toContain('Over 1 week');
    const table = week.card!.blocks.find((b) => b.type === 'table') as { rows: { cells: string[] }[] };
    const [sym, , , move] = table.rows[0].cells;
    const closes = panel.stocks[sym].close.filter((c) => c != null);
    const change = (closes[closes.length - 1] / closes[closes.length - 6] - 1) * 100;
    expect(Number(move.replace('−', '-').replace(/[%+]/g, ''))).toBeCloseTo(change, 1);
    expect((await run('/movers Pharma losers 1m')).card?.sub).toContain('Pharma');
  });
});
