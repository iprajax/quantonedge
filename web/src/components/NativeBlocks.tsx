import React from 'react';
import { Disc3, X } from 'lucide-react';
import type { CardBlock, MoverRow } from '../types';
import { VizFrame } from './VizFrame';
import { rowButton } from './rowButton';

interface NativeBlocksProps {
  blocks: CardBlock[];
  theme: 'dark' | 'light';
  onAction: (cmd: string) => void;
  onTickerClick: (ticker: string, anchor?: { x: number; y: number }, strict?: boolean) => void;
  resolveTicker?: (raw: string) => string | null;
  onExpandViz?: () => void;
}

const NON_TICKER_WORDS = new Set([
  'ALL', 'AND', 'AVG', 'BUY', 'SELL', 'HOLD', 'HIGH', 'LOW', 'OPEN', 'CLOSE', 'TOTAL', 'NET', 'MAX', 'MIN',
  'YES', 'NO', 'PASS', 'FAIL', 'UP', 'DOWN', 'FLAT', 'GAP', 'BULLISH', 'BEARISH', 'NEUTRAL', 'LONG', 'SHORT',
  'FII', 'DII', 'PRO', 'CLIENT', 'CALL', 'PUT', 'PCR', 'OI', 'IV', 'EPS', 'PE', 'PB', 'ROE', 'ROCE', 'CAGR',
  'RSI', 'MACD', 'SMA', 'EMA', 'ATR', 'ADX', 'OBV', 'VAR', 'CVAR', 'VIX', 'NSE', 'INDIA', 'INDEX', 'SECTOR',
  'STOCK', 'PRICE', 'VALUE', 'SCORE', 'RISK', 'NEWS', 'LIVE', 'CASH', 'DEBT', 'GOLD', 'NIFTY', 'SENSEX',
  'TODAY', 'DATE', 'TIME', 'NAME', 'KIND', 'TYPE', 'MODE', 'PLAN', 'STEP', 'RULE', 'FREE', 'BEST', 'TOP',
  'CUSUM', 'HURST', 'AMIHUD', 'EWMA', 'WELCH', 'GARCH', 'CAPM', 'ALPHA', 'BETA', 'TAIL', 'HITS', 'ALGOS',
  'NONE', 'N/A', 'INR', 'USD', 'CR', 'LAKH', 'PCT', 'VOL', 'DELIV', 'CHURN', 'STREAK', 'RANK', 'GRADE',
]);

function detectCellTicker(raw: string, resolveTicker?: (s: string) => string | null): string | null {
  const s = (raw || '').trim();
  if (!s || s.length > 48) return null;
  if (resolveTicker) return resolveTicker(s);
  const tok = s.replace(/^[@★•]+/, '').trim();
  if (/^[A-Z][A-Z0-9&-]{1,14}$/.test(tok) && !NON_TICKER_WORDS.has(tok)) return tok;
  return null;
}

function toneClass(tone?: string): string {
  switch (tone) {
    case 'up':
    case 'green':
      return 'tone-up';
    case 'down':
    case 'red':
      return 'tone-down';
    case 'warn':
    case 'saffron':
      return 'tone-warn';
    case 'blue':
      return 'tone-blue';
    case 'violet':
      return 'tone-violet';
    default:
      return '';
  }
}

function badgeToneClass(tone?: string): string {
  switch (tone) {
    case 'up':
    case 'green':
      return 'up';
    case 'down':
    case 'red':
      return 'down';
    case 'warn':
    case 'saffron':
      return 'warn';
    case 'blue':
      return 'blue';
    case 'violet':
      return 'violet';
    default:
      return '';
  }
}

const RemoveButton: React.FC<{ command: string; label: string; onAction: (cmd: string) => void }> = ({ command, label, onAction }) => (
  <button
    type="button"
    className="kp-icon-mini"
    aria-label={`Remove ${label}`}
    title="Remove"
    onClick={(e) => {
      e.stopPropagation();
      onAction(command);
    }}
  >
    <X size={13} />
  </button>
);

const Sparkline: React.FC<{ data?: number[]; positive?: boolean }> = ({ data, positive = true }) => {
  if (!data || data.length < 2) return <div style={{ width: 70, height: 22 }} />;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pts = data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * 68 + 1;
      const y = 21 - ((v - min) / span) * 18;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke = positive ? 'var(--kp-up)' : 'var(--kp-down)';
  return (
    <svg width="70" height="22" viewBox="0 0 70 22" aria-hidden="true">
      <polyline fill="none" stroke={stroke} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  );
};

const GaugeSvg: React.FC<{ value: number; left?: string; right?: string; label: string; sub?: string }> = ({
  value,
  left = 'Fear',
  right = 'Greed',
  label,
  sub,
}) => {
  const clamped = Math.max(0, Math.min(100, value));
  const angle = -90 + (clamped / 100) * 180;
  const color = clamped >= 65 ? 'var(--kp-up)' : clamped <= 35 ? 'var(--kp-down)' : 'var(--kp-warn)';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: '6px 0' }}>
      <svg width="196" height="106" viewBox="0 0 200 110">
        <path d="M 20 96 A 80 80 0 0 1 180 96" fill="none" stroke="var(--kp-elev-2)" strokeWidth="14" strokeLinecap="round" />
        <path
          d="M 20 96 A 80 80 0 0 1 180 96"
          fill="none"
          stroke={color}
          strokeWidth="14"
          strokeLinecap="round"
          strokeDasharray={`${(clamped / 100) * 251.3} 260`}
        />
        <g transform={`translate(100, 96) rotate(${angle})`}>
          <line x1="0" y1="0" x2="0" y2="-62" stroke="var(--kp-text)" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="0" cy="0" r="5" fill="var(--kp-text)" />
        </g>
        <text x="20" y="108" fontSize="10" fill="var(--kp-text-3)" textAnchor="start">
          {left}
        </text>
        <text x="180" y="108" fontSize="10" fill="var(--kp-text-3)" textAnchor="end">
          {right}
        </text>
      </svg>
      <div className="tabular" style={{ fontSize: 18, fontWeight: 700, color }}>
        {Math.round(clamped)} · {label}
      </div>
      {sub && <div style={{ fontSize: 12, color: 'var(--kp-text-2)' }}>{sub}</div>}
    </div>
  );
};

export const NativeBlocks: React.FC<NativeBlocksProps> = React.memo(({
  blocks,
  theme,
  onAction,
  onTickerClick,
  resolveTicker,
  onExpandViz,
}) => {
  return (
    <>
      {blocks.map((b, idx) => {
        if (b.type === 'viz') {
          return (
            <VizFrame
              key={idx}
              viz={b.viz}
              height={b.height}
              data={b.data}
              caption={b.caption}
              theme={theme}
              onAction={onAction}
              onTickerClick={onTickerClick}
              onExpand={onExpandViz}
            />
          );
        }

        if (b.type === 'verdict') {
          const bgTone = b.tone ? `tone-bg-${badgeToneClass(b.tone)}` : '';
          return (
            <div key={idx} className={`kp-verdict ${bgTone}`}>
              <div className="kp-verdict-head">
                <div className="kp-verdict-title">{b.title}</div>
                {b.badge && <span className={`kp-badge ${badgeToneClass(b.tone)}`}>{b.badge}</span>}
              </div>
              {b.summary && <div className="kp-verdict-summary">{b.summary}</div>}
              {b.items && b.items.length > 0 && (
                <div className="kp-verdict-grid">
                  {b.items.map((it, i) => (
                    <div key={i} className="kp-verdict-chip">
                      <div className="kp-verdict-chip-l">{it.label}</div>
                      <div className={`kp-verdict-chip-d tabular ${toneClass(it.tone)}`}>{it.detail}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        }

        if (b.type === 'table') {
          return (
            <div key={idx}>
              {b.title && <div className="kp-block-title">{b.title}</div>}
              <div className="kp-table-wrap">
                <table className="kp-table">
                  <thead>
                    <tr>
                      {b.headers.map((h, hi) => (
                        <th key={hi}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, ri) => (
                      <tr
                        key={ri}
                        className={`${r.action ? 'clickable' : ''} ${r.highlight ? 'highlight' : ''}`}
                        {...rowButton(r.action && (() => onAction(r.action!)))}
                      >
                        {r.cells.map((cell, ci) => {
                          const t = r.tones?.[ci];
                          const isBadgeCol = ci === r.cells.length - 1 && t && cell.length <= 14;
                          const found = !isBadgeCol ? detectCellTicker(cell, resolveTicker) : null;
                          // "Power" in a row that opens a sector or an index is that, not the company with that code.
                          const matchedTicker = found && (ci === 0 || t === 'blue') && /^\/(sector|index)/.test(r.action || '') ? null : found;
                          return (
                            <td key={ci} className={`tabular ${!isBadgeCol ? toneClass(t) : ''}`}>
                              {isBadgeCol ? (
                                <span className={`kp-badge ${badgeToneClass(t)}`}>{cell}</span>
                              ) : matchedTicker ? (
                                <span className="kp-ticker-cell-wrap">
                                  <button
                                    type="button"
                                    className="kp-wheel-chip"
                                    title={`Spin 360° Radial Wheel for ${matchedTicker}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onTickerClick(matchedTicker, { x: e.clientX, y: e.clientY }, false);
                                    }}
                                  >
                                    <Disc3 size={11} className="kp-wheel-chip-ico" />
                                    <span>{cell}</span>
                                  </button>
                                </span>
                              ) : (
                                cell
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        }

        if (b.type === 'kpis') {
          return (
            <div key={idx} className="kp-kpi-grid">
              {b.items.map((k, ki) => (
                <div key={ki} className="kp-kpi">
                  <div className="kp-kpi-label">{k.label}</div>
                  <div className="kp-kpi-value tabular">{k.value}</div>
                  {k.change != null && (
                    <div className={`kp-kpi-sub tabular ${k.change >= 0 ? 'tone-up' : 'tone-down'}`}>
                      {k.change >= 0 ? '+' : ''}
                      {k.change.toFixed(2)}%
                    </div>
                  )}
                  {k.sub && <div className="kp-kpi-sub">{k.sub}</div>}
                </div>
              ))}
            </div>
          );
        }

        if (b.type === 'stats') {
          return (
            <div key={idx} className="kp-kpi-grid">
              {b.items.map((s, si) => (
                <div key={si} className="kp-kpi">
                  <div className="kp-kpi-label">{s.label}</div>
                  <div className="kp-kpi-value tabular" style={{ fontSize: 14.5 }}>
                    {s.value}
                  </div>
                </div>
              ))}
            </div>
          );
        }

        if (b.type === 'movers') {
          return (
            <div key={idx}>
              {b.title && <div className="kp-block-title">{b.title}</div>}
              <div className="kp-mover-list">
                {b.rows.map((m: MoverRow, mi) => {
                  const pos = (m.change ?? 0) >= 0;
                  return (
                    <button
                      key={mi}
                      type="button"
                      className="kp-mover-row"
                      title={`Open 360° Radial Wheel for ${m.symbol}`}
                      onClick={(e) => onTickerClick(m.symbol, { x: e.clientX, y: e.clientY }, false)}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div className="kp-row-title">
                          <Disc3 size={12} className="kp-wheel-chip-ico" />
                          <span>{m.symbol}</span>
                          {m.mine && <span className="kp-badge warn">Held</span>}
                        </div>
                        {m.sub && <div className="kp-row-sub">{m.sub}</div>}
                      </div>
                      <Sparkline data={m.spark} positive={pos} />
                      <div style={{ textAlign: 'right' }} className="tabular">
                        {m.price != null && <div style={{ fontSize: 13, fontWeight: 700 }}>₹{m.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</div>}
                        {m.change != null && (
                          <div style={{ fontSize: 11.5, fontWeight: 600 }} className={pos ? 'tone-up' : 'tone-down'}>
                            {pos ? '+' : ''}
                            {m.change.toFixed(2)}%
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        }

        if (b.type === 'bars') {
          const maxAbs = Math.max(0.01, ...b.rows.map((r) => Math.abs(r.value)));
          return (
            <div key={idx}>
              {b.title && <div className="kp-block-title">{b.title}</div>}
              <div className="kp-bar-list">
                {b.rows.map((r, ri) => {
                  const w = Math.min(100, Math.round((Math.abs(r.value) / maxAbs) * 100));
                  const pos = r.value >= 0;
                  const barTicker = r.action ? null : detectCellTicker(r.label, resolveTicker);
                  return (
                    <div key={ri} role={r.action ? 'button' : undefined} className="kp-bar-row" {...rowButton(r.action && (() => onAction(r.action!)))} style={r.action ? { cursor: 'pointer' } : undefined}>
                      <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 500 }} title={r.label}>
                        {barTicker ? (
                          <button
                            type="button"
                            className="kp-wheel-chip"
                            title={`Spin 360° Radial Wheel for ${barTicker}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onTickerClick(barTicker, { x: e.clientX, y: e.clientY }, false);
                            }}
                          >
                            <Disc3 size={11} className="kp-wheel-chip-ico" />
                            <span>{r.label}</span>
                          </button>
                        ) : (
                          r.label
                        )}
                      </div>
                      <div className="kp-bar-track">
                        <div className="kp-bar-fill" style={{ width: `${w}%`, background: pos ? 'var(--kp-up)' : 'var(--kp-down)' }} />
                      </div>
                      <div className={`tabular ${pos ? 'tone-up' : 'tone-down'}`} style={{ textAlign: 'right', fontWeight: 600 }}>
                        {b.unit === '%' ? `${pos ? '+' : ''}${r.value.toFixed(2)}` : r.value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        {b.unit || ''}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        }

        if (b.type === 'breadth') {
          const total = Math.max(1, b.up + b.down + b.flat);
          return (
            <div key={idx}>
              <div className="kp-block-title">{b.title}</div>
              <div className="kp-breadth-bar">
                <div style={{ width: `${(b.up / total) * 100}%`, background: 'var(--kp-up)' }} />
                <div style={{ width: `${(b.flat / total) * 100}%`, background: 'var(--kp-text-3)' }} />
                <div style={{ width: `${(b.down / total) * 100}%`, background: 'var(--kp-down)' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginTop: 5 }} className="tabular">
                <span className="tone-up">Advancing: {b.up}</span>
                <span style={{ color: 'var(--kp-text-3)' }}>Flat: {b.flat}</span>
                <span className="tone-down">Declining: {b.down}</span>
              </div>
            </div>
          );
        }

        if (b.type === 'gauge') {
          return (
            <div key={idx}>
              {b.title && <div className="kp-block-title">{b.title}</div>}
              <GaugeSvg value={b.value} left={b.left} right={b.right} label={b.label} sub={b.sub} />
            </div>
          );
        }

        if (b.type === 'tape') {
          const doubled = [...b.items, ...b.items];
          return (
            <div key={idx} className="kp-tape-wrap">
              <div className="kp-tape-track tabular">
                {doubled.map((it, ti) => {
                  const tapeTicker = it.action ? null : detectCellTicker(it.label, resolveTicker);
                  const run = it.action || tapeTicker ? (at?: { x: number; y: number }) => (it.action ? onAction(it.action) : onTickerClick(tapeTicker!, at, false)) : null;
                  return (
                    <span
                      key={ti}
                      style={{ fontSize: 12, display: 'inline-flex', gap: 6, alignItems: 'center', cursor: run ? 'pointer' : 'default' }}
                      {...rowButton(ti < b.items.length && run)}
                      onClick={run ? (e) => run({ x: e.clientX, y: e.clientY }) : undefined}
                      role={ti < b.items.length && run ? 'button' : undefined}
                      aria-hidden={ti >= b.items.length}
                      title={tapeTicker ? `Open 360° Radial Wheel for ${tapeTicker}` : undefined}
                    >
                      <strong>{it.label}</strong>
                      <span>{it.value}</span>
                      {it.change != null && (
                        <span className={it.change >= 0 ? 'tone-up' : 'tone-down'}>
                          {it.change >= 0 ? '+' : ''}
                          {it.change.toFixed(2)}%
                        </span>
                      )}
                    </span>
                  );
                })}
              </div>
            </div>
          );
        }

        if (b.type === 'section') {
          return (
            <div key={idx} className={`kp-block-title ${toneClass(b.tone)}`} style={{ marginTop: 4, marginBottom: 0 }}>
              {b.title}
            </div>
          );
        }

        if (b.type === 'rows') {
          return (
            <div key={idx}>
              {b.title && <div className="kp-block-title">{b.title}</div>}
              <div className="kp-rows-list">
                {b.rows.map((r, ri) => {
                  const foundTicker = detectCellTicker(r.title, resolveTicker);
                  // A row whose action is a command about something else ("/usemodel …") is not a stock row, even if a
                  // word of its title resembles a company name; the chip would swallow the tap meant for the action.
                  const rowTicker = foundTicker && r.action?.startsWith('/') && !r.action.toUpperCase().includes(String(foundTicker).toUpperCase()) ? null : foundTicker;
                  const run = r.action ? () => onAction(r.action!) : rowTicker ? (at?: { x: number; y: number }) => onTickerClick(rowTicker, at, false) : null;
                  return (
                    <div
                      key={ri}
                      role={run ? 'button' : undefined}
                      className="kp-row-item"
                      {...rowButton(run)}
                      style={{ cursor: run ? 'pointer' : 'default' }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div className="kp-row-title">
                          {rowTicker ? (
                            <button
                              type="button"
                              className="kp-wheel-chip"
                              title={`Spin 360° Radial Wheel for ${rowTicker}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onTickerClick(rowTicker, { x: e.clientX, y: e.clientY }, false);
                              }}
                            >
                              <Disc3 size={11} className="kp-wheel-chip-ico" />
                              <span>{r.title}</span>
                            </button>
                          ) : (
                            <span>{r.title}</span>
                          )}
                          {r.badge && <span className={`kp-badge ${badgeToneClass(r.badgeTone)}`}>{r.badge}</span>}
                          {r.pinned && <span className="kp-badge warn">Watched</span>}
                        </div>
                        {r.sub && <div className="kp-row-sub">{r.sub}</div>}
                      </div>
                      {r.value && <div className={`kp-row-val tabular ${toneClass(r.tone)}`}>{r.value}</div>}
                      {r.remove && <RemoveButton command={r.remove} label={r.title} onAction={onAction} />}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        }

        if (b.type === 'note') {
          return (
            <div key={idx} className="kp-note">
              {b.text}
            </div>
          );
        }

        return null;
      })}
    </>
  );
});
