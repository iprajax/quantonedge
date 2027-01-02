/** Stocks against their own past or against each other: sectors inside out, volatility for the stock itself, 52-week range, volume, correlation. */
import { candlesOf, indexCandles } from '../../core/dataFiles';
import { indexHistory } from '../../core/indexHistory';
import { stocksIn } from '../../core/stockLookup';
import type { CardBlock, CardPayload } from '../../types';
import { inr, level, num, pct, r2, r4, toneOf } from '../format';
import { coreSnaps, correlationOf, count, crore, indexSnap, industries, loadHistory, membersOf, niceDate, quoteOf, seriesOf, shortHistory, snapOf, snapsIn, withFigures, type Series, type Snap } from '../kit';
import { mean, spanStart } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { closeDay, firstOf, groupNoun, middle, noListCard, plainName, readScope, stockTable, unknownNote, type Scope } from './marketShared';
import { loadMembers, shortName } from './sectorKit';
import { barExtremes } from './stockShared';

const are = (n: number) => `${n} ${n === 1 ? 'is' : 'are'}`;
const dayMonth = (iso: string) => niceDate(iso).replace(/ \d{4}$/, '');

// ─── /breadthmap ────────────────────────────────────────────────────────────

/** Counts any list of stocks: how many rose and fell on the latest day, and the share above their averages. */
function tallier(ctx: RunContext) {
  return (name: string, syms: Iterable<string>) => {
    const list = snapsIn(syms, ctx).filter((s) => s.r1d != null);
    const over = (k: 'sma50' | 'sma200') => {
      const has = list.filter((s) => s[k] != null);
      return has.length ? (has.filter((s) => s.last > s[k]!).length / has.length) * 100 : 0;
    };
    return { name, label: shortName(name), n: list.length, rose: list.filter((s) => s.r1d! > 0).length, fell: list.filter((s) => s.r1d! < 0).length, over50: over('sma50'), over200: over('sma200'), list };
  };
}

export async function breadthmapCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'nolist') return noListCard('breadthmap', scope.name, ctx);
  const day = closeDay(ctx);
  const tally = tallier(ctx);
  if (scope.kind === 'group') return breadthInside(scope, 'averages', ctx);
  const lists = Object.entries(ctx.panel.sectorMembers).filter(([name, syms]) => name.startsWith('Nifty') && (scope.kind !== 'stock' || syms.includes(scope.name)));
  await loadMembers([...new Set(lists.flatMap(([, syms]) => syms))], ctx);
  const sectors = lists
    .map(([name, syms]) => tally(name, syms))
    .filter((s) => s.n >= 5)
    .sort((a, b) => b.over50 - a.over50);
  if (!sectors.length) {
    const industry = industries(ctx).find(([, syms]) => syms.includes(scope.name))?.[0];
    return {
      card: {
        kicker: `Breadth by sector · ${day}`,
        accent: 'blue',
        headline: `${scope.name} is in none of the NSE sector indices`,
        sub: industry ? `NSE files it under ${industry}` : 'It is not among the leading stocks NSE sorts by industry either',
        blocks: [{ type: 'rows', rows: [...(industry ? [{ title: `Inside ${industry}`, action: `/breadthmap ${industry}` }] : []), { title: 'All sectors', action: '/breadthmap' }] }],
      },
      summary: `${scope.name} is in none of the NSE sector indices.${industry ? ` NSE files it under ${industry}.` : ''}`,
      sources: ['NSE index lists'],
      pills: ['/breadthmap', `/ta ${scope.name}`],
      symbols: [scope.name],
    };
  }
  const strong = sectors.filter((s) => s.over50 > 50);
  const shareOf = (s: (typeof sectors)[number]) => `${s.label} ${level(s.over50, 0)}`;
  const first = sectors[0];
  const last = sectors[sectors.length - 1];
  const own = scope.kind === 'stock' ? scope.name : '';
  const headline = own
    ? `${own} is in ${sectors.length} NSE sector ${sectors.length === 1 ? 'index' : 'indices'}; ${sectors.length === 1 ? (strong.length ? 'most' : 'half or fewer') + ' of its stocks are' : `${strong.length} ${strong.length === 1 ? 'has' : 'have'} most stocks`} above the 50-day average`
    : `${strong.length} of ${sectors.length} sectors have most of their stocks above the 50-day average`;
  return {
    card: {
      kicker: `Breadth by sector · ${day}`,
      accent: strong.length * 2 >= sectors.length ? 'green' : 'red',
      headline,
      sub: sectors.length === 1 ? `Close of ${day}. ${first.label}: ${level(first.over50, 0)} above the 50-day, ${level(first.over200, 0)} above the 200-day` : `Close of ${day}. Strongest: ${first.label}, ${level(first.over50, 0)}. Weakest: ${last.label}, ${level(last.over50, 0)}`,
      blocks: [
        ...unknownNote(scope, 'every sector is shown', ctx),
        {
          type: 'viz',
          viz: 'thermo',
          height: 90 + Math.ceil(sectors.length / 6) * 85,
          data: {
            max: 100,
            unit: '%',
            mid: 50,
            valueLabel: 'Above 50-day',
            markLabel: 'Above 200-day',
            cols: 6,
            items: sectors.map((s) => ({ label: s.label.replace('Consumer Durables', 'Durables').replace('Financial Services', 'Financial').replace('Infrastructure', 'Infra').replace('Private Bank', 'Pvt Bank').replace('Commodities', 'Commod.'), name: s.name, value: Math.round(s.over50), mark: Math.round(s.over200), tone: s.over50 >= 50 ? 'up' : 'down', note: `${s.rose} rose, ${s.fell} fell on the day` })),
          },
          caption: "Share of each sector's stocks above their 50-day average; the tick is the share above the 200-day.",
        },
        {
          type: 'viz',
          viz: 'divbars',
          height: 40 + sectors.length * 19,
          data: { unit: '', digits: 0, xLabel: 'Stocks that rose minus stocks that fell', yLabel: 'NSE sector', legend: ['More rose', 'More fell', 'Even'], items: [...sectors].sort((a, b) => b.rose - b.fell - (a.rose - a.fell)).map((s) => ({ label: s.label, value: s.rose - s.fell, note: `${s.rose} rose, ${s.fell} fell` })) },
          caption: `On ${day}, stock by stock. An index can rise while most of its stocks fall.`,
        },
        {
          type: 'table',
          title: 'Tap a sector to see its stocks',
          headers: ['Sector', 'Rose', 'Above 50-day', 'Above 200-day'],
          rows: sectors.map((s) => ({ cells: [s.label, `${s.rose} of ${s.n}`, level(s.over50, 0), level(s.over200, 0)], tones: ['', s.rose > s.fell ? 'up' : s.fell > s.rose ? 'down' : '', s.over50 > 50 ? 'up' : 'down', s.over200 > 50 ? 'up' : 'down'], action: `/breadthmap ${s.name}` })),
        },
        { type: 'note', text: 'Members are from NSE\'s own lists. A stock can be in several sectors, for example a state bank in Bank, PSU Bank and Financial Services.' },
      ],
    },
    summary: `${headline} at the close of ${day}. ${sectors.length > 6 ? `Highest: ${sectors.slice(0, 3).map(shareOf).join(', ')}; lowest: ${sectors.slice(-3).map(shareOf).join(', ')}.` : `${sectors.map(shareOf).join(', ')}.`}`,
    sources: ['NSE History', 'NSE index lists'],
    pills: ['/sectorboard', '/above200', '/breadth', '/niftyrot'],
  };
}

/** One sector, index or typed list from the inside. `first` is what the headline is about: the day's moves, or the averages. */
export function breadthInside(scope: Scope, first: 'moves' | 'averages', ctx: RunContext): CardPayload {
  const { name } = scope;
  const s = tallier(ctx)(name, scope.members!);
  const day = closeDay(ctx);
  const gap = (x: Snap, k: 'sma50' | 'sma200') => (x[k] == null ? null : (x.last / x[k]! - 1) * 100);
  const list = [...s.list].sort((a, b) => (gap(b, 'sma50') ?? -999) - (gap(a, 'sma50') ?? -999));
  const shown = list.length > 20 ? [...list.slice(0, 10), ...list.slice(-10)] : list;
  const noun = groupNoun(name);
  const averages = `${level(s.over50, 0)} of ${noun} are above their 50-day average, ${level(s.over200, 0)} above their 200-day`;
  const headline = first === 'averages' ? averages : `${s.rose} of ${s.n} ${noun} rose, ${s.fell} fell`;
  return {
    card: {
      kicker: `Breadth inside ${name.startsWith('stocks') ? 'a group' : name} · ${day}`,
      accent: (first === 'averages' ? s.over50 >= 50 : s.rose >= s.fell) ? 'green' : 'red',
      headline,
      sub: first === 'averages' ? `${s.rose} rose and ${s.fell} fell on ${day}, of ${s.n} with price history here` : `Close of ${day}. ${averages}`,
      blocks: [
        ...unknownNote(scope, 'it was left out', ctx),
        { type: 'breadth', title: `On ${day}`, up: s.rose, down: s.fell, flat: s.n - s.rose - s.fell },
        stockTable(list.length > 20 ? `The 10 furthest above their 50-day average and the 10 furthest below, of ${list.length}` : 'Each stock against its averages', ['Stock', 'On the day', 'From 50-day', 'From 200-day'], shown.map((x) => ({ cells: [x.sym, pct(x.r1d, 2), pct(gap(x, 'sma50')), pct(gap(x, 'sma200'))], tones: ['', toneOf(x.r1d), toneOf(gap(x, 'sma50')), toneOf(gap(x, 'sma200'))] })), ctx),
      ],
    },
    summary: first === 'averages' ? `${headline} at the close of ${day}; ${s.rose} rose and ${s.fell} fell of ${s.n}.` : `${headline} on ${day}. ${averages}.`,
    sources: ['NSE History', 'NSE index lists'],
    pills: [first === 'averages' ? '/breadthmap' : '/breadth', ...(membersOf(name, ctx) ? [`/heatmap ${name}`] : []), '/above200'],
  };
}

// ─── /volrank ───────────────────────────────────────────────────────────────

const WINDOW = 20;
const YEAR = Math.sqrt(252) * 100;

/** 20-session volatility on each day, in % a year. Moves beyond 35% in a day are left out: they are usually a split or a demerger. */
export function volatilitySeries(close: readonly (number | null)[]): (number | null)[] {
  const moves = close.map((c, i) => {
    const r = i && c && close[i - 1] ? c / close[i - 1]! - 1 : null;
    return r == null || Math.abs(r) > 0.35 ? null : r;
  });
  let n = 0;
  let sum = 0;
  let squares = 0;
  return moves.map((r, i) => {
    const out = moves[i - WINDOW];
    if (r != null) {
      n++;
      sum += r;
      squares += r * r;
    }
    if (out != null) {
      n--;
      sum -= out;
      squares -= out * out;
    }
    return n < 16 ? null : Math.sqrt(Math.max(0, squares - (sum * sum) / n) / (n - 1)) * YEAR;
  });
}

interface Stormy {
  sym: string;
  now: number;
  usual: number;
  /** Share of this stock's own days that were calmer, 0 to 100. */
  rank: number;
  days: number;
  turnover: number;
  line: (number | null)[];
  hi: number;
  lo: number;
}

function stormOf(sym: string, ctx: RunContext): Stormy | null {
  const held = ctx.panel.stocks[sym];
  if (!held) return null;
  const line = volatilitySeries(held.close);
  const now = line[line.length - 1];
  const past = line.flatMap((v) => v ?? []).sort((a, b) => a - b);
  if (now == null || past.length < 120 || !(held.vol[held.vol.length - 1] > 0)) return null;
  return {
    sym,
    now,
    usual: middle(past)!,
    rank: (past.filter((v) => v < now).length / past.length) * 100,
    days: past.length,
    turnover: middle(held.valCr.slice(-60))!,
    line,
    hi: past[Math.floor(past.length * 0.75)],
    lo: past[Math.floor(past.length * 0.25)],
  };
}

export async function volrankCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'nolist') return noListCard('volrank', scope.name, ctx);
  const day = closeDay(ctx);
  if (scope.kind === 'stock') return stormOfOne(scope.name, ctx);
  const list = snapsIn(scope.members, ctx)
    .flatMap((s) => stormOf(s.sym, ctx) ?? [])
    .filter((s) => scope.members || s.turnover >= 5)
    .sort((a, b) => b.rank - a.rank || b.now / b.usual - a.now / a.usual);
  const noun = scope.members ? groupNoun(scope.name) : 'leading stocks';
  if (!list.length) {
    return {
      card: { kicker: `Volatility against each stock's own past · ${day}`, accent: 'blue', headline: `None of the ${noun} has enough price history here`, sub: 'It takes at least 140 sessions of closes', blocks: [{ type: 'rows', rows: [{ title: 'All leading stocks', action: '/volrank' }] }] },
      summary: `None of the ${noun} has the 140 sessions of closes this needs.`,
      sources: ['NSE History'],
      pills: ['/volrank'],
      nothingToday: true,
    };
  }
  const wild = list.filter((s) => s.rank >= 75);
  const calm = list.filter((s) => s.rank < 25);
  const { dates } = ctx.panel;
  const start = Math.max(0, dates.length - 504);
  const shareAt = (t: number, test: (s: Stormy, v: number) => boolean) => {
    const known = list.filter((s) => s.line[t] != null);
    return known.length ? r2((known.filter((s) => test(s, s.line[t]!)).length / known.length) * 100) : 0;
  };
  const t = dates.slice(start);
  const top = list.slice(0, 8);
  const bottom = list.slice(-4).reverse();
  const busiest = [...list].sort((a, b) => b.turnover - a.turnover).slice(0, 40);
  const headline = `${wild.length ? `${wild.length} of` : 'None of the'} ${list.length} ${noun} ${wild.length === 1 ? 'is' : 'are'} swinging more than usual`;
  const row = (s: Stormy) => ({ cells: [s.sym, level(s.now), level(s.usual), `${Math.round(s.rank)} of 100`], tones: ['', '', '', s.rank >= 75 ? 'warn' : s.rank < 25 ? 'blue' : ''] });
  return {
    card: {
      kicker: `Volatility against each stock's own past · ${day}`,
      accent: wild.length > calm.length ? 'saffron' : 'blue',
      headline,
      sub: `Their last ${WINDOW} sessions are in the wildest quarter of their own record up to ${day}; ${are(calm.length)} in the calmest quarter${scope.members ? '' : '. Stocks with at least ₹5 Cr traded on a middling day'}`,
      blocks: [
        ...unknownNote(scope, 'all leading stocks were ranked', ctx),
        stockTable('Most out of line with their own past: wildest, then calmest', ['Stock', 'Now', 'Usual', 'Rank'], list.length > 12 ? [...top, ...bottom].map(row) : list.map(row), ctx, '/volrank'),
        {
          type: 'viz',
          viz: 'scatter',
          height: 250,
          data: {
            xLabel: 'Swings now, a year',
            yLabel: 'Rank in its own past',
            xUnit: '%',
            yUnit: '',
            legend: [['Wildest', 'saffron'], ['Calmest', 'blue'], ['In between', 'muted']],
            refs: [{ axis: 'y', value: 75, label: 'Wildest quarter' }, { axis: 'y', value: 25, label: 'Calmest quarter' }],
            points: busiest.map((s) => ({ label: s.sym, x: r2(s.now), y: Math.round(s.rank), size: s.turnover, color: s.rank >= 75 ? 'saffron' : s.rank < 25 ? 'blue' : 'muted', note: `Usual ${level(s.usual)}` })),
          },
          caption: `The ${busiest.length} most traded of them. Right: bigger swings. Up: bigger than this stock's own normal. Bigger dot: more money traded.`,
        },
        {
          type: 'viz',
          viz: 'multiline',
          height: 190,
          data: { t, base: 25, yLabel: '% of stocks', xLabel: 'Session', series: [{ name: 'In wildest quarter', color: 'saffron', v: t.map((_, i) => shareAt(start + i, (s, v) => v >= s.hi)) }, { name: 'In calmest quarter', color: 'blue', v: t.map((_, i) => shareAt(start + i, (s, v) => v <= s.lo)) }] },
          caption: 'Share of these stocks in the wildest and the calmest quarter of their own record, day by day. A quarter each would be normal.',
        },
        { type: 'note', text: `Volatility is the size of daily moves, up or down, as a yearly figure. Each stock is compared only with itself since ${niceDate(dates[0])}, so a naturally wild stock can still rank low.` },
      ],
    },
    summary: `${headline} at the close of ${day}; ${are(calm.length)} in the calmest quarter. Most out of line: ${top.slice(0, 4).map((s) => `${s.sym} (${level(s.now)} a year against a usual ${level(s.usual)}, rank ${Math.round(s.rank)})`).join(', ')}. Calmest for itself: ${bottom[0]?.sym} (rank ${Math.round(bottom[0]?.rank ?? 0)}).`,
    sources: ['NSE History'],
    pills: ['/highbeta', '/lowvol', '/dispersion', `/volrank ${list[0].sym}`],
  };
}

async function stormOfOne(sym: string, ctx: RunContext): Promise<CardPayload> {
  await loadHistory(sym, ctx);
  const s = stormOf(sym, ctx);
  const day = closeDay(ctx);
  if (!s) return tooLittle(sym, 'Volatility against its own past', 'This needs at least 140 sessions of closes up to the latest one', ctx, '/volrank');
  const from = s.line.findIndex((v) => v != null);
  const word = s.rank >= 75 ? 'more than usual for it' : s.rank < 25 ? 'less than usual for it' : 'about as much as usual for it';
  const headline = `${sym} is swinging ${word}: ${level(s.now)} a year`;
  return {
    card: {
      kicker: `${sym} · volatility against its own past · ${day}`,
      accent: s.rank >= 75 ? 'saffron' : 'blue',
      headline,
      sub: `${Math.round(s.rank)}% of its ${count(s.days)} days since ${niceDate(ctx.panel.dates[from])} were calmer. Its usual is ${level(s.usual)}`,
      blocks: [
        {
          type: 'viz',
          viz: 'oscillator',
          height: 210,
          data: { t: ctx.panel.dates.slice(from), line: s.line.slice(from).map((v) => (v == null ? null : r2(v))), name: '20-session volatility', color: 'blue', min: 0, max: Math.ceil(Math.max(...s.line.flatMap((v) => v ?? [])) / 10) * 10, digits: 0, suffix: '%', yLabel: 'Swings a year', xLabel: 'Session', thresholds: [{ value: r2(s.hi), label: 'Wild for it' }, { value: r2(s.lo), label: 'Calm for it' }] },
          caption: 'A quarter of its days lie above the upper line and a quarter below the lower one.',
        },
        { type: 'note', text: 'Volatility is the size of daily moves over the last 20 sessions, up or down, as a yearly figure.' },
      ],
    },
    summary: `${headline} at the close of ${day}, against a usual ${level(s.usual)}; ${Math.round(s.rank)}% of its own days since ${niceDate(ctx.panel.dates[from])} were calmer.`,
    sources: ['NSE History'],
    pills: ['/volrank', `/ta ${sym}`, `/var ${sym}`],
    symbols: [sym],
  };
}

/** A stock without the history a card needs, with the one price that is held. */
function tooLittle(sym: string, what: string, why: string, ctx: RunContext, back: string): CardPayload {
  const q = quoteOf(sym, ctx);
  const snap = snapOf(sym, ctx);
  const held = snap ? `its ${shortHistory(snap) || `last trade was on ${niceDate(snap.date)}`}` : 'only its latest price is held';
  return {
    card: {
      kicker: `${sym} · ${what}`,
      accent: 'blue',
      headline: `Not enough price history for ${sym}`,
      sub: `${why}; ${held}`,
      blocks: q ? [{ type: 'kpis', items: [{ label: `Close, ${niceDate(q.date)}`, value: inr(q.close), change: q.traded ? q.chg : null }, { label: 'Traded', value: crore(q.turnoverCr), sub: q.exchange }] }] : [],
    },
    summary: `Not enough price history for ${sym}: ${held}.${q ? ` It closed at ${inr(q.close)} on ${niceDate(q.date)} (${pct(q.chg, 2)}).` : ''}`,
    sources: [q?.exchange === 'BSE' ? 'BSE Archives' : 'NSE Archives'],
    pills: [`/quote ${sym}`, back],
    symbols: [sym],
  };
}

// ─── /wk52 ──────────────────────────────────────────────────────────────────

export async function wk52Card(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'stock') {
    await loadHistory(scope.name, ctx);
    const snap = snapOf(scope.name, ctx);
    const series = seriesOf(ctx.panel, scope.name);
    if (!snap || !series) return tooLittle(scope.name, '52-week range', 'A 52-week range needs a year of closes', ctx, '/wk52');
    return rangeCard(snap, series, plainName(snap.name), (v) => inr(v), ctx, unknownNote(scope, 'it was left out', ctx));
  }
  const index = scope.kind === 'nolist' || (scope.kind === 'group' && ctx.panel.indices[scope.name]) ? scope.name : null;
  if (index) {
    const snap = indexSnap(index, ctx);
    const h = indexHistory(ctx.panel, index);
    if (snap) return rangeCard(snap, h, index, (v) => num(v), ctx, []);
  }
  return wk52Market(scope.kind === 'group' ? scope.members : null, scope.kind === 'group' ? groupNoun(scope.name) : 'leading stocks', unknownNote(scope, 'the whole market is shown', ctx), ctx);
}

async function rangeCard(s: Snap, series: { dates: string[]; close: number[] }, name: string, price: (v: number) => string, ctx: RunContext, notes: CardBlock[]): Promise<CardPayload> {
  const from = spanStart(series.dates, '1Y') ?? 0;
  const dayOf = (v: number) => niceDate(series.dates[series.close.lastIndexOf(v)]);
  const whole = s.hi52 != null;
  const isIndex = Boolean(ctx.panel.indices[s.sym]) && !ctx.panel.stocks[s.sym];
  const t = series.dates.slice(from);
  const bars = isIndex ? await indexCandles(s.sym, ctx.panel) : await candlesOf(s.sym, ctx.panel, 300);
  const first = bars?.findIndex((b) => b.date >= t[0]) ?? -1;
  // The highest and lowest price of any time of the day, when the days' highs and lows reach back a year.
  const day = first >= 0 && bars![0].date <= t[0] ? barExtremes(bars!, first) : null;
  const { hi, hiOn, lo, loOn } = day || { hi: s.hi, hiOn: dayOf(s.hi), lo: s.lo, loOn: dayOf(s.lo) };
  const place = hi === lo ? 100 : ((s.last - lo) / (hi - lo)) * 100;
  const span = whole ? 'of the past year' : `since ${niceDate(s.since)}`;
  const record = s.last === s.hi ? 'highest' : s.last === s.lo ? 'lowest' : null;
  const headline = record ? `${s.sym} is at its ${record} close ${span}` : `${s.sym} is ${level((1 - s.last / hi) * 100)} below its ${whole ? '52-week high' : `high ${span}`}`;
  return {
    card: {
      kicker: `${s.sym} · ${whole ? '52-week range' : `range since ${niceDate(s.since)}`}`,
      accent: place >= 70 ? 'green' : place <= 30 ? 'red' : 'blue',
      headline,
      sub: `${name} closed at ${price(s.last)} on ${niceDate(s.date)}${s.r1d == null ? '' : ` (${pct(s.r1d, 2)})`}. High ${price(hi)} on ${hiOn}, low ${price(lo)} on ${loOn}`,
      blocks: [
        ...notes,
        {
          type: 'viz',
          viz: 'gauge',
          height: 120,
          data: { title: whole ? '52-week range' : 'Range held', axis: isIndex ? 'Index level' : 'Price, ₹', unit: isIndex ? '' : '₹', min: r2(lo), max: r2(hi), value: r2(s.last), minLabel: `Low, ${loOn}`, maxLabel: `High, ${hiOn}`, valueLabel: 'Now', marks: [] },
          caption: `The close of ${niceDate(s.date)} is ${level(place, 0)} of the way from the low to the high.`,
        },
        { type: 'kpis', items: [{ label: 'Below the high', value: pct((s.last / hi - 1) * 100), sub: hiOn }, { label: 'Above the low', value: pct((s.last / lo - 1) * 100), sub: loOn }, { label: 'Low to high', value: pct((hi / lo - 1) * 100) }, ...(day ? [{ label: 'Highest close', value: price(s.hi), sub: dayOf(s.hi) }, { label: 'Lowest close', value: price(s.lo), sub: dayOf(s.lo) }] : [])] },
        { type: 'viz', viz: 'multiline', height: 180, data: { t, base: r2(s.last), yLabel: isIndex ? 'Level' : '₹', xLabel: 'Session', series: [{ name: s.sym, color: 'blue', v: series.close.slice(from).map(r2) }] }, caption: `Closes since ${niceDate(t[0])}; the dashed line is the latest close.` },
        { type: 'note', text: `${whole ? '' : `Less than a year of prices is held, so this is the range since ${niceDate(s.since)}. `}${day ? `High and low are ${isIndex ? 'levels reached' : 'prices traded'} at any time of the day` : `Highs and lows are of closing prices, as ${isIndex ? 'NSE gives this index no daily high and low for the whole time' : 'the daily highs and lows did not load'}`}${isIndex ? '' : ', corrected for splits and bonuses'}.` },
      ],
    },
    summary: `${isIndex ? name : `${name} (${s.sym})`} closed at ${price(s.last)} on ${niceDate(s.date)}: ${pct((s.last / hi - 1) * 100)} from its highest ${!day ? 'close' : isIndex ? 'level' : 'price'} ${span}, ${price(hi)} (${hiOn}) and ${pct((s.last / lo - 1) * 100)} from its lowest, ${price(lo)} (${loOn}).`,
    sources: [isIndex ? (day ? 'NSE daily index file' : 'NSE Indices') : day ? 'NSE daily price file' : 'NSE History'],
    pills: isIndex ? [`/sector ${s.sym}`, '/highs', '/wk52'] : [`/ta ${s.sym}`, `/drawdown ${s.sym}`, '/highs', '/wk52'],
    ...(isIndex ? {} : { symbols: [s.sym] }),
  };
}

/** No stock named: when the leading stocks set the 52-week highs and lows they hold now. */
function wk52Market(members: Set<string> | null, noun: string, notes: CardBlock[], ctx: RunContext): CardPayload {
  const day = closeDay(ctx);
  const held = withFigures(snapsIn(members, ctx), 'hi52', 'lo52', 'distHi52', 'distLo52').filter((s) => !s.stale);
  const months = new Map<string, { hi: number; lo: number }>();
  const latest = ctx.panel.dates[ctx.panel.dates.length - 1];
  for (const s of held) {
    const series = seriesOf(ctx.panel, s.sym)!;
    for (const [side, v] of [['hi', s.hi52], ['lo', s.lo52]] as const) {
      const month = series.dates[series.close.lastIndexOf(v)].slice(0, 7);
      const m = months.get(month) || { hi: 0, lo: 0 };
      m[side]++;
      months.set(month, m);
    }
  }
  const rows = [...months.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([m, v]) => ({ label: niceDate(`${m}-01`).replace(/^\d+ /, '').replace(/ 20/, " '"), left: v.lo, right: v.hi, note: '' }));
  const highs = held.filter((s) => s.distHi52 === 0);
  const lows = held.filter((s) => s.distLo52 === 0);
  const nearer = held.filter((s) => s.last - s.lo52 > s.hi52 - s.last).length;
  const headline = `${nearer} of ${held.length} ${noun} are nearer their 52-week high than their low`;
  return {
    card: {
      kicker: `52-week highs and lows · ${day}`,
      accent: nearer * 2 >= held.length ? 'green' : 'red',
      headline,
      sub: `Close of ${niceDate(latest)}: ${highs.length} at a new high, ${lows.length} at a new low`,
      blocks: [
        ...notes,
        {
          type: 'viz',
          viz: 'flowbars',
          height: 50 + rows.length * 22,
          data: { left: 'Set their low', right: 'Set their high', unit: 'stocks', digits: 0, yLabel: 'Month', xLabel: 'Stocks', leftColor: 'red', rightColor: 'green', rows },
          caption: 'The month in which each stock set the 52-week high and low it holds now.',
        },
        stockTable(`Nearest their 52-week high: ${firstOf(Math.min(6, held.length), held.length)}`, ['Stock', 'Close', 'High', 'From high'], [...held].sort((a, b) => b.distHi52 - a.distHi52 || (b.turnoverCr ?? 0) - (a.turnoverCr ?? 0)).slice(0, 6).map((s) => ({ cells: [s.sym, inr(s.last), inr(s.hi52), s.distHi52 === 0 ? 'At it' : pct(s.distHi52, 2)], tones: ['', '', '', 'up'] })), ctx, '/wk52'),
        stockTable(`Nearest their 52-week low: ${firstOf(Math.min(6, held.length), held.length)}`, ['Stock', 'Close', 'Low', 'From low'], [...held].sort((a, b) => a.distLo52 - b.distLo52 || (b.turnoverCr ?? 0) - (a.turnoverCr ?? 0)).slice(0, 6).map((s) => ({ cells: [s.sym, inr(s.last), inr(s.lo52), s.distLo52 === 0 ? 'At it' : pct(s.distLo52, 2)], tones: ['', '', '', 'down'] })), ctx, '/wk52'),
        { type: 'note', text: 'Highs and lows here are of closing prices, corrected for splits and bonuses. A stock typed after /wk52 gets its own range, which also counts the highest and lowest price of each day.' },
      ],
    },
    summary: `${headline} at the close of ${day}. ${highs.length} closed at a new 52-week high and ${lows.length} at a new low.`,
    sources: ['NSE History'],
    pills: ['/highs', '/newhighs', '/nearlows', '/hilo'],
  };
}

// ─── /volume ────────────────────────────────────────────────────────────────

const LOUD = 2;
/** Today's volume over the average of the five sessions before. */
const weekRatio = (s: Series) => {
  const before = s.vol.slice(-6, -1);
  const usual = before.length === 5 ? mean(before) : 0;
  return usual > 0 ? s.vol[s.vol.length - 1] / usual : null;
};

export async function volumeCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'nolist') return noListCard('volume', scope.name, ctx);
  const day = closeDay(ctx);
  if (scope.kind === 'stock') return volumeOfOne(scope.name, ctx);
  const noun = scope.members ? groupNoun(scope.name) : 'leading stocks';
  const all = snapsIn(scope.members, ctx)
    .filter((s) => !s.stale)
    .flatMap((s) => {
      const ratio = weekRatio(seriesOf(ctx.panel, s.sym)!);
      return ratio == null ? [] : [{ s, ratio }];
    })
    .sort((a, b) => b.ratio - a.ratio);
  const hits = all.filter((x) => x.ratio >= LOUD);
  const typical = middle(all.map((x) => x.ratio));
  const top = (hits.length ? hits : all).slice(0, 12);
  const headline = hits.length ? `${hits.length} of ${all.length} ${noun} traded at least twice their usual volume` : `None of ${all.length} ${noun} traded twice its usual volume`;
  return {
    card: {
      kicker: `Unusual volume · ${day}`,
      accent: 'blue',
      headline,
      sub: `Shares traded on ${day} against the average of the five sessions before. The middle stock traded ${num(typical, 1)} times its average`,
      blocks: [
        ...unknownNote(scope, 'all leading stocks were checked', ctx),
        {
          type: 'viz',
          viz: 'divbars',
          height: 40 + top.length * 19,
          data: { unit: 'x', digits: 1, xLabel: 'Times the average of five sessions', yLabel: 'Stock', legend: ['Price rose', 'Price fell', 'No change'], items: top.map(({ s, ratio }) => ({ label: s.sym, value: r4(ratio), tone: toneOf(s.r1d) || 'flat', note: `${pct(s.r1d, 2)} on the day` })) },
          caption: `Green: the price rose on the day. Red: it fell. ${hits.length > top.length ? `The first ${top.length} of ${hits.length}.` : ''}`.trim(),
        },
        stockTable(`${firstOf(top.length, Math.max(hits.length, top.length))}, heaviest first`, ['Stock', 'Volume', 'Traded', 'On the day'], top.map(({ s, ratio }) => ({ cells: [s.sym, `${num(ratio, 1)}×`, crore(s.turnoverCr ?? 0), pct(s.r1d, 2)], tones: ['', '', '', toneOf(s.r1d)] })), ctx, '/why'),
        { type: 'note', text: 'The record of past volume covers the leading stocks at once; for any other NSE stock, type it after /volume. Heavy volume says something drew attention, not which way the price goes next.' },
      ],
    },
    summary: `${headline} on ${day}, against the average of the five sessions before. ${top.slice(0, 5).map(({ s, ratio }) => `${s.sym} ${num(ratio, 1)} times (${pct(s.r1d, 2)})`).join(', ')}.`,
    sources: ['NSE History'],
    pills: ['/volbreak', '/active', '/quietacc', '/tape'],
    ...(hits.length ? {} : { nothingToday: true }),
  };
}

async function volumeOfOne(sym: string, ctx: RunContext): Promise<CardPayload> {
  await loadHistory(sym, ctx);
  const s = snapOf(sym, ctx);
  const series = seriesOf(ctx.panel, sym);
  const ratio = series && weekRatio(series);
  if (!s || s.stale || !series || ratio == null) return tooLittle(sym, 'Volume', 'Usual volume needs at least six sessions up to the latest one', ctx, '/volume');
  const shares = (v: number) => (v >= 1e7 ? `${num(v / 1e7)} Cr` : v >= 1e5 ? `${num(v / 1e5)} lakh` : count(v));
  const days = series.dates.slice(-15);
  const headline = `${sym} traded ${num(ratio, 1)} times its usual volume`;
  const vols = series.vol.slice(-15);
  return {
    card: {
      kicker: `${sym} · volume · ${niceDate(s.date)}`,
      accent: ratio >= LOUD ? 'saffron' : 'blue',
      headline,
      sub: `${shares(series.vol[series.vol.length - 1])} shares, worth ${crore(s.turnoverCr ?? 0)}, on ${niceDate(s.date)} against an average of ${shares(mean(series.vol.slice(-6, -1)))} over the five sessions before. The price moved ${pct(s.r1d, 2)}`,
      blocks: [
        { type: 'viz', viz: 'netbars', height: 190, data: { unit: 'lakh', yLabel: 'Shares traded', xLabel: 'Session', signed: false, color: 'blue', items: days.slice(-10).map((d, i) => ({ label: dayMonth(d), value: r2(vols[vols.length - Math.min(10, days.length) + i] / 1e5) })) }, caption: 'Shares traded in each of the last ten sessions, in lakh.' },
        { type: 'stats', items: [{ label: 'Against the 20 sessions before', value: s.volRatio == null ? '—' : `${num(s.volRatio, 1)} times` }, { label: 'Delivered', value: s.deliveryPct == null ? '—' : level(s.deliveryPct) }] },
      ],
    },
    summary: `${headline} on ${niceDate(s.date)} (${shares(series.vol[series.vol.length - 1])} shares, ${crore(s.turnoverCr ?? 0)}), against the average of the five sessions before. The price moved ${pct(s.r1d, 2)}.`,
    sources: ['NSE History', 'NSE Archives'],
    pills: [`/why ${sym}`, `/delivery ${sym}`, '/volume'],
    symbols: [sym],
  };
}

// ─── /correlation ───────────────────────────────────────────────────────────

const MOST = 10;

export async function correlationCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const day = closeDay(ctx);
  const found = stocksIn(arg, ctx);
  const scope = found.symbols.length < 2 && arg ? await readScope(arg, ctx) : null;
  if (scope?.kind === 'nolist') return noListCard('correlation', scope.name, ctx);
  const busiest = (syms: Iterable<string>) => {
    const set = new Set(syms);
    return coreSnaps(ctx)
      .filter((s) => set.has(s.sym) && !s.stale && s.sessions > 60)
      .map((s) => ({ sym: s.sym, v: mean(ctx.panel.stocks[s.sym].valCr.slice(-20)) }))
      .sort((a, b) => b.v - a.v)
      .slice(0, 8)
      .map((s) => s.sym);
  };
  const group = scope?.kind === 'group' ? scope.name : 'Nifty 50';
  let wanted = found.symbols.length >= 2 ? found.symbols.slice(0, MOST) : busiest(scope?.kind === 'group' ? scope.members! : membersOf('Nifty 50', ctx) || coreSnaps(ctx).map((s) => s.sym));
  let chosen = found.symbols.length >= 2 ? 'the stocks you typed' : `the ${wanted.length} ${groupNoun(group)} with the most money traded over 20 sessions`;
  const one = scope?.kind === 'stock' ? scope.name : null;
  if (one) {
    const industry = industries(ctx).find(([, syms]) => syms.includes(one));
    const peers = industry ? industry[1] : membersOf('Nifty 50', ctx) || [];
    wanted = [one, ...busiest(peers.filter((s) => s !== one)).slice(0, 7)];
    chosen = `${one} and the most traded ${industry ? `stocks in ${industry[0]}` : 'Nifty 50 stocks'}`;
  }
  const indices = found.symbols.length ? found.indices.filter((n) => indexHistory(ctx.panel, n).close.length > 60) : [];
  if (indices.length) chosen += ` and the ${indices.join(', ')}`;
  await Promise.all(wanted.map((s) => loadHistory(s, ctx)));
  const held = [
    ...wanted.map((sym) => ({ name: sym, s: seriesOf(ctx.panel, sym) })),
    ...indices.map((name) => { const h = indexHistory(ctx.panel, name); return { name, s: { name, dates: h.dates, close: h.close, vol: [], valCr: [] } as Series }; }),
  ];
  const known = held.filter((x): x is { name: string; s: Series } => x.s != null && x.s.close.length > 61);
  const short = held.filter((x) => !known.includes(x as (typeof known)[number])).map((x) => x.name);
  const unknown = found.unknown.length && !scope ? found.unknown.join(', ') : scope?.unknown || '';
  const notes: CardBlock[] = [
    ...(short.length ? [{ type: 'note' as const, text: `${short.join(', ')} left out: fewer than 62 sessions of prices are held.` }] : []),
    ...(unknown ? [{ type: 'note' as const, text: `"${unknown}" is not a stock or index here, so it was left out.` }] : []),
    ...(found.symbols.length > MOST ? [{ type: 'note' as const, text: `Only the first ${MOST} stocks fit: ${found.symbols.slice(MOST).join(', ')} left out.` }] : []),
  ];
  if (one && short.includes(one)) {
    const s = snapOf(one, ctx);
    return {
      card: { kicker: `How stocks move together · ${day}`, accent: 'blue', headline: `Not enough price history for ${one}`, sub: `A correlation needs at least 62 sessions of closes; ${s ? shortHistory(s) || `${s.sessions} are held` : 'none are held'}`, blocks: [{ type: 'rows', rows: [{ title: `${one} price so far`, action: `/quote ${one}` }, { title: 'The most traded Nifty 50 stocks', action: '/correlation' }] }] },
      summary: `A correlation needs at least 62 sessions of closes, and there are fewer for ${one}.`,
      sources: ['NSE History'],
      pills: [`/quote ${one}`, '/correlation'],
      symbols: [one],
    };
  }
  if (known.length < 2) {
    return {
      card: { kicker: `How stocks move together · ${day}`, accent: 'blue', headline: 'At least two stocks with price history are needed', sub: 'Type them after the command, such as /correlation SBIN HDFCBANK RELIANCE', blocks: notes },
      summary: `A correlation needs two stocks with more than 61 sessions of prices.${short.length ? ` ${short.join(', ')}: not enough history.` : ''}`,
      sources: ['NSE History'],
      pills: ['/correlation', '/correlation bank'],
    };
  }
  const names = known.map((x) => x.name.replace(/^Nifty (?=\D)/, ''));
  const cells = known.map((a, i) => known.map((b, j) => (i === j ? 1 : correlationOf(a.s, b.s))));
  const pairs = known
    .flatMap((_, i) => known.slice(i + 1).map((__, k) => ({ a: names[i], b: names[i + 1 + k], c: cells[i][i + 1 + k] })))
    .filter((p): p is { a: string; b: string; c: number } => p.c != null)
    .sort((a, b) => b.c - a.c);
  const told = one && pairs.some((p) => p.a === one) ? pairs.filter((p) => p.a === one || p.b === one) : pairs;
  const top = told[0];
  const low = told[told.length - 1];
  const avg = mean(pairs.map((p) => p.c));
  const word = (c: number) => (c >= 0.7 ? 'move closely together' : c >= 0.4 ? 'often move together' : c >= 0.15 ? 'move together a little' : c > -0.15 ? 'move on their own' : 'tend to move in opposite ways');
  const from = known.map((x) => x.s.dates[spanStart(x.s.dates, '1Y') ?? 0]).sort().pop()!;
  const headline =
    pairs.length === 1 ? `${top.a} and ${top.b} ${word(top.c)}: ${num(top.c)}` : one ? `${one} moves most like ${top.a === one ? top.b : top.a}: ${num(top.c)} out of 1` : `${top.a} and ${top.b} move together most: ${num(top.c)} out of 1`;
  const isStock = (name: string) => wanted.includes(name);
  return {
    card: {
      kicker: `How stocks move together · ${day}`,
      accent: 'blue',
      headline,
      sub: `Correlation of daily moves since ${niceDate(from)}, for ${chosen}${pairs.length > 1 ? `. Least alike: ${low.a} and ${low.b}, ${num(low.c)}` : ''}`,
      blocks: [
        ...notes,
        { type: 'viz', viz: 'heatgrid', height: 60 + names.length * 30, data: { rows: names, cols: names, cells: cells.map((r) => r.map((v) => (v == null ? null : r2(v)))), min: -1, max: 1, unit: '', digits: 2 }, caption: '1 means two stocks always rose and fell together, 0 that one says nothing about the other, −1 that they moved in opposite ways.' },
        ...(pairs.length > 2
          ? [{ type: 'table' as const, title: one ? `${one} with each of the others` : pairs.length > 6 ? 'The three most and the three least alike' : 'Every pair', headers: ['Pair', 'Correlation', 'In words'], rows: (told.length > 7 ? [...told.slice(0, 3), ...told.slice(-3)] : told).map((p) => ({ cells: [`${p.a} and ${p.b}`, num(p.c), word(p.c)], ...(isStock(p.a) && isStock(p.b) ? { action: `/pairs ${p.a} ${p.b}` } : {}) })) }]
          : []),
        { type: 'note', text: `${pairs.length > 1 ? `The average pair is ${num(avg)}. ` : ''}Stocks that move together fall together too, so owning several of them spreads risk less than it seems. ${arg ? '' : 'Type any stocks after the command, such as /correlation SBIN HDFCBANK RELIANCE, or a sector.'}`.trim() },
      ],
    },
    summary: `${headline} (correlation of daily moves since ${niceDate(from)}, for ${chosen}).${pairs.length > 1 ? ` Least alike: ${low.a} and ${low.b} (${num(low.c)}). Average pair ${num(avg)}.` : ''}`,
    sources: ['NSE History'],
    pills: [...(known.length >= 2 ? [`/pairs ${known[0].name} ${known[1].name}`] : []), '/correlation bank', '/participation'],
    symbols: known.map((x) => x.name),
  };
}
