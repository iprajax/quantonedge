/** The stocks a visitor follows, and how healthy a price looks. */
import { stocksIn } from '../../core/stockLookup';
import type { CardPayload, TableRow } from '../../types';
import { inr, level, pct, r2, toneOf } from '../format';
import { indexFor, niceDate, olderPrice, quoteOf, shortHistory, type Subject } from '../kit';
import { priceOnlyCard } from '../plainCards';
import { annualizedVol, dailyReturns, smaSeries, spanStart } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { noStock, strayNote, subject } from './toolsInputs';

// ─── Stocks you follow ──────────────────────────────────────────────────────

const WATCH_MAX = 20;

/** Codes typed, else the saved list. Names and words that match nothing are given back. */
function followed(arg: string, ctx: RunContext): { codes: string[]; typed: boolean; unknown: string[] } {
  if (!arg.trim()) return { codes: ctx.watchlist.map((w) => w.toUpperCase()), typed: false, unknown: [] };
  const found = stocksIn(arg, ctx);
  const index = found.subjects.length ? null : indexFor(arg, ctx);
  return { codes: index ? [index] : found.subjects, typed: true, unknown: index ? [] : found.unknown };
}

const emptyList = (what: string, example: string): CardPayload => ({
  card: {
    kicker: what,
    accent: 'blue',
    headline: 'Your watchlist is empty',
    sub: `Type the stocks to see, for example ${example}, or save some with the star beside a stock's name`,
    blocks: [{ type: 'note', text: 'The watchlist is kept in this browser only. Once it has stocks, this command needs nothing typed after it.' }],
  },
  summary: `Your watchlist is empty. Type stocks after the command, for example ${example}.`,
  sources: ['Your watchlist, kept in this browser'],
  pills: [example, '/movers', '/active'],
  nothingToday: true,
});

async function watchCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const { codes, typed, unknown } = followed(arg, ctx);
  if (!codes.length) return typed ? noStock(unknown[0] || arg, '/watch SBIN TCS', ctx) : emptyList('Your watchlist', '/watch SBIN TCS ITC');
  const shown = codes.slice(0, WATCH_MAX);
  const rows = await Promise.all(
    shown.map(async (code) => {
      const s = await subject(code, ctx);
      const q = s?.isIndex ? null : quoteOf(code, ctx);
      // The directory is ahead of a stock's history file for a few hours on some days.
      const newer = q && (!s || (q.traded && q.date > s.snap.date));
      return {
        code,
        s,
        last: newer ? q.close : (s?.snap.last ?? null),
        day: newer ? (q.traded ? q.chg : null) : (s?.snap.r1d ?? null),
        date: newer ? q.date : (s?.snap.date ?? ''),
        idle: Boolean(newer && !q.traded),
        price: (v: number | null) => (s ? s.price(v) : inr(v)),
      };
    }),
  );
  const known = rows.filter((r) => r.last != null);
  if (!known.length) return { error: `There is no price for ${shown.join(', ')} in this data.`, fix: 'Check the codes, or type company names.' };
  const day = known.map((r) => r.date).sort().slice(-1)[0];
  const moved = known.filter((r) => r.day != null && r.date === day);
  const rose = moved.filter((r) => r.day! > 0).length;
  const fell = moved.filter((r) => r.day! < 0).length;
  const order = [...known].sort((a, b) => (b.day ?? -99) - (a.day ?? -99));
  const [top, bottom] = [order[0], [...order].reverse().find((r) => r.day != null)];
  const points = known.filter((r) => r.s?.snap.r1y != null && r.s.snap.distHi52 != null);
  const cols = known.length <= 8 ? 2 : 3;
  const headline = known.length === 1 ? `${known[0].code} ${known[0].price(known[0].last)} (${pct(known[0].day, 2)})` : `${rose} of ${moved.length} rose on ${niceDate(day)}, ${fell} fell`;
  const ends = moved.length > 1 && top.day != null && bottom?.day != null ? `Best ${top.code} ${pct(top.day, 2)}, weakest ${bottom.code} ${pct(bottom.day, 2)}` : `Close on ${niceDate(day)}`;
  const gone = shown.filter((c) => !known.some((r) => r.code === c));
  const older = known.filter((r) => r.date !== day);
  const idle = known.filter((r) => r.idle);
  return {
    card: {
      kicker: typed ? 'The stocks you typed' : `Your watchlist · ${ctx.watchlist.length} saved`,
      accent: rose >= fell ? 'green' : 'red',
      headline,
      sub: `${ends}. Closing prices, not live`,
      tone: rose === fell ? 'blue' : rose > fell ? 'up' : 'down',
      blocks: [
        {
          type: 'viz',
          viz: 'tickerwall',
          height: 20 + 78 * Math.ceil(known.length / Math.min(cols, known.length)),
          data: {
            cols,
            legend: ['closes of the past month', 'a month ago'],
            items: order.map((r) => {
              const spark = r.s?.series.close.slice(-22) ?? [];
              return { label: r.code, change: r.day, value: r.price(r.last), ...(spark.length > 5 ? { spark, base: spark[0] } : {}), note: r.s ? `1 month ${pct(r.s.snap.r1m)} · 1 year ${pct(r.s.snap.r1y)}` : 'Latest price only, no history' };
            }),
          },
          caption: `Change on the day, and each one's closes over the past month.`,
        },
        ...(points.length >= 3
          ? [
              {
                type: 'viz' as const,
                viz: 'quadrant',
                height: 235,
                data: {
                  xLabel: 'Below its one-year high (%)',
                  yLabel: 'Change in a year (%)',
                  xUnit: '%',
                  yUnit: '%',
                  yMid: 0,
                  quads: ['UP, OFF THE HIGH', 'UP, NEAR THE HIGH', 'DOWN, OFF THE HIGH', 'DOWN, NEAR THE HIGH'],
                  points: points.map((r) => ({ label: r.code, x: r2(r.s!.snap.distHi52!), y: r2(r.s!.snap.r1y!), size: 60, color: r.s!.snap.r1y! >= 0 ? 'green' : 'red', note: r.price(r.last) })),
                },
                caption: 'Further right is nearer to the highest close of the past year.',
              },
            ]
          : []),
        {
          type: 'table',
          title: `Close on ${niceDate(day)}`,
          headers: ['Stock', 'Close', 'Day', '1 month', '1 year', 'From high'],
          rows: order.map((r) => ({
            cells: [r.code, r.price(r.last), pct(r.day, 2), pct(r.s?.snap.r1m), pct(r.s?.snap.r1y), pct(r.s?.snap.distHi52)],
            tones: ['', '', toneOf(r.day), toneOf(r.s?.snap.r1m), toneOf(r.s?.snap.r1y), ''],
            action: `/health ${r.code}`,
          })),
        },
        ...(codes.length > WATCH_MAX ? [{ type: 'note' as const, text: `The first ${WATCH_MAX} of ${codes.length} are shown.` }] : []),
        ...(older.length ? [{ type: 'note' as const, text: `${older.map((r) => `${r.code}: last price is of ${niceDate(r.date)}`).join('. ')}.` }] : []),
        ...(idle.length ? [{ type: 'note' as const, text: `${idle.map((r) => r.code).join(', ')} did not trade on ${niceDate(idle[0].date)}, so the price shown is from an earlier day.` }] : []),
        ...(gone.length ? [{ type: 'note' as const, text: `No price in this data for ${gone.join(', ')}.` }] : []),
        ...strayNote(unknown),
      ],
    },
    summary: `${typed ? known.map((r) => r.code).join(', ') : 'Your watchlist'} on ${niceDate(day)}: ${order.slice(0, 8).map((r) => `${r.code} ${r.price(r.last)}${r.day == null ? '' : ` (${pct(r.day, 2)})`}`).join(', ')}.`,
    sources: [`NSE and BSE closing prices, ${niceDate(day)}`, ...(typed ? [] : ['Your watchlist, kept in this browser'])],
    symbols: known.filter((r) => !r.s?.isIndex).map((r) => r.code),
    _dataDate: day,
    pills: [`/health ${order[0].code}`, '/redflags', typed ? '/watch' : '/movers', '/alert'],
  };
}

interface Health {
  s: Subject;
  vol60: number | null;
  /** What looks weak by the fixed rules below, in words. */
  flags: string[];
}

function healthOf(s: Subject): Health {
  const { snap } = s;
  const { close } = s.series;
  const flags = [
    snap.sma200 != null && snap.last < snap.sma200 ? `below its 200-day average by ${((1 - snap.last / snap.sma200) * 100).toFixed(1)}%` : '',
    snap.sma50 != null && snap.sma200 != null && snap.sma50 < snap.sma200 ? 'its 50-day average is under the 200-day one' : '',
    snap.distHi52 != null && snap.distHi52 < -25 ? `more than 25% below its one-year high` : '',
  ].filter(Boolean);
  return { s, vol60: close.length > 60 ? annualizedVol(dailyReturns(close.slice(-61))) : null, flags };
}

async function healthCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const { codes, typed, unknown } = followed(arg, ctx);
  if (!codes.length) return typed ? noStock(unknown[0] || arg, '/health SBIN', ctx) : emptyList("A stock's health", '/health SBIN');
  const loaded = await Promise.all(codes.slice(0, WATCH_MAX).map(async (code) => ({ code, s: await subject(code, ctx) })));
  const known = loaded.flatMap(({ s }) => (s ? [healthOf(s)] : []));
  if (!known.length) return priceOnlyCard(codes[0], ctx);
  const without = loaded.filter((l) => !l.s).map((l) => l.code);
  const gap = without.length ? [{ type: 'note' as const, text: `No price history here for ${without.join(', ')}.` }] : [];
  const rule = 'Three things are counted as weak: a close under the 200-day average, a 50-day average under the 200-day one, and a close more than 25% below the one-year high. They describe past prices only, not the business, its profits or what comes next.';

  if (known.length > 1 || !typed) {
    const weak = known.filter((h) => h.flags.length);
    const day = known.map((h) => h.s.snap.date).sort().slice(-1)[0];
    return {
      card: {
        kicker: typed ? 'Price health of the stocks you typed' : 'Price health of your watchlist',
        accent: weak.length * 2 > known.length ? 'red' : 'blue',
        headline: weak.length ? `${weak.length} of ${known.length} ${weak.length === 1 ? 'shows' : 'show'} a weak sign` : `None of ${known.length} shows a weak sign`,
        sub: `At the close on ${niceDate(day)}. Tap a stock for its chart`,
        blocks: [
          {
            type: 'table',
            title: 'Against its averages and its high',
            headers: ['Stock', 'Close', '200-day avg', 'From high', 'Swings', 'Weak signs'],
            rows: [...known].sort((a, b) => b.flags.length - a.flags.length).map(({ s, vol60, flags }) => ({
              cells: [s.code, s.price(s.snap.last), pct(s.snap.sma200 && (s.snap.last / s.snap.sma200 - 1) * 100), pct(s.snap.distHi52), level(vol60), flags.length ? `${flags.length} of 3` : 'None'],
              tones: ['', '', toneOf(s.snap.sma200 && s.snap.last - s.snap.sma200), '', '', flags.length ? 'warn' : 'up'],
              action: `/health ${s.code}`,
            })),
          },
          { type: 'note', text: `${rule} Swings are how much the price moved around over 60 days, as a yearly figure.` },
          ...gap,
          ...strayNote(unknown),
        ],
      },
      summary: `${weak.length} of ${known.length} show a weak sign at the close on ${niceDate(day)}${weak.length ? `: ${weak.map((h) => h.s.code).join(', ')}` : ''}.`,
      sources: [`NSE closing prices to ${niceDate(day)}`],
      symbols: known.filter((h) => !h.s.isIndex).map((h) => h.s.code),
      _dataDate: day,
      pills: [`/health ${known[0].s.code}`, '/watch', '/redflags', '/movers'],
    };
  }

  const { s, vol60, flags } = known[0];
  const { snap } = s;
  const { dates, close } = s.series;
  const from = spanStart(dates, '1Y') ?? 0;
  const avg = (n: number) => smaSeries(close, n).slice(from).map((v) => (v == null ? null : r2(v)));
  const lines = [
    { name: '50-day average', color: 'saffron', v: avg(50) },
    { name: '200-day average', color: 'violet', v: avg(200) },
  ].filter((l) => l.v.some((v) => v != null));
  const day = niceDate(snap.date);
  const young = shortHistory(snap);
  const against = (v: number | null) => (v ? (snap.last / v - 1) * 100 : null);
  const headline = flags.length ? `${s.code}: ${flags.length} of 3 weak signs` : snap.sma200 == null ? `${s.code}: too new for a full check` : `${s.code}: no weak sign in its price`;
  const sub = flags.length ? `${flags[0][0].toUpperCase()}${flags.join(', and ').slice(1)}` : snap.sma200 == null ? `${young[0].toUpperCase()}${young.slice(1)}, and the averages need 200` : `${pct(against(snap.sma200))} from its 200-day average, ${pct(snap.distHi52)} from its one-year high`;
  const rows: TableRow[] = [
    ['Against its 50-day average', s.price(snap.sma50), against(snap.sma50)],
    ['Against its 200-day average', s.price(snap.sma200), against(snap.sma200)],
    ['From its one-year high', s.price(snap.hi52), snap.distHi52],
    ['From its one-year low', s.price(snap.lo52), snap.distLo52],
  ].map(([label, at, diff]) => ({ cells: [label as string, at as string, pct(diff as number | null)], tones: ['', '', toneOf(diff as number | null)] }));
  return {
    card: {
      kicker: `Price health · ${s.name}`,
      accent: flags.length > 1 ? 'red' : flags.length ? 'saffron' : 'green',
      headline,
      sub: `${sub}. Close on ${day}: ${s.price(snap.last)}`,
      tone: flags.length > 1 ? 'down' : flags.length ? 'warn' : 'up',
      blocks: [
        {
          type: 'kpis',
          items: [
            { label: '1 week', value: pct(snap.r1w) },
            { label: '1 month', value: pct(snap.r1m) },
            { label: '3 months', value: pct(snap.r3m) },
            { label: snap.r1y == null ? `Since ${niceDate(snap.since)}` : '1 year', value: pct(snap.r1y ?? snap.sinceReturn) },
            { label: 'Swings, 60 days', value: level(vol60), sub: `a year · ${level(snap.volAnn)} over ${snap.r1y == null ? 'all its history' : '1 year'}` },
          ],
        },
        {
          type: 'viz',
          viz: 'overlay',
          height: 235,
          data: {
            t: dates.slice(from),
            price: close.slice(from),
            name: s.code,
            unit: s.isIndex ? '' : '₹',
            yLabel: s.isIndex ? 'Index level' : 'Price (₹)',
            lines,
            levels: [{ label: snap.r1y == null ? 'Highest close' : 'One-year high', short: 'High', value: r2(snap.hi), color: 'green', fit: true }],
          },
          caption: `Daily closes to ${day}, with the average of the last 50 and 200 sessions.`,
        },
        { type: 'table', title: 'Where the price stands', headers: ['Measured', 'That level', 'Difference'], rows },
        { type: 'note', text: `${snap.stale ? `${olderPrice(snap, ctx).note} ` : ''}${young ? `Its ${young}, so some figures are missing. ` : ''}${rule}` },
        ...gap,
        ...strayNote(unknown),
      ],
    },
    summary: `${headline} (${sub}) at the ${day} close of ${s.price(snap.last)}. 1 month ${pct(snap.r1m)}, 1 year ${pct(snap.r1y)}, yearly swings ${level(vol60)}.`,
    sources: [`NSE closing prices to ${day}`],
    ...(s.isIndex ? { _index: s.code } : { symbols: [s.code] }),
    _dataDate: snap.date,
    pills: [`/breakeven ${s.code}`, `/ta ${s.code}`, `/drawdown ${s.code}`, `/anomalies ${s.code}`],
  };
}

// ────────────────────────────────────────────────────────────────────────────

export const FOLLOWED: Record<string, (arg: string, ctx: RunContext) => CardPayload | Promise<CardPayload>> = {
  watch: watchCard,
  health: healthCard,
};
