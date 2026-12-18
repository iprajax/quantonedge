import React, { useEffect, useState } from 'react';
import { Cpu, Download, Loader2, Sparkles, Square } from 'lucide-react';
import type { InferenceProgress, LlmStatus } from '../ai/litertEngine';
import { MODEL_PRESETS } from '../ai/litertEngine';

export function formatEta(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return 'finishing…';
  if (sec < 1) return '<1s left';
  if (sec < 60) return `~${Math.ceil(sec)}s left`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return s > 0 ? `~${m}m ${s}s left` : `~${m}m left`;
}

export function formatElapsed(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 10) return `${s.toFixed(1)}s`;
  if (s < 60) return `${Math.round(s)}s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  return `${m}m ${rem}s`;
}

export interface ActiveInferenceMeta {
  turnId: string;
  modelName: string;
  device: string;
  startedAt: number;
  promptTokensEst: number;
  progress: InferenceProgress | null;
}

export interface ActivePlanProgress {
  goal: string;
  stepIndex: number;
  totalSteps: number;
  stepTitle: string;
  startedAt: number;
}

/**
 * Inline live progress line rendered directly inside the active assistant chat bubble
 * while on-edge AI is warming/prefilling, thinking inside <think>, or streaming tokens.
 * Replaces the cryptic "..." placeholder with exact stage, %, speed, elapsed time, and ETA.
 */
export const ChatInferenceProgressLine: React.FC<{
  active: ActiveInferenceMeta;
  compact?: boolean;
  onStop?: () => void;
}> = ({ active, compact = false, onStop }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(t);
  }, []);

  const elapsedMs = Math.max(0, now - active.startedAt);
  const elapsedSec = elapsedMs / 1000;
  const p = active.progress;

  // Smooth prefill estimate before first token arrives (~5s WebGPU, ~9s WASM)
  const isWasm = /wasm|cpu/i.test(active.device);
  const expectedPrefillSec = Math.max(3, Math.min(18, (active.promptTokensEst / (isWasm ? 45 : 110)) + (isWasm ? 4 : 2.5)));

  let stageLabel = `Reading NSE & BSE context & warming ${active.device}…`;
  let pct = 0;
  let etaSec: number | null = null;
  let detailParts: string[] = [];
  // Before the first token the model reports nothing: there is no real percentage or time left to show.
  let measured = true;

  if (!p || p.stage === 'prefill' || p.tokens === 0) {
    measured = false;
    const slow = elapsedSec > expectedPrefillSec * 2;
    stageLabel =
      elapsedSec < 2.2
        ? `Loading prompt into ${active.modelName} (${active.device})…`
        : slow
          ? `${active.modelName} is still reading the context — slower than usual on this device`
          : `${active.modelName} is reading the context on ${active.device}…`;
    detailParts = [`~${active.promptTokensEst} context tokens`, `${formatElapsed(elapsedMs)} so far`, 'no time estimate until the first word arrives'];
  } else if (p.stage === 'thinking') {
    pct = Math.max(45, Math.min(72, p.pct));
    etaSec = p.etaSec;
    stageLabel = `Thinking locally with ${active.modelName}…`;
    detailParts = [
      `${p.tokens} tokens`,
      p.tokPerSec > 0 ? `${p.tokPerSec.toFixed(1)} tok/s` : 'warming up',
      `Elapsed ${formatElapsed(elapsedMs)}`,
      `ETA ${formatEta(etaSec)}`,
    ];
  } else {
    pct = Math.max(52, Math.min(99, p.pct));
    etaSec = p.etaSec;
    stageLabel = `Writing grounded reply with ${active.modelName}…`;
    detailParts = [
      `${p.tokens} tokens`,
      p.tokPerSec > 0 ? `${p.tokPerSec.toFixed(1)} tok/s` : '',
      `Elapsed ${formatElapsed(elapsedMs)}`,
      `ETA ${formatEta(etaSec)}`,
    ].filter(Boolean);
  }

  return (
    <div className={`kp-chat-progress ${compact ? 'compact' : ''}`} role="status" aria-live="polite">
      <div className="kp-chat-progress-top">
        <span className="kp-chat-progress-stage">
          <Loader2 size={13} className="kp-spin tone-lime" />
          <span>{stageLabel}</span>
        </span>
        <span className="kp-chat-progress-right tabular">
          {measured ? (
            <>
              <strong className="tone-lime">{pct}%</strong>
              <span className="kp-chat-progress-eta">{formatEta(etaSec)}</span>
            </>
          ) : (
            <strong className="tone-lime">{formatElapsed(elapsedMs)}</strong>
          )}
          {onStop && (
            <button type="button" className="kp-chat-progress-stop" onClick={onStop} title="Stop generating">
              <Square size={9} fill="currentColor" /> Stop
            </button>
          )}
        </span>
      </div>
      <div className="kp-chat-progress-track">
        <div className={`kp-chat-progress-fill ${measured ? '' : 'indeterminate'}`} style={measured ? { width: `${Math.max(4, Math.min(100, pct))}%` } : undefined} />
      </div>
      <div className="kp-chat-progress-meta tabular">
        <span>{detailParts.join(' · ')}</span>
      </div>
    </div>
  );
};

/**
 * Inline live chat line when a local model is actively downloading or compiling weights,
 * so the user always sees exact %, MB downloaded, MB/s speed, and ETA right inside the chat stream.
 */
export const ChatModelDownloadLine: React.FC<{
  status: LlmStatus;
  startedAt: number;
}> = ({ status, startedAt }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (status.state !== 'downloading' && status.state !== 'compiling') return;
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, [status.state]);

  if (status.state !== 'downloading' && status.state !== 'compiling') return null;

  const elapsedMs = Math.max(0, now - startedAt);
  const spec = MODEL_PRESETS[status.preset];

  if (status.state === 'downloading') {
    const pct = Math.max(1, Math.min(99, status.pct));
    const speed = status.speedMBps && status.speedMBps > 0 ? `${status.speedMBps.toFixed(1)} MB/s` : null;
    const sizeText =
      status.totalMB > 0
        ? `${status.loadedMB.toFixed(1)} / ${status.totalMB.toFixed(0)} MB`
        : status.fromCache
          ? 'Reading from browser cache'
          : `~${spec.sizeMB} MB`;
    const eta = status.fromCache ? '<2s left' : formatEta(status.etaSec);

    return (
      <div className="kp-chat-status-card" role="status" aria-live="polite">
        <div className="kp-chat-progress-top">
          <span className="kp-chat-progress-stage">
            <Download size={13} className="tone-lime" />
            <span>
              {status.fromCache ? `Loading cached ${spec.name}…` : `Downloading ${spec.name} to browser cache…`}
            </span>
          </span>
          <span className="kp-chat-progress-right tabular">
            <strong className="tone-lime">{pct}%</strong>
            <span className="kp-chat-progress-eta">{eta}</span>
          </span>
        </div>
        <div className="kp-chat-progress-track">
          <div className="kp-chat-progress-fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="kp-chat-progress-meta tabular">
          <span>
            {[sizeText, speed, `Elapsed ${formatElapsed(elapsedMs)}`, 'Cached locally for instant reuse'].filter(Boolean).join(' · ')}
          </span>
        </div>
      </div>
    );
  }

  // Compiling / initializing ONNX / WebGPU shaders
  const elapsedSec = elapsedMs / 1000;
  const compilePct = Math.min(98, Math.round(88 + Math.min(10, elapsedSec * 1.4)));
  const compileEta = Math.max(1, Math.round(7 - elapsedSec));
  return (
    <div className="kp-chat-status-card" role="status" aria-live="polite">
      <div className="kp-chat-progress-top">
        <span className="kp-chat-progress-stage">
          <Cpu size={13} className="tone-lime" />
          <span>{status.note || `Initializing ${spec.name} on-device…`}</span>
        </span>
        <span className="kp-chat-progress-right tabular">
          <strong className="tone-lime">{compilePct}%</strong>
          <span className="kp-chat-progress-eta">{formatEta(compileEta)}</span>
        </span>
      </div>
      <div className="kp-chat-progress-track">
        <div className="kp-chat-progress-fill" style={{ width: `${compilePct}%` }} />
      </div>
      <div className="kp-chat-progress-meta tabular">
        <span>
          Weights cached · Compiling GPU / WASM runtime · Elapsed {formatElapsed(elapsedMs)}
        </span>
      </div>
    </div>
  );
};

/**
 * Inline live chat line while a multi-step deterministic quant plan runs (e.g. Compare X vs Y).
 */
export const ChatPlanProgressLine: React.FC<{
  plan: ActivePlanProgress;
}> = ({ plan }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(t);
  }, []);

  const elapsedMs = Math.max(0, now - plan.startedAt);
  const doneSteps = Math.max(0, plan.stepIndex);
  const pct = Math.min(96, Math.max(12, Math.round(((doneSteps + 0.5) / Math.max(1, plan.totalSteps)) * 100)));
  const avgPerStepSec = doneSteps > 0 ? elapsedMs / 1000 / doneSteps : 0.35;
  const etaSec = Math.max(0.4, avgPerStepSec * Math.max(1, plan.totalSteps - doneSteps));

  return (
    <div className="kp-chat-status-card" role="status" aria-live="polite">
      <div className="kp-chat-progress-top">
        <span className="kp-chat-progress-stage">
          <Sparkles size={13} className="tone-lime" />
          <span>
            Step {Math.min(plan.stepIndex + 1, plan.totalSteps)}/{plan.totalSteps}: {plan.stepTitle}
          </span>
        </span>
        <span className="kp-chat-progress-right tabular">
          <strong className="tone-lime">{pct}%</strong>
          <span className="kp-chat-progress-eta">{formatEta(etaSec)}</span>
        </span>
      </div>
      <div className="kp-chat-progress-track">
        <div className="kp-chat-progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="kp-chat-progress-meta tabular">
        <span>
          {plan.goal} · Local NSE &amp; BSE quant engine · Elapsed {formatElapsed(elapsedMs)}
        </span>
      </div>
    </div>
  );
};
