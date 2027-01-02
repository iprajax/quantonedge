/** Small pieces shared by the company cards. */
import type { CardBlock, CardPayload, CardRow } from '../../types';
import { isFund, niceDate, sectorOf, seriesOf, snapOf, subjectOf, type Snap, type Subject } from '../kit';
import { MIN_CLOSES } from '../../core/stockHistory';
import { inr } from '../format';
import { priceOnlyCard } from '../plainCards';
import type { RunContext } from '../terminalEngine';

/** One question about one stock. */
export interface Asked {
  id: string;
  sym: string;
  arg: string;
  ctx: RunContext;
}

export const note = (text: string): CardBlock => ({ type: 'note', text });
export const signed = (v: number, digits = 2) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}`;
/** Rounded as the tables print it, so a chart never shows a figure one digit away from the one beside it. */
export const asShown = (v: number, digits = 1) => Number(v.toFixed(digits));
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
export const listed = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** The figures of a stock with enough history to work with, or the card that says what cannot be worked out without it. */
export function historyOf(sym: string, what: string, ctx: RunContext): { snap: Snap; subject: Subject } | { card: CardPayload } {
  const subject = subjectOf(sym, ctx);
  if (subject && subject.snap.sessions >= MIN_CLOSES) return { snap: subject.snap, subject };
  const plain = priceOnlyCard(sym, ctx);
  if (!plain.card) return { card: plain };
  const headline = `${what} cannot be worked out for ${sym}`;
  return { card: { ...plain, card: { ...plain.card, headline, sub: `${plain.card.headline}. ${plain.card.sub}`, tone: 'warn', accent: 'saffron' }, summary: `${headline}. ${plain.summary}` } };
}

/** For a question about a company's business, asked about a gold, cash or index fund. Null for a company. */
export function fundCard(sym: string, reason: string, ctx: RunContext): CardPayload | null {
  if (!isFund(sym, ctx)) return null;
  const snap = snapOf(sym, ctx);
  const price = snap ? `It closed at ${inr(snap.last)} on ${niceDate(snap.date)}. ` : '';
  const row = (title: string, sub: string, badge: string, action: string): CardRow => ({ title, sub, badge, badgeTone: 'blue', action });
  const rows = snap && snap.sessions >= MIN_CLOSES
    ? [row('How deep it has fallen', 'Its deepest fall from a high, and how far below it is now', 'Falls', `/drawdown ${sym}`), row('Against the Nifty 50', 'The same ₹100 in each over a year', 'Compare', `/compare ${sym} NIFTY 1y`), row('Its returns', 'From one week to three years', 'Returns', `/returns ${sym}`), row('Price, trend and averages', 'A year of closes with the 20, 50 and 200-day averages', 'Trend', `/ta ${sym}`)]
    : [row('Its latest price', 'The last close and the day’s move', 'Price', `/quote ${sym}`)];
  return {
    card: {
      kicker: `${sym} · Fund`,
      accent: 'saffron',
      headline: `${sym} is a fund, not a company`,
      sub: reason,
      tone: 'warn',
      blocks: [{ type: 'rows', title: 'What does work for a fund', rows }],
    },
    summary: `${sym} is a fund, not a company. ${reason}. ${price}Compare it with an index, or see its falls, instead.`,
    sources: ['NSE directory'],
    ...(snap ? { _dataDate: snap.date } : {}),
    symbols: [sym],
    pills: rows.map((r) => r.action!),
  };
}

/** Commands that do work for this stock, for a card that cannot answer. */
export function worksFor(sym: string, ctx: RunContext): CardRow[] {
  const held = (seriesOf(ctx.panel, sym)?.close.length ?? 0) >= MIN_CLOSES;
  const row = (title: string, sub: string, badge: string, action: string): CardRow => ({ title, sub, badge, badgeTone: 'blue', action });
  return [
    ...(held
      ? [
          row('Price, trend and averages', 'A year of closes with the 20, 50 and 200-day averages', 'Trend', `/ta ${sym}`),
          row('Nine price and delivery checks', 'Trend, risk and how much is bought to keep', 'Checks', `/fscore ${sym}`),
          ...(sectorOf(sym, ctx) ? [row('Against its sector', "Every stock of its sector, with the day's move and a year's return", 'Peers', `/peers ${sym}`)] : []),
        ]
      : [row('Latest price', 'The last close, the day’s change and the value traded', 'Price', `/quote ${sym}`)]),
    row('Filings and headlines', 'What names it in the latest exchange and news feeds', 'Filings', `/filings ${sym}`),
  ];
}
