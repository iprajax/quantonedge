/** What indices cost and pay, today and in each one's own past: P/E, price to net worth and dividend yield of every session since December 2023. */
import { indexDaysOf, type IndexDays } from '../../core/dataFiles';
import type { CardBlock, CardPayload } from '../../types';
import { level, num, pct, r2 } from '../format';
import { count, niceDate, NIFTY, subjectOf } from '../kit';
import { quantile, spanStart } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import {
  askNotes, barName, changeRow, close, day, GROUP_WORDS, groupOf, indexChange, indexRows, indicesIn, notAnIndex, oneDp, overWords, pct2, pickSector, r1,
  sectorCard, sectorNames, shortName, startOf, tick, times, trackedIndices, type Ask, type IndexGroup, type IndexRow, type Window,
} from './sectorKit';

export const GROUPS_TYPED = 'You can type a group: broad, sector, theme, strategy or all.';
const PE_MEANS = "P/E is the price for each rupee of the last year's profit, so a lower one is cheaper for today's profit, not a better buy by itself.";
/** Fewer sessions than this say nothing about what is usual. */
const ENOUGH = 60;
const SOURCE = (ctx: RunContext) => [`NSE index closes and valuations (${ctx.panel.asOf})`];

const by = (key: 'pe' | 'pb' | 'dy', up = true) => (a: IndexRow, b: IndexRow) => (up ? 1 : -1) * ((a.idx[key] ?? 0) - (b.idx[key] ?? 0));
const middle = (xs: number[]) => (xs.length ? quantile(xs, 0.5) : 0);
export const openIndex = (name: string) => `/sector ${name}`;

/** The name of the one index asked about, or the Nifty 50 with a note when none was typed. */
function oneIndex(ask: Ask): { name: string; notes: CardBlock[] } | null {
  const named = ask.places.find((p) => !p.industry)?.name;
  if (named) return { name: named, notes: askNotes(ask, 'Type an index, such as Nifty 50, bank or IT.') };
  return ask.unknown || ask.places.length ? null : { name: NIFTY, notes: [{ type: 'note', text: `No index was typed, so this is the ${NIFTY}. Type one, such as bank or IT.` }] };
}

export function noIndex(ask: Ask, id: string, ctx: RunContext): CardPayload {
  return pickSector(ask, notAnIndex(ask.unknown || ask.places[0].name, ctx), id, ctx);
}

/** The indices to rank: a typed group, or all of them. Names typed are ranked among their own group, highlighted. */
export function scope(ask: Ask, ctx: RunContext, fallback: IndexGroup | null): { names: string[]; words: string; picked: Set<string> } {
  const picked = new Set(ask.places.map((p) => p.name));
  const group = ask.all ? null : (ask.group ?? (ask.places[0] && !ask.places[0].industry ? groupOf(ask.places[0].name, ctx) : fallback));
  return { names: indicesIn(group, ctx), words: group ? `${GROUP_WORDS[group]} indices` : 'NSE share indices', picked };
}

// ─── Its own past ───────────────────────────────────────────────────────────

/** Where the last figure sits among all sessions that have one. */
export interface Standing {
  now: number;
  mid: number;
  lo: number;
  hi: number;
  /** Percent of the sessions with a lower figure. */
  above: number;
  sessions: number;
  from: string;
  all: number[];
}
export function standing(days: IndexDays | null, key: 'pe' | 'pb' | 'dy' | 'c'): Standing | null {
  const held = days?.[key].flatMap((v, i) => (v == null || (v <= 0 && key !== 'dy') ? [] : [{ v, d: days.dates[i] }])) || [];
  if (held.length < ENOUGH || held[held.length - 1].d !== days!.dates[days!.dates.length - 1]) return null;
  const all = held.map((h) => h.v);
  const now = all[all.length - 1];
  return { now, mid: middle(all), lo: Math.min(...all), hi: Math.max(...all), above: (all.filter((v) => v < now).length / all.length) * 100, sessions: all.length, from: held[0].d, all };
}

/** The last session up to a day, or -1 when the index began later. */
const sessionAt = (days: IndexDays, iso: string) => days.dates.filter((d) => d <= iso).length - 1;

async function pastOf(names: string[], ctx: RunContext): Promise<Map<string, IndexDays>> {
  const loaded = await Promise.all(names.map((n) => indexDaysOf(n, ctx.panel)));
  return new Map(names.flatMap((n, i) => (loaded[i] ? [[n, loaded[i]] as const] : [])));
}

const share = (v: number) => (v > 0 && v < 1 ? 'under 1' : v > 99 && v < 100 ? 'over 99' : v.toFixed(0));
const placed = (s: Standing) => (s.above === 0 ? `the lowest of ${count(s.sessions)} sessions since ${niceDate(s.from)}` : s.hi === s.now ? `the highest of ${count(s.sessions)} sessions since ${niceDate(s.from)}` : `higher than in ${share(s.above)}% of the ${count(s.sessions)} sessions since ${niceDate(s.from)}`);
const range = (label: string, s: Standing, digits = 1, suffix = '') => ({ label, lo: quantile(s.all, 0.05), q1: quantile(s.all, 0.25), med: s.mid, q3: quantile(s.all, 0.75), hi: quantile(s.all, 0.95), now: s.now, pct: s.above, digits, suffix, note: `${label}: ${s.now.toFixed(digits)}${suffix} now, middle ${s.mid.toFixed(digits)}${suffix}, from ${s.lo.toFixed(digits)} to ${s.hi.toFixed(digits)}` });
const RANGE_MEANS = 'Thin bar: where 9 of 10 sessions were. Thick bar: the middle half. Tick: the middle session. Dot: now, with the share of sessions below it.';

/** The line of a measure over time, with the band that held eight of ten sessions and the middle one. */
function lineOf(name: string, days: IndexDays, key: 'pe' | 'pb', s: Standing): CardBlock {
  const at = days.dates.map((_, i) => i).filter((i) => days[key][i] != null && days[key][i]! > 0);
  const what = key === 'pe' ? 'P/E' : 'P/B';
  return {
    type: 'viz',
    viz: 'overlay',
    height: 230,
    data: {
      t: at.map((i) => days.dates[i]), price: at.map((i) => days[key][i]), name: `${shortName(name)} ${what}`, unit: '', yLabel: what, xLabel: 'Date',
      band: { name: '8 of 10 sessions', lower: at.map(() => r2(quantile(s.all, 0.1))), upper: at.map(() => r2(quantile(s.all, 0.9))) }, levels: [{ label: 'Middle session', short: 'Mid', value: r2(s.mid), color: 'saffron' }],
    },
    caption: `${name}: its ${what} at each close from ${niceDate(s.from)} to ${niceDate(days.dates[days.dates.length - 1])}. Shaded: where 8 of 10 sessions were.`,
  };
}

function countsOf(name: string, s: Standing): CardBlock {
  const [lo, hi] = [quantile(s.all, 0.01), quantile(s.all, 0.99)];
  const wide = (hi - lo) / 16 || 1;
  const bins = Array.from({ length: 16 }, (_, i) => ({ x0: r2(lo + i * wide), x1: r2(lo + (i + 1) * wide), count: s.all.filter((v) => { const b = Math.min(15, Math.max(0, Math.floor((v - lo) / wide))); return b === i; }).length }));
  return { type: 'viz', viz: 'histogram', height: 190, data: { xUnit: '', xLabel: 'P/E', yLabel: 'Sessions', countLabel: 'sessions', bins, markers: [{ x: s.now, label: `Now ${s.now.toFixed(1)}`, color: 'saffron' }, { x: r2(s.mid), label: `Middle ${s.mid.toFixed(1)}`, color: 'muted' }] }, caption: `How many sessions ${name} closed at each P/E. The few beyond the ends are in the outer bars.` };
}

/** Level = profit × P/E, so the three lines show which of the two moved it. */
function splitLines(name: string, days: IndexDays): CardBlock[] {
  const at = days.dates.map((_, i) => i).filter((i) => days.pe[i] && days.c[i]);
  if (at.length < ENOUGH) return [];
  const rebased = (f: (i: number) => number) => at.map((i) => r2((f(i) / f(at[0])) * 100));
  return [{
    type: 'viz',
    viz: 'multiline',
    height: 220,
    data: { t: at.map((i) => days.dates[i]), base: 100, yLabel: 'Start = 100', xLabel: 'Date', series: [{ name: 'Level', color: 'blue', v: rebased((i) => days.c[i]) }, { name: 'Profit', color: 'green', v: rebased((i) => days.c[i] / days.pe[i]!) }, { name: 'P/E', color: 'saffron', v: rebased((i) => days.pe[i]!) }] },
    caption: `${name}: its level, the profit of its companies (level ÷ P/E) and its P/E, all set to 100 on ${niceDate(days.dates[at[0]])}. The profit also changes when companies join or leave the index.`,
  }];
}

interface Split {
  change: number;
  profit: number;
  pe: number;
}
/** A move since a day, split into the change of profit and the change of P/E. Null when no P/E is held for that day. */
export function splitSince(days: IndexDays | null | undefined, from: string): Split | null {
  if (!days) return null;
  const last = days.dates.length - 1;
  const first = sessionAt(days, from);
  if (first < 0 || !days.pe[first] || !days.pe[last]) return null;
  const change = days.c[last] / days.c[first];
  const pe = days.pe[last]! / days.pe[first]!;
  return { change: (change - 1) * 100, pe: (pe - 1) * 100, profit: (change / pe - 1) * 100 };
}
const SPLIT_MEANS = "An index moves when its companies earn more, or when buyers pay more for each rupee earned (a higher P/E). Profit here is the level divided by the P/E; it also changes when companies join or leave the index.";

// ─── /indexpe ───────────────────────────────────────────────────────────────

export async function indexPe(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const one = oneIndex(ask);
  if (!one) return noIndex(ask, 'indexpe', ctx);
  const { name, notes } = one;
  const idx = ctx.panel.indices[name];
  const group = groupOf(name, ctx);
  const peers = indexRows(indicesIn(group, ctx), ctx).filter((r) => r.idx.pe).sort(by('pe'));
  if (!idx.pe) {
    return sectorCard(
      {
        kicker: `${name} · P/E`,
        headline: `NSE publishes no P/E for ${name}`,
        sub: `${name === 'India VIX' ? 'It measures expected swings and holds no shares' : 'It does not hold shares with profits to compare the price with'}. It closed at ${close(idx)} (${pct2(idx.chg)}).`,
        tone: 'warn',
        blocks: [...notes, { type: 'table', title: 'Indices with a P/E', headers: ['Index', 'P/E'], rows: indexRows([NIFTY, 'Nifty Bank', 'Nifty Midcap 150', 'Nifty Smallcap 250'], ctx).map((r) => changeRow(r.name, [times(r.idx.pe)], `/indexpe ${r.name}`)) }],
        summary: `NSE publishes no P/E for ${name}.`,
        pills: ['/indexpe Nifty 50', '/indexval sector'],
        index: name,
      },
      ctx,
    );
  }
  const days = await indexDaysOf(name, ctx.panel);
  const s = standing(days, 'pe');
  const split = splitSince(days, startOf('1Y', ctx));
  const at = peers.findIndex((r) => r.name === name);
  const mid = middle(peers.map((r) => r.idx.pe!));
  const nifty = ctx.panel.indices[NIFTY].pe!;
  const near = peers.length > 16 ? peers.filter((_, i) => i < 4 || i >= peers.length - 4 || Math.abs(i - at) < 4) : peers;
  const history = s ? `That is ${placed(s)}; the middle session was at ${oneDp(s.mid)}.` : `NSE has given its P/E for too few sessions to say whether that is high or low for it.`;
  const year = split ? ` Over a year its level moved ${pct(split.change)}: profit ${pct(split.profit)}, P/E ${pct(split.pe)}.` : '';
  return sectorCard(
    {
      kicker: `${name} · P/E`,
      headline: `${name} P/E ${idx.pe.toFixed(2)}`,
      sub: `The price is ${oneDp(idx.pe)} times the last year's profit of its companies, at the close of ${niceDate(idx.date)}. ${history}${name === NIFTY ? '' : ` The ${NIFTY} is at ${oneDp(nifty)}.`}`,
      blocks: [
        ...notes,
        {
          type: 'kpis',
          items: [
            { label: 'P/E', value: times(idx.pe), sub: `${at + 1} of ${peers.length} ${GROUP_WORDS[group!]} indices, cheapest first` },
            ...(s ? [{ label: 'Middle session', value: times(s.mid), sub: `${oneDp(s.lo)} to ${oneDp(s.hi)} since ${niceDate(s.from)}` }] : []),
            { label: 'Profit for each ₹100', value: `₹${(100 / idx.pe).toFixed(2)}`, sub: 'A year, at the last close' },
            { label: 'P/B', value: times(idx.pb), sub: 'Price to net worth' },
            { label: 'Dividend yield', value: level(idx.dy, 2), sub: idx.dy ? `${Math.round(idx.dy * idx.pe)}% of the profit is paid out` : '' },
          ],
        },
        ...(s ? [lineOf(name, days!, 'pe', s), countsOf(name, s), ...splitLines(name, days!)] : []),
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + near.length * 18,
          data: { unit: 'x', digits: 1, xLabel: 'P/E', yLabel: 'Index', legend: [shortName(name), '', 'Others'], items: near.map((r) => ({ label: barName(r.name), value: r.idx.pe, tone: r.name === name ? 'up' : 'flat' })) },
          caption: `P/E of ${near.length < peers.length ? `${near.length} of the ${peers.length}` : `the ${peers.length}`} ${GROUP_WORDS[group!]} indices on ${day(ctx)}; the middle one is at ${oneDp(mid)}.`,
        },
        { type: 'note', text: `${PE_MEANS}${year}` },
      ],
      summary: `${name} had a P/E of ${idx.pe.toFixed(2)} on ${niceDate(idx.date)}: the price is ${oneDp(idx.pe)} times the last year's profit. ${history} P/B ${idx.pb?.toFixed(2) ?? '—'}, dividend yield ${level(idx.dy, 2)}.${year}`,
      pills: [`/indexrange ${name}`, '/indexval sector', '/indexmap', openIndex(name), ...(name === NIFTY ? ['/indexpe Nifty Bank'] : ['/indexpe Nifty 50'])],
      index: name,
      sources: SOURCE(ctx),
    },
    ctx,
  );
}

// ─── /indexval ──────────────────────────────────────────────────────────────

/** Ranks a group by P/E, and places the best-known ones in their own past. */
export async function valuations(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const { names, words, picked } = scope(ask, ctx, null);
  const rows = indexRows(names, ctx).filter((r) => r.idx.pe).sort(by('pe'));
  if (!rows.length) return valuations({ ...ask, all: true, short: `NSE gives no P/E for ${ask.places[0].name}.` }, ctx);
  const mid = middle(rows.map((r) => r.idx.pe!));
  const charted = rows.length > 24 ? [...rows.slice(0, 10), ...rows.slice(-10)] : rows;
  const shown = rows.length > 40 ? [...rows.slice(0, 15), ...rows.slice(-15)] : rows;
  const [low, high] = [rows[0], rows[rows.length - 1]];
  const known = new Set(trackedIndices(ctx).filter((n) => ['broad', 'sector'].includes(groupOf(n, ctx)!)));
  const looked = rows.length > 30 ? rows.filter((r) => known.has(r.name) || picked.has(r.name)).slice(0, 30) : rows;
  const past = await pastOf(looked.map((r) => r.name), ctx);
  const own = looked.flatMap((r) => { const s = standing(past.get(r.name) ?? null, 'pe'); return s ? [{ r, s }] : []; }).sort((a, b) => b.s.above - a.s.above);
  const [rich, cheap] = [own[0], own[own.length - 1]];
  const above = own.filter((o) => o.s.now > o.s.mid).length;
  const against = own.length > 1 ? ` Against its own past, ${rich.r.label} is dearest (higher than in ${share(rich.s.above)}% of its sessions) and ${cheap.r.label} cheapest (${share(cheap.s.above)}%).` : '';
  const marks: [string, number][] = [['2 years ago', 2], ['1 year ago', 1], ['3 months ago', 0.25]];
  const cells = own.map(({ r, s }) => { const d = past.get(r.name)!; const was = (back: number) => { const iso = new Date(Date.parse(ctx.panel.asOf) - back * 365.25 * 86_400_000).toISOString().slice(0, 10); const i = sessionAt(d, iso); return i < 0 || !d.pe[i] ? null : Math.round((d.pe[i]! / s.mid - 1) * 100); }; return [...marks.map(([, back]) => was(back)), Math.round((s.now / s.mid - 1) * 100)]; });
  const most = Math.max(10, ...cells.flat().map((v) => Math.abs(v ?? 0)));
  return sectorCard(
    {
      kicker: `P/E of ${words}`,
      headline: `${low.name} has the lowest P/E (${oneDp(low.idx.pe!)})`,
      sub: `${high.name} has the highest (${oneDp(high.idx.pe!)}). The middle of ${rows.length} ${words} is ${oneDp(mid)}, and the ${NIFTY} is at ${oneDp(ctx.panel.indices[NIFTY].pe!)}.${against}`,
      blocks: [
        ...askNotes(ask, GROUPS_TYPED),
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + charted.length * 18,
          data: { unit: 'x', digits: 1, xLabel: 'P/E', yLabel: 'Index', items: charted.map((r) => ({ label: barName(r.name), value: r.idx.pe, tone: 'flat' })) },
          caption: charted.length < rows.length ? `The 10 lowest and 10 highest P/Es of ${rows.length}.` : `All ${rows.length}, lowest P/E first.`,
        },
        ...(own.length > 1 ? [
          { type: 'viz' as const, viz: 'dotrange', height: 30 + own.length * 21, data: { lowLabel: 'Low', highLabel: 'High', rows: own.map(({ r, s }) => ({ ...range(r.label, s), label: tick(r.name) })) }, caption: `Each P/E in its own past, back to December 2023 where the index is that old; dearest for itself first. ${RANGE_MEANS}` },
          { type: 'viz' as const, viz: 'heatgrid', height: 60 + own.length * 21, data: { rows: own.map(({ r }) => tick(r.name)), cols: [...marks.map(([label]) => label), 'Now'], cells, min: -most, max: most, digits: 0, unit: '% against its middle P/E', xLabel: 'When', yLabel: 'Index' }, caption: 'How far each P/E was above or below the middle of its own sessions, in percent.' },
          { type: 'table' as const, title: `Dearest against its own past first: ${above} of ${own.length} are above their middle session`, headers: ['Index', 'P/E', 'Middle', 'Against it', 'Higher than'], rows: own.map(({ r, s }) => changeRow(r.label, [oneDp(s.now), oneDp(s.mid), pct((s.now / s.mid - 1) * 100, 0), `${share(s.above)}%`], `/indexpe ${r.name}`, picked.has(r.name))) },
        ] : []),
        {
          type: 'table',
          title: shown.length < rows.length ? `15 lowest and 15 highest of ${rows.length}` : `All ${rows.length}, lowest P/E first`,
          headers: ['Index', 'P/E', 'P/B', 'Dividend yield', '1Y'],
          rows: shown.map((r) => changeRow(r.label, [times(r.idx.pe), times(r.idx.pb), level(r.idx.dy, 2), r.snap?.r1y ?? null], `/indexpe ${r.name}`, picked.has(r.name))),
        },
        { type: 'note', text: `${PE_MEANS}${looked.length < rows.length ? ` The own past is shown for ${own.length} broad and sector indices; /indexpe shows it for any.` : ''}` },
      ],
      summary: `On ${day(ctx)}, ${low.name} had the lowest P/E of ${rows.length} ${words} (${oneDp(low.idx.pe!)}) and ${high.name} the highest (${oneDp(high.idx.pe!)}). The middle one is ${oneDp(mid)}.${against}`,
      pills: ['/indexval sector', '/indexval broad', '/indexpe Nifty 50', '/indexyield', '/sectorvalue'],
      sources: SOURCE(ctx),
    },
    ctx,
  );
}

// ─── /sectorvalue ───────────────────────────────────────────────────────────

/** What each sector costs, beside its own past, or one sector against the market. */
export async function sectorValue(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const named = ask.places.find((p) => !p.industry)?.name;
  if (!named && (ask.unknown || ask.places.length)) return noIndex(ask, 'sectorvalue', ctx);
  const rows = indexRows(sectorNames(ctx), ctx).filter((r) => r.idx.pe).sort(by('pe'));
  const nifty = ctx.panel.indices[NIFTY];
  const gap = (pe: number) => (pe / nifty.pe! - 1) * 100;
  // The Nifty 50 is what the sectors are measured against, so it gets its own P/E card.
  const mine = named && named !== NIFTY && ctx.panel.indices[named].pe ? indexRows([named], ctx)[0] : null;
  if (named && !mine) return indexPe(ask, ctx);
  const all = mine && !rows.some((r) => r.name === named) ? [...rows, mine].sort(by('pe')) : rows;
  const at = mine ? all.findIndex((r) => r.name === named) + 1 : 0;
  const past = await pastOf(all.map((r) => r.name), ctx);
  const stands = new Map(all.map((r) => [r.name, standing(past.get(r.name) ?? null, 'pe')]));
  const own = all.flatMap((r) => { const s = stands.get(r.name); return s ? [{ r, s, off: (s.now / s.mid - 1) * 100 }] : []; }).sort((a, b) => b.off - a.off);
  const moves = all.flatMap((r) => { const x = splitSince(past.get(r.name), startOf('1Y', ctx)); return x ? [{ r, ...x }] : []; });
  const [low, high] = [all[0], all[all.length - 1]];
  const mineAt = mine && stands.get(named!);
  const mineMove = mine && moves.find((m) => m.r.name === named);
  const headline = mine ? `${named} P/E ${oneDp(mine.idx.pe!)}, against ${oneDp(nifty.pe!)} for the ${NIFTY}` : `${low.label} costs least for its profit: P/E ${oneDp(low.idx.pe!)}`;
  const sub = mine
    ? `That is ${Math.abs(gap(mine.idx.pe!)).toFixed(0)}% ${gap(mine.idx.pe!) >= 0 ? 'above' : 'below'} the market, and number ${at} of ${all.length} sectors from the cheapest. ${mineAt ? `For itself it is ${placed(mineAt)}.` : ''}`.trim()
    : `${high.label} costs most (${oneDp(high.idx.pe!)}). The ${NIFTY} is at ${oneDp(nifty.pe!)}; ${all.filter((r) => r.idx.pe! < nifty.pe!).length} of ${all.length} sectors are below it.${own[0] ? ` Against its own past ${own[0].r.label} is dearest, ${pct(own[0].off, 0)} from its middle P/E.` : ''}`;
  return sectorCard(
    {
      kicker: 'What sectors cost',
      headline,
      sub,
      blocks: [
        ...askNotes(ask, 'Type one sector, such as IT or bank.'),
        ...(mine && mineAt ? [lineOf(named!, past.get(named!)!, 'pe', mineAt), ...splitLines(named!, past.get(named!)!)] : []),
        {
          type: 'viz',
          viz: 'netbars',
          height: 40 + all.length * 20,
          data: { unit: '', horizontal: true, color: 'blue', yLabel: 'Sector', xLabel: `P/E on ${day(ctx)}`, items: all.map((r) => ({ label: tick(r.name), value: r1(r.idx.pe!), note: `${pct(gap(r.idx.pe!), 0)} against the ${NIFTY}` })) },
          caption: `The price of each sector for every rupee of its last year's profit. The ${NIFTY} is at ${oneDp(nifty.pe!)}.`,
        },
        ...(own.length > 1 ? [{ type: 'viz' as const, viz: 'divbars', height: 56 + own.length * 18, data: { unit: '%', digits: 0, xLabel: 'P/E against its own middle session, %', yLabel: 'Sector', items: own.map(({ r, s, off }) => ({ label: tick(r.name), value: r1(off), tone: 'flat', note: `P/E ${oneDp(s.now)}, middle ${oneDp(s.mid)}, from ${oneDp(s.lo)} to ${oneDp(s.hi)}` })) }, caption: `How far each P/E is from the middle of its own sessions since December 2023, or since NSE began the index. Right: dearer than usual.` }] : []),
        ...(moves.length > 2 && !mine ? [{ type: 'viz' as const, viz: 'quadrant', height: 280, data: { xLabel: 'Change of profit, 1 year', yLabel: 'Change of P/E, 1 year', xUnit: '%', yUnit: '%', xMid: 0, yMid: 0, quads: ['LESS PROFIT, HIGHER P/E', 'BOTH UP', 'BOTH DOWN', 'MORE PROFIT, LOWER P/E'], points: moves.map((m) => ({ label: tick(m.r.name), x: r1(m.profit), y: r1(m.pe), note: `Level ${pct(m.change)} over the year` })) }, caption: 'What moved each sector over the past year: the profit of its companies (across) and the price paid for it (up).' }] : []),
        {
          type: 'table',
          title: 'Cheapest first (tap one for its P/E)',
          headers: ['Sector', 'P/E', 'Its middle', 'Higher than', 'P/B', '1Y'],
          rows: all.map((r) => { const s = stands.get(r.name); return changeRow(r.label, [times(r.idx.pe), s ? times(s.mid) : '—', s ? `${share(s.above)}%` : '—', times(r.idx.pb), r.snap?.r1y ?? null], `/sectorvalue ${r.label}`, r.name === named); }),
        },
        { type: 'note', text: `${PE_MEANS} “Higher than” is the share of the sector's own sessions with a lower P/E; a dash means NSE began the index too recently. Sectors differ in what is normal: a bank is usually judged by P/B.${mineMove ? ` Over a year its level moved ${pct(mineMove.change)}: profit ${pct(mineMove.profit)}, P/E ${pct(mineMove.pe)}.` : ''}` },
      ],
      summary: `${headline}. ${sub}`,
      pills: [...(mine ? [`/sector ${shortName(named!)}`, `/indexrange ${named}`, '/sectorvalue'] : [`/sectorvalue ${low.label}`, `/sectorvalue ${high.label}`]), '/indexval', '/sectorboard'],
      index: mine ? named : undefined,
      sources: SOURCE(ctx),
    },
    ctx,
  );
}

// ─── /indexmap ──────────────────────────────────────────────────────────────

/** A period's return against today's P/E, and how much of it came from profit. */
export async function priceMap(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const w: Window = ask.window && ask.window !== '1D' ? ask.window : '1Y';
  const group = ask.group;
  const tracked = trackedIndices(ctx).filter((n) => !group || groupOf(n, ctx) === group);
  const past = await pastOf(tracked, ctx);
  const from = startOf(w, ctx);
  const rows = indexRows(tracked, ctx).flatMap((r) => {
    const change = indexChange(r.name, w, ctx);
    return r.idx.pe && change != null ? [{ ...r, change, split: splitSince(past.get(r.name), from) }] : [];
  });
  const midPe = middle(rows.map((r) => r.idx.pe!));
  const midChange = middle(rows.map((r) => r.change));
  const picked = new Set(ask.places.map((p) => p.name));
  const corner = rows.filter((r) => r.change > midChange && r.idx.pe! < midPe).sort((a, b) => b.change - a.change);
  const dear = rows.filter((r) => r.change < midChange && r.idx.pe! > midPe).sort((a, b) => a.change - b.change);
  const sorted = [...rows].sort((a, b) => b.change - a.change);
  const split = rows.flatMap((r) => (r.split ? [{ ...r, split: r.split }] : []));
  const cheaper = split.filter((r) => r.split.pe < 0 && r.split.profit > 0).length;
  const splitSays = split.length ? ` In ${cheaper} of ${split.length} profit grew while the P/E fell.` : '';
  return sectorCard(
    {
      kicker: 'Return against P/E',
      headline: corner.length ? `${corner.length} of ${rows.length} indices did better than the middle one and cost less, led by ${corner[0].label}` : 'No index did better than the middle one while costing less',
      sub: `Of ${rows.length} indices, the middle one moved ${pct2(midChange)} ${overWords(w, ctx)} and has a P/E of ${oneDp(midPe)}.${splitSays}`,
      blocks: [
        ...askNotes(ask, `${GROUPS_TYPED} You can add a period such as 6m.`),
        {
          type: 'viz',
          viz: 'scatter',
          height: 290,
          data: {
            xLabel: 'P/E now', yLabel: `Change ${overWords(w, ctx)}`, xUnit: '', yUnit: '%', xZero: false,
            refs: [{ axis: 'x', value: r1(midPe), label: 'middle P/E' }],
            points: rows.map((r) => ({ label: tick(r.name), x: r2(r.idx.pe!), y: r2(r.change), color: corner.includes(r) ? 'green' : dear.includes(r) ? 'red' : 'blue' })),
          },
          caption: `Green: did better than the middle index and costs less than it. Red: did worse and costs more.`,
        },
        ...(split.length > 2 ? [{ type: 'viz' as const, viz: 'quadrant', height: 290, data: { xLabel: `Change of profit ${overWords(w, ctx)}`, yLabel: 'Change of P/E', xUnit: '%', yUnit: '%', xMid: 0, yMid: 0, quads: ['LESS PROFIT, HIGHER P/E', 'BOTH UP', 'BOTH DOWN', 'MORE PROFIT, LOWER P/E'], points: split.map((r) => ({ label: tick(r.name), x: r1(r.split.profit), y: r1(r.split.pe), color: r.change >= 0 ? 'green' : 'red', note: `Level ${pct(r.change)}` })) }, caption: `What moved each index ${overWords(w, ctx)}: the profit of its companies (across) and the price paid for it (up). Green: the index rose.` }] : []),
        {
          type: 'table',
          title: `All ${rows.length}, best return first`,
          headers: ['Index', w, 'From profit', 'From P/E', 'P/E'],
          rows: sorted.map((r) => changeRow(r.label, [r.change, r.split?.profit ?? null, r.split?.pe ?? null, times(r.idx.pe)], `/indexpe ${r.name}`, picked.has(r.name))),
        },
        { type: 'note', text: `${SPLIT_MEANS} Multiplied, the two give the return. ${PE_MEANS}` },
      ],
      summary: `Of ${rows.length} indices, ${corner.length} did better than the middle one ${overWords(w, ctx)} (${pct2(midChange)}) with a P/E below the middle (${oneDp(midPe)})${corner.length ? `: ${corner.slice(0, 4).map((r) => `${r.label} (${pct(r.change)}, P/E ${oneDp(r.idx.pe!)})`).join(', ')}` : ''}.${splitSays}`,
      pills: ['/indexval', '/indexladder 1y', '/indexpe Nifty 50', '/indexrisk'],
      sources: SOURCE(ctx),
    },
    ctx,
  );
}

// ─── /indexyield ────────────────────────────────────────────────────────────

export async function yields(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const { names, words, picked } = scope(ask, ctx, null);
  const rows = indexRows(names, ctx).filter((r) => r.idx.dy != null).sort(by('dy', false));
  if (!rows.length) return yields({ ...ask, all: true, short: `NSE gives no dividend yield for ${ask.places[0].name}.` }, ctx);
  const shown = rows.length > 40 ? rows.slice(0, 25) : rows;
  const mine = rows.filter((r) => picked.has(r.name) && !shown.includes(r));
  const top = rows[0];
  const nifty = ctx.panel.indices[NIFTY];
  const at = ask.places[0] ? rows.findIndex((r) => r.name === ask.places[0].name) : -1;
  const named = at >= 0 ? `${rows[at].name} pays ${level(rows[at].idx.dy, 2)}, number ${at + 1} of ${rows.length}. ` : '';
  const old = rows.filter((r) => r.snap && r.name !== NIFTY);
  const drawn = [...(at >= 0 ? [rows[at].name] : old.slice(0, 3).map((r) => r.name)).filter((n) => n !== NIFTY), NIFTY];
  const past = await pastOf(drawn, ctx);
  const longest = [...past.values()].sort((a, b) => b.dates.length - a.dates.length)[0]?.dates || [];
  const colors = ['green', 'saffron', 'violet'];
  const lines = drawn.flatMap((n, i) => { const d = past.get(n); if (!d) return []; const on = new Map(d.dates.map((x, k) => [x, d.dy[k]])); return [{ name: shortName(n), color: n === NIFTY ? 'blue' : colors[i], v: longest.map((x) => on.get(x) ?? null) }]; });
  const own = at >= 0 ? standing(past.get(rows[at].name) ?? null, 'dy') : null;
  return sectorCard(
    {
      kicker: 'Dividend yield of indices',
      headline: at >= 0 ? `${rows[at].name} pays ${level(rows[at].idx.dy, 2)} a year, number ${at + 1} of ${rows.length}` : `${top.name} pays most: ${level(top.idx.dy, 2)} a year`,
      sub: `${own ? `That is ${placed(own)}. ` : ''}${at >= 0 ? `${top.name} pays most, ${level(top.idx.dy, 2)}. ` : ''}The ${NIFTY} pays ${level(nifty.dy, 2)}. ${rows.length} ${words} are ranked by the dividends of the last 12 months against the last close (${day(ctx)}).`,
      blocks: [
        ...askNotes(ask, GROUPS_TYPED),
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + Math.min(15, rows.length) * 20,
          data: { unit: '', digits: 2, xLabel: 'Dividend yield (%)', yLabel: 'Index', items: rows.slice(0, 15).map((r) => ({ label: barName(r.name), value: r.idx.dy, tone: 'flat' })) },
          caption: `The ${Math.min(15, rows.length)} highest of ${rows.length}. A yield of 3 means ₹3 a year for every ₹100 at the last close.`,
        },
        ...(lines.length ? [{ type: 'viz' as const, viz: 'multiline', height: 220, data: { t: longest, yLabel: 'Dividend yield, %', xLabel: 'Date', series: lines }, caption: `Dividend yield at each close since ${niceDate(longest[0])}: ${at >= 0 ? 'the index typed' : 'the three highest with closes that far back'} and the ${NIFTY}.` }] : []),
        {
          type: 'table',
          title: shown.length < rows.length ? `The ${shown.length} highest of ${rows.length}` : `All ${rows.length}`,
          headers: ['Index', 'Dividend yield', 'Share of profit paid', 'P/E', '1Y'],
          rows: [...shown, ...mine].map((r) => changeRow(r.label, [level(r.idx.dy, 2), r.idx.pe ? `${Math.round(r.idx.dy! * r.idx.pe)}%` : '—', times(r.idx.pe), r.snap?.r1y ?? null], openIndex(r.name), picked.has(r.name))),
        },
        { type: 'note', text: 'A yield rises when prices fall, so a high one can be a warning. Trusts such as REITs and InvITs hand out most of what they earn, and more than 100% means they paid more than the profit they booked. The 1Y column leaves dividends out.' },
      ],
      summary: `${named}${top.name} has the highest dividend yield of ${rows.length} ${words}: ${level(top.idx.dy, 2)}, followed by ${rows.slice(1, 4).map((r) => `${r.name} (${level(r.idx.dy, 2)})`).join(', ')}. The ${NIFTY} pays ${level(nifty.dy, 2)}.`,
      pills: ['/indexyield sector', '/indexval', '/divyield', '/sector Nifty Dividend Opportunities 50'],
      sources: SOURCE(ctx),
    },
    ctx,
  );
}

// ─── /indexrange ────────────────────────────────────────────────────────────

/** 0 at the lowest close of the past year, 100 at the highest. */
export function place(r: IndexRow): number {
  const { last, hi52, lo52 } = r.snap!;
  return hi52! > lo52! ? ((last - lo52!) / (hi52! - lo52!)) * 100 : 50;
}

function rangeRow(label: string, closes: number[]) {
  const now = closes[closes.length - 1];
  return { label, lo: Math.min(...closes), q1: quantile(closes, 0.25), med: quantile(closes, 0.5), q3: quantile(closes, 0.75), hi: Math.max(...closes), now, pct: (closes.filter((c) => c < now).length / closes.length) * 100, digits: 0 };
}
const LEVEL_MEANS = 'Thin bar: lowest to highest close. Thick bar: the middle half of the days. Tick: the middle day. Dot: the last close, with the share of days that closed below it.';

export async function ranges(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const named = ask.places.find((p) => !p.industry)?.name;
  if (!named && (ask.unknown || ask.places.length)) return noIndex(ask, 'indexrange', ctx);
  return named ? rangeOfOne(named, ask, ctx) : rangesOfAll(ask, ctx);
}

function rangesOfAll(ask: Ask, ctx: RunContext): CardPayload {
  const rows = indexRows(trackedIndices(ctx), ctx).filter((r) => r.snap?.hi52 != null).sort((a, b) => place(b) - place(a));
  const [top, last] = [rows[0], rows[rows.length - 1]];
  const charted = rows.length > 20 ? [...rows.slice(0, 10), ...rows.slice(-10)] : rows;
  const year = (name: string) => {
    const s = subjectOf(name, ctx)!.series;
    return s.close.slice(spanStart(s.dates, '1Y') ?? 0);
  };
  return sectorCard(
    {
      kicker: 'Where indices sit in their 1-year range',
      headline: `${top.name} is highest in its 1-year range: ${Math.round(place(top))}% of the way from low to high`,
      sub: `${last.name} is lowest: ${Math.round(place(last))}% of the way up, ${last.snap!.distLo52!.toFixed(1)}% above its 1-year low. ${rows.length} leading indices are ranked.`,
      blocks: [
        ...askNotes(ask, 'Type an index for its own ranges.'),
        { type: 'viz', viz: 'dotrange', height: 30 + charted.length * 20, data: { lowLabel: '1-year low', highLabel: '1-year high', rows: charted.map((r) => rangeRow(r.label, year(r.name))) }, caption: `${LEVEL_MEANS}${charted.length < rows.length ? ` The 10 highest and 10 lowest of ${rows.length}.` : ''}` },
        {
          type: 'table',
          title: `All ${rows.length}, highest in the range first`,
          headers: ['Index', 'Close', 'From high', 'From low', 'In the range'],
          rows: rows.map((r) => changeRow(r.label, [close(r.idx), r.snap!.distHi52, r.snap!.distLo52, `${Math.round(place(r))}%`], `/indexrange ${r.name}`)),
        },
        { type: 'note', text: '0% is the lowest close of the past year and 100% the highest. Type an index, such as /indexrange Nifty Bank, for its 3-year range and its valuation.' },
      ],
      summary: `${top.name} is highest in its 1-year range of ${rows.length} indices, ${Math.abs(top.snap!.distHi52!).toFixed(1)}% below its high. ${last.name} is lowest in its range, ${Math.abs(last.snap!.distHi52!).toFixed(1)}% below its high.`,
      pills: [`/indexrange ${top.name}`, `/indexrange ${last.name}`, '/indexladder', '/indexrisk'],
    },
    ctx,
  );
}

async function rangeOfOne(named: string, ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const idx = ctx.panel.indices[named];
  const days = await indexDaysOf(named, ctx.panel);
  const { dates, close: closes } = subjectOf(named, ctx)?.series ?? { dates: days?.dates || [], close: days?.c || [] };
  const notes = askNotes(ask, 'Type one index, such as Nifty Bank or IT.');
  const value = `P/E ${times(idx.pe)}, P/B ${times(idx.pb)}, dividend yield ${level(idx.dy, 2)}`;
  const pills = [`/indexpe ${named}`, `/indexrisk ${named}`, openIndex(named), '/indexrange'];
  if (closes.length < ENOUGH) {
    return sectorCard(
      {
        kicker: `${named} · range`,
        headline: `${named} is too new for a range: ${count(closes.length)} ${closes.length === 1 ? 'close' : 'closes'} so far`,
        sub: `It closed at ${close(idx)} (${pct2(idx.chg)}). ${value}.`,
        tone: 'warn',
        blocks: notes,
        summary: `${named} is too new for a range. On ${niceDate(idx.date)} it closed at ${close(idx)}. ${value}.`,
        pills,
        index: named,
      },
      ctx,
    );
  }
  const year = closes.slice(spanStart(dates, '1Y') ?? 0);
  const [hi, lo, last] = [Math.max(...year), Math.min(...year), closes[closes.length - 1]];
  const whole = spanStart(dates, '1Y') != null;
  const spans: [string, number | null][] = [['1 year', spanStart(dates, '1Y')], ['2 years', spanStart(dates, '2Y')], ['3 years', spanStart(dates, '3Y')]];
  const held = spans.filter((s): s is [string, number] => s[1] != null);
  const rows = (held.length ? held : [[`since ${niceDate(dates[0])}`, 0] as [string, number]]).map(([label, from]) => rangeRow(label, closes.slice(from)));
  const main = rows[rows.length - 1];
  const over = held.length ? `in ${main.label}` : main.label;
  const costs = ([['P/E', 'pe', 1, ''], ['P/B', 'pb', 2, ''], ['Dividend yield', 'dy', 2, '%']] as const).flatMap(([label, key, digits, suffix]) => { const s = standing(days, key); return s ? [{ label, key, s, row: range(label, s, digits, suffix) }] : []; });
  const pb = costs.find((c) => c.key === 'pb');
  const pe = costs.find((c) => c.key === 'pe');
  const costSays = costs.length ? `Higher than in this share of its sessions: ${costs.map((c) => `${c.label} ${share(c.s.above)}%`).join(', ')}.` : 'NSE has given its valuation for too few sessions to place it.';
  return sectorCard(
    {
      kicker: `${named} · range`,
      headline: `${named} ${close(idx)}: higher than ${Math.round(main.pct)}% of days ${over}`,
      sub: `Its range over that time is ${num(main.lo)} to ${num(main.hi)}. ${value}. ${costSays}`,
      blocks: [
        ...notes,
        {
          type: 'kpis',
          items: [
            { label: 'Close', value: close(idx), change: idx.chg, sub: niceDate(idx.date) },
            { label: whole ? '1-year high' : 'Highest close', value: num(hi), sub: `${pct((last / hi - 1) * 100)} from it` },
            { label: whole ? '1-year low' : 'Lowest close', value: num(lo), sub: `${pct((last / lo - 1) * 100)} from it` },
            ...(idx.pe ? [{ label: 'P/E', value: times(idx.pe), sub: pe ? `middle session ${oneDp(pe.s.mid)}` : 'Price to profit' }] : []),
            ...(idx.pb ? [{ label: 'P/B', value: times(idx.pb), sub: pb ? `middle session ${oneDp(pb.s.mid)}` : 'Price to net worth' }] : []),
            ...(idx.dy ? [{ label: 'Dividend yield', value: level(idx.dy, 2), sub: 'Last 12 months' }] : []),
          ],
        },
        { type: 'viz', viz: 'dotrange', height: 44 + rows.length * 32, data: { lowLabel: 'Lowest', highLabel: 'Highest', rows }, caption: LEVEL_MEANS },
        ...(costs.length ? [{ type: 'viz' as const, viz: 'dotrange', height: 44 + costs.length * 32, data: { lowLabel: 'Low', highLabel: 'High', rows: costs.map((c) => c.row) }, caption: `What ${named} cost and paid, in its own past since ${niceDate(costs[0].s.from)}. ${RANGE_MEANS}` }] : []),
        ...(pb ? [lineOf(named, days!, 'pb', pb.s)] : []),
        { type: 'note', text: 'P/B is the price for each rupee of net worth, and P/E for each rupee of profit: low is cheaper. A dividend yield is the other way round, so a high one means a low price for what is paid out.' },
      ],
      summary: `${named} closed at ${close(idx)} on ${niceDate(idx.date)}, higher than ${Math.round(main.pct)}% of the days ${held.length ? `of the last ${main.label}` : main.label} (range ${num(main.lo)} to ${num(main.hi)}). ${value}. ${costSays}`,
      pills,
      index: named,
      sources: SOURCE(ctx),
    },
    ctx,
  );
}
