import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MODEL_PRESETS, defaultPresetFor } from '../ai/litertEngine';
import { deskCard } from '../term/desks';
import { buildContextPills } from '../term/contextPills';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import { ConversationContext } from '../state/conversationContext';
import type { CardBlock, CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { lumpSumSince, monthlySince } from './pastReturns';
import { DEFAULT_PROFILE } from './personalization';
import { PLAYBOOK_ENTRIES } from './playbook';
import { StockOntology } from './stockOntology';
import { parseUniverseData } from './universeLoader';
import { toWebCatalog } from './webCatalog';
import { ASSUMED, fdRate, inHandAfterTax } from './whatIfMath';

const dataDir = path.resolve(__dirname, '../../public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const panel = read<MarketPanelData>('market_panel.json');
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
ontology.registerUniverse(universe);
const ctx: RunContext = { catalog, panel, feeds: read<LiveFeedsData>('live_feeds.json'), packIndex: read('pack_index.json'), ontology, universe, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
const run = async (cmd: string, more: Partial<RunContext> = {}): Promise<CardPayload> => (await runTerminalCommand(cmd, { ...ctx, ...more })).card;
const text = (c: CardPayload) => JSON.stringify([c.card, c.summary, c.error, c.fix]);
const head = (c: CardPayload) => `${c.card?.headline} ${c.card?.sub}`;
const block = <T extends CardBlock['type']>(c: CardPayload, type: T, n = 0) => c.card!.blocks.filter((b) => b.type === type)[n] as Extract<CardBlock, { type: T }>;
const viz = (c: CardPayload, name: string) => c.card!.blocks.find((b) => b.type === 'viz' && b.viz === name) as Extract<CardBlock, { type: 'viz' }>;
const rowsOf = (c: CardPayload, n = 0) => block(c, 'table', n).rows as { cells: string[]; highlight?: boolean }[];
/** ₹ amounts as the cards write them: 1234567 is ₹12.35 L. */
const inr = (v: number) => (v >= 1e7 ? `₹${+(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `₹${+(v / 1e5).toFixed(2)} L` : `₹${Math.round(v).toLocaleString('en-IN')}`);
const near = (shown: string, v: number) => expect(shown.replace(/\u00a0/g, ' ').replace(/(\.\d)0(?= )|\.00(?= )/g, '$1')).toContain(inr(v));

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = path.join(dataDir, String(input).split('/data/')[1]?.split('?')[0] || '-');
    return fs.existsSync(file) && fs.statSync(file).isFile() ? new Response(fs.readFileSync(file, 'utf8')) : new Response('', { status: 404 });
  });
});

const MINE =
  'setup web fd goal grow move tax remember memory forget compact clear help watch health learn data alert sip stepup swp emi retire lumpsum sync artifacts montecarlo fire regime80c debtladder glidepath xirr margincheck breakeven divladder deskindex'.split(' ');

describe('every calculator, help and settings command', () => {
  it('has a card of its own, for any words typed', async () => {
    for (const id of MINE) {
      expect(catalog.commands.some((c) => c.id === id), id).toBe(true);
      for (const arg of ['', 'SBIN', 'hdfc bank', 'nifty 50', 'zzqq', '50000']) {
        const own = await deskCard(id, arg, { ...ctx });
        expect(own, `/${id} ${arg}`).toBeTruthy();
        const c = await run(`/${id} ${arg}`.trim());
        expect(c.general, `/${id} ${arg}`).toBeFalsy();
        expect(Boolean(c.error && c.fix) || Boolean(c.card?.headline), `/${id} ${arg}`).toBe(true);
        expect(text(c), `/${id} ${arg}`).not.toMatch(/Computed Result|computed live|undefined|NaN|Infinity|\bD3\b|Recorded|ARCHIVE/);
        // Headlines may be about any company.
        if (id !== 'web') expect(text(c), `/${id} ${arg}`).not.toMatch(/INFY|Infosys/);
      }
    }
  }, 60_000);

  it('runs its catalogue example without an error, and every suggestion on the card works', async () => {
    for (const id of MINE) {
      const usage = catalog.commands.find((c) => c.id === id)!.usage.replace(/\s*[[<].*$/, '');
      const c = await run(usage);
      expect(c.error, usage).toBeUndefined();
      for (const pill of (c.pills || []).filter((p) => MINE.includes(p.slice(1).split(' ')[0]) && !p.startsWith('/alert remove'))) expect((await run(pill)).error, `${usage} → ${pill}`).toBeUndefined();
    }
  }, 60_000);

  it('names the words it could not read, before anything else', async () => {
    for (const cmd of ['/goal 50 lakh zebra', '/montecarlo zebra', '/sip 5000 zebra', '/emi 50 lakh 8% 20y zebra', '/swp 1 crore 80000 zebra', '/margincheck 2 zebra', '/breakeven 35 zebra', '/regime80c 20 lakh zebra', '/glidepath 35 zebra'])
      expect((block(await run(cmd), 'note') as { text: string }).text, cmd).toContain('zebra');
    for (const cmd of ['/breakeven zebra', '/move 10 zebra', '/fd zebra', '/health zebra']) expect((await run(cmd)).error, cmd).toContain('zebra');
  });
});

describe('calculators against sums worked out here', () => {
  /** Month by month, the way a statement would show it. */
  const grow = (pay: (m: number) => number, yearly: number, months: number) => {
    let v = 0;
    for (let m = 0; m < months; m++) v = (v + pay(m)) * (1 + yearly / 1200);
    return v;
  };

  it('/sip, and its chart ends where the headline does', async () => {
    const c = await run('/sip 50000 10 20');
    const worth = grow(() => 50000, 10, 240);
    near(c.card!.headline, worth);
    const last = (viz(c, 'stackarea').data as { points: { a: number; b: number }[] }).points.at(-1)!;
    expect(last.a).toBe(50000 * 240);
    expect(Math.abs(last.a + last.b - worth)).toBeLessThan(2);
    near(head(await run('/sip 5000 12 10')), grow(() => 5000, 12, 120));
  });

  it('/stepup raises the payment once a year', async () => {
    const c = await run('/stepup 10000 10% 12% 15y');
    near(c.card!.headline, grow((m) => 10000 * 1.1 ** Math.floor(m / 12), 12, 180));
    near(c.card!.headline, grow(() => 10000, 12, 180));
  });

  it('/swp counts the months until the money is gone', async () => {
    let left = 1e7;
    let months = 0;
    while (left * (1 + 8 / 1200) >= 80000) {
      left = left * (1 + 8 / 1200) - 80000;
      months++;
    }
    const c = await run('/swp 1 crore 80000 8%');
    expect(c.card!.headline).toContain(`${Math.floor(months / 12)} years ${months % 12} months`);
    expect(c.card!.sub).toContain(`${months} full withdrawals`);
    expect(head(await run('/swp 1 crore 50000 8%'))).not.toMatch(/lasts \d/);
  });

  it('/emi repays the loan to zero and shows the interest', async () => {
    const c = await run('/emi 5000000 8.5% 20y');
    const emi = Number(/₹([\d,.]+)/.exec((block(c, 'kpis').items as { value: string }[])[0].value)![1].replace(/,/g, ''));
    let owed = 5e6;
    for (let m = 0; m < 240; m++) owed = owed * (1 + 8.5 / 1200) - emi;
    expect(Math.abs(owed)).toBeLessThan(10);
    near(c.card!.sub!, emi * 240 - 5e6);
  });

  it('/retire: the fund pays for every year and ends at zero', async () => {
    const c = await run('/retire 50000 25y 25y 6% 12% 8%');
    let fund = 0;
    for (let y = 24; y >= 0; y--) fund += (50000 * 12 * 1.06 ** (25 + y)) / 1.08 ** y;
    near(c.card!.headline, fund);
    near(c.card!.headline, fund / grow(() => 1, 12, 300));
  });

  it('/lumpsum, /grow and /goal', async () => {
    const both = await run('/lumpsum 1200000 12% 10y');
    near(both.card!.headline, 1.2e6 * 1.01 ** 120);
    near(both.card!.headline, grow(() => 10000, 12, 120));
    near((await run('/grow 1 lakh 12% 10y')).card!.headline, 1e5 * 1.12 ** 10);
    const c = await run('/goal 50 lakh 5 lakh 12%');
    expect(c.card!.headline).toContain((Math.log(10) / Math.log(1.12)).toFixed(1));
    // The monthly amounts in the table really do reach the goal, and none is needed once the money alone gets there.
    const need = Number(rowsOf(c)[1].cells[1].replace(/[₹,]/g, ''));
    const i = 1.12 ** (1 / 12) - 1;
    let v = 5e5;
    for (let m = 0; m < 120; m++) v = (v + need) * (1 + i);
    expect(Math.abs(v - 5e6)).toBeLessThan(200);
    expect(rowsOf(c)[3].cells[1]).not.toMatch(/Nothing/);
  });

  it('/xirr, /fire, /debtladder, /glidepath and /breakeven', async () => {
    const x = await run('/xirr 500000 950000 4');
    expect(x.card!.headline).toContain(`${((1.9 ** 0.25 - 1) * 100).toFixed(2)}%`);
    expect(x.card!.headline).toContain(`${((1.9 ** 0.25 / (1 + ASSUMED.inflation / 100) - 1) * 100).toFixed(2)}%`);
    near(head(await run('/fire 50000')), 50000 * 12 * 30);
    expect((await run('/fire 100000 8')).card!.sub).toContain('₹12 L');
    near(text(await run('/fire 100000 8')), 1.2e6 * 30 * 1.08 ** 10);
    expect((await run('/debtladder 100000')).card!.headline).toBe('Keep ₹12 L: ₹2 L at once, ₹4 L in a day, ₹6 L in a few days');
    expect((await run('/glidepath 35 100')).card!.headline).toContain('65% shares');
    expect((await run('/breakeven 35')).card!.headline).toContain(`${((1 / 0.65 - 1) * 100).toFixed(1)}%`);
  });

  it('/margincheck works out the call from the margin typed', async () => {
    const call = (L: number, m: number) => ((1 - (1 - 1 / L) / (1 - m / 100)) * 100).toFixed(1);
    expect((await run('/margincheck 2 40')).card!.headline).toContain(`${call(2, 40)}%`);
    expect((await run('/margincheck 3 25')).card!.headline).toContain(`${call(3, 25)}%`);
    expect((await run('/margincheck 4 25')).card!.headline).toContain('broken from the start');
    expect((await run('/margincheck 2')).card!.headline).not.toMatch(/call/i);
    expect((await run('/margincheck 1')).card!.headline).toContain('Nothing is borrowed');
  });

  it('/montecarlo takes its growth and its swings from the Nifty 50 itself', async () => {
    const n = panel.indices['Nifty 50'].series.filter((v): v is number => v != null);
    const logs = n.slice(1).map((v, i) => Math.log(v / n[i]));
    const mean = logs.reduce((a, b) => a + b, 0) / logs.length;
    const vol = Math.sqrt((logs.reduce((a, b) => a + (b - mean) ** 2, 0) / (logs.length - 1)) * 252) * 100;
    const used = text(await run('/montecarlo 1'));
    expect(used).toContain('after 1 year');
    const shown = Number(/"Ups and downs a year[^"]*","([\d.]+)%/.exec(used)![1]);
    expect(Math.abs(shown - vol)).toBeLessThan(0.3);
  });
});

describe('tax for 2026-27', () => {
  it('/tax: 4% cess, and the transaction tax is not deducted from the gain', async () => {
    // Sale of ₹10 L: STT 0.1%, and the charges that can be deducted are the rest.
    const t = inHandAfterTax(400000, 1000000, 'LTCG');
    const other = t.charges - 1000;
    expect(t.tax).toBeCloseTo((400000 - other - 125000) * 0.125 * 1.04, 0);
    expect(inHandAfterTax(400000, 1000000, 'STCG').tax).toBeCloseTo((400000 - other) * 0.2 * 1.04, 0);
    const c = await run('/tax 400000 1000000 ltcg');
    expect(c.card!.sub).toContain(Math.round(t.tax).toLocaleString('en-IN'));
    expect(text(c)).toMatch(/general estimate/i);
    expect(c.sources!.join()).toMatch(/Income-tax Act 2025.*2026-27/);
  });

  it('/regime80c: both regimes, and the deductions at which they meet', async () => {
    const slabs = (income: number, steps: [number, number][]) => steps.reduce((t, [from, pct], i) => t + Math.max(0, Math.min(income, steps[i + 1]?.[0] ?? Infinity) - from) * pct, 0) * 1.04;
    const NEW: [number, number][] = [[0, 0], [4e5, 0.05], [8e5, 0.1], [12e5, 0.15], [16e5, 0.2], [20e5, 0.25], [24e5, 0.3]];
    const OLD: [number, number][] = [[0, 0], [2.5e5, 0.05], [5e5, 0.2], [10e5, 0.3]];
    const c = await run('/regime80c 2000000');
    const fresh = slabs(20e5 - 75000, NEW);
    expect(c.card!.sub).toContain(Math.round(fresh).toLocaleString('en-IN'));
    expect(c.card!.sub).toContain(Math.round(slabs(20e5 - 50000, OLD)).toLocaleString('en-IN'));
    const meet = Number(/₹([\d.]+) L of deductions/.exec(c.card!.headline)![1]) * 1e5;
    expect(Math.abs(slabs(20e5 - 50000 - meet, OLD) - fresh)).toBeLessThan(600);
    expect(head(await run('/regime80c 12 lakh'))).toMatch(/no tax/i);
  });
});

describe('what really happened, from closing prices', () => {
  const dates = panel.dates;
  const last = (v: (number | null)[]) => v.filter((x): x is number => x != null).at(-1)!;
  const nifty = panel.indices['Nifty 50'].series;
  /** ₹ paid on the first close of each of the 36 months before the last one, in the last close's money. */
  const sip = (close: (number | null)[]) => {
    const months = [...new Set(dates.slice(0, -1).map((d) => d.slice(0, 7)))].filter((m) => m < dates.at(-1)!.slice(0, 7)).slice(-36);
    return months.reduce((units, m) => units + 10000 / close[dates.findIndex((d, i) => d.startsWith(m) && close[i] != null)]!, 0) * last(close);
  };

  it('/sip SYM is the sum of the payments at real prices', async () => {
    for (const sym of ['SBIN', 'TCS', 'HDFCBANK']) {
      const c = await run(`/sip ${sym} 10000`);
      const r = monthlySince(dates, panel.stocks[sym].close as number[], 10000)!;
      if (r.payments === 36) expect(r.value).toBeCloseTo(sip(panel.stocks[sym].close), 0);
      near(c.card!.headline, r.value);
      expect(c.card!.sub).toContain('Prices only, before dividends');
      expect(rowsOf(c).some((row) => row.cells[0].startsWith('Nifty 50'))).toBe(true);
      expect(text(c)).toContain('at an assumed 12% a year');
    }
  });

  it('a yearly rate for a SIP discounts every payment back to nothing', () => {
    const r = monthlySince(dates, nifty as number[], 10000)!;
    const end = Date.parse(r.to);
    const paidOn = [...new Set(r.points.map((p) => p[1]))].map((p) => r.points.find((q) => q[1] === p)![0]);
    const npv = paidOn.reduce((t, d) => t + 10000 * (1 + r.yearly! / 100) ** ((end - Date.parse(d)) / (365 * 86400000)), 0);
    expect(Math.abs(npv / r.value - 1)).toBeLessThan(0.002);
  });

  it('/fd compares with real prices inside the data and with none outside it', async () => {
    const at = (years: number) => {
      const day = new Date(`${dates.at(-1)}T00:00:00Z`);
      day.setUTCFullYear(day.getUTCFullYear() - years);
      return dates.reduce((at, d, i) => (d <= day.toISOString().slice(0, 10) && nifty[i] != null ? i : at), 0);
    };
    for (const years of [1, 3]) {
      const c = await run(`/fd ${years}`);
      near(c.card!.sub!, (300000 * last(nifty)) / nifty[at(years)]!);
      near(c.card!.headline, 300000 * (1 + fdRate(years) / 400) ** (years * 4));
    }
    expect(text(await run('/fd 10'))).not.toMatch(/Nifty 50, real prices/);
    expect((await run('/fd SBIN')).card!.headline).toContain('SBIN');
    const r = lumpSumSince(dates, panel.stocks.SBIN.close as number[], 300000, 3)!;
    near((await run('/fd SBIN 3')).card!.headline, r.value);
  });

  it('/breakeven SYM and /move SYM use the last close and the highest of the past year', async () => {
    const c = await run('/breakeven SBIN');
    const close = last(panel.stocks.SBIN.close);
    const from = new Date(`${dates.at(-1)}T00:00:00Z`);
    from.setUTCFullYear(from.getUTCFullYear() - 1);
    const high = Math.max(...panel.stocks.SBIN.close.filter((v, i): v is number => v != null && dates[i] >= from.toISOString().slice(0, 10)));
    if (high > close) expect(c.card!.headline).toBe(`SBIN is ${((1 - close / high) * 100).toFixed(1)}% below its high and needs ${((high / close - 1) * 100).toFixed(1)}% to get back`);
    expect((await run('/breakeven nifty 50'))._index).toBe('Nifty 50');
    const fall = await run('/move -10 SBIN');
    expect(fall.card!.tone).toBe('down');
    expect(fall.card!.sub).toContain(`−${inr(close * 10)}`);
  });

  it('/divladder uses the yields NSE published', async () => {
    const c = await run('/divladder 50000');
    near(c.card!.headline, 600000 / (panel.indices['Nifty 50'].dy! / 100));
    expect(c.card!.headline).toContain('Nifty 50');
  });

  it('says plainly when a stock has no price history', async () => {
    const bseOnly = [...universe.bySymbol.values()].find((u) => u.ex === 'BSE' && u.close > 0 && /^[A-Z]{5,}$/.test(u.sym))!.sym;
    for (const cmd of [`/sip ${bseOnly}`, `/fd ${bseOnly}`, `/lumpsum ${bseOnly}`]) expect((await run(cmd)).card!.headline, cmd).toContain(`${bseOnly} has no price history here`);
    expect(text(await run(`/health ${bseOnly}`))).toMatch(/No price history/);
  });
});

describe('/watch and /health answer for the stocks asked', () => {
  const dayMove = (sym: string) => {
    const c = panel.stocks[sym].close.filter((v): v is number => v != null);
    return (c.at(-1)! / c.at(-2)! - 1) * 100;
  };
  const signed = (v: number) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(2)}%`;

  it('/watch: the typed stocks, else the saved ones, else an empty list', async () => {
    for (const c of [await run('/watch TCS ITC'), await run('/watch', { watchlist: ['TCS', 'ITC'] })]) {
      expect(rowsOf(c).map((r) => r.cells[0]).sort()).toEqual(['ITC', 'TCS']);
      for (const r of rowsOf(c)) expect(r.cells[1]).toBe(signed(dayMove(r.cells[0])));
    }
    expect(text(await run('/watch'))).toMatch(/watchlist is empty/i);
  });

  it('/health: one stock, against its own averages', async () => {
    const c = await run('/health SBIN');
    const closes = panel.stocks.SBIN.close.filter((v): v is number => v != null);
    const avg = closes.slice(-200).reduce((a, b) => a + b, 0) / 200;
    expect(c.symbols).toEqual(['SBIN']);
    expect(c.card!.sub).toContain(`${Math.abs((closes.at(-1)! / avg - 1) * 100).toFixed(1)}% from its 200-day average`);
  });
});

describe('a stock listed a few days ago', () => {
  // SBIN with all but its last 12 closes taken away.
  const n = ctx.panel.dates.length;
  const keep = (a: (number | null)[]) => a.map((v, i) => (i < n - 12 ? null : v));
  const young = { panel: { ...ctx.panel, stocks: { ...ctx.panel.stocks, SBIN: { ...ctx.panel.stocks.SBIN, close: keep(ctx.panel.stocks.SBIN.close), vol: keep(ctx.panel.stocks.SBIN.vol) } } } } as Partial<RunContext>;
  const [first, last] = [ctx.panel.dates[n - 12], ctx.panel.dates[n - 1]];
  const days = Math.round((Date.parse(last) - Date.parse(first)) / 864e5);

  it('/fd compares the days it has, at the rate for so few days', async () => {
    const c = await run('/fd SBIN 3', young);
    const fd = 300000 * (1 + 3.05 / 400) ** ((days / 365.25) * 4);
    expect(c.card!.headline).toContain(`₹${Math.round(fd).toLocaleString('en-IN')}`);
    expect(text(c)).toContain(`every row covers ${days} days`);
  });

  it('/sip and /lumpsum say it is too new, not that it has no prices', async () => {
    for (const cmd of ['/sip SBIN', '/lumpsum SBIN']) expect((await run(cmd, young)).card!.headline, cmd).toMatch(/^SBIN is too new for this: its prices begin on /);
  });

  it('/health shows only the figures it can work out', async () => {
    const c = await run('/health SBIN', young);
    expect(c.card!.headline).toBe('SBIN: too new for a full check');
    for (const r of rowsOf(c)) expect(r.cells, r.cells[0]).not.toContain('—');
  });

  it('the Nifty 50 beside a stock covers the same months', async () => {
    const half = { panel: { ...ctx.panel, stocks: { ...ctx.panel.stocks, SBIN: { ...ctx.panel.stocks.SBIN, close: ctx.panel.stocks.SBIN.close.map((v, i) => (i < n - 130 ? null : v)) } } } } as Partial<RunContext>;
    const paid = rowsOf(await run('/sip SBIN 10000', half)).filter((r) => ['SBIN', 'Nifty 50'].includes(r.cells[0])).map((r) => r.cells[1]);
    expect(paid).toHaveLength(2);
    expect(paid[0]).toBe(paid[1]);
  });
});

describe('/learn, /help, /sync, /data and /setup', () => {
  it('/learn says when a topic is unknown, and lists every strategy', async () => {
    for (const topic of ['ipo', 'intraday', 'zzzz']) expect((await run(`/learn ${topic}`)).card!.headline).toContain(`No strategy called "${topic}"`);
    const all = (await run('/learn')).card!.blocks.flatMap((b) => (b.type === 'rows' ? b.rows : []));
    expect(all).toHaveLength(PLAYBOOK_ENTRIES.length);
    expect((await run('/learn lowvol')).card!.headline).toBe('Low volatility');
    const closest = async (topic: string) => (await run(`/learn ${topic}`)).card!.blocks.flatMap((b) => (b.type === 'rows' && b.title === 'Closest' ? b.rows.map((r) => r.title) : []));
    expect(await closest('momentun')).toContain('12-1 month momentum');
    expect(await closest('what is a stop loss')).toEqual([]);
  });

  it('/help lists the commands of a group, and every row runs', async () => {
    const groups = rowsOf(await run('/help')) as unknown as { cells: string[]; action: string }[];
    expect(groups.reduce((n, g) => n + Number(g.cells[1]), 0)).toBe(catalog.commands.length);
    for (const g of groups) expect(rowsOf(await run(g.action)), g.action).toHaveLength(Number(g.cells[1]));
    expect((await run('/help sip')).card!.headline).toContain('/sip');
    expect((await run('/help zzqq')).card!.headline).toContain('No command matches');
  });

  it('/sync and /data show the date of each part and claim nothing else', async () => {
    for (const cmd of ['/sync', '/data']) {
      const shown = text(await run(cmd));
      expect(shown).not.toMatch(/stale pack|Live ✓|computed live|5 years of/i);
      expect(shown).toContain(panel.days.toLocaleString('en-IN'));
    }
    const old = await run('/sync', { panel: { ...panel, asOf: '2026-12-11' } });
    expect(old.card!.headline).not.toMatch(/latest prices/i);
  });

  it('names the size of the model it recommends', async () => {
    const desktop = MODEL_PRESETS[defaultPresetFor({ tier: 'desktop-webgpu', memoryGB: 16 })];
    for (const cmd of ['/setup', '/data']) expect(text(await run(cmd))).toContain(`${desktop.name} (${desktop.sizeMB.toLocaleString('en-IN')} MB)`);
    for (const f of ['../components/SetupDataModal.tsx', '../App.tsx']) expect(fs.readFileSync(path.resolve(__dirname, f), 'utf8'), f).not.toMatch(/\b(680|1,?640) MB/);
  });
});

describe('a link from the stock cards', () => {
  it('offers how far a stock is from its high after its price card', () => {
    const sbin = ontology.resolve('SBIN')!;
    const pills = buildContextPills({ entities: [sbin], ontology, context: new ConversationContext(ontology), lastCommand: '/quote SBIN', cardPills: ['/returns SBIN', '/why SBIN'] });
    expect(pills).toContain('/breakeven SBIN');
  });
});
