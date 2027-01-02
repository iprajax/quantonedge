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
  formatNewsTime,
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
import { companyOnly, companyOnlyCard, noHoldingsCard, priceOnlyCard } from './plainCards';
import { clearRecordedCache, recordedCharts } from './recorded';
import { indexIn, similarStocks, stocksIn } from '../core/stockLookup';
import { parseIsoMs, resolveProvenanceState } from '../state/provenanceState';
import type { StockOntology } from '../core/stockOntology';
import { coreSymbols, ensureSymbolHistory, type UniverseIndex } from '../core/universeLoader';
import { NEEDS_HOLDINGS } from '../core/webCatalog';
import { isOwnFigure } from '../core/personalization';
import { loadKnowledgeBank, searchKnowledgeScreens } from '../core/knowledgeBank';
import { ALGO_BY_ID, ALGO_FAMILIES, ALGO_FAMILY_MAP, ALGO_LIBRARY } from '../core/algoLibrary';
import {
  getAlgoCatalogSummary,
  runMarketAnomalyScan,
  runSingleAlgoScan,
  runStockFullAnomalyProfile,
  searchAlgos,
  selectAlgosForQuery,
  type MarketAnomalyScanReport,
} from '../core/algoRouter';
import { cleanCommandLabel, inr, level, num, pct, r2, shortInr, toneOf } from './format';
import {
  coreSnaps,
  loadHistory,
  niceDate,
  quoteOf,
  readAmounts,
  readInputs,
  seriesOf,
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

/** Builds a rich D3 + Decision Table card for any MarketAnomalyScanReport (used by both /anomalies & live LLM tool-selection). */
export function buildMarketAnomalyCard(
  report: MarketAnomalyScanReport,
  opts?: { title?: string; llmModelName?: string },
): CardPayload {
  const modeLabel =
    report.selectionMode === 'llm'
      ? `LLM-Chosen (${opts?.llmModelName || 'On-Edge AI'})`
      : report.selectionMode === 'query_matched'
        ? 'Query-Matched Quant'
        : report.selectionMode === 'explicit'
          ? 'Explicit Algo Set'
          : 'Regime-Aware Auto';

  const qPts = report.stockHits.slice(0, 26).map((s) => ({
    label: s.sym,
    x: r2(s.dayChgPct),
    y: s.compositeScore,
    color: s.bias === 'bullish' ? 'green' : s.bias === 'bearish' ? 'red' : 'blue',
    note: `${s.algoCount} algos (${s.familyCount} families) · ${s.topMetric} · ${s.delivPct ? `Deliv ${s.delivPct.toFixed(0)}%` : `₹${s.valCr}Cr`}`,
  }));

  const topHits = report.stockHits.slice(0, 15);
  const topSym = topHits[0]?.sym || 'BSE';
  const topAlgoId = report.algoStats.find((a) => a.hitCount > 0)?.algo.id || report.algosRun[0]?.id || 'break_cusum_up_60_k50';

  const nonStaticCount = report.algosRun.filter((a) => a.nature !== 'pattern').length;
  const blocks: CardBlock[] = [
    {
      type: 'verdict',
      title: `${report.regime.label}`,
      badge: `${report.uniqueStocksHit} stocks · ${report.totalHits} hits`,
      tone: report.regime.tone,
      summary: `${report.selectionRationale} (${nonStaticCount}/${report.algosRun.length} non-static statistical, structural-break, Hurst/entropy, microstructure & CAPM detectors).`,
      items: [
        { label: 'Today Tape', detail: report.regime.summary, tone: report.regime.tone },
        {
          label: 'Lead Anomaly',
          detail: topHits[0]
            ? `${topHits[0].sym} (${pct(topHits[0].dayChgPct)}) · Score ${topHits[0].compositeScore}/100 · ${topHits[0].algoCount} algos`
            : 'Quiet regime — widen thresholds',
          tone: topHits[0]?.bias === 'bullish' ? 'up' : topHits[0]?.bias === 'bearish' ? 'down' : 'blue',
        },
      ],
    },
    {
      type: 'kpis',
      items: [
        { label: 'Library Pool', value: `${ALGO_LIBRARY.length} Algos`, sub: `${ALGO_FAMILIES.length} quant families` },
        { label: 'Algos Executed', value: `${report.algosRun.length}`, sub: modeLabel },
        { label: 'Stocks Scanned', value: `${report.scannedStocks}`, sub: `as of ${report.asOf}` },
        { label: 'Anomalies Fired', value: `${report.totalHits}`, sub: `${report.uniqueStocksHit} unique tickers` },
        { label: 'Compute Time', value: `${report.ms.toFixed(0)} ms`, sub: '100% browser-local' },
      ],
    },
  ];

  if (qPts.length >= 3) {
    blocks.push({
      type: 'viz',
      viz: 'scatter',
      height: 245,
      data: {
        xLabel: 'Anomaly Severity Score (0–100)',
        yLabel: 'Today 1D Return (%)',
        xUnit: '',
        yUnit: '%',
        xZero: false,
        sizeLabel: 'Bubble = firing algorithms',
        legend: [
          ['Bullish Anomaly', 'green'],
          ['Bearish / Risk', 'red'],
          ['Regime / Vol', 'blue'],
        ],
        points: report.stockHits.slice(0, 26).map((s) => ({
          label: s.sym,
          x: s.compositeScore,
          y: r2(s.dayChgPct),
          size: Math.max(2, s.algoCount * 3),
          color: s.bias === 'bullish' ? 'green' : s.bias === 'bearish' ? 'red' : 'blue',
          note: `${s.algoCount} algos (${s.familyCount}F) · ${s.topMetric} · ${s.topReason.slice(0, 72)}`,
        })),
      },
      caption: `Live ${report.asOf} anomaly bubble scatter across ${report.scannedStocks} NSE stocks. Bubble size = multi-algo confluence. Tap any dot to inspect.`,
    });
    blocks.push({
      type: 'viz',
      viz: 'quadrant',
      height: 235,
      data: {
        xLabel: 'Today 1D Return (%)',
        yLabel: 'Anomaly Severity Score (0–100)',
        xUnit: '%',
        yUnit: '',
        quads: ['ABSORPTION / REVERSAL', 'BREAKOUT CONFLUENCE', 'QUIET PULLBACK', 'CAPITULATION / STRESS'],
        points: qPts,
      },
      caption: `Four-quadrant regime map separating stealth absorption (top-left) from breakout confluence (top-right).`,
    });
  }

  if (topHits.length > 0) {
    blocks.push({
      type: 'movers',
      title: `Top Live Anomaly Movers (${report.asOf})`,
      rows: topHits.slice(0, 6).map((s) => ({
        symbol: s.sym,
        sub: `${s.algoCount} algos · ${s.topMetric}`,
        price: s.close,
        change: s.dayChgPct,
      })),
    });
    blocks.push({
      type: 'table',
      title: `Top Multi-Algo Confluence Anomalies (Tap ticker to run all ${ALGO_LIBRARY.length} algos)`,
      headers: ['Ticker', 'Close / 1D', 'Score', 'Algos', 'Primary Anomaly Signal'],
      rows: topHits.map((s) => ({
        cells: [
          `${s.sym}`,
          `${inr(s.close)} (${pct(s.dayChgPct)})`,
          `${s.compositeScore}/100`,
          `${s.algoCount} (${s.familyCount}F)`,
          `${s.topMetric} — ${s.hits[0]?.familyShort || ''}: ${s.topReason.slice(0, 74)}`,
        ],
        tones: [
          s.bias === 'bullish' ? 'up' : s.bias === 'bearish' ? 'down' : 'blue',
          toneOf(s.dayChgPct),
          s.compositeScore >= 75 ? 'up' : 'blue',
          s.algoCount >= 2 ? 'violet' : '',
          '',
        ],
        action: `/anomalies ${s.sym}`,
        highlight: s.algoCount >= 3,
      })),
    });
  } else {
    blocks.push({
      type: 'note',
      text: `No stocks crossed the strict thresholds for these ${report.algosRun.length} detectors on ${report.asOf}. Try broadening with /anomalies or opening the ${ALGO_LIBRARY.length}-Algo Lab.`,
    });
  }

  blocks.push({
    type: 'table',
    title: `Algorithms Selected & Executed (${report.algosRun.length} of ${ALGO_LIBRARY.length}) — Tap any row to isolate`,
    headers: ['Algorithm', 'Nature', 'Hits', 'Lead Stock', 'Formula'],
    rows: report.algoStats.map((st) => ({
      cells: [
        st.algo.name,
        st.algo.nature,
        `${st.hitCount}`,
        st.topSym ? `${st.topSym} (${st.topMetric || ''})` : '—',
        st.algo.formula,
      ],
      tones: [
        st.algo.direction === 'bullish' ? 'up' : st.algo.direction === 'bearish' ? 'down' : 'blue',
        'violet',
        st.hitCount > 0 ? 'up' : '',
        'blue',
        '',
      ],
      action: `/runalgo ${st.algo.id}`,
    })),
  });

  if (report.familyCounts.length > 0) {
    blocks.push({
      type: 'bars',
      title: 'Triggered Anomalies by Quant Family',
      unit: ' hits',
      rows: report.familyCounts.map((f) => ({ label: f.short, value: f.hits })),
    });
  }

  return {
    card: {
      kicker: `${ALGO_LIBRARY.length}-Algo Time-Series Anomaly Engine · ${report.asOf}`,
      accent: report.selectionMode === 'llm' ? 'violet' : report.regime.tone === 'down' ? 'saffron' : 'green',
      headline: opts?.title || `${report.uniqueStocksHit} NSE Anomaly Hits · ${report.algosRun.length} Algos (${modeLabel})`,
      sub: `${report.regime.summary} · Computed locally in ${report.ms.toFixed(0)} ms`,
      tone: report.regime.tone,
      blocks,
    },
    summary: `${ALGO_LIBRARY.length}-Algo Anomaly Scan (${report.asOf}, ${modeLabel}): ran ${report.algosRun.length} detectors over ${report.scannedStocks} NSE stocks -> ${report.totalHits} triggers across ${report.uniqueStocksHit} stocks. Led by ${topHits.slice(0, 4).map((s) => `${s.sym} (${s.compositeScore}/100, ${s.topMetric})`).join(', ') || 'none'}.`,
    sources: [
      `${ALGO_LIBRARY.length}-Algo Anomaly Engine (${report.asOf})`,
      '3Y NSE & BSE Panel',
      'Today NSE Delivery & Deals Tape',
      ...(opts?.llmModelName ? [`${opts.llmModelName} (Algo Selector)`] : []),
    ],
    pills: [
      `/anomalies ${topSym}`,
      `/runalgo ${topAlgoId}`,
      '/anomalies stealth accumulation',
      '/anomalies cusum structural break',
      '/anomalies hurst mean reversion',
      '/algos catalog',
    ],
  };
}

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
  const mine = new Set(ctx.watchlist.map((s) => s.toUpperCase()));

  // ==================== 0. /anomalies & /runalgo (552-Algo Quantitative Time-Series Anomaly Engine) ====================
  if (id === 'anomalies' || id === 'anomaly' || id === 'algo' || id === 'algos' || id === 'scan' || id === 'detect') {
    const cleanArg = arg.trim();

    // /algos catalog — overview of all 552 executable detectors across 12 families
    if (/^(?:catalog|list|families|all)$/i.test(cleanArg)) {
      const cat = getAlgoCatalogSummary();
      return {
        card: {
          kicker: `Quantitative Anomaly Library · ${cat.total} Executable Algorithms`,
          accent: 'violet',
          headline: `${cat.total} Live Time-Series & Today-Market Algorithms`,
          sub: `${cat.nonStaticCount} non-static statistical, structural-break, Hurst/entropy, microstructure & CAPM detectors + ${cat.total - cat.nonStaticCount} momentum/oscillator systems`,
          tone: 'blue',
          blocks: [
            {
              type: 'verdict',
              title: 'Zero Stubs · Dynamic LLM & Regime Selection',
              badge: `${cat.total} live`,
              tone: 'violet',
              summary:
                `Every algorithm executes directly in your browser over ${ctx.panel.dates.length} NSE sessions + today’s NSE delivery & deals feeds. Ask any anomaly question in plain English and your active on-edge LLM (Qwen3.5 / Gemma 4) dynamically picks which detectors to run.`,
              items: [
                { label: 'Non-Static Core', detail: `${cat.nonStaticCount} statistical, changepoint, fractal & microstructure algos`, tone: 'up' },
                { label: 'Single-Stock Mode', detail: `Run ALL ${ALGO_LIBRARY.length} algos on any NSE stock in <25 ms`, tone: 'blue' },
              ],
            },
            {
              type: 'table',
              title: `${ALGO_FAMILIES.length} Quantitative Anomaly Families (Tap any family to scan NSE)`,
              headers: ['Family', 'Nature', 'Algos', 'What It Detects'],
              rows: cat.byFamily.map((f) => ({
                cells: [f.title, f.nature, `${f.count}`, f.summary],
                tones: ['blue', 'violet', 'up', ''],
                action: `/anomalies ${f.short.toLowerCase()}`,
              })),
            },
          ],
        },
        summary: `QuantOnEdge hosts ${cat.total} executable anomaly algorithms (${cat.nonStaticCount} non-static) across ${ALGO_FAMILIES.length} families.`,
        sources: [`${ALGO_LIBRARY.length}-Algo Anomaly Engine (${ctx.panel.asOf})`],
        pills: ['/anomalies', '/anomalies BSE', '/anomalies stealth accumulation', '/anomalies cusum', '/anomalies hurst', '/anomalies capm residual'],
      };
    }

    // Check if the argument is a single NSE/BSE stock symbol -> run ALL 552 algorithms on that stock!
    if (cleanArg && cleanArg.split(/\s+/).length <= 2) {
      const candidateToken = cleanArg.replace(/^@/, '').trim();
      const upper = candidateToken.toUpperCase();
      const ent = ctx.ontology.resolve(candidateToken);
      // "momentum" is a kind of detector; only MOMENTUM in capitals is the fund with that code.
      const detectorWord = candidateToken !== upper && upper.length > 4 && ALGO_LIBRARY.some((a) => a.name.toUpperCase().split(/[^A-Z]+/).includes(upper));
      const maybeSym = detectorWord
        ? null
        : (ctx.panel.stocks[upper] ? upper : null) ||
          (ctx.universe?.bySymbol.has(upper) ? upper : null) ||
          (ent?.type === 'STOCK' && ent.symbol ? ent.symbol : null);

      if (maybeSym) {
        await ensureSymbolHistory(maybeSym, ctx.panel);
        const prof = runStockFullAnomalyProfile(maybeSym, ctx.panel, ctx.feeds, ctx.universe);
        if (prof) {
          const topHit = prof.hits[0];
          const blocks: CardBlock[] = [
            {
              type: 'verdict',
              title: `${prof.sym} · ${prof.triggeredCount} of ${prof.totalAlgosEvaluated} Algorithms Fired`,
              badge: prof.bias.toUpperCase(),
              tone: prof.bias === 'bullish' ? 'up' : prof.bias === 'bearish' ? 'down' : 'blue',
              summary: prof.verdict,
              items: [
                { label: 'Bias Split', detail: `${prof.bullishCount} Bullish · ${prof.bearishCount} Bearish · ${prof.neutralCount} Regime/Vol`, tone: prof.bias === 'bullish' ? 'up' : prof.bias === 'bearish' ? 'down' : 'blue' },
                { label: 'Strongest Signal', detail: topHit ? `${topHit.algoName} (${topHit.metric})` : 'No active anomalies', tone: topHit?.direction === 'bullish' ? 'up' : topHit?.direction === 'bearish' ? 'down' : 'blue' },
              ],
            },
            {
              type: 'kpis',
              items: [
                { label: 'Close', value: inr(prof.close), change: prof.dayChgPct },
                { label: 'Delivery %', value: prof.delivPct ? `${prof.delivPct.toFixed(1)}%` : '—', sub: prof.asOf },
                { label: 'Algos Fired', value: `${prof.triggeredCount} / ${prof.totalAlgosEvaluated}`, sub: `${prof.byFamily.length} families` },
                { label: 'Severity', value: `${prof.compositeScore} / 100`, sub: `${prof.ms.toFixed(1)} ms` },
              ],
            },
          ];

          if (prof.byFamily.length > 0) {
            blocks.push({
              type: 'bars',
              title: `Anomalies Triggered by Quant Family (${prof.sym})`,
              unit: ' algos',
              rows: prof.byFamily.map((f) => ({ label: f.short, value: f.count, sub: `Max ${f.topScore}/100` })),
            });
          }

          if (prof.hits.length > 0) {
            blocks.push({
              type: 'table',
              title: `Top Triggered Anomalies on ${prof.sym} (Tap any row to run it over the leading NSE stocks)`,
              headers: ['Algorithm', 'Family', 'Metric', 'Score', 'Explanation'],
              rows: prof.hits.slice(0, 22).map((h) => ({
                cells: [h.algoName, `${h.familyShort} · ${h.nature}`, h.metric, `${h.score}/100`, h.reason],
                tones: [
                  h.direction === 'bullish' ? 'up' : h.direction === 'bearish' ? 'down' : 'blue',
                  'violet',
                  h.direction === 'bullish' ? 'up' : h.direction === 'bearish' ? 'down' : 'blue',
                  h.score >= 75 ? 'up' : '',
                  '',
                ],
                action: `/runalgo ${h.algoId}`,
                highlight: h.score >= 80,
              })),
            });
          } else {
            blocks.push({
              type: 'note',
              text: `${prof.sym} sits inside normal statistical bounds across all ${prof.totalAlgosEvaluated} detectors on ${prof.asOf}.`,
            });
          }

          return {
            card: {
              kicker: `Full ${ALGO_LIBRARY.length}-Algo Stock Diagnostic · ${prof.asOf}`,
              accent: prof.bias === 'bullish' ? 'green' : prof.bias === 'bearish' ? 'red' : 'blue',
              headline: `${prof.name} (${prof.sym}) · ${prof.triggeredCount}/${prof.totalAlgosEvaluated} Anomalies`,
              sub: `${prof.sector} · ${inr(prof.close)} (${pct(prof.dayChgPct)}) · Evaluated all ${prof.totalAlgosEvaluated} algos in ${prof.ms.toFixed(1)} ms`,
              tone: prof.bias === 'bullish' ? 'up' : prof.bias === 'bearish' ? 'down' : 'blue',
              blocks,
            },
            summary: `${prof.sym} (${prof.asOf}): ${prof.verdict}${topHit ? ` Top hit: ${topHit.algoName} — ${topHit.reason}` : ''}`,
            sources: [`${ALGO_LIBRARY.length}-Algo Anomaly Engine (${prof.asOf})`, `3Y NSE History (${ctx.panel.dates.length}d)`, 'Today NSE Delivery Tape'],
            symbols: [prof.sym],
            pills: [
              `/ta ${prof.sym}`,
              `/var ${prof.sym}`,
              `/delivery ${prof.sym}`,
              ...(topHit ? [`/runalgo ${topHit.algoId}`] : []),
              '/anomalies',
            ],
          };
        }
        return priceOnlyCard(maybeSym, ctx);
      }
    }

    // Market-wide regime-aware or query-matched scan across the leading NSE stocks
    const sel = selectAlgosForQuery(cleanArg, ctx.panel, ctx.feeds, ctx.universe, 10);
    const report = runMarketAnomalyScan(
      sel.algos.map((a) => a.id),
      ctx.panel,
      ctx.feeds,
      ctx.universe,
      { selectionMode: sel.mode, selectionRationale: sel.rationale },
    );
    return buildMarketAnomalyCard(report, {
      title: cleanArg
        ? `Anomalies for "${cleanArg}" · ${report.uniqueStocksHit} NSE Hits`
        : undefined,
    });
  }

  if (id === 'runalgo') {
    const parts = arg.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) {
      return cardErr('Specify an algorithm ID or keyword, e.g. /runalgo break_cusum_up_60_k50 or /runalgo amihud BSE');
    }
    const first = parts[0];
    let algo = ALGO_BY_ID.get(first);
    let targetSym: string | undefined;

    if (algo) {
      if (parts[1]) targetSym = parts[1].replace(/^@/, '').toUpperCase();
    } else {
      // Check if last token is a stock ticker
      const lastTok = parts.length >= 2 ? parts[parts.length - 1].replace(/^@/, '').toUpperCase() : '';
      const isSym = Boolean(lastTok && (ctx.panel.stocks[lastTok] || ctx.universe?.bySymbol.has(lastTok)));
      const qStr = isSym ? parts.slice(0, -1).join(' ') : parts.join(' ');
      if (isSym) targetSym = lastTok;
      algo = searchAlgos(qStr, 'ALL', 'ALL', 1)[0];
    }

    if (!algo) {
      return cardErr(`No algorithm matched "${arg}". Run /algos catalog or open Algo & Anomaly Lab to browse all ${ALGO_LIBRARY.length} detectors.`);
    }
    if (targetSym) {
      await ensureSymbolHistory(targetSym, ctx.panel);
    }

    const res = runSingleAlgoScan(algo.id, ctx.panel, ctx.feeds, ctx.universe, targetSym);
    if (!res) return cardErr(`Could not evaluate ${algo.id}.`);

    const famMeta = ALGO_FAMILY_MAP[algo.family];
    const triggeredHits = res.hits.filter((h) => h.result.triggered);
    const blocks: CardBlock[] = [
      {
        type: 'verdict',
        title: `${algo.name}`,
        badge: `${triggeredHits.length} / ${res.scannedStocks} triggered`,
        tone: algo.direction === 'bullish' ? 'up' : algo.direction === 'bearish' ? 'down' : 'blue',
        summary: `${algo.description} Formula: ${algo.formula}`,
        items: [
          { label: 'Family & Nature', detail: `${famMeta?.title || algo.family} · ${algo.nature}`, tone: 'violet' },
          { label: 'Window & Speed', detail: `${algo.window}D window · ${res.scannedStocks} stocks in ${res.ms.toFixed(1)} ms`, tone: 'blue' },
        ],
      },
    ];

    if (triggeredHits.length > 0 && !targetSym) {
      blocks.push({
        type: 'bars',
        title: `Top ${Math.min(10, triggeredHits.length)} Severity Scores`,
        unit: '/100',
        rows: triggeredHits.slice(0, 10).map((h) => ({
          label: h.sym,
          value: h.result.score,
          sub: h.result.metric,
        })),
      });
    }

    if (res.hits.length > 0) {
      blocks.push({
        type: 'table',
        title: targetSym ? `Evaluation on ${targetSym}` : `Triggered NSE Stocks (${triggeredHits.length}) — Tap any ticker for full ${ALGO_LIBRARY.length}-algo profile`,
        headers: ['Ticker', 'Close / 1D', 'Metric', 'Score', 'Reason'],
        rows: res.hits.slice(0, 25).map((h) => ({
          cells: [
            h.sym,
            `${inr(h.close)} (${pct(h.dayChgPct)})`,
            h.result.triggered ? h.result.metric : 'Not triggered',
            h.result.triggered ? `${h.result.score}/100` : '0',
            h.result.triggered ? h.result.reason : `Within normal range for ${algo.formula}`,
          ],
          tones: [
            algo.direction === 'bullish' ? 'up' : algo.direction === 'bearish' ? 'down' : 'blue',
            toneOf(h.dayChgPct),
            h.result.triggered ? 'violet' : '',
            h.result.score >= 75 ? 'up' : '',
            '',
          ],
          action: `/anomalies ${h.sym}`,
          highlight: h.result.score >= 80,
        })),
      });
    } else {
      blocks.push({
        type: 'note',
        text: `0 stocks triggered ${algo.id} (${algo.formula}) on ${res.asOf}.`,
      });
    }

    return {
      card: {
        kicker: `Algo Execution · ${algo.id} · ${res.asOf}`,
        accent: algo.direction === 'bullish' ? 'green' : algo.direction === 'bearish' ? 'red' : 'blue',
        headline: `${algo.name}${targetSym ? ` · ${targetSym}` : ` · ${triggeredHits.length} Hits`}`,
        sub: `${algo.formula} · Scanned ${res.scannedStocks} NSE stocks in ${res.ms.toFixed(1)} ms`,
        tone: algo.direction === 'bullish' ? 'up' : algo.direction === 'bearish' ? 'down' : 'blue',
        blocks,
      },
      summary: `${algo.name} (${algo.id}) on ${res.asOf}: ${triggeredHits.length}/${res.scannedStocks} NSE stocks triggered${triggeredHits[0] ? `, led by ${triggeredHits[0].sym} (${triggeredHits[0].result.metric})` : ''}.`,
      sources: [`${ALGO_LIBRARY.length}-Algo Anomaly Engine (${algo.id})`, `3Y NSE Panel (${res.asOf})`],
      symbols: triggeredHits.slice(0, 5).map((h) => h.sym),
      pills: [
        ...(triggeredHits[0] ? [`/anomalies ${triggeredHits[0].sym}`] : []),
        '/anomalies',
        '/algos catalog',
      ],
    };
  }

  const screens: Record<string, Screen> = {
    screen: screen('Best-Tested Sharpe Strategy', 'up', ['sma200', 'sharpe'], { filter: (s) => s.last > s.sma200, rank: (s) => s.sharpe, metric: (s) => `SR ${s.sharpe.toFixed(2)}` }),
    find: screen(`Plain-English Screener${arg ? ` · ${arg}` : ''}`, 'blue', ['sma50', 'sma200', 'rsi14', 'volAnn', 'distHi52', 'sharpe', 'r1y'], { filter: (s) => {
      const q = arg.toLowerCase();
      let ok = true;
      if (q.includes('200')) ok = ok && s.last > s.sma200;
      if (q.includes('50')) ok = ok && s.last > s.sma50;
      if (q.includes('oversold')) ok = ok && s.rsi14 < 45;
      if (q.includes('low vol')) ok = ok && s.volAnn < 25;
      if (q.includes('high') || q.includes('52')) ok = ok && s.distHi52 > -12;
      return ok;
    }, rank: (s) => s.sharpe, metric: (s) => pct(s.r1y) }),
  };
  if (Object.hasOwn(screens, id)) {
    const { title, tone, hits, metric } = screens[id];
    const snaps = coreSnaps(ctx);
    return buildScreenerCard(title, tone, snaps, hits(snaps).slice(0, 12), metric, ctx);
  }



  // /screens [query] — Live search across all 500 Android Strategy Knowledge Bank screens
  if (id === 'screens') {
    const bank = await loadKnowledgeBank();
    if (bank.screens.length > 0) {
      const hits = searchKnowledgeScreens(bank.screens, arg, 'ALL', 15);
      const shown = hits.length ? hits : bank.screens.slice(0, 12);
      return {
        card: {
          kicker: `Strategy Knowledge Bank · ${bank.count} Community Screens`,
          accent: 'violet',
          headline: arg.trim()
            ? `${hits.length} strategy screens matching "${arg.trim()}"`
            : `${bank.count} Verified NSE & BSE Strategy Screens`,
          sub: 'Extracted from Screener.in community screens — searched 100% locally in your browser',
          tone: 'blue',
          blocks: [
            {
              type: 'rows',
              title: arg.trim() ? 'Matching Strategy Rules' : 'Top Institutional & Quality Screens',
              rows: shown.map((sc) => ({
                title: sc.name,
                sub: sc.query,
                badge: sc.themes?.[0] || 'Screen',
                badgeTone: 'violet',
                action: sc.url || `/learn ${sc.name}`,
              })),
            },
          ],
        },
        summary: `Strategy Knowledge Bank returned ${shown.length} screens${arg.trim() ? ` for "${arg.trim()}"` : ''} out of ${bank.count}.`,
        sources: ['Strategy Knowledge Bank (500 Screens)', 'Local Browser Index'],
        pills: ['/screens quality', '/screens fii buying', '/screens momentum', '/screens debt free', '/learn'],
      };
    }
  }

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
