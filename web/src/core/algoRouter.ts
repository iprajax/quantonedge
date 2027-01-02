/**
 * Runs the detectors of algoLibrary.ts: a chosen set over the leading stocks, all of them on one stock, or one over every
 * stock. Also finds the detectors that typed words mean, and lets an AI model in the browser choose from a shortlist.
 */
import type { LiveFeedsData, MarketPanelData } from '../types';
import { isFund, marketBreadth } from '../term/kit';
import { panelStamp } from './dataCache';
import { allDeals } from './deals';
import { indexHistory } from './indexHistory';
import { coreSymbols, type UniverseIndex } from './universeLoader';
import {
  ALGO_BY_ID,
  ALGO_FAMILIES,
  ALGO_FAMILY_MAP,
  ALGO_LIBRARY,
  type AlgoContext,
  type AlgoDirection,
  type AlgoEvalResult,
  type AlgoFamilyId,
  type AlgoFamilyMeta,
  type AlgoSpec,
} from './algoLibrary';
import { buildSeriesView, type SeriesView } from './algoMath';

/** What the market did in the last session, for the AI model that picks detectors and the card's first line. */
export interface MarketRegimeSnapshot {
  asOf: string;
  label: string;
  tone: 'up' | 'down' | 'warn';
  niftyClose: number | null;
  niftyChgPct: number | null;
  vix: number | null;
  advances: number;
  declines: number;
  summary: string;
}

export interface AlgoHitItem {
  algoId: string;
  algoName: string;
  family: AlgoFamilyId;
  familyShort: string;
  /** How this result is usually read */
  direction: AlgoDirection;
  formula: string;
  score: number;
  metric: string;
  reason: string;
}

interface StockLine {
  sym: string;
  name: string;
  sector: string;
  close: number;
  dayChgPct: number;
  /** The last session's volume as a multiple of the average of the 20 before it. Null without 20 earlier sessions. */
  volTimes: number | null;
  delivPct?: number;
  valCr: number;
  /** The closes of the last month, for a small line beside the name */
  spark: number[];
}

export interface StockConfluenceHit extends StockLine {
  /** Bullish when more of its signals are usually read as a rise than as a fall, and the other way round */
  bias: AlgoDirection;
  bullishCount: number;
  bearishCount: number;
  algoCount: number;
  familyCount: number;
  /** Strongest first */
  hits: AlgoHitItem[];
}

export interface AlgoRunStat {
  algo: AlgoSpec;
  /** Stocks with enough history for this detector */
  checked: number;
  hitCount: number;
  topSym?: string;
  topMetric?: string;
  topScore: number;
}

export type AlgoSelectionMode = 'llm' | 'standard' | 'query_matched' | 'explicit';

export interface MarketAnomalyScanReport {
  asOf: string;
  regime: MarketRegimeSnapshot;
  scannedStocks: number;
  algosRun: AlgoSpec[];
  selectionMode: AlgoSelectionMode;
  selectionRationale: string;
  totalHits: number;
  uniqueStocksHit: number;
  /** Every stock with a signal: most different kinds of signal first, then most signals, then the strongest */
  stockHits: StockConfluenceHit[];
  /** In the order they were chosen */
  algoStats: AlgoRunStat[];
  ms: number;
}

export interface StockAnomalyProfile extends StockLine {
  asOf: string;
  /** Day of the last close held for this stock */
  date: string;
  sessions: number;
  totalAlgosEvaluated: number;
  /** Of those, the ones this stock has enough history for */
  checkable: number;
  triggeredCount: number;
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  bias: AlgoDirection;
  byFamily: { family: AlgoFamilyId; short: string; count: number; total: number }[];
  hits: AlgoHitItem[];
  ms: number;
}

export interface SingleAlgoScanReport {
  asOf: string;
  algo: AlgoSpec;
  scannedStocks: number;
  /** Stocks with enough history for this detector */
  checked: number;
  /** Every stock that passed, strongest first */
  hits: (StockLine & { result: AlgoEvalResult })[];
  ms: number;
}

// ─── Series and lists, kept until the prices or lists change ────────────────

let cachedPanelKey = '';
let cachedSeries = new Map<string, SeriesView>();
let cachedCtxKey = '';
let cachedCtx: AlgoContext | null = null;

export function clearAlgoCaches(): void {
  cachedPanelKey = '';
  cachedSeries = new Map();
  cachedCtxKey = '';
  cachedCtx = null;
}

function sectorOf(sym: string, panel: MarketPanelData, universe?: UniverseIndex | null): string {
  const listed = Object.entries(panel.sectorMembers || {}).find(([, members]) => members?.includes(sym));
  return listed?.[0] || universe?.bySymbol.get(sym)?.sector || 'NSE Equity';
}

const deliveryIn = new WeakMap<LiveFeedsData, Map<string, number>>();
function deliveryOf(sym: string, feeds: LiveFeedsData | null, universe?: UniverseIndex | null): number | undefined {
  let listed = feeds && deliveryIn.get(feeds);
  if (feeds && !listed) deliveryIn.set(feeds, (listed = new Map((feeds.delivery || []).map((d) => [d.symbol.toUpperCase(), d.deliveryPct]))));
  const pct = listed?.get(sym) || universe?.bySymbol.get(sym)?.delivPct;
  return pct && pct > 0 ? pct : undefined;
}

function viewOf(sym: string, panel: MarketPanelData, feeds: LiveFeedsData | null, universe?: UniverseIndex | null): SeriesView | null {
  const st = panel.stocks?.[sym];
  if (!st) return null;
  return buildSeriesView(
    sym,
    st.name || panel.names?.[sym] || sym,
    panel.dates,
    st.close,
    st.vol,
    st.valCr,
    deliveryOf(sym, feeds, universe),
    sectorOf(sym, panel, universe),
  );
}

/** The leading stocks with enough closes, without funds. */
export function getPanelSeriesViews(panel: MarketPanelData, feeds: LiveFeedsData | null, universe?: UniverseIndex | null): Map<string, SeriesView> {
  const key = `${panelStamp(panel)}|${coreSymbols(panel).length}|${feeds?.deliveryDate || ''}|${feeds?.delivery?.length || 0}|${universe?.list.length || 0}`;
  if (key === cachedPanelKey) return cachedSeries;
  const out = new Map<string, SeriesView>();
  for (const sym of coreSymbols(panel)) {
    if (isFund(sym, { panel, feeds, universe })) continue;
    const sv = viewOf(sym, panel, feeds, universe);
    if (sv) out.set(sym, sv);
  }
  cachedPanelKey = key;
  cachedSeries = out;
  return out;
}

/** One stock. A stock opened on its own stays out of the cached map, which is the market-wide scan's. */
export function getSingleSeriesView(
  sym: string,
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
): SeriesView | null {
  const clean = sym.trim().toUpperCase();
  return getPanelSeriesViews(panel, feeds, universe).get(clean) || viewOf(clean, panel, feeds, universe);
}

/** What the detectors read besides the stock itself: the Nifty 50's daily returns and the lists of the last session. */
export function buildAlgoContext(panel: MarketPanelData, feeds: LiveFeedsData | null): AlgoContext {
  const deals = feeds ? allDeals(feeds) : [];
  const key = `${panelStamp(panel)}|${deals.length}|${feeds?.foBan?.symbols?.length || 0}`;
  if (key === cachedCtxKey && cachedCtx) return cachedCtx;

  const nifty = indexHistory(panel, 'Nifty 50');
  const closeOn = new Map(nifty.dates.map((d, i) => [d, nifty.close[i]]));
  let last = nifty.close[0];
  const benchRet = nifty.close.length
    ? panel.dates.slice(1).map((d) => {
        const now = closeOn.get(d) ?? last;
        const ret = now / last - 1;
        last = now;
        return ret;
      })
    : [];

  cachedCtx = {
    benchRet,
    todayIso: panel.asOf,
    bulkSymbols: new Set(deals.map((d) => d.symbol.toUpperCase())),
    foBanSymbols: new Set((feeds?.foBan?.symbols || []).map((s) => s.toUpperCase())),
  };
  cachedCtxKey = key;
  return cachedCtx;
}

// ─── The last session, in words ─────────────────────────────────────────────

export function detectMarketRegime(panel: MarketPanelData, feeds: LiveFeedsData | null, universe?: UniverseIndex | null): MarketRegimeSnapshot {
  const { rose, fell } = marketBreadth({ panel, feeds, universe }).leading;
  const nifty = panel.indices?.['Nifty 50'];
  const vix = panel.indices?.['India VIX']?.close ?? null;
  const share = rose / Math.max(1, rose + fell);
  const [label, tone] = share >= 0.6 ? (['Most stocks rose', 'up'] as const) : share <= 0.4 ? (['Most stocks fell', 'down'] as const) : (['Stocks were mixed', 'warn'] as const);
  const index = nifty ? `Nifty 50 ${nifty.close.toLocaleString('en-IN')} (${nifty.chg > 0 ? '+' : ''}${nifty.chg.toFixed(2)}%), ` : '';
  return {
    asOf: panel.asOf,
    label,
    tone,
    niftyClose: nifty?.close ?? null,
    niftyChgPct: nifty?.chg ?? null,
    vix,
    advances: rose,
    declines: fell,
    summary: `${index}${rose} leading stocks rose and ${fell} fell${vix != null ? `, India VIX ${vix.toFixed(1)}` : ''}`,
  };
}

// ─── Finding detectors by words ─────────────────────────────────────────────

/** A word without its plural or -ly ending, so "breakouts" meets "breakout". */
function root(word: string): string {
  if (/(?:sh|ch|x|ss)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && /[^su]s$/.test(word)) return word.slice(0, -1);
  return word.length > 6 ? word.replace(/ly$/, '') : word;
}
const wordsIn = (text: string) => text.toLowerCase().replace(/&/g, '').split(/[^a-z0-9]+/).filter(Boolean).map(root);

/** Everyday and trade words for what the detectors call something else. */
export const QUERY_SYNONYMS: Record<string, string[]> = {
  up: ['bullish'], rising: ['bullish'], gainer: ['bullish'], bull: ['bullish'], positive: ['bullish'],
  down: ['bearish'], falling: ['bearish'], loser: ['bearish'], bear: ['bearish'], negative: ['bearish'],
  buying: ['accumulation'], institutional: ['accumulation', 'distribution'], selling: ['distribution'],
  outperform: ['outperformer'], beat: ['outperformer'], underperform: ['laggard'], underperformer: ['laggard'],
  liquid: ['liquidity'], vol: ['volume', 'volatility'], volatile: ['volatility'], swing: ['volatility'], calm: ['compression'], consolidation: ['tight'],
  persistent: ['persistence'], predictable: ['entropy'], chaotic: ['chaos'], fractional: ['hurst'],
  overvalued: ['stretch'], undervalued: ['discount'], valuation: ['stretch', 'discount'], statarb: ['reversion'], arbitrage: ['reversion'],
  reversing: ['reversal'], pattern: ['order'], selloff: ['capitulation'], panic: ['capitulation'], crash: ['capitulation'],
  delivered: ['delivery'], earning: ['pead'], trending: ['trend'], changepoint: ['cusum', 'ewma', 'welch'],
};

const FILLER = new Set(
  ('find show run today now market nse bse indian india stock share company anomaly anomalie algo algorithm algorithmic detector detect detection ' +
    'signal scan check for on in of me my the a an all any with and or to by is are has have that which what where who please give list get some it its been than ' +
    'catalog catalogue library lab browse family families').split(' ').map(root),
);

interface IndexedAlgo {
  algo: AlgoSpec;
  /** Each word with how much it counts: 4 in the name, 3 in the id or tags, 1 in the description if no detector is named by it */
  words: Map<string, number>;
}
let algoIndex: { entries: IndexedAlgo[]; seenIn: Map<string, number> } | null = null;

function indexOfWords() {
  if (!algoIndex) {
    const seenIn = new Map<string, number>();
    const named = ALGO_LIBRARY.map((algo) => wordsIn(`${algo.id} ${algo.name} ${algo.tags.join(' ')} ${algo.direction}`));
    const names = new Set(named.flat());
    const entries = ALGO_LIBRARY.map((algo, i) => {
      const words = new Map(named[i].map((w) => [w, 3]));
      for (const w of wordsIn(algo.name)) words.set(w, 4);
      for (const w of wordsIn(algo.description)) if (!names.has(w)) words.set(w, 1);
      for (const w of words.keys()) seenIn.set(w, (seenIn.get(w) || 0) + 1);
      return { algo, words };
    });
    algoIndex = { entries, seenIn };
  }
  return algoIndex;
}

const familyKey = (text: string) => wordsIn(text).join(' ');
const FAMILY_KEYS = new Map(ALGO_FAMILIES.flatMap((f) => [f.id, f.title, f.short].map((t) => [familyKey(t), f] as const)));

export interface AlgoMatch {
  /** Best match first. Empty when no word means anything here */
  algos: AlgoSpec[];
  /** Typed words that no detector goes by */
  unknown: string[];
  /** Set when the words are the name of one family: `algos` is all of it */
  family?: AlgoFamilyMeta;
}

/**
 * The detectors that typed words mean. Whole words only, so "dow" does not find "drawdown"; a word no detector has is tried as
 * the start of one. Detectors that have the most of the words come first, then the best for each word those leave out.
 */
export function matchAlgos(query: string): AlgoMatch {
  // Two names that links saved before may still carry.
  const typed = query.trim().toLowerCase().replace('mom_cross_gold_', 'mom_cross_up_').replace('mom_cross_death_', 'mom_cross_dn_');
  const exact = ALGO_BY_ID.get(typed);
  if (exact) return { algos: [exact], unknown: [] };
  const family = FAMILY_KEYS.get(familyKey(typed)) || FAMILY_KEYS.get(wordsIn(typed).filter((w) => !FILLER.has(w)).join(' '));
  if (family) return { algos: ALGO_LIBRARY.filter((a) => a.family === family.id), unknown: [], family };

  const { entries, seenIn } = indexOfWords();
  const unknown: string[] = [];
  const asked: Set<string>[] = [];
  for (const raw of new Set(typed.replace(/&/g, '').split(/[^a-z0-9]+/).filter(Boolean))) {
    const w = root(raw);
    if (FILLER.has(w)) continue;
    const meant = [...(seenIn.has(w) ? [w] : []), ...(QUERY_SYNONYMS[w] || [])];
    // Gold is a metal, not the start of a golden cross.
    if (!meant.length && w.length >= 4 && w !== 'gold') meant.push(...[...seenIn.keys()].filter((k) => k.startsWith(w)));
    if (meant.length) asked.push(new Set(meant));
    else unknown.push(raw);
  }

  const worth = (e: IndexedAlgo, words: Set<string>) =>
    Math.max(0, ...[...words].map((w) => (e.words.get(w) || 0) * Math.log(entries.length / (seenIn.get(w) || 1))));
  let left = asked;
  const ranked: AlgoSpec[][] = [];
  while (left.length) {
    const scored = entries.map((e) => {
      const each = left.map((words) => worth(e, words));
      return { e, has: each.filter((v) => v > 0).length, sum: each.reduce((a, b) => a + b, 0) };
    });
    const most = Math.max(...scored.map((s) => s.has));
    const best = scored.filter((s) => s.has === most).sort((a, b) => b.sum - a.sum);
    ranked.push(best.map((s) => s.e.algo));
    left = left.filter((words) => !best.some((s) => worth(s.e, words) > 0));
  }
  // In turn from each group, so every word is represented near the top.
  const algos = new Set<AlgoSpec>();
  for (let i = 0; ranked.some((g) => i < g.length); i++) for (const g of ranked) if (g[i]) algos.add(g[i]);
  return { algos: [...algos], unknown };
}

/** For lists and autocomplete: the matching detectors, or all of them when nothing is typed. */
export function searchAlgos(query: string, family: AlgoFamilyId | 'ALL' = 'ALL', direction: AlgoDirection | 'ALL' = 'ALL', limit = 60): AlgoSpec[] {
  const pool = query.trim() ? matchAlgos(query).algos : ALGO_LIBRARY;
  return pool.filter((a) => (family === 'ALL' || a.family === family) && (direction === 'ALL' || a.direction === direction)).slice(0, limit);
}

/** Detectors that differ only in their windows and limits are one kind: stat_z_up_20 and stat_z_up_60. */
const kindOf = (a: AlgoSpec) => a.id.split('_').filter((t) => !/^[a-z]?\d+[a-z]?$/.test(t)).join('_');

function kindsOf(algos: AlgoSpec[]): AlgoSpec[][] {
  const kinds = new Map<string, AlgoSpec[]>();
  for (const a of algos) kinds.set(kindOf(a), [...(kinds.get(kindOf(a)) || []), a]);
  return [...kinds.values()];
}

const middle = (kind: AlgoSpec[]) => kind[Math.floor((kind.length - 1) / 2)];

/** One detector of each kind in a family, with its middle window. */
export const FLAGSHIP_BY_FAMILY = Object.fromEntries(
  ALGO_FAMILIES.map((f) => [f.id, kindsOf(ALGO_LIBRARY.filter((a) => a.family === f.id)).map((k) => middle(k).id)]),
) as Record<AlgoFamilyId, string[]>;

/** Up to `max` of the matches: one of each kind first, at its middle window unless a number was typed, then more windows. */
export function pickAcrossKinds(matched: AlgoSpec[], query: string, max: number): AlgoSpec[] {
  const first = kindsOf(matched).map((k) => (/\d/.test(query) ? k[0] : middle(k)));
  return [...new Set([...first, ...matched])].slice(0, max);
}

/** The scan when nothing is asked for: five questions, each asked of rises and of falls, so neither can hide the other. */
export const STANDARD_SCAN = [
  'stat_mad_up_60', 'stat_mad_dn_60',
  'break_cusum_up_60_k50', 'break_cusum_dn_60_k50',
  'micro_stealth_accum_20', 'micro_stealth_dist_20',
  'today_deliv_accum_d65_v15', 'today_deliv_dist_d65_v15',
  'capm_resid_up_60', 'capm_resid_dn_60',
];

/** The detectors a market scan should run for what was typed, one of each kind, or the standard ones. */
export function selectAlgosForQuery(
  query: string,
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
  maxAlgos = STANDARD_SCAN.length,
): { algos: AlgoSpec[]; mode: 'standard' | 'query_matched'; rationale: string; unknown: string[]; family?: AlgoFamilyMeta; regime: MarketRegimeSnapshot } {
  const regime = detectMarketRegime(panel, feeds, universe);
  const { algos: matched, unknown, family } = matchAlgos(query);
  const missing = unknown.length ? `No detector goes by ${unknown.map((w) => `"${w}"`).join(', ')}. ` : '';
  if (family) {
    const algos = FLAGSHIP_BY_FAMILY[family.id].map((id) => ALGO_BY_ID.get(id)!);
    return { algos, mode: 'query_matched', rationale: `One of each of the ${algos.length} kinds of detector in "${family.title}".`, unknown, family, regime };
  }
  if (matched.length) {
    const algos = pickAcrossKinds(matched, query, maxAlgos);
    return { algos, mode: 'query_matched', rationale: `${missing}${matched.length > algos.length ? `These fit your words best, out of ${matched.length} that match.` : 'All the detectors that match your words.'}`, unknown, regime };
  }
  return {
    algos: STANDARD_SCAN.slice(0, maxAlgos).map((id) => ALGO_BY_ID.get(id)!),
    mode: 'standard',
    rationale: `${missing}The standard scan: unusual moves, a change of pace, heavy volume, high delivery and moves the Nifty 50 does not explain, each checked for rises and for falls.`,
    unknown,
    regime,
  };
}

// ─── Letting an AI model choose ─────────────────────────────────────────────

/** A shortlist for the AI model: what matches the question, then the standard scan, then one of each kind in turn by family. */
export function buildLlmCandidatePool(
  query: string,
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
  poolSize = 24,
): { regime: MarketRegimeSnapshot; candidates: AlgoSpec[] } {
  const ids = new Set<string>(pickAcrossKinds(matchAlgos(query).algos, query, Math.floor(poolSize / 2)).map((a) => a.id));
  for (const id of STANDARD_SCAN) ids.add(id);
  for (let i = 0; ids.size < poolSize; i++) for (const f of ALGO_FAMILIES) if (FLAGSHIP_BY_FAMILY[f.id][i]) ids.add(FLAGSHIP_BY_FAMILY[f.id][i]);
  return { regime: detectMarketRegime(panel, feeds, universe), candidates: [...ids].slice(0, poolSize).map((id) => ALGO_BY_ID.get(id)!) };
}

export function buildLlmAlgoSelectorPrompt(query: string, regime: MarketRegimeSnapshot, candidates: AlgoSpec[]): { system: string; user: string } {
  return {
    system:
      'You choose which stock-market detectors answer a question. They read daily closing prices, volume and delivery of NSE stocks. ' +
      'Choose 4 to 8 from the list that fit the question, and include both rises and falls unless the question asks for one of them. ' +
      'Reply ONLY with strict JSON: {"selectedAlgos":["id_1","id_2",...],"rationale":"one short sentence on why these fit the question"}. No markdown outside JSON.',
    user:
      `Date: ${regime.asOf}\nMarket: ${regime.label} (${regime.summary})\nQuestion: ${query}\n\n` +
      `Detectors (${candidates.length} of ${ALGO_LIBRARY.length}):\n${candidates.map((c) => `- ${c.id} [${c.direction}] ${c.name}`).join('\n')}\n\n` +
      'Output JSON with 4 to 8 exact ids from the list above:',
  };
}

/** Reads the model's answer: JSON, fenced JSON, or ids in plain text. With fewer than two valid ids the fallback is used. */
export function parseLlmAlgoSelection(rawText: string, fallbackIds: string[], maxAlgos = 8): { algoIds: string[]; rationale: string; usedLlmChoice: boolean } {
  const cleaned = (rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/gi, '').trim();
  const picked = new Set<string>();
  const add = (id: unknown) => {
    if (typeof id === 'string' && ALGO_BY_ID.has(id.trim()) && picked.size < maxAlgos) picked.add(id.trim());
  };
  let rationale = '';
  try {
    const parsed = JSON.parse(cleaned.slice(cleaned.indexOf('{'), cleaned.lastIndexOf('}') + 1)) as Record<string, unknown>;
    const ids = parsed.selectedAlgos || parsed.algos || parsed.algorithms;
    if (Array.isArray(ids)) ids.forEach(add);
    rationale = String(parsed.rationale || parsed.reason || '').trim();
  } catch {
    // Not JSON: look for ids in the text below.
  }
  if (picked.size < 2) (cleaned.match(/[a-z][a-z0-9_]{5,48}/g) || []).forEach(add);
  if (picked.size >= 2) return { algoIds: [...picked], rationale: rationale || `The AI model chose these ${picked.size} detectors.`, usedLlmChoice: true };
  return {
    algoIds: fallbackIds.filter((id) => ALGO_BY_ID.has(id)).slice(0, maxAlgos),
    rationale: 'The AI model did not name any detectors, so these were chosen by matching your words.',
    usedLlmChoice: false,
  };
}

// ─── Running them ───────────────────────────────────────────────────────────

/** Enough earlier sessions to say what volume is normal. */
const VOLUME_WINDOW = 20;

function lineOf(sv: SeriesView): StockLine {
  const before = sv.vol.slice(-VOLUME_WINDOW - 1, -1);
  const usual = before.reduce((a, b) => a + b, 0) / before.length;
  return {
    sym: sv.sym,
    name: sv.name,
    sector: sv.sector || 'NSE Equity',
    close: sv.lastClose,
    dayChgPct: sv.dayChgPct,
    volTimes: before.length === VOLUME_WINDOW && usual > 0 ? sv.vol[sv.vol.length - 1] / usual : null,
    delivPct: sv.delivPct,
    valCr: sv.lastValCr,
    spark: sv.close.slice(-22),
  };
}

function hitItem(algo: AlgoSpec, res: AlgoEvalResult): AlgoHitItem {
  return {
    algoId: algo.id,
    algoName: algo.name,
    family: algo.family,
    familyShort: ALGO_FAMILY_MAP[algo.family].short,
    direction: res.direction ?? algo.direction,
    formula: algo.formula,
    score: res.score,
    metric: res.metric,
    reason: res.reason,
  };
}

const byScore = (a: AlgoHitItem, b: AlgoHitItem) => b.score - a.score;
const countOf = (hits: AlgoHitItem[], d: AlgoDirection) => hits.filter((h) => h.direction === d).length;
const biasOf = (up: number, down: number): AlgoDirection => (up > down ? 'bullish' : down > up ? 'bearish' : 'neutral');

/** A set of detectors over the leading stocks, or over those among them named in `only`. */
export function runMarketAnomalyScan(
  algoIds: string[],
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
  opts?: { selectionMode?: AlgoSelectionMode; selectionRationale?: string; only?: ReadonlySet<string> },
): MarketAnomalyScanReport {
  const t0 = performance.now();
  const algos = algoIds.flatMap((id) => ALGO_BY_ID.get(id) ?? []);
  const ctx = buildAlgoContext(panel, feeds);
  const views = [...getPanelSeriesViews(panel, feeds, universe).values()].filter((sv) => !opts?.only || opts.only.has(sv.sym));

  const perStock = new Map<SeriesView, AlgoHitItem[]>();
  const algoStats = algos.map((algo): AlgoRunStat => {
    const stat: AlgoRunStat = { algo, checked: 0, hitCount: 0, topScore: 0 };
    for (const sv of views) {
      if (sv.close.length < algo.needs) continue;
      stat.checked++;
      const res = algo.evaluate(sv, ctx);
      if (!res.triggered) continue;
      stat.hitCount++;
      if (res.score > stat.topScore) Object.assign(stat, { topScore: res.score, topSym: sv.sym, topMetric: res.metric });
      perStock.set(sv, [...(perStock.get(sv) || []), hitItem(algo, res)]);
    }
    return stat;
  });

  const stockHits = [...perStock].map(([sv, hits]): StockConfluenceHit => {
    const bullishCount = countOf(hits, 'bullish');
    const bearishCount = countOf(hits, 'bearish');
    return {
      ...lineOf(sv),
      bias: biasOf(bullishCount, bearishCount),
      bullishCount,
      bearishCount,
      algoCount: hits.length,
      familyCount: new Set(hits.map((h) => h.family)).size,
      hits: hits.sort(byScore),
    };
  });
  stockHits.sort((a, b) => b.familyCount - a.familyCount || b.algoCount - a.algoCount || b.hits[0].score - a.hits[0].score || b.valCr - a.valCr);

  return {
    asOf: panel.asOf,
    regime: detectMarketRegime(panel, feeds, universe),
    scannedStocks: views.length,
    algosRun: algos,
    selectionMode: opts?.selectionMode || 'explicit',
    selectionRationale: opts?.selectionRationale || '',
    totalHits: algoStats.reduce((a, s) => a + s.hitCount, 0),
    uniqueStocksHit: stockHits.length,
    stockHits,
    algoStats,
    ms: performance.now() - t0,
  };
}

/** Every detector on one stock. Null when it has too few closes. */
export function runStockFullAnomalyProfile(
  sym: string,
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
  algos: readonly AlgoSpec[] = ALGO_LIBRARY,
): StockAnomalyProfile | null {
  const t0 = performance.now();
  const sv = getSingleSeriesView(sym, panel, feeds, universe);
  if (!sv) return null;
  const ctx = buildAlgoContext(panel, feeds);
  const able = algos.filter((a) => sv.close.length >= a.needs);
  const hits = able.flatMap((algo) => {
    const res = algo.evaluate(sv, ctx);
    return res.triggered ? [hitItem(algo, res)] : [];
  });
  hits.sort(byScore);
  const bullishCount = countOf(hits, 'bullish');
  const bearishCount = countOf(hits, 'bearish');
  return {
    ...lineOf(sv),
    asOf: panel.asOf,
    date: sv.dates[sv.dates.length - 1],
    sessions: sv.close.length,
    totalAlgosEvaluated: algos.length,
    checkable: able.length,
    triggeredCount: hits.length,
    bullishCount,
    bearishCount,
    neutralCount: hits.length - bullishCount - bearishCount,
    bias: biasOf(bullishCount, bearishCount),
    byFamily: ALGO_FAMILIES.map((f) => ({
      family: f.id,
      short: f.short,
      count: hits.filter((h) => h.family === f.id).length,
      total: able.filter((a) => a.family === f.id).length,
    }))
      .filter((f) => f.count)
      .sort((a, b) => b.count - a.count),
    hits,
    ms: performance.now() - t0,
  };
}

/** One detector over the leading stocks, or those of them in `only`. */
export function runSingleAlgoScan(algoId: string, panel: MarketPanelData, feeds: LiveFeedsData | null, universe?: UniverseIndex | null, only?: ReadonlySet<string>): SingleAlgoScanReport | null {
  const t0 = performance.now();
  const algo = ALGO_BY_ID.get(algoId);
  if (!algo) return null;
  const ctx = buildAlgoContext(panel, feeds);
  const views = [...getPanelSeriesViews(panel, feeds, universe).values()].filter((sv) => !only || only.has(sv.sym));
  const able = views.filter((sv) => sv.close.length >= algo.needs);
  const hits = able.flatMap((sv) => {
    const result = algo.evaluate(sv, ctx);
    return result.triggered ? [{ ...lineOf(sv), result }] : [];
  });
  hits.sort((a, b) => b.result.score - a.result.score || b.valCr - a.valCr);
  return { asOf: panel.asOf, algo, scannedStocks: views.length, checked: able.length, hits, ms: performance.now() - t0 };
}

export function getAlgoCatalogSummary(): { total: number; byFamily: (AlgoFamilyMeta & { count: number })[] } {
  return {
    total: ALGO_LIBRARY.length,
    byFamily: ALGO_FAMILIES.map((f) => ({ ...f, count: ALGO_LIBRARY.filter((a) => a.family === f.id).length })),
  };
}
