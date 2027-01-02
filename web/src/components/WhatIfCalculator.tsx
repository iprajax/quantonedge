import React, { useState } from 'react';
import { Flame, X } from 'lucide-react';
import type { MarketPanelData } from '../types';
import {
  benchmarkRows,
  describeDesiUnits,
  fdQuip,
  formatIndian,
  formatInrCompact,
  formatPct,
  formatSignedInr,
  formatYears,
  inHandAfterTax,
  projectMove,
  quipFor,
  regretCalc,
  yearsToGoal,
  type QuipTone,
  type TaxKind,
} from '../core/whatIfMath';
import { closesOver, dayText } from '../core/landingData';
import { NumberInput } from './NumberInput';
import { useDialog } from './useDialog';
import { VizFrame } from './VizFrame';
import { track } from '../core/telemetry';

interface WhatIfCalculatorProps {
  panel: MarketPanelData | null;
  loadError?: string | null;
  theme: 'dark' | 'light';
  onRunInTerminal?: (cmd: string) => void;
  onClose?: () => void;
}

type CalcTab = 'move' | 'fd' | 'tax' | 'goal' | 'regret';

export const WhatIfCalculator: React.FC<WhatIfCalculatorProps> = ({ panel, loadError, theme, onRunInTerminal, onClose }) => {
  const dialogRef = useDialog<HTMLDivElement>(onClose);
  const [tab, setTab] = useState<CalcTab>('move');
  const [tone, setTone] = useState<QuipTone>('MASALA');
  const [symbol, setSymbol] = useState('BSE');
  const [qty, setQty] = useState(100);
  const [typed, setTyped] = useState<{ avgPrice?: number; ltp?: number; pastPrice?: number }>({});
  const [movePct, setMovePct] = useState(25);
  const [heldYears, setHeldYears] = useState(1);
  const [taxKind, setTaxKind] = useState<TaxKind>('LTCG');
  const [goalTarget, setGoalTarget] = useState(10000000);

  // Real closes until the visitor types a price; they follow the data, so a late download still fills them in.
  const year = panel && closesOver(panel.dates, panel.stocks[symbol]?.close, '1Y');
  const latest = year?.points[year.points.length - 1];
  const yearAgo = year?.points[0];
  const lastPrice = typed.ltp ?? latest?.c ?? null;
  const buyPrice = typed.avgPrice ?? yearAgo?.c ?? null;
  const earlierPrice = typed.pastPrice ?? yearAgo?.c ?? null;
  const ready = lastPrice != null && (tab === 'regret' ? earlierPrice : buyPrice) != null;
  const ltp = lastPrice ?? 0;
  const avgPrice = buyPrice ?? 0;
  const pastPrice = earlierPrice ?? 0;

  const proj = projectMove({ qty, avgPrice, ltp, movePct });
  const desiMove = describeDesiUnits(proj.profit);
  const quipMove = quipFor(proj.profit, proj.profitPct, tone);

  const bench = benchmarkRows(Math.max(1, proj.cost), heldYears);
  const fdVal = bench.find((b) => b.name === 'Bank FD')!.value;
  const beatFd = proj.now >= fdVal;
  const myCagr = proj.cost > 0 ? (Math.pow(proj.now / proj.cost, 1 / Math.max(0.25, heldYears)) - 1) * 100 : 0;

  const taxRes = inHandAfterTax(proj.profit, proj.value, taxKind);
  const desiTax = describeDesiUnits(taxRes.inHand);

  const regret = regretCalc(qty, pastPrice, ltp);
  const desiRegret = describeDesiUnits(regret.gain);

  const presetSymbols = ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'ICICIBANK', 'SBIN'];

  // Only what the command can answer with the same figures; it always works from the real latest close.
  const command =
    !ready || (typed.ltp != null && tab === 'move')
      ? null
      : tab === 'move'
        ? `/move ${movePct} ${symbol} ${qty} ${avgPrice}`
        : tab === 'fd'
          ? `/fd ${heldYears} ${Math.round(proj.cost)} ${Math.round(proj.now)}`
          : tab === 'tax' && proj.profit > 0
            ? `/tax ${Math.round(proj.profit)} ${Math.round(proj.value)} ${taxKind.toLowerCase()}`
            : tab === 'goal'
              ? `/goal ${goalTarget} ${Math.round(proj.now)}`
              : null;

  const inner = (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 18 }}>
      {/* Controls Column */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            {presetSymbols.map((s) => (
              <button
                key={s}
                type="button"
                className={`kp-stage-tab ${symbol === s ? 'active' : ''}`}
                style={{ padding: '4px 10px', fontSize: 11.5 }}
                onClick={() => {
                  setSymbol(s);
                  setTyped({});
                }}
              >
                {s}
              </button>
            ))}
          </div>
          <div className="kp-seg-nav">
            {(['MASALA', 'LIGHT', 'SERIOUS'] as QuipTone[]).map((t) => (
              <button
                key={t}
                type="button"
                className={tone === t ? 'active' : ''}
                style={{ padding: '4px 9px', fontSize: 11 }}
                onClick={() => setTone(t)}
              >
                {t === 'MASALA' ? 'Masala 🌶️' : t === 'LIGHT' ? 'Light' : 'Serious'}
              </button>
            ))}
          </div>
        </div>

        <div className="kp-field-grid">
          <label className="kp-field">
            <span>Qty ({symbol})</span>
            <NumberInput value={qty} onChange={setQty} />
          </label>
          <label className="kp-field">
            <span>Avg Buy (₹)</span>
            <NumberInput value={buyPrice} min={0.01} step="any" onChange={(avgPrice) => setTyped((t) => ({ ...t, avgPrice }))} />
          </label>
          <label className="kp-field">
            <span>Latest close (₹)</span>
            <NumberInput value={lastPrice} min={0.01} step="any" onChange={(ltp) => setTyped((t) => ({ ...t, ltp }))} />
          </label>
        </div>
        {latest && yearAgo ? (
          <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
            {symbol} closed at ₹{formatIndian(latest.c, 2)} on {dayText(latest.t)} and ₹{formatIndian(yearAgo.c, 2)} on {dayText(yearAgo.t)}. The boxes start from
            these two; type your own prices to change them.
          </div>
        ) : (
          <div className="kp-note">
            {panel ? `There is no closing price for ${symbol} in the data.` : loadError ? 'Prices could not load.' : 'Loading price…'}
            {(panel || loadError) && ' Type the prices yourself to use the calculator.'}
          </div>
        )}

        <div className="kp-stage-tabs">
          {(
            [
              ['move', 'Move %'],
              ['fd', 'vs FD'],
              ['tax', 'In Hand (Tax)'],
              ['goal', 'Goal Paths'],
              ['regret', 'Agar Tab Liya Hota'],
            ] as [CalcTab, string][]
          ).map(([id, label]) => (
            <button key={id} type="button" className={`kp-stage-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>

        {tab === 'move' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }} className="tabular">
              <span>What if {symbol} moves:</span>
              <strong className={movePct >= 0 ? 'tone-up' : 'tone-down'}>{formatPct(movePct)} → {ready ? `₹${formatIndian(proj.price, 2)}` : '—'}</strong>
            </div>
            <input
              className="kp-range"
              type="range"
              min={-50}
              max={100}
              step={1}
              value={movePct}
              aria-label="Price move in percent"
              onChange={(e) => setMovePct(Number(e.target.value))}
            />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {[-25, -10, 10, 25, 50, 100].map((p) => (
                <button key={p} type="button" className={`kp-try-chip ${movePct === p ? 'tone-blue' : ''}`} onClick={() => setMovePct(p)}>
                  {formatPct(p)}
                </button>
              ))}
            </div>
          </div>
        )}

        {tab === 'fd' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }} className="tabular">
              <span>Holding period:</span>
              <strong>{heldYears} {heldYears === 1 ? 'year' : 'years'}</strong>
            </div>
            <input className="kp-range" type="range" min={1} max={10} step={0.5} value={heldYears} aria-label="Years held" onChange={(e) => setHeldYears(Number(e.target.value))} />
          </div>
        )}

        {tab === 'tax' && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(['LTCG', 'STCG', 'SLAB'] as TaxKind[]).map((k) => (
              <button
                key={k}
                type="button"
                className={`kp-stage-tab ${taxKind === k ? 'active' : ''}`}
                onClick={() => {
                  setTaxKind(k);
                  track('whatif_run', { tax_mode: k, move_pct: movePct });
                }}
              >
                {k === 'LTCG' ? 'LTCG (12.5% > ₹1.25L)' : k === 'STCG' ? 'STCG (20%)' : '30% Slab'}
              </button>
            ))}
          </div>
        )}

        {tab === 'goal' && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {[
              [2500000, '₹25 L'],
              [5000000, '₹50 L'],
              [10000000, '₹1 Cr'],
              [25000000, '₹2.5 Cr'],
              [50000000, '₹5 Cr'],
            ].map(([val, lbl]) => (
              <button
                key={String(val)}
                type="button"
                className={`kp-stage-tab ${goalTarget === val ? 'active' : ''}`}
                onClick={() => setGoalTarget(Number(val))}
              >
                {lbl}
              </button>
            ))}
          </div>
        )}

        {tab === 'regret' && (
          <label className="kp-field">
            <span>If you had bought {qty} shares of {symbol} earlier at (₹):</span>
            <NumberInput value={earlierPrice} min={0.01} step="any" onChange={(pastPrice) => setTyped((t) => ({ ...t, pastPrice }))} />
          </label>
        )}
      </div>

      {/* Live Output & D3 Visualization Column */}
      {ready && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {tab === 'move' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
                <div>
                  <div className="kp-kicker">Projected Value · {symbol}</div>
                  <div className="kp-headline tabular" style={{ fontSize: 24 }}>
                    {formatInrCompact(proj.value)}
                  </div>
                </div>
                <div className={`tabular ${proj.profit >= 0 ? 'tone-up' : 'tone-down'}`} style={{ textAlign: 'right', fontWeight: 700, fontSize: 15 }}>
                  {formatSignedInr(proj.profit, true)} ({formatPct(proj.profitPct)})
                </div>
              </div>
              {desiMove && <div className="kp-note" style={{ color: 'var(--kp-warn)', fontWeight: 600 }}>{desiMove}</div>}
              {quipMove && <div style={{ fontSize: 13, fontStyle: 'italic', color: 'var(--kp-text-2)' }}>{quipMove}</div>}
              <VizFrame
                viz="scenario"
                height={215}
                theme={theme}
                data={{ today: proj.now, cost: proj.cost, move: movePct, value: proj.value, from_avg: false }}
                caption={`Interactive value curve for ${qty} shares of ${symbol}.`}
              />
            </>
          )}

          {tab === 'fd' && (
            <>
              <div>
                <div className="kp-kicker">You vs Indian Alternatives ({heldYears}Y)</div>
                <div className={`kp-headline tabular ${beatFd ? 'tone-up' : 'tone-warn'}`} style={{ fontSize: 22 }}>
                  {formatPct(myCagr)}/yr · {beatFd ? 'Ahead of Bank FD' : 'Behind Bank FD'}
                </div>
              </div>
              {fdQuip(beatFd, tone) && <div className="kp-note" style={{ color: 'var(--kp-warn)' }}>{fdQuip(beatFd, tone)}</div>}
              <VizFrame
                viz="versus"
                height={215}
                theme={theme}
                data={{ items: [{ label: 'You', value: Math.round(proj.now) }, ...bench.map((b) => ({ label: b.name, value: Math.round(b.value) }))] }}
                caption={`The same ${formatInrCompact(proj.cost)} at assumed yearly rates: ${bench.map((b) => `${b.name} ${b.rate}%`).join(', ')}.`}
              />
            </>
          )}

          {tab === 'tax' && (
            <>
              <div>
                <div className="kp-kicker">
                  If sold after {formatPct(movePct)} ({taxKind})
                </div>
                <div className={`kp-headline tabular ${taxRes.inHand >= 0 ? 'tone-up' : 'tone-down'}`} style={{ fontSize: 23 }}>
                  {formatInrCompact(Math.abs(taxRes.inHand))} {taxRes.inHand >= 0 ? 'net profit' : 'net loss'}
                </div>
                <div className="kp-card-sub tabular">
                  {proj.profit >= 0 ? 'Profit' : 'Loss'} {formatInrCompact(Math.abs(proj.profit))} · Tax {formatInrCompact(taxRes.tax)} · STT/SEBI/GST/DP ₹{formatIndian(taxRes.charges, 0)}
                </div>
              </div>
              {proj.profit > 0 ? (
                <>
                  {desiTax && <div className="kp-note" style={{ color: 'var(--kp-warn)', fontWeight: 600 }}>{desiTax}</div>}
                  <VizFrame
                    viz="waterfall"
                    height={215}
                    theme={theme}
                    data={{
                      gain: Math.round(proj.profit),
                      in_hand: Math.round(Math.max(0, taxRes.inHand)),
                      tax: Math.round(taxRes.tax),
                      charges: Math.round(taxRes.charges),
                    }}
                    caption="What is left of the profit after charges and capital gains tax, by the FY25–27 rates for delivery trades."
                  />
                </>
              ) : (
                <div className="kp-note">No tax is due on a loss. The charges for selling are still paid.</div>
              )}
            </>
          )}

          {tab === 'goal' && (
            <>
              <div>
                <div className="kp-kicker">Goal Target · {formatInrCompact(goalTarget)}</div>
                <div className="kp-headline tabular tone-blue" style={{ fontSize: 23 }}>
                  {proj.now >= goalTarget ? 'Already there' : `${formatYears(yearsToGoal(proj.now, goalTarget, 12))} at 12%/yr`}
                </div>
                <div className="kp-card-sub">
                  {formatInrCompact(proj.now)} at the latest close
                  {proj.now < goalTarget && ` · needs to grow ${(goalTarget / proj.now).toFixed(1)}×`}
                </div>
              </div>
              {proj.now < goalTarget && (
                <VizFrame
                  viz="paths"
                  height={220}
                  theme={theme}
                  data={{ now: Math.round(proj.now), goal: goalTarget, rates: [8, 12, 15, 20] }}
                  caption="Assumed growth of 8%, 12%, 15% and 20% a year."
                />
              )}
            </>
          )}

          {tab === 'regret' && (
            <>
              <div>
                <div className="kp-kicker">Agar Tab Liya Hota · {symbol}</div>
                <div className={`kp-headline tabular ${regret.gain >= 0 ? 'tone-up' : 'tone-down'}`} style={{ fontSize: 23 }}>
                  {formatSignedInr(regret.gain, true)} ({formatPct(regret.gainPct)})
                </div>
                <div className="kp-card-sub tabular">
                  Paid {formatInrCompact(regret.paid)} @ ₹{formatIndian(pastPrice, 2)} → Now {formatInrCompact(regret.now)} @ ₹{formatIndian(ltp, 2)}
                </div>
              </div>
              {desiRegret && <div className="kp-note" style={{ color: 'var(--kp-warn)', fontWeight: 600 }}>{desiRegret}</div>}
              <div className="kp-note">
                {tone === 'MASALA'
                  ? 'Hindsight mein sab Rakesh Jhunjhunwala hain. Real compounding discipline se aati hai. 😄'
                  : 'Hindsight always looks obvious — write down your entry rules before looking back.'}
              </div>
            </>
          )}

          {onRunInTerminal && command && (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="kp-try-chip"
                title={command}
                onClick={() => {
                  onRunInTerminal(command);
                  onClose?.();
                }}
              >
                Send to Terminal Desk →
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="kp-modal-backdrop" onClick={onClose}>
      <div ref={dialogRef} className="kp-modal wide" role="dialog" aria-modal="true" aria-labelledby="kp-whatif-title" onClick={(e) => e.stopPropagation()}>
        <div className="kp-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Flame size={17} className="tone-warn" style={{ flexShrink: 0 }} />
            <div>
              <div className="kp-modal-title" id="kp-whatif-title">QuantOnEdge · What-If &amp; Tax Calculator</div>
              <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                Price moves, comparison with an FD, tax on selling, goal paths and buying earlier
              </div>
            </div>
          </div>
          {onClose && (
            <button type="button" className="kp-icon-btn" data-dialog-close onClick={onClose} aria-label="Close calculator">
              <X size={16} />
            </button>
          )}
        </div>
        <div className="kp-modal-body">{inner}</div>
      </div>
    </div>
  );
};
