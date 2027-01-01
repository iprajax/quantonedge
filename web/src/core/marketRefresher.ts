import type { LiveFeedsData, MarketPanelData } from '../types';
import { loadKnowledgeBank } from './knowledgeBank';
import { putCachedJson } from './dataCache';

/**
 * 1:1 port of Android's Refresh.kt + Refresher.kt:
 * Timed by Indian Standard Time (Asia/Kolkata, UTC+05:30).
 * NSE & BSE publish daily closing bhavcopy & delivery archives by 19:00 IST.
 * - Automatically checks on startup and every 15 minutes while open whether today's post-market
 *   snapshot is due, cache-busting `./data/market_panel.json` and `./data/live_feeds.json` and
 *   probing CORS-open public market feeds (MFAPI.in / World Bank) with ZERO user holdings ever sent.
 */
export type RefreshFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';

export interface RefreshTaskDef {
  id: 'daily-prices' | 'weekly-check' | 'monthly-rebuild' | 'quarterly-compact' | 'yearly-roll';
  every: RefreshFrequency;
  everyLabel: string;
  title: string;
  what: string;
}

export const REFRESH_TASKS: RefreshTaskDef[] = [
  {
    id: 'daily-prices',
    every: 'DAILY',
    everyLabel: 'Every trading day after 7:00 pm IST',
    title: "Today's NSE & BSE closing prices",
    what: 'Pulls the latest post-market NSE & BSE snapshot (bhavcopy, delivery %, FII/DII OI, BSE filings) once published after 7 pm IST.',
  },
  {
    id: 'weekly-check',
    every: 'WEEKLY',
    everyLabel: 'Every Saturday',
    title: 'Fill gaps & verify packs',
    what: 'Re-checks 3-year continuity across all 97 equities, 169 indices and verifies the 500-screen strategy knowledge bank.',
  },
  {
    id: 'monthly-rebuild',
    every: 'MONTHLY',
    everyLabel: 'After each month ends',
    title: 'Refresh liquid stock universe',
    what: 'Refreshes month-end momentum, Minervini and rotation benchmarks across NSE & BSE leaders.',
  },
  {
    id: 'quarterly-compact',
    every: 'QUARTERLY',
    everyLabel: 'After each quarter ends',
    title: 'Tidy local browser storage',
    what: 'Verifies local browser storage health and keeps cached data compact without touching saved notes.',
  },
  {
    id: 'yearly-roll',
    every: 'YEARLY',
    everyLabel: 'Each January',
    title: 'Roll the 3-year history window',
    what: 'Keeps a rolling 3-year (740+ trading session) history window fresh for backtests and comparisons.',
  },
];

const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30 (India has no DST)
const CLOSE_HOUR_IST = 19; // 7:00 PM IST
const LIVE_PROBE_EVERY_MS = 15 * 60 * 1000;

let tradingHolidays: ReadonlySet<string> = new Set();
/** NSE holidays from the data build, so a closed market is not mistaken for late data. */
export function setTradingHolidays(days: readonly string[] | undefined): void {
  if (days?.length) tradingHolidays = new Set([...tradingHolidays, ...days]);
}
const LS_RUNS = 'kp_web_v1_refresh_runs';
const LS_LIVE_META = 'kp_web_v1_live_meta';
const LS_SYNC_STATUS = 'kp_web_v1_sync_status';

export interface IstParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  dow: number; // 0=Sun..6=Sat
  hour: number;
  minute: number;
}

/** Extracts deterministic IST wall-clock components without relying on host OS timezone. */
export function toIstParts(nowMs: number = Date.now()): IstParts {
  const d = new Date(nowMs + IST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    dow: d.getUTCDay(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

function fromIstWall(year: number, month: number, day: number, hour = 0, minute = 0): number {
  return Date.UTC(year, month - 1, day, hour, minute, 0, 0) - IST_OFFSET_MS;
}

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function formatIstTimestamp(ts?: number | null): string {
  if (!ts) return 'not yet';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString();
  }
}

/** Exact port of Refresh.periodStart(every, now) in IST. */
export function periodStartMs(every: RefreshFrequency, nowMs: number = Date.now()): number {
  const p = toIstParts(nowMs);
  if (every === 'DAILY') {
    const baseDay = p.hour >= CLOSE_HOUR_IST ? p.day : p.day - 1;
    return fromIstWall(p.year, p.month, baseDay, CLOSE_HOUR_IST, 0);
  }
  if (every === 'WEEKLY') {
    // Previous or same Saturday (dow === 6)
    const diff = (p.dow + 1) % 7; // Sat->0, Sun->1, Mon->2 ... Fri->6
    return fromIstWall(p.year, p.month, p.day - diff, 0, 0);
  }
  if (every === 'MONTHLY') {
    return fromIstWall(p.year, p.month, 1, 0, 0);
  }
  if (every === 'QUARTERLY') {
    const qStartMonth = Math.floor((p.month - 1) / 3) * 3 + 1;
    return fromIstWall(p.year, qStartMonth, 1, 0, 0);
  }
  // YEARLY
  return fromIstWall(p.year, 1, 1, 0, 0);
}

/** Exact port of Refresh.nextStart(every, now) in IST. */
export function nextStartMs(every: RefreshFrequency, nowMs: number = Date.now()): number {
  const start = periodStartMs(every, nowMs);
  const s = toIstParts(start);
  if (every === 'DAILY') return fromIstWall(s.year, s.month, s.day + 1, CLOSE_HOUR_IST, 0);
  if (every === 'WEEKLY') return fromIstWall(s.year, s.month, s.day + 7, 0, 0);
  if (every === 'MONTHLY') return fromIstWall(s.year, s.month + 1, 1, 0, 0);
  if (every === 'QUARTERLY') return fromIstWall(s.year, s.month + 3, 1, 0, 0);
  return fromIstWall(s.year + 1, 1, 1, 0, 0);
}

/** Exact port of Refresh.due(every, lastRunMs, now). */
export function isTaskDue(every: RefreshFrequency, lastRunMs: number | null | undefined, nowMs: number = Date.now()): boolean {
  if (!lastRunMs) return true;
  return lastRunMs < periodStartMs(every, nowMs);
}

/** Today after 7pm IST, else the previous day, stepping back over weekends and NSE holidays. */
export function latestTradingDayIst(nowMs: number = Date.now()): string {
  const p = toIstParts(nowMs);
  let cursorMs = fromIstWall(p.year, p.month, p.hour >= CLOSE_HOUR_IST ? p.day : p.day - 1, 12, 0);
  for (let i = 0; i < 12; i++) {
    const cur = toIstParts(cursorMs);
    const iso = formatIsoDate(cur.year, cur.month, cur.day);
    if (cur.dow !== 0 && cur.dow !== 6 && !tradingHolidays.has(iso)) return iso;
    cursorMs -= 24 * 3600 * 1000;
  }
  return formatIsoDate(p.year, p.month, p.day);
}

/** Computes how many weekdays behind the latest expected IST trading day a dataset date is. */
export function describeDataFreshness(dataDateIso: string | undefined, nowMs: number = Date.now()): {
  dataDate: string;
  expectedLatest: string;
  fresh: boolean;
  weekdaysBehind: number;
  label: string;
} {
  const expected = latestTradingDayIst(nowMs);
  const clean = (dataDateIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return { dataDate: clean || 'unknown', expectedLatest: expected, fresh: false, weekdaysBehind: 0, label: 'Local snapshot' };
  }
  if (clean >= expected) {
    return { dataDate: clean, expectedLatest: expected, fresh: true, weekdaysBehind: 0, label: `Up to date (${clean})` };
  }
  // Count weekdays between clean and expected
  const start = new Date(`${clean}T12:00:00Z`).getTime();
  const end = new Date(`${expected}T12:00:00Z`).getTime();
  let behind = 0;
  for (let t = start + 86400000; t <= end && behind < 30; t += 86400000) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !tradingHolidays.has(d.toISOString().slice(0, 10))) behind++;
  }
  return {
    dataDate: clean,
    expectedLatest: expected,
    fresh: behind === 0,
    weekdaysBehind: behind,
    label: behind === 0 ? `Up to date (${clean})` : `Snapshot ${clean} (${behind}d behind ${expected})`,
  };
}

/**
 * Computes honest human-readable data recency relative to NSE's 3:30 PM IST market close
 * (or exact fetch instant for live online API responses).
 */
export function describeDataRecency(
  dataDateIso: string | undefined,
  nowMs: number = Date.now(),
  isLive = false,
): {
  shortDate: string;
  ageText: string;
  badgeText: string;
  hoursOld: number;
  fresh: boolean;
  weekdaysBehind: number;
} {
  if (isLive) {
    return {
      shortDate: 'Live',
      ageText: 'Live API · just fetched',
      badgeText: 'Live API · Just now',
      hoursOld: 0,
      fresh: true,
      weekdaysBehind: 0,
    };
  }
  const f = describeDataFreshness(dataDateIso, nowMs);
  const clean = f.dataDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return {
      shortDate: clean || 'Local',
      ageText: 'Synced local snapshot',
      badgeText: `Last updated: ${clean || 'local'}`,
      hoursOld: 0,
      fresh: false,
      weekdaysBehind: f.weekdaysBehind,
    };
  }
  const [yy, mm, dd] = clean.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const shortDate = `${dd} ${months[(mm || 1) - 1] || ''}`.trim();
  // NSE cash session closes at 15:30 IST (UTC+05:30 -> 10:00 UTC)
  const closeMs = fromIstWall(yy, mm, dd, 15, 30);
  const diffMs = Math.max(0, nowMs - closeMs);
  const hoursOld = Math.round(diffMs / 3600000);
  const minsOld = Math.round(diffMs / 60000);

  let ageText = 'today';
  if (diffMs < 60 * 60 * 1000) {
    ageText = minsOld <= 2 ? 'just closed' : `${minsOld}m ago`;
  } else if (hoursOld < 48) {
    ageText = `${hoursOld}h ago`;
  } else {
    const days = Math.round(hoursOld / 24);
    ageText = `${days}d old`;
  }

  const badgeText = f.fresh
    ? `Data: ${shortDate} EOD · ${ageText}`
    : `Last updated: ${clean} (${ageText} · ${f.weekdaysBehind}d behind)`;

  return {
    shortDate,
    ageText,
    badgeText,
    hoursOld,
    fresh: f.fresh,
    weekdaysBehind: f.weekdaysBehind,
  };
}

export function readRefreshRuns(): Record<string, number> {
  try {
    const raw = localStorage.getItem(LS_RUNS);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function stampRefreshRun(taskId: string, ts: number = Date.now()): Record<string, number> {
  const next = { ...readRefreshRuns(), [taskId]: ts };
  try {
    localStorage.setItem(LS_RUNS, JSON.stringify(next));
  } catch {
    // ignore quota
  }
  return next;
}

/**
 * One app-wide record of the last successful check for a newer snapshot. Every card reads this,
 * so a check done from one card (or by the background loop) settles all of them.
 */
export interface SyncStatus {
  checkedAt: number;
  panelAsOf?: string;
  stillBehind: boolean;
}

export const SYNC_SETTLED_MS = 15 * 60 * 1000;
const syncListeners = new Set<() => void>();
let syncStatusRaw: string | null | undefined;
let syncStatusParsed: SyncStatus | null = null;

export function readSyncStatus(): SyncStatus | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(LS_SYNC_STATUS);
  } catch {
    return syncStatusParsed;
  }
  if (raw !== syncStatusRaw) {
    syncStatusRaw = raw;
    try {
      syncStatusParsed = raw ? (JSON.parse(raw) as SyncStatus) : null;
    } catch {
      syncStatusParsed = null;
    }
  }
  return syncStatusParsed;
}

export function subscribeSyncStatus(fn: () => void): () => void {
  syncListeners.add(fn);
  return () => {
    syncListeners.delete(fn);
  };
}

function writeSyncStatus(st: SyncStatus): void {
  try {
    localStorage.setItem(LS_SYNC_STATUS, JSON.stringify(st));
  } catch {
    syncStatusRaw = undefined;
    syncStatusParsed = st;
  }
  syncListeners.forEach((fn) => fn());
}

export interface LiveRefreshResult {
  ranTasks: string[];
  checkedAt: number;
  panel?: MarketPanelData;
  feeds?: LiveFeedsData;
  panelAsOf?: string;
  feedsDate?: string;
  liveMfNav?: { scheme: string; nav: string; date: string } | null;
  liveFx?: { usdInr: number; eurInr: number; gbpInr: number; updatedAt: string } | null;
  liveNewsAdded?: number;
  liveFilingsAdded?: number;
  panelSource?: 'origin' | 'github-mirror' | 'cached';
  stillBehindToday?: boolean;
  note: string;
}

export type MarketSessionPhase =
  | 'PRE_OPEN'
  | 'MARKET_OPEN'
  | 'POST_CLOSE_PENDING'
  | 'EOD_EXPECTED'
  | 'WEEKEND_CLOSED';

export interface DynamicFreshnessReport {
  nowIst: string;
  todayIso: string;
  expectedLatestTradingDay: string;
  phase: MarketSessionPhase;
  phaseLabel: string;
  panelDate: string;
  deliveryDate: string;
  participantDate: string;
  newsAgeMin: number | null;
  fxUpdatedAt: string | null;
  amfiDate: string | null;
  panelUpToDate: boolean;
  feedsUpToDate: boolean;
  newsFresh: boolean;
  needsDownload: boolean;
  staleLayers: string[];
  recommendedRetrySec: number;
  summary: string;
}

export function getMarketSessionPhase(nowMs: number = Date.now()): { phase: MarketSessionPhase; label: string } {
  const p = toIstParts(nowMs);
  if (p.dow === 0 || p.dow === 6) {
    return { phase: 'WEEKEND_CLOSED', label: 'Weekend · NSE/BSE Closed' };
  }
  if (tradingHolidays.has(formatIsoDate(p.year, p.month, p.day))) {
    return { phase: 'WEEKEND_CLOSED', label: 'Trading holiday · NSE/BSE Closed' };
  }
  const mins = p.hour * 60 + p.minute;
  if (mins < 9 * 60) return { phase: 'PRE_OPEN', label: 'Pre-Market · Opens 9:15 AM IST' };
  if (mins < 9 * 60 + 15) return { phase: 'PRE_OPEN', label: 'NSE Pre-Open Call Auction (9:00–9:15 IST)' };
  if (mins < 15 * 60 + 30) return { phase: 'MARKET_OPEN', label: 'NSE/BSE Cash Session Live (9:15–3:30 IST)' };
  if (mins < CLOSE_HOUR_IST * 60) {
    return { phase: 'POST_CLOSE_PENDING', label: 'Post-Close · NSE EOD Bhavcopy publishes by 7:00 PM IST' };
  }
  return { phase: 'EOD_EXPECTED', label: 'Post-7 PM IST · Today EOD Bhavcopy Expected' };
}

/**
 * Dynamically measures EVERY market data layer against the live IST clock & trading calendar.
 * Tells the app and every artifact whether today's data is missing and must keep auto-downloading!
 */
export function measureDynamicFreshness(
  panel: MarketPanelData | null | undefined,
  feeds: LiveFeedsData | null | undefined,
  nowMs: number = Date.now(),
): DynamicFreshnessReport {
  const p = toIstParts(nowMs);
  const todayIso = formatIsoDate(p.year, p.month, p.day);
  const expectedLatest = latestTradingDayIst(nowMs);
  const { phase, label: phaseLabel } = getMarketSessionPhase(nowMs);
  const panelDate = (panel?.asOf || '').slice(0, 10);
  const deliveryDate = (feeds?.deliveryDate || feeds?.generatedAt?.slice(0, 10) || '').slice(0, 10);
  const participantDate = (feeds?.participantDate || '').slice(0, 10);

  let newsAgeMin: number | null = null;
  if (feeds?.news?.length) {
    let newestMs = 0;
    for (const n of feeds.news.slice(0, 15)) {
      const t = Date.parse(n.pubDate || '');
      if (Number.isFinite(t) && t > newestMs) newestMs = t;
    }
    if (newestMs > 0) newsAgeMin = Math.max(0, Math.round((nowMs - newestMs) / 60000));
  }

  const panelUpToDate = Boolean(panelDate && panelDate >= expectedLatest);
  const feedsUpToDate = Boolean(deliveryDate && deliveryDate >= expectedLatest);
  const newsFresh = newsAgeMin !== null ? newsAgeMin <= 180 : false;
  const fxUpdatedAt = feeds?.fx?.updatedAt || null;
  const amfiDate = feeds?.amfiTop?.[0]?.date || null;

  const staleLayers: string[] = [];
  if (!panelUpToDate) staleLayers.push(`3Y Equity Panel (${panelDate || 'none'} < ${expectedLatest})`);
  if (!feedsUpToDate) staleLayers.push(`NSE Delivery/Flows (${deliveryDate || 'none'} < ${expectedLatest})`);
  if (participantDate && participantDate < expectedLatest) staleLayers.push(`FII/DII OI (${participantDate} < ${expectedLatest})`);
  if (!newsFresh) staleLayers.push(newsAgeMin != null ? `Market News (${Math.round(newsAgeMin / 60)}h old)` : 'Market News');
  if (!fxUpdatedAt) staleLayers.push('Live FX (USD/INR)');

  const needsDownload = !panelUpToDate || !feedsUpToDate || !newsFresh || !fxUpdatedAt;
  // While a session is missing, a check every 3 minutes reads only the tiny version file (see runScheduledMarketRefresh).
  const recommendedRetrySec = !panelUpToDate || !feedsUpToDate ? 180 : 900;

  const summary =
    !panelUpToDate || !feedsUpToDate
      ? `Behind ${expectedLatest} (${panelDate || 'unloaded'}) — checking for the new session every 3 min`
      : newsFresh
        ? `Current (${panelDate} EOD + live news ${newsAgeMin ?? 0}m ago)`
        : `${panelDate} EOD synced · refreshing live headlines & FX`;

  return {
    nowIst: formatIstTimestamp(nowMs),
    todayIso,
    expectedLatestTradingDay: expectedLatest,
    phase,
    phaseLabel,
    panelDate: panelDate || 'none',
    deliveryDate: deliveryDate || 'none',
    participantDate: participantDate || 'none',
    newsAgeMin,
    fxUpdatedAt,
    amfiDate,
    panelUpToDate,
    feedsUpToDate,
    newsFresh,
    needsDownload,
    staleLayers,
    recommendedRetrySec,
    summary,
  };
}

const MIRROR_BASES = [
  'https://raw.githubusercontent.com/iprajax/quantonedge/main/web/public/data',
  'https://cdn.jsdelivr.net/gh/iprajax/quantonedge@main/web/public/data',
];

/** `data_version.json`: says what the full files hold, so they are downloaded only when they have something newer. */
export interface DataVersion {
  panelAsOf: string;
  deliveryDate: string;
  generatedAt: string;
  optionsAsOf?: string;
  holidays?: string[];
}

let lastLiveProbeMs = 0;

const LIVE_BROWSER_RSS_FEEDS: Array<{ source: string; url: string; kind?: string }> = [
  { source: 'Economic Times', url: 'https://economictimes.indiatimes.com/markets/stocks/news/rssfeeds/2146843.cms' },
  { source: 'Mint', url: 'https://www.livemint.com/rss/markets' },
  { source: 'NDTV Profit', url: 'https://feeds.feedburner.com/ndtvprofit-latest' },
  { source: 'BSE Notice', url: 'https://www.bseindia.com/data/xml/notices.xml', kind: 'BSE Notice' },
];

const LIVE_MFAPI_BENCHMARKS = [
  { code: '120716', fallbackName: 'UTI Nifty 50 Index Direct Growth' },
  { code: '119063', fallbackName: 'HDFC Index Fund Sensex Direct Growth' },
  { code: '147622', fallbackName: 'Motilal Oswal Nifty Midcap 150 Index Direct' },
];

async function fetchJsonWithTimeout<T>(url: string, init: RequestInit = {}, timeoutMs = 7000): Promise<T | null> {
  const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, ac ? { ...init, signal: ac.signal } : init);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function mergeDedupItems<T extends { title: string }>(freshItems: T[], existingItems: T[], limit: number): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const it of [...freshItems, ...existingItems]) {
    const k = (it.title || '').trim().toLowerCase().slice(0, 72);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(it);
    if (out.length >= limit) break;
  }
  return out;
}

export function readLiveMeta(): {
  checkedAt?: number;
  liveMfNav?: { scheme: string; nav: string; date: string } | null;
  liveFx?: { usdInr: number; eurInr: number; gbpInr: number; updatedAt: string } | null;
} {
  try {
    const raw = localStorage.getItem(LS_LIVE_META);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/**
 * Runs due post-market IST refresh tasks (or a forced sync) across ALL CORS-open sources:
 * 1. Reads same-origin `./data/data_version.json` (under 1 KB) and downloads the panel or feeds only if it names newer ones.
 * 2. If still behind the expected session, asks the GitHub Raw / jsDelivr mirrors the same way.
 * 3. At most every 15 minutes, or when the user asks, pulls live CORS-open public feeds (0 user symbols ever sent!):
 *    - AMFI Nifty/Sensex/Midcap live NAVs (`api.mfapi.in`)
 *    - Live Indian market news & BSE Notices (`api.rss2json.com`)
 *    - Live USD/INR, EUR/INR, GBP/INR, JPY/INR FX (`open.er-api.com`)
 * 4. Persists the newest merged `panel` & `feeds` into Cache API (`putCachedJson`) so reloads stay fresh.
 * 5. ONLY marks `daily-prices` settled if `panel.asOf >= latestTradingDayIst(now)` — otherwise keeps
 *    retrying automatically until today's market close lands!
 */
export async function runScheduledMarketRefresh(opts: {
  forceTaskId?: RefreshTaskDef['id'];
  nowMs?: number;
  probeLivePublicApi?: boolean;
  currentPanel?: MarketPanelData | null;
  currentFeeds?: LiveFeedsData | null;
  /** The user pressed sync: refresh news and FX now instead of waiting for the next 15-minute turn. */
  userAsked?: boolean;
} = {}): Promise<LiveRefreshResult> {
  const nowMs = opts.nowMs ?? Date.now();
  const runs = readRefreshRuns();
  const stamp = latestTradingDayIst(nowMs);
  const currentBehind = Boolean(
    opts.currentPanel && (!opts.currentPanel.asOf || opts.currentPanel.asOf < stamp),
  );
  const dueTasks = opts.forceTaskId
    ? REFRESH_TASKS.filter((t) => t.id === opts.forceTaskId)
    : REFRESH_TASKS.filter((t) => isTaskDue(t.every, runs[t.id], nowMs) || (t.id === 'daily-prices' && currentBehind));

  if (!dueTasks.length) {
    return {
      ranTasks: [],
      checkedAt: nowMs,
      stillBehindToday: currentBehind,
      note: 'All IST refresh tasks are up to date.',
    };
  }

  const bust = `${stamp}-${Math.floor(nowMs / 1000)}`;
  let freshPanel: MarketPanelData | undefined = opts.currentPanel ?? undefined;
  let freshFeeds: LiveFeedsData | undefined = opts.currentFeeds ?? undefined;
  let panelSource: 'origin' | 'github-mirror' | 'cached' = 'cached';
  let liveMfNav: { scheme: string; nav: string; date: string } | null = null;
  let liveFx: { usdInr: number; eurInr: number; gbpInr: number; updatedAt: string } | null = null;
  let liveNewsAdded = 0;
  let liveFilingsAdded = 0;
  const ranIds: string[] = [];
  let reachedSnapshotHost = false;

  for (const task of dueTasks) {
    if (task.id === 'daily-prices' || task.id === 'monthly-rebuild' || task.id === 'yearly-roll') {
      // 1 and 2. This site first, then the mirrors, but only while a session is missing.
      const sources: { base: string; from: 'origin' | 'github-mirror' }[] = [
        { base: './data', from: 'origin' },
        ...(opts.probeLivePublicApi !== false ? MIRROR_BASES.map((base) => ({ base, from: 'github-mirror' as const })) : []),
      ];
      for (const { base, from } of sources) {
        if (from === 'github-mirror' && freshPanel?.asOf && freshPanel.asOf >= stamp) break;
        const init: RequestInit = { cache: 'no-store', ...(from === 'github-mirror' ? { mode: 'cors' as const } : {}) };
        const get = <T>(file: string, timeoutMs: number) => fetchJsonWithTimeout<T>(`${base}/${file}?v=${bust}`, init, timeoutMs);
        const version = await get<DataVersion>('data_version.json', 6000);
        setTradingHolidays(version?.holidays);
        const wantPanel = version?.panelAsOf ? !freshPanel?.asOf || version.panelAsOf > freshPanel.asOf : !freshPanel?.asOf;
        const wantFeeds = version?.deliveryDate
          ? !freshFeeds?.deliveryDate ||
            version.deliveryDate > freshFeeds.deliveryDate ||
            (version.deliveryDate === freshFeeds.deliveryDate && version.generatedAt > (freshFeeds.builtAt || freshFeeds.generatedAt || ''))
          : !freshFeeds?.deliveryDate;
        const [newPanel, newFeeds] = await Promise.all([
          wantPanel ? get<MarketPanelData>('market_panel.json', 30000) : null,
          wantFeeds ? get<LiveFeedsData>('live_feeds.json', 20000) : null,
        ]);
        if (version?.panelAsOf || newPanel?.asOf) reachedSnapshotHost = true;
        if (newPanel?.asOf && (!freshPanel?.asOf || newPanel.asOf >= freshPanel.asOf)) {
          freshPanel = newPanel;
          panelSource = from;
        }
        if (newFeeds?.deliveryDate && (!freshFeeds?.deliveryDate || newFeeds.deliveryDate >= freshFeeds.deliveryDate)) {
          freshFeeds = newFeeds;
        }
      }

      // 3. Live CORS-open public browser feeds (AMFI NAVs, Live Indian Market News/BSE Filings, Live USD/INR FX)
      const probeDue = opts.userAsked || nowMs < lastLiveProbeMs || nowMs - lastLiveProbeMs >= LIVE_PROBE_EVERY_MS;
      if (opts.probeLivePublicApi !== false && task.id === 'daily-prices' && probeDue) {
        lastLiveProbeMs = nowMs;
        const [mfResults, fxData, rssResults] = await Promise.all([
          Promise.all(
            LIVE_MFAPI_BENCHMARKS.map(async (b) => {
              const j = await fetchJsonWithTimeout<{ meta?: { scheme_name?: string }; data?: { nav?: string; date?: string }[] }>(
                `https://api.mfapi.in/mf/${b.code}/latest`,
                { mode: 'cors' },
                5500,
              );
              const first = j?.data?.[0];
              if (!first?.nav || !first?.date) return null;
              return {
                code: b.code,
                scheme: String(j?.meta?.scheme_name || b.fallbackName),
                nav: String(first.nav),
                date: String(first.date),
              };
            }),
          ),
          fetchJsonWithTimeout<{ result?: string; time_last_update_utc?: string; rates?: Record<string, number> }>(
            'https://open.er-api.com/v6/latest/USD',
            { mode: 'cors' },
            5500,
          ),
          Promise.all(
            LIVE_BROWSER_RSS_FEEDS.map(async (rf) => {
              const api = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(rf.url)}`;
              const j = await fetchJsonWithTimeout<{
                status?: string;
                items?: { title?: string; link?: string; pubDate?: string; description?: string }[];
              }>(api, { mode: 'cors' }, 5500);
              if (j?.status !== 'ok' || !Array.isArray(j.items)) return { feed: rf, items: [] as { title: string; link: string; source: string; pubDate: string; summary: string; kind?: string }[] };
              const cleaned = j.items
                .slice(0, 12)
                .map((it) => ({
                  title: String(it.title || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180),
                  link: String(it.link || '').trim(),
                  source: rf.source,
                  pubDate: String(it.pubDate || new Date(nowMs).toUTCString()).slice(0, 32),
                  summary: String(it.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200),
                  ...(rf.kind ? { kind: rf.kind } : {}),
                }))
                .filter((x) => x.title.length > 6);
              return { feed: rf, items: cleaned };
            }),
          ),
        ]);

        const validMf = mfResults.filter((x): x is NonNullable<typeof x> => Boolean(x));
        if (validMf.length) {
          liveMfNav = { scheme: validMf[0].scheme, nav: validMf[0].nav, date: validMf[0].date };
        }

        if (fxData?.result === 'success' && fxData.rates?.INR) {
          const inr = Number(fxData.rates.INR);
          const eur = fxData.rates.EUR ? inr / Number(fxData.rates.EUR) : 90;
          const gbp = fxData.rates.GBP ? inr / Number(fxData.rates.GBP) : 106;
          const jpy = fxData.rates.JPY ? (inr / Number(fxData.rates.JPY)) * 100 : 55;
          const aed = fxData.rates.AED ? inr / Number(fxData.rates.AED) : inr / 3.6725;
          liveFx = {
            usdInr: Math.round(inr * 100) / 100,
            eurInr: Math.round(eur * 100) / 100,
            gbpInr: Math.round(gbp * 100) / 100,
            updatedAt: fxData.time_last_update_utc || new Date(nowMs).toISOString(),
          };
          if (freshFeeds) {
            freshFeeds = {
              ...freshFeeds,
              fx: {
                base: 'USD',
                updatedAt: liveFx.updatedAt,
                usdInr: liveFx.usdInr,
                eurInr: liveFx.eurInr,
                gbpInr: liveFx.gbpInr,
                jpyInr: Math.round(jpy * 100) / 100,
                aedInr: Math.round(aed * 100) / 100,
                source: 'Live ExchangeRate API',
              },
            };
          }
        }

        if (freshFeeds) {
          const newNews = rssResults.filter((r) => !r.feed.kind).flatMap((r) => r.items);
          const newFilings = rssResults
            .filter((r) => Boolean(r.feed.kind))
            .flatMap((r) => r.items.map((it) => ({ ...it, kind: it.kind || 'BSE Notice' })));
          liveNewsAdded = newNews.length;
          liveFilingsAdded = newFilings.length;

          const updatedAmfi = [...(freshFeeds.amfiTop || [])];
          for (const m of validMf) {
            const numNav = Number(m.nav);
            if (!Number.isFinite(numNav) || numNav <= 0) continue;
            const idx = updatedAmfi.findIndex((a) => a.code === m.code);
            const row = { code: m.code, name: m.scheme, nav: Math.round(numNav * 10000) / 10000, date: m.date };
            if (idx >= 0) updatedAmfi[idx] = row;
            else updatedAmfi.unshift(row);
          }

          freshFeeds = {
            ...freshFeeds,
            builtAt: freshFeeds.builtAt || freshFeeds.generatedAt,
            generatedAt: new Date(nowMs).toISOString(),
            news: newNews.length ? mergeDedupItems(newNews, freshFeeds.news || [], 160) : freshFeeds.news,
            filings: newFilings.length ? mergeDedupItems(newFilings, freshFeeds.filings || [], 160) : freshFeeds.filings,
            amfiTop: updatedAmfi,
          };
        }
      }

      // 4. Persist newest merged snapshots into Cache API so reloads never revert to older data!
      if (freshPanel && freshPanel !== opts.currentPanel) await putCachedJson('./data/market_panel.json', freshPanel, 'synced-live');
      if (freshFeeds && freshFeeds !== opts.currentFeeds) await putCachedJson('./data/live_feeds.json', freshFeeds, 'synced-live');
    }

    if (task.id === 'weekly-check') {
      await loadKnowledgeBank().catch(() => {});
    }

    // Only stamp `daily-prices` settled if we actually landed >= expectedLatest trading day!
    // Otherwise leave it due so the continuous background auto-retry keeps checking until today's close arrives!
    const landedToday = Boolean(freshPanel?.asOf && freshPanel.asOf >= stamp);
    if (task.id !== 'daily-prices' || landedToday) {
      stampRefreshRun(task.id, nowMs);
    }
    ranIds.push(task.id);
  }

  try {
    const before = readLiveMeta();
    localStorage.setItem(
      LS_LIVE_META,
      JSON.stringify({ checkedAt: nowMs, liveMfNav: liveMfNav ?? before.liveMfNav, liveFx: liveFx ?? before.liveFx }),
    );
  } catch {
    // ignore
  }

  const panelAsOf = freshPanel?.asOf;
  const feedsDate = freshFeeds?.deliveryDate || freshFeeds?.generatedAt?.slice(0, 10);
  const stillBehindToday = Boolean(!panelAsOf || panelAsOf < stamp);
  if (reachedSnapshotHost) writeSyncStatus({ checkedAt: nowMs, panelAsOf, stillBehind: stillBehindToday });
  const noteParts = [
    `Checked ${ranIds.length} IST task${ranIds.length === 1 ? '' : 's'} (${formatIstTimestamp(nowMs)} IST)`,
    panelAsOf ? `Panel ${panelAsOf}${stillBehindToday ? ` (waiting for ${stamp} — auto-retrying)` : ' ✓ Latest'}` : null,
    liveNewsAdded ? `+${liveNewsAdded} live headlines` : null,
    liveFx ? `USD/INR ₹${liveFx.usdInr.toFixed(2)}` : null,
    liveMfNav ? `AMFI NAV ${liveMfNav.date}` : null,
  ].filter(Boolean);

  return {
    ranTasks: ranIds,
    checkedAt: nowMs,
    panel: freshPanel,
    feeds: freshFeeds,
    panelAsOf,
    feedsDate,
    liveMfNav,
    liveFx,
    liveNewsAdded,
    liveFilingsAdded,
    panelSource,
    stillBehindToday,
    note: noteParts.join(' · '),
  };
}
