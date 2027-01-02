/**
 * Writes src/core/drawableVisuals.json: for each example command in the catalogue, the charts and tables its card really contains when
 * run on the data in public/data. webCatalog.ts lists only these, so nothing in the gallery opens a card without it.
 * Run it after changing any card: npm run visuals
 * A list that NSE sends with the nightly run and that has not come in yet is read from the sample kept for the tests, so that the
 * charts of its cards are known before its first day.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const listFile = path.join(root, 'src/core/drawableVisuals.json');
const data = (file) => path.join(root, 'public/data', file);
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const server = await createServer({ root, appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null } });
try {
  const load = (module) => server.ssrLoadModule(module);
  const { withLists } = await load('/src/core/__fixtures__/nseLists.ts');
  // The engine asks for its data files by address; here they come from disk.
  globalThis.fetch = async (url) => {
    const name = String(url).split('/data/')[1]?.split('?')[0] || '-';
    const text = fs.existsSync(data(name)) ? fs.readFileSync(data(name), 'utf8') : null;
    const body = withLists(name, text, true) ?? text;
    return body === null ? new Response('', { status: 404 }) : new Response(body);
  };
  const { drawnBy } = await load('/src/core/drawnBy.ts');
  const { toWebCatalog } = await load('/src/core/webCatalog.ts');
  const { StockOntology } = await load('/src/core/stockOntology.ts');
  const { parseUniverseData } = await load('/src/core/universeLoader.ts');
  const { DEFAULT_PROFILE } = await load('/src/core/personalization.ts');

  const catalog = toWebCatalog(json(data('catalog.json')), null);
  const panel = json(data('market_panel.json'));
  const universe = parseUniverseData(json(data('universe_latest.json')));
  const ontology = new StockOntology();
  ontology.seed(catalog.ontology, panel.names, []);
  ontology.registerUniverse(universe);
  const ctx = {
    catalog, panel, universe, ontology, feeds: json(data('live_feeds.json')), packIndex: json(data('pack_index.json')),
    watchlist: [], alerts: [], memories: [], profile: DEFAULT_PROFILE,
  };

  const before = json(listFile);
  const { list, quiet } = await drawnBy(catalog, ctx);
  for (const command of quiet) list[command] = [...new Set([...(before[command] || []), ...(list[command] || [])])];
  const sorted = Object.fromEntries(Object.keys(list).filter((c) => list[c].length).sort().map((c) => [c, list[c].sort()]));
  fs.writeFileSync(listFile, `{\n${Object.entries(sorted).map(([c, r]) => `  ${JSON.stringify(c)}: ${JSON.stringify(r)}`).join(',\n')}\n}\n`);

  const count = (l) => Object.values(l).flat().length;
  console.log(`${count(sorted)} charts and tables from ${Object.keys(sorted).length} example commands (was ${count(before)}).`);
  if (quiet.length) console.log(`Nothing to show today, so what was listed before is kept: ${quiet.join(', ')}.`);
} finally {
  await server.close();
}
