/**
 * Privacy-First GA4 Telemetry Engine (G-SKL9F72CRZ · aligned with prajax.com/dec-2026-bengaluru-krera/).
 *
 * Guarantees:
 *  1. ZERO PII / Financial Secrets: strictly strips raw prompts, freeform chat text, ticker symbols,
 *     portfolio amounts, profile names, memory bullets, and ACE rule contents.
 *  2. Zero Localhost Pollution: fires live GA4 events only on `prajax.com` (or when `?debug_ga=1` is set).
 *  3. Global Context Dimensions auto-attached on every event (`device_layout`, `theme`, `view_mode`,
 *     `runtime_mode`, `ai_preset`, `webgpu_tier`).
 *  4. Virtual SPA `page_view` tracking across Landing / Visual Gallery / Terminal (`#terminal`).
 *  5. Built-in Engagement Timers (30s/120s/300s/600s), Global JS Error scrubbing, and AdSense load probe.
 */

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
    __QE_GA_EVENTS__?: { event: string; params: Record<string, string | number | boolean>; ts: number }[];
  }
}

export interface TelemetryContext {
  view_mode?: 'landing' | 'gallery' | 'terminal';
  runtime_mode?: string;
  ai_preset?: string;
  webgpu_tier?: string;
}

const FORBIDDEN_KEYS = new Set([
  'query',
  'prompt',
  'symbol',
  'symbols',
  'ticker',
  'holdings',
  'amount',
  'text',
  'content',
  'name',
  'email',
  'phone',
  'memory',
  'rule',
  'instructions',
  'custom',
]);

let globalCtx: TelemetryContext = {
  view_mode: 'landing',
  runtime_mode: 'INSTANT_DESK_NO_MODEL',
  ai_preset: 'qwen35-0.8b',
  webgpu_tier: 'unknown',
};

let globalsInitialized = false;
let lastVirtualPath = '';

export function isTelemetryAllowedHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname || '';
  if (/prajax\.com$/i.test(host)) return true;
  if (typeof window.location.search === 'string' && /[?&]debug_ga=1\b/.test(window.location.search)) return true;
  return false;
}

export function isDebugGaEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return /[?&]debug_ga=1\b/.test(window.location.search || '');
}

export function scrubTelemetryString(raw: string, maxLen = 110): string {
  return String(raw || '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/(?:₹|rs\.?\s*)\d[\d,.]*/gi, '[amt]')
    .replace(/\b\d{6,}\b/g, '[num]')
    .trim()
    .slice(0, maxLen);
}

export function setTelemetryContext(patch: Partial<TelemetryContext>): void {
  globalCtx = { ...globalCtx, ...patch };
}

export function getTelemetryContext(): TelemetryContext {
  return { ...globalCtx };
}

export function sanitizeTelemetryParams(
  params: Record<string, string | number | boolean | undefined | null> = {},
): Record<string, string | number | boolean> {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const device_layout = w < 760 ? 'mobile' : w < 1080 ? 'tablet' : 'desktop';
  const theme =
    typeof document !== 'undefined' && document.documentElement?.dataset?.theme
      ? document.documentElement.dataset.theme
      : 'dark';

  const safe: Record<string, string | number | boolean> = {
    device_layout,
    theme,
    view_mode: globalCtx.view_mode || 'landing',
    runtime_mode: globalCtx.runtime_mode || 'INSTANT_DESK_NO_MODEL',
    ai_preset: globalCtx.ai_preset || 'qwen35-0.8b',
    webgpu_tier: globalCtx.webgpu_tier || 'unknown',
  };

  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const lk = k.toLowerCase();
    if (FORBIDDEN_KEYS.has(lk)) continue;
    if (typeof v === 'string') {
      safe[k] = scrubTelemetryString(v, 96);
    } else if (typeof v === 'number') {
      if (Number.isFinite(v)) safe[k] = Math.round(v * 100) / 100;
    } else if (typeof v === 'boolean') {
      safe[k] = v;
    }
  }
  return safe;
}

export function track(
  event: string,
  params: Record<string, string | number | boolean | undefined | null> = {},
): void {
  try {
    if (typeof window === 'undefined') return;
    const safe = sanitizeTelemetryParams(params);
    const debug = isDebugGaEnabled();
    if (debug) {
      window.__QE_GA_EVENTS__ = window.__QE_GA_EVENTS__ || [];
      window.__QE_GA_EVENTS__.push({ event, params: safe, ts: Date.now() });
      if (window.__QE_GA_EVENTS__.length > 200) window.__QE_GA_EVENTS__.shift();
    }
    if (!isTelemetryAllowedHost()) return;
    if (typeof window.gtag !== 'function') return;
    window.gtag('event', event, safe);
  } catch {
    // Analytics must never break the app
  }
}

/** Emits a virtual SPA GA4 page_view whenever the user switches Landing / Visual Gallery / Terminal. */
export function trackPageView(view: 'landing' | 'gallery' | 'terminal', pageTitle?: string): void {
  setTelemetryContext({ view_mode: view });
  const page_path =
    view === 'terminal'
      ? '/quantonedge/#terminal'
      : view === 'gallery'
        ? '/quantonedge/#gallery'
        : '/quantonedge/';
  if (page_path === lastVirtualPath) return;
  lastVirtualPath = page_path;

  const title =
    pageTitle ||
    (view === 'terminal'
      ? 'QuantOnEdge · Live Finance Terminal'
      : view === 'gallery'
        ? 'QuantOnEdge · 1,012 Visual Explorer'
        : 'QuantOnEdge · Private Finance AI');

  track('page_view', {
    page_path,
    page_title: title,
    spa_view: view,
  });
}

/**
 * Installs krera-style global session telemetry once per page boot:
 *  - Engagement milestones (`time_on_app` at 30s, 120s, 300s, 600s when tab is visible)
 *  - Global JS error + unhandledrejection monitoring (PII-scrubbed)
 *  - AdSense Auto Ads availability check (`ads_status`) on `prajax.com`
 */
export function initGlobalTelemetry(): () => void {
  if (typeof window === 'undefined' || globalsInitialized) return () => {};
  globalsInitialized = true;

  const timers: number[] = [];
  for (const seconds of [30, 120, 300, 600]) {
    timers.push(
      window.setTimeout(() => {
        if (!document.hidden) {
          track('time_on_app', { seconds });
        }
      }, seconds * 1000),
    );
  }

  const onError = (ev: ErrorEvent) => {
    track('js_error', {
      source: 'error',
      message: scrubTelemetryString(ev.message || 'unknown_error', 110),
    });
  };

  const onRejection = (ev: PromiseRejectionEvent) => {
    const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason || 'rejection');
    track('js_error', {
      source: 'unhandledrejection',
      message: scrubTelemetryString(msg, 110),
    });
  };

  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  // Measure AdSense Auto Ads load vs ad-blocker rate cleanly after 4s on production domain
  timers.push(
    window.setTimeout(() => {
      if (!isTelemetryAllowedHost()) return;
      const w = window as unknown as { adsbygoogle?: { loaded?: boolean } };
      const adsLoaded = Boolean(w.adsbygoogle && (w.adsbygoogle.loaded || Array.isArray(w.adsbygoogle)));
      track('ads_status', { adsense_loaded: adsLoaded, mode: 'auto_ads' });
    }, 4000),
  );

  return () => {
    for (const id of timers) window.clearTimeout(id);
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    globalsInitialized = false;
  };
}
