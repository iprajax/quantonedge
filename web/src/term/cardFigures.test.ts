import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OptionsData } from '../core/optionsData';
import { DEFAULT_PROFILE } from '../core/personalization';
import { StockOntology } from '../core/stockOntology';
import { parseUniverseData } from '../core/universeLoader';
import { toWebCatalog } from '../core/webCatalog';
import { formatInrCompact } from '../core/whatIfMath';
import type { CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { heldFor } from './desks/toolsTax';
import { commandList } from './commandList';
import { inr, shortInr } from './format';
import { runTerminalCommand, type RunContext } from './terminalEngine';

const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/data', f), 'utf8')) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const panel = read<MarketPanelData>('market_panel.json');
const options = read<OptionsData>('options.json');
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
ontology.registerUniverse(universe);
const ctx: RunContext = { catalog, panel, feeds: read<LiveFeedsData>('live_feeds.json'), ontology, universe, packIndex: read('pack_index.json'), watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
const run = async (cmd: string, over: Partial<RunContext> = {}): Promise<CardPayload> => (await runTerminalCommand(cmd, { ...ctx, ...over })).card;
const text = (c: CardPayload) => JSON.stringify([c.card, c.summary]);
const inIndia = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** Only the files of this site answer. */
beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = String(input).split('/data/')[1]?.split('?')[0] || '-';
    const at = path.resolve(__dirname, '../../public/data', file);
    return fs.existsSync(at) ? new Response(fs.readFileSync(at, 'utf8')) : new Response('', { status: 404 });
  });
});
afterEach(() => vi.restoreAllMocks());

describe('An index asked for by name', () => {
  // An index with members and a level, and no past closes of its own here.
  const bare = Object.keys(panel.indices).filter((n) => !panel.indices[n].series?.length && panel.indices[n].close);

  it('gives the level of that index, never a fund or a share with a like name', async () => {
    expect(bare.length).toBeGreaterThan(0);
    for (const name of [...bare.slice(0, 4), 'Nifty Next 50', 'Nifty Midcap 150']) {
      const card = await run(`/quote ${name}`);
      expect(text(card), name).toContain(inIndia(panel.indices[name].close));
    }
  });

  it('is never said to have no price when its level is known', async () => {
    const card = await run(`/move 10 ${bare[0]}`);
    expect(card.error).toBeUndefined();
    expect(card.card?.headline).toContain(`${inIndia(panel.indices[bare[0]].close)} would become`);
  });

  it('moves on /vix by what the exchange says it moved', async () => {
    expect(text(await run('/vix'))).toContain(`"change":${panel.indices['India VIX'].chg}`);
  });
});

describe('Money', () => {
  it('has Indian commas above a thousand crore', () => {
    expect(shortInr(1972.45e7)).toBe('₹1,972.45 Cr');
    expect(formatInrCompact(1972.45e7)).toContain('1,972.45');
  });

  it('tells what shares already held are worth, when no move was asked for', async () => {
    const { close } = universe.bySymbol.get('SBIN')!;
    const paid = Math.round(close / 2);
    const up = await run(`/move 0 SBIN 100 ${paid}`);
    expect(up.card?.headline).toBe(`100 shares of SBIN bought at ${inr(paid)} are ${shortInr(100 * (close - paid))} up`);
    expect((await run(`/move 0 SBIN 100 ${Math.round(close * 2)}`)).card?.headline).toMatch(/ down$/);
  });

  it('starts a savings goal from nothing when no savings were typed', async () => {
    const need = 5e6 / [...Array(120)].reduce((sum: number) => (sum + 1) * 1.01, 0);
    const card = await run('/goal 50 lakh 0 12% 10y');
    expect(Number(/₹([\d,]+) a month/.exec(card.card!.headline)![1].replace(/,/g, ''))).toBeCloseTo(need, -1);
    expect((await run('/goal 50 lakh')).card?.headline).toBe(card.card?.headline);
    expect((await run('/goal 50 lakh 5 lakh 0% 10y')).error).toBeUndefined();
  });

  it('reads how long shares were held, and taxes them by it', async () => {
    for (const [words, kind] of [['6 months', 'STCG'], ['12 months', 'STCG'], ['after 1 year', 'LTCG'], ['400 days', 'LTCG'], ['within a year', 'STCG'], ['3 years', 'LTCG']]) expect(heldFor(words)?.kind, words).toBe(kind);
    expect(heldFor('4 lakh')).toBeNull();
    expect(text(await run('/tax 4 lakh 6 months'))).toContain('20%');
    expect((await run('/tax 50000 loss 6 months')).card?.headline).not.toMatch(/tax of/i);
  });
});

describe('Option cards', () => {
  const far = (side: 'callWall' | 'putWall') =>
    Object.entries(options.chains).find(([, c]) => c.expiries[0] && !c.expiries[0].strikes.some((s) => s[0] === c.expiries[0][side]))?.[0];

  it('name the strikes with the most open contracts of the whole list, and say when one is not held', async () => {
    for (const code of ['SBIN', far('callWall'), far('putWall')]) {
      if (!code) continue;
      const e = options.chains[code].expiries[0];
      const card = await run(`/optionchain ${code}`);
      expect(card.card?.headline, code).toContain(`most open calls at ${inIndia(e.callWall)}, most open puts at ${inIndia(e.putWall)}`);
      if (code !== 'SBIN') expect(text(card), code).toContain('not held here');
    }
  });

  it('compare a strike with the close, not with the futures file', async () => {
    const day = universe.asOf === options.asOf ? universe.bySymbol.get('SBIN')!.close : options.chains.SBIN.spot;
    expect(text(await run('/optionchain SBIN'))).toContain(inIndia(day));
  });
});

describe('Finding a command', () => {
  it('keeps the calculators together, and matches every word of a search', async () => {
    const group = (id: string) => commandList(catalog).find((c) => c.id === id)?.groupTitle;
    for (const id of ['fd', 'goal', 'grow', 'move', 'tax']) expect(group(id), id).toBe(group('sip'));
    expect(text(await run('/help stop loss'))).toContain('No command matches');
    expect(text(await run('/help dividend'))).toContain('divhistory');
  });
});
