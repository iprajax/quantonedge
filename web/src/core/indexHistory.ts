import type { MarketPanelData } from '../types';
import { spanReturn, type Span } from '../term/quantMath';

/** An index's closes with their dates. `series` holds one value per panel date, null where NSE published none. */
export function indexHistory(panel: MarketPanelData, name: string): { dates: string[]; close: number[] } {
  const series = panel.indices[name]?.series;
  const dates: string[] = [];
  const close: number[] = [];
  if (!series || series.length !== panel.dates.length) return { dates, close };
  series.forEach((v, i) => {
    if (v != null && v > 0) {
      dates.push(panel.dates[i]);
      close.push(v);
    }
  });
  return { dates, close };
}

/** % change of an index over a span, by the same rule as a stock's. Null when its history is shorter than that. */
export function indexReturn(panel: MarketPanelData, name: string, span: Span): number | null {
  const { dates, close } = indexHistory(panel, name);
  return spanReturn(dates, close, span);
}

export interface BetaStats {
  beta: number;
  /** Return not explained by the index, % a year. */
  alpha: number;
  r2: number;
  sessions: number;
}

/** Beta of a stock, or of another index, from daily returns on the same dates over the last year. Null with fewer than 60 shared sessions. */
export function betaVsIndex(panel: MarketPanelData, sym: string, name = 'Nifty 50', window = 252): BetaStats | null {
  const stock = panel.stocks[sym]?.close ?? (sym === name ? undefined : panel.indices[sym]?.series);
  const index = panel.indices[name]?.series;
  if (!stock || !index || stock.length !== panel.dates.length || index.length !== panel.dates.length) return null;
  const x: number[] = [];
  const y: number[] = [];
  for (let i = Math.max(1, panel.dates.length - window); i < panel.dates.length; i++) {
    const [s0, s1, m0, m1] = [stock[i - 1], stock[i], index[i - 1], index[i]];
    if (s0 && s1 && m0 && m1) {
      x.push(m1 / m0 - 1);
      y.push(s1 / s0 - 1);
    }
  }
  if (x.length < 60) return null;
  const mx = x.reduce((a, b) => a + b, 0) / x.length;
  const my = y.reduce((a, b) => a + b, 0) / y.length;
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < x.length; i++) {
    cov += (x[i] - mx) * (y[i] - my);
    vx += (x[i] - mx) ** 2;
    vy += (y[i] - my) ** 2;
  }
  if (vx === 0 || vy === 0) return null;
  const beta = cov / vx;
  return { beta, alpha: (my - beta * mx) * 252 * 100, r2: (cov * cov) / (vx * vy), sessions: x.length };
}
