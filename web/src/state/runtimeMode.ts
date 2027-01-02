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
 *   1. Instant Desk: no download. Every command, stock, chart and detector works.
 *   2. Full local AI: one of 11 models runs in the browser and answers open questions in words.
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
import { PLAYBOOK_ENTRIES } from '../core/playbook';
import { stockCountText } from '../core/stockCount';
import { niceDate } from '../core/stockHistory';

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
  screenCount?: number;
}

const workingWithoutModel = (commands: string, visuals: string, screens?: number): string[] => [
  `${stockCountText()} NSE and BSE stocks, with closing prices of the last three years`,
  `${commands}: ${visuals}, with IPOs, funds, futures and options, and tax sums`,
  `${ALGO_COUNT} anomaly detectors: /anomalies scans the market, /anomalies BSE checks one stock`,
  `${screens ?? 'Public'} stock screens and ${PLAYBOOK_ENTRIES.length} strategies explained: /screens and /learn`,
];

const NEEDS_LOCAL_AI: string[] = [
  'Written answers to open questions, such as what a term means',
  'Choosing the anomaly detectors that fit a question in your own words',
  'Answers that take your saved notes and profile into account',
];

export function resolveRuntimeMode(input: RuntimeModeInput): RuntimeModeSnapshot {
  const defaultId: ModelPresetId = input.defaultPresetId || DEFAULT_MODEL_PRESET;
  const defaultPreset = MODEL_PRESETS[defaultId] || MODEL_PRESETS[DEFAULT_MODEL_PRESET];
  const commands = input.commandCount ? `${input.commandCount.toLocaleString('en-IN')} commands` : 'All commands';
  const visuals = input.visualCount ? `${input.visualCount.toLocaleString('en-IN')} charts and tables` : 'every chart and table';
  const working = workingWithoutModel(commands, visuals, input.screenCount);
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
          title: `AI model: ${activePreset.shortName}`,
          status: 'done',
          detail: `Running in this browser on ${st.state === 'ready' ? st.device.toUpperCase() : activePreset.deviceLabel}`,
          actionLabel: 'Switch model',
          actionToken: '@@open-models',
        }
      : mode === 'MODEL_DOWNLOADING'
        ? {
            id: 'local_ai',
            title: `Downloading ${activePreset.shortName} (${downloadPct ?? 0}%)`,
            status: 'active',
            detail: 'It is saved in this browser. Everything else works meanwhile',
          }
        : mode === 'MODEL_COMPILING'
          ? {
              id: 'local_ai',
              title: `Starting ${activePreset.shortName}`,
              status: 'active',
              detail: 'This usually takes a few seconds',
            }
          : mode === 'MODEL_CACHED_STANDBY'
            ? {
                id: 'local_ai',
                title: `AI model saved: ${activePreset.shortName}`,
                status: 'pending',
                detail: 'Already downloaded. Start it to get written answers',
                actionLabel: `Start ${activePreset.shortName}`,
                actionToken: `@@download:${activePreset.id}`,
              }
            : mode === 'MODEL_ERROR_FALLBACK'
              ? {
                  id: 'local_ai',
                  title: 'AI model did not start (optional)',
                  status: 'warning',
                  detail: errorMessage || 'Try the smallest one, SmolLM2 135M (140 MB), or go on without AI',
                  actionLabel: 'Try the smallest',
                  actionToken: '@@download:smollm2-135m',
                }
              : {
                  id: 'local_ai',
                  title: `AI model (optional): ${defaultPreset.shortName}`,
                  status: 'pending',
                  detail: `Not downloaded, ${defaultPreset.sizeMB} MB. The cards do not need it`,
                  actionLabel: `Download ${defaultPreset.shortName}`,
                  actionToken: `@@download:${defaultPreset.id}`,
                };

  const checklist: OnboardingChecklistStep[] = [
    {
      id: 'market_data',
      title: input.panelAsOf ? `Prices of ${stockCountLabel} stocks` : `Loading the prices of ${stockCountLabel} stocks`,
      status: input.panelAsOf ? 'done' : 'active',
      detail: input.panelAsOf ? `Three years of NSE and BSE closes, up to ${niceDate(input.panelAsOf)}` : 'Three years of NSE and BSE closes',
      actionLabel: 'Look for newer',
      actionToken: '/sync',
    },
    {
      id: 'instant_desk',
      title: 'Commands and charts',
      status: 'done',
      detail: `${commands}, ${visuals}. Nothing to download`,
    },
    aiStep,
    {
      id: 'profile_memory',
      title: profilePersonalized ? 'Your profile and notes' : 'Your profile (optional)',
      status: profilePersonalized ? 'done' : 'pending',
      detail: profilePersonalized
        ? `${input.profile?.name ? `${input.profile.name} · ` : ''}${input.profile?.riskStyle || 'balanced'} · ${input.memoriesCount || 0} note${input.memoriesCount === 1 ? '' : 's'} saved in this browser`
        : 'Your goals and how much risk suits you. Kept in this browser',
      actionLabel: profilePersonalized ? 'Edit' : 'Fill in',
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
        shortBadge: 'No AI model',
        sidebarTitle: 'Working without AI',
        sidebarSub: `${commands} ready, no download needed`,
        topbarLabel: 'Instant Desk',
        headline: input.bareMinimumChosen
          ? 'Going on without an AI model'
          : 'Ready, with nothing to download',
        summary: `Every command works on ${stockCountLabel} NSE and BSE stocks without AI. Download ${defaultPreset.shortName} (${defaultPreset.sizeMB} MB) only if you also want written answers to open questions.`,
        whatIsDone: working,
        whatIsMissing: NEEDS_LOCAL_AI,
        whatCanBeDone: [
          `Download ${defaultPreset.shortName} (${defaultPreset.sizeMB} MB) for written answers`,
          'Or the smallest model, SmolLM2 135M (140 MB), on mobile data or an older device',
          'Or go on without AI: ask for a price, a comparison, or what is unusual today',
        ],
        primaryAction: {
          kind: 'download_default',
          label: `Download ${defaultPreset.shortName} (${defaultPreset.sizeMB} MB)`,
          sublabel: 'Downloaded once and kept in this browser',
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
        shortBadge: `${activePreset.shortName} saved, not running`,
        sidebarTitle: 'AI model saved, not running',
        sidebarSub: `Tap to start ${activePreset.shortName}`,
        topbarLabel: `${activePreset.shortName} saved`,
        headline: `${activePreset.shortName} is saved in this browser`,
        summary: `Every command works now. Start ${activePreset.shortName} if you also want written answers; nothing more is downloaded.`,
        whatIsDone: [
          ...working.slice(0, 3),
          `${cachedCount} AI model${cachedCount === 1 ? '' : 's'} saved in this browser`,
        ],
        whatIsMissing: [
          `${activePreset.shortName} is not running yet, so open questions get no written answer`,
        ],
        whatCanBeDone: [
          `Start ${activePreset.shortName}, which is already saved here`,
          'Choose another of the 11 models in Settings',
          'Or go on without AI',
        ],
        primaryAction: {
          kind: 'load_cached',
          label: `Start ${activePreset.shortName}`,
          sublabel: 'Already saved in this browser',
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
        sidebarSub: `${downloadPct ?? 0}% done. Every command works meanwhile`,
        topbarLabel: `Downloading · ${downloadPct ?? 0}%`,
        headline: `Downloading ${activePreset.shortName}, ${downloadPct ?? 0}% done`,
        summary: `It is downloaded once and kept in this browser. Every command works while it finishes.`,
        whatIsDone: [
          ...working.slice(0, 3),
          `${activePreset.shortName} is ${downloadPct ?? 0}% downloaded`,
        ],
        whatIsMissing: ['Written answers start by themselves when the download is done'],
        whatCanBeDone: [
          'Keep using the commands',
          'An open question asked now is answered when the model is ready',
        ],
        primaryAction: {
          kind: 'none',
          label: `Downloading ${activePreset.shortName} (${downloadPct ?? 0}%)…`,
          sublabel: 'Kept in this browser for your next visit',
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
        shortBadge: `Starting ${activePreset.shortName}…`,
        sidebarTitle: `Starting ${activePreset.shortName}`,
        sidebarSub: 'This usually takes a few seconds',
        topbarLabel: 'Starting AI…',
        headline: `Starting ${activePreset.shortName} on your device`,
        summary: 'The model is saved here and is being started. This usually takes a few seconds.',
        whatIsDone: [
          ...working.slice(0, 3),
          `${activePreset.shortName} is saved in this browser`,
        ],
        whatIsMissing: ['Written answers, as soon as the model has started'],
        whatCanBeDone: ['Keep using the commands meanwhile'],
        primaryAction: {
          kind: 'none',
          label: `Starting ${activePreset.shortName}…`,
          sublabel: 'Almost ready',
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
        shortBadge: `${activePreset.shortName} running (${dev})`,
        sidebarTitle: 'AI model running',
        sidebarSub: `${activePreset.shortName}, in this browser on ${dev}`,
        topbarLabel: `${activePreset.shortName} running`,
        headline: `${activePreset.shortName} is running in this browser`,
        summary: `Every command works, and ${activePreset.shortName} answers open questions in words. Questions the model answers stay on this device.`,
        whatIsDone: [
          ...working,
          `${activePreset.shortName} answers open questions in words`,
          'Rupee figures that are not in the data are taken out of its answers',
        ],
        whatIsMissing: [],
        whatCanBeDone: [
          'Ask any question in your own words',
          'Change the model, or stop it to free memory, in Settings',
        ],
        primaryAction: {
          kind: 'open_models',
          label: 'Change or stop the model',
          sublabel: `${activePreset.shortName}, running on ${dev}`,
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
        shortBadge: 'AI model did not start',
        sidebarTitle: 'AI model did not start',
        sidebarSub: `${commands} ready without it`,
        topbarLabel: 'Instant Desk',
        headline: 'The AI model did not start',
        summary:
          errorMessage ||
          'This browser could not start it: too little graphics memory, or the download was cut off. Every command still works without it.',
        whatIsDone: working,
        whatIsMissing: NEEDS_LOCAL_AI,
        whatCanBeDone: [
          `Try ${defaultPreset.shortName} again (${defaultPreset.sizeMB} MB)`,
          'Use the smallest model, SmolLM2 135M (140 MB), which runs on almost any phone or computer',
          'Go on without AI',
        ],
        primaryAction: {
          kind: 'retry_or_lite',
          label: 'Try SmolLM2 (140 MB)',
          sublabel: 'The smallest model. It needs no graphics chip',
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
