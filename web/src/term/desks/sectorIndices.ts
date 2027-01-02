/** What indices did: returns and risk. What they cost and pay is in sectorValues.ts. */
import { indexDaysOf } from '../../core/dataFiles';
import type { CardPayload } from '../../types';
import { level, num, pct, r2, r4, toneOf } from '../format';
import { correlationOf, niceDate, NIFTY, plural, subjectOf } from '../kit';
import { annualizedVol, dailyReturns, drawdownSeries, maxDrawdown, spanStart, type Span } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import {
  askNotes, barName, changeRow, close, GROUP_WORDS, groupOf, indexChange, indexRows, indicesIn, overWords, pct2, r1, sectorCard, shortName, tick, times, trackedIndices, type Ask, type Window,
} from './sectorKit';
import { GROUPS_TYPED, indexPe, noIndex, openIndex, place, priceMap, ranges, scope, sectorValue, valuations, yields } from './sectorValues';

const CARDS: Record<string, (ask: Ask, ctx: RunContext) => CardPayload | Promise<CardPayload>> = {
  indices: dayRanking, indexpe: indexPe, indexval: valuations, indexmap: priceMap, indexyield: yields, indexladder: ladder, indexrange: ranges, indexrisk: risks, sectorvalue: sectorValue,
};

export async function indexCard(id: string, ask: Ask, ctx: RunContext): Promise<CardPayload | null> {
  return (await CARDS[id]?.(ask, ctx)) ?? null;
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
        { type: 'note', text: `${without > 0 ? `${without} more are ranked by the day's move only. ` : ''}The last column is filled for the ${trackedIndices(ctx).length} best-known indices; open any other for its range. Bond, futures, inverse and leveraged indices are left out: /indices bond lists the bond ones.` },
      ],
      summary: `${rose} of ${rows.length} ${words} rose ${overWords(w, ctx)} and ${fell} fell. Best was ${top.name} (${pct2(top.change)}), worst ${last.name} (${pct2(last.change)}).`,
      pills: ['/indices sectoral', '/indices broad', '/indices theme', '/indexladder', '/sectors'],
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
        { type: 'note', text: `These are the ${rows.length} best-known of ${total} ${group ? GROUP_WORDS[group] : 'NSE share'} indices; /indexrange shows the past of any other. Changes leave out dividends. 1M and 3M count 21 and 63 sessions; a year goes by the calendar.` },
      ],
      summary: `${top.name} did best of ${rows.length} indices ${overWords(w, ctx)} (${pct2(top.rank)}), then ${rows.slice(1, 4).map((r) => `${r.name} ${pct2(r.rank)}`).join(', ')}. Worst was ${last.name} (${pct2(last.rank)}).`,
      pills: ['/indexladder 1m', '/indexladder 1y', '/sectorlead', '/indexrisk', openIndex(top.name)],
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

async function risks(ask: Ask, ctx: RunContext): Promise<CardPayload> {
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

async function riskOfOne(name: string, ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const held = subjectOf(name, ctx)?.series ?? (await indexDaysOf(name, ctx.panel).then((d) => d && { name, dates: d.dates, close: d.c, vol: [], valCr: [] }));
  const s = held && held.close.length > 125 ? held : null;
  const idx = ctx.panel.indices[name];
  const notes = askNotes(ask, 'Type one index, such as Nifty Bank or IT.');
  if (!s || name === 'India VIX') {
    return sectorCard(
      {
        kicker: `${name} · risk`,
        headline: s ? 'The India VIX is a measure of risk itself' : `${name} is too new: ${held ? held.close.length : 'no'} closes say little about its risk`,
        sub: s ? `It was ${close(idx)} on ${niceDate(idx.date)}: option prices allow for about ${(idx.close / Math.sqrt(12)).toFixed(1)}% either way in the Nifty 50 over a month.` : `It closed at ${close(idx)} (${pct2(idx.chg)}) on ${niceDate(idx.date)}.`,
        tone: 'warn',
        blocks: [...notes, { type: 'note', text: `/indexrisk ranks the ${trackedIndices(ctx).length} best-known indices by their deepest fall.` }],
        summary: s ? `The India VIX was ${close(idx)} on ${niceDate(idx.date)}.` : `${name} is too new to measure its risk: ${held ? held.close.length : 'no'} closes so far.`,
        pills: [s ? '/vix' : '/indexrisk', '/indexrisk Nifty 50'],
        index: name,
      },
      ctx,
    );
  }
  const { dates, close: closes } = s;
  const dd = drawdownSeries(closes);
  const list = falls(dates, dd);
  const worst = list[0];
  const nifty = subjectOf(NIFTY, ctx)!;
  const rolling = (c: number[]) => c.map((_, i) => (i < 60 ? null : r1(annualizedVol(dailyReturns(c.slice(i - 60, i + 1))))));
  const from = Math.max(60, spanStart(dates, '2Y') ?? 60);
  const other = new Map(nifty.series.dates.map((d, i) => [d, rolling(nifty.series.close)[i]]));
  const own = rolling(closes);
  const now = dd[dd.length - 1];
  const together = name === NIFTY ? null : correlationOf(s, nifty.series);
  const year = closes.slice(spanStart(dates, '1Y') ?? 0);
  const daily = dailyReturns(year);
  const swing = annualizedVol(daily);
  const whole = spanStart(dates, '1Y') != null;
  const period = whole ? 'Past year' : `Since ${niceDate(dates[0])}`;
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
            { label: 'Yearly swing', value: level(swing), sub: name === NIFTY ? period : `${NIFTY} ${level(nifty.snap.volAnn)}` },
            { label: whole ? 'Worst fall, past year' : 'Worst fall', value: pct(maxDrawdown(year)), sub: 'From a high, on closes' },
            { label: whole ? 'Worst day, past year' : 'Worst day', value: pct2(badDay), sub: `${plural(daily.filter((r) => r <= -0.02).length, 'day')} of −2% or more` },
            { label: whole ? '1-year change' : 'Change', value: pct((year[year.length - 1] / year[0] - 1) * 100), sub: whole ? 'Without dividends' : period },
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
      summary: `${name} fell ${Math.abs(worst.depth).toFixed(1)}% at worst since ${niceDate(dates[0])}, from ${niceDate(worst.peak)} to ${niceDate(worst.low)}. Its yearly swing is ${level(swing)}${name === NIFTY ? '' : `, against ${level(nifty.snap.volAnn)} for the ${NIFTY}`}, and it is ${now < 0 ? `${Math.abs(now).toFixed(1)}% below` : 'at'} its highest close.`,
      pills: ['/indexrisk', `/indexrange ${name}`, openIndex(name), `/drawdown ${name}`],
      index: name,
    },
    ctx,
  );
}
