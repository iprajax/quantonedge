import { clearDataFiles, indexDaysOf, type Payouts } from '../core/dataFiles';
import type {
  AnswerOrigin,
  AnswerProvenance,
  CardPayload,
  CatalogData,
  LiveFeedsData,
  MarketPanelData,
  MemoryBullet,
  PersonalizationProfile,
  PriceAlert,
} from '../types';
import {
  describeDataFreshness,
  describeDataRecency,
  formatIstTimestamp,
  readRefreshRuns,
  type LiveRefreshResult,
} from '../core/marketRefresher';
import { priceNote } from '../core/priceNotes';
import { deskCard } from './desks';
import { withDayOf } from './desks/company';
import { EVENT_COMMANDS } from './desks/events';
import { istDay, withDates } from './desks/eventsData';
import { comingUp } from './desks/eventsDates';
import { PLACES_OWN_CHARTS } from './desks/funds';
import { isLiveMarket } from './desks/market';
import { readAsk, SECTOR_COMMANDS } from './desks/sectorKit';
import { isStockDesk } from './desks/stock';
import { IPO_COMMANDS } from './ipoDesk';
import { companyOnly, companyOnlyCard, noHoldingsCard } from './plainCards';
import { clearRecordedCache, recordedCharts } from './recorded';
import { indexIn, similarStocks, stocksIn } from '../core/stockLookup';
import { CALCULATOR, parseIsoMs, resolveProvenanceState } from '../state/provenanceState';
import type { StockOntology } from '../core/stockOntology';
import { codeNow, type UniverseIndex } from '../core/universeLoader';
import { NEEDS_HOLDINGS } from '../core/webCatalog';
import { ALGO_LIBRARY } from '../core/algoLibrary';
import { loadHistory, niceDate } from './kit';

export interface RunContext {
  catalog: CatalogData;
  panel: MarketPanelData;
  feeds: LiveFeedsData;
  packIndex: Record<string, string[]>;
  ontology: StockOntology;
  universe?: UniverseIndex | null;
  /** NSE's board meetings ahead and dividends since December 2023, loaded for the cards that list dates: see withDates. */
  dated?: { meetings: [string, string, string][]; asOf: string; paid: Payouts | null };
  watchlist: string[];
  alerts: PriceAlert[];
  profile: PersonalizationProfile;
  memories?: MemoryBullet[];
  liveRefresh?: LiveRefreshResult | null;
  onAddAlert?: (a: PriceAlert) => void;
  onRemoveAlerts?: (ids: string[]) => void;
  onTrackWatch?: (sym: string) => void;
  /** Adds stocks to the saved watchlist, or takes them off it. */
  onWatch?: (codes: string[], add: boolean) => void;
  onAddMemory?: (text: string) => void;
  onForgetNotes?: (ids: string[]) => void;
  /** Clears what the loaded AI model remembers of the chat; false when no model is loaded. */
  onResetModelMemory?: () => boolean;
}

/** Forgets the recorded charts and data files already loaded, when new data arrives. */
export function clearPackCache(): void {
  clearRecordedCache();
  clearDataFiles();
}

function cardErr(message: string, fix?: string): CardPayload {
  return { error: message, fix };
}

const STOCK_COMMANDS = new Set([
  'ta', 'chart', 'price', 'quote', 'rsi', 'macd', 'drawdown', 'var', 'fib', 'pivots', 'mtf', 'why', 'scorecard', 'dcf', 'fscore',
  'deepcompare', 'compare', 'pairs',
]);

/** Commands that may name a stock among other words, so its history is loaded but the rest is left as typed. */
const MAY_NAME_STOCK = new Set(['delivery', 'move', 'alert', 'breakeven', 'watch', 'health', 'redflags', 'correlation', 'margincheck', 'events', 'results']);

/** Commands whose argument names stocks (or an index), going by the example in the catalogue. */
function takesStock(id: string, ctx: RunContext): boolean {
  if (STOCK_COMMANDS.has(id)) return true;
  const meta = ctx.catalog.commands.find((c) => c.id === id);
  return meta?.groupTitle === 'Stock' && /\[symbol\]|\s[A-Z]{4,}\b/i.test(meta.usage) && !/^(strategies|screens?|find|peers)$/.test(id);
}

/** Turns typed company names into codes, or says which name matched nothing, so no card falls back to another company. */
function withStockCodes(id: string, arg: string, ctx: RunContext): { arg: string; problem?: CardPayload } {
  if (!arg.trim() || !takesStock(id, ctx) || indexIn(arg, ctx.panel)) return { arg };
  const { subjects, unknown, text } = stocksIn(arg, ctx);
  const comparing = /^(deepcompare|compare|pairs|\w+vs)$/.test(id);
  if (!unknown.length || (subjects.length && !(comparing && subjects.length < 2))) return { arg: text };
  const like = similarStocks(unknown[0], ctx).map((u) => `${u.name} (/${id} ${u.sym})`);
  return {
    arg,
    problem: cardErr(
      `No NSE or BSE stock matches "${unknown[0]}".`,
      like.length ? `Names that start the same way: ${like.join(', ')}.` : `Check the spelling or use its NSE code, for example /${id} SBIN.`,
    ),
  };
}

/** Loads the history of the stocks a command names, so its card can use them. */
async function loadNamedStocks(id: string, arg: string, ctx: RunContext): Promise<void> {
  if (!arg.trim() || !(takesStock(id, ctx) || MAY_NAME_STOCK.has(id))) return;
  await Promise.all(stocksIn(arg, ctx).symbols.slice(0, 6).map((sym) => loadHistory(sym, ctx)));
}

/** The price file holds past closes of the best-known indices. Any other one named gets them from its own file, for this command only. */
async function withNamedIndices(id: string, arg: string, ctx: RunContext): Promise<RunContext> {
  const { panel } = ctx;
  const typed = SECTOR_COMMANDS.has(id) ? readAsk(arg, ctx).places.map((p) => p.name) : [indexIn(arg, panel), ...stocksIn(arg, ctx).indices];
  const named = [...new Set(typed)].filter((n): n is string => !!n && !!panel.indices[n] && !panel.indices[n].series);
  if (!named.length) return ctx;
  const indices = { ...panel.indices };
  await Promise.all(named.map(async (name) => {
    const days = await indexDaysOf(name, panel);
    const at = days && new Map(days.dates.map((d, i) => [d, days.c[i]]));
    if (at) indices[name] = { ...indices[name], series: panel.dates.map((d) => at.get(d) ?? null) };
  }));
  return { ...ctx, panel: { ...panel, indices } };
}

/** Adds the commands of the same subject or market to what a card suggests next. */
function attachSeeAlso(id: string, arg: string, card: CardPayload, catalog: CatalogData): CardPayload {
  if (card.error) return card;
  const a = arg.trim();
  const extra: string[] = [];
  for (const grp of catalog.sameSubject || []) {
    if (grp.includes(id)) {
      for (const s of grp) if (s !== id && !/^(holdtrend|shareholding)$/.test(s)) extra.push(a ? `/${s} ${a}` : `/${s}`);
    }
  }
  for (const grp of catalog.sameMarket || []) {
    if (grp.includes(id)) {
      for (const s of grp) if (s !== id) extra.push(`/${s}`);
    }
  }
  if (!extra.length) return card;
  const own = card.pills || [];
  const ofIndex = Boolean(card._index);
  const add = extra.filter((m) => !own.some((o) => o.split(' ')[0] === m.split(' ')[0]) && !(ofIndex && companyOnly(m.slice(1).split(' ')[0])));
  if (!add.length) return card;
  const pills = [...own.slice(0, Math.max(0, 6 - add.length)), ...add].slice(0, 6);
  return { ...card, pills };
}

/** Cards built whole from current data, where an old recorded chart would only contradict them, or which place their own recordings. */
function isLiveOnly(id: string): boolean {
  return isStockDesk(id) || ALGO_COMMANDS.has(id) || IPO_COMMANDS.has(id) || SECTOR_COMMANDS.has(id) || PLACES_OWN_CHARTS.has(id) || EVENT_COMMANDS.has(id) || isLiveMarket(id);
}

/** Adds the recorded charts of this command, when there are any for exactly what was asked and the card has none of that kind. */
async function withRecordedCharts(id: string, arg: string, card: CardPayload, ctx: RunContext): Promise<CardPayload> {
  if (!card.card || card._liveSync || NEEDS_HOLDINGS.has(id) || isLiveOnly(id) || (!arg && takesStock(id, ctx))) return card;
  const drawn = new Set(card.card.blocks.map((b) => (b.type === 'viz' ? b.viz : '')));
  const recorded = (await recordedCharts(id, arg, ctx)).filter((b) => b.type === 'viz' && !drawn.has(b.viz));
  return recorded.length ? { ...card, card: { ...card.card, blocks: [...card.card.blocks, ...recorded] } } : card;
}

/** Cards from the daily exchange lists, which have a date of their own. */
const FEED_COMMANDS = new Set(['tape', 'delivery', 'delivleaders', 'delivdist', 'intradaychurn', 'bulk', 'block', 'bulktape', 'blocktape', 'news', 'bse', 'radar', 'filings', 'fiidii', 'events', 'results']);

const CALCULATORS = new Set([
  'move', 'tax', 'fire', 'goal', 'regret', 'margincheck', 'breakeven', 'fd', 'montecarlo',
  'grow', 'sip', 'stepup', 'swp', 'emi', 'retire', 'lumpsum', 'regime80c', 'debtladder', 'glidepath', 'xirr', 'divladder',
]);

const ALGO_COMMANDS = new Set(['anomalies', 'anomaly', 'algo', 'algos', 'scan', 'detect', 'runalgo']);

function attachProvenance(id: string, arg: string, card: CardPayload, ctx: RunContext, ms: number): CardPayload {
  if (card.provenance) return card;
  const sources = (card.sources?.length ? card.sources : ['QuantOnEdge']).map((s) => s.replace(/\b20\d\d-\d\d-\d\d\b/g, niceDate));
  // Only a card that really fetched something says so; a source's name is no proof of it.
  const live = Boolean(card._liveSync);
  const origin: AnswerOrigin = live ? 'live_web' : 'dataset';
  const sums = !live && CALCULATORS.has(id);
  const usesPrices = /nse|bse/i.test(sources.join(' '));
  const nowMs = Date.now();
  const answeredAtIst = formatIstTimestamp(nowMs);
  const ownDate = typeof card._dataDate === 'string' && card._dataDate ? card._dataDate : null;
  const savedDate = (FEED_COMMANDS.has(id) && (ctx.feeds.deliveryDate || ctx.feeds.generatedAt?.slice(0, 10))) || ctx.panel.asOf;
  const dataDate = live ? `${ownDate || istDay(nowMs)} (Live)` : ownDate || savedDate;
  const fresh = describeDataFreshness(dataDate, nowMs);
  const originLabel = live
    ? 'Fetched just now'
    : sums
      ? usesPrices ? 'Calculator, with closing prices' : CALCULATOR
      : ALGO_COMMANDS.has(id) ? `${ALGO_LIBRARY.length} detectors` : 'Prices and lists saved on this website';
  const pulledFrom = live
    ? `Live Public API (${sources.join(', ')})`
    : sums
      ? `Arithmetic in your browser${usesPrices ? ', with the closing prices saved here' : ''}`
      : sources[0];

  // The time the exchange files were fetched says more than the time this browser last looked for newer ones.
  const syncedAtMs = live ? null : parseIsoMs(ctx.feeds?.generatedAt) || (typeof localStorage !== 'undefined' && readRefreshRuns()['daily-prices']) || null;
  const syncedAtIst = syncedAtMs ? formatIstTimestamp(syncedAtMs) : undefined;
  const view = resolveProvenanceState({
    origin, isArchived: false, dataDate, syncedAtMs, syncedAtIst, computedAtMs: nowMs, answeredAtIst, ms, pulledFrom, originLabel, isLatestOverride: live || fresh.fresh, nowMs,
  });

  const provenance: AnswerProvenance = {
    origin,
    originLabel,
    connectivity: view.connectivity,
    dataAgeLabel: describeDataRecency(dataDate, nowMs, live).ageText,
    syncedAtMs,
    syncedAtIso: live ? undefined : ctx.feeds?.generatedAt,
    syncedAtIst,
    computedAtMs: nowMs,
    pulledFrom,
    dataDate,
    panelAsOf: ctx.panel.asOf,
    answeredAtIst,
    isLatest: view.isLatest,
    freshnessBadge: view.topRightBadge,
    dataFreshness: live ? `Fetched at ${answeredAtIst} IST` : sums && !usesPrices ? 'No market prices were needed' : fresh.label,
    modelUsed: 'None: no AI wrote this card',
    command: `/${id}${arg ? ` ${arg}` : ''}`,
    steps: [
      `Worked out in your browser at ${answeredAtIst} IST.`,
      live
        ? `Fetched from ${sources.join(', ')}.`
        : sums && !usesPrices
          ? 'No market prices were needed.'
          : `Figures from ${sources.join(', ')}${sources.some((s) => s.includes(niceDate(dataDate))) ? '' : `, up to ${niceDate(dataDate)}`}.${syncedAtIst ? ` The saved data was last refreshed at ${syncedAtIst} IST.` : ''}`,
      'Every figure comes from that source or is calculated from it by a fixed rule.',
    ],
    sources,
    privacyNote: live ? 'Only what you asked about was sent' : 'Worked out in your browser',
    ms,
  };
  return { ...card, sources, provenance };
}

/** Runs one typed command and returns its card. */
/** A watchlist or an alert saved under a code that has changed since is read, and shown, under the new one. */
const withCodesNow = (ctx: RunContext): RunContext => ({
  ...ctx,
  watchlist: [...new Set(ctx.watchlist.map((sym) => codeNow(sym, ctx.universe)))],
  alerts: ctx.alerts.map((a) => ({ ...a, symbol: codeNow(a.symbol, ctx.universe) })),
  // What is taken off is named as it was saved.
  onWatch: ctx.onWatch && ((codes, add) => ctx.onWatch!(add ? codes : ctx.watchlist.filter((sym) => codes.includes(codeNow(sym, ctx.universe))), add)),
});

export async function runTerminalCommand(rawCommand: string, saved: RunContext): Promise<{ id: string; arg: string; card: CardPayload }> {
  const now = withCodesNow(saved);
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const trimmed = rawCommand.trim();
  const withoutSlash = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;
  const sp = withoutSlash.indexOf(' ');
  const rawId = (sp < 0 ? withoutSlash : withoutSlash.slice(0, sp)).toLowerCase();
  const typed = sp < 0 ? '' : withoutSlash.slice(sp + 1).trim();
  const id = (Object.hasOwn(now.catalog.aliases || {}, rawId) ? now.catalog.aliases[rawId] : rawId).toLowerCase();
  const ctx = await withNamedIndices(id, typed, now);
  const { arg, problem } = withStockCodes(id, typed, ctx);

  await loadNamedStocks(id, arg, ctx);
  const rawCard = problem || cannotAnswer(id, arg, ctx) || (await deskCard(id, arg, ctx)) || cardErr(`Unknown command "/${id}". Type / to search all ${ctx.catalog.counts.commands} commands or run /artifacts.`);
  const hydrated = await withRecordedCharts(id, arg, rawCard, ctx);
  const withSeeAlso = attachSeeAlso(id, arg, withPriceNotes(id, arg, withDayOf(id, arg, hydrated, ctx), id === 'ta' || id === 'quote' ? await withDates(ctx) : ctx), ctx.catalog);
  const ms = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
  return { id, arg, card: attachProvenance(id, arg, withSeeAlso, ctx, ms) };
}

/** The commands no desk can answer: about the user's holdings, or about a company when an index was named. */
function cannotAnswer(id: string, arg: string, ctx: RunContext): CardPayload | null {
  if (NEEDS_HOLDINGS.has(id)) return noHoldingsCard(id);
  const index = companyOnly(id) ? indexIn(arg, ctx.panel) : null;
  if (!index) return null;
  return companyOnlyCard(id, index, ctx.catalog.commands.find((c) => c.id === id)?.help || '', ctx);
}

/** Says so on a stock's card when its prices hold a jump that could not be adjusted, or when it has a dated event ahead. */
function withPriceNotes(id: string, arg: string, card: CardPayload, ctx: RunContext): CardPayload {
  if (!card.card?.blocks || id === 'news' || id === 'bse' || indexIn(arg, ctx.panel)) return card;
  const notes = [...new Set(arg.split(/\s+/))].map((t) => priceNote(t, ctx.panel)).filter((t) => t != null);
  const ahead = id === 'ta' || id === 'quote' ? comingUp(arg.split(/\s+/)[0].toUpperCase(), ctx, istDay(Date.now())) : [];
  return notes.length || ahead.length ? { ...card, card: { ...card.card, blocks: [...notes.map((text) => ({ type: 'note' as const, text })), ...card.card.blocks, ...ahead] } } : card;
}

// The app asks the loaded engine for these, so neither is in the first download.
export { buildMarketAnomalyCard } from './desks/anomaly';
export { ipoFacts } from './ipoDesk';
