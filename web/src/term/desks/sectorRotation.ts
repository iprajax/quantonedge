/** How leadership moves between sectors and sizes of company: all of it measured against the Nifty 50, on closes. */
import { stocksIn } from '../../core/stockLookup';
import { betaVsIndex } from '../../core/indexHistory';
import type { CardPayload } from '../../types';
import { pct, r2, toneOf } from '../format';
import { correlationOf, listed, membersOf, niceDate, NIFTY, plural, subjectOf, type Series } from '../kit';
import { emaSeries, smaSeries } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import {
  againstNifty, askNotes, changeOver, day, homeOf, indexChange, overWords, pct2, pickSector, r1, sectorCard, sectorNames, shortName, startOf, tick,
  windowFrom, type Ask, type Window,
} from './sectorKit';

const CARDS: Record<string, (ask: Ask, ctx: RunContext) => CardPayload> = {
  niftyrot: capRotation, rrg: rotationGraph, sectorheat: heat, sectorbump: rankRace, sectorcorr: together, sectorlead: leaders, sectorpath: path,
};

export function rotationCard(id: string, ask: Ask, ctx: RunContext): CardPayload | null {
  return CARDS[id]?.(ask, ctx) ?? null;
}

const seriesOfIndex = (name: string, ctx: RunContext): Series => subjectOf(name, ctx)!.series;
const upTo = (s: Series, end: number) => ({ dates: s.dates.slice(0, end), close: s.close.slice(0, end) });
/** "1, 2 and 3". */
/** A difference between two % changes, in points. */
const pts = (v: number | null, digits = 1) => (v == null ? '—' : `${pct(v, digits).replace('%', '')} pts`);

/** A correlation with a real minus sign. */
const link = (v: number | null) => (v == null ? '—' : v.toFixed(2).replace('-', '−'));
const apart = (v: number | null) => (v == null ? 'at an unknown distance from' : `${Math.abs(v).toFixed(1)} points ${v >= 0 ? 'ahead of' : 'behind'}`);

/** The index and the Nifty 50 on the days both have a close. */
function paired(name: string, ctx: RunContext): { dates: string[]; own: number[]; nifty: number[] } {
  const a = seriesOfIndex(name, ctx);
  const b = seriesOfIndex(NIFTY, ctx);
  const at = new Map(b.dates.map((d, i) => [d, b.close[i]]));
  const keep = a.dates.flatMap((d, i) => (at.has(d) ? [i] : []));
  return { dates: keep.map((i) => a.dates[i]), own: keep.map((i) => a.close[i]), nifty: keep.map((i) => at.get(a.dates[i])!) };
}

/** Positions of the last session of every week, or of every month. The running one counts up to today. */
function lastOfEach(dates: string[], unit: 'week' | 'month'): number[] {
  const key = (d: string) => (unit === 'month' ? d.slice(0, 7) : String(Math.floor((Date.parse(d) / 86_400_000 + 3) / 7)));
  return dates.flatMap((d, i) => (i === dates.length - 1 || key(d) !== key(dates[i + 1]) ? [i] : []));
}

/** How far the sector's change is ahead of the Nifty 50's, in points. */
function gapOver(name: string, w: Window, ctx: RunContext): number | null {
  const a = indexChange(name, w, ctx);
  const b = indexChange(NIFTY, w, ctx);
  return a == null || b == null ? null : a - b;
}

// ─── /niftyrot ──────────────────────────────────────────────────────────────

const TIERS = [
  { name: 'Nifty 50', short: 'Large', color: 'blue' },
  { name: 'Nifty Midcap 150', short: 'Mid', color: 'green' },
  { name: 'Nifty Smallcap 250', short: 'Small', color: 'saffron' },
  { name: 'Nifty Microcap 250', short: 'Micro', color: 'pink' },
];
/** Going by the signs of the 3-month and the 1-year change. */
const QUARTERS = ['WEAKENING', 'LEADERS', 'LAGGING', 'IMPROVING'];

function capRotation(ask: Ask, ctx: RunContext): CardPayload {
  const { w, notes } = windowFrom(ask, ['1M', '3M', '6M', '1Y', '2Y', '3Y'], '3M');
  const tiers = TIERS.map((t) => ({ ...t, change: indexChange(t.name, w, ctx)! })).sort((a, b) => b.change - a.change);
  const windows: Window[] = ['1M', '3M', '6M', '1Y'];
  const shown = windows.includes(w) ? windows : [...windows, w];
  const points = sectorNames(ctx).flatMap((name) => {
    const [x, y] = [indexChange(name, '3M', ctx), indexChange(name, '1Y', ctx)];
    return x == null || y == null ? [] : [{ name, x, y }];
  });
  const quarter = (p: { x: number; y: number }) => (p.y > 0 ? (p.x > 0 ? 1 : 0) : p.x > 0 ? 3 : 2);
  const inQuarter = (q: number) => points.filter((p) => quarter(p) === q).sort((a, b) => b.x - a.x);
  const names = (q: number) => listed(inQuarter(q).map((p) => shortName(p.name)));
  const nifty = { x: indexChange(NIFTY, '3M', ctx)!, y: indexChange(NIFTY, '1Y', ctx)! };
  const counts = [1, 0, 3, 2].map((q) => `${inQuarter(q).length} ${['weakening', 'leading', 'lagging', 'improving'][q]}`);
  return sectorCard(
    {
      kicker: 'Large, mid and small companies',
      headline: `${tiers[0].short} caps did best ${overWords(w, ctx)}: ${pct2(tiers[0].change)}`,
      sub: `${tiers.slice(1).map((t) => `${t.short} ${pct2(t.change)}`).join(', ')}. Of ${points.length} sectors, ${listed(counts)}.`,
      tone: toneOf(tiers[0].change) || 'blue',
      blocks: [
        ...askNotes(ask, 'Type a period: 1m, 3m, 6m, 1y, 2y or 3y.'),
        ...notes,
        {
          type: 'viz',
          viz: 'groupbars',
          height: 220,
          data: { unit: '%', yLabel: 'Change (%)', xLabel: 'Period', series: TIERS.map((t) => t.short), items: shown.map((p) => ({ label: p, values: TIERS.map((t) => r1(indexChange(t.name, p, ctx) ?? 0)) })) },
          caption: 'Large: Nifty 50. Mid: Nifty Midcap 150. Small: Nifty Smallcap 250. Micro: Nifty Microcap 250.',
        },
        againstNifty(TIERS.slice(1).map((t) => t.name), startOf(w === '1M' ? '3M' : w === '3M' ? '1Y' : w, ctx), ctx),
        {
          type: 'viz',
          viz: 'quadrant',
          height: 280,
          data: {
            xLabel: '3-month change', yLabel: '1-year change', xUnit: '%', yUnit: '%', xMid: 0, yMid: 0, quads: QUARTERS,
            points: [...points.map((p) => ({ label: tick(p.name), x: r2(p.x), y: r2(p.y) })), { label: NIFTY, x: r2(nifty.x), y: r2(nifty.y), color: 'saffron' }],
          },
          caption: `Each dot is a sector, and the yellow-green one is the ${NIFTY}. Leaders rose over both 3 months and a year; weakening ones are up over the year but fell in the last 3 months; improving ones turned up in the last 3 months after a falling year; lagging ones fell over both.`,
        },
        {
          type: 'table',
          title: `The ${points.length} sectors by quarter (tap one to open it)`,
          headers: ['Sector', '3M', '1Y', 'Quarter'],
          rows: [1, 3, 0, 2].flatMap((q) => inQuarter(q).map((p) => ({ cells: [shortName(p.name), pct(p.x), pct(p.y), ['Weakening', 'Leader', 'Lagging', 'Improving'][q]], tones: ['blue', toneOf(p.x), toneOf(p.y), ''], action: `/sector ${shortName(p.name)}` }))),
        },
      ],
      summary: `${tiers[0].short} caps did best ${overWords(w, ctx)} (${pct2(tiers[0].change)}), against ${tiers.slice(1).map((t) => `${pct2(t.change)} for ${t.short.toLowerCase()} caps`).join(', ')}.${inQuarter(1).length ? ` Sectors up over both 3 months and a year: ${names(1)}.` : ' No sector is up over both 3 months and a year.'}${inQuarter(3).length ? ` Turning up after a falling year: ${names(3)}.` : ''}`,
      pills: ['/rrg', '/sectorlead', '/indexladder', w === '1Y' ? '/niftyrot 3m' : '/niftyrot 1y'],
    },
    ctx,
  );
}

// ─── /rrg ───────────────────────────────────────────────────────────────────

const PLACES = ['Leading', 'Weakening', 'Lagging', 'Improving'] as const;

interface Turn {
  name: string;
  dates: string[];
  /** [strength, momentum] of each week, both 100 when level with the Nifty 50. */
  tail: [number, number][];
}

/** A sector's place on the rotation graph, week by week. Null without half a year of weekly closes. */
function turnOf(name: string, weeks: number, ctx: RunContext): Turn | null {
  const p = paired(name, ctx);
  const at = lastOfEach(p.dates, 'week');
  if (at.length < weeks + 26) return null;
  const rel = at.map((i) => p.own[i] / p.nifty[i]);
  const slow = emaSeries(rel, 20);
  const ratio = emaSeries(rel, 5).map((v, i) => (v / slow[i]) * 100);
  const tail = ratio.map((v, i): [number, number] => [r2(v), i < 4 ? 100 : r2((v / ratio[i - 4]) * 100)]);
  return { name, dates: at.slice(-weeks).map((i) => p.dates[i]), tail: tail.slice(-weeks) };
}

const placeOf = ([ratio, momentum]: [number, number]) => PLACES[ratio >= 100 ? (momentum >= 100 ? 0 : 1) : momentum >= 100 ? 3 : 2];
const TAIL_WEEKS: Partial<Record<Window, number>> = { '1M': 5, '3M': 13, '6M': 26 };

function rotationGraph(ask: Ask, ctx: RunContext): CardPayload {
  const { w, notes } = windowFrom(ask, ['1M', '3M', '6M'], '3M');
  const weeks = ask.window && !notes.length ? TAIL_WEEKS[w]! : 6;
  const picked = ask.places.map((p) => p.name).filter((n) => n !== NIFTY && ctx.panel.indices[n]?.series && turnOf(n, weeks, ctx));
  const without = ask.places.filter((p) => !picked.includes(p.name)).map((p) => p.name);
  const turns = (picked.length ? picked : sectorNames(ctx)).flatMap((n) => turnOf(n, weeks, ctx) ?? []).map((t) => ({ ...t, now: placeOf(t.tail[t.tail.length - 1]), before: placeOf(t.tail[Math.max(0, t.tail.length - 5)]), gap: gapOver(t.name, w, ctx) }));
  const order = [...turns].sort((a, b) => (b.gap ?? 0) - (a.gap ?? 0));
  const inPlace = (q: string) => listed(order.filter((t) => t.now === q).map((t) => shortName(t.name)));
  const changed = order.filter((t) => t.now !== t.before);
  const one = turns.length === 1 ? turns[0] : null;
  const count = (q: string) => turns.filter((t) => t.now === q).length;
  return sectorCard(
    {
      kicker: 'Sector rotation against the Nifty 50',
      headline: one ? `${one.name} is ${one.now.toLowerCase()} against the ${NIFTY}` : count('Leading') ? `Leading: ${listed(order.filter((t) => t.now === 'Leading').slice(0, 3).map((t) => shortName(t.name)))}` : 'No sector is leading the market now',
      sub: one
        ? `${overWords(w, ctx).replace('over', 'Over')} its change is ${apart(one.gap)} the ${NIFTY}'s. ${one.now === one.before ? 'It was in the same place 4 weeks earlier.' : `4 weeks earlier it was ${one.before.toLowerCase()}.`}`
        : `Of ${turns.length} sectors, ${count('Leading')} lead, ${count('Weakening')} are weakening, ${count('Lagging')} lag and ${count('Improving')} are improving. ${changed.length} changed place in 4 weeks.`,
      blocks: [
        ...askNotes(ask, 'Type sectors, such as IT bank, or a period: 1m, 3m or 6m.'),
        ...notes,
        ...(without.length ? [{ type: 'note' as const, text: `${listed(without)} cannot be placed: ${without.includes(NIFTY) ? `the ${NIFTY} is what sectors are measured against` : `that takes ${weeks + 26} weeks of past closes, and fewer are held`}.` }] : []),
        {
          type: 'viz',
          viz: 'rrg',
          height: 330,
          data: { xLabel: 'Strength against the Nifty 50', yLabel: 'Momentum', centre: 100, points: turns.map((t) => ({ label: tick(t.name), tail: t.tail, dates: t.dates, note: `${w} gap ${pts(t.gap)}` })) },
          caption: `Each line is ${weeks} weeks of a sector's path, ending in the dot for ${day(ctx)}. Right: it has been beating the ${NIFTY}. Up: that is growing. Many turn clockwise over time, but not all do.`,
        },
        order.length > 2 && {
          type: 'viz',
          viz: 'divbars',
          height: 56 + order.length * 19,
          data: { unit: '', digits: 1, xLabel: `Points against the ${NIFTY}, ${w}`, yLabel: 'Sector', legend: ['Ahead', 'Behind'], items: order.map((t) => ({ label: shortName(t.name), value: r1(t.gap ?? 0), note: t.now })) },
          caption: `The plain gap in change between each sector and the ${NIFTY} ${overWords(w, ctx)}.`,
        },
        {
          type: 'table',
          title: order.length < 3 ? 'Now and 4 weeks ago' : changed.length ? `${changed.length} moved to a new place in 4 weeks (first in the list)` : 'No sector changed place in 4 weeks',
          headers: ['Sector', 'Now', '4 weeks ago', `Gap ${w}`],
          rows: [...changed, ...order.filter((t) => t.now === t.before)].map((t) => ({ cells: [shortName(t.name), t.now, t.before, pts(t.gap)], tones: ['blue', '', '', toneOf(t.gap)], action: `/sectorpath ${shortName(t.name)}`, highlight: t.now !== t.before })),
        },
        { type: 'note', text: `Strength is the sector's price divided by the ${NIFTY}'s, its 5-week average over its 20-week average, times 100. Momentum is that strength against 4 weeks earlier. 100 is level with the market.` },
      ],
      summary: one
        ? `${one.name} is ${one.now.toLowerCase()} against the ${NIFTY} on ${day(ctx)}: strength ${one.tail[one.tail.length - 1][0]}, momentum ${one.tail[one.tail.length - 1][1]} (100 is level). Its change is ${apart(one.gap)} the ${NIFTY}'s ${overWords(w, ctx)}.`
        : `On ${day(ctx)}: leading ${inPlace('Leading') || 'none'}; weakening ${inPlace('Weakening') || 'none'}; lagging ${inPlace('Lagging') || 'none'}; improving ${inPlace('Improving') || 'none'}.`,
      pills: [`/sectorpath ${shortName(order[0].name)}`, '/sectorlead', '/sectorbump', picked.length ? '/rrg' : '/rrg 6m', '/sectorheat'],
    },
    ctx,
  );
}

// ─── /sectorheat ────────────────────────────────────────────────────────────

function heat(ask: Ask, ctx: RunContext): CardPayload {
  const base: Window[] = ['1D', '1W', '1M', '3M', '6M', '1Y'];
  const cols = ask.window && !base.includes(ask.window) ? [...base, ask.window] : base;
  const sortBy = ask.window || '1M';
  const names = [...sectorNames(ctx)];
  const value = (n: string, w: Window) => (ask.vsNifty ? gapOver(n, w, ctx) : indexChange(n, w, ctx));
  names.sort((a, b) => (value(b, sortBy) ?? -Infinity) - (value(a, sortBy) ?? -Infinity));
  const up = (n: string) => cols.every((w) => (value(n, w) ?? 0) > 0);
  const down = (n: string) => cols.every((w) => (value(n, w) ?? 0) < 0);
  const ups = names.filter(up).map(shortName);
  const downs = names.filter(down).map(shortName);
  const unit = ask.vsNifty ? ' pts' : '%';
  const show = (v: number | null) => (ask.vsNifty ? pts(v) : pct(v));
  const best = value(names[0], sortBy);
  const worst = value(names[names.length - 1], sortBy);
  const verb = ask.vsNifty ? [`beat the ${NIFTY}`, `trailed the ${NIFTY}`] : ['rose', 'fell'];
  const rows = ask.vsNifty ? names : [NIFTY, ...names];
  return sectorCard(
    {
      kicker: ask.vsNifty ? 'Sectors against the Nifty 50' : 'Sector changes by period',
      headline: `${shortName(names[0])} is strongest ${overWords(sortBy, ctx)}: ${show(best)}${ask.vsNifty ? ` against the ${NIFTY}` : ''}`,
      sub: `${shortName(names[names.length - 1])} is weakest (${show(worst)}). ${ups.length ? `${listed(ups)} ${verb[0]} over every period shown` : `No sector ${verb[0]} over every period shown`}; ${downs.length ? `${listed(downs)} ${verb[1]} over all of them` : `none ${verb[1]} over all of them`}.`,
      tone: toneOf(best) || 'blue',
      blocks: [
        ...askNotes(ask, 'Type a period to sort by, or "vs nifty".'),
        {
          type: 'viz',
          viz: 'corrgrid',
          height: 70 + rows.length * 21,
          data: { mode: 'change', rows: rows.map(tick), cols, cells: rows.map((n) => cols.map((w) => (value(n, w) == null ? null : r1(value(n, w)!)))), unit, digits: 1, mark: ask.vsNifty ? undefined : NIFTY, xLabel: 'Period', yLabel: 'Sector' },
          caption: ask.vsNifty ? `Points each sector is ahead of (green) or behind (red) the ${NIFTY}. Sorted by ${sortBy}.` : `Change of each sector without dividends. Sorted by ${sortBy}; the ${NIFTY} is outlined.`,
        },
        {
          type: 'viz',
          viz: 'quadrant',
          height: 270,
          data: {
            xLabel: ask.vsNifty ? '1-year gap to the Nifty 50' : '1-year change', yLabel: ask.vsNifty ? '1-month gap' : '1-month change', xUnit: unit, yUnit: unit, xMid: 0, yMid: 0, quads: ['IMPROVING', 'LEADERS', 'LAGGING', 'WEAKENING'],
            points: names.map((n) => ({ label: tick(n), x: r2(value(n, '1Y')!), y: r2(value(n, '1M')!) })),
          },
          caption: ask.vsNifty
            ? `Against the ${NIFTY}. Top right: ahead over both the year and the month. Top left: behind over the year, ahead this month. Bottom right: ahead over the year, behind this month.`
            : 'Top right: up over both the year and the month. Top left: a falling year, but up this month. Bottom right: a rising year, but down this month.',
        },
        { type: 'table', title: `All ${names.length} sectors (tap one to open it)`, headers: ['Sector', ...cols], rows: names.map((n) => ({ cells: [shortName(n), ...cols.map((w) => show(value(n, w)).replace(' pts', ''))], tones: ['blue', ...cols.map((w) => toneOf(value(n, w)))], action: `/sector ${shortName(n)}` })) },
      ],
      summary: `${shortName(names[0])} is the strongest of ${names.length} sectors ${overWords(sortBy, ctx)} (${show(best)}) and ${shortName(names[names.length - 1])} the weakest (${show(worst)})${ask.vsNifty ? `, both against the ${NIFTY}` : ''}.`,
      pills: [ask.vsNifty ? '/sectorheat' : '/sectorheat vs nifty', '/sectorheat 1y', '/rrg', `/sector ${shortName(names[0])}`],
    },
    ctx,
  );
}

// ─── /sectorbump ────────────────────────────────────────────────────────────

function rankRace(ask: Ask, ctx: RunContext): CardPayload {
  const { w, notes } = windowFrom(ask, ['1M', '3M', '6M', '1Y'], '3M');
  const clock = seriesOfIndex(NIFTY, ctx).dates;
  const stops = lastOfEach(clock, 'month').slice(-14).map((i) => clock[i]);
  const all = sectorNames(ctx).map((name) => ({ name, s: seriesOfIndex(name, ctx) }));
  const values = all.map(({ s }) => stops.map((d) => changeOver(upTo(s, s.dates.filter((x) => x <= d).length), w)));
  const ranks = all.map((_, k) => stops.map((_, t) => (values[k][t] == null ? null : 1 + values.filter((v) => v[t] != null && v[t]! > values[k][t]!).length)));
  const last = stops.length - 1;
  const rows = all.map(({ name }, k) => ({ name, ranks: ranks[k], values: values[k], now: ranks[k][last]!, gained: ranks[k][0] == null ? null : ranks[k][0]! - ranks[k][last]! })).sort((a, b) => a.now - b.now);
  const movers = rows.filter((r) => r.gained != null).sort((a, b) => b.gained! - a.gained!);
  const [climber, faller] = [movers[0], movers[movers.length - 1]];
  const colours = ['green', 'blue', 'saffron', 'pink', 'violet', 'red'];
  const bold = [...new Set([rows[0], rows[1], climber, faller, rows[rows.length - 1]])];
  const back = (n: number) => last - n;
  const now = niceDate(stops[last]);
  return sectorCard(
    {
      kicker: 'Sector ranks over a year',
      headline: `${shortName(rows[0].name)} ranks first of ${rows.length} sectors by its change ${overWords(w, ctx)}`,
      sub: `Since ${niceDate(stops[0])}, ${shortName(climber.name)} climbed most (number ${climber.ranks[0]} to ${climber.now}) and ${shortName(faller.name)} slipped most (${faller.ranks[0]} to ${faller.now}).`,
      blocks: [
        ...askNotes(ask, 'Type the period to rank by: 1m, 3m, 6m or 1y.'),
        ...notes,
        {
          type: 'viz',
          viz: 'bump',
          height: 320,
          data: { t: stops, n: rows.length, yLabel: 'Rank', xLabel: 'Last session of each month', valueLabel: `${w} change`, series: rows.map((r) => ({ name: tick(r.name), ranks: r.ranks, values: r.values.map((v) => (v == null ? null : r1(v))), color: bold.includes(r) ? colours[bold.indexOf(r)] : undefined })) },
          caption: `Each line is a sector's rank by its change ${overWords(w, ctx)}, taken at the last session of each month and on ${now}. Tap a faint line for its name.`,
        },
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + movers.length * 19,
          data: { unit: '', digits: 0, xLabel: `Places gained or lost since ${niceDate(stops[0])}`, yLabel: 'Sector', legend: ['Climbed', 'Slipped'], items: movers.map((r) => ({ label: shortName(r.name), value: r.gained!, note: `Number ${r.ranks[0]} then, ${r.now} now` })) },
          caption: 'How many places each sector moved up or down in that time.',
        },
        {
          type: 'table',
          title: 'Ranks now and earlier',
          headers: ['Sector', 'Now', w, niceDate(stops[back(3)]), niceDate(stops[back(6)]), niceDate(stops[0])],
          rows: rows.map((r) => ({ cells: [shortName(r.name), String(r.now), pct(r.values[last]), ...[r.ranks[back(3)], r.ranks[back(6)], r.ranks[0]].map((x) => String(x ?? '—'))], tones: ['blue', '', toneOf(r.values[last]), '', '', ''], action: `/sectorpath ${shortName(r.name)}` })),
        },
      ],
      summary: `By change ${overWords(w, ctx)}, ${listed(rows.slice(0, 3).map((r) => shortName(r.name)))} rank highest of ${rows.length} sectors on ${now}. Since ${niceDate(stops[0])} ${shortName(climber.name)} went from number ${climber.ranks[0]} to ${climber.now}, and ${shortName(faller.name)} from ${faller.ranks[0]} to ${faller.now}.`,
      pills: ['/sectorbump 1m', '/sectorbump 6m', '/rrg', '/sectorlead', `/sectorpath ${shortName(climber.name)}`],
    },
    ctx,
  );
}

// ─── /sectorcorr ────────────────────────────────────────────────────────────

/** Sector indices without those that share a third of their companies with a smaller one, such as Bank next to Private Bank. */
function separateSectors(ctx: RunContext): string[] {
  const all = sectorNames(ctx).sort((a, b) => ctx.panel.sectorMembers[a].length - ctx.panel.sectorMembers[b].length);
  const kept: string[] = [];
  for (const name of all) {
    const own = ctx.panel.sectorMembers[name];
    const overlaps = kept.some((k) => ctx.panel.sectorMembers[k].filter((s) => own.includes(s)).length * 3 >= Math.min(ctx.panel.sectorMembers[k].length, own.length));
    if (!overlaps) kept.push(name);
  }
  return kept;
}

/** One sector against each of the others. */
function oneAgainst(name: string, ask: Ask, ctx: RunContext): CardPayload {
  const { w, notes } = windowFrom(ask, ['3M', '6M', '1Y'], '1Y');
  const cut = (n: string, d: string): Series => {
    const s = seriesOfIndex(n, ctx);
    const at = s.dates.findIndex((x) => x >= d);
    return { ...s, dates: s.dates.slice(at), close: s.close.slice(at) };
  };
  const [from, recent] = [startOf(w, ctx), startOf('3M', ctx)];
  const [mine, lately] = [cut(name, from), cut(name, recent)];
  const own = membersOf(name, ctx) || [];
  const rows = [NIFTY, ...sectorNames(ctx)].filter((n) => n !== name).flatMap((n) => {
    const c = correlationOf(mine, cut(n, from));
    return c == null ? [] : [{ n, label: n === NIFTY ? NIFTY : shortName(n), c, late: correlationOf(lately, cut(n, recent)), shared: (membersOf(n, ctx) || []).filter((s) => own.includes(s)).length }];
  }).sort((a, b) => b.c - a.c);
  const sectors = rows.filter((r) => r.n !== NIFTY);
  const [most, least] = [sectors[0], sectors[sectors.length - 1]];
  const label = shortName(name);
  const headline = `${label} moved most like ${most.label} (${link(most.c)}) and least like ${least.label} (${link(least.c)})`;
  return sectorCard(
    {
      kicker: `${label} next to other sectors · ${w}`,
      headline,
      sub: `Correlation of daily changes ${overWords(w, ctx)}: 1 is always the same way, 0 is no link and −1 always the opposite way.`,
      blocks: [
        ...askNotes(ask, 'Type a period (3m, 6m or 1y), two or more sectors, or "all".'),
        ...notes,
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + rows.length * 20,
          data: { unit: '', digits: 2, xLabel: `Correlation with ${label}`, yLabel: 'Sector', items: rows.map((r) => ({ label: r.n === NIFTY ? NIFTY : tick(r.n), value: r2(r.c), tone: 'flat', note: r.shared ? `${plural(r.shared, 'company is', 'companies are')} in both` : 'No company is in both' })) },
          caption: `How closely each sector's daily changes followed those of ${label} since ${niceDate(from)}. Tap a bar for the companies they share.`,
        },
        {
          type: 'table',
          title: 'Most alike first',
          headers: ['Sector', w, ...(w === '3M' ? [] : ['Last 3M']), 'In both'],
          rows: rows.map((r) => ({ cells: [r.label, link(r.c), ...(w === '3M' ? [] : [link(r.late)]), String(r.shared)], action: r.n === NIFTY ? `/sectorpath ${label}` : `/sectorcorr ${label}, ${r.label}` })),
        },
        { type: 'note', text: 'Two sectors that share companies move alike for that reason. Links change, and they often rise in a fall.' },
      ],
      summary: `${headline} ${overWords(w, ctx)}.`,
      pills: [`/sectorcorr ${label} 3m`, '/sectorcorr', '/sectorcorr all', '/correlation'],
    },
    ctx,
  );
}

function together(ask: Ask, ctx: RunContext): CardPayload {
  const { w, notes } = windowFrom(ask, ['3M', '6M', '1Y'], '1Y');
  const held = ask.places.map((p) => p.name).filter((n) => ctx.panel.indices[n]?.series);
  const named = held.filter((n) => seriesOfIndex(n, ctx).dates.length > 63);
  const tooNew = held.filter((n) => !named.includes(n));
  if (tooNew.length) notes.push({ type: 'note', text: `${listed(tooNew)} cannot be compared yet: it takes more than three months of closes.` });
  if (named.length === 1 && named[0] !== NIFTY && !ask.all) return oneAgainst(named[0], ask, ctx);
  const fewer = separateSectors(ctx);
  const names = named.length > 1 ? named : ask.all ? sectorNames(ctx) : [...new Set([...named, ...fewer])];
  const from = startOf(w, ctx);
  const recent = startOf('3M', ctx);
  const since = (n: string, d: string): Series => {
    const s = seriesOfIndex(n, ctx);
    const at = s.dates.findIndex((x) => x >= d);
    return { ...s, dates: s.dates.slice(at), close: s.close.slice(at) };
  };
  const cuts = new Map(names.map((n) => [n, { main: since(n, from), quarter: since(n, recent) }]));
  const cells = names.map((a) => names.map((b) => (a === b ? 1 : r2(correlationOf(cuts.get(a)!.main, cuts.get(b)!.main) ?? 0))));
  const pairs = names.flatMap((a, i) => names.slice(i + 1).map((b, j) => ({ a, b, i, j: i + 1 + j, c: cells[i][i + 1 + j], lately: correlationOf(cuts.get(a)!.quarter, cuts.get(b)!.quarter) }))).sort((x, y) => x.c - y.c);
  const sessions = cuts.get(names[0])!.main.close.length - 1;
  const betas = names.filter((n) => n !== NIFTY).flatMap((n) => {
    const b = betaVsIndex(ctx.panel, n, NIFTY, Math.max(sessions, 63))?.beta;
    return b == null ? [] : [{ n, b }];
  }).sort((a, b) => b.b - a.b);
  const [low, high] = [pairs[0], pairs[pairs.length - 1]];
  const name2 = (p: { a: string; b: string }) => `${shortName(p.a)} and ${shortName(p.b)}`;
  const shown = pairs.length > 12 ? [...pairs.slice(0, 6), ...pairs.slice(-4)] : pairs;
  return sectorCard(
    {
      kicker: `How sectors move together · ${w}`,
      headline: pairs.length === 1 ? `${name2(low)}: correlation ${link(low.c)}` : `${name2(low)} moved together least (${link(low.c)})`,
      sub: pairs.length === 1 ? `Daily changes ${overWords(w, ctx)}, where 1 means always the same way, 0 no link and −1 always the opposite way.` : `${name2(high)} moved together most (${link(high.c)}). 1 is always the same way, 0 is no link.`,
      blocks: [
        ...askNotes(ask, 'Type a period (3m, 6m or 1y), two or more sectors, or "all".'),
        ...notes,
        names.length > 2 && {
          type: 'viz',
          viz: 'corrgrid',
          height: 40 + names.length * 27,
          data: { mode: 'corr', labels: names.map(tick), cells, digits: 2, unit: 'correlation of daily changes', marks: [[low.i, low.j], [high.i, high.j]] },
          caption: `Correlation of daily changes since ${niceDate(from)}. The least and the most linked pairs are outlined.`,
        },
        names.length === 2 && againstNifty(names, from, ctx),
        betas.length > 1 && {
          type: 'viz',
          viz: 'divbars',
          height: 56 + betas.length * 20,
          data: { unit: '', digits: 2, xLabel: `Beta to the ${NIFTY}`, yLabel: 'Sector', items: betas.map(({ n, b }) => ({ label: shortName(n), value: r2(b), tone: 'flat', note: `For a 1% move of the ${NIFTY}, about ${b.toFixed(2)}%` })) },
          caption: `Beta: how much a sector tended to move for each 1% of the ${NIFTY}. Above 1 is a bigger swing than the market.`,
        },
        {
          type: 'table',
          title: shown.length < pairs.length ? `Least and most linked of ${pairs.length} pairs` : pairs.length === 1 ? 'The pair' : `All ${pairs.length} pairs, least linked first`,
          headers: ['Pair', w, ...(w === '3M' ? [] : ['Last 3M'])],
          rows: shown.map((p) => ({ cells: [`${shortName(p.a)} · ${shortName(p.b)}`, link(p.c), ...(w === '3M' ? [] : [link(p.lately)])], action: `/sectorcorr ${shortName(p.a)}, ${shortName(p.b)}` })),
        },
        { type: 'note', text: `Two sectors that move together less spread the risk more. Links change, and they often rise in a fall.${ask.all || named.length > 1 ? '' : ` Sectors that share a third or more of their companies with a smaller one are left out: /sectorcorr all shows all ${sectorNames(ctx).length}.`}` },
      ],
      summary: `${pairs.length === 1 ? `The daily changes of ${name2(low)} had a correlation of ${link(low.c)} ${overWords(w, ctx)}` : `${overWords(w, ctx).replace('over', 'Over')}, ${name2(low)} moved together least of ${pairs.length} sector pairs (correlation ${link(low.c)}) and ${name2(high)} most (${link(high.c)})`}.${betas.length > 1 ? ` ${shortName(betas[0].n)} swung most with the ${NIFTY} (beta ${betas[0].b.toFixed(2)}).` : ''}`,
      pills: ['/sectorcorr 3m', '/sectorcorr all', '/correlation', '/sectorheat'],
    },
    ctx,
  );
}

// ─── /sectorlead ────────────────────────────────────────────────────────────

function leaders(ask: Ask, ctx: RunContext): CardPayload {
  const { w, notes } = windowFrom(ask, ['1W', '1M', '3M', '6M', '1Y'], '3M');
  const nifty = seriesOfIndex(NIFTY, ctx);
  const start = startOf(w, ctx);
  const before = (s: Series) => changeOver(upTo(s, s.dates.filter((d) => d <= start).length), w);
  const base = before(nifty);
  const rows = sectorNames(ctx)
    .map((name) => {
      const p = paired(name, ctx);
      const at = lastOfEach(p.dates, 'week').slice(-27);
      const won = at.slice(1).filter((i, k) => p.own[i] / p.own[at[k]] > p.nifty[i] / p.nifty[at[k]]).length;
      const earlier = before(seriesOfIndex(name, ctx));
      return { name, label: shortName(name), change: indexChange(name, w, ctx)!, gap: gapOver(name, w, ctx)!, earlier: earlier == null || base == null ? null : earlier - base, won, weeks: at.length - 1 };
    })
    .sort((a, b) => b.gap - a.gap);
  const ahead = rows.filter((r) => r.gap > 0);
  const flipped = rows.filter((r) => r.earlier != null && Math.sign(r.earlier) !== Math.sign(r.gap));
  const both = rows.flatMap((r) => (r.earlier == null ? [] : [{ r, a: r.earlier, b: r.gap }]));
  const apart = (Math.max(...both.flatMap((p) => [p.a, p.b])) - Math.min(...both.flatMap((p) => [p.a, p.b]))) * 0.066;
  // the biggest changes first, without any so close to one already taken that the labels would overlap
  const turns = [...both]
    .sort((p, q) => Math.abs(q.b - q.a) - Math.abs(p.b - p.a))
    .reduce<typeof both>((taken, p) => (taken.length < 8 && taken.every((t) => Math.abs(t.a - p.a) >= apart && Math.abs(t.b - p.b) >= apart) ? [...taken, p] : taken), []);
  const steady = [...rows].sort((a, b) => b.won - a.won)[0];
  const [top, last] = [rows[0], rows[rows.length - 1]];
  return sectorCard(
    {
      kicker: 'Sectors against the Nifty 50',
      headline: `${ahead.length} of ${rows.length} sectors beat the ${NIFTY} ${overWords(w, ctx)}, led by ${top.label} (${pts(top.gap)})`,
      sub: `${last.label} trailed most (${pts(last.gap)}). The ${NIFTY} moved ${pct2(indexChange(NIFTY, w, ctx))}. Steadiest: ${steady.label}, ahead in ${steady.won} of the last ${steady.weeks} weeks.`,
      tone: 'blue',
      blocks: [
        ...askNotes(ask, 'Type a period: 1w, 1m, 3m, 6m or 1y.'),
        ...notes,
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + rows.length * 19,
          data: { unit: '', digits: 1, xLabel: `Points against the ${NIFTY}, ${w}`, yLabel: 'Sector', legend: ['Ahead', 'Behind'], items: rows.map((r) => ({ label: r.label, value: r1(r.gap), note: `${pct(r.change)} itself` })) },
          caption: `The change of each sector minus the change of the ${NIFTY}, since ${niceDate(start)}.`,
        },
        turns.length > 1 && {
          type: 'viz',
          viz: 'slope',
          height: 300,
          data: { leftLabel: `The ${w} before`, rightLabel: `Last ${w}`, unit: '', items: turns.map(({ r, a, b }) => ({ label: tick(r.name), a: r1(a), b: r1(b) })) },
          caption: `Gap to the ${NIFTY} in points, then and now. Shown are ${turns.length} sectors far enough apart to read; the table has all ${rows.length}.`,
        },
        {
          type: 'table',
          title: 'Is the lead steady?',
          headers: ['Sector', `Gap ${w}`, `The ${w} before`, 'Weeks ahead'],
          rows: rows.map((r) => ({ cells: [r.label, pts(r.gap), pts(r.earlier), `${r.won} of ${r.weeks}`], tones: ['blue', toneOf(r.gap), toneOf(r.earlier), ''], action: `/sectorpath ${r.label}`, highlight: flipped.includes(r) })),
        },
        { type: 'note', text: `"Weeks ahead" counts the last ${top.weeks} weeks in which the sector did better than the ${NIFTY}. ${flipped.length ? `Marked rows changed sides since the period before: ${listed(flipped.map((r) => r.label))}.` : 'No sector changed sides since the period before.'}` },
      ],
      summary: `${ahead.length} of ${rows.length} sectors beat the ${NIFTY} ${overWords(w, ctx)}. Best: ${listed(rows.slice(0, 3).map((r) => `${r.label} (${pts(r.gap)})`))}. Worst: ${last.label} (${pts(last.gap)}).`,
      pills: ['/sectorlead 1m', '/sectorlead 1y', '/rrg', `/sectorpath ${top.label}`, '/sectorbump'],
    },
    ctx,
  );
}

// ─── /sectorpath ────────────────────────────────────────────────────────────

function path(ask: Ask, ctx: RunContext): CardPayload {
  const sym = !ask.places.length && ask.unknown ? stocksIn(ask.unknown, ctx).symbols[0] : undefined;
  const home = sym ? homeOf(sym, ctx) : null;
  const place = ask.places[0] || home;
  const lead = home ? `${sym} is counted in ${home.industry ? `NSE's ${home.name} group` : `the ${home.name}`}. ` : '';
  if (!place) return pickSector(ask, ask.unknown ? `No NSE sector or index is called "${ask.unknown}"` : 'Which sector should be compared with the Nifty 50?', 'sectorpath', ctx);
  if (place.name === NIFTY) return pickSector(ask, `The ${NIFTY} is what sectors are compared with. Pick a sector`, 'sectorpath', ctx);
  if (!ctx.panel.indices[place.name]?.series) return pickSector(ask, `${lead}The past closes of the ${place.name} did not load. Pick another`, 'sectorpath', ctx);
  const name = place.name;
  const label = shortName(name);
  const { w, notes } = windowFrom(ask, ['1M', '3M', '6M', 'YTD', '1Y', '2Y', '3Y', 'MAX'], '1Y');
  const p = paired(name, ctx);
  const from = startOf(w, ctx);
  const start = Math.max(0, p.dates.findIndex((d) => d >= from));
  const rel = p.own.map((v, i) => r2(((v / p.own[start]) / (p.nifty[i] / p.nifty[start])) * 100));
  const mean50 = smaSeries(rel, 50);
  const now = rel[rel.length - 1];
  const change = (p.own[p.own.length - 1] / p.own[start] - 1) * 100;
  const market = (p.nifty[p.nifty.length - 1] / p.nifty[start] - 1) * 100;
  const gap = change - market;
  const ends = lastOfEach(p.dates, 'month').slice(-13);
  const months = ends.slice(1).map((i, k) => ({ month: p.dates[i].slice(0, 7), gap: (p.own[i] / p.own[ends[k]] - p.nifty[i] / p.nifty[ends[k]]) * 100 }));
  const won = months.filter((m) => m.gap > 0).length;
  const turn = turnOf(name, 13, ctx);
  const place4 = turn && placeOf(turn.tail[turn.tail.length - 1]);
  const windows: Window[] = ['1M', '3M', '6M', '1Y', '2Y', '3Y'];
  const monthName = (m: string) => niceDate(`${m}-01`).slice(2).trim();
  const words = gap >= 0 ? 'ahead of' : 'behind';
  const when = p.dates[start] > from ? `since ${niceDate(p.dates[start])}` : overWords(w, ctx);
  return sectorCard(
    {
      kicker: `${name} against the ${NIFTY}`,
      headline: `${name} is ${Math.abs(gap).toFixed(1)} points ${words} the ${NIFTY} ${when}`,
      sub: `${lead}${label} moved ${pct2(change)}, the ${NIFTY} ${pct2(market)}. It did better in ${won} of the last ${months.length} months${place4 ? `, and is now ${place4.toLowerCase()} on the rotation graph` : ''}.`,
      tone: gap >= 0 ? 'up' : 'down',
      blocks: [
        ...(home ? [] : askNotes(ask, 'Type one sector and a period, such as IT 6m.')),
        ...notes,
        {
          type: 'viz',
          viz: 'overlay',
          height: 240,
          data: { t: p.dates.slice(start), price: rel.slice(start), name: `${label} ÷ ${NIFTY}`, unit: '', yLabel: 'Starts at 100', xLabel: 'Date', lines: [{ name: '50-day average', color: 'saffron', v: mean50.slice(start) }], levels: [{ label: 'Level with the Nifty 50', short: 'Level', value: 100, color: 'muted', fit: true }] },
          caption: `A rising line means ${label} is doing better than the ${NIFTY}. It stood at ${now.toFixed(1)} on ${day(ctx)}, from 100 on ${niceDate(p.dates[start])}.`,
        },
        months.length > 0 && {
          type: 'viz',
          viz: 'netbars',
          height: 210,
          data: { unit: '', yLabel: 'Points', xLabel: 'Month', signed: true, items: months.map((m) => ({ label: monthName(m.month).slice(0, 3), value: r1(m.gap), note: monthName(m.month) })) },
          caption: `How far ${label} was ahead of or behind the ${NIFTY} in each month, ${monthName(months[0].month)} to ${monthName(months[months.length - 1].month)}, in points. The last month runs to ${day(ctx)}.`,
        },
        turn && {
          type: 'viz',
          viz: 'rrg',
          height: 290,
          data: { xLabel: 'Strength against the Nifty 50', yLabel: 'Momentum', centre: 100, points: [{ label: tick(name), tail: turn.tail, dates: turn.dates }] },
          caption: `Its path over 13 weeks. Right: it has been beating the ${NIFTY}. Up: that is growing. /rrg explains the two scales.`,
        },
        {
          type: 'table',
          title: 'Change by period, without dividends',
          headers: ['Period', label, NIFTY, 'Ahead or behind'],
          rows: windows.flatMap((x) => {
            const [a, b] = [indexChange(name, x, ctx), indexChange(NIFTY, x, ctx)];
            return a == null || b == null ? [] : [{ cells: [x, pct(a), pct(b), pts(a - b)], tones: ['', toneOf(a), toneOf(b), toneOf(a - b)], highlight: x === w }];
          }),
        },
      ],
      summary: `${lead}${name} moved ${pct2(change)} ${when} against ${pct2(market)} for the ${NIFTY}: ${Math.abs(gap).toFixed(1)} points ${words} it. It did better in ${won} of the last ${months.length} months.`,
      pills: [`/sector ${label}`, `/rrg ${label}`, '/sectorlead', `/sectorpath ${label} ${w === '3Y' ? '6m' : '3y'}`],
      index: name,
    },
    ctx,
  );
}
