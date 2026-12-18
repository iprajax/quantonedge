/**
 * When to suggest the stronger on-device model, and what the suggestion says.
 *
 * Shown only at the moment it would have helped (the small model's summary was slow or failed its source check),
 * only where the bigger model can run, and sparingly: once a session, a week apart, three times in all, and never
 * again after the person declines or switches.
 */
import type { CardBlock } from '../types';

export interface ModelTipState {
  shown: number;
  lastMs: number;
  dismissed: boolean;
}

export const MODEL_TIP_FROM = 'qwen35-0.8b';
export const MODEL_TIP_TO = 'gemma4-e2b';
export const MODEL_TIP_MAX_SHOWN = 3;
export const MODEL_TIP_GAP_MS = 7 * 24 * 3600 * 1000;
export const MODEL_TIP_SLOW_MS = 15_000;
/** With a brief already on screen, a compact model gets this long to finish its summary before it is stopped. */
export const WEB_SUMMARY_CAP_MS = 20_000;
export const MODEL_TIP_USE_COMMAND = `/usemodel ${MODEL_TIP_TO}`;
export const MODEL_TIP_OFF_COMMAND = '/modeltip off';

/** Each device gets a fresh try after this long, in case the browser or the model has improved. */
export const WEB_SUMMARY_RETRY_MS = 7 * 24 * 3600 * 1000;

/**
 * A compact model that, on this device, last ran past the cap and got fewer than two lines through the source check
 * is not asked again while the brief already answers the question: the wait bought nothing.
 */
export function shouldSkipSummary(o: { hasBrief: boolean; modelSizeMB: number; last?: { ms: number; kept: number; at: number }; nowMs: number }): boolean {
  if (!o.hasBrief || o.modelSizeMB >= 1500 || !o.last) return false;
  if (o.nowMs - o.last.at > WEB_SUMMARY_RETRY_MS) return false;
  return o.last.ms >= WEB_SUMMARY_CAP_MS && o.last.kept < 2;
}

export function shouldSuggestModel(o: {
  activePreset: string;
  deviceTier: 'desktop-webgpu' | 'mobile-webgpu' | 'unsupported' | undefined;
  state: ModelTipState;
  shownThisSession: boolean;
  nowMs: number;
  /** How the small model did on this answer. */
  summaryMs: number;
  linesKept: number;
}): boolean {
  if (o.activePreset !== MODEL_TIP_FROM || o.deviceTier !== 'desktop-webgpu') return false;
  if (o.state.dismissed || o.shownThisSession || o.state.shown >= MODEL_TIP_MAX_SHOWN) return false;
  if (o.state.lastMs && o.nowMs - o.state.lastMs < MODEL_TIP_GAP_MS) return false;
  return o.linesKept < 2 || o.summaryMs >= MODEL_TIP_SLOW_MS;
}

/** The suggestion, as a block at the foot of the answer it would have improved. Every figure is this answer's own or a dated measurement. */
export function modelTipBlock(o: { fromName: string; toName: string; toSizeMB: number; alreadyDownloaded: boolean; summaryMs: number; linesKept: number; stopped?: boolean; earlier?: boolean }): CardBlock {
  const took = `${Math.round(o.summaryMs / 1000)} s`;
  const size = o.toSizeMB >= 1000 ? `${(o.toSizeMB / 1000).toFixed(1)} GB` : `${o.toSizeMB} MB`;
  return {
    type: 'rows',
    title: `Suggestion · a stronger model for summaries like this`,
    rows: [
      {
        title: `Switch to ${o.toName}`,
        sub: o.alreadyDownloaded
          ? 'Already downloaded on this device. Tap to switch; it runs in this browser and nothing is uploaded.'
          : `Tap to download once (${size}) and switch. It runs in this browser and nothing is uploaded.`,
        badge: o.alreadyDownloaded ? 'On this device' : `${size} · one time`,
        badgeTone: 'blue',
        tone: 'up',
        action: MODEL_TIP_USE_COMMAND,
      },
      {
        title: 'Why',
        sub:
          (o.earlier
            ? `${o.fromName} was not asked to summarise this answer: last time on this device it took ${took} and ${o.linesKept === 0 ? 'none of its lines' : 'one of its lines'} passed the source check. `
            : o.stopped
            ? `${o.fromName} had not finished this summary after ${took} and was stopped. `
            : `${o.fromName} took ${took} on this summary and ${o.linesKept === 0 ? 'none of its lines' : o.linesKept === 1 ? 'one of its lines' : `${o.linesKept} of its lines`} passed the source check. `) +
          `On one test question on a Mac laptop (18 Dec 2026), ${o.toName} wrote four checked lines in about 5 s. It needs a desktop with WebGPU, and its first load takes a minute or two.`,
      },
      { title: 'Not now — do not suggest this again', sub: 'You can change models any time from AI Models.', action: MODEL_TIP_OFF_COMMAND },
    ],
  };
}
