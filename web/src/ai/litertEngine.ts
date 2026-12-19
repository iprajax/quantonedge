import type { Conversation, Engine } from '@litert-lm/core';
import { guardNumbers } from '../core/numberGuard';
import { track } from '../core/telemetry';
import { clearOpfsModels, hasCachedModelFile, streamFetchModelToStorage } from './opfsCache';
import { buildAiCacheKey, compactDeskContext, lookupAiCache, storeAiCache } from './responseCache';

export type ModelPresetId =
  | 'qwen35-0.8b'
  | 'gemma4-e2b'
  | 'gemma4-e4b'
  | 'qwen3-1.7b'
  | 'lfm25-thinking-1.2b'
  | 'qwen3-0.6b'
  | 'granite4-350m'
  | 'gemma3-270m'
  | 'lfm25-230m'
  | 'smollm2-360m'
  | 'smollm2-135m';

export type ModelRuntimeKind = 'litert' | 'transformers';
export type ModelQualityTier = 'Strong' | 'Okay' | 'Weak';

export interface ModelPreset {
  id: ModelPresetId;
  name: string;
  shortName: string;
  runtime: ModelRuntimeKind;
  deviceLabel: 'WebGPU' | 'WebGPU / WASM' | 'CPU / WASM';
  requiresWebGpu: boolean;
  sizeMB: number;
  sizeLabel: string;
  quant: string;
  quality: ModelQualityTier;
  qualityBars: 1 | 2 | 3 | 4;
  roleLabel: string;
  tags: string[];
  repoId: string;
  hfUrl: string;
  /** Direct `.litertlm` URL for LiteRT-LM models */
  url?: string;
  /** ONNX quantization dtype for Transformers.js v4 */
  dtype?: 'q4f16' | 'q4' | 'q8' | 'fp16';
  /**
   * The precision that was loaded and run on CPU / WASM in Chrome (18 Dec 2026). Only models with this run without
   * WebGPU: the 4-bit files of the others use an operation the CPU runtime does not have (GatherBlockQuantized).
   */
  wasmDtype?: 'q4' | 'q8';
  /** True for thinking models that emit <think>...</think> blocks */
  reasoning?: boolean;
  cacheKey: string;
  recommendedFor: string;
}

/**
 * Curated 11-model On-Edge Browser Catalog (Qwen3.5 0.8B default!):
 * - Default: Qwen3.5 0.8B (680 MB · WebGPU / WASM · Strong · Reasoning)
 * - Google LiteRT-LM WebGPU flagships (Gemma 4 E2B & E4B Pro)
 * - Hugging Face Transformers.js v4 ONNX WebGPU + universal CPU/WASM fallback models
 *   (Qwen3 1.7B / 0.6B, Liquid LFM2.5 Thinking 1.2B / 230M, IBM Granite 4.0 350M, Gemma 3 270M, SmolLM2 360M / 135M)
 */
/** The runtime files fetched from the CDN must be the same release as the bundled library: a mismatch fails at model start. A test holds this to the installed version. */
export const LITERT_LM_VERSION = '0.20.1';

export const MODEL_PRESETS: Record<ModelPresetId, ModelPreset> = {
  'qwen35-0.8b': {
    id: 'qwen35-0.8b',
    name: 'Qwen3.5 0.8B',
    shortName: 'Qwen3.5 0.8B',
    runtime: 'transformers',
    deviceLabel: 'WebGPU',
    requiresWebGpu: true,
    sizeMB: 680,
    sizeLabel: '680 MB · WebGPU',
    quant: 'q4f16 / q4 · ONNX',
    quality: 'Strong',
    qualityBars: 4,
    roleLabel: 'Decision reasoning',
    tags: ['Text', 'Reasoning', 'Tool routing'],
    repoId: 'onnx-community/Qwen3.5-0.8B-ONNX',
    hfUrl: 'https://huggingface.co/onnx-community/Qwen3.5-0.8B-ONNX',
    dtype: 'q4f16',
    reasoning: true,
    cacheKey: 'onnx-community/Qwen3.5-0.8B-ONNX',
    recommendedFor: 'Recommended default · highest intelligence-per-MB compact model on WebGPU',
  },
  'gemma4-e2b': {
    id: 'gemma4-e2b',
    name: 'Gemma 4 E2B',
    shortName: 'Gemma 4 E2B',
    runtime: 'litert',
    deviceLabel: 'WebGPU',
    requiresWebGpu: true,
    sizeMB: 1640,
    sizeLabel: '1.6 GB · WebGPU',
    quant: 'INT4 · LiteRT-LM',
    quality: 'Strong',
    qualityBars: 4,
    roleLabel: 'Tool routing',
    tags: ['Text', 'Tool routing'],
    repoId: 'litert-community/gemma-4-E2B-it-litert-lm',
    hfUrl: 'https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm',
    url: 'https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it-web.litertlm',
    cacheKey: 'gemma-4-E2B-it-web.litertlm',
    recommendedFor: 'Google LiteRT-LM flagship · balanced intelligence & speed on WebGPU laptops and phones',
  },
  'gemma4-e4b': {
    id: 'gemma4-e4b',
    name: 'Gemma 4 E4B Pro',
    shortName: 'Gemma 4 E4B',
    runtime: 'litert',
    deviceLabel: 'WebGPU',
    requiresWebGpu: true,
    sizeMB: 2950,
    sizeLabel: '2.9 GB · WebGPU',
    quant: 'INT4 · LiteRT-LM',
    quality: 'Strong',
    qualityBars: 4,
    roleLabel: 'Deep synthesis',
    tags: ['Text', 'Reasoning', 'Tool routing'],
    repoId: 'litert-community/gemma-4-E4B-it-litert-lm',
    hfUrl: 'https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm',
    url: 'https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it-web.litertlm',
    cacheKey: 'gemma-4-E4B-it-web.litertlm',
    recommendedFor: 'Desktop & Apple Silicon (16 GB+ RAM) for deepest multi-factor synthesis',
  },
  'qwen3-1.7b': {
    id: 'qwen3-1.7b',
    name: 'Qwen3 1.7B',
    shortName: 'Qwen3 1.7B',
    runtime: 'transformers',
    deviceLabel: 'WebGPU',
    requiresWebGpu: true,
    sizeMB: 1120,
    sizeLabel: '1.1 GB · WebGPU',
    quant: 'q4f16 / q4 · ONNX',
    quality: 'Strong',
    qualityBars: 4,
    roleLabel: 'Tool routing',
    tags: ['Text', 'Reasoning', 'Tool routing'],
    repoId: 'onnx-community/Qwen3-1.7B-ONNX',
    hfUrl: 'https://huggingface.co/onnx-community/Qwen3-1.7B-ONNX',
    dtype: 'q4f16',
    reasoning: true,
    cacheKey: 'onnx-community/Qwen3-1.7B-ONNX',
    recommendedFor: 'Strongest sub-2B Hugging Face reasoning & structured financial comparisons',
  },
  'lfm25-thinking-1.2b': {
    id: 'lfm25-thinking-1.2b',
    name: 'LFM2.5 Thinking 1.2B',
    shortName: 'LFM2.5 1.2B',
    runtime: 'transformers',
    deviceLabel: 'WebGPU',
    requiresWebGpu: true,
    sizeMB: 854,
    sizeLabel: '854 MB · WebGPU',
    quant: 'q4 · ONNX',
    quality: 'Okay',
    qualityBars: 3,
    roleLabel: 'Task planning',
    tags: ['Text', 'Reasoning'],
    repoId: 'LiquidAI/LFM2.5-1.2B-Thinking-ONNX',
    hfUrl: 'https://huggingface.co/LiquidAI/LFM2.5-1.2B-Thinking-ONNX',
    dtype: 'q4',
    reasoning: true,
    cacheKey: 'LiquidAI/LFM2.5-1.2B-Thinking-ONNX',
    recommendedFor: 'Liquid AI hybrid conv+attention reasoning model — fast step-by-step analysis under 900 MB',
  },
  'qwen3-0.6b': {
    id: 'qwen3-0.6b',
    name: 'Qwen3 0.6B',
    shortName: 'Qwen3 0.6B',
    runtime: 'transformers',
    deviceLabel: 'WebGPU',
    requiresWebGpu: true,
    sizeMB: 579,
    sizeLabel: '579 MB · WebGPU',
    quant: 'q4f16 / q4 · ONNX',
    quality: 'Okay',
    qualityBars: 3,
    roleLabel: 'Task planning',
    tags: ['Text', 'Reasoning'],
    repoId: 'onnx-community/Qwen3-0.6B-ONNX',
    hfUrl: 'https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX',
    dtype: 'q4f16',
    reasoning: true,
    cacheKey: 'onnx-community/Qwen3-0.6B-ONNX',
    recommendedFor: 'Compact 579 MB reasoning model — quick download with chain-of-thought support',
  },
  'granite4-350m': {
    id: 'granite4-350m',
    name: 'IBM Granite 4.0 350M',
    shortName: 'Granite 4 350M',
    runtime: 'transformers',
    deviceLabel: 'WebGPU',
    requiresWebGpu: true,
    sizeMB: 290,
    sizeLabel: '290 MB · WebGPU',
    quant: 'q4 · ONNX',
    quality: 'Okay',
    qualityBars: 3,
    roleLabel: 'Tool routing',
    tags: ['Text', 'Tool routing'],
    repoId: 'onnx-community/granite-4.0-350m-ONNX',
    hfUrl: 'https://huggingface.co/onnx-community/granite-4.0-350m-ONNX',
    dtype: 'q4',
    cacheKey: 'onnx-community/granite-4.0-350m-ONNX',
    recommendedFor: 'Enterprise tiny model built for structured summarization & tool routing',
  },
  'gemma3-270m': {
    id: 'gemma3-270m',
    name: 'Gemma 3 270M',
    shortName: 'Gemma 3 270M',
    runtime: 'transformers',
    deviceLabel: 'WebGPU',
    requiresWebGpu: true,
    sizeMB: 240,
    sizeLabel: '240 MB · WebGPU',
    quant: 'q4 · ONNX',
    quality: 'Okay',
    qualityBars: 3,
    roleLabel: 'Fast local chat',
    tags: ['Text', 'Fast'],
    repoId: 'onnx-community/gemma-3-270m-it-ONNX',
    hfUrl: 'https://huggingface.co/onnx-community/gemma-3-270m-it-ONNX',
    dtype: 'q4',
    cacheKey: 'onnx-community/gemma-3-270m-it-ONNX',
    recommendedFor: 'Ultra-compact Google Gemma 3 instruction model on WebGPU',
  },
  'lfm25-230m': {
    id: 'lfm25-230m',
    name: 'Liquid LFM2.5 230M',
    shortName: 'LFM2.5 230M',
    runtime: 'transformers',
    deviceLabel: 'WebGPU',
    requiresWebGpu: true,
    sizeMB: 217,
    sizeLabel: '217 MB · WebGPU',
    quant: 'q4 · ONNX',
    quality: 'Weak',
    qualityBars: 2,
    roleLabel: 'Task planning',
    tags: ['Text'],
    repoId: 'LiquidAI/LFM2.5-230M-ONNX',
    hfUrl: 'https://huggingface.co/LiquidAI/LFM2.5-230M-ONNX',
    dtype: 'q4',
    cacheKey: 'LiquidAI/LFM2.5-230M-ONNX',
    recommendedFor: 'Tiny 217 MB Liquid AI hybrid model — blazing fast token throughput on constrained devices',
  },
  'smollm2-360m': {
    id: 'smollm2-360m',
    name: 'SmolLM2 360M',
    shortName: 'SmolLM2 360M',
    runtime: 'transformers',
    deviceLabel: 'WebGPU / WASM',
    requiresWebGpu: false,
    sizeMB: 367,
    sizeLabel: '367 MB · WebGPU / WASM',
    quant: 'q4 · ONNX',
    quality: 'Weak',
    qualityBars: 2,
    roleLabel: 'Task planning',
    tags: ['Text'],
    repoId: 'onnx-community/SmolLM2-360M-Instruct-ONNX',
    hfUrl: 'https://huggingface.co/onnx-community/SmolLM2-360M-Instruct-ONNX',
    dtype: 'q4',
    wasmDtype: 'q8',
    cacheKey: 'onnx-community/SmolLM2-360M-Instruct-ONNX',
    recommendedFor: 'Fast compact chat model — WebGPU accelerated with automatic CPU/WASM fallback on any browser',
  },
  'smollm2-135m': {
    id: 'smollm2-135m',
    name: 'SmolLM2 135M',
    shortName: 'SmolLM2 135M',
    runtime: 'transformers',
    deviceLabel: 'WebGPU / WASM',
    requiresWebGpu: false,
    sizeMB: 140,
    sizeLabel: '140 MB · WebGPU / WASM',
    quant: 'q4 · ONNX',
    quality: 'Weak',
    qualityBars: 1,
    roleLabel: 'Task planning',
    tags: ['Text'],
    repoId: 'onnx-community/SmolLM2-135M-Instruct-ONNX',
    hfUrl: 'https://huggingface.co/onnx-community/SmolLM2-135M-Instruct-ONNX',
    dtype: 'q4',
    wasmDtype: 'q4',
    cacheKey: 'onnx-community/SmolLM2-135M-Instruct-ONNX',
    recommendedFor: 'Smallest 140 MB instant download — WebGPU accelerated with universal CPU/WASM fallback for any phone or browser',
  },
};

export const DEFAULT_MODEL_PRESET: ModelPresetId = 'qwen35-0.8b';
export const MODEL_PRESET_LIST: ModelPreset[] = Object.values(MODEL_PRESETS);

export type InferenceMode = 'chat' | 'fast_json';

/**
 * Hardware-aware precision dispatcher across all 9 ONNX models:
 * Selects `q4f16` ONLY when WebGPU hardware exposes `shader-f16`; safely downgrades
 * to `q4` on WASM or GPUs lacking native FP16 shaders (prevents slow emulation/crashes).
 */
export function resolveEffectiveDtype(
  preset: ModelPreset,
  device: 'webgpu' | 'wasm',
  probe: Pick<WebGpuProbe, 'shaderF16'>,
): 'q4f16' | 'q4' | 'q8' | 'fp16' {
  if (device === 'wasm') return preset.wasmDtype || 'q4';
  const base = preset.dtype || 'q4';
  if (base === 'q4f16' && (device !== 'webgpu' || !probe.shaderF16)) {
    return 'q4';
  }
  return base;
}

/**
 * Computes optimal decoding parameters per runtime & intent:
 * - `fast_json` (652-algo selector & tool routing): greedy decoding (`doSample: false`),
 *   `enableThinking: false` (3x-4x faster on Qwen3.5 / Qwen3 / LFM2.5!), compact 96-token cap.
 * - `chat`: natural finance reasoning with bounded token budget by device tier.
 */
export function isFollowUpPrompt(prompt: string): boolean {
  const t = prompt.trim().toLowerCase();
  if (!t) return false;
  if (t.split(/\s+/).length <= 5) return true;
  return /\b(?:it|its|that|this|them|their|both|same|above|previous|earlier|more|also|why\s+so|what\s+about|how\s+about|follow\s*up|continue|elaborate|expand)\b/i.test(
    t,
  );
}

export function buildInferenceOptions(
  preset: ModelPreset,
  device: 'webgpu' | 'wasm',
  mode: InferenceMode = 'chat',
): { maxTokens: number; doSample: boolean; enableThinking: boolean; temperature: number } {
  if (mode === 'fast_json') {
    return {
      maxTokens: 96,
      doSample: false,
      enableThinking: false,
      temperature: 0,
    };
  }
  const maxTokens = device === 'wasm' ? 240 : preset.reasoning ? 768 : 340;
  return {
    maxTokens,
    doSample: true,
    enableThinking: Boolean(preset.reasoning),
    temperature: 0.42,
  };
}

export interface WebGpuProbe {
  supported: boolean;
  tier: 'desktop-webgpu' | 'mobile-webgpu' | 'unsupported';
  adapterName: string;
  shaderF16: boolean;
  maxBufferMB: number;
  memoryGB: number | null;
  reason?: string;
}

export interface InferenceProgress {
  stage: 'prefill' | 'thinking' | 'writing';
  tokens: number;
  maxTokens: number;
  tokPerSec: number;
  elapsedMs: number;
  etaSec: number | null;
  pct: number;
  promptTokensEst: number;
  device: string;
}

export type LlmStatus =
  | { state: 'idle'; cached: boolean }
  | { state: 'probing'; preset?: ModelPresetId }
  | {
      state: 'downloading';
      preset: ModelPresetId;
      pct: number;
      loadedMB: number;
      totalMB: number;
      fromCache: boolean;
      speedMBps?: number;
      etaSec?: number;
    }
  | { state: 'compiling'; preset: ModelPresetId; note: string }
  | { state: 'ready'; preset: ModelPresetId; cached: boolean; device: 'webgpu' | 'wasm' }
  | { state: 'error'; preset?: ModelPresetId; message: string };

const LITERT_CACHE_NAME = 'quantonedge-litert-models-v1';
const TFJS_CACHE_NAME = 'transformers-cache';
const LS_DEFAULT_MODEL = 'kp_web_v1_default_model';
const LS_AUTO_REUSE = 'kp_web_v1_auto_reuse_model';
const LS_DOWNLOADED_SET = 'kp_web_v1_downloaded_models';

const TFJS_ESM_URLS = [
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4/+esm',
  'https://esm.sh/@huggingface/transformers@4',
];

function readLs<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLs(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore storage limits
  }
}

export function getSavedDefaultPreset(): ModelPresetId {
  const saved = readLs<string>(LS_DEFAULT_MODEL, DEFAULT_MODEL_PRESET);
  return saved in MODEL_PRESETS ? (saved as ModelPresetId) : DEFAULT_MODEL_PRESET;
}

/** False until the person (or first-run detection) has chosen a default model in this browser. */
export function hasSavedDefaultPreset(): boolean {
  return readLs<string | null>(LS_DEFAULT_MODEL, null) !== null;
}

/** The desktop default: the stronger model where it can run. Phones, CPU-only browsers and low-memory desktops keep the compact one. */
export const DESKTOP_MODEL_PRESET: ModelPresetId = 'gemma4-e2b';
/** Without WebGPU only the models verified on CPU can run; this is the better of them. */
export const CPU_MODEL_PRESET: ModelPresetId = 'smollm2-360m';
export function defaultPresetFor(probe: Pick<WebGpuProbe, 'tier' | 'memoryGB'>): ModelPresetId {
  if (probe.tier === 'unsupported') return CPU_MODEL_PRESET;
  return probe.tier === 'desktop-webgpu' && (probe.memoryGB == null || probe.memoryGB >= 8) ? DESKTOP_MODEL_PRESET : DEFAULT_MODEL_PRESET;
}

export function setSavedDefaultPreset(id: ModelPresetId): void {
  writeLs(LS_DEFAULT_MODEL, id);
}

export function getAutoReuseDefault(): boolean {
  return readLs<boolean>(LS_AUTO_REUSE, true);
}

export function setAutoReuseDefault(on: boolean): void {
  writeLs(LS_AUTO_REUSE, on);
}

export function markDownloadedLocal(id: ModelPresetId): void {
  const set = new Set<string>(readLs<string[]>(LS_DOWNLOADED_SET, []));
  set.add(id);
  writeLs(LS_DOWNLOADED_SET, Array.from(set));
}

export function unmarkDownloadedLocal(id: ModelPresetId): void {
  const set = new Set<string>(readLs<string[]>(LS_DOWNLOADED_SET, []));
  set.delete(id);
  writeLs(LS_DOWNLOADED_SET, Array.from(set));
}

function clearDownloadedLocal(): void {
  writeLs(LS_DOWNLOADED_SET, []);
}

/** Probes navigator.gpu without throwing in non-WebGPU browsers (Safari iOS <26, Firefox older, JSDOM). */
export async function probeWebGpu(): Promise<WebGpuProbe> {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<any> }; deviceMemory?: number }) : null;
  const memoryGB = typeof nav?.deviceMemory === 'number' ? nav.deviceMemory : null;
  if (!nav || !nav.gpu) {
    return {
      supported: false,
      tier: 'unsupported',
      adapterName: 'CPU / WASM Only',
      shaderF16: false,
      maxBufferMB: 0,
      memoryGB,
      reason: 'WebGPU is unavailable in this browser — SmolLM2 360M and SmolLM2 135M run on CPU / WASM; the other models need WebGPU.',
    };
  }
  try {
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) {
      return {
        supported: false,
        tier: 'unsupported',
        adapterName: 'CPU / WASM Only',
        shaderF16: false,
        maxBufferMB: 0,
        memoryGB,
        reason: 'No WebGPU hardware adapter granted — SmolLM2 360M and SmolLM2 135M run on CPU / WASM; the other models need WebGPU.',
      };
    }
    const info = adapter.info || (typeof adapter.requestAdapterInfo === 'function' ? await adapter.requestAdapterInfo().catch(() => ({})) : {});
    const name = [info?.vendor, info?.architecture, info?.description].filter(Boolean).join(' · ') || 'Hardware WebGPU Adapter';
    const shaderF16 = Boolean(adapter.features?.has?.('shader-f16'));
    const maxBufferMB = Math.round(((adapter.limits?.maxBufferSize || 0) / (1024 * 1024)) * 10) / 10;
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 900;
    return {
      supported: true,
      tier: isMobile ? 'mobile-webgpu' : 'desktop-webgpu',
      adapterName: name,
      shaderF16,
      maxBufferMB,
      memoryGB,
    };
  } catch (e) {
    return {
      supported: false,
      tier: 'unsupported',
      adapterName: 'CPU / WASM Only',
      shaderF16: false,
      maxBufferMB: 0,
      memoryGB,
      reason: e instanceof Error ? e.message : 'WebGPU probe failed — SmolLM2 360M and SmolLM2 135M remain available on CPU / WASM.',
    };
  }
}

export async function isModelCached(presetId: ModelPresetId = DEFAULT_MODEL_PRESET): Promise<boolean> {
  const map = await getCachedModelMap();
  return Boolean(map[presetId]);
}

export async function getCachedModelMap(): Promise<Partial<Record<ModelPresetId, boolean>>> {
  const out: Partial<Record<ModelPresetId, boolean>> = {};
  const recorded = new Set<string>(readLs<string[]>(LS_DOWNLOADED_SET, []));
  for (const p of MODEL_PRESET_LIST) {
    if (recorded.has(p.id)) out[p.id] = true;
  }
  for (const p of MODEL_PRESET_LIST) {
    if (p.runtime === 'litert') {
      if (await hasCachedModelFile(p.cacheKey, p.url)) out[p.id] = true;
    }
  }
  if (typeof caches === 'undefined') return out;
  try {
    // A model cache left by an earlier cache name can never be read again; free the disk space it holds.
    for (const name of await caches.keys()) {
      if (name !== LITERT_CACHE_NAME && name.endsWith('-litert-models-v1')) await caches.delete(name);
    }
    const litertCache = await caches.open(LITERT_CACHE_NAME);
    for (const p of MODEL_PRESET_LIST) {
      if (p.runtime === 'litert' && p.url) {
        const hit = await litertCache.match(p.url);
        if (hit) out[p.id] = true;
      }
    }
    const tfCache = await caches.open(TFJS_CACHE_NAME);
    const keys = await tfCache.keys();
    for (const p of MODEL_PRESET_LIST) {
      if (p.runtime === 'transformers') {
        const hasWeights = keys.some((req) => req.url.includes(p.repoId) && req.url.includes('.onnx'));
        if (hasWeights) out[p.id] = true;
      }
    }
  } catch {
    // ignore storage API restrictions
  }
  return out;
}

/** Deletes a SINGLE model from browser cache without touching other downloaded models. */
export async function deleteCachedModel(presetId: ModelPresetId): Promise<void> {
  unmarkDownloadedLocal(presetId);
  const preset = MODEL_PRESETS[presetId];
  if (!preset || typeof caches === 'undefined') return;
  try {
    if (preset.runtime === 'litert' && preset.url) {
      const c = await caches.open(LITERT_CACHE_NAME);
      await c.delete(preset.url);
    } else if (preset.runtime === 'transformers') {
      const c = await caches.open(TFJS_CACHE_NAME);
      const keys = await c.keys();
      await Promise.allSettled(
        keys.filter((req) => req.url.includes(preset.repoId)).map((req) => c.delete(req)),
      );
    }
  } catch {
    // ignore storage restrictions
  }
}

export async function clearCachedModels(): Promise<void> {
  clearDownloadedLocal();
  await clearOpfsModels();
  if (typeof caches === 'undefined') return;
  try {
    await Promise.allSettled([caches.delete(LITERT_CACHE_NAME), caches.delete(TFJS_CACHE_NAME)]);
  } catch {
    // ignore storage restrictions
  }
}

/** Strips/formats <think>...</think> reasoning tags cleanly for Qwen3 / Qwen3.5 / LFM2.5 Thinking models. */
export function cleanReasoningOutput(raw: string): string {
  const trimmed = raw.trim();
  if (!/<think>/i.test(trimmed)) return trimmed.replace(/<\/think>/gi, '').trim();
  if (/<\/think>/i.test(trimmed)) {
    const closed = trimmed.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\/?think>/gi, '').trim();
    if (closed) return closed;
  }
  const inside = trimmed.replace(/<\/?think>/gi, '').trim();
  return inside ? `*Thinking…* ${inside}` : 'Thinking…';
}

/**
 * Dual-Runtime Multi-Model On-Edge Browser LLM Controller:
 * - Default model: Qwen3.5 0.8B (680 MB · WebGPU / WASM · Strong · Reasoning)
 * - Runtime 1: Transformers.js v4 ONNX (WebGPU with automatic CPU/WASM fallback) for 9 Hugging Face models
 * - Runtime 2: LiteRT-LM WebGPU (`@litert-lm/core`, self-hosted `./wasm/`) for Gemma 4 E2B / E4B `.litertlm`
 * - Multi-model caching: download & cache multiple models, switch active instantaneously, set any model as default, or delete individually.
 * - Enforces NumberGuard grounding against verified NSE & BSE desk facts after every reply.
 */
export class LiteRtWebEngine {
  private engine: Engine | null = null;
  private conversation: Conversation | null = null;
  private activeSystemPrompt = '';

  private tfMod: any = null;
  private tfGenerator: any = null;
  private tfWorker: Worker | null = null;
  private tfWorkerReady = false;
  private tfActiveStopper: any = null;
  private tfHistory: { role: 'system' | 'user' | 'assistant'; content: string }[] = [];
  private tfDevice: 'webgpu' | 'wasm' = 'webgpu';

  private activePreset: ModelPresetId = getSavedDefaultPreset();
  private stopRequested = false;
  private status: LlmStatus = { state: 'idle', cached: false };
  private listeners = new Set<(s: LlmStatus) => void>();
  private idleUnloadTimer: number | null = null;
  private reqCounter = 0;

  onStatus(fn: (s: LlmStatus) => void): () => void {
    this.listeners.add(fn);
    fn(this.status);
    return () => this.listeners.delete(fn);
  }

  private emit(s: LlmStatus): void {
    this.status = s;
    for (const fn of this.listeners) fn(s);
  }

  get currentStatus(): LlmStatus {
    return this.status;
  }

  get currentPreset(): ModelPresetId {
    return this.activePreset;
  }

  get ready(): boolean {
    return this.status.state === 'ready' && (this.engine !== null || this.tfGenerator !== null || this.tfWorkerReady);
  }

  private bumpIdleUnloadTimer(): void {
    if (typeof window === 'undefined') return;
    if (this.idleUnloadTimer != null) window.clearTimeout(this.idleUnloadTimer);
    // Auto-release WebGPU/WASM VRAM after 15 min idle (weights stay cached on disk for ~2s instant reload)
    this.idleUnloadTimer = window.setTimeout(() => {
      if (this.ready) {
        track('model_unloaded', { preset: this.activePreset, reason: 'idle_vram_guard' });
        void this.unload();
      }
    }, 15 * 60 * 1000);
  }

  private ensureOnnxWorker(): Worker | null {
    if (typeof Worker === 'undefined' || typeof window === 'undefined') return null;
    if (this.tfWorker) return this.tfWorker;
    try {
      this.tfWorker = new Worker(new URL('./onnxWorker.ts', import.meta.url), { type: 'module' });
      return this.tfWorker;
    } catch {
      return null;
    }
  }

  private nextReqId(): string {
    this.reqCounter += 1;
    return `req_${Date.now().toString(36)}_${this.reqCounter}`;
  }

  private runWorkerTask<T>(
    worker: Worker,
    payload: Record<string, any>,
    handlers: {
      onMessage: (data: any, resolve: (v: T) => void, reject: (err: Error) => void) => void;
    },
  ): Promise<T> {
    const reqId = this.nextReqId();
    return new Promise<T>((resolve, reject) => {
      const cleanup = () => {
        worker.removeEventListener('message', onMsg);
        worker.removeEventListener('error', onErr);
      };
      const safeResolve = (v: T) => {
        cleanup();
        resolve(v);
      };
      const safeReject = (err: Error) => {
        cleanup();
        reject(err);
      };
      const onMsg = (ev: MessageEvent<any>) => {
        const d = ev.data;
        if (!d || d.reqId !== reqId) return;
        if (d.type === 'error') {
          safeReject(new Error(d.message || 'Worker inference error'));
          return;
        }
        handlers.onMessage(d, safeResolve, safeReject);
      };
      const onErr = (ev: ErrorEvent) => {
        safeReject(new Error(ev.message || 'Inference worker crashed'));
      };
      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', onErr);
      worker.postMessage({ ...payload, reqId });
    });
  }

  async refreshCacheState(preset: ModelPresetId = this.activePreset): Promise<void> {
    if (this.status.state === 'idle') {
      const cached = await isModelCached(preset);
      this.emit({ state: 'idle', cached });
    }
  }

  private async importTransformers(): Promise<any> {
    if (this.tfMod) return this.tfMod;
    let lastErr: unknown = null;
    for (const url of TFJS_ESM_URLS) {
      try {
        const mod = await import(/* @vite-ignore */ url);
        if (mod?.pipeline) {
          if (mod.env) {
            mod.env.allowLocalModels = false;
            mod.env.useBrowserCache = true;
            const wasmEnv = mod.env.backends?.onnx?.wasm;
            if (wasmEnv) {
              wasmEnv.simd = true;
              if (typeof self !== 'undefined' && (self as any).crossOriginIsolated) {
                wasmEnv.numThreads = Math.max(1, Math.min(4, navigator.hardwareConcurrency || 2));
              }
            }
          }
          this.tfMod = mod;
          return mod;
        }
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('Could not load @huggingface/transformers v4 runtime from CDN.');
  }

  /**
   * Downloads and caches a model into browser storage (OPFS or Cache API) WITHOUT displacing the active model.
   * Enables true multi-model offline caching so users can store several models and switch instantaneously.
   */
  async downloadToCache(presetId: ModelPresetId): Promise<boolean> {
    const preset = MODEL_PRESETS[presetId];
    if (!preset) return false;
    const prevStatus = this.status;
    try {
      if (preset.runtime === 'litert' && preset.url) {
        await this.fetchWithCacheAndProgress(preset.id, preset.url);
        markDownloadedLocal(preset.id);
      } else {
        const probe = await probeWebGpu();
        const device: 'webgpu' | 'wasm' =
          preset.deviceLabel === 'CPU / WASM' ? 'wasm' : probe.supported ? 'webgpu' : 'wasm';
        const dtype = resolveEffectiveDtype(preset, device, probe);
        const worker = this.ensureOnnxWorker();
        if (worker) {
          await this.runWorkerTask<void>(
            worker,
            {
              type: 'precache',
              presetId: preset.id,
              repoId: preset.repoId,
              device,
              dtype,
              wasmDtype: preset.wasmDtype,
              sizeMB: preset.sizeMB,
              reasoning: Boolean(preset.reasoning),
              adapterName: probe.adapterName,
            },
            {
              onMessage: (d, resolve) => {
                if (d.type === 'download_progress') {
                  this.emit({
                    state: 'downloading',
                    preset: preset.id,
                    pct: d.pct,
                    loadedMB: d.loadedMB,
                    totalMB: d.totalMB,
                    fromCache: false,
                    speedMBps: d.speedMBps,
                    etaSec: d.etaSec,
                  });
                } else if (d.type === 'precached') {
                  resolve();
                }
              },
            },
          );
        } else {
          const tf = await this.importTransformers();
          const fileTotals = new Map<string, { loaded: number; total: number }>();
          const tempPipe = await tf.pipeline('text-generation', preset.repoId, {
            device,
            dtype,
            progress_callback: (ev: any) => {
              if (!ev || (ev.status !== 'progress' && ev.status !== 'downloading')) return;
              fileTotals.set(String(ev.file || 'weights'), { loaded: Number(ev.loaded || 0), total: Number(ev.total || 0) });
              let sumLoaded = 0;
              let sumTotal = 0;
              for (const v of fileTotals.values()) {
                sumLoaded += v.loaded;
                sumTotal += v.total;
              }
              const pct = sumTotal > 0 ? Math.min(99, Math.round((sumLoaded / sumTotal) * 100)) : Math.min(99, Math.round(ev.progress || 0));
              this.emit({
                state: 'downloading',
                preset: preset.id,
                pct,
                loadedMB: Math.round((sumLoaded / (1024 * 1024)) * 10) / 10,
                totalMB: Math.round(((sumTotal || preset.sizeMB * 1024 * 1024) / (1024 * 1024)) * 10) / 10,
                fromCache: false,
              });
            },
          });
          if (typeof tempPipe?.dispose === 'function') await tempPipe.dispose().catch(() => {});
        }
        markDownloadedLocal(preset.id);
      }
      if (prevStatus.state === 'ready' && this.ready) {
        this.emit(prevStatus);
      } else {
        this.emit({ state: 'idle', cached: await isModelCached(this.activePreset) });
      }
      track('model_cached', { preset: preset.id, size_mb: preset.sizeMB });
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.emit({ state: 'error', preset: preset.id, message: `Download failed for ${preset.name}: ${msg}` });
      return false;
    }
  }

  /**
   * Loads and activates the selected on-edge model across all 11 presets:
   * - 9 ONNX models run off-main-thread inside `onnxWorker.ts` (WebGPU with shader-f16 check / WASM SIMD)
   * - 2 LiteRT-LM models (`Gemma 4 E2B/E4B`) stream via OPFS disk storage + native WebGPU worker + 1-token warmup
   */
  async load(presetId: ModelPresetId = DEFAULT_MODEL_PRESET, localFile?: File, makeDefault = false): Promise<boolean> {
    if (this.ready && this.activePreset === presetId && !localFile) return true;
    const preset = MODEL_PRESETS[presetId] || MODEL_PRESETS[DEFAULT_MODEL_PRESET];
    this.activePreset = preset.id;
    if (makeDefault) setSavedDefaultPreset(preset.id);
    this.emit({ state: 'probing', preset: preset.id });

    const probe = await probeWebGpu();
    const useLitert = preset.runtime === 'litert' || Boolean(localFile);

    if ((useLitert || preset.requiresWebGpu) && !probe.supported) {
      this.emit({
        state: 'error',
        preset: preset.id,
        message: `${preset.name} requires WebGPU, which this browser does not offer. SmolLM2 360M and SmolLM2 135M run on CPU / WASM — pick one from AI Models.`,
      });
      return false;
    }

    const loadStart = performance.now();
    const milestonesFired = new Set<number>();
    const trackMilestone = (pct: number) => {
      for (const m of [25, 50, 75]) {
        if (pct >= m && !milestonesFired.has(m)) {
          milestonesFired.add(m);
          track('model_download_milestone', {
            preset: preset.id,
            pct: m,
            elapsed_s: Math.round((performance.now() - loadStart) / 1000),
          });
        }
      }
    };

    try {
      await this.unload();
      track('model_download_start', { preset: preset.id, size_mb: preset.sizeMB, runtime: preset.runtime, local: Boolean(localFile) });
      track('webgpu_load_start', { preset: preset.id, runtime: preset.runtime, local: Boolean(localFile) });

      if (useLitert) {
        const litert = await import('@litert-lm/core');
        const wasmCdns = [
          `https://cdn.jsdelivr.net/npm/@litert-lm/core@${LITERT_LM_VERSION}/wasm/`,
          `https://unpkg.com/@litert-lm/core@${LITERT_LM_VERSION}/wasm/`,
        ];
        this.emit({ state: 'compiling', preset: preset.id, note: 'Booting LiteRT-LM WASM runtime from global CDN…' });
        let wasmLoaded = false;
        let lastWasmErr: unknown = null;
        for (const wasmDir of wasmCdns) {
          try {
            await litert.loadLiteRtLm(wasmDir);
            wasmLoaded = true;
            break;
          } catch (we) {
            lastWasmErr = we;
          }
        }
        if (!wasmLoaded) throw lastWasmErr || new Error('Could not initialize LiteRT-LM WASM runtime.');

        let modelInput: Blob | ReadableStream<Uint8Array> | string = preset.url || MODEL_PRESETS['gemma4-e2b'].url!;
        let cached = false;

        if (localFile) {
          modelInput = localFile;
          cached = true;
        } else {
          const fetched = await this.fetchWithCacheAndProgress(preset.id, preset.url!, trackMilestone);
          modelInput = fetched.blob;
          cached = fetched.fromCache || true;
        }

        this.emit({ state: 'compiling', preset: preset.id, note: `Uploading ${preset.name} tensors to WebGPU (${probe.adapterName})…` });
        this.engine = await litert.Engine.create({
          model: modelInput,
          backend: litert.Backend.GPU,
          mainExecutorSettings: {
            maxNumTokens: probe.tier === 'mobile-webgpu' ? 2048 : 4096,
          },
        });

        // 1-token silent warmup on LiteRT-LM so first user turn skips WGSL shader compilation pause
        try {
          const warmConv = await this.engine.createConversation({
            preface: { messages: [{ role: 'system', content: 'Be brief.' }] },
          });
          const s = warmConv.sendMessageStreaming({ role: 'user', content: 'Hi' });
          const r = s.getReader();
          await r.read().catch(() => {});
          await r.cancel().catch(() => {});
          await warmConv.delete().catch(() => {});
        } catch {
          // best-effort warmup
        }

        markDownloadedLocal(preset.id);
        this.bumpIdleUnloadTimer();
        const loadMs = Math.round(performance.now() - loadStart);
        this.emit({ state: 'ready', preset: preset.id, cached, device: 'webgpu' });
        track('model_load_ready', { preset: preset.id, device: 'webgpu', runtime: 'litert', load_ms: loadMs, off_thread: true });
        track('webgpu_load_ready', { preset: preset.id, tier: probe.tier, runtime: 'litert' });
        return true;
      }

      // Runtime 2: Hugging Face Transformers.js v4 ONNX (Dedicated Web Worker preferred + hardware shader-f16 dispatch!)
      const device: 'webgpu' | 'wasm' =
        preset.deviceLabel === 'CPU / WASM' ? 'wasm' : probe.supported ? 'webgpu' : 'wasm';
      const dtype = resolveEffectiveDtype(preset, device, probe);

      this.emit({
        state: 'compiling',
        preset: preset.id,
        note: `Loading ${preset.name} (${device.toUpperCase()} · ${dtype})…`,
      });

      const worker = this.ensureOnnxWorker();
      let loadedInWorker = false;
      let resolvedDevice: 'webgpu' | 'wasm' = device;
      if (worker) {
        try {
          const workerDev = await this.runWorkerTask<'webgpu' | 'wasm'>(
            worker,
            {
              type: 'load',
              presetId: preset.id,
              repoId: preset.repoId,
              device,
              dtype,
              wasmDtype: preset.wasmDtype,
              sizeMB: preset.sizeMB,
              reasoning: Boolean(preset.reasoning),
              adapterName: probe.adapterName,
            },
            {
              onMessage: (d, resolve) => {
                if (d.type === 'download_progress') {
                  trackMilestone(d.pct);
                  this.emit({
                    state: 'downloading',
                    preset: preset.id,
                    pct: d.pct,
                    loadedMB: d.loadedMB,
                    totalMB: d.totalMB,
                    fromCache: false,
                    speedMBps: d.speedMBps,
                    etaSec: d.etaSec,
                  });
                } else if (d.type === 'status_compiling') {
                  this.emit({ state: 'compiling', preset: preset.id, note: d.note });
                } else if (d.type === 'loaded') {
                  resolve((d.device === 'webgpu' || d.device === 'wasm' ? d.device : device) as 'webgpu' | 'wasm');
                }
              },
            },
          );
          resolvedDevice = workerDev;
          this.tfWorkerReady = true;
          loadedInWorker = true;
        } catch {
          // Graceful main-thread fallback if Worker WebGPU/ESM import is blocked by browser policy
          this.tfWorkerReady = false;
          try {
            this.tfWorker?.terminate();
          } catch {
            // ignore
          }
          this.tfWorker = null;
        }
      }

      if (!loadedInWorker) {
        const tf = await this.importTransformers();
        const fileTotals = new Map<string, { loaded: number; total: number }>();
        const dlStart = performance.now();
        const attempts: Array<{ device: 'webgpu' | 'wasm'; dtype: 'q4f16' | 'q4' | 'q8' | 'fp16' }> = [
          { device, dtype },
        ];
        if (device === 'webgpu' && dtype === 'q4f16') attempts.push({ device: 'webgpu', dtype: 'q4' });
        if (device === 'webgpu' && preset.wasmDtype) attempts.push({ device: 'wasm', dtype: preset.wasmDtype });

        let lastErr: unknown = null;
        for (const attempt of attempts) {
          try {
            this.tfGenerator = await tf.pipeline('text-generation', preset.repoId, {
              device: attempt.device,
              dtype: attempt.dtype,
              progress_callback: (ev: any) => {
                if (!ev) return;
                if (ev.status === 'progress' || ev.status === 'downloading') {
                  const key = String(ev.file || 'weights');
                  fileTotals.set(key, { loaded: Number(ev.loaded || 0), total: Number(ev.total || 0) });
                  let sumLoaded = 0;
                  let sumTotal = 0;
                  for (const v of fileTotals.values()) {
                    sumLoaded += v.loaded;
                    sumTotal += v.total;
                  }
                  const effTotal = Math.max(sumTotal, preset.sizeMB * 1024 * 1024);
                  const pct =
                    sumLoaded > 0
                      ? Math.min(99, Math.round((sumLoaded / effTotal) * 100))
                      : typeof ev.progress === 'number'
                        ? Math.min(99, Math.round(ev.progress))
                        : 0;
                  trackMilestone(pct);
                  const elapsedSec = Math.max(0.25, (performance.now() - dlStart) / 1000);
                  const loadedMB = Math.round((sumLoaded / (1024 * 1024)) * 10) / 10;
                  const totalMB = Math.round((effTotal / (1024 * 1024)) * 10) / 10;
                  const speedMBps = sumLoaded > 0 ? loadedMB / elapsedSec : undefined;
                  const etaSec = speedMBps && speedMBps > 0.05 && totalMB > loadedMB ? (totalMB - loadedMB) / speedMBps : undefined;
                  this.emit({
                    state: 'downloading',
                    preset: preset.id,
                    pct,
                    loadedMB,
                    totalMB,
                    fromCache: false,
                    speedMBps,
                    etaSec,
                  });
                } else if (ev.status === 'ready') {
                  this.emit({
                    state: 'compiling',
                    preset: preset.id,
                    note: `Initializing ${preset.name} on ${attempt.device === 'webgpu' ? probe.adapterName : 'CPU / WASM'}…`,
                  });
                }
              },
            });
            resolvedDevice = attempt.device;
            break;
          } catch (err) {
            lastErr = err;
            this.tfGenerator = null;
          }
        }
        if (!this.tfGenerator) {
          throw lastErr || new Error(`Failed to load ${preset.name}`);
        }
        // 1-token silent warmup on main-thread fallback
        try {
          await this.tfGenerator([{ role: 'user', content: 'Hi' }], { max_new_tokens: 1, do_sample: false });
        } catch {
          // ignore
        }
      }

      this.tfDevice = resolvedDevice;
      this.tfHistory = [];
      markDownloadedLocal(preset.id);
      this.bumpIdleUnloadTimer();
      const loadMs = Math.round(performance.now() - loadStart);
      this.emit({ state: 'ready', preset: preset.id, cached: true, device: resolvedDevice });
      track('model_load_ready', {
        preset: preset.id,
        device: resolvedDevice,
        dtype,
        runtime: 'transformers',
        load_ms: loadMs,
        off_thread: loadedInWorker,
      });
      track('webgpu_load_ready', { preset: preset.id, tier: resolvedDevice, runtime: 'transformers' });
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.emit({
        state: 'error',
        preset: preset.id,
        message: `Could not start ${preset.name}: ${msg}. Try a lighter model like Qwen3 0.6B, Gemma 3 270M, or SmolLM2 135M.`,
      });
      track('model_load_error', { preset: preset.id, runtime: preset.runtime });
      track('webgpu_load_error', { preset: preset.id });
      return false;
    }
  }

  private async fetchWithCacheAndProgress(
    presetId: ModelPresetId,
    url: string,
    onPct?: (pct: number) => void,
  ): Promise<{ blob: Blob; fromCache: boolean }> {
    const preset = MODEL_PRESETS[presetId];
    const cacheKey = preset?.cacheKey || presetId;
    const res = await streamFetchModelToStorage({
      cacheKey,
      url,
      onProgress: (p) => {
        onPct?.(p.pct);
        this.emit({
          state: 'downloading',
          preset: presetId,
          pct: p.pct,
          loadedMB: p.loadedMB,
          totalMB: p.totalMB,
          fromCache: p.pct === 100 && p.loadedMB === 0,
          speedMBps: p.speedMBps,
          etaSec: p.etaSec,
        });
      },
    });
    return { blob: res.blob, fromCache: res.fromCache };
  }

  private async ensureConversation(systemPrompt: string): Promise<Conversation> {
    if (!this.engine) throw new Error('LiteRT-LM WebGPU engine is not loaded');
    if (this.conversation && this.activeSystemPrompt === systemPrompt) {
      return this.conversation;
    }
    if (this.conversation) {
      await this.conversation.delete().catch(() => {});
      this.conversation = null;
    }
    this.activeSystemPrompt = systemPrompt;
    this.conversation = await this.engine.createConversation({
      preface: {
        messages: [{ role: 'system', content: systemPrompt }],
      },
      filterChannelContentFromKvCache: true,
    });
    return this.conversation;
  }

  async resetConversation(): Promise<void> {
    if (this.conversation) {
      await this.conversation.delete().catch(() => {});
      this.conversation = null;
    }
    this.activeSystemPrompt = '';
    this.tfHistory = [];
    this.tfWorker?.postMessage({ type: 'reset' });
  }

  stop(): void {
    this.stopRequested = true;
    try {
      this.conversation?.cancel();
    } catch {
      // ignore
    }
    try {
      this.tfActiveStopper?.interrupt?.();
    } catch {
      // ignore
    }
    try {
      this.tfWorker?.postMessage({ type: 'stop' });
    } catch {
      // ignore
    }
  }

  /**
   * Streams a personalized reply across all 11 on-edge models with:
   *  - Static system-prompt KV-cache pinning (live timestamps passed in user turn!)
   *  - Compact token-pruned desk context (~35-40% less prefill)
   *  - Browser-local response cache for repeat educational/identical questions (<5 ms)
   *  - Off-main-thread Web Worker + true InterruptableStoppingCriteria + adaptive thinking (`fast_json` vs `chat`)
   *  - NumberGuard grounding against verified NSE & BSE desk facts after every reply
   */
  async generateStream(opts: {
    prompt: string;
    systemPrompt: string;
    deskContext: string;
    /** What `deskContext` is, in the model's words. Defaults to the on-device NSE & BSE facts label. */
    contextLabel?: string;
    turnContext?: string;
    mode?: InferenceMode;
    cacheKeyMeta?: { persona: string; dataDate: string };
    onToken: (fullText: string) => void;
    onProgress?: (progress: InferenceProgress) => void;
  }): Promise<{ text: string; grounded: boolean; ungroundedNumbers: string[]; cancelled: boolean; fromCache?: boolean }> {
    this.bumpIdleUnloadTimer();
    const mode: InferenceMode = opts.mode || 'chat';
    const compactCtx = compactDeskContext(opts.deskContext || '');
    const preset = MODEL_PRESETS[this.activePreset];

    // Instant <5ms browser-local cache hit for repeat questions on the same market date & persona
    const cacheKey =
      opts.cacheKeyMeta && mode === 'chat'
        ? buildAiCacheKey({
            prompt: opts.prompt,
            preset: this.activePreset,
            persona: opts.cacheKeyMeta.persona,
            dataDate: opts.cacheKeyMeta.dataDate,
            mode,
          })
        : '';
    if (cacheKey) {
      const hit = lookupAiCache(cacheKey);
      if (hit) {
        opts.onToken(hit.text);
        return {
          text: hit.text,
          grounded: hit.grounded,
          ungroundedNumbers: hit.ungroundedNumbers,
          cancelled: false,
          fromCache: true,
        };
      }
    }

    const turnParts: string[] = [];
    if (opts.turnContext?.trim()) turnParts.push(opts.turnContext.trim());
    if (compactCtx) turnParts.push(`${opts.contextLabel || 'Verified on-device NSE & BSE facts (do NOT invent numbers outside these):'}\n${compactCtx}`);
    turnParts.push(opts.prompt);
    const userInput = turnParts.join('\n\n');
    const promptTokensEst = Math.max(24, Math.round((opts.systemPrompt.length + userInput.length) / 4));
    const startedAt = performance.now();
    const keepHistory = Boolean(preset && preset.sizeMB >= 1500) || isFollowUpPrompt(opts.prompt);

    // PATH A: Dedicated Web Worker (all 9 ONNX models — 60 fps UI + InterruptableStoppingCriteria + adaptive thinking!)
    if (this.tfWorkerReady && this.tfWorker) {
      this.stopRequested = false;
      const infOpts = buildInferenceOptions(preset, this.tfDevice, mode);
      const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] =
        mode === 'fast_json' || !keepHistory
          ? [
              { role: 'system', content: opts.systemPrompt },
              { role: 'user', content: userInput },
            ]
          : (() => {
              if (!this.tfHistory.length || this.tfHistory[0]?.content !== opts.systemPrompt) {
                this.tfHistory = [{ role: 'system', content: opts.systemPrompt }];
              }
              return [...this.tfHistory.slice(0, 5), { role: 'user' as const, content: userInput }];
            })();

      const workerRes = await this.runWorkerTask<{ rawText: string; cancelled: boolean }>(
        this.tfWorker,
        {
          type: 'generate',
          messages,
          maxTokens: infOpts.maxTokens,
          mode,
          reasoning: Boolean(preset?.reasoning),
          promptTokensEst,
        },
        {
          onMessage: (d, resolve) => {
            if (d.type === 'gen_progress' && d.progress) {
              opts.onProgress?.(d.progress);
            } else if (d.type === 'gen_token') {
              if (d.progress) opts.onProgress?.(d.progress);
              if (typeof d.fullText === 'string') opts.onToken(d.fullText);
            } else if (d.type === 'gen_done') {
              resolve({ rawText: String(d.rawText || ''), cancelled: Boolean(d.cancelled) });
            }
          },
        },
      );

      const guard = opts.deskContext ? guardNumbers(workerRes.rawText, opts.deskContext) : { text: workerRes.rawText, droppedCount: 0 };
      if (mode === 'chat' && !workerRes.cancelled && guard.text) {
        this.tfHistory = [...messages, { role: 'assistant' as const, content: guard.text }].slice(-8);
        if (cacheKey && opts.cacheKeyMeta) {
          storeAiCache({
            key: cacheKey,
            text: guard.text,
            grounded: guard.droppedCount === 0,
            ungroundedNumbers: guard.droppedCount > 0 ? [`${guard.droppedCount} unverified figure(s) removed`] : [],
            preset: this.activePreset,
            dataDate: opts.cacheKeyMeta.dataDate,
          });
        }
      }
      return {
        text: guard.text,
        grounded: guard.droppedCount === 0,
        ungroundedNumbers: guard.droppedCount > 0 ? [`${guard.droppedCount} unverified figure(s) removed`] : [],
        cancelled: workerRes.cancelled || this.stopRequested,
      };
    }

    // PATH B: Main-Thread ONNX Fallback (if Worker unavailable)
    if (this.tfGenerator) {
      this.stopRequested = false;
      const infOpts = buildInferenceOptions(preset, this.tfDevice, mode);
      const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] =
        mode === 'fast_json' || !keepHistory
          ? [
              { role: 'system', content: opts.systemPrompt },
              { role: 'user', content: userInput },
            ]
          : (() => {
              if (!this.tfHistory.length || this.tfHistory[0]?.content !== opts.systemPrompt) {
                this.tfHistory = [{ role: 'system', content: opts.systemPrompt }];
              }
              return [...this.tfHistory.slice(0, 5), { role: 'user' as const, content: userInput }];
            })();

      const maxTokens = infOpts.maxTokens;
      const expectedTargetTokens = Math.round(maxTokens * 0.55);
      const deviceStr = this.tfDevice.toUpperCase();
      opts.onProgress?.({
        stage: 'prefill',
        tokens: 0,
        maxTokens,
        tokPerSec: 0,
        elapsedMs: 0,
        etaSec: null,
        pct: 8,
        promptTokensEst,
        device: deviceStr,
      });

      let rawAcc = '';
      let tokenCount = 0;
      let firstTokenAt = 0;
      const tf = this.tfMod;
      this.tfActiveStopper =
        typeof tf?.InterruptableStoppingCriteria === 'function' ? new tf.InterruptableStoppingCriteria() : null;
      const stopping_criteria =
        this.tfActiveStopper && typeof tf?.StoppingCriteriaList === 'function'
          ? new tf.StoppingCriteriaList([this.tfActiveStopper])
          : this.tfActiveStopper
            ? [this.tfActiveStopper]
            : undefined;

      const streamer = tf?.TextStreamer
        ? new tf.TextStreamer(this.tfGenerator.tokenizer, {
            skip_prompt: true,
            skip_special_tokens: true,
            callback_function: (tokenText: string) => {
              if (this.stopRequested) return;
              const now = performance.now();
              if (!firstTokenAt) firstTokenAt = now;
              rawAcc += tokenText;
              tokenCount++;
              const genSec = Math.max(0.15, (now - firstTokenAt) / 1000);
              const tokPerSec = tokenCount / genSec;
              const inThink = Boolean(
                preset?.reasoning && mode !== 'fast_json' && /<think>/i.test(rawAcc) && !/<\/think>/i.test(rawAcc),
              );
              const stage: 'thinking' | 'writing' = inThink ? 'thinking' : 'writing';
              const target = Math.max(tokenCount + 12, expectedTargetTokens);
              const rawPct = inThink
                ? 45 + Math.min(26, Math.round((tokenCount / Math.max(40, maxTokens * 0.35)) * 26))
                : 52 + Math.min(46, Math.round((tokenCount / Math.max(60, target)) * 46));
              const remTokens = Math.max(8, target - tokenCount);
              const etaSec = tokPerSec > 0.2 ? remTokens / tokPerSec : null;
              opts.onProgress?.({
                stage,
                tokens: tokenCount,
                maxTokens,
                tokPerSec,
                elapsedMs: Math.round(now - startedAt),
                etaSec,
                pct: Math.min(98, rawPct),
                promptTokensEst,
                device: deviceStr,
              });
              opts.onToken(preset?.reasoning ? cleanReasoningOutput(rawAcc) : rawAcc);
            },
          })
        : undefined;

      const out = await this.tfGenerator(messages, {
        max_new_tokens: maxTokens,
        do_sample: infOpts.doSample,
        ...(infOpts.doSample ? { temperature: infOpts.temperature, top_p: 0.9, repetition_penalty: 1.15 } : {}),
        ...(streamer ? { streamer } : {}),
        ...(stopping_criteria ? { stopping_criteria } : {}),
      });
      this.tfActiveStopper = null;

      if (!rawAcc && Array.isArray(out) && out[0]?.generated_text) {
        const gen = out[0].generated_text;
        rawAcc = Array.isArray(gen) ? String(gen[gen.length - 1]?.content || '') : String(gen);
      }

      const cleaned = preset?.reasoning ? cleanReasoningOutput(rawAcc) : rawAcc.trim();
      const guard = opts.deskContext ? guardNumbers(cleaned, opts.deskContext) : { text: cleaned, droppedCount: 0 };
      if (mode === 'chat' && !this.stopRequested && guard.text) {
        this.tfHistory = [...messages, { role: 'assistant' as const, content: guard.text }].slice(-8);
        if (cacheKey && opts.cacheKeyMeta) {
          storeAiCache({
            key: cacheKey,
            text: guard.text,
            grounded: guard.droppedCount === 0,
            ungroundedNumbers: guard.droppedCount > 0 ? [`${guard.droppedCount} unverified figure(s) removed`] : [],
            preset: this.activePreset,
            dataDate: opts.cacheKeyMeta.dataDate,
          });
        }
      }
      return {
        text: guard.text,
        grounded: guard.droppedCount === 0,
        ungroundedNumbers: guard.droppedCount > 0 ? [`${guard.droppedCount} unverified figure(s) removed`] : [],
        cancelled: this.stopRequested,
      };
    }

    // PATH C: Google LiteRT-LM WebGPU (Gemma 4 E2B & E4B — native GPU KV-cache pinned to static systemPrompt!)
    const conv = await this.ensureConversation(opts.systemPrompt);
    this.stopRequested = false;

    let checkpoint: Conversation | null = null;
    try {
      checkpoint = await conv.clone();
    } catch {
      checkpoint = null;
    }

    let acc = '';
    let tokenCount = 0;
    let firstTokenAt = 0;
    let cancelled = false;
    const maxLitertTok = mode === 'fast_json' ? 96 : 360;
    opts.onProgress?.({
      stage: 'prefill',
      tokens: 0,
      maxTokens: maxLitertTok,
      tokPerSec: 0,
      elapsedMs: 0,
      etaSec: null,
      pct: 10,
      promptTokensEst,
      device: 'WEBGPU',
    });
    try {
      const stream = conv.sendMessageStreaming({ role: 'user', content: userInput });
      const reader = stream.getReader();
      while (true) {
        if (this.stopRequested) {
          cancelled = true;
          await reader.cancel().catch(() => {});
          break;
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value?.content) {
          let chunk = '';
          if (typeof value.content === 'string') {
            chunk = value.content;
          } else {
            for (const part of value.content) {
              if (part.type === 'text' && part.text) chunk += part.text;
            }
          }
          if (chunk) {
            const now = performance.now();
            if (!firstTokenAt) firstTokenAt = now;
            acc += chunk;
            tokenCount += Math.max(1, Math.round(chunk.length / 4));
            const genSec = Math.max(0.15, (now - firstTokenAt) / 1000);
            const tokPerSec = tokenCount / genSec;
            const target = Math.max(tokenCount + 12, mode === 'fast_json' ? 64 : 200);
            const pct = Math.min(98, 50 + Math.round((tokenCount / target) * 48));
            opts.onProgress?.({
              stage: 'writing',
              tokens: tokenCount,
              maxTokens: maxLitertTok,
              tokPerSec,
              elapsedMs: Math.round(now - startedAt),
              etaSec: tokPerSec > 0.2 ? Math.max(8, target - tokenCount) / tokPerSec : null,
              pct,
              promptTokensEst,
              device: 'WEBGPU',
            });
            opts.onToken(acc);
          }
        }
      }
    } catch (e) {
      if (this.stopRequested) {
        cancelled = true;
      } else {
        throw e;
      }
    } finally {
      if (cancelled || mode === 'fast_json') {
        // Restore clean KV-cache checkpoint on cancel or ephemeral fast_json routing call!
        await conv.delete().catch(() => {});
        this.conversation = checkpoint;
      } else if (checkpoint) {
        await checkpoint.delete().catch(() => {});
      }
    }

    const guard = opts.deskContext ? guardNumbers(acc.trim(), opts.deskContext) : { text: acc.trim(), droppedCount: 0 };
    if (mode === 'chat' && !cancelled && guard.text && cacheKey && opts.cacheKeyMeta) {
      storeAiCache({
        key: cacheKey,
        text: guard.text,
        grounded: guard.droppedCount === 0,
        ungroundedNumbers: guard.droppedCount > 0 ? [`${guard.droppedCount} unverified figure(s) removed`] : [],
        preset: this.activePreset,
        dataDate: opts.cacheKeyMeta.dataDate,
      });
    }
    return {
      text: guard.text,
      grounded: guard.droppedCount === 0,
      ungroundedNumbers: guard.droppedCount > 0 ? [`${guard.droppedCount} unverified figure(s) removed`] : [],
      cancelled,
    };
  }

  async unload(): Promise<void> {
    if (this.idleUnloadTimer != null && typeof window !== 'undefined') {
      window.clearTimeout(this.idleUnloadTimer);
      this.idleUnloadTimer = null;
    }
    await this.resetConversation();
    if (this.engine) {
      await this.engine.delete().catch(() => {});
      this.engine = null;
    }
    if (this.tfGenerator) {
      if (typeof this.tfGenerator.dispose === 'function') {
        await this.tfGenerator.dispose().catch(() => {});
      }
      this.tfGenerator = null;
    }
    if (this.tfWorker) {
      try {
        this.tfWorker.postMessage({ type: 'unload' });
        this.tfWorker.terminate();
      } catch {
        // ignore
      }
      this.tfWorker = null;
      this.tfWorkerReady = false;
    }
    const cached = await isModelCached(this.activePreset);
    this.emit({ state: 'idle', cached });
  }
}

export const litertEngine = new LiteRtWebEngine();
