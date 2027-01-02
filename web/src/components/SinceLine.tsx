import React from 'react';
import { History } from 'lucide-react';
import { sinceThen } from '../core/stockGlance';
import { niceDate } from '../core/stockHistory';
import type { UniverseIndex } from '../core/universeLoader';
import { inr, pct } from '../term/format';
import type { CardPayload, MarketPanelData } from '../types';
import { useStockHistory } from './useStockHistory';

interface SinceLineProps {
  card: CardPayload;
  command?: string;
  dataDate: string;
  panel: MarketPanelData | null;
  universe: UniverseIndex | null;
}

/** The one or two stocks an answer is about. A list of many is not about any one of them. */
function subjects(card: CardPayload, command: string, universe: UniverseIndex | null): string[] {
  const named = card.symbols ?? command.split(/\s+/).slice(1).filter((w) => /^[A-Z0-9&-]{2,}$/.test(w) && /[A-Z]/.test(w) && universe?.bySymbol.has(w));
  return named.length <= 2 ? named : [];
}

/** Under an answer with older prices: where its stock closed since, so an old price is never read as today's. */
export const SinceLine: React.FC<SinceLineProps> = ({ card, command = '', dataDate, panel, universe }) => {
  const day = dataDate.slice(0, 10);
  const old = Boolean(panel && /^\d{4}-\d\d-\d\d$/.test(day) && day < panel.asOf);
  const symbols = old ? subjects(card, command, universe) : [];
  useStockHistory(symbols, panel, universe);
  const moves = symbols.flatMap((s) => sinceThen(s, day, panel!) ?? []);
  if (!moves.length) return null;
  return (
    <div className="kp-since tabular">
      <History size={12} aria-hidden="true" />
      <div>
        {moves.map((m) => {
          const longAgo = Date.parse(m.toDate) - Date.parse(m.fromDate) > 300 * 86_400_000;
          return (
            <div key={m.symbol}>
              {symbols.length > 1 ? `${m.symbol} since` : 'Since'} {niceDate(m.fromDate, longAgo)}: {inr(m.from)} to {inr(m.to)} ({pct((m.to / m.from - 1) * 100)}) at the {niceDate(m.toDate)} close
            </div>
          );
        })}
      </div>
    </div>
  );
};
