import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Disc3, Maximize2, Radar, Search } from 'lucide-react';
import { ALGO_COUNT } from '../core/algoCount';
import { niceDate } from '../core/stockHistory';

interface DrilldownStock {
  sym: string;
  name?: string;
  price: number;
  change: number;
  turnoverCr?: number;
  sub?: string;
  action?: string;
}

interface DrilldownBucket {
  label: string;
  tone?: string;
  items: DrilldownStock[];
}

interface VizFrameProps {
  viz: string;
  height?: number;
  data: Record<string, unknown>;
  caption?: string;
  theme: 'dark' | 'light';
  chromeless?: boolean;
  defer?: boolean;
  onAction?: (cmd: string) => void;
  onTickerClick?: (ticker: string, anchor?: { x: number; y: number }, strict?: boolean) => void;
  onExpand?: () => void;
}

function normBandKey(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[−–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Sandboxed zero-network iframe host for all 119 single-source D3 chart types.
 * Supports:
 *   - Lazy mount via IntersectionObserver (`defer`)
 *   - 360° Radial TickerWheel forwarding for clicked chart tickers
 *   - In-place Drill-Down Stack (`data.drilldowns`): clicking any distribution bar expands
 *     into the exact stock list for that band, with a crisp "← Back to Chart" return button
 *     and band switcher pills (zero iframe unmount / instant back!).
 */
export const VizFrame: React.FC<VizFrameProps> = React.memo(({
  viz,
  height = 220,
  data,
  caption,
  theme,
  chromeless = false,
  defer = false,
  onAction,
  onTickerClick,
  onExpand,
}) => {
  const frameId = useId();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [mounted, setMounted] = useState(!defer);
  const [loaded, setLoaded] = useState(false);
  const [measuredH, setMeasuredH] = useState(height + 16);
  const mountedRef = useRef(mounted);
  mountedRef.current = mounted;

  // In-place drill-down stack state
  const [activeDrillKey, setActiveDrillKey] = useState<string | null>(null);
  const [drillQuery, setDrillQuery] = useState('');
  const [drillSort, setDrillSort] = useState<'change' | 'turnover'>('change');

  const drilldowns = useMemo(() => {
    const raw = data?.drilldowns;
    if (!raw || typeof raw !== 'object') return null;
    const map = raw as Record<string, DrilldownBucket>;
    const keys = Object.keys(map);
    return keys.length > 0 ? map : null;
  }, [data]);

  const drillEntries = useMemo(() => (drilldowns ? Object.entries(drilldowns) : []), [drilldowns]);

  const matchDrillKey = useMemo(() => {
    if (!drilldowns) return () => null;
    const normMap = new Map<string, string>();
    for (const k of Object.keys(drilldowns)) normMap.set(normBandKey(k), k);
    return (candidate: string): string | null => {
      if (drilldowns[candidate]) return candidate;
      const n = normBandKey(candidate);
      if (normMap.has(n)) return normMap.get(n)!;
      // Handle partial/ellipsized bar labels or tooltip prefixes
      for (const [nk, orig] of normMap.entries()) {
        if (n.startsWith(nk) || nk.startsWith(n.replace(/…$/, ''))) return orig;
      }
      return null;
    };
  }, [drilldowns]);

  useEffect(() => {
    setMeasuredH(height + 16);
  }, [height]);

  useEffect(() => {
    setActiveDrillKey(null);
    setDrillQuery('');
  }, [data]);

  // Auto-hibernate offscreen D3 iframes (>550px away from viewport) to keep long chats under ~80MB RAM,
  // while preserving exact measuredH so scrolling never jumps!
  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setMounted(true);
      return;
    }
    let hibernateTimer: number | null = null;
    const io = new IntersectionObserver(
      (entries) => {
        const vis = Boolean(entries[0]?.isIntersecting);
        if (vis) {
          if (hibernateTimer != null) {
            window.clearTimeout(hibernateTimer);
            hibernateTimer = null;
          }
          if (!mountedRef.current) {
            setLoaded(false);
            setMounted(true);
          }
        } else if (mountedRef.current && !activeDrillKey) {
          // Grace delay (1.2s) before hibernating so quick scroll bounces stay instant
          hibernateTimer = window.setTimeout(() => {
            setMounted(false);
            setLoaded(false);
          }, 1200);
        }
      },
      { rootMargin: defer ? '80px 0px' : '550px 0px' },
    );
    io.observe(el);
    return () => {
      if (hibernateTimer != null) window.clearTimeout(hibernateTimer);
      io.disconnect();
    };
  }, [defer, activeDrillKey]);

  const pushSpec = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    // Strip drilldowns payload before sending to D3 iframe to keep postMessage tiny & fast
    const { drilldowns: _ignored, drillTitle: _ignored2, ...vizData } = data || {};
    win.postMessage(
      {
        __kpViz: true,
        id: frameId,
        spec: {
          type: viz,
          viz,
          height,
          theme,
          data: vizData,
        },
      },
      '*',
    );
  };

  useEffect(() => {
    if (loaded) pushSpec();
  }, [loaded, viz, height, theme, data]);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (!ev.data || typeof ev.data !== 'object') return;
      if (ev.data.__kpVizWheel && ev.data.id === frameId) {
        const w = ev.data.__kpVizWheel as { dx?: number; dy?: number; mode?: number };
        const scale = w.mode === 1 ? 28 : w.mode === 2 ? 320 : 1;
        const dy = Number(w.dy || 0) * scale;
        if (Number.isFinite(dy) && Math.abs(dy) > 0.2) {
          const scroller = hostRef.current?.closest('.kp-stream, .kp-modal-body, .kp-inspector-body') as HTMLElement | null;
          if (scroller) scroller.scrollTop += dy;
          else window.scrollBy(0, dy);
        }
        return;
      }
      if (ev.data.__kpVizHeight && ev.data.id === frameId) {
        const h = Number(ev.data.__kpVizHeight);
        if (Number.isFinite(h) && h >= 100 && h <= 900) {
          setMeasuredH(h);
        }
      }
      if (ev.data.__kpTicker && ev.source === iframeRef.current?.contentWindow) {
        const raw = String(ev.data.__kpTicker);
        const drillHit = matchDrillKey(raw);
        if (drillHit) {
          setActiveDrillKey(drillHit);
          setDrillQuery('');
          iframeRef.current?.contentWindow?.postMessage({ __kpHideTip: true }, '*');
          return;
        }
        const rect = iframeRef.current?.getBoundingClientRect();
        const anchor = rect
          ? { x: rect.left + (Number(ev.data.x) || rect.width / 2), y: rect.top + (Number(ev.data.y) || rect.height / 2) }
          : undefined;
        onTickerClick?.(raw, anchor, false);
      }
      if (ev.data.__kpChartTicker && ev.source === iframeRef.current?.contentWindow) {
        const raw = String(ev.data.__kpChartTicker);
        const drillHit = matchDrillKey(raw);
        if (drillHit) {
          setActiveDrillKey(drillHit);
          setDrillQuery('');
          iframeRef.current?.contentWindow?.postMessage({ __kpHideTip: true }, '*');
          return;
        }
        const rect = iframeRef.current?.getBoundingClientRect();
        const anchor = rect
          ? { x: rect.left + (Number(ev.data.x) || rect.width / 2), y: rect.top + (Number(ev.data.y) || rect.height / 2) }
          : undefined;
        onTickerClick?.(raw, anchor, true);
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [frameId, onTickerClick, matchDrillKey]);

  const activeBucket = activeDrillKey && drilldowns ? drilldowns[activeDrillKey] : null;
  const visibleDrillItems = useMemo(() => {
    if (!activeBucket) return [];
    const q = drillQuery.trim().toLowerCase();
    const list = activeBucket.items.filter(
      (it) => !q || it.sym.toLowerCase().includes(q) || (it.name || '').toLowerCase().includes(q),
    );
    return [...list].sort((a, b) =>
      drillSort === 'turnover'
        ? (b.turnoverCr || 0) - (a.turnoverCr || 0)
        : activeBucket.tone === 'down'
          ? a.change - b.change
          : b.change - a.change,
    );
  }, [activeBucket, drillQuery, drillSort]);

  return (
    <div ref={hostRef} className={chromeless ? 'kp-viz-chromeless' : 'kp-viz-box'}>
      {/* Keep iframe mounted while drilled down so "← Back to Chart" is instantaneous (0ms) */}
      {mounted ? (
        <iframe
          ref={iframeRef}
          src={`./viz/viz.html?v=${__VIZ_VERSION__}`}
          title={`Chart: ${viz}`}
          className="kp-viz-frame"
          style={{ height: `${measuredH}px`, display: activeBucket ? 'none' : 'block' }}
          sandbox="allow-scripts allow-same-origin"
          onLoad={() => {
            // A chart that was clicked has the keyboard. Escape closes the window it is in, as everywhere else.
            iframeRef.current?.contentWindow?.addEventListener('keydown', (e) => {
              if (e.key === 'Escape') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            });
            setLoaded(true);
            setTimeout(pushSpec, 25);
          }}
        />
      ) : (
        !activeBucket && (
          <div
            style={{
              height: `${measuredH}px`,
              display: 'grid',
              placeItems: 'center',
              fontSize: 11.5,
              color: 'var(--kp-text-3)',
              letterSpacing: '0.04em',
            }}
          >
            {viz.toUpperCase()} · Restores on scroll
          </div>
        )
      )}

      {/* Interactive Band Drill-Down View (with "← Back to Move Bands" return stack) */}
      {activeBucket && (
        <div className="kp-viz-drill" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="kp-try-chip kp-lime-text"
                onClick={() => {
                  setActiveDrillKey(null);
                  setDrillQuery('');
                }}
                style={{ borderColor: 'var(--kp-lime-ring)', fontWeight: 600 }}
              >
                <ArrowLeft size={13} /> Back to Move Bands
              </button>
              <strong style={{ fontSize: 13.5 }}>
                {activeBucket.label}
              </strong>
              <span className={`kp-badge ${activeBucket.tone === 'up' ? 'up' : activeBucket.tone === 'down' ? 'down' : 'blue'}`}>
                {activeBucket.items.length} stocks
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <div style={{ position: 'relative' }}>
                <Search size={12} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--kp-text-3)' }} />
                <input
                  value={drillQuery}
                  onChange={(e) => setDrillQuery(e.target.value)}
                  placeholder="Filter tickers…"
                  style={{
                    padding: '4px 10px 4px 26px',
                    borderRadius: 999,
                    border: '1px solid var(--kp-hairline-strong)',
                    background: 'var(--kp-well)',
                    fontSize: 11.5,
                    width: 145,
                    outline: 'none',
                  }}
                />
              </div>
              <button
                type="button"
                className={`kp-stage-tab ${drillSort === 'change' ? 'active' : ''}`}
                style={{ fontSize: 10.5, padding: '3px 8px' }}
                onClick={() => setDrillSort('change')}
              >
                Move %
              </button>
              <button
                type="button"
                className={`kp-stage-tab ${drillSort === 'turnover' ? 'active' : ''}`}
                style={{ fontSize: 10.5, padding: '3px 8px' }}
                onClick={() => setDrillSort('turnover')}
              >
                Turnover
              </button>
            </div>
          </div>

          {/* Quick Band Switcher Pills */}
          <div style={{ display: 'flex', gap: 5, overflowX: 'auto', paddingBottom: 2 }}>
            {drillEntries.map(([key, bucket]) => (
              <button
                key={key}
                type="button"
                className={`kp-stage-tab ${key === activeDrillKey ? 'active' : ''}`}
                style={{ fontSize: 10.5, padding: '3px 8px', whiteSpace: 'nowrap', flexShrink: 0 }}
                onClick={() => {
                  setActiveDrillKey(key);
                  setDrillQuery('');
                }}
              >
                {bucket.label} ({bucket.items.length})
              </button>
            ))}
          </div>

          {/* Scrollable Stock List for Selected Band */}
          <div style={{ maxHeight: 330, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 5, paddingRight: 2 }}>
            {visibleDrillItems.map((st) => {
              const pos = st.change >= 0;
              return (
                <div
                  key={st.sym}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '7px 10px',
                    borderRadius: 10,
                    background: 'var(--kp-elev, var(--kp-well))',
                    border: '1px solid var(--kp-hairline)',
                  }}
                >
                  <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="kp-wheel-chip"
                      title={`Spin 360° Radial Wheel for ${st.sym}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onTickerClick?.(st.sym, { x: e.clientX, y: e.clientY }, false);
                      }}
                    >
                      <Disc3 size={12} className="kp-wheel-chip-ico" />
                      <span>{st.sym}</span>
                    </button>
                    <span style={{ fontSize: 11.5, color: 'var(--kp-text-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 220 }}>
                      {st.name || st.sub || ''}
                    </span>
                    {st.turnoverCr != null && st.turnoverCr > 0 && (
                      <span className="mono" style={{ fontSize: 10.5, color: 'var(--kp-text-3)' }}>
                        ₹{st.turnoverCr.toLocaleString('en-IN', { maximumFractionDigits: 1 })} Cr
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                    <div className="tabular" style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                        ₹{st.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                      </div>
                      <div className={pos ? 'tone-up' : 'tone-down'} style={{ fontSize: 11, fontWeight: 600 }}>
                        {pos ? '+' : ''}
                        {st.change.toFixed(2)}%
                      </div>
                    </div>
                    {onAction && (
                      <button
                        type="button"
                        className="kp-try-chip"
                        style={{ padding: '4px 8px', fontSize: 10.5, whiteSpace: 'nowrap' }}
                        onClick={() => onAction(st.action || `/anomalies ${st.sym}`)}
                        title={`Run all ${ALGO_COUNT} detectors on ${st.sym}`}
                      >
                        <Radar size={11} /> {ALGO_COUNT} detectors
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {!visibleDrillItems.length && (
              <div style={{ padding: 12, fontSize: 12, color: 'var(--kp-text-3)', textAlign: 'center' }}>
                No stocks in &ldquo;{activeBucket.label}&rdquo;{drillQuery ? ` matching "${drillQuery}"` : ''}.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Subtle quick-band pills directly below bar chart so click-to-expand is unmistakable */}
      {!activeBucket && drillEntries.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            overflowX: 'auto',
            padding: '6px 12px 4px',
            borderTop: '1px solid var(--kp-hairline)',
          }}
        >
          <span style={{ fontSize: 10.5, color: 'var(--kp-text-3)', whiteSpace: 'nowrap', flexShrink: 0, marginRight: 2 }}>
            Expand band:
          </span>
          {drillEntries.map(([key, bucket]) => (
            <button
              key={key}
              type="button"
              className="kp-stage-tab"
              style={{ fontSize: 10.5, padding: '2px 8px', whiteSpace: 'nowrap', flexShrink: 0 }}
              onClick={() => {
                setActiveDrillKey(key);
                setDrillQuery('');
              }}
            >
              {bucket.label} · {bucket.items.length}
            </button>
          ))}
        </div>
      )}

      {(caption || onExpand) && !activeBucket && (() => {
        const capText = caption || `${viz.toUpperCase()} interactive chart`;
        const archMatch = /^Archived reference\s*\(([^)]+)\)\s*·?\s*(.*)$/i.exec(capText);
        return (
          <div className="kp-viz-caption">
            <span>
              {archMatch ? (
                <>
                  <span className="kp-cap-archive-tag">ARCHIVE · {archMatch[1].replace(/\d{4}-\d\d-\d\d/, (d) => niceDate(d))}</span>{' '}
                  {archMatch[2]}
                </>
              ) : (
                capText
              )}
            </span>
            {onExpand && (
              <button type="button" className="kp-foot-btn" onClick={onExpand} title="Expand / Pin visualization">
                <Maximize2 size={12} /> Expand
              </button>
            )}
          </div>
        );
      })()}
    </div>
  );
});
