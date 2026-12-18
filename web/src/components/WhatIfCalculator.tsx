import React, { useMemo, useState } from 'react';
import { Flame, X } from 'lucide-react';
import type { MarketPanelData } from '../types';
import {
  benchmarkRows,
  describeDesiUnits,
  fdQuip,
  formatIndian,
  formatInrCompact,
  formatPct,
  formatYears,
  inHandAfterTax,
  projectMove,
  quipFor,
  regretCalc,
  yearsToGoal,
  type QuipTone,
  type TaxKind,
} from '../core/khayaliMath';
import { VizFrame } from './VizFrame';
import { track } from '../core/telemetry';

interface WhatIfCalculatorProps {
  panel: MarketPanelData | null;
  theme: 'dark' | 'light';
  inline?: boolean;
  onRunInTerminal?: (cmd: string) => void;
  onClose?: () => void;
}

type CalcTab = 'move' | 'fd' | 'tax' | 'goal' | 'regret';

export const WhatIfCalculator: React.FC<WhatIfCalculatorProps> = ({
  panel,
  theme,
  inline = false,
  onRunInTerminal,
  onClose,
}) => {
  const defaultSym = 'BSE';
  const defaultLtp = useMemo(() => {
    const arr = panel?.stocks?.[defaultSym]?.close?.filter((v): v is number => v != null && v > 0);
    return arr?.length ? arr[arr.length - 1] : 4038;
  }, [panel, defaultSym]);

  const [tab, setTab] = useState<CalcTab>('move');
  const [tone, setTone] = useState<QuipTone>('MASALA');
  const [symbol, setSymbol] = useState(defaultSym);
  const [qty, setQty] = useState(150);
  const [avgPrice, setAvgPrice] = useState(Math.round(defaultLtp * 0.86));
  const [ltp, setLtp] = useState(Math.round(defaultLtp));
  const [movePct, setMovePct] = useState(25);
  const [heldYears, setHeldYears] = useState(3);
  const [taxKind, setTaxKind] = useState<TaxKind>('LTCG');
  const [goalTarget, setGoalTarget] = useState(10000000);
  const [pastPrice, setPastPrice] = useState(Math.max(100, Math.round(defaultLtp * 0.45)));

  const selectPresetStock = (sym: string) => {
    setSymbol(sym);
    const arr = panel?.stocks?.[sym]?.close?.filter((v): v is number => v != null && v > 0);
    const live = arr?.length ? Math.round(arr[arr.length - 1]) : 1450;
    setLtp(live);
    setQty(100);
    setAvgPrice(Math.round(live * 0.85));
    setPastPrice(Math.max(50, Math.round(live * 0.45)));
  };

  const proj = projectMove({ qty, avgPrice, ltp, movePct });
  const desiMove = describeDesiUnits(proj.profit);
  const quipMove = quipFor(proj.profit, proj.profitPct, tone);

  const bench = benchmarkRows(Math.max(1, proj.cost), heldYears);
  const fdVal = bench.find((b) => b.name === 'Bank FD')!.value;
  const beatFd = proj.now >= fdVal;
  const myCagr = proj.cost > 0 ? (Math.pow(proj.now / proj.cost, 1 / Math.max(0.25, heldYears)) - 1) * 100 : 0;

  const taxRes = inHandAfterTax(Math.max(0, proj.profit), proj.value, taxKind);
  const desiTax = describeDesiUnits(taxRes.inHand);

  const regret = regretCalc(qty, Math.max(1, pastPrice), ltp);
  const desiRegret = describeDesiUnits(regret.gain);

  const presetSymbols = ['BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'ICICIBANK', 'SBIN'];

  const inner = (
    <div style={{ display: 'grid', gridTemplateColumns: inline ? 'repeat(auto-fit, minmax(300px, 1fr))' : '1fr', gap: 18, alignItems: 'start' }}>
      {/* Controls Column */}
      <div className={inline ? 'kp-glass' : ''} style={{ borderRadius: 20, padding: inline ? 18 : 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            {presetSymbols.map((s) => (
              <button
                key={s}
                type="button"
                className={`kp-stage-tab ${symbol === s ? 'active' : ''}`}
                style={{ padding: '4px 10px', fontSize: 11.5 }}
                onClick={() => selectPresetStock(s)}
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
            <input type="number" min={1} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} />
          </label>
          <label className="kp-field">
            <span>Avg Buy (₹)</span>
            <input type="number" min={1} value={avgPrice} onChange={(e) => setAvgPrice(Math.max(1, Number(e.target.value) || 1))} />
          </label>
          <label className="kp-field">
            <span>Current LTP (₹)</span>
            <input type="number" min={1} value={ltp} onChange={(e) => setLtp(Math.max(1, Number(e.target.value) || 1))} />
          </label>
        </div>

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
              <strong className={movePct >= 0 ? 'tone-up' : 'tone-down'}>{formatPct(movePct)} → ₹{formatIndian(proj.price, 2)}</strong>
            </div>
            <input
              className="kp-range"
              type="range"
              min={-50}
              max={100}
              step={1}
              value={movePct}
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
            <input className="kp-range" type="range" min={1} max={10} step={0.5} value={heldYears} onChange={(e) => setHeldYears(Number(e.target.value))} />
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
            <input type="number" min={1} value={pastPrice} onChange={(e) => setPastPrice(Math.max(1, Number(e.target.value) || 1))} />
          </label>
        )}
      </div>

      {/* Live Output & D3 Visualization Column */}
      <div className={inline ? 'kp-glass' : ''} style={{ borderRadius: 20, padding: inline ? 18 : 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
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
                {proj.profit >= 0 ? '+' : ''}
                {formatInrCompact(proj.profit)} ({formatPct(proj.profitPct)})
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
              caption={`Same ${formatInrCompact(proj.cost)} across FD, PPF, Gold, Nifty 50 & Inflation.`}
            />
          </>
        )}

        {tab === 'tax' && (
          <>
            <div>
              <div className="kp-kicker">Net Cash In Hand If Sold ({taxKind})</div>
              <div className="kp-headline tabular tone-up" style={{ fontSize: 23 }}>
                {formatInrCompact(taxRes.inHand)} net profit
              </div>
              <div className="kp-card-sub tabular">
                Gross {formatInrCompact(Math.max(0, proj.profit))} − Tax {formatInrCompact(taxRes.tax)} − STT/SEBI/GST/DP ₹{formatIndian(taxRes.charges, 0)}
              </div>
            </div>
            {desiTax && <div className="kp-note" style={{ color: 'var(--kp-warn)', fontWeight: 600 }}>{desiTax}</div>}
            <VizFrame
              viz="waterfall"
              height={215}
              theme={theme}
              data={{
                gain: Math.round(Math.max(1, proj.profit)),
                in_hand: Math.round(Math.max(0, taxRes.inHand)),
                tax: Math.round(taxRes.tax),
                charges: Math.round(taxRes.charges),
              }}
              caption="Exact Indian equity delivery sell waterfall (FY25–27 rules)."
            />
          </>
        )}

        {tab === 'goal' && (
          <>
            <div>
              <div className="kp-kicker">Goal Target · {formatInrCompact(goalTarget)}</div>
              <div className="kp-headline tabular tone-blue" style={{ fontSize: 23 }}>
                {formatYears(yearsToGoal(proj.now, goalTarget, 12))} at 12%/yr
              </div>
              <div className="kp-card-sub">
                From {formatInrCompact(proj.now)} today ({(goalTarget / Math.max(1, proj.now)).toFixed(1)}× multiple)
              </div>
            </div>
            <VizFrame
              viz="paths"
              height={220}
              theme={theme}
              data={{ now: Math.round(proj.now), goal: goalTarget, rates: [8, 12, 15, 20] }}
              caption="Compounding paths at 8%, 12%, 15% and 20% CAGR."
            />
          </>
        )}

        {tab === 'regret' && (
          <>
            <div>
              <div className="kp-kicker">Agar Tab Liya Hota · {symbol}</div>
              <div className="kp-headline tabular tone-up" style={{ fontSize: 23 }}>
                +{formatInrCompact(regret.gain)} ({formatPct(regret.gainPct)})
              </div>
              <div className="kp-card-sub tabular">
                Paid {formatInrCompact(regret.paid)} @ ₹{formatIndian(pastPrice, 0)} → Today {formatInrCompact(regret.now)} @ ₹{formatIndian(ltp, 0)}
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

        {onRunInTerminal && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="kp-try-chip"
              onClick={() => {
                const cmd =
                  tab === 'move'
                    ? `/move ${movePct} ${symbol}`
                    : tab === 'fd'
                      ? `/fd ${heldYears}`
                      : tab === 'tax'
                        ? `/tax ${Math.max(10000, Math.round(proj.profit))} ${taxKind.toLowerCase()}`
                        : `/goal ${goalTarget}`;
                onRunInTerminal(cmd);
                onClose?.();
              }}
            >
              Send to Terminal Desk →
            </button>
          </div>
        )}
      </div>
    </div>
  );

  if (inline) return inner;

  return (
    <div className="kp-modal-backdrop" onClick={onClose}>
      <div className="kp-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="kp-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Flame size={17} className="tone-warn" />
            <div>
              <div className="kp-modal-title">QuantOnEdge · What-If &amp; Tax Calculator</div>
              <div style={{ fontSize: 11.5, color: 'var(--kp-text-3)' }}>
                Move %, vs FD, Indian LTCG/STCG In-Hand, Goal Paths, Regret & Desi Units (100% offline)
              </div>
            </div>
          </div>
          {onClose && (
            <button type="button" className="kp-icon-btn" onClick={onClose} aria-label="Close calculator">
              <X size={16} />
            </button>
          )}
        </div>
        <div className="kp-modal-body">{inner}</div>
      </div>
    </div>
  );
};
