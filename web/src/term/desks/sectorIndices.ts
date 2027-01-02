/** What indices cost, pay and did: P/E, yield, returns, range and risk. Today's valuation figures come from NSE; their past values are held only in dated recordings. */
import type { CardBlock, CardPayload } from '../../types';
import { level, num, pct, r2, r4, toneOf } from '../format';
import { correlationOf, niceDate, NIFTY, subjectOf } from '../kit';
import { annualizedVol, dailyReturns, drawdownSeries, maxDrawdown, quantile, spanStart, type Span } from '../quantMath';
import { recordedCharts, recordedSection } from '../recorded';
import type { RunContext } from '../terminalEngine';
import {
  askNotes, barName, changeRow, close, day, GROUP_WORDS, groupOf, indexChange, indexRows, indicesIn, notAnIndex, oneDp, overWords, pct2, pickSector, r1,
  sectorCard, sectorNames, shortName, tick, times, trackedIndices, type Ask, type IndexGroup, type IndexRow, type Window,
} from './sectorKit';

const CARDS: Record<string, (ask: Ask, ctx: RunContext) => CardPayload | Promise<CardPayload>> = {
  indices: dayRanking, indexpe: indexPe, indexval: valuations, indexmap: priceMap, indexyield: yields, indexladder: ladder, indexrange: ranges, indexrisk: risks, sectorvalue: sectorValue,
};

export async function indexCard(id: string, ask: Ask, ctx: RunContext): Promise<CardPayload | null> {
  return (await CARDS[id]?.(ask, ctx)) ?? null;
}

const GROUPS_TYPED = 'You can type a group: broad, sector, theme, strategy or all.';
/** How the recorded sector chart shortens the names that `Nifty` and its label do not make. */
const RECORDED_AS: Record<string, string> = { 'Nifty Healthcare Index': 'Health', 'Nifty Financial Services': 'Fin Serv', 'Nifty Consumer Durables': 'Durables', 'Nifty Commodities': 'Commod.', 'Nifty Private Bank': 'Pvt Bank', 'Nifty Infrastructure': 'Infra' };

/** Where the P/E of an index stood in its own last three years on the day it was recorded, from the two recorded comparisons. Null when it is in neither. */
async function pastPe(name: string, ctx: RunContext): Promise<string | null> {
  for (const [id, key, cut] of [['indexval', name, /^(.*): ([\d.]+) .*?median ([\d.]+), 3-year low ([\d.]+), high ([\d.]+)/], ['sectorvalue', RECORDED_AS[name] || name.replace(/^Nifty /, ''), /^(.*): P\/E ([\d.]+) · median ([\d.]+) · range ([\d.]+)–([\d.]+)/]] as [string, string, RegExp][]) {
    for (const b of await recordedCharts(id, '', ctx)) {
      if (b.type !== 'viz') continue;
      const day = /\((\d{4}-\d\d-\d\d)\)/.exec(b.caption || '')?.[1];
      const list = (b.data.rows || b.data.items || []) as { label?: string; note?: string }[];
      const m = list.map((r) => cut.exec(id === 'indexval' ? r.note || '' : `${r.label}: ${r.note}`)).find((x) => x?.[1] === key);
      if (m && day) return `On ${niceDate(day)}, the last day its past was recorded here, the P/E was ${m[2]}; over the three years before that its middle was ${m[3]} and its range ${m[4]} to ${m[5]}.`;
    }
  }
  return null;
}

const PE_MEANS = "P/E is the price for each rupee of the last year's profit, so a lower one is cheaper for today's profit, not a better buy by itself.";

const by = (key: 'pe' | 'pb' | 'dy', up = true) => (a: IndexRow, b: IndexRow) => (up ? 1 : -1) * ((a.idx[key] ?? 0) - (b.idx[key] ?? 0));
const middle = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0;
};
const openIndex = (name: string) => `/sector ${name}`;

/** The name of the one index asked about, or the Nifty 50 with a note when none was typed. */
function oneIndex(ask: Ask, ctx: RunContext): { name: string; notes: CardBlock[] } | null {
  const named = ask.places.find((p) => !p.industry)?.name;
  if (named) return { name: named, notes: askNotes(ask, 'Type an index, such as Nifty 50, bank or IT.') };
  return ask.unknown || ask.places.length ? null : { name: NIFTY, notes: [{ type: 'note', text: `No index was typed, so this is the ${NIFTY}. Type one, such as bank or IT.` }] };
}

function noIndex(ask: Ask, id: string, ctx: RunContext): CardPayload {
  return pickSector(ask, notAnIndex(ask.unknown || ask.places[0].name, ctx), id, ctx);
}

/** The indices to rank: a typed group, or all of them. Names typed are ranked among their own group, highlighted. */
function scope(ask: Ask, ctx: RunContext, fallback: IndexGroup | null): { names: string[]; words: string; picked: Set<string> } {
  const picked = new Set(ask.places.map((p) => p.name));
  const group = ask.all ? null : (ask.group ?? (ask.places[0] && !ask.places[0].industry ? groupOf(ask.places[0].name, ctx) : fallback));
  return { names: indicesIn(group, ctx), words: group ? `${GROUP_WORDS[group]} indices` : 'NSE share indices', picked };
}

// ─── /indices ───────────────────────────────────────────────────────────────

function dayRanking(ask: Ask, ctx: RunContext): CardPayload {
  const w = ask.window || '1D';
  const { names, words, picked } = scope(ask, ctx, null);
  const rows = indexRows(names, ctx)
    .flatMap((r) => {
      const change = indexChange(r.name, w, ctx);
      return change == null ? [] : [{ ...r, change }];
    })
    .sort((a, b) => b.change - a.change);
  const rose = rows.filter((r) => r.change > 0).length;
  const fell = rows.filter((r) => r.change < 0).length;
  const short = rows.length > 40 ? [...rows.slice(0, 12), ...rows.slice(-12)] : rows;
  const charted = rows.length > 24 ? [...rows.slice(0, 10), ...rows.slice(-10)] : rows;
  const ranged = rows.filter((r) => r.snap?.hi52 != null).map((r) => ({ r, at: place(r) })).sort((a, b) => b.at - a.at);
  const [top, last] = [rows[0], rows[rows.length - 1]];
  const without = names.length - rows.length;
  return sectorCard(
    {
      kicker: ask.group || ask.places.length ? `NSE ${words}` : words,
      headline: `${rose} of ${rows.length} ${words} rose ${overWords(w, ctx)}`,
      sub: `Best: ${top.name} (${pct2(top.change)}). Worst: ${last.name} (${pct2(last.change)}). ${NIFTY} ${pct2(indexChange(NIFTY, w, ctx))}.`,
      tone: rose >= fell ? 'up' : 'down',
      blocks: [
        ...askNotes(ask, `${GROUPS_TYPED} You can add a period such as 1m or 1y.`),
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + charted.length * 18,
          data: { unit: '%', digits: 2, xLabel: `Change ${overWords(w, ctx)}`, yLabel: 'Index', legend: ['Rose', 'Fell'], items: charted.map((r) => ({ label: barName(r.name), value: r4(r.change) })) },
          caption: charted.length < rows.length ? `The 10 best and the 10 worst of ${rows.length}.` : `All ${rows.length}, best first.`,
        },
        {
          type: 'table',
          title: short.length < rows.length ? `The 12 best and 12 worst of ${rows.length} (type a group to see all of it)` : `All ${rows.length} (tap one to open it)`,
          headers: ['Index', 'Close', w === '1D' ? '1D' : w, 'P/E', 'In its 1-year range'],
          rows: short.map((r) => changeRow(r.label, [close(r.idx), pct2(r.change), times(r.idx.pe), r.snap?.hi52 != null ? `${Math.round(place(r))}%` : '—'], openIndex(r.name), picked.has(r.name))),
        },
        ranged.length > 2 && {
          type: 'viz',
          viz: 'bullet',
          height: 20 + Math.min(18, ranged.length) * 21,
          data: { max: 100, valueLabel: 'Place in the range', items: ranged.slice(0, 18).map(({ r, at }) => ({ label: tick(r.name), value: at, status: at >= 80 ? 'up' : at <= 20 ? 'down' : '', note: `Low ${num(r.snap!.lo52)}, high ${num(r.snap!.hi52)}` })) },
          caption: `Where each close sits between its lowest (0%) and highest (100%) close of the past year.${ranged.length > 18 ? ` The 18 highest of ${ranged.length}.` : ''}`,
        },
        { type: 'note', text: `${without > 0 ? `${without} more are not compared ${overWords(w, ctx)} in this list. ` : ''}A dash in the last column means this list has no year of closes of that index: /quote with its name opens them. Bond, futures, inverse and leveraged indices are left out: /indices bond lists the bond ones.` },
      ],
      summary: `${rose} of ${rows.length} ${words} rose ${overWords(w, ctx)} and ${fell} fell. Best was ${top.name} (${pct2(top.change)}), worst ${last.name} (${pct2(last.change)}).`,
      pills: ['/indices sectoral', '/indices broad', '/indices theme', '/indexladder', '/sectors'],
    },
    ctx,
  );
}

/** 0 at the lowest close of the past year, 100 at the highest. */
function place(r: IndexRow): number {
  const { last, hi52, lo52 } = r.snap!;
  return hi52! > lo52! ? ((last - lo52!) / (hi52! - lo52!)) * 100 : 50;
}

// ─── P/E ────────────────────────────────────────────────────────────────────

async function indexPe(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const one = oneIndex(ask, ctx);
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
  const at = peers.findIndex((r) => r.name === name);
  const mid = middle(peers.map((r) => r.idx.pe!));
  const nifty = ctx.panel.indices[NIFTY].pe!;
  const near = peers.length > 16 ? peers.filter((_, i) => i < 4 || i >= peers.length - 4 || Math.abs(i - at) < 4) : peers;
  const recording = await recordedSection('indexpe', name, `${name}: its P/E over 3 years`, ctx);
  const history = recording.length ? 'Its range over 3 years is in the dated charts below.' : (await pastPe(name, ctx)) || 'Its past P/E is not held here, so this cannot say whether that is high or low for this index.';
  return sectorCard(
    {
      kicker: `${name} · P/E`,
      headline: `${name} P/E ${idx.pe.toFixed(2)}`,
      sub: `The price is ${oneDp(idx.pe)} times the last year's profit of its companies, at the close of ${niceDate(idx.date)}. ${name === NIFTY ? '' : `The ${NIFTY} is at ${oneDp(nifty)}. `}${history}`,
      blocks: [
        ...notes,
        {
          type: 'kpis',
          items: [
            { label: 'P/E', value: times(idx.pe), sub: `${at + 1} of ${peers.length} ${GROUP_WORDS[group!]} indices, cheapest first` },
            { label: 'Profit for each ₹100', value: `₹${(100 / idx.pe).toFixed(2)}`, sub: 'A year, at the last close' },
            { label: 'P/B', value: times(idx.pb), sub: 'Price to net worth' },
            { label: 'Dividend yield', value: level(idx.dy, 2), sub: idx.dy ? `${Math.round(idx.dy * idx.pe)}% of the profit is paid out` : '' },
          ],
        },
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + near.length * 18,
          data: { unit: 'x', digits: 1, xLabel: 'P/E', yLabel: 'Index', legend: [shortName(name), '', 'Others'], items: near.map((r) => ({ label: barName(r.name), value: r.idx.pe, tone: r.name === name ? 'up' : 'flat' })) },
          caption: `P/E of ${near.length < peers.length ? `${near.length} of the ${peers.length}` : `the ${peers.length}`} ${GROUP_WORDS[group!]} indices on ${day(ctx)}; the middle one is at ${oneDp(mid)}.`,
        },
        ...recording,
        { type: 'note', text: PE_MEANS },
      ],
      summary: `${name} had a P/E of ${idx.pe.toFixed(2)} on ${niceDate(idx.date)}: the price is ${oneDp(idx.pe)} times the last year's profit. P/B ${idx.pb?.toFixed(2) ?? '—'}, dividend yield ${level(idx.dy, 2)}. ${history}`,
      pills: [`/indexrange ${name}`, '/indexval sector', '/indexmap', openIndex(name), ...(name === NIFTY ? ['/indexpe Nifty Bank'] : ['/indexpe Nifty 50'])],
      index: name,
    },
    ctx,
  );
}

/** Ranks a group by P/E, with P/B, yield and what the profit is worth. */
async function valuations(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const { names, words, picked } = scope(ask, ctx, null);
  const rows = indexRows(names, ctx).filter((r) => r.idx.pe).sort(by('pe'));
  if (!rows.length) return valuations({ ...ask, all: true, short: `NSE gives no P/E for ${ask.places[0].name}.` }, ctx);
  const mid = middle(rows.map((r) => r.idx.pe!));
  const charted = rows.length > 24 ? [...rows.slice(0, 10), ...rows.slice(-10)] : rows;
  const shown = rows.length > 40 ? [...rows.slice(0, 15), ...rows.slice(-15)] : rows;
  const [low, high] = [rows[0], rows[rows.length - 1]];
  const recording = !ask.places.length && !ask.group ? await recordedSection('indexval', '', 'Each P/E inside its own 3-year range', ctx) : [];
  return sectorCard(
    {
      kicker: `P/E of ${words}`,
      headline: `${low.name} has the lowest P/E (${oneDp(low.idx.pe!)})`,
      sub: `${high.name} has the highest (${oneDp(high.idx.pe!)}). The middle of ${rows.length} ${words} is ${oneDp(mid)}, and the ${NIFTY} is at ${oneDp(ctx.panel.indices[NIFTY].pe!)}.`,
      blocks: [
        ...askNotes(ask, GROUPS_TYPED),
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + charted.length * 18,
          data: { unit: 'x', digits: 1, xLabel: 'P/E', yLabel: 'Index', items: charted.map((r) => ({ label: barName(r.name), value: r.idx.pe, tone: 'flat' })) },
          caption: charted.length < rows.length ? `The 10 lowest and 10 highest P/Es of ${rows.length}.` : `All ${rows.length}, lowest P/E first.`,
        },
        {
          type: 'table',
          title: shown.length < rows.length ? `15 lowest and 15 highest of ${rows.length}` : `All ${rows.length}, lowest P/E first`,
          headers: ['Index', 'P/E', 'P/B', 'Dividend yield', '1Y'],
          rows: shown.map((r) => changeRow(r.label, [times(r.idx.pe), times(r.idx.pb), level(r.idx.dy, 2), r.snap?.r1y ?? null], `/indexpe ${r.name}`, picked.has(r.name))),
        },
        ...recording,
        { type: 'note', text: `${PE_MEANS} ${recording.length ? 'The recorded charts show where each P/E sat in its own past.' : 'Past P/Es are not held here, except in the dated charts of /indexval.'}` },
      ],
      summary: `On ${day(ctx)}, ${low.name} had the lowest P/E of ${rows.length} ${words} (${oneDp(low.idx.pe!)}) and ${high.name} the highest (${oneDp(high.idx.pe!)}). The middle one is ${oneDp(mid)}.`,
      pills: ['/indexval sector', '/indexval broad', '/indexpe Nifty 50', '/indexyield', '/sectorvalue'],
    },
    ctx,
  );
}

/** /sectorvalue: what each sector costs, or one sector against the market. */
async function sectorValue(ask: Ask, ctx: RunContext): Promise<CardPayload> {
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
  const recording = await recordedSection('sectorvalue', mine ? shortName(named!) : '', mine ? `${named}: its P/E and profits over 3 years` : 'Each sector against its own 3-year P/E', ctx);
  const [low, high] = [all[0], all[all.length - 1]];
  const past = recording.length ? 'The recorded charts compare each P/E with its own past.' : (mine && (await pastPe(named!, ctx))) || 'The past P/E of this sector is not held here.';
  const headline = mine ? `${named} P/E ${oneDp(mine.idx.pe!)}, against ${oneDp(nifty.pe!)} for the ${NIFTY}` : `${low.label} costs least for its profit: P/E ${oneDp(low.idx.pe!)}`;
  const sub = mine
    ? `That is ${Math.abs(gap(mine.idx.pe!)).toFixed(0)}% ${gap(mine.idx.pe!) >= 0 ? 'above' : 'below'} the market, and number ${at} of ${all.length} sectors from the cheapest.`
    : `${high.label} costs most (${oneDp(high.idx.pe!)}). The ${NIFTY} is at ${oneDp(nifty.pe!)}; ${all.filter((r) => r.idx.pe! < nifty.pe!).length} of ${all.length} sectors are below it.`;
  return sectorCard(
    {
      kicker: 'What sectors cost',
      headline,
      sub,
      blocks: [
        ...askNotes(ask, 'Type one sector, such as IT or bank.'),
        {
          type: 'viz',
          viz: 'netbars',
          height: 40 + all.length * 20,
          data: { unit: '', horizontal: true, color: 'blue', yLabel: 'Sector', xLabel: `P/E on ${day(ctx)}`, items: all.map((r) => ({ label: tick(r.name), value: r1(r.idx.pe!), note: `${pct(gap(r.idx.pe!), 0)} against the ${NIFTY}` })) },
          caption: `The price of each sector for every rupee of its last year's profit. The ${NIFTY} is at ${oneDp(nifty.pe!)}.`,
        },
        {
          type: 'table',
          title: 'Cheapest first (tap one for its P/E)',
          headers: ['Sector', 'P/E', 'Against Nifty 50', 'P/B', 'Dividend yield', '1Y'],
          rows: all.map((r) => changeRow(r.label, [times(r.idx.pe), `${Math.abs(gap(r.idx.pe!)).toFixed(0)}% ${gap(r.idx.pe!) >= 0 ? 'above' : 'below'}`, times(r.idx.pb), level(r.idx.dy, 2), r.snap?.r1y ?? null], `/sectorvalue ${r.label}`, r.name === named)),
        },
        ...recording,
        { type: 'note', text: `${PE_MEANS} Sectors differ in what is normal: a bank is usually judged by P/B. ${past}` },
      ],
      summary: `${headline}. ${sub}`,
      pills: [...(mine ? [`/sector ${shortName(named!)}`, `/indexrange ${named}`, '/sectorvalue'] : [`/sectorvalue ${low.label}`, `/sectorvalue ${high.label}`]), '/indexval', '/sectorboard'],
      index: mine ? named : undefined,
    },
    ctx,
  );
}

/** /indexmap: a year's return against today's P/E. */
async function priceMap(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const w: Window = ask.window && ask.window !== '1D' ? ask.window : '1Y';
  const group = ask.group;
  const rows = indexRows(trackedIndices(ctx).filter((n) => !group || groupOf(n, ctx) === group), ctx).flatMap((r) => {
    const change = indexChange(r.name, w, ctx);
    return r.idx.pe && change != null ? [{ ...r, change }] : [];
  });
  const midPe = middle(rows.map((r) => r.idx.pe!));
  const midChange = middle(rows.map((r) => r.change));
  const picked = new Set(ask.places.map((p) => p.name));
  const corner = rows.filter((r) => r.change > midChange && r.idx.pe! < midPe).sort((a, b) => b.change - a.change);
  const dear = rows.filter((r) => r.change < midChange && r.idx.pe! > midPe).sort((a, b) => a.change - b.change);
  const sorted = [...rows].sort((a, b) => b.change - a.change);
  const recording = !group && !picked.size && w === '1Y' ? await recordedSection('indexmap', '', 'A year’s move split into profit and P/E', ctx) : [];
  return sectorCard(
    {
      kicker: 'Return against P/E',
      headline: corner.length ? `${corner.length} of ${rows.length} indices did better than the middle one and cost less, led by ${corner[0].label}` : 'No index did better than the middle one while costing less',
      sub: `Of ${rows.length} indices, the middle one moved ${pct2(midChange)} ${overWords(w, ctx)} and has a P/E of ${oneDp(midPe)}.`,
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
        {
          type: 'table',
          title: `All ${rows.length}, best return first`,
          headers: ['Index', w, 'P/E', 'P/B'],
          rows: sorted.map((r) => changeRow(r.label, [r.change, times(r.idx.pe), times(r.idx.pb)], `/indexpe ${r.name}`, picked.has(r.name))),
        },
        ...recording,
        { type: 'note', text: `Only the ${trackedIndices(ctx).length} main indices are placed. ${PE_MEANS} Which part of a move came from profit needs the P/E at the start, which is held only in the dated charts${recording.length ? ' above' : ' of /indexmap'}.` },
      ],
      summary: `Of ${rows.length} indices, ${corner.length} did better than the middle one ${overWords(w, ctx)} (${pct2(midChange)}) with a P/E below the middle (${oneDp(midPe)})${corner.length ? `: ${corner.slice(0, 4).map((r) => `${r.label} (${pct(r.change)}, P/E ${oneDp(r.idx.pe!)})`).join(', ')}` : ''}.`,
      pills: ['/indexval', '/indexladder 1y', '/indexpe Nifty 50', '/indexrisk'],
    },
    ctx,
  );
}

// ─── /indexyield ────────────────────────────────────────────────────────────

async function yields(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const { names, words, picked } = scope(ask, ctx, null);
  const rows = indexRows(names, ctx).filter((r) => r.idx.dy != null).sort(by('dy', false));
  if (!rows.length) return yields({ ...ask, all: true, short: `NSE gives no dividend yield for ${ask.places[0].name}.` }, ctx);
  const shown = rows.length > 40 ? rows.slice(0, 25) : rows;
  const mine = rows.filter((r) => picked.has(r.name) && !shown.includes(r));
  const top = rows[0];
  const nifty = ctx.panel.indices[NIFTY];
  const at = ask.places[0] ? rows.findIndex((r) => r.name === ask.places[0].name) : -1;
  const named = at >= 0 ? `${rows[at].name} pays ${level(rows[at].idx.dy, 2)}, number ${at + 1} of ${rows.length}. ` : '';
  const recording = !ask.group && !picked.size ? await recordedSection('indexyield', '', 'Past dividend yields of the highest payers', ctx, (v) => v === 'multiline') : [];
  return sectorCard(
    {
      kicker: 'Dividend yield of indices',
      headline: `${top.name} pays most: ${level(top.idx.dy, 2)} a year`,
      sub: `${named}The ${NIFTY} pays ${level(nifty.dy, 2)}. ${rows.length} ${words} are ranked by the dividends of the last 12 months against the last close (${day(ctx)}).`,
      blocks: [
        ...askNotes(ask, GROUPS_TYPED),
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + Math.min(15, rows.length) * 20,
          data: { unit: '', digits: 2, xLabel: 'Dividend yield (%)', yLabel: 'Index', items: rows.slice(0, 15).map((r) => ({ label: barName(r.name), value: r.idx.dy, tone: 'flat' })) },
          caption: `The ${Math.min(15, rows.length)} highest of ${rows.length}. A yield of 3 means ₹3 a year for every ₹100 at the last close.`,
        },
        {
          type: 'table',
          title: shown.length < rows.length ? `The ${shown.length} highest of ${rows.length}` : `All ${rows.length}`,
          headers: ['Index', 'Dividend yield', 'Share of profit paid', 'P/E', '1Y'],
          rows: [...shown, ...mine].map((r) => changeRow(r.label, [level(r.idx.dy, 2), r.idx.pe ? `${Math.round(r.idx.dy! * r.idx.pe)}%` : '—', times(r.idx.pe), r.snap?.r1y ?? null], openIndex(r.name), picked.has(r.name))),
        },
        ...recording,
        { type: 'note', text: 'A yield rises when prices fall, so a high one can be a warning. Trusts such as REITs and InvITs hand out most of what they earn, and more than 100% means they paid more than the profit they booked. The 1Y column leaves dividends out.' },
      ],
      summary: `${named}${top.name} has the highest dividend yield of ${rows.length} ${words}: ${level(top.idx.dy, 2)}, followed by ${rows.slice(1, 4).map((r) => `${r.name} (${level(r.idx.dy, 2)})`).join(', ')}. The ${NIFTY} pays ${level(nifty.dy, 2)}.`,
      pills: ['/indexyield sector', '/indexval', '/divyield', '/sector Nifty Dividend Opportunities 50'],
    },
    ctx,
  );
}

// ─── /indexladder ───────────────────────────────────────────────────────────

function ladder(ask: Ask, ctx: RunContext): CardPayload {
  const w = ask.window && ask.window !== '1D' ? ask.window : ask.window === '1D' ? '1D' : '3M';
  const shown: Window[] = ['1M', '3M', '1Y'];
  const periods: Window[] = shown.includes(w) ? shown : [w, ...shown];
  const group = ask.group;
  const rows = trackedIndices(ctx)
    .filter((n) => !group || groupOf(n, ctx) === group)
    .flatMap((name) => {
      const values = periods.map((p) => indexChange(name, p, ctx));
      const rank = values[periods.indexOf(w)];
      return rank == null ? [] : [{ name, label: shortName(name), values, rank }];
    })
    .sort((a, b) => b.rank - a.rank);
  const total = indicesIn(group, ctx).length;
  const at = rows.findIndex((r) => r.name === NIFTY);
  const picked = new Set(ask.places.map((p) => p.name));
  const ends = rows.length > 6 ? [...rows.slice(0, 3), ...rows.slice(-3)] : rows;
  const spark = w === '1D' || w === '1W' ? '3M' : w;
  const [top, last] = [rows[0], rows[rows.length - 1]];
  return sectorCard(
    {
      kicker: `Indices ranked by return ${w === '1D' ? 'of the day' : overWords(w, ctx)}`,
      headline: `${top.name} did best: ${pct2(top.rank)} ${overWords(w, ctx)}`,
      sub: `${last.name} did worst of ${rows.length} (${pct2(last.rank)}).${at >= 0 ? ` The ${NIFTY} is number ${at + 1} with ${pct2(rows[at].rank)}.` : ''}`,
      tone: toneOf(top.rank) || 'blue',
      blocks: [
        ...askNotes(ask, 'Type a period to rank by: 1w, 1m, 3m, 6m, 1y, 2y or 3y.'),
        {
          type: 'viz',
          viz: 'rankdots',
          height: 54 + rows.length * 17,
          data: { unit: '%', xLabel: 'Change', periods, sortBy: periods.indexOf(w), rows: rows.map((r) => ({ label: barName(r.name, 14), values: r.values.map((v) => (v == null ? null : r1(v))) })) },
          caption: `Each row is one index, ranked by its change ${overWords(w, ctx)}; the other dots are the other periods.`,
        },
        {
          type: 'viz',
          viz: 'sparkgrid',
          height: 250,
          data: {
            cols: 2,
            items: ends.map((r) => {
              const s = subjectOf(r.name, ctx)!.series;
              const from = spark === 'MAX' ? 0 : spark === 'YTD' ? Math.max(0, s.dates.findIndex((d) => d >= `${s.dates[s.dates.length - 1].slice(0, 4)}-01-01`) - 20) : (spanStart(s.dates, spark as Span) ?? 0);
              return { label: barName(r.name, 14), t: s.dates.slice(from), v: s.close.slice(from), digits: 0, change: r1(r.rank), changeLabel: w };
            }),
          },
          caption: `How the three best and three worst got there.`,
        },
        {
          type: 'table',
          title: `${rows.length} indices ranked (tap one to open it)`,
          headers: ['#', 'Index', ...periods],
          rows: rows.map((r, i) => ({ cells: [String(i + 1), r.label, ...r.values.map((v) => pct(v))], tones: ['', 'blue', ...r.values.map((v) => toneOf(v))], action: openIndex(r.name), highlight: r.name === NIFTY || picked.has(r.name) })),
        },
        { type: 'note', text: `${rows.length} of ${total} ${group ? GROUP_WORDS[group] : 'NSE share'} indices are ranked, the main ones. /returns with the name of another shows its change. Changes leave out dividends. 1M and 3M count 21 and 63 sessions; a year goes by the calendar.` },
      ],
      summary: `${top.name} did best of ${rows.length} indices ${overWords(w, ctx)} (${pct2(top.rank)}), then ${rows.slice(1, 4).map((r) => `${r.name} ${pct2(r.rank)}`).join(', ')}. Worst was ${last.name} (${pct2(last.rank)}).`,
      pills: ['/indexladder 1m', '/indexladder 1y', '/sectorlead', '/indexrisk', openIndex(top.name)],
    },
    ctx,
  );
}

// ─── /indexrange ────────────────────────────────────────────────────────────

/** The share of closes below the last one, in %. */
function percentile(closes: number[]): number {
  const last = closes[closes.length - 1];
  return (closes.filter((c) => c < last).length / closes.length) * 100;
}


function rangeRow(label: string, closes: number[]) {
  const s = [...closes].sort((a, b) => a - b);
  return { label, lo: s[0], q1: quantile(s, 0.25), med: quantile(s, 0.5), q3: quantile(s, 0.75), hi: s[s.length - 1], now: closes[closes.length - 1], pct: percentile(closes), digits: 0 };
}

async function ranges(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const named = ask.places.find((p) => !p.industry)?.name;
  if (!named && (ask.unknown || ask.places.length)) return noIndex(ask, 'indexrange', ctx);
  const caption = 'Thin bar: lowest to highest close. Thick bar: the middle half of the days. Tick: the middle day. Dot: the last close, with the share of days that closed below it.';
  if (!named) {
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
        sub: `${last.name} is lowest: ${Math.round(place(last))}% of the way up, ${last.snap!.distLo52!.toFixed(1)}% above its 1-year low. ${rows.length} main indices are ranked.`,
        blocks: [
          ...askNotes(ask, 'Type an index for its own ranges.'),
          { type: 'viz', viz: 'dotrange', height: 30 + charted.length * 20, data: { lowLabel: '1-year low', highLabel: '1-year high', rows: charted.map((r) => ({ ...rangeRow(r.label, year(r.name)), label: r.label })) }, caption: `${caption}${charted.length < rows.length ? ` The 10 highest and 10 lowest of ${rows.length}.` : ''}` },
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
  const idx = ctx.panel.indices[named];
  const s = subjectOf(named, ctx);
  const recording = await recordedSection('indexrange', named, `${named}: P/E, P/B and yield over 3 years`, ctx);
  const notes = askNotes(ask, 'Type one index, such as Nifty Bank or IT.');
  const value = `P/E ${times(idx.pe)}, P/B ${times(idx.pb)}, dividend yield ${level(idx.dy, 2)}`;
  const facts: CardBlock = {
    type: 'kpis',
    items: [
      { label: 'Close', value: close(idx), change: idx.chg, sub: niceDate(idx.date) },
      ...(s?.snap.hi52 != null ? [{ label: '1-year high', value: num(s.snap.hi52), sub: `${pct(s.snap.distHi52)} from it` }, { label: '1-year low', value: num(s.snap.lo52), sub: `${pct(s.snap.distLo52)} from it` }] : []),
      ...(idx.pe ? [{ label: 'P/E', value: times(idx.pe), sub: `${level(100 / idx.pe, 2)} earnings yield` }] : []),
      ...(idx.pb ? [{ label: 'P/B', value: times(idx.pb), sub: 'Price to net worth' }] : []),
      ...(idx.dy ? [{ label: 'Dividend yield', value: level(idx.dy, 2), sub: 'Last 12 months' }] : []),
    ],
  };
  const pills = [`/indexpe ${named}`, `/indexrisk ${named}`, openIndex(named), '/indexrange'];
  if (!s) {
    return sectorCard(
      {
        kicker: `${named} · range`,
        headline: `${named}: its past closes are not held here, so its range is not known`,
        sub: `It closed at ${close(idx)} (${pct2(idx.chg)}). ${value}.`,
        tone: 'warn',
        blocks: [...notes, facts, { type: 'note', text: `Ranges are known for ${trackedIndices(ctx).length} indices: see /indexrange.` }],
        summary: `The range of ${named} is not known: its past closes are not held here. On ${niceDate(idx.date)} it closed at ${close(idx)}. ${value}.`,
        pills,
        index: named,
      },
      ctx,
    );
  }
  const { dates, close: closes } = s.series;
  const spans: [string, number | null][] = [['1 year', spanStart(dates, '1Y')], ['2 years', spanStart(dates, '2Y')], ['3 years', spanStart(dates, '3Y')]];
  if (spans[0][1] == null) spans.unshift([`${dates.length} sessions`, 0]);
  const rows = spans.flatMap(([label, from]) => (from == null ? [] : [rangeRow(label, closes.slice(from))]));
  const main = rows[rows.length - 1];
  const past = recording.length ? null : await pastPe(named, ctx);
  return sectorCard(
    {
      kicker: `${named} · range`,
      headline: `${named} ${close(idx)}: higher than ${Math.round(main.pct)}% of days in ${spans[rows.length - 1][0]}`,
      sub: `Its range over that time is ${num(main.lo)} to ${num(main.hi)}. ${value}.`,
      blocks: [
        ...notes,
        facts,
        { type: 'viz', viz: 'dotrange', height: 44 + rows.length * 32, data: { lowLabel: 'Lowest', highLabel: 'Highest', rows }, caption },
        ...recording,
        { type: 'note', text: recording.length ? "The level is the last close. The ranges of P/E, P/B and yield come from the recording, as their past values are not in the daily data." : past ? `${past} Past P/B and dividend yield are not held here for ${named}.` : `The past values of P/E, P/B and dividend yield are not held here for ${named}, so only its level is placed in a range.` },
      ],
      summary: `${named} closed at ${close(idx)} on ${niceDate(idx.date)}, higher than ${Math.round(main.pct)}% of the days of the last ${spans[rows.length - 1][0]} (range ${num(main.lo)} to ${num(main.hi)}). ${value}.`,
      pills,
      index: named,
    },
    ctx,
  );
}

// ─── /indexrisk ─────────────────────────────────────────────────────────────

/** Each fall of an index from a high to the next time it was back there, deepest first. */
function falls(dates: string[], dd: number[]): { depth: number; peak: string; low: string; back: string | null }[] {
  const out: { depth: number; peak: string; low: string; back: string | null }[] = [];
  let peak = 0;
  let low = -1;
  dd.forEach((v, i) => {
    if (v < 0) {
      if (low < 0 || v < dd[low]) low = i;
      return;
    }
    if (low >= 0) out.push({ depth: dd[low], peak: dates[peak], low: dates[low], back: dates[i] });
    peak = i;
    low = -1;
  });
  if (low >= 0) out.push({ depth: dd[low], peak: dates[peak], low: dates[low], back: null });
  return out.sort((a, b) => a.depth - b.depth);
}

function risks(ask: Ask, ctx: RunContext): CardPayload {
  const named = ask.places.find((p) => !p.industry)?.name;
  if (!named && (ask.unknown || ask.places.length)) return noIndex(ask, 'indexrisk', ctx);
  return named ? riskOfOne(named, ask, ctx) : riskOfAll(ask, ctx);
}

const SWING = "Yearly swing is the volatility: how widely the daily moves spread, scaled to a year. A bigger number means a rougher ride.";

function riskOfAll(ask: Ask, ctx: RunContext): CardPayload {
  const rows = trackedIndices(ctx)
    .filter((n) => !ask.group || groupOf(n, ctx) === ask.group)
    .flatMap((name) => {
      const s = subjectOf(name, ctx);
      return s?.snap.volAnn != null && s.snap.r1y != null ? [{ name, label: shortName(name), vol: s.snap.volAnn, r1y: s.snap.r1y, year: s.snap.maxDd, worst: maxDrawdown(s.series.close), off: (s.snap.last / Math.max(...s.series.close) - 1) * 100 }] : [];
    })
    .sort((a, b) => a.worst - b.worst);
  const wild = [...rows].sort((a, b) => b.vol - a.vol);
  const nifty = rows.find((r) => r.name === NIFTY);
  const charted = rows.length > 20 ? [...rows.slice(0, 12), ...rows.slice(-8)] : rows;
  const since = niceDate(ctx.panel.dates[0]);
  return sectorCard(
    {
      kicker: 'Risk of NSE indices',
      headline: `${rows[0].name} fell furthest from a high: ${pct(rows[0].worst)}`,
      sub: `That is the deepest fall of ${rows.length} indices since ${since}.${nifty ? ` The ${NIFTY} fell ${pct(nifty.worst)} at worst.` : ''} ${wild[0].name} had the widest daily moves of the past year (yearly swing ${level(wild[0].vol)}).`,
      tone: 'down',
      blocks: [
        ...askNotes(ask, 'Type an index, such as Nifty Bank, for its own falls.'),
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + charted.length * 18,
          data: { unit: '%', digits: 1, xLabel: `Deepest fall from a high since ${since}`, yLabel: 'Index', items: charted.map((r) => ({ label: barName(r.name), value: r1(r.worst), note: `Yearly swing ${level(r.vol)}` })) },
          caption: charted.length < rows.length ? `The 12 deepest and 8 shallowest falls of ${rows.length} indices.` : `All ${rows.length}, deepest fall first.`,
        },
        {
          type: 'viz',
          viz: 'scatter',
          height: 280,
          data: { xLabel: 'Yearly swing', yLabel: '1-year change', xUnit: '%', yUnit: '%', xZero: false, points: rows.map((r) => ({ label: tick(r.name), x: r1(r.vol), y: r1(r.r1y), color: r.r1y >= 0 ? 'green' : 'red' })) },
          caption: 'Further right: rougher daily moves over the past year. Higher: a better year.',
        },
        {
          type: 'table',
          title: `All ${rows.length}, deepest fall first (tap one for its own falls)`,
          headers: ['Index', 'Deepest fall', 'Past year', 'From its high now', 'Yearly swing', '1Y'],
          rows: rows.map((r) => changeRow(r.label, [r.worst, r.year, r.off, level(r.vol), r.r1y], `/indexrisk ${r.name}`, r.name === NIFTY)),
        },
        { type: 'note', text: `${SWING} Falls are measured on closes since ${since}; worse ones before that are not counted.` },
      ],
      summary: `Since ${since}, ${rows[0].name} had the deepest fall from a high of ${rows.length} indices (${pct(rows[0].worst)}), then ${rows.slice(1, 3).map((r) => `${r.name} (${pct(r.worst)})`).join(' and ')}.${nifty ? ` The ${NIFTY}: ${pct(nifty.worst)}, yearly swing ${level(nifty.vol)}.` : ''}`,
      pills: ['/indexrisk Nifty 50', `/indexrisk ${rows[0].name}`, '/indexladder 1y', '/indexrange'],
    },
    ctx,
  );
}

function riskOfOne(name: string, ask: Ask, ctx: RunContext): CardPayload {
  const s = subjectOf(name, ctx);
  const idx = ctx.panel.indices[name];
  const notes = askNotes(ask, 'Type one index, such as Nifty Bank or IT.');
  if (!s || name === 'India VIX') {
    return sectorCard(
      {
        kicker: `${name} · risk`,
        headline: s ? 'The India VIX is a measure of risk itself' : `${name}: its past closes are not held here, so its risk is not known`,
        sub: s ? `It was ${close(idx)} on ${niceDate(idx.date)}: option prices allow for about ${(idx.close / Math.sqrt(12)).toFixed(1)}% either way in the Nifty 50 over a month.` : `It closed at ${close(idx)} (${pct2(idx.chg)}) on ${niceDate(idx.date)}.`,
        tone: 'warn',
        blocks: [...notes, { type: 'note', text: `Risk figures are known for ${trackedIndices(ctx).length} indices: see /indexrisk.` }],
        summary: s ? `The India VIX was ${close(idx)} on ${niceDate(idx.date)}.` : `The risk of ${name} is not known here, because its past closes are not held.`,
        pills: [s ? '/vix' : '/indexrisk', '/indexrisk Nifty 50'],
        index: name,
      },
      ctx,
    );
  }
  const { dates, close: closes } = s.series;
  const dd = drawdownSeries(closes);
  const list = falls(dates, dd);
  const worst = list[0];
  const nifty = subjectOf(NIFTY, ctx)!;
  const rolling = (c: number[]) => c.map((_, i) => (i < 60 ? null : r1(annualizedVol(dailyReturns(c.slice(i - 60, i + 1))))));
  const from = Math.max(60, spanStart(dates, '2Y') ?? 60);
  const other = new Map(nifty.series.dates.map((d, i) => [d, rolling(nifty.series.close)[i]]));
  const own = rolling(closes);
  const now = dd[dd.length - 1];
  const together = name === NIFTY ? null : correlationOf(s.series, nifty.series);
  const daily = dailyReturns(closes.slice(spanStart(dates, '1Y') ?? 0));
  const badDay = Math.min(...daily) * 100;
  return sectorCard(
    {
      kicker: `${name} · risk`,
      headline: `${name} fell ${Math.abs(worst.depth).toFixed(1)}% at worst since ${niceDate(dates[0])}`,
      sub: `From its high on ${niceDate(worst.peak)} to ${niceDate(worst.low)}${worst.back ? `, and back to that high by ${niceDate(worst.back)}` : ', and it is not back to that high yet'}. It is now ${now < 0 ? `${Math.abs(now).toFixed(1)}% below its highest close` : 'at its highest close'}.`,
      tone: 'down',
      blocks: [
        ...notes,
        {
          type: 'kpis',
          items: [
            { label: 'Yearly swing', value: level(s.snap.volAnn), sub: name === NIFTY ? 'Past year' : `${NIFTY} ${level(nifty.snap.volAnn)}` },
            { label: 'Worst fall, past year', value: pct(s.snap.maxDd), sub: 'From a high, on closes' },
            { label: 'Worst day, past year', value: pct2(badDay), sub: `${daily.filter((r) => r <= -0.02).length} days of −2% or more` },
            { label: '1-year change', value: pct(s.snap.r1y), sub: 'Without dividends' },
            ...(together != null ? [{ label: 'Moves with the Nifty 50', value: together.toFixed(2), sub: '1 means always together' }] : []),
          ],
        },
        { type: 'viz', viz: 'underwater', height: 220, data: { t: dates, dd: dd.map(r2), marks: { peak: worst.peak, trough: worst.low, recovered: worst.back ?? undefined }, yLabel: 'Below its high', xLabel: 'Date' }, caption: `How far ${name} closed below its highest close so far, each day since ${niceDate(dates[0])}.` },
        {
          type: 'table',
          title: 'The deepest falls',
          headers: ['Fall', 'High on', 'Low on', 'Back at the high'],
          rows: list.slice(0, 5).map((f) => ({ cells: [pct(f.depth), niceDate(f.peak), niceDate(f.low), f.back ? niceDate(f.back) : 'Not yet'], tones: ['down', '', '', ''] })),
        },
        {
          type: 'viz',
          viz: 'multiline',
          height: 210,
          data: { t: dates.slice(from), yLabel: 'Yearly swing (%)', xLabel: 'Date', series: [{ name: shortName(name), color: 'blue', v: own.slice(from) }, ...(name === NIFTY ? [] : [{ name: NIFTY, color: 'muted', v: dates.slice(from).map((d) => other.get(d) ?? null) }])] },
          caption: 'The swing measured over the 60 sessions up to each day.',
        },
        { type: 'note', text: SWING },
      ],
      summary: `${name} fell ${Math.abs(worst.depth).toFixed(1)}% at worst since ${niceDate(dates[0])}, from ${niceDate(worst.peak)} to ${niceDate(worst.low)}. Its yearly swing is ${level(s.snap.volAnn)}${name === NIFTY ? '' : `, against ${level(nifty.snap.volAnn)} for the ${NIFTY}`}, and it is ${now < 0 ? `${Math.abs(now).toFixed(1)}% below` : 'at'} its highest close.`,
      pills: ['/indexrisk', `/indexrange ${name}`, openIndex(name), `/drawdown ${name}`],
      index: name,
    },
    ctx,
  );
}
