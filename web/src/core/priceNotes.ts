import type { MarketPanelData } from '../types';
import { formatNewsTime } from './marketRefresher';

/** What a reader must know before comparing this stock's prices across a day whose jump could not be adjusted. Null for most stocks. */
export function priceNote(sym: string, panel: MarketPanelData): string | null {
  const n = panel.priceNotes?.[sym];
  if (!n) return null;
  const day = formatNewsTime(n.date);
  if (n.was == null || n.now == null) return `${sym}'s prices start on ${day}. ${n.why}, so its older prices are not comparable and are left out.`;
  return `On ${day} ${sym} went from ₹${n.was.toFixed(2)} to ₹${n.now.toFixed(2)}. ${n.why}. Returns, highs and lows that reach back past that day include this jump, which is not an ordinary gain or loss.`;
}
