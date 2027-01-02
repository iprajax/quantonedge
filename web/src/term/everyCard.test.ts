import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROFILE } from '../core/personalization';
import { StockOntology } from '../core/stockOntology';
import { parseUniverseData } from '../core/universeLoader';
import { toWebCatalog } from '../core/webCatalog';
import type { CardPayload, CatalogData, LiveFeedsData, MarketPanelData, UniverseData } from '../types';
import { commandChoice } from './commandList';
import { RECORDED } from './recorded';
import { runTerminalCommand, type RunContext } from './terminalEngine';

const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/data', f), 'utf8')) as T;
const catalog = toWebCatalog(read<CatalogData>('catalog.json'));
const panel = read<MarketPanelData>('market_panel.json');
const universe = parseUniverseData(read<UniverseData>('universe_latest.json'));
const ontology = new StockOntology();
ontology.seed(catalog.ontology, panel.names, []);
ontology.registerUniverse(universe);
const packIndex = read<Record<string, string[]>>('pack_index.json');
const ctx: RunContext = { catalog, panel, feeds: read<LiveFeedsData>('live_feeds.json'), ontology, universe, packIndex, watchlist: ['SBIN', 'TCS'], alerts: [], memories: [], profile: DEFAULT_PROFILE };
const known = new Set([...catalog.commands.map((c) => c.id), ...Object.keys(catalog.aliases)]);

/** Every step a card offers: its suggestions, the rows, tiles and bars that open something, and commands named in its words. */
const steps = (card: CardPayload): string[] => {
  const out = (card.pills || []).filter((p) => p.startsWith('/'));
  JSON.stringify(card.card || {}, (key, v) => {
    if (key === 'action' && typeof v === 'string' && v.startsWith('/')) out.push(v);
    if (/^(?:text|sub|headline|summary|caption)$/.test(key) && typeof v === 'string') out.push(...(v.match(/(?<![\w/:.₹%)])\/[a-z][a-z0-9]{2,}\b(?!\/)/g) || []));
    return v;
  });
  return out;
};

describe('Every command, run with its own example and with each recorded subject', () => {
  const cards = new Map<string, CardPayload>();
  beforeAll(async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const file = path.resolve(__dirname, '../../public/data', String(input).split('/data/')[1]?.split('?')[0] || '-');
      return fs.existsSync(file) && fs.statSync(file).isFile() ? new Response(fs.readFileSync(file, 'utf8')) : new Response('', { status: 404 });
    });
    const recorded = Object.entries(packIndex).flatMap(([id, files]) => (known.has(id) ? files.map((f) => `/${id} ${f.replace(/\.json$/, '').slice(id.length).replace(/_/g, ' ')}`.trim()) : []));
    for (const line of new Set([...catalog.commands.flatMap((c) => { const choice = commandChoice(c); return 'run' in choice ? [choice.run] : []; }), ...recorded])) cards.set(line, (await runTerminalCommand(line, ctx)).card);
  }, 120_000);
  afterAll(() => vi.restoreAllMocks());

  it('offers only steps that open something', () => {
    const dead = [...cards].flatMap(([line, card]) => steps(card).filter((s) => !known.has(s.slice(1).split(/\s/)[0])).map((s) => `${line} offers ${s}`));
    expect(dead).toEqual([]);
  });

  it('names no colour in a recorded caption that this site does not draw', () => {
    const named = [...cards].flatMap(([line, card]) => (card.card?.blocks || []).flatMap((b) => (b.type === 'viz' && b.caption?.startsWith(RECORDED) && /\b(?:blue|saffron|violet|orange)\b/i.test(b.caption) ? [`${line}: ${b.caption}`] : [])));
    expect(named).toEqual([]);
  });
});
