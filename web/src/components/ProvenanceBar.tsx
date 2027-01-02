import React from 'react';
import {
  AlertTriangle,
  Archive,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  Database,
  Globe,
  HelpCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { AnswerOrigin, AnswerProvenance } from '../types';
import {
  SYNC_SETTLED_MS,
  describeDataFreshness,
  formatIstTimestamp,
  readSyncStatus,
  subscribeSyncStatus,
} from '../core/marketRefresher';
import {
  formatCompactIst,
  parseIsoMs,
  resolveProvenanceState,
  viewFromProvenance,
  type ProvenanceStateId,
} from '../state/provenanceState';

/**
 * Defensively normalizes any persisted or legacy AnswerProvenance object so older chats
 * in localStorage never crash and always project cleanly through the 7-state machine.
 */
export function normalizeProvenance(raw: Partial<AnswerProvenance> | undefined | null, fallbackTs?: number): AnswerProvenance {
  const origin: AnswerOrigin =
    raw?.origin === 'live_web' || raw?.origin === 'llm' || raw?.origin === 'hybrid' || raw?.origin === 'dataset'
      ? raw.origin
      : 'dataset';
  const dataDate = typeof raw?.dataDate === 'string' && raw.dataDate.trim() ? raw.dataDate.trim() : 'unknown date';
  const isLive = origin === 'live_web';
  const fresh = describeDataFreshness(dataDate);
  const isLatest = typeof raw?.isLatest === 'boolean' ? raw.isLatest : isLive || fresh.fresh;
  const computedAtMs = typeof raw?.computedAtMs === 'number' && Number.isFinite(raw.computedAtMs) ? raw.computedAtMs : fallbackTs;
  const answeredAtIst =
    typeof raw?.answeredAtIst === 'string' && raw.answeredAtIst.trim()
      ? raw.answeredAtIst.trim()
      : formatIstTimestamp(computedAtMs || Date.now());
  const pulledFrom =
    typeof raw?.pulledFrom === 'string' && raw.pulledFrom.trim()
      ? raw.pulledFrom.trim()
      : isLive
        ? 'Live Public Market APIs'
        : origin === 'llm'
          ? 'On-Device Browser AI Model'
          : origin === 'hybrid'
            ? 'Synced 3-Year NSE & BSE Panel + On-Device AI'
            : 'Synced 3-Year NSE & BSE Panel (market_panel.json)';
  const syncedAtMs = raw?.syncedAtMs ?? parseIsoMs(raw?.syncedAtIso);
  const view = resolveProvenanceState({
    origin,
    isArchived: /archived/i.test(`${raw?.originLabel || ''} ${pulledFrom}`),
    dataDate,
    syncedAtMs,
    syncedAtIst: raw?.syncedAtIst,
    computedAtMs,
    answeredAtIst,
    ms: raw?.ms,
    pulledFrom,
    originLabel: raw?.originLabel,
    isLatestOverride: isLatest,
  });

  return {
    origin,
    originLabel:
      raw?.originLabel ||
      (isLive ? 'Fetched just now' : origin === 'llm' ? 'AI model' : origin === 'hybrid' ? 'Data + AI model' : 'Prices and lists saved on this website'),
    connectivity: view.connectivity,
    dataAgeLabel: raw?.dataAgeLabel || view.dataAgeText,
    syncedAtMs,
    syncedAtIso: raw?.syncedAtIso,
    syncedAtIst: raw?.syncedAtIst || (syncedAtMs ? formatIstTimestamp(syncedAtMs) : undefined),
    computedAtMs,
    pulledFrom,
    dataDate,
    panelAsOf: raw?.panelAsOf,
    answeredAtIst,
    isLatest: view.isLatest,
    freshnessBadge:
      typeof raw?.freshnessBadge === 'string' && raw.freshnessBadge.trim()
        ? raw.freshnessBadge.trim()
        : view.topRightBadge,
    dataFreshness: raw?.dataFreshness || fresh.label,
    modelUsed: typeof raw?.modelUsed === 'string' && raw.modelUsed ? raw.modelUsed : 'QuantOnEdge Desk Engine',
    command: raw?.command,
    entities: Array.isArray(raw?.entities) ? raw.entities : undefined,
    steps: Array.isArray(raw?.steps) ? raw.steps : [],
    sources: Array.isArray(raw?.sources) ? raw.sources : [],
    pillsReason: raw?.pillsReason,
    privacyNote: raw?.privacyNote || 'Worked out in your browser',
    groundingNote: raw?.groundingNote,
    ms: raw?.ms,
  };
}

/**
 * App-wide sync verdict for a card: once any card (or the background loop) has checked for a newer
 * snapshot, no other card asks for a sync again until that check is older than SYNC_SETTLED_MS.
 */
function useSettledSyncNote({ dataDate, panelAsOf = dataDate }: AnswerProvenance, state: ProvenanceStateId): string | null {
  const sync = React.useSyncExternalStore(subscribeSyncStatus, readSyncStatus, () => null);
  // A recorded filing does not change with a sync, so it never asks for one.
  if (state === 'OFFLINE_ARCHIVED_PACK') return 'Nothing newer on the website';
  if (!sync) return null;
  if (sync.panelAsOf && sync.panelAsOf > panelAsOf) return `Newer data loaded (${sync.panelAsOf}) · re-run`;
  if (Date.now() - sync.checkedAt > SYNC_SETTLED_MS) return null;
  return `Checked ${formatCompactIst(sync.checkedAt)} · no newer close yet`;
}

function stateModeIcon(state: ProvenanceStateId): React.ReactNode {
  switch (state) {
    case 'ONLINE_LIVE':
      return <Wifi size={10} />;
    case 'OFFLINE_ARCHIVED_PACK':
      return <Archive size={10} />;
    case 'OFFLINE_LLM_ONLY':
      return <Cpu size={10} />;
    case 'OFFLINE_HYBRID_FRESH':
    case 'OFFLINE_HYBRID_STALE':
      return <Sparkles size={10} />;
    default:
      return <WifiOff size={10} />;
  }
}

/**
 * Ultra-compact top-right Data Recency badge powered by the 7-state machine:
 * - Emerald: "16 Dec EOD · 19h"
 * - Cyan:    "Live API · Now"
 * - Amber:   "Last updated: 11 Dec (6d old · 3d behind)" (tap to sync!)
 * - Violet:  "Local AI · Offline"
 */
export const TopRightFreshnessLabel: React.FC<{
  provenance: Partial<AnswerProvenance>;
  onRefreshClick?: () => void;
}> = ({ provenance: rawProv, onRefreshClick }) => {
  const provenance = normalizeProvenance(rawProv);
  const view = viewFromProvenance(provenance);
  const settledNote = useSettledSyncNote(provenance, view.state);
  const title =
    `[${view.state}] ${view.modeDesc} | ` +
    `Data cutoff: ${provenance.dataDate} (${view.dataAgeText}) | ` +
    `${view.syncedLabel || 'No dataset'} | ${view.computeLabel}` +
    (view.canSync ? (settledNote ? ` | ${settledNote}` : ' — Tap to sync latest post-market data') : '');

  if (onRefreshClick && view.canSync && !settledNote) {
    return (
      <button type="button" className={`kp-fresh-pill ${view.cssFreshClass} tabular`} onClick={onRefreshClick} title={title}>
        <AlertTriangle size={10} />
        <span>{view.topRightBadge}</span>
        <RefreshCw size={9.5} style={{ marginLeft: 1, opacity: 0.9 }} />
      </button>
    );
  }
  return (
    <span className={`kp-fresh-pill ${view.cssFreshClass} tabular`} title={title}>
      {view.state === 'ONLINE_LIVE' ? (
        <Wifi size={10} />
      ) : view.state === 'OFFLINE_LLM_ONLY' ? (
        <Cpu size={10} />
      ) : view.isLatest ? (
        <Clock size={10} />
      ) : (
        <AlertTriangle size={10} />
      )}
      <span>{view.topRightBadge}</span>
    </span>
  );
};

/**
 * Compact mobile-first single-bar telemetry strip under every card kicker:
 *   [OFFLINE] Source: NSE and BSE prices · Dataset Synced: 16 Dec, 11:49 pm · Computed: 17 Dec, 10:02 am · 14ms
 * Fits on 1 slim row on desktop and 2 razor-tight micro-lines on mobile (375px–440px).
 */
export const OriginBadges: React.FC<{
  provenance: Partial<AnswerProvenance>;
  onRefreshClick?: () => void;
}> = ({ provenance: rawProv, onRefreshClick }) => {
  const provenance = normalizeProvenance(rawProv);
  const view = viewFromProvenance(provenance);
  const settledNote = useSettledSyncNote(provenance, view.state);
  const showSubtleSync =
    Boolean(onRefreshClick) &&
    !view.canSync &&
    view.connectivity === 'offline' &&
    view.state !== 'OFFLINE_LLM_ONLY';

  return (
    <div className="kp-prov-bar" aria-label="Connectivity, source, sync time, and compute time">
      <span className={`kp-prov-mode ${view.cssModeClass}`} title={`${view.state}: ${view.modeDesc}`}>
        {stateModeIcon(view.state)}
        <span>{view.modeChip}</span>
      </span>

      <span className="kp-prov-seg kp-prov-source" title={`Data source: ${provenance.pulledFrom}`}>
        {view.connectivity === 'online' ? <Globe size={10} /> : <Database size={10} />}
        <span>Source: {view.shortSource}</span>
      </span>

      {view.syncedLabel && !(view.canSync && settledNote) && (
        <span
          className="kp-prov-seg kp-prov-sync tabular"
          title={`Dataset synced from exchange archives at: ${provenance.syncedAtIst || provenance.dataDate}`}
        >
          <RefreshCw size={9.5} />
          <span>{view.syncedLabel}</span>
        </span>
      )}

      {view.canSync && settledNote && (
        <span className="kp-prov-seg kp-prov-sync tabular" title="One check covers every card. The app keeps checking in the background.">
          <RefreshCw size={9.5} />
          <span>{settledNote}</span>
        </span>
      )}

      <span
        className="kp-prov-seg kp-prov-run tabular"
        title={`Computed in your browser at ${provenance.answeredAtIst} IST (distinct from dataset sync time)`}
      >
        <Zap size={9.5} />
        <span>{view.computeLabel}</span>
      </span>

      {onRefreshClick && view.canSync && !settledNote && (
        <button
          type="button"
          className="kp-prov-sync-btn stale"
          onClick={onRefreshClick}
          title={`Data is ${view.dataAgeText}. Tap to check live public feeds & newer NSE/BSE post-market snapshot.`}
        >
          <RefreshCw size={9.5} />
          <span>Sync Now</span>
        </button>
      )}

      {showSubtleSync && (
        <button
          type="button"
          className="kp-prov-sync-btn subtle"
          onClick={onRefreshClick}
          title="Check live public API feeds & newer post-market NSE/BSE dataset"
        >
          <RefreshCw size={9.5} />
          <span>Sync</span>
        </button>
      )}
    </div>
  );
};

export const ExplainToggleButton: React.FC<{
  open: boolean;
  onToggle: () => void;
  ms?: number;
}> = ({ open, onToggle, ms }) => (
  <button
    type="button"
    className={`kp-foot-btn kp-explain-btn ${open ? 'active' : ''}`}
    onClick={onToggle}
    aria-expanded={open}
    title="Inspect state machine status, online/offline mode, dataset sync time, recency & privacy guard"
  >
    <HelpCircle size={12} />
    <span>How this answer came</span>
    {typeof ms === 'number' && ms > 0 && (
      <span className="tabular">
        · {ms}ms
      </span>
    )}
    {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
  </button>
);

export const ExplainabilityPanel: React.FC<{
  provenance: Partial<AnswerProvenance>;
  onRefreshClick?: () => void;
}> = ({ provenance: rawProv, onRefreshClick }) => {
  const provenance = normalizeProvenance(rawProv);
  const view = viewFromProvenance(provenance);
  const settledNote = useSettledSyncNote(provenance, view.state);
  const isOnline = view.connectivity === 'online';

  return (
    <div className="kp-explain-panel" role="region" aria-label="How this answer came">
      <div className="kp-explain-head">
        <span className={`kp-prov-mode ${view.cssModeClass}`}>
          {stateModeIcon(view.state)}
          <span>{view.modeChip}</span>
        </span>
        <span className="kp-explain-desc">{view.modeDesc}</span>
        {onRefreshClick && view.connectivity === 'offline' && view.state !== 'OFFLINE_LLM_ONLY' && (
          <button
            type="button"
            className={`kp-prov-sync-btn ${view.canSync && !settledNote ? 'stale' : 'subtle'}`}
            style={{ marginLeft: 'auto' }}
            onClick={onRefreshClick}
          >
            <RefreshCw size={10} />
            <span>{view.canSync && !settledNote ? 'Sync Now' : 'Check Sync'}</span>
          </button>
        )}
      </div>

      {/* Color-Coded 5-Tone Legend */}
      <div className="kp-origin-legend">
        <span className={`kp-legend-dot ${view.state === 'ONLINE_LIVE' ? 'active' : ''}`}>
          <i className="kp-swatch live" /> Online API
        </span>
        <span className={`kp-legend-dot ${view.state === 'OFFLINE_FRESH_DATASET' ? 'active' : ''}`}>
          <i className="kp-swatch dataset" /> Offline Fresh
        </span>
        <span className={`kp-legend-dot ${view.state === 'OFFLINE_HYBRID_FRESH' ? 'active' : ''}`}>
          <i className="kp-swatch hybrid" /> Offline AI+Data
        </span>
        <span className={`kp-legend-dot ${view.state === 'OFFLINE_LLM_ONLY' ? 'active' : ''}`}>
          <i className="kp-swatch llm" /> Local AI
        </span>
        <span className={`kp-legend-dot ${view.canSync ? 'active' : ''}`}>
          <i className="kp-swatch stale" /> Stale / Archive
        </span>
      </div>

      <div className="kp-explain-grid">
        <div>
          <div className="kp-explain-k">Network Mode</div>
          <div className={`kp-explain-v ${isOnline ? 'tone-blue' : 'tone-up'}`}>
            {isOnline ? 'ONLINE (Live public API request)' : 'OFFLINE (0 network requests · 100% local)'}
          </div>
        </div>
        <div>
          <div className="kp-explain-k">Data Cutoff &amp; Age</div>
          <div className={`kp-explain-v tabular ${view.isLatest ? 'tone-up' : 'tone-warn'}`}>
            {isOnline ? 'Live API (just fetched)' : `${provenance.dataDate} EOD · ${view.dataAgeText}`}
          </div>
        </div>
        <div>
          <div className="kp-explain-k">Dataset Synced At</div>
          <div className="kp-explain-v tabular">
            {provenance.syncedAtIst ? `${provenance.syncedAtIst} IST` : view.syncedLabel || 'On-device model weights'}
          </div>
        </div>
        <div>
          <div className="kp-explain-k">Computed At (Browser)</div>
          <div className="kp-explain-v tabular">
            {provenance.answeredAtIst} IST{provenance.ms ? ` (${provenance.ms} ms)` : ''}
          </div>
        </div>
        <div>
          <div className="kp-explain-k">Data Source</div>
          <div className="kp-explain-v">{provenance.pulledFrom}</div>
        </div>
        <div>
          <div className="kp-explain-k">Engine / Model</div>
          <div className="kp-explain-v">{provenance.modelUsed}</div>
        </div>
      </div>

      {provenance.steps.length > 0 && (
        <div className="kp-explain-steps">
          <div className="kp-explain-k" style={{ marginBottom: 4 }}>
            How This Answer Was Produced
          </div>
          <ol>
            {provenance.steps.map((st, idx) => (
              <li key={idx}>{st}</li>
            ))}
          </ol>
        </div>
      )}

      {provenance.pillsReason && (
        <div className="kp-explain-meta">
          <strong>Follow-up Pills Logic:</strong> {provenance.pillsReason}
        </div>
      )}

      <div className="kp-explain-privacy">
        <ShieldCheck size={12} className="tone-up" />
        <span>
          {provenance.privacyNote}
          {provenance.groundingNote ? ` · ${provenance.groundingNote}` : ''}
        </span>
      </div>
    </div>
  );
};
