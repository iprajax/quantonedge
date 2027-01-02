import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  ExternalLink,
  Play,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  MODEL_PRESETS,
  MODEL_PRESET_LIST,
  clearCachedModels,
  deleteCachedModel,
  getAutoReuseDefault,
  getCachedModelMap,
  litertEngine,
  setAutoReuseDefault,
  setSavedDefaultPreset,
  type LlmStatus,
  type ModelPreset,
  type ModelPresetId,
  type WebGpuProbe,
} from '../ai/litertEngine';

interface ModelCatalogListProps {
  selectedPreset: ModelPresetId;
  onSelectPreset: (id: ModelPresetId) => void;
  gpuProbe: WebGpuProbe | null;
  llmStatus: LlmStatus;
  onLoadModel: (preset: ModelPresetId, file?: File) => void;
  onUnloadModel: () => void;
  onNotice?: (msg: string) => void;
}

type ModelFilter = 'all' | 'downloaded' | 'strong' | 'reasoning' | 'wasm';

const SignalBars: React.FC<{ bars: 1 | 2 | 3 | 4; quality: ModelPreset['quality'] }> = ({ bars, quality }) => {
  const tone = quality === 'Strong' ? 'up' : quality === 'Okay' ? 'warn' : 'down';
  return (
    <span className={`kp-sig-bars ${tone}`} aria-hidden="true">
      {[1, 2, 3, 4].map((n) => (
        <span key={n} className={`kp-sig-bar h${n} ${n <= bars ? 'on' : ''}`} />
      ))}
    </span>
  );
};

export const ModelCatalogList: React.FC<ModelCatalogListProps> = ({
  selectedPreset,
  onSelectPreset,
  gpuProbe,
  llmStatus,
  onLoadModel,
  onUnloadModel,
  onNotice,
}) => {
  const [filter, setFilter] = useState<ModelFilter>('all');
  const [cachedMap, setCachedMap] = useState<Partial<Record<ModelPresetId, boolean>>>({});
  const [expandedId, setExpandedId] = useState<ModelPresetId | null>(null);
  const [autoReuse, setAutoReuse] = useState<boolean>(() => getAutoReuseDefault());
  const localFileRef = useRef<HTMLInputElement | null>(null);

  const refreshCached = () => {
    getCachedModelMap().then((m) => setCachedMap(m));
  };

  useEffect(() => {
    refreshCached();
  }, [llmStatus]);

  const downloadedCount = useMemo(
    () => MODEL_PRESET_LIST.filter((m) => Boolean(cachedMap[m.id])).length,
    [cachedMap],
  );

  const filteredModels = useMemo(() => {
    return MODEL_PRESET_LIST.filter((m) => {
      if (filter === 'downloaded') return Boolean(cachedMap[m.id]);
      if (filter === 'strong') return m.quality === 'Strong';
      if (filter === 'reasoning') return Boolean(m.reasoning);
      if (filter === 'wasm') return !m.requiresWebGpu;
      return true;
    });
  }, [filter, cachedMap]);

  const anyBusy =
    llmStatus.state === 'downloading' || llmStatus.state === 'compiling' || llmStatus.state === 'probing';

  const handleMakeDefault = (m: ModelPreset) => {
    onSelectPreset(m.id);
    setSavedDefaultPreset(m.id);
    onNotice?.(`Set ${m.name} as your default model.`);
  };

  const handleDownloadOnly = async (m: ModelPreset) => {
    const ok = await litertEngine.downloadToCache(m.id);
    refreshCached();
    if (ok) onNotice?.(`${m.name} is downloaded and kept in this browser.`);
  };

  const handleDeleteOne = async (m: ModelPreset) => {
    if (llmStatus.state === 'ready' && llmStatus.preset === m.id) {
      onUnloadModel();
    }
    await deleteCachedModel(m.id);
    refreshCached();
    onNotice?.(`Removed ${m.name} from this browser. The other models are still here.`);
  };

  const handleToggleAutoReuse = () => {
    const next = !autoReuse;
    setAutoReuse(next);
    setAutoReuseDefault(next);
    onNotice?.(next ? 'The default model will start by itself when you come back.' : 'Models start only when you press Start.');
  };

  const defaultSpec = MODEL_PRESETS[selectedPreset];
  const activeSpec = llmStatus.state === 'ready' ? MODEL_PRESETS[llmStatus.preset] : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Hardware & Multi-Model Summary Banner */}
      <div className="kp-verdict" style={{ padding: '12px 14px' }}>
        <div className="kp-verdict-head">
          <div className="kp-verdict-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <Cpu size={15} className="tone-blue" /> AI models · Default: {defaultSpec.name}
          </div>
          <span className={`kp-badge ${gpuProbe?.supported ? 'up' : 'blue'}`}>
            {gpuProbe?.supported ? 'Runs on the graphics chip' : 'Runs on the processor only'}
          </span>
        </div>
        <div className="kp-verdict-summary">
          Models are optional. A downloaded one is kept in this browser and runs on this device.{' '}
          <strong>Downloaded: {downloadedCount}/{MODEL_PRESET_LIST.length}</strong>
          {activeSpec ? ` · Running: ${activeSpec.name}` : ' · Running: none'}
          {gpuProbe?.supported ? ` · Graphics chip: ${gpuProbe.adapterName}` : ' · SmolLM2 360M and 135M run here; the others need a browser that can use the graphics chip (WebGPU)'}
        </div>
      </div>

      {/* Filter Pills */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {(
          [
            ['all', `All (${MODEL_PRESET_LIST.length})`],
            ['downloaded', `Downloaded (${downloadedCount})`],
            ['strong', `Strong (${MODEL_PRESET_LIST.filter((m) => m.quality === 'Strong').length})`],
            ['reasoning', `Reasoning (${MODEL_PRESET_LIST.filter((m) => m.reasoning).length})`],
            ['wasm', `Without a graphics chip (${MODEL_PRESET_LIST.filter((m) => !m.requiresWebGpu).length})`],
          ] as [ModelFilter, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`kp-stage-tab ${filter === id ? 'active' : ''}`}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Live Status Alerts */}
      {llmStatus.state === 'compiling' && <div className="kp-note tone-blue">{llmStatus.note}</div>}
      {llmStatus.state === 'error' && <div className="kp-note tone-down">{llmStatus.message}</div>}

      {/* Model Rows */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {filteredModels.map((m) => {
          const isDefault = selectedPreset === m.id;
          const isActive = llmStatus.state === 'ready' && llmStatus.preset === m.id;
          const isDownloading = llmStatus.state === 'downloading' && llmStatus.preset === m.id;
          const isCompiling = llmStatus.state === 'compiling' && llmStatus.preset === m.id;
          const isCached = Boolean(cachedMap[m.id]);
          const pct = isActive ? 100 : isDownloading ? llmStatus.pct : isCached ? 100 : 0;
          const blockedByGpu = m.requiresWebGpu && gpuProbe !== null && !gpuProbe.supported;
          const expanded = expandedId === m.id;
          const qualityTone = m.quality === 'Strong' ? 'tone-up' : m.quality === 'Okay' ? 'tone-warn' : 'tone-down';

          const statusText = isActive
            ? `Active (${llmStatus.device.toUpperCase()})`
            : isDownloading
              ? `${llmStatus.loadedMB} / ${llmStatus.totalMB || m.sizeMB} MB`
              : isCompiling
                ? 'Loading…'
                : isCached
                  ? 'Downloaded (cached)'
                  : 'Not downloaded';

          return (
            <div key={m.id} className={`kp-model-row ${isDefault || isActive ? 'selected' : ''}`}>
              <div className="kp-model-row-main">
                {/* Left: Make Default checkbox + Name + Size + Tags */}
                <div className="kp-model-col-name">
                  <button
                    type="button"
                    aria-label={`Set ${m.name} as default`}
                    title={isDefault ? 'Default model' : 'Click to make default'}
                    className={`kp-model-check ${isDefault ? 'checked' : ''}`}
                    onClick={() => handleMakeDefault(m)}
                  >
                    {isDefault && <Check size={12} />}
                  </button>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 13.5 }}>{m.name}</strong>
                      {isDefault && (
                        <span className="kp-badge up" style={{ fontSize: 10 }}>
                          Default
                        </span>
                      )}
                      {isActive && (
                        <span className="kp-badge blue" style={{ fontSize: 10 }}>
                          Active
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)', marginTop: 2 }} className="tabular">
                      {m.sizeLabel}
                    </div>
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 6 }}>
                      {m.tags.map((t) => (
                        <span key={t} className="kp-model-tag">
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Middle: Intelligence Signal Bars + Role */}
                <div className="kp-model-col-qual">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <SignalBars bars={m.qualityBars} quality={m.quality} />
                    <span className={qualityTone} style={{ fontWeight: 600, fontSize: 12.5 }}>
                      {m.quality}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)', marginTop: 2 }}>{m.roleLabel}</div>
                </div>

                {/* Right-Mid: Cache/Download Status + % + Details toggle */}
                <div className="kp-model-col-stat">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--kp-text-2)' }}>
                      <span
                        className={`kp-dot ${isActive ? 'up' : isDownloading || isCompiling ? 'blue' : isCached ? 'up' : ''}`}
                        style={!isActive && !isDownloading && !isCompiling && !isCached ? { background: 'var(--kp-text-3)' } : undefined}
                      />
                      {statusText}
                    </span>
                    <span className="tabular" style={{ fontSize: 12, color: 'var(--kp-text-3)', fontWeight: 600 }}>
                      {pct}%
                    </span>
                  </div>
                  <button
                    type="button"
                    className="kp-model-details-btn"
                    onClick={() => setExpandedId((cur) => (cur === m.id ? null : m.id))}
                  >
                    {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Details
                  </button>
                </div>

                {/* Actions: Download / Cache / Activate / Make Default / Delete */}
                <div className="kp-model-col-act" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  {!isDefault && (
                    <button
                      type="button"
                      className="kp-try-chip"
                      style={{ padding: '6px 9px', fontSize: 11 }}
                      title={`Make ${m.name} your default model`}
                      onClick={() => handleMakeDefault(m)}
                    >
                      <Star size={11} /> Default
                    </button>
                  )}

                  {isActive ? (
                    <button type="button" className="kp-try-chip" style={{ padding: '6px 11px', fontSize: 11.5 }} onClick={onUnloadModel}>
                      Unload
                    </button>
                  ) : isCached ? (
                    <>
                      <button
                        type="button"
                        className="kp-btn-primary"
                        style={{ padding: '6px 12px', fontSize: 11.5, whiteSpace: 'nowrap' }}
                        disabled={anyBusy || blockedByGpu}
                        onClick={() => onLoadModel(m.id)}
                      >
                        <Play size={11} /> Use Now
                      </button>
                      <button
                        type="button"
                        className="kp-icon-mini"
                        title={`Delete ${m.name} from browser cache`}
                        aria-label={`Delete ${m.name}`}
                        onClick={() => handleDeleteOne(m)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={isDefault ? 'kp-btn-primary' : 'kp-try-chip'}
                        style={{ padding: '6px 11px', fontSize: 11.5, whiteSpace: 'nowrap' }}
                        disabled={anyBusy || blockedByGpu}
                        title={blockedByGpu ? 'Requires WebGPU — SmolLM2 360M and 135M run without it' : `Download & activate ${m.name}`}
                        onClick={() => onLoadModel(m.id)}
                      >
                        <Download size={11} /> {isDownloading ? `${pct}%` : 'Download & Use'}
                      </button>
                      {!blockedByGpu && !isDownloading && (
                        <button
                          type="button"
                          className="kp-try-chip"
                          style={{ padding: '6px 9px', fontSize: 11, whiteSpace: 'nowrap' }}
                          disabled={anyBusy}
                          title={`Download ${m.name} to cache without switching active model`}
                          onClick={() => handleDownloadOnly(m)}
                        >
                          Cache
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {isDownloading && (
                <div className="kp-progress-track" style={{ marginTop: 8 }}>
                  <div className="kp-progress-fill" style={{ width: `${pct}%` }} />
                </div>
              )}

              {expanded && (
                <div className="kp-model-details-panel">
                  <div style={{ fontSize: 12, color: 'var(--kp-text-2)' }}>{m.recommendedFor}</div>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 11.5, color: 'var(--kp-text-3)', marginTop: 6 }}>
                    <span>
                      Engine:{' '}
                      <strong style={{ color: 'var(--kp-text-2)' }}>
                        {m.runtime === 'litert' ? 'LiteRT-LM WebGPU' : 'Transformers.js v4 ONNX'}
                      </strong>
                    </span>
                    <span>
                      Quant: <strong className="mono" style={{ color: 'var(--kp-text-2)' }}>{m.quant}</strong>
                    </span>
                    <a
                      href={m.hfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mono"
                      style={{ color: 'var(--kp-accent)', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none' }}
                    >
                      {m.repoId} <ExternalLink size={11} />
                    </a>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {!filteredModels.length && (
          <div className="kp-note">No downloaded models cached yet — click &ldquo;Download &amp; Use&rdquo; or &ldquo;Cache&rdquo; on any model under All (11).</div>
        )}
      </div>

      {/* Bottom Controls: Auto-Reuse Default + Local File Upload + Clear All Cache */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
          paddingTop: 6,
          borderTop: '1px solid var(--kp-hairline)',
        }}
      >
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--kp-text-2)', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={autoReuse}
            onChange={handleToggleAutoReuse}
            style={{ accentColor: 'var(--kp-lime)', width: 15, height: 15, cursor: 'pointer' }}
          />
          Reuse my downloaded default when I return
        </label>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            ref={localFileRef}
            type="file"
            accept=".litertlm,.task,.bin"
            hidden
            onChange={(ev) => {
              const f = ev.target.files?.[0];
              if (f) onLoadModel('gemma4-e2b', f);
              ev.target.value = '';
            }}
          />
          <button
            type="button"
            className="kp-subtle-btn"
            disabled={!gpuProbe?.supported || anyBusy}
            onClick={() => localFileRef.current?.click()}
          >
            <Upload size={13} /> Load Local .litertlm
          </button>
          <button
            type="button"
            className="kp-subtle-btn"
            onClick={async () => {
              await clearCachedModels();
              setCachedMap({});
              onNotice?.('Cleared all cached on-edge models from browser storage.');
            }}
          >
            <Trash2 size={13} /> Clear All Cache
          </button>
        </div>
      </div>
    </div>
  );
};
