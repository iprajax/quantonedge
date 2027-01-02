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
import { CPU_MODEL_PRESET, MODEL_PRESETS, type ModelPresetId } from '../ai/litertEngine';
import type { RuntimeModeSnapshot } from '../state/runtimeMode';
import { stockCountText } from '../core/stockCount';
import { DataTimeLine } from './DataTimeLine';

interface InChatOnboardingProps {
  greetingTitle: string;
  dataAsOf?: string;
  dataBuiltAt?: string;
  runtime: RuntimeModeSnapshot;
  /** What suits this device best. The person's own choice may differ and is the one that is selected. */
  recommendedPreset: ModelPresetId;
  cachedMap: Partial<Record<ModelPresetId, boolean>>;
  nifty?: IndexEntry;
  bankNifty?: IndexEntry;
  starters: { label: string; prompt: string; badge: string }[];
  /** The watched stocks at the latest close. */
  watch?: React.ReactNode;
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
    tag: 'Balanced',
    pitch: 'Good answers for its size. Needs a graphics chip',
  },
  {
    id: 'smollm2-135m',
    tag: 'Smallest',
    pitch: 'For mobile data, or an older phone or computer. Simpler answers',
  },
  {
    id: 'gemma4-e2b',
    tag: 'Fullest answers',
    pitch: 'Google’s model. For a computer with a good graphics chip',
  },
  {
    id: CPU_MODEL_PRESET,
    tag: 'No graphics chip',
    pitch: 'Runs on the processor, for devices without WebGPU',
  },
];

export const InChatOnboarding: React.FC<InChatOnboardingProps> = ({
  greetingTitle,
  dataAsOf,
  dataBuiltAt,
  runtime,
  recommendedPreset,
  cachedMap,
  nifty,
  bankNifty,
  starters,
  watch,
  bareMinimumChosen,
  onSelectDefaultPreset,
  onDownloadOrLoadModel,
  onContinueWithoutAi,
  onOpenModels,
  onOpenProfile,
  onRunQuery,
}) => {
  // Until the person picks one it follows the recommendation, which is settled only after the device has been checked.
  const [picked, setPicked] = useState<ModelPresetId | null>(null);
  const pickedPreset = picked ?? runtime.defaultPreset.id;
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
        {dataAsOf && <DataTimeLine asOf={dataAsOf} builtAt={dataBuiltAt} />}
      </div>

      {/* Greeting + Clear Private Finance AI Framing */}
      <div>
        <h1 className="kp-home-title">{greetingTitle}</h1>
        <p className="kp-home-sub">
          Prices, charts and plain answers on {stockCountText()} NSE and BSE stocks, IPOs and funds, worked out in your browser. Type a question, a stock or a /command.
        </p>
      </div>

      {watch}

      {/* Formal State-Machine Onboarding & Mode Card (Everything Inside Chat!) */}
      <section className="kp-onboard-card" aria-label="What works now, and the optional AI model">
        <div className="kp-onboard-card-head">
          <div style={{ minWidth: 0 }}>
            <div className="kp-onboard-kicker">
              <span className={`kp-dot ${runtime.isAiActive ? 'up' : runtime.tone === 'amber' ? 'warn' : 'blue'}`} />
              <span>
                {runtime.modeFamily === 'full_local_ai'
                  ? 'AI MODEL RUNNING'
                  : runtime.modeFamily === 'loading_ai'
                    ? 'AI MODEL ON ITS WAY'
                    : 'READY TO USE'}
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

        {/* What works now, and what an AI model adds */}
        {!runtime.isAiActive ? (
          <div className="kp-cap-split">
            <div className="kp-cap-col ready">
              <div className="kp-cap-col-head">
                <CheckCircle2 size={13} className="tone-up" />
                <span>Works now</span>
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
                <span>An AI model would add</span>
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
              <strong>{runtime.activePreset.name}</strong> is running in your browser. Ask in your own words, or use a command.
            </span>
            <button type="button" className="kp-try-chip" style={{ marginLeft: 'auto' }} onClick={onOpenModels}>
              <Cpu size={12} /> Change model
            </button>
          </div>
        )}

        {/* The choice of a model, or none */}
        {!runtime.isAiActive && !runtime.isBusyLoading && (
          <div className="kp-onboard-models">
            <div className="kp-onboard-models-head">
              <span>AI model, optional. Downloaded once</span>
              <button type="button" className="kp-entity-link" style={{ fontSize: 11.5 }} onClick={onOpenModels}>
                Compare all 11 models →
              </button>
            </div>

            <div className="kp-model-pick-grid">
              {CURATED_PRESETS.filter((c) => (recommendedPreset === CPU_MODEL_PRESET ? !MODEL_PRESETS[c.id].requiresWebGpu : c.id !== CPU_MODEL_PRESET)).map((item) => {
                const spec = MODEL_PRESETS[item.id];
                const selected = pickedPreset === item.id;
                const cached = Boolean(cachedMap[item.id]);
                const recommended = item.id === recommendedPreset;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`kp-model-pick ${selected ? 'selected' : ''}`}
                    onClick={() => {
                      setPicked(item.id);
                      onSelectDefaultPreset(item.id);
                    }}
                  >
                    <div className="kp-model-pick-top">
                      <strong>{spec.shortName}</strong>
                      <span className={`kp-badge ${cached ? 'up' : recommended ? 'blue' : ''}`}>
                        {cached ? 'Saved' : recommended ? 'Recommended' : item.tag}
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
                    ? `Start ${chosenSpec.shortName}`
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
                <span>{bareMinimumChosen ? 'Going on without AI' : 'Go on without AI'}</span>
              </button>

              <button
                type="button"
                className="kp-try-chip"
                style={{ padding: '7px 11px', fontSize: 12 }}
                onClick={onOpenProfile}
              >
                <Sliders size={12} /> Your profile
              </button>
            </div>
          </div>
        )}

        {/* First things to open */}
        <div className="kp-onboard-quick-links">
          <button type="button" className="kp-try-chip" onClick={() => onRunQuery('/ipo')}>
            <Sparkles size={12} className="tone-blue" /> IPOs
          </button>
          <button type="button" className="kp-try-chip" onClick={() => onRunQuery('/anomalies')}>
            <Radar size={12} className="tone-up" /> What is unusual today
          </button>
          <button type="button" className="kp-try-chip" onClick={() => onRunQuery('/ace')}>
            <BookOpen size={12} className="tone-violet" /> Rules the chat follows
          </button>
          <button type="button" className="kp-try-chip" onClick={() => onRunQuery('/learn')}>
            <BookOpen size={12} className="tone-up" /> Strategies explained
          </button>
          <button type="button" className="kp-try-chip" onClick={() => onRunQuery('/sync')}>
            <Zap size={12} /> How fresh the data is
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
