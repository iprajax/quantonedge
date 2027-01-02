import type { MarketPanelData, PriceAlert } from '../types';
import { toIstParts } from './marketRefresher';
import { closesOf } from './stockHistory';
import type { UniverseIndex } from './universeLoader';

/** Trading sessions in a year, used for "in the last year" and for the 52-week high. */
export const YEAR_SESSIONS = 252;

export interface AlertHit {
  date: string;
  close: number;
  /** % change on the day; null when the close before it is not known. */
  move: number | null;
}

export interface AlertState {
  /** The latest close, or null when the price data has none for this stock. */
  last: AlertHit | null;
  metNow: boolean;
  /** The condition already held at the last close before the alert was saved. */
  metWhenSaved: boolean;
  /** The first close since saving that met it (for one already met: that met it again). */
  first: AlertHit | null;
  /** Closes since saving that newly met it and have not been shown yet, oldest first. */
  news: AlertHit[];
  /** How far the last close is from the level, in % of the close. Null for alerts on a day's move. */
  distance: number | null;
  /** The last close in the past year that met it, and how many did; null without a year of prices. */
  year: { count: number; last: AlertHit | null } | null;
  /** The level in today's prices. It differs from the one typed when a split or bonus has rescaled past prices. */
  level: number;
}

/** The last close the person could know of when saving: every later one counts as new. */
function closeBefore(alert: PriceAlert): string {
  const t = toIstParts(alert.createdAt);
  const day = (back: number) => new Date(Date.UTC(t.year, t.month - 1, t.day - back)).toISOString().slice(0, 10);
  // That day's close reaches this site in the evening, so an alert saved before then is still waiting for it.
  if (alert.saved) return alert.saved.date > day(1) ? alert.saved.date : day(1);
  return t.hour * 60 + t.minute >= 15 * 60 + 30 ? day(0) : day(1);
}

function pricesFor(alert: PriceAlert, panel: MarketPanelData, universe?: UniverseIndex | null): AlertHit[] {
  const { dates, closes } = closesOf(alert.symbol, panel);
  if (closes.length) return closes.map((close, i) => ({ date: dates[i], close, move: i ? (close / closes[i - 1] - 1) * 100 : null }));
  // Listed on BSE alone: one price, the latest, next to the one noted when the alert was saved.
  const u = universe?.bySymbol.get(alert.symbol);
  if (!u?.close || !universe) return [];
  const last = { date: u.ex === 'BSE' ? universe.bseDate : universe.asOf, close: u.close, move: u.chg };
  return alert.saved && alert.saved.date < last.date ? [{ ...alert.saved, move: null }, last] : [last];
}

/** Compares an alert with every close since it was saved. Prices during the day are never looked at: the data has none. */
export function checkAlert(alert: PriceAlert, panel: MarketPanelData, universe?: UniverseIndex | null): AlertState {
  const days = pricesFor(alert, panel, universe);
  const savedOn = alert.saved && days.find((d) => d.date === alert.saved!.date);
  const scale = savedOn ? savedOn.close / alert.saved!.close : 1;
  const level = alert.op !== 'moves' && Math.abs(scale - 1) > 0.01 ? Math.round(alert.value * scale * 100) / 100 : alert.value;
  const met = (d: AlertHit) =>
    alert.op === 'above' ? d.close > level : alert.op === 'below' ? d.close < level : d.move !== null && Math.abs(d.move) >= level;

  const before = closeBefore(alert);
  const firstNew = days.findIndex((d) => d.date > before);
  const since = firstNew < 0 ? days.length : firstNew;
  const metWhenSaved = since > 0 && met(days[since - 1]);
  // A price that stays past its level is news once; a big move is news each day it happens.
  const hits = days.filter((d, i) => i >= since && met(d) && (alert.op === 'moves' || i === 0 || !met(days[i - 1])));
  const last = days.at(-1) ?? null;
  const year = days.length >= YEAR_SESSIONS ? days.slice(-YEAR_SESSIONS).filter(met) : null;
  return {
    last,
    metNow: Boolean(last && met(last)),
    metWhenSaved,
    first: hits[0] ?? null,
    news: hits.filter((d) => d.date > (alert.seen ?? '')),
    distance: last && alert.op !== 'moves' ? (level / last.close - 1) * 100 : null,
    year: year && { count: year.length, last: year.at(-1) ?? null },
    level,
  };
}
