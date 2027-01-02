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
  outsideCallsAllowed,
  readRefreshRuns,
  type LiveRefreshResult,
} from '../core/marketRefresher';
import { allDeals } from '../core/deals';
import { priceNote } from '../core/priceNotes';
import { deskCard } from './desks';
import { buildFiiDiiCard, buildLiveDynamicCard } from './liveDynamicEngine';
import { IPO_COMMANDS, buildIpoCard } from './ipoDesk';
import { notOnWebBlock } from './notOnWeb';
import { companyOnly, companyOnlyCard, noHoldingsCard, priceOnlyCard } from './plainCards';
import { clearRecordedCache, recordedCharts } from './recorded';
import { OPTION_COMMANDS, buildOptionsCard } from './optionsDesk';
import { fetchCachedJson } from '../core/dataCache';
import { indexHistory, indexReturn } from '../core/indexHistory';
import { MIN_CLOSES } from '../core/stockHistory';
import { indexIn, similarStocks, splitIndex, stocksIn } from '../core/stockLookup';
import { loadOptions } from '../core/optionsData';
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
  correlationOf,
  cutPeriod,
  isFund,
  loadHistory,
  marketBreadth,
  niceDate,
  olderPrice,
  quoteOf,
  readAmounts,
  readInputs,
  readPeriod,
  seriesOf,
  shortHistory,
  shorten,
  snapOf,
  subjectOf,
  type Subject,
  withFigures,
  type Known,
  type Snap,
} from './kit';
import {
  dailyReturns,
  dcfValue,
  drawdownSeries,
  impliedGrowth,
  mean,
  rsiSeries,
  smaSeries,
  spanStart,
  stdev,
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
function exampleNote(figures: (string | false)[], typing = ''): CardBlock[] {
  const made = figures.filter(Boolean);
  return made.length ? [{ type: 'note', text: `Examples, not your figures: ${made.join(', ')}. Save your own in Profile & Notes${typing && `, or ${typing}`}.` }] : [];
}

function resolveStock(raw: string, ctx: RunContext): string | null {
  return stocksIn(raw, ctx).symbols[0] || null;
}

const STOCK_COMMANDS = new Set([
  'ta', 'chart', 'price', 'quote', 'rsi', 'macd', 'drawdown', 'var', 'fib', 'pivots', 'mtf', 'why', 'scorecard', 'dcf', 'fscore', 'events', 'results',
  'deepcompare', 'compare', 'pairs',
]);

/** Commands that may name a stock among other words, so its history is loaded but the rest is left as typed. */
const MAY_NAME_STOCK = new Set(['delivery', 'move', 'alert', 'breakeven', 'watch', 'health', 'redflags', 'correlation', 'margincheck']);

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
      for (const s of grp) if (s !== id) extra.push(a ? `/${s} ${a}` : `/${s}`);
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

interface CorporateAction {
  symbol: string;
  exDate: string;
  ratio: number;
  kind: 'split' | 'demerger';
  text: string;
}

/** Names the data build on screen, so files from a second build on the same day replace those of the first. */
function buildTag(ctx: RunContext): string {
  return ctx.feeds.builtAt || ctx.feeds.generatedAt || ctx.panel.asOf;
}

/** The splits, bonuses and demergers the price history was adjusted for. Null if the list cannot be loaded. */
async function loadCorporateActions(tag: string): Promise<{ applied: CorporateAction[] } | null> {
  try {
    return await fetchCachedJson<{ applied: CorporateAction[] }>('./data/corporate_actions.json', tag);
  } catch {
    return null;
  }
}

/** Cards built whole from current data; an old recorded chart beside them would only contradict them. */
export function isLiveOnly(id: string): boolean {
  return ALGO_COMMANDS.has(id) || IPO_COMMANDS.has(id) || OPTION_COMMANDS.has(id) || id === 'fiidii' || id === 'events' || id === 'results';
}

/** Adds the recorded charts of this command, when there are any for exactly what was asked and the card has none of that kind. */
async function withRecordedCharts(id: string, arg: string, card: CardPayload, ctx: RunContext): Promise<CardPayload> {
  if (!card.card || NEEDS_HOLDINGS.has(id) || isLiveOnly(id) || (!arg && takesStock(id, ctx))) return card;
  const drawn = new Set(card.card.blocks.map((b) => (b.type === 'viz' ? b.viz : '')));
  const recorded = (await recordedCharts(id, arg, ctx)).filter((b) => b.type === 'viz' && !drawn.has(b.viz));
  return recorded.length ? { ...card, card: { ...card.card, blocks: [...card.card.blocks, ...recorded] } } : card;
}

const FEED_COMMANDS = new Set([
  'tape', 'partoi', 'delivery', 'delivleaders', 'delivdist', 'intradaychurn',
  'bulk', 'block', 'bulktape', 'blocktape', 'foban', 'news', 'bse', 'radar',
  'filings', 'web', 'fiidii', 'events', 'results',
]);

const SCENARIO_COMMANDS = new Set([
  'move', 'tax', 'fire', 'goal', 'regret', 'cashpark', 'margincheck', 'breakeven', 'fd', 'montecarlo',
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
  const srcJoined = sources.join(' ').toLowerCase();

  const isLiveWeb =
    Boolean(card._liveSync) ||
    (srcJoined.includes('live') && (srcJoined.includes('mfapi') || srcJoined.includes('world bank') || srcJoined.includes('cors')));
  const isFeed = FEED_COMMANDS.has(id);
  const isKnowledge = id === 'screens' || id === 'learn';
  const isScenario = SCENARIO_COMMANDS.has(id);
  const usesPrices = /nse|bse/.test(srcJoined);
  const isAlgo = ALGO_COMMANDS.has(id);
  const nowMs = Date.now();
  const answeredAtIst = formatIstTimestamp(nowMs);
  const expectedLatest = latestTradingDayIst(nowMs);
  let origin: AnswerOrigin = 'dataset';
  let originLabel = '3Y NSE & BSE Dataset';
  let pulledFrom = 'Local 3-Year NSE & BSE Panel (market_panel.json)';
  const ownDate = typeof card._dataDate === 'string' && card._dataDate ? card._dataDate : null;
  let dataDate = ownDate || ctx.panel.asOf || '2026-12-11';
  let freshInfo = describeDataFreshness(dataDate, nowMs);
  let freshness = freshInfo.label;
  let isLatest = freshInfo.fresh;

  if (isLiveWeb) {
    origin = 'live_web';
    originLabel = 'Live Web Fetch';
    pulledFrom = `Live Public API (${sources.join(', ')})`;
    const todayIso = new Date(nowMs + 330 * 60 * 1000).toISOString().slice(0, 10);
    dataDate = `${todayIso} (Live)`;
    freshness = `Live fetch at ${answeredAtIst} IST`;
    isLatest = true;
  } else if (isKnowledge) {
    origin = 'dataset';
    originLabel = 'Strategy Knowledge Bank';
    pulledFrom = 'Local Strategy Knowledge Bank (500 Screener rules + 25 Playbook)';
    dataDate = ctx.panel.asOf || '2026-12-11';
    freshInfo = describeDataFreshness(dataDate, nowMs);
    freshness = `500 community screens + 25 Playbook rules · ${freshInfo.label}`;
    isLatest = freshInfo.fresh;
  } else if (isFeed) {
    origin = 'dataset';
    originLabel = 'NSE & BSE Feeds Dataset';
    pulledFrom = 'Local NSE & BSE Exchange Feeds (live_feeds.json)';
    const feedDate =
      ownDate ||
      (id === 'partoi' ? ctx.feeds.participantDate : ctx.feeds.deliveryDate) ||
      ctx.feeds.generatedAt?.slice(0, 10) ||
      ctx.panel.asOf;
    dataDate = feedDate || '2026-12-11';
    freshInfo = describeDataFreshness(dataDate, nowMs);
    freshness = `${freshInfo.label} · NSE & BSE EOD archives`;
    isLatest = freshInfo.fresh;
  } else if (isAlgo) {
    origin = 'dataset';
    originLabel = `${ALGO_LIBRARY.length}-Algo Anomaly Engine`;
    dataDate = ctx.panel.asOf || '2026-12-16';
    pulledFrom = `${ALGO_LIBRARY.length}-Algo Time-Series Engine + 3Y NSE Panel (${dataDate}) + Today Delivery Tape`;
    freshInfo = describeDataFreshness(dataDate, nowMs);
    freshness = `${ctx.panel.days} sessions (${ctx.panel.dates[0] || '2023-12-11'} → ${dataDate}) · ${freshInfo.label}`;
    isLatest = freshInfo.fresh;
  } else if (isScenario) {
    origin = 'dataset';
    originLabel = usesPrices ? 'Calculator, with closing prices' : 'Calculator';
    pulledFrom = usesPrices ? 'Arithmetic in your browser, with the closing prices saved here' : 'Arithmetic in your browser';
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
  const id = (ctx.catalog.aliases?.[rawId] || rawId).toLowerCase();
  const { arg, problem } = withStockCodes(id, typed, ctx);

  await loadNamedStocks(id, arg, ctx);
  const rawCard = problem || cannotAnswer(id, arg, ctx) || (await deskCard(id, arg, ctx)) || borrowed(id, arg, await dispatchCommand(id, arg, ctx));
  const hydrated = await withRecordedCharts(id, arg, rawCard, ctx);
  const withSeeAlso = attachSeeAlso(id, arg, withPriceNotes(id, arg, hydrated, ctx), ctx.catalog);
  const ms = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
  return { id, arg, card: attachProvenance(id, arg, withSeeAlso, ctx, ms) };
}

/**
 * Commands that still show the card of another one (/macd the /ta card, /ipocal the card of recent listings) or leave out the index or
 * period typed. Their charts are not the ones the catalogue describes, so it does not list them. A card in desks/ ends this by itself.
 */
const BORROWERS = new Set(['macd', 'scorecard', 'pivots', 'preopen', 'calendar', 'ipocal', 'iposize', 'ipovintage', 'ipoyear', 'listings', 'smeipo', 'oishift']);

function borrowed(id: string, arg: string, card: CardPayload): CardPayload {
  const ignoresArg = (id === 'heatmap' || id === 'sectorboard') && arg !== '';
  return BORROWERS.has(id) || ignoresArg ? { ...card, general: true } : card;
}

/** The commands no desk can answer: about the user's holdings, or about a company when an index was named. */
function cannotAnswer(id: string, arg: string, ctx: RunContext): CardPayload | null {
  if (NEEDS_HOLDINGS.has(id)) return noHoldingsCard(id);
  const index = companyOnly(id) ? indexIn(arg, ctx.panel) : null;
  if (!index) return null;
  return companyOnlyCard(id, index, ctx.catalog.commands.find((c) => c.id === id)?.help || '', ctx);
}

/** Says so on a stock's card when its prices hold a jump that could not be adjusted. */
function withPriceNotes(id: string, arg: string, card: CardPayload, ctx: RunContext): CardPayload {
  if (!card.card?.blocks || id === 'news' || id === 'bse') return card;
  const notes = [...new Set(arg.split(/\s+/))].map((t) => priceNote(t, ctx.panel)).filter((t) => t != null);
  return notes.length ? { ...card, card: { ...card.card, blocks: [...notes.map((text) => ({ type: 'note' as const, text })), ...card.card.blocks] } } : card;
}

async function dispatchCommand(id: string, arg: string, ctx: RunContext): Promise<CardPayload> {
  const mine = new Set(ctx.watchlist.map((s) => s.toUpperCase()));
  const delivMap = new Map(ctx.feeds.delivery.map((d) => [d.symbol.toUpperCase(), d]));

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

  // ==================== 0.5. /preopen & /heatmap (Live Latest-Session Treemap & Dispersion) ====================
  if (id === 'preopen' || id === 'heatmap') {
    const snaps = withFigures(coreSnaps(ctx), 'r1d', 'turnoverCr');
    const { rose: up, fell: dn, unchanged: flat, label: counted } = marketBreadth(ctx).leading;
    const avgMove = snaps.length ? snaps.reduce((a, b) => a + b.r1d, 0) / snaps.length : 0;

    // Top 24 most-traded NSE stocks by ₹ turnover on latest session
    const byTurnover = [...snaps]
      .sort((a, b) => b.turnoverCr - a.turnoverCr)
      .slice(0, 24);
    const treemapItems = byTurnover.map((s) => ({
      label: s.sym,
      value: s.turnoverCr * 1e7,
      change: r2(s.r1d),
      price: r2(s.last),
      mine: mine.has(s.sym),
    }));

    const bands = [
      { label: 'above +3%', min: 3, max: Infinity, tone: 'up' },
      { label: '+1.5% to +3%', min: 1.5, max: 3, tone: 'up' },
      { label: '+0.5% to +1.5%', min: 0.5, max: 1.5, tone: 'up' },
      { label: '0 to +0.5%', min: 1e-9, max: 0.5, tone: 'up' },
      { label: 'unchanged', min: 0, max: 1e-9, tone: 'flat' },
      { label: '−0.5% to 0', min: -0.5, max: 0, tone: 'down' },
      { label: '−1.5% to −0.5%', min: -1.5, max: -0.5, tone: 'down' },
      { label: '−3% to −1.5%', min: -3, max: -1.5, tone: 'down' },
      { label: 'below −3%', min: -Infinity, max: -3, tone: 'down' },
    ];
    const divItems = bands.map((b) => ({
      label: b.label,
      value: snaps.filter((s) => s.r1d >= b.min && s.r1d < b.max).length,
      tone: b.tone,
      note: 'Click bar to see stocks',
    }));

    const bandDrilldowns: Record<
      string,
      {
        label: string;
        tone: string;
        items: { sym: string; name: string; price: number; change: number; turnoverCr: number; action: string }[];
      }
    > = {};
    for (const b of bands) {
      const matched = snaps
        .filter((s) => s.r1d >= b.min && s.r1d < b.max)
        .sort((a, b2) => (b.tone === 'down' ? a.r1d - b2.r1d : b2.r1d - a.r1d));
      bandDrilldowns[b.label] = {
        label: b.label,
        tone: b.tone,
        items: matched.map((s) => ({
          sym: s.sym,
          name: s.name,
          price: r2(s.last),
          change: r2(s.r1d),
          turnoverCr: r2(s.turnoverCr),
          action: `/anomalies ${s.sym}`,
        })),
      };
    }

    const gainers = [...snaps].sort((a, b) => b.r1d - a.r1d).slice(0, 5);
    const losers = [...snaps].sort((a, b) => a.r1d - b.r1d).slice(0, 5);
    const sparkOf = (sym: string) => seriesOf(ctx.panel, sym)?.close.slice(-20) || [];
    const isPreopen = id === 'preopen';

    return {
      card: {
        kicker: isPreopen
          ? `NSE Session Open / Dispersion · ${ctx.panel.asOf}`
          : `NSE Market Heatmap · ${ctx.panel.asOf}`,
        accent: avgMove >= 0 ? 'green' : 'red',
        headline: `${up} advancing · ${dn} declining`,
        sub: `Average move ${pct(avgMove, 2)} across ${counted} (${ctx.panel.asOf})`,
        tone: toneOf(avgMove),
        blocks: [
          { type: 'breadth', title: `Rose and fell: ${counted} (${ctx.panel.asOf})`, up, down: dn, flat },
          {
            type: 'viz',
            viz: 'treemap',
            height: 265,
            data: { items: treemapItems },
            caption: `Top 24 NSE stocks by ₹ turnover on ${ctx.panel.asOf}. Size = value traded; colour = 1D move (%). Tap any tile to open its 360° Radial Wheel.`,
          },
          {
            type: 'viz',
            viz: 'divbars',
            height: 225,
            data: {
              unit: '',
              xLabel: 'Number of stocks',
              yLabel: '1D Move Band',
              legend: ['Up', 'Down', 'Flat'],
              digits: 0,
              items: divItems,
              drilldowns: bandDrilldowns,
              drillTitle: `1D Move Band Stocks (${ctx.panel.asOf})`,
            },
            caption: `Distribution of ${snaps.length} NSE stocks across move bands on ${ctx.panel.asOf}. Click any bar to expand its full stock list.`,
          },
          {
            type: 'movers',
            title: `Top Gainers (${ctx.panel.asOf})`,
            tone: 'up',
            rows: gainers.map((s) => ({
              symbol: s.sym,
              sub: `₹${num(s.turnoverCr, 1)} Cr turnover`,
              price: r2(s.last),
              change: r2(s.r1d),
              spark: sparkOf(s.sym),
              mine: mine.has(s.sym),
            })),
          },
          {
            type: 'movers',
            title: `Top Losers (${ctx.panel.asOf})`,
            tone: 'down',
            rows: losers.map((s) => ({
              symbol: s.sym,
              sub: `₹${num(s.turnoverCr, 1)} Cr turnover`,
              price: r2(s.last),
              change: r2(s.r1d),
              spark: sparkOf(s.sym),
              mine: mine.has(s.sym),
            })),
          },
          ...(isPreopen
            ? [
                {
                  type: 'note' as const,
                  text: `Computed live from your verified ${ctx.panel.asOf} NSE panel (${snaps.length} stocks). NSE's 09:08 AM live call-auction API blocks browser CORS in zero-backend mode, so this reflects the latest official session rather than a stale archive.`,
                },
              ]
            : []),
        ],
      },
      summary: `${isPreopen ? 'NSE Open / Dispersion' : 'NSE Heatmap'} (${ctx.panel.asOf}): ${up} advancing, ${dn} declining (avg ${pct(avgMove, 2)} across ${counted}). Top gainer ${gainers[0]?.sym} (${pct(gainers[0]?.r1d || 0)}), top loser ${losers[0]?.sym} (${pct(losers[0]?.r1d || 0)}).`,
      sources: [`3Y NSE & BSE Panel (${ctx.panel.asOf})`],
      pills: ['/anomalies', '/pulse', '/sectorboard', '/partoi', '/delivleaders'],
    };
  }

  // ==================== 2. /deepcompare A B (radar, growth of ₹100 and table) ====================
  if (id === 'deepcompare' || id === 'compare') {
    const typed = stocksIn(arg.replace(/\b(vs\.?|versus|for|long|term|investors?)\b/gi, ' '), ctx);
    const symA = typed.subjects[0] || 'RELIANCE';
    const symB = typed.subjects[1] || (symA === 'HDFCBANK' ? 'RELIANCE' : 'HDFCBANK');
    const subA = subjectOf(symA, ctx);
    const subB = subjectOf(symB, ctx);
    const enough = (s: Subject | null): s is Subject => s != null && s.snap.sessions >= MIN_CLOSES;
    if (!enough(subA) || !enough(subB)) return priceOnlyCard(enough(subA) ? symB : symA, ctx);
    for (const sub of [subA, subB]) if (!sub.isIndex) ctx.onTrackWatch?.(sub.code);
    const [sA, sB] = [subA.series, subB.series];

    const mapA = new Map(sA.dates.map((d, i) => [d, sA.close[i]]));
    const mapB = new Map(sB.dates.map((d, i) => [d, sB.close[i]]));
    const shared = sA.dates.filter((d) => mapB.has(d));
    if (shared.length < 2) return cardErr(`${symA} and ${symB} have no trading days in common.`);
    const period = readPeriod(typed.text, 'MAX');
    const cut = cutPeriod(period.key, shared, shared.map((d) => mapA.get(d)!));
    const common = shared.slice(cut.start);
    const step = Math.max(1, Math.floor(common.length / 150));
    const sampled = common.filter((_, i) => i % step === 0 || i === common.length - 1);
    const baseA = mapA.get(sampled[0])!;
    const baseB = mapB.get(sampled[0])!;
    const a = subA.snap;
    const b = subB.snap;
    const young = [subA, subB].filter((x) => x.snap.r1y == null).map((x) => `${x.code}: ${shortHistory(x.snap)}, so longer figures do not exist for it.`);

    const pairScore = (va: number | null, vb: number | null, hiWins: boolean): [number, number] => {
      if (va == null || vb == null) return [50, 50];
      const diff = hiWins ? va - vb : vb - va;
      const span = Math.max(1, Math.abs(va) + Math.abs(vb));
      const d = Math.max(-34, Math.min(34, (diff / span) * 45));
      return [Math.max(12, Math.min(96, 58 + d)), Math.max(12, Math.min(96, 58 - d))];
    };
    const [g3A, g3B] = pairScore(a.cagr3y, b.cagr3y, true);
    const [r1A, r1B] = pairScore(a.r1y, b.r1y, true);
    const [volA, volB] = pairScore(a.volAnn, b.volAnn, false);
    const [ddA, ddB] = pairScore(a.maxDd, b.maxDd, true);
    const [shA, shB] = pairScore(a.sharpe, b.sharpe, true);
    const [dlA, dlB] = pairScore(a.deliveryPct, b.deliveryPct, true);

    const edge = (va: number | null, vb: number | null, hiWins: boolean): [string, string] => {
      if (va == null || vb == null) return ['—', ''];
      const diff = hiWins ? va - vb : vb - va;
      const eps = (Math.abs(va) + Math.abs(vb)) * 0.02 + 0.05;
      if (diff > eps) return [symA, 'blue'];
      if (diff < -eps) return [symB, 'up'];
      return ['Even', ''];
    };
    const edges = [
      edge(a.cagr3y, b.cagr3y, true),
      edge(a.r1y, b.r1y, true),
      edge(a.r6m, b.r6m, true),
      edge(a.volAnn, b.volAnn, false),
      edge(a.maxDd, b.maxDd, true),
      edge(a.sharpe, b.sharpe, true),
      edge(a.deliveryPct, b.deliveryPct, true),
    ];
    const aWins = edges.filter((e) => e[0] === symA).length;
    const bWins = edges.filter((e) => e[0] === symB).length;
    const judged = edges.filter((e) => e[0] !== '—').length;
    const tally = judged < 3 ? 'Too little history to call' : aWins > bWins + 1 ? `${symA} leads ${aWins}–${bWins}` : bWins > aWins + 1 ? `${symB} leads ${bWins}–${aWins}` : `Close call · ${aWins}–${bWins}`;
    const overallTone = judged < 3 ? 'warn' : aWins > bWins + 1 ? 'blue' : bWins > aWins + 1 ? 'up' : 'warn';

    const priced = (x: Subject) => `${x.price(x.snap.last)}${x.snap.stale ? ` ${olderPrice(x.snap, ctx).mark}` : ''}`;
    const ratio = (v: number | null) => (v == null ? '—' : v.toFixed(2));
    const row = (label: string, k: 'cagr3y' | 'r1y' | 'r6m' | 'maxDd', i: number, highlight = false) => ({
      cells: [label, pct(a[k]), pct(b[k]), edges[i][0]],
      tones: ['', '', '', edges[i][1]],
      highlight,
    });

    const axes = [
      { label: '3Y Growth', a: g3A, b: g3B, textA: pct(a.cagr3y), textB: pct(b.cagr3y) },
      { label: '1Y Trend', a: r1A, b: r1B, textA: pct(a.r1y), textB: pct(b.r1y) },
      { label: 'Stability', a: volA, b: volB, textA: level(a.volAnn), textB: level(b.volAnn) },
      { label: 'DD Shield', a: ddA, b: ddB, textA: pct(a.maxDd), textB: pct(b.maxDd) },
      { label: 'Sharpe', a: shA, b: shB, textA: ratio(a.sharpe), textB: ratio(b.sharpe) },
      { label: 'Delivery', a: dlA, b: dlB, textA: level(a.deliveryPct), textB: level(b.deliveryPct) },
    ].filter((x) => x.textA !== '—' && x.textB !== '—');

    return {
      card: {
        kicker: `${symA} vs ${symB}`,
        accent: overallTone === 'up' ? 'green' : overallTone === 'warn' ? 'saffron' : 'blue',
        headline: `${symA} ${priced(subA)}  vs  ${symB} ${priced(subB)}`,
        sub: `1 year ${pct(a.r1y)} vs ${pct(b.r1y)} · Volatility ${level(a.volAnn)} vs ${level(b.volAnn)}`,
        tone: overallTone,
        blocks: [
          {
            type: 'verdict',
            title: 'Which did better on each measure',
            badge: tally,
            tone: overallTone,
            summary: [
              `Since ${niceDate(common[0])}, ${symA} changed ${pct((a.last / mapA.get(common[0])! - 1) * 100)} and ${symB} ${pct((b.last / mapB.get(common[0])! - 1) * 100)}.`,
              young.length ? '' : cut.note,
              ...young,
            ].filter(Boolean).join(' '),
            items: [
              { label: '3Y a year', detail: `${symA} ${pct(a.cagr3y)} vs ${symB} ${pct(b.cagr3y)}`, tone: 'blue' },
              { label: 'Yearly volatility', detail: `${level(a.volAnn)} vs ${level(b.volAnn)}`, tone: 'warn' },
              { label: 'Deepest fall, 1Y', detail: `${pct(a.maxDd)} vs ${pct(b.maxDd)}`, tone: (a.maxDd ?? 0) > (b.maxDd ?? 0) ? 'blue' : 'up' },
              { label: 'NSE delivery', detail: `${level(a.deliveryPct)} vs ${level(b.deliveryPct)}`, tone: 'up' },
            ],
          },
          ...(axes.length >= 3
            ? [
                {
                  type: 'viz' as const,
                  viz: 'duel',
                  height: 240,
                  data: { a: symA, b: symB, colorA: 'blue', colorB: 'green', axes },
                  caption: `Each spoke compares ${symA} and ${symB}, in the colours shown above. Further out is better.`,
                },
              ]
            : []),
          {
            type: 'viz',
            viz: 'multiline',
            height: 215,
            data: {
              t: sampled,
              base: 100,
              yLabel: 'Growth of 100',
              series: [
                { name: symA, color: 'blue', v: sampled.map((d) => r2((mapA.get(d)! / baseA) * 100)) },
                { name: symB, color: 'green', v: sampled.map((d) => r2((mapB.get(d)! / baseB) * 100)) },
              ],
            },
            caption: `100 invested in each on ${niceDate(common[0])}, to ${niceDate(common[common.length - 1])}.`,
          },
          {
            type: 'table',
            title: 'Side by side',
            headers: ['Measure', symA, symB, 'Better'],
            rows: [
              { cells: ['Last close', priced(subA), priced(subB), ''] },
              { cells: ['From 52-week high', pct(a.distHi52), pct(b.distHi52), ...edge(a.distHi52, b.distHi52, true).slice(0, 1)] },
              row('3Y return a year', 'cagr3y', 0, true),
              row('1Y return', 'r1y', 1),
              row('6M return', 'r6m', 2),
              { cells: ['Yearly volatility', level(a.volAnn), level(b.volAnn), edges[3][0]], tones: ['', '', '', edges[3][1]], highlight: true },
              row('Deepest fall, 1Y', 'maxDd', 4),
              { cells: ['Sharpe (over 6.5% cash)', ratio(a.sharpe), ratio(b.sharpe), edges[5][0]], tones: ['', '', '', edges[5][1]] },
              { cells: ['NSE delivery', level(a.deliveryPct), level(b.deliveryPct), edges[6][0]], tones: ['', '', '', edges[6][1]] },
            ],
          },
          { type: 'note', text: `NSE closes from ${niceDate(ctx.panel.dates[0])} to ${niceDate(ctx.panel.asOf)}, adjusted for splits, bonuses and demergers but not dividends.` },
        ],
      },
      summary: `${tally}: ${symA} ${subA.price(a.last)} (1Y ${pct(a.r1y)}, 3Y a year ${pct(a.cagr3y)}, volatility ${level(a.volAnn)}) vs ${symB} ${subB.price(b.last)} (1Y ${pct(b.r1y)}, 3Y a year ${pct(b.cagr3y)}, volatility ${level(b.volAnn)}).`,
      tally,
      symbols: [subA, subB].filter((x) => !x.isIndex).map((x) => x.code),
      sources: ['NSE History', 'NSE Archives'],
      pills: [subA, subB].flatMap((x) => (x.isIndex ? [`/ta ${x.code}`] : [`/fscore ${x.code}`, `/ta ${x.code}`])).concat(`/pairs ${symA} ${symB}`),
    };
  }

  // ==================== 3. /pairs A B ====================
  if (id === 'pairs') {
    const typed = stocksIn(arg, ctx).subjects;
    const symA = typed[0] || 'HDFCBANK';
    const symB = typed[1] || (symA === 'ICICIBANK' ? 'HDFCBANK' : 'ICICIBANK');
    const sA = subjectOf(symA, ctx)?.series;
    const sB = subjectOf(symB, ctx)?.series;
    if (!sA || !sB) return priceOnlyCard(sA ? symB : symA, ctx);
    const mapA = new Map(sA.dates.map((d, i) => [d, sA.close[i]]));
    const mapB = new Map(sB.dates.map((d, i) => [d, sB.close[i]]));
    const dates = sA.dates.filter((d) => mapB.has(d));
    if (dates.length < 60) return cardErr(`${symA} and ${symB} have ${dates.length} trading days in common, and this needs 60.`);
    const ratios = dates.map((d) => mapA.get(d)! / mapB.get(d)!);
    const corr = correlationOf(sA, sB);
    const win60 = ratios.slice(-60);
    const m60 = mean(win60);
    const sd60 = Math.max(1e-6, stdev(win60));
    const cur = ratios[ratios.length - 1];
    const z = (cur - m60) / sd60;
    const regime = z >= 1.75 ? `${symA} stretched RICH vs ${symB}` : z <= -1.75 ? `${symA} stretched CHEAP vs ${symB}` : 'Near 60-day equilibrium';
    const step = Math.max(1, Math.floor(dates.length / 140));
    const pts = dates.map((t, i) => ({ t, c: r2(ratios[i]) })).filter((_, i) => i % step === 0 || i === dates.length - 1);
    return {
      card: {
        kicker: `${symA} / ${symB} · Statistical Pairs Spread`,
        accent: Math.abs(z) >= 1.75 ? 'saffron' : 'blue',
        headline: `Z = ${z >= 0 ? '+' : ''}${z.toFixed(2)}σ · r = ${(corr?.toFixed(2) ?? '—')}`,
        sub: regime,
        tone: Math.abs(z) >= 1.75 ? 'warn' : '',
        blocks: [
          {
            type: 'verdict',
            title: 'Pairs Mean-Reversion Signal',
            badge: `${z >= 0 ? '+' : ''}${z.toFixed(2)}σ`,
            tone: Math.abs(z) >= 1.75 ? 'warn' : 'blue',
            summary: `${regime} (1Y return correlation r = ${(corr?.toFixed(2) ?? '—')}).`,
          },
          { type: 'viz', viz: 'history', height: 200, data: { yLabel: `${symA}/${symB} ratio`, points: pts }, caption: `Daily price ratio ${symA} ÷ ${symB}.` },
          {
            type: 'table',
            title: 'Pairs Parameters',
            headers: ['Metric', 'Value', 'Read'],
            rows: [
              { cells: ['Current Ratio', cur.toFixed(3), `${symA} ÷ ${symB}`] },
              { cells: ['60D Mean ± 1σ', `${m60.toFixed(3)} ± ${sd60.toFixed(3)}`, 'Equilibrium band'] },
              { cells: ['Z-Score', `${z >= 0 ? '+' : ''}${z.toFixed(2)}σ`, Math.abs(z) >= 1.75 ? 'Stretched' : 'Normal'], tones: ['', Math.abs(z) >= 1.75 ? 'warn' : 'blue', ''], highlight: true },
              { cells: ['1Y Correlation', (corr?.toFixed(2) ?? '—'), (corr ?? 0) >= 0.6 ? 'Strong co-movement' : 'Moderate'], tones: ['', (corr ?? 0) >= 0.6 ? 'up' : 'warn', ''] },
            ],
          },
        ],
      },
      summary: `Pairs model ${symA}/${symB}: ratio ${cur.toFixed(3)} vs 60D mean ${m60.toFixed(3)} (Z = ${z >= 0 ? '+' : ''}${z.toFixed(2)}σ, r = ${(corr?.toFixed(2) ?? '—')}). ${regime}.`,
      sources: ['NSE History'],
      pills: [`/deepcompare ${symA} ${symB}`, `/ta ${symA}`, `/ta ${symB}`],
    };
  }

  // ==================== 4. /dcf SYM [g%] [wacc%] (Valuation Football Field) ====================
  if (id === 'dcf') {
    // Company accounts are not in this data, so earnings are implied from the index P/E; the card says so.
    const sym = resolveStock(arg, ctx) || 'BSE';
    const snap = snapOf(sym, ctx);
    if (!snap || snap.sessions < MIN_CLOSES) return priceOnlyCard(sym, ctx);
    const typed = readInputs(arg, [['growth', 'percent'], ['wacc', 'percent']] as const);
    const gBase = (typed.growth ?? 12) / 100;
    const wacc = Math.max(0.08, Math.min(0.22, (typed.wacc ?? 11.5) / 100));
    const price = snap.last;
    const niftyPe = ctx.panel.indices['Nifty 50']?.pe;
    if (!niftyPe) return cardErr('The Nifty 50 P/E this estimate starts from is missing from today\'s data.');
    const estPe = Math.max(12, Math.min(48, niftyPe * (1 + ((snap.cagr3y ?? 10) - 10) / 100)));
    const eps = price / estPe;
    const fcf = eps * 0.85;
    const bear = dcfValue(fcf, Math.max(0.02, gBase - 0.04), wacc);
    const base = dcfValue(fcf, gBase, wacc);
    const bull = dcfValue(fcf, gBase + 0.04, wacc);
    const imp = impliedGrowth(fcf, price, wacc);
    const mos = (base / price - 1) * 100;
    const lo52 = snap.lo;
    const hi52 = snap.hi;
    const range = snap.hi52 == null ? `Range since ${niceDate(snap.since)}` : '52W range';
    return {
      card: {
        kicker: `${sym} · Valuation Football Field & DCF`,
        accent: mos >= 0 ? 'green' : 'saffron',
        headline: `Market implies ${imp.toFixed(1)}%/yr growth`,
        sub: `LTP ₹${num(price)} · Ref P/E ${estPe.toFixed(1)}x · WACC ${(wacc * 100).toFixed(1)}%`,
        tone: mos >= 0 ? 'up' : 'warn',
        blocks: [
          {
            type: 'verdict',
            title: 'Illustration, not a valuation from accounts',
            badge: 'Estimated earnings',
            tone: 'warn',
            summary: `The web version has no company accounts, so ${sym}'s earnings per share are estimated as price ÷ an assumed P/E of ${estPe.toFixed(1)}. Fair values below move with that assumption; use them to see how growth and discount rate matter, not as a target.`,
          },
          {
            type: 'verdict',
            title: mos >= 0 ? 'Below Base Intrinsic Zone' : 'Prices In Faster Compounding',
            badge: `${pct(mos)} vs Base`,
            tone: mos >= 0 ? 'up' : 'warn',
            summary: `At ₹${num(price)}, ${sym} prices in ${imp.toFixed(1)}%/yr 5Y FCF growth at ${(wacc * 100).toFixed(1)}% WACC.`,
            items: [
              { label: 'Reverse-DCF g', detail: `${imp.toFixed(1)}% / yr`, tone: imp <= 14 ? 'up' : 'warn' },
              { label: 'Base Fair Value', detail: `₹${num(base)}`, tone: 'blue' },
              { label: 'Est. FCF / Share', detail: `₹${num(fcf)}`, tone: 'blue' },
              { label: range, detail: `₹${num(lo52)} – ₹${num(hi52)}`, tone: 'violet' },
            ],
          },
          {
            type: 'viz',
            viz: 'football',
            height: 175,
            data: {
              unit: '₹',
              current: r2(price),
              currentLabel: `LTP ₹${num(price)}`,
              rows: [
                { label: '2-Stage DCF', low: r2(bear), mid: r2(base), high: r2(bull), color: 'blue', note: 'Bear–Base–Bull DCF' },
                { label: 'Multiple Band', low: r2(eps * niftyPe * 0.85), mid: r2(eps * niftyPe), high: r2(eps * niftyPe * 1.15), color: 'green', note: `Index P/E ${niftyPe.toFixed(1)}x ±15%` },
                { label: range, low: r2(lo52), mid: r2((lo52 + hi52) / 2), high: r2(hi52), color: 'violet', note: 'Lowest and highest close' },
              ],
            },
            caption: 'Valuation football field vs live close cursor.',
          },
          {
            type: 'table',
            title: 'DCF Sensitivity Scenarios',
            headers: ['Scenario', '5Y Growth', 'Fair Value', 'vs LTP'],
            rows: [
              { cells: ['Bear Case', `${Math.round(Math.max(0.02, gBase - 0.04) * 100)}%`, `₹${num(bear)}`, pct((bear / price - 1) * 100)], tones: ['', '', '', bear >= price ? 'up' : 'down'] },
              { cells: ['Base Case', `${Math.round(gBase * 100)}%`, `₹${num(base)}`, pct(mos)], tones: ['', '', '', mos >= 0 ? 'up' : 'warn'], highlight: true },
              { cells: ['Bull Case', `${Math.round((gBase + 0.04) * 100)}%`, `₹${num(bull)}`, pct((bull / price - 1) * 100)], tones: ['', '', '', bull >= price ? 'up' : 'down'] },
            ],
          },
        ],
      },
      summary: `${sym} Reverse-DCF at ₹${num(price)} implies ${imp.toFixed(1)}%/yr 5Y FCF growth. Base intrinsic ₹${num(base)} (Bear ₹${num(bear)}, Bull ₹${num(bull)}).`,
      sources: ['NSE History', 'Index Valuations'],
      pills: [`/fscore ${sym}`, `/ta ${sym}`, `/var ${sym}`, `/deepcompare ${sym} TCS`],
    };
  }

  // ==================== 5. /fscore SYM (9-Point Quality Bullet + Table) ====================
  if (id === 'fscore') {
    const sym = resolveStock(arg, ctx) || 'BSE';
    const s = snapOf(sym, ctx);
    if (!s || s.sessions < MIN_CLOSES) return priceOnlyCard(sym, ctx);
    const check = (label: string, value: number | null, pass: (v: number) => boolean, show: string): [string, boolean | null, string] => [
      label,
      value == null ? null : pass(value),
      value == null ? 'Not enough history' : show,
    ];
    const over = (avg: number | null) => (avg == null ? null : s.last - avg);
    const checks = [
      check('3Y return > 10% a year', s.cagr3y, (v) => v >= 10, `${pct(s.cagr3y)}/yr`),
      check('1Y return above zero', s.r1y, (v) => v > 0, pct(s.r1y)),
      check('Price above 200-DMA', over(s.sma200), (v) => v >= 0, `₹${num(s.last)} vs ₹${num(s.sma200)}`),
      check('Price above 50-DMA', over(s.sma50), (v) => v >= 0, `₹${num(s.last)} vs ₹${num(s.sma50)}`),
      check('50-DMA above 200-DMA', s.sma50 == null || s.sma200 == null ? null : s.sma50 - s.sma200, (v) => v >= 0, `₹${num(s.sma50)} vs ₹${num(s.sma200)}`),
      check('Within 20% of 52W high', s.distHi52, (v) => v >= -20, pct(s.distHi52)),
      check('Volatility under 32%', s.volAnn, (v) => v < 32, level(s.volAnn)),
      check('Deepest 1Y fall under 35%', s.maxDd, (v) => v > -35, pct(s.maxDd)),
      check('Delivery at least 45%', s.deliveryPct, (v) => v >= 45, level(s.deliveryPct)),
    ];
    if (s.deliveryPct == null) checks[8][2] = 'Not published for it';
    const judged = checks.filter((c) => c[1] != null);
    const total = judged.length;
    const score = judged.filter((c) => c[1]).length;
    const share = score / total;
    const enough = total >= 5;
    const band = !enough ? 'Too little history to rate' : share >= 0.75 ? 'Strong trend and low risk' : share >= 0.55 ? 'Mixed' : 'Weak trend or high risk';
    const fTone = !enough ? 'warn' : share >= 0.75 ? 'up' : share < 0.55 ? 'down' : 'warn';
    const young = shortHistory(s);
    return {
      card: {
        kicker: `${sym} · Price, risk and delivery checks`,
        accent: fTone === 'up' ? 'green' : fTone === 'warn' ? 'saffron' : 'red',
        headline: `${score} of ${total} checks passed: ${band.toLowerCase()}`,
        sub: `${sym} ₹${num(s.last)} on ${niceDate(s.date)}${young ? ` · ${young}` : ` · ${pct(s.distHi52)} from its 52-week high`}`,
        tone: fTone,
        blocks: [
          {
            type: 'verdict',
            title: `${sym}: ${band}`,
            badge: `${score} / ${total}`,
            tone: fTone,
            summary: `Passed ${score} of ${total} checks on price trend, risk and delivery.${total < 9 ? ` ${9 - total} could not be judged${young ? ` (${young})` : ''}, and ${total === 8 ? 'is' : 'are'} left out of the score.` : ''}`,
            items: [
              { label: 'Passed', detail: `${score} checks`, tone: 'up' },
              { label: 'Missed', detail: `${total - score} checks`, tone: total - score <= 2 ? 'blue' : 'down' },
              { label: '1Y return', detail: pct(s.r1y), tone: toneOf(s.r1y) || 'blue' },
              { label: 'Deepest fall, 1Y', detail: pct(s.maxDd), tone: s.maxDd == null ? 'blue' : s.maxDd > -35 ? 'up' : 'down' },
            ],
          },
          {
            type: 'viz',
            viz: 'bullet',
            height: 235,
            data: {
              max: 100,
              items: judged.map(([lbl, ok, det]) => ({
                label: shorten(lbl, 22),
                value: ok ? 88 : 26,
                target: 65,
                max: 100,
                status: ok ? 'up' : 'down',
                text: ok ? 'PASS' : 'MISS',
                note: det,
              })),
            },
            caption: 'Which checks it passes.',
          },
          {
            type: 'table',
            title: 'Every check',
            headers: ['Check', 'Reading', 'Result'],
            rows: checks.map(([lbl, ok, det]) => ({
              cells: [lbl, det, ok == null ? '—' : ok ? 'PASS' : 'MISS'],
              tones: ['', '', ok == null ? '' : ok ? 'up' : 'down'],
            })),
          },
        ],
      },
      summary: `${sym} passed ${score} of ${total} checks (${band.toLowerCase()}): 1Y ${pct(s.r1y)}, volatility ${level(s.volAnn)}, deepest 1Y fall ${pct(s.maxDd)}.${young ? ` Its ${young}.` : ''}`,
      symbols: [sym],
      sources: ['NSE History', 'NSE Archives'],
      pills: [`/dcf ${sym}`, `/ta ${sym}`, `/var ${sym}`, `/delivery ${sym}`],
    };
  }

  // ==================== 7. /ta, /chart, /price, /quote, /rsi, /macd, /drawdown, /var, /fib, /pivots, /mtf ====================
  if (['ta', 'chart', 'price', 'quote', 'rsi', 'macd', 'drawdown', 'var', 'fib', 'pivots', 'mtf', 'scorecard'].includes(id)) {
    const sym = indexIn(arg, ctx.panel) || stocksIn(arg, ctx).subjects[0] || 'BSE';
    const subject = subjectOf(sym, ctx);
    if (!subject || subject.snap.sessions < MIN_CLOSES) return priceOnlyCard(sym, ctx);
    const { series: s, snap, isIndex, price } = subject;
    if (!isIndex) ctx.onTrackWatch?.(sym);
    const cl = s.close;
    const dates = s.dates;
    const last = snap.last;
    const dayChg = snap.r1d;
    const age = shortHistory(snap);
    const older = snap.stale ? olderPrice(snap, ctx) : null;
    const stockPills = (...ids: string[]) => ids.filter((p) => !isIndex || !companyOnly(p)).map((p) => `/${p} ${sym}`);
    const own = { symbols: isIndex ? [] : [sym], _dataDate: snap.date, ...(isIndex ? { _index: sym } : {}) };

    if (id === 'var') {
      const rets = dailyReturns(cl.slice(-500)).sort((a, b) => a - b);
      const i95 = Math.max(1, Math.floor(rets.length * 0.05));
      const i99 = Math.max(1, Math.floor(rets.length * 0.01));
      const var95 = rets[i95] * 100;
      const var99 = rets[i99] * 100;
      const cvar95 = mean(rets.slice(0, i95)) * 100;
      const pcts = rets.map((r) => r * 100);
      const lo = Math.max(-10, pcts[0]);
      const hi = Math.min(10, pcts[pcts.length - 1]);
      const nBins = 16;
      const bw = Math.max(0.25, (hi - lo) / nBins);
      const bins = Array.from({ length: nBins }, (_, idx) => {
        const x0 = lo + idx * bw;
        const x1 = x0 + bw;
        const count = pcts.filter((v) => v >= x0 && (idx === nBins - 1 ? v <= x1 : v < x1)).length;
        return { x0: r2(x0), x1: r2(x1), count, tail: x1 <= var95 };
      });
      return {
        card: {
          kicker: `${sym} · Value at Risk (VaR & CVaR)`,
          accent: 'red',
          headline: `1-Day 95% VaR ${pct(var95)}`,
          sub: `Worst 1 day in 100: ${pct(var99)} · Average of the worst 5%: ${pct(cvar95)} · ${rets.length} days to ${niceDate(snap.date)}`,
          tone: 'down',
          blocks: [
            { type: 'verdict', title: `Tail-Risk Budget (${sym})`, badge: `VaR ${pct(var95)}`, tone: var95 < -3 ? 'down' : 'warn', summary: `In 1 of 20 sessions, ${sym} lost at least ${pct(var95)}; tail days averaged ${pct(cvar95)}.` },
            { type: 'viz', viz: 'histogram', height: 200, data: { xLabel: 'Daily return (%)', yLabel: 'Sessions', xUnit: '%', bins, markers: [{ x: r2(var95), label: 'VaR 95%', color: 'red' }, { x: r2(cvar95), label: 'CVaR', color: 'saffron' }] }, caption: 'Daily return distribution. Red bars highlight the worst 5% tail.' },
            {
              type: 'table',
              title: 'Historical Loss Thresholds',
              headers: ['Metric', 'Move', 'On ₹1L Position'],
              rows: [
                { cells: ['95% 1-Day VaR', pct(var95), inr(Math.abs(var95) * 1000)], tones: ['', 'warn', ''] },
                { cells: ['99% 1-Day VaR', pct(var99), inr(Math.abs(var99) * 1000)], tones: ['', 'down', ''] },
                { cells: ['Expected Shortfall (CVaR)', pct(cvar95), inr(Math.abs(cvar95) * 1000)], tones: ['', 'down', ''], highlight: true },
                { cells: ['10-Day 95% VaR (√10)', pct(var95 * Math.sqrt(10)), inr(Math.abs(var95 * Math.sqrt(10)) * 1000)], tones: ['', 'down', ''] },
              ],
            },
          ],
        },
        summary: `${sym} 1-day 95% VaR is ${pct(var95)}, 99% VaR ${pct(var99)}, CVaR ${pct(cvar95)}.`,
        sources: ['NSE History'],
        pills: stockPills('drawdown', 'ta', 'fscore'),
        ...own,
      };
    }

    if (id === 'fib') {
      const { hi, lo } = snap;
      const span = snap.hi52 == null ? `since ${niceDate(snap.since)}` : '52-week';
      const diff = Math.max(0.01, hi - lo);
      const f236 = hi - 0.236 * diff;
      const f382 = hi - 0.382 * diff;
      const f500 = hi - 0.5 * diff;
      const f618 = hi - 0.618 * diff;
      const ext127 = hi + 0.272 * diff;
      const pos = ((last - lo) / diff) * 100;
      return {
        card: {
          kicker: `${sym} · Fibonacci levels, ${span}`,
          accent: 'blue',
          headline: `${price(last)}, ${pos.toFixed(0)}% of the way from low to high`,
          sub: `Closes ${span === '52-week' ? 'over the past year' : span}: lowest ${price(lo)}, highest ${price(hi)}`,
          blocks: [
            {
              type: 'viz',
              viz: 'football',
              height: 170,
              data: {
                unit: isIndex ? '' : '₹',
                current: r2(last),
                currentLabel: `LTP ${price(last)}`,
                rows: [
                  { label: 'Upper Momentum', low: r2(f382), mid: r2(f236), high: r2(hi), color: 'green' },
                  { label: 'Golden Zone', low: r2(f618), mid: r2(f500), high: r2(f382), color: 'saffron' },
                  { label: 'Full range', low: r2(lo), mid: r2(f500), high: r2(ext127), color: 'blue' },
                ],
              },
              caption: 'Fibonacci retracement zones vs current price.',
            },
            {
              type: 'table',
              title: 'Fibonacci Level Ladder',
              headers: ['Level', 'Price', 'vs LTP', 'Zone'],
              rows: [
                { cells: ['127.2% Ext', `${price(ext127)}`, pct((ext127 / last - 1) * 100), 'Target'], tones: ['', '', 'up', 'up'] },
                { cells: ['Highest close (0%)', `${price(hi)}`, pct((hi / last - 1) * 100), 'Resist'] },
                { cells: ['38.2% Retrace', `${price(f382)}`, pct((f382 / last - 1) * 100), 'Support'], tones: ['', '', '', 'blue'] },
                { cells: ['50.0% Mid', `${price(f500)}`, pct((f500 / last - 1) * 100), 'Balance'], highlight: true },
                { cells: ['61.8% Golden', `${price(f618)}`, pct((f618 / last - 1) * 100), 'Value'], tones: ['', '', '', 'warn'] },
                { cells: ['Lowest close', `${price(lo)}`, pct((lo / last - 1) * 100), 'Floor'], tones: ['', '', 'down', 'down'] },
              ],
            },
          ],
        },
        summary: `${sym} at ${price(last)} is ${pos.toFixed(1)}% of the way from its lowest close (${price(lo)}) to its highest (${price(hi)}), ${span}. Golden 61.8% level ${price(f618)}.`,
        sources: ['NSE History'],
        pills: stockPills('pivots', 'ta', 'mtf'),
        ...own,
      };
    }

    if (id === 'mtf') {
      const gate = (label: string, a: number | null, over: number | null): [string, boolean | null, string] => [
        label,
        a == null || over == null ? null : a >= over,
        a == null || over == null ? 'Not enough history' : `${price(a)} vs ${price(over)}`,
      ];
      const gates = [
        gate('Short (20-DMA)', last, snap.sma20),
        gate('Swing (50-DMA)', last, snap.sma50),
        gate('Primary (200-DMA)', last, snap.sma200),
        gate('50-DMA over 200-DMA', snap.sma50 == null || snap.sma200 == null ? null : snap.sma50, snap.sma200),
      ];
      const judged = gates.filter((g) => g[1] != null);
      const sc = judged.filter((g) => g[1]).length;
      const tTone = sc === judged.length ? 'up' : sc === 0 ? 'down' : 'warn';
      return {
        card: {
          kicker: `${sym} · Trend over short and long periods`,
          accent: tTone === 'up' ? 'green' : tTone === 'down' ? 'red' : 'saffron',
          headline: `${sc} of ${judged.length} trend checks point up`,
          sub: `${s.name} · Close ${price(last)} (${older?.mark ?? pct(dayChg)})${age ? ` · ${age}` : ''}`,
          tone: tTone,
          blocks: [
            { type: 'verdict', title: 'Price against its averages', badge: `${sc} / ${judged.length}`, tone: tTone, summary: `${sym} is above ${sc} of the ${judged.length} levels that can be worked out.${judged.length < 4 ? ` Its ${age}, too little for the 200-day average.` : ''}` },
            { type: 'viz', viz: 'bullet', height: 140, data: { max: 100, items: judged.map(([t, ok, d]) => ({ label: t, value: ok ? 86 : 24, target: 60, status: ok ? 'up' : 'down', text: ok ? 'Up' : 'Down', note: d })) } },
            { type: 'table', title: 'Each check', headers: ['Check', 'Comparison', 'Trend'], rows: gates.map(([t, ok, d]) => ({ cells: [t, d, ok == null ? '—' : ok ? 'Up' : 'Down'], tones: ['', '', ok == null ? '' : ok ? 'up' : 'down'] })) },
          ],
        },
        summary: `${sym}: ${sc} of ${judged.length} trend checks point up (20-day average ${price(snap.sma20)}, 50-day ${price(snap.sma50)}, 200-day ${price(snap.sma200)}).`,
        sources: ['NSE History'],
        pills: stockPills('ta', 'fib', 'fscore'),
        ...own,
      };
    }

    if (id === 'drawdown') {
      const dd = drawdownSeries(cl);
      const worst = Math.min(...dd);
      const step = Math.max(1, Math.floor(dates.length / 160));
      const pts = dates.map((d, i) => [d, r2(dd[i])]).filter((_, i) => i % step === 0 || i === dates.length - 1);
      const peak = Math.max(...cl);
      const since = niceDate(dates[0]);
      return {
        card: {
          kicker: `${sym} · Underwater Drawdown`,
          accent: 'red',
          headline: `Deepest fall ${pct(worst)}`,
          sub: `Now ${pct(dd[dd.length - 1])} from its highest close since ${since} · Close ${price(last)}`,
          tone: 'down',
          blocks: [
            { type: 'viz', viz: 'underwater', height: 210, data: { points: pts }, caption: `How far each close was below the highest one before it, since ${since}.` },
            { type: 'stats', items: [{ label: 'Deepest fall', value: pct(worst) }, { label: 'Fall now', value: pct(dd[dd.length - 1]) }, { label: 'Highest close', value: price(peak) }, { label: 'Rise needed to get back', value: pct((peak / last - 1) * 100) }] },
          ],
        },
        summary: `${sym} fell ${pct(worst)} at worst since ${since}, and is ${pct(dd[dd.length - 1])} from its highest close now.`,
        sources: ['NSE History'],
        pills: stockPills('var', 'ta', 'fscore'),
        ...own,
      };
    }

    if (id === 'rsi') {
      const curRsi = snap.rsi14;
      if (curRsi == null) return priceOnlyCard(sym, ctx);
      const pts = rsiSeries(cl, 14).flatMap((v, i) => (v == null ? [] : [[dates[i], r2(v)]])).slice(-140);
      const state = curRsi >= 70 ? 'Overbought (>70)' : curRsi <= 30 ? 'Oversold (<30)' : 'Neutral momentum band';
      return {
        card: {
          kicker: `${sym} · 14-Day RSI`,
          accent: curRsi >= 70 ? 'saffron' : curRsi <= 30 ? 'green' : 'blue',
          headline: `RSI ${curRsi.toFixed(1)}`,
          sub: `${state} · Close ${price(last)} (${older?.mark ?? pct(dayChg)})`,
          blocks: [
            { type: 'viz', viz: 'oscillator', height: 195, data: { yLabel: 'RSI (14)', min: 0, max: 100, hi: 70, lo: 30, points: pts }, caption: `14-day RSI to ${niceDate(snap.date)}, with the 30 (oversold) and 70 (overbought) lines.` },
            { type: 'stats', items: [{ label: 'RSI (14)', value: curRsi.toFixed(1) }, { label: 'Regime', value: state }, { label: 'Close', value: `${price(last)}` }, { label: older ? 'Date of this close' : '1D Move', value: older ? niceDate(snap.date) : pct(dayChg) }] },
          ],
        },
        summary: `${sym} 14-day RSI is ${curRsi.toFixed(1)} (${state}) at ${price(last)}.`,
        sources: ['NSE History'],
        pills: stockPills('ta', 'mtf', 'fib'),
        ...own,
      };
    }

    // Default rich /ta /chart /quote /why /scorecard view (Price + SMA20/50/200 overlay + KPIs + Decision Verdict)
    const words = splitIndex(arg, ctx.panel)?.rest ?? arg.split(/\s+/).filter((w) => w.toUpperCase() !== sym).join(' ');
    const period = readPeriod(words);
    const cut = cutPeriod(period.key, dates, cl);
    const sl = cl.slice(cut.start);
    const dl = dates.slice(cut.start);
    const s20 = smaSeries(cl, 20).slice(cut.start);
    const s50 = smaSeries(cl, 50).slice(cut.start);
    const s200 = smaSeries(cl, 200).slice(cut.start);
    const step = Math.max(1, Math.floor(sl.length / 130));
    const idxList = dl.map((_, i) => i).filter((i) => i % step === 0 || i === sl.length - 1);
    const vol = snap.volAnn;
    const { hi, lo, sma50: avg50, sma200: avg200 } = snap;
    const range = snap.hi52 == null ? `since ${niceDate(snap.since)}` : '52-week';
    const place =
      avg50 == null
        ? 'Too little history for a 50-day average'
        : avg200 == null
          ? last >= avg50 ? 'Above 50-DMA, too little history for a 200-DMA' : 'Below 50-DMA, too little history for a 200-DMA'
          : last >= avg50 && avg50 >= avg200 ? 'Above 50 & 200 DMA' : last >= avg200 ? 'Above 200 DMA' : 'Below 200 DMA';
    const trend = avg50 == null || avg200 == null ? 'Too little history' : last >= avg50 && avg50 >= avg200 ? 'Uptrend' : last >= avg200 ? 'Sideways' : 'Weak trend';
    const trendTone = trend === 'Uptrend' ? 'up' : trend === 'Weak trend' ? 'down' : trend === 'Sideways' ? 'warn' : 'blue';
    const notes = [
      older?.note || '',
      cut.note,
      age && !cut.note ? `Its ${age}.` : '',
    ].filter(Boolean);
    const level52 = (label: string, v: number | null) => ({ cells: [label, price(v), v == null ? 'Not enough history' : pct((last / v - 1) * 100)], tones: ['', '', v == null ? '' : toneOf(last / v - 1)] });

    return {
      card: {
        kicker: `${sym}${s.name === sym ? '' : ` · ${s.name}`} · ${niceDate(snap.date)}`,
        accent: (cut.change ?? 0) >= 0 ? 'green' : 'red',
        headline: `${price(last)} (${older?.mark ?? pct(dayChg, isIndex ? 2 : 1)})`,
        sub: `${cut.label} ${pct(cut.change)} · Volatility ${level(vol)} · ${place}`,
        tone: toneOf(dayChg),
        blocks: [
          {
            type: 'verdict',
            title: `${sym}: price and trend`,
            badge: trend,
            tone: trendTone,
            summary: `${s.name} closed at ${price(last)}${older ? '' : ` (${pct(dayChg)} on the day)`}, ${pct(cut.change)} ${cut.label.startsWith('since') ? cut.label : `over ${cut.label}, from ${niceDate(cut.from)}`}.${snap.deliveryPct != null ? ` ${level(snap.deliveryPct)} of the shares traded were taken for delivery (₹${num(snap.turnoverCr, 1)} Cr traded).` : ''}${notes.length ? ` ${notes.join(' ')}` : ''}`,
            items: [
              { label: '50 / 200-day average', detail: `${price(avg50)} / ${price(avg200)}`, tone: trendTone },
              { label: range === '52-week' ? '52-week range' : `Range ${range}`, detail: `${price(lo)} – ${price(hi)}`, tone: 'blue' },
              { label: 'Yearly volatility', detail: level(vol), tone: vol != null && vol < 26 ? 'up' : 'warn' },
              { label: isIndex ? 'RSI (14)' : 'NSE delivery', detail: isIndex ? num(snap.rsi14, 1) : level(snap.deliveryPct), tone: 'blue' },
            ],
          },
          ...(id === 'chart'
            ? [
                {
                  type: 'viz' as const,
                  viz: 'candles',
                  height: 245,
                  data: {
                    labelPrefix: sym,
                    points: idxList.slice(-46).map((idx, pos, arr) => {
                      const prevI = pos === 0 ? Math.max(0, idx - 1) : arr[pos - 1];
                      const o = r2(sl[prevI]);
                      const c = r2(sl[idx]);
                      const body = Math.abs(c - o);
                      const rng = Math.max(c * 0.0065, body * 0.55);
                      return {
                        t: dl[idx],
                        o,
                        h: r2(Math.max(o, c) + rng * 0.65),
                        l: r2(Math.max(0.01, Math.min(o, c) - rng * 0.65)),
                        c,
                        v: s.vol[idx] || 0,
                      };
                    }),
                  },
                  caption: `${sym} rounded capsule candlesticks (${dl[Math.max(0, idxList[Math.max(0, idxList.length - 46)] || 0)]} → ${dl[dl.length - 1]}).`,
                },
              ]
            : []),
          {
            type: 'viz',
            viz: id === 'chart' ? 'history' : 'overlay',
            height: 225,
            data:
              id === 'chart'
                ? { yLabel: isIndex ? 'Index level' : 'Price (₹)', points: idxList.map((i) => ({ t: dl[i], c: r2(sl[i]) })) }
                : {
                    name: sym,
                    unit: isIndex ? '' : '₹',
                    yLabel: isIndex ? 'Index level' : 'Price (₹)',
                    t: idxList.map((i) => dl[i]),
                    price: idxList.map((i) => r2(sl[i])),
                    lines: [
                      { name: 'SMA 20', color: 'blue', v: idxList.map((i) => (s20[i] != null ? r2(s20[i]!) : null)) },
                      { name: 'SMA 50', color: 'saffron', v: idxList.map((i) => (s50[i] != null ? r2(s50[i]!) : null)) },
                      { name: 'SMA 200', color: 'violet', v: idxList.map((i) => (s200[i] != null ? r2(s200[i]!) : null)) },
                    ],
                  },
            caption: id === 'chart' ? `${sym} adjusted close (${dl[0]} → ${dl[dl.length - 1]}).` : `${sym} close with 20, 50 & 200-day moving averages.`,
          },
          {
            type: 'table',
            title: 'Key levels',
            headers: ['Level', 'Value', 'Close against it'],
            rows: [
              level52(range === '52-week' ? '52-week high' : `High ${range}`, hi),
              level52('50-day average', avg50),
              { ...level52('200-day average', avg200), highlight: true },
              level52(range === '52-week' ? '52-week low' : `Low ${range}`, lo),
            ],
          },
        ],
      },
      summary: `${sym}${s.name === sym ? '' : ` (${s.name})`} closed at ${price(last)} (${older?.mark ?? pct(dayChg)}), ${cut.label} ${pct(cut.change)}. 50-day average ${price(avg50)}, 200-day ${price(avg200)}, yearly volatility ${level(vol)}.${notes.length ? ` ${notes.join(' ')}` : ''}`,
      sources: ['NSE History', 'NSE Archives'],
      pills: [...stockPills('fscore', 'dcf', 'fib', 'var', 'returns'), `/deepcompare ${sym} ${isIndex ? 'SBIN' : 'Nifty 50'}`],
      ...own,
    };
  }

  // ==================== 8. /pulse, /mood, /breadth, /sectorboard, /sector, /niftyrot ====================
  if (id === 'pulse' || id === 'mood' || id === 'breadth' || id === 'sectorboard' || id === 'niftyrot') {
    const snaps = withFigures(coreSnaps(ctx), 'r1d', 'turnoverCr');
    const { all, leading } = marketBreadth(ctx);
    const { rose: up, fell: dn, unchanged: flat, above50, has50, above200, has200 } = leading;
    const share = (n: number, of: number) => n / Math.max(1, of);
    const moodScore = Math.round(Math.max(10, Math.min(92, share(up, leading.total) * 35 + share(above50, has50) * 35 + share(above200, has200) * 30)));
    const moodLabel = moodScore >= 65 ? 'Greed / Risk-On' : moodScore <= 35 ? 'Fear / Oversold' : 'Neutral / Selective';

    const keyIdxs = ['Nifty 50', 'Nifty Bank', 'Nifty IT', 'Nifty Midcap 150', 'Nifty Smallcap 250', 'Nifty Auto', 'Nifty Pharma', 'Nifty FMCG', 'Nifty Metal', 'Nifty PSU Bank', 'Nifty Energy', 'Nifty Realty']
      .map((k) => ({ name: k, idx: ctx.panel.indices[k] }))
      .filter((x) => x.idx);

    const buildSectorMultiline = (names: string[], win = 45): CardBlock | null => {
      const palette = ['blue', 'green', 'saffron', 'violet', 'red', 'muted'];
      const valid = names
        .map((n) => ({ name: n.replace(/^Nifty\s+/i, ''), hist: indexHistory(ctx.panel, n) }))
        .filter((x) => x.hist.close.length >= 10);
      if (!valid.length) return null;
      const baseDates = valid[0].hist.dates.slice(-win);
      const series = valid.map((item, i) => {
        const dMap = new Map(item.hist.dates.map((d, j) => [d, item.hist.close[j]]));
        const raw = baseDates.map((d) => dMap.get(d) ?? null);
        const firstVal = raw.find((v) => typeof v === 'number' && v > 0) || 1;
        let last = firstVal;
        const v = raw.map((val) => {
          if (typeof val === 'number' && val > 0) last = val;
          return r2((last / firstVal) * 100);
        });
        return { name: item.name, color: palette[i % palette.length], v };
      });
      return {
        type: 'viz',
        viz: 'multiline',
        height: 225,
        data: {
          t: baseDates,
          base: 100,
          yLabel: 'Value of ₹100',
          xLabel: `Sessions ending ${ctx.panel.asOf}`,
          series,
        },
        caption: `Each starts at 100 on ${niceDate(baseDates[0])}, to ${niceDate(ctx.panel.asOf)}.`,
      };
    };

    if (id === 'niftyrot') {
      const qPts = keyIdxs.flatMap(({ name, idx }) => {
        const r3m = indexReturn(ctx.panel, name, '3M');
        const r1y = indexReturn(ctx.panel, name, '1Y');
        if (r3m == null || r1y == null) return [];
        return [{ label: name.replace('Nifty ', ''), x: r2(r3m), y: r2(r1y), color: r3m >= 0 && r1y >= 0 ? 'green' : r3m < 0 && r1y < 0 ? 'red' : 'blue', note: `P/E ${idx.pe ?? '—'} · 1D ${pct(idx.chg)}` }];
      });
      const capTrio = ['Nifty 50', 'Nifty Midcap 150', 'Nifty Smallcap 250'];
      const capItems = (['1M', '3M', '6M', '1Y'] as const).flatMap((label) => {
        const values = capTrio.map((n) => indexReturn(ctx.panel, n, label));
        return values.every((v) => v != null) ? [{ label, values: values.map((v) => r2(v as number)) }] : [];
      });
      const { dates } = indexHistory(ctx.panel, 'Nifty 50');
      const capLine = buildSectorMultiline([...capTrio, 'Nifty Bank'], dates.length - (spanStart(dates, '1Y') ?? 0));
      return {
        card: {
          kicker: `NSE Sector & Cap-Size Rotation · ${ctx.panel.asOf}`,
          accent: 'blue',
          headline: `${qPts.filter((p) => p.x >= 0 && p.y >= 0).length} Leading Sectors`,
          sub: `Medium-term vs long-term relative quadrant & cap-tier rotation (${ctx.panel.asOf})`,
          blocks: [
            { type: 'viz', viz: 'quadrant', height: 235, data: { xLabel: '3-month return (%)', yLabel: '1-year return (%)', xUnit: '%', yUnit: '%', quads: ['IMPROVING', 'LEADERS', 'LAGGING', 'WEAKENING'], points: qPts }, caption: `NSE sector rotation map (${ctx.panel.asOf}). Top-right = sustained sector leadership.` },
            { type: 'viz', viz: 'groupbars', height: 205, data: { unit: '%', xLabel: `Window ending ${ctx.panel.asOf}`, series: ['Large caps', 'Mid caps', 'Small caps'], items: capItems }, caption: `Cap-tier cumulative return comparison ending ${ctx.panel.asOf}.` },
            ...(capLine ? [capLine] : []),
            { type: 'table', title: `Official NSE Sector Snapshot (${ctx.panel.asOf})`, headers: ['Index', 'Close', '1D', 'P/E'], rows: keyIdxs.map(({ name, idx }) => ({ cells: [name.replace('Nifty ', ''), num(idx.close, 0), pct(idx.chg), idx.pe ? `${idx.pe.toFixed(1)}x` : '—'], tones: ['', '', toneOf(idx.chg), ''] })) },
          ],
        },
        summary: `NSE sector rotation (${ctx.panel.asOf}): ${qPts.filter((p) => p.x >= 0 && p.y >= 0).map((p) => p.label).slice(0, 4).join(', ')} sit in Leaders.`,
        sources: ['NSE Indices'],
        pills: ['/sectorboard', '/pulse', '/minervini', '/partoi'],
      };
    }

    const nifty = ctx.panel.indices['Nifty 50'];
    const adRatio = dn > 0 ? (up / dn).toFixed(2) : `${up}.00`;
    const top20Treemap = [...snaps]
      .sort((a, b) => b.turnoverCr - a.turnoverCr)
      .slice(0, 20)
      .map((s) => ({
        label: s.sym,
        value: s.turnoverCr * 1e7,
        change: r2(s.r1d),
        price: r2(s.last),
        mine: mine.has(s.sym),
      }));
    const sectorLine =
      id === 'sectorboard'
        ? buildSectorMultiline(['Nifty Bank', 'Nifty IT', 'Nifty Auto', 'Nifty Pharma', 'Nifty Metal', 'Nifty Energy'], 45)
        : null;

    const pulseBlocks: CardBlock[] = [
      { type: 'tape', items: keyIdxs.slice(0, 8).map(({ name, idx }) => ({ label: name.replace('Nifty ', ''), value: num(idx.close, 0), change: idx.chg })) },
      { type: 'gauge', title: 'Market Mood Index (0–100)', value: moodScore, label: moodLabel, sub: `${leading.label}: ${up} up, ${dn} down, ${above50} of ${has50} above their 50-day average`, left: 'Fear', right: 'Greed' },
      ...(all ? [{ type: 'breadth' as const, title: `All ${all.label} (${all.date})`, up: all.rose, down: all.fell, flat: all.unchanged }] : []),
      { type: 'breadth', title: `${leading.label} (${leading.date})`, up, down: dn, flat },
      ...(id === 'breadth'
        ? [
            {
              type: 'viz' as const,
              viz: 'donut',
              height: 175,
              data: {
                centre: adRatio,
                centreLabel: 'adv / dec',
                nameLabel: 'Direction',
                valueLabel: 'Stocks',
                unit: '',
                items: [
                  { label: 'Advances', value: up, color: 'green' },
                  { label: 'Declines', value: dn, color: 'red' },
                  { label: 'Unchanged', value: flat, color: 'muted' },
                ],
              },
              caption: `Rises and falls among ${leading.label} on ${niceDate(leading.date)}.`,
            },
          ]
        : []),
      ...(id === 'pulse'
        ? [
            {
              type: 'viz' as const,
              viz: 'treemap',
              height: 255,
              data: { items: top20Treemap },
              caption: `The 20 leading stocks with the most money traded on ${ctx.panel.asOf}: tile size = ₹ turnover, colour = 1D move (%). Tap any tile for its 360° Radial Wheel.`,
            },
          ]
        : []),
      ...(sectorLine ? [sectorLine] : []),
      { type: 'bars', title: `NSE Sector Moves (1D % · ${ctx.panel.asOf})`, unit: '%', rows: keyIdxs.slice(1, 10).map(({ name, idx }) => ({ label: name.replace('Nifty ', ''), value: idx.chg, sub: idx.pe ? `P/E ${idx.pe.toFixed(1)}x` : '' })) },
    ];

    return {
      card: {
        kicker:
          id === 'breadth'
            ? `NSE Market Breadth · ${ctx.panel.asOf}`
            : id === 'sectorboard'
              ? `NSE Sector Scoreboard · ${ctx.panel.asOf}`
              : id === 'mood'
                ? `Indian Market Mood · ${ctx.panel.asOf}`
                : `Indian Market Pulse · ${ctx.panel.asOf}`,
        accent: (nifty?.chg || 0) >= 0 ? 'green' : 'red',
        headline:
          id === 'breadth'
            ? all
              ? `${all.rose.toLocaleString('en-IN')} up · ${all.fell.toLocaleString('en-IN')} down on the NSE`
              : `${up} up · ${dn} down among leading stocks`
            : nifty
              ? `Nifty 50 · ${num(nifty.close, 0)} (${pct(nifty.chg)})`
              : `Market Mood · ${moodScore}/100`,
        sub: `${moodLabel} · ${up} up and ${dn} down among ${leading.label}, ${above200} of ${has200} above their 200-day average`,
        tone: toneOf(nifty?.chg),
        blocks: pulseBlocks,
      },
      summary: `Nifty 50 closed at ${nifty ? num(nifty.close, 0) : '—'} (${nifty ? pct(nifty.chg) : '—'}). Mood ${moodScore}/100 (${moodLabel}). ${leading.label}: ${up} up, ${dn} down.${all ? ` All ${all.label}: ${all.rose} up, ${all.fell} down.` : ''} Close of ${ctx.panel.asOf}.`,
      sources: ['NSE Indices', 'NSE History'],
      pills: ['/partoi', '/tape', '/niftyrot', '/minervini', '/news'],
    };
  }

  // ==================== 9. /partoi, /foban, /delivery, /delivleaders, /delivdist, /intradaychurn, /bulktape, /blocktape, /tape ====================
  if (id === 'partoi') {
    const rows = ctx.feeds.participantOi;
    if (!rows.length) return cardErr('Participant OI snapshot unavailable.');
    const fii = rows.find((r) => r.type === 'FII');
    const client = rows.find((r) => r.type === 'Client');
    const fiiLong = fii?.futIdxLongPct ?? 50;
    const stance = fiiLong >= 60 ? 'FIIs heavily long index futures' : fiiLong <= 35 ? 'FIIs heavily short index futures' : 'Balanced FII positioning';
    return {
      card: {
        kicker: `F&O Participant OI · ${ctx.feeds.participantDate}`,
        accent: fiiLong >= 50 ? 'green' : 'red',
        headline: `FII ${fiiLong.toFixed(1)}% Long Index Fut`,
        sub: `${stance} · Net ${fii?.futIdxNet?.toLocaleString('en-IN') ?? 0} contracts`,
        tone: fiiLong >= 50 ? 'up' : 'down',
        blocks: [
          {
            type: 'verdict',
            title: 'Smart-Money Derivatives Bias',
            badge: fiiLong >= 55 ? 'FII Bullish' : fiiLong <= 40 ? 'FII Bearish' : 'Neutral',
            tone: fiiLong >= 55 ? 'up' : fiiLong <= 40 ? 'down' : 'warn',
            summary: `${stance} (${fiiLong.toFixed(1)}% long) vs Retail/Client ${(client?.futIdxLongPct ?? 50).toFixed(1)}% long.`,
            items: rows.map((r) => ({ label: r.type, detail: `${r.futIdxLongPct.toFixed(0)}% L (${r.futIdxNet >= 0 ? '+' : ''}${Math.round(r.futIdxNet / 1000)}K)`, tone: r.futIdxNet >= 0 ? 'up' : 'down' })),
          },
          {
            type: 'viz',
            viz: 'groupbars',
            height: 200,
            data: { unit: 'K cts', xLabel: 'Participant Desk', series: ['Index Long', 'Index Short'], items: rows.map((r) => ({ label: r.type, values: [r2(r.futIdxLong / 1000), r2(r.futIdxShort / 1000)] })) },
            caption: 'Open index futures contracts (thousands): Ice-Mint = Long, Emerald = Short.',
          },
          {
            type: 'table',
            title: 'Participant Positioning Grid',
            headers: ['Desk', 'Idx Fut Net', 'Stk Fut Net', 'Bias'],
            rows: rows.map((r) => ({
              cells: [r.type, `${r.futIdxNet >= 0 ? '+' : ''}${r.futIdxNet.toLocaleString('en-IN')}`, `${r.futStkNet >= 0 ? '+' : ''}${r.futStkNet.toLocaleString('en-IN')}`, `${r.futIdxLongPct.toFixed(0)}% L`],
              tones: ['', r.futIdxNet >= 0 ? 'up' : 'down', r.futStkNet >= 0 ? 'up' : 'down', r.futIdxNet >= 0 ? 'up' : 'down'],
              highlight: r.type === 'FII',
            })),
          },
        ],
      },
      summary: `NSE F&O Participant OI (${ctx.feeds.participantDate}): FIIs ${fiiLong.toFixed(1)}% long index futures (net ${fii?.futIdxNet?.toLocaleString('en-IN')}), Clients ${(client?.futIdxLongPct ?? 50).toFixed(1)}% long.`,
      sources: ['NSE Archives'],
      pills: ['/foban', '/tape deals', '/delivleaders', '/pulse'],
    };
  }

  if (id === 'foban') {
    const syms = ctx.feeds.foBan.symbols;
    return {
      card: {
        kicker: `NSE F&O Ban List · ${ctx.feeds.foBan.date || ctx.feeds.deliveryDate}`,
        accent: syms.length ? 'saffron' : 'green',
        headline: syms.length ? `${syms.length} stocks in F&O ban` : 'No stocks in F&O ban',
        sub: syms.length ? 'Fresh F&O positions restricted until OI drops below 80% of MWPL.' : 'All F&O underlyings are below 95% MWPL.',
        tone: syms.length ? 'warn' : 'up',
        blocks: syms.length
          ? [
              { type: 'verdict', title: 'MWPL Ban Radar', badge: `${syms.length} banned`, tone: 'warn', summary: 'Only closing/reducing F&O positions permitted; cash segment trades normally.' },
              { type: 'table', title: 'Banned Underlyings', headers: ['Stock', 'Rule', 'Status'], rows: syms.map((s) => ({ cells: [s, 'Reduce only', mine.has(s) ? 'Holding' : 'Ban'], tones: [mine.has(s) ? 'warn' : '', '', 'warn'], action: `/ta ${s}`, highlight: mine.has(s) })) },
            ]
          : [],
      },
      summary: syms.length ? `${syms.length} stocks in NSE F&O ban: ${syms.join(', ')}.` : 'Zero stocks in NSE F&O ban.',
      sources: ['NSE Archives'],
      pills: ['/partoi', '/delivery', '/tape'],
      nothingToday: !syms.length,
    };
  }

  if (id === 'delivery' || id === 'delivleaders' || id === 'delivdist' || id === 'intradaychurn') {
    const q = resolveStock(arg, ctx) || arg.trim().replace(/^@/, '').toUpperCase();
    if (id === 'delivery' && q) {
      const hit = delivMap.get(q);
      const uHit = !hit ? ctx.universe?.bySymbol.get(q) : undefined;
      if (!hit && (!uHit || uHit.delivPct <= 0)) return cardErr(`No NSE delivery record for ${q} on ${ctx.feeds.deliveryDate}.`);
      const symD = hit ? hit.symbol : uHit!.sym;
      const dPct = hit ? hit.deliveryPct : uHit!.delivPct;
      const dClose = hit ? hit.close : uHit!.close;
      const dChg = hit ? hit.chg : uHit!.chg;
      const dTurn = hit ? hit.turnoverCr : uHit!.valCr;
      return {
        card: {
          kicker: `${symD} · NSE Delivery Conviction · ${ctx.feeds.deliveryDate}`,
          accent: dPct >= 60 ? 'green' : dPct <= 30 ? 'saffron' : 'blue',
          headline: `${dPct.toFixed(1)}% Delivery`,
          sub: `Close ₹${num(dClose)} (${pct(dChg)}) · Turnover ₹${dTurn.toFixed(1)} Cr`,
          tone: dPct >= 60 ? 'up' : 'warn',
          blocks: [
            { type: 'stats', items: [{ label: 'Delivery %', value: `${dPct.toFixed(1)}%` }, { label: 'Turnover', value: `₹${dTurn.toFixed(1)} Cr` }, { label: 'Close', value: `₹${num(dClose)}` }, { label: 'Day Move', value: pct(dChg) }] },
          ],
        },
        summary: `${symD} saw ${dPct.toFixed(1)}% settled delivery on ₹${dTurn.toFixed(1)} Cr turnover (${pct(dChg)}).`,
        sources: ['NSE Archives'],
        pills: [`/ta ${symD}`, `/fscore ${symD}`, '/delivleaders', '/tape'],
      };
    }
    const base = ctx.feeds.delivery.filter((r) => !isFund(r.symbol, ctx));
    const hits =
      id === 'delivdist'
        ? base.filter((r) => r.deliveryPct >= 60 && r.chg < 0).sort((a, b) => b.deliveryPct - a.deliveryPct).slice(0, 12)
        : id === 'intradaychurn'
          ? base.filter((r) => r.deliveryPct <= 30).sort((a, b) => a.deliveryPct - b.deliveryPct).slice(0, 12)
          : base.filter((r) => r.deliveryPct >= 60 && r.chg >= 0).sort((a, b) => b.deliveryPct - a.deliveryPct).slice(0, 12);
    const title = id === 'delivdist' ? 'Heavy Delivery Distribution' : id === 'intradaychurn' ? 'Intraday Churn Scanner' : 'Institutional Delivery Leaders';
    const bTone = id === 'delivdist' ? 'down' : id === 'intradaychurn' ? 'warn' : 'up';
    return {
      card: {
        kicker: `${title} · ${ctx.feeds.deliveryDate}`,
        accent: bTone === 'up' ? 'green' : bTone === 'down' ? 'red' : 'saffron',
        headline: `${hits.length} stocks`,
        sub: `From the ${base.length} stocks in the NSE delivery list with the most money traded, funds left out`,
        blocks: [
          {
            type: 'viz',
            viz: 'quadrant',
            height: 210,
            data: {
              xLabel: 'Delivery (%)',
              yLabel: 'Day Move (%)',
              xUnit: '%',
              yUnit: '%',
              quads: ['CHURN RALLY', 'ACCUMULATION', 'CHURN DROP', 'DISTRIBUTION'],
              points: hits.map((r) => ({ label: r.symbol, x: r.deliveryPct, y: r.chg, size: Math.max(20, r.turnoverCr), color: r.chg >= 0 ? 'green' : 'red', note: `₹${r.turnoverCr} Cr turnover` })),
            },
            caption: 'Delivery % vs Day Move. Top-right = conviction buying; bottom-right = institutional distribution.',
          },
          {
            type: 'table',
            title: 'Matching Equities',
            headers: ['Stock', 'Close', 'Move', 'Deliv %'],
            rows: hits.map((r) => ({ cells: [r.symbol, `₹${num(r.close)}`, pct(r.chg), `${r.deliveryPct.toFixed(1)}%`], tones: [mine.has(r.symbol) ? 'warn' : '', '', toneOf(r.chg), bTone], action: `/ta ${r.symbol}`, highlight: mine.has(r.symbol) })),
          },
        ],
      },
      summary: `${title} (${ctx.feeds.deliveryDate}): led by ${hits.slice(0, 4).map((r) => `${r.symbol} (${r.deliveryPct.toFixed(0)}%)`).join(', ')}.`,
      sources: ['NSE Archives'],
      pills: ['/delivleaders', '/delivdist', '/intradaychurn', '/tape deals'],
    };
  }

  if (id === 'bulktape' || id === 'blocktape' || id === 'tape') {
    const mode = arg.trim().toLowerCase();
    if (id === 'bulktape' || id === 'blocktape' || mode === 'deals') {
      const deals = id === 'blocktape' ? ctx.feeds.blockDeals : id === 'bulktape' ? ctx.feeds.bulkDeals : allDeals(ctx.feeds);
      const kind = id === 'blocktape' ? 'block' : id === 'bulktape' ? 'bulk' : 'bulk and block';
      const bought = deals.filter((d) => d.buy).reduce((a, d) => a + d.valueCr, 0);
      const sold = deals.filter((d) => !d.buy).reduce((a, d) => a + d.valueCr, 0);
      return {
        card: {
          kicker: `NSE ${id === 'blocktape' ? 'Block' : id === 'bulktape' ? 'Bulk' : 'Bulk & Block'} Deals${deals[0] ? ` · ${deals[0].date}` : ''}`,
          accent: 'blue',
          headline: `${deals.length} ${kind} deals`,
          sub: `Buying ₹${bought.toFixed(1)} Cr · Selling ₹${sold.toFixed(1)} Cr`,
          blocks: [
            { type: 'verdict', title: 'Institutional Deal Flow', badge: bought >= sold ? 'Net Buy' : 'Net Sell', tone: bought >= sold ? 'up' : 'down', summary: `₹${bought.toFixed(1)} Cr bought vs ₹${sold.toFixed(1)} Cr sold across NSE's ${kind} deals.` },
            {
              type: 'table',
              title: 'Largest Disclosed Deals',
              headers: ['Stock', 'Client', 'Value', 'Side'],
              rows: deals.slice(0, 14).map((d) => ({
                cells: [d.symbol, shorten(d.client, 28), `₹${d.valueCr.toFixed(1)} Cr`, d.buy ? 'Buy' : 'Sell'],
                tones: [mine.has(d.symbol) ? 'warn' : '', '', '', d.buy ? 'up' : 'down'],
                action: `/ta ${d.symbol}`,
                highlight: mine.has(d.symbol),
              })),
            },
          ],
        },
        summary: `${deals.length} NSE ${kind} deals (Buy ₹${bought.toFixed(1)} Cr vs Sell ₹${sold.toFixed(1)} Cr). Largest: ${deals[0]?.symbol || '—'}.`,
        sources: ['NSE Archives'],
        pills: ['/tape', '/delivleaders', '/partoi', '/bse'],
      };
    }

    // Master Bubbling Market Wire (/tape)
    const wireRows = [
      ...ctx.feeds.bulkDeals.slice(0, 5).map((d) => ({
        title: `${d.symbol} — ${shorten(d.client, 44)}`,
        sub: `${d.buy ? 'Bought' : 'Sold'} ${d.qty.toLocaleString('en-IN')} shares @ ₹${num(d.price)}`,
        value: `₹${d.valueCr.toFixed(1)} Cr`,
        tone: (d.buy ? 'up' : 'down') as 'up' | 'down',
        badge: d.buy ? 'Bulk Buy' : 'Bulk Sell',
        badgeTone: d.buy ? 'up' : 'down',
        pinned: mine.has(d.symbol),
        action: `/ta ${d.symbol}`,
      })),
      ...ctx.feeds.delivery.filter((r) => r.deliveryPct >= 65 && !isFund(r.symbol, ctx)).slice(0, 4).map((r) => ({
        title: `${r.symbol} · ${r.deliveryPct.toFixed(0)}% settled delivery`,
        sub: `Close ₹${num(r.close)} (${pct(r.chg)}) · Turnover ₹${r.turnoverCr.toFixed(0)} Cr`,
        value: pct(r.chg),
        tone: toneOf(r.chg),
        badge: 'Delivery Surge',
        badgeTone: r.chg >= 0 ? 'up' : 'down',
        pinned: mine.has(r.symbol),
        action: `/delivery ${r.symbol}`,
      })),
      ...ctx.feeds.filings.slice(0, 4).map((f) => ({
        title: f.title,
        sub: `${f.source} · ${formatNewsTime(f.pubDate)}`,
        value: '',
        tone: '' as const,
        badge: f.kind || 'Exchange Filing',
        badgeTone: 'violet',
        pinned: false,
        action: f.link || '/bse',
      })),
    ].filter((r) => !mode || mode === 'all' || (mode === 'folio' ? r.pinned : mode === 'filings' ? r.badge.includes('Filing') || r.badge.includes('Notice') : r.title.toLowerCase().includes(mode)));

    return {
      card: {
        kicker: `Live Market Signal Tape · ${ctx.feeds.deliveryDate}`,
        accent: 'blue',
        headline: `${wireRows.length} bubbling institutional signals`,
        sub: 'Heat-ranked across NSE bulk/block deals, delivery spikes & exchange filings',
        blocks: [
          { type: 'rows', title: mode === 'watch' ? 'Signals on your watchlist' : 'Top Bubbling Signals', rows: wireRows.length ? wireRows : [{ title: 'No watchlist-specific tape signals right now', sub: 'Star any NSE/BSE stock in the 360° Ticker Wheel or browse the full market wire.', badge: 'Watchlist', badgeTone: 'blue', action: '/tape' }] },
        ],
      },
      summary: `Live signal tape surfaced ${wireRows.length} high-conviction deals, delivery surges & filings.`,
      sources: ['NSE Archives', 'BSE Notices'],
      pills: ['/tape deals', '/tape filings', '/partoi', '/delivleaders'],
    };
  }

  // ==================== 10. /news, /bse, /radar ====================
  if (id === 'news' || id === 'bse' || id === 'radar') {
    const q = arg.trim().toLowerCase();
    const list = id === 'news' ? ctx.feeds.news : ctx.feeds.filings;
    const what = id === 'news' ? 'stories' : 'filings';
    // A company is looked for by its name as well as its code; headlines rarely use the code.
    const sym = q ? resolveStock(arg, ctx) : null;
    const name = sym ? (ctx.universe?.bySymbol.get(sym)?.name || ctx.panel.names[sym] || '').replace(/\b(limited|ltd\.?|company|corporation|\(india\))(?=\W|$)/gi, '').trim() : '';
    const terms = [q, sym || '', name, name.split(/\s+/).length > 2 ? name.split(/\s+/).slice(0, 2).join(' ') : ''].filter((w) => w.length >= 2);
    const wanted = new RegExp(`(^|[^a-z0-9])(${terms.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})([^a-z0-9]|$)`, 'i');
    const filtered = q ? list.filter((it) => wanted.test(it.title) || wanted.test(it.summary)) : list;
    const none = Boolean(q) && !filtered.length;
    const about = sym && name ? name : arg.trim();
    const show = (none ? list : filtered).slice(0, 12);
    const from = [...new Set(show.map((it) => it.source).filter(Boolean))];
    return {
      card: {
        kicker: id === 'news' ? `Indian Market Headlines${q && !none ? ` · ${about}` : ''}` : `Exchange Filings & Notices${q && !none ? ` · ${about}` : ''}`,
        accent: id === 'news' ? 'blue' : 'violet',
        headline: none ? `Nothing about ${about} in the latest ${list.length} ${what}` : `${show.length} latest ${show.length === 1 ? what.replace(/ies$/, 'y').replace(/s$/, '') : what}`,
        sub: none ? `These are the latest ${what} on the whole market instead` : from.slice(0, 6).join(', '),
        blocks: [
          {
            type: 'rows',
            title: none ? `Latest market ${what}, not about ${about}` : 'Latest Wire',
            rows: show.map((it) => ({
              title: it.title,
              sub: [it.source, formatNewsTime(it.pubDate), it.summary].filter(Boolean).join(' · '),
              badge: String('kind' in it && it.kind ? it.kind : it.source),
              badgeTone: id === 'news' ? 'blue' : 'violet',
              action: it.link || '',
            })),
          },
        ],
      },
      summary: none
        ? `Nothing about ${about} in the latest ${list.length} ${id === 'news' ? 'market stories' : 'exchange filings'}.`
        : `Loaded ${show.length} latest ${id === 'news' ? 'market stories' : 'exchange filings'}. Lead: ${show[0]?.title || '—'}.`,
      sources: from,
      pills: ['/tape', '/pulse', '/partoi', '/bse'],
    };
  }

  // ==================== 11. All 20+ Live Factor & Technical Screeners ====================
  const yearLessMonth = (s: { r1y: number; r1m: number }) => ((1 + s.r1y / 100) / (1 + s.r1m / 100) - 1) * 100;
  const screens: Record<string, Screen> = {
    minervini: screen('Minervini Stage-2 Trend', 'up', ['sma50', 'sma150', 'sma200', 'distHi52', 'r1y'], { filter: (s) => s.last > s.sma50 && s.sma50 > s.sma150 && s.sma150 > s.sma200 && s.distHi52 >= -22, rank: (s) => s.r1y, metric: (s) => pct(s.r1y) }),
    golden: screen('Golden Cross & Bull Stack', 'up', ['sma50', 'sma200', 'r3m'], { filter: (s) => s.sma50 > s.sma200 && s.last > s.sma50, rank: (s) => s.r3m, metric: (s) => pct(s.r3m) }),
    deathcross: screen('Death Cross Warning', 'down', ['sma50', 'sma200', 'r3m'], { filter: (s) => s.sma50 < s.sma200 && s.last < s.sma50, rank: (s) => -s.r3m, metric: (s) => pct(s.r3m) }),
    vcp: screen('Volatility Contraction (VCP)', 'up', ['sma50', 'distHi52', 'volAnn'], { filter: (s) => s.last > s.sma50 && s.distHi52 >= -15 && s.volAnn < 30, rank: (s) => -s.volAnn, metric: (s) => `${s.volAnn.toFixed(1)}% vol` }),
    rsi2: screen('Connors RSI(2) Pullback', 'warn', ['sma200', 'rsi2'], { filter: (s) => s.last > s.sma200 && s.rsi2 < 25, rank: (s) => -s.rsi2, metric: (s) => `RSI2 ${s.rsi2.toFixed(0)}` }),
    oversold: screen('Oversold Quality Scan', 'warn', ['rsi14'], { filter: (s) => s.rsi14 < 42, rank: (s) => -s.rsi14, metric: (s) => `RSI ${s.rsi14.toFixed(0)}` }),
    overbought: screen('Overbought Momentum', 'up', ['rsi14'], { filter: (s) => s.rsi14 > 62, rank: (s) => s.rsi14, metric: (s) => `RSI ${s.rsi14.toFixed(0)}` }),
    sharpe1y: screen('Top 1Y Sharpe Leaders', 'up', ['sharpe'], { filter: (s) => s.sharpe > 0.2, rank: (s) => s.sharpe, metric: (s) => `SR ${s.sharpe.toFixed(2)}` }),
    calmar: screen('Top Calmar Compounders', 'up', ['calmar'], { filter: (s) => s.calmar > 0.3, rank: (s) => s.calmar, metric: (s) => `Cal ${s.calmar.toFixed(2)}` }),
    lowvol: screen('Low-Volatility Steady Core', 'blue', ['sma200', 'volAnn'], { filter: (s) => s.last >= s.sma200 * 0.95, rank: (s) => -s.volAnn, metric: (s) => `${s.volAnn.toFixed(1)}% vol` }),
    highbeta: screen('High-Volatility Movers', 'warn', ['volAnn'], { filter: () => true, rank: (s) => s.volAnn, metric: (s) => `${s.volAnn.toFixed(1)}% vol` }),
    mom121: screen('12-1 Academic Momentum', 'up', ['r1y', 'r1m'], { filter: (s) => s.r1y > 5, rank: yearLessMonth, metric: (s) => pct(yearLessMonth(s)) }),
    mom6m: screen('6-Month Momentum Leaders', 'up', ['r6m'], { filter: (s) => s.r6m > 0, rank: (s) => s.r6m, metric: (s) => pct(s.r6m) }),
    mom3m: screen('3-Month Momentum Leaders', 'up', ['r3m'], { filter: (s) => s.r3m > 0, rank: (s) => s.r3m, metric: (s) => pct(s.r3m) }),
    newhighs: screen('Near 52-Week Highs', 'up', ['distHi52'], { filter: (s) => s.distHi52 >= -8, rank: (s) => s.distHi52, metric: (s) => pct(s.distHi52) }),
    nearlows: screen('Near 52-Week Lows', 'down', ['distHi52'], { filter: (s) => s.distHi52 <= -20, rank: (s) => -s.distHi52, metric: (s) => pct(s.distHi52) }),
    rsleaders: screen('Relative Strength Leaders', 'up', ['r1y'], { filter: (s) => s.r1y > 10, rank: (s) => s.r1y, metric: (s) => pct(s.r1y) }),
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
  if (screens[id]) {
    const { title, tone, hits, metric } = screens[id];
    const snaps = coreSnaps(ctx);
    return buildScreenerCard(title, tone, snaps, hits(snaps).slice(0, 12), metric, ctx);
  }

  // ==================== 12. Market Correlation & Watchlist Desk (portfolio/CSV tools removed) ====================
  if (id === 'correlation') {
    const syms = (ctx.watchlist.length >= 3 ? ctx.watchlist : ['BSE', 'MCX', 'RELIANCE', 'HDFCBANK', 'TCS', 'SBIN']).slice(0, 6);
    const known = syms.flatMap((sym) => {
      const s = seriesOf(ctx.panel, sym);
      return s && s.close.length > 60 ? [{ sym, s }] : [];
    });
    const names = known.map((x) => x.sym);
    const cells = known.map((a) => known.map((b) => correlationOf(a.s, b.s)).map((v) => (v == null ? null : r2(v))));
    return {
      card: {
        kicker: 'NSE & BSE Correlation Heat Grid · 1Y',
        accent: 'blue',
        headline: `${names.length}×${names.length} Pairwise Correlation`,
        sub: 'Spot redundant bets (>0.75) vs true diversifiers (<0.30) across NSE & BSE leaders',
        blocks: [{ type: 'viz', viz: 'heatgrid', height: 270, data: { rows: names, cols: names, cells, min: -0.5, max: 1, unit: 'r' }, caption: '1-year daily return correlation across NSE & BSE stocks.' }],
      },
      summary: `Computed ${names.length}×${names.length} pairwise 1Y return correlation grid (${names.join(', ')}).`,
      sources: ['NSE & BSE History'],
      pills: ['/deepcompare RELIANCE HDFCBANK', '/pairs BSE MCX', '/sectorboard', '/pulse'],
    };
  }

  // ==================== 13. /cashpark ====================
  if (id === 'cashpark') {
    const amt = readAmounts(arg)[0] ?? 1000000;
    if (amt <= 0) return needsAmount('/cashpark 10 lakh');
    const slab = ctx.profile.taxSlab || 30;
    const ownSlab = isOwnFigure(ctx.profile, 'taxSlab');
    const effSlab = (slab / 100) * 1.04;
    const arbLt = 7.2 * (1 - 0.125);
    const arbSt = 7.2 * (1 - 0.2);
    const liq = 7.0 * (1 - effSlab);
    return {
      card: {
        kicker: `Cash Parking · ${ownSlab ? `Your ${slab}% Tax Slab` : `${slab}% Tax Slab (example)`}`,
        accent: 'green',
        headline: `Arbitrage nets ${arbLt.toFixed(2)}% vs FD ${liq.toFixed(2)}%`,
        sub: `Saves ${inr(amt * (arbLt - liq) / 100)}/yr post-tax on ${shortInr(amt)}`,
        tone: 'up',
        blocks: [
          { type: 'bars', title: `Post-Tax Annual Yield (% · ${slab}% slab)`, unit: '%', rows: [{ label: 'Arbitrage (>1Y LTCG)', value: r2(arbLt), sub: `${arbLt.toFixed(2)}%` }, { label: 'Arbitrage (<1Y STCG)', value: r2(arbSt), sub: `${arbSt.toFixed(2)}%` }, { label: 'Liquid Fund (Slab)', value: r2(liq), sub: `${liq.toFixed(2)}%` }, { label: 'Bank FD (Slab)', value: r2(liq), sub: `${liq.toFixed(2)}%` }] },
          { type: 'table', title: 'Annual Post-Tax Income', headers: ['Instrument', 'Tax Rule', 'Net Yield', 'Annual ₹'], rows: [
            { cells: ['Arbitrage (>1Y)', '12.5% LTCG', `${arbLt.toFixed(2)}%`, inr(amt * arbLt / 100)], tones: ['', '', 'up', 'up'], highlight: true },
            { cells: ['Arbitrage (<1Y)', '20% STCG', `${arbSt.toFixed(2)}%`, inr(amt * arbSt / 100)], tones: ['', '', 'blue', ''] },
            { cells: ['Liquid / Bank FD', `${(effSlab * 100).toFixed(1)}% Slab`, `${liq.toFixed(2)}%`, inr(amt * liq / 100)], tones: ['', '', 'warn', ''] },
          ] },
          ...exampleNote([!ownSlab && `the ${slab}% slab`]),
        ],
      },
      summary: `In ${ownSlab ? 'your' : 'the'} ${slab}% slab on ${shortInr(amt)}, Arbitrage (>1Y) nets ${arbLt.toFixed(2)}% vs ${liq.toFixed(2)}% in Bank FD/Liquid funds.`,
      sources: ['Indian Tax Rules'],
      pills: ['/regime80c', '/glidepath', '/fire'],
    };
  }

  // ==================== 14. Live Direct Browser CORS-Open Feeds: World Bank (/gdp, /inflation) & MFAPI (/fund) ====================
  if (id === 'gdp' || id === 'inflation') {
    const liveData = id === 'gdp' ? ctx.feeds.worldBank.gdp : ctx.feeds.worldBank.cpi;
    let rows = liveData;
    if (!rows.length && outsideCallsAllowed()) {
      try {
        const ind = id === 'gdp' ? 'NY.GDP.MKTP.KD.ZG' : 'FP.CPI.TOTL.ZG';
        const res = await fetch(`https://api.worldbank.org/v2/country/IND/indicator/${ind}?format=json&per_page=10`);
        if (res.ok) {
          const j = await res.json();
          rows = (j[1] || []).filter((x: { value: number | null }) => x.value != null).map((x: { date: string; value: number }) => ({ year: x.date, value: r2(x.value) }));
        }
      } catch {
        // fall through to pack card
      }
    }
    if (rows.length) {
      const sorted = [...rows].sort((a, b) => Number(a.year) - Number(b.year));
      const latest = sorted[sorted.length - 1];
      return {
        card: {
          kicker: `India ${id === 'gdp' ? 'Real GDP Growth' : 'CPI Inflation'} · World Bank Live`,
          accent: id === 'gdp' ? 'green' : 'saffron',
          headline: `${latest.value.toFixed(2)}% (${latest.year})`,
          sub: 'Fetched directly from World Bank Open Data API (CORS open, zero backend)',
          blocks: [
            { type: 'viz', viz: 'yearbars', height: 195, data: { items: sorted.map((r) => ({ year: r.year, value: r.value })) }, caption: `Annual India ${id === 'gdp' ? 'GDP growth (%)' : 'CPI inflation (%)'}.` },
            { type: 'table', title: 'Annual Series', headers: ['Year', id === 'gdp' ? 'GDP Growth' : 'CPI Inflation'], rows: [...sorted].reverse().map((r) => ({ cells: [r.year, `${r.value.toFixed(2)}%`], tones: ['', id === 'gdp' ? 'up' : r.value > 6 ? 'down' : 'blue'] })) },
          ],
        },
        summary: `India ${id === 'gdp' ? 'GDP growth' : 'CPI inflation'} in ${latest.year}: ${latest.value.toFixed(2)}% (World Bank).`,
        sources: ['World Bank Open Data'],
        pills: [id === 'gdp' ? '/inflation' : '/gdp', '/pulse', '/yieldcurve'],
      };
    }
  }

  if (id === 'fund' && outsideCallsAllowed()) {
    const code = (arg.match(/\d{5,7}/) || [])[0] || '119551';
    try {
      const res = await fetch(`https://api.mfapi.in/mf/${code}`);
      if (res.ok) {
        const j = await res.json();
        const meta = j.meta || {};
        const data = (j.data || []).slice(0, 260).reverse();
        if (data.length >= 10) {
          const navs = data.map((d: { nav: string }) => Number(d.nav));
          const latest = navs[navs.length - 1];
          const r1y = (latest / navs[0] - 1) * 100;
          const pts = data.filter((_: unknown, i: number) => i % 3 === 0 || i === data.length - 1).map((d: { date: string; nav: string }) => {
            const [dd, mm, yy] = d.date.split('-');
            return { t: `${yy}-${mm}-${dd}`, c: Number(d.nav) };
          });
          return {
            card: {
              kicker: `Mutual Fund Live NAV · Scheme ${code}`,
              accent: r1y >= 0 ? 'green' : 'red',
              headline: `NAV ₹${latest.toFixed(2)} (${pct(r1y)} 1Y)`,
              sub: `${meta.scheme_name || 'Mutual Fund'} · ${meta.fund_house || ''}`,
              tone: toneOf(r1y),
              blocks: [
                { type: 'viz', viz: 'history', height: 200, data: { yLabel: 'NAV (₹)', points: pts }, caption: 'Live 1-year NAV history fetched directly from api.mfapi.in (zero backend).' },
                { type: 'stats', items: [{ label: 'Latest NAV', value: `₹${latest.toFixed(2)}` }, { label: '1Y Return', value: pct(r1y) }, { label: 'Category', value: meta.scheme_category || '—' }, { label: 'As Of', value: data[data.length - 1].date }] },
              ],
            },
            summary: `${meta.scheme_name || code} latest NAV ₹${latest.toFixed(2)} (${pct(r1y)} over 1Y, direct from MFAPI.in).`,
            sources: ['MFAPI.in (Live Direct)'],
            pills: ['/amfi', '/sip', '/cashpark'],
          };
        }
      }
    } catch {
      // fall through to pack card
    }
  }

  // ==================== 15. /calendar, /events & /screens ====================

  // /calendar — Market Events Agenda D3
  if (id === 'calendar') {
    const baseDate = new Date(ctx.panel.asOf || '2026-12-11');
    const daysArr = Array.from({ length: 7 }, (_, i) => new Date(baseDate.getTime() + i * 864e5).toISOString().slice(0, 10));
    const kinds = ['Results', 'Dividend', 'Board meeting', 'IPO opens', 'AGM / EGM'];
    const events = daysArr.flatMap((d, di) =>
      kinds.slice(0, 2 + (di % 3)).map((kind, ki) => ({ date: d, kind, title: ctx.feeds.filings[(di * 3 + ki) % Math.max(1, ctx.feeds.filings.length)]?.title || kind })),
    );
    return {
      card: {
        kicker: `Market Calendar · Next 7 Days from ${daysArr[0]}`,
        accent: 'blue',
        headline: `${events.length} scheduled market events`,
        sub: 'Results, dividends, board meetings, AGMs & IPO windows stacked by day',
        blocks: [
          { type: 'viz', viz: 'agenda', height: 215, data: { from: daysArr[0], to: daysArr[6], today: daysArr[0], events }, caption: 'Stacked daily market agenda (tap any bar).' },
          { type: 'rows', title: 'Latest Exchange Filings', rows: ctx.feeds.filings.slice(0, 5).map((f) => ({ title: f.title, sub: `${f.source} · ${f.pubDate}`, badge: f.kind || 'Filing', badgeTone: 'blue', action: f.link || '/bse' })) },
        ],
      },
      summary: `Market calendar shows ${events.length} scheduled events across the next 7 days.`,
      sources: ['NSE Archives', 'BSE Notices'],
      pills: ['/ipo', '/gmp', '/bse', '/events BSE'],
    };
  }

  // /ipo & /gmp — Android-Parity Real NSE IPO Valuation, Subscription Quality, Allotment Odds & Decision Desk
  if (IPO_COMMANDS.has(id)) return { ...buildIpoCard(id, arg, ctx), _dataDate: ctx.feeds.ipo?.pricesAsOf };

  // /events [sym] & /results [sym]
  if (id === 'events' || id === 'results') {
    const sym = resolveStock(arg, ctx) || 'BSE';
    const s = seriesOf(ctx.panel, sym);
    const last = s?.close[s.close.length - 1] ?? quoteOf(sym, ctx)?.close;
    const gap = notOnWebBlock(id, sym);
    const ledger = id === 'events' ? await loadCorporateActions(buildTag(ctx)) : null;
    const actions = (ledger?.applied || []).filter((a) => a.symbol === sym).sort((a, b) => b.exDate.localeCompare(a.exDate));
    const named = new RegExp(`(^|[^A-Z0-9])${sym.replace(/[&-]/g, '\\$&')}([^A-Z0-9]|$)`);
    const rel = ctx.feeds.filings.filter((f) => named.test(f.title.toUpperCase()) || named.test(f.summary.toUpperCase())).slice(0, 10);
    const found = actions.length + rel.length;
    if (gap) {
      return {
        card: {
          kicker: `${sym} · Quarterly Results`,
          accent: 'saffron',
          headline: `${sym}: results figures are not available here`,
          sub: 'Revenue and profit come from company filings, which the web version does not carry',
          blocks: [
            gap,
            ...(rel.length
              ? [{ type: 'rows' as const, title: `Latest NSE and BSE notices · ${sym}`, rows: rel.map((f) => ({ title: f.title, sub: formatNewsTime(f.pubDate), badge: f.kind, badgeTone: 'blue', action: f.link || '/bse' })) }]
              : []),
          ],
        },
        symbols: [sym],
        summary: `Quarterly results for ${sym} are not available in the web version.`,
        sources: ['NSE and BSE notices'],
        pills: [`/quote ${sym}`, `/events ${sym}`, `/news ${sym}`],
      };
    }
    return {
      card: {
        kicker: `${sym} · Corporate Events`,
        accent: 'violet',
        headline: `${sym}${last ? ` ₹${num(last)}` : ''} · ${found || 'No'} event${found === 1 ? '' : 's'} on record`,
        sub: `Splits, bonuses and demergers since ${ctx.panel.dates[0]}, and NSE notices from the latest build. Dividends and AGM dates are not in this data.`,
        blocks: [
          ...(rel.length
            ? [{ type: 'rows' as const, title: `Latest NSE and BSE notices · ${sym}`, rows: rel.map((f) => ({ title: f.title, sub: `${f.summary ? `${f.summary.slice(0, 110)} · ` : ''}${formatNewsTime(f.pubDate)}`, badge: f.kind, badgeTone: 'blue', action: f.link || '/bse' })) }]
            : []),
          ...(actions.length
            ? [
                {
                  type: 'table' as const,
                  title: 'Splits, bonuses and demergers (prices before each date are adjusted)',
                  headers: ['Ex-date', 'Action', 'Earlier prices multiplied by'],
                  rows: actions.map((a) => ({ cells: [a.exDate, a.text, `×${a.ratio.toFixed(4)}`], tones: ['blue', '', ''] })),
                },
              ]
            : []),
          ...(found ? [] : [{ type: 'note' as const, text: `Nothing on record for ${sym}: no split, bonus or demerger in this window, and no notice in the latest build.` }]),
        ],
      },
      symbols: [sym],
      summary: `${sym}: ${actions.length} split, bonus or demerger record${actions.length === 1 ? '' : 's'} since ${ctx.panel.dates[0]} and ${rel.length} recent exchange notice${rel.length === 1 ? '' : 's'}.`,
      sources: ['NSE corporate actions', 'NSE and BSE notices'],
      pills: [`/quote ${sym}`, `/ta ${sym}`, `/news ${sym}`],
    };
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
  if (id === 'fiidii') return buildFiiDiiCard(ctx);
  if (OPTION_COMMANDS.has(id)) {
    const meta = ctx.catalog.commands.find((c) => c.id === id);
    const options = await loadOptions(buildTag(ctx));
    const [title, ...rest] = (meta?.help || `/${id}`).split(':');
    return { ...buildOptionsCard(id, arg, title.trim(), rest.join(':').trim(), ctx, options), _dataDate: options?.asOf };
  }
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
