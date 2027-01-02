import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Cpu,
  Disc3,
  Filter,
  Play,
  Radar,
  Search,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import type { LiveFeedsData, MarketPanelData } from '../types';
import { ensureSymbolHistory, type UniverseIndex } from '../core/universeLoader';
import {
  ALGO_FAMILIES,
  ALGO_LIBRARY,
  type AlgoFamilyId,
  type AlgoNature,
} from '../core/algoLibrary';
import {
  getAlgoCatalogSummary,
  runMarketAnomalyScan,
  runStockFullAnomalyProfile,
  searchAlgos,
  selectAlgosForQuery,
  type StockAnomalyProfile,
} from '../core/algoRouter';
import { inr, pct } from '../term/format';
import { track } from '../core/telemetry';
import { useDialog } from './useDialog';

export type AlgoLabTab = 'live' | 'stock' | 'catalog';

interface AlgoLabModalProps {
  panel: MarketPanelData | null;
  feeds: LiveFeedsData | null;
  universe?: UniverseIndex | null;
  llmReady?: boolean;
  llmModelName?: string;
  initialTab?: AlgoLabTab;
  onRunCommand: (cmd: string) => void;
  onTickerClick?: (ticker: string, anchor?: { x: number; y: number }) => void;
  onClose: () => void;
}

const NATURES: { id: AlgoNature | 'ALL'; label: string }[] = [
  { id: 'ALL', label: 'All Natures' },
  { id: 'statistical', label: 'Statistical' },
  { id: 'structural', label: 'Structural Break' },
  { id: 'microstructure', label: 'Microstructure' },
  { id: 'regime', label: 'Regime / Fractal' },
  { id: 'cross_asset', label: 'CAPM / Cross-Asset' },
  { id: 'pattern', label: 'Momentum / Pattern' },
];

const QUICK_AI_PROMPTS = [
  { label: 'Stealth Institutional Accumulation', prompt: 'find stealth institutional accumulation and delivery anomalies today' },
  { label: 'CUSUM Structural Breaks & Amihud Shocks', prompt: 'detect Page CUSUM structural breaks and Amihud liquidity shocks on NSE' },
  { label: 'Hurst Regime Flips & Low Entropy', prompt: 'scan Hurst fractal regime flips and low permutation entropy coils' },
  { label: 'CAPM Decoupling Alpha Winners', prompt: 'find CAPM idiosyncratic residual decoupling winners today' },
  { label: 'OU Half-Life Stat-Arb Reversion', prompt: 'detect Ornstein-Uhlenbeck fast mean reversion stat-arb anomalies' },
  { label: 'Tail Risk VaR & Drawdown Shocks', prompt: 'scan historical VaR tail risk breaches and volatility expansion shocks' },
];

const QUICK_STOCKS = ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'MCX', 'ICICIBANK', 'TRENT', '20MICRONS'];

export const AlgoLabModal: React.FC<AlgoLabModalProps> = ({
  panel,
  feeds,
  universe,
  llmReady,
  llmModelName,
  initialTab = 'live',
  onRunCommand,
  onTickerClick,
  onClose,
}) => {
  const dialog = useDialog('Anomaly detectors');
  const [tab, setTab] = useState<AlgoLabTab>(initialTab);
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState<AlgoFamilyId | 'ALL'>('ALL');
  const [nature, setNature] = useState<AlgoNature | 'ALL'>('ALL');
  const [limit, setLimit] = useState(48);

  const [stockInput, setStockInput] = useState('BSE');
  const [activeSym, setActiveSym] = useState('BSE');
  const [stockLoading, setStockLoading] = useState(false);
  const [stockTick, setStockTick] = useState(0);

  const catalogSummary = useMemo(() => getAlgoCatalogSummary(), []);

  // Tab 1: Live multi-family non-static scan over today's leading NSE stocks
  const liveReport = useMemo(() => {
    if (!panel) return null;
    const sel = selectAlgosForQuery('', panel, feeds, universe, 10);
    return runMarketAnomalyScan(
      sel.algos.map((a) => a.id),
      panel,
      feeds,
      universe,
      { selectionMode: sel.mode, selectionRationale: sel.rationale, maxStocksOut: 24 },
    );
  }, [panel, feeds, universe]);

  // Tab 2: Full 552-Algo single-stock profile
  const stockProfile: StockAnomalyProfile | null = useMemo(() => {
    if (!panel || !activeSym) return null;
    void stockTick;
    return runStockFullAnomalyProfile(activeSym, panel, feeds, universe);
  }, [panel, feeds, universe, activeSym, stockTick]);

  const inspectStock = async (raw: string) => {
    const clean = raw.trim().replace(/^@/, '').toUpperCase();
    if (!clean || !panel) return;
    setStockInput(clean);
    setStockLoading(true);
    try {
      await ensureSymbolHistory(clean, panel);
    } finally {
      setStockLoading(false);
      setActiveSym(clean);
      setStockTick((n) => n + 1);
      setTab('stock');
    }
  };

  // Tab 3: Filtered catalog of all 552 algorithms
  const filteredAlgos = useMemo(
    () => searchAlgos(query, family, nature, ALGO_LIBRARY.length),
    [query, family, nature],
  );
  const visibleAlgos = useMemo(() => filteredAlgos.slice(0, limit), [filteredAlgos, limit]);

  const launch = (cmd: string) => {
    onClose();
    onRunCommand(cmd);
  };

  return (
    <div className="kp-modal-backdrop" onClick={onClose}>
      <div {...dialog} className="kp-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="kp-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Radar size={18} className="tone-up" />
            <div>
              <div className="kp-modal-title">
                {catalogSummary.total}-Algo Quantitative &amp; Time-Series Anomaly Lab
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                {catalogSummary.nonStaticCount} non-static statistical, structural-break, Hurst/entropy, microstructure &amp; CAPM detectors · 100% browser-local
              </div>
            </div>
          </div>
          <button type="button" className="kp-icon-btn" onClick={onClose} aria-label="Close algo lab">
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '10px 18px 0', borderBottom: '1px solid var(--kp-hairline)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={`kp-tab-btn ${tab === 'live' ? 'active' : ''}`} onClick={() => { setTab('live'); track('algo_lab_interact', { tab: 'live' }); }}>
            <Sparkles size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            Today&rsquo;s Live Scan ({liveReport?.uniqueStocksHit ?? '—'})
          </button>
          <button type="button" className={`kp-tab-btn ${tab === 'stock' ? 'active' : ''}`} onClick={() => { setTab('stock'); track('algo_lab_interact', { tab: 'stock' }); }}>
            <Target size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            {ALGO_LIBRARY.length}-Algo Stock Profiler ({activeSym})
          </button>
          <button type="button" className={`kp-tab-btn ${tab === 'catalog' ? 'active' : ''}`} onClick={() => { setTab('catalog'); track('algo_lab_interact', { tab: 'catalog' }); }}>
            <Cpu size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            All {catalogSummary.total} Algorithms ({ALGO_FAMILIES.length} Families)
          </button>
        </div>

        <div className="kp-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* ==================== TAB 1: TODAY'S LIVE MULTI-FAMILY ANOMALY SCAN ==================== */}
          {tab === 'live' && (
            <>
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'var(--kp-well)',
                  border: '1px solid var(--kp-hairline-strong)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className={`kp-badge ${liveReport?.regime.tone || 'blue'}`}>
                      {liveReport?.regime.label || 'Loading Regime…'}
                    </span>
                    <span className="kp-badge violet">
                      {llmReady ? `AI Selector Active · ${llmModelName || 'On-Edge LLM'}` : 'Regime Auto Selector Ready'}
                    </span>
                    {liveReport && (
                      <span className="mono" style={{ fontSize: 11, color: 'var(--kp-text-3)' }}>
                        {liveReport.asOf} · {liveReport.scannedStocks} NSE stocks · {liveReport.ms.toFixed(0)} ms
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--kp-text-2)', marginTop: 6 }}>
                    {liveReport?.regime.summary || 'Load NSE 3Y panel to scan live market anomalies.'}
                  </div>
                </div>
                <button
                  type="button"
                  className="kp-primary-btn"
                  onClick={() => launch('/anomalies')}
                  style={{ whiteSpace: 'nowrap', padding: '7px 14px', fontSize: 12.5 }}
                >
                  Open the Full Scan <ArrowRight size={13} />
                </button>
              </div>

              {/* LLM Dynamic Selection Prompts */}
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--kp-text-3)', marginBottom: 7 }}>
                  {llmReady
                    ? `Ask ${llmModelName || 'On-Edge LLM'} to Dynamically Pick Algorithms from ${ALGO_LIBRARY.length} Detectors`
                    : 'Run Dynamic Non-Static Anomaly Hunts (Auto-upgrades to LLM Selection when Qwen3.5 / Gemma 4 is loaded)'}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {QUICK_AI_PROMPTS.map((q) => (
                    <button
                      key={q.label}
                      type="button"
                      className="kp-stage-tab"
                      onClick={() => launch(q.prompt)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    >
                      <Sparkles size={11} className="tone-violet" />
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Live Multi-Algo Confluence Hits */}
              {liveReport && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--kp-text-1)' }}>
                      Top Multi-Algo Confluence Anomalies ({liveReport.totalHits} hits across {liveReport.uniqueStocksHit} stocks)
                    </div>
                    <span style={{ fontSize: 11, color: 'var(--kp-text-3)' }}>
                      Click any ticker to run all {catalogSummary.total} algos on it
                    </span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(265px, 1fr))', gap: 8 }}>
                    {liveReport.stockHits.slice(0, 12).map((s) => (
                      <div
                        key={s.sym}
                        style={{
                          padding: '10px 12px',
                          borderRadius: 11,
                          background: 'var(--kp-surface-2, var(--kp-well))',
                          border: '1px solid var(--kp-hairline)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <button
                              type="button"
                              className="kp-wheel-chip"
                              style={{ fontSize: 13.5, fontWeight: 700 }}
                              title={`Spin 360° Radial Wheel for ${s.sym}`}
                              onClick={(e) => {
                                onClose();
                                onTickerClick?.(s.sym, { x: e.clientX, y: e.clientY });
                              }}
                            >
                              <Disc3 size={12} className="kp-wheel-chip-ico" />
                              <span>{s.sym}</span>
                            </button>
                            <span className={`kp-badge ${s.bias === 'bullish' ? 'up' : s.bias === 'bearish' ? 'down' : 'blue'}`} style={{ fontSize: 10 }}>
                              {s.compositeScore}/100
                            </span>
                          </div>
                          <span className={`mono ${s.dayChgPct >= 0 ? 'tone-up' : 'tone-down'}`} style={{ fontSize: 12, fontWeight: 600 }}>
                            {inr(s.close)} ({pct(s.dayChgPct)})
                          </span>
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--kp-text-2)', lineHeight: 1.4 }}>
                          <strong style={{ color: 'var(--kp-text-1)' }}>{s.topMetric}</strong> · {s.topReason}
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: 4 }}>
                          <span style={{ fontSize: 10.5, color: 'var(--kp-text-3)' }}>
                            {s.algoCount} algos · {s.familyCount} families{s.delivPct ? ` · Deliv ${s.delivPct.toFixed(0)}%` : ''}
                          </span>
                          <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                            <button
                              type="button"
                              className="kp-try-chip"
                              style={{ padding: '4px 8px', fontSize: 11, whiteSpace: 'nowrap' }}
                              onClick={() => inspectStock(s.sym)}
                            >
                              {ALGO_LIBRARY.length}-Profile
                            </button>
                            <button
                              type="button"
                              className="kp-try-chip"
                              style={{ padding: '4px 8px', fontSize: 11, whiteSpace: 'nowrap', color: 'var(--kp-lime, #c7f984)' }}
                              onClick={() => launch(`/anomalies ${s.sym}`)}
                            >
                              Card →
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* ==================== TAB 2: FULL 552-ALGO SINGLE-STOCK PROFILER ==================== */}
          {tab === 'stock' && (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    inspectStock(stockInput);
                  }}
                  style={{ display: 'flex', gap: 8, flex: '1 1 260px' }}
                >
                  <div style={{ position: 'relative', flex: 1 }}>
                    <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--kp-text-3)' }} />
                    <input
                      value={stockInput}
                      onChange={(e) => setStockInput(e.target.value.toUpperCase())}
                      placeholder="Enter any of 3,450 NSE tickers (e.g. BSE, RELIANCE, 20MICRONS, MCX)..."
                      style={{
                        width: '100%',
                        padding: '8px 12px 8px 34px',
                        borderRadius: 999,
                        border: '1px solid var(--kp-hairline-strong)',
                        background: 'var(--kp-well)',
                        fontSize: 13,
                        outline: 'none',
                      }}
                    />
                  </div>
                  <button
                    type="submit"
                    className="kp-primary-btn"
                    disabled={stockLoading}
                    style={{ whiteSpace: 'nowrap', padding: '7px 14px', fontSize: 12.5 }}
                  >
                    <Play size={12} /> {stockLoading ? 'Loading Shard…' : `Run All ${catalogSummary.total} Algos`}
                  </button>
                </form>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  {QUICK_STOCKS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`kp-stage-tab ${activeSym === s ? 'active' : ''}`}
                      onClick={() => inspectStock(s)}
                      style={{ fontSize: 11, padding: '4px 9px' }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              {stockProfile ? (
                <>
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: 12,
                      background: 'var(--kp-well)',
                      border: '1px solid var(--kp-hairline-strong)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 10,
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 15 }}>{stockProfile.name} ({stockProfile.sym})</strong>
                        <span className={`mono ${stockProfile.dayChgPct >= 0 ? 'tone-up' : 'tone-down'}`} style={{ fontSize: 13, fontWeight: 700 }}>
                          {inr(stockProfile.close)} ({pct(stockProfile.dayChgPct)})
                        </span>
                        <span className={`kp-badge ${stockProfile.bias === 'bullish' ? 'up' : stockProfile.bias === 'bearish' ? 'down' : 'blue'}`}>
                          {stockProfile.triggeredCount} / {stockProfile.totalAlgosEvaluated} Fired · {stockProfile.bias.toUpperCase()}
                        </span>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--kp-text-3)' }}>
                          {stockProfile.ms.toFixed(1)} ms · {stockProfile.asOf}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--kp-text-2)', marginTop: 5 }}>
                        {stockProfile.verdict}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="kp-try-chip"
                      style={{ whiteSpace: 'nowrap', padding: '6px 12px', fontSize: 12 }}
                      onClick={() => launch(`/anomalies ${stockProfile.sym}`)}
                    >
                      Open in Terminal <ArrowRight size={13} />
                    </button>
                  </div>

                  {stockProfile.byFamily.length > 0 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {stockProfile.byFamily.map((f) => (
                        <span key={f.family} className="kp-badge violet" style={{ fontSize: 11 }}>
                          {f.short}: {f.count}
                        </span>
                      ))}
                    </div>
                  )}

                  {stockProfile.hits.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 360, overflowY: 'auto', paddingRight: 4 }}>
                      {stockProfile.hits.slice(0, 40).map((h) => (
                        <div
                          key={h.algoId}
                          style={{
                            padding: '9px 12px',
                            borderRadius: 10,
                            background: 'var(--kp-surface-2, var(--kp-well))',
                            border: '1px solid var(--kp-hairline)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 10,
                            flexWrap: 'wrap',
                          }}
                        >
                          <div style={{ flex: '1 1 320px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: 12.5 }}>{h.algoName}</strong>
                              <span className="kp-badge violet" style={{ fontSize: 9.5 }}>{h.familyShort}</span>
                              <span className={`kp-badge ${h.direction === 'bullish' ? 'up' : h.direction === 'bearish' ? 'down' : 'blue'}`} style={{ fontSize: 9.5 }}>
                                {h.metric} · {h.score}/100
                              </span>
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--kp-text-2)', marginTop: 3 }}>{h.reason}</div>
                            <div className="mono" style={{ fontSize: 10.5, color: 'var(--kp-text-3)', marginTop: 2 }}>{h.formula}</div>
                          </div>
                          <button
                            type="button"
                            className="kp-try-chip"
                            style={{ fontSize: 11, whiteSpace: 'nowrap', padding: '5px 10px' }}
                            onClick={() => launch(`/runalgo ${h.algoId}`)}
                          >
                            Scan the Leading Stocks →
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div style={{ padding: 16, borderRadius: 10, background: 'var(--kp-well)', fontSize: 12.5, color: 'var(--kp-text-2)' }}>
                      0 of {stockProfile.totalAlgosEvaluated} anomaly detectors fired on {stockProfile.sym} on {stockProfile.asOf} — trading inside normal statistical bounds.
                    </div>
                  )}
                </>
              ) : (
                <div style={{ padding: 16, borderRadius: 10, background: 'var(--kp-well)', fontSize: 12.5, color: 'var(--kp-text-2)' }}>
                  No 3-year NSE price history found for &ldquo;{activeSym}&rdquo;. Try an NSE ticker like BSE, RELIANCE, HDFCBANK, TCS, or 20MICRONS.
                </div>
              )}
            </>
          )}

          {/* ==================== TAB 3: BROWSE ALL 552 ALGORITHMS ==================== */}
          {tab === 'catalog' && (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <div style={{ position: 'relative', flex: '1 1 240px' }}>
                  <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--kp-text-3)' }} />
                  <input
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setLimit(48);
                    }}
                    placeholder={`Search ${ALGO_LIBRARY.length} algos: CUSUM, Hurst, valuation stretch, PEAD, VCP, Amihud, stealth delivery, CAPM residual, VaR...`}
                    style={{
                      width: '100%',
                      padding: '8px 12px 8px 34px',
                      borderRadius: 999,
                      border: '1px solid var(--kp-hairline-strong)',
                      background: 'var(--kp-well)',
                      fontSize: 13,
                      outline: 'none',
                    }}
                  />
                </div>
                <span className="kp-badge blue tabular">
                  {visibleAlgos.length} / {filteredAlgos.length} algos
                </span>
              </div>

              {/* Nature Filter */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <Filter size={12} style={{ color: 'var(--kp-text-3)' }} />
                {NATURES.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className={`kp-stage-tab ${nature === n.id ? 'active' : ''}`}
                    style={{ fontSize: 11, padding: '3px 9px' }}
                    onClick={() => {
                      setNature(n.id);
                      setLimit(48);
                    }}
                  >
                    {n.label}
                  </button>
                ))}
              </div>

              {/* 12 Quant Family Filter Pills */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                <button
                  type="button"
                  className={`kp-stage-tab ${family === 'ALL' ? 'active' : ''}`}
                  style={{ fontSize: 11, padding: '4px 9px' }}
                  onClick={() => {
                    setFamily('ALL');
                    setLimit(48);
                  }}
                >
                  All ({catalogSummary.total})
                </button>
                {catalogSummary.byFamily.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`kp-stage-tab ${family === f.id ? 'active' : ''}`}
                    style={{ fontSize: 11, padding: '4px 9px' }}
                    onClick={() => {
                      setFamily(f.id);
                      setLimit(60);
                    }}
                  >
                    {f.short} ({f.count})
                  </button>
                ))}
              </div>

              {/* Algorithm Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 8, maxHeight: 370, overflowY: 'auto', paddingRight: 4 }}>
                {visibleAlgos.map((a) => (
                  <div
                    key={a.id}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 11,
                      background: 'var(--kp-surface-2, var(--kp-well))',
                      border: '1px solid var(--kp-hairline)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                      <strong style={{ fontSize: 12.5, lineHeight: 1.3 }}>{a.name}</strong>
                      <span className={`kp-badge ${a.direction === 'bullish' ? 'up' : a.direction === 'bearish' ? 'down' : 'blue'}`} style={{ fontSize: 9.5, flexShrink: 0 }}>
                        {a.nature}
                      </span>
                    </div>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--kp-accent, #c7f984)' }}>
                      {a.formula}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--kp-text-2)', lineHeight: 1.35 }}>
                      {a.description}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: 4 }}>
                      <span className="mono" style={{ fontSize: 10, color: 'var(--kp-text-3)' }}>
                        {a.id} · {a.window}D
                      </span>
                      <button
                        type="button"
                        className="kp-try-chip"
                        style={{ padding: '4px 10px', fontSize: 11, whiteSpace: 'nowrap', color: 'var(--kp-lime, #c7f984)' }}
                        onClick={() => launch(`/runalgo ${a.id}`)}
                      >
                        <Activity size={11} /> Run Live →
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {visibleAlgos.length < filteredAlgos.length && (
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="kp-try-chip"
                    style={{ padding: '8px 16px', fontSize: 12 }}
                    onClick={() => setLimit((n) => n + 60)}
                  >
                    Load +60 More ({filteredAlgos.length - visibleAlgos.length} remaining across {ALGO_FAMILIES.length} families)
                  </button>
                  <button
                    type="button"
                    className="kp-try-chip"
                    style={{ padding: '8px 16px', fontSize: 12 }}
                    onClick={() => setLimit(filteredAlgos.length)}
                  >
                    Show All {filteredAlgos.length}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
