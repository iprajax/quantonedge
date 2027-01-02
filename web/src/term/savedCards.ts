import type { CardBlock, CardPayload, PriceAlert } from '../types';
import { checkAlert, type AlertHit, type AlertState } from '../core/priceAlerts';
import { hasHistory, niceDate } from '../core/stockHistory';
import { indexIn, similarStocks, stocksIn } from '../core/stockLookup';
import { MAX_ALERTS, MAX_NOTES } from '../core/storage';
import { ensureSymbolHistory } from '../core/universeLoader';
import { inr, pct } from './format';
import type { RunContext } from './terminalEngine';

/** Commands about what the person has saved in this browser: price alerts, notes and the chat itself. */
export const SAVED_COMMANDS = new Set(['alert', 'remember', 'memory', 'forget', 'compact', 'clear']);

/** The promise is worded the same everywhere: it holds only while the site is open. */
export const ALERT_PROMISE =
  'Checked against closing prices, when this site is open and new closes arrive. It cannot tell you while the site is closed, and it does not see prices during the day.';

export function alertCondition(a: PriceAlert): string {
  return a.op === 'moves' ? `moves ${a.value}% or more in a day` : `${a.op} ${inr(a.value)}`;
}

/** The same alert as a person would type it, which is also how it is named when removing it. */
const alertText = (a: PriceAlert) => `${a.symbol} ${a.op} ${a.value}`;

export function sayHit(a: PriceAlert, hit: AlertHit): string {
  return a.op === 'moves' ? `${pct(hit.move ?? 0)} on ${niceDate(hit.date)}` : `${inr(hit.close)} at the ${niceDate(hit.date)} close`;
}

/** Reached or not, and on which day. */
export function alertStatus(a: PriceAlert, s: AlertState): { text: string; tone: 'up' | 'blue' | 'warn' | '' } {
  if (!s.last) return { text: 'Cannot be checked: the data has no close for it', tone: 'warn' };
  if (s.first) return { text: `${s.metWhenSaved ? 'Reached again' : 'Reached'}: ${sayHit(a, s.first)}`, tone: 'up' };
  const day = niceDate(s.last.date);
  if (a.op === 'moves' && s.metWhenSaved) return { text: `Already met when saved (${sayHit(a, s.last)}), not since`, tone: 'blue' };
  if (s.metWhenSaved) return s.metNow ? { text: `Already met when saved, and at the ${day} close`, tone: 'up' } : { text: `Met when saved, but not at the ${day} close`, tone: 'blue' };
  return { text: `Not reached up to the ${day} close`, tone: '' };
}

function inTheLastYear(s: AlertState): string {
  if (!s.year) return 'Less than a year of prices';
  return s.year.last ? `Met at ${s.year.count} of the last ${s.year.of} closes, last on ${niceDate(s.year.last.date)}` : `Not met at any of the last ${s.year.of} closes`;
}

const levelGap = (s: AlertState) => (s.distance === null ? '—' : `${Math.abs(s.distance).toFixed(1)}% ${s.distance < 0 ? 'below' : 'above'}`);

const levelChanged = (a: PriceAlert, s: AlertState) =>
  s.level === a.value ? '' : `A split or bonus has since rescaled ${a.symbol} prices, so your ${inr(a.value)} level is checked as ${inr(s.level)}.`;

function alertList(ctx: RunContext, headline?: string): CardPayload {
  const states = ctx.alerts.map((a) => ({ a, s: checkAlert(a, ctx.panel, ctx.universe) }));
  const met = states.filter(({ s }) => s.first || s.metNow).length;
  const notes = states.map(({ a, s }) => levelChanged(a, s)).filter(Boolean);
  return {
    card: {
      kicker: `Price alerts · ${ctx.alerts.length} saved in this browser`,
      accent: 'blue',
      headline: headline ?? (ctx.alerts.length ? `${met} of ${ctx.alerts.length} reached` : 'No price alerts yet'),
      sub: ctx.alerts.length ? ALERT_PROMISE : 'Save one with a stock, above, below or moves, and a number. For example: /alert SBIN above 1200, or /alert SBIN moves 5%.',
      blocks: ctx.alerts.length
        ? [
            {
              type: 'rows',
              rows: states.map(({ a, s }) => ({
                title: `${a.symbol} ${alertCondition(a)}`,
                sub: [s.first && !s.metWhenSaved ? sayHit(a, s.first) : alertStatus(a, s).text, s.distance === null ? '' : `The level is ${levelGap(s)} the last close`, inTheLastYear(s)].filter(Boolean).join(' · '),
                value: s.last ? inr(s.last.close) : undefined,
                badge: s.first || s.metNow ? 'Reached' : undefined,
                badgeTone: 'up',
                action: `/${hasHistory(a.symbol, ctx.panel, ctx.universe) === false ? 'quote' : 'ta'} ${a.symbol}`,
                remove: `/alert remove ${alertText(a)}`,
              })),
            },
            ...notes.map((text): CardBlock => ({ type: 'note', text })),
          ]
        : [],
    },
    summary: ctx.alerts.length
      ? states.map(({ a, s }) => `${a.symbol} ${alertCondition(a)}: ${alertStatus(a, s).text}.`).join(' ')
      : 'No price alerts are saved.',
    sources: [`Daily closes to ${niceDate(ctx.panel.asOf)}`],
    pills: ctx.alerts.length ? [] : ['/alert SBIN above 1200', '/alert SBIN moves 5'],
  };
}

const ALERT_HELP = 'Write the stock, then above, below or moves, then a number: /alert SBIN above 1200, /alert Tata Steel below 150, /alert SBIN moves 5%.';

async function alertCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  await Promise.all(ctx.alerts.map((a) => hasHistory(a.symbol, ctx.panel, ctx.universe) ?? ensureSymbolHistory(a.symbol, ctx.panel)));
  if (!arg) return alertList(ctx);

  const rm = /^(?:remove|delete|cancel|stop)\s+(.+)$/i.exec(arg)?.[1].trim();
  if (rm) {
    const q = rm.toUpperCase();
    const byNumber = /^\d+$/.test(rm) ? ctx.alerts[Number(rm) - 1] : undefined;
    const gone = byNumber ? [byNumber] : ctx.alerts.filter((a) => q === 'ALL' || a.symbol === q || alertText(a).toUpperCase() === q);
    if (!gone.length) return { error: `No saved alert matches "${rm}".`, fix: 'Open /alert to see them all, with a remove button on each.' };
    ctx.onRemoveAlerts?.(gone.map((a) => a.id));
    const alerts = ctx.alerts.filter((a) => !gone.includes(a));
    return alertList({ ...ctx, alerts }, gone.length === 1 ? `Removed: ${gone[0].symbol} ${alertCondition(gone[0])}` : `Removed ${gone.length} alerts`);
  }

  // "/alert TCS 3500": without a direction, the side of the last close the price is on decides it.
  const m = /^(.+?)\s+(?:(above|over|below|under|moves?)\s+|at\s+)?(?:₹|rs\.?|inr)?\s*([\d,]*\.?\d+)\s*%?$/i.exec(arg);
  const value = Number(m?.[3].replace(/,/g, ''));
  if (!m || !(value > 0)) return { error: `An alert needs a stock, a direction and a number. "${arg}" was not saved.`, fix: ALERT_HELP };
  const index = indexIn(m[1], ctx.panel);
  if (index) return { error: `Alerts work on stocks, not on an index such as ${index}. Nothing was saved.`, fix: ALERT_HELP };
  const { symbols, unknown } = stocksIn(m[1], ctx);
  if (symbols.length !== 1 || unknown.length) {
    const like = unknown.length ? similarStocks(unknown[0], ctx) : [];
    return {
      error: unknown.length ? `No NSE or BSE stock matches "${unknown[0]}", so no alert was saved.` : 'Name one stock for each alert. Nothing was saved.',
      fix: like.length ? `Names that start the same way: ${like.map((u) => `${u.name} (${u.sym})`).join(', ')}.` : ALERT_HELP,
    };
  }
  const [symbol] = symbols;
  await ensureSymbolHistory(symbol, ctx.panel);
  const word = m[2]?.toLowerCase() ?? '';
  const op = word.startsWith('move') ? 'moves' : word === 'above' || word === 'over' ? 'above' : 'below';
  const alert: PriceAlert = { id: `${Date.now()}`, symbol, op, value, createdAt: Date.now() };
  const { last } = checkAlert(alert, ctx.panel, ctx.universe);
  if (!word && last && value > last.close) alert.op = 'above';
  if (last) alert.saved = { date: last.date, close: last.close };
  const twin = ctx.alerts.find((a) => alertText(a) === alertText(alert));
  const state = checkAlert(twin ?? alert, ctx.panel, ctx.universe);
  if (!twin && ctx.alerts.length >= MAX_ALERTS) {
    return { error: `You have ${MAX_ALERTS} alerts, which is the most this site keeps. Nothing was saved.`, fix: 'Remove one you no longer need in /alert, then try again.' };
  }
  if (!twin) ctx.onAddAlert?.(alert);
  const status = alertStatus(twin ?? alert, state);
  return {
    card: {
      kicker: `${ctx.panel.names[symbol] || ctx.universe?.bySymbol.get(symbol)?.name || symbol} · ${twin ? 'you already have this price alert' : 'price alert saved in this browser'}`,
      accent: 'green',
      headline: `${symbol} ${alertCondition(alert)}`,
      sub: `${status.text}.`,
      tone: status.tone === 'up' ? 'up' : 'blue',
      blocks: [
        {
          type: 'kpis',
          items: [
            { label: 'Last close', value: state.last ? inr(state.last.close) : '—', change: state.last?.move, sub: state.last ? niceDate(state.last.date) : undefined },
            ...(alert.op === 'moves' ? [] : [{ label: 'Your level is', value: levelGap(state), sub: 'the last close' }]),
            { label: 'In the past year', value: state.year ? `${state.year.count} of ${state.year.of} closes` : '—', sub: state.year ? (state.year.last ? `last on ${niceDate(state.year.last.date)}` : 'not reached') : 'less than a year of prices' },
          ],
        },
        { type: 'note', text: ALERT_PROMISE },
      ],
    },
    summary: `${twin ? 'Already saved' : 'Saved'}: ${symbol} ${alertCondition(alert)}. ${status.text}.`,
    sources: [`Daily closes to ${niceDate(state.last?.date ?? ctx.panel.asOf)}`],
    symbols: [symbol],
    pills: ['/alert', `/alert remove ${alertText(alert)}`],
  };
}

const notesWord = (n: number) => `${n} ${n === 1 ? 'note' : 'notes'}`;

function notesCard(ctx: RunContext, over: { headline: string; sub?: string; pills?: string[] }): CardPayload {
  const notes = ctx.memories ?? [];
  return {
    card: {
      kicker: `Your notes · ${notes.length} saved in this browser`,
      accent: 'blue',
      headline: over.headline,
      sub: over.sub,
      blocks: notes.length
        ? [{ type: 'rows', rows: notes.map((m) => ({ title: m.text, sub: m.source === 'profile' ? 'From your profile' : 'From a chat', remove: `/forget ${m.text}` })) }]
        : [{ type: 'note', text: 'Save one with /remember, for example: /remember I prefer index funds. Notes stay in this browser.' }],
    },
    summary: over.headline,
    sources: ['Notes saved in this browser'],
    pills: over.pills ?? (notes.length ? ['/forget all'] : []),
  };
}

function forgetCard(q: string, ctx: RunContext): CardPayload {
  const notes = ctx.memories ?? [];
  if (!q) {
    return notes.length
      ? notesCard(ctx, { headline: 'Which note should be forgotten?', sub: 'Remove one below, write /forget and a word from it, or forget all of them.' })
      : notesCard(ctx, { headline: 'There were no notes to forget' });
  }
  const low = q.toLowerCase();
  const exact = notes.filter((m) => m.text.toLowerCase() === low);
  const gone = low === 'all' ? notes : exact.length ? exact : notes.filter((m) => m.text.toLowerCase().includes(low));
  if (!gone.length) return notesCard(ctx, { headline: notes.length ? `No note matches "${q}"` : 'There were no notes to forget' });
  ctx.onForgetNotes?.(gone.map((m) => m.id));
  return notesCard(
    { ...ctx, memories: notes.filter((m) => !gone.includes(m)) },
    low === 'all'
      ? { headline: `Forgot all ${notesWord(gone.length)}` }
      : { headline: `Forgot ${notesWord(gone.length)}`, sub: gone.map((m) => m.text).join(' · ') },
  );
}

function rememberCard(text: string, ctx: RunContext): CardPayload {
  if (!text) return { error: 'There is nothing to remember yet.', fix: 'Write it after the command: /remember My goal is ₹1 crore by 2035.' };
  const secret = /\b(password|otp|pin|cvv|aadhaar|pan\s*(number|no|card)|account number)\b/i.test(text) || /\b[A-Z]{5}\d{4}[A-Z]\b|\b\d{9,}\b/.test(text);
  if (secret) return { error: 'Refused for your safety: this looks like a PAN, an OTP, an Aadhaar number or another secret. It was not saved.', fix: 'Write the note without the number.' };
  const notes = ctx.memories ?? [];
  const known = notes.some((m) => m.text.toLowerCase() === text.toLowerCase());
  if (!known && notes.length >= MAX_NOTES) {
    return { error: `You have ${MAX_NOTES} notes, which is the most this site keeps. Nothing was saved.`, fix: 'Forget one you no longer need in /memory, then try again.' };
  }
  if (!known) ctx.onAddMemory?.(text);
  return {
    card: {
      kicker: 'Note saved in this browser',
      accent: 'green',
      headline: known ? 'You already have this note' : 'Remembered',
      sub: text,
      tone: 'up',
      blocks: [{ type: 'note', text: 'Notes stay in this browser. The AI model on your device reads them to fit its answers to you.' }],
    },
    summary: `Saved note: "${text}".`,
    sources: ['Notes saved in this browser'],
    pills: [`/forget ${text}`, '/memory'],
  };
}

export async function buildSavedCard(id: string, arg: string, ctx: RunContext): Promise<CardPayload> {
  const text = arg.trim();
  if (id === 'alert') return alertCard(text, ctx);
  if (id === 'remember') return rememberCard(text, ctx);
  if (id === 'forget') return forgetCard(text, ctx);
  if (id === 'memory') {
    const n = ctx.memories?.length ?? 0;
    return notesCard(ctx, { headline: n ? notesWord(n) : 'No notes yet' });
  }
  if (id === 'compact') {
    const reset = ctx.onResetModelMemory?.() ?? false;
    return {
      card: {
        kicker: 'Chat',
        accent: 'blue',
        headline: reset ? "The AI model's working memory was reset" : 'Nothing needed resetting',
        sub: reset ? 'It starts fresh with your next question. Your chat history is unchanged.' : 'No AI model is loaded. Your chat history is unchanged.',
        blocks: [],
      },
      summary: reset ? "The AI model's working memory was reset. The chat history is unchanged." : 'No AI model is loaded, so nothing was reset.',
      sources: [],
      pills: ['/pulse'],
    };
  }
  return {
    card: { kicker: 'Chat', accent: 'blue', headline: '/clear starts a new chat', sub: 'The chat you were in stays in your list.', blocks: [] },
    summary: '/clear starts a new chat and keeps the old one in the list.',
    sources: [],
    pills: ['/pulse'],
  };
}
