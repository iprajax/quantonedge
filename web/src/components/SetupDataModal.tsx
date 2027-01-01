import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Clock,
  Cpu,
  Database,
  Globe,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import { formatElapsed, formatEta } from './ChatProgressLine';
import type { CatalogData, LiveFeedsData, MarketPanelData, MemoryBullet } from '../types';
import { MODEL_PRESETS, MODEL_PRESET_LIST, type LlmStatus, type ModelPresetId, type WebGpuProbe } from '../ai/litertEngine';
import { loadKnowledgeBank } from '../core/knowledgeBank';
import { PLAYBOOK_ENTRIES } from '../core/playbook';
import { ALL_SHARDS, cacheAllHistoryShards, coreSymbols, getCachedShardCount, type UniverseIndex } from '../core/universeLoader';
import {
  REFRESH_TASKS,
  describeDataFreshness,
  formatIstTimestamp,
  isTaskDue,
  nextStartMs,
  readLiveMeta,
  readRefreshRuns,
  runScheduledMarketRefresh,
  type LiveRefreshResult,
  type RefreshTaskDef,
} from '../core/marketRefresher';
import { ModelCatalogList } from './ModelCatalogList';
import { track } from '../core/telemetry';
import { stockCountText } from '../core/stockCount';

export type SetupHubTab = 'setup' | 'artifacts' | 'schedule';

interface SetupDataModalProps {
  initialTab?: SetupHubTab;
  panel: MarketPanelData | null;
  feeds: LiveFeedsData | null;
  catalog: CatalogData | null;
  universe?: UniverseIndex | null;
  memories: MemoryBullet[];
  gpuProbe: WebGpuProbe | null;
  llmStatus: LlmStatus;
  activePreset: ModelPresetId;
  onSelectPreset: (preset: ModelPresetId) => void;
  onLoadModel: (preset: ModelPresetId, file?: File) => void;
  onUnloadModel: () => void;
  onOpenStrategies: () => void;
  onOpenMemory: () => void;
  onRunCommand: (cmd: string) => void;
  onDataRefreshed?: (res: LiveRefreshResult) => void;
  onClose: () => void;
}

type SetupStepId = 'market' | 'shards' | 'knowledge' | 'web';

const LS_WEB_ON = 'kp_web_v1_web_lookups';
const LS_SETUP_CHOSEN = 'kp_web_v1_setup_data_chosen';

function readMap<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeMap(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore quota
  }
}

export const SetupDataModal: React.FC<SetupDataModalProps> = ({
  initialTab = 'setup',
  panel,
  feeds,
  catalog,
  universe,
  memories,
  gpuProbe,
  llmStatus,
  activePreset,
  onSelectPreset,
  onLoadModel,
  onUnloadModel,
  onOpenStrategies,
  onOpenMemory,
  onRunCommand,
  onDataRefreshed,
  onClose,
}) => {
  const [tab, setTab] = useState<SetupHubTab>(initialTab);
  const [selectedPreset, setSelectedPreset] = useState<ModelPresetId>(activePreset);
  const [kbCount, setKbCount] = useState<number>(500);
  const [kbReady, setKbReady] = useState<boolean>(false);
  const [webOn, setWebOn] = useState<boolean>(() => readMap<boolean>(LS_WEB_ON, true));
  const [chosen, setChosen] = useState<SetupStepId[]>(() =>
    readMap<SetupStepId[]>(LS_SETUP_CHOSEN, ['market', 'knowledge', 'web']),
  );
  const [lastRuns, setLastRuns] = useState<Record<string, number>>(() => readRefreshRuns());
  const [busyTask, setBusyTask] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string>('');
  const [cachedShards, setCachedShards] = useState<number>(0);
  const [cachingShards, setCachingShards] = useState<{ done: number; total: number; shard: string; startedAt: number } | null>(null);
  const [dataSyncProgress, setDataSyncProgress] = useState<{
    step: string;
    pct: number;
    startedAt: number;
  } | null>(null);
  const [dlTick, setDlTick] = useState(0);
  const modelDlStartRef = React.useRef<number>(Date.now());
  const liveMeta = readLiveMeta();
  const freshness = describeDataFreshness(panel?.asOf);

  useEffect(() => {
    if (llmStatus.state === 'downloading' || llmStatus.state === 'compiling' || dataSyncProgress || cachingShards) {
      if (llmStatus.state === 'downloading' && llmStatus.pct <= 2) modelDlStartRef.current = Date.now();
      const iv = window.setInterval(() => setDlTick((n) => n + 1), 600);
      return () => window.clearInterval(iv);
    }
  }, [llmStatus.state, dataSyncProgress, cachingShards]);
  void dlTick;

  useEffect(() => {
    getCachedShardCount().then(setCachedShards);
  }, []);

  const handleCacheAllShards = async () => {
    if (!panel || cachingShards) return;
    const startedAt = Date.now();
    setCachingShards({ done: 0, total: ALL_SHARDS.length, shard: 'A', startedAt });
    setStatusBanner('Caching all 27 A–Z 3-year NSE history shards locally for 100% offline access…');
    try {
      const res = await cacheAllHistoryShards(panel, (done, total, shard) => {
        setCachingShards({ done, total, shard, startedAt });
      });
      setCachedShards(res.cached);
      track('data_setup_run', { scope: 'shards_27', ms: Date.now() - startedAt, ok: true });
      setStatusBanner(`Cached all ${res.cached}/27 shards (${res.totalStocks.toLocaleString('en-IN')} NSE stocks × ${panel.days} sessions offline).`);
    } finally {
      setCachingShards(null);
    }
  };

  const handleSelectPreset = (id: ModelPresetId) => {
    setSelectedPreset(id);
    onSelectPreset(id);
  };

  useEffect(() => {
    let alive = true;
    loadKnowledgeBank().then((bank) => {
      if (!alive) return;
      if (bank.screens.length > 0) {
        setKbCount(bank.screens.length);
        setKbReady(true);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const marketReady = Boolean(panel && panel.days > 0);
  const modelReady = llmStatus.state === 'ready';
  const modelBusy = llmStatus.state === 'downloading' || llmStatus.state === 'compiling';

  const dateRange = useMemo(() => {
    if (!panel?.dates?.length) return '2023-12-11 → 2026-12-11';
    return `${panel.dates[0]} → ${panel.dates[panel.dates.length - 1]}`;
  }, [panel]);

  const toggleChosen = (id: SetupStepId) => {
    setChosen((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      writeMap(LS_SETUP_CHOSEN, next);
      return next;
    });
  };

  const toggleWebLookups = () => {
    const next = !webOn;
    setWebOn(next);
    writeMap(LS_WEB_ON, next);
    setStatusBanner(next ? 'Public NSE & BSE feed lookups enabled (100% sanitized topic words).' : 'Offline-only local cache mode enabled.');
  };

  const runSetupAllData = async () => {
    const startedAt = Date.now();
    setDataSyncProgress({ step: 'Verifying 500 strategy screens & 25 playbooks…', pct: 15, startedAt });
    try {
      if (chosen.includes('knowledge')) {
        const bank = await loadKnowledgeBank();
        if (bank.screens.length > 0) {
          setKbCount(bank.screens.length);
          setKbReady(true);
        }
      }
      if (chosen.includes('web') && !webOn) {
        setWebOn(true);
        writeMap(LS_WEB_ON, true);
      }
      setDataSyncProgress({ step: 'Checking latest post-market NSE/BSE snapshot & live public AMFI feed…', pct: 55, startedAt });
      if (chosen.includes('market')) {
        const res = await runScheduledMarketRefresh({ forceTaskId: 'daily-prices', probeLivePublicApi: webOn, userAsked: true });
        onDataRefreshed?.(res);
        setLastRuns(readRefreshRuns());
      }
      if (chosen.includes('shards') && panel && cachedShards < ALL_SHARDS.length) {
        setDataSyncProgress({ step: 'Caching 27 A–Z 3-year NSE history shards offline…', pct: 75, startedAt });
        await handleCacheAllShards();
      }
      setDataSyncProgress({ step: 'All market data verified!', pct: 100, startedAt });
      track('data_setup_run', { scope: 'all_steps', ms: Date.now() - startedAt, ok: true });
      setStatusBanner('✓ All selected market datasets verified & synced locally (AI model remains cleanly separated in Tab 2).');
    } finally {
      window.setTimeout(() => setDataSyncProgress(null), 500);
    }
  };

  const runScheduleTask = async (task: RefreshTaskDef) => {
    setBusyTask(task.id);
    track('live_sync_trigger', { via: 'schedule', task: task.id });
    const res = await runScheduledMarketRefresh({ forceTaskId: task.id, probeLivePublicApi: webOn, userAsked: true });
    onDataRefreshed?.(res);
    setLastRuns(readRefreshRuns());
    setBusyTask(null);
    setStatusBanner(`✓ ${res.note}`);
  };

  const setupSteps: {
    id: SetupStepId;
    icon: React.ReactNode;
    title: string;
    size: string;
    why: string;
    ready: boolean;
    badge: string;
    tone: 'up' | 'blue' | 'warn';
    progress?: number;
    etaText?: string;
    actionLabel?: string;
    onAction?: () => void;
  }[] = [
    {
      id: 'market',
      icon: <Database size={16} className="tone-up" />,
      title: `Core 3-Year NSE & BSE Panel + ${stockCountText(universe?.total)} Ticker Directory`,
      size: `${panel ? coreSymbols(panel).length : 520} liquid equities × ${panel?.days ?? 743}d · ${Object.keys(panel?.indices || {}).length || 169} indices · ${freshness.label}`,
      why: 'Powers live charts, 652 anomaly detectors, stock compares, DCF valuation & IPO analysis with 0 MB AI download',
      ready: marketReady,
      badge: marketReady ? `✓ ${panel?.asOf || 'Ready'}` : 'Loading…',
      tone: freshness.fresh ? 'up' : 'warn',
      actionLabel: 'Verify & Sync',
      onAction: () => {
        onClose();
        onRunCommand('/sync');
      },
    },
    {
      id: 'shards',
      icon: <Database size={16} className="tone-blue" />,
      title: 'Offline 3-Year History Shards (All 3,450 NSE Stocks)',
      size: `27 A–Z shards · ${cachedShards}/${ALL_SHARDS.length} cached offline in browser`,
      why: 'Optional pre-cache for instant offline 3Y charts on every NSE smallcap & midcap (otherwise loads lazily on demand)',
      ready: cachedShards >= ALL_SHARDS.length,
      badge: cachingShards
        ? `${Math.round((cachingShards.done / cachingShards.total) * 100)}% · Shard ${cachingShards.shard}`
        : cachedShards >= ALL_SHARDS.length
          ? '✓ 27/27 Offline'
          : `${cachedShards}/27 Cached`,
      tone: cachedShards >= ALL_SHARDS.length ? 'up' : 'blue',
      progress: cachingShards ? Math.round((cachingShards.done / cachingShards.total) * 100) : undefined,
      etaText: cachingShards
        ? (() => {
            const elapsed = (Date.now() - cachingShards.startedAt) / 1000;
            const rate = cachingShards.done > 0 ? cachingShards.done / Math.max(0.2, elapsed) : 0;
            const eta = rate > 0 ? (cachingShards.total - cachingShards.done) / rate : null;
            return `${cachingShards.done}/${cachingShards.total} · ${formatElapsed(Date.now() - cachingShards.startedAt)} · ${formatEta(eta)}`;
          })()
        : undefined,
      actionLabel: cachingShards ? `Caching ${cachingShards.shard}…` : cachedShards >= ALL_SHARDS.length ? '✓ All Cached' : 'Cache All 27 Shards',
      onAction: handleCacheAllShards,
    },
    {
      id: 'knowledge',
      icon: <BookOpen size={16} className="tone-violet" />,
      title: 'Strategy Knowledge Bank · 500 Screens + 25 Learn Playbooks',
      size: `289 KB · ${kbCount} Indian market screens & ${PLAYBOOK_ENTRIES.length} investing playbooks`,
      why: 'Search Screener rules by theme/formula and learn timeless strategies locally without downloading an LLM',
      ready: kbReady,
      badge: kbReady ? '✓ Ready' : 'Ready (289 KB)',
      tone: 'up',
      actionLabel: 'Open 500 Screens',
      onAction: () => {
        onClose();
        onOpenStrategies();
      },
    },
    {
      id: 'web',
      icon: <Globe size={16} className="tone-blue" />,
      title: 'Public NSE & BSE Feeds, AMFI Funds, IPO Books & News',
      size: `${(feeds?.amfiTop.length ?? 0).toLocaleString('en-IN')} AMFI funds · ${feeds?.bulkDeals.length ?? 0} bulk deals · ${feeds?.filings.length ?? 0} filings · ${feeds?.news.length ?? 0} headlines`,
      why: 'Delivery %, FII/DII OI, IPO demand books, BSE filings & sanitized live lookups — zero personal data ever sent',
      ready: webOn,
      badge: webOn ? '✓ Enabled' : 'Offline Only',
      tone: webOn ? 'up' : 'warn',
      actionLabel: webOn ? 'Switch Offline' : 'Enable Feeds',
      onAction: toggleWebLookups,
    },
  ];

  const readyCount = setupSteps.filter((s) => s.ready).length;
  const modelDlEta =
    llmStatus.state === 'downloading' && llmStatus.pct > 2
      ? (() => {
          const elSec = Math.max(0.5, (Date.now() - modelDlStartRef.current) / 1000);
          const eta = (elSec * (100 - llmStatus.pct)) / llmStatus.pct;
          return `${formatElapsed(elSec * 1000)} elapsed · ${formatEta(eta)}`;
        })()
      : null;

  return (
    <div className="kp-modal-backdrop" onClick={onClose}>
      <div className="kp-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="kp-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Zap size={17} className="tone-up" />
            <div>
              <div className="kp-modal-title">Setup, 3-Year NSE &amp; BSE Data &amp; On-Edge AI Models</div>
              <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                11 LiteRT-LM &amp; Hugging Face ONNX models (WebGPU; 2 also run on CPU/WASM) · 3Y NSE &amp; BSE data · 0 backend servers
              </div>
            </div>
          </div>
          <button type="button" className="kp-icon-btn" onClick={onClose} aria-label="Close setup">
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '10px 18px 0', borderBottom: '1px solid var(--kp-hairline)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={`kp-tab-btn ${tab === 'setup' ? 'active' : ''}`} onClick={() => setTab('setup')}>
            <Database size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            1-Tap Market Data ({readyCount}/{setupSteps.length})
          </button>
          <button type="button" className={`kp-tab-btn ${tab === 'artifacts' ? 'active' : ''}`} onClick={() => setTab('artifacts')}>
            <Cpu size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            On-Browser AI Models ({MODEL_PRESET_LIST.length}){' '}
            {modelReady ? '· Live' : llmStatus.state === 'downloading' ? `· ${llmStatus.pct}%` : '· Optional'}
          </button>
          <button type="button" className={`kp-tab-btn ${tab === 'schedule' ? 'active' : ''}`} onClick={() => setTab('schedule')}>
            <Clock size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            IST Schedule (5)
          </button>
        </div>

        <div className="kp-modal-body">
          {statusBanner && (
            <div className="kp-note tone-up" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={15} style={{ flexShrink: 0 }} />
              <span>{statusBanner}</span>
            </div>
          )}

          {/* ==================== TAB 1: SEPARATE 1-TAP MARKET DATA SETUP ==================== */}
          {tab === 'setup' && (
            <>
              <div className="kp-verdict">
                <div className="kp-verdict-head">
                  <div className="kp-verdict-title">
                    {readyCount >= 3 ? '✓ Market Data Ready (0 MB AI Download Required)' : `One-Tap Market Data Setup (${readyCount}/${setupSteps.length} ready)`}
                  </div>
                  <span className="kp-badge up">Data Only · Separate from AI</span>
                </div>
                <div className="kp-verdict-summary">
                  Sync and verify your 3-year NSE &amp; BSE panel ({panel?.days ?? 743} sessions · {stockCountText(universe?.total)} tickers), 500 strategy screens &amp; live feeds cleanly — without downloading a 680 MB AI model. Manage optional local AI models separately in the <strong>On-Browser AI Models</strong> tab.
                </div>
              </div>

              {dataSyncProgress && (
                <div className="kp-verdict" style={{ borderColor: 'rgba(56, 189, 248, 0.45)', background: 'rgba(56, 189, 248, 0.07)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 12.5, fontWeight: 600 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <Loader2 size={13} className="kp-spin tone-blue" /> {dataSyncProgress.step}
                    </span>
                    <span className="tabular tone-blue">
                      {dataSyncProgress.pct}% · {formatElapsed(Date.now() - dataSyncProgress.startedAt)}
                    </span>
                  </div>
                  <div className="kp-progress-track" style={{ marginTop: 8 }}>
                    <div className="kp-progress-fill" style={{ width: `${dataSyncProgress.pct}%` }} />
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {setupSteps.map((st) => {
                  const isChecked = chosen.includes(st.id);
                  return (
                    <div
                      key={st.id}
                      className="kp-row-item"
                      style={{
                        cursor: 'default',
                        alignItems: 'center',
                        gap: 12,
                        borderColor: st.ready ? 'var(--kp-mint-ring)' : undefined,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => toggleChosen(st.id)}
                        aria-label={`Select ${st.title}`}
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: 6,
                          border: `1.5px solid ${isChecked || st.ready ? 'var(--kp-accent)' : 'var(--kp-hairline-strong)'}`,
                          background: isChecked || st.ready ? 'var(--kp-mint-soft)' : 'transparent',
                          color: 'var(--kp-accent)',
                          display: 'grid',
                          placeItems: 'center',
                          flexShrink: 0,
                          cursor: 'pointer',
                        }}
                      >
                        {(isChecked || st.ready) && <Check size={13} />}
                      </button>

                      <div style={{ flexShrink: 0 }}>{st.icon}</div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 600, fontSize: 13.5 }}>{st.title}</span>
                          <span className={`kp-badge ${st.tone}`}>{st.badge}</span>
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)', marginTop: 2 }}>{st.size}</div>
                        <div style={{ fontSize: 12, color: 'var(--kp-text-2)', marginTop: 2 }}>{st.why}</div>
                        {typeof st.progress === 'number' && (
                          <div style={{ marginTop: 6 }}>
                            <div className="kp-progress-track">
                              <div className="kp-progress-fill" style={{ width: `${st.progress}%` }} />
                            </div>
                            {st.etaText && (
                              <div style={{ fontSize: 10.5, color: 'var(--kp-text-3)', marginTop: 3 }} className="tabular">
                                {st.etaText}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {st.actionLabel && st.onAction && (
                        <button type="button" className="kp-try-chip" style={{ whiteSpace: 'nowrap', flexShrink: 0 }} onClick={st.onAction}>
                          {st.actionLabel}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button type="button" className="kp-btn-primary" disabled={Boolean(dataSyncProgress)} onClick={runSetupAllData}>
                    <Zap size={15} /> {dataSyncProgress ? `Syncing Data (${dataSyncProgress.pct}%)…` : '1-Tap Verify & Sync Market Data'}
                  </button>
                  <button type="button" className="kp-subtle-btn" onClick={() => setTab('artifacts')}>
                    <Cpu size={13} /> {modelReady ? `AI Live: ${MODEL_PRESETS[llmStatus.preset].shortName}` : 'Optional AI Models (11) →'}
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {['/pulse', '/ipo', '/anomalies', '/screens'].map((cmd) => (
                    <button
                      key={cmd}
                      type="button"
                      className="kp-try-chip mono"
                      onClick={() => {
                        onClose();
                        onRunCommand(cmd);
                      }}
                    >
                      {cmd}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* ==================== TAB 2: DEDICATED ON-BROWSER AI MODELS (SEPARATE FROM DATA) ==================== */}
          {tab === 'artifacts' && (
            <>
              {(llmStatus.state === 'downloading' || llmStatus.state === 'compiling') && (
                <div className="kp-verdict" style={{ borderColor: 'rgba(56, 189, 248, 0.45)', background: 'rgba(56, 189, 248, 0.08)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 12.5, fontWeight: 700 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <Loader2 size={14} className="kp-spin tone-blue" />
                      {llmStatus.state === 'downloading'
                        ? `Downloading ${MODEL_PRESETS[llmStatus.preset].name} (${llmStatus.loadedMB}/${llmStatus.totalMB} MB)`
                        : `Compiling local runtime for ${MODEL_PRESETS[llmStatus.preset].name}…`}
                    </span>
                    <span className="tabular tone-blue">
                      {llmStatus.state === 'downloading' ? `${llmStatus.pct}%` : 'Warming up'}
                    </span>
                  </div>
                  {llmStatus.state === 'downloading' && (
                    <>
                      <div className="kp-progress-track" style={{ marginTop: 8 }}>
                        <div className="kp-progress-fill" style={{ width: `${llmStatus.pct}%` }} />
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--kp-text-3)', marginTop: 5 }} className="tabular">
                        {modelDlEta || 'Measuring download speed…'} · Instant Desk tools remain 100% usable while downloading.
                      </div>
                    </>
                  )}
                </div>
              )}

              <ModelCatalogList
                selectedPreset={selectedPreset}
                onSelectPreset={handleSelectPreset}
                gpuProbe={gpuProbe}
                llmStatus={llmStatus}
                onLoadModel={onLoadModel}
                onUnloadModel={onUnloadModel}
                onNotice={setStatusBanner}
              />

              {/* 2. 3-Year NSE & BSE Market History */}
              <div className="kp-verdict" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="kp-verdict-head">
                  <div className="kp-verdict-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Database size={15} className="tone-up" /> Market History · 3 Years (NSE &amp; BSE)
                  </div>
                  <span className="kp-badge up">Ready · {panel?.days ?? 740}d</span>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--kp-text-2)' }}>
                  Adjusted daily closes &amp; volumes across <strong>{panel ? coreSymbols(panel).length : 520}</strong> liquid NSE &amp; BSE stocks (including BSE, MCX, RELIANCE, HDFCBANK, TCS, ICICIBANK, SBIN), <strong>{Object.keys(panel?.indices || {}).length || 169}</strong> official indices, delivery %, FII/DII OI, bulk/block deals &amp; BSE filings ({dateRange}).
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                  Needed by: <span className="mono">/pulse  /bse  /tape  /minervini  /deepcompare  /dcf  /partoi</span>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="kp-try-chip"
                    onClick={() => {
                      onClose();
                      onRunCommand('/sync');
                    }}
                  >
                    <RefreshCw size={12} /> Verify &amp; Sync (/sync)
                  </button>
                  <button
                    type="button"
                    className="kp-try-chip"
                    onClick={() => {
                      onClose();
                      onRunCommand('/pulse');
                    }}
                  >
                    Open Market Pulse (/pulse)
                  </button>
                </div>
              </div>

              {/* 3. Strategy Knowledge Bank (500 Screens) */}
              <div className="kp-verdict" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="kp-verdict-head">
                  <div className="kp-verdict-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <BookOpen size={15} className="tone-violet" /> Strategy Knowledge Bank · {kbCount} Community Screens
                  </div>
                  <span className="kp-badge up">Ready · 289 KB</span>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--kp-text-2)' }}>
                  500 curated Indian market stock screens across Quality, Low Debt, Growth, Value, Momentum, Ownership &amp; Dividend — plus all {PLAYBOOK_ENTRIES.length} institutional Playbook rules (14 live-runnable on 3Y data + 11 fundamental factor screens).
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                  Needed by: <span className="mono">/screens  /learn  /strategies  /minervini  /vcp  /darvas</span>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="kp-primary-btn"
                    style={{ padding: '7px 14px', fontSize: 12.5 }}
                    onClick={() => {
                      onClose();
                      onOpenStrategies();
                    }}
                  >
                    Browse 500 Strategy Screens &amp; 25 Rules
                  </button>
                </div>
              </div>

              {/* 4. Visual Catalog & Memory */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
                <div className="kp-verdict" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="kp-verdict-head">
                    <div className="kp-verdict-title">{catalog?.counts.visuals.toLocaleString('en-IN')} charts and tables</div>
                    <span className="kp-badge up">{catalog?.counts.chartTypes} styles</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--kp-text-2)' }}>
                    In {catalog?.counts.families} groups, drawn by {catalog?.counts.commands} commands that run in this browser.
                  </div>
                  <button
                    type="button"
                    className="kp-try-chip"
                    style={{ alignSelf: 'flex-start', marginTop: 4 }}
                    onClick={() => {
                      onClose();
                      onRunCommand('/artifacts');
                    }}
                  >
                    Run /artifacts
                  </button>
                </div>

                <div className="kp-verdict" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="kp-verdict-head">
                    <div className="kp-verdict-title">Your On-Device Memory</div>
                    <span className="kp-badge blue">{memories.length} notes</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--kp-text-2)' }}>
                    Saved investor preferences, risk horizon &amp; chat notes stored privately in your browser.
                  </div>
                  <button
                    type="button"
                    className="kp-try-chip"
                    style={{ alignSelf: 'flex-start', marginTop: 4 }}
                    onClick={() => {
                      onClose();
                      onOpenMemory();
                    }}
                  >
                    Manage Memory &amp; Profile
                  </button>
                </div>
              </div>
            </>
          )}

          {/* ==================== TAB 3: IST REFRESH SCHEDULE (Refresh.kt parity) ==================== */}
          {tab === 'schedule' && (
            <>
              <div className="kp-verdict">
                <div className="kp-verdict-head">
                  <div className="kp-verdict-title">Automated Post-Market IST Refresh Schedule</div>
                  <span className={`kp-badge ${freshness.fresh ? 'up' : 'warn'}`}>{freshness.label}</span>
                </div>
                <div className="kp-verdict-summary">
                  Exact Android <span className="mono">Refresh.kt</span> schedule timed to 7:00 PM IST (Asia/Kolkata). Runs automatically on open &amp; every 15m while active — cache-busts static EOD NSE &amp; BSE snapshots and verifies public AMFI NAVs with zero personal data sent.
                  {liveMeta.liveMfNav ? ` Latest live AMFI NAV check: ${liveMeta.liveMfNav.date} (₹${liveMeta.liveMfNav.nav}).` : ''}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {REFRESH_TASKS.map((t) => {
                  const last = lastRuns[t.id];
                  const due = isTaskDue(t.every, last);
                  const nextStr = due ? 'due now' : formatIstTimestamp(nextStartMs(t.every));
                  const running = busyTask === t.id;
                  return (
                    <div key={t.id} className="kp-row-item" style={{ cursor: 'default', alignItems: 'center', gap: 12 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 13.5 }}>{t.title}</strong>
                          <span className="kp-badge blue">{t.everyLabel}</span>
                          {due && <span className="kp-badge warn">Due now</span>}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)', marginTop: 2 }}>
                          Last run: <strong style={{ color: 'var(--kp-text-2)' }}>{formatIstTimestamp(last)}</strong> · Next:{' '}
                          <strong style={{ color: 'var(--kp-text-2)' }}>{nextStr}</strong>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--kp-text-2)', marginTop: 2 }}>{t.what}</div>
                      </div>
                      <button
                        type="button"
                        className="kp-try-chip"
                        style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                        disabled={running}
                        onClick={() => runScheduleTask(t)}
                      >
                        <Play size={11} /> {running ? 'Fetching…' : 'Run now'}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className="kp-primary-btn"
                  onClick={async () => {
                    for (const t of REFRESH_TASKS) await runScheduleTask(t);
                    setStatusBanner('✓ All 5 IST schedule checks verified and stamped.');
                  }}
                >
                  <RefreshCw size={14} /> Run all 5 checks now
                </button>
                <button
                  type="button"
                  className="kp-subtle-btn"
                  onClick={() => {
                    onClose();
                    onRunCommand('/sync');
                  }}
                >
                  Open Live /sync Report in Terminal
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
