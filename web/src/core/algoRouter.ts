/**
 * Dynamic LLM + Regime-Aware Algorithm Selector & Live Execution Engine.
 * Bridges the 552-algorithm quantitative library (algoLibrary.ts) with:
 *   1. On-Edge LLM tool-selection (Qwen3.5 0.8B / Gemma 4 / any loaded model picks algos dynamically via JSON)
 *   2. Deterministic Regime-Aware BM25 Triage (instant, zero-latency non-static anomaly detection)
 *   3. Full 552-Algo Single-Stock Diagnostic Profiler (<25ms per stock)
 *   4. Market-Wide Multi-Algo Confluence Scanner across the leading NSE stocks (<60ms)
 */
import type { LiveFeedsData, MarketPanelData } from '../types';
import { isFund, marketBreadth } from '../term/kit';
import { panelStamp } from './dataCache';
import { coreSymbols, type UniverseIndex } from './universeLoader';
import {
  ALGO_BY_ID,
  ALGO_FAMILIES,
  ALGO_FAMILY_MAP,
  ALGO_LIBRARY,
  type AlgoContext,
  type AlgoEvalResult,
  type AlgoFamilyId,
  type AlgoNature,
  type AlgoSpec,
} from './algoLibrary';
import { buildSeriesView, clamp, meanArr, type SeriesView } from './algoMath';

export interface MarketRegimeSnapshot {
  asOf: string;
  label: string;
  tone: 'up' | 'down' | 'warn';
  niftyClose: number;
  niftyChgPct: number;
  vix: number | null;
  advances: number;
  declines: number;
  breadthPct: number;
  avgDelivPct: number;
  summary: string;
  recommendedFamilies: AlgoFamilyId[];
}

export interface AlgoHitItem {
  algoId: string;
  algoName: string;
  family: AlgoFamilyId;
  familyShort: string;
  nature: AlgoNature;
  direction: 'bullish' | 'bearish' | 'neutral';
  formula: string;
  score: number;
  zScore: number;
  metric: string;
  reason: string;
}

export interface StockConfluenceHit {
  sym: string;
  name: string;
  sector: string;
  close: number;
  dayChgPct: number;
  delivPct?: number;
  valCr: number;
  compositeScore: number;
  maxZ: number;
  bias: 'bullish' | 'bearish' | 'neutral';
  algoCount: number;
  familyCount: number;
  topReason: string;
  topMetric: string;
  hits: AlgoHitItem[];
}

export interface AlgoRunStat {
  algo: AlgoSpec;
  hitCount: number;
  topSym?: string;
  topMetric?: string;
  topScore: number;
}

export interface MarketAnomalyScanReport {
  asOf: string;
  regime: MarketRegimeSnapshot;
  scannedStocks: number;
  algosRun: AlgoSpec[];
  selectionMode: 'llm' | 'regime_auto' | 'query_matched' | 'explicit';
  selectionRationale: string;
  totalHits: number;
  uniqueStocksHit: number;
  stockHits: StockConfluenceHit[];
  algoStats: AlgoRunStat[];
  familyCounts: { family: AlgoFamilyId; short: string; hits: number }[];
  quadrantPoints: { x: number; y: number; label: string; group: string; size?: number }[];
  ms: number;
}

export interface StockAnomalyProfile {
  asOf: string;
  sym: string;
  name: string;
  sector: string;
  close: number;
  dayChgPct: number;
  delivPct?: number;
  valCr: number;
  totalAlgosEvaluated: number;
  triggeredCount: number;
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  compositeScore: number;
  bias: 'bullish' | 'bearish' | 'neutral';
  verdict: string;
  byFamily: { family: AlgoFamilyId; short: string; count: number; topScore: number }[];
  byNature: { nature: AlgoNature; count: number }[];
  hits: AlgoHitItem[];
  ms: number;
}

export interface SingleAlgoScanReport {
  asOf: string;
  algo: AlgoSpec;
  scannedStocks: number;
  hits: {
    sym: string;
    name: string;
    sector: string;
    close: number;
    dayChgPct: number;
    delivPct?: number;
    valCr: number;
    result: AlgoEvalResult;
  }[];
  ms: number;
}

// ---------------------------------------------------------------------------
// Fast per-panel caches (invalidated automatically when panel.asOf or stock count changes)
// ---------------------------------------------------------------------------
let cachedPanelKey = '';
let cachedSeriesMap: Map<string, SeriesView> = new Map();
let cachedSectorMap: Map<string, string> = new Map();
let cachedAlgoCtxKey = '';
let cachedAlgoCtx: AlgoContext | null = null;

function panelCacheKey(panel: MarketPanelData, feeds: LiveFeedsData | null): string {
  return `${panelStamp(panel)}|${coreSymbols(panel).length}|${feeds?.deliveryDate || ''}|${feeds?.delivery?.length || 0}`;
}

export function clearAlgoCaches(): void {
  cachedPanelKey = '';
  cachedSeriesMap.clear();
  cachedSectorMap.clear();
  cachedAlgoCtxKey = '';
  cachedAlgoCtx = null;
}

function getSectorLookup(panel: MarketPanelData, universe?: UniverseIndex | null): Map<string, string> {
  if (cachedSectorMap.size > 0) return cachedSectorMap;
  const map = new Map<string, string>();
  for (const [sec, members] of Object.entries(panel.sectorMembers || {})) {
    for (const sym of members || []) {
      if (!map.has(sym)) map.set(sym, sec);
    }
  }
  if (universe) {
    for (const u of universe.list) {
      if (u.sector && !map.has(u.sym)) map.set(u.sym, u.sector);
    }
  }
  cachedSectorMap = map;
  return map;
}

export function getPanelSeriesViews(
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
): Map<string, SeriesView> {
  const key = panelCacheKey(panel, feeds);
  if (key === cachedPanelKey && cachedSeriesMap.size > 0) {
    return cachedSeriesMap;
  }

  const delivMap = new Map<string, number>();
  for (const d of feeds?.delivery || []) {
    if (d.symbol && d.deliveryPct > 0) delivMap.set(d.symbol.toUpperCase(), d.deliveryPct);
  }
  if (universe) {
    for (const u of universe.list) {
      if (u.delivPct > 0 && !delivMap.has(u.sym)) delivMap.set(u.sym, u.delivPct);
    }
  }
  cachedSectorMap.clear();
  const sectorMap = getSectorLookup(panel, universe);

  const out = new Map<string, SeriesView>();
  for (const sym of coreSymbols(panel)) {
    if (isFund(sym, { panel, feeds, universe })) continue;
    const st = panel.stocks[sym];
    const sv = buildSeriesView(
      sym,
      st.name || panel.names?.[sym] || sym,
      panel.dates,
      st.close,
      st.vol,
      st.valCr,
      delivMap.get(sym),
      sectorMap.get(sym) || 'NSE Equity',
    );
    if (sv) out.set(sym, sv);
  }

  cachedPanelKey = key;
  cachedSeriesMap = out;
  return out;
}

export function getSingleSeriesView(
  sym: string,
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
): SeriesView | null {
  const clean = sym.trim().toUpperCase();
  const views = getPanelSeriesViews(panel, feeds, universe);
  const existing = views.get(clean);
  if (existing) return existing;

  const st = panel.stocks?.[clean];
  if (!st) return null;
  let delivPct: number | undefined;
  const fHit = feeds?.delivery?.find((d) => d.symbol.toUpperCase() === clean);
  if (fHit && fHit.deliveryPct > 0) delivPct = fHit.deliveryPct;
  else {
    const uHit = universe?.bySymbol.get(clean);
    if (uHit && uHit.delivPct > 0) delivPct = uHit.delivPct;
  }
  const sector = getSectorLookup(panel, universe).get(clean) || universe?.bySymbol.get(clean)?.sector || 'NSE Equity';
  // A stock opened on its own stays out of the cached map, which is the market-wide scan's.
  return buildSeriesView(clean, st.name || panel.names?.[clean] || clean, panel.dates, st.close, st.vol, st.valCr, delivPct, sector);
}

/**
 * Builds a clean AlgoContext with a dense 742-day market benchmark return proxy aligned 1:1 to panel.dates.
 * Uses Nifty 50 series when dense, otherwise constructs a liquid top-30 Nifty-50 equal-weighted daily return proxy
 * so all 48 CAPM / Beta / Idiosyncratic Residual algorithms operate over full 742-session windows!
 */
export function buildAlgoContext(panel: MarketPanelData, feeds: LiveFeedsData | null): AlgoContext {
  const key = `${panelStamp(panel)}|${panel.dates.length}|${feeds?.bulkDeals?.length || 0}|${feeds?.foBan?.symbols?.length || 0}`;
  if (key === cachedAlgoCtxKey && cachedAlgoCtx) return cachedAlgoCtx;

  const nDates = panel.dates.length;
  const nRet = Math.max(0, nDates - 1);
  const benchRet = new Array<number>(nRet).fill(0);

  const nifty = panel.indices?.['Nifty 50'];
  if (nifty?.series && nifty.series.length >= nDates) {
    const s = nifty.series.slice(-nDates);
    for (let i = 1; i < s.length; i++) {
      const [was, now] = [s[i - 1], s[i]];
      benchRet[i - 1] = was && now ? now / was - 1 : 0;
    }
  } else {
    // Build liquid large-cap daily benchmark from Nifty 50 leaders present in panel
    const liquidSyms = [
      'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'TCS', 'BHARTIARTL', 'SBIN', 'LT', 'ITC', 'AXISBANK', 'KOTAKBANK',
      'BAJFINANCE', 'HINDUNILVR', 'SUNPHARMA', 'M&M', 'NTPC', 'MARUTI', 'TITAN', 'HCLTECH', 'ULTRACEMCO', 'TATASTEEL',
      'POWERGRID', 'ONGC', 'JSWSTEEL', 'ADANIPORTS', 'ASIANPAINT', 'COALINDIA', 'WIPRO', 'TECHM', 'CIPLA', 'DRREDDY',
    ].filter((s) => panel.stocks[s]?.close?.length === nDates);

    const fallbackSyms = liquidSyms.length >= 10 ? liquidSyms : coreSymbols(panel).slice(0, 30);
    for (let i = 1; i < nDates; i++) {
      let sum = 0;
      let cnt = 0;
      for (const s of fallbackSyms) {
        const arr = panel.stocks[s]?.close;
        if (!arr) continue;
        const prev = arr[i - 1];
        const curr = arr[i];
        if (prev != null && curr != null && prev > 0 && curr > 0) {
          sum += curr / prev - 1;
          cnt++;
        }
      }
      benchRet[i - 1] = cnt > 0 ? sum / cnt : 0;
    }
    // Anchor the final day's return to exact reported Nifty 50 day change if available
    if (nifty && Number.isFinite(nifty.chg) && benchRet.length > 0) {
      benchRet[benchRet.length - 1] = nifty.chg / 100;
    }
  }

  const bulkSymbols = new Set<string>();
  for (const b of feeds?.bulkDeals || []) if (b.symbol) bulkSymbols.add(b.symbol.toUpperCase());
  for (const b of feeds?.blockDeals || []) if (b.symbol) bulkSymbols.add(b.symbol.toUpperCase());

  const foBanSymbols = new Set<string>((feeds?.foBan?.symbols || []).map((s) => s.toUpperCase()));

  cachedAlgoCtx = {
    benchRet,
    todayIso: panel.asOf,
    bulkSymbols,
    foBanSymbols,
  };
  cachedAlgoCtxKey = key;
  return cachedAlgoCtx;
}

// ---------------------------------------------------------------------------
// Today's Live Market Regime Classifier
// ---------------------------------------------------------------------------
export function detectMarketRegime(
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
): MarketRegimeSnapshot {
  const views = getPanelSeriesViews(panel, feeds, universe);
  const { rose: adv, fell: dec } = marketBreadth({ panel, feeds, universe }).leading;
  let delivSum = 0;
  let delivCnt = 0;
  for (const sv of views.values()) {
    if (sv.delivPct && sv.delivPct > 0) {
      delivSum += sv.delivPct;
      delivCnt++;
    }
  }
  const total = Math.max(1, adv + dec);
  const breadthPct = Math.round((adv / total) * 100);
  const avgDelivPct = delivCnt > 0 ? Math.round((delivSum / delivCnt) * 10) / 10 : 48;

  const nifty = panel.indices?.['Nifty 50'];
  const niftyClose = nifty?.close || 0;
  const niftyChgPct = nifty?.chg ?? 0;
  const vixEntry = panel.indices?.['India VIX'];
  const vix = vixEntry?.close ?? null;

  let label = 'Rotational Tape';
  let tone: 'up' | 'down' | 'warn' = 'warn';
  let recommendedFamilies: AlgoFamilyId[] = [
    'STAT_OUTLIER',
    'STRUCTURAL_BREAK',
    'MICROSTRUCTURE',
    'TODAY_MARKET',
    'HURST_ENTROPY',
    'CROSS_ASSET_ALPHA',
  ];

  if ((vix != null && vix >= 18) || niftyChgPct <= -1.5) {
    label = 'High-Vol Stress & Tail Shock';
    tone = 'down';
    recommendedFamilies = ['TAIL_RISK', 'CROSS_ASSET_ALPHA', 'MICROSTRUCTURE', 'STRUCTURAL_BREAK', 'MEAN_REVERSION', 'TODAY_MARKET'];
  } else if (niftyChgPct <= -0.4 || breadthPct <= 40) {
    label = 'Risk-Off Pullback (Seek Decoupling & Stealth Absorption)';
    tone = 'down';
    recommendedFamilies = ['CROSS_ASSET_ALPHA', 'TODAY_MARKET', 'MICROSTRUCTURE', 'STRUCTURAL_BREAK', 'MEAN_REVERSION', 'TAIL_RISK'];
  } else if (niftyChgPct >= 0.6 && breadthPct >= 60) {
    label = 'Broad Risk-On Expansion (Breakouts & Persistence)';
    tone = 'up';
    recommendedFamilies = ['STRUCTURAL_BREAK', 'HURST_ENTROPY', 'TODAY_MARKET', 'MICROSTRUCTURE', 'MOMENTUM_BREAKOUT', 'STAT_OUTLIER'];
  } else if (Math.abs(niftyChgPct) <= 0.35 && (vix == null || vix < 14)) {
    label = 'Low-Vol Compression (Squeeze & Entropy Coils)';
    tone = 'warn';
    recommendedFamilies = ['VOLATILITY_REGIME', 'HURST_ENTROPY', 'MICROSTRUCTURE', 'TODAY_MARKET', 'STAT_OUTLIER', 'STRUCTURAL_BREAK'];
  }

  const vixStr = vix != null ? ` · India VIX ${vix.toFixed(1)}` : '';
  const summary = `Nifty 50 ${niftyClose ? niftyClose.toLocaleString('en-IN') : '—'} (${niftyChgPct >= 0 ? '+' : ''}${niftyChgPct.toFixed(2)}%) · Breadth ${breadthPct}% adv (${adv}↑ / ${dec}↓)${vixStr} · Avg Deliv ${avgDelivPct}%`;

  return {
    asOf: panel.asOf,
    label,
    tone,
    niftyClose,
    niftyChgPct,
    vix,
    advances: adv,
    declines: dec,
    breadthPct,
    avgDelivPct,
    summary,
    recommendedFamilies,
  };
}

// ---------------------------------------------------------------------------
// BM25-style Search & Query Intent Matcher across all 552 Algorithms
// ---------------------------------------------------------------------------
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_+.-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

const QUERY_SYNONYMS: Record<string, string[]> = {
  cusum: ['cusum', 'changepoint', 'structural', 'shift', 'break'],
  changepoint: ['cusum', 'ewma', 'welch', 'changepoint', 'regime-break'],
  structural: ['cusum', 'ewma', 'welch', 'structural', 'break'],
  hurst: ['hurst', 'fractal', 'persistence', 'anti-persistent', 'regime-flip'],
  entropy: ['entropy', 'bandt-pompe', 'predictable', 'chaos', 'fractal'],
  amihud: ['amihud', 'illiquidity', 'microstructure', 'impact', 'liquidity'],
  stealth: ['stealth', 'absorption', 'delivery', 'accumulation', 'silent'],
  accumulation: ['stealth', 'delivery', 'absorption', 'accumulation', 'institutional'],
  delivery: ['delivery', 'conviction', 'stealth', 'today', 'institutional'],
  today: ['today', 'delivery', 'turnover', 'live', 'rvol', 'stealth'],
  capm: ['capm', 'residual', 'alpha', 'idiosyncratic', 'beta', 'decoupling'],
  alpha: ['capm', 'residual', 'alpha', 'idiosyncratic', 'decoupling', 'rs'],
  decoupling: ['decoupling', 'corr-breakdown', 'capm', 'beta', 'down-day'],
  squeeze: ['squeeze', 'compression', 'bollinger', 'narrow-range', 'vol'],
  volatility: ['vol-expansion', 'vol-compression', 'garch', 'squeeze', 'vov'],
  reversion: ['ou', 'half-life', 'mean-reversion', 'oversold', 'rubber-band', 'rsi2'],
  ou: ['ou', 'half-life', 'stat-arb', 'mean-reversion'],
  statarb: ['ou', 'half-life', 'zscore', 'mad', 'mean-reversion', 'residual'],
  outlier: ['zscore', 'mad', 'iqr', 'outlier', 'tail', 'kurtosis'],
  zscore: ['zscore', 'mad', 'outlier', 'ewma', 'statistical'],
  tail: ['var', 'tail-risk', 'crash', 'drawdown', 'ulcer', 'kurtosis'],
  var: ['var', 'tail-risk', 'cvar', 'crash'],
  breakout: ['donchian', 'breakout', '52w', 'tsmom', 'cusum'],
  momentum: ['tsmom', 'momentum', 'ribbon', 'acceleration', 'hurst'],
  divergence: ['divergence', 'obv', 'rsi', 'macd', 'hidden'],
  streak: ['streak', 'exhaustion', 'post-shock', 'seasonality'],
  seasonality: ['seasonality', 'calendar', 'dow', 'expiry', 'sip'],
  bearish: ['bearish', 'distribution', 'crash', 'downside', 'var'],
  bullish: ['bullish', 'accumulation', 'breakout', 'upside', 'stealth'],
  short: ['bearish', 'distribution', 'overbought', 'exhaustion'],
  crash: ['tail-risk', 'var', 'drawdown', 'bearish', 'climax'],
  liquid: ['amihud', 'turnover', 'rvol', 'liquidity', 'microstructure'],
  volume: ['rvol', 'volume', 'climax', 'obv', 'absorption', 'turnover'],
};

export function searchAlgos(
  query: string,
  familyFilter?: AlgoFamilyId | 'ALL',
  natureFilter?: AlgoNature | 'ALL',
  limit = 60,
): AlgoSpec[] {
  const pool = ALGO_LIBRARY.filter((a) => {
    if (familyFilter && familyFilter !== 'ALL' && a.family !== familyFilter) return false;
    if (natureFilter && natureFilter !== 'ALL' && a.nature !== natureFilter) return false;
    return true;
  });

  const q = (query || '').trim().toLowerCase();
  if (!q) return pool.slice(0, limit);

  const rawTokens = tokenize(q);
  const expanded = new Set<string>(rawTokens);
  for (const t of rawTokens) {
    const syns = QUERY_SYNONYMS[t];
    if (syns) syns.forEach((s) => expanded.add(s));
  }

  const scored = pool.map((a) => {
    let s = 0;
    const idL = a.id.toLowerCase();
    const nameL = a.name.toLowerCase();
    const formL = a.formula.toLowerCase();
    const descL = a.description.toLowerCase();
    const famL = a.family.toLowerCase();
    const tagsSet = new Set(a.tags.map((t) => t.toLowerCase()));

    if (idL === q) s += 100;
    if (idL.includes(q)) s += 40;
    if (nameL.includes(q)) s += 30;

    for (const tok of expanded) {
      const isDirect = rawTokens.includes(tok);
      const w = isDirect ? 1 : 0.65;
      if (tagsSet.has(tok)) s += 12 * w;
      if (idL.includes(tok)) s += 9 * w;
      if (nameL.includes(tok)) s += 8 * w;
      if (formL.includes(tok)) s += 5 * w;
      if (descL.includes(tok)) s += 3 * w;
      if (famL.includes(tok)) s += 4 * w;
      if (a.nature === tok || a.direction === tok) s += 6 * w;
    }
    // Slight preference for non-static statistical/structural/microstructure/regime detectors unless user asks for patterns
    if (a.nature !== 'pattern') s += 0.5;
    return { a, s };
  });

  return scored
    .filter((x) => x.s > 0.6)
    .sort((x, y) => y.s - x.s)
    .slice(0, limit)
    .map((x) => x.a);
}

/**
 * Curated high-signal non-static flagship algorithms across every family
 * (guarantees default market-wide scans catch genuine statistical, structural, Hurst/entropy,
 * microstructure, today-delivery, and CAPM residual anomalies — NEVER static patterns alone!).
 */
export const FLAGSHIP_BY_FAMILY: Record<AlgoFamilyId, string[]> = {
  STAT_OUTLIER: ['stat_mad_up_60', 'stat_mad_dn_60', 'stat_z_up_20', 'stat_iqr_up_60', 'stat_fattail_pos_60'],
  STRUCTURAL_BREAK: ['break_cusum_up_60_k50', 'break_cusum_dn_60_k50', 'break_ewma_up_60_l15', 'break_welch_up_15_90'],
  VOLATILITY_REGIME: ['vol_expand_10_60', 'vol_bb_squeeze_20', 'vol_vov_spike_20', 'vol_nr_spring_7_up'],
  HURST_ENTROPY: ['hurst_flip_trend_48_192', 'hurst_trend_128', 'entropy_low_60', 'lomackinlay_vr_q5_120'],
  MICROSTRUCTURE: ['micro_stealth_accum_20', 'micro_amihud_absorb_20', 'micro_rvol_spike_20', 'micro_obv_div_bull_40'],
  TODAY_MARKET: ['today_stealth_deliv_d65_v12', 'today_deliv_accum_d65_v15', 'today_deliv_dist_d65_v15', 'today_churn_d30_v14_up'],
  CROSS_ASSET_ALPHA: ['capm_resid_up_60', 'corr_decouple_up_20_120', 'capm_alpha_top_60', 'capm_beta_high_60'],
  MOMENTUM_BREAKOUT: ['mom_tsmom_long_60', 'mom_donchian_up_55', 'mom_accel_up_20'],
  MEAN_REVERSION: ['mr_ou_oversold_60', 'mr_connors_rsi2_os', 'mr_rubberband_dn_20'],
  OSCILLATOR_DIVERGENCE: ['osc_rsi_div_bull_20', 'osc_macd_bull_12_26', 'osc_rsi_div_bear_20'],
  TAIL_RISK: ['tail_var99_breach_120', 'tail_right99_breach_120', 'tail_ulcer_stress_60'],
  SEASONALITY_STREAK: ['seas_streak_dn_5d', 'seas_postshock_cont_60', 'seas_cal_q4_dec_up'],
  VALUATION_EVENT: ['val_down_mkt_leader_20d', 'val_vcp_tight_base_20d', 'val_turnover_z_up_20', 'val_52w_discount_accum_30'],
};

/**
 * Deterministic Regime-Aware Selector:
 * Picks `maxAlgos` diverse, high-signal algorithms tailored to the query and today's live market regime.
 */
export function selectAlgosForQuery(
  query: string,
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
  maxAlgos = 10,
): { algos: AlgoSpec[]; mode: 'regime_auto' | 'query_matched'; rationale: string; regime: MarketRegimeSnapshot } {
  const regime = detectMarketRegime(panel, feeds, universe);
  const cleanQ = (query || '')
    .replace(/^\/?(anomalies|anomaly|algo|algos|scan|detect)\b/i, '')
    .replace(/\b(find|show|run|today|market|nse|bse|stocks?|anomalies|anomaly|algos?|algorithms?|detect|scan|for|on|in|me|the|all)\b/gi, ' ')
    .trim();

  // If user specified a descriptive quant intent (e.g. "stealth accumulation", "cusum breakout", "hurst mean reversion")
  if (cleanQ.length >= 2) {
    const matched = searchAlgos(cleanQ, 'ALL', 'ALL', 40);
    if (matched.length > 0) {
      // Diversify across families so we don't pick 10 nearly identical parameterizations of 1 algo
      const picked: AlgoSpec[] = [];
      const famCount = new Map<AlgoFamilyId, number>();
      for (const a of matched) {
        if (picked.length >= maxAlgos) break;
        const c = famCount.get(a.family) || 0;
        if (c < 3) {
          picked.push(a);
          famCount.set(a.family, c + 1);
        }
      }
      // Top up if needed
      for (const a of matched) {
        if (picked.length >= maxAlgos) break;
        if (!picked.some((p) => p.id === a.id)) picked.push(a);
      }
      return {
        algos: picked,
        mode: 'query_matched',
        rationale: `Matched "${cleanQ}" across ${ALGO_LIBRARY.length} detectors -> selected ${picked.length} non-static & regime-diverse algorithms.`,
        regime,
      };
    }
  }

  // Default: Regime-Aware Non-Static Anomaly Triage across top recommended families for today's tape
  const picked: AlgoSpec[] = [];
  const seen = new Set<string>();
  const addId = (id: string) => {
    if (seen.has(id) || picked.length >= maxAlgos) return;
    const spec = ALGO_BY_ID.get(id);
    if (spec) {
      picked.push(spec);
      seen.add(id);
    }
  };

  // Round-robin across regime-prioritized families first
  for (let round = 0; round < 3 && picked.length < maxAlgos; round++) {
    for (const fam of regime.recommendedFamilies) {
      const list = FLAGSHIP_BY_FAMILY[fam] || [];
      if (list[round]) addId(list[round]);
    }
  }
  // Ensure at least 1 Statistical Z, 1 Structural Break, 1 Hurst/Entropy, 1 Microstructure, 1 Today Delivery, 1 CAPM Residual
  for (const fam of ['STAT_OUTLIER', 'STRUCTURAL_BREAK', 'HURST_ENTROPY', 'MICROSTRUCTURE', 'TODAY_MARKET', 'CROSS_ASSET_ALPHA'] as AlgoFamilyId[]) {
    const list = FLAGSHIP_BY_FAMILY[fam];
    if (list[0]) addId(list[0]);
  }

  return {
    algos: picked.slice(0, maxAlgos),
    mode: 'regime_auto',
    rationale: `Today's regime (${regime.label}) -> auto-selected ${picked.length} multi-family detectors (CUSUM, MAD Z, Hurst/Entropy, Amihud/Stealth, Delivery, CAPM Residual).`,
    regime,
  };
}

// ---------------------------------------------------------------------------
// On-Edge LLM Dynamic Algorithm Selection (Tool-Choice Prompt + Parser)
// ---------------------------------------------------------------------------

/** Builds a compact, high-diversity shortlist of 24 algorithms for the on-edge LLM to inspect & pick from. */
export function buildLlmCandidatePool(
  query: string,
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
  poolSize = 24,
): { regime: MarketRegimeSnapshot; candidates: AlgoSpec[] } {
  const regime = detectMarketRegime(panel, feeds, universe);
  const candidates: AlgoSpec[] = [];
  const seen = new Set<string>();
  const push = (a: AlgoSpec | undefined) => {
    if (!a || seen.has(a.id) || candidates.length >= poolSize) return;
    seen.add(a.id);
    candidates.push(a);
  };

  // 1. Query-matched hits first (up to 12)
  const qClean = (query || '').trim();
  if (qClean) {
    const hits = searchAlgos(qClean, 'ALL', 'ALL', 20);
    const famUsed = new Map<AlgoFamilyId, number>();
    for (const h of hits) {
      if (candidates.length >= 12) break;
      const c = famUsed.get(h.family) || 0;
      if (c < 2) {
        push(h);
        famUsed.set(h.family, c + 1);
      }
    }
  }

  // 2. Regime-prioritized flagship non-static algos across all 12 families so the LLM has real statistical/structural/microstructure choices
  for (const fam of regime.recommendedFamilies) {
    for (const id of (FLAGSHIP_BY_FAMILY[fam] || []).slice(0, 2)) {
      push(ALGO_BY_ID.get(id));
    }
  }
  for (const fam of ALGO_FAMILIES) {
    const first = FLAGSHIP_BY_FAMILY[fam.id]?.[0];
    if (first) push(ALGO_BY_ID.get(first));
  }
  // Guarantee poolSize is filled with diverse non-static detectors if needed
  for (const a of ALGO_LIBRARY) {
    if (candidates.length >= poolSize) break;
    if (a.nature !== 'pattern') push(a);
  }

  return { regime, candidates };
}

/**
 * Compact prompt designed specifically for small on-edge LLMs (Qwen3.5 0.8B / Gemma 4 2B / LFM2.5)
 * to dynamically choose which quantitative anomaly detectors to execute on live NSE/BSE data.
 */
export function buildLlmAlgoSelectorPrompt(
  query: string,
  regime: MarketRegimeSnapshot,
  candidates: AlgoSpec[],
): { system: string; user: string } {
  const catalogLines = candidates
    .map((c) => `- ${c.id} [${c.nature}/${c.direction}] ${c.name}: ${c.formula}`)
    .join('\n');

  const system =
    'You are an institutional quantitative anomaly router operating on live NSE/BSE time-series data. ' +
    `Given the user request, today market regime, and candidate algorithms from our ${ALGO_LIBRARY.length}-algorithm library, ` +
    'choose 4 to 8 complementary algorithms (prefer statistical, structural-break, Hurst/entropy, microstructure, CAPM residual, and today delivery detectors over static chart patterns alone). ' +
    'Reply ONLY with strict JSON: {"selectedAlgos":["algo_id_1","algo_id_2",...],"rationale":"one short sentence explaining why these algos fit today regime and the query"}. No markdown outside JSON.';

  const user =
    `Date: ${regime.asOf}\n` +
    `Market Regime: ${regime.label} (${regime.summary})\n` +
    `User Query: ${query}\n\n` +
    `Candidate Algorithms (from ${ALGO_LIBRARY.length} total):\n${catalogLines}\n\n` +
    `Output JSON with 4 to 8 exact algo IDs from the list above:`;

  return { system, user };
}

/**
 * Robust parser for small on-edge LLM outputs (handles <think> blocks, fenced JSON, partial JSON,
 * or raw algo IDs mentioned in text) with guaranteed valid fallback.
 */
export function parseLlmAlgoSelection(
  rawText: string,
  fallbackIds: string[],
  maxAlgos = 8,
): { algoIds: string[]; rationale: string; usedLlmChoice: boolean } {
  const cleaned = (rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();

  const picked: string[] = [];
  const seen = new Set<string>();
  let rationale = '';

  const addValid = (id: unknown) => {
    if (typeof id !== 'string') return;
    const key = id.trim();
    if (ALGO_BY_ID.has(key) && !seen.has(key) && picked.length < maxAlgos) {
      seen.add(key);
      picked.push(key);
    }
  };

  // 1. Try direct JSON block extraction
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1)) as {
        selectedAlgos?: unknown[];
        algos?: unknown[];
        algorithms?: unknown[];
        rationale?: string;
        reason?: string;
      };
      const arr = parsed.selectedAlgos || parsed.algos || parsed.algorithms;
      if (Array.isArray(arr)) {
        for (const item of arr) addValid(item);
      }
      rationale = String(parsed.rationale || parsed.reason || '').trim();
    } catch {
      // Fall through to regex ID extraction
    }
  }

  // 2. Fallback: scan text for any exact algorithm IDs from our 552 catalog
  if (picked.length < 2 && cleaned.length > 0) {
    const idTokens = cleaned.match(/[a-z][a-z0-9_]{5,48}/g) || [];
    for (const tok of idTokens) addValid(tok);
  }

  if (picked.length >= 2) {
    return {
      algoIds: picked,
      rationale: rationale || `On-edge LLM selected ${picked.length} complementary anomaly algorithms for today's tape.`,
      usedLlmChoice: true,
    };
  }

  // 3. Safe fallback to regime/query selection
  const safe = fallbackIds.filter((id) => ALGO_BY_ID.has(id)).slice(0, maxAlgos);
  return {
    algoIds: safe,
    rationale: 'Fallback to regime-aware non-static selector (LLM JSON incomplete).',
    usedLlmChoice: false,
  };
}

// ---------------------------------------------------------------------------
// Live Market-Wide Multi-Algo Confluence Scanner (leading stocks in <60ms)
// ---------------------------------------------------------------------------
export function runMarketAnomalyScan(
  algoIds: string[],
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
  opts?: {
    selectionMode?: 'llm' | 'regime_auto' | 'query_matched' | 'explicit';
    selectionRationale?: string;
    maxStocksOut?: number;
    sectorFilter?: string;
  },
): MarketAnomalyScanReport {
  const t0 = performance.now();
  const algos = algoIds.map((id) => ALGO_BY_ID.get(id)).filter((a): a is AlgoSpec => Boolean(a));
  const regime = detectMarketRegime(panel, feeds, universe);
  const ctx = buildAlgoContext(panel, feeds);
  const views = getPanelSeriesViews(panel, feeds, universe);

  const sectorFilt = opts?.sectorFilter?.trim().toLowerCase();
  const targetViews: SeriesView[] = [];
  for (const sv of views.values()) {
    if (sectorFilt && !(sv.sector || '').toLowerCase().includes(sectorFilt)) continue;
    targetViews.push(sv);
  }

  const perStockHits = new Map<string, { sv: SeriesView; hits: AlgoHitItem[] }>();
  const algoStats: AlgoRunStat[] = [];
  const famCountMap = new Map<AlgoFamilyId, number>();
  let totalHits = 0;

  for (const algo of algos) {
    let hitCount = 0;
    let topSym: string | undefined;
    let topMetric: string | undefined;
    let topScore = 0;
    const famShort = ALGO_FAMILY_MAP[algo.family]?.short || algo.family;

    for (let i = 0; i < targetViews.length; i++) {
      const sv = targetViews[i];
      let res: AlgoEvalResult;
      try {
        res = algo.evaluate(sv, ctx);
      } catch {
        continue;
      }
      if (!res.triggered || !Number.isFinite(res.score)) continue;

      hitCount++;
      totalHits++;
      famCountMap.set(algo.family, (famCountMap.get(algo.family) || 0) + 1);
      if (res.score > topScore) {
        topScore = res.score;
        topSym = sv.sym;
        topMetric = res.metric;
      }

      let bucket = perStockHits.get(sv.sym);
      if (!bucket) {
        bucket = { sv, hits: [] };
        perStockHits.set(sv.sym, bucket);
      }
      bucket.hits.push({
        algoId: algo.id,
        algoName: algo.name,
        family: algo.family,
        familyShort: famShort,
        nature: algo.nature,
        direction: algo.direction,
        formula: algo.formula,
        score: res.score,
        zScore: Number.isFinite(res.zScore) ? res.zScore : 0,
        metric: res.metric,
        reason: res.reason,
      });
    }

    algoStats.push({ algo, hitCount, topSym, topMetric, topScore });
  }

  const stockHits: StockConfluenceHit[] = [];
  for (const { sv, hits } of perStockHits.values()) {
    hits.sort((a, b) => b.score - a.score);
    const uniqueFams = new Set(hits.map((h) => h.family));
    let bull = 0;
    let bear = 0;
    let maxAbsZ = 0;
    let signedMaxZ = 0;
    for (const h of hits) {
      if (h.direction === 'bullish') bull += h.score;
      else if (h.direction === 'bearish') bear += h.score;
      if (Math.abs(h.zScore) > maxAbsZ) {
        maxAbsZ = Math.abs(h.zScore);
        signedMaxZ = h.zScore;
      }
    }
    const bias: 'bullish' | 'bearish' | 'neutral' =
      bull > bear * 1.15 ? 'bullish' : bear > bull * 1.15 ? 'bearish' : 'neutral';

    // Multi-family confluence bonus: a stock firing Statistical + Microstructure + Structural Break ranks higher!
    const topAvg = meanArr(hits.slice(0, 3).map((h) => h.score));
    const confluenceBonus = Math.min(28, (hits.length - 1) * 7 + (uniqueFams.size - 1) * 6);
    const compositeScore = Math.round(clamp(topAvg * 0.78 + confluenceBonus, 1, 100));

    stockHits.push({
      sym: sv.sym,
      name: sv.name,
      sector: sv.sector || 'NSE Equity',
      close: sv.lastClose,
      dayChgPct: Math.round(sv.dayChgPct * 100) / 100,
      delivPct: sv.delivPct,
      valCr: Math.round(sv.lastValCr * 10) / 10,
      compositeScore,
      maxZ: Math.round(signedMaxZ * 100) / 100,
      bias,
      algoCount: hits.length,
      familyCount: uniqueFams.size,
      topReason: hits[0].reason,
      topMetric: hits[0].metric,
      hits,
    });
  }

  stockHits.sort((a, b) => b.compositeScore - a.compositeScore || b.algoCount - a.algoCount || Math.abs(b.maxZ) - Math.abs(a.maxZ));

  const maxOut = opts?.maxStocksOut ?? 35;
  const topStocks = stockHits.slice(0, maxOut);

  const familyCounts = Array.from(famCountMap.entries())
    .map(([family, hits]) => ({ family, short: ALGO_FAMILY_MAP[family]?.short || family, hits }))
    .sort((a, b) => b.hits - a.hits);

  const quadrantPoints = topStocks.slice(0, 26).map((s) => ({
    x: Math.round(s.dayChgPct * 100) / 100,
    y: s.compositeScore,
    label: s.sym,
    group: s.bias === 'bullish' ? 'Bullish Anomaly' : s.bias === 'bearish' ? 'Bearish / Risk' : 'Regime / Vol',
    size: Math.min(18, 6 + s.algoCount * 2.5),
  }));

  return {
    asOf: panel.asOf,
    regime,
    scannedStocks: targetViews.length,
    algosRun: algos,
    selectionMode: opts?.selectionMode || 'regime_auto',
    selectionRationale: opts?.selectionRationale || `Ran ${algos.length} quantitative anomaly detectors over ${targetViews.length} NSE stocks.`,
    totalHits,
    uniqueStocksHit: stockHits.length,
    stockHits: topStocks,
    algoStats: algoStats.sort((a, b) => b.hitCount - a.hitCount),
    familyCounts,
    quadrantPoints,
    ms: Math.round((performance.now() - t0) * 10) / 10,
  };
}

// ---------------------------------------------------------------------------
// Full 552-Algorithm Single-Stock Diagnostic Profiler (<25ms!)
// ---------------------------------------------------------------------------
export function runStockFullAnomalyProfile(
  sym: string,
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
): StockAnomalyProfile | null {
  const t0 = performance.now();
  const sv = getSingleSeriesView(sym, panel, feeds, universe);
  if (!sv) return null;

  const ctx = buildAlgoContext(panel, feeds);
  const hits: AlgoHitItem[] = [];
  const famMap = new Map<AlgoFamilyId, { count: number; topScore: number }>();
  const natMap = new Map<AlgoNature, number>();

  let bullishCount = 0;
  let bearishCount = 0;
  let neutralCount = 0;

  for (let i = 0; i < ALGO_LIBRARY.length; i++) {
    const algo = ALGO_LIBRARY[i];
    let res: AlgoEvalResult;
    try {
      res = algo.evaluate(sv, ctx);
    } catch {
      continue;
    }
    if (!res.triggered || !Number.isFinite(res.score)) continue;

    if (algo.direction === 'bullish') bullishCount++;
    else if (algo.direction === 'bearish') bearishCount++;
    else neutralCount++;

    const fPrev = famMap.get(algo.family) || { count: 0, topScore: 0 };
    famMap.set(algo.family, { count: fPrev.count + 1, topScore: Math.max(fPrev.topScore, res.score) });
    natMap.set(algo.nature, (natMap.get(algo.nature) || 0) + 1);

    hits.push({
      algoId: algo.id,
      algoName: algo.name,
      family: algo.family,
      familyShort: ALGO_FAMILY_MAP[algo.family]?.short || algo.family,
      nature: algo.nature,
      direction: algo.direction,
      formula: algo.formula,
      score: res.score,
      zScore: Number.isFinite(res.zScore) ? res.zScore : 0,
      metric: res.metric,
      reason: res.reason,
    });
  }

  hits.sort((a, b) => b.score - a.score || Math.abs(b.zScore) - Math.abs(a.zScore));

  const byFamily = Array.from(famMap.entries())
    .map(([family, v]) => ({ family, short: ALGO_FAMILY_MAP[family]?.short || family, count: v.count, topScore: v.topScore }))
    .sort((a, b) => b.count - a.count || b.topScore - a.topScore);

  const byNature = Array.from(natMap.entries())
    .map(([nature, count]) => ({ nature, count }))
    .sort((a, b) => b.count - a.count);

  const bias: 'bullish' | 'bearish' | 'neutral' =
    bullishCount > bearishCount * 1.25 ? 'bullish' : bearishCount > bullishCount * 1.25 ? 'bearish' : 'neutral';

  const top5Avg = hits.length > 0 ? meanArr(hits.slice(0, 5).map((h) => h.score)) : 0;
  const compositeScore = hits.length > 0 ? Math.round(clamp(top5Avg * 0.75 + Math.min(25, byFamily.length * 4), 1, 100)) : 0;

  let verdict = `Quiet tape — 0 of ${ALGO_LIBRARY.length} quantitative anomalies fired on ${sv.sym}.`;
  if (hits.length > 0) {
    const leadFams = byFamily.slice(0, 3).map((f) => `${f.short} (${f.count})`).join(', ');
    verdict = `${hits.length} of ${ALGO_LIBRARY.length} algorithms triggered across ${byFamily.length} quant families (${leadFams}) · Bias: ${bias.toUpperCase()} (${bullishCount}↑ / ${bearishCount}↓ / ${neutralCount}◦).`;
  }

  return {
    asOf: panel.asOf,
    sym: sv.sym,
    name: sv.name,
    sector: sv.sector || 'NSE Equity',
    close: sv.lastClose,
    dayChgPct: Math.round(sv.dayChgPct * 100) / 100,
    delivPct: sv.delivPct,
    valCr: Math.round(sv.lastValCr * 10) / 10,
    totalAlgosEvaluated: ALGO_LIBRARY.length,
    triggeredCount: hits.length,
    bullishCount,
    bearishCount,
    neutralCount,
    compositeScore,
    bias,
    verdict,
    byFamily,
    byNature,
    hits,
    ms: Math.round((performance.now() - t0) * 10) / 10,
  };
}

// ---------------------------------------------------------------------------
// Single Algorithm Execution (across the leading stocks or 1 specific stock)
// ---------------------------------------------------------------------------
export function runSingleAlgoScan(
  algoId: string,
  panel: MarketPanelData,
  feeds: LiveFeedsData | null,
  universe?: UniverseIndex | null,
  targetSym?: string,
): SingleAlgoScanReport | null {
  const t0 = performance.now();
  const algo = ALGO_BY_ID.get(algoId);
  if (!algo) return null;

  const ctx = buildAlgoContext(panel, feeds);
  const targets: SeriesView[] = [];
  if (targetSym) {
    const sv = getSingleSeriesView(targetSym, panel, feeds, universe);
    if (sv) targets.push(sv);
  } else {
    const views = getPanelSeriesViews(panel, feeds, universe);
    for (const sv of views.values()) targets.push(sv);
  }

  const hits: SingleAlgoScanReport['hits'] = [];
  for (const sv of targets) {
    let res: AlgoEvalResult;
    try {
      res = algo.evaluate(sv, ctx);
    } catch {
      continue;
    }
    if (targetSym || res.triggered) {
      hits.push({
        sym: sv.sym,
        name: sv.name,
        sector: sv.sector || 'NSE Equity',
        close: sv.lastClose,
        dayChgPct: Math.round(sv.dayChgPct * 100) / 100,
        delivPct: sv.delivPct,
        valCr: Math.round(sv.lastValCr * 10) / 10,
        result: res,
      });
    }
  }

  hits.sort((a, b) => b.result.score - a.result.score || Math.abs(b.result.zScore) - Math.abs(a.result.zScore));

  return {
    asOf: panel.asOf,
    algo,
    scannedStocks: targets.length,
    hits: hits.slice(0, 40),
    ms: Math.round((performance.now() - t0) * 10) / 10,
  };
}

/** Formats a concise grounded quant summary for on-edge LLM synthesis (NumberGuard-safe). */
export function summarizeAnomalyScanForLlm(report: MarketAnomalyScanReport): string {
  const lines = [
    `LIVE NSE ANOMALY SCAN (${report.asOf} · ${report.scannedStocks} stocks · ${report.algosRun.length} of ${ALGO_LIBRARY.length} algorithms executed):`,
    `Regime: ${report.regime.label} (${report.regime.summary})`,
    `Algorithms Chosen (${report.selectionMode}): ${report.algosRun.map((a) => `${a.id} [${a.nature}]`).join(', ')}`,
    `Rationale: ${report.selectionRationale}`,
    `Total Triggers: ${report.totalHits} across ${report.uniqueStocksHit} stocks`,
    `Top Confluence Anomalies:`,
  ];
  for (const s of report.stockHits.slice(0, 8)) {
    const deliv = s.delivPct ? ` · Deliv ${s.delivPct.toFixed(0)}%` : '';
    lines.push(
      `- ${s.sym} (₹${s.close.toFixed(2)}, ${s.dayChgPct >= 0 ? '+' : ''}${s.dayChgPct.toFixed(2)}%${deliv}): Score ${s.compositeScore}/100, ${s.algoCount} algos (${s.bias}) — ${s.topReason}`,
    );
  }
  return lines.join('\n');
}

export function getAlgoCatalogSummary(): {
  total: number;
  nonStaticCount: number;
  byFamily: { id: AlgoFamilyId; title: string; short: string; nature: AlgoNature; count: number; summary: string }[];
} {
  const counts = new Map<AlgoFamilyId, number>();
  let nonStaticCount = 0;
  for (const a of ALGO_LIBRARY) {
    counts.set(a.family, (counts.get(a.family) || 0) + 1);
    if (a.nature !== 'pattern') nonStaticCount++;
  }
  return {
    total: ALGO_LIBRARY.length,
    nonStaticCount,
    byFamily: ALGO_FAMILIES.map((f) => ({
      ...f,
      count: counts.get(f.id) || 0,
    })),
  };
}
