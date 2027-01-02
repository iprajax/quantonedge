import React, { useEffect, useRef, useState } from 'react';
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
import { ALL_SHARDS, cacheAllHistoryShards, type UniverseIndex } from '../core/universeLoader';
import { savedHistoryLetters } from '../core/dataCache';
import { LocalStore } from '../core/storage';
import {
  PRICES_ARRIVE,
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
  /** The app's web-search setting, which also covers the outside data and news services. */
  webOn?: boolean;
  onSetWebOn?: (on: boolean) => void;
  onClose: () => void;
}

type SetupStepId = 'market' | 'shards' | 'knowledge' | 'web';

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

/** 'A, R and S' */
const inWords = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] || '');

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
  webOn: webOnInApp,
  onSetWebOn,
  onClose,
}) => {
  // The landing page opens this with its small first-paint file, which must not pass for the full one.
  const full = panel && !(panel as { _isLandingCore?: boolean })._isLandingCore ? panel : null;
  const [tab, setTab] = useState<SetupHubTab>(initialTab);
  const [selectedPreset, setSelectedPreset] = useState<ModelPresetId>(activePreset);
  const [kbCount, setKbCount] = useState<number>(500);
  const [kbReady, setKbReady] = useState<boolean>(false);
  const [savedWebOn, setSavedWebOn] = useState<boolean>(() => LocalStore.getWebSearchAuto());
  const webOn = webOnInApp ?? savedWebOn;
  const [chosen, setChosen] = useState<SetupStepId[]>(() =>
    readMap<SetupStepId[]>(LS_SETUP_CHOSEN, ['market', 'knowledge', 'web']),
  );
  const [lastRuns, setLastRuns] = useState<Record<string, number>>(() => readRefreshRuns());
  const [busyTask, setBusyTask] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string>('');
  const [savedLetters, setSavedLetters] = useState<string[]>([]);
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

  const allSaved = savedLetters.length >= ALL_SHARDS.length;

  useEffect(() => setStatusBanner(''), [tab]);

  useEffect(() => {
    if (full) void savedHistoryLetters(ALL_SHARDS, full.asOf).then(setSavedLetters);
  }, [full?.asOf]);

  /** Saves every letter's histories and says which are really in the browser afterwards. */
  const saveHistories = async (): Promise<string> => {
    if (!full) return 'the price histories were not saved, because the market data has not loaded yet';
    const startedAt = Date.now();
    setCachingShards({ done: 0, total: ALL_SHARDS.length, shard: 'A', startedAt });
    try {
      await cacheAllHistoryShards(full, (done, total, shard) => setCachingShards({ done, total, shard, startedAt }));
      const saved = await savedHistoryLetters(ALL_SHARDS, full.asOf);
      setSavedLetters(saved);
      track('data_setup_run', { scope: 'shards_27', ms: Date.now() - startedAt, ok: saved.length === ALL_SHARDS.length });
      const failed = ALL_SHARDS.filter((k) => !saved.includes(k));
      return failed.length
        ? `${saved.length} of ${ALL_SHARDS.length} history files saved; ${inWords(failed)} failed, try again`
        : `all ${ALL_SHARDS.length} history files saved in this browser`;
    } finally {
      setCachingShards(null);
    }
  };

  const handleCacheAllShards = async () => {
    if (!cachingShards) report([await saveHistories()]);
  };

  const report = (parts: string[]) => setStatusBanner(parts.map((p) => `${p[0].toUpperCase()}${p.slice(1)}.`).join(' '));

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

  const toggleChosen = (id: SetupStepId) => {
    setChosen((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      writeMap(LS_SETUP_CHOSEN, next);
      return next;
    });
  };

  const toggleWebLookups = () => {
    const next = !webOn;
    LocalStore.setWebSearchAuto(next);
    setSavedWebOn(next);
    onSetWebOn?.(next);
    setStatusBanner(
      next
        ? 'Outside services are on: fund values, exchange rates and headlines are refreshed while you read.'
        : 'Outside services are off. From now on only this site is asked for data, and web search runs only when you type /web.',
    );
  };

  // What the app holds right now, so a check downloads a file only when it is newer than this.
  const held = useRef({ panel: full, feeds });
  held.current = { panel: full, feeds };

  const checkNow = async (task: RefreshTaskDef['id'], outside: boolean) => {
    const res = await runScheduledMarketRefresh({
      forceTaskId: task,
      probeLivePublicApi: outside,
      userAsked: true,
      currentPanel: held.current.panel,
      currentFeeds: held.current.feeds,
    });
    held.current = { panel: res.panel ?? held.current.panel, feeds: res.feeds ?? held.current.feeds };
    onDataRefreshed?.(res);
    setLastRuns(readRefreshRuns());
    return res;
  };

  const runSetupAllData = async () => {
    if (!chosen.length) {
      setStatusBanner('Nothing was ticked, so nothing was checked.');
      return;
    }
    const startedAt = Date.now();
    const did: string[] = [];
    try {
      if (chosen.includes('knowledge')) {
        setDataSyncProgress({ step: 'Loading the strategy screens…', pct: 15, startedAt });
        const bank = await loadKnowledgeBank();
        if (bank.screens.length > 0) {
          setKbCount(bank.screens.length);
          setKbReady(true);
        }
        did.push(bank.screens.length ? `${bank.screens.length} strategy screens loaded` : 'the strategy screens could not be loaded');
      }
      if (chosen.includes('market') || chosen.includes('web')) {
        setDataSyncProgress({ step: 'Checking for newer prices and news…', pct: 45, startedAt });
        did.push((await checkNow('daily-prices', chosen.includes('web'))).note);
        if (chosen.includes('web') && !webOn) did.push('outside services are switched off, so fund values, exchange rates and headlines were left as they are');
      }
      if (chosen.includes('shards') && !allSaved) {
        setDataSyncProgress({ step: 'Saving the price histories…', pct: 75, startedAt });
        did.push(await saveHistories());
      } else if (chosen.includes('shards')) did.push('the price histories were already saved');
      setDataSyncProgress({ step: 'Done', pct: 100, startedAt });
      track('data_setup_run', { scope: 'all_steps', ms: Date.now() - startedAt, ok: true });
      report(did);
    } finally {
      window.setTimeout(() => setDataSyncProgress(null), 500);
    }
  };

  const runScheduleTasks = async (tasks: RefreshTaskDef[]) => {
    const notes: string[] = [];
    for (const task of tasks) {
      setBusyTask(task.id);
      track('live_sync_trigger', { via: 'schedule', task: task.id });
      notes.push((await checkNow(task.id, true)).note);
    }
    setBusyTask(null);
    report(notes);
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
      size: full ? `${full.coreCount} leading stocks × ${full.days} sessions · ${Object.keys(full.indices).length} indices · ${freshness.label}` : 'Loads when you open the terminal',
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
      title: `3-Year Price History of ${full?.nseCount ? `All ${full.nseCount.toLocaleString('en-IN')}` : 'Every'} NSE Stocks`,
      size: `${ALL_SHARDS.length} files, one per first letter · ${savedLetters.length} saved in this browser`,
      why: 'Optional. A saved history opens at once; the others load when you ask for a stock. Opening the site itself still needs the internet',
      ready: allSaved,
      badge: cachingShards
        ? `${Math.round((cachingShards.done / cachingShards.total) * 100)}% · ${cachingShards.shard}`
        : allSaved
          ? `✓ ${ALL_SHARDS.length}/${ALL_SHARDS.length} Saved`
          : `${savedLetters.length}/${ALL_SHARDS.length} Saved`,
      tone: allSaved ? 'up' : 'blue',
      progress: cachingShards ? Math.round((cachingShards.done / cachingShards.total) * 100) : undefined,
      etaText: cachingShards
        ? (() => {
            const elapsed = (Date.now() - cachingShards.startedAt) / 1000;
            const rate = cachingShards.done > 0 ? cachingShards.done / Math.max(0.2, elapsed) : 0;
            const eta = rate > 0 ? (cachingShards.total - cachingShards.done) / rate : null;
            return `${cachingShards.done}/${cachingShards.total} · ${formatElapsed(Date.now() - cachingShards.startedAt)} · ${formatEta(eta)}`;
          })()
        : undefined,
      actionLabel: cachingShards ? `Saving ${cachingShards.shard}…` : allSaved ? '✓ All Saved' : `Save All ${ALL_SHARDS.length} Files`,
      onAction: handleCacheAllShards,
    },
    {
      id: 'knowledge',
      icon: <BookOpen size={16} className="tone-violet" />,
      title: 'Strategy Knowledge Bank · 500 Screens + 25 Learn Playbooks',
      size: `${kbCount} Indian market screens & ${PLAYBOOK_ENTRIES.length} investing playbooks`,
      why: 'Search Screener rules by theme/formula and learn timeless strategies locally without downloading an LLM',
      ready: kbReady,
      badge: kbReady ? '✓ Ready' : 'Not loaded yet',
      tone: kbReady ? 'up' : 'blue',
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
      why: 'Fund values, exchange rates and headlines are refreshed from outside services (MFAPI, ExchangeRate API, RSS2JSON, publishers). Nothing about you is sent',
      ready: webOn,
      badge: webOn ? '✓ Enabled' : 'This Site Only',
      tone: webOn ? 'up' : 'warn',
      actionLabel: webOn ? 'Switch Off' : 'Switch On',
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
            Checks ({REFRESH_TASKS.length})
          </button>
        </div>

        <div className="kp-modal-body">
          {statusBanner && (
            <div className="kp-note" role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
                  Sync and verify your 3-year NSE &amp; BSE panel ({panel ? `${panel.days} sessions · ` : ''}{stockCountText(universe?.total)} tickers), 500 strategy screens &amp; live feeds cleanly — without downloading a 680 MB AI model. Manage optional local AI models separately in the <strong>On-Browser AI Models</strong> tab.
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
                        role="checkbox"
                        aria-checked={isChecked}
                        onClick={() => toggleChosen(st.id)}
                        aria-label={`Include in the sync: ${st.title}`}
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: 6,
                          border: `1.5px solid ${isChecked ? 'var(--kp-accent)' : 'var(--kp-hairline-strong)'}`,
                          background: isChecked ? 'var(--kp-mint-soft)' : 'transparent',
                          color: 'var(--kp-accent)',
                          display: 'grid',
                          placeItems: 'center',
                          flexShrink: 0,
                          cursor: 'pointer',
                        }}
                      >
                        {isChecked && <Check size={13} />}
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
                  {full && <span className="kp-badge up">Ready · {full.days}d</span>}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--kp-text-2)' }}>
                  Daily closes &amp; volumes of {full ? <strong>{full.coreCount}</strong> : 'the'} leading NSE stocks, adjusted for splits, bonuses, consolidations &amp; demergers, {full ? <strong>{Object.keys(full.indices).length}</strong> : 'all'} official indices, delivery %, FII/DII OI, bulk/block deals &amp; BSE filings{full ? ` (${full.dates[0]} → ${full.asOf})` : ''}.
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
                  {kbReady && <span className="kp-badge up">Ready</span>}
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

          {/* ==================== TAB 3: WHEN NEW PRICES ARRIVE ==================== */}
          {tab === 'schedule' && (
            <>
              <div className="kp-verdict">
                <div className="kp-verdict-head">
                  <div className="kp-verdict-title">How New Prices Reach You</div>
                  <span className={`kp-badge ${freshness.fresh ? 'up' : 'warn'}`}>{freshness.label}</span>
                </div>
                <div className="kp-verdict-summary">
                  {PRICES_ARRIVE} While the terminal is open it looks by itself: every few minutes as long as a session is missing, otherwise every 15 minutes{webOn ? ', with headlines and exchange rates' : ''}.
                  {liveMeta.liveMfNav ? ` Newest fund value seen: ${liveMeta.liveMfNav.scheme}, ₹${liveMeta.liveMfNav.nav} on ${liveMeta.liveMfNav.date}.` : ''}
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
                        onClick={() => runScheduleTasks([t])}
                      >
                        <Play size={11} /> {running ? 'Checking…' : 'Run now'}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className="kp-primary-btn"
                  disabled={Boolean(busyTask)}
                  onClick={() => runScheduleTasks(REFRESH_TASKS)}
                >
                  <RefreshCw size={14} /> Run {REFRESH_TASKS.length} checks now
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
