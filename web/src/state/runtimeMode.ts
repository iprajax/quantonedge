/**
 * Formal 6-State Runtime & Day-0 Onboarding State Machine.
 * Single source of truth across:
 *   - In-Chat Day-0 Welcome & Bare-Minimum Setup flow
 *   - In-Chat No-Model Freeform Fallback response
 *   - Bottom-Left Sidebar Runtime Mode Card
 *   - Topbar Mode & Persona Pill
 *   - Settings -> AI Runtime & Models tab
 *
 * Clearly separates the two operational modes at every stage:
 *   1. INSTANT DESK MODE (0 MB download — every NSE & BSE stock, every anomaly detector,
 *      500 strategy screens, 25 learn playbooks, every command & chart works immediately)
 *   2. FULL LOCAL AI MODE (On-browser Qwen3.5 0.8B default / Gemma 4 / 11 models — unlocks
 *      freeform finance Q&A, dynamic AI algorithm picking, and memory-aware learning, on the device)
 */
import {
  DEFAULT_MODEL_PRESET,
  MODEL_PRESETS,
  type LlmStatus,
  type ModelPreset,
  type ModelPresetId,
  type WebGpuProbe,
} from '../ai/litertEngine';
import type { PersonalizationProfile } from '../types';
import { ALGO_COUNT } from '../core/algoCount';
import { stockCountText } from '../core/stockCount';

export type RuntimeModeId =
  | 'INSTANT_DESK_NO_MODEL'
  | 'MODEL_CACHED_STANDBY'
  | 'MODEL_DOWNLOADING'
  | 'MODEL_COMPILING'
  | 'FULL_LOCAL_AI_READY'
  | 'MODEL_ERROR_FALLBACK';

export type RuntimeModeFamily = 'instant_desk' | 'loading_ai' | 'full_local_ai';
export type RuntimeTone = 'emerald' | 'blue' | 'cyan' | 'lime' | 'amber';

export interface OnboardingChecklistStep {
  id: 'market_data' | 'instant_desk' | 'local_ai' | 'profile_memory';
  title: string;
  status: 'done' | 'active' | 'pending' | 'warning';
  detail: string;
  actionLabel?: string;
  actionToken?: string;
}

export interface RuntimePrimaryAction {
  kind: 'download_default' | 'load_cached' | 'retry_or_lite' | 'open_models' | 'none';
  label: string;
  sublabel: string;
  presetId: ModelPresetId;
}

export interface RuntimeModeSnapshot {
  mode: RuntimeModeId;
  modeFamily: RuntimeModeFamily;
  tone: RuntimeTone;
  isAiActive: boolean;
  isBusyLoading: boolean;
  shortBadge: string;
  sidebarTitle: string;
  sidebarSub: string;
  topbarLabel: string;
  headline: string;
  summary: string;
  whatIsDone: string[];
  whatIsMissing: string[];
  whatCanBeDone: string[];
  primaryAction: RuntimePrimaryAction;
  checklist: OnboardingChecklistStep[];
  defaultPreset: ModelPreset;
  activePreset: ModelPreset;
  cachedCount: number;
  downloadPct?: number;
  errorMessage?: string;
}

export interface RuntimeModeInput {
  llmStatus: LlmStatus;
  defaultPresetId: ModelPresetId;
  cachedMap?: Partial<Record<ModelPresetId, boolean>>;
  gpuProbe?: WebGpuProbe | null;
  panelAsOf?: string;
  universeCount?: number;
  profile?: PersonalizationProfile;
  memoriesCount?: number;
  bareMinimumChosen?: boolean;
  /** From the catalogue, once it has loaded. */
  commandCount?: number;
  visualCount?: number;
}

const workingWithoutModel = (commands: string, visuals: string): string[] => [
  `${stockCountText()} NSE & BSE stocks — latest closes, 3-year charts & 360° Ticker Wheel`,
  `${ALGO_COUNT} anomaly detectors (/anomalies scans the market, /anomalies BSE runs all on one stock) & IPO desk (/ipo)`,
  '500 Indian strategy screens & 25 investing playbooks (/screens, /learn)',
  `${commands}, ${visuals}, stock compares, DCF, FII/DII OI & tax math`,
];

const NEEDS_LOCAL_AI: string[] = [
  'Open-ended plain-English finance Q&A and concept tutoring',
  'Dynamic AI selection of anomaly algorithms for custom thesis questions',
  'Memory-aware conversational guidance tailored to your goals & risk profile',
];

export function resolveRuntimeMode(input: RuntimeModeInput): RuntimeModeSnapshot {
  const defaultId: ModelPresetId = input.defaultPresetId || DEFAULT_MODEL_PRESET;
  const defaultPreset = MODEL_PRESETS[defaultId] || MODEL_PRESETS[DEFAULT_MODEL_PRESET];
  const commands = input.commandCount ? `${input.commandCount.toLocaleString('en-IN')} commands` : 'All commands';
  const visuals = input.visualCount ? `${input.visualCount.toLocaleString('en-IN')} charts and tables` : 'every chart and table';
  const working = workingWithoutModel(commands, visuals);
  const cachedMap = input.cachedMap || {};
  const cachedIds = (Object.keys(cachedMap) as ModelPresetId[]).filter((k) => Boolean(cachedMap[k]));
  const cachedCount = cachedIds.length;
  const isDefaultCached = Boolean(cachedMap[defaultId]);
  const stockCountLabel = stockCountText(input.universeCount);
  const profilePersonalized = Boolean(
    input.profile &&
      (input.profile.onboarded || input.profile.name.trim() || (input.memoriesCount || 0) > 0),
  );

  const st = input.llmStatus;

  // 1. Resolve exact mutually exclusive state
  let mode: RuntimeModeId;
  let activePreset: ModelPreset = defaultPreset;
  let downloadPct: number | undefined;
  let errorMessage: string | undefined;

  if (st.state === 'ready') {
    mode = 'FULL_LOCAL_AI_READY';
    activePreset = MODEL_PRESETS[st.preset] || defaultPreset;
  } else if (st.state === 'downloading') {
    mode = 'MODEL_DOWNLOADING';
    activePreset = MODEL_PRESETS[st.preset] || defaultPreset;
    downloadPct = st.pct;
  } else if (st.state === 'compiling' || st.state === 'probing') {
    mode = 'MODEL_COMPILING';
    activePreset = (st.preset && MODEL_PRESETS[st.preset]) || defaultPreset;
  } else if (st.state === 'error') {
    mode = 'MODEL_ERROR_FALLBACK';
    errorMessage = st.message;
  } else if (isDefaultCached || cachedCount > 0 || (st.state === 'idle' && st.cached)) {
    mode = 'MODEL_CACHED_STANDBY';
    activePreset = isDefaultCached ? defaultPreset : MODEL_PRESETS[cachedIds[0]] || defaultPreset;
  } else {
    mode = 'INSTANT_DESK_NO_MODEL';
  }

  // 2. Build live 4-step onboarding checklist reflecting exact real state
  const aiStep: OnboardingChecklistStep =
    mode === 'FULL_LOCAL_AI_READY'
      ? {
          id: 'local_ai',
          title: `Local Browser AI (${activePreset.shortName})`,
          status: 'done',
          detail: `Running locally on ${st.state === 'ready' ? st.device.toUpperCase() : activePreset.deviceLabel}`,
          actionLabel: 'Switch model',
          actionToken: '@@open-models',
        }
      : mode === 'MODEL_DOWNLOADING'
        ? {
            id: 'local_ai',
            title: `Downloading ${activePreset.shortName} (${downloadPct ?? 0}%)`,
            status: 'active',
            detail: 'Caching weights locally in browser storage — Instant Desk remains usable right now',
          }
        : mode === 'MODEL_COMPILING'
          ? {
              id: 'local_ai',
              title: `Warming Up ${activePreset.shortName}`,
              status: 'active',
              detail: 'Compiling local WebGPU / WASM runtime inside your browser…',
            }
          : mode === 'MODEL_CACHED_STANDBY'
            ? {
                id: 'local_ai',
                title: `Local AI Cached (${activePreset.shortName})`,
                status: 'pending',
                detail: 'Already downloaded offline (0 MB network needed) — tap Load to enable AI chat in ~2s',
                actionLabel: `Load ${activePreset.shortName}`,
                actionToken: `@@download:${activePreset.id}`,
              }
            : mode === 'MODEL_ERROR_FALLBACK'
              ? {
                  id: 'local_ai',
                  title: 'Local AI Fallback (Optional)',
                  status: 'warning',
                  detail: errorMessage || 'Model could not start — try SmolLM2 135M (140 MB) or keep using Instant Desk',
                  actionLabel: 'Try 140 MB Lite',
                  actionToken: '@@download:smollm2-135m',
                }
              : {
                  id: 'local_ai',
                  title: `Optional Local AI (${defaultPreset.shortName} Default)`,
                  status: 'pending',
                  detail: `Not downloaded yet (${defaultPreset.sizeMB} MB). Optional — skip anytime to stay in Instant Desk Mode`,
                  actionLabel: `Download ${defaultPreset.shortName}`,
                  actionToken: `@@download:${defaultPreset.id}`,
                };

  const checklist: OnboardingChecklistStep[] = [
    {
      id: 'market_data',
      title: input.panelAsOf ? `NSE & BSE Data Ready (${stockCountLabel} Stocks)` : `Loading NSE & BSE Data (${stockCountLabel} Stocks)`,
      status: input.panelAsOf ? 'done' : 'active',
      detail: input.panelAsOf ? `3-year daily history & exchange feeds synced through ${input.panelAsOf}` : '3-year daily history & exchange feeds are on their way',
      actionLabel: 'Check Sync',
      actionToken: '/sync',
    },
    {
      id: 'instant_desk',
      title: 'Bare-Minimum Setup (0 MB Download)',
      status: 'done',
      detail: `${ALGO_COUNT} anomaly detectors, IPO valuation desk, 500 screens, 25 playbooks & ${visuals} active now`,
    },
    aiStep,
    {
      id: 'profile_memory',
      title: profilePersonalized ? 'Learning Profile & Memory Saved' : 'Personalize Learning & Risk Profile (Optional)',
      status: profilePersonalized ? 'done' : 'pending',
      detail: profilePersonalized
        ? `${input.profile?.name ? `${input.profile.name} · ` : ''}${input.profile?.riskStyle || 'balanced'} · ${input.memoriesCount || 0} saved note(s) on device`
        : 'Tell us your goals or risk style in chat or Settings (kept in this browser)',
      actionLabel: profilePersonalized ? 'Edit Profile' : 'Personalize',
      actionToken: '@@open-profile',
    },
  ];

  // 3. Emit exact state-specific labels, truths & next actions
  switch (mode) {
    case 'INSTANT_DESK_NO_MODEL':
      return {
        mode,
        modeFamily: 'instant_desk',
        tone: 'emerald',
        isAiActive: false,
        isBusyLoading: false,
        shortBadge: 'Instant Desk · No AI Model',
        sidebarTitle: 'Instant Desk Mode',
        sidebarSub: `No AI downloaded · ${ALGO_COUNT} algos & ${commands} active`,
        topbarLabel: 'Instant Desk',
        headline: input.bareMinimumChosen
          ? 'Bare-Minimum Mode Active (0 MB Downloaded)'
          : 'Ready to Explore — No Model Download Required',
        summary: `All ${stockCountLabel} NSE & BSE stocks, ${ALGO_COUNT} anomaly detectors, IPO valuation desk, 500 strategy screens & ${visuals} work right now with zero download. Download ${defaultPreset.shortName} (${defaultPreset.sizeMB} MB) only if you also want open-ended local AI chat.`,
        whatIsDone: working,
        whatIsMissing: NEEDS_LOCAL_AI,
        whatCanBeDone: [
          `Download default ${defaultPreset.shortName} (${defaultPreset.sizeMB} MB · WebGPU/WASM) for full private AI chat`,
          'Or download ultra-light SmolLM2 135M (140 MB) for mobile data / low-RAM devices',
          'Or stay in Instant Desk Mode (0 MB) — ask stock prices, comparisons, anomalies, or /learn topics now',
        ],
        primaryAction: {
          kind: 'download_default',
          label: `Download ${defaultPreset.shortName} (${defaultPreset.sizeMB} MB)`,
          sublabel: 'Default recommended model · cached locally once',
          presetId: defaultPreset.id,
        },
        checklist,
        defaultPreset,
        activePreset,
        cachedCount,
      };

    case 'MODEL_CACHED_STANDBY':
      return {
        mode,
        modeFamily: 'instant_desk',
        tone: 'blue',
        isAiActive: false,
        isBusyLoading: false,
        shortBadge: `Instant Desk · ${activePreset.shortName} Cached`,
        sidebarTitle: 'Instant Desk (AI Cached)',
        sidebarSub: `${activePreset.shortName} saved offline · Tap to load (~2s)`,
        topbarLabel: `${activePreset.shortName} Cached`,
        headline: `${activePreset.shortName} Is Cached Offline — Ready in 1 Tap`,
        summary: `Instant Desk tools are live now, and ${activePreset.shortName} is already cached in your browser (0 MB network needed). Tap Load to activate full local AI chat.`,
        whatIsDone: [
          ...working.slice(0, 3),
          `${activePreset.shortName} weights cached locally in browser (${cachedCount} model${cachedCount === 1 ? '' : 's'} saved)`,
        ],
        whatIsMissing: [
          `${activePreset.shortName} is not loaded into browser memory yet (~2s warm-up needed for open-ended chat)`,
        ],
        whatCanBeDone: [
          `Load ${activePreset.shortName} from local browser cache (0 MB download)`,
          'Switch default model from 11 local options in Settings',
          'Or keep running instant tools, screens & anomalies without using GPU/RAM',
        ],
        primaryAction: {
          kind: 'load_cached',
          label: `Load ${activePreset.shortName} (Cached · 0 MB)`,
          sublabel: 'Instant offline warm-up from browser cache',
          presetId: activePreset.id,
        },
        checklist,
        defaultPreset,
        activePreset,
        cachedCount,
      };

    case 'MODEL_DOWNLOADING':
      return {
        mode,
        modeFamily: 'loading_ai',
        tone: 'cyan',
        isAiActive: false,
        isBusyLoading: true,
        shortBadge: `Downloading ${activePreset.shortName} · ${downloadPct ?? 0}%`,
        sidebarTitle: `Downloading ${activePreset.shortName}`,
        sidebarSub: `${downloadPct ?? 0}% cached · Instant Desk stays live`,
        topbarLabel: `Downloading · ${downloadPct ?? 0}%`,
        headline: `Downloading ${activePreset.shortName} Locally (${downloadPct ?? 0}%)`,
        summary: `Caching ${activePreset.shortName} into your browser storage once. You can already run stock prices, anomalies, comparisons & strategy screens while it finishes.`,
        whatIsDone: [
          ...working.slice(0, 3),
          `Downloading ${activePreset.shortName} (${downloadPct ?? 0}% complete)`,
        ],
        whatIsMissing: ['Freeform AI prose unlocks automatically as soon as download & warm-up finish'],
        whatCanBeDone: [
          `Keep running NSE/BSE commands, ${ALGO_COUNT} anomaly scans & 500 screens while downloading`,
          'Any freeform question will answer automatically once ready',
        ],
        primaryAction: {
          kind: 'none',
          label: `Downloading ${activePreset.shortName} (${downloadPct ?? 0}%)…`,
          sublabel: 'Cached locally so future visits load in ~2 seconds',
          presetId: activePreset.id,
        },
        checklist,
        defaultPreset,
        activePreset,
        cachedCount,
        downloadPct,
      };

    case 'MODEL_COMPILING':
      return {
        mode,
        modeFamily: 'loading_ai',
        tone: 'cyan',
        isAiActive: false,
        isBusyLoading: true,
        shortBadge: `Warming Up ${activePreset.shortName}…`,
        sidebarTitle: `Warming Up ${activePreset.shortName}`,
        sidebarSub: `Preparing local ${activePreset.deviceLabel} runtime…`,
        topbarLabel: 'Warming Up AI…',
        headline: `Warming Up ${activePreset.shortName} on Your Device`,
        summary: 'Weights are cached locally; initializing browser GPU / WASM shaders (usually takes a few seconds).',
        whatIsDone: [
          ...working.slice(0, 3),
          `${activePreset.shortName} weights verified in local browser cache`,
        ],
        whatIsMissing: ['Finishing local runtime warm-up before first AI token'],
        whatCanBeDone: ['Continue using Instant Desk commands while warm-up completes'],
        primaryAction: {
          kind: 'none',
          label: `Warming up ${activePreset.shortName}…`,
          sublabel: 'Almost ready for private on-device AI chat',
          presetId: activePreset.id,
        },
        checklist,
        defaultPreset,
        activePreset,
        cachedCount,
      };

    case 'FULL_LOCAL_AI_READY': {
      const dev = st.state === 'ready' ? st.device.toUpperCase() : activePreset.deviceLabel;
      return {
        mode,
        modeFamily: 'full_local_ai',
        tone: 'lime',
        isAiActive: true,
        isBusyLoading: false,
        shortBadge: `Full Local AI · ${activePreset.shortName} (${dev})`,
        sidebarTitle: 'Full Local AI Mode',
        sidebarSub: `${activePreset.shortName} · running on ${dev}`,
        topbarLabel: `${activePreset.shortName} Live`,
        headline: `Full Local Finance AI Active (${activePreset.shortName})`,
        summary: `Both Instant Desk (${stockCountLabel} NSE/BSE stocks, ${ALGO_COUNT} algos, IPO desk, 500 screens, ${visuals}) and local ${activePreset.shortName} (${dev}) run inside your browser. Questions the model answers stay on this device.`,
        whatIsDone: [
          ...working,
          `On-browser ${activePreset.shortName} (${dev}) live for open-ended finance Q&A, learning & AI-chosen anomaly scans`,
          'NumberGuard grounding active — blocks unverified ₹ figures automatically',
        ],
        whatIsMissing: [],
        whatCanBeDone: [
          'Ask any plain-English investing, learning, or anomaly question right in chat',
          'Switch between 11 local models or unload AI anytime in Settings to save RAM',
        ],
        primaryAction: {
          kind: 'open_models',
          label: `Manage Models (${activePreset.shortName} Live)`,
          sublabel: `Running 100% locally on ${dev}`,
          presetId: activePreset.id,
        },
        checklist,
        defaultPreset,
        activePreset,
        cachedCount: Math.max(1, cachedCount),
      };
    }

    case 'MODEL_ERROR_FALLBACK':
      return {
        mode,
        modeFamily: 'instant_desk',
        tone: 'amber',
        isAiActive: false,
        isBusyLoading: false,
        shortBadge: 'Instant Desk · AI Fallback',
        sidebarTitle: 'Instant Desk (AI Fallback)',
        sidebarSub: `Local AI paused · ${ALGO_COUNT} algos & ${commands} active`,
        topbarLabel: 'Instant Desk',
        headline: 'Instant Desk Active — Local AI Model Paused',
        summary:
          errorMessage ||
          `Your browser could not start that AI model (WebGPU memory or network interrupted), so you are safely running in Instant Desk Mode where ${commands.replace('All', 'all')}, ${ALGO_COUNT} anomaly algos & 500 screens work without an LLM.`,
        whatIsDone: working,
        whatIsMissing: NEEDS_LOCAL_AI,
        whatCanBeDone: [
          `Retry ${defaultPreset.shortName} (${defaultPreset.sizeMB} MB)`,
          'Switch to ultra-light SmolLM2 135M (140 MB · CPU/WASM) that runs on almost any phone or laptop',
          'Keep using Instant Desk Mode (0 MB) with zero limitations on market data, charts & anomaly scans',
        ],
        primaryAction: {
          kind: 'retry_or_lite',
          label: 'Try Ultra-Light SmolLM2 (140 MB)',
          sublabel: 'Universal CPU/WASM fallback · works without WebGPU',
          presetId: 'smollm2-135m',
        },
        checklist,
        defaultPreset,
        activePreset,
        cachedCount,
        errorMessage,
      };
  }
}
