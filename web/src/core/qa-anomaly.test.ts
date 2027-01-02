import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AlgoLabModal } from '../components/AlgoLabModal';
import { StrategyHubModal } from '../components/StrategyHubModal';
import { aceCard } from '../term/desks/anomalyAce';
import { runTerminalCommand, type RunContext } from '../term/terminalEngine';
import type { CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { ALGO_BY_ID, ALGO_FAMILIES, ALGO_LIBRARY, inExpiryWeek, type AlgoContext } from './algoLibrary';
import { createSeedAcePlaybook, curateAceDeltas, parseToolRewireIntent, reflectOnTurn } from './acePlaybook';
import { buildSeriesView, viewUpTo, type SeriesView } from './algoMath';
import { QUERY_SYNONYMS, STANDARD_SCAN, buildAlgoContext, getPanelSeriesViews, matchAlgos, runMarketAnomalyScan } from './algoRouter';
import { findScreens, loadKnowledgeBank, type KnowledgeScreen } from './knowledgeBank';
import { DEFAULT_PROFILE } from './personalization';
import { PLAYBOOK_ENTRIES, strategyNamed } from './playbook';
import { SESSIONS_AFTER, signalRecord } from './signalRecord';
import { StockOntology } from './stockOntology';
import { PRICE_RULES, matchesOn, ruleData, ruleYear } from './strategyRules';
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
const ctx: RunContext = { catalog, panel, feeds, packIndex: read('pack_index.json'), ontology, universe, watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
const run = async (cmd: string): Promise<CardPayload> => (await runTerminalCommand(cmd, ctx)).card;
const words = (c: CardPayload) => JSON.stringify([c.error, c.card, c.summary]);
const headline = async (cmd: string) => (await run(cmd)).card?.headline || '';
/** The first number of a headline such as "28 of 517 leading NSE stocks", 0 for "None of" */
const leading = (text: string) => Number(/^[\d,]+/.exec(text)?.[0].replace(/,/g, '') ?? 0);

beforeAll(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = path.join(dataDir, String(input).split('/data/')[1]?.split('?')[0] || '-');
    return fs.existsSync(file) ? new Response(fs.readFileSync(file, 'utf8')) : new Response('', { status: 404 });
  });
});

/** Seeded random numbers, so every run sees the same made-up prices (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const normal = (random: () => number) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

const weekdays = (from: string, n: number) => {
  const out: string[] = [];
  for (let d = Date.parse(from); out.length < n; d += 864e5) if (new Date(d).getUTCDay() % 6) out.push(new Date(d).toISOString().slice(0, 10));
  return out;
};
const DATES = weekdays('2024-01-01', 700);
const made = (moves: number[], vol: number[] = moves.map(() => 1000), delivered?: number): SeriesView => {
  const close = [100];
  for (const m of moves) close.push(close[close.length - 1] * (1 + m));
  const volume = [1000, ...vol];
  return buildSeriesView('MADEUP', 'Made Up Limited', DATES.slice(0, close.length), close, volume, volume.map((v, i) => (v * close[i]) / 1e4), delivered)!;
};

describe('the detector library', () => {
  it('has one name and one id for each detector, in families that add up', () => {
    expect(new Set(ALGO_LIBRARY.map((a) => a.id)).size).toBe(ALGO_LIBRARY.length);
    expect(new Set(ALGO_LIBRARY.map((a) => a.name)).size).toBe(ALGO_LIBRARY.length);
    expect(new Set(ALGO_LIBRARY.map((a) => a.family))).toEqual(new Set(ALGO_FAMILIES.map((f) => f.id)));
  });

  it('calls nothing a rise or a fall that does not measure direction', () => {
    const noDirection = ALGO_LIBRARY.filter((a) => /^(hurst|entropy|lomackinlay|seas_(dow|cal)|corr_beta|vol_(squeeze|expand|bb_squeeze)|today_(stealth|churn))/.test(a.id));
    expect(noDirection.length).toBeGreaterThan(50);
    for (const a of noDirection) expect(a.direction, a.id).toBe('neutral');
    for (const a of ALGO_LIBRARY.filter((x) => x.direction === 'neutral')) expect(a.tags, a.id).not.toEqual(expect.arrayContaining([expect.stringMatching(/^(bullish|bearish)$/)]));
  });

  // Rises, falls, quiet and wild spells, weekday habits, jumps and crashes: between them they meet every rule.
  it('has no detector that can never go off', () => {
    const random = seeded(3);
    const waiting = new Set(ALGO_LIBRARY.map((a) => a.id));
    const index = Array.from({ length: DATES.length - 1 }, () => 0.007 * normal(random));
    const market: AlgoContext = { benchRet: index, todayIso: '', bulkSymbols: new Set(['MADEUP']), foBanSymbols: new Set(['MADEUP']) };
    for (let s = 0; s < 420 && waiting.size; s++) {
      const moves: number[] = [];
      const vol: number[] = [];
      let [drift, swing, follow, left, last] = [0, 0.015, 0, 0, 0];
      const habit = s % 4 === 0 ? 1 + Math.floor(random() * 5) : 0;
      const calendar = s % 5 === 0 ? (random() < 0.5 ? 1 : -1) : 0;
      const beta = [0, 0.1, 1, 2.6][s % 4];
      for (let i = 1; i < DATES.length; i++) {
        if (!left--) {
          drift = [0, 0, 0.004, -0.004, 0.012, -0.012][Math.floor(random() * 6)];
          swing = [0.0015, 0.004, 0.012, 0.02, 0.05][Math.floor(random() * 5)];
          follow = [0, 0, 0.6, -0.6][Math.floor(random() * 4)];
          left = 5 + Math.floor(random() * 90);
        }
        const day = Number(DATES[i].slice(8));
        const month = calendar && (s % 15 === 0 ? inExpiryWeek(DATES[i]) : s % 15 === 5 ? day <= 3 || day >= 29 : s % 10 === 0 ? DATES[i].slice(5, 7) === '09' : day >= 10 && day <= 18) ? calendar * 0.012 : 0;
        const firstWeek = s % 35 === 0 && day <= 7 ? calendar * 0.012 : 0;
        const week = habit && new Date(DATES[i]).getUTCDay() === habit ? (s % 8 ? 0.012 : -0.012) : 0;
        const jump = random() < 0.012 ? (random() < 0.5 ? 1 : -1) * (0.06 + 0.3 * random()) : 0;
        last = drift + follow * last + swing * normal(random) + beta * index[i - 1] + week + month + firstWeek + jump;
        moves.push(Math.max(-0.45, last));
        vol.push(1000 * Math.exp(0.35 * normal(random)) * (jump || random() < 0.03 ? 3 + 8 * random() : 1) * (random() < 0.03 ? 0.1 : 1));
      }
      const whole = made(moves, vol);
      for (let n = whole.close.length - Math.floor(random() * 15); n > 260 && waiting.size; n -= 17) {
        const past = viewUpTo(whole, n);
        for (const delivered of [18, 82]) {
          const view: SeriesView = Object.create(past, { delivPct: { value: delivered } });
          for (const id of [...waiting]) {
            const a = ALGO_BY_ID.get(id)!;
            if (n < a.needs) continue;
            const r = a.evaluate(view, market);
            if (!r.triggered) continue;
            expect(`${r.metric} ${r.reason}`, id).not.toMatch(/NaN|undefined|Infinity/);
            expect(r.score, id).toBeGreaterThanOrEqual(50);
            expect(r.score, id).toBeLessThanOrEqual(100);
            waiting.delete(id);
          }
        }
      }
    }
    expect([...waiting]).toEqual([]);
  });

  it('seldom sees order in random prices', () => {
    const random = seeded(11);
    const about = ALGO_LIBRARY.filter((a) => a.chanceCheck);
    expect(about.filter((a) => /^(hurst|entropy|lomackinlay)/.test(a.id)).length).toBeGreaterThan(20);
    const alarms = new Map(about.map((a) => [a.id, 0]));
    const index = DATES.slice(1, 400).map(() => 0.008 * normal(random));
    const market: AlgoContext = { benchRet: index, todayIso: '', bulkSymbols: new Set(), foBanSymbols: new Set() };
    const ROUNDS = 800;
    for (let i = 0; i < ROUNDS; i++) {
      const sv = made(Array.from({ length: 399 }, () => 0.018 * normal(random)));
      for (const a of about) if (a.evaluate(sv, market).triggered) alarms.set(a.id, alarms.get(a.id)! + 1);
    }
    for (const [id, n] of alarms) expect((100 * n) / ROUNDS, id).toBeLessThanOrEqual(5);
    expect([...alarms.values()].reduce((a, b) => a + b, 0) / (alarms.size * ROUNDS)).toBeLessThan(0.02);
  });

  it('works out what its formulas say', () => {
    const views = [...getPanelSeriesViews(panel, feeds, universe).values()];
    const market = buildAlgoContext(panel, feeds);
    const average = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const sma = (c: number[], n: number, ago = 0) => average(c.slice(c.length - n - ago, c.length - ago));
    const says: Record<string, (sv: SeriesView) => boolean> = {
      mom_donchian_up_252: ({ close: c }) => c[c.length - 1] > Math.max(...c.slice(-253, -1)),
      mom_donchian_dn_20: ({ close: c }) => c[c.length - 1] < Math.min(...c.slice(-21, -1)),
      mom_cross_up_50_200: ({ close: c }) => sma(c, 50) > sma(c, 200) && sma(c, 50, 3) <= sma(c, 200, 3),
      mom_cross_dn_10_50: ({ close: c }) => sma(c, 10) < sma(c, 50) && sma(c, 10, 3) >= sma(c, 50, 3),
      stat_z_up_20: ({ ret }) => {
        const before = ret.slice(-21, -1);
        const mean = average(before);
        return (ret[ret.length - 1] - mean) / Math.sqrt((average(before.map((r) => (r - mean) ** 2)) * 20) / 19) >= 2;
      },
    };
    for (const [id, rule] of Object.entries(says)) {
      const a = ALGO_BY_ID.get(id)!;
      for (const sv of views) if (sv.close.length >= a.needs) expect(a.evaluate(sv, market).triggered, `${id} ${sv.sym}`).toBe(rule(sv));
    }
  });

  it('knows the week of the monthly expiry', () => {
    // The last Tuesday of the month since September 2025, the last Thursday before that.
    for (const [day, inIt] of [['2026-12-29', true], ['2026-12-23', true], ['2026-12-22', false], ['2026-12-30', false], ['2025-07-31', true], ['2025-07-24', false]] as const) expect(inExpiryWeek(day), day).toBe(inIt);
  });
});

describe('how often a signal was right', () => {
  const views = [...getPanelSeriesViews(panel, feeds, universe).values()].filter((sv) => sv.close.length > 500).slice(0, 6);
  const market = buildAlgoContext(panel, feeds);

  it('shows a detector nothing later than the day it stands on', () => {
    for (const sv of views.slice(0, 3)) {
      const raw = panel.stocks[sv.sym];
      for (const back of [20, 113]) {
        const n = sv.close.length - back;
        const last = sv.at[n - 1] + 1;
        const cut = buildSeriesView(sv.sym, sv.name, panel.dates.slice(0, last), raw.close.slice(0, last), raw.vol.slice(0, last), raw.valCr.slice(0, last))!;
        for (const a of ALGO_LIBRARY) {
          if (a.lastSessionOnly || n < a.needs) continue;
          expect(a.evaluate(viewUpTo(sv, n, a.wholeHistory ? undefined : a.needs), market).triggered, `${a.id} ${sv.sym}`).toBe(a.evaluate(cut, market).triggered);
        }
      }
    }
  });

  it('counts what came after each past signal and after every other day', async () => {
    const algo = ALGO_BY_ID.get('mom_cross_up_10_50')!;
    const sma = (c: number[], end: number, n: number) => c.slice(end - n + 1, end + 1).reduce((a, b) => a + b, 0) / n;
    const record = (await signalRecord(algo, views, market))!;
    const nifty = panel.indices['Nifty 50'].series as number[];
    const [after, always]: number[][] = [[], []];
    for (const { close, at } of views) {
      for (let i = Math.max(algo.needs, 30) - 1; i + SESSIONS_AFTER < close.length; i++) {
        const ahead = close[i + SESSIONS_AFTER] / close[i] - nifty[at[i + SESSIONS_AFTER]] / nifty[at[i]];
        always.push(ahead);
        if (sma(close, i, 10) > sma(close, i, 50) && sma(close, i - 3, 10) <= sma(close, i - 3, 50)) after.push(ahead);
      }
    }
    const won = (xs: number[]) => (100 * xs.filter((v) => v > 0).length) / xs.length;
    expect(record.everyDay).toBe(true);
    expect([record.signals.days, record.anyDay.days]).toEqual([after.length, always.length]);
    expect(record.signals.beat).toBeCloseTo(won(after), 6);
    expect(record.anyDay.beat).toBeCloseTo(won(always), 6);
  });

  it('says what came after a signal next to the rate for any day, and when the past cannot be checked', async () => {
    const card = await run('/runalgo golden cross');
    const table = card.card!.blocks.find((b) => b.type === 'table') as { title: string; headers: string[]; rows: { cells: string[] }[] };
    expect(table.title).toContain('How often was it right?');
    expect(table.headers).toEqual(['', 'After this signal', 'After any day']);
    expect(table.rows[0].cells.slice(1).every((c) => /^\d+\.\d%$/.test(c))).toBe(true);
    expect(words(await run('/runalgo today_stealth_deliv_d65_v12'))).toContain('no past to check this rule against');
  });
});

describe('finding detectors by words', () => {
  it('matches whole words, names first', () => {
    expect(matchAlgos('dow').algos.every((a) => /day/.test(a.name))).toBe(true);
    expect(matchAlgos('golden cross').algos.map((a) => a.id)).toEqual(['mom_cross_up_50_200']);
    expect(matchAlgos('mom_cross_gold_50_200').algos.map((a) => a.id)).toEqual(['mom_cross_up_50_200']);
    expect(new Set(matchAlgos('new high').algos.map((a) => a.direction))).toEqual(new Set(['bullish']));
    expect(matchAlgos('gold').algos).toEqual([]);
    expect(matchAlgos('zzqx squeeze').unknown).toEqual(['zzqx']);
  });

  it('only leads to words the library has', () => {
    for (const [said, meant] of Object.entries(QUERY_SYNONYMS)) expect(matchAlgos(meant.join(' ')).unknown, said).toEqual([]);
  });

  it('opens every family of the list with all its detectors', async () => {
    for (const f of ALGO_FAMILIES) {
      const inIt = ALGO_LIBRARY.filter((a) => a.family === f.id).length;
      for (const name of [f.short, f.title]) expect(leading(await headline(`/algos ${name}`)), name).toBe(inIt);
    }
    expect((await run('/algos zzqx')).error).toContain('zzqx');
  });
});

describe('/anomalies', () => {
  it('counts every stock that went off, not only those it lists', async () => {
    const report = runMarketAnomalyScan(STANDARD_SCAN, panel, feeds, universe, { selectionMode: 'standard', selectionRationale: '' });
    const market = buildAlgoContext(panel, feeds);
    const hit = [...getPanelSeriesViews(panel, feeds, universe).values()].filter((sv) => STANDARD_SCAN.some((id) => sv.close.length >= ALGO_BY_ID.get(id)!.needs && ALGO_BY_ID.get(id)!.evaluate(sv, market).triggered));
    expect(report.uniqueStocksHit).toBe(hit.length);
    expect(leading(await headline('/anomalies'))).toBe(hit.length);
    const wide = await run('/anomalies volatility squeeze');
    const list = wide.card!.blocks.find((b) => b.type === 'movers') as { title: string; rows: unknown[] };
    if (leading(wide.card!.headline) > list.rows.length) expect(list.title).toContain(`of ${leading(wide.card!.headline)}`);
  });

  it('looks for falls as well as rises', () => {
    const ways = STANDARD_SCAN.map((id) => ALGO_BY_ID.get(id)!.direction);
    expect(ways.filter((d) => d === 'bearish').length).toBe(ways.filter((d) => d === 'bullish').length);
  });

  it('finds the stock in a name, a BSE code or a code', async () => {
    for (const [typed, sym] of [['500325', 'RELIANCE'], ['state bank of india', 'SBIN'], ['hdfc bank', 'HDFCBANK'], ['indian bank', 'INDIANB'], ['SBIN', 'SBIN']]) {
      const card = await run(`/anomalies ${typed}`);
      expect(card.symbols, typed).toEqual([sym]);
      expect(card.card?.headline, typed).toContain(sym);
    }
  });

  it('scans the stocks of an index or a sector, wherever it stands in the words', async () => {
    const members = new Set(panel.sectorMembers['Nifty Bank']);
    for (const typed of ['nifty bank', 'banks', 'nifty bank volatility squeeze', 'volume in banks']) {
      const card = await run(`/anomalies ${typed}`);
      expect(card.card?.headline, typed).toMatch(new RegExp(`of ${members.size} Nifty Bank stocks`));
      for (const b of card.card!.blocks) if (b.type === 'movers') for (const r of b.rows) expect(members.has(r.symbol), r.symbol).toBe(true);
    }
    expect(await headline('/anomalies nifty 50')).toContain('Nifty 50 stocks');
    expect(await headline('/anomalies beats nifty 50')).toContain('leading NSE stocks');
  });

  it('runs only the kind of signal typed with a stock, and names what it did not use', async () => {
    const volume = ALGO_LIBRARY.filter((a) => a.family === 'MICROSTRUCTURE').length;
    expect(await headline('/anomalies SBIN volume')).toContain(`of ${volume} detectors for "volume"`);
    expect(words(await run('/anomalies SBIN zzqx'))).toContain('Not understood: \\"zzqx\\"');
    expect(words(await run('/anomalies TCS and HDFCBANK'))).toContain('/anomalies HDFCBANK');
    expect((await run('/anomalies zzqx')).error).toContain('zzqx');
  });
});

/** The closes of a stock up to a day of the panel, and the stocks the strategies choose from. */
const upTo = (sym: string, day: number) => panel.stocks[sym].close.slice(0, day + 1).filter((c): c is number => !!c);
const LAST = panel.dates.length - 1;

describe('/screen and /strategies', () => {
  const data = ruleData(panel, feeds, universe);

  it('runs the rule of the strategy that was named, with its real past year', async () => {
    const rule = PRICE_RULES.find((r) => r.id === 'weekrev')!;
    const worst = (day: number) =>
      data.views
        .map((sv) => sv.sym)
        .filter((sym) => panel.stocks[sym].close[day] && upTo(sym, day).length > 5)
        .map((sym) => ({ sym, fell: 1 - upTo(sym, day).at(-1)! / upTo(sym, day).at(-6)!, traded: panel.stocks[sym].valCr[day]! }))
        .filter((s) => s.fell > 0)
        .sort((a, b) => b.fell - a.fell || b.traded - a.traded)
        .slice(0, rule.hold)
        .map((s) => s.sym);
    expect(matchesOn(rule, data).slice(0, rule.hold).map((m) => m.sv.sym)).toEqual(worst(LAST));

    const ends = panel.dates.flatMap((d, i) => (i < LAST && panel.dates[i + 1].slice(0, 7) !== d.slice(0, 7) ? [i] : [])).slice(-13);
    let value = 100;
    [...ends, LAST].slice(0, -1).forEach((a, i) => {
      const b = [...ends, LAST][i + 1];
      const held = worst(a);
      if (held.length) value *= held.reduce((sum, sym) => sum + upTo(sym, b).at(-1)! / upTo(sym, a).at(-1)!, 0) / held.length;
    });
    const year = ruleYear(rule, data)!;
    expect(year.rule.at(-1)).toBeCloseTo(value, 6);
    const shown = `${value >= 100 ? '+' : '−'}${Math.abs(value - 100).toFixed(1)}%`;
    const card = await run('/screen weekrev');
    expect(card.card?.sub).toContain(`the rule made ${shown}`);
    expect(words(card)).toContain('Brokerage, taxes and dividends are left out');
    expect(words(card)).toContain("today's list of leading stocks");
  });

  it('gives each strategy its own card', async () => {
    const cards = await Promise.all(PRICE_RULES.map((r) => run(`/screen ${r.id}`)));
    PRICE_RULES.forEach((r, i) => {
      expect(cards[i].general, r.id).toBeFalsy();
      expect(words(cards[i]), r.id).toContain(JSON.stringify(r.rule).slice(1, -1));
    });
    expect(new Set(cards.map((c) => JSON.stringify(c.card!.blocks.find((b) => b.type === 'movers')))).size).toBe(PRICE_RULES.length);
  });

  it('says plainly what it cannot run or does not know', async () => {
    for (const e of PLAYBOOK_ENTRIES.filter((x) => x.needs)) expect(await headline(`/screen ${e.id}`), e.id).toContain('cannot be run here');
    expect((await run('/screen zzqx')).error).toContain('zzqx');
    expect(await headline('/screen SBIN')).toMatch(/^SBIN is picked by/);
    expect(words(await run('/screen momentum SBIN'))).toMatch(/SBIN (is number \d+ of the \d+ that qualify|does not meet this rule)/);
    expect(strategyNamed('momentum 3 years')).toMatchObject({ entry: { id: 'momentum' }, rest: '3 years' });
  });

  it('lists all the strategies and counts those that did better', async () => {
    const card = await run('/strategies');
    const ahead = PRICE_RULES.filter((r) => ruleYear(r, data)!.rule.at(-1)! > ruleYear(r, data)!.all.at(-1)!).length;
    expect(leading(card.card!.headline)).toBe(ahead);
    expect(card.card!.kicker).toBe(`${PLAYBOOK_ENTRIES.length} strategies · ${PRICE_RULES.length} run here`);
    for (const e of PLAYBOOK_ENTRIES) expect(words(card), e.id).toContain(JSON.stringify(e.name).slice(1, -1));
  });
});

describe('/find', () => {
  const symbols = Object.keys(panel.stocks).filter((s) => getPanelSeriesViews(panel, feeds, universe).has(s));
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const above200 = symbols.filter((s) => upTo(s, LAST).length >= 200 && upTo(s, LAST).at(-1)! > mean(upTo(s, LAST).slice(-200)));
  const below200 = symbols.filter((s) => upTo(s, LAST).length >= 200 && upTo(s, LAST).at(-1)! < mean(upTo(s, LAST).slice(-200)));

  it('applies a condition in the direction that was typed', async () => {
    expect(leading(await headline('/find above 200 day'))).toBe(above200.length);
    expect(leading(await headline('/find below 200 day'))).toBe(below200.length);
    expect(leading(await headline('/find below 200 day average and price below 500'))).toBe(below200.filter((s) => upTo(s, LAST).at(-1)! < 500).length);
    const year = panel.dates.findIndex((d) => d >= `${Number(panel.asOf.slice(0, 4)) - 1}${panel.asOf.slice(4)}`);
    const nearHigh = symbols.filter((s) => {
      const held = panel.stocks[s].close.slice(year).filter((c): c is number => !!c);
      return panel.stocks[s].close.slice(0, year + 1).some(Boolean) && held.at(-1)! >= 0.95 * Math.max(...held);
    });
    expect(Math.abs(leading(await headline('/find near 52 week high')) - nearHigh.length)).toBeLessThanOrEqual(3);
  });

  it('applies every condition, and turns those after "not" around', async () => {
    const bank = new Set(panel.sectorMembers['Nifty Bank']);
    expect(leading(await headline('/find above 200 day excluding banks'))).toBe(above200.filter((s) => !bank.has(s)).length);
    expect(leading(await headline('/find bank stocks above 200 day'))).toBe(above200.filter((s) => bank.has(s)).length);
    const both = await run('/find rsi below 45 down over a month');
    for (const b of both.card!.blocks) if (b.type === 'movers') for (const r of b.rows) expect(r.change!, r.symbol).toBeLessThan(0);
  });

  it('names what it cannot check', async () => {
    expect((await run('/find p/e below 15')).error).toContain('no company accounts');
    expect((await run('/find zzqx')).error).toContain('zzqx');
    expect(words(await run('/find above 200 day zzqx'))).toContain('zzqx');
    expect(words(await run('/find oversold or above 200 day'))).toContain('a stock has to meet every condition');
    expect((await run('/find momentum')).fix).toContain('/screen momentum');
    expect((await run('/find SBIN')).fix).toContain('/ta SBIN');
  });
});

describe('/screens, /ace and the two windows', () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

  it('shows each public screen once and searches whole words', async () => {
    const saved = read<{ screens: KnowledgeScreen[] }>('knowledge_bank.json').screens;
    const rules = new Set(saved.map((s) => s.query.toLowerCase().replace(/\s+/g, '')));
    const { screens } = await loadKnowledgeBank();
    expect(screens).toHaveLength(rules.size);
    expect(await headline('/screens')).toContain(`${rules.size} different public stock screens`);
    expect(leading(await headline('/screens low debt'))).toBe(findScreens(screens, 'low debt').hits.length);
    expect(words(await run('/screens low debt zzqx'))).toContain('No screen mentions \\"zzqx\\"');
    expect((await run('/screens zzqx')).error).toContain('zzqx');
  });

  it('lists the rules the chat keeps', async () => {
    expect(await headline('/ace')).toMatch(/learned from you, and \d+ built in/);
  });

  it('keeps rules about different commands apart, and says where each came from', () => {
    const turn = (command: string) => ({ id: command, role: 'assistant' as const, text: '', command, ts: 0 });
    const aceCtx = { ontology, asOf: panel.asOf };
    let book = createSeedAcePlaybook();
    const builtIn = book.bullets.length;
    for (const liked of ['/ta SBIN', '/var SBIN', '/ta RELIANCE']) book = curateAceDeltas(book, reflectOnTurn(book, turn(liked), 'up', aceCtx).deltas);
    for (const rule of ['always add /fscore when checking a stock', 'always add /delivery when checking a stock']) {
      const asked = parseToolRewireIntent(rule, ontology)!;
      book = curateAceDeltas(book, [{ op: 'ADD', section: 'TOOL_ROUTING', content: asked.ruleSummary, rewireTrigger: asked.trigger, rewireTools: asked.tools, source: 'user_rewire' }]);
    }
    const learned = book.bullets.filter((b) => b.source !== 'seed');
    expect(learned).toHaveLength(4);
    for (const b of learned) for (const tool of b.rewireTools!) expect(b.content).toContain(tool);
    const card = aceCard('', book);
    expect(card.card!.headline).toBe(`4 rules learned from you, and ${builtIn} built in`);
    expect(words(card)).toContain('Written by you');
    expect(words(card)).not.toMatch(/liked \d/);
  });

  it('claims only what runs here', () => {
    const hub = text(renderToStaticMarkup(createElement(StrategyHubModal, { panel, feeds, universe, catalog, initialTab: 'playbook', onRunCommand: () => {}, onClose: () => {} })));
    expect(hub.match(/Runs here/g)).toHaveLength(PRICE_RULES.length);
    expect(hub.match(/Needs company accounts/g)).toHaveLength(PLAYBOOK_ENTRIES.length - PRICE_RULES.length);
    for (const e of PLAYBOOK_ENTRIES) expect(hub, e.id).toContain(e.name);
    const lab = text(renderToStaticMarkup(createElement(AlgoLabModal, { panel, feeds, universe, ontology, onRunCommand: () => {}, onClose: () => {} })));
    expect(lab).toContain(`${ALGO_LIBRARY.length} anomaly detectors`);
    for (const page of [hub, lab]) expect(page).not.toMatch(/live backtest|verified|institutional-grade|3Y data/i);
  });
});
