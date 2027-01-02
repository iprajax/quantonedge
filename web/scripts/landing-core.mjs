import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Writes landing_core.json (about 40 KB): everything the landing page shows before the 8 MB market_panel.json is needed.
// It runs in the daily data refresh, where nothing from package.json is installed, and again in every build.
const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataFile = (name) => path.resolve(webDir, 'public/data', name);
const readJson = (name) => (fs.existsSync(dataFile(name)) ? JSON.parse(fs.readFileSync(dataFile(name), 'utf8')) : null);

const SHOWCASE = ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'ICICIBANK', 'SBIN'];
const INDICES = ['Nifty 50', 'Nifty Bank', 'Nifty Midcap 150', 'India VIX'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "01-Jan-2027" or "04-JAN-2027" -> "2027-01-01". */
function isoDate(text) {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(text || '');
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0;
  return month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

/** Last session's figures, each with its own date; a figure that is missing from the feeds is left out. */
function marketFacts(feeds, universe) {
  const facts = {};
  if (universe?.rows?.length) {
    const ex = universe.fields.indexOf('ex');
    const chg = universe.fields.indexOf('chg');
    const vol = universe.fields.indexOf('vol');
    // Counted as marketBreadth in src/term/kit.ts does: every NSE security that traded.
    const moves = universe.rows.filter((r) => String(r[ex]).startsWith('NSE') && r[vol] > 0).map((r) => Number(r[chg]) || 0);
    const up = moves.filter((v) => v > 0).length;
    const down = moves.filter((v) => v < 0).length;
    facts.breadth = { date: universe.asOf, up, down, flat: moves.length - up - down };
  }
  const flow = (re) => feeds?.fiidii?.find((x) => re.test(x.category || ''));
  const fii = flow(/^FII/i);
  const dii = flow(/^DII/i);
  if (isoDate(fii?.date) && fii.date === dii?.date) {
    facts.flows = { date: isoDate(fii.date), fii: Number(fii.netValue), dii: Number(dii.netValue) };
  }
  const futures = feeds?.participantOi?.find((x) => x.type === 'FII');
  if (futures) facts.fiiFutures = { date: feeds.participantDate, longPct: futures.futIdxLongPct, net: futures.futIdxNet };
  if (isoDate(feeds?.foBan?.date)) facts.foBan = { date: isoDate(feeds.foBan.date), symbols: feeds.foBan.symbols || [] };
  const ipo = feeds?.ipo;
  if (ipo?.stats) {
    const listed = new Set((ipo.listed || []).map((x) => x.symbol));
    facts.ipo = { asOf: ipo.asOf, pricesAsOf: ipo.pricesAsOf, books: ipo.books.filter((b) => !listed.has(b.symbol)), stats: ipo.stats };
  }
  return facts;
}

/**
 * How many charts and commands the website offers, by the same rule the app uses (src/core/webCatalog.ts).
 * The data refresh cannot compile that file; neither the rule nor catalog.json changes there, so the counts of the last build stay.
 */
async function catalogCounts(previous) {
  const catalog = readJson('catalog.json');
  const rule = path.resolve(webDir, 'src/core/webCatalog.ts');
  let web = catalog;
  if (fs.existsSync(rule)) {
    const esbuild = await import('esbuild').catch(() => null);
    if (!esbuild) return previous;
    const out = await esbuild.build({ entryPoints: [rule], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error' });
    const { toWebCatalog } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].contents).toString('base64')}`);
    web = toWebCatalog(catalog);
  }
  return { visuals: web.visuals.length, commands: web.commands.length };
}

const panel = readJson('market_panel.json');
if (panel) {
  const previous = readJson('landing_core.json');
  const universe = readJson('universe_latest.json');
  const isFund = universe?.fields.indexOf('fund') ?? -1;
  const funds = new Set(isFund < 0 ? [] : universe.rows.filter((r) => r[isFund]).map((r) => r[0]));
  const from = Math.max(0, panel.dates.length - 260);
  const stocks = {};
  const names = {};
  for (const sym of SHOWCASE) {
    const st = panel.stocks?.[sym];
    if (!st) continue;
    stocks[sym] = {
      close: (st.close || []).slice(from).map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : null)),
      vol: (st.vol || []).slice(from),
    };
    if (panel.names?.[sym]) names[sym] = panel.names[sym];
  }
  const indices = {};
  for (const k of INDICES) {
    const idx = panel.indices?.[k];
    if (idx) indices[k] = idx.series ? { ...idx, series: idx.series.slice(from) } : idx;
  }
  const core = {
    asOf: panel.asOf,
    panelBuiltAt: panel.panelBuiltAt,
    days: panel.days || panel.dates.length,
    universeCount: panel.universeCount,
    dates: panel.dates.slice(from),
    indices,
    stocks,
    names,
    facts: marketFacts(readJson('live_feeds.json'), universe),
    counts: {
      ...(await catalogCounts(previous?.counts)),
      // The market scan reads every leading stock with at least 30 closes, and no funds (getPanelSeriesViews in src/core/algoRouter.ts).
      scanStocks: Object.entries(panel.stocks).filter(([sym, s]) => !funds.has(sym) && s.close.filter((c) => c > 0).length >= 30).length,
    },
    _isLandingCore: true,
  };
  fs.writeFileSync(dataFile('landing_core.json'), JSON.stringify(core));
  console.log(`Generated landing_core.json (${Math.round(fs.statSync(dataFile('landing_core.json')).size / 1024)} KB) for ${core.asOf}`);
}
