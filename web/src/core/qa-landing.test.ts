import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CatalogData, LiveFeedsData, MarketPanelData } from '../types';
import { MODEL_PRESET_LIST } from '../ai/litertEngine';
import { DataTimeLine } from '../components/DataTimeLine';
import { FIRST_VISUALS, HERO_FAMILIES, visualsForTab } from '../components/HexVizHero';
import { LandingPage } from '../components/LandingPage';
import { WhatIfCalculator } from '../components/WhatIfCalculator';
import { marketBreadth, snapOf } from '../term/kit';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import { ALGO_COUNT } from './algoCount';
import { ALGO_FAMILIES, ALGO_LIBRARY } from './algoLibrary';
import { selectAlgosForQuery } from './algoRouter';
import { dataTime } from './dataTime';
import { ALGO_FAMILY_COUNT, MARKET_SCAN_DETECTORS, closesOver, croreText, withWeekday, type LandingCore } from './landingData';
import { setTradingHolidays } from './marketRefresher';
import { withoutRepeats, type KnowledgeScreen } from './knowledgeBank';
import { PLAYBOOK_ENTRIES } from './playbook';
import { niceDate } from './stockHistory';
import { DEFAULT_PROFILE } from './personalization';
import { STOCK_COUNT_FLOOR } from './stockCount';
import { StockOntology } from './stockOntology';
import { parseUniverseData } from './universeLoader';
import { toWebCatalog } from './webCatalog';
import { formatSignedInr, inHandAfterTax, sanitizeWebQuery } from './whatIfMath';

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
const data = <T,>(name: string) => JSON.parse(read(`public/data/${name}`)) as T;
const catalog = toWebCatalog(data<CatalogData>('catalog.json'));
const panel = data<MarketPanelData>('market_panel.json');
const feeds = data<LiveFeedsData>('live_feeds.json');
const core = data<LandingCore>('landing_core.json');

const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
const ctx: RunContext = {
  catalog,
  panel,
  feeds,
  packIndex: data('pack_index.json'),
  ontology,
  watchlist: [],
  alerts: [],
  profile: DEFAULT_PROFILE,
};

// The option and archive files are fetched when a command needs them; here they come from the same folder on disk.
beforeAll(() => {
  vi.stubGlobal('fetch', async (url: string) => {
    const file = path.resolve(process.cwd(), 'public', String(url).replace(/^\.\//, '').split('?')[0]);
    return fs.existsSync(file) ? new Response(fs.readFileSync(file)) : new Response('', { status: 404 });
  });
});
afterAll(() => vi.unstubAllGlobals());

const noop = () => {};
const landing = (props: object) =>
  renderToStaticMarkup(
    createElement(LandingPage, {
      catalog: null,
      core: null,
      panel: null,
      loadError: null,
      runCtx: null,
      theme: 'dark',
      llmStatus: { state: 'idle' } as never,
      onToggleTheme: noop,
      onLaunchTerminal: noop,
      onOpenPalette: noop,
      onOpenSettings: noop,
      onOpenSetup: noop,
      onOpenStrategies: noop,
      onTickerClick: noop,
      ...props,
    }),
  );
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const withCore = { core, panel: core as unknown as MarketPanelData, builtAt: core.generatedAt };

describe('landing data file', () => {
  it('carries the figures of the source files with their dates', () => {
    const { breadth, flows, fiiFutures, foBan, ipo } = core.facts!;
    const universe = data<{ asOf: string; fields: string[]; rows: unknown[][] }>('universe_latest.json');
    const [ex, chg, vol] = ['ex', 'chg', 'vol'].map((f) => universe.fields.indexOf(f));
    const nse = universe.rows.filter((r) => String(r[ex]).startsWith('NSE') && Number(r[vol]) > 0);
    expect(breadth).toEqual({
      date: universe.asOf,
      up: nse.filter((r) => Number(r[chg]) > 0).length,
      down: nse.filter((r) => Number(r[chg]) < 0).length,
      flat: nse.filter((r) => !Number(r[chg])).length,
    });
    // The /breadth card, which these figures open, counts the same way.
    const all = marketBreadth({ panel, feeds, universe: parseUniverseData(universe as never) }).all!;
    expect([all.rose, all.fell, all.unchanged]).toEqual([breadth!.up, breadth!.down, breadth!.flat]);
    const row = (re: RegExp) => (feeds.fiidii as unknown as { category: string; date: string; netValue: string }[]).find((x) => re.test(x.category))!;
    expect([flows!.fii, flows!.dii]).toEqual([Number(row(/FII/).netValue), Number(row(/DII/).netValue)]);
    expect(new Date(`${flows!.date}T00:00:00Z`).getTime()).toBe(new Date(`${row(/FII/).date} UTC`).getTime());
    const filed = JSON.parse(read('public/data/company/B2.json')) as { fields: string[]; companies: Record<string, (number | string | null)[][]> };
    const last = filed.companies.BSE.at(-1)!;
    expect(core.facts!.results).toMatchObject({ quarter: last[filed.fields.indexOf('end')], profitCr: last[filed.fields.indexOf('ownersProfit')] });
    expect(fiiFutures!.date).toBe(feeds.participantDate);
    expect(foBan!.symbols).toEqual(feeds.foBan!.symbols);
    expect(ipo!.stats).toEqual(feeds.ipo!.stats);
    const listed = new Set(feeds.ipo!.listed.map((x) => x.symbol));
    expect(ipo!.books.map((b) => b.symbol)).toEqual(feeds.ipo!.books.map((b) => b.symbol).filter((s) => !listed.has(s)));
  });

  it('counts charts and commands by the rule the app uses', () => {
    expect(core.counts).toMatchObject({
      visuals: catalog.visuals.length,
      commands: catalog.commands.length,
      strategies: PLAYBOOK_ENTRIES.length,
      // As the window and /screens count them: one of each rule.
      screens: withoutRepeats(data<{ screens: KnowledgeScreen[] }>('knowledge_bank.json').screens).length,
    });
  });
});

describe('when the data is from', () => {
  const at = (text: string) => Date.parse(text);
  // Friday's prices, built on Saturday morning. 26 January is a holiday.
  const friday = '2027-01-01';
  const built = '2027-01-02T05:20:18.888773+00:00';
  setTradingHolidays(['2027-01-26']);

  it('copies the time of the data build and the holidays into the landing file', () => {
    const version = data<{ generatedAt: string; holidays: string[] }>('data_version.json');
    expect(core.generatedAt).toBe(version.generatedAt);
    expect(core.holidays).toEqual(version.holidays);
  });

  it('states the day of the prices and the build time in Indian time', () => {
    expect(dataTime(friday, built, at('2027-01-03T09:00:00+05:30'))).toEqual({
      prices: 'Closing prices of Fri 1 Jan 2027',
      late: null,
      updated: 'data updated 2 Jan 2027, 10:50 am IST',
    });
    // Evening in UTC is already the next day in India.
    expect(dataTime(friday, '2027-01-01T18:45:00Z', at('2027-01-02T09:00:00+05:30')).updated).toBe('data updated 2 Jan 2027, 12:15 am IST');
    expect(dataTime(friday, '2027-01-01T06:30:00Z', at('2027-01-02T09:00:00+05:30')).updated).toBe('data updated 1 Jan 2027, 12:00 pm IST');
    expect(dataTime(friday, undefined, at('2027-01-03T09:00:00+05:30')).updated).toBeNull();
  });

  it('says so when a later trading day has closed, and not over a weekend or a holiday', () => {
    const late = (asOf: string, now: string) => dataTime(asOf, built, at(now)).late;
    expect(late(friday, '2027-01-04T18:30:00+05:30')).toBeNull();
    expect(late(friday, '2027-01-04T20:00:00+05:30')).toBe('older than the last trading day, Mon 4 Jan 2027');
    expect(late(friday, '2027-01-09T12:00:00+05:30')).toBe('older than the last trading day, Fri 8 Jan 2027');
    expect(late('2027-01-25', '2027-01-27T12:00:00+05:30')).toBeNull();
    expect(late('2027-01-25', '2027-01-28T12:00:00+05:30')).toBe('older than the last trading day, Wed 27 Jan 2027');
  });

  it('shows the same line on the landing page and the empty chat, from the data and not from the clock', () => {
    const { prices, updated } = dataTime(core.asOf, core.generatedAt);
    const page = textOf(landing(withCore));
    expect(page).toContain(prices);
    expect(page).toContain(`· ${updated}`);
    vi.useFakeTimers();
    try {
      const line = (now: string) => {
        vi.setSystemTime(at(now));
        return textOf(renderToStaticMarkup(createElement(DataTimeLine, { asOf: friday, builtAt: built }))).trim();
      };
      const text = 'Closing prices of Fri 1 Jan 2027 · data updated 2 Jan 2027, 10:50 am IST';
      expect(line('2027-01-02T12:00:00+05:30')).toBe(text);
      expect(line('2027-01-04T10:00:00+05:30')).toBe(text);
      expect(line('2027-01-05T10:00:00+05:30')).toMatch(/2027 ?, older than the last trading day, Mon 4 Jan 2027 · data updated 2 Jan 2027, 10:50 am IST$/);
    } finally {
      vi.useRealTimers();
    }
    expect(read('src/components/InChatOnboarding.tsx')).toContain('<DataTimeLine asOf={dataAsOf}');
  });
});

describe('landing page claims', () => {
  it('states what the market scan really runs', async () => {
    expect(selectAlgosForQuery('', panel, feeds).algos).toHaveLength(MARKET_SCAN_DETECTORS);
    expect(ALGO_FAMILIES).toHaveLength(ALGO_FAMILY_COUNT);
    const { card } = await runTerminalCommand('/anomalies', { ...ctx, universe: parseUniverseData(data('universe_latest.json')) });
    expect(card.summary).toContain(`Ran ${MARKET_SCAN_DETECTORS} of the ${ALGO_LIBRARY.length} detectors over ${core.counts!.scanStocks} NSE stocks`);
    const library = await runTerminalCommand('/algos', { ...ctx });
    expect(library.card.card?.headline).toBe(`${ALGO_LIBRARY.length} detectors in ${ALGO_FAMILY_COUNT} families`);

    const page = textOf(landing(withCore));
    expect(page).toContain(`runs ${MARKET_SCAN_DETECTORS} of them over ${core.counts!.scanStocks} NSE stocks on closing prices of ${niceDate(core.asOf)}`);
    expect(page).not.toMatch(/live anomaly|652 scan|zero backend|0 cloud|0 bytes|by physics|Qwen/i);
    expect(page).not.toMatch(/\b(we|our|us|D3)\b|improved|INFY|Infosys/i);
  });

  it('shows the last close and the IPO results with their date', () => {
    const page = textOf(landing(withCore));
    const nifty = panel.indices['Nifty 50'];
    expect(page).toContain(`Closing prices of ${withWeekday(panel.asOf)}`);
    expect(page).toContain(nifty.close.toLocaleString('en-IN', { maximumFractionDigits: 2 }));
    expect(page).toContain(croreText(core.facts!.flows!.fii));
    const main = feeds.ipo!.stats.Mainboard!;
    expect(page).toContain(`${main.aboveIssue} of ${main.count}`);
    expect(page).toContain(`More desks (${page.match(/Workstation (\d+) Desks/)![1]})`);
  });

  it('says plainly that Google Analytics and Google ads are used', () => {
    for (const text of [textOf(landing({})), read('index.html')]) {
      expect(text).toContain('Google Analytics');
      expect(text).toMatch(/Google (AdSense|ads)/);
    }
  });

  it('keeps the rounded numbers in the share tags at or below the real ones', () => {
    for (const text of [read('index.html'), read('public/manifest.webmanifest')]) {
      expect(text).toContain(`${STOCK_COUNT_FLOOR.toLocaleString('en-IN')}+ NSE and BSE stocks`);
      expect(text).toContain(`${ALGO_COUNT} anomaly detectors on closing prices`);
      expect(text).not.toMatch(/652 live|zero (cloud|server|backend)|0 bytes|1,012|429 /i);
    }
    expect(textOf(landing({}))).toContain(`${MODEL_PRESET_LIST.length} AI Models`);
  });

  it('has a share image of the size it declares', () => {
    const png = fs.readFileSync(path.resolve(process.cwd(), 'public/og-quantonedge.png'));
    const html = read('index.html');
    for (const [key, at] of [['width', 16], ['height', 20]] as const) {
      expect(html).toContain(`property="og:image:${key}" content="${png.readUInt32BE(at)}"`);
    }
  });

  it('does not wait for a font server and gives the browser bar one colour', () => {
    const html = read('index.html');
    expect(html).not.toMatch(/fonts\.(googleapis|gstatic)/);
    expect(html.match(/name="theme-color"/g)).toHaveLength(1);
    const css = read('src/styles/theme.css');
    for (const [, file] of css.matchAll(/url\('\.\.\/(assets\/fonts\/[^']+)'\)/g)) expect(fs.existsSync(path.resolve(process.cwd(), 'src', file))).toBe(true);
    expect(css.match(/@font-face/g)!.length).toBe(css.match(/font-display: swap/g)!.length);
  });
});

describe('prices that are not there', () => {
  const figures = /₹\s?\d|\d{2},\d{3}|[+−]\d+(\.\d+)?%/;

  it('shows no price before the data arrives, and says so when it fails', () => {
    const desk = (html: string) => textOf(html.slice(html.indexOf('kp-workstation-sec'), html.indexOf('kp-desks-sec')));
    expect(desk(landing({}))).toContain('Loading prices…');
    expect(desk(landing({}))).not.toMatch(figures);
    const failed = landing({ loadError: 'offline' });
    expect(desk(failed)).toContain('Prices could not load. Try again');
    expect(desk(failed)).not.toMatch(figures);
    expect(textOf(failed)).toContain('The chart library could not load. Try again');
    expect(textOf(landing({}))).toContain('Loading the chart library…');
    expect(textOf(landing({}))).not.toContain('No charts matched');
  });

  it('leaves the What-If panel empty until a real price is there', () => {
    const open = (p: MarketPanelData | null) => renderToStaticMarkup(createElement(WhatIfCalculator, { panel: p, theme: 'dark', onRunInTerminal: noop }));
    expect(textOf(open(null))).toContain('Loading price…');
    expect(textOf(open(null))).not.toMatch(/₹\s?\d|Send to Terminal/);
    const year = closesOver(panel.dates, panel.stocks.BSE.close, '1Y')!.points;
    const html = open(panel);
    expect(html).toContain(`value="${year[year.length - 1].c}"`);
    expect(html).toContain(`value="${year[0].c}"`);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Price move in percent"');
  });
});

describe('period returns', () => {
  it('counts back as the cards do', () => {
    for (const sym of Object.keys(core.stocks)) {
      const snap = snapOf(sym, { panel })!;
      for (const [tf, key] of [['1M', 'r1m'], ['3M', 'r3m'], ['6M', 'r6m'], ['1Y', 'r1y']] as const) {
        expect(closesOver(panel.dates, panel.stocks[sym].close, tf)!.returnPct, `${sym} ${tf}`).toBeCloseTo(snap[key]!, 6);
      }
    }
    // A year starts at the last close on or before the same date a year earlier.
    const dates = ['2025-12-31', '2026-01-02', '2026-06-01', '2027-01-01'];
    expect(closesOver(dates, [100, 200, 400, 300], '1Y')).toMatchObject({ returnPct: 200, points: [{ t: '2025-12-31', c: 100 }, {}, {}, {}] });
    expect(closesOver(dates, [null, 200, 400, 300], '1Y')!.points[0]).toEqual({ t: '2026-01-02', c: 200 });
    expect(closesOver(dates, [null, null, null, 300], '1Y')).toBeNull();
  });

  it('gives the same figure from the small file and the full one', () => {
    for (const sym of Object.keys(core.stocks)) {
      for (const tf of ['1M', '3M', '6M', '1Y'] as const) {
        const small = closesOver(core.dates, core.stocks[sym].close, tf)!;
        const full = closesOver(panel.dates, panel.stocks[sym].close, tf)!;
        expect(small.points[0].t, `${sym} ${tf}`).toBe(full.points[0].t);
        expect(small.returnPct).toBeCloseTo(full.returnPct, 1);
      }
    }
  });
});

describe('hero charts before the catalogue arrives', () => {
  it('are real catalogue entries drawn by their own command', async () => {
    for (const seed of FIRST_VISUALS) {
      const real = catalog.visuals.find((v) => v.id === seed.id);
      expect(real, seed.id).toMatchObject({ family: seed.family, renderer: seed.renderer });
      const { card } = await runTerminalCommand(seed.command, ctx);
      if (card.nothingToday) continue; // on a day without an open IPO the card says so and draws nothing
      expect((card.card?.blocks || []).map((b) => (b.type === 'viz' ? b.viz : b.type)), seed.command).toContain(seed.renderer);
    }
  });

  it('follow the chosen topic, with nothing from another one', () => {
    for (const { id } of HERO_FAMILIES.filter((f) => f.id !== 'ALL')) {
      for (const list of [visualsForTab(FIRST_VISUALS, id), visualsForTab(catalog.visuals, id)]) {
        expect(list.length, id).toBeGreaterThan(0);
        expect(list.every((v) => v.family === id)).toBe(true);
      }
    }
  });
});

describe('What-If sends the question that is on screen', () => {
  it('keeps the share count, average price, current value and sale value', async () => {
    const run = async (cmd: string) => (await runTerminalCommand(cmd, ctx)).card.card!;
    const close = panel.stocks.BSE.close.filter((c) => c).at(-1)!;
    expect((await run('/move 25 BSE 150 2628')).sub).toContain('150 shares');
    expect((await run('/move 25 BSE 150 2628')).sub).toContain('150 shares bought at ₹2,628');
    expect(JSON.stringify((await run('/move -25 BSE 10 6000')).blocks)).toContain(`"cost":60000`);
    expect((await run('/move 10 SBIN')).sub).toContain('100 shares');
    expect((await run(`/fd 2 100000 ${Math.round(close)}`)).sub).toMatch(/^₹1 L became .*so yours is ₹[\d.,]+ (?:L )?behind$/);
    const tax = inHandAfterTax(200000, 900000, 'STCG');
    expect(JSON.stringify((await run('/tax 200000 900000 stcg')).blocks)).toContain(`"in_hand":${Math.round(tax.inHand)}`);
    expect((await run('/goal 5000000 417000')).sub).toContain('₹4.17 L');
  });

  it('writes a loss as a loss', () => {
    expect(formatSignedInr(-274500, true)).toBe('−₹2.75 L');
    const loss = inHandAfterTax(-5000, 50000, 'LTCG');
    expect(loss.tax).toBe(0);
    expect(loss.inHand).toBeLessThan(-5000);
  });
});

describe('words a web search sends', () => {
  it('leaves out amounts, phone, PAN and mail', () => {
    for (const [typed, sent] of [
      ['worth 50,000 rupees in SBIN', 'worth in SBIN'],
      ['4500 INR in TCS', 'in TCS'],
      ['I have 2500 rupees', 'I have'],
      ['lost ₹1.5L on SBIN', 'lost on SBIN'],
      ['₹45 thousand loss', 'loss'],
      ['call +91 98765 43210', 'call'],
      ['call 098765-43210 now', 'call now'],
      ['i lost 80k in paytm', 'i lost in paytm'],
      ['i put 2.5 cr in reliance latest news', 'i put in reliance latest news'],
      ['5L in yes bank', 'in yes bank'],
      ['1,50,000 in sbi', 'in sbi'],
      ['paid Rs. 3,62,500/- for BSE', 'paid for BSE'],
      ['50 thousand rs in gold', 'in gold'],
      ['PAN abcde1234f refund', 'PAN refund'],
      ['mail a.b@example.com about TCS', 'mail about TCS'],
      ['rupees 5000 in TCS', 'in TCS'],
      ['fifty thousand rupees in sbi', 'in sbi'],
      ['two and a half lakh in gold', 'in gold'],
      ['5 lakh rupaye sbi mein', 'sbi mein'],
      ['aadhaar 1234 5678 9012', 'aadhaar'],
      ['card 4111-1111-1111-1111 declined', 'card declined'],
      ['lost 6 lakh crore', 'lost'],
    ]) {
      expect(sanitizeWebQuery(typed), typed).toBe(sent);
    }
  });

  it('keeps ordinary numbers', () => {
    for (const q of ['nifty 50 top 10 stocks 2026', 'SBIN results Q3 2026', '2000 rupee note news', 'TCS 3M return', 'IPO on 4 Jan 2027', 'TCS results 2024 2025 2026', 'rupee 95 per dollar', 'six banks merge', 'nifty next fifty']) {
      expect(sanitizeWebQuery(q)).toBe(q);
    }
  });
});
