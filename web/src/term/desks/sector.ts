/** Sectors and indices: one sector, and all of them ranked. The other cards of this desk are in the sector*.ts files beside it and ipoDesk.ts. */
import { stocksIn } from '../../core/stockLookup';
import type { CardBlock, CardPayload, MoverRow } from '../../types';
import { IPO_COMMANDS, buildIpoCard } from '../ipoDesk';
import { level, num, pct, r2, r4, toneOf } from '../format';
import { indexSnap, MAP_TILES, niceDate, NIFTY, seriesOf, subjectOf, withIndexCloses } from '../kit';
import { mean } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { indexCard } from './sectorIndices';
import {
  againstNifty, askNotes, changeRow, close, countMoves, day, homeOf, indexChange, indexRows, loadMembers, memberChange, memberFigures, membersOf,
  overWords, pct2, pickSector, rankedSectors, readAsk, SECTOR_COMMANDS, sectorCard, sectorNames, shortName, startOf, tick, times, type Ask,
  type Member, type Place, type Ranked, type Window,
} from './sectorKit';
import { memberCard } from './sectorMembers';
import { rotationCard } from './sectorRotation';

/** Answers the commands about indices, sectors and IPOs. Null hands the command on to the older code. */
export async function sectorDesk(id: string, arg: string, given: RunContext): Promise<CardPayload | null> {
  if (IPO_COMMANDS.has(id)) return { ...(await buildIpoCard(id, arg, given)), _dataDate: given.feeds.ipo?.pricesAsOf };
  if (!SECTOR_COMMANDS.has(id)) return null;
  const ask = readAsk(arg, given);
  const ctx = await withIndexCloses(ask.places.map((p) => p.name), given);
  if (id === 'sector') return oneSector(ask, ctx);
  const card = id === 'sectors' ? sectorRanking(ask, ctx) : id === 'sectorboard' ? sectorBoard(ask, ctx) : (await indexCard(id, ask, ctx)) || (await memberCard(id, ask, ctx)) || (await rotationCard(id, ask, ctx));
  return card && RANKINGS.has(id) ? withNamed(card, ask, id) : card;
}

/** Cards that rank everything, also when a sector is typed. */
const RANKINGS = new Set(['sectors', 'sectorboard', 'sectorheat', 'sectorlead', 'sectorbump', 'sectormix', 'niftyrot', 'indices', 'indexladder', 'indexval', 'indexmap']);

/** Puts the figures of the sectors typed before the ranking and marks their rows. */
function withNamed(card: CardPayload, ask: Ask, id: string): CardPayload {
  const table = card.card?.blocks.find((b) => b.type === 'table');
  if (!card.card || table?.type !== 'table' || !ask.places.length) return card;
  const at = Math.max(0, table.headers.findIndex((h) => /^(?:Sector|Index|Industry)$/.test(h)));
  const names = ask.places.map((p) => shortName(p.name));
  // The industries of /sectormix have longer names than the indices: that card marks the right ones itself.
  const found = table.rows.filter((r) => names.includes(shortName(r.cells[at])) || (id === 'sectormix' && r.highlight));
  for (const r of found) r.highlight = true;
  const text = found.length
    ? `${found.map((r) => `${shortName(r.cells[at])} (${table.headers.slice(at + 1, at + 7).map((h, i) => `${h}: ${r.cells[at + 1 + i]}`).join(', ')}).`).join(' ')} All are ranked below, with ${found.length === 1 ? 'this one' : 'these'} marked.`
    : `${names.join(' and ')} ${names.length === 1 ? 'is' : 'are'} not in this ranking: /sector ${names[0]} opens ${names.length === 1 ? 'it' : 'the first'}.`;
  return { ...card, summary: found.length ? `${text.replace(/ All are ranked.*$/, '')} ${card.summary}` : card.summary, card: { ...card.card, blocks: [{ type: 'note', text }, ...card.card.blocks] } };
}

const PERIODS_TYPED = 'You can type a period: 1d, 1w, 1m, 3m, 6m, ytd, 1y, 2y or 3y.';

// ─── /sector ────────────────────────────────────────────────────────────────

async function oneSector(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const [place] = ask.places;
  if (place) return sectorOf(place, ask, '', ctx);
  const sym = ask.unknown ? stocksIn(ask.unknown, ctx).symbols[0] : undefined;
  const home = sym ? homeOf(sym, ctx) : null;
  if (sym && home) return sectorOf(home, { ...ask, unknown: '' }, `${sym} is counted in ${home.industry ? `NSE's ${home.name} group` : `the ${home.name}`}.`, ctx);
  return pickSector(ask, sym ? `${sym} is not in any sector list held here` : ask.unknown ? `No NSE sector or index is called "${ask.unknown}"` : 'Which sector? Tap one to open it', 'sector', ctx);
}

const moverRows = (members: { m: Member; change: number }[], w: Window, ctx: RunContext): MoverRow[] =>
  members.map(({ m, change }) => ({ symbol: m.sym, sub: w === '1D' ? m.name : `${m.name} · ${pct2(m.day)} on the day`, price: m.close, change: r2(change), spark: seriesOf(ctx.panel, m.sym)?.close.slice(-30) }));

/** A map of the members and the ones that rose and fell most. */
function memberBlocks(members: Member[], w: Window, ctx: RunContext): CardBlock[] {
  const moved = members.flatMap((m) => {
    const change = memberChange(m, w, ctx);
    return change == null ? [] : [{ m, change }];
  });
  const up = moved.filter((x) => x.change > 0).sort((a, b) => b.change - a.change);
  const down = moved.filter((x) => x.change < 0).sort((a, b) => a.change - b.change);
  const when = overWords(w, ctx);
  const without = members.length - moved.length;
  return [
    ...(moved.length > 2
      ? [
          {
            type: 'viz' as const,
            viz: 'treemap',
            height: 230,
            data: { items: moved.filter((x) => x.m.valCr > 0).sort((a, b) => b.m.valCr - a.m.valCr).slice(0, MAP_TILES).map(({ m, change }) => ({ label: m.sym, value: m.valCr * 1e7, change: r2(change), price: m.close })) },
            caption: `${moved.length > MAP_TILES ? `The ${MAP_TILES} most traded of ${moved.length} members` : 'Members'}: size is the money traded on ${day(ctx)}, colour is the move ${when}.${without ? ` ${without} without prices that far back ${without === 1 ? 'is' : 'are'} left out.` : ''}`,
          },
        ]
      : []),
    ...(up.length ? [{ type: 'movers' as const, title: `Rose most ${when} (${up.length} of ${moved.length} rose)`, tone: 'up', rows: moverRows(up.slice(0, 5), w, ctx) }] : []),
    ...(down.length ? [{ type: 'movers' as const, title: `Fell most ${when} (${down.length} of ${moved.length} fell)`, tone: 'down', rows: moverRows(down.slice(0, 5), w, ctx) }] : []),
  ];
}

async function sectorOf(place: Place, ask: Ask, lead: string, ctx: RunContext): Promise<CardPayload> {
  const list = membersOf(place.name, ctx);
  if (list) await loadMembers(list.codes, ctx);
  const members = list ? memberFigures(list.codes, ctx) : [];
  const w = ask.window || '1D';
  const notes = askNotes(ask, PERIODS_TYPED);
  return place.industry ? industryCard(place.name, members, w, lead, notes, ctx) : indexSectorCard(place.name, members, list?.own ?? false, w, lead, notes, ctx);
}

function indexSectorCard(name: string, members: Member[], own: boolean, w: Window, lead: string, notes: CardBlock[], ctx: RunContext): CardPayload {
  const idx = ctx.panel.indices[name];
  const s = subjectOf(name, ctx)?.series;
  const nifty = ctx.panel.indices[NIFTY];
  const change = indexChange(name, w, ctx);
  const moves = countMoves(members.map((m) => m.day));
  const isVix = name === 'India VIX';
  const when = overWords(w, ctx);
  const dayLine = `${name} closed at ${close(idx)} on ${niceDate(idx.date)}, ${pct2(idx.chg)} on the day`;
  const overPeriod = w === '1D' ? '' : change == null ? ` Its past closes ${s ? `here begin on ${niceDate(s.dates[0])}` : 'could not be loaded'}, so its move ${when} is not known.` : ` It moved ${pct2(change)} ${when}${name === NIFTY ? '' : `, against ${pct2(indexChange(NIFTY, w, ctx))} for the ${NIFTY}`}.`;
  const memberLine = moves.total ? ` ${moves.rose} of ${own ? 'its' : 'the'} ${moves.total} ${own ? 'members' : `companies in NSE's ${shortName(name)} industry group`} rose and ${moves.fell} fell.` : '';
  const periods: Window[] = ['1D', '1W', '1M', '3M', '6M', 'YTD', '1Y', '2Y', '3Y'];
  const chartFrom = ['3M', '6M', '2Y', '3Y', 'MAX'].includes(w) ? w : '1Y';
  const snap = indexSnap(name, ctx);
  return sectorCard(
    {
      kicker: name,
      headline: w === '1D' || change == null ? `${name} ${close(idx)} (${pct2(idx.chg)})` : `${name}: ${pct2(change)} ${when}`,
      sub: `${lead ? `${lead} ` : ''}${w === '1D' || change == null ? `${moves.total ? `${moves.rose} of ${moves.total} ${own ? 'members' : 'companies'} rose. ` : ''}${name === NIFTY ? '' : `The ${NIFTY} moved ${pct2(nifty?.chg)} the same day.`}` : `It closed at ${close(idx)}.${name === NIFTY ? '' : ` The ${NIFTY} moved ${pct2(indexChange(NIFTY, w, ctx))} over the same time.`}`}`,
      tone: toneOf(change ?? idx.chg) || 'blue',
      blocks: [
        ...notes,
        {
          type: 'kpis',
          items: [
            { label: 'Close', value: close(idx), change: idx.chg, sub: niceDate(idx.date) },
            ...(moves.total ? [{ label: own ? 'Members up' : 'Companies up', value: `${moves.rose} of ${moves.total}`, sub: `${moves.fell} fell${moves.flat ? `, ${moves.flat} unchanged` : ''}` }] : []),
            ...(idx.pe ? [{ label: 'P/E', value: times(idx.pe), sub: `P/B ${times(idx.pb)}` }] : []),
            ...(idx.dy ? [{ label: 'Dividend yield', value: level(idx.dy, 2), sub: 'Last 12 months' }] : []),
            ...(snap?.distHi52 != null ? [{ label: 'From its 1-year high', value: pct(snap.distHi52), sub: `High ${num(snap.hi52)}` }] : []),
          ],
        },
        s && name !== NIFTY && againstNifty([name], startOf(chartFrom, ctx), ctx),
        s && {
          type: 'table',
          title: 'Change by period, without dividends',
          headers: ['Period', shortName(name), ...(name === NIFTY ? [] : [NIFTY, 'Ahead or behind'])],
          rows: periods.flatMap((p) => {
            const a = indexChange(name, p, ctx);
            const b = indexChange(NIFTY, p, ctx);
            if (a == null) return [];
            return [{ cells: [p, pct(a, p === '1D' ? 2 : 1), ...(name === NIFTY ? [] : [pct(b, p === '1D' ? 2 : 1), b == null ? '—' : `${pct(a - b, p === '1D' ? 2 : 1).replace('%', '')} pts`])], tones: ['', toneOf(a), toneOf(b), b == null ? '' : toneOf(a - b)], highlight: p === w }];
          }),
        },
        ...memberBlocks(members, w, ctx),
        !s && { type: 'note', text: `NSE publishes this index every day, but its past closes could not be loaded, so there is no chart or return over a period. Running the command again tries once more.` },
        !members.length && !isVix && { type: 'note', text: `NSE's list of the companies in this index is not held here. Lists are held for ${Object.keys(ctx.panel.indexMembers || {}).concat(sectorNames(ctx)).length} indices: see /indexlist.` },
        members.length > 0 && !own && { type: 'note', text: `The companies shown are NSE's ${shortName(name)} industry group among the 500 largest. The index itself may hold fewer.` },
      ],
      summary: `${lead ? `${lead} ` : ''}${dayLine}.${overPeriod}${memberLine}${idx.pe ? ` P/E ${times(idx.pe)}.` : ''}`,
      pills: [...(s ? [`/sectorpath ${shortName(name)}`] : []), ...(list500(name, ctx) ? [`/constituents ${name}`] : []), ...(idx.pe ? [`/indexpe ${name}`] : []), '/sectors', `/news ${shortName(name)}`],
      index: name,
      sources: [`NSE index closes (${ctx.panel.asOf})`, ...(members.length ? ["NSE's member lists", 'NSE closes'] : [])],
    },
    ctx,
  );
}

const list500 = (name: string, ctx: RunContext) => Boolean(membersOf(name, ctx)?.own);

/** An NSE industry group has companies but no index, so the middle company stands for it. */
function industryCard(name: string, members: Member[], w: Window, lead: string, notes: CardBlock[], ctx: RunContext): CardPayload {
  const moves = countMoves(members.map((m) => m.day));
  const windows: Window[] = ['1D', '1W', '1M', '3M', '6M', '1Y'];
  const middle = (p: Window) => {
    const xs = members.flatMap((m) => memberChange(m, p, ctx) ?? []).sort((a, b) => a - b);
    return xs.length ? { mid: mean([xs[(xs.length - 1) >> 1], xs[xs.length >> 1]]), n: xs.length } : null;
  };
  const now = middle(w);
  const when = overWords(w, ctx);
  return sectorCard(
    {
      kicker: `${name} · NSE industry group`,
      headline: `${name}: ${moves.rose} of ${moves.total} companies rose, ${moves.fell} fell`,
      sub: `${lead ? `${lead} ` : ''}NSE has no index for this group. The middle company moved ${pct2(now?.mid)} ${when}.`,
      tone: moves.rose > moves.fell ? 'up' : moves.rose < moves.fell ? 'down' : 'blue',
      blocks: [
        ...notes,
        {
          type: 'table',
          title: 'The middle company of the group, by period',
          headers: ['Period', 'Middle company', NIFTY, 'Companies counted'],
          rows: windows.flatMap((p) => {
            const x = middle(p);
            const b = indexChange(NIFTY, p, ctx);
            return x ? [{ cells: [p, pct(x.mid), pct(b), String(x.n)], tones: ['', toneOf(x.mid), toneOf(b), ''], highlight: p === w }] : [];
          }),
        },
        ...memberBlocks(members, w, ctx),
        { type: 'note', text: `The ${members.length} companies of this industry among the 500 largest, by NSE's own grouping. "Middle" means half did better and half did worse.` },
      ],
      summary: `${lead ? `${lead} ` : ''}${name} has ${members.length} companies in NSE's list of the 500 largest. On ${day(ctx)}, ${moves.rose} rose and ${moves.fell} fell. The middle one moved ${pct2(now?.mid)} ${when}.`,
      pills: ['/sectors', '/sectorwidth', '/sectorboard', `/news ${name}`],
      sources: ["NSE's industry list", `NSE closes (${ctx.panel.asOf})`],
    },
    ctx,
  );
}

// ─── /sectors and /sectorboard ──────────────────────────────────────────────

/** "Auto did best: +0.51% on 1 Jan 2027. Realty did worst: −0.97%." */
function bestAndWorst(rows: Ranked[], w: Window, ctx: RunContext): string {
  const [top, last] = [rows[0], rows[rows.length - 1]];
  return `${top.label} did best of ${rows.length} sectors ${overWords(w, ctx)} (${pct2(top.change)}) and ${last.label} worst (${pct2(last.change)})`;
}

function sectorRanking(ask: Ask, ctx: RunContext): CardPayload {
  const w = ask.window || '1D';
  const rows = rankedSectors(w, ctx);
  const nifty = indexChange(NIFTY, w, ctx);
  const rose = rows.filter((r) => r.change > 0).length;
  const ahead = rows.filter((r) => nifty != null && r.change > nifty).length;
  const snaps = new Map(indexRows(rows.map((r) => r.name), ctx).map((r) => [r.name, r]));
  const extra = ['1D', '1M', '1Y'].includes(w) ? [] : [w];
  const points = rows.flatMap(({ name }) => {
    const s = snaps.get(name)!.snap;
    return s?.r1y != null && s.r1m != null ? [{ label: tick(name), x: r2(s.r1y), y: r2(s.r1m), note: `Day ${pct2(ctx.panel.indices[name].chg)}` }] : [];
  });
  const own = indexSnap(NIFTY, ctx);
  return sectorCard(
    {
      kicker: 'NSE sectors ranked',
      headline: `${rows[0].label} led the sectors: ${pct2(rows[0].change)} ${overWords(w, ctx)}`,
      sub: `${rose} of ${rows.length} rose. ${rows[rows.length - 1].label} did worst (${pct2(rows[rows.length - 1].change)}). The ${NIFTY} moved ${pct2(nifty)}, and ${ahead} beat it.`,
      tone: toneOf(nifty) || 'blue',
      blocks: [
        ...askNotes(ask, PERIODS_TYPED),
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + rows.length * 19,
          data: { unit: '%', digits: 2, xLabel: `Change ${overWords(w, ctx)}`, yLabel: 'Sector', legend: ['Rose', 'Fell'], items: rows.map((r) => ({ label: r.label, value: r4(r.change) })) },
          caption: `NSE's ${rows.length} sector indices, best first. The ${NIFTY} moved ${pct2(nifty)}.`,
        },
        {
          type: 'table',
          title: 'Sectors ranked (tap one to open it)',
          headers: ['Sector', ...extra, '1D', '1M', '1Y', 'P/E', 'Members up'],
          rows: rows.map(({ name, label, change }) => {
            const { idx, snap } = snaps.get(name)!;
            const moves = countMoves(memberFigures(ctx.panel.sectorMembers[name], ctx).map((m) => m.day));
            return changeRow(label, [...extra.map(() => change), pct2(idx.chg), snap?.r1m ?? null, snap?.r1y ?? null, times(idx.pe), `${moves.rose} of ${moves.total}`], `/sector ${label}`);
          }),
        },
        points.length > 3 && own?.r1y != null && own.r1m != null && {
          type: 'viz',
          viz: 'quadrant',
          height: 260,
          data: { xLabel: '1-year change', yLabel: '1-month change', xUnit: '%', yUnit: '%', xMid: r2(own.r1y), yMid: r2(own.r1m), quads: ['IMPROVING', 'LEADING', 'LAGGING', 'WEAKENING'], points },
          caption: `The dashed lines are the ${NIFTY} (${pct(own.r1y)} over a year, ${pct(own.r1m)} over a month). Right of them beat it over a year; above them beat it over the last month.`,
        },
      ],
      summary: `${bestAndWorst(rows, w, ctx)}. ${rose} of ${rows.length} rose; the ${NIFTY} moved ${pct2(nifty)}.`,
      pills: [`/sector ${rows[0].label}`, `/sector ${rows[rows.length - 1].label}`, w === '1Y' ? '/sectors 1m' : '/sectors 1y', '/sectorheat', '/sectorwidth'],
    },
    ctx,
  );
}

function sectorBoard(ask: Ask, ctx: RunContext): CardPayload {
  const w = ask.window || '1D';
  const rows = rankedSectors(w, ctx);
  const windows: Window[] = ['1D', '1W', '1M', '3M', '6M', '1Y', '3Y'];
  const chart: Window = ['1D', '1W', '1M', 'YTD'].includes(w) ? '3M' : w;
  const over = rankedSectors(chart, ctx).map((r) => r.name);
  const nifty = indexChange(NIFTY, w, ctx);
  const line = (name: string, label: string, highlight = false) => {
    const idx = ctx.panel.indices[name];
    return changeRow(label, [...windows.map((p) => (p === '1D' ? pct2(idx.chg) : indexChange(name, p, ctx))), indexSnap(name, ctx)?.cagr3y ?? null, times(idx.pe), times(idx.pb), level(idx.dy, 2)], `/sector ${label}`, highlight);
  };
  return sectorCard(
    {
      kicker: 'All NSE sectors',
      headline: `${rows[0].label} did best ${overWords(w, ctx)}: ${pct2(rows[0].change)}`,
      sub: `${rows[rows.length - 1].label} did worst of ${rows.length} (${pct2(rows[rows.length - 1].change)}). The ${NIFTY} moved ${pct2(nifty)}.`,
      tone: toneOf(nifty) || 'blue',
      blocks: [
        ...askNotes(ask, PERIODS_TYPED),
        { type: 'bars', title: `Change ${overWords(w, ctx)} (tap a sector to open it)`, unit: '%', rows: rows.map((r) => ({ label: r.label, value: r2(r.change), action: `/sector ${r.label}` })) },
        againstNifty([...over.slice(0, 2), ...over.slice(-2)], startOf(chart, ctx), ctx),
        {
          type: 'table',
          title: 'Every period, and what each sector costs',
          headers: ['Sector', ...windows, '3Y a year', 'P/E', 'P/B', 'Dividend yield'],
          rows: [line(NIFTY, NIFTY, true), ...rows.map((r) => line(r.name, r.label))],
        },
        { type: 'note', text: `Changes leave out dividends. P/E is the price for each rupee of the last year's profit, P/B for each rupee of net worth. Price history starts on ${niceDate(ctx.panel.dates[0])}, so there is no 5-year figure.` },
      ],
      summary: `${bestAndWorst(rows, w, ctx)}. The ${NIFTY} moved ${pct2(nifty)}.`,
      pills: [`/sector ${rows[0].label}`, w === '1Y' ? '/sectorboard 1m' : '/sectorboard 1y', '/rrg', '/sectorvalue', '/sectorwidth'],
    },
    ctx,
  );
}
