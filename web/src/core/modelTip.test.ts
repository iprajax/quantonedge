import { describe, expect, it } from 'vitest';
import { CPU_MODEL_PRESET, defaultPresetFor, DEFAULT_MODEL_PRESET, DESKTOP_MODEL_PRESET, MODEL_PRESETS, resolveEffectiveDtype } from '../ai/litertEngine';
import { shouldSkipSummary, WEB_SUMMARY_RETRY_MS, WEB_SUMMARY_CAP_MS, MODEL_TIP_GAP_MS, MODEL_TIP_OFF_COMMAND, MODEL_TIP_USE_COMMAND, modelTipBlock, shouldSuggestModel, type ModelTipState } from './modelTip';

const NOW = Date.parse('2026-12-18T06:00:00Z');
const fresh: ModelTipState = { shown: 0, lastMs: 0, dismissed: false };
const base = { activePreset: 'qwen35-0.8b', deviceTier: 'desktop-webgpu' as const, state: fresh, shownThisSession: false, nowMs: NOW, summaryMs: 48_000, linesKept: 1 };

describe('suggesting the stronger on-device model', () => {
  it('suggests it when the small model was slow or its summary failed the check', () => {
    expect(shouldSuggestModel(base)).toBe(true);
    expect(shouldSuggestModel({ ...base, summaryMs: 4_000, linesKept: 0 })).toBe(true);
    expect(shouldSuggestModel({ ...base, summaryMs: 20_000, linesKept: 4 })).toBe(true);
  });

  it('stays quiet when the small model did well', () => {
    expect(shouldSuggestModel({ ...base, summaryMs: 6_000, linesKept: 3 })).toBe(false);
  });

  it('only for the small default model, and only where the bigger one can run', () => {
    expect(shouldSuggestModel({ ...base, activePreset: 'gemma4-e2b' })).toBe(false);
    expect(shouldSuggestModel({ ...base, activePreset: 'qwen3-1.7b' })).toBe(false);
    expect(shouldSuggestModel({ ...base, deviceTier: 'mobile-webgpu' })).toBe(false);
    expect(shouldSuggestModel({ ...base, deviceTier: 'unsupported' })).toBe(false);
    expect(shouldSuggestModel({ ...base, deviceTier: undefined })).toBe(false);
  });

  it('does not nag: once a session, a week apart, three times in all, never after a no', () => {
    expect(shouldSuggestModel({ ...base, shownThisSession: true })).toBe(false);
    expect(shouldSuggestModel({ ...base, state: { shown: 1, lastMs: NOW - MODEL_TIP_GAP_MS + 60_000, dismissed: false } })).toBe(false);
    expect(shouldSuggestModel({ ...base, state: { shown: 1, lastMs: NOW - MODEL_TIP_GAP_MS - 60_000, dismissed: false } })).toBe(true);
    expect(shouldSuggestModel({ ...base, state: { shown: 3, lastMs: NOW - 10 * MODEL_TIP_GAP_MS, dismissed: false } })).toBe(false);
    expect(shouldSuggestModel({ ...base, state: { shown: 1, lastMs: NOW - 10 * MODEL_TIP_GAP_MS, dismissed: true } })).toBe(false);
  });

  it('the card: one action to switch, the reason in this answer\'s own numbers, one way to say no', () => {
    const b = modelTipBlock({ fromName: 'Qwen3.5 0.8B', toName: 'Gemma 4 E2B', toSizeMB: 1600, alreadyDownloaded: false, summaryMs: 48_200, linesKept: 1 }) as any;
    expect(b.rows.map((r: any) => r.action)).toEqual([MODEL_TIP_USE_COMMAND, undefined, MODEL_TIP_OFF_COMMAND]);
    expect(b.rows[0].sub).toContain('1.6 GB');
    expect(b.rows[1].sub).toContain('Qwen3.5 0.8B took 48 s');
    expect(b.rows[1].sub).toContain('one of its lines');
    const have = modelTipBlock({ fromName: 'Qwen3.5 0.8B', toName: 'Gemma 4 E2B', toSizeMB: 1600, alreadyDownloaded: true, summaryMs: 20_000, linesKept: 0 }) as any;
    expect(have.rows[0].sub).toMatch(/^Already downloaded/);
    expect(have.rows[1].sub).toContain('none of its lines');
  });

  it('says so plainly when the small model was stopped for running past its time', () => {
    const block = modelTipBlock({ fromName: 'Qwen3.5 0.8B', toName: 'Gemma 4 E2B', toSizeMB: 1640, alreadyDownloaded: false, summaryMs: WEB_SUMMARY_CAP_MS, linesKept: 0, stopped: true }) as any;
    const why = block.rows.find((r: any) => r.title === 'Why').sub;
    expect(why).toContain('had not finished this summary after 20 s and was stopped');
    expect(why).not.toContain('passed the source check');
    // A stopped summary counts as slow, so the suggestion is offered.
    expect(shouldSuggestModel({ ...base, summaryMs: WEB_SUMMARY_CAP_MS, linesKept: 0 })).toBe(true);
  });
});

describe('not asking a compact model that was slow and unhelpful on this device', () => {
  const slow = { ms: 62_000, kept: 0, at: NOW - 60_000 };
  const o = { hasBrief: true, modelSizeMB: 680, last: slow, nowMs: NOW };
  it('skips it only when the brief already answers and the last run here was both slow and unhelpful', () => {
    expect(shouldSkipSummary(o)).toBe(true);
    expect(shouldSkipSummary({ ...o, hasBrief: false })).toBe(false);
    expect(shouldSkipSummary({ ...o, last: undefined })).toBe(false);
    expect(shouldSkipSummary({ ...o, last: { ...slow, ms: 8_000 } })).toBe(false);
    expect(shouldSkipSummary({ ...o, last: { ...slow, kept: 3 } })).toBe(false);
    expect(shouldSkipSummary({ ...o, modelSizeMB: 1640 })).toBe(false);
  });
  it('tries again after a week', () => {
    expect(shouldSkipSummary({ ...o, nowMs: NOW + WEB_SUMMARY_RETRY_MS + 120_000 })).toBe(false);
  });
  it('the suggestion then says the model was not asked, with the earlier figures', () => {
    const block = modelTipBlock({ fromName: 'Qwen3.5 0.8B', toName: 'Gemma 4 E2B', toSizeMB: 1640, alreadyDownloaded: true, summaryMs: 62_000, linesKept: 0, earlier: true }) as any;
    expect(block.rows.find((r: any) => r.title === 'Why').sub).toContain('was not asked to summarise this answer: last time on this device it took 62 s and none of its lines passed');
  });
});

describe('the default model on a first visit', () => {
  it('is the stronger model on a desktop that can run it, and the compact one everywhere else', () => {
    expect(DESKTOP_MODEL_PRESET).toBe('gemma4-e2b');
    expect(MODEL_PRESETS[DESKTOP_MODEL_PRESET].requiresWebGpu).toBe(true);
    expect(defaultPresetFor({ tier: 'desktop-webgpu', memoryGB: 8 })).toBe(DESKTOP_MODEL_PRESET);
    expect(defaultPresetFor({ tier: 'desktop-webgpu', memoryGB: null })).toBe(DESKTOP_MODEL_PRESET);
    expect(defaultPresetFor({ tier: 'desktop-webgpu', memoryGB: 4 })).toBe(DEFAULT_MODEL_PRESET);
    expect(defaultPresetFor({ tier: 'mobile-webgpu', memoryGB: 8 })).toBe(DEFAULT_MODEL_PRESET);
    // Without WebGPU the default is a model that was actually run on CPU.
    expect(defaultPresetFor({ tier: 'unsupported', memoryGB: 16 })).toBe(CPU_MODEL_PRESET);
    expect(MODEL_PRESETS[CPU_MODEL_PRESET].requiresWebGpu).toBe(false);
  });

  it('only the two models run on CPU in Chrome (18 Dec 2026) are offered without WebGPU, each at the precision that loaded', () => {
    const cpu = Object.values(MODEL_PRESETS).filter((m) => !m.requiresWebGpu).map((m) => m.id).sort();
    expect(cpu).toEqual(['smollm2-135m', 'smollm2-360m']);
    for (const m of Object.values(MODEL_PRESETS)) expect(Boolean(m.wasmDtype)).toBe(!m.requiresWebGpu);
    expect(resolveEffectiveDtype(MODEL_PRESETS['smollm2-360m'], 'wasm', { shaderF16: false })).toBe('q8');
    expect(resolveEffectiveDtype(MODEL_PRESETS['smollm2-135m'], 'wasm', { shaderF16: false })).toBe('q4');
    // On the GPU nothing changes.
    expect(resolveEffectiveDtype(MODEL_PRESETS['smollm2-360m'], 'webgpu', { shaderF16: true })).toBe('q4');
    expect(resolveEffectiveDtype(MODEL_PRESETS['qwen35-0.8b'], 'webgpu', { shaderF16: true })).toBe('q4f16');
  });
});
