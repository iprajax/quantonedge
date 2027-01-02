import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROFILE } from '../core/personalization';
import { StockOntology } from '../core/stockOntology';
import { parseUniverseData } from '../core/universeLoader';
import { toWebCatalog } from '../core/webCatalog';
import type { CardBlock, CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { MAP_TILES } from './kit';
import { runTerminalCommand, type RunContext } from './terminalEngine';

const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/data', f), 'utf8')) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const panel = read<MarketPanelData>('market_panel.json');
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
ontology.registerUniverse(universe);
const ctx: RunContext = { catalog, panel, feeds: read<LiveFeedsData>('live_feeds.json'), ontology, universe, packIndex: read('pack_index.json'), watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE };
const run = async (cmd: string, over: Partial<RunContext> = {}): Promise<CardPayload> => (await runTerminalCommand(cmd, { ...ctx, ...over })).card;
/** Files a test puts in place of the site's own. */
const pinned: Record<string, unknown> = {};
const blocks = (c: CardPayload, type: CardBlock['type']) => (c.card?.blocks || []).filter((b) => b.type === type) as never[];
const tableOf = (c: CardPayload) => blocks(c, 'table')[0] as { title?: string; rows: { cells: string[] }[] };

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = String(input).split('/data/')[1]?.split('?')[0] || '-';
    if (pinned[file]) return new Response(JSON.stringify(pinned[file]));
    const at = path.resolve(__dirname, '../../public/data', file);
    return fs.existsSync(at) && fs.statSync(at).isFile() ? new Response(fs.readFileSync(at, 'utf8')) : new Response('', { status: 404 });
  });
});
afterEach(() => {
  for (const f of Object.keys(pinned)) delete pinned[f];
  vi.restoreAllMocks();
});

describe('A list for an index', () => {
  it('counts every member, also those outside the leading stocks', async () => {
    for (const name of ['Nifty Media', 'Nifty PSU Bank', 'Nifty Realty']) {
      const members = panel.sectorMembers[name].length;
      const [b] = blocks(await run(`/breadth ${name.replace('Nifty ', '')}`), 'breadth') as { up: number; down: number; flat: number }[];
      expect(b.up + b.down + b.flat, name).toBe(members);
    }
  });

  it('does not give one typed list the result of another', async () => {
    const [a, b] = [await run('/breadth SBIN ITC LT'), await run('/breadth TCS WIPRO HCLTECH')];
    expect(JSON.stringify(a.card)).toContain('ITC');
    expect(JSON.stringify(b.card)).toContain('WIPRO');
    expect(JSON.stringify(b.card)).not.toContain('"ITC"');
  });
});

describe('A screen', () => {
  it('shows as many rows as were asked for', async () => {
    const short = tableOf(await run('/oversold')).rows.length;
    const all = tableOf(await run('/oversold all')).rows.length;
    expect(all).toBeGreaterThanOrEqual(short);
    expect(tableOf(await run('/oversold 3')).rows.length).toBe(Math.min(3, all));
  });
});

describe('The P/E of an index', () => {
  it('has the same first decimal in the headline, the tiles and the note', async () => {
    for (const name of ['Pharma', 'Bank', 'IT']) {
      const card = await run(`/indexpe ${name}`);
      const pe = panel.indices[`Nifty ${name}`].pe!;
      const tile = (blocks(card, 'kpis')[0] as { items: { label: string; value: string }[] }).items.find((i) => i.label === 'P/E')!;
      expect(tile.value, name).toBe(`${(Math.round(pe * 10) / 10).toFixed(1)}×`);
      expect(card.card!.sub, name).toContain(`${(Math.round(pe * 10) / 10).toFixed(1)} times`);
    }
  });
});

describe('The link between sectors', () => {
  it('compares one sector with the others when only one is named', async () => {
    const card = await run('/sectorcorr IT');
    expect(card.card?.headline).toMatch(/^IT moved most like .+ and least like /);
    expect(tableOf(card).rows.every((r) => r.cells[0] !== 'IT')).toBe(true);
  });
});

describe('A split on the same day as a bonus', () => {
  const day = new Date(Date.parse(panel.asOf) - 10 * 86_400_000).toISOString().slice(0, 10);

  it('counts both in the number of shares one share became', async () => {
    pinned['corporate_actions.json'] = { applied: [
      { symbol: 'SBIN', exDate: day, ratio: 0.05, kind: 'split', text: 'BONUS 3:1/FVSPLT FRM RS 10 TO RS 2' },
      { symbol: 'ITC', exDate: day, ratio: 0.5, kind: 'split', text: 'FVSPLT FRM RS 2 TO RE 1' },
    ] };
    const { card } = await run('/splits', { feeds: { ...ctx.feeds, generatedAt: 'split-and-bonus', builtAt: 'split-and-bonus' } as LiveFeedsData });
    const bars = (card!.blocks.find((b) => b.type === 'viz' && b.viz === 'netbars') as unknown as { data: { items: { label: string; value: number }[] } }).data.items;
    expect(Object.fromEntries(bars.map((b) => [b.label, b.value]))).toEqual({ SBIN: 20, ITC: 2 });
  });
});

describe('A tile map', () => {
  type Tiles = { viz: string; caption?: string; data: { items: { label: string }[] } };
  const mapOf = async (cmd: string) => (blocks(await run(cmd), 'viz') as Tiles[]).find((b) => b.viz === 'treemap');

  it('draws no more stocks than a phone has room to name, and says how many', async () => {
    for (const cmd of ['/heatmap', '/heatmap Nifty 50', '/delivmap', '/sector Nifty 50', '/peers SBIN']) {
      const map = await mapOf(cmd);
      expect(map!.data.items.length, cmd).toBeLessThanOrEqual(MAP_TILES);
      if (map!.data.items.length === MAP_TILES) expect(map!.caption, cmd).toContain(`The ${MAP_TILES} `);
    }
  });

  it('gives each kind of ETF a short name that is its own', async () => {
    const names = (await mapOf('/etfmap'))!.data.items.map((i) => i.label);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).not.toMatch(/^Nifty [A-Z]|cap \d/);
  });
});

describe('The same change on one card', () => {
  it('reads the same in the chart as in the words', async () => {
    const sym = Object.keys(panel.stocks).find((s) => universe.bySymbol.has(s))!;
    const card = await run(`/returns ${sym}`);
    const values = (blocks(card, 'viz') as { viz: string; data: { items: { value: number }[] } }[]).find((b) => b.viz === 'netbars')!.data.items.map((i) => i.value);
    const shown = JSON.stringify([card.card!.headline, card.card!.sub, blocks(card, 'table'), blocks(card, 'kpis')]);
    expect(values.length).toBeGreaterThan(0);
    for (const v of values) expect(shown).toContain(`${Math.abs(v).toFixed(1)}%`);
  });
});
