import type { CardBlock, CardPayload, CardRow } from '../../types';
import { inr, num, pct, r2, toneOf } from '../format';
import {
  buildTag, coreSnaps, cutPeriod, loadCorporateActions, niceDate, olderPrice, readNumbers, readPeriod, shortHistory, type CorporateAction, type PeriodCut, type PeriodKey,
  type Series, type Snap,
} from '../kit';
import type { RunContext } from '../terminalEngine';
import { median, spaced } from './stockMath';

/** One question about one stock or index, with everything its card is worked out from. */
export interface Ask {
  id: string;
  ctx: RunContext;
  /** The stock's code, or the index's name. */
  sym: string;
  name: string;
  isIndex: boolean;
  s: Series;
  snap: Snap;
  price: (v: number | null | undefined) => string;
  /** "1 Jan 2027", the day of the last close. */
  on: string;
  /** The period typed, or the one this command uses when none is. */
  typed: boolean;
  cut: PeriodCut;
  /** The period in words, to end a sentence with: "over the past year", "since 11 Dec 2023", "in 2025". */
  span: string;
  /** A bare number typed, such as the 20 of "/rsi SBIN 20". Taken out of `words` by whoever uses it. */
  size: number | null;
  /** Words typed that mean nothing to this command. */
  words: string;
  /** Another stock or index typed after the first. */
  other: string | null;
  /** True when nothing was typed and the card is about an index the command falls back on. */
  assumed: boolean;
  actions: CorporateAction[];
}

export interface StockCommand {
  /** What is asked, as in "needs one stock to work out {what}": "its 14-day RSI". */
  what: string;
  /** Closes the figure needs. Fifteen when not given. */
  needs?: number;
  /** The period covered when none is typed: a year when not given. */
  period?: PeriodKey;
  /** The shortest period that says anything. A shorter one typed is widened to it, and the card says so. */
  least?: PeriodKey;
  /** What the card always covers, when a period typed cannot change it. */
  fixed?: string;
  /** What is answered for when nothing is typed, instead of asking which stock. */
  bare?: string;
  /** True when a bare number typed sets the look-back. */
  sized?: boolean;
  /** True when it can answer for a day, a month or a year of the past. */
  dated?: boolean;
  card: (a: Ask) => CardPayload;
}

export interface Answer {
  /** What the card is, printed after the stock's name. */
  about: string;
  headline: string;
  sub: string;
  tone?: 'up' | 'down' | 'warn' | '';
  accent?: string;
  blocks: (CardBlock | null | false)[];
  /** One or two sentences that answer on their own, read aloud and copied. */
  summary: string;
  /** Commands to go on with: an id for the same stock, or a whole command. */
  next: string[];
  method?: string;
}

/** Commands an index has no answer to: NSE publishes no volume or delivery for one. */
const NEEDS_VOLUME = new Set(['liquidity', 'delivtrend', 'obv', 'mfi', 'volprofile', 'avwap', 'fscore', 'dcf', 'delivery']);

const SPAN_WORDS: Record<string, string> = {
  '1W': 'over the past week', '1M': 'over the past month', '3M': 'over the past 3 months', '6M': 'over the past 6 months', YTD: 'this year so far',
  '1Y': 'over the past year', '2Y': 'over the past 2 years', '3Y': 'over the past 3 years',
};

/** Reads the words typed beside the stock: a period, perhaps a number, and anything else. */
export function readWords(text: string, cmd: StockCommand, s: Series): Pick<Ask, 'typed' | 'cut' | 'span' | 'size' | 'words'> {
  const longer = /\b(\d+)\s*(?:years?|yrs?|y)\b/i.exec(text);
  // Nothing goes back more than about three years, so four or ten years asks for all there is.
  const beyond = longer && Number(longer[1]) > 3 ? `${Number(longer[1])} years` : '';
  const p = readPeriod(beyond ? text.replace(longer![0], ' max ') : text, cmd.period ?? '1Y');
  let cut = cutPeriod(cmd.fixed ? cmd.period ?? '1Y' : p.key, s.dates, s.close);
  if (beyond) cut.note = `The price history starts on ${niceDate(s.dates[0])}, so this covers less than ${beyond}.`;
  if (cmd.fixed) cut.note = `A period changes nothing here: ${cmd.fixed}.`;
  if (!p.typed) cut.note = '';
  const least = cmd.least && cutPeriod(cmd.least, s.dates, s.close);
  if (p.typed && least && cut.start > least.start) {
    const held = `Only ${plural(s.dates.length - 1 - cut.start, 'session')} ${SPAN_WORDS[cut.label] ?? cut.label}, too few for this`;
    cut = { ...least, note: `${held}, so it is worked out ${SPAN_WORDS[least.label] ?? least.label} instead.` };
  }
  const size = cmd.sized ? /(?:^|\s)(\d{1,3})(?=\s|$)/.exec(p.unknown) : null;
  return { typed: p.typed, cut, span: SPAN_WORDS[cut.label] ?? cut.label, size: size ? Number(size[1]) : null, words: (size ? p.unknown.replace(size[0], ' ') : p.unknown).trim() };
}

const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export interface Dated {
  kind: 'day' | 'month' | 'year';
  /** First and last day meant. */
  from: string;
  to: string;
  words: string;
}

/** A day, month or year of the past in typed text: "1 dec 2026", "2026-12-01", "01/12/2026", "dec 2026", "2025". Without a year, the latest one that has been. */
export function datedIn(text: string, latest: string): Dated | null {
  const iso = /\b(20\d\d)-(\d\d?)-(\d\d?)\b/.exec(text);
  const dmy = /\b(\d\d?)[-/.](\d\d?)[-/.](20\d\d)\b/.exec(text);
  const month = MONTH.exec(text);
  const typedYear = Number(/\b20\d\d\b/.exec(text)?.[0]) || null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = iso ? [+iso[1], +iso[2], +iso[3]] : dmy ? [+dmy[3], +dmy[2], +dmy[1]] : null;
  const m = month ? MONTHS.indexOf(month[1].toLowerCase()) + 1 : 0;
  const d = month ? Number(/\b(\d{1,2})(?:st|nd|rd|th)?\b/i.exec(text.replace(/\b20\d\d\b/, ''))?.[1]) || 0 : 0;
  const thisYear = Number(latest.slice(0, 4));
  if (day || d) {
    const [y, mm, dd] = day ?? [typedYear ?? (`${thisYear}-${pad(m)}-${pad(d)}` <= latest ? thisYear : thisYear - 1), m, d];
    const at = `${y}-${pad(mm)}-${pad(dd)}`;
    return Number.isNaN(Date.parse(at)) || new Date(at).getUTCDate() !== dd ? null : { kind: 'day', from: at, to: at, words: niceDate(at) };
  }
  if (m) {
    const y = typedYear ?? (`${thisYear}-${pad(m)}` <= latest.slice(0, 7) ? thisYear : thisYear - 1);
    return { kind: 'month', from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-31`, words: `${month![1][0].toUpperCase()}${month![1].slice(1).toLowerCase()} ${y}` };
  }
  return typedYear ? { kind: 'year', from: `${typedYear}-01-01`, to: `${typedYear}-12-31`, words: String(typedYear) } : null;
}

/** The splits, bonuses and demergers of a stock, oldest first. */
export async function actionsOf(sym: string, ctx: RunContext): Promise<CorporateAction[]> {
  const list = await loadCorporateActions(buildTag(ctx));
  return (list?.applied || []).filter((x) => x.symbol === sym).sort((x, y) => (x.exDate < y.exDate ? -1 : 1));
}

/** Puts a card together: its name, its date, what was not understood, and what to ask next. */
export function answer(a: Ask, c: Answer): CardPayload {
  const older = a.snap.stale ? olderPrice(a.snap, a.ctx).note : '';
  const notes = [
    a.assumed && `No stock was typed, so this is about the ${a.sym}. Type one after it, such as /${a.id} SBIN.`,
    a.words && `Not understood: “${a.words}”. Periods that work: 1w, 1m, 3m, 6m, ytd, 1y, 2y, 3y and max.`,
    a.other && `This is about ${a.sym} only. /deepcompare ${a.sym} ${a.other} puts the two side by side.`,
    a.cut.note || (!a.typed && shortHistory(a.snap) && `Its ${shortHistory(a.snap)}.`),
    older,
  ].filter(Boolean);
  const pills = c.next.map((p) => (p.startsWith('/') ? p : `/${p} ${a.sym}`)).filter((p) => !a.isIndex || !NEEDS_VOLUME.has(p.slice(1).split(' ')[0]));
  return {
    card: {
      kicker: `${a.sym}${a.name === a.sym ? '' : ` · ${a.name}`} · ${c.about}`,
      accent: c.accent ?? (c.tone === 'up' ? 'green' : c.tone === 'down' ? 'red' : c.tone === 'warn' ? 'saffron' : 'blue'),
      headline: c.headline,
      sub: c.sub,
      tone: c.tone ?? '',
      blocks: [...(notes.length ? [{ type: 'note' as const, text: notes.join(' ') }] : []), ...c.blocks.filter((b): b is CardBlock => Boolean(b))],
    },
    summary: `${c.summary}${notes.length ? ` ${notes.join(' ')}` : ''}`,
    sources: [a.isIndex ? 'NSE index closes' : 'NSE daily closing prices'],
    pills: a.other ? [`/deepcompare ${a.sym} ${a.other}`, ...pills] : pills,
    ...(c.method ? { method: c.method } : {}),
    ...(a.isIndex ? { _index: a.sym } : { symbols: [a.sym] }),
    _dataDate: a.snap.date,
  };
}

// ─── Words and pieces many cards share ──────────────────────────────────────

export const crore = (v: number): string => `₹${v >= 100 ? num(Math.round(v), 0) : num(v, v < 1 ? 2 : 1)} Cr`;
export const unitOf = (a: Ask): string => (a.isIndex ? '' : '₹');
export const axisOf = (a: Ask): string => (a.isIndex ? 'Index level' : 'Price (₹)');
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
/** "rose 4.2%", "fell 1.1%" or "did not move". */
export const moved = (v: number, digits = 1): string => (Math.abs(v) < 0.005 ? 'did not move' : `${v > 0 ? 'rose' : 'fell'} ${pct(Math.abs(v), digits).slice(1)}`);
/** A change with no sign, for after "fell" or "rose". */
export const size = (v: number, digits = 1): string => pct(Math.abs(v), digits).replace('+', '');

/** The closes of the period, thinned to what a chart can show. `pick` turns a full-length list into the same positions. */
export function windowOf(a: Ask, max = 170) {
  const x = extremes(a);
  // The first close and the two extremes are always drawn, so the chart's own high and low marks are the true ones.
  const at = [...new Set([a.cut.start, x.hiAt, x.loAt, ...spaced(a.s.close.length - a.cut.start, max).map((i) => i + a.cut.start)])].sort((p, q) => p - q);
  return {
    at,
    t: at.map((i) => a.s.dates[i]),
    price: at.map((i) => r2(a.s.close[i])),
    pick: (v: readonly (number | null)[], digits = 2) => at.map((i) => (v[i] == null ? null : Number(v[i]!.toFixed(digits)))),
  };
}

/** "20, 50 and 200" */
export const listed = (words: string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** Highest and lowest close of the period with their days. */
export function extremes(a: Pick<Ask, 's' | 'cut'>) {
  const { dates, close } = a.s;
  let hi = a.cut.start;
  let lo = a.cut.start;
  for (let i = a.cut.start; i < close.length; i++) {
    if (close[i] > close[hi]) hi = i;
    if (close[i] < close[lo]) lo = i;
  }
  return { hi: close[hi], hiOn: niceDate(dates[hi]), hiAt: hi, lo: close[lo], loOn: niceDate(dates[lo]), loAt: lo };
}

const RATIO = /BONUS\s+(\d+)\s*:\s*(\d+)/i;
const FACE = /(?:FVSPLT|SPLIT).*?(\d+)(?:\/-)?\s*(?:TO|-)\s*(?:RS?\.?E?\s*)*(\d+)/i;

/** A split, bonus or demerger in plain words, with what the close before it was at the time. */
export function actionLine(a: Ask, x: CorporateAction): string {
  const day = niceDate(x.exDate);
  const before = a.s.close[a.s.dates.findIndex((d) => d >= x.exDate) - 1];
  const was = before ? ` The close before it was ${inr(before / x.ratio)} then, which is ${inr(before)} in today's shares.` : '';
  if (x.kind === 'demerger') return `Demerger on ${day}: part of the business became a separate company. Older prices here are scaled down so the change is not read as a fall.${was}`;
  const bonus = RATIO.exec(x.text);
  const face = FACE.exec(x.text);
  const what = [bonus && `bonus shares ${bonus[1]} for every ${bonus[2]}`, face && `share split, face value ₹${face[1]} to ₹${face[2]}`].filter(Boolean).join(' and ') || 'split or bonus';
  return `${what[0].toUpperCase()}${what.slice(1)} on ${day}: 1 share became ${num(1 / x.ratio, Number.isInteger(Math.round(1e4 / x.ratio) / 1e4) ? 0 : 2)}.${was}`;
}

/** The actions inside the period, which the price line should mark. */
export const actionsIn = (a: Ask, from = a.s.dates[a.cut.start]): CorporateAction[] => a.actions.filter((x) => x.exDate > from && x.exDate <= a.snap.date);

/** The closing price over the period, with its highest and lowest close, and any split or bonus marked on its day. */
export function priceLine(a: Ask, height = 215): CardBlock {
  const w = windowOf(a);
  const marks = actionsIn(a);
  const caption = `${a.sym}, ${w.t.length < a.s.close.length - a.cut.start ? 'close every few sessions' : 'every close'} from ${niceDate(a.cut.from)} to ${a.on}.`;
  if (!a.isIndex && !marks.length) return { type: 'viz', viz: 'history', height, data: { yLabel: axisOf(a), points: w.t.map((t, i) => ({ t, c: w.price[i] })) }, caption };
  const x = extremes(a);
  return {
    type: 'viz',
    viz: 'annotline',
    height: height + 15,
    data: {
      t: w.t, v: w.price, unit: unitOf(a), yLabel: axisOf(a), hi: { t: a.s.dates[x.hiAt], v: x.hi }, lo: { t: a.s.dates[x.loAt], v: x.lo },
      events: marks.map((m, i) => ({ t: m.exDate, n: i + 1, label: m.kind === 'demerger' ? 'Demerger' : 'Split or bonus', text: actionLine(a, m).split(':')[0], color: 'saffron' })),
    },
    caption: marks.length ? `${caption} ${marks.map((m, i) => `${i + 1}: ${actionLine(a, m)}`).join(' ')}` : caption,
  };
}

/** Takes the first number of a kind out of the words typed beside the stock: "7%" or "2 lakh". Undefined when there is none. */
export function takeNumber(a: Ask, kind: 'percent' | 'amount'): { value: number | undefined; a: Ask } {
  const n = readNumbers(a.words).find((x) => x.kind === kind);
  return n ? { value: n.value, a: { ...a, words: a.words.replace(n.raw, '').trim() } } : { value: undefined, a };
}

/** Where the last session's trading ranks among the stock's own last 250. Null for an index or a short history. */
export function busyDay(a: Ask): { value: number; usual: number; quieter: number; of: number; word: string; line: string } | null {
  const v = a.s.valCr.slice(-250);
  const value = v[v.length - 1];
  if (a.isIndex || v.length < 60 || !(value > 0)) return null;
  const quieter = v.filter((x) => x < value).length;
  const usual = median(v);
  const share = quieter / v.length;
  const word = share < 0.2 ? 'A quiet day' : share > 0.8 ? 'A busy day' : 'An ordinary day';
  const line = `${word} for it: ${crore(a.snap.turnoverCr ?? value)} traded against a usual ${crore(usual)}. ${quieter} of its last ${v.length} sessions were quieter.`;
  return { value: a.snap.turnoverCr ?? value, usual, quieter, of: v.length, word, line };
}

/** A way to read 0 to 100: "higher than on 58% of the days of the past year". */
export const rankWords = (rank: number): string => `higher than on ${daysBelow(rank)} in the past year`;

/** The share of days below a reading: "58% of days", and never "0%" or "100%", which would claim a record. */
export const daysBelow = (rank: number): string => `${rank < 1 ? 'fewer than 1' : rank > 99 ? 'more than 99' : rank.toFixed(0)}% of days`;

/** Stocks to pick from when none was typed: the watchlist, or else what traded most. */
export function whichStock(id: string, cmd: StockCommand, ctx: RunContext, words: string): CardPayload {
  const snaps = new Map(coreSnaps(ctx).map((s) => [s.sym, s]));
  const watched = ctx.watchlist.map((s) => s.toUpperCase()).filter((s) => snaps.has(s));
  const list = watched.length ? watched.slice(0, 6) : [...snaps.values()].filter((s) => s.turnoverCr && !s.stale && s.sym !== 'INFY').sort((a, b) => b.turnoverCr! - a.turnoverCr!).slice(0, 6).map((s) => s.sym);
  const rows: CardRow[] = list.map((sym) => {
    const s = snaps.get(sym)!;
    return { title: sym, sub: s.name, value: `${inr(s.last)} (${pct(s.r1d)})`, tone: toneOf(s.r1d), action: `/${id} ${sym}${words ? ` ${words}` : ''}` };
  });
  return {
    card: {
      kicker: `/${id} · No stock typed`,
      accent: 'blue',
      headline: `Which stock? /${id} shows ${cmd.what}`,
      sub: `Type a code or a company name after it, such as /${id} SBIN, or tap one below`,
      blocks: [{ type: 'rows', title: watched.length ? 'From your watchlist' : `Most traded on ${niceDate(ctx.panel.asOf)}`, rows }],
    },
    summary: `/${id} shows ${cmd.what}. Type a stock after it, for example /${id} SBIN.`,
    sources: ['NSE daily closing prices'],
    pills: list.slice(0, 4).map((s) => `/${id} ${s}`),
    _dataDate: ctx.panel.asOf,
  };
}

/** For a history too short for this figure: what is missing, and what the closes held do show. */
export function tooShort(a: Ask, cmd: StockCommand): CardPayload {
  const { snap } = a;
  return answer({ ...a, cut: { ...cutPeriod('MAX', a.s.dates, a.s.close), note: '' } }, {
    about: 'Too little history',
    headline: `Not enough history to show ${cmd.what}`,
    sub: `That needs ${cmd.needs} closes, and ${plural(snap.sessions, 'session')} are held, from ${niceDate(snap.since)}`,
    tone: 'warn',
    blocks: [
      priceLine({ ...a, cut: { ...cutPeriod('MAX', a.s.dates, a.s.close), note: '' } }, 190),
      {
        type: 'stats',
        items: [
          { label: `Close on ${a.on}`, value: a.price(snap.last) },
          { label: 'Change since the first close held', value: pct(snap.sinceReturn) },
          { label: 'Highest and lowest close', value: `${a.price(snap.hi)} / ${a.price(snap.lo)}` },
          { label: '20-day average', value: a.price(snap.sma20) },
        ],
      },
    ],
    summary: `There is too little history to show ${cmd.what} for ${a.sym}: that needs ${cmd.needs} closes and ${snap.sessions} sessions are held, from ${niceDate(snap.since)}. It closed at ${a.price(snap.last)} on ${a.on}, ${pct(snap.sinceReturn)} since then.`,
    next: ['quote', 'history', 'rsi', 'chart'],
  });
}

/** The Nifty 50's change between two dates, by its last close on or before each. Null when its history starts later. */
export function niftyBetween(ctx: RunContext, from: string, to: string): number | null {
  const { dates } = ctx.panel;
  const series = ctx.panel.indices['Nifty 50']?.series || [];
  const at = (day: string) => {
    for (let i = dates.length - 1; i >= 0; i--) if (dates[i] <= day && series[i] != null) return series[i]!;
    return null;
  };
  const [a, b] = [at(from), at(to)];
  return a && b ? (b / a - 1) * 100 : null;
}

/** Another stock's or index's closes on the same days as these, null where it has none. */
export function onSameDays(s: Series, other: Series): (number | null)[] {
  const by = new Map(other.dates.map((d, i) => [d, other.close[i]]));
  return s.dates.map((d) => by.get(d) ?? null);
}

const SPANS: [PeriodKey, string][] = [['1W', '1 week'], ['1M', '1 month'], ['3M', '3 months'], ['6M', '6 months'], ['YTD', 'This year'], ['1Y', '1 year'], ['2Y', '2 years'], ['3Y', '3 years']];

/** The change over each usual period the history is long enough for, next to the Nifty 50's between the same days. */
export function spanChanges(a: Ask): { key: PeriodKey; label: string; from: string; change: number; nifty: number | null }[] {
  return SPANS.flatMap(([key, label]) => {
    const c = cutPeriod(key, a.s.dates, a.s.close);
    return c.note || c.change == null ? [] : [{ key, label, from: c.from, change: c.change, nifty: niftyBetween(a.ctx, c.from, a.snap.date) }];
  });
}

/** Those changes as a table, with the period typed marked, or added when it is not one of the usual ones. */
export function spanTable(a: Ask, title: string): CardBlock {
  const rows = spanChanges(a);
  if (!rows.some((r) => r.label === SPANS.find(([k]) => k === a.cut.label)?.[1]) && a.cut.change != null) {
    rows.push({ key: 'MAX', label: a.cut.label.replace('since', 'Since'), from: a.cut.from, change: a.cut.change, nifty: niftyBetween(a.ctx, a.cut.from, a.snap.date) });
  }
  const own = a.sym === 'Nifty 50';
  return {
    type: 'table',
    title,
    headers: own ? ['Period', 'From', 'Change'] : ['Period', 'Change', 'Nifty 50', 'Difference'],
    rows: rows.map((r) => ({
      cells: own ? [r.label, niceDate(r.from), pct(r.change)] : [r.label, pct(r.change), pct(r.nifty), r.nifty == null ? '—' : pct(r.change - r.nifty).replace('%', ' pts')],
      tones: own ? ['', '', toneOf(r.change)] : ['', toneOf(r.change), toneOf(r.nifty), toneOf(r.nifty == null ? null : r.change - r.nifty)],
      highlight: a.typed && r.from === a.cut.from,
    })),
  };
}
