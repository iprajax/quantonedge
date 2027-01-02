import type { LiveFeedsData, MarketPanelData } from '../types';
import { getCachedKnowledgeBank, loadKnowledgeBank } from './knowledgeBank';
import { panelStamp, putCachedJson } from './dataCache';
import { plain } from './newsFeeds';
import { niceDate } from './stockHistory';
import { LocalStore } from './storage';

/** When the prices of a trading day reach this site: the times of the data refresh (scripts/kp/data-timer.yaml). */
export const PRICES_ARRIVE = 'NSE publishes the day\'s prices around 7 pm. The data of this site is refreshed at 7:15 pm, 9:15 pm and 12:15 am, and again at 10:15 am from Monday to Friday.';

/**
 * Looks for newer market data. Times are Indian time (UTC+05:30).
 * While the terminal is open this runs every few minutes as long as a session is missing, and then every 15 minutes for news
 * and exchange rates. Nothing about the user's holdings is ever sent.
 */
export type RefreshFrequency = 'DAILY' | 'WEEKLY';

export interface RefreshTaskDef {
  id: 'daily-prices' | 'weekly-check';
  every: RefreshFrequency;
  everyLabel: string;
  title: string;
  what: string;
}

export const REFRESH_TASKS: RefreshTaskDef[] = [
  {
    id: 'daily-prices',
    every: 'DAILY',
    everyLabel: 'Every day',
    title: 'Latest NSE & BSE closing prices',
    what: 'Asks this site whether it has newer prices, delivery figures and filings than this browser, and downloads them only then.',
  },
  {
    id: 'weekly-check',
    every: 'WEEKLY',
    everyLabel: 'Every Saturday',
    title: 'Strategy screens',
    what: 'Loads the library of strategy screens, if it is not loaded yet.',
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

/**
 * When a headline or filing was published, in milliseconds. Sources write this in several ways; a time without a zone is
 * Indian time. NaN when it cannot be read.
 */
export function newsTimeMs(raw: string): number {
  const nse = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{2}:\d{2})\S*)?$/.exec(raw.trim());
  if (nse) return Date.parse(`${nse[1]} ${nse[2]} ${nse[3]} ${nse[4] || '00:00'} GMT+0530`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return Date.parse(`${raw}T00:00:00+05:30`);
  return Date.parse(raw);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '1 Jan, 11:05 pm IST'; the year is added when it is not this year's, and the time left out when the source gives only a day. */
export function formatNewsTime(raw: string, nowMs: number = Date.now()): string {
  const at = newsTimeMs(raw);
  if (!Number.isFinite(at)) return raw;
  const p = toIstParts(at);
  const day = `${p.day} ${MONTHS[p.month - 1]}${p.year === toIstParts(nowMs).year ? '' : ` ${p.year}`}`;
  if (!p.hour && !p.minute) return day;
  return `${day}, ${p.hour % 12 || 12}:${String(p.minute).padStart(2, '0')} ${p.hour < 12 ? 'am' : 'pm'} IST`;
}

/** Start of the current turn: 7 pm for the daily check, Saturday for the weekly one. */
export function periodStartMs(every: RefreshFrequency, nowMs: number = Date.now()): number {
  const p = toIstParts(nowMs);
  if (every === 'DAILY') {
    const baseDay = p.hour >= CLOSE_HOUR_IST ? p.day : p.day - 1;
    return fromIstWall(p.year, p.month, baseDay, CLOSE_HOUR_IST, 0);
  }
  // Previous or same Saturday (dow === 6)
  const diff = (p.dow + 1) % 7; // Sat->0, Sun->1, Mon->2 ... Fri->6
  return fromIstWall(p.year, p.month, p.day - diff, 0, 0);
}

/** Start of the next turn. */
export function nextStartMs(every: RefreshFrequency, nowMs: number = Date.now()): number {
  const s = toIstParts(periodStartMs(every, nowMs));
  return every === 'DAILY' ? fromIstWall(s.year, s.month, s.day + 1, CLOSE_HOUR_IST, 0) : fromIstWall(s.year, s.month, s.day + 7, 0, 0);
}

/** Whether the last run was before the current turn. */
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
    return { dataDate: clean || 'unknown', expectedLatest: expected, fresh: false, weekdaysBehind: 0, label: 'Saved data, with no date' };
  }
  if (clean >= expected) {
    return { dataDate: clean, expectedLatest: expected, fresh: true, weekdaysBehind: 0, label: `Up to date (${niceDate(clean)})` };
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
    label: behind === 0 ? `Up to date (${niceDate(clean)})` : `Prices of ${niceDate(clean)}, ${behind} trading day${behind === 1 ? '' : 's'} behind`,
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
  /** Dated after the last close, like an exchange rate published on a Saturday: no market closed on that day. */
  afterClose?: boolean;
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
  const shortDate = `${dd} ${MONTHS[(mm || 1) - 1] || ''}`.trim();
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
    afterClose: clean > f.expectedLatest,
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
  /** False when neither this site nor a mirror of it answered. */
  reachedHost?: boolean;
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
    return { phase: 'POST_CLOSE_PENDING', label: 'Market closed · NSE publishes today\'s prices around 7 pm IST' };
  }
  return { phase: 'EOD_EXPECTED', label: 'Market closed · this site fetches today\'s prices at 7:15 pm, 9:15 pm and 12:15 am' };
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
    for (const n of feeds.news) {
      const t = newsTimeMs(n.pubDate || '');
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
  /** When the price files last changed. Later than the panel's own time means its prices were corrected for the same date. */
  panelBuiltAt?: string;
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

/** Reads a large file however slow the line is, and gives up only when nothing has arrived for `stallMs`. */
async function fetchJsonUnlessStalled<T>(url: string, init: RequestInit, stallMs = 20000): Promise<T | null> {
  const ac = new AbortController();
  let timer = setTimeout(() => ac.abort(), stallMs);
  try {
    const res = await fetch(url, { ...init, signal: ac.signal });
    if (!res.ok) return null;
    const reader = res.body?.getReader();
    if (!reader) return (await res.json()) as T;
    const chunks: BlobPart[] = [];
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      chunks.push(part.value);
      clearTimeout(timer);
      timer = setTimeout(() => ac.abort(), stallMs);
    }
    return JSON.parse(await new Blob(chunks).text()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** A fund value's date, '01-Jan-2027' from AMFI or '24-12-2026' from MFAPI, as YYYY-MM-DD; '' when it is neither. */
function navDay(raw: string): string {
  const m = /^(\d{1,2})-(\d{2}|[A-Za-z]{3})-(\d{4})$/.exec(raw.trim());
  const month = m ? (/\d/.test(m[2]) ? Number(m[2]) : MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase()) + 1) : 0;
  return m && month ? formatIsoDate(Number(m[3]), month, Number(m[1])) : '';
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

/** One setting for every outside service, shared with web search (`/web off`, and the switch in Setup). */
export const outsideCallsAllowed = (): boolean => LocalStore.getWebSearchAuto();

/**
 * Runs due post-market IST refresh tasks (or a forced sync) across ALL CORS-open sources:
 * 1. Reads same-origin `./data/data_version.json` (under 1 KB) and downloads the panel or feeds only if it names newer ones.
 * 2. If still behind the expected session, asks the GitHub Raw / jsDelivr mirrors the same way.
 * 3. At most every 15 minutes, or when the user asks, pulls live CORS-open public feeds (0 user symbols ever sent!):
 *    - AMFI Nifty/Sensex/Midcap live NAVs (`api.mfapi.in`)
 *    - Live Indian market news & BSE Notices (`api.rss2json.com`)
 *    - Live USD/INR, EUR/INR, GBP/INR, JPY/INR FX (`open.er-api.com`)
 * 4. Persists the newest merged `panel` & `feeds` into Cache API (`putCachedJson`) so reloads stay fresh.
 * With outside services switched off, only step 1 runs.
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
  const outside = opts.probeLivePublicApi !== false && outsideCallsAllowed();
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
    if (task.id === 'daily-prices') {
      // 1 and 2. This site first, then the mirrors, but only while a session is missing.
      const sources: { base: string; from: 'origin' | 'github-mirror' }[] = [
        { base: './data', from: 'origin' },
        ...(outside ? MIRROR_BASES.map((base) => ({ base, from: 'github-mirror' as const })) : []),
      ];
      for (const { base, from } of sources) {
        if (from === 'github-mirror' && freshPanel?.asOf && freshPanel.asOf >= stamp) break;
        const init: RequestInit = { cache: 'no-store', ...(from === 'github-mirror' ? { mode: 'cors' as const } : {}) };
        const at = (file: string) => `${base}/${file}?v=${bust}`;
        const version = await fetchJsonWithTimeout<DataVersion>(at('data_version.json'), init, 6000);
        setTradingHolidays(version?.holidays);
        const wantPanel = !freshPanel?.asOf || (version?.panelAsOf ? panelStamp(version) > panelStamp(freshPanel) : false);
        const wantFeeds = version?.deliveryDate
          ? !freshFeeds?.deliveryDate ||
            version.deliveryDate > freshFeeds.deliveryDate ||
            (version.deliveryDate === freshFeeds.deliveryDate && version.generatedAt > (freshFeeds.builtAt || freshFeeds.generatedAt || ''))
          : !freshFeeds?.deliveryDate;
        const [newPanel, newFeeds] = await Promise.all([
          wantPanel ? fetchJsonUnlessStalled<MarketPanelData>(at('market_panel.json'), init) : null,
          wantFeeds ? fetchJsonUnlessStalled<LiveFeedsData>(at('live_feeds.json'), init) : null,
        ]);
        if (version?.panelAsOf || newPanel?.asOf) reachedSnapshotHost = true;
        if (newPanel?.asOf && (!freshPanel?.asOf || panelStamp(newPanel) >= panelStamp(freshPanel))) {
          freshPanel = newPanel;
          panelSource = from;
        }
        if (newFeeds?.deliveryDate && (!freshFeeds?.deliveryDate || newFeeds.deliveryDate >= freshFeeds.deliveryDate)) {
          freshFeeds = newFeeds;
        }
      }

      // 3. Live CORS-open public browser feeds (AMFI NAVs, Live Indian Market News/BSE Filings, Live USD/INR FX)
      const probeDue = opts.userAsked || nowMs < lastLiveProbeMs || nowMs - lastLiveProbeMs >= LIVE_PROBE_EVERY_MS;
      if (outside && probeDue) {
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
                  title: plain(String(it.title || '')).slice(0, 180),
                  link: String(it.link || '').trim(),
                  source: rf.source,
                  pubDate: String(it.pubDate || '').replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/, '$1T$2Z'), // rss2json gives UTC and does not say so
                  summary: plain(String(it.description || '')).slice(0, 200),
                  ...(rf.kind ? { kind: rf.kind } : {}),
                }))
                .filter((x) => x.title.length > 6);
              return { feed: rf, items: cleaned };
            }),
          ),
        ]);

        const validMf = mfResults.filter((x): x is NonNullable<typeof x> => Boolean(x));

        const rates = fxData?.rates;
        if (fxData?.result === 'success' && rates?.INR && rates.EUR && rates.GBP && rates.JPY && rates.AED) {
          const inr = Number(rates.INR);
          const eur = inr / Number(rates.EUR);
          const gbp = inr / Number(rates.GBP);
          const jpy = (inr / Number(rates.JPY)) * 100;
          const aed = inr / Number(rates.AED);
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

          // The nightly file is often newer than MFAPI, so a fund's row changes only for a later day. Dates stay in AMFI's form.
          const updatedAmfi = [...(freshFeeds.amfiTop || [])];
          for (const m of validMf) {
            const day = navDay(m.date);
            const nav = Number(m.nav);
            if (!day || !(nav > 0)) continue;
            const idx = updatedAmfi.findIndex((a) => a.code === m.code);
            if (idx >= 0 && navDay(updatedAmfi[idx].date) >= day) continue;
            const row = { code: m.code, name: idx >= 0 ? updatedAmfi[idx].name : m.scheme, nav: Math.round(nav * 100) / 100, date: `${day.slice(8)}-${MONTHS[Number(day.slice(5, 7)) - 1]}-${day.slice(0, 4)}` };
            if (idx >= 0) updatedAmfi[idx] = row;
            else updatedAmfi.unshift(row);
          }
          const shown = validMf.length ? updatedAmfi.find((a) => a.code === validMf[0].code) : undefined;
          if (shown) liveMfNav = { scheme: shown.name, nav: String(shown.nav), date: shown.date };

          freshFeeds = {
            ...freshFeeds,
            builtAt: freshFeeds.builtAt || freshFeeds.generatedAt,
            generatedAt: new Date(nowMs).toISOString(),
            news: newNews.length
              ? mergeDedupItems(newNews, freshFeeds.news || [], 400)
                  .sort((a, b) => (newsTimeMs(b.pubDate) || 0) - (newsTimeMs(a.pubDate) || 0))
                  .slice(0, 160)
              : freshFeeds.news,
            filings: newFilings.length ? mergeDedupItems(newFilings, freshFeeds.filings || [], 160) : freshFeeds.filings,
            amfiTop: updatedAmfi,
          };
        }
      }

      // 4. Persist newest merged snapshots into Cache API so reloads never revert to older data!
      if (freshPanel && freshPanel !== opts.currentPanel) await putCachedJson('./data/market_panel.json', freshPanel, 'synced-live');
      if (freshFeeds && freshFeeds !== opts.currentFeeds) await putCachedJson('./data/live_feeds.json', freshFeeds, 'synced-live');
    }

    // Only what worked is stamped. The price check stays due until the expected session has landed, so the background loop
    // keeps looking for it.
    const done = task.id === 'daily-prices' ? Boolean(freshPanel?.asOf && freshPanel.asOf >= stamp) : (await loadKnowledgeBank()).count > 0;
    if (done) stampRefreshRun(task.id, nowMs);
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
    !ranIds.includes('daily-prices')
      ? null
      : !reachedSnapshotHost
        ? 'Prices not checked: this site did not answer'
        : stillBehindToday
          ? `Prices go up to ${panelAsOf}; ${stamp} is not here yet`
          : `Prices are the latest, ${panelAsOf}`,
    liveNewsAdded ? `${liveNewsAdded} live headlines` : null,
    liveFx ? `1 US dollar is ₹${liveFx.usdInr.toFixed(2)}` : null,
    ranIds.includes('weekly-check') ? (getCachedKnowledgeBank()?.count ? 'strategy screens are loaded' : 'strategy screens could not be loaded') : null,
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
    reachedHost: reachedSnapshotHost,
    note: noteParts.join(' · '),
  };
}
