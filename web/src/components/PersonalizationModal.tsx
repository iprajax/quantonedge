import React, { useState } from 'react';
import { Brain, CheckCircle2, Cpu, Download, Plus, Sliders, Sparkles, ThumbsDown, ThumbsUp, Trash2, X, Zap } from 'lucide-react';
import type { MemoryBullet, PersonaId, PersonalizationProfile, RiskStyle, ThemeMode } from '../types';
import { PERSONAS } from '../core/personalization';
import {
  ACE_SECTION_LABELS,
  type AceDeltaOp,
  type AcePlaybookState,
  type AceSection,
} from '../core/acePlaybook';
import { type LlmStatus, type ModelPresetId, type WebGpuProbe } from '../ai/litertEngine';
import type { RuntimeModeSnapshot } from '../state/runtimeMode';
import { ModelCatalogList } from './ModelCatalogList';
import { useDialog } from './useDialog';
import { ALGO_COUNT } from '../core/algoCount';
import { track } from '../core/telemetry';
import { stockCountText } from '../core/stockCount';

interface PersonalizationModalProps {
  initialTab?: 'profile' | 'ace' | 'ai';
  profile: PersonalizationProfile;
  memories: MemoryBullet[];
  acePlaybook?: AcePlaybookState;
  onCurateAce?: (deltas: AceDeltaOp[]) => void;
  onResetAce?: () => void;
  themeMode: ThemeMode;
  gpuProbe: WebGpuProbe | null;
  llmStatus: LlmStatus;
  runtimeMode?: RuntimeModeSnapshot;
  activePreset: ModelPresetId;
  onSelectPreset: (preset: ModelPresetId) => void;
  onUpdateProfile: (next: PersonalizationProfile) => void;
  onAddMemory: (text: string) => void;
  onDeleteMemory: (id: string) => void;
  onThemeMode: (mode: ThemeMode) => void;
  onLoadModel: (preset: ModelPresetId, file?: File) => void;
  onUnloadModel: () => void;
  onClearAllChats?: () => void;
  onClose: () => void;
}

const SECTORS = ['IT', 'Banking', 'Auto', 'Pharma', 'FMCG', 'Energy', 'Metals', 'Infra', 'Consumer'];

export const PersonalizationModal: React.FC<PersonalizationModalProps> = ({
  initialTab = 'profile',
  profile,
  memories,
  acePlaybook,
  onCurateAce,
  onResetAce,
  themeMode,
  gpuProbe,
  llmStatus,
  runtimeMode,
  activePreset,
  onSelectPreset,
  onUpdateProfile,
  onAddMemory,
  onDeleteMemory,
  onThemeMode,
  onLoadModel,
  onUnloadModel,
  onClearAllChats,
  onClose,
}) => {
  const [tab, setTab] = useState<'profile' | 'ace' | 'ai'>(initialTab);
  const [draft, setDraft] = useState<PersonalizationProfile>(profile);
  const [newMem, setNewMem] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [selectedPreset, setSelectedPreset] = useState<ModelPresetId>(activePreset);
  const [aceFilter, setAceFilter] = useState<AceSection | 'ALL'>('ALL');
  const [newRuleSection, setNewRuleSection] = useState<AceSection>('TOOL_ROUTING');
  const [newRuleContent, setNewRuleContent] = useState('');
  const [newRuleTrigger, setNewRuleTrigger] = useState('stock');
  const [newRuleTool, setNewRuleTool] = useState('/dcf');

  const box = useDialog('Personalization and AI settings');

  const toggleSector = (sec: string) => {
    const has = draft.preferredSectors.includes(sec);
    const next = has ? draft.preferredSectors.filter((s) => s !== sec) : [...draft.preferredSectors, sec];
    setDraft({ ...draft, preferredSectors: next });
  };

  const saveProfile = () => {
    onUpdateProfile({ ...draft, onboarded: true });
    onClose();
  };

  return (
    <div className="kp-modal-backdrop" onClick={onClose}>
      <div {...box} className="kp-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="kp-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Sliders size={17} className="tone-blue" />
            <div>
              <div className="kp-modal-title">Personalization &amp; On-Device AI</div>
              <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                100% browser-local storage · Zero backend · Never uploaded anywhere
              </div>
            </div>
          </div>
          <button type="button" className="kp-icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '10px 18px 0', borderBottom: '1px solid var(--kp-hairline)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={`kp-tab-btn ${tab === 'profile' ? 'active' : ''}`} onClick={() => setTab('profile')}>
            <Sliders size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            Profile &amp; Notes
          </button>
          <button type="button" className={`kp-tab-btn ${tab === 'ace' ? 'active' : ''}`} onClick={() => setTab('ace')}>
            <Brain size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            ACE Playbook ({acePlaybook?.bullets.length || 0})
          </button>
          <button type="button" className={`kp-tab-btn ${tab === 'ai' ? 'active' : ''}`} onClick={() => setTab('ai')}>
            <Cpu size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            AI Models (11) &amp; Theme
          </button>
        </div>

        <div className="kp-modal-body">
          {tab === 'profile' && (
            <>
              <div className="kp-field-grid">
                <label className="kp-field">
                  <span>Your First Name</span>
                  <input
                    value={draft.name}
                    placeholder="What should we call you?"
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                </label>

                <label className="kp-field">
                  <span>Default Persona</span>
                  <select
                    value={draft.persona}
                    onChange={(e) => setDraft({ ...draft, persona: e.target.value as PersonaId })}
                  >
                    {Object.values(PERSONAS).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} — {p.tagline}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="kp-field">
                  <span>Risk Profile</span>
                  <select
                    value={draft.riskStyle}
                    onChange={(e) => setDraft({ ...draft, riskStyle: e.target.value as RiskStyle })}
                  >
                    <option value="conservative">Conservative (Capital protection)</option>
                    <option value="balanced">Balanced (Core compounder)</option>
                    <option value="growth">Growth (High equity tolerance)</option>
                    <option value="trader">Active Trader (Momentum & F&O)</option>
                  </select>
                </label>

                <label className="kp-field">
                  <span>Age (Equity Glidepath)</span>
                  <input
                    type="number"
                    min={18}
                    max={85}
                    value={draft.age}
                    onChange={(e) => setDraft({ ...draft, age: Number(e.target.value) || 34 })}
                  />
                </label>

                <label className="kp-field">
                  <span>Horizon (Years)</span>
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={draft.horizonYears}
                    onChange={(e) => setDraft({ ...draft, horizonYears: Number(e.target.value) || 10 })}
                  />
                </label>

                <label className="kp-field">
                  <span>Income Tax Slab</span>
                  <select
                    value={draft.taxSlab}
                    onChange={(e) => setDraft({ ...draft, taxSlab: Number(e.target.value) as 10 | 20 | 30 })}
                  >
                    <option value={10}>10% Slab</option>
                    <option value={20}>20% Slab</option>
                    <option value={30}>30% Slab</option>
                  </select>
                </label>

                <label className="kp-field">
                  <span>Monthly SIP (₹)</span>
                  <input
                    type="number"
                    min={500}
                    step={1000}
                    value={draft.monthlySip}
                    onChange={(e) => setDraft({ ...draft, monthlySip: Number(e.target.value) || 25000 })}
                  />
                </label>

                <label className="kp-field">
                  <span>Monthly Living Expense (₹ · FIRE)</span>
                  <input
                    type="number"
                    min={10000}
                    step={5000}
                    value={draft.monthlyExpense}
                    onChange={(e) => setDraft({ ...draft, monthlyExpense: Number(e.target.value) || 100000 })}
                  />
                </label>
              </div>

              <div>
                <div className="kp-block-title">Focus Sectors (Adapts Home Starters & Context)</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {SECTORS.map((sec) => {
                    const active = draft.preferredSectors.includes(sec);
                    return (
                      <button
                        key={sec}
                        type="button"
                        className={`kp-pill ${active ? 'nav' : ''}`}
                        onClick={() => toggleSector(sec)}
                      >
                        {sec}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="kp-field">
                <span>Custom Chat Instructions (Applied to Local Browser AI)</span>
                <textarea
                  rows={2}
                  value={draft.customInstructions}
                  placeholder="e.g. Always show post-tax yields at 30% slab and highlight drawdown risk first."
                  onChange={(e) => setDraft({ ...draft, customInstructions: e.target.value })}
                />
              </label>

              <div>
                <div className="kp-block-title">Chat Memory ({memories.length} Saved On-Device)</div>
                <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                  <input
                    value={newMem}
                    onChange={(e) => setNewMem(e.target.value)}
                    placeholder="Add a memory (e.g. Prefer direct index funds over thematic NFOs)..."
                    style={{
                      flex: 1,
                      padding: '8px 11px',
                      borderRadius: 10,
                      border: '1px solid var(--kp-hairline-strong)',
                      background: 'var(--kp-bg-subtle)',
                      fontSize: 12.5,
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newMem.trim()) {
                        onAddMemory(newMem.trim());
                        setNewMem('');
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="kp-primary-btn"
                    onClick={() => {
                      if (newMem.trim()) {
                        onAddMemory(newMem.trim());
                        setNewMem('');
                      }
                    }}
                  >
                    <Plus size={14} /> Add
                  </button>
                </div>
                {memories.length > 0 ? (
                  <div className="kp-rows-list">
                    {memories.map((m) => (
                      <div key={m.id} className="kp-row-item" style={{ cursor: 'default' }}>
                        <div style={{ fontSize: 12.5 }}>
                          {m.text}{' '}
                          <span className="kp-badge" style={{ marginLeft: 6 }}>
                            {m.source}
                          </span>
                        </div>
                        <button type="button" className="kp-icon-mini" onClick={() => onDeleteMemory(m.id)} aria-label="Delete memory">
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="kp-note">
                    Mention your age, SIP, tax slab, or risk style naturally in chat (e.g. &ldquo;I am 35, in the 30% tax slab&rdquo;) and QuantOnEdge will remember it locally.
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {onClearAllChats ? (
                  <button
                    type="button"
                    className="kp-subtle-btn"
                    onClick={() => {
                      onClearAllChats();
                      onClose();
                    }}
                  >
                    <Trash2 size={13} /> Clear All Saved Chats
                  </button>
                ) : (
                  <span />
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="kp-subtle-btn" onClick={onClose}>
                    Cancel
                  </button>
                  <button type="button" className="kp-primary-btn" onClick={saveProfile}>
                    Save Personalization
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'ace' && acePlaybook && (
            <>
              <div className="kp-verdict">
                <div className="kp-verdict-head">
                  <div className="kp-verdict-title">ACE — Agentic Context Engineering Playbook</div>
                  <span className="kp-badge up">Generator → Reflector → Curator</span>
                </div>
                <div className="kp-verdict-summary">
                  Structured evolving context bullets learned from your 👍 Likes, 👎 Dislikes &amp; chat tool rewires. Uses incremental delta curation + deduplication to prevent brevity bias and context collapse — stored 100% in your browser.
                </div>
              </div>

              <div className="kp-stats-row tabular" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                <div className="kp-cap-col">
                  <div style={{ fontSize: 10.5, color: 'var(--kp-text-3)' }}>Playbook Bullets</div>
                  <strong style={{ fontSize: 16 }}>{acePlaybook.bullets.length}</strong>
                </div>
                <div className="kp-cap-col ready">
                  <div style={{ fontSize: 10.5, color: 'var(--kp-text-3)' }}>+Helpful Votes</div>
                  <strong className="tone-up" style={{ fontSize: 16 }}>
                    +{acePlaybook.bullets.reduce((a, b) => a + b.helpful, 0)}
                  </strong>
                </div>
                <div className="kp-cap-col">
                  <div style={{ fontSize: 10.5, color: 'var(--kp-text-3)' }}>Reflections</div>
                  <strong className="tone-blue" style={{ fontSize: 16 }}>{acePlaybook.reflectionsCount}</strong>
                </div>
                <div className="kp-cap-col optional">
                  <div style={{ fontSize: 10.5, color: 'var(--kp-text-3)' }}>Tool Rewires</div>
                  <strong className="tone-violet" style={{ fontSize: 16 }}>
                    {acePlaybook.bullets.filter((b) => b.rewireTools?.length).length}
                  </strong>
                </div>
              </div>

              {/* Add New Playbook Bullet / Executable Tool Rewire Rule */}
              {onCurateAce && (
                <div className="kp-onboard-card" style={{ padding: 12, gap: 9 }}>
                  <div style={{ fontSize: 12, fontWeight: 700 }}>Curate New Playbook Bullet or Tool-Rewiring Rule</div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <select
                      value={newRuleSection}
                      onChange={(e) => setNewRuleSection(e.target.value as AceSection)}
                      style={{ padding: '7px 10px', borderRadius: 9, border: '1px solid var(--kp-hairline-strong)', background: 'var(--kp-well)', fontSize: 12 }}
                    >
                      {(Object.keys(ACE_SECTION_LABELS) as AceSection[]).map((sec) => (
                        <option key={sec} value={sec}>
                          {ACE_SECTION_LABELS[sec]}
                        </option>
                      ))}
                    </select>
                    {newRuleSection === 'TOOL_ROUTING' && (
                      <>
                        <select
                          value={newRuleTrigger}
                          onChange={(e) => setNewRuleTrigger(e.target.value)}
                          style={{ padding: '7px 10px', borderRadius: 9, border: '1px solid var(--kp-hairline-strong)', background: 'var(--kp-well)', fontSize: 12 }}
                        >
                          <option value="stock">When checking a stock</option>
                          <option value="ipo">When checking an IPO</option>
                          <option value="sector">When checking a sector</option>
                        </select>
                        <input
                          value={newRuleTool}
                          onChange={(e) => setNewRuleTool(e.target.value)}
                          placeholder="/dcf"
                          style={{ width: 110, padding: '7px 10px', borderRadius: 9, border: '1px solid var(--kp-hairline-strong)', background: 'var(--kp-well)', fontSize: 12 }}
                        />
                      </>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      value={newRuleContent}
                      onChange={(e) => setNewRuleContent(e.target.value)}
                      placeholder="e.g. Always check 52W drawdown and F-Score before rating any midcap..."
                      style={{ flex: 1, padding: '8px 11px', borderRadius: 10, border: '1px solid var(--kp-hairline-strong)', background: 'var(--kp-well)', fontSize: 12.5 }}
                    />
                    <button
                      type="button"
                      className="kp-primary-btn"
                      onClick={() => {
                        const txt = newRuleContent.trim() || (newRuleSection === 'TOOL_ROUTING' ? `Always chain ${newRuleTool} when checking ${newRuleTrigger} queries.` : '');
                        if (!txt) return;
                        onCurateAce([
                          {
                            op: 'ADD',
                            section: newRuleSection,
                            content: txt,
                            rewireTrigger: newRuleSection === 'TOOL_ROUTING' ? newRuleTrigger : undefined,
                            rewireTools: newRuleSection === 'TOOL_ROUTING' && newRuleTool.trim() ? [newRuleTool.trim()] : undefined,
                            source: 'user_rewire',
                            reason: 'Manually curated by user in Settings',
                          },
                        ]);
                        track('ace_studio_action', { action: 'curate_rule', section: newRuleSection });
                        setNewRuleContent('');
                        setStatusMsg('Curated new bullet into ACE Playbook.');
                      }}
                    >
                      <Plus size={13} /> Curate
                    </button>
                  </div>
                </div>
              )}

              {/* Filterable Evolving Bullets */}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {(['ALL', ...(Object.keys(ACE_SECTION_LABELS) as AceSection[])] as const).map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`kp-stage-tab ${aceFilter === sec ? 'active' : ''}`}
                    style={{ fontSize: 11, padding: '3px 10px' }}
                    onClick={() => setAceFilter(sec)}
                  >
                    {sec === 'ALL' ? `All (${acePlaybook.bullets.length})` : ACE_SECTION_LABELS[sec]}
                  </button>
                ))}
              </div>

              <div className="kp-rows-list">
                {acePlaybook.bullets
                  .filter((b) => aceFilter === 'ALL' || b.section === aceFilter)
                  .map((b) => (
                    <div key={b.id} className="kp-row-item" style={{ cursor: 'default', alignItems: 'flex-start', gap: 10 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 3 }}>
                          <span className="kp-badge blue">{ACE_SECTION_LABELS[b.section]}</span>
                          {b.rewireTools?.length ? (
                            <span className="kp-badge violet mono">Rewire: {b.rewireTools.join(' + ')}</span>
                          ) : null}
                          <span className="tabular" style={{ fontSize: 10.5, color: 'var(--kp-text-3)' }}>
                            +{b.helpful} / -{b.harmful} · {b.source}
                          </span>
                        </div>
                        <div style={{ fontSize: 12.5, color: 'var(--kp-text)', lineHeight: 1.45 }}>{b.content}</div>
                      </div>
                      {onCurateAce && (
                        <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                          <button
                            type="button"
                            className="kp-icon-mini"
                            title="Mark helpful (+1)"
                            onClick={() => onCurateAce([{ op: 'INCREMENT_HELPFUL', bulletId: b.id, reason: 'Manual upvote' }])}
                          >
                            <ThumbsUp size={12} className="tone-up" />
                          </button>
                          <button
                            type="button"
                            className="kp-icon-mini"
                            title="Mark harmful (+1)"
                            onClick={() => onCurateAce([{ op: 'INCREMENT_HARMFUL', bulletId: b.id, reason: 'Manual downvote' }])}
                          >
                            <ThumbsDown size={12} className="tone-warn" />
                          </button>
                          <button
                            type="button"
                            className="kp-icon-mini"
                            title="Remove this rule"
                            aria-label="Remove this rule"
                            onClick={() => onCurateAce([{ op: 'PRUNE', bulletId: b.id, reason: 'Pruned by user' }])}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
              </div>

              {onResetAce && (
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="button" className="kp-subtle-btn" onClick={onResetAce}>
                    Reset Playbook to Defaults
                  </button>
                </div>
              )}
              {statusMsg && <div className="kp-note tone-up">{statusMsg}</div>}
            </>
          )}

          {tab === 'ai' && (
            <>
              {runtimeMode && (
                <div className="kp-onboard-card" style={{ marginBottom: 4 }}>
                  <div className="kp-onboard-card-head">
                    <div style={{ minWidth: 0 }}>
                      <div className="kp-onboard-kicker">
                        <span className={`kp-dot ${runtimeMode.isAiActive ? 'up' : runtimeMode.tone === 'amber' ? 'warn' : 'blue'}`} />
                        <span>ACTIVE RUNTIME MODE · {runtimeMode.mode}</span>
                      </div>
                      <div className="kp-onboard-headline" style={{ fontSize: 15.5 }}>
                        {runtimeMode.sidebarTitle} — {runtimeMode.sidebarSub}
                      </div>
                      <div className="kp-onboard-summary" style={{ marginTop: 4 }}>
                        Default model: <strong>{runtimeMode.defaultPreset.name}</strong> ({runtimeMode.defaultPreset.sizeLabel}). Local AI is 100% optional — you can run in Instant Desk Mode (0 MB) anytime.
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                      {runtimeMode.isAiActive ? (
                        <button type="button" className="kp-subtle-btn" onClick={onUnloadModel}>
                          <Zap size={12} /> Switch to Instant Desk (Unload)
                        </button>
                      ) : !runtimeMode.isBusyLoading ? (
                        <button
                          type="button"
                          className="kp-primary-btn"
                          onClick={() => onLoadModel(runtimeMode.defaultPreset.id)}
                        >
                          <Download size={12} /> {runtimeMode.mode === 'MODEL_CACHED_STANDBY' ? 'Load Default AI' : `Download ${runtimeMode.defaultPreset.shortName}`}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="kp-cap-split" style={{ marginTop: 8 }}>
                    <div className="kp-cap-col ready">
                      <div className="kp-cap-col-head">
                        <CheckCircle2 size={12} className="tone-up" />
                        <span>Always Active (Instant Desk · 0 MB)</span>
                      </div>
                      <ul>
                        <li>{stockCountText()} NSE/BSE stocks, {ALGO_COUNT} anomaly algos, IPO valuation desk, 500 screens &amp; every chart</li>
                        <li>25 learning playbooks, comparisons, DCF, FII/DII OI &amp; tax math</li>
                      </ul>
                    </div>
                    <div className="kp-cap-col optional">
                      <div className="kp-cap-col-head">
                        <Sparkles size={12} className="tone-violet" />
                        <span>Added by Local Browser AI ({runtimeMode.isAiActive ? 'Active' : 'Optional'})</span>
                      </div>
                      <ul>
                        <li>Freeform finance Q&amp;A, plain-English tutoring &amp; memory-aware replies</li>
                        <li>AI-chosen anomaly scans with NumberGuard grounding (0 bytes sent)</li>
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              <div>
                <div className="kp-block-title">Appearance Theme</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                  {(['dark', 'light', 'system'] as ThemeMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`kp-subtle-btn ${themeMode === m ? 'kp-pill nav' : ''}`}
                      onClick={() => onThemeMode(m)}
                      style={{ textTransform: 'capitalize', padding: 10 }}
                    >
                      {m === 'dark' ? 'Executive Slate (Dark)' : m === 'light' ? 'Executive Paper (Light)' : 'Match System'}
                    </button>
                  ))}
                </div>
              </div>

              <ModelCatalogList
                selectedPreset={selectedPreset}
                onSelectPreset={(id) => {
                  setSelectedPreset(id);
                  onSelectPreset(id);
                }}
                gpuProbe={gpuProbe}
                llmStatus={llmStatus}
                onLoadModel={onLoadModel}
                onUnloadModel={onUnloadModel}
                onNotice={setStatusMsg}
              />
              {statusMsg && <div className="kp-note tone-up">{statusMsg}</div>}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
