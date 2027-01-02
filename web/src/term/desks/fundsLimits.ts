/** /foban and /banstreak: how much of the limit on open futures and options each stock uses, which are banned, and for how long. */
import { factsOf, limitDays, stockFacts } from '../../core/dataFiles';
import { stocksIn } from '../../core/stockLookup';
import type { CardBlock, CardPayload } from '../../types';
import { inr, level, pct, r2, toneOf } from '../format';
import { buildTag, count, listed, loadHistory, niceDate, note, plural, quoteOf, snapOf } from '../kit';
import type { RunContext } from '../terminalEngine';
import { unread } from './fundsShared';

const BAN_RULE = 'For each stock NSE limits how many shares all open futures and options together may cover. A stock enters the ban when they pass 95% of that limit, and leaves it at 80% or less. Until then only trades that reduce a position are allowed. Buying and selling the shares themselves goes on as usual.';
const [ENTERS, LEAVES] = [95, 80];

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** NSE's "04-JAN-2027" as 2027-01-04. */
function nseDate(s: string): string | null {
  const [, d, m, y] = /^(\d{1,2})-([A-Z]{3})-(\d{4})$/i.exec(s.trim()) ?? [];
  const month = MONTHS.indexOf((m || '').toUpperCase()) + 1;
  return month ? `${y}-${String(month).padStart(2, '0')}-${d.padStart(2, '0')}` : null;
}
const banList = (ctx: RunContext) => {
  const { date, symbols } = ctx.feeds.foBan;
  const iso = nseDate(date || '');
  return { symbols, day: iso ? niceDate(iso) : date || niceDate(ctx.feeds.deliveryDate) };
};

function banTable(symbols: string[], ctx: RunContext): CardBlock {
  const mine = new Set(ctx.watchlist.map((s) => s.toUpperCase()));
  return {
    type: 'table',
    title: `${plural(symbols.length, 'stock')} in the ban`,
    headers: ['Stock', 'Close', 'Day', 'Year'],
    rows: symbols.map((s) => {
      const q = quoteOf(s, ctx);
      const snap = snapOf(s, ctx);
      return { cells: [`${s}${mine.has(s) ? ' · on your watchlist' : ''}`, inr(q?.close ?? snap?.last), pct(q?.chg ?? snap?.r1d), pct(snap?.r1y)], tones: ['', '', toneOf(q?.chg ?? snap?.r1d), toneOf(snap?.r1y)], action: `/banstreak ${s}`, highlight: mine.has(s) };
    }),
  };
}

interface Used {
  sym: string;
  /** Percent of the limit, and shares still free for the next session. */
  used: number;
  room: number;
}

/** Every stock with futures and options, the one closest to its limit first. */
async function usedLimits(ctx: RunContext): Promise<{ on: string; list: Used[] } | null> {
  const file = await stockFacts(buildTag(ctx));
  if (!file?.dates.limit) return null;
  const list = Object.keys(file.stocks).flatMap((sym): Used[] => {
    const f = factsOf(sym, file);
    return f.limitShares && f.openShares != null ? [{ sym, used: (f.openShares / f.limitShares) * 100, room: f.nextDay ?? 0 }] : [];
  });
  return { on: file.dates.limit, list: list.sort((a, b) => b.used - a.used) };
}

const usedChart = (list: Used[], on: string): CardBlock => ({
  type: 'viz',
  viz: 'netbars',
  height: 250,
  data: { unit: '%', horizontal: true, color: 'saffron', yLabel: 'Stock', xLabel: '% of the limit in use', items: list.slice(0, 10).map((x) => ({ label: x.sym, value: r2(x.used), note: x.room ? `${count(x.room)} shares left` : 'In the ban' })) },
  caption: `The stocks closest to their limit at the close of ${niceDate(on)}. The ban starts above ${ENTERS}%.`,
});
const nearTable = (list: Used[], title: string, ctx: RunContext, mine?: string): CardBlock => ({
  type: 'table',
  title,
  headers: ['Stock', 'Limit used', 'Shares left', 'Day'],
  rows: list.map((x) => { const chg = quoteOf(x.sym, ctx)?.chg; return { cells: [x.sym, level(x.used), x.room ? count(x.room) : 'None', pct(chg, 2)], tones: ['', x.used >= LEAVES ? 'warn' : '', '', toneOf(chg)], action: `/banstreak ${x.sym}`, highlight: x.sym === mine }; }),
});

export async function ban(arg: string, ctx: RunContext): Promise<CardPayload> {
  const { symbols, day } = banList(ctx);
  const { symbols: asked, unknown } = stocksIn(arg, ctx);
  const [limits] = await Promise.all([usedLimits(ctx), ...symbols.slice(0, 20).map((s) => loadHistory(s, ctx))]);
  const list = symbols.length ? `${plural(symbols.length, 'stock is', 'stocks are')} in the F&O ban for ${day}: ${symbols.slice(0, 6).join(', ')}${symbols.length > 6 ? ` and ${symbols.length - 6} more` : ''}` : `No stock is in the F&O ban for ${day}`;
  const own = asked.length ? limits?.list.find((x) => x.sym === asked[0]) : undefined;
  const headline = asked.length ? `${asked[0]} is ${symbols.includes(asked[0]) ? '' : 'not '}in the F&O ban for ${day}` : list;
  const near = limits?.list.filter((x) => !symbols.includes(x.sym)) || [];
  const close = near.filter((x) => x.used > LEAVES);
  const closest = near[0] ? `Closest to it: ${near[0].sym}, with ${level(near[0].used)} of its limit in use` : '';
  const ownUse = own && limits ? `${level(own.used)} of its limit was in use at the close of ${niceDate(limits.on)}` : asked.length && limits ? `${asked[0]} has no futures and options, so it cannot be banned` : '';
  return {
    card: {
      kicker: `F&O ban list · ${day}`,
      accent: (asked.length ? symbols.includes(asked[0]) : symbols.length) ? 'saffron' : 'green',
      headline,
      sub: asked.length ? [ownUse, list].filter(Boolean).join('. ') : [symbols.length ? `No new futures or options positions may be opened in ${symbols.length > 1 ? 'them' : 'it'} that day` : 'New futures and options positions are allowed in every stock that has them', closest].filter(Boolean).join('. '),
      tone: symbols.length ? 'warn' : 'up',
      blocks: [
        ...unread(asked.length ? [] : unknown),
        ...(own ? [{ type: 'kpis' as const, items: [{ label: 'Limit used', value: level(own.used), sub: niceDate(limits!.on) }, { label: 'Shares left', value: own.room ? count(own.room) : 'None', sub: 'for the next session' }] }] : []),
        ...(symbols.length ? [banTable(symbols, ctx)] : []),
        ...(limits ? [usedChart(limits.list, limits.on), nearTable(near.slice(0, 8), `Closest to the ban, not in it: ${close.length} above ${LEAVES}%`, ctx, asked[0])] : []),
        note(BAN_RULE),
      ],
    },
    symbols: asked.length ? asked.slice(0, 1) : symbols,
    summary: `${asked.length ? `${headline}. ${ownUse ? `${ownUse}. ` : ''}` : ''}${list}.${!asked.length && closest ? ` ${closest}.` : ''}`,
    _dataDate: ctx.feeds.deliveryDate,
    sources: [`NSE F&O ban list (${day})`, ...(limits ? [`NSE F&O limits (${niceDate(limits.on)})`] : [])],
    pills: [asked.length ? `/banstreak ${asked[0]}` : '/banstreak', ...symbols.slice(0, 1).map((s) => `/quote ${s}`), '/partoi', '/oispurts', '/lotvalue'],
    nothingToday: !symbols.length,
  };
}

/**
 * Whether a stock was banned for the session after each day of the record. Between 80% and 95% a stock stays as it was, so the first days can
 * be unknown (null); when they run up to the newest day, today's ban list settles them.
 */
export function banDays(used: (number | null)[], bannedNow: boolean): (boolean | null)[] {
  let now: boolean | null = null;
  const out = used.map((v) => (now = v == null ? false : v > ENTERS ? true : v <= LEAVES ? false : now));
  return now === null ? out.map(() => bannedNow) : out;
}
const endRun = (days: (boolean | null)[]) => { let n = 0; while (n < days.length && days[days.length - 1 - n]) n++; return n; };

export async function banRuns(arg: string, ctx: RunContext): Promise<CardPayload> {
  const { symbols, day } = banList(ctx);
  const typed = stocksIn(arg, ctx);
  const [record, limits] = await Promise.all([limitDays(buildTag(ctx)), usedLimits(ctx)]);
  if (!record || !limits) return { error: "NSE's record of the F&O limits did not load.", fix: 'Check your connection and try again.' };
  const { dates } = record;
  const start = niceDate(dates[0]);
  const all = Object.entries(record.stocks).map(([sym, cut]) => {
    const used = cut.map((v) => (v == null ? null : v / 100));
    const days = banDays(used, symbols.includes(sym));
    const run = symbols.includes(sym) ? Math.max(1, endRun(days)) : 0;
    // A run that reaches back to the first day may have begun before it.
    return { sym, used, days, run, older: run === dates.length && !(used[0]! > ENTERS), ever: days.filter(Boolean).length };
  });
  const runs = all.filter((x) => x.run).sort((a, b) => b.run - a.run || Number(b.older) - Number(a.older));
  const long = (x: (typeof all)[number]) => (x.older ? `since before ${start}` : plural(x.run, 'session'));
  const mine = typed.symbols[0] ? all.find((x) => x.sym === typed.symbols[0]) : undefined;
  const headline = typed.symbols[0]
    ? !mine ? `${typed.symbols[0]} has no futures and options, so it is never banned` : mine.run ? `${mine.sym} is in the F&O ban, ${mine.older ? `and was before the record here starts on ${start}` : `for ${plural(mine.run, 'session')} in a row`}` : `${mine.sym} is not in the F&O ban${mine.ever ? `; it was for ${mine.ever} of ${plural(dates.length, 'session')}` : ''}`
    : runs.length ? `${plural(runs.length, 'stock is', 'stocks are')} in the F&O ban: ${listed(runs.slice(0, 4).map((x) => `${x.sym} ${x.older ? long(x) : `for ${long(x)}`}`))}` : `No stock is in the F&O ban for ${day}`;
  const recordSays = `The record here starts on ${start} and holds ${plural(dates.length, 'session')}, so no run can be counted longer than that`;
  const last = mine && limits.list.find((x) => x.sym === mine.sym);
  const sub = last ? `${level(last.used)} of its limit was in use at the close of ${niceDate(limits.on)}. ${recordSays}` : recordSays;
  const shown = all.filter((x) => x.ever || Math.max(...x.used.map((v) => v ?? 0)) > LEAVES).sort((a, b) => b.ever - a.ever || (b.used[b.used.length - 1] ?? 0) - (a.used[a.used.length - 1] ?? 0)).slice(0, 12);
  const from = Math.max(0, dates.length - 15);
  return {
    card: {
      kicker: `${mine ? `${mine.sym} · ` : ''}F&O ban, run by run`,
      accent: (mine ? mine.run : runs.length) ? 'saffron' : 'green',
      headline,
      sub,
      blocks: [
        ...unread(typed.unknown),
        ...(mine && dates.length > 2 ? [{ type: 'viz' as const, viz: 'multiline', height: 190, data: { t: dates, yLabel: '% of the limit', xLabel: 'Session', series: [{ name: `${mine.sym}, limit used`, v: mine.used.map((v) => (v == null ? null : r2(v))), color: 'blue' }, { name: 'Ban starts', v: dates.map(() => ENTERS), color: 'red' }, { name: 'Ban ends', v: dates.map(() => LEAVES), color: 'green' }] }, caption: `How much of its limit ${mine.sym}'s open futures and options used at each close since ${start}.` }] : []),
        ...(!mine && dates.length > 2 && shown.length ? [{ type: 'viz' as const, viz: 'flagmatrix', height: 80 + shown.length * 26, data: { dates: true, cols: dates.slice(from), rowLabel: 'Stock', colLabel: 'Close of', legend: [['In the ban next session', 'red'], [`Above ${LEAVES}%`, 'saffron']], rows: shown.map((x) => ({ label: x.sym, cells: dates.slice(from).map((_, i) => { const v = x.used[from + i]; const banned = x.days[from + i]; return v == null || (v <= LEAVES && !banned) ? null : { t: v.toFixed(0), tone: banned ? 'red' : 'saffron', tip: `${level(v)} of the limit used${banned ? ', in the ban' : ''}` }; }) })) }, caption: 'Percent of the limit in use at each close. Red: banned for the next session.' }] : []),
        ...(runs.length && !mine ? [{ type: 'table' as const, title: 'In the ban now', headers: ['Stock', 'In a row', 'Limit used', 'Day'], rows: runs.map((x) => { const chg = quoteOf(x.sym, ctx)?.chg; return { cells: [x.sym, long(x), level(x.used[x.used.length - 1]), pct(chg, 2)], tones: ['', 'warn', '', toneOf(chg)], action: `/banstreak ${x.sym}` }; }) }] : []),
        usedChart(limits.list, limits.on),
        note(BAN_RULE),
      ],
    },
    summary: `${headline}. ${sub}.`,
    _dataDate: ctx.feeds.deliveryDate,
    sources: [`NSE F&O limits (${niceDate(limits.on)})`, `NSE F&O ban list (${day})`],
    pills: [mine ? `/foban ${mine.sym}` : '/foban', '/partoi', '/oispurts'],
    nothingToday: dates.length < 3,
    ...(typed.symbols[0] ? { symbols: [typed.symbols[0]] } : {}),
  };
}
