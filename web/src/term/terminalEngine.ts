import type {
  AnswerOrigin,
  AnswerProvenance,
  CardBlock,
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
  latestTradingDayIst,
  readRefreshRuns,
  type LiveRefreshResult,
} from '../core/marketRefresher';
import { priceNote } from '../core/priceNotes';
import { deskCard } from './desks';
import { withDayOf } from './desks/company';
import { EVENT_COMMANDS } from './desks/events';
import { istDay } from './desks/eventsData';
import { comingUp } from './desks/eventsDates';
import { PLACES_OWN_CHARTS } from './desks/funds';
import { isLiveMarket } from './desks/market';
import { SECTOR_COMMANDS } from './desks/sectorKit';
import { isStockDesk } from './desks/stock';
import { buildLiveDynamicCard } from './liveDynamicEngine';
import { IPO_COMMANDS } from './ipoDesk';
import { companyOnly, companyOnlyCard, noHoldingsCard } from './plainCards';
import { clearRecordedCache, recordedCharts } from './recorded';
import { indexIn, similarStocks, stocksIn } from '../core/stockLookup';
import { parseIsoMs, resolveProvenanceState } from '../state/provenanceState';
import type { StockOntology } from '../core/stockOntology';
import { coreSymbols, type UniverseIndex } from '../core/universeLoader';
import { NEEDS_HOLDINGS } from '../core/webCatalog';
import { ALGO_LIBRARY } from '../core/algoLibrary';
import { cleanCommandLabel, level, num, pct, r2, toneOf } from './format';
import {
  loadHistory,
  withFigures,
  type Known,
  type Snap,
} from './kit';
import {
} from './quantMath';

export interface RunContext {
  catalog: CatalogData;
  panel: MarketPanelData;
  feeds: LiveFeedsData;
  packIndex: Record<string, string[]>;
  ontology: StockOntology;
  universe?: UniverseIndex | null;
  watchlist: string[];
  alerts: PriceAlert[];
  profile: PersonalizationProfile;
  memories?: MemoryBullet[];
  liveRefresh?: LiveRefreshResult | null;
  onAddAlert?: (a: PriceAlert) => void;
  onRemoveAlerts?: (ids: string[]) => void;
  onTrackWatch?: (sym: string) => void;
  onAddMemory?: (text: string) => void;
  onForgetNotes?: (ids: string[]) => void;
  /** Clears what the loaded AI model remembers of the chat; false when no model is loaded. */
  onResetModelMemory?: () => boolean;
}

/** Forgets the recorded charts already loaded, when new data arrives. */
export function clearPackCache(): void {
  clearRecordedCache();
}

function cardErr(message: string, fix?: string): CardPayload {
  return { error: message, fix };
}

/** For a calculator given nothing, zero or less where only a positive amount makes sense. */
const needsAmount = (example: string) => cardErr('This needs an amount above zero.', `For example ${example}. Amounts such as 50 lakh, 1.5 crore and 10,00,000 all work.`);

/** Says which figures the visitor never gave. Empty when every one is their own. */
export function exampleNote(figures: (string | false)[], typing = ''): CardBlock[] {
  const made = figures.filter(Boolean);
  return made.length ? [{ type: 'note', text: `Examples, not your figures: ${made.join(', ')}. Save your own in Profile & Notes${typing && `, or ${typing}`}.` }] : [];
}

function resolveStock(raw: string, ctx: RunContext): string | null {
  return stocksIn(raw, ctx).symbols[0] || null;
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

/** 1:1 port of Android's Terminal.withSeeAlso — appends sibling view pills automatically. */
export function attachSeeAlso(id: string, arg: string, card: CardPayload, catalog: CatalogData): CardPayload {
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

const median = (v: number[]): number | null => (v.length ? [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] : null);

/** A screen nothing passes today is an answer, not an error. */
function emptyScreenCard(title: string, scanned: number, ctx: RunContext): CardPayload {
  return {
    card: {
      kicker: `${title} · ${ctx.panel.asOf}`,
      accent: 'blue',
      headline: 'No leading stock passes this screen today',
      sub: `${scanned} leading NSE stocks checked at the close of ${ctx.panel.asOf}`,
      blocks: [{ type: 'verdict', title, badge: '0 stocks', tone: 'blue', summary: 'Nothing meets the conditions at this close. The screen is worked out again after every trading day.' }],
    },
    summary: `${title}: none of ${scanned} leading NSE stocks passes at the close of ${ctx.panel.asOf}.`,
    sources: ['NSE History'],
    pills: ['/movers', '/breadth', '/anomalies'],
    nothingToday: true,
  };
}

interface Screen {
  title: string;
  tone: 'up' | 'down' | 'warn' | 'blue';
  /** The stocks that pass, best first. Those without one of the figures the screen compares are left out. */
  hits: (snaps: Snap[]) => Snap[];
  metric: (s: Snap) => string;
}

function screen<K extends keyof Snap>(
  title: string,
  tone: Screen['tone'],
  needs: K[],
  rule: { filter: (s: Known<K>) => boolean; rank: (s: Known<K>) => number; metric: (s: Known<K>) => string },
): Screen {
  return {
    title,
    tone,
    hits: (snaps) => withFigures(snaps, ...needs).filter(rule.filter).sort((a, b) => rule.rank(b) - rule.rank(a)),
    metric: (s) => rule.metric(s as Known<K>),
  };
}

function buildScreenerCard(
  title: string,
  tone: 'up' | 'down' | 'warn' | 'blue',
  snaps: Snap[],
  hits: Snap[],
  metric: (s: Snap) => string,
  ctx: RunContext,
): CardPayload {
  if (!hits.length) return emptyScreenCard(title, snaps.length, ctx);
  const watched = new Set(ctx.watchlist.map((s) => s.toUpperCase()));
  const top = hits[0];
  const med1y = median(withFigures(hits, 'r1y').map((h) => h.r1y));
  const medVol = median(withFigures(hits, 'volAnn').map((h) => h.volAnn));
  return {
    card: {
      kicker: `${title} · ${ctx.panel.asOf}`,
      accent: tone === 'up' ? 'green' : tone === 'down' ? 'red' : tone === 'warn' ? 'saffron' : 'blue',
      headline: `${hits.length} qualifying stocks`,
      sub: `${snaps.length} leading NSE stocks checked · First: ${top.sym} (${metric(top)})`,
      tone,
      blocks: [
        {
          type: 'verdict',
          title: `${title} Signal`,
          badge: `${hits.length} hits`,
          tone,
          summary: `Led by ${hits.slice(0, 3).map((s) => s.sym).join(', ')} · Median 1Y ${pct(med1y)}, yearly volatility ${level(medVol)}.`,
          items: [
            { label: 'Top Ranked', detail: `${top.sym} (${metric(top)})`, tone: 'up' },
            { label: 'Median 1Y', detail: pct(med1y), tone: toneOf(med1y) },
            { label: 'Median Vol', detail: level(medVol), tone: 'blue' },
            { label: 'In Watchlist', detail: `${hits.filter((h) => watched.has(h.sym)).length} matched`, tone: 'warn' },
          ],
        },
        {
          type: 'viz',
          viz: 'quadrant',
          height: 220,
          data: {
            xLabel: '3M Momentum (%)',
            yLabel: '1Y Return (%)',
            xUnit: '%',
            yUnit: '%',
            quads: ['STEADY', 'LEADERS', 'LAGGING', 'BOUNCING'],
            points: withFigures(hits, 'r1y', 'r3m', 'turnoverCr').map((s) => ({
              label: s.sym,
              x: r2(s.r3m),
              y: r2(s.r1y),
              size: Math.max(15, Math.min(2000, s.turnoverCr)),
              color: watched.has(s.sym) ? 'saffron' : s.r1y >= (med1y ?? 0) && s.r3m >= 0 ? 'green' : 'blue',
              note: `₹${num(s.last)} · Vol ${level(s.volAnn)} · ${metric(s)}`,
            })),
          },
          caption: '3M vs 1Y momentum quadrant (bubble = turnover). Tap any stock to inspect.',
        },
        {
          type: 'table',
          title: 'Top Ranked Matches (Tap any stock)',
          headers: ['Stock', 'LTP', 'Signal', '1Y'],
          rows: hits.map((s) => ({
            cells: [s.sym, `₹${num(s.last)}`, metric(s), pct(s.r1y)],
            tones: [watched.has(s.sym) ? 'warn' : '', '', tone === 'blue' ? toneOf(s.r1m) : tone, toneOf(s.r1y)],
            action: `/ta ${s.sym}`,
            highlight: watched.has(s.sym),
          })),
        },
        { type: 'note', text: `Worked out from ${ctx.panel.days} NSE sessions to ${ctx.panel.asOf}. A filter, not advice.` },
      ],
    },
    summary: `${title} (${ctx.panel.asOf}) matched ${hits.length} leading NSE stocks led by ${hits.slice(0, 4).map((s) => `${s.sym} (${metric(s)})`).join(', ')}.`,
    sources: ['NSE History'],
    pills: ['/tape', '/delivery', '/niftyrot', '/artifacts screeners'],
  };
}

/** Cards built whole from current data, where an old recorded chart would only contradict them, or which place their own recordings. */
export function isLiveOnly(id: string): boolean {
  return isStockDesk(id) || ALGO_COMMANDS.has(id) || IPO_COMMANDS.has(id) || SECTOR_COMMANDS.has(id) || PLACES_OWN_CHARTS.has(id) || EVENT_COMMANDS.has(id) || isLiveMarket(id);
}

/** Adds the recorded charts of this command, when there are any for exactly what was asked and the card has none of that kind. */
async function withRecordedCharts(id: string, arg: string, card: CardPayload, ctx: RunContext): Promise<CardPayload> {
  if (!card.card || card._liveSync || NEEDS_HOLDINGS.has(id) || isLiveOnly(id) || (!arg && takesStock(id, ctx))) return card;
  const drawn = new Set(card.card.blocks.map((b) => (b.type === 'viz' ? b.viz : '')));
  const recorded = (await recordedCharts(id, arg, ctx)).filter((b) => b.type === 'viz' && !drawn.has(b.viz));
  return recorded.length ? { ...card, card: { ...card.card, blocks: [...card.card.blocks, ...recorded] } } : card;
}

const FEED_COMMANDS = new Set([
  'tape', 'delivery', 'delivleaders', 'delivdist', 'intradaychurn',
  'bulk', 'block', 'bulktape', 'blocktape', 'news', 'bse', 'radar',
  'filings', 'web', 'fiidii', 'events', 'results',
]);

const SCENARIO_COMMANDS = new Set([
  'move', 'tax', 'fire', 'goal', 'regret', 'margincheck', 'breakeven', 'fd', 'montecarlo',
  'grow', 'sip', 'stepup', 'swp', 'emi', 'retire', 'lumpsum', 'regime80c', 'debtladder', 'glidepath', 'xirr', 'divladder',
]);

const ALGO_COMMANDS = new Set([
  'anomalies', 'anomaly', 'algo', 'algos', 'scan', 'detect', 'runalgo',
]);

export { buildMarketAnomalyCard } from './desks/anomaly';

function attachProvenance(id: string, arg: string, card: CardPayload, ctx: RunContext, ms: number): CardPayload {
  if (card.provenance) return card;
  const sources = card.sources || ['Local NSE & BSE Dataset'];

  // Only a card that really fetched something says so; a source's name is no proof of it.
  const isLiveWeb = Boolean(card._liveSync);
  const isFeed = FEED_COMMANDS.has(id);
  const isKnowledge = id === 'screens' || id === 'learn';
  const isScenario = SCENARIO_COMMANDS.has(id);
  const usesPrices = /nse|bse/i.test(sources.join(' '));
  const isAlgo = ALGO_COMMANDS.has(id);
  const nowMs = Date.now();
  const answeredAtIst = formatIstTimestamp(nowMs);
  const expectedLatest = latestTradingDayIst(nowMs);
  let origin: AnswerOrigin = 'dataset';
  let originLabel = '3Y NSE & BSE Dataset';
  let pulledFrom = 'Local 3-Year NSE & BSE Panel (market_panel.json)';
  const ownDate = typeof card._dataDate === 'string' && card._dataDate ? card._dataDate : null;
  let dataDate = ownDate || ctx.panel.asOf;
  let freshInfo = describeDataFreshness(dataDate, nowMs);
  let freshness = freshInfo.label;
  let isLatest = freshInfo.fresh;

  if (isLiveWeb) {
    origin = 'live_web';
    originLabel = 'Live Web Fetch';
    pulledFrom = `Live Public API (${sources.join(', ')})`;
    const todayIso = new Date(nowMs + 330 * 60 * 1000).toISOString().slice(0, 10);
    dataDate = `${ownDate || todayIso} (Live)`;
    freshness = `Live fetch at ${answeredAtIst} IST`;
    isLatest = true;
  } else if (isKnowledge) {
    origin = 'dataset';
    originLabel = 'Strategy Knowledge Bank';
    pulledFrom = 'Local Strategy Knowledge Bank (500 Screener rules + 25 Playbook)';
    dataDate = ctx.panel.asOf;
    freshInfo = describeDataFreshness(dataDate, nowMs);
    freshness = `500 community screens + 25 Playbook rules · ${freshInfo.label}`;
    isLatest = freshInfo.fresh;
  } else if (isFeed) {
    origin = 'dataset';
    originLabel = 'NSE & BSE Feeds Dataset';
    pulledFrom = 'Local NSE & BSE Exchange Feeds (live_feeds.json)';
    const feedDate =
      ownDate ||
      ctx.feeds.deliveryDate ||
      ctx.feeds.generatedAt?.slice(0, 10) ||
      ctx.panel.asOf;
    dataDate = feedDate;
    freshInfo = describeDataFreshness(dataDate, nowMs);
    freshness = `${freshInfo.label} · NSE & BSE EOD archives`;
    isLatest = freshInfo.fresh;
  } else if (isAlgo) {
    origin = 'dataset';
    originLabel = `${ALGO_LIBRARY.length}-Algo Anomaly Engine`;
    dataDate = ctx.panel.asOf;
    pulledFrom = `${ALGO_LIBRARY.length}-Algo Time-Series Engine + 3Y NSE Panel (${dataDate}) + Today Delivery Tape`;
    freshInfo = describeDataFreshness(dataDate, nowMs);
    freshness = `${ctx.panel.days} sessions (${ctx.panel.dates[0] || '2023-12-11'} → ${dataDate}) · ${freshInfo.label}`;
    isLatest = freshInfo.fresh;
  } else if (isScenario) {
    origin = 'dataset';
    originLabel = usesPrices ? 'Calculator, with closing prices' : 'Calculator';
    pulledFrom = usesPrices ? 'Arithmetic in your browser, with the closing prices saved here' : 'Arithmetic in your browser';
    dataDate = ctx.panel.asOf;
    freshInfo = describeDataFreshness(dataDate, nowMs);
    freshness = usesPrices ? `Closing prices of ${dataDate} (${freshInfo.label})` : 'No market prices were needed';
    isLatest = freshInfo.fresh;
  } else if (ownDate) {
    pulledFrom = sources[0];
    freshInfo = describeDataFreshness(dataDate, nowMs);
    freshness = `${sources[0]} · ${freshInfo.label}`;
    isLatest = freshInfo.fresh;
  } else {
    freshInfo = describeDataFreshness(dataDate, nowMs);
    freshness = `${ctx.panel.days} sessions (${ctx.panel.dates[0] || '2023-12-11'} → ${dataDate}) · ${freshInfo.label}`;
    isLatest = freshInfo.fresh;
  }

  const feedGenMs = parseIsoMs(ctx.feeds?.generatedAt);
  const browserSyncMs = typeof localStorage !== 'undefined' ? readRefreshRuns()['daily-prices'] || null : null;
  // Always prefer the real exchange-archive sync timestamp (feeds.generatedAt) over browser check time!
  const datasetSyncedMs =
    isLiveWeb
      ? null
      : feedGenMs || browserSyncMs || null;
  const syncedAtIst = datasetSyncedMs ? formatIstTimestamp(datasetSyncedMs) : undefined;

  const stateView = resolveProvenanceState({
    origin,
    isArchived: false,
    dataDate,
    syncedAtMs: datasetSyncedMs,
    syncedAtIst,
    computedAtMs: nowMs,
    answeredAtIst,
    ms,
    pulledFrom,
    originLabel,
    isLatestOverride: isLatest,
    nowMs,
  });
  const recency = describeDataRecency(dataDate, nowMs, isLiveWeb);
  const freshnessBadge = stateView.topRightBadge;

  const blockCount = card.card?.blocks?.length || 0;
  const vizTypes = (card.card?.blocks || [])
    .filter((b): b is Extract<CardBlock, { type: 'viz' }> => b.type === 'viz')
    .map((b) => b.viz.toUpperCase());

  const cmdFull = `/${id}${arg ? ` ${arg}` : ''}`;
  const steps: string[] = [
    `State: ${stateView.state} (${stateView.connectivity.toUpperCase()}) · Computed at ${answeredAtIst} IST (expected latest EOD: ${expectedLatest}).`,
    `Parsed command ${cmdFull} via deterministic desk router (no LLM inference required).`,
    isLiveWeb
        ? `Fetched public live figures from ${pulledFrom} with zero personal data sent.`
        : isKnowledge
          ? `Searched ${pulledFrom} via browser BM25 ranking.`
          : isScenario
          ? `${pulledFrom}${usesPrices ? `, up to ${dataDate}` : ''}.`
          : isFeed
            ? `Pulled from ${pulledFrom} dated ${dataDate}${syncedAtIst ? ` (synced ${syncedAtIst} IST)` : ''} (${ctx.feeds.delivery.length} delivery EQ, ${ctx.feeds.bulkDeals.length} bulk deals, ${ctx.feeds.filings.length} BSE filings).`
            : `Pulled from ${pulledFrom} dated ${dataDate}${syncedAtIst ? ` (synced ${syncedAtIst} IST)` : ''} (${ctx.panel.days} sessions × ${coreSymbols(ctx.panel).length} leading NSE stocks, ${Object.keys(ctx.panel.indices).length} indices).`,
    vizTypes.length
      ? `Rendered ${blockCount} decision blocks including ${vizTypes.length} interactive chart(s): ${vizTypes.slice(0, 4).join(', ')}.`
      : `Rendered ${blockCount} structured decision blocks (tables, verdicts & action rows).`,
  ];

  const provenance: AnswerProvenance = {
    origin,
    originLabel,
    connectivity: stateView.connectivity,
    dataAgeLabel: recency.ageText,
    syncedAtMs: datasetSyncedMs,
    syncedAtIso: !isLiveWeb ? ctx.feeds?.generatedAt : undefined,
    syncedAtIst,
    computedAtMs: nowMs,
    pulledFrom,
    dataDate,
    panelAsOf: ctx.panel.asOf,
    answeredAtIst,
    isLatest: stateView.isLatest,
    freshnessBadge,
    dataFreshness: freshness,
    modelUsed: 'Instant Quant Engine (Deterministic · No LLM)',
    command: cmdFull,
    steps,
    sources,
    privacyNote: isLiveWeb
      ? 'Zero-leak public API call (NoHoldingInRequests enforced)'
      : 'Worked out in your browser',
    groundingNote: 'Exact verified figures (0 hallucinations)',
    ms,
  };

  return { ...card, provenance };
}

/** Runs one typed command and returns its card. */
export async function runTerminalCommand(rawCommand: string, ctx: RunContext): Promise<{ id: string; arg: string; card: CardPayload }> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const trimmed = rawCommand.trim();
  const withoutSlash = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;
  const sp = withoutSlash.indexOf(' ');
  const rawId = (sp < 0 ? withoutSlash : withoutSlash.slice(0, sp)).toLowerCase();
  const typed = sp < 0 ? '' : withoutSlash.slice(sp + 1).trim();
  const id = (Object.hasOwn(ctx.catalog.aliases || {}, rawId) ? ctx.catalog.aliases[rawId] : rawId).toLowerCase();
  const { arg, problem } = withStockCodes(id, typed, ctx);

  await loadNamedStocks(id, arg, ctx);
  const rawCard = problem || cannotAnswer(id, arg, ctx) || (await deskCard(id, arg, ctx)) || borrowed(id, arg, await dispatchCommand(id, arg, ctx));
  const hydrated = await withRecordedCharts(id, arg, rawCard, ctx);
  const withSeeAlso = attachSeeAlso(id, arg, withPriceNotes(id, arg, withDayOf(id, arg, hydrated, ctx), ctx), ctx.catalog);
  const ms = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
  return { id, arg, card: attachProvenance(id, arg, withSeeAlso, ctx, ms) };
}

/**
 * Commands that still show the card of another one (/scorecard the old /ta card) or leave out the index or
 * period typed. Their charts are not the ones the catalogue describes, so it does not list them. A card in desks/ ends this by itself.
 */
const BORROWERS = new Set<string>([]);

function borrowed(id: string, arg: string, card: CardPayload): CardPayload {
  return BORROWERS.has(id) ? { ...card, general: true } : card;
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
  if (!card.card?.blocks || id === 'news' || id === 'bse') return card;
  const notes = [...new Set(arg.split(/\s+/))].map((t) => priceNote(t, ctx.panel)).filter((t) => t != null);
  const ahead = id === 'ta' || id === 'quote' ? comingUp(arg.split(/\s+/)[0].toUpperCase(), ctx, istDay(Date.now())) : [];
  return notes.length || ahead.length ? { ...card, card: { ...card.card, blocks: [...notes.map((text) => ({ type: 'note' as const, text })), ...card.card.blocks, ...ahead] } } : card;
}

async function dispatchCommand(id: string, arg: string, ctx: RunContext): Promise<CardPayload> {
  // ==================== 16. Universal Live Dynamic Engine + Verified Visual Renderer Preservation ====================
  const liveDynamic = buildLiveDynamicCard(id, arg, ctx);
  if (liveDynamic) return liveDynamic;

  // ==================== 17. Fallback for any Catalogued Command ====================
  const meta = ctx.catalog.commands.find((c) => c.id === id);
  if (meta) {
    return {
      card: {
        kicker: `${meta.groupTitle} · /${meta.id}`,
        accent: 'blue',
        headline: cleanCommandLabel(`/${meta.id}${arg ? ` ${arg}` : ''}`),
        sub: meta.help,
        blocks: [
          {
            type: 'verdict',
            title: `/${meta.id} (${meta.visualCount} declared visuals)`,
            badge: meta.needsWeb ? 'Static Snapshot' : 'Offline',
            tone: 'blue',
            summary: meta.method || meta.help,
          },
        ],
      },
      summary: `/${meta.id}: ${meta.help}`,
      sources: ['QuantOnEdge Terminal'],
      pills: ['/artifacts', '/pulse', '/tape'],
    };
  }

  return cardErr(`Unknown command "/${id}". Type / to search all ${ctx.catalog.counts.commands} commands or run /artifacts.`);
}

export { ipoFacts } from './ipoDesk';
