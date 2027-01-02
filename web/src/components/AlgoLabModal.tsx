import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Cpu, Play, Radar, Search, Target, X } from 'lucide-react';
import type { LiveFeedsData, MarketPanelData } from '../types';
import { ensureSymbolHistory, type UniverseIndex } from '../core/universeLoader';
import { ALGO_LIBRARY, type AlgoDirection, type AlgoFamilyId } from '../core/algoLibrary';
import {
  getAlgoCatalogSummary,
  matchAlgos,
  runMarketAnomalyScan,
  runStockFullAnomalyProfile,
  selectAlgosForQuery,
} from '../core/algoRouter';
import { stocksIn } from '../core/stockLookup';
import type { StockOntology } from '../core/stockOntology';
import { inr, pct } from '../term/format';
import { niceDate } from '../term/kit';
import { track } from '../core/telemetry';
import { useDialog } from './useDialog';

export type AlgoLabTab = 'live' | 'stock' | 'catalog';

interface AlgoLabModalProps {
  panel: MarketPanelData | null;
  feeds: LiveFeedsData | null;
  universe?: UniverseIndex | null;
  ontology: StockOntology;
  llmReady?: boolean;
  llmModelName?: string;
  initialTab?: AlgoLabTab;
  onRunCommand: (cmd: string) => void;
  onClose: () => void;
}

const DIRECTIONS: { id: AlgoDirection | 'ALL'; label: string; tone: string }[] = [
  { id: 'ALL', label: 'Any direction', tone: '' },
  { id: 'bullish', label: 'Read as a rise', tone: 'up' },
  { id: 'bearish', label: 'Read as a fall', tone: 'down' },
  { id: 'neutral', label: 'Neither', tone: 'blue' },
];
const directionOf = (d: AlgoDirection) => DIRECTIONS.find((x) => x.id === d)!;

const KINDS_OF_SCAN = ['high delivery', 'change of pace', 'moves the Nifty does not explain', 'volatility squeeze', 'heavy volume', 'new high', 'sharp falls', 'mean reversion'];
const QUICK_STOCKS = ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'MCX', 'ICICIBANK', 'TRENT', '20MICRONS'];

const BOX: React.CSSProperties = { padding: '10px 12px', borderRadius: 11, background: 'var(--kp-surface-2, var(--kp-well))', border: '1px solid var(--kp-hairline)' };
const HEAD_BOX: React.CSSProperties = { padding: '12px 14px', borderRadius: 12, background: 'var(--kp-well)', border: '1px solid var(--kp-hairline-strong)', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 };
const INPUT: React.CSSProperties = { width: '100%', padding: '8px 12px 8px 34px', borderRadius: 999, border: '1px solid var(--kp-hairline-strong)', background: 'var(--kp-well)', fontSize: 13, outline: 'none' };
const SMALL: React.CSSProperties = { fontSize: 11, padding: '4px 9px' };

const SearchIcon = () => <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--kp-text-3)' }} />;

const RunButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button type="button" className="kp-try-chip kp-lime-text" style={{ padding: '4px 10px', fontSize: 11, whiteSpace: 'nowrap', flexShrink: 0 }} onClick={onClick}>
    {children}
  </button>
);

export const AlgoLabModal: React.FC<AlgoLabModalProps> = ({ panel, feeds, universe, ontology, llmReady, llmModelName, initialTab = 'live', onRunCommand, onClose }) => {
  const dialog = useDialog('Anomaly detectors');
  const [tab, setTab] = useState<AlgoLabTab>(initialTab);
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState<AlgoFamilyId | 'ALL'>('ALL');
  const [direction, setDirection] = useState<AlgoDirection | 'ALL'>('ALL');
  const [limit, setLimit] = useState(48);

  const [stockInput, setStockInput] = useState('BSE');
  const [activeSym, setActiveSym] = useState('BSE');
  const [notFound, setNotFound] = useState('');
  const [stockLoading, setStockLoading] = useState(false);
  const [stockTick, setStockTick] = useState(0);

  const { total, byFamily } = useMemo(() => getAlgoCatalogSummary(), []);

  const scan = useMemo(() => {
    if (!panel) return null;
    const sel = selectAlgosForQuery('', panel, feeds, universe);
    return runMarketAnomalyScan(sel.algos.map((a) => a.id), panel, feeds, universe, { selectionMode: sel.mode, selectionRationale: sel.rationale });
  }, [panel, feeds, universe]);

  // stockTick: the price history of a smaller stock is added to the panel after it is chosen.
  const profile = useMemo(() => (panel && activeSym ? runStockFullAnomalyProfile(activeSym, panel, feeds, universe) : null), [panel, feeds, universe, activeSym, stockTick]);

  /** Takes a code, a BSE number or a company name. */
  const inspectStock = async (typed: string) => {
    if (!typed.trim() || !panel) return;
    const sym = stocksIn(typed.trim().replace(/^@/, ''), { panel, universe, ontology }).symbols[0];
    setTab('stock');
    if (!sym) {
      setNotFound(typed.trim());
      return;
    }
    setNotFound('');
    setStockInput(sym);
    setStockLoading(true);
    try {
      await ensureSymbolHistory(sym, panel);
    } finally {
      setStockLoading(false);
      setActiveSym(sym);
      setStockTick((n) => n + 1);
    }
  };

  const found = useMemo(() => {
    const { algos, unknown } = query.trim() ? matchAlgos(query) : { algos: ALGO_LIBRARY, unknown: [] };
    return { unknown, algos: algos.filter((a) => (family === 'ALL' || a.family === family) && (direction === 'ALL' || a.direction === direction)) };
  }, [query, family, direction]);
  const shown = found.algos.slice(0, limit);
  useEffect(() => setLimit(48), [query, family, direction]);

  const launch = (cmd: string) => {
    onClose();
    onRunCommand(cmd);
  };
  const open = (id: AlgoLabTab) => {
    setTab(id);
    track('algo_lab_interact', { tab: id });
  };

  return (
    <div className="kp-modal-backdrop" onClick={onClose}>
      <div {...dialog} className="kp-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="kp-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <Radar size={18} className="tone-up" style={{ flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <div className="kp-modal-title">{total} anomaly detectors</div>
              <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                Each is one rule on closing prices, volume, delivery or the Nifty 50, worked out in your browser
              </div>
            </div>
          </div>
          <button type="button" className="kp-icon-btn" onClick={onClose} aria-label="Close the detectors">
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '10px 18px 0', borderBottom: '1px solid var(--kp-hairline)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {([['live', Radar, `Market scan (${scan?.uniqueStocksHit ?? '—'})`], ['stock', Target, `One stock (${activeSym})`], ['catalog', Cpu, `All ${total} detectors`]] as const).map(([id, Icon, label]) => (
            <button key={id} type="button" className={`kp-tab-btn ${tab === id ? 'active' : ''}`} onClick={() => open(id)}>
              <Icon size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
              {label}
            </button>
          ))}
        </div>

        <div className="kp-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* ==================== The standard scan of the leading stocks ==================== */}
          {tab === 'live' && !scan && <div className="kp-note">The price history has not loaded yet.</div>}
          {tab === 'live' && scan && (
            <>
              <div style={HEAD_BOX}>
                <div style={{ flex: '1 1 260px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13.5 }}>
                      {scan.uniqueStocksHit} of {scan.scannedStocks} leading NSE stocks did something unusual on {niceDate(scan.asOf)}
                    </strong>
                    <span className={`kp-badge ${scan.regime.tone}`}>{scan.regime.label}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--kp-text-2)', marginTop: 5 }}>{scan.selectionRationale}</div>
                </div>
                <button type="button" className="kp-primary-btn" onClick={() => launch('/anomalies')} style={{ whiteSpace: 'nowrap', padding: '7px 14px', fontSize: 12.5 }}>
                  Open in the chat <ArrowRight size={13} />
                </button>
              </div>

              <div>
                <div style={{ fontSize: 12, color: 'var(--kp-text-3)', marginBottom: 7 }}>
                  Or scan for one thing{llmReady ? `. Ask in your own words in the chat and ${llmModelName || 'the AI model'} picks the detectors` : ''}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {KINDS_OF_SCAN.map((words) => (
                    <button key={words} type="button" className="kp-stage-tab" onClick={() => launch(`/anomalies ${words}`)}>
                      {words.replace(/^./, (c) => c.toUpperCase())}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                  <strong style={{ fontSize: 12 }}>
                    {scan.stockHits.length > 12 ? `The first 12 of ${scan.stockHits.length}, most kinds of signal first` : 'Most kinds of signal first'}
                  </strong>
                  <span style={{ fontSize: 11, color: 'var(--kp-text-3)' }}>Tap a stock to run all {total} detectors on it</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(265px, 100%), 1fr))', gap: 8 }}>
                  {scan.stockHits.slice(0, 12).map((s) => (
                    <div key={s.sym} style={{ ...BOX, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <button type="button" className="kp-wheel-chip" style={{ fontSize: 13, fontWeight: 700, flexShrink: 0 }} onClick={() => inspectStock(s.sym)}>
                          {s.sym}
                        </button>
                        <span className={`mono ${s.dayChgPct >= 0 ? 'tone-up' : 'tone-down'}`} style={{ fontSize: 12, fontWeight: 600, textAlign: 'right' }}>
                          {inr(s.close)} ({pct(s.dayChgPct)})
                        </span>
                      </div>
                      {s.hits.slice(0, 3).map((h) => (
                        <div key={h.algoId} style={{ fontSize: 11.5, color: 'var(--kp-text-2)', lineHeight: 1.4 }}>
                          {h.algoName} <span className={`mono tone-${directionOf(h.direction).tone}`}>{h.metric}</span>
                        </div>
                      ))}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: 4, gap: 8 }}>
                        <span style={{ fontSize: 10.5, color: 'var(--kp-text-3)' }}>
                          {[s.volTimes != null && `${s.volTimes.toFixed(1)}× usual volume`, s.delivPct ? `${s.delivPct.toFixed(0)}% delivered` : ''].filter(Boolean).join(' · ')}
                        </span>
                        <RunButton onClick={() => launch(`/anomalies ${s.sym}`)}>Open in the chat</RunButton>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* ==================== Every detector on one stock ==================== */}
          {tab === 'stock' && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void inspectStock(stockInput);
                }}
                style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
              >
                <div style={{ position: 'relative', flex: '1 1 220px' }}>
                  <SearchIcon />
                  <input value={stockInput} onChange={(e) => setStockInput(e.target.value)} placeholder="Company name, NSE code or BSE number" aria-label="Stock to check" style={INPUT} />
                </div>
                <button type="submit" className="kp-primary-btn" disabled={stockLoading} style={{ whiteSpace: 'nowrap', padding: '7px 14px', fontSize: 12.5 }}>
                  <Play size={12} /> {stockLoading ? 'Loading prices…' : `Run all ${total}`}
                </button>
              </form>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {QUICK_STOCKS.map((s) => (
                  <button key={s} type="button" className={`kp-stage-tab ${activeSym === s ? 'active' : ''}`} onClick={() => inspectStock(s)} style={SMALL}>
                    {s}
                  </button>
                ))}
              </div>

              {notFound && <div className="kp-note">No listed stock goes by &ldquo;{notFound}&rdquo;. Try its NSE code, its BSE number or more of its name.</div>}
              {!notFound && !profile && !stockLoading && <div className="kp-note">No price history is held for {activeSym}, so no detector can run on it.</div>}
              {!notFound && profile && (
                <>
                  <div style={HEAD_BOX}>
                    <div style={{ flex: '1 1 260px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 14.5 }}>{profile.name}</strong>
                        <span className={`mono ${profile.dayChgPct >= 0 ? 'tone-up' : 'tone-down'}`} style={{ fontSize: 13, fontWeight: 700 }}>
                          {inr(profile.close)} ({pct(profile.dayChgPct)})
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--kp-text-2)', marginTop: 5 }}>
                        {profile.hits.length || 'None'} of {profile.checkable} detectors found something unusual at the close of {niceDate(profile.date)}.
                        {profile.checkable < profile.totalAlgosEvaluated && ` The other ${profile.totalAlgosEvaluated - profile.checkable} need more than its ${profile.sessions} sessions of prices.`}
                      </div>
                    </div>
                    <RunButton onClick={() => launch(`/anomalies ${profile.sym}`)}>Open in the chat</RunButton>
                  </div>

                  {profile.byFamily.length > 0 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {profile.byFamily.map((f) => (
                        <span key={f.family} className="kp-badge violet" style={{ fontSize: 11 }}>
                          {f.short}: {f.count} of {f.total}
                        </span>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {profile.hits.map((h) => (
                      <div key={h.algoId} style={{ ...BOX, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <div style={{ flex: '1 1 240px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 12.5 }}>{h.algoName}</strong>
                            <span className={`kp-badge ${directionOf(h.direction).tone}`} style={{ fontSize: 9.5 }}>{directionOf(h.direction).label}</span>
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--kp-text-2)', marginTop: 3 }}>{h.reason}</div>
                          <div style={{ fontSize: 11, color: 'var(--kp-text-3)', marginTop: 2 }}>Rule: {h.formula}</div>
                        </div>
                        <RunButton onClick={() => launch(`/runalgo ${h.algoId}`)}>How often was it right?</RunButton>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}

          {/* ==================== The whole library ==================== */}
          {tab === 'catalog' && (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <div style={{ position: 'relative', flex: '1 1 240px' }}>
                  <SearchIcon />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search: RSI divergence, delivery, golden cross, CUSUM" aria-label="Search the detectors" style={INPUT} />
                </div>
                <span className="kp-badge blue tabular">
                  {shown.length < found.algos.length ? `${shown.length} of ${found.algos.length}` : found.algos.length} {found.algos.length === 1 ? 'detector' : 'detectors'}
                </span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {DIRECTIONS.map((d) => (
                  <button key={d.id} type="button" className={`kp-stage-tab ${direction === d.id ? 'active' : ''}`} style={SMALL} onClick={() => setDirection(d.id)}>
                    {d.label}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                <button type="button" className={`kp-stage-tab ${family === 'ALL' ? 'active' : ''}`} style={SMALL} onClick={() => setFamily('ALL')}>
                  All ({total})
                </button>
                {byFamily.map((f) => (
                  <button key={f.id} type="button" className={`kp-stage-tab ${family === f.id ? 'active' : ''}`} style={SMALL} title={f.summary} onClick={() => setFamily(f.id)}>
                    {f.short} ({f.count})
                  </button>
                ))}
              </div>

              {found.unknown.length > 0 && <div className="kp-note">No detector goes by {found.unknown.map((w) => `“${w}”`).join(', ')}.</div>}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(290px, 100%), 1fr))', gap: 8 }}>
                {shown.map((a) => (
                  <div key={a.id} style={{ ...BOX, display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                      <strong style={{ fontSize: 12.5, lineHeight: 1.3 }}>{a.name}</strong>
                      <span className={`kp-badge ${directionOf(a.direction).tone}`} style={{ fontSize: 9.5, flexShrink: 0 }}>{directionOf(a.direction).label}</span>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--kp-text-1)', lineHeight: 1.4 }}>{a.formula}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)', lineHeight: 1.35 }}>{a.description}</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 'auto', paddingTop: 4 }}>
                      <span className="mono" style={{ fontSize: 10, color: 'var(--kp-text-3)', overflowWrap: 'anywhere' }}>{a.id}</span>
                      <RunButton onClick={() => launch(`/runalgo ${a.id}`)}>Run it</RunButton>
                    </div>
                  </div>
                ))}
              </div>

              {shown.length < found.algos.length && (
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
                  <button type="button" className="kp-try-chip" style={{ padding: '8px 16px', fontSize: 12 }} onClick={() => setLimit((n) => n + 60)}>
                    Show 60 more
                  </button>
                  <button type="button" className="kp-try-chip" style={{ padding: '8px 16px', fontSize: 12 }} onClick={() => setLimit(found.algos.length)}>
                    Show all {found.algos.length}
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
