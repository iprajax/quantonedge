import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Cpu,
  Download,
  Loader2,
  Play,
  Radar,
  ShieldCheck,
  Sliders,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { IndexEntry } from '../types';
import { MODEL_PRESETS, type ModelPresetId } from '../ai/litertEngine';
import type { RuntimeModeSnapshot } from '../state/runtimeMode';
import { stockCountText } from '../core/stockCount';

interface InChatOnboardingProps {
  greetingTitle: string;
  runtime: RuntimeModeSnapshot;
  cachedMap: Partial<Record<ModelPresetId, boolean>>;
  nifty?: IndexEntry;
  bankNifty?: IndexEntry;
  starters: { label: string; prompt: string; badge: string }[];
  bareMinimumChosen: boolean;
  onSelectDefaultPreset: (preset: ModelPresetId) => void;
  onDownloadOrLoadModel: (preset: ModelPresetId) => void;
  onContinueWithoutAi: () => void;
  onOpenModels: () => void;
  onOpenProfile: () => void;
  onRunQuery: (q: string) => void;
}

const CURATED_PRESETS: { id: ModelPresetId; tag: string; pitch: string }[] = [
  {
    id: 'qwen35-0.8b',
    tag: 'Recommended Default',
    pitch: 'Best finance reasoning & learning balance (WebGPU / WASM)',
  },
  {
    id: 'smollm2-135m',
    tag: 'Ultra-Light · Mobile Data',
    pitch: 'Tiny 140 MB universal CPU/WASM fallback for any phone or laptop',
  },
  {
    id: 'gemma4-e2b',
    tag: 'Deep Pro Analysis',
    pitch: 'Google LiteRT-LM flagship for deepest multi-factor reasoning',
  },
];

export const InChatOnboarding: React.FC<InChatOnboardingProps> = ({
  greetingTitle,
  runtime,
  cachedMap,
  nifty,
  bankNifty,
  starters,
  bareMinimumChosen,
  onSelectDefaultPreset,
  onDownloadOrLoadModel,
  onContinueWithoutAi,
  onOpenModels,
  onOpenProfile,
  onRunQuery,
}) => {
  const [pickedPreset, setPickedPreset] = useState<ModelPresetId>(runtime.defaultPreset.id);
  const [showChecklist, setShowChecklist] = useState(false);

  const chosenSpec = MODEL_PRESETS[pickedPreset] || runtime.defaultPreset;
  const isChosenCached = Boolean(cachedMap[pickedPreset]);
  const doneSteps = runtime.checklist.filter((s) => s.status === 'done').length;

  const handleActionToken = (token?: string) => {
    if (!token) return;
    if (token === '@@open-models') {
      onOpenModels();
    } else if (token === '@@open-profile') {
      onOpenProfile();
    } else if (token.startsWith('@@download:')) {
      const id = token.slice('@@download:'.length) as ModelPresetId;
      onSelectDefaultPreset(id);
      onDownloadOrLoadModel(id);
    } else {
      onRunQuery(token);
    }
  };

  return (
    <div className="kp-term-home kp-onboard-home">
      {/* Top Status Strip: Live Market + Honest Runtime Mode Pill */}
      <div className="kp-onboard-top-strip tabular">
        <span className={`kp-rt-pill kp-rt-${runtime.tone}`} title={runtime.summary}>
          {runtime.isBusyLoading ? (
            <Loader2 size={11} className="kp-spin" />
          ) : runtime.isAiActive ? (
            <Sparkles size={11} />
          ) : runtime.mode === 'MODEL_ERROR_FALLBACK' ? (
            <AlertTriangle size={11} />
          ) : (
            <Zap size={11} />
          )}
          <span>{runtime.shortBadge}</span>
        </span>

        {nifty && (
          <span className="kp-onboard-mkt-pill">
            <span className={`kp-dot ${nifty.chg >= 0 ? 'up' : 'down'}`} />
            <strong>Nifty 50</strong> {nifty.close.toLocaleString('en-IN')}{' '}
            <span className={nifty.chg >= 0 ? 'tone-up' : 'tone-down'}>
              {nifty.chg >= 0 ? '+' : ''}
              {nifty.chg.toFixed(2)}%
            </span>
            {bankNifty && (
              <>
                <span style={{ opacity: 0.35 }}>·</span>
                <strong>Bank</strong> {bankNifty.close.toLocaleString('en-IN')}
              </>
            )}
          </span>
        )}
      </div>

      {/* Greeting + Clear Private Finance AI Framing */}
      <div>
        <h1 className="kp-home-title">{greetingTitle}</h1>
        <p className="kp-home-sub">
          Your private, browser-local Indian finance &amp; learning desk — {stockCountText()} NSE &amp; BSE stocks, 652 anomaly detectors, NSE IPO valuation desk, ACE self-improving memory, and optional on-device AI with zero server uploads.
        </p>
      </div>

      {/* Formal State-Machine Onboarding & Mode Card (Everything Inside Chat!) */}
      <section className="kp-onboard-card" aria-label="Runtime mode and Day-0 onboarding">
        <div className="kp-onboard-card-head">
          <div style={{ minWidth: 0 }}>
            <div className="kp-onboard-kicker">
              <span className={`kp-dot ${runtime.isAiActive ? 'up' : runtime.tone === 'amber' ? 'warn' : 'blue'}`} />
              <span>
                {runtime.modeFamily === 'full_local_ai'
                  ? 'FULL LOCAL AI + INSTANT DESK'
                  : runtime.modeFamily === 'loading_ai'
                    ? 'LOADING LOCAL AI · INSTANT DESK LIVE'
                    : 'INSTANT DESK MODE · BARE-MINIMUM READY (0 MB)'}
              </span>
            </div>
            <h2 className="kp-onboard-headline">{runtime.headline}</h2>
            <p className="kp-onboard-summary">{runtime.summary}</p>
          </div>
          <button
            type="button"
            className="kp-try-chip"
            style={{ flexShrink: 0 }}
            onClick={() => setShowChecklist((v) => !v)}
          >
            <CheckCircle2 size={12} className="tone-up" />
            <span>
              Setup {doneSteps}/{runtime.checklist.length}
            </span>
          </button>
        </div>

        {/* Expandable 4-Step Live Checklist (Always reflects exact state machine) */}
        {showChecklist && (
          <div className="kp-onboard-checklist">
            {runtime.checklist.map((st) => (
              <div key={st.id} className="kp-check-row">
                <div className="kp-check-ico">
                  {st.status === 'done' ? (
                    <CheckCircle2 size={14} className="tone-up" />
                  ) : st.status === 'active' ? (
                    <Loader2 size={14} className="tone-blue kp-spin" />
                  ) : st.status === 'warning' ? (
                    <AlertTriangle size={14} className="tone-warn" />
                  ) : (
                    <Circle size={14} style={{ color: 'var(--kp-text-3)' }} />
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="kp-check-title">{st.title}</div>
                  <div className="kp-check-detail">{st.detail}</div>
                </div>
                {st.actionLabel && st.actionToken && (
                  <button
                    type="button"
                    className="kp-try-chip"
                    style={{ fontSize: 11, padding: '4px 9px', flexShrink: 0 }}
                    onClick={() => handleActionToken(st.actionToken)}
                  >
                    {st.actionLabel}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Clear Separation: What Works Right Now (0 MB) vs What Local AI Adds */}
        {!runtime.isAiActive ? (
          <div className="kp-cap-split">
            <div className="kp-cap-col ready">
              <div className="kp-cap-col-head">
                <CheckCircle2 size={13} className="tone-up" />
                <span>Ready Now (No Download Needed)</span>
              </div>
              <ul>
                {runtime.whatIsDone.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>

            <div className="kp-cap-col optional">
              <div className="kp-cap-col-head">
                <Sparkles size={13} className="tone-violet" />
                <span>Unlocks With Optional Local AI</span>
              </div>
              <ul>
                {runtime.whatIsMissing.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <div className="kp-onboard-ready-strip">
            <ShieldCheck size={15} className="tone-up" />
            <span>
              <strong>All Systems Live:</strong> Instant NSE &amp; BSE Desk +{' '}
              <strong>{runtime.activePreset.name}</strong> running 100% locally in your browser. Ask anything in plain English or run any tool below.
            </span>
            <button type="button" className="kp-try-chip" style={{ marginLeft: 'auto' }} onClick={onOpenModels}>
              <Cpu size={12} /> Switch Model
            </button>
          </div>
        )}

        {/* Clear In-Chat Model Choice (Default Qwen3.5 0.8B + Ultra-Light + Pro + Bare-Minimum Skip) */}
        {!runtime.isAiActive && !runtime.isBusyLoading && (
          <div className="kp-onboard-models">
            <div className="kp-onboard-models-head">
              <span>Choose Local Browser AI (Optional · Cached Locally Once)</span>
              <button type="button" className="kp-entity-link" style={{ fontSize: 11.5 }} onClick={onOpenModels}>
                Compare all 11 models →
              </button>
            </div>

            <div className="kp-model-pick-grid">
              {CURATED_PRESETS.map((item) => {
                const spec = MODEL_PRESETS[item.id];
                const selected = pickedPreset === item.id;
                const cached = Boolean(cachedMap[item.id]);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`kp-model-pick ${selected ? 'selected' : ''}`}
                    onClick={() => {
                      setPickedPreset(item.id);
                      onSelectDefaultPreset(item.id);
                    }}
                  >
                    <div className="kp-model-pick-top">
                      <strong>{spec.shortName}</strong>
                      <span className={`kp-badge ${cached ? 'up' : item.id === 'qwen35-0.8b' ? 'blue' : ''}`}>
                        {cached ? 'Cached' : item.tag}
                      </span>
                    </div>
                    <div className="kp-model-pick-meta tabular">
                      {spec.sizeMB} MB · {spec.deviceLabel}
                    </div>
                    <div className="kp-model-pick-pitch">{item.pitch}</div>
                  </button>
                );
              })}
            </div>

            <div className="kp-onboard-actions">
              <button
                type="button"
                className="kp-btn-primary"
                style={{ padding: '9px 16px', fontSize: 12.5 }}
                onClick={() => {
                  onSelectDefaultPreset(pickedPreset);
                  onDownloadOrLoadModel(pickedPreset);
                }}
              >
                {isChosenCached ? <Play size={13} /> : <Download size={13} />}
                <span>
                  {isChosenCached
                    ? `Load ${chosenSpec.shortName} (Cached · 0 MB)`
                    : `Download ${chosenSpec.shortName} (${chosenSpec.sizeMB} MB)`}
                </span>
              </button>

              <button
                type="button"
                className="kp-btn-ghost"
                style={{ padding: '8px 14px', fontSize: 12.5 }}
                onClick={onContinueWithoutAi}
              >
                <Zap size={13} />
                <span>{bareMinimumChosen ? 'Instant Desk Active (0 MB)' : 'Skip Download · Use Instant Desk'}</span>
              </button>

              <button
                type="button"
                className="kp-try-chip"
                style={{ padding: '7px 11px', fontSize: 12 }}
                onClick={onOpenProfile}
              >
                <Sliders size={12} /> Personalize
              </button>
            </div>
          </div>
        )}

        {/* Quick In-Chat Flow Triggers (Zero Modals Needed) */}
        <div className="kp-onboard-quick-links">
          <button type="button" className="kp-try-chip" onClick={() => onRunQuery('/ipo')}>
            <Sparkles size={12} className="tone-blue" /> IPO Valuation Desk
          </button>
          <button type="button" className="kp-try-chip" onClick={() => onRunQuery('/anomalies')}>
            <Radar size={12} className="tone-up" /> 652 Anomaly Scan
          </button>
          <button type="button" className="kp-try-chip" onClick={() => onRunQuery('/ace')}>
            <BookOpen size={12} className="tone-violet" /> ACE Playbook
          </button>
          <button type="button" className="kp-try-chip" onClick={() => onRunQuery('/learn')}>
            <BookOpen size={12} className="tone-up" /> Learn 25 Strategies
          </button>
          <button type="button" className="kp-try-chip" onClick={() => onRunQuery('/sync')}>
            <Zap size={12} /> Data Recency &amp; Sync
          </button>
        </div>
      </section>

      {/* Personalized / Guided Starters */}
      <div className="kp-starter-grid">
        {starters.map((s) => (
          <button key={s.label} type="button" className="kp-starter-card" onClick={() => onRunQuery(s.prompt)}>
            <span className="kp-starter-badge">{s.badge}</span>
            <span className="kp-starter-label">
              {s.label} <ArrowRight size={11} style={{ display: 'inline', opacity: 0.55, marginLeft: 3 }} />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};
