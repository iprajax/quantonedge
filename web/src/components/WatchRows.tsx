import React from 'react';
import { X } from 'lucide-react';
import { stockGlance } from '../core/stockGlance';
import { niceDate } from '../core/stockHistory';
import type { UniverseIndex } from '../core/universeLoader';
import { inr, pct, toneOf } from '../term/format';
import type { LiveFeedsData, MarketPanelData } from '../types';
import { rowButton } from './rowButton';
import { useStockHistory } from './useStockHistory';

interface WatchRowsProps {
  symbols: string[];
  panel: MarketPanelData | null;
  universe: UniverseIndex | null;
  feeds: LiveFeedsData | null;
  onOpen: (sym: string, at?: { x: number; y: number }) => void;
  onRemove?: (sym: string) => void;
}

/** Watched stocks at the latest close: price, the day's move, distance from the year's high and delivery share. */
export const WatchRows: React.FC<WatchRowsProps> = ({ symbols, panel, universe, feeds, onOpen, onRemove }) => {
  useStockHistory(symbols, panel, universe);
  return (
    <div className="kp-rows-list kp-watch-rows">
      {symbols.map((sym) => {
        const g = panel && stockGlance(sym, { panel, universe, feeds });
        const facts = g && [
          g.traded ? g.date !== panel.asOf && `${niceDate(g.date)} close` : `Not traded on ${niceDate(g.date)}`,
          g.belowHigh !== null && (g.belowHigh < 0.05 ? "at the year's highest close" : `${g.belowHigh.toFixed(1)}% below the year's highest close`),
          g.delivery !== null && `${g.delivery.toFixed(1)}% delivered`,
        ];
        return (
          <div key={sym} className="kp-row-item" role="button" aria-label={`Open ${sym}`} {...rowButton((at) => onOpen(sym, at))}>
            <div style={{ minWidth: 0 }}>
              <div className="kp-row-title mono">{sym}</div>
              <div className="kp-row-sub tabular">{facts ? facts.filter(Boolean).join(' · ') || g.name : universe ? 'No price in the data' : 'Loading prices…'}</div>
            </div>
            <div className="kp-watch-end">
              {g && (
                <div className="tabular kp-watch-price">
                  <span>{inr(g.close)}</span>
                  {g.move !== null && <span className={toneOf(g.move) && `tone-${toneOf(g.move)}`}>{pct(g.move, 2)}</span>}
                </div>
              )}
              {onRemove && (
                <button
                  type="button"
                  className="kp-icon-mini"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove(sym);
                  }}
                  aria-label={`Remove ${sym} from the watchlist`}
                  title="Remove from watchlist"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
