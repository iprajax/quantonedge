/**
 * Formal Provenance & Data-Recency Label State Machine.
 * Guarantees 100% honest, color-coded, mobile-compact status labels across all 7 states:
 *   1. ONLINE_LIVE            — Live HTTPS public API response (Cyan)
 *   2. OFFLINE_FRESH_DATASET  — Local synced dataset up to latest IST EOD session (Emerald)
 *   3. OFFLINE_STALE_DATASET  — Local synced dataset behind latest IST EOD session (Amber)
 *   4. OFFLINE_ARCHIVED_PACK  — Static archived snapshot pack fallback (Amber)
 *   5. OFFLINE_LLM_ONLY       — Pure on-edge browser AI without market dataset (Violet)
 *   6. OFFLINE_HYBRID_FRESH   — Local fresh dataset + on-edge browser AI synthesis (Lime)
 *   7. OFFLINE_HYBRID_STALE   — Local stale dataset + on-edge browser AI synthesis (Amber)
 */
import type { AnswerOrigin, AnswerProvenance } from '../types';
import { describeDataRecency, toIstParts } from '../core/marketRefresher';

export type ProvenanceStateId =
  | 'ONLINE_LIVE'
  | 'OFFLINE_FRESH_DATASET'
  | 'OFFLINE_STALE_DATASET'
  | 'OFFLINE_ARCHIVED_PACK'
  | 'OFFLINE_LLM_ONLY'
  | 'OFFLINE_HYBRID_FRESH'
  | 'OFFLINE_HYBRID_STALE';

export type ProvenanceTone = 'cyan' | 'emerald' | 'amber' | 'violet' | 'lime';

export interface ProvenanceStateInput {
  origin: AnswerOrigin;
  isArchived?: boolean;
  dataDate?: string;
  syncedAtMs?: number | null;
  syncedAtIst?: string;
  computedAtMs?: number;
  answeredAtIst?: string;
  ms?: number;
  pulledFrom?: string;
  originLabel?: string;
  isLatestOverride?: boolean;
  nowMs?: number;
}

export interface ProvenanceLabelView {
  state: ProvenanceStateId;
  connectivity: 'online' | 'offline';
  tone: ProvenanceTone;
  modeChip: string;
  modeDesc: string;
  topRightBadge: string;
  shortSource: string;
  syncedLabel: string | null;
  computeLabel: string;
  dataAgeText: string;
  isLatest: boolean;
  canSync: boolean;
  cssModeClass: string;
  cssFreshClass: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Always prints explicit Date + Time in IST (e.g. "16 Dec, 11:49 pm" or "17 Dec, 11:20 am"). Never omits the date! */
export function formatCompactIst(tsMs: number | null | undefined, _nowMs?: number): string {
  if (!tsMs || !Number.isFinite(tsMs)) return '';
  const p = toIstParts(tsMs);
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  const ampm = p.hour >= 12 ? 'pm' : 'am';
  const timeStr = `${h12}:${String(p.minute).padStart(2, '0')} ${ampm}`;
  return `${p.day} ${MONTHS[p.month - 1] || ''}, ${timeStr}`;
}

/** Parses an ISO timestamp string (e.g. feeds.generatedAt) safely into epoch ms. */
export function parseIsoMs(iso?: string | null): number | null {
  if (!iso || typeof iso !== 'string') return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Converts verbose pulledFrom strings into compact, scannable mobile-first source tags. */
export function compactSourceName(pulledFrom: string, origin: AnswerOrigin, isArchived: boolean): string {
  const s = (pulledFrom || '').trim();
  const low = s.toLowerCase();
  if (origin === 'live_web') {
    if (low.includes('web search')) return 'Web Search';
    if (low.includes('mfapi')) return 'MFAPI Live';
    if (low.includes('world bank')) return 'World Bank API';
    return 'Live Public API';
  }
  if (isArchived) {
    const m = /\(([^)\s]+\.json)/i.exec(s);
    return m ? `Pack · ${m[1].replace(/\.json$/i, '')}` : s.replace(/,?\s*archived\b.*$/i, '') || 'Archived Pack';
  }
  if (low.includes('652-algo') || low.includes('552-algo')) return '652-Algo · 3Y NSE';
  if (low.includes('knowledge bank') || low.includes('screener')) return '500 Screens Bank';
  if (low.includes('exchange feeds') || low.includes('live_feeds')) return 'NSE/BSE Feeds';
  if (low.includes('scenario') || low.includes('quant engine')) return 'Quant Engine · 3Y';
  if (low.includes('command catalog')) return 'Local Desk Router';
  if (low.includes('3-year') || low.includes('3y nse') || low.includes('market_panel')) return '3Y NSE/BSE Panel';
  if (origin === 'llm') return 'Browser AI Weights';
  const stripped = s.split('(')[0].replace(/^Local\s+/i, '').trim();
  return stripped.length > 24 ? `${stripped.slice(0, 22).trim()}…` : stripped || 'Local Dataset';
}

function compactFromAnsweredIst(answeredAtIst?: string, computedAtMs?: number, nowMs?: number): string {
  if (computedAtMs && Number.isFinite(computedAtMs)) {
    return formatCompactIst(computedAtMs, nowMs);
  }
  if (answeredAtIst) {
    const m = /(\d{1,2}\s+[A-Za-z]{3})(?:\s+\d{4})?,?\s*(\d{1,2}:\d{2}\s*(?:am|pm))/i.exec(answeredAtIst);
    if (m) return `${m[1]}, ${m[2].toLowerCase()}`;
  }
  return formatCompactIst(nowMs || Date.now(), nowMs);
}

/**
 * Pure deterministic State Machine resolver:
 * Maps raw answer provenance into one of 7 mutually exclusive states + compact mobile-ready labels.
 */
export function resolveProvenanceState(input: ProvenanceStateInput): ProvenanceLabelView {
  const nowMs = input.nowMs ?? Date.now();
  const origin: AnswerOrigin = input.origin || 'dataset';
  const pulledFrom = input.pulledFrom || '';
  const isArchived = Boolean(
    input.isArchived ||
      /archived/i.test(`${input.originLabel || ''} ${pulledFrom}`),
  );
  const isOnline = origin === 'live_web';
  const isWebSearch = isOnline && /web search/i.test(pulledFrom);
  const recency = describeDataRecency(input.dataDate, nowMs, isOnline);
  const isLatest =
    isOnline
      ? true
      : isArchived
        ? recency.fresh
        : typeof input.isLatestOverride === 'boolean'
          ? input.isLatestOverride
          : recency.fresh;

  // 1. Determine exact mutually exclusive state
  let state: ProvenanceStateId;
  if (isOnline) {
    state = 'ONLINE_LIVE';
  } else if (origin === 'llm') {
    state = 'OFFLINE_LLM_ONLY';
  } else if (origin === 'hybrid') {
    state = isLatest ? 'OFFLINE_HYBRID_FRESH' : 'OFFLINE_HYBRID_STALE';
  } else if (isArchived) {
    state = 'OFFLINE_ARCHIVED_PACK';
  } else {
    state = isLatest ? 'OFFLINE_FRESH_DATASET' : 'OFFLINE_STALE_DATASET';
  }

  // 2. Explicit compute date+time label (always carries full "Computed: DD Mon, h:mm am/pm")
  const runDateTime = compactFromAnsweredIst(input.answeredAtIst, input.computedAtMs, nowMs);
  const msPart = typeof input.ms === 'number' && input.ms > 0 ? ` · ${input.ms}ms` : '';
  const computeLabel = `Computed: ${runDateTime}${msPart}`;

  // 3. Explicit dataset synced date+time label (always carries full "Dataset Synced: DD Mon, h:mm am/pm")
  let syncedLabel: string | null = null;
  if (state === 'ONLINE_LIVE') {
    syncedLabel = `API Fetched: ${runDateTime}`;
  } else if (state === 'OFFLINE_ARCHIVED_PACK') {
    syncedLabel = `Figures to ${recency.shortDate}`;
  } else if (state !== 'OFFLINE_LLM_ONLY') {
    if (input.syncedAtMs) {
      syncedLabel = `Dataset Synced: ${formatCompactIst(input.syncedAtMs, nowMs)}`;
    } else if (input.syncedAtIst) {
      const cleanSync = compactFromAnsweredIst(input.syncedAtIst, undefined, nowMs);
      syncedLabel = `Dataset Synced: ${cleanSync}`;
    } else if (recency.shortDate) {
      syncedLabel = `Dataset Synced: ${recency.shortDate}, 3:30 pm`;
    }
  }

  const shortSource = compactSourceName(pulledFrom, origin, isArchived);
  const staleSuffix = `${recency.ageText}${recency.weekdaysBehind > 0 ? ` · ${recency.weekdaysBehind}d behind` : ''}`;
  // A figure from another year needs its year, and is not waiting for a sync.
  const longAgo = recency.weekdaysBehind >= 20;
  const staleDay = longAgo ? `${recency.shortDate} ${(input.dataDate || '').slice(0, 4)}` : recency.shortDate;
  const staleBadge = longAgo ? `Last updated: ${staleDay} (${recency.ageText})` : `Last updated: ${staleDay}, 3:30 pm (${staleSuffix})`;

  // 4. State-specific visual tokens & copy (every timestamp has an explicit label + date & time!)
  switch (state) {
    case 'ONLINE_LIVE':
      return {
        state,
        connectivity: 'online',
        tone: 'cyan',
        modeChip: 'ONLINE',
        modeDesc: isWebSearch
          ? 'Live web search over HTTPS — only the cleaned search words left your browser'
          : 'Live HTTPS fetch from public CORS-open market API (0 personal data uploaded)',
        topRightBadge: isWebSearch ? `Web: ${runDateTime}` : `Live API: ${runDateTime}`,
        shortSource,
        syncedLabel,
        computeLabel,
        dataAgeText: isWebSearch ? 'Web search · just fetched' : 'Live API · just fetched',
        isLatest: true,
        canSync: false,
        cssModeClass: 'kp-mode-online',
        cssFreshClass: 'kp-fresh-live',
      };

    case 'OFFLINE_FRESH_DATASET':
      return {
        state,
        connectivity: 'offline',
        tone: 'emerald',
        modeChip: 'OFFLINE',
        modeDesc: 'Computed locally in your browser from synced NSE & BSE EOD dataset (0 live API calls)',
        topRightBadge: recency.afterClose ? `Data of ${recency.shortDate}` : `Market Close: ${recency.shortDate}, 3:30 pm (${recency.ageText})`,
        shortSource,
        syncedLabel,
        computeLabel,
        dataAgeText: recency.afterClose ? recency.shortDate : `${recency.shortDate}, 3:30 pm EOD (${recency.ageText})`,
        isLatest: true,
        canSync: false,
        cssModeClass: 'kp-mode-offline',
        cssFreshClass: 'kp-fresh-ok',
      };

    case 'OFFLINE_STALE_DATASET':
      return {
        state,
        connectivity: 'offline',
        tone: 'amber',
        modeChip: 'OFFLINE',
        modeDesc: 'Computed locally from synced dataset that is behind the latest NSE/BSE close — tap to sync',
        topRightBadge: staleBadge,
        shortSource,
        syncedLabel,
        computeLabel,
        dataAgeText: staleSuffix,
        isLatest: false,
        canSync: true,
        cssModeClass: 'kp-mode-archive',
        cssFreshClass: 'kp-fresh-stale',
      };

    case 'OFFLINE_ARCHIVED_PACK':
      return {
        state,
        connectivity: 'offline',
        tone: 'amber',
        modeChip: 'ARCHIVE',
        modeDesc: 'Loaded from an archived static snapshot pack (live exchange endpoint blocks browser CORS)',
        topRightBadge: `Figures to ${staleDay} (${recency.ageText})`,
        shortSource,
        syncedLabel,
        computeLabel,
        dataAgeText: recency.ageText,
        isLatest: false,
        canSync: true,
        cssModeClass: 'kp-mode-archive',
        cssFreshClass: 'kp-fresh-stale',
      };

    case 'OFFLINE_LLM_ONLY':
      return {
        state,
        connectivity: 'offline',
        tone: 'violet',
        modeChip: 'LOCAL AI',
        modeDesc: 'Generated 100% locally inside your browser GPU / WASM weights (0 API calls)',
        topRightBadge: `Local AI · ${runDateTime}`,
        shortSource,
        syncedLabel: null,
        computeLabel,
        dataAgeText: 'On-device AI weights',
        isLatest: true,
        canSync: false,
        cssModeClass: 'kp-origin-llm',
        cssFreshClass: 'kp-fresh-llm',
      };

    case 'OFFLINE_HYBRID_FRESH':
      return {
        state,
        connectivity: 'offline',
        tone: 'lime',
        modeChip: 'AI + DATA',
        modeDesc: 'Synced NSE & BSE dataset synthesized locally by your on-edge browser AI + NumberGuard (0 API calls)',
        topRightBadge: recency.afterClose ? `Data of ${recency.shortDate}` : `Market Close: ${recency.shortDate}, 3:30 pm (${recency.ageText})`,
        shortSource,
        syncedLabel,
        computeLabel,
        dataAgeText: recency.afterClose ? recency.shortDate : `${recency.shortDate}, 3:30 pm EOD (${recency.ageText})`,
        isLatest: true,
        canSync: false,
        cssModeClass: 'kp-origin-hybrid',
        cssFreshClass: 'kp-fresh-ok',
      };

    case 'OFFLINE_HYBRID_STALE':
      return {
        state,
        connectivity: 'offline',
        tone: 'amber',
        modeChip: 'AI + DATA',
        modeDesc: 'Local AI synthesized over a dataset behind the latest NSE/BSE close — tap to sync',
        topRightBadge: staleBadge,
        shortSource,
        syncedLabel,
        computeLabel,
        dataAgeText: staleSuffix,
        isLatest: false,
        canSync: true,
        cssModeClass: 'kp-mode-archive',
        cssFreshClass: 'kp-fresh-stale',
      };
  }
}

/** Convenience helper converting an AnswerProvenance object straight into a ProvenanceLabelView. */
export function viewFromProvenance(prov: AnswerProvenance, nowMs: number = Date.now()): ProvenanceLabelView {
  return resolveProvenanceState({
    origin: prov.origin,
    isArchived: /archived/i.test(`${prov.originLabel} ${prov.pulledFrom}`),
    dataDate: prov.dataDate,
    syncedAtMs: prov.syncedAtMs ?? parseIsoMs(prov.syncedAtIso),
    syncedAtIst: prov.syncedAtIst,
    computedAtMs: prov.computedAtMs,
    answeredAtIst: prov.answeredAtIst,
    ms: prov.ms,
    pulledFrom: prov.pulledFrom,
    originLabel: prov.originLabel,
    isLatestOverride: prov.isLatest,
    nowMs,
  });
}
