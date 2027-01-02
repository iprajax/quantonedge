import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Bell,
  BookOpen,
  Brain,
  Briefcase,
  ChevronDown,
  ChevronRight,
  Command,
  Compass,
  Cpu,
  Database,
  Flame,
  Globe,
  History,
  Layers,
  Loader2,
  Menu,
  Mic,
  MicOff,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Pin,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Send,
  Sliders,
  Sparkles,
  Square,
  Sun,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  AnswerProvenance,
  CardPayload,
  CatalogData,
  ChatThread,
  ChatTurn,
  LiveFeedsData,
  MarketPanelData,
  MemoryBullet,
  OntologySeed,
  PersonaId,
  PersonalizationProfile,
  ThemeMode,
} from './types';
import {
  describeDataFreshness,
  formatIstTimestamp,
  getMarketSessionPhase,
  latestTradingDayIst,
  measureDynamicFreshness,
  readRefreshRuns,
  runScheduledMarketRefresh,
  setTradingHolidays,
} from './core/marketRefresher';
import { parseIsoMs, resolveProvenanceState } from './state/provenanceState';
import { resolveRuntimeMode } from './state/runtimeMode';
import { PLAYBOOK_ENTRIES, searchPlaybook } from './core/playbook';
import { coveredLocally, decideWebSearch, type WebIntentKind } from './core/webIntent';
import { StockOntology } from './core/stockOntology';
import { parseUniverseData, type UniverseIndex } from './core/universeLoader';
import {
  PERSONAS,
  buildStableSystemPrefix,
  extractPersonalFacts,
  greetingForProfile,
  personalizedStarters,
} from './core/personalization';
import { LocalStore, MAX_NOTES, MAX_PINS, MAX_WATCH, PROFILE_KEY, pinnedThenNewest } from './core/storage';
import { checkAlert } from './core/priceAlerts';
import { hasHistory, sayDate } from './core/stockHistory';
import { MODEL_TIP_OFF_COMMAND, MODEL_TIP_TO, MODEL_TIP_USE_COMMAND, modelTipBlock, shouldSkipSummary, shouldSuggestModel, WEB_SUMMARY_CAP_MS } from './core/modelTip';
import { initGlobalTelemetry, setTelemetryContext, track, trackPageView } from './core/telemetry';
import { dropOldCaches, fetchCachedJson } from './core/dataCache';
import { labelStock } from './core/stockLookup';
import { ipoPipeline } from './core/ipoBooks';
import { stockCountText } from './core/stockCount';
import { INITIAL_CHAT_FLOW, reduceChatFlow, type ChatEvent, type ChatFlowState } from './state/chatFlow';
import { contextOf, pagesOf } from './state/chatDesk';
import { useSavedList } from './state/useSavedList';
import type { SaveResult } from './state/savedList';
import { shortTitle, type PageEntry } from './state/pageStack';
import type { ConversationContext, SuspendedPlan } from './state/conversationContext';
import { buildPlanWrapUpCard, isAnomalyIntentQuery, planQuery, type PlanDone } from './term/planner';
import {
  clearPackCache,
  loadAlgoRouter,
  loadEngine,
  loadedAlgoRouter,
  loadedEngine,
  prefetchEngines,
  runTerminalCommand,
  type RunContext,
} from './term/engineLoader';
import { ALGO_COUNT } from './core/algoCount';
import {
  ACE_SECTION_LABELS,
  LS_ACE_KEY,
  buildAcePlaybookPrompt,
  createSeedAcePlaybook,
  curateAceDeltas,
  getActiveRewireToolsForTrigger,
  loadAcePlaybook,
  parseToolRewireIntent,
  reflectOnTurn,
  saveAcePlaybook,
  type AceDeltaOp,
  type AcePlaybookState,
  type AceReflectionResult,
} from './core/acePlaybook';
import { buildContextPills, pillLabel } from './term/contextPills';
import { trendingTopics } from './term/trending';
import { alertCondition, sayHit } from './term/savedCards';
import { commandChoice, commandList, isCommand, suggestCommands } from './term/commandList';
import {
  DEFAULT_MODEL_PRESET,
  MODEL_PRESETS,
  getAutoReuseDefault,
  getCachedModelMap,
  getSavedDefaultPreset,
  hasSavedDefaultPreset,
  defaultPresetFor,
  isModelCached,
  litertEngine,
  isFollowUpPrompt,
  probeWebGpu,
  setSavedDefaultPreset,
  type LlmStatus,
  type ModelPresetId,
  type WebGpuProbe,
} from './ai/litertEngine';
import { voiceController, type VoiceSnapshot } from './ai/voiceEngine';
import { LandingPage } from './components/LandingPage';
import { ResultCard } from './components/ResultCard';
import { MarkdownText } from './components/MarkdownText';
import { TickerWheel } from './components/TickerWheel';
import { Dialog } from './components/Dialog';
import { WatchRows } from './components/WatchRows';
import { rowButton } from './components/rowButton';
import { useStockHistory } from './components/useStockHistory';
import type { InspectorTab } from './components/InspectorPane';
import type { SetupHubTab } from './components/SetupDataModal';
import type { StrategyHubTab } from './components/StrategyHubModal';
import type { AlgoLabTab } from './components/AlgoLabModal';

const CommandPalette = lazy(() => import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette })));
const PersonalizationModal = lazy(() => import('./components/PersonalizationModal').then((m) => ({ default: m.PersonalizationModal })));
const InspectorPane = lazy(() => import('./components/InspectorPane').then((m) => ({ default: m.InspectorPane })));
const WhatIfCalculator = lazy(() => import('./components/WhatIfCalculator').then((m) => ({ default: m.WhatIfCalculator })));
const SetupDataModal = lazy(() => import('./components/SetupDataModal').then((m) => ({ default: m.SetupDataModal })));
const StrategyHubModal = lazy(() => import('./components/StrategyHubModal').then((m) => ({ default: m.StrategyHubModal })));
const AlgoLabModal = lazy(() => import('./components/AlgoLabModal').then((m) => ({ default: m.AlgoLabModal })));
import { ExplainToggleButton, ExplainabilityPanel, OriginBadges, TopRightFreshnessLabel } from './components/ProvenanceBar';
import {
  ChatInferenceProgressLine,
  ChatModelDownloadLine,
  ChatPlanProgressLine,
  type ActiveInferenceMeta,
  type ActivePlanProgress,
} from './components/ChatProgressLine';
import { InChatOnboarding } from './components/InChatOnboarding';
import { BrandLogo } from './components/BrandLogo';
import { setAnimatedFaviconBusy, startAnimatedFavicon } from './core/animatedFavicon';

/** Queries, fetching and ranking are downloaded only when a search actually runs (a search needs the network anyway). */
const loadWebSearch = () => import('./core/webSearch');
/** From this width the canvas sits beside the chat; below it, it opens over the chat. Same value as in theme.css. */
const canvasHasRoom = () => window.matchMedia('(min-width: 1260px)').matches;

interface ChatRun {
  threadId: string;
  /** False once Stop was pressed: nothing may be added after that. */
  live: boolean;
  /** Says in the chat that the run was stopped, and keeps what was already done. */
  onStop: () => void;
}

const idOf = (item: string | { id: string }) => (typeof item === 'string' ? item : item.id);

/** Undo: the removed items go back to their places, next to whatever was added or changed since. */
function putBack<T extends string | { id: string }>(now: T[], before: T[], removed: T[]): T[] {
  const current = new Map(now.map((x) => [idOf(x), x]));
  const were = new Set(before.map(idOf));
  return [...now.filter((x) => !were.has(idOf(x))), ...before.flatMap((x) => current.get(idOf(x)) ?? (removed.includes(x) ? x : []))];
}

interface ToastAction {
  label: string;
  run: () => void;
}

const PLAYBOOK_TOPICS = PLAYBOOK_ENTRIES.map((e) => `${e.id} ${e.name} ${e.tags.join(' ')}`);

function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/** The open chat comes back after a reload. An empty one is not saved, so it comes back as a new one. */
function withOpenChat(saved: ChatThread[]): ChatThread[] {
  const open = LocalStore.getOpenChat();
  return saved.length && (!open || saved.some((t) => t.id === open)) ? saved : [createEmptyThread(), ...saved];
}

function createEmptyThread(): ChatThread {
  return {
    id: uid('chat'),
    title: 'New Desk Session',
    pinned: false,
    updatedAt: Date.now(),
    turns: [],
  };
}

function resolveEffectiveTheme(mode: ThemeMode): 'dark' | 'light' {
  if (mode === 'dark' || mode === 'light') return mode;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

function initialViewMode(): 'landing' | 'terminal' {
  if (typeof window === 'undefined') return 'landing';
  const h = window.location.hash.toLowerCase();
  return h === '#terminal' || h === '#chat' || h === '#app' ? 'terminal' : 'landing';
}

export const App: React.FC = () => {
  const [viewMode, setViewMode] = useState<'landing' | 'terminal'>(initialViewMode);
  const [landingSection, setLandingSection] = useState<'top' | 'gallery'>('top');

  useEffect(() => {
    if (viewMode === 'terminal') {
      void loadEngine().catch(() => undefined);
      void loadAlgoRouter().catch(() => undefined);
    } else {
      prefetchEngines();
    }
  }, [viewMode]);

  useEffect(() => {
    const onHash = () => setViewMode(initialViewMode());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Static zero-backend datasets
  const [catalog, setCatalog] = useState<CatalogData | null>(null);
  const [panel, setPanel] = useState<MarketPanelData | null>(null);
  const [feeds, setFeeds] = useState<LiveFeedsData | null>(null);
  const [universe, setUniverse] = useState<UniverseIndex | null>(null);
  const [packIndex, setPackIndex] = useState<Record<string, string[]>>({});
  const [bootError, setBootError] = useState<string | null>(null);

  // Persisted browser-local user state
  const [profile, setProfile] = useState<PersonalizationProfile>(() => LocalStore.getProfile());
  const [acePlaybook, setAcePlaybook] = useState<AcePlaybookState>(() => loadAcePlaybook());
  const [turnAceNotes, setTurnAceNotes] = useState<Record<string, AceReflectionResult>>({});
  const [menuOpen, setMenuOpen] = useState<{ desk: boolean; learn: boolean; ai: boolean; explore: boolean }>({
    desk: true,
    learn: true,
    ai: true,
    explore: false,
  });
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => LocalStore.getTheme());
  const [effectiveTheme, setEffectiveTheme] = useState<'dark' | 'light'>(() => resolveEffectiveTheme(LocalStore.getTheme()));

  // State machines
  const [chatFlow, setChatFlow] = useState<ChatFlowState>(INITIAL_CHAT_FLOW);
  const [voiceSnap, setVoiceSnap] = useState<VoiceSnapshot>(() => voiceController.snapshot());
  /** The question being answered now. At most one runs at a time. */
  const runRef = useRef<ChatRun | null>(null);
  /** What each chat has been about: the stocks in focus and any plan that was stopped halfway. */
  const contextsRef = useRef(new Map<string, ConversationContext>());
  const modelChatRef = useRef('');
  /** The page that Back or Forward has moved to; null is the latest. */
  const [pageAt, setPageAt] = useState<number | null>(null);

  // WebGPU + ONNX On-Edge AI state
  const [gpuProbe, setGpuProbe] = useState<WebGpuProbe | null>(null);
  const [llmStatus, setLlmStatus] = useState<LlmStatus>(litertEngine.currentStatus);
  const [activePreset, setActivePreset] = useState<ModelPresetId>(() => getSavedDefaultPreset());
  const [cachedModelMap, setCachedModelMap] = useState<Partial<Record<ModelPresetId, boolean>>>({});
  const [bareMinimumChosen, setBareMinimumChosen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('kp_web_v1_bare_min') === '1';
    } catch {
      return false;
    }
  });
  const pendingAiQuestionRef = useRef<{ text: string; threadId: string } | null>(null);
  // Auto web search is on until the user turns it off; a ref so the send pipeline always reads the current choice.
  const [webAuto, setWebAuto] = useState<boolean>(() => LocalStore.getWebSearchAuto());
  const [liveHeadlines, setLiveHeadlines] = useState<LiveFeedsData['news']>([]);
  const webAutoRef = useRef(webAuto);
  const webNoticeShownRef = useRef(false);
  useEffect(() => {
    webAutoRef.current = webAuto;
    LocalStore.setWebSearchAuto(webAuto);
  }, [webAuto]);

  // Warm the publisher feeds while the desk is open and web search is on: the first current-affairs question then
  // reads them at once, and the suggestions follow today's headlines. `/web off` stops it.
  useEffect(() => {
    if (viewMode !== 'terminal' || !webAuto) {
      setLiveHeadlines([]);
      return;
    }
    let stop = false;
    const pull = async () => {
      if (stop || document.visibilityState !== 'visible') return;
      const mod = await import('./core/newsFeeds').catch(() => null);
      const loaded = await mod?.loadNewsFeeds().catch(() => null);
      if (stop || !loaded?.articles.length) return;
      setLiveHeadlines(
        loaded.articles.slice(0, 160).map((a) => ({ title: a.title, link: a.url, source: a.publisher, pubDate: a.publishedMs ? new Date(a.publishedMs).toISOString() : '', summary: a.summary })),
      );
    };
    const first = window.setTimeout(pull, 1500);
    const every = window.setInterval(pull, 10 * 60_000 + 5_000);
    return () => {
      stop = true;
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [viewMode, webAuto]);


  // Calm Workspace UI state (Right Inspector defaults CLOSED so zero empty void!)
  const [input, setInput] = useState('');
  const [acIndex, setAcIndex] = useState(0);
  const [acDismissed, setAcDismissed] = useState(false);
  const acMovedRef = useRef(false);
  const acActiveRef = useRef<HTMLButtonElement | null>(null);
  const [chatSearch, setChatSearch] = useState('');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('live');
  const [personaMenuOpen, setPersonaMenuOpen] = useState(false);
  const [plusSheetOpen, setPlusSheetOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'profile' | 'ace' | 'ai' | null>(null);
  const [setupHubTab, setSetupHubTab] = useState<SetupHubTab | null>(null);
  const [strategyHubTab, setStrategyHubTab] = useState<StrategyHubTab | null>(null);
  const [algoLabTab, setAlgoLabTab] = useState<AlgoLabTab | null>(null);
  const [whatIfOpen, setWhatIfOpen] = useState(false);
  const [wheelEntity, setWheelEntity] = useState<OntologySeed | null>(null);
  const [wheelAnchor, setWheelAnchor] = useState<{ x: number; y: number } | null>(null);
  const [expandedCard, setExpandedCard] = useState<{ title: string; card: CardPayload } | null>(null);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [openExplainIds, setOpenExplainIds] = useState<Record<string, boolean>>({});
  const [nowIstLabel, setNowIstLabel] = useState<string>(() => formatIstTimestamp(Date.now()));
  const [activeInference, setActiveInference] = useState<ActiveInferenceMeta | null>(null);
  const [activePlanProgress, setActivePlanProgress] = useState<ActivePlanProgress | null>(null);
  const downloadStartRef = useRef<number>(Date.now());
  const prevLlmStateRef = useRef<string>('idle');
  const [toast, setToast] = useState<{ text: string; action?: ToastAction } | null>(null);
  const toastTimerRef = useRef(0);
  const storageNoticeRef = useRef(new Set<SaveResult>());

  const showToast = useCallback((text: string, action?: ToastAction) => {
    window.clearTimeout(toastTimerRef.current);
    setToast({ text, action });
    toastTimerRef.current = window.setTimeout(() => setToast(null), action ? 9000 : Math.max(2800, text.length * 55));
  }, []);

  const noticeStorage = useCallback(
    (result: SaveResult) => {
      if ((result !== 'trimmed' && result !== 'full') || storageNoticeRef.current.has(result)) return;
      storageNoticeRef.current.add(result);
      showToast(
        result === 'trimmed'
          ? "This browser's space for the site is full, so charts and messages in your oldest chats are no longer kept."
          : "The last change could not be saved: this browser's space for the site is full. Delete some chats or pinned answers.",
      );
    },
    [showToast],
  );

  // What the person keeps in this browser. Each list is merged with what other open tabs have saved.
  const [threads, setThreads] = useSavedList(LocalStore.chats, { init: withOpenChat, wait: 750, hold: Boolean(activeInference), onSave: noticeStorage });
  const [memories, setMemories] = useSavedList(LocalStore.memory, { onSave: noticeStorage });
  const [watchlist, setWatchlist] = useSavedList(LocalStore.watchlist, { onSave: noticeStorage });
  const [alerts, setAlerts] = useSavedList(LocalStore.alerts, { onSave: noticeStorage });
  const [pinned, setPinned] = useSavedList(LocalStore.pinned, { onSave: noticeStorage });
  const [activeThreadId, setActiveThreadId] = useState<string>(() => {
    const open = LocalStore.getOpenChat();
    return threads.some((t) => t.id === open) ? open : threads[0].id;
  });
  useEffect(() => LocalStore.setOpenChat(activeThreadId), [activeThreadId]);

  const removeWithUndo = useCallback(
    <T extends string | { id: string }>(list: T[], setList: React.Dispatch<React.SetStateAction<T[]>>, gone: (item: T) => boolean, said: string) => {
      const removed = list.filter(gone);
      if (!removed.length) return;
      setList((prev) => prev.filter((x) => !gone(x)));
      showToast(said, { label: 'Undo', run: () => setList((now) => putBack(now, list, removed)) });
    },
    [showToast],
  );

  const addNote = useCallback(
    (text: string, source: MemoryBullet['source']): boolean => {
      if (memories.some((m) => m.text === text)) return false;
      if (memories.length >= MAX_NOTES) {
        showToast(`Not saved: you have ${MAX_NOTES} notes, the most this site keeps. Delete one first.`);
        return false;
      }
      setMemories((prev) => [{ id: uid('mem'), text, source, createdAt: Date.now() }, ...prev]);
      return true;
    },
    [memories, setMemories, showToast],
  );

  const streamRef = useRef<HTMLElement | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);
  const userScrolledUpRef = useRef(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [visibleTurnLimit, setVisibleTurnLimit] = useState(18);
  const turnRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const scrollStreamToBottom = useCallback((force = false, smooth = false) => {
    const el = streamRef.current;
    if (!el) return;
    if (!force && userScrolledUpRef.current) return;
    requestAnimationFrame(() => {
      const box = streamRef.current;
      if (!box) return;
      if (smooth) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
      else box.scrollTop = box.scrollHeight;
    });
  }, []);

  const scrollCommandTurnToTop = useCallback((userTurnId: string) => {
    // Wait 2 frames so the completed reply card + its D3 VizFrame height reservation exist in DOM
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (userScrolledUpRef.current) return;
        const box = streamRef.current;
        const target = turnRefs.current[userTurnId];
        if (!box || !target) return;
        const boxRect = box.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const nextTop = Math.max(0, box.scrollTop + (targetRect.top - boxRect.top) - 12);
        box.scrollTo({ top: nextTop, behavior: 'smooth' });
      });
    });
  }, []);

  // The address follows the view. Opening or leaving the desk has added its own history entry before this runs.
  useEffect(() => {
    document.body.className = viewMode === 'landing' ? 'mode-landing' : 'mode-terminal';
    if (viewMode === 'terminal' && window.location.hash !== '#terminal') {
      window.history.replaceState(null, '', '#terminal');
    } else if (viewMode === 'landing' && window.location.hash === '#terminal') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, [viewMode]);

  const activeThread = useMemo(() => threads.find((t) => t.id === activeThreadId), [threads, activeThreadId]);

  // The open chat was deleted in another tab.
  useEffect(() => {
    if (activeThread) return;
    const empty = threads.find((t) => !t.turns.length) ?? createEmptyThread();
    setThreads((prev) => (prev.some((t) => t.id === empty.id) ? prev : [empty, ...prev]));
    setActiveThreadId(empty.id);
  }, [activeThread, threads, setThreads]);

  // Another tab changed the profile or what the site has learned; the lists follow on their own.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === PROFILE_KEY) setProfile(LocalStore.getProfile());
      if (e.key === LS_ACE_KEY) setAcePlaybook(loadAcePlaybook());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Apply Midnight Desk / Warm Paper theme
  useEffect(() => {
    LocalStore.setTheme(themeMode);
    const apply = () => {
      const resolved = resolveEffectiveTheme(themeMode);
      setEffectiveTheme(resolved);
      document.documentElement.setAttribute('data-theme', resolved);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', resolved === 'dark' ? '#101312' : '#EEF2F0');
    };
    apply();
    const mq = window.matchMedia?.('(prefers-color-scheme: light)');
    const handler = () => themeMode === 'system' && apply();
    mq?.addEventListener?.('change', handler);
    return () => mq?.removeEventListener?.('change', handler);
  }, [themeMode]);

  useEffect(() => LocalStore.setProfile(profile), [profile]);
  useEffect(() => saveAcePlaybook(acePlaybook), [acePlaybook]);

  // Reset progressive turn window & land right at the bottom of the last message on reload / thread switch
  useEffect(() => {
    setVisibleTurnLimit(18);
    setPageAt(null);
    userScrolledUpRef.current = false;
    setShowScrollBottom(false);
  }, [activeThreadId]);

  useEffect(() => {
    if (viewMode !== 'terminal') return;
    const box = streamRef.current;
    if (!box) return;
    // Empty Day-0 welcome screen MUST open cleanly at the top (scrollTop = 0);
    // threads with existing messages land cleanly at the bottom of the last message!
    if (!activeThread || activeThread.turns.length === 0) {
      box.scrollTop = 0;
      userScrolledUpRef.current = false;
      setShowScrollBottom(false);
      return;
    }
    userScrolledUpRef.current = false;
    setShowScrollBottom(false);

    let settled = false;
    const disarm = () => {
      settled = true;
    };
    const snapBottom = () => {
      if (settled || userScrolledUpRef.current) return;
      const el = streamRef.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
      setShowScrollBottom(false);
    };

    snapBottom();
    const r1 = requestAnimationFrame(() => {
      snapBottom();
      requestAnimationFrame(snapBottom);
    });
    const t1 = window.setTimeout(snapBottom, 120);
    const t2 = window.setTimeout(snapBottom, 360);
    const t3 = window.setTimeout(snapBottom, 760);
    const tEnd = window.setTimeout(() => {
      settled = true;
    }, 1350);

    const inner = box.firstElementChild as HTMLElement | null;
    let ro: ResizeObserver | null = null;
    if (inner && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => snapBottom());
      ro.observe(inner);
    }

    box.addEventListener('wheel', disarm, { passive: true });
    box.addEventListener('touchstart', disarm, { passive: true });
    box.addEventListener('pointerdown', disarm, { passive: true });

    return () => {
      settled = true;
      cancelAnimationFrame(r1);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.clearTimeout(tEnd);
      ro?.disconnect();
      box.removeEventListener('wheel', disarm);
      box.removeEventListener('touchstart', disarm);
      box.removeEventListener('pointerdown', disarm);
    };
  }, [viewMode, activeThreadId]);

  const fullHydrateRef = useRef<Promise<void> | null>(null);
  const coreRef = useRef<Promise<any> | null>(null);
  const panelRef = useRef<MarketPanelData | null>(null);
  const feedsRef = useRef<LiveFeedsData | null>(null);

  const loadCore = useCallback(() => {
    coreRef.current ??= fetch('./data/landing_core.json', { cache: 'no-cache' }) // it says which date's files to load
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    return coreRef.current;
  }, []);

  const ensureFullDatasets = useCallback(() => {
    if (fullHydrateRef.current) return fullHydrateRef.current;
    const t0 = performance.now();
    void dropOldCaches();
    // Saved copies are kept under the date of the data, so a new session's files replace them.
    fullHydrateRef.current = loadCore()
      .then((core) => {
        const ver: string | undefined = core?.asOf;
        return Promise.all([
          fetchCachedJson<CatalogData>('./data/catalog.json', ver),
          fetchCachedJson<MarketPanelData>('./data/market_panel.json', ver),
          fetchCachedJson<LiveFeedsData>('./data/live_feeds.json', ver),
          fetchCachedJson<Record<string, string[]>>('./data/pack_index.json', ver),
          fetchCachedJson<any>('./data/universe_latest.json', ver).catch(() => null),
        ]);
      })
      .then(([cat, pan, fds, idx, univRaw]) => {
        setCatalog(cat);
        setPanel(pan);
        panelRef.current = pan;
        setTradingHolidays(fds.holidays?.map((h) => h.date));
        setFeeds(fds);
        feedsRef.current = fds;
        setPackIndex(idx);
        if (univRaw) setUniverse(parseUniverseData(univRaw));
        track('app_boot_ready', {
          ms: Math.round(performance.now() - t0),
          universe_count: pan?.universeCount ?? 0,
          stage: 'full_hydrated',
        });
      })
      .catch((e) => {
        fullHydrateRef.current = null;
        setBootError(e instanceof Error ? e.message : 'Failed to load static market datasets.');
      });
    return fullHydrateRef.current;
  }, [loadCore]);

  // Trigger Stage-2 full dataset hydration immediately whenever user opens Terminal or Gallery
  const hasAlerts = alerts.length > 0;
  useEffect(() => {
    if (viewMode === 'terminal' || landingSection === 'gallery' || hasAlerts) {
      void ensureFullDatasets();
    }
  }, [viewMode, landingSection, hasAlerts, ensureFullDatasets]);

  // Krera-style 2-Stage Zero-Backend Boot:
  // Stage 1: Fetch tiny `landing_core.json` (~30 KB raw / ~8 KB Brotli!) for instant Landing render (<150ms, -99% bounce egress)
  // Stage 2: Hydrate full 3Y panel + catalog + feeds on-demand or when entering Terminal (cached in browser Cache API!)
  useEffect(() => {
    let alive = true;
    const bootStart = performance.now();
    const stopTelemetry = initGlobalTelemetry();

    void loadCore().then((core) => {
      if (!alive) return;
      if (!core) {
        void ensureFullDatasets();
        return;
      }
      setPanel((prev) => prev || core);
      track('app_boot_ready', {
        ms: Math.round(performance.now() - bootStart),
        universe_count: core.universeCount ?? 0,
        stage: 'landing_core',
      });
    });

    probeWebGpu().then(async (p) => {
      if (!alive) return;
      setGpuProbe(p);
      setTelemetryContext({ webgpu_tier: p.tier });
      track('webgpu_capability', { supported: p.supported, tier: p.tier, shader_f16: p.shaderF16 });
      // First visit: nothing chosen yet, so the default follows what this device can run. A choice already made is never changed.
      if (!hasSavedDefaultPreset()) {
        const first = defaultPresetFor(p);
        setSavedDefaultPreset(first);
        setActivePreset(first);
      }
      // "Reuse my downloaded default when I return": gently warm up ONLY if already cached locally
      if (getAutoReuseDefault()) {
        const saved = getSavedDefaultPreset();
        const spec = MODEL_PRESETS[saved];
        const canRun = !spec.requiresWebGpu || p.supported;
        if (canRun && (await isModelCached(saved)) && !litertEngine.ready) {
          litertEngine.load(saved);
        }
      }
    });
    litertEngine.refreshCacheState();
    const unsubLlm = litertEngine.onStatus((s) => alive && setLlmStatus(s));
    const unsubVoice = voiceController.subscribe((s) => alive && setVoiceSnap(s));
    const stopFavicon = startAnimatedFavicon();

    // Live IST session clock (updates every 30s so every session stays aware of current date & time)
    const clockTimer = window.setInterval(() => {
      if (alive) setNowIstLabel(formatIstTimestamp(Date.now()));
    }, 30_000);

    return () => {
      alive = false;
      window.clearInterval(clockTimer);
      unsubLlm();
      unsubVoice();
      stopFavicon();
      stopTelemetry();
    };
  }, []);

  const modelTipShownRef = useRef(false);
  useEffect(() => {
    panelRef.current = panel;
    feedsRef.current = feeds;
  }, [panel, feeds]);

  // Continuous dynamic freshness & auto-download loop inside Terminal:
  // Measures exact IST clock vs panel/feeds dates. While today's market data isn't in yet it looks every 3 min (+ on tab
  // focus / online) at a file under 1 KB, and downloads the data itself only once; after that, news and FX every 15 min.
  useEffect(() => {
    if (viewMode !== 'terminal') return;
    let alive = true;
    let timerId: number | null = null;
    let lastAttemptMs = 0;

    const scheduleNext = (delaySec: number) => {
      if (!alive) return;
      if (timerId != null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        void runCycle(false);
      }, Math.max(45, delaySec) * 1000);
    };

    const runCycle = async (forceNow: boolean) => {
      if (!alive) return;
      const now = Date.now();
      if (!forceNow && document.visibilityState === 'hidden') {
        scheduleNext(900); // nobody is looking; coming back to the tab checks straight away
        return;
      }
      if (!forceNow && now - lastAttemptMs < 40_000) return;
      lastAttemptMs = now;
      await ensureFullDatasets(); // otherwise this finds nothing loaded yet and downloads it all a second time
      if (!alive) return;
      const curPanel = panelRef.current;
      const curFeeds = feedsRef.current;
      const beforeFresh = measureDynamicFreshness(curPanel, curFeeds, now);
      try {
        const res = await runScheduledMarketRefresh({
          forceTaskId: beforeFresh.needsDownload ? 'daily-prices' : undefined,
          probeLivePublicApi: true,
          currentPanel: curPanel,
          currentFeeds: curFeeds,
        });
        if (!alive) return;
        let updated = false;
        if (res.panel) {
          setPanel(res.panel);
          panelRef.current = res.panel;
          updated = true;
        }
        if (res.feeds) {
          setFeeds(res.feeds);
          feedsRef.current = res.feeds;
          updated = true;
        }
        if (updated) clearPackCache();
      } catch {
        // Offline / transient network error — keep retrying on schedule
      }
      const afterFresh = measureDynamicFreshness(panelRef.current, feedsRef.current, Date.now());
      scheduleNext(afterFresh.recommendedRetrySec);
    };

    void runCycle(true);

    const onFocusOrOnline = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const f = measureDynamicFreshness(panelRef.current, feedsRef.current, Date.now());
      if (f.needsDownload) void runCycle(false);
    };
    window.addEventListener('online', onFocusOrOnline);
    document.addEventListener('visibilitychange', onFocusOrOnline);

    return () => {
      alive = false;
      if (timerId != null) window.clearTimeout(timerId);
      window.removeEventListener('online', onFocusOrOnline);
      document.removeEventListener('visibilitychange', onFocusOrOnline);
    };
  }, [viewMode, ensureFullDatasets]);

  useEffect(() => {
    setAnimatedFaviconBusy(chatFlow.busy);
  }, [chatFlow.busy]);

  // Build live StockOntology (curated Nifty 500 + full NSE & BSE ticker directory)
  const ontology = useMemo(() => {
    const ont = new StockOntology();
    if (catalog?.ontology) {
      ont.seed(catalog.ontology, panel?.names || {}, []);

      if (universe) ont.registerUniverse(universe);
    }
    return ont;
  }, [catalog, panel, universe]);

  // What the headlines are about, as questions — offered as follow-up suggestions. With web search on, the publisher
  // feeds are downloaded whole (no search words are sent) so the suggestions are minutes old; with it off, only the
  // synced headlines are used and no request is made.
  const trending = useMemo(
    () => trendingTopics(liveHeadlines.length ? [...liveHeadlines, ...(feeds?.news || [])] : feeds?.news, ontology, Date.now()),
    [feeds, liveHeadlines, ontology],
  );
  const trendingRef = useRef(trending);
  trendingRef.current = trending;

  // Shared RunContext for both Landing Showcase live D3 previews and Live Terminal
  const sharedRunCtx = useMemo<RunContext | null>(() => {
    if (!catalog || !panel || !feeds) return null;
    return {
      catalog,
      panel,
      feeds,
      packIndex,
      ontology,
      universe,
      watchlist,
      alerts,
      profile,
      memories,
      onAddAlert: (a) => setAlerts((prev) => [a, ...prev]),
      onRemoveAlerts: (ids) => removeWithUndo(alerts, setAlerts, (a) => ids.includes(a.id), ids.length === 1 ? 'Price alert removed' : `${ids.length} price alerts removed`),
      onTrackWatch: (sym) => {
        const ent = ontology.resolve(sym);
        if (ent) contextsRef.current.get(activeThreadId)?.recordTurn([ent]);
      },
      onAddMemory: (txt) => addNote(txt, 'chat'),
      onForgetNotes: (ids) => removeWithUndo(memories, setMemories, (m) => ids.includes(m.id), ids.length === 1 ? 'Note forgotten' : `${ids.length} notes forgotten`),
      onResetModelMemory: () => {
        const loaded = litertEngine.ready;
        void litertEngine.resetConversation();
        return loaded;
      },
    };
  }, [catalog, panel, feeds, packIndex, ontology, universe, watchlist, alerts, profile, memories, activeThreadId, addNote, removeWithUndo]);

  // Price alerts are compared with the closing prices whenever the full price data arrives, and again when it is renewed.
  const pricesNeeded = [...alerts.map((a) => a.symbol), ...(wheelEntity?.symbol ? [wheelEntity.symbol] : [])];
  const historyLoads = useStockHistory(pricesNeeded, sharedRunCtx && panel, universe);
  const reachedAlerts = useMemo(
    () =>
      sharedRunCtx
        ? alerts.flatMap((alert) => {
            const hit = checkAlert(alert, sharedRunCtx.panel, universe).news[0];
            return hit ? { id: alert.id, text: `${alert.symbol} ${alertCondition(alert)}: ${sayHit(alert, hit)}` } : [];
          })
        : [],
    [alerts, sharedRunCtx, universe, historyLoads],
  );
  const markAlertsSeen = () => {
    const ids = new Set(reachedAlerts.map((r) => r.id));
    if (ids.size && panel) setAlerts((prev) => prev.map((a) => (ids.has(a.id) ? { ...a, seen: panel.asOf } : a)));
  };

  useEffect(() => {
    getCachedModelMap().then((m) => setCachedModelMap(m)).catch(() => {});
    if (llmStatus.state !== prevLlmStateRef.current) {
      if (llmStatus.state === 'downloading' || llmStatus.state === 'compiling') {
        downloadStartRef.current = Date.now();
      }
      prevLlmStateRef.current = llmStatus.state;
    }
  }, [llmStatus]);

  const runtimeMode = useMemo(
    () =>
      resolveRuntimeMode({
        llmStatus,
        defaultPresetId: activePreset,
        cachedMap: cachedModelMap,
        gpuProbe,
        panelAsOf: panel?.asOf,
        universeCount: universe?.total || panel?.universeCount,
        profile,
        memoriesCount: memories.length,
        bareMinimumChosen,
        commandCount: catalog?.commands.length,
        visualCount: catalog?.visuals.length,
      }),
    [llmStatus, activePreset, cachedModelMap, gpuProbe, panel?.asOf, panel?.universeCount, universe?.total, profile, memories.length, bareMinimumChosen, catalog],
  );

  // Sync live GA4 context + SPA virtual page_view across Landing / Visual Gallery / Terminal
  useEffect(() => {
    setTelemetryContext({
      view_mode: viewMode === 'terminal' ? 'terminal' : landingSection === 'gallery' ? 'gallery' : 'landing',
      runtime_mode: runtimeMode.mode,
      ai_preset: activePreset,
      webgpu_tier: gpuProbe?.tier || 'unknown',
    });
  }, [viewMode, landingSection, runtimeMode.mode, activePreset, gpuProbe?.tier]);

  useEffect(() => {
    const spaView = viewMode === 'terminal' ? 'terminal' : landingSection === 'gallery' ? 'gallery' : 'landing';
    trackPageView(spaView);
  }, [viewMode, landingSection]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => {
          if (!v) track('command_palette_open', { via: 'kbd' });
          return !v;
        });
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setPersonaMenuOpen(false);
        setPlusSheetOpen(false);
        setWheelEntity(null);
        setWhatIfOpen(false);
        setSetupHubTab(null);
        setStrategyHubTab(null);
        setAlgoLabTab(null);
        setSettingsTab(null);
        setExpandedCard(null);
        setHistoryModalOpen(false);
        if (!canvasHasRoom()) setInspectorOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const latestCard = useMemo(() => {
    const turns = activeThread?.turns || [];
    for (let i = turns.length - 1; i >= 0; i--) {
      const t = turns[i];
      if (t.role === 'assistant' && t.card?.card && !t.card.error) {
        return {
          title: t.card.card.headline || t.card.card.kicker,
          command: t.command || '',
          card: t.card,
          pills: t.pills ?? [],
        };
      }
    }
    return null;
  }, [activeThread?.turns]);

  const contextFor = (threadId: string): ConversationContext => {
    let context = contextsRef.current.get(threadId);
    if (!context) {
      context = contextOf(threads.find((t) => t.id === threadId)?.turns ?? [], ontology);
      contextsRef.current.set(threadId, context);
    }
    return context;
  };

  const updateThread = useCallback(
    (threadId: string, updater: (t: ChatThread) => ChatThread) => {
      setThreads((prev) =>
        prev
          .map((t) => (t.id === threadId ? updater(t) : t))
          .sort(pinnedThenNewest),
      );
    },
    [],
  );

  const appendTurns = useCallback(
    (threadId: string, newTurns: ChatTurn[], maybeTitle?: string, scrollMode: 'bottom' | 'none' = 'none') => {
      updateThread(threadId, (t) => {
        const nextTurns = [...t.turns, ...newTurns];
        const title =
          t.turns.length === 0 && maybeTitle ? shortTitle(maybeTitle.replace(/^\//, ''), 38) : t.title;
        return { ...t, title, updatedAt: Date.now(), turns: nextTurns };
      });
      if (scrollMode === 'bottom') {
        scrollStreamToBottom(false, false);
      }
    },
    [updateThread, scrollStreamToBottom],
  );

  /** Opening the desk is a step in the browser's history, so Back returns to the home page. */
  const enterDesk = useCallback(() => {
    if (window.location.hash !== '#terminal') window.history.pushState(null, '', '#terminal');
    setViewMode('terminal');
    setMobileDrawerOpen(false);
  }, []);

  const openInspector = useCallback(
    (tab: InspectorTab) => {
      enterDesk();
      setInspectorTab(tab);
      setInspectorOpen(true);
    },
    [enterDesk],
  );

  const handleToggleWatch = useCallback(
    (sym: string) => {
      const up = sym.toUpperCase();
      if (watchlist.includes(up)) {
        removeWithUndo(watchlist, setWatchlist, (s) => s === up, `${up} removed from your watchlist`);
      } else if (watchlist.length >= MAX_WATCH) {
        showToast(`Not added: you watch ${MAX_WATCH} stocks, the most this site keeps. Remove one first.`);
      } else {
        setWatchlist((prev) => [up, ...prev]);
        showToast(`${up} added to your watchlist`, { label: 'View', run: () => openInspector('watch') });
      }
    },
    [watchlist, setWatchlist, removeWithUndo, showToast, openInspector],
  );

  const resolveTicker = useCallback((raw: string) => labelStock(raw, { panel, universe, ontology }), [ontology, panel, universe]);

  const openTickerWheel = useCallback(
    (rawTicker: string, anchor?: { x: number; y: number }, strict = false) => {
      const cleaned = (rawTicker || '').replace(/[★•]/g, ' ').trim();
      if (!cleaned) return;
      const sym = labelStock(cleaned, { panel, universe, ontology });
      let ent: OntologySeed | undefined = ontology.resolveExact(sym || cleaned);
      // Before the stock directory has loaded, a label that is all capitals is taken as a code. Part of a name never is.
      const code = sym || (!universe && !strict && /^[A-Z0-9&-]{2,18}$/.test(cleaned) ? cleaned : null);
      if (!ent && code) {
        ent = {
          id: `stock:${code}`,
          type: 'STOCK',
          name: panel?.names?.[code] || universe?.bySymbol.get(code)?.name || code,
          shortName: code,
          symbol: code,
          aliases: [],
          peers: [],
          status: 'NSE Listed',
        };
      }

      if (!ent) return;
      setWheelAnchor(anchor || null);
      setWheelEntity(ent);
    },
    [ontology, panel, universe],
  );

  const handlePinCard = useCallback(
    (card: CardPayload, command?: string) => {
      const title = card.card?.headline || card.card?.kicker || command || 'Saved answer';
      const exists = pinned.find((p) => p.title === title && p.command === (command || ''));
      const view: ToastAction = { label: 'View', run: () => openInspector('pinned') };
      if (exists) {
        removeWithUndo(pinned, setPinned, (p) => p.id === exists.id, 'Unpinned');
      } else if (pinned.length >= MAX_PINS) {
        showToast(`Not pinned: ${MAX_PINS} answers are pinned, the most this site keeps. Unpin one first.`, view);
      } else {
        setPinned((prev) => [{ id: uid('pin'), title, command: command || '', card, pinnedAt: Date.now() }, ...prev]);
        // Beside the chat there is room to show it at once; on a narrow screen it would cover the answer being read.
        if (canvasHasRoom()) openInspector('pinned');
        showToast('Pinned', view);
      }
    },
    [pinned, setPinned, removeWithUndo, showToast, openInspector],
  );

  const buildFreeformDeskContext = useCallback(
    (query: string, entities: OntologySeed[]): string => {
      if (!panel || !feeds) return '';
      const qLow = query.toLowerCase();
      const isIpoQuery = /\b(?:ipo|gmp|allotment|qib|nii|sme|mainboard|atomberg|lalbaba|oyo|fibe|listing\s+gain)\b/i.test(qLow);
      const isPureConcept =
        entities.length === 0 &&
        !isIpoQuery &&
        /\b(?:explain|what\s+is|how\s+does|how\s+do|define|piotroski|f-?score|magic\s+formula|coffee\s+can|minervini|cagr|xirr|sip|dcf|var|cvar|sharpe|sortino|beta|alpha|pe\s+ratio|p\/e|roe|roce|ebitda|ltcg|stcg|compound|diversif)/i.test(
          qLow,
        );
      // Keep pure investing education prompts free of unrelated ticker dumps so compact on-browser models stay 100% focused on the concept!
      if (isPureConcept) return '';

      const nowMs = Date.now();
      const fresh = describeDataFreshness(panel.asOf, nowMs);
      const lines: string[] = [
        `Session IST Clock: ${formatIstTimestamp(nowMs)} IST | Expected latest trading day: ${latestTradingDayIst(nowMs)} | 3Y NSE & BSE Panel last updated: ${panel.asOf} (${fresh.fresh ? 'Latest' : `${fresh.weekdaysBehind} trading days behind`}) | Exchange Feeds last updated: ${feeds.deliveryDate || feeds.generatedAt?.slice(0, 10) || panel.asOf}`,
      ];
      if (isIpoQuery) {
        const eng = loadedEngine();
        if (eng) lines.push(eng.ipoFacts(query, { feeds }));
        return lines.join('\n');
      }
      const n50 = panel.indices['Nifty 50'];
      if (n50) lines.push(`Nifty 50 (${n50.date}): ${n50.close.toLocaleString('en-IN')} (${n50.chg >= 0 ? '+' : ''}${n50.chg.toFixed(2)}%, P/E ${n50.pe ?? '—'})`);
      const bn = panel.indices['Nifty Bank'];
      if (bn) lines.push(`Nifty Bank: ${bn.close.toLocaleString('en-IN')} (${bn.chg >= 0 ? '+' : ''}${bn.chg.toFixed(2)}%)`);
      const targetSyms =
        entities.length > 0
          ? entities.slice(0, 3).map((e) => ({ sym: e.symbol || '', name: e.name }))
          : ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'ICICIBANK', 'SBIN'].map((sym) => ({
              sym,
              name: panel.names[sym] || sym,
            }));
      for (const item of targetSyms) {
        if (item.sym && panel.stocks[item.sym]) {
          const cl = panel.stocks[item.sym].close.filter((v): v is number => v != null && v > 0);
          if (cl.length > 2) {
            const last = cl[cl.length - 1];
            const prev = cl[cl.length - 2];
            const chg = (last / prev - 1) * 100;
            const d = feeds.delivery.find((x) => x.symbol.toUpperCase() === item.sym);
            lines.push(`${item.sym} (${item.name}): close ₹${last.toFixed(2)} (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%)${d ? `, NSE delivery ${d.deliveryPct.toFixed(1)}%` : ''}`);
          }
        }
      }
      const relNews = feeds.news
        .filter((n) => n.title.toLowerCase().includes(qLow) || entities.some((e) => n.title.toLowerCase().includes(e.shortName.toLowerCase())))
        .slice(0, 3);
      if (relNews.length) {
        lines.push('Recent headlines: ' + relNews.map((n) => `${n.title} (${n.source})`).join(' | '));
      }
      return lines.join('\n');
    },
    [panel, feeds],
  );

  // Master Query Router
  const sendQuery = useCallback(
    async (rawText: string, toChat?: string) => {
      const text = rawText.trim();
      if (!text) return;
      const threadId = toChat ?? activeThreadId;
      if (!sharedRunCtx || !catalog) {
        setChatFlow((s) => reduceChatFlow(s, { type: 'Queue', text, threadId }));
        return;
      }

      if (/^https?:\/\/\S+$/i.test(text)) {
        window.open(text, '_blank', 'noopener,noreferrer');
        return;
      }

      // In-chat interactive setup & runtime actions (keeps every onboarding & model flow right inside chat!)
      if (text.startsWith('@@')) {
        setPlusSheetOpen(false);
        setPersonaMenuOpen(false);
        setMobileDrawerOpen(false);
        if (text === '@@open-models') {
          track('onboarding_action', { choice: 'compare_11_models' });
          setSettingsTab('ai');
          return;
        }
        if (text === '@@open-ace') {
          track('ace_studio_action', { action: 'open', section: 'all' });
          setSettingsTab('ace');
          return;
        }
        if (text === '@@open-data-setup') {
          track('setup_modal_open', { tab: 'setup', via: 'chat' });
          setSetupHubTab('setup');
          return;
        }
        if (text === '@@open-profile') {
          track('onboarding_action', { choice: 'personalize' });
          setSettingsTab('profile');
          return;
        }
        if (text === '@@bare-minimum') {
          track('onboarding_action', { choice: 'skip_instant_desk' });
          setBareMinimumChosen(true);
          try {
            localStorage.setItem('kp_web_v1_bare_min', '1');
          } catch {
            // ignore
          }
          showToast('Bare-minimum Instant Desk Mode active (0 MB AI downloaded) — ask any stock, anomaly, or strategy!');
          textareaRef.current?.focus();
          return;
        }
        if (text.startsWith('@@download:')) {
          const preset = text.slice('@@download:'.length) as ModelPresetId;
          if (MODEL_PRESETS[preset]) {
            track('onboarding_action', {
              choice: preset === 'smollm2-135m' ? 'download_lite' : 'download_default',
              preset,
            });
            setActivePreset(preset);
            setSavedDefaultPreset(preset);
            litertEngine.load(preset).then((ok) => {
              if (ok) {
                showToast(`${MODEL_PRESETS[preset].name} is live locally!`);
                const waiting = pendingAiQuestionRef.current;
                if (waiting) {
                  pendingAiQuestionRef.current = null;
                  setChatFlow((s) => reduceChatFlow(s, { type: 'Queue', ...waiting }));
                }
              }
            });
          }
          return;
        }
        return;
      }

      setPlusSheetOpen(false);
      setPersonaMenuOpen(false);
      setMobileDrawerOpen(false);

      if (text.startsWith('▶ Resume ')) return sendQuery('continue', threadId);
      if (text.startsWith('↩ Back to ')) return sendQuery(`back to ${text.replace('↩ Back to ', '').trim()}`, threadId);

      if (/^\/clear\s*$/i.test(text)) {
        handleNewChat();
        showToast(activeThread?.turns.length ? 'New chat started. The one you were in is in your list.' : 'This chat is already empty.');
        return;
      }

      if (runRef.current) {
        setChatFlow((s) => reduceChatFlow(s, { type: 'Queue', text, threadId }));
        return;
      }

      /** A short reply from the desk about the run itself. */
      const sayStopped = (said: string, pills: string[]) =>
        appendTurns(threadId, [{ id: uid('a'), role: 'assistant', text: said, pills, via: 'app', ts: Date.now() }]);
      const run: ChatRun = { threadId, live: true, onStop: () => sayStopped('Stopped before there was an answer.', [text]) };
      runRef.current = run;
      const flow = (ev: ChatEvent) => {
        if (run.live) setChatFlow((s) => reduceChatFlow(s, ev));
      };
      /** Waits for one step of this run. If Stop was pressed meanwhile the run ends here and adds nothing more. */
      const step = async <T,>(work: Promise<T>): Promise<T> => {
        const out = await work;
        if (!run.live) throw new Error('stopped');
        return out;
      };
      flow({ type: 'Send', text });
      setPageAt(null);
      // The model on this device remembers one conversation at a time.
      if (modelChatRef.current !== threadId) {
        modelChatRef.current = threadId;
        void litertEngine.resetConversation();
      }
      const conv = contextFor(threadId);
      /** A plan that is stopped keeps the steps that were done and can be resumed from the next one. */
      const stopPlan = (rest: SuspendedPlan, doneTurns: ChatTurn[]) => {
        conv.suspendPlan(rest);
        appendTurns(threadId, doneTurns);
        sayStopped(`Stopped with ${rest.remainingSteps.length} of the steps still to run.`, conv.resumePills());
      };
      const pillsFor = (o: Omit<Parameters<typeof buildContextPills>[0], 'trending' | 'ontology' | 'context' | 'hasHistory'>) =>
        buildContextPills({ ...o, trending: trendingRef.current, ontology, context: conv, hasHistory: (sym) => hasHistory(sym, panel, universe) });
      if (/^\/alert\b/i.test(text)) markAlertsSeen();

      // Personalization auto-memory extraction
      const { profilePatch, note } = extractPersonalFacts(text);
      if (Object.keys(profilePatch).length > 0 && note) {
        setProfile((p) => ({ ...p, ...profilePatch, onboarded: true }));
        if (addNote(note, 'chat')) showToast(`Personalized locally: ${note}`);
      }

      userScrolledUpRef.current = false;
      const userTurn: ChatTurn = { id: uid('u'), role: 'user', text, ts: Date.now() };
      appendTurns(threadId, [userTurn], text, 'bottom');

      const started = performance.now();
      const entitiesInQuery = ontology.findInText(text).map((s) => s.entity);
      if (entitiesInQuery.length) conv.recordTurn(entitiesInQuery);

      /** A short plain reply from the desk itself (a setting changed, nothing found). */
      const appendDeskNote = (noteText: string, notePills: string[]) => {
        const nNow = Date.now();
        const nDate = panel?.asOf || '';
        const nIst = formatIstTimestamp(nNow);
        const nView = resolveProvenanceState({
          origin: 'dataset',
          dataDate: nDate,
          computedAtMs: nNow,
          answeredAtIst: nIst,
          pulledFrom: 'Local Desk Router (command catalog)',
          isLatestOverride: true,
          nowMs: nNow,
        });
        const turn: ChatTurn = {
          id: uid('a'),
          role: 'assistant',
          text: noteText,
          pills: notePills,
          via: 'app',
          sources: ['On-device setting'],
          provenance: {
            origin: 'dataset',
            originLabel: 'Desk setting',
            connectivity: nView.connectivity,
            dataAgeLabel: nView.dataAgeText,
            pulledFrom: 'Local Desk Router (command catalog)',
            dataDate: nDate,
            computedAtMs: nNow,
            answeredAtIst: nIst,
            isLatest: true,
            freshnessBadge: nView.topRightBadge,
            modelUsed: 'No AI model — a setting saved in this browser',
            command: text,
            steps: ['Read or changed the auto web search setting saved in this browser. Nothing was sent anywhere.'],
            sources: ['On-device setting'],
            privacyNote: '100% browser-local · 0 bytes uploaded',
            ms: Math.max(1, Math.round(performance.now() - started)),
          },
          ms: Math.max(1, Math.round(performance.now() - started)),
          ts: nNow,
        };
        appendTurns(threadId, [turn]);
        flow({ type: 'Done' });
      };

      /**
       * Searches the web for [question], keeps the 5–8 most relevant results and answers from them: summarised by the
       * local model when one is loaded, otherwise the most relevant line of each source. Returns false only when
       * nothing usable came back and [fallBackToLocal] asks for the normal local answer instead.
       */
      const runWebTurn = async (question: string, kind: WebIntentKind, reason: string, fallBackToLocal: boolean): Promise<boolean> => {
        const web = await step(loadWebSearch().catch(() => null));
        if (!web) {
          if (fallBackToLocal) {
            showToast('Web search is unreachable — answering from local data.');
            return false;
          }
          appendDeskNote('Could not load the web search just now. Check the connection and try again; the local desk keeps working offline.', ['/news', '/pulse']);
          return true;
        }
        const ents = question === text ? entitiesInQuery : ontology.findInText(question).map((m) => m.entity);
        const stock = ents.find((e) => e.type === 'STOCK');
        const focus = conv.active;
        const queries = web.buildWebQueries(question, kind, {
          entityName: stock?.name,
          entityAliases: stock ? [stock.shortName, stock.symbol || '', ...(stock.aliases || [])] : [],
          activeEntityName: focus?.type === 'STOCK' ? focus.name : undefined,
        });
        if (!queries.topic && !queries.wiki) {
          appendDeskNote('Nothing was left to search for once personal details were removed. Try `/web` followed by a topic or company name.', ['/news', '/pulse']);
          return true;
        }

        const turnId = uid('a');
        const subject = (queries.entity || queries.topic).replace(/[*`[\]]/g, '');
        const asking = kind === 'news' ? 'the news feeds, DuckDuckGo and the news' : kind === 'knowledge' ? 'DuckDuckGo and Wikipedia' : 'the news feeds, DuckDuckGo, Wikipedia and the news';
        const searchingLine =
          kind === 'impact'
            ? `**Plan** — 1. find the event in the news · 2. read which sectors and companies the coverage names, and why · 3. match them to the market data on this device · 4. summarise.\n\nStep 1: searching the news for **${subject}**…`
            : `Searching ${asking} for **${subject}**…`;
        appendTurns(threadId, [{ id: turnId, role: 'assistant', text: searchingLine, via: 'app', ts: Date.now() }], undefined, 'bottom');
        if (!webNoticeShownRef.current) {
          webNoticeShownRef.current = true;
          showToast('Searching the web: only the cleaned search words leave your browser. Type /web off to stop.');
        }
        const setWebTurn = (patch: Partial<ChatTurn>) =>
          updateThread(threadId, (t) => ({ ...t, turns: t.turns.map((m) => (m.id === turnId ? { ...m, ...patch } : m)) }));
        run.onStop = () => setWebTurn({ text: 'Web search stopped.', pills: [text] });

        // Listed companies a text names: used to keep company-naming coverage in an impact search, and to read it afterwards.
        const findStocksIn = (t: string) => [
          ...ontology
            .findInText(t)
            .map((m) => m.entity)
            .filter((e) => e.type === 'STOCK' && e.symbol)
            .map((e) => ({ symbol: e.symbol as string, name: e.shortName || e.name })),
          ...web.namedCompanies(t, (phrase) => ontology.resolve(phrase)),
        ];
        const outcome = await step(
          web.searchWeb(queries, kind, {
            official: feedsRef.current?.official,
            companies: kind === 'impact' ? (t) => new Set(findStocksIn(t).map((x) => x.symbol)).size : undefined,
          }),
        );
        const used = web.sourcesUsed(outcome);
        if (!outcome.results.length) {
          track('web_search', { kind, results: 0, sources_ok: used.length, model: false, ms: outcome.ms });
          if (fallBackToLocal) {
            updateThread(threadId, (t) => ({ ...t, turns: t.turns.filter((m) => m.id !== turnId) }));
            showToast(used.length ? 'The web had nothing relevant — answering from local data.' : 'Web search is unreachable — answering from local data.');
            return false;
          }
          setWebTurn({
            text: used.length
              ? `No relevant web results for **${subject}**. The search reached ${used.join(', ')}, but nothing matched closely enough to show — try fewer or different words.`
              : 'Could not reach DuckDuckGo, Wikipedia or the news sources just now. Check the connection and try again; the local desk keeps working offline.',
            pills: ['/news', '/pulse'],
          });
          flow({ type: 'Done' });
          return true;
        }

        // The sources and their most relevant lines go up straight away; when a model is loaded its summary replaces
        // those lines once it is written and has been checked against the sources.
        const count = outcome.results.length;
        const useModel = litertEngine.ready;
        const runningPreset = llmStatus.state === 'ready' ? llmStatus.preset : activePreset;
        const runningDevice = llmStatus.state === 'ready' ? llmStatus.device.toUpperCase() : 'LOCAL';
        const modelSpec = MODEL_PRESETS[runningPreset];
        const extractLines = web.extractiveSummary(outcome.results, outcome.queries).replace(/^- /gm, '• ');
        const removed = outcome.dropped.tips + outcome.dropped.boilerplate + outcome.dropped.offTopic + outcome.dropped.duplicates;
        const newest = Math.max(0, ...outcome.results.map((r) => r.publishedMs || 0));
        const pulledFrom = `Web search (${used.join(' + ')})`;
        // Steps 2 and 3 of an impact plan: what the coverage says about sectors and companies, beside the prices held here.
        const impact =
          kind === 'impact'
            ? web.readImpact(outcome.results, {
                panel: panelRef.current,
                findStocks: findStocksIn,
                eventDate: outcome.background ? web.statedEventDate(outcome.background.text.split(/(?<=[.!?])\s+(?=[A-Z])/).slice(0, 2).join(' '), Date.now()) || undefined : undefined,
                tipTexts: outcome.tipTexts,
                sectorOf: (sym) => universe?.bySymbol.get(sym)?.sector || undefined,
                themeMembers: (id) => ontology.all().find((e) => e.id === id)?.peers || [],
                lastClose: (sym) => {
                  const u = universe?.bySymbol.get(sym);
                  return u && u.close > 0 ? { close: u.close, asOf: universe?.asOf || '' } : undefined;
                },
              })
            : null;
        // An impact brief opens with what was read (who gains, who is at risk, which companies), not with headlines again.
        const hasBrief = Boolean(impact && (impact.sectors.length || impact.stocks.length));
        const copiedLines = hasBrief ? web.impactSummary(impact!, outcome.background) : extractLines;
        const linesLabel = hasBrief ? 'In short, read from the sources' : 'Most relevant lines';
        // Official series for the sectors named (same-origin file from the data build; no outside request).
        const gov = impact ? await step(fetch('./data/gov_series.json').then((r) => (r.ok ? (r.json() as Promise<import('./core/govSeries').GovSeries>) : null)).catch(() => null)) : null;
        const pillsOut = [
          ...pillsFor({
            freshTopic: !ents.length,
            justAsked: text,
            // After an impact brief: the first company it names, and the first sector the local data can show.
            cardPills: impact
              ? [
                  ...impact.stocks.slice(0, 1).map((st) => `/ta ${st.symbol}`),
                  ...impact.sectors.filter((sc) => sc.panelKey).slice(0, 1).map((sc) => `/sector ${sc.panelKey}`),
                  ...impact.stocks.slice(1, 2).map((st) => `/ta ${st.symbol}`),
                ]
              : [],
            entities: ents,
          }),
          ...(webAutoRef.current ? [] : ['/web on']),
          ...(useModel ? [] : ['@@open-models']),
        ].slice(0, 6);
        // Like a price card: for a listed company, the last close from the data on this device sits above the sources.
        const stockEnt = ents.find((e) => e.type === 'STOCK' && e.symbol);
        const series = stockEnt?.symbol ? panelRef.current?.stocks[stockEnt.symbol] : undefined;
        let snapshot: { label: string; value: string }[] | undefined;
        if (stockEnt?.symbol && series && panelRef.current) {
          const closes = series.close;
          let li = closes.length - 1;
          while (li > 0 && closes[li] == null) li--;
          let pi = li - 1;
          while (pi > 0 && closes[pi] == null) pi--;
          const last = closes[li];
          const prev = closes[pi];
          if (last != null && prev != null && prev > 0) {
            const hi = Math.max(...(closes.slice(Math.max(0, li - 249), li + 1).filter((c) => c != null) as number[]));
            const chg = ((last - prev) / prev) * 100;
            const inr = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
            snapshot = [
              { label: `${stockEnt.symbol} close · ${panelRef.current.dates[li] || panelRef.current.asOf}`, value: `${inr(last)} (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%)` },
              { label: '52-week high (closing basis)', value: `${inr(hi)} (${(((last - hi) / hi) * 100).toFixed(1)}%)` },
              { label: 'Market now', value: getMarketSessionPhase(Date.now()).label },
            ];
          }
        }
        type WebAnswer = { summary: string; summaryTitle: string; byModel: boolean; modelLine: string; groundingNote: string };
        let lastAnswer: WebAnswer | null = null;
        let tipBlock: import('./types').CardBlock | null = null;
        let modelMs = 0;
        let linesKept = 0;
        const showAnswer = (a: WebAnswer) => {
          lastAnswer = a;
          const wNow = Date.now();
          const wIst = formatIstTimestamp(wNow);
          const elapsed = Math.round(performance.now() - started);
          const wView = resolveProvenanceState({ origin: 'live_web', computedAtMs: wNow, answeredAtIst: wIst, pulledFrom, ms: elapsed, nowMs: wNow });
          const prov: AnswerProvenance = {
            origin: 'live_web',
            originLabel: a.byModel ? `Web + ${modelSpec.shortName}` : 'Web search',
            connectivity: wView.connectivity,
            dataAgeLabel: wView.dataAgeText,
            pulledFrom,
            dataDate: `${new Date(wNow + 330 * 60 * 1000).toISOString().slice(0, 10)} (Live)`,
            computedAtMs: wNow,
            answeredAtIst: wIst,
            isLatest: true,
            freshnessBadge: wView.topRightBadge,
            dataFreshness: newest ? `Newest source ${formatIstTimestamp(newest)} IST · searched ${wIst} IST` : `Searched ${wIst} IST`,
            modelUsed: a.byModel ? `${modelSpec.name} (${runningDevice} · ${modelSpec.quant}) — summary only` : 'No AI model — lines copied from the sources',
            entities: ents.map((e) => e.shortName),
            steps: [
              `Why the web: ${reason}`,
              ...(impact
                ? [
                    `Plan: found the event in the news → read which sectors and companies the coverage names, and whether the line speaks of gains or risks → matched them to prices on this device → summarised.`,
                    `Read from the sources: ${impact.sectors.length} sector${impact.sectors.length === 1 ? '' : 's'} (${impact.sectors.map((x) => x.label).join(', ') || 'none'}) and ${impact.stocks.length} listed compan${impact.stocks.length === 1 ? 'y' : 'ies'} (${impact.stocks.map((x) => x.symbol).join(', ') || 'none'}).`,
                  ]
                : []),
              `Asked: ${outcome.runs.map((r) => `${web.webSourceName(r.source)} → ${r.sent} (${r.ok ? `${r.got} results` : 'no answer in time'})`).join(' · ')}${outcome.fromCache ? ' — reused from the last 10 minutes, no new request.' : ''}`,
              `Kept the ${count} most relevant${removed ? `; left out ${removed} (buy/sell tips, quote pages, off-topic, duplicates)` : ''}.`,
              a.modelLine,
            ],
            sources: Array.from(new Set(outcome.results.map((r) => r.site))).slice(0, 8),
            pillsReason: 'Follow-ups from the local desk; the web toggle is one tap.',
            privacyNote: web.webPrivacyNote(outcome),
            groundingNote: a.groundingNote,
            ms: elapsed,
          };
          const card = web.buildWebResultsCard(outcome, wNow, { summary: a.summary, summaryTitle: a.summaryTitle, snapshot, pills: pillsOut, impact, gov });
          if (tipBlock && card.card) card.card.blocks.push(tipBlock);
          setWebTurn({ text: a.summary, card: { ...card, pills: pillsOut, provenance: prov }, pills: pillsOut, sources: prov.sources, provenance: prov, ms: elapsed, via: a.byModel ? 'webgpu' : 'app' });
        };

        let spoken = copiedLines;
        let cancelled = false;
        let capped = false;
        let summarised = false;
        // A compact model that was slow and unhelpful here last time is not asked again while the brief already answers.
        const lastStat = LocalStore.getSummaryStats()[runningPreset];
        const skipModel = useModel && shouldSkipSummary({ hasBrief, modelSizeMB: modelSpec.sizeMB, last: lastStat, nowMs: Date.now() });
        const askModel = useModel && !skipModel;
        run.onStop = () => undefined; // the answer is on screen from here on; only the model's summary can still be stopped
        showAnswer({
          summary: copiedLines,
          summaryTitle: askModel ? `${linesLabel} · ${modelSpec.shortName} is writing a summary…` : hasBrief ? linesLabel : 'Most relevant lines · no AI model loaded',
          byModel: false,
          modelLine: askModel
            ? `${modelSpec.name} is summarising these results on this device.`
            : skipModel
              ? `${modelSpec.name} was not asked to summarise: last time on this device it took ${Math.round(lastStat!.ms / 1000)} s and ${lastStat!.kept === 0 ? 'none' : 'one'} of its lines passed the source check. The lines shown are read from the sources.`
              : 'No AI model loaded — the summary is the most relevant line of each top source.',
          groundingNote: 'Every line is copied from the source it cites.',
        });
        if (skipModel) {
          modelMs = lastStat!.ms;
          linesKept = lastStat!.kept;
        }

        if (askModel) {
          const compact = modelSpec.sizeMB < 1500 || runningDevice === 'WASM';
          const webContext = web.buildWebContext(outcome.results, compact ? 1500 : 2600);
          const prompt = web.buildWebAnswerPrompt(question, count);
          setActiveInference({
            turnId,
            modelName: modelSpec.shortName,
            device: runningDevice,
            startedAt: Date.now(),
            promptTokensEst: Math.max(32, Math.round((web.WEB_SYSTEM_PROMPT.length + webContext.length + prompt.length) / 4)),
            progress: null,
          });
          let firstToken = false;
          let outcomeLine = `${modelSpec.name} did not return a summary — the lines shown are copied from the sources.`;
          const genStarted = performance.now();
          // The brief is already on screen: a compact model that has not finished in time is stopped, not waited on.
          const capMs = hasBrief && modelSpec.sizeMB < 1500 ? WEB_SUMMARY_CAP_MS : 0;
          const capTimer = capMs
            ? window.setTimeout(() => {
                capped = true;
                litertEngine.stop();
              }, capMs)
            : 0;
          try {
            const res = await litertEngine.generateStream({
              prompt,
              systemPrompt: web.WEB_SYSTEM_PROMPT,
              turnContext: `Today is ${formatIstTimestamp(Date.now())} IST.`,
              deskContext: webContext,
              contextLabel: web.WEB_CONTEXT_LABEL,
              mode: 'chat',
              onProgress: (prog) => {
                setActiveInference((prev) => (prev && prev.turnId === turnId ? { ...prev, progress: prog } : prev));
              },
              onToken: () => {
                if (firstToken) return;
                firstToken = true;
                flow({ type: 'FirstToken' });
              },
            });
            cancelled = res.cancelled && !capped;
            // Keep only what the cited sources actually say; anything else the model wrote is removed, not shown.
            const checked = web.verifyWebAnswer(capped ? '' : res.text, outcome.results, outcome.queries);
            modelMs = performance.now() - genStarted;
            linesKept = checked.kept === 1 && /^The results do not say\.$/.test(checked.text) ? 2 : checked.kept;
            if (checked.kept === 1 && /^The results do not say\.$/.test(checked.text)) {
              // The model read the results and found no direct answer: say so, and keep the closest lines on screen.
              summarised = true;
              spoken = `The sources do not answer this directly. ${copiedLines}`;
              showAnswer({
                summary: `The sources do not answer this directly. The closest lines:\n${copiedLines}`,
                summaryTitle: `Closest lines · ${modelSpec.shortName} found no direct answer`,
                byModel: true,
                modelLine: `${modelSpec.name} read the results on this device and found no direct answer in them; the lines shown are copied from the sources.`,
                groundingNote: 'Every line is copied from the source it cites.',
              });
            } else if (checked.kept > 0) {
              summarised = true;
              // A summary that survived the check with a single line is topped up with lines copied from other sources.
              const cited = new Set(Array.from(checked.text.matchAll(/\[(\d+)\]/g), (m) => m[1]));
              // An impact brief keeps its read of the sources (who gains, who is at risk, which companies) under the model's lines.
              const extra = hasBrief ? copiedLines.split('\n') : checked.kept < 2 ? copiedLines.split('\n').filter((l) => !Array.from(l.matchAll(/\[(\d+)\]/g)).some((m) => cited.has(m[1]))).slice(0, 3) : [];
              const summaryText = extra.length ? `${checked.text}\n${extra.join('\n')}` : checked.text;
              spoken = summaryText;
              showAnswer({
                summary: summaryText,
                summaryTitle: hasBrief ? `Summary · ${modelSpec.shortName}, on this device + what the sources cite` : extra.length ? `Summary · ${modelSpec.shortName} + lines copied from the sources` : `Summary · ${modelSpec.shortName}, on this device`,
                byModel: true,
                modelLine: `Summarised on this device by ${modelSpec.name}, then checked line by line against the cited sources${checked.removed ? ` — ${checked.removed} unsupported statement${checked.removed > 1 ? 's' : ''} removed` : ''}.`,
                groundingNote: checked.removed
                  ? `${checked.kept} statement${checked.kept > 1 ? 's' : ''} matched the cited source; ${checked.removed} the sources did not support ${checked.removed > 1 ? 'were' : 'was'} removed.`
                  : 'Every statement and number matched the source it cites.',
              });
            } else if (capped) {
              outcomeLine = `${modelSpec.name} had not finished its summary after ${Math.round(capMs / 1000)} s and was stopped — the lines shown are read from the sources.`;
            } else if (!cancelled) {
              outcomeLine = `${modelSpec.name} wrote a summary, but none of it matched the sources closely enough to show — the lines shown are copied from the sources instead.`;
            } else {
              outcomeLine = 'The summary was stopped — the lines shown are copied from the sources.';
            }
          } catch {
            // The model failed mid-way; the copied lines already on screen stand.
          } finally {
            if (capTimer) window.clearTimeout(capTimer);
            setActiveInference((cur) => (cur?.turnId === turnId ? null : cur));
          }
          if (hasBrief && modelMs > 0 && !cancelled) LocalStore.setSummaryStat(runningPreset, { ms: Math.round(modelMs), kept: linesKept, at: Date.now() });
          if (!summarised) {
            showAnswer({
              summary: copiedLines,
              summaryTitle: hasBrief ? linesLabel : 'Most relevant lines, copied from the sources',
              byModel: false,
              modelLine: outcomeLine,
              groundingNote: 'Every line is copied from the source it cites.',
            });
          }
        }

        // The small model was slow or its summary failed the check: suggest the stronger one, at the foot of this answer.
        const tipState = LocalStore.getModelTip();
        if (
          useModel &&
          !cancelled &&
          modelMs > 0 &&
          lastAnswer &&
          shouldSuggestModel({ activePreset: runningPreset, deviceTier: gpuProbe?.tier, state: tipState, shownThisSession: modelTipShownRef.current, nowMs: Date.now(), summaryMs: modelMs, linesKept })
        ) {
          const to = MODEL_PRESETS[MODEL_TIP_TO];
          tipBlock = modelTipBlock({ fromName: modelSpec.shortName, toName: to.shortName, toSizeMB: to.sizeMB, alreadyDownloaded: Boolean(cachedModelMap[MODEL_TIP_TO]), summaryMs: modelMs, linesKept, stopped: capped, earlier: skipModel });
          modelTipShownRef.current = true;
          LocalStore.setModelTip({ ...tipState, shown: tipState.shown + 1, lastMs: Date.now() });
          track('model_tip', { action: 'shown', from: runningPreset, to: MODEL_TIP_TO });
          showAnswer(lastAnswer);
        }

        track('web_search', { kind, results: count, sources_ok: used.length, model: useModel, summarised, cancelled, from_cache: outcome.fromCache, ms: Math.round(performance.now() - started) });
        if (ents.length) conv.recordTurn(ents);
        if (!cancelled && run.live) voiceController.speakReplyInLive(spoken.replace(/\[\d+\]|•/g, ''));
        flow({ type: cancelled ? 'Stopped' : 'Done' });
        return true;
      };

      try {
        // 1. Mid-Flow Resume
        const resume = conv.detectResumeIntent(text);
        if (resume?.kind === 'back') {
          const target = resume.target;
          const cmd =
            target.type === 'STOCK' && target.symbol
              ? `/ta ${target.symbol}`
              : target.type === 'SECTOR'
                ? `/sector ${target.name}`
                : '/pulse';
          const res = await step(runTerminalCommand(cmd, sharedRunCtx));
          const pills = pillsFor({ cardPills: res.card.pills, entities: [target], lastCommand: cmd });
          const turn: ChatTurn = {
            id: uid('a'),
            role: 'assistant',
            text: res.card.summary || `Returned to ${target.name}.`,
            card: res.card,
            command: cmd,
            pills,
            sources: res.card.sources,
            ms: Math.round(performance.now() - started),
            via: 'app',
            ts: Date.now(),
          };
          appendTurns(threadId, [turn]);
          flow({ type: 'Done' });
          return;
        }

        if (resume?.kind === 'continue' && conv.suspendedPlan) {
          const susp = conv.suspendedPlan;
          conv.clearSuspended();
          const done: PlanDone[] = [];
          const outTurns: ChatTurn[] = [];
          run.onStop = () => stopPlan({ ...susp, remainingSteps: susp.remainingSteps.slice(done.length), ranCommands: [...susp.ranCommands, ...done.map((d) => d.command)] }, outTurns);
          for (const st of susp.remainingSteps) {
            const res = await step(runTerminalCommand(st.command, sharedRunCtx));
            done.push({ step: st, command: st.command, summary: res.card.summary, error: res.card.error, card: res.card });
            if (!res.card.error) {
              outTurns.push({
                id: uid('a'),
                role: 'assistant',
                text: res.card.summary || '',
                card: res.card,
                command: st.command,
                sources: res.card.sources,
                via: 'plan',
                ts: Date.now(),
              });
            }
          }
          const pills = pillsFor({ entities: entitiesInQuery });
          const wrap = buildPlanWrapUpCard({ goal: susp.goal, steps: susp.remainingSteps }, done, pills);
          const contNow = Date.now();
          const contDate = sharedRunCtx.panel.asOf;
          const contFresh = describeDataFreshness(contDate, contNow);
          const contSyncedMs = parseIsoMs(feeds?.generatedAt) || readRefreshRuns()['daily-prices'] || null;
          const contSyncedIst = contSyncedMs ? formatIstTimestamp(contSyncedMs) : undefined;
          const contAnsIst = formatIstTimestamp(contNow);
          const contAnyLive = done.some((d) => d.card?.provenance?.origin === 'live_web');
          const contElapsed = Math.round(performance.now() - started);
          const contView = resolveProvenanceState({
            origin: contAnyLive ? 'live_web' : 'dataset',
            dataDate: contDate,
            syncedAtMs: contAnyLive ? null : contSyncedMs,
            syncedAtIst: contAnyLive ? undefined : contSyncedIst,
            computedAtMs: contNow,
            answeredAtIst: contAnsIst,
            ms: contElapsed,
            pulledFrom: contAnyLive ? 'Live Public APIs + 3Y NSE & BSE Panel' : 'Local 3-Year NSE & BSE Panel + Exchange Feeds',
            isLatestOverride: contAnyLive || contFresh.fresh,
            nowMs: contNow,
          });
          const contProv: AnswerProvenance = {
            origin: contAnyLive ? 'live_web' : 'dataset',
            originLabel: contAnyLive ? 'Resumed Plan · Live + Dataset' : 'Resumed Plan · 3Y Dataset',
            connectivity: contView.connectivity,
            dataAgeLabel: contView.dataAgeText,
            pulledFrom: contAnyLive ? 'Live Public APIs + 3Y NSE & BSE Panel' : 'Local 3-Year NSE & BSE Panel + Exchange Feeds',
            dataDate: contDate,
            syncedAtMs: contAnyLive ? null : contSyncedMs,
            syncedAtIso: contAnyLive ? undefined : feeds?.generatedAt,
            syncedAtIst: contAnyLive ? undefined : contSyncedIst,
            computedAtMs: contNow,
            answeredAtIst: contAnsIst,
            isLatest: contView.isLatest,
            freshnessBadge: contView.topRightBadge,
            dataFreshness: contFresh.label,
            modelUsed: 'Deterministic Multi-Step Planner (Resumed · No LLM)',
            command: susp.remainingSteps.map((s) => s.command).join(' → '),
            steps: [
              `State: ${contView.state} (${contView.connectivity.toUpperCase()}) · Computed at ${contAnsIst} IST.`,
              `Resumed suspended plan "${susp.goal}" (${susp.remainingSteps.length} remaining step(s)).`,
              ...done.map((d) => `${d.error ? '•' : '✓'} ${d.step.title}`),
            ],
            sources: wrap.sources || ['3Y NSE & BSE Dataset'],
            privacyNote: '100% browser-local execution · 0 bytes uploaded',
            groundingNote: 'Verified resumed multi-step synthesis',
            ms: contElapsed,
          };
          const wrapTurn: ChatTurn = {
            id: uid('a'),
            role: 'assistant',
            text: wrap.summary || '',
            card: { ...wrap, provenance: contProv },
            pills,
            sources: wrap.sources,
            provenance: contProv,
            ms: contElapsed,
            via: 'plan',
            ts: Date.now(),
          };
          appendTurns(threadId, [...outTurns, wrapTurn]);
          flow({ type: 'Done' });
          return;
        }

        // 2. Direct Slash Command
        if (text.startsWith('/')) {
          // /web on | off | <question> — the web search. A typed /web is itself the request to search, so it runs once
          // even while auto search is off.
          if (text.toLowerCase() === MODEL_TIP_USE_COMMAND) {
            LocalStore.setModelTip({ ...LocalStore.getModelTip(), dismissed: true });
            track('model_tip', { action: 'accepted', to: MODEL_TIP_TO });
            handleLoadModel(MODEL_TIP_TO);
            appendDeskNote(
              `**Switching to ${MODEL_PRESETS[MODEL_TIP_TO].name}.** ${cachedModelMap[MODEL_TIP_TO] ? 'It is already on this device' : 'It downloads once'} and then loads into this browser, which can take a minute or two. The header shows when it is live. To go back, open AI Models.`,
              ['@@open-models', '/pulse'],
            );
            return;
          }
          if (text.toLowerCase() === MODEL_TIP_OFF_COMMAND) {
            LocalStore.setModelTip({ ...LocalStore.getModelTip(), dismissed: true });
            track('model_tip', { action: 'dismissed' });
            appendDeskNote('**Done — this suggestion will not appear again.** You can change models any time from AI Models.', ['@@open-models', '/pulse']);
            return;
          }
          const webCmd = /^\/web(?:\s+([\s\S]+))?$/i.exec(text);
          if (webCmd) {
            const arg = (webCmd[1] || '').trim();
            if (/^(?:on|off)$/i.test(arg)) {
              const on = arg.toLowerCase() === 'on';
              setWebAuto(on);
              webAutoRef.current = on;
              track('web_search_setting', { state: on ? 'on' : 'off', via: 'command' });
              appendDeskNote(
                on
                  ? '**Auto web search is on.** When a question needs something the local data does not hold — news, why a share moved, a company fact, a current rate, what a trade deal or the Budget means for sectors — the desk searches DuckDuckGo, Wikipedia and the news (Google News, Bing News, and the CNBC TV18, News18 and Firstpost feeds), keeps the most relevant results and summarises them with their sources.\n\nOnly the cleaned search words are sent: no profile, watchlist, chat history or amounts. The three publisher feeds get no words at all — they are downloaded whole and searched here. Everything else still runs in this browser. Turn it off with `/web off`.'
                  : '**Auto web search is off.** Nothing you type is sent anywhere, and the news feeds are no longer downloaded. You can still run a single search with `/web` followed by your question.',
                on ? ['/web off', '/news', '/pulse'] : ['/web on', '/news', '/pulse'],
              );
              return;
            }
            if (!arg) {
              appendDeskNote(
                `**Web search** — auto is ${webAutoRef.current ? 'on' : 'off'}.\n\n- Type \`/web\` and a question to search once: DuckDuckGo, Wikipedia and the news (Google News, Bing News, and the CNBC TV18, News18 and Firstpost feeds), the 5–8 most relevant results, summarised with sources.\n- Ask what an event means — a trade deal, the Budget, a scheme, a rate decision — and the desk plans it: finds the event, reads which sectors and companies the coverage names and why, and lines them up with the market data on this device.\n- \`/web on\` lets the desk search by itself when a question needs news or a fact the local data does not hold; \`/web off\` stops that.\n- Only the cleaned search words are sent — never your profile, watchlist, chat history or amounts. The three publisher feeds get no words at all: they are downloaded whole and searched here.`,
                [webAutoRef.current ? '/web off' : '/web on', '/news', '/pulse'],
              );
              return;
            }
            const d = decideWebSearch(arg, { stockEntities: ontology.findInText(arg).filter((m) => m.entity.type === 'STOCK').length });
            await runWebTurn(arg, d.use && d.kind ? d.kind : 'explicit', 'You asked for a web search.', false);
            return;
          }
          if (/^\/(?:ace|playbook)\b/i.test(text)) {
            const aNow = Date.now();
            const aDate = sharedRunCtx.panel.asOf;
            const aAnsIst = formatIstTimestamp(aNow);
            const totalHelpful = acePlaybook.bullets.reduce((s, b) => s + b.helpful, 0);
            const totalHarmful = acePlaybook.bullets.reduce((s, b) => s + b.harmful, 0);
            const rewireRules = acePlaybook.bullets.filter((b) => b.rewireTools?.length);
            const aView = resolveProvenanceState({
              origin: 'dataset',
              dataDate: aDate,
              computedAtMs: aNow,
              answeredAtIst: aAnsIst,
              ms: Math.max(1, Math.round(performance.now() - started)),
              pulledFrom: 'Browser-Local ACE Evolving Playbook (Indexed/Local Storage)',
              isLatestOverride: true,
              nowMs: aNow,
            });
            const aProv: AnswerProvenance = {
              origin: 'dataset',
              originLabel: `ACE Playbook · ${acePlaybook.bullets.length} Bullets`,
              connectivity: aView.connectivity,
              dataAgeLabel: aView.dataAgeText,
              pulledFrom: 'Browser-Local ACE Evolving Playbook (Generator → Reflector → Curator)',
              dataDate: aDate,
              computedAtMs: aNow,
              answeredAtIst: aAnsIst,
              isLatest: true,
              freshnessBadge: aView.topRightBadge,
              dataFreshness: 'Live local memory',
              modelUsed: 'ACE Context Engine (Generator → Reflector → Curator)',
              command: text,
              steps: [
                `Loaded ${acePlaybook.bullets.length} structured Playbook bullets (${rewireRules.length} executable tool-rewiring rules).`,
                `Cumulative Reflector signals: +${totalHelpful} helpful, -${totalHarmful} harmful across ${acePlaybook.reflectionsCount} reflection(s) & ${acePlaybook.curationsCount} curation(s).`,
                'Every 👍 Like / 👎 Dislike or chat rewire command updates this Playbook incrementally with Jaccard deduplication — zero context collapse.',
              ],
              sources: ['Browser-Local ACE Playbook'],
              privacyNote: '100% browser-local · 0 bytes uploaded',
              groundingNote: 'Structured incremental delta memory (ACE Paper)',
              ms: Math.max(1, Math.round(performance.now() - started)),
            };
            const aceCard: CardPayload = {
              card: {
                kicker: 'ACE · Agentic Context Engineering (Generator → Reflector → Curator)',
                accent: 'violet',
                headline: `${acePlaybook.bullets.length} Evolving Playbook Bullets · ${rewireRules.length} Tool Rewires`,
                sub: 'Click 👍 Like or 👎 Dislike on any answer to trigger the Reflector, or type "rewire with /dcf and /var" or "always add /dcf when checking a stock" right in chat.',
                tone: 'violet',
                blocks: [
                  {
                    type: 'verdict',
                    title: 'How Your Private ACE Playbook Improves Every Session',
                    badge: `+${totalHelpful} / -${totalHarmful}`,
                    tone: 'violet',
                    summary:
                      'Instead of rewriting or collapsing memory into vague notes, ACE keeps itemized Playbook bullets with +helpful/-harmful scores, semantic deduplication, and executable tool-rewiring rules that re-route tools directly inside chat.',
                    items: [
                      { label: 'Generator', detail: 'Injects top matching bullets into local AI + priority tool pills', tone: 'blue' },
                      { label: 'Reflector', detail: 'Diagnoses every 👍 Like / 👎 Dislike & proposes instant rewired tools', tone: 'up' },
                      { label: 'Curator', detail: 'Merges atomic deltas with Jaccard dedup — never forgets key rules', tone: 'violet' },
                    ],
                  },
                  {
                    type: 'kpis',
                    items: [
                      { label: 'Active Bullets', value: `${acePlaybook.bullets.length}`, sub: 'Itemized rules' },
                      { label: 'Helpful Signals', value: `+${totalHelpful}`, sub: `-${totalHarmful} flagged` },
                      { label: 'Reflections Run', value: `${acePlaybook.reflectionsCount}`, sub: `${acePlaybook.curationsCount} curations` },
                      { label: 'Active Tool Rewires', value: `${rewireRules.length}`, sub: 'Auto-attached in chat' },
                    ],
                  },
                  {
                    type: 'table',
                    title: 'Top Evolving Playbook Bullets (Local Browser Memory)',
                    headers: ['Section', 'Score', 'Rule / Tool Rewire', 'Source'],
                    rows: acePlaybook.bullets.slice(0, 10).map((b) => ({
                      cells: [
                        ACE_SECTION_LABELS[b.section],
                        `+${b.helpful}/-${b.harmful}`,
                        `${b.content.slice(0, 84)}${b.content.length > 84 ? '…' : ''}${b.rewireTools?.length ? ` [${b.rewireTools.join(' + ')}]` : ''}`,
                        b.source,
                      ],
                      tones: ['blue', b.helpful >= b.harmful ? 'up' : 'down', '', ''],
                      action: b.rewireTools?.[0] ? `${b.rewireTools[0]}` : '@@open-ace',
                    })),
                  },
                  {
                    type: 'rows',
                    title: 'Try Live Tool Rewiring or Manage Playbook',
                    rows: [
                      {
                        title: 'Open ACE Playbook Manager (Curate, Score & Prune Rules)',
                        sub: 'Inspect every section, manually add tool-rewiring rules, or reset to seed bullets',
                        badge: 'ACE Studio',
                        badgeTone: 'violet',
                        action: '@@open-ace',
                      },
                      {
                        title: 'Try Now: "rewire with /dcf BSE and /var BSE"',
                        sub: 'Chains reverse-DCF valuation + 95%/99% tail-risk VaR and saves the pattern to ACE',
                        badge: 'Rewire Now',
                        badgeTone: 'up',
                        action: 'rewire with /dcf BSE and /var BSE',
                      },
                      {
                        title: 'Try Now: "always add /fscore when checking a stock"',
                        sub: 'Curates a persistent TOOL_ROUTING rule so /fscore auto-attaches on future stock checks',
                        badge: 'Persist Rule',
                        badgeTone: 'blue',
                        action: 'always add /fscore when checking a stock',
                      },
                    ],
                  },
                ],
              },
              summary: `ACE Playbook active: ${acePlaybook.bullets.length} bullets (+${totalHelpful}/-${totalHarmful}), ${rewireRules.length} live tool-rewiring rule(s).`,
              sources: aProv.sources,
              provenance: aProv,
              pills: ['@@open-ace', '/ipo', '/anomalies', '/pulse'],
            };
            const aTurn: ChatTurn = {
              id: uid('a'),
              role: 'assistant',
              text: aceCard.summary || '',
              card: aceCard,
              command: text,
              pills: aceCard.pills,
              sources: aceCard.sources,
              provenance: aProv,
              ms: aProv.ms,
              via: 'app',
              ts: Date.now(),
            };
            appendTurns(threadId, [aTurn]);
            flow({ type: 'Done' });
            return;
          }

          if (/^\/(?:welcome|mode|status)\b/i.test(text)) {
            const mNow = Date.now();
            const mDate = sharedRunCtx.panel.asOf;
            const mFresh = describeDataFreshness(mDate, mNow);
            const mSyncedMs = parseIsoMs(feeds?.generatedAt) || readRefreshRuns()['daily-prices'] || null;
            const mSyncedIst = mSyncedMs ? formatIstTimestamp(mSyncedMs) : undefined;
            const mAnsIst = formatIstTimestamp(mNow);
            const mView = resolveProvenanceState({
              origin: 'dataset',
              dataDate: mDate,
              syncedAtMs: mSyncedMs,
              syncedAtIst: mSyncedIst,
              computedAtMs: mNow,
              answeredAtIst: mAnsIst,
              ms: Math.max(1, Math.round(performance.now() - started)),
              pulledFrom: 'Local Runtime State Machine + 3Y NSE & BSE Panel',
              isLatestOverride: mFresh.fresh,
              nowMs: mNow,
            });
            const mProv: AnswerProvenance = {
              origin: 'dataset',
              originLabel: `Runtime State · ${runtimeMode.shortBadge}`,
              connectivity: mView.connectivity,
              dataAgeLabel: mView.dataAgeText,
              pulledFrom: 'Local Runtime State Machine + 3Y NSE & BSE Panel',
              dataDate: mDate,
              syncedAtMs: mSyncedMs,
              syncedAtIso: feeds?.generatedAt,
              syncedAtIst: mSyncedIst,
              computedAtMs: mNow,
              answeredAtIst: mAnsIst,
              isLatest: mView.isLatest,
              freshnessBadge: mView.topRightBadge,
              dataFreshness: mFresh.label,
              modelUsed: runtimeMode.isAiActive ? runtimeMode.activePreset.name : 'Instant Desk (No AI Model)',
              command: text,
              steps: [
                `Runtime State: ${runtimeMode.mode} (${runtimeMode.sidebarTitle}).`,
                `Default AI Model: ${runtimeMode.defaultPreset.name} (${runtimeMode.defaultPreset.sizeMB} MB · ${cachedModelMap[runtimeMode.defaultPreset.id] ? 'Cached offline' : 'Not downloaded'}).`,
                `NSE & BSE data synced through ${mDate}.`,
              ],
              sources: ['Local Runtime State Machine', `NSE & BSE Panel (${mDate})`],
              privacyNote: '100% browser-local · 0 bytes uploaded',
              groundingNote: 'Exact live browser state',
              ms: Math.max(1, Math.round(performance.now() - started)),
            };
            const modeCard: CardPayload = {
              card: {
                kicker: `Runtime Mode & Setup Status · ${runtimeMode.mode}`,
                accent: runtimeMode.isAiActive ? 'green' : runtimeMode.tone === 'amber' ? 'saffron' : 'blue',
                headline: runtimeMode.headline,
                sub: runtimeMode.summary,
                tone: runtimeMode.isAiActive ? 'up' : 'blue',
                blocks: [
                  {
                    type: 'verdict',
                    title: runtimeMode.sidebarTitle,
                    badge: runtimeMode.shortBadge,
                    tone: runtimeMode.isAiActive ? 'up' : 'blue',
                    summary: runtimeMode.whatIsMissing.length
                      ? `Working right now (0 MB): ${runtimeMode.whatIsDone[0]}. Optional AI unlocks: ${runtimeMode.whatIsMissing[0]}.`
                      : `Both Instant Desk and ${runtimeMode.activePreset.name} are active locally in your browser.`,
                    items: [
                      { label: 'What Is Ready', detail: `${runtimeMode.whatIsDone.length} core capabilities live`, tone: 'up' },
                      { label: 'Optional AI', detail: runtimeMode.isAiActive ? `${runtimeMode.activePreset.shortName} Live` : `${runtimeMode.defaultPreset.shortName} (${runtimeMode.defaultPreset.sizeMB} MB default)`, tone: runtimeMode.isAiActive ? 'up' : 'blue' },
                    ],
                  },
                  {
                    type: 'table',
                    title: 'Live Onboarding & Capability Checklist',
                    headers: ['Stage', 'Status', 'Details'],
                    rows: runtimeMode.checklist.map((st) => ({
                      cells: [st.title, st.status === 'done' ? 'Done' : st.status === 'active' ? 'Running' : st.status === 'warning' ? 'Fallback' : 'Optional', st.detail],
                      tones: ['', st.status === 'done' ? 'up' : st.status === 'warning' ? 'warn' : 'blue', ''],
                      action: st.actionToken,
                    })),
                  },
                  {
                    type: 'rows',
                    title: 'Actions You Can Take Right Here in Chat',
                    rows: [
                      ...(!runtimeMode.isAiActive
                        ? [
                            {
                              title: cachedModelMap[runtimeMode.defaultPreset.id]
                                ? `Load ${runtimeMode.defaultPreset.name} (Cached · 0 MB)`
                                : `Download ${runtimeMode.defaultPreset.name} (Default · ${runtimeMode.defaultPreset.sizeMB} MB)`,
                              sub: 'Enables open-ended private finance chat, tutoring & AI-selected anomaly scans',
                              badge: 'Default AI',
                              badgeTone: 'up',
                              action: `@@download:${runtimeMode.defaultPreset.id}`,
                            },
                            {
                              title: 'Try Ultra-Light SmolLM2 135M (140 MB)',
                              sub: 'Smallest universal CPU/WASM model for mobile data or lower-RAM devices',
                              badge: '140 MB Lite',
                              badgeTone: 'blue',
                              action: '@@download:smollm2-135m',
                            },
                          ]
                        : []),
                      {
                        title: 'Choose or Manage All 11 Local Browser Models',
                        sub: 'Switch default model, check WebGPU/WASM speed, or free browser cache',
                        badge: 'Settings',
                        badgeTone: 'violet',
                        action: '@@open-models',
                      },
                      {
                        title: 'Continue Without AI (Browse 25 Investing Playbooks)',
                        sub: `Learn strategies, run ${ALGO_COUNT} anomaly algos & 500 screens with 0 MB download`,
                        badge: '0 MB Mode',
                        badgeTone: 'up',
                        action: '/learn',
                      },
                    ],
                  },
                ],
              },
              summary: `${runtimeMode.sidebarTitle}: ${runtimeMode.summary}`,
              sources: mProv.sources,
              provenance: mProv,
              pills: ['/anomalies', '/learn', '/screens', '/pulse', '/sync'],
            };
            const mTurn: ChatTurn = {
              id: uid('a'),
              role: 'assistant',
              text: modeCard.summary || '',
              card: modeCard,
              command: text,
              pills: modeCard.pills,
              sources: modeCard.sources,
              provenance: mProv,
              ms: mProv.ms,
              via: 'app',
              ts: Date.now(),
            };
            appendTurns(threadId, [mTurn]);
            flow({ type: 'Done' });
            return;
          }

          let cmdRunCtx = sharedRunCtx;
          if (/^\/sync\b/i.test(text)) {
            track('live_sync_trigger', {
              via: 'slash_cmd',
              was_stale: !describeDataFreshness(panel?.asOf).fresh,
            });
            const refreshRes = await runScheduledMarketRefresh({
              forceTaskId: 'daily-prices',
              probeLivePublicApi: true,
              userAsked: true,
              currentPanel: panel,
              currentFeeds: feeds,
            }).catch(() => null);
            if (refreshRes) {
              if (refreshRes.panel) {
                setPanel(refreshRes.panel);
                panelRef.current = refreshRes.panel;
              }
              if (refreshRes.feeds) {
                setFeeds(refreshRes.feeds);
                feedsRef.current = refreshRes.feeds;
              }
              clearPackCache();
              cmdRunCtx = {
                ...sharedRunCtx,
                panel: refreshRes.panel || sharedRunCtx.panel,
                feeds: refreshRes.feeds || sharedRunCtx.feeds,
                liveRefresh: refreshRes,
              };
            }
          }
          const res = await step(runTerminalCommand(text, cmdRunCtx));
          const cmdElapsedMs = Math.round(performance.now() - started);
          track('run_command', {
            id: res.id,
            origin: res.card.provenance?.origin || 'dataset',
            is_latest: Boolean(res.card.provenance?.isLatest),
            ms: cmdElapsedMs,
            has_error: Boolean(res.card.error),
          });
          if (res.id === 'ipo' || res.id === 'gmp') {
            const ipoArg = text.trim().split(/\s+/).slice(1).join(' ');
            track('ipo_desk_view', {
              mode: res.id === 'gmp' ? 'gmp' : ipoArg ? 'single_ipo' : 'overview',
              ms: cmdElapsedMs,
            });
          } else if (res.id === 'anomalies' || res.id === 'runalgo' || res.id === 'algos') {
            track('anomaly_scan_run', {
              mode: res.id === 'runalgo' ? 'single_algo' : text.trim().split(/\s+/).length > 1 ? 'stock_652' : 'market',
              ms: cmdElapsedMs,
            });
          }
          const foundEnts = ontology.findInText(`${text} ${res.card.summary || ''}`).map((s) => s.entity);
          conv.recordTurn(foundEnts, text);
          // ACE Generator: attach user-curated persistent tool-rewiring pills matching this command or stock/IPO domain
          const cmdKey = text.trim().slice(1).split(/\s+/)[0].toLowerCase();
          const firstSymForRewire = foundEnts.find((e) => e.type === 'STOCK' && e.symbol)?.symbol;
          const learnedRewireTools = Array.from(
            new Set([
              ...getActiveRewireToolsForTrigger(acePlaybook, cmdKey),
              ...(firstSymForRewire ? getActiveRewireToolsForTrigger(acePlaybook, 'stock') : []),
              ...(cmdKey === 'ipo' || cmdKey === 'gmp' ? getActiveRewireToolsForTrigger(acePlaybook, 'ipo') : []),
            ]),
          )
            .map((t) => (firstSymForRewire && /^\/(?:dcf|var|fscore|ta|quote|anomalies|news|risk|radar|season)$/i.test(t) ? `${t} ${firstSymForRewire}` : t))
            .filter((t) => t.toLowerCase() !== text.trim().toLowerCase());
          const pills = pillsFor({
            cardPills: [...learnedRewireTools, ...(res.card.pills || [])],
            entities: foundEnts,
            lastCommand: text,
          });
          const pillsReason = learnedRewireTools.length
            ? `ACE Tool-Rewire attached ${learnedRewireTools.slice(0, 2).join(', ')} + ${foundEnts.map((e) => e.shortName).join(', ') || 'context'} pills.`
            : foundEnts.length
              ? `Anchored to ${foundEnts.map((e) => e.shortName).join(', ')} + unseen sibling tools (excluding ${text}).`
              : `Card follow-ups + desk context pills (excluding ${text}).`;
          const enrichedProv: AnswerProvenance | undefined = res.card.provenance
            ? {
                ...res.card.provenance,
                entities: foundEnts.map((e) => e.shortName),
                pillsReason,
                ms: Math.round(performance.now() - started),
              }
            : undefined;
          const turn: ChatTurn = {
            id: uid('a'),
            role: 'assistant',
            text: res.card.summary || '',
            card: enrichedProv ? { ...res.card, provenance: enrichedProv } : res.card,
            command: text,
            pills,
            sources: res.card.sources,
            provenance: enrichedProv,
            ms: Math.round(performance.now() - started),
            via: 'app',
            ts: Date.now(),
          };
          appendTurns(threadId, [turn]);
          voiceController.speakReplyInLive(res.card.summary || res.card.card?.headline || '');
          flow({ type: 'Done' });
          return;
        }

        // 2.05. Web search decision. "Search the web for…" in plain words runs straight away; anything else waits for the
        // local routes below to pass on the question first, and then only goes to the web when auto search is on.
        const webDecision = decideWebSearch(text, {
          stockEntities: entitiesInQuery.filter((e) => e.type === 'STOCK').length,
          localPlaybookHits: coveredLocally(text, PLAYBOOK_TOPICS) ? 1 : 0,
        });
        if (webDecision.use && webDecision.kind === 'explicit') {
          if (await runWebTurn(text, 'explicit', webDecision.reason, true)) return;
        }
        // "What does this deal / budget / scheme mean for sectors and stocks": the impact plan, before any shortcut
        // that would answer with a single quote or sector card.
        if (webDecision.use && webDecision.kind === 'impact' && webAutoRef.current) {
          if (await runWebTurn(text, 'impact', webDecision.reason, true)) return;
        }
        // Offered on the local answer when the web would help but auto search is off.
        const webOfferPills = webDecision.use && !webAutoRef.current ? [`/web ${text}`, '/web on'] : [];

        // 2.1. Instant Natural-Language Single-Stock Price / Quote Shortcut (e.g. "PARAS stock price", "what is Reliance price")
        if (
          !text.startsWith('/') &&
          !isAnomalyIntentQuery(text) &&
          text.split(/\s+/).length <= 8 &&
          /\b(?:price|quote|ltp|cmp|rate)\b/i.test(text) &&
          !/\b(?:vs\.?|versus|compare|if|what\s+if|target|forecast|predict)\b/i.test(text)
        ) {
          const stockEnts = entitiesInQuery.filter((e) => e.type === 'STOCK' && e.symbol);
          if (stockEnts.length === 1) {
            const sym = stockEnts[0].symbol!;
            const cmd = `/quote ${sym}`;
            const res = await step(runTerminalCommand(cmd, sharedRunCtx));
            const pills = pillsFor({
              cardPills: res.card.pills,
              entities: stockEnts,
              lastCommand: cmd,
            });
            const turn: ChatTurn = {
              id: uid('a'),
              role: 'assistant',
              text: res.card.summary || '',
              card: res.card,
              command: cmd,
              pills,
              sources: res.card.sources,
              provenance: res.card.provenance,
              ms: Math.round(performance.now() - started),
              via: 'app',
              ts: Date.now(),
            };
            appendTurns(threadId, [turn]);
            voiceController.speakReplyInLive(res.card.summary || res.card.card?.headline || '');
            flow({ type: 'Done' });
            return;
          }
        }

        // 2.5. Live On-Edge LLM Dynamic Algorithm Selection (from the algorithm library)
        if (!text.startsWith('/') && isAnomalyIntentQuery(text) && litertEngine.ready && panel) {
          const turnId = uid('a');
          const runningPreset = llmStatus.state === 'ready' ? llmStatus.preset : activePreset;
          const runningDevice = llmStatus.state === 'ready' ? llmStatus.device.toUpperCase() : 'LOCAL';
          const modelSpec = MODEL_PRESETS[runningPreset];
          const llmNow = Date.now();
          const llmDate = sharedRunCtx.panel.asOf;
          const llmFresh = describeDataFreshness(llmDate, llmNow);
          const [{ buildLlmAlgoSelectorPrompt, buildLlmCandidatePool, parseLlmAlgoSelection, runMarketAnomalyScan, selectAlgosForQuery }, { buildMarketAnomalyCard }] =
            await step(Promise.all([loadAlgoRouter(), loadEngine()]));
          const { regime, candidates } = buildLlmCandidatePool(text, panel, feeds, universe, 24);
          const fallbackSel = selectAlgosForQuery(text, panel, feeds, universe, 8);
          const selPrompt = buildLlmAlgoSelectorPrompt(text, regime, candidates);

          const syncedMs = parseIsoMs(feeds?.generatedAt) || readRefreshRuns()['daily-prices'] || null;
          const syncedIst = syncedMs ? formatIstTimestamp(syncedMs) : undefined;
          const ansIst = formatIstTimestamp(llmNow);
          const pulledFrom = `${modelSpec.name} (Algo Selector) + 3Y NSE Panel (${llmDate})`;
          const algoView = resolveProvenanceState({
            origin: 'hybrid',
            dataDate: llmDate,
            syncedAtMs: syncedMs,
            syncedAtIst: syncedIst,
            computedAtMs: llmNow,
            answeredAtIst: ansIst,
            pulledFrom,
            isLatestOverride: llmFresh.fresh,
            nowMs: llmNow,
          });
          const initProv: AnswerProvenance = {
            origin: 'hybrid',
            originLabel: `Hybrid · ${modelSpec.shortName} + ${ALGO_COUNT}-Algo Engine`,
            connectivity: algoView.connectivity,
            dataAgeLabel: algoView.dataAgeText,
            pulledFrom,
            dataDate: llmDate,
            syncedAtMs: syncedMs,
            syncedAtIso: feeds?.generatedAt,
            syncedAtIst: syncedIst,
            computedAtMs: llmNow,
            answeredAtIst: ansIst,
            isLatest: algoView.isLatest,
            freshnessBadge: algoView.topRightBadge,
            dataFreshness: `${ALGO_COUNT}-algo scan on ${llmDate} (${llmFresh.label})`,
            modelUsed: `${modelSpec.name} (${runningDevice}) -> ${ALGO_COUNT}-Algo Anomaly Engine`,
            entities: entitiesInQuery.map((e) => e.shortName),
            steps: [
              `State: ${algoView.state} (${algoView.connectivity.toUpperCase()}) · Session time: ${ansIst} IST (expected latest trading day: ${latestTradingDayIst(llmNow)}).`,
              `Detected live market regime: ${regime.label}.`,
              `Asking ${modelSpec.shortName} to pick non-static anomaly detectors from 24 shortlisted candidates (${ALGO_COUNT} total)…`,
            ],
            sources: [`${modelSpec.name} (${runningDevice})`, `${ALGO_COUNT}-Algo Anomaly Engine (${llmDate})`],
            privacyNote: '100% browser-local AI tool-choice & execution · 0 bytes uploaded',
            groundingNote: 'Selecting algorithms via on-edge LLM…',
          };

          appendTurns(
            threadId,
            [
              {
                id: turnId,
                role: 'assistant',
                text: '',
                via: 'webgpu',
                sources: initProv.sources,
                provenance: initProv,
                ts: Date.now(),
              },
            ],
            undefined,
            'bottom',
          );

          const inferStart = Date.now();
          setActiveInference({
            turnId,
            modelName: `${modelSpec.shortName} (Algo Selector)`,
            device: runningDevice,
            startedAt: inferStart,
            promptTokensEst: Math.max(48, Math.round((selPrompt.system.length + selPrompt.user.length) / 4)),
            progress: null,
          });

          let rawChoice = '';
          try {
            const gen = await litertEngine.generateStream({
              prompt: selPrompt.user,
              systemPrompt: selPrompt.system,
              deskContext: '',
              mode: 'fast_json',
              onProgress: (prog) => {
                setActiveInference((prev) => (prev && prev.turnId === turnId ? { ...prev, progress: prog } : prev));
              },
              onToken: () => {
                flow({ type: 'FirstToken' });
              },
            });
            rawChoice = gen.text;
          } catch {
            rawChoice = '';
          } finally {
            setActiveInference((cur) => (cur?.turnId === turnId ? null : cur));
          }
          if (!run.live) return;

          const parsed = parseLlmAlgoSelection(
            rawChoice,
            fallbackSel.algos.map((a) => a.id),
            8,
          );
          const report = runMarketAnomalyScan(parsed.algoIds, panel, feeds, universe, {
            selectionMode: parsed.usedLlmChoice ? 'llm' : 'query_matched',
            selectionRationale: parsed.rationale,
          });
          track('anomaly_scan_run', {
            mode: parsed.usedLlmChoice ? 'llm_chosen' : 'query_matched',
            algos_run: report.algosRun.length,
            hits: report.uniqueStocksHit,
            ms: Math.round(report.ms),
          });
          const card = buildMarketAnomalyCard(report, {
            title: `${parsed.usedLlmChoice ? `${modelSpec.shortName} Chose` : 'Matched'} ${report.algosRun.length} Algos · ${report.uniqueStocksHit} NSE Hits`,
            llmModelName: modelSpec.shortName,
          });

          const elapsed = Math.round(performance.now() - started);
          const finalProv: AnswerProvenance = {
            ...initProv,
            steps: [
              `Session time: ${formatIstTimestamp(llmNow)} IST (expected latest trading day: ${latestTradingDayIst(llmNow)}).`,
              `Live market regime: ${regime.label} (${regime.summary}).`,
              parsed.usedLlmChoice
                ? `${modelSpec.shortName} dynamically chose ${parsed.algoIds.length} of ${ALGO_COUNT} algorithms: ${parsed.algoIds.join(', ')}.`
                : `Fallback regime-aware selection picked ${parsed.algoIds.length} of ${ALGO_COUNT} algorithms: ${parsed.algoIds.join(', ')}.`,
              `Rationale: ${parsed.rationale}`,
              `Executed ${report.algosRun.length} algorithms over ${report.scannedStocks} NSE stocks in ${report.ms.toFixed(0)} ms -> ${report.totalHits} anomaly triggers across ${report.uniqueStocksHit} stocks.`,
            ],
            sources: card.sources || initProv.sources,
            groundingNote: '100% deterministic math execution of LLM-chosen algorithms (0 hallucinated numbers)',
            ms: elapsed,
          };

          const pills = pillsFor({
            cardPills: card.pills,
            entities: entitiesInQuery,
          });
          updateThread(threadId, (t) => ({
            ...t,
            turns: t.turns.map((m) =>
              m.id === turnId
                ? { ...m, text: card.summary || '', card: { ...card, provenance: finalProv }, pills, sources: card.sources, provenance: finalProv, ms: elapsed }
                : m,
            ),
          }));
          flow({ type: 'Done' });
          return;
        }

        // 2.9. ACE Chat Tool Rewiring (e.g. "rewire with /dcf and /var", "always add /fscore when checking a stock")
        const activeSymHint =
          entitiesInQuery.find((e) => e.type === 'STOCK' && e.symbol)?.symbol ||
          conv.active?.symbol ||
          'BSE';
        const rewireIntent = parseToolRewireIntent(text, activeSymHint);
        if (rewireIntent && rewireIntent.commands.length > 0) {
          const baseCmds = rewireIntent.commands.map((c) => c.trim().split(/\s+/)[0]);
          const ruleTrigger = rewireIntent.trigger || 'stock';
          track('ace_chat_rewire', {
            kind: rewireIntent.kind,
            tools_count: baseCmds.length,
            trigger: ruleTrigger,
          });
          setAcePlaybook((prev) =>
            curateAceDeltas(prev, [
              {
                op: 'ADD',
                section: 'TOOL_ROUTING',
                content: rewireIntent.ruleSummary,
                rewireTrigger: ruleTrigger,
                rewireTools: baseCmds,
                source: 'user_rewire',
                reason: 'Chat tool-rewiring instruction',
              },
            ]),
          );
          const rewireTurns: ChatTurn[] = [];
          const rewireTrace: { label: string; ok: boolean; ms: number }[] = [];
          run.onStop = () => {
            appendTurns(threadId, rewireTurns);
            sayStopped(`Stopped. The rule is saved: ${rewireIntent.ruleSummary}`, ['/ace']);
          };
          for (const cmd of rewireIntent.commands.slice(0, 4)) {
            const rt0 = performance.now();
            const rRes = await step(runTerminalCommand(cmd, sharedRunCtx));
            const rMs = Math.round(performance.now() - rt0);
            rewireTrace.push({ label: cmd, ok: !rRes.card.error, ms: rMs });
            const rEnts = ontology.findInText(`${cmd} ${rRes.card.summary || ''}`).map((s) => s.entity);
            const rPills = pillsFor({
              cardPills: rRes.card.pills,
              entities: rEnts.length ? rEnts : entitiesInQuery,
              lastCommand: cmd,
            });
            rewireTurns.push({
              id: uid('a'),
              role: 'assistant',
              text: rRes.card.summary || '',
              card: rRes.card,
              command: cmd,
              pills: rPills,
              sources: rRes.card.sources,
              provenance: rRes.card.provenance,
              ms: rMs,
              via: 'plan',
              ts: Date.now(),
            });
          }
          const rwNow = Date.now();
          const rwDate = sharedRunCtx.panel.asOf;
          const rwAnsIst = formatIstTimestamp(rwNow);
          const rwMs = Math.round(performance.now() - started);
          const rwView = resolveProvenanceState({
            origin: 'dataset',
            dataDate: rwDate,
            computedAtMs: rwNow,
            answeredAtIst: rwAnsIst,
            ms: rwMs,
            pulledFrom: 'ACE Chat Tool Rewiring + Live Local Tools',
            isLatestOverride: true,
            nowMs: rwNow,
          });
          const rwProv: AnswerProvenance = {
            origin: 'dataset',
            originLabel: rewireIntent.kind === 'persist_rule' ? 'ACE Rewire · Persistent Rule Saved' : 'ACE Rewire · Chained Live',
            connectivity: rwView.connectivity,
            dataAgeLabel: rwView.dataAgeText,
            pulledFrom: 'ACE Chat Tool Rewiring + Live 3Y NSE & BSE Tools',
            dataDate: rwDate,
            computedAtMs: rwNow,
            answeredAtIst: rwAnsIst,
            isLatest: true,
            freshnessBadge: rwView.topRightBadge,
            dataFreshness: 'Live ACE tool rewire',
            modelUsed: 'ACE Tool-Rewiring Router (Zero-Backend)',
            command: rewireIntent.commands.join(' → '),
            steps: [
              `Curated TOOL_ROUTING bullet in local ACE Playbook (trigger: "${ruleTrigger}" → ${baseCmds.join(' + ')}).`,
              ...rewireTrace.map((t) => `${t.ok ? '✓' : '•'} Executed ${t.label} (${t.ms} ms)`),
            ],
            sources: ['ACE Playbook', `NSE & BSE Panel (${rwDate})`],
            privacyNote: '100% browser-local · 0 bytes uploaded',
            groundingNote: 'Tool chain executed & saved to ACE Playbook',
            ms: rwMs,
          };
          const rwCard: CardPayload = {
            card: {
              kicker: 'ACE Tool Rewiring · Saved to Local Playbook',
              accent: 'violet',
              headline:
                rewireIntent.kind === 'persist_rule'
                  ? `Saved Persistent Rewire: ${baseCmds.join(' + ')}`
                  : `Rewired Tool Chain: ${rewireIntent.commands.join(' → ')}`,
              sub: rewireIntent.ruleSummary,
              tone: 'violet',
              blocks: [
                {
                  type: 'verdict',
                  title: rewireIntent.kind === 'persist_rule' ? 'Auto-Attaches to Matching Future Queries' : 'Chained & Learned by ACE Curator',
                  badge: `${rewireTrace.filter((x) => x.ok).length}/${rewireTrace.length} tools`,
                  tone: 'up',
                  summary:
                    rewireIntent.kind === 'persist_rule'
                      ? `Whenever you check "${ruleTrigger}", ACE will now surface ${baseCmds.join(' + ')} at the front of your follow-up pills and guide the local AI prompt.`
                      : `Executed ${rewireIntent.commands.join(' + ')} live above and added this workflow to your evolving ACE Playbook.`,
                },
                {
                  type: 'rows',
                  title: 'Manage or Refine This Rewire',
                  rows: [
                    { title: 'Open ACE Playbook Studio', sub: 'Inspect, score (+helpful/-harmful), or prune any curated rule', badge: 'ACE Studio', badgeTone: 'violet', action: '@@open-ace' },
                    { title: 'View Full ACE Playbook Card (/ace)', sub: 'See all evolving rules and live tool-rewiring telemetry', badge: '/ace', badgeTone: 'blue', action: '/ace' },
                  ],
                },
              ],
            },
            summary: rewireIntent.ruleSummary,
            sources: rwProv.sources,
            provenance: rwProv,
            pills: ['/ace', '@@open-ace', ...rewireIntent.commands.slice(0, 2)],
          };
          const rwSummaryTurn: ChatTurn = {
            id: uid('a'),
            role: 'assistant',
            text: rwCard.summary || '',
            card: rwCard,
            command: rewireIntent.commands.join(' → '),
            pills: rwCard.pills,
            sources: rwCard.sources,
            provenance: rwProv,
            ms: rwMs,
            via: 'plan',
            ts: Date.now(),
          };
          appendTurns(threadId, [...rewireTurns, rwSummaryTurn]);
          showToast(`ACE Rewired: ${baseCmds.join(' + ')}`);
          flow({ type: 'Done' });
          return;
        }

        // 3. Multi-step Natural Language Planner
        const plan = planQuery(text, ontology);
        if (plan) {
          track('run_plan', { steps: plan.steps.length });
          const done: PlanDone[] = [];
          const stepsTrace: { label: string; ok: boolean; ms: number }[] = [];
          const outTurns: ChatTurn[] = [];
          const planEntities: OntologySeed[] = [...entitiesInQuery];

          const planStart = Date.now();
          run.onStop = () =>
            stopPlan(
              {
                goal: plan.goal,
                originalQuery: text,
                entityId: planEntities[0]?.id,
                remainingSteps: plan.steps.slice(done.length),
                completedSummary: done.map((d) => d.summary || '').filter(Boolean),
                ranCommands: done.map((d) => d.command),
              },
              outTurns,
            );
          try {
            for (let i = 0; i < plan.steps.length; i++) {
              const st = plan.steps[i];
              setActivePlanProgress({
                goal: plan.goal,
                stepIndex: i,
                totalSteps: plan.steps.length,
                stepTitle: st.title,
                startedAt: planStart,
              });
              scrollStreamToBottom(false, false);
              const t0 = performance.now();
              const res = await step(runTerminalCommand(st.command, sharedRunCtx));
              const dt = Math.round(performance.now() - t0);
              stepsTrace.push({ label: st.title, ok: !res.card.error, ms: dt });
              done.push({ step: st, command: st.command, summary: res.card.summary, error: res.card.error, card: res.card });
              if (!res.card.error) {
                const ents = ontology.findInText(`${st.command} ${res.card.summary || ''}`).map((s) => s.entity);
                for (const e of ents) if (!planEntities.some((x) => x.id === e.id)) planEntities.push(e);
                outTurns.push({
                  id: uid('a'),
                  role: 'assistant',
                  text: res.card.summary || '',
                  card: res.card,
                  command: st.command,
                  sources: res.card.sources,
                  ms: dt,
                  via: 'plan',
                  ts: Date.now(),
                });
              }
            }
          } finally {
            if (run.live) setActivePlanProgress(null);
          }

          conv.recordTurn(planEntities);
          const pills = pillsFor({
            cardPills: done[0]?.card?.pills,
            entities: planEntities,
          });
          const wrap = buildPlanWrapUpCard(plan, done, pills);
          const anyLive = done.some((d) => d.card?.provenance?.origin === 'live_web');
          const planNow = Date.now();
          const planFresh = describeDataFreshness(panel?.asOf, planNow);
          const planDate = sharedRunCtx.panel.asOf;
          const planSyncedMs = parseIsoMs(feeds?.generatedAt) || readRefreshRuns()['daily-prices'] || null;
          const planSyncedIst = planSyncedMs ? formatIstTimestamp(planSyncedMs) : undefined;
          const planAnsIst = formatIstTimestamp(planNow);
          const planPulledFrom = anyLive ? 'Live Public APIs + 3Y NSE & BSE Panel' : 'Local 3-Year NSE & BSE Panel + Exchange Feeds';
          const planMs = Math.round(performance.now() - started);
          const planView = resolveProvenanceState({
            origin: anyLive ? 'live_web' : 'dataset',
            dataDate: planDate,
            syncedAtMs: anyLive ? null : planSyncedMs,
            syncedAtIst: anyLive ? undefined : planSyncedIst,
            computedAtMs: planNow,
            answeredAtIst: planAnsIst,
            ms: planMs,
            pulledFrom: planPulledFrom,
            isLatestOverride: anyLive || planFresh.fresh,
            nowMs: planNow,
          });
          const planProv: AnswerProvenance = {
            origin: anyLive ? 'live_web' : 'dataset',
            originLabel: anyLive ? 'Multi-Step Plan · Live + Dataset' : 'Multi-Step Plan · 3Y Dataset',
            connectivity: planView.connectivity,
            dataAgeLabel: planView.dataAgeText,
            pulledFrom: planPulledFrom,
            dataDate: planDate,
            syncedAtMs: anyLive ? null : planSyncedMs,
            syncedAtIso: anyLive ? undefined : feeds?.generatedAt,
            syncedAtIst: anyLive ? undefined : planSyncedIst,
            computedAtMs: planNow,
            answeredAtIst: planAnsIst,
            isLatest: planView.isLatest,
            freshnessBadge: planView.topRightBadge,
            dataFreshness: planFresh.label,
            modelUsed: 'Deterministic Multi-Step Planner (No LLM)',
            command: plan.steps.map((s) => s.command).join(' → '),
            entities: planEntities.map((e) => e.shortName),
            steps: [
              `State: ${planView.state} (${planView.connectivity.toUpperCase()}) · Session time: ${planAnsIst} IST (expected latest trading day: ${latestTradingDayIst(planNow)}).`,
              `Matched intent "${plan.goal}" via natural-language planner (${plan.steps.length} steps).`,
              ...stepsTrace.map((s) => `${s.ok ? '✓' : '•'} ${s.label} (${s.ms} ms)`),
            ],
            sources: wrap.sources || ['3Y NSE & BSE Dataset'],
            pillsReason: planEntities.length
              ? `Generated from ${planEntities.map((e) => e.shortName).join(', ')} + comparison siblings.`
              : 'Generated from multi-step plan context.',
            privacyNote: '100% browser-local execution · 0 bytes uploaded',
            groundingNote: 'Verified multi-step quantitative synthesis',
            ms: planMs,
          };
          const wrapTurn: ChatTurn = {
            id: uid('a'),
            role: 'assistant',
            text: wrap.summary || '',
            card: { ...wrap, provenance: planProv },
            pills,
            sources: wrap.sources,
            provenance: planProv,
            steps: stepsTrace,
            ms: Math.round(performance.now() - started),
            via: 'plan',
            ts: Date.now(),
          };
          appendTurns(threadId, [...outTurns, wrapTurn]);
          voiceController.speakReplyInLive(wrap.summary || plan.goal);
          flow({ type: 'Done' });
          return;
        }

        // 3.9. No local route took the question: if it needs the web and auto search is on, answer from the web.
        if (webDecision.use && webDecision.kind && webDecision.kind !== 'explicit' && webAutoRef.current) {
          if (await runWebTurn(text, webDecision.kind, webDecision.reason, true)) return;
        }

        // 4. Freeform Question -> WebGPU Gemma 4 or Instant Grounded Desk
        await step(loadEngine().catch(() => null)); // the IPO desk context comes from the engine
        const deskContext = buildFreeformDeskContext(text, entitiesInQuery);
        const pills = [...webOfferPills, ...pillsFor({ entities: entitiesInQuery })];

        if (litertEngine.ready) {
          const turnId = uid('a');
          const runningPreset = llmStatus.state === 'ready' ? llmStatus.preset : activePreset;
          const runningDevice = llmStatus.state === 'ready' ? llmStatus.device.toUpperCase() : 'LOCAL';
          const modelSpec = MODEL_PRESETS[runningPreset];
          const hasDeskCtx = Boolean(deskContext.trim());
          const llmNow = Date.now();
          const llmDate = sharedRunCtx.panel.asOf;
          const llmFresh = describeDataFreshness(llmDate, llmNow);
          const llmSyncedMs = hasDeskCtx
            ? parseIsoMs(feeds?.generatedAt) || readRefreshRuns()['daily-prices'] || null
            : null;
          const llmSyncedIst = llmSyncedMs ? formatIstTimestamp(llmSyncedMs) : undefined;
          const llmAnsIst = formatIstTimestamp(llmNow);
          const llmOrigin = hasDeskCtx ? 'hybrid' : 'llm';
          const llmPulledFrom = hasDeskCtx
            ? `3Y NSE & BSE Panel (${llmDate}) + ${modelSpec.name} (${runningDevice})`
            : `${modelSpec.name} (${runningDevice} · Offline Weights)`;
          const llmView = resolveProvenanceState({
            origin: llmOrigin,
            dataDate: llmDate,
            syncedAtMs: llmSyncedMs,
            syncedAtIst: llmSyncedIst,
            computedAtMs: llmNow,
            answeredAtIst: llmAnsIst,
            pulledFrom: llmPulledFrom,
            isLatestOverride: hasDeskCtx ? llmFresh.fresh : true,
            nowMs: llmNow,
          });
          const initProv: AnswerProvenance = {
            origin: llmOrigin,
            originLabel: hasDeskCtx ? `Hybrid · Data + ${modelSpec.shortName}` : `On-Edge LLM · ${modelSpec.shortName}`,
            connectivity: llmView.connectivity,
            dataAgeLabel: llmView.dataAgeText,
            pulledFrom: llmPulledFrom,
            dataDate: llmDate,
            syncedAtMs: llmSyncedMs,
            syncedAtIso: hasDeskCtx ? feeds?.generatedAt : undefined,
            syncedAtIst: llmSyncedIst,
            computedAtMs: llmNow,
            answeredAtIst: llmAnsIst,
            isLatest: llmView.isLatest,
            freshnessBadge: llmView.topRightBadge,
            dataFreshness: hasDeskCtx
              ? `Grounded on ${llmDate} NSE & BSE context (${llmFresh.label})`
              : `On-edge model knowledge (${llmFresh.label})`,
            modelUsed: `${modelSpec.name} (${runningDevice} · ${modelSpec.quant})`,
            entities: entitiesInQuery.map((e) => e.shortName),
            steps: [
              `State: ${llmView.state} (${llmView.connectivity.toUpperCase()}) · Session time: ${llmAnsIst} IST (expected latest trading day: ${latestTradingDayIst(llmNow)}).`,
              `Resolved ${entitiesInQuery.length ? entitiesInQuery.map((e) => e.shortName).join(', ') : 'general query'} via StockOntology.`,
              hasDeskCtx
                ? `Injected verified NSE & BSE desk facts (last updated ${llmDate}) + local user profile into on-device prompt.`
                : 'Ran conversational prompt directly inside your browser GPU / WASM.',
              `Streamed tokens from ${modelSpec.name} and verified ₹ figures with NumberGuard.`,
            ],
            sources: [`${modelSpec.name} (${runningDevice})`, ...(hasDeskCtx ? [`NSE & BSE Panel (${llmDate})`] : [])],
            pillsReason: entitiesInQuery.length
              ? `Suggested deep-dive commands for ${entitiesInQuery.map((e) => e.shortName).join(', ')}.`
              : 'Suggested broad NSE & BSE desk checks.',
            privacyNote: '100% on-device inference · prompt never leaves your browser',
            groundingNote: 'Streaming… NumberGuard pending',
          };
          run.onStop = () =>
            updateThread(threadId, (t) => ({ ...t, turns: t.turns.map((m) => (m.id === turnId && !m.text ? { ...m, text: 'Stopped before there was an answer.' } : m)) }));
          const placeholder: ChatTurn = {
            id: turnId,
            role: 'assistant',
            text: '',
            pills,
            via: 'webgpu',
            sources: initProv.sources,
            provenance: initProv,
            ts: Date.now(),
          };
          appendTurns(threadId, [placeholder], undefined, 'bottom');

          // Static prefix pinning: keep systemPrompt byte-stable across turns so GPU KV-cache survives!
          // Move live per-minute IST clock + per-query ontology + working memory into `turnContext`.
          const clockHint = `Current IST date & time: ${formatIstTimestamp(llmNow)} IST. Expected latest NSE/BSE trading day: ${latestTradingDayIst(llmNow)}. Local market dataset last updated: ${llmDate} (${llmFresh.label}). Always mention the exact data date if quoting prices and explicitly note when data is not from today.`;
          const aceContextBlock = buildAcePlaybookPrompt(acePlaybook, text);
          const sysPrompt = buildStableSystemPrefix(profile, memories, aceContextBlock);
          const turnContext = [
            hasDeskCtx ? clockHint : '',
            entitiesInQuery.length > 0 || isFollowUpPrompt(text) ? conv.workingMemoryNote() : '',
            hasDeskCtx ? ontology.contextPrompt(text) : '',
          ]
            .filter(Boolean)
            .join('\n');
          const promptTokensEst = Math.max(32, Math.round((sysPrompt.length + turnContext.length + deskContext.length + text.length) / 4));
          const inferStart = Date.now();
          let firstTokenSignaled = false;
          setActiveInference({
            turnId,
            modelName: modelSpec.shortName,
            device: runningDevice,
            startedAt: inferStart,
            promptTokensEst,
            progress: null,
          });

          let res: { text: string; grounded: boolean; ungroundedNumbers: string[]; cancelled: boolean; fromCache?: boolean };
          let pendingPartial: string | null = null;
          let tokenRafId: number | null = null;
          const flushToken = () => {
            tokenRafId = null;
            if (pendingPartial == null) return;
            const snapText = pendingPartial;
            pendingPartial = null;
            updateThread(threadId, (t) => ({
              ...t,
              turns: t.turns.map((m) => (m.id === turnId ? { ...m, text: snapText } : m)),
            }));
            scrollStreamToBottom(false, false);
          };
          try {
            res = await litertEngine.generateStream({
              prompt: text,
              systemPrompt: sysPrompt,
              turnContext,
              deskContext,
              mode: 'chat',
              cacheKeyMeta: { persona: profile.persona, dataDate: llmDate },
              onProgress: (prog) => {
                setActiveInference((prev) =>
                  prev && prev.turnId === turnId ? { ...prev, progress: prog } : prev,
                );
                scrollStreamToBottom(false, false);
              },
              onToken: (partial) => {
                if (!firstTokenSignaled) {
                  firstTokenSignaled = true;
                  flow({ type: 'FirstToken' });
                }
                pendingPartial = partial;
                if (tokenRafId == null) {
                  tokenRafId = requestAnimationFrame(flushToken);
                }
              },
            });
          } finally {
            if (tokenRafId != null) cancelAnimationFrame(tokenRafId);
            setActiveInference((cur) => (cur?.turnId === turnId ? null : cur));
          }

          const finalText = res.grounded
            ? res.text
            : `${res.text}\n\n*Number check: please cross-verify ${res.ungroundedNumbers.slice(0, 3).join(', ')} against the live desk cards.*`;
          const elapsed = Math.round(performance.now() - started);
          track('local_ai_reply', {
            preset: runningPreset,
            device: runningDevice.toLowerCase(),
            prompt_tokens_est: promptTokensEst,
            ms: elapsed,
            grounded: res.grounded,
            cancelled: res.cancelled,
            from_cache: Boolean(res.fromCache),
          });
          const finalProv: AnswerProvenance = {
            ...initProv,
            groundingNote: res.fromCache
              ? 'Instant browser response cache hit (<5 ms · 0 GPU work) + NumberGuard passed'
              : res.grounded
                ? 'NumberGuard passed (0 unverified ₹ figures)'
                : `NumberGuard flagged: ${res.ungroundedNumbers.join(', ')}`,
            ms: elapsed,
          };

          updateThread(threadId, (t) => ({
            ...t,
            turns: t.turns.map((m) =>
              m.id === turnId ? { ...m, text: finalText || (res.cancelled ? 'Stopped before there was an answer.' : 'The model returned nothing. Try asking in other words.'), provenance: finalProv, ms: elapsed } : m,
            ),
          }));
          if (run.live) voiceController.speakReplyInLive(finalText);
          flow({ type: res.cancelled ? 'Stopped' : 'Done' });
          return;
        }

        const primaryEnt = entitiesInQuery[0];
        if (primaryEnt?.type === 'STOCK' && primaryEnt.symbol) {
          const cmd = `/ta ${primaryEnt.symbol}`;
          const res = await step(runTerminalCommand(cmd, sharedRunCtx));
          const p2 = [...webOfferPills, ...pillsFor({ cardPills: res.card.pills, entities: entitiesInQuery, lastCommand: cmd })];
          const turn: ChatTurn = {
            id: uid('a'),
            role: 'assistant',
            text: res.card.summary || '',
            card: res.card,
            command: cmd,
            pills: p2,
            sources: res.card.sources,
            ms: Math.round(performance.now() - started),
            via: 'app',
            ts: Date.now(),
          };
          appendTurns(threadId, [turn]);
          flow({ type: 'Done' });
          return;
        }

        const qLow = text.toLowerCase();
        const STOP_WORDS = new Set(['for', 'the', 'and', 'with', 'about', 'from', 'that', 'this', 'what', 'how', 'why', 'can', 'you', 'please', 'tell', 'explain', 'beginners', 'beginner', 'investing', 'guide']);
        const words = qLow.split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP_WORDS.has(w));
        const topMatches = words.length
          ? commandList(catalog)
              .map((c) => {
                const hay = `${c.id} ${c.help} ${c.groupTitle}`.toLowerCase();
                let sc = 0;
                for (const w of words) if (hay.includes(w)) sc += 5;
                return { c, sc };
              })
              .filter((x) => x.sc > 0)
              .sort((a, b) => b.sc - a.sc)
              .slice(0, 5)
          : [];
        const playbookHits = searchPlaybook(text).slice(0, 3);

        // Remember this exact freeform question so if the user taps "Download Qwen3.5" below, we auto-answer it once ready!
        pendingAiQuestionRef.current = { text, threadId };
        track('no_model_fallback', {
          matched_playbooks: playbookHits.length,
          matched_tools: topMatches.length,
          has_stock_entity: entitiesInQuery.some((e) => e.type === 'STOCK'),
        });

        const guideNow = Date.now();
        const guideDate = sharedRunCtx.panel.asOf;
        const guideFresh = describeDataFreshness(guideDate, guideNow);
        const guideSyncedMs = parseIsoMs(feeds?.generatedAt) || readRefreshRuns()['daily-prices'] || null;
        const guideSyncedIst = guideSyncedMs ? formatIstTimestamp(guideSyncedMs) : undefined;
        const guideAnsIst = formatIstTimestamp(guideNow);
        const guideMs = Math.round(performance.now() - started);
        const defaultSpec = MODEL_PRESETS[activePreset];
        const isDefaultCached = Boolean(cachedModelMap[activePreset]);
        const guideView = resolveProvenanceState({
          origin: 'dataset',
          dataDate: guideDate,
          syncedAtMs: guideSyncedMs,
          syncedAtIst: guideSyncedIst,
          computedAtMs: guideNow,
          answeredAtIst: guideAnsIst,
          ms: guideMs,
          pulledFrom: 'Instant Desk Router (No AI Model) + 3Y NSE & BSE Panel',
          isLatestOverride: guideFresh.fresh,
          nowMs: guideNow,
        });
        const guideProv: AnswerProvenance = {
          origin: 'dataset',
          originLabel: `Instant Desk Mode · ${defaultSpec.shortName} ${isDefaultCached ? 'Cached' : 'Not Downloaded'}`,
          connectivity: guideView.connectivity,
          dataAgeLabel: guideView.dataAgeText,
          pulledFrom: 'Instant Desk Router (No AI Model) + 3Y NSE & BSE Panel',
          dataDate: guideDate,
          syncedAtMs: guideSyncedMs,
          syncedAtIso: feeds?.generatedAt,
          syncedAtIst: guideSyncedIst,
          computedAtMs: guideNow,
          answeredAtIst: guideAnsIst,
          isLatest: guideView.isLatest,
          freshnessBadge: guideView.topRightBadge,
          dataFreshness: guideFresh.label,
          modelUsed: `Instant Desk Mode (No AI Model Loaded · Default ${defaultSpec.shortName})`,
          entities: entitiesInQuery.map((e) => e.shortName),
          steps: [
            `Runtime Mode: ${runtimeMode.mode} (${runtimeMode.sidebarTitle}) · Session time: ${guideAnsIst} IST.`,
            `Checked ${stockCountText(panel?.universeCount)} NSE/BSE stocks, 25 investing playbooks & ${catalog.commands.length} local tools for "${text}".`,
            playbookHits.length || topMatches.length
              ? `Found ${playbookHits.length} learning playbook(s) and ${topMatches.length} live desk tool(s) that work right now with 0 MB AI download.`
              : `Open-ended plain-English Q&A requires a local browser AI model — none is loaded yet.`,
            `Tap Download/Load ${defaultSpec.shortName} below to auto-answer "${shortTitle(text, 44)}" 100% locally in your browser.`,
          ],
          sources: ['QuantOnEdge Instant Desk', `NSE & BSE Panel (${guideDate})`],
          pillsReason: topMatches.length
            ? `Matched live tools for "${text}" + quick local AI setup.`
            : 'Core learning, anomaly & NSE/BSE workflows that work without downloading an AI model.',
          privacyNote: '100% browser-local · 0 bytes sent',
          groundingNote: 'Instant Desk Mode · No LLM needed for tools below',
          ms: guideMs,
        };

        const guideCard: CardPayload = {
          card: {
            kicker: `Instant Desk Mode · Local AI Not Loaded (${defaultSpec.shortName} Default)`,
            accent: 'blue',
            headline:
              playbookHits.length || topMatches.length
                ? `Found ${playbookHits.length + topMatches.length} instant matches — or enable local AI`
                : 'You are in Instant Desk Mode (No AI Model)',
            sub: `Commands, ${ALGO_COUNT} anomaly scans, 500 screens & ${catalog.visuals.length.toLocaleString('en-IN')} charts work right now with 0 MB download. Enable ${defaultSpec.shortName} locally to get full conversational answers to "${shortTitle(text, 46)}".`,
            tone: 'blue',
            blocks: [
              {
                type: 'verdict',
                title: 'What Worked Now vs What Local AI Unlocks',
                badge: runtimeMode.shortBadge,
                tone: 'blue',
                summary:
                  `Because no AI model is loaded yet, we searched your local NSE & BSE data, 25 learning playbooks & ${catalog.commands.length} tools instantly. Download ${defaultSpec.shortName} (${defaultSpec.sizeMB} MB, cached once) or ultra-light SmolLM2 (140 MB) below and we will automatically answer your question locally — zero cloud uploads.`,
                items: [
                  { label: 'Works Now (0 MB)', detail: `${stockCountText(panel?.universeCount)} stocks, ${ALGO_COUNT} algos, 500 screens, 25 playbooks, /ipo desk, ${catalog.visuals.length.toLocaleString('en-IN')} charts`, tone: 'up' },
                  { label: 'Needs Local AI', detail: 'Open-ended finance tutoring, prose answers & AI-picked anomaly scans', tone: 'violet' },
                ],
              },
              {
                type: 'rows',
                title: 'Enable Local On-Browser AI Right Here (Optional · Auto-Answers This Question)',
                rows: [
                  {
                    title: isDefaultCached
                      ? `Load ${defaultSpec.name} from Browser Cache (0 MB)`
                      : `Download & Start ${defaultSpec.name} (Recommended Default · ${defaultSpec.sizeMB} MB)`,
                    sub: 'Best private finance reasoning & learning · cached locally once, runs offline after',
                    badge: isDefaultCached ? 'Instant Load' : 'Default · Auto-Resume',
                    badgeTone: 'up',
                    action: `@@download:${activePreset}`,
                  },
                  {
                    title: 'Try Ultra-Light SmolLM2 135M (140 MB · Mobile / Low RAM)',
                    sub: 'Smallest universal CPU/WASM model — works even on browsers without WebGPU',
                    badge: '140 MB Lite',
                    badgeTone: 'blue',
                    action: '@@download:smollm2-135m',
                  },
                  {
                    title: 'Choose From All 11 Local Browser Models (Settings)',
                    sub: 'Compare Qwen3.5, Gemma 4, Qwen3, LFM2.5, Granite 4 & SmolLM2 side-by-side',
                    badge: '11 Models',
                    badgeTone: 'violet',
                    action: '@@open-models',
                  },
                ],
              },
              ...(playbookHits.length
                ? [
                    {
                      type: 'rows' as const,
                      title: 'Matching Investing Playbooks (Works Now · 0 MB)',
                      rows: playbookHits.map((pb) => ({
                        title: `Learn: ${pb.name}`,
                        sub: pb.idea,
                        badge: 'Playbook',
                        badgeTone: 'violet',
                        action: `/learn ${pb.id}`,
                      })),
                    },
                  ]
                : []),
              {
                type: 'rows',
                title: topMatches.length ? 'Matching Live Tools (Works Now · 0 MB)' : 'Continue Without AI (Works Now · 0 MB)',
                rows: topMatches.length
                  ? topMatches.map(({ c }) => {
                      const choice = commandChoice(c);
                      const action = 'run' in choice ? choice.run : `/${c.id}`;
                      return { title: action, sub: c.help, badge: c.groupTitle, badgeTone: 'blue', action };
                    })
                  : [
                      { title: `Scan ${ALGO_COUNT} Live Market Anomalies`, sub: 'Detect unusual moves, stealth delivery, valuation stretch & regime breaks across NSE', badge: `${ALGO_COUNT} Algos`, badgeTone: 'up', action: '/anomalies' },
                      { title: 'IPO Valuation, Demand & Listing Odds (/ipo)', sub: 'IPOs open now on NSE, QIB vs Retail demand, 1-lot cost & how recent listings did', badge: 'IPO Desk', badgeTone: 'blue', action: '/ipo' },
                      { title: 'Learn 25 Proven Investing Playbooks', sub: 'Magic Formula, Piotroski F-Score, Coffee Can, Minervini & more', badge: 'Learn', badgeTone: 'violet', action: '/learn' },
                      { title: 'NSE & BSE Market Pulse Today', sub: 'Nifty 50, Bank Nifty, breadth, mood gauge & live treemap', badge: 'Live Desk', badgeTone: 'up', action: '/pulse' },
                    ],
              },
            ],
          },
          summary: `Instant Desk Mode (no AI model loaded): ${playbookHits.length + topMatches.length} instant matches shown. Tap Download ${defaultSpec.shortName} to auto-answer "${shortTitle(text, 40)}" locally.`,
          sources: guideProv.sources,
          provenance: guideProv,
          pills: [
            ...(playbookHits[0] ? [`/learn ${playbookHits[0].id}`] : []),
            ...(topMatches.slice(0, 2).map((x) => `/${x.c.id}`)),
            '/anomalies',
            '/mode',
            '/pulse',
          ].slice(0, 5),
        };

        const guideTurn: ChatTurn = {
          id: uid('a'),
          role: 'assistant',
          text: guideCard.summary || '',
          card: guideCard,
          pills: guideCard.pills,
          sources: guideCard.sources,
          provenance: guideProv,
          ms: Math.round(performance.now() - started),
          via: 'app',
          ts: Date.now(),
        };
        appendTurns(threadId, [guideTurn]);
        flow({ type: 'Done' });
      } catch (e) {
        if (!run.live) return;
        const msg = e instanceof Error ? e.message : String(e);
        flow({ type: 'Failed', message: msg });
        appendTurns(threadId, [
          {
            id: uid('err'),
            role: 'assistant',
            text: `Something went wrong while running that request: ${msg}`,
            ts: Date.now(),
          },
        ]);
      } finally {
        if (run.live) {
          runRef.current = null;
          // Once the reply is complete, move to the question and the start of its answer.
          scrollCommandTurnToTop(userTurn.id);
        }
      }
    },
    [
      acePlaybook,
      activePreset,
      activeThreadId,
      addNote,
      appendTurns,
      buildFreeformDeskContext,
      cachedModelMap,
      catalog,
      gpuProbe?.supported,
      llmStatus,
      memories,
      ontology,
      profile,
      runtimeMode,
      scrollCommandTurnToTop,
      scrollStreamToBottom,
      sharedRunCtx,
      showToast,
      threads,
      updateThread,
    ],
  );

  // Launch Terminal from Landing Page with optional immediate query
  const handleLaunchTerminal = useCallback(
    (initialQuery?: string) => {
      enterDesk();
      if (initialQuery) setChatFlow((s) => reduceChatFlow(s, { type: 'Queue', text: initialQuery, threadId: activeThreadId }));
    },
    [enterDesk, activeThreadId],
  );

  const alertToastShownRef = useRef(false);
  useEffect(() => {
    if (viewMode !== 'landing' || !reachedAlerts.length || alertToastShownRef.current) return;
    alertToastShownRef.current = true;
    const more = reachedAlerts.length - 1;
    showToast(`Price alert reached. ${reachedAlerts[0].text}${more ? `, and ${more} more` : ''}`, { label: 'See alerts', run: () => handleLaunchTerminal('/alert') });
  }, [viewMode, reachedAlerts, showToast, handleLaunchTerminal]);

  // One question at a time, in the order they were asked, each in the chat it was typed in
  useEffect(() => {
    const next = chatFlow.queue[0];
    if (!next || chatFlow.busy || viewMode !== 'terminal' || !sharedRunCtx) return;
    setChatFlow((s) => reduceChatFlow(s, { type: 'Dequeue' }));
    if (threads.some((t) => t.id === next.threadId)) void sendQuery(next.text, next.threadId);
  }, [chatFlow.busy, chatFlow.queue, viewMode, sharedRunCtx, threads, sendQuery]);

  const endRun = () => {
    if (runRef.current) runRef.current.live = false;
    runRef.current = null;
    litertEngine.stop();
    voiceController.stopSpeaking();
    setActiveInference(null);
    setActivePlanProgress(null);
    setChatFlow((s) => reduceChatFlow(s, { type: 'Stopped' }));
  };

  const handleStop = () => {
    const run = runRef.current;
    endRun();
    run?.onStop();
  };

  /** An empty chat is opened again instead of making a second one. */
  const openEmptyChat = (among: ChatThread[]) => {
    const empty = among.find((t) => !t.turns.length) ?? createEmptyThread();
    turnRefs.current = {};
    setThreads((prev) => (prev.some((t) => t.id === empty.id) ? prev : [empty, ...prev]));
    setActiveThreadId(empty.id);
  };

  const handleNewChat = () => {
    openEmptyChat(threads);
    setMobileDrawerOpen(false);
    track('new_chat');
  };

  const deleteChats = (ids: string[], said: string, thenOpen: 'next' | 'empty') => {
    const removed = threads.filter((t) => ids.includes(t.id));
    const left = threads.filter((t) => !ids.includes(t.id));
    if (runRef.current && ids.includes(runRef.current.threadId)) endRun();
    setThreads((prev) => prev.filter((t) => !ids.includes(t.id)));
    const wasOpen = ids.includes(activeThreadId);
    if (wasOpen && thenOpen === 'next' && left.length) setActiveThreadId(left[0].id);
    else if (wasOpen) openEmptyChat(left);
    if (!removed.some((t) => t.turns.length)) return;
    showToast(said, {
      label: 'Undo',
      run: () => {
        setThreads((now) => putBack(now, threads, removed).sort(pinnedThenNewest));
        if (wasOpen) setActiveThreadId(activeThreadId);
      },
    });
  };

  const handleClearCurrentChat = () => {
    if (!activeThread?.turns.length) return;
    track('chat_action', { action: 'clear' });
    deleteChats([activeThread.id], 'Chat deleted', 'empty');
  };

  const handleClearAllChats = () => {
    track('chat_action', { action: 'clear_all' });
    const filled = threads.filter((t) => t.turns.length);
    deleteChats(threads.map((t) => t.id), `${filled.length} ${filled.length === 1 ? 'chat' : 'chats'} deleted`, 'empty');
  };

  const handleDeleteThread = (id: string) => deleteChats([id], 'Chat deleted', 'next');

  const handleTogglePinThread = (id: string) => {
    updateThread(id, (t) => ({ ...t, pinned: !t.pinned }));
  };

  /** Scrolls to a question that was already answered. It is asked again only if its messages are no longer kept. */
  const showPage = (page?: PageEntry) => {
    if (!page) return;
    setPageAt(page.id === pages.latest?.id ? null : page.id);
    const turns = activeThread?.turns ?? [];
    const at = turns.findIndex((t) => t.id === page.turnId);
    if (at < 0) {
      void sendQuery(page.question);
      return;
    }
    setVisibleTurnLimit((n) => Math.max(n, turns.length - at));
    userScrolledUpRef.current = false;
    scrollCommandTurnToTop(page.turnId);
  };

  const autocomplete = useMemo(() => {
    if (!catalog || !input || acDismissed) return [];
    const trimmed = input.trimStart();
    if (trimmed.startsWith('/runalgo ')) {
      const q = trimmed.slice(9).trim();
      const algos = loadedAlgoRouter();
      if (!algos) return [];
      return algos.searchAlgos(q, 'ALL', 'ALL', 8).map((a) => ({
        key: a.id,
        kind: 'algo' as const,
        title: `/runalgo ${a.id}`,
        sub: `${a.name} · ${a.formula}`,
        badge: a.nature,
        insert: `/runalgo ${a.id} `,
        runCommand: `/runalgo ${a.id}`,
      }));
    }
    if (trimmed.startsWith('/') && !trimmed.includes(' ')) {
      return suggestCommands(catalog, trimmed.slice(1)).map((c) => {
        const choice = commandChoice(c);
        return {
          key: c.id,
          kind: 'command' as const,
          title: `/${c.id}`,
          sub: c.help,
          badge: c.groupTitle,
          insert: `/${c.id} `,
          runCommand: 'run' in choice ? choice.run : null,
        };
      });
    }
    const atM = /(?:^|\s)@([A-Za-z0-9&-]*)$/.exec(input);
    if (atM && panel) {
      const q = atM[1].toLowerCase();
      const watchSet = new Set(watchlist.map((s) => s.toUpperCase()));
      if (universe) {
        const matches = !q
          ? [
              ...watchlist.map((w) => universe.bySymbol.get(w.toUpperCase())).filter((x): x is NonNullable<typeof x> => Boolean(x)),
              ...universe.list.slice(0, 12),
            ]
          : universe.list
              .map((u) => {
                const symL = u.sym.toLowerCase();
                const nameL = u.name.toLowerCase();
                let s = 0;
                if (symL === q) s = 120;
                else if (symL.startsWith(q)) s = 90;
                else if (nameL.startsWith(q)) s = 65;
                else if (symL.includes(q)) s = 50;
                else if (nameL.includes(q) || (u.bseCode && u.bseCode.includes(q))) s = 30;
                if (s > 0 && watchSet.has(u.sym)) s += 15;
                return { u, s };
              })
              .filter((x) => x.s > 0)
              .sort((a, b) => b.s - a.s)
              .slice(0, 20)
              .map((x) => x.u);
        const dedup: typeof matches = [];
        const seen = new Set<string>();
        for (const m of matches) {
          if (!seen.has(m.sym)) {
            seen.add(m.sym);
            dedup.push(m);
            if (dedup.length >= 8) break;
          }
        }
        return dedup.map((u) => ({
          key: u.sym,
          kind: 'mention' as const,
          title: `@${u.sym}`,
          sub: `${u.name} · ₹${u.close.toLocaleString('en-IN')}`,
          badge: watchSet.has(u.sym) ? 'Watched' : u.ex,
          insert: input.replace(/@[A-Za-z0-9&-]*$/, `${u.sym} `),
          runCommand: input.replace(/@[A-Za-z0-9&-]*$/, `${u.sym} `),
        }));
      }
      const syms = Array.from(new Set([...watchlist, ...Object.keys(panel.stocks)]));
      return syms
        .filter((s) => !q || s.toLowerCase().includes(q) || (panel.names[s] || '').toLowerCase().includes(q))
        .slice(0, 8)
        .map((s) => ({
          key: s,
          kind: 'mention' as const,
          title: `@${s}`,
          sub: panel.names[s] || s,
          badge: watchSet.has(s) ? 'Watched' : 'NSE',
          insert: input.replace(/@[A-Za-z0-9&-]*$/, `${s} `),
          runCommand: input.replace(/@[A-Za-z0-9&-]*$/, `${s} `),
        }));
    }
    return [];
  }, [catalog, panel, universe, watchlist, input, acDismissed]);

  const safeAcIndex = autocomplete.length > 0 ? Math.min(acIndex, autocomplete.length - 1) : 0;

  useEffect(() => {
    setAcIndex(0);
    setAcDismissed(false);
    acMovedRef.current = false;
  }, [input]);

  // Voice keeps listening across answers, so it must always reach the current version of this function.
  const sendRef = useRef(sendQuery);
  sendRef.current = sendQuery;

  const sendDraft = (text: string) => {
    setInput('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    void sendQuery(text);
  };
  const chooseSuggestion = (s: (typeof autocomplete)[number]) => {
    if (s.kind !== 'mention' && s.runCommand) return sendDraft(s.runCommand);
    setInput(s.insert);
    textareaRef.current?.focus();
  };

  useEffect(() => {
    acActiveRef.current?.scrollIntoView({ block: 'nearest' });
  }, [safeAcIndex, autocomplete.length]);

  const visibleThreads = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    return threads.filter(
      (t) => !q || t.title.toLowerCase().includes(q) || t.turns.some((m) => m.text.toLowerCase().includes(q)),
    );
  }, [threads, chatSearch]);

  const greeting = useMemo(() => greetingForProfile(profile), [profile]);
  const starters = useMemo(() => personalizedStarters(profile).slice(0, 4), [profile]);
  const pages = useMemo(() => {
    const stack = pagesOf(activeThread?.turns ?? []);
    if (pageAt !== null) stack.jump(pageAt);
    return stack;
  }, [activeThread?.turns, pageAt]);
  const stripItems = pages.strip(6);
  const lastTurn = activeThread?.turns.at(-1);
  const runningHere = chatFlow.busy && runRef.current?.threadId === activeThreadId;
  const unanswered = lastTurn?.role === 'user' && !runningHere ? lastTurn.text : null;
  const personaSpec = PERSONAS[profile.persona] || PERSONAS.ANALYST;

  const handleSelectPreset = (preset: ModelPresetId) => {
    setActivePreset(preset);
    setSavedDefaultPreset(preset);
  };

  const handleLoadModel = (preset: ModelPresetId, file?: File) => {
    handleSelectPreset(preset);
    litertEngine.load(preset, file).then((ok) => {
      if (ok) showToast(`${MODEL_PRESETS[preset].name} is live locally!`);
    });
  };

  const handleCurateAce = useCallback((deltas: AceDeltaOp[]) => {
    setAcePlaybook((prev) => curateAceDeltas(prev, deltas));
  }, []);

  const handleTurnFeedback = useCallback(
    (turn: ChatTurn, val: 'up' | 'down') => {
      if (!activeThread) return;
      const toggled = turn.feedback === val ? null : val;
      updateThread(activeThread.id, (t) => ({
        ...t,
        turns: t.turns.map((m) => (m.id === turn.id ? { ...m, feedback: toggled } : m)),
      }));
      track('feedback', { val });
      if (!toggled) {
        setTurnAceNotes((prev) => {
          const next = { ...prev };
          delete next[turn.id];
          return next;
        });
        return;
      }
      const ref = reflectOnTurn(acePlaybook, turn, val, contextFor(activeThread.id).active?.symbol ?? undefined);
      track('ace_feedback', {
        sentiment: val,
        origin: turn.provenance?.origin || 'dataset',
        rewire_offered: ref.rewireSuggestions.length,
      });
      setAcePlaybook((prev) => ({
        ...curateAceDeltas(prev, ref.deltas),
        reflectionsCount: prev.reflectionsCount + 1,
      }));
      setTurnAceNotes((prev) => ({ ...prev, [turn.id]: ref }));
      showToast(val === 'up' ? 'ACE Reflector: +1 helpful saved to Playbook' : 'ACE Reflector: Rewired tool options ready below');
    },
    [acePlaybook, activeThread, showToast, updateThread],
  );

  const aceHelpfulTotal = useMemo(
    () => acePlaybook.bullets.reduce((s, b) => s + b.helpful, 0),
    [acePlaybook.bullets],
  );

  const toggleTheme = () =>
    setThemeMode((m) => {
      const next = m === 'dark' ? 'light' : 'dark';
      track('theme_switch', { mode: next });
      return next;
    });

  const openOverview = (sec: 'top' | 'gallery' = 'top') => {
    setLandingSection(sec);
    setViewMode('landing');
    setMobileDrawerOpen(false);
    if (window.location.hash) window.history.pushState(null, '', window.location.pathname + window.location.search);
    if (sec === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const modals = (
    <>
      {wheelEntity && (
        <TickerWheel
          entity={wheelEntity}
          peerSymbol={wheelEntity.peers?.[0] || ontology.peersOf(wheelEntity)[0]}
          watched={Boolean(wheelEntity.symbol && watchlist.includes(wheelEntity.symbol))}
          anchor={wheelAnchor}
          canAnalyse={!wheelEntity.symbol || hasHistory(wheelEntity.symbol, panel, universe) !== false}
          onRun={(cmd) => {
            track('ticker_wheel_action', { command_id: cmd.replace(/^\//, '').split(/\s+/)[0].toLowerCase() });
            handleLaunchTerminal(cmd);
          }}
          onToggleWatch={handleToggleWatch}
          onClose={() => setWheelEntity(null)}
        />
      )}

      <Suspense fallback={null}>
      {whatIfOpen && (
        <WhatIfCalculator
          panel={panel}
          theme={effectiveTheme}
          onRunInTerminal={(cmd) => handleLaunchTerminal(cmd)}
          onClose={() => setWhatIfOpen(false)}
        />
      )}

      {paletteOpen && catalog && (
        <CommandPalette
          catalog={catalog}
          onRun={(cmd) => handleLaunchTerminal(cmd)}
          onFill={(text) => {
            enterDesk();
            setInput(text);
            requestAnimationFrame(() => textareaRef.current?.focus());
          }}
          onClose={() => setPaletteOpen(false)}
        />
      )}

      {setupHubTab && (
        <SetupDataModal
          initialTab={setupHubTab}
          panel={panel}
          feeds={feeds}
          catalog={catalog}
          universe={universe}
          memories={memories}
          gpuProbe={gpuProbe}
          llmStatus={llmStatus}
          activePreset={activePreset}
          onSelectPreset={handleSelectPreset}
          onLoadModel={handleLoadModel}
          onUnloadModel={() => {
            litertEngine.unload();
            showToast('Unloaded on-edge model');
          }}
          onOpenStrategies={() => setStrategyHubTab('screens')}
          onOpenMemory={() => setSettingsTab('profile')}
          onRunCommand={(cmd) => handleLaunchTerminal(cmd)}
          onDataRefreshed={(res) => {
            if (res.panel) setPanel(res.panel);
            if (res.feeds) setFeeds(res.feeds);
          }}
          onClose={() => setSetupHubTab(null)}
        />
      )}

      {strategyHubTab && (
        <StrategyHubModal
          initialTab={strategyHubTab}
          onRunCommand={(cmd) => handleLaunchTerminal(cmd)}
          onClose={() => setStrategyHubTab(null)}
        />
      )}

      {algoLabTab && (
        <AlgoLabModal
          panel={panel}
          feeds={feeds}
          universe={universe}
          llmReady={litertEngine.ready}
          llmModelName={MODEL_PRESETS[llmStatus.state === 'ready' ? llmStatus.preset : activePreset].shortName}
          initialTab={algoLabTab}
          onRunCommand={(cmd) => handleLaunchTerminal(cmd)}
          onTickerClick={openTickerWheel}
          onClose={() => setAlgoLabTab(null)}
        />
      )}

      {settingsTab && (
        <PersonalizationModal
          initialTab={settingsTab}
          profile={profile}
          memories={memories}
          acePlaybook={acePlaybook}
          onCurateAce={(deltas) => {
            const before = acePlaybook.bullets;
            const removed = before.filter((b) => deltas.some((d) => d.op === 'PRUNE' && d.bulletId === b.id));
            handleCurateAce(deltas);
            if (removed.length) {
              showToast('Rule removed', { label: 'Undo', run: () => setAcePlaybook((now) => ({ ...now, bullets: putBack(now.bullets, before, removed) })) });
            } else {
              showToast('ACE Playbook updated locally');
            }
          }}
          onResetAce={() => {
            const before = acePlaybook;
            setAcePlaybook(createSeedAcePlaybook());
            showToast('ACE Playbook reset to its first rules', { label: 'Undo', run: () => setAcePlaybook(before) });
          }}
          themeMode={themeMode}
          gpuProbe={gpuProbe}
          llmStatus={llmStatus}
          runtimeMode={runtimeMode}
          activePreset={activePreset}
          onSelectPreset={handleSelectPreset}
          onUpdateProfile={(next) => {
            setProfile(next);
            showToast('Personalization updated locally');
          }}
          onAddMemory={(txt) => addNote(txt, 'profile')}
          onDeleteMemory={(id) => removeWithUndo(memories, setMemories, (m) => m.id === id, 'Note deleted')}
          onThemeMode={setThemeMode}
          onLoadModel={handleLoadModel}
          onUnloadModel={() => {
            litertEngine.unload();
            showToast('Unloaded on-edge model');
          }}
          onClearAllChats={handleClearAllChats}
          onClose={() => setSettingsTab(null)}
        />
      )}
      </Suspense>

      {expandedCard && (
        <Dialog title={expandedCard.title} className="wide" onClose={() => setExpandedCard(null)}>
          <ResultCard
            card={expandedCard.card}
            theme={effectiveTheme}
            resolveTicker={resolveTicker}
            panel={panel}
            universe={universe}
            onAction={(cmd) => {
              setExpandedCard(null);
              sendQuery(cmd);
            }}
            onTickerClick={(sym, anchor, strict) => {
              setExpandedCard(null);
              openTickerWheel(sym, anchor, strict);
            }}
          />
        </Dialog>
      )}

      {historyModalOpen && (
        <Dialog title={`Questions in this chat (${pages.size})`} sub="Tap one to go to its answer." className="narrow" onClose={() => setHistoryModalOpen(false)}>
          <div className="kp-rows-list">
            {[...pages.pages].reverse().map((p) => (
              <div
                key={p.id}
                role="button"
                className="kp-row-item"
                {...rowButton(() => {
                  setHistoryModalOpen(false);
                  showPage(p);
                })}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="kp-row-title">{p.title}</div>
                  {!p.question.endsWith(p.title) && <div className="kp-row-sub">{p.question}</div>}
                </div>
                <button
                  type="button"
                  className="kp-foot-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    setHistoryModalOpen(false);
                    sendQuery(p.question);
                  }}
                >
                  Run again
                </button>
              </div>
            ))}
          </div>
        </Dialog>
      )}

      {toast && (
        <div className="kp-toast" role="status">
          <span>{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                toast.action?.run();
                setToast((cur) => (cur === toast ? null : cur));
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </>
  );

  // ==================== VIEW 1: INTERACTIVE SHOWCASE LANDING PAGE ====================
  // Typing in the composer re-renders this component on every keystroke. The message list is by far the largest part
  // of the screen and does not depend on the draft, so it is rebuilt only when something it shows changes.
  const stopRef = useRef(handleStop);
  stopRef.current = handleStop;
  const threadTurns = activeThread?.turns;
  const turnsView = useMemo(
    () =>
      (threadTurns ? (threadTurns.length > visibleTurnLimit ? threadTurns.slice(-visibleTurnLimit) : threadTurns) : []).map((turn) => {
                const hasVerdict = Boolean(turn.card?.card?.blocks?.some((b) => b.type === 'verdict'));
                const isPinned = Boolean(
                  turn.card?.card && pinned.some((p) => p.title === (turn.card?.card?.headline || turn.card?.card?.kicker) && p.command === (turn.command || '')),
                );
                return (
                  <div
                    key={turn.id}
                    ref={(el) => {
                      turnRefs.current[turn.id] = el;
                    }}
                    className={`kp-turn ${turn.role}`}
                  >
                    {turn.role === 'user' ? (
                      <div className="kp-user-bubble">{turn.text}</div>
                    ) : turn.card ? (
                      <>
                        <ResultCard
                          card={turn.card}
                          turn={turn}
                          aceNote={turnAceNotes[turn.id]}
                          theme={effectiveTheme}
                          isPinned={isPinned}
                          panel={panel}
                          universe={universe}
                          resolveTicker={resolveTicker}
                          onAction={(cmd) => sendQuery(cmd)}
                          onTickerClick={openTickerWheel}
                          onPin={() => handlePinCard(turn.card!, turn.command)}
                          onExpand={() => setExpandedCard({ title: turn.card?.card?.headline || 'Desk Artifact', card: turn.card! })}
                          onSpeak={(txt) => voiceController.speakOnce(txt)}
                          onFeedback={(val) => handleTurnFeedback(turn, val)}
                        />
                        {activeInference && activeInference.turnId === turn.id && (
                          <ChatInferenceProgressLine active={activeInference} compact onStop={() => stopRef.current()} />
                        )}
                        {!hasVerdict && turn.text && turn.card.error && (
                          <MarkdownText
                            text={turn.text}
                            ontology={ontology}
                            onEntityClick={(ent, anchor) => {
                              setWheelAnchor(anchor || null);
                              setWheelEntity(ent);
                            }}
                            onCommand={(cmd) => sendQuery(cmd)}
                          />
                        )}
                      </>
                    ) : (
                      <div className="kp-card">
                        <div className="kp-card-head">
                          <div className="kp-card-top-row">
                            <div className="kp-kicker">
                              <span className={`kp-dot ${turn.via === 'webgpu' ? 'up' : 'blue'}`} />
                              <span>
                                {turn.via === 'webgpu'
                                  ? `${MODEL_PRESETS[llmStatus.state === 'ready' ? llmStatus.preset : activePreset].shortName} (Local) · ${personaSpec.title}`
                                  : 'QuantOnEdge Desk'}
                              </span>
                            </div>
                            {turn.provenance && (
                              <TopRightFreshnessLabel provenance={turn.provenance} onRefreshClick={() => sendQuery('/sync')} />
                            )}
                          </div>
                          {turn.provenance && <OriginBadges provenance={turn.provenance} onRefreshClick={() => sendQuery('/sync')} />}
                        </div>
                        <div className="kp-card-body">
                          {activeInference && activeInference.turnId === turn.id ? (
                            <>
                              {turn.text ? (
                                <>
                                  <MarkdownText
                                    text={turn.text}
                                    ontology={ontology}
                                    onEntityClick={(ent, anchor) => {
                                      setWheelAnchor(anchor || null);
                                      setWheelEntity(ent);
                                    }}
                                    onCommand={(cmd) => sendQuery(cmd)}
                                  />
                                  <ChatInferenceProgressLine active={activeInference} compact onStop={() => stopRef.current()} />
                                </>
                              ) : (
                                <ChatInferenceProgressLine active={activeInference} onStop={() => stopRef.current()} />
                              )}
                            </>
                          ) : (
                            <MarkdownText
                              text={turn.text || 'Generation finished with empty output.'}
                              ontology={ontology}
                              onEntityClick={(ent, anchor) => {
                                setWheelAnchor(anchor || null);
                                setWheelEntity(ent);
                              }}
                              onCommand={(cmd) => sendQuery(cmd)}
                            />
                          )}
                        </div>
                        <div className="kp-card-foot">
                          <div className="kp-foot-group">
                            {turn.provenance ? (
                              <ExplainToggleButton
                                open={Boolean(openExplainIds[turn.id])}
                                onToggle={() => setOpenExplainIds((prev) => ({ ...prev, [turn.id]: !prev[turn.id] }))}
                                ms={turn.ms}
                              />
                            ) : (
                              <span style={{ fontSize: 11, color: 'var(--kp-text-3)' }}>
                                {turn.sources?.join(' · ') || 'On-Device'} {turn.ms ? `· ${turn.ms}ms` : ''}
                              </span>
                            )}
                          </div>
                          <div className="kp-foot-group">
                            <button
                              type="button"
                              className={`kp-foot-btn ${turn.feedback === 'up' ? 'active' : ''}`}
                              onClick={() => handleTurnFeedback(turn, 'up')}
                              aria-label="Helpful"
                              title="Like · reinforce in ACE Playbook"
                            >
                              <ThumbsUp size={13} />
                            </button>
                            <button
                              type="button"
                              className={`kp-foot-btn ${turn.feedback === 'down' ? 'active' : ''}`}
                              onClick={() => handleTurnFeedback(turn, 'down')}
                              aria-label="Not helpful"
                              title="Dislike · reflect & rewire tools in ACE"
                            >
                              <ThumbsDown size={13} />
                            </button>
                            <button type="button" className="kp-foot-btn" onClick={() => voiceController.speakOnce(turn.text)}>
                              <Volume2 size={13} /> Listen
                            </button>
                          </div>
                        </div>
                        {turnAceNotes[turn.id] && (
                          <div className={`kp-ace-reflect-bar ${turnAceNotes[turn.id].sentiment === 'up' ? 'up' : 'down'}`}>
                            <div className="kp-ace-reflect-head">
                              <Sparkles size={12} />
                              <span>{turnAceNotes[turn.id].diagnosis}</span>
                            </div>
                            {turnAceNotes[turn.id].rewireSuggestions.length > 0 && (
                              <div className="kp-ace-rewire-row">
                                {turnAceNotes[turn.id].rewireSuggestions.map((s) => (
                                  <button
                                    key={s.command}
                                    type="button"
                                    className="kp-try-chip"
                                    title={s.why}
                                    onClick={() => sendQuery(s.command)}
                                  >
                                    {s.label}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        {turn.provenance && openExplainIds[turn.id] && (
                          <ExplainabilityPanel provenance={turn.provenance} onRefreshClick={() => sendQuery('/sync')} />
                        )}
                      </div>
                    )}
                  </div>
                );
      }),
    [
      threadTurns,
      visibleTurnLimit,
      pinned,
      turnAceNotes,
      effectiveTheme,
      panel,
      universe,
      activeInference,
      openExplainIds,
      llmStatus,
      activePreset,
      personaSpec,
      ontology,
      resolveTicker,
      sendQuery,
      handlePinCard,
      openTickerWheel,
      handleTurnFeedback,
    ],
  );

  if (viewMode === 'landing') {
    return (
      <>
        <LandingPage
          catalog={catalog}
          panel={panel}
          feeds={feeds}
          runCtx={sharedRunCtx}
          theme={effectiveTheme}
          gpuProbe={gpuProbe}
          llmStatus={llmStatus}
          initialSection={landingSection}
          onRequestFullData={ensureFullDatasets}
          onToggleTheme={toggleTheme}
          onLaunchTerminal={handleLaunchTerminal}
          onOpenPalette={() => {
            void ensureFullDatasets();
            setPaletteOpen(true);
          }}
          onOpenSettings={(tab) => setSettingsTab(tab)}
          onOpenSetup={(tab = 'setup') => {
            void ensureFullDatasets();
            setSetupHubTab(tab);
          }}
          onOpenStrategies={(tab = 'screens') => setStrategyHubTab(tab)}
          onTickerClick={(sym, anchor, strict) => {
            void ensureFullDatasets();
            openTickerWheel(sym, anchor, strict);
          }}
        />
        {modals}
      </>
    );
  }

  // ==================== VIEW 2: SERENE LIQUID-GLASS LIVE TERMINAL ====================
  const visualCount = catalog ? catalog.visuals.length.toLocaleString('en-IN') : '…';
  const openIpos = ipoPipeline(feeds).open.length;
  const nifty = panel?.indices?.['Nifty 50'];
  const bankNifty = panel?.indices?.['Nifty Bank'];

  return (
    <div className={`kp-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''} ${inspectorOpen ? 'inspector-open' : ''}`}>
      <div className={`kp-aurora-bar ${chatFlow.busy ? 'active' : ''}`} />
      <div className={`kp-drawer-backdrop ${mobileDrawerOpen ? 'open' : ''}`} onClick={() => setMobileDrawerOpen(false)} />

      {/* Feather-Light Left Rail / Mobile Drawer */}
      <aside className={`kp-sidebar ${mobileDrawerOpen ? 'mobile-open' : ''}`} aria-label="Chats and Navigation">
        <div className="kp-side-header">
          <BrandLogo size={32} subtitle="On-Edge AI · NSE & BSE" active={chatFlow.busy} onClick={() => openOverview('top')} />
          <button
            type="button"
            className="kp-icon-mini"
            onClick={() => {
              setMobileDrawerOpen(false);
              setSidebarCollapsed(true);
            }}
            aria-label="Collapse sidebar"
          >
            <PanelLeftClose size={16} />
          </button>
        </div>

        <div style={{ padding: '4px 10px 6px' }}>
          <button type="button" className="kp-side-link primary" style={{ width: '100%' }} onClick={handleNewChat}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Plus size={15} /> New Desk Chat
            </span>
          </button>
        </div>

        <div className="kp-side-scroll">
          <div className="kp-side-nav-list" style={{ padding: '0 0 8px' }}>
            {/* Group 1: Market & IPO Desk */}
            <div className="kp-menu-group">
              <button
                type="button"
                className="kp-menu-group-btn"
                aria-expanded={menuOpen.desk}
                onClick={() => {
                  setMenuOpen((m) => {
                    track('sidebar_group_toggle', { group: 'desk', state: !m.desk ? 'open' : 'closed' });
                    return { ...m, desk: !m.desk };
                  });
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {menuOpen.desk ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  Market &amp; IPO Desk
                </span>
                <span className="mono" style={{ fontSize: 9.5 }}>{panel ? sayDate(panel.asOf, false) : '…'}</span>
              </button>
              {menuOpen.desk && (
                <div className="kp-submenu">
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); sendQuery('/pulse'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Activity size={14} className="tone-up" /> NSE &amp; BSE Pulse
                    </span>
                    <span className="kp-badge up" style={{ fontSize: 9.5 }}>{panel ? `${sayDate(panel.asOf, false)} close` : '…'}</span>
                  </button>
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); sendQuery('/ipo'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Briefcase size={14} className="tone-blue" /> IPO Valuation Desk
                    </span>
                    {openIpos > 0 && <span className="kp-badge blue" style={{ fontSize: 9.5 }}>{openIpos} Open</span>}
                  </button>
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); sendQuery('/alert'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Bell size={14} className="tone-warn" /> Price Alerts
                    </span>
                    {reachedAlerts.length > 0 ? (
                      <span className="kp-badge up" style={{ fontSize: 9.5 }}>{reachedAlerts.length} reached</span>
                    ) : (
                      hasAlerts && <span className="kp-badge" style={{ fontSize: 9.5 }}>{alerts.length}</span>
                    )}
                  </button>
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); sendQuery('/tape'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Sparkles size={14} className="tone-blue" /> Live Signal Tape
                    </span>
                  </button>
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); sendQuery('/fiidii'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Zap size={14} className="tone-warn" /> FII / DII &amp; Deals
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* Group 2: Anomalies, Strategies & Learn */}
            <div className="kp-menu-group">
              <button
                type="button"
                className="kp-menu-group-btn"
                aria-expanded={menuOpen.learn}
                onClick={() => setMenuOpen((m) => ({ ...m, learn: !m.learn }))}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {menuOpen.learn ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  Anomalies &amp; Learn
                </span>
                <span className="mono" style={{ fontSize: 9.5 }}>{ALGO_COUNT}</span>
              </button>
              {menuOpen.learn && (
                <div className="kp-submenu">
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); setAlgoLabTab('live'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
                      <Radar size={14} className="tone-up" /> Anomaly Detectors
                    </span>
                    <span className="kp-badge up" style={{ fontSize: 9.5, whiteSpace: 'nowrap' }}>{ALGO_COUNT}</span>
                  </button>
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); setStrategyHubTab('screens'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
                      <BookOpen size={14} className="tone-violet" /> Strategy Screens
                    </span>
                    <span style={{ fontSize: 10, color: 'var(--kp-text-3)', whiteSpace: 'nowrap' }}>500</span>
                  </button>
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); setStrategyHubTab('playbook'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
                      <BookOpen size={14} className="tone-blue" /> Learn Playbooks
                    </span>
                    <span style={{ fontSize: 10, color: 'var(--kp-text-3)', whiteSpace: 'nowrap' }}>25</span>
                  </button>
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); setWhatIfOpen(true); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Flame size={14} className="tone-warn" /> What-If Calculator
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* Group 3: Data, Local AI & ACE Memory (Strictly Separated!) */}
            <div className="kp-menu-group">
              <button
                type="button"
                className="kp-menu-group-btn"
                aria-expanded={menuOpen.ai}
                onClick={() => setMenuOpen((m) => ({ ...m, ai: !m.ai }))}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {menuOpen.ai ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  Data, AI &amp; Memory
                </span>
                <span className="mono" style={{ fontSize: 9.5 }}>
                  {llmStatus.state === 'downloading'
                    ? `${llmStatus.pct}%`
                    : runtimeMode.isAiActive
                      ? 'AI On'
                      : '0 MB'}
                </span>
              </button>
              {menuOpen.ai && (
                <div className="kp-submenu">
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); setSetupHubTab('setup'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
                      <Database size={14} className="tone-up" /> 1-Tap Market Data
                    </span>
                    <span className={`kp-badge ${panel ? 'up' : 'blue'}`} style={{ fontSize: 9.5, whiteSpace: 'nowrap' }}>
                      {panel ? sayDate(panel.asOf, false) : 'Sync'}
                    </span>
                  </button>
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); setSetupHubTab('artifacts'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
                      {llmStatus.state === 'downloading' || llmStatus.state === 'compiling' ? (
                        <Loader2 size={14} className="tone-blue kp-spin" />
                      ) : (
                        <Cpu size={14} className={runtimeMode.isAiActive ? 'tone-up' : 'tone-blue'} />
                      )}
                      On-Browser AI
                    </span>
                    <span className={`kp-badge ${runtimeMode.isAiActive ? 'up' : 'blue'}`} style={{ fontSize: 9.5, whiteSpace: 'nowrap' }}>
                      {llmStatus.state === 'downloading'
                        ? `${llmStatus.pct}%`
                        : llmStatus.state === 'compiling'
                          ? 'Init…'
                          : runtimeMode.isAiActive
                            ? 'Live'
                            : '11 Models'}
                    </span>
                  </button>
                  {llmStatus.state === 'downloading' && (
                    <div style={{ padding: '0 8px 4px' }}>
                      <div className="kp-progress-track">
                        <div className="kp-progress-fill" style={{ width: `${llmStatus.pct}%` }} />
                      </div>
                      <div className="mono" style={{ fontSize: 9.5, color: 'var(--kp-text-3)', marginTop: 2 }}>
                        {llmStatus.pct}% · {llmStatus.loadedMB}/{llmStatus.totalMB} MB
                      </div>
                    </div>
                  )}
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); setSettingsTab('ace'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
                      <Brain size={14} className="tone-violet" /> ACE Playbook
                    </span>
                    <span className="kp-badge violet" style={{ fontSize: 9.5, whiteSpace: 'nowrap' }}>
                      {acePlaybook.bullets.length} · +{aceHelpfulTotal}
                    </span>
                  </button>
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); setSettingsTab('profile'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Sliders size={14} /> Profile &amp; Notes
                    </span>
                    {memories.length > 0 && <span style={{ fontSize: 10, color: 'var(--kp-text-3)' }}>{memories.length}</span>}
                  </button>
                </div>
              )}
            </div>

            {/* Group 4: Explore & Tools (collapsed by default to keep sidebar crisp) */}
            <div className="kp-menu-group">
              <button
                type="button"
                className="kp-menu-group-btn"
                aria-expanded={menuOpen.explore}
                onClick={() => setMenuOpen((m) => ({ ...m, explore: !m.explore }))}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {menuOpen.explore ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  Explore &amp; Tools
                </span>
                <span className="mono" style={{ fontSize: 9.5 }}>{visualCount}</span>
              </button>
              {menuOpen.explore && (
                <div className="kp-submenu">
                  <button type="button" className="kp-side-link" onClick={() => openOverview('gallery')}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Layers size={14} /> Visual Gallery
                    </span>
                  </button>
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); setPaletteOpen(true); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Command size={14} /> {catalog ? `${catalog.commands.length} Commands` : 'Commands'}
                    </span>
                    <span className="mono" style={{ fontSize: 10, color: 'var(--kp-text-3)' }}>⌘K</span>
                  </button>
                  <button type="button" className="kp-side-link" onClick={() => { setMobileDrawerOpen(false); sendQuery('/sync'); }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <RefreshCw size={14} /> Sync Live Feeds
                    </span>
                  </button>
                  <button type="button" className="kp-side-link" onClick={() => openOverview('top')}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Compass size={14} /> Overview &amp; POCs
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="kp-side-search" style={{ margin: '2px 2px 6px' }}>
            <Search size={13} />
            <input value={chatSearch} onChange={(e) => setChatSearch(e.target.value)} placeholder="Filter chats…" aria-label="Search chats" />
          </div>

          <div className="kp-side-sec-label">Recent Sessions ({visibleThreads.length})</div>
          {visibleThreads.map((t) => (
            <div
              key={t.id}
              role="button"
              aria-current={t.id === activeThreadId || undefined}
              className={`kp-thread-item ${t.id === activeThreadId ? 'active' : ''}`}
              {...rowButton(() => {
                setActiveThreadId(t.id);
                setMobileDrawerOpen(false);
              })}
            >
              {t.pinned && <Pin size={11} className="tone-warn" style={{ flexShrink: 0 }} />}
              <span className="kp-thread-title">{t.title}</span>
              <div className="kp-thread-acts">
                <button
                  type="button"
                  className="kp-icon-mini"
                  title={t.pinned ? 'Unpin' : 'Pin'}
                  aria-label={`${t.pinned ? 'Unpin' : 'Pin'} chat: ${t.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleTogglePinThread(t.id);
                  }}
                >
                  <Pin size={12} />
                </button>
                <button
                  type="button"
                  className="kp-icon-mini"
                  title="Delete"
                  aria-label={`Delete chat: ${t.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteThread(t.id);
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="kp-side-footer">
          {/* Crystal-Clear Bottom-Left Active Runtime Mode Separation Card */}
          <div className={`kp-side-mode-card kp-rt-border-${runtimeMode.tone}`}>
            <div className="kp-side-mode-head">
              <span className={`kp-dot ${runtimeMode.isAiActive ? 'up' : runtimeMode.tone === 'amber' ? 'warn' : 'blue'}`} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="kp-side-mode-title">{runtimeMode.sidebarTitle}</div>
                <div className="kp-side-mode-sub">{runtimeMode.sidebarSub}</div>
              </div>
            </div>

            {llmStatus.state === 'downloading' && (
              <div className="kp-progress-track">
                <div className="kp-progress-fill" style={{ width: `${llmStatus.pct}%` }} />
              </div>
            )}

            <div className="kp-side-mode-meta">
              <span>
                Default AI: <strong>{runtimeMode.defaultPreset.shortName}</strong>
              </span>
              {!runtimeMode.isAiActive && !runtimeMode.isBusyLoading ? (
                <button
                  type="button"
                  className="kp-side-mode-cta"
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    handleLoadModel(runtimeMode.primaryAction.presetId);
                  }}
                >
                  {runtimeMode.mode === 'MODEL_CACHED_STANDBY'
                    ? 'Load AI'
                    : runtimeMode.mode === 'MODEL_ERROR_FALLBACK'
                      ? 'Try 140MB'
                      : 'Enable AI'}
                </button>
              ) : (
                <button
                  type="button"
                  className="kp-side-mode-cta subtle"
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    setSettingsTab('ai');
                  }}
                >
                  Models
                </button>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className="kp-side-link"
              style={{ flex: 1, padding: '6px 8px', fontSize: 11.5 }}
              onClick={() => {
                setMobileDrawerOpen(false);
                setSetupHubTab('setup');
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Database size={13} className="tone-up" /> Data ({panel ? sayDate(panel.asOf, false) : '…'})
              </span>
            </button>
            <button
              type="button"
              className="kp-side-link"
              style={{ flex: 1, padding: '6px 8px', fontSize: 11.5 }}
              onClick={() => {
                setMobileDrawerOpen(false);
                setSettingsTab('ai');
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Cpu size={13} className="tone-blue" /> AI Models
              </span>
            </button>
          </div>
        </div>
      </aside>

      {/* Serene Main Chat Lane */}
      <main className="kp-main">
        <header className="kp-topbar">
          <div className="kp-topbar-left">
            <button
              type="button"
              className="kp-icon-btn"
              onClick={() => {
                if (window.innerWidth < 960) setMobileDrawerOpen(true);
                else setSidebarCollapsed((v) => !v);
              }}
              aria-label="Toggle sidebar"
            >
              {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <Menu size={17} />}
            </button>

            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="kp-model-pill"
                onClick={() => setPersonaMenuOpen((v) => !v)}
                aria-expanded={personaMenuOpen}
                title={`${runtimeMode.sidebarTitle} · ${runtimeMode.sidebarSub}`}
              >
                <span className={`kp-dot ${runtimeMode.isAiActive ? 'up' : runtimeMode.tone === 'amber' ? 'warn' : 'blue'}`} />
                <span>
                  {runtimeMode.topbarLabel} · {personaSpec.title}
                </span>
                <ChevronDown size={14} style={{ color: 'var(--kp-text-3)' }} />
              </button>

              {personaMenuOpen && <div className="kp-menu-backdrop" onClick={() => setPersonaMenuOpen(false)} />}
              {personaMenuOpen && (
                <div className="kp-dropdown-menu">
                  <div className="kp-side-sec-label" style={{ paddingTop: 4 }}>
                    Active Mode · {runtimeMode.sidebarTitle}
                  </div>
                  <div style={{ padding: '4px 10px 8px', fontSize: 11.5, color: 'var(--kp-text-2)', lineHeight: 1.4 }}>
                    {runtimeMode.isAiActive
                      ? `Running ${runtimeMode.activePreset.name} locally in your browser.`
                      : `Instant Desk active (0 MB). Default local AI: ${runtimeMode.defaultPreset.name} (${cachedModelMap[runtimeMode.defaultPreset.id] ? 'cached' : 'not downloaded'}).`}
                  </div>
                  {!runtimeMode.isAiActive && !runtimeMode.isBusyLoading && (
                    <button
                      type="button"
                      className="kp-dd-item selected"
                      onClick={() => {
                        setPersonaMenuOpen(false);
                        handleLoadModel(runtimeMode.primaryAction.presetId);
                      }}
                    >
                      <div>
                        <div className="kp-dd-title">{runtimeMode.primaryAction.label}</div>
                        <div className="kp-dd-desc">{runtimeMode.primaryAction.sublabel}</div>
                      </div>
                      <span className="kp-badge up">Local AI</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="kp-dd-item"
                    onClick={() => {
                      setPersonaMenuOpen(false);
                      setSettingsTab('ai');
                    }}
                  >
                    <div>
                      <div className="kp-dd-title">AI Runtime &amp; All 11 Local Models</div>
                      <div className="kp-dd-desc">Default: {runtimeMode.defaultPreset.name} · Switch or unload anytime</div>
                    </div>
                  </button>
                  <div style={{ borderTop: '1px solid var(--kp-hairline)', margin: '6px 0' }} />
                  <div className="kp-side-sec-label" style={{ paddingTop: 2 }}>
                    Learning &amp; Desk Style
                  </div>
                  {(Object.keys(PERSONAS) as PersonaId[]).map((pid) => {
                    const p = PERSONAS[pid];
                    return (
                      <button
                        key={pid}
                        type="button"
                        className={`kp-dd-item ${profile.persona === pid ? 'selected' : ''}`}
                        onClick={() => {
                          setProfile((prev) => ({ ...prev, persona: pid }));
                          setPersonaMenuOpen(false);
                          track('persona_switch', { persona: pid });
                          showToast(`Switched to ${p.title} desk`);
                        }}
                      >
                        <div>
                          <div className="kp-dd-title">{p.title}</div>
                          <div className="kp-dd-desc">{p.tagline}</div>
                        </div>
                        {profile.persona === pid && <span className="kp-badge blue">Active</span>}
                      </button>
                    );
                  })}
                  <div style={{ borderTop: '1px solid var(--kp-hairline)', margin: '6px 0' }} />
                  <button
                    type="button"
                    className="kp-dd-item"
                    onClick={() => {
                      setPersonaMenuOpen(false);
                      setSetupHubTab('setup');
                    }}
                  >
                    <div>
                      <div className="kp-dd-title">1-Tap Market Data Setup (0 MB AI)</div>
                      <div className="kp-dd-desc">Cache 3Y NSE &amp; BSE panel, 27 A–Z shards &amp; IST schedule</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="kp-dd-item"
                    onClick={() => {
                      setPersonaMenuOpen(false);
                      setSettingsTab('ace');
                    }}
                  >
                    <div>
                      <div className="kp-dd-title">ACE Memory Playbook ({acePlaybook.bullets.length} bullets)</div>
                      <div className="kp-dd-desc">Self-improving Generator → Reflector → Curator &amp; tool rewiring</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="kp-dd-item"
                    onClick={() => {
                      setPersonaMenuOpen(false);
                      setStrategyHubTab('screens');
                    }}
                  >
                    <div>
                      <div className="kp-dd-title">Strategy Screens (500) &amp; Playbook</div>
                      <div className="kp-dd-desc">500 community rules + 25 investing playbooks</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="kp-dd-item"
                    onClick={() => {
                      setPersonaMenuOpen(false);
                      handleClearCurrentChat();
                    }}
                  >
                    <div>
                      <div className="kp-dd-title">Delete This Chat</div>
                      <div className="kp-dd-desc">Opens an empty one. You can undo it</div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="kp-topbar-right">
            <button
              type="button"
              className="kp-clock-pill kp-desktop-only tabular"
              onClick={() => setSetupHubTab('schedule')}
              title={`Current IST clock: ${nowIstLabel} IST · Panel last updated: ${panel?.asOf || '—'} · Click to run IST refresh`}
            >
              <span className={`kp-dot ${describeDataFreshness(panel?.asOf).fresh ? 'up' : 'warn'}`} />
              <span>{nowIstLabel} IST</span>
              {panel?.asOf && !describeDataFreshness(panel.asOf).fresh && (
                <span className="tone-warn">· Last updated {panel.asOf}</span>
              )}
            </button>
            <div className="kp-seg-nav kp-tablet-up">
              <button type="button" onClick={() => openOverview('top')}>
                Overview
              </button>
              <button type="button" onClick={() => openOverview('gallery')}>
                Visuals
              </button>
              <button type="button" className="active">
                Terminal
              </button>
            </div>
            <button type="button" className="kp-kbd-hint" onClick={() => setPaletteOpen(true)}>
              <Search size={13} /> <kbd>⌘K</kbd>
            </button>
            <button
              type="button"
              className="kp-icon-btn"
              onClick={handleClearCurrentChat}
              disabled={!activeThread || activeThread.turns.length === 0}
              aria-label="Delete this chat"
              title="Delete this chat"
              style={{ opacity: !activeThread || activeThread.turns.length === 0 ? 0.38 : 1 }}
            >
              <Trash2 size={15} />
            </button>
            <button type="button" className="kp-icon-btn" onClick={toggleTheme} aria-label="Toggle theme" title="Switch Dark / Paper">
              {effectiveTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              type="button"
              className={`kp-icon-btn ${inspectorOpen ? 'active' : ''}`}
              onClick={() => setInspectorOpen((v) => !v)}
              title="Canvas, pinned answers and watchlist"
              aria-label="Canvas, pinned answers and watchlist"
              aria-expanded={inspectorOpen}
            >
              {inspectorOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
            </button>
          </div>
        </header>

        <section
          ref={streamRef}
          className="kp-stream"
          aria-label="Chat Workspace"
          onScroll={(e) => {
            const el = e.currentTarget;
            const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
            userScrolledUpRef.current = distFromBottom > 120;
            setShowScrollBottom(distFromBottom > 300);
          }}
        >
          <div className="kp-lane">
            {reachedAlerts.length > 0 && (
              <div className="kp-alert-strip" role="status">
                <Bell size={14} className="tone-up" />
                <div>
                  <strong>{reachedAlerts.length === 1 ? 'Price alert reached' : `${reachedAlerts.length} price alerts reached`}</strong>
                  {reachedAlerts.slice(0, 3).map((r) => (
                    <div key={r.id} className="tabular">{r.text}</div>
                  ))}
                </div>
                <button type="button" className="kp-foot-btn" onClick={() => sendQuery('/alert')}>
                  See alerts
                </button>
                <button type="button" className="kp-icon-mini" onClick={markAlertsSeen} aria-label="Dismiss" title="Dismiss">
                  <X size={14} />
                </button>
              </div>
            )}
            {bootError && <div className="kp-note tone-down">Failed to load local datasets: {bootError}</div>}

            {!activeThread || activeThread.turns.length === 0 ? (
              <InChatOnboarding
                greetingTitle={greeting.title}
                runtime={runtimeMode}
                recommendedPreset={gpuProbe ? defaultPresetFor(gpuProbe) : DEFAULT_MODEL_PRESET}
                watch={
                  watchlist.length > 0 && (
                    <div>
                      <div className="kp-block-title">Your watchlist{panel && ` at the ${sayDate(panel.asOf)} close`}</div>
                      <div className="kp-watch-strip">
                        <WatchRows symbols={watchlist.slice(0, 10)} panel={sharedRunCtx && panel} universe={universe} feeds={feeds} onOpen={openTickerWheel} />
                      </div>
                      {watchlist.length > 10 && (
                        <button type="button" className="kp-foot-btn" onClick={() => openInspector('watch')}>
                          All {watchlist.length}
                        </button>
                      )}
                    </div>
                  )
                }
                cachedMap={cachedModelMap}
                nifty={nifty}
                bankNifty={bankNifty}
                starters={starters}
                bareMinimumChosen={bareMinimumChosen}
                onSelectDefaultPreset={handleSelectPreset}
                onDownloadOrLoadModel={(preset) => handleLoadModel(preset)}
                onContinueWithoutAi={() => sendQuery('@@bare-minimum')}
                onOpenModels={() => setSettingsTab('ai')}
                onOpenProfile={() => setSettingsTab('profile')}
                onRunQuery={(q) => sendQuery(q)}
              />
            ) : (
              <>
                {activeThread.turns.length > visibleTurnLimit && (
                  <div style={{ display: 'flex', justifyContent: 'center', padding: '4px 0 6px' }}>
                    <button
                      type="button"
                      className="kp-try-chip"
                      style={{ fontSize: 12, padding: '6px 14px' }}
                      onClick={() => setVisibleTurnLimit((n) => n + 20)}
                    >
                      Show earlier messages ({activeThread.turns.length - visibleTurnLimit} hidden for fast memory)
                    </button>
                  </div>
                )}
                {activeThread.cut && activeThread.turns.length <= visibleTurnLimit && <div className="kp-note">Older messages in this chat are not kept.</div>}
                {turnsView}
                {unanswered && (
                  <div className="kp-note">
                    No answer was saved for this question.{' '}
                    <button type="button" className="kp-foot-btn" onClick={() => sendQuery(unanswered)}>
                      Ask again
                    </button>
                  </div>
                )}
              </>
            )}

            {(llmStatus.state === 'downloading' || llmStatus.state === 'compiling') && (
              <ChatModelDownloadLine status={llmStatus} startedAt={downloadStartRef.current} />
            )}

            {runningHere && activePlanProgress && <ChatPlanProgressLine plan={activePlanProgress} />}

            {chatFlow.busy && !(runningHere && (activeInference || activePlanProgress)) && (
              <div className="kp-thinking-dots">
                <span className="kp-dot blue" />
                <span>{runningHere ? 'Working on your question…' : 'Answering a question in another chat…'}</span>
              </div>
            )}

            {chatFlow.queue.length > 0 && (
              <div className="kp-thinking-dots">
                <span>
                  {sharedRunCtx ? 'Next: ' : 'Runs when the market data has loaded: '}
                  {chatFlow.queue.map((q) => shortTitle(q.text, 40)).join(' · ')}
                </span>
              </div>
            )}

            <div ref={streamEndRef} />
          </div>
        </section>

        {showScrollBottom && (
          <div style={{ position: 'relative', height: 0, zIndex: 18 }}>
            <button
              type="button"
              className="kp-try-chip"
              onClick={() => {
                userScrolledUpRef.current = false;
                scrollStreamToBottom(true, true);
              }}
              style={{
                position: 'absolute',
                right: 22,
                bottom: 10,
                padding: '6px 12px',
                borderRadius: 999,
                boxShadow: 'var(--kp-shadow-md)',
                background: 'var(--kp-surface-solid)',
                fontWeight: 600,
              }}
              title="Jump to latest reply"
            >
              <ChevronDown size={13} /> Latest
            </button>
          </div>
        )}

        {/* Sticky PageStack + Capsule Pills */}
        {stripItems.length > 0 && (
          <div className="kp-pills-dock" aria-label="Navigation and contextual actions">
            <div className="kp-pills-scroll">
              {stripItems.map((item, idx) => {
                if (item.kind === 'back') {
                  return (
                    <button key={`back-${idx}`} type="button" className="kp-pill nav" title="Go to the answer before this one" onClick={() => showPage(pages.previous)}>
                      <ArrowLeft size={12} /> {item.title}
                    </button>
                  );
                }
                if (item.kind === 'forward') {
                  return (
                    <button key={`fwd-${idx}`} type="button" className="kp-pill nav" title="Go to the answer after this one" onClick={() => showPage(pages.next)}>
                      {item.title} <ArrowRight size={12} />
                    </button>
                  );
                }
                if (item.kind === 'latest') {
                  return (
                    <button key={`latest-${idx}`} type="button" className="kp-pill nav" title="Go to the latest answer" onClick={() => showPage(pages.latest)}>
                      Latest
                    </button>
                  );
                }
                if (item.kind === 'history') {
                  return (
                    <button key={`hist-${idx}`} type="button" className="kp-pill" onClick={() => setHistoryModalOpen(true)}>
                      <History size={12} /> {item.at ? `${item.at}/${item.count}` : `${item.count} pages`}
                    </button>
                  );
                }
                return (
                  <button key={`pill-${idx}`} type="button" className="kp-pill" onClick={() => sendQuery(item.text)}>
                    {pillLabel(item.text)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Floating Liquid Glass Composer */}
        <footer className="kp-composer-zone">
          <div className={`kp-ambient-glow ${chatFlow.busy ? 'busy' : input.length > 0 ? 'typing' : ''}`} />

          {voiceSnap.state !== 'Off' && (
            <div className="kp-voice-bar">
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="kp-dot up" /> Voice Desk · {voiceSnap.state}
                </div>
                <div style={{ fontSize: 12, color: 'var(--kp-text-2)', marginTop: 2 }}>
                  {voiceSnap.caption || voiceSnap.partial || 'Speak a query like "Compare Reliance vs HDFC Bank" or "BSE filings"'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="kp-icon-btn" onClick={() => voiceController.toggleMute()} title="Mute/unmute">
                  {voiceSnap.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                </button>
                <button type="button" className="kp-icon-btn" onClick={() => voiceController.togglePause()} title="Pause/resume">
                  {voiceSnap.state === 'Paused' ? <Play size={15} /> : <Pause size={15} />}
                </button>
                <button type="button" className="kp-icon-btn" onClick={() => voiceController.endLive()} title="End voice">
                  <X size={15} />
                </button>
              </div>
            </div>
          )}

          <div className="kp-composer-wrap">
            {autocomplete.length > 0 && (
              <div className="kp-autocomplete-pop" role="listbox" aria-label="Command and ticker autocomplete">
                {autocomplete.map((ac, idx) => {
                  const isSel = idx === safeAcIndex;
                  return (
                    <button
                      key={ac.key}
                      ref={isSel ? acActiveRef : undefined}
                      type="button"
                      role="option"
                      aria-selected={isSel}
                      className={`kp-ac-item ${isSel ? 'active' : ''}`}
                      onMouseEnter={() => setAcIndex(idx)}
                      onClick={() => chooseSuggestion(ac)}
                    >
                      <div style={{ minWidth: 0 }}>
                        <strong className="mono tone-blue">{ac.title}</strong>{' '}
                        <span style={{ color: 'var(--kp-text-2)' }}>{ac.sub}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        {isSel && (
                          <span className="kp-ac-kbd">
                            {ac.kind === 'mention' || !ac.runCommand ? 'Tab / ↵ Fill' : 'Tab Edit · ↵ Run'}
                          </span>
                        )}
                        <span className="kp-badge">{ac.badge}</span>
                      </div>
                    </button>
                  );
                })}
                <div className="kp-ac-foot">
                  <span>↑↓ Navigate · Tab autocomplete · ↵ run selected</span>
                  <span>Esc dismiss</span>
                </div>
              </div>
            )}

            {plusSheetOpen && <div className="kp-menu-backdrop" onClick={() => setPlusSheetOpen(false)} />}
            {plusSheetOpen && (
              <div className="kp-autocomplete-pop" style={{ padding: 10 }}>
                <div className="kp-desk-grid">
                  <button type="button" className="kp-desk-chip" onClick={() => { setPlusSheetOpen(false); sendQuery('/ipo'); }}>
                    <Briefcase size={14} className="tone-blue" /> IPO Valuation &amp; Demand Desk
                  </button>
                  <button type="button" className="kp-desk-chip" onClick={() => { setPlusSheetOpen(false); setAlgoLabTab('live'); }}>
                    <Radar size={14} className="tone-up" /> {ALGO_COUNT} Live Anomaly Detectors
                  </button>
                  <button type="button" className="kp-desk-chip" onClick={() => { setPlusSheetOpen(false); setSettingsTab('ace'); }}>
                    <Brain size={14} className="tone-violet" /> ACE Playbook &amp; Tool Rewiring
                  </button>
                  <button type="button" className="kp-desk-chip" onClick={() => { setPlusSheetOpen(false); setSetupHubTab('setup'); }}>
                    <Database size={14} className="tone-up" /> 1-Tap Market Data (0 MB AI)
                  </button>
                  <button type="button" className="kp-desk-chip" onClick={() => { setPlusSheetOpen(false); setSetupHubTab('artifacts'); }}>
                    <Cpu size={14} className="tone-blue" /> On-Browser AI Models (11)
                  </button>
                  <button type="button" className="kp-desk-chip" onClick={() => { setPlusSheetOpen(false); setStrategyHubTab('screens'); }}>
                    <BookOpen size={14} className="tone-violet" /> 500 Strategy Screens &amp; 25 Playbooks
                  </button>
                  <button
                    type="button"
                    className="kp-desk-chip"
                    aria-pressed={webAuto}
                    title="When on, questions that need news or a fact the local data does not hold are searched on the web. Only the cleaned search words are sent."
                    onClick={() => { setPlusSheetOpen(false); sendQuery(webAuto ? '/web off' : '/web on'); }}
                  >
                    <Globe size={14} className={webAuto ? 'tone-up' : 'tone-blue'} /> Auto Web Search: {webAuto ? 'On' : 'Off'}
                  </button>
                </div>
              </div>
            )}

            <div className="kp-composer-box">
              <button
                type="button"
                className={`kp-icon-mini ${plusSheetOpen ? 'tone-blue' : ''}`}
                style={{ width: 36, height: 36 }}
                onClick={() => setPlusSheetOpen((v) => !v)}
                aria-label="Open tools menu"
                title="Tools, screens & visual gallery"
              >
                <Plus size={18} />
              </button>

              <textarea
                ref={textareaRef}
                rows={1}
                className="kp-composer-input"
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(132, e.target.scrollHeight)}px`;
                }}
                onKeyDown={(e) => {
                  if (autocomplete.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      acMovedRef.current = true;
                      setAcIndex((i) => (i + 1) % autocomplete.length);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      acMovedRef.current = true;
                      setAcIndex((i) => (i - 1 + autocomplete.length) % autocomplete.length);
                      return;
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setAcDismissed(true);
                      return;
                    }
                    if (e.key === 'Tab') {
                      e.preventDefault();
                      const sel = autocomplete[safeAcIndex];
                      if (sel) {
                        setInput(sel.insert);
                        setAcDismissed(false);
                      }
                      return;
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      // A complete command runs as typed, unless another one was picked with the arrow keys.
                      const typed = /^\/(\S+)$/.exec(input.trim())?.[1];
                      if (typed && catalog && !acMovedRef.current && isCommand(typed, catalog)) sendDraft(input);
                      else chooseSuggestion(autocomplete[safeAcIndex]);
                      return;
                    }
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (input.trim()) sendDraft(input);
                  }
                }}
                placeholder={window.innerWidth < 520 ? 'Ask, / or @ stock…' : 'Ask anything, / commands, or @ stocks…'}
              />

              <button
                type="button"
                className="kp-icon-mini"
                style={{ width: 36, height: 36 }}
                onClick={() => {
                  if (voiceSnap.state === 'Off') {
                    track('voice_desk_action', { action: 'start' });
                    voiceController.startLive((t) => sendRef.current(t));
                  } else {
                    track('voice_desk_action', { action: 'stop' });
                    voiceController.endLive();
                  }
                }}
                title="Live Indian-English Voice Desk"
                aria-label="Toggle live voice"
              >
                {voiceSnap.state === 'Off' ? <Mic size={17} /> : <MicOff size={17} className="tone-down" />}
              </button>

              {chatFlow.busy ? (
                <button type="button" className="kp-send-btn stop" onClick={handleStop} aria-label="Stop generation">
                  <Square size={15} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="button"
                  className="kp-send-btn"
                  disabled={!input.trim()}
                  onClick={() => sendDraft(input)}
                  aria-label="Send message"
                >
                  <Send size={16} />
                </button>
              )}
            </div>

            <div className="kp-composer-meta">
              <span>Zero-backend · Local browser storage · Educational desk only</span>
              <span className="mono">{panel?.asOf ? `NSE & BSE · ${panel.asOf}` : 'Loading…'}</span>
            </div>
          </div>
        </footer>
      </main>

      {inspectorOpen && (
        <Suspense fallback={null}>
          <InspectorPane
            tab={inspectorTab}
            onTab={setInspectorTab}
            latestCard={latestCard}
            pinned={pinned}
            watchlist={watchlist}
            panel={panel}
            universe={universe}
            feeds={feeds}
            theme={effectiveTheme}
            resolveTicker={resolveTicker}
            onRun={(cmd) => {
              if (!canvasHasRoom()) setInspectorOpen(false);
              sendQuery(cmd);
            }}
            onTickerClick={openTickerWheel}
            onUnpin={(id) => removeWithUndo(pinned, setPinned, (p) => p.id === id, 'Unpinned')}
            onToggleWatch={handleToggleWatch}
            onClose={() => setInspectorOpen(false)}
          />
        </Suspense>
      )}

      {modals}
    </div>
  );
};

export default App;
