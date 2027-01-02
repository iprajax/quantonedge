import { useEffect, useState } from 'react';
import { ensureSymbolHistory, type UniverseIndex } from '../core/universeLoader';
import type { MarketPanelData } from '../types';

/** Loads the price history files these stocks need and draws again when they are there. Returns how often that has happened. */
export function useStockHistory(symbols: string[], panel: MarketPanelData | null, universe: UniverseIndex | null): number {
  const [loads, redraw] = useState(0);
  // The stock directory says which stocks have a history file at all: those listed on BSE alone have none.
  const wanted = panel && universe ? symbols.filter((s) => !panel.stocks[s] && universe.bySymbol.get(s) && universe.bySymbol.get(s)!.ex !== 'BSE') : [];
  const key = wanted.join(' ');
  useEffect(() => {
    if (!key || !panel) return;
    let shown = true;
    void Promise.all(key.split(' ').map((s) => ensureSymbolHistory(s, panel))).then(() => shown && redraw((n) => n + 1));
    return () => {
      shown = false;
    };
  }, [key, panel]);
  return loads;
}
