/** The companies inside indices and sectors: who they are, what each did, and where the trading is. Member lists are NSE's own. */
import type { CardBlock, CardPayload, MoverRow } from '../../types';
import { num, pct, r2, r4, toneOf } from '../format';
import { crore, industryOf, MAP_TILES, marketBreadth, niceDate, NIFTY, seriesOf } from '../kit';
import { mean, smaSeries } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import {
  askNotes, changeRow, countMoves, day, indexChange, loadMembers, memberChange, memberFigures, membersOf, notAnIndex, overWords, pct2, r1,
  sectorCard, sectorNames, shortName, tick, wholeMarket, windowFrom, type Ask, type Member, type Window,
} from './sectorKit';

const CARDS: Record<string, (ask: Ask, ctx: RunContext) => Promise<CardPayload>> = {
  indexlist: memberList, constituents: memberRanking, indexmix: industryMix, sectormix: tradingShare, sectorwidth: breadth, sectormovers: movers,
};

export async function memberCard(id: string, ask: Ask, ctx: RunContext): Promise<CardPayload | null> {
  return (await CARDS[id]?.(ask, ctx)) ?? null;
}

const MEMBERS_FROM = ["NSE's member lists"];
const middleOf = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null;
};

// ─── Which index ────────────────────────────────────────────────────────────

/** Indices whose member list is held, the broad ones first. */
function heldLists(ctx: RunContext): string[] {
  return [...Object.keys(ctx.panel.indexMembers || {}), ...sectorNames(ctx)];
}

/** The index named, with its members. `instead` is the card that says why there are none. */
async function askedIndex(id: string, ask: Ask, ctx: RunContext): Promise<{ name: string; members: Member[]; notes: CardBlock[]; instead?: CardPayload }> {
  const place = ask.places[0];
  const name = place?.name || NIFTY;
  const list = membersOf(name, ctx);
  if ((place || !ask.unknown) && list?.own) {
    await loadMembers(list.codes, ctx);
    const notes = askNotes(ask, 'Type one index, such as Nifty 50, midcap150 or bank.');
    return { name, members: memberFigures(list.codes, ctx), notes: place ? notes : [...notes, { type: 'note', text: `No index was typed, so this is the ${NIFTY}.` }] };
  }
  const headline = place ? `NSE's list of companies in ${name} is not held here` : notAnIndex(ask.unknown, ctx);
  const instead = listsHeld(id, headline, 'warn', place && list ? `The ${list.codes.length} companies of the industry of that name are at /sector ${shortName(name)}.` : '', ctx);
  if (place && list) instead.pills = [`/sector ${shortName(name)}`, ...(instead.pills || [])];
  return { name, members: [], notes: [], instead };
}

function listsHeld(id: string, headline: string, tone: string, extra: string, ctx: RunContext): CardPayload {
  const rows = heldLists(ctx).map((name) => {
    const { codes } = membersOf(name, ctx)!;
    const moves = countMoves(memberFigures(codes, ctx).map((m) => m.day));
    return changeRow(name, [String(codes.length), `${moves.rose} of ${moves.total}`, indexChange(name, '1D', ctx), indexChange(name, '1Y', ctx)], `/${id} ${name}`);
  });
  return sectorCard(
    {
      kicker: 'NSE member lists',
      headline,
      sub: `${extra ? `${extra} ` : ''}Lists are held for the ${rows.length} indices below. Tap one to open it.`,
      tone,
      blocks: [{ type: 'table', title: `The ${rows.length} indices with a member list`, headers: ['Index', 'Companies', 'Rose', '1D', '1Y'], rows }],
      summary: `${headline}${headline.includes(String(rows.length)) ? '' : `. Lists are held for ${rows.length} indices`}: ${heldLists(ctx).slice(0, 6).join(', ')} and more.`,
      pills: [`/${id} Nifty 50`, `/${id} midcap150`, `/${id} bank`],
      sources: MEMBERS_FROM,
    },
    ctx,
  );
}

interface Industry {
  name: string;
  members: Member[];
  trade: number;
}

function byIndustry(members: Member[], ctx: RunContext): Industry[] {
  const groups = new Map<string, Member[]>();
  for (const m of members) {
    const name = (industryOf(m.sym, ctx) || 'Not stated');
    groups.set(name, [...(groups.get(name) || []), m]);
  }
  return [...groups].map(([name, ms]) => ({ name, members: ms, trade: ms.reduce((s, m) => s + m.valCr, 0) })).sort((a, b) => b.members.length - a.members.length || b.trade - a.trade);
}

/** NSE's long industry names, short enough for a chart. */
const SHORT_INDUSTRY: Record<string, string> = {
  'Automobile and Auto Components': 'Auto', 'Fast Moving Consumer Goods': 'FMCG', 'Oil Gas & Consumable Fuels': 'Oil & gas', 'Information Technology': 'IT', 'Media Entertainment & Publication': 'Media',
  Telecommunication: 'Telecom', 'Consumer Durables': 'Durables', 'Financial Services': 'Financials', 'Metals & Mining': 'Metals', 'Consumer Services': 'Consumer svc', 'Construction Materials': 'Materials',
};
const brief = (industry: string) => SHORT_INDUSTRY[industry] || industry;
const SLICES = ['blue', 'green', 'saffron', 'violet', 'pink', 'red'];

// ─── /indexlist ─────────────────────────────────────────────────────────────

async function memberList(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  if (!ask.places.length && !ask.unknown) return listsHeld('indexlist', `Member lists of ${heldLists(ctx).length} NSE indices`, 'blue', '', ctx);
  const got = await askedIndex('indexlist', ask, ctx);
  if (got.instead) return got.instead;
  const { name, members, notes } = got;
  const groups = byIndustry(members, ctx);
  const top = groups.slice(0, SLICES.length);
  const rest = groups.slice(SLICES.length).reduce((s, g) => s + g.members.length, 0);
  return sectorCard(
    {
      kicker: `${name} · members`,
      headline: `${name}: ${members.length} companies`,
      sub: groups.length > 1 ? `They come from ${groups.length} industries. ${groups[0].name} has most (${groups[0].members.length}).` : `All are in ${groups[0].name}.`,
      blocks: [
        ...notes,
        groups.length > 1 && {
          type: 'viz',
          viz: 'donut',
          height: 210,
          data: { centre: String(members.length), centreLabel: 'companies', nameLabel: 'Industry', valueLabel: 'Companies', unit: '', items: [...top.map((g, i) => ({ label: brief(g.name), value: g.members.length, color: SLICES[i] })), ...(rest ? [{ label: `${groups.length - SLICES.length} others`, value: rest, color: 'muted' }] : [])] },
          caption: `Companies by NSE industry. This counts companies; it is not their weight in the index, which NSE does not put in this list.`,
        },
        {
          type: 'table',
          title: `All ${members.length}, by industry`,
          headers: ['Stock', 'Company', 'Industry', 'Close', '1D'],
          rows: groups.flatMap((g) => [...g.members].sort((a, b) => a.sym.localeCompare(b.sym)).map((m) => ({ cells: [m.sym, m.name, brief(g.name), m.close == null ? '—' : `₹${num(m.close)}`, pct2(m.day)], tones: ['blue', '', '', '', toneOf(m.day)], action: `/stock ${m.sym}` }))),
        },
        { type: 'note', text: `From NSE's list for this index. Prices are the closes of ${day(ctx)}.${/\b(\d+)$/.test(name) && Number(/\b(\d+)$/.exec(name)![1]) !== members.length ? ` The list NSE sent names ${members.length} companies.` : ''}` },
      ],
      summary: `The ${name} has ${members.length} companies on NSE's list, from ${groups.length} ${groups.length === 1 ? 'industry' : 'industries'}: ${groups.slice(0, 4).map((g) => `${g.name} (${g.members.length})`).join(', ')}.`,
      pills: [`/constituents ${name}`, `/indexmix ${name}`, `/sector ${shortName(name)}`, '/indexlist'],
      sources: [...MEMBERS_FROM, `NSE closes (${ctx.panel.asOf})`],
      index: name,
    },
    ctx,
  );
}

// ─── /constituents ──────────────────────────────────────────────────────────

async function memberRanking(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const got = await askedIndex('constituents', ask, ctx);
  if (got.instead) return got.instead;
  const { name, members, notes } = got;
  const w = ask.window || '1D';
  const ranked = members
    .flatMap((m) => {
      const change = memberChange(m, w, ctx);
      return change == null ? [] : [{ m, change }];
    })
    .sort((a, b) => b.change - a.change);
  const moves = countMoves(ranked.map((r) => r.change));
  const groups = byIndustry(members, ctx);
  const chartOver: Window = w === '1D' ? '1M' : w;
  const charted = members.flatMap((m) => {
    const change = memberChange(m, chartOver, ctx);
    return change == null ? [] : [{ m, change }];
  }).sort((a, b) => b.change - a.change);
  const ends = charted.length > 20 ? [...charted.slice(0, 10), ...charted.slice(-10)] : charted;
  const shown = ranked.length > 50 ? [...ranked.slice(0, 20), ...ranked.slice(-20)] : ranked;
  const traded = members.reduce((s, m) => s + m.valCr, 0);
  const tiles = charted.filter((x) => x.m.valCr > 0).sort((a, b) => b.m.valCr - a.m.valCr).slice(0, MAP_TILES);
  const without = members.length - ranked.length;
  const [top, last] = [ranked[0], ranked[ranked.length - 1]];
  const index = indexChange(name, w, ctx);
  return sectorCard(
    {
      kicker: `${name} · members`,
      headline: `${moves.rose} of ${moves.total} members of the ${name} rose ${overWords(w, ctx)}`,
      sub: `${moves.fell} fell. Best: ${top.m.sym} (${pct2(top.change)}). Worst: ${last.m.sym} (${pct2(last.change)}). The index moved ${pct2(index)}.`,
      tone: moves.rose >= moves.fell ? 'up' : 'down',
      blocks: [
        ...notes,
        {
          type: 'table',
          title: shown.length < ranked.length ? `The 20 best and 20 worst of ${ranked.length}` : `All ${ranked.length}, best first`,
          headers: ['Stock', 'Close', ...(w === '1D' ? ['1D', '1M'] : [w, '1D']), 'Traded', ...(groups.length > 1 ? ['Industry'] : [])],
          rows: shown.map(({ m, change }) => {
            const other = w === '1D' ? memberChange(m, '1M', ctx) : m.day;
            const industry = groups.length > 1 ? [brief(industryOf(m.sym, ctx) || 'Not stated')] : [];
            return { cells: [m.sym, m.close == null ? '—' : `₹${num(m.close)}`, pct2(change), pct(other), crore(m.valCr), ...industry], tones: ['blue', '', toneOf(change), toneOf(other), '', ''], action: `/stock ${m.sym}` };
          }),
        },
        groups.length > 1
          ? {
              type: 'viz',
              viz: 'icicle',
              height: Math.min(560, 200 + groups.length * 20),
              data: {
                unit: '₹ Cr', sizeLabel: 'money traded', colorLabel: `${chartOver} change`,
                root: { name, children: [...groups].sort((a, b) => b.trade - a.trade).map((g) => ({ name: brief(g.name), full: g.name, children: [...g.members].sort((a, b) => b.valCr - a.valCr).slice(0, 8).map((m) => ({ name: m.sym, value: r1(m.valCr), change: r1(memberChange(m, chartOver, ctx) ?? 0) })) })) },
              },
              caption: `Height is the money traded on ${day(ctx)}${members.length > 50 ? ', for up to 8 companies of each industry' : ''}; colour is the change ${overWords(chartOver, ctx)}.`,
            }
          : { type: 'viz', viz: 'treemap', height: 230, data: { items: tiles.map(({ m, change }) => ({ label: m.sym, value: m.valCr * 1e7, change: r2(change), price: m.close })) }, caption: `${charted.length > tiles.length ? `The ${tiles.length} most traded. ` : ''}Size is the money traded on ${day(ctx)}; colour is the change ${overWords(chartOver, ctx)}.` },
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + ends.length * 19,
          data: { unit: '%', digits: 1, xLabel: `Change ${overWords(chartOver, ctx)}`, yLabel: 'Stock', legend: ['Rose', 'Fell'], items: ends.map(({ m, change }) => ({ label: m.sym, value: r1(change), note: m.name })) },
          caption: ends.length < charted.length ? `The 10 best and 10 worst of ${charted.length} members ${overWords(chartOver, ctx)}.` : `All ${charted.length} members with prices that far back.`,
        },
        { type: 'note', text: `${without ? `${without} of ${members.length} members ${without === 1 ? 'has' : 'have'} no price that far back and ${without === 1 ? 'is' : 'are'} not counted. ` : ''}${crore(traded)} was traded in these companies on ${day(ctx)}. NSE does not put the weight of each company in this list, so weights are not shown.` },
      ],
      summary: `${moves.rose} of ${moves.total} members of the ${name} rose ${overWords(w, ctx)} and ${moves.fell} fell. Best: ${ranked.slice(0, 2).map((r) => `${r.m.sym} (${pct2(r.change)})`).join(', ')}. Worst: ${ranked.slice(-2).reverse().map((r) => `${r.m.sym} (${pct2(r.change)})`).join(', ')}.`,
      pills: [`/indexlist ${name}`, `/indexmix ${name}`, `/constituents ${name} ${w === '1M' ? '1y' : '1m'}`, `/sector ${shortName(name)}`],
      sources: [...MEMBERS_FROM, `NSE closes (${ctx.panel.asOf})`],
      index: name,
    },
    ctx,
  );
}

// ─── /indexmix ──────────────────────────────────────────────────────────────

async function industryMix(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const got = await askedIndex('indexmix', ask, ctx);
  if (got.instead) return got.instead;
  const { name, members, notes } = got;
  const w: Window = ask.window && ask.window !== '1D' ? ask.window : '1Y';
  const traded = members.reduce((s, m) => s + m.valCr, 0);
  const groups = byIndustry(members, ctx)
    .map((g) => {
      const known = g.members.flatMap((m) => memberChange(m, w, ctx) ?? []);
      return { ...g, count: (g.members.length / members.length) * 100, share: (g.trade / traded) * 100, change: middleOf(known), day: middleOf(g.members.flatMap((m) => m.day ?? [])) };
    })
    .sort((a, b) => b.share - a.share);
  if (groups.length === 1) {
    return sectorCard(
      {
        kicker: `${name} · industries`,
        headline: `All ${members.length} companies of the ${name} are in one industry: ${groups[0].name}`,
        sub: 'So there is no mix to show. Its members are ranked in /constituents.',
        blocks: [...notes, { type: 'table', title: 'Indices with a mix of industries', headers: ['Index', 'Companies'], rows: Object.keys(ctx.panel.indexMembers || {}).map((n) => changeRow(n, [String(membersOf(n, ctx)!.codes.length)], `/indexmix ${n}`)) }],
        summary: `All ${members.length} companies of the ${name} are in ${groups[0].name}, so there is no mix of industries.`,
        pills: [`/constituents ${name}`, '/indexmix Nifty 50'],
        sources: MEMBERS_FROM,
        index: name,
      },
      ctx,
    );
  }
  const top = groups[0];
  const most = [...groups].sort((a, b) => b.count - a.count)[0];
  const moved = groups.filter((g) => g.change != null).sort((a, b) => b.change! - a.change!);
  return sectorCard(
    {
      kicker: `${name} · industries`,
      headline: `${top.name} took ${top.share.toFixed(0)}% of the trading in the ${name} on ${day(ctx)}`,
      sub: `${most === top ? 'It' : most.name} also has the most companies: ${most.members.length} of ${members.length} (${most.count.toFixed(0)}%). The index has ${groups.length} industries.`.replace(most === top ? '' : ' also', ''),
      blocks: [
        ...notes,
        {
          type: 'viz',
          viz: 'groupbars',
          height: 230,
          data: { unit: '%', yLabel: 'Share (%)', xLabel: 'Industry', series: ['Companies', 'Trading'], items: groups.slice(0, 5).map((g) => ({ label: brief(g.name), values: [r1(g.count), r1(g.share)] })) },
          caption: `Each industry's share of the ${members.length} companies next to its share of the money traded${groups.length > 5 ? `. The 5 most traded of ${groups.length} industries` : ''}.`,
        },
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + moved.length * 20,
          data: { unit: '%', digits: 1, xLabel: `The middle company's change ${overWords(w, ctx)}`, yLabel: 'Industry', legend: ['Rose', 'Fell'], items: moved.map((g) => ({ label: brief(g.name), value: r1(g.change!), note: `${g.members.length} companies` })) },
          caption: 'The middle company of each industry: half of its members in this index did better and half did worse.',
        },
        {
          type: 'table',
          title: `All ${groups.length} industries`,
          headers: ['Industry', 'Companies', 'Share of trading', '1D', w],
          rows: groups.map((g) => ({ cells: [g.name, `${g.members.length} (${g.count.toFixed(0)}%)`, `${g.share.toFixed(1)}%`, pct2(g.day), pct(g.change)], tones: ['', '', '', toneOf(g.day), toneOf(g.change)], action: `/sector ${g.name}` })),
        },
        { type: 'note', text: `Share of trading is not index weight: NSE does not put weights in this list. 1D and ${w} are the change of the middle company.` },
      ],
      summary: `In the ${name}, ${top.name} took ${top.share.toFixed(0)}% of the money traded on ${day(ctx)}, followed by ${groups.slice(1, 3).map((g) => `${g.name} (${g.share.toFixed(0)}%)`).join(' and ')}. By number of companies ${most.name} is largest (${most.members.length} of ${members.length}).`,
      pills: [`/constituents ${name}`, `/indexlist ${name}`, '/sectormix', `/sector ${shortName(name)}`],
      sources: [...MEMBERS_FROM, `NSE closes and traded value (${ctx.panel.asOf})`],
      index: name,
    },
    ctx,
  );
}

// ─── /sectormix ─────────────────────────────────────────────────────────────

const MIX_SESSIONS = 20;
const SESSIONS_AGO: Partial<Record<Window, number>> = { '1M': 21, '3M': 63, '6M': 126, '1Y': 250 };

async function tradingShare(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const { w, notes } = windowFrom(ask, ['1M', '3M', '6M', '1Y'], '3M');
  const ago = SESSIONS_AGO[w]!;
  const dates = ctx.panel.dates;
  const now = new Set(dates.slice(-MIX_SESSIONS));
  const then = dates.slice(-MIX_SESSIONS - ago, dates.length - ago);
  const before = new Set(then);
  let counted = 0;
  const groups = Object.keys(ctx.panel.sectorMembers)
    .filter((n) => !ctx.panel.indices[n])
    .map((name) => {
      let [a, b] = [0, 0];
      for (const sym of ctx.panel.sectorMembers[name]) {
        const s = seriesOf(ctx.panel, sym);
        if (!s) continue;
        counted++;
        s.dates.forEach((d, i) => {
          if (now.has(d)) a += s.valCr[i] || 0;
          else if (before.has(d)) b += s.valCr[i] || 0;
        });
      }
      return { name, now: a / MIX_SESSIONS, then: b / MIX_SESSIONS };
    });
  const total = groups.reduce((s, g) => s + g.now, 0);
  const totalThen = groups.reduce((s, g) => s + g.then, 0);
  const rows = groups.map((g) => ({ ...g, share: r1((g.now / total) * 100), was: r1((g.then / totalThen) * 100) })).map((g) => ({ ...g, shift: r1(g.share - g.was) })).sort((a, b) => b.share - a.share);
  const shifted = [...rows].sort((a, b) => b.shift - a.shift);
  const [up, down] = [shifted[0], shifted[shifted.length - 1]];
  const points = (v: number) => `${pct(v).replace('%', '')} pts`;
  const ends = shifted.length > 14 ? [...shifted.slice(0, 7), ...shifted.slice(-7)] : shifted;
  const big = rows.slice(0, SLICES.length);
  const picked = new Set(ask.places.map((p) => membersOf(p.name, ctx)?.codes).flatMap((codes) => rows.filter((r) => codes && ctx.panel.sectorMembers[r.name].filter((s) => codes.includes(s)).length * 2 > codes.length).map((r) => r.name)));
  const span = `the ${then.length} sessions to ${niceDate(then[then.length - 1])}`;
  return sectorCard(
    {
      kicker: 'Where the trading money goes',
      headline: `${rows[0].name} takes ${rows[0].share.toFixed(0)}% of the money traded in the ${counted} leading stocks`,
      sub: `Average of the last ${MIX_SESSIONS} sessions. Against ${w === '1Y' ? 'a year' : w.replace('M', w === '1M' ? ' month' : ' months')} earlier, ${up.name} gained most (${points(up.shift)}) and ${down.name} lost most (${points(down.shift)}).`,
      blocks: [
        ...askNotes(ask, 'Type how far back to compare: 1m, 3m, 6m or 1y.'),
        ...notes,
        {
          type: 'viz',
          viz: 'donut',
          height: 210,
          data: { centre: crore(total), centreLabel: 'a day', nameLabel: 'Industry', valueLabel: '₹ Cr a day', unit: '', items: [...big.map((g, i) => ({ label: brief(g.name), value: Math.round(g.now), color: SLICES[i] })), { label: `${rows.length - big.length} others`, value: Math.round(rows.slice(SLICES.length).reduce((s, g) => s + g.now, 0)), color: 'muted' }] },
          caption: `Money traded a day on NSE, ${niceDate([...now][0])} to ${day(ctx)}, by industry.`,
        },
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + ends.length * 19,
          data: { unit: '', digits: 1, xLabel: 'Change in share of trading, in points', yLabel: 'Industry', legend: ['Gained', 'Lost'], items: ends.map((g) => ({ label: brief(g.name), value: g.shift, note: `${g.was.toFixed(1)}% then, ${g.share.toFixed(1)}% now` })) },
          caption: `Share of the last ${MIX_SESSIONS} sessions minus the share of ${span}.`,
        },
        {
          type: 'table',
          title: `All ${rows.length} industries by share`,
          headers: ['Industry', 'Share now', 'Share then', 'Shift', '₹ a day'],
          rows: rows.map((g) => ({ cells: [g.name, `${g.share.toFixed(1)}%`, `${g.was.toFixed(1)}%`, points(g.shift), crore(g.now)], tones: ['', '', '', toneOf(g.shift), ''], action: `/sector ${g.name}`, highlight: picked.has(g.name) })),
        },
        { type: 'note', text: `"Then" means ${span}. Money traded is price times shares changing hands: it shows where the activity is, not whether people were buying or selling. Every trade has both.` },
      ],
      summary: `Of the money traded in ${counted} leading NSE stocks over the last ${MIX_SESSIONS} sessions, ${rows.slice(0, 3).map((g, i) => `${g.name}${i ? '' : ' took'} ${g.share.toFixed(0)}%`).join(', ')}. Against ${span}, ${up.name} gained most share (${points(up.shift)}) and ${down.name} lost most (${points(down.shift)}).`,
      pills: ['/sectormix 1m', '/sectormix 1y', '/sectorwidth', '/active', '/indexmix Nifty 50'],
      sources: ["NSE's industry list", `NSE closes and volumes (${ctx.panel.asOf})`],
    },
    ctx,
  );
}

// ─── /sectorwidth ───────────────────────────────────────────────────────────

/** For each session, whether a stock closed above its own average of n days. Keyed by date. */
function aboveAverage(sym: string, n: number, ctx: RunContext): Map<string, boolean> | null {
  const s = seriesOf(ctx.panel, sym);
  if (!s) return null;
  const avg = smaSeries(s.close, n);
  return new Map(s.dates.flatMap((d, i) => (avg[i] == null ? [] : [[d, s.close[i] > avg[i]!] as const])));
}

async function breadth(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const named = ask.places.find((p) => membersOf(p.name, ctx));
  if (named) return breadthOf(named.name, ask, ctx);
  const names = sectorNames(ctx);
  const dates = ctx.panel.dates;
  const days = dates.slice(-63);
  const above = new Map<string, { d50: Map<string, boolean> | null; d200: Map<string, boolean> | null }>();
  for (const sym of new Set(names.flatMap((n) => ctx.panel.sectorMembers[n]))) above.set(sym, { d50: aboveAverage(sym, 50, ctx), d200: aboveAverage(sym, 200, ctx) });
  const share = (codes: string[], which: 'd50' | 'd200', d: string) => {
    const known = codes.flatMap((s) => above.get(s)?.[which]?.get(d) ?? []);
    return known.length ? (known.filter(Boolean).length / known.length) * 100 : null;
  };
  const today = dates[dates.length - 1];
  const monthAgo = dates[dates.length - 22];
  const rows = names
    .map((name) => {
      const codes = ctx.panel.sectorMembers[name];
      const moves = countMoves(memberFigures(codes, ctx).map((m) => m.day));
      return { name, label: shortName(name), moves, missing: codes.length - moves.total, up: (moves.rose / moves.total) * 100, a50: share(codes, 'd50', today), a200: share(codes, 'd200', today), was50: share(codes, 'd50', monthAgo), path: days.map((d) => share(codes, 'd50', d)) };
    })
    .sort((a, b) => b.up - a.up);
  const { all, leading } = marketBreadth(ctx);
  const market = all || leading;
  const [top, last] = [rows[0], rows[rows.length - 1]];
  const by50 = [...rows].filter((r) => r.a50 != null).sort((a, b) => b.a50! - a.a50!);
  const ends = [...by50.slice(0, 3), ...by50.slice(-3)];
  const of = (r: (typeof rows)[number]) => `${r.moves.rose} of ${r.moves.total}`;
  const p0 = (v: number | null) => (v == null ? '—' : `${Math.round(v)}%`);
  return sectorCard(
    {
      kicker: 'How many stocks rose, by sector',
      headline: `${num(market.rose, 0)} of ${market.label} rose and ${num(market.fell, 0)} fell`,
      sub: `${top.label} had the most risers (${of(top)}) and ${last.label} the fewest (${of(last)}). ${by50[0].label} has the largest share above its 50-day average: ${p0(by50[0].a50)}.`,
      tone: market.rose >= market.fell ? 'up' : 'down',
      blocks: [
        ...askNotes(ask, 'Type a sector, such as IT, for its members one by one.'),
        {
          type: 'kpis',
          items: [
            { label: 'Rose', value: num(market.rose, 0), sub: `${Math.round((market.rose / market.total) * 100)}% of ${market.label}` },
            { label: 'Fell', value: num(market.fell, 0), sub: `${Math.round((market.fell / market.total) * 100)}%` },
            { label: 'Unchanged', value: num(market.unchanged, 0) },
            { label: 'Leading stocks above their 50-day average', value: `${Math.round((leading.above50 / leading.has50) * 100)}%`, sub: `${leading.above50} of ${leading.has50}` },
          ],
        },
        {
          type: 'viz',
          viz: 'breadthbar',
          height: 54 + rows.length * 21,
          data: { yLabel: 'Sector', xLabel: 'Members', valueLabel: 'Index', unit: '%', digits: 2, legend: ['Rose', 'Unchanged', 'Fell'], rows: rows.map((r) => ({ label: tick(r.name), up: r.moves.rose, down: r.moves.fell, flat: r.moves.flat, value: r4(indexChange(r.name, '1D', ctx)!) })) },
          caption: `Members of each NSE sector index that rose and fell on ${day(ctx)}, with the index's own change.`,
        },
        {
          type: 'table',
          title: 'Members above their averages',
          headers: ['Sector', 'Rose', 'Above 50-day', 'A month ago', 'Above 200-day'],
          rows: rows.map((r) => ({ cells: [r.label, of(r), p0(r.a50), p0(r.was50), p0(r.a200)], tones: ['blue', r.up > 50 ? 'up' : r.up < 50 ? 'down' : '', '', '', ''], action: `/sectorwidth ${r.label}` })),
        },
        {
          type: 'viz',
          viz: 'sparkgrid',
          height: 250,
          data: { cols: 2, items: ends.map((r) => ({ label: r.label, t: days, v: r.path, digits: 0, suffix: '%', change: r1(r.a50! - (r.path[0] ?? r.a50!)), changeText: `${pct(r.a50! - (r.path[0] ?? r.a50!), 0).replace('%', '')} pts` })) },
          caption: `Share of members above their 50-day average over the last 63 sessions: the three highest and three lowest sectors now.`,
        },
        { type: 'note', text: `Above its 50-day average means a stock closed higher than its average close of the last 50 sessions: a simple sign of a rising price. ${rows.filter((r) => r.missing).length ? `${listMissing(rows)} ` : ''}A company can be in more than one sector index.` },
      ],
      summary: `${wholeMarket(ctx)} Most members rose in ${rows.slice(0, 2).map((r) => `${r.label} (${of(r)})`).join(' and ')}; fewest in ${rows.slice(-2).reverse().map((r) => `${r.label} (${of(r)})`).join(' and ')}.`,
      pills: [`/sectorwidth ${last.label}`, '/breadth', '/sectormovers', '/sectors', '/sectorheat'],
      sources: [...(all ? ['NSE daily price file, all securities'] : []), ...MEMBERS_FROM, `NSE closes (${ctx.panel.asOf})`],
    },
    ctx,
  );
}

const listMissing = (rows: { label: string; missing: number }[]) => `No trade was recorded that day for ${rows.filter((r) => r.missing).map((r) => `${r.missing} in ${r.label}`).join(', ')}.`;

async function breadthOf(name: string, ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const { codes, own } = membersOf(name, ctx)!;
  await loadMembers(codes, ctx);
  const members = memberFigures(codes, ctx).map((m) => ({ ...m, off50: m.snap?.sma50 != null ? (m.snap.last / m.snap.sma50 - 1) * 100 : null, off200: m.snap?.sma200 != null ? (m.snap.last / m.snap.sma200 - 1) * 100 : null })).sort((a, b) => (b.off50 ?? -999) - (a.off50 ?? -999));
  const moves = countMoves(members.map((m) => m.day));
  const a50 = countMoves(members.map((m) => m.off50));
  const a200 = countMoves(members.map((m) => m.off200));
  const label = shortName(name);
  const charted = members.filter((m) => m.off50 != null);
  const ends = charted.length > 24 ? [...charted.slice(0, 12), ...charted.slice(-12)] : charted;
  return sectorCard(
    {
      kicker: `${label} · how many members rose`,
      headline: `${label}: ${moves.rose} of ${moves.total} ${own ? 'members' : 'companies'} rose, ${moves.fell} fell`,
      sub: `${a50.rose} of ${a50.total} closed above their 50-day average and ${a200.rose} of ${a200.total} above their 200-day average. ${wholeMarket(ctx)}`,
      tone: moves.rose >= moves.fell ? 'up' : 'down',
      blocks: [
        ...askNotes(ask, 'Type one sector, such as IT or bank.'),
        { type: 'breadth', title: `${label} on ${day(ctx)}`, up: moves.rose, down: moves.fell, flat: moves.flat },
        {
          type: 'viz',
          viz: 'divbars',
          height: 56 + ends.length * 19,
          data: { unit: '%', digits: 1, xLabel: 'Above or below the 50-day average', yLabel: 'Stock', legend: ['Above', 'Below'], items: ends.map((m) => ({ label: m.sym, value: r1(m.off50!), note: m.name })) },
          caption: `How far each ${own ? 'member' : 'company'} closed from its average close of the last 50 sessions.${ends.length < charted.length ? ` The 12 highest and 12 lowest of ${charted.length}.` : ''}`,
        },
        {
          type: 'table',
          title: `All ${members.length}`,
          headers: ['Stock', '1D', 'From 50-day average', 'From 200-day average'],
          rows: members.map((m) => ({ cells: [m.sym, pct2(m.day), pct(m.off50), pct(m.off200)], tones: ['blue', toneOf(m.day), toneOf(m.off50), toneOf(m.off200)], action: `/stock ${m.sym}` })),
        },
        !own && { type: 'note', text: `The list of companies in ${name} itself is not held here, so these are NSE's ${label} industry group among the 500 largest.` },
      ],
      summary: `${moves.rose} of ${moves.total} ${label} ${own ? 'members' : 'companies'} rose on ${day(ctx)} and ${moves.fell} fell. ${a50.rose} of ${a50.total} are above their 50-day average. ${wholeMarket(ctx)}`,
      pills: ['/sectorwidth', `/sector ${label}`, '/breadth'],
      sources: [...MEMBERS_FROM, `NSE closes (${ctx.panel.asOf})`],
    },
    ctx,
  );
}

// ─── /sectormovers ──────────────────────────────────────────────────────────

async function movers(ask: Ask, ctx: RunContext): Promise<CardPayload> {
  const w = ask.window || '1D';
  const picked = ask.places.filter((p) => membersOf(p.name, ctx)).map((p) => p.name);
  const without = ask.places.filter((p) => !picked.includes(p.name)).map((p) => p.name);
  const rows = (picked.length ? picked : sectorNames(ctx)).map((name) => {
    const moved = memberFigures(membersOf(name, ctx)!.codes, ctx)
      .flatMap((m) => {
        const change = memberChange(m, w, ctx);
        return change == null ? [] : [{ m, change }];
      })
      .sort((a, b) => b.change - a.change);
    const index = ctx.panel.indices[name] ? indexChange(name, w, ctx) : null;
    return { name, label: shortName(name), moved, index, average: mean(moved.map((x) => x.change)) };
  }).filter((r) => r.moved.length).sort((a, b) => (b.index ?? b.average) - (a.index ?? a.average));
  const unique = [...new Map(rows.flatMap((r) => r.moved).map((x) => [x.m.sym, x])).values()].sort((a, b) => b.change - a.change);
  const [top, last] = [unique[0], unique[unique.length - 1]];
  const homeOfMover = (sym: string) => rows.filter((r) => r.moved.some((x) => x.m.sym === sym)).sort((a, b) => a.moved.length - b.moved.length)[0].label;
  const row = ({ m, change }: (typeof unique)[number]): MoverRow => ({ symbol: m.sym, sub: `${homeOfMover(m.sym)} · ${m.name}`, price: m.close, change: r2(change), spark: seriesOf(ctx.panel, m.sym)?.close.slice(-30) });
  const names = (xs: { m: Member; change: number }[]) => xs.map((x) => `${x.m.sym} ${pct(x.change)}`).join(', ');
  const up = unique.filter((x) => x.change > 0);
  const down = unique.filter((x) => x.change < 0).reverse();
  return sectorCard(
    {
      kicker: 'Best and worst stocks of each sector',
      headline: `${top.m.sym} (${homeOfMover(top.m.sym)}) rose most ${overWords(w, ctx)}: ${pct2(top.change)}`,
      sub: `${last.m.sym} (${homeOfMover(last.m.sym)}) fell most: ${pct2(last.change)}. ${up.length} of ${unique.length} stocks${rows.length > 1 ? ` in ${rows.length} sectors` : ''} rose and ${down.length} fell.`,
      tone: up.length >= down.length ? 'up' : 'down',
      blocks: [
        ...askNotes(ask, 'Type a period, such as 1w or 1m, or sectors, such as IT bank.'),
        ...(without.length ? [{ type: 'note' as const, text: `The companies in ${without.join(', ')} are not held here, so ${without.length === 1 ? 'it is' : 'they are'} left out.` }] : []),
        {
          type: 'viz',
          viz: 'dotplot',
          height: 90 + rows.length * 28,
          data: {
            scale: 'linear', unit: '%', digits: 1, xLabel: `Change ${overWords(w, ctx)}`, yLabel: 'Sector', valueLabel: 'Index', zero: 0, zeroLabel: '0', markLabel: 'Index itself', legend: [['Rose', 'green'], ['Fell', 'red']],
            rows: rows.map((r) => ({ label: tick(r.name), value: pct(r.index), tone: toneOf(r.index), ...(r.index == null ? {} : { mark: r2(r.index) }), dots: r.moved.map((x) => ({ v: r2(x.change), label: x.m.sym, tone: x.change >= 0 ? 'green' : 'red' })) })),
          },
          caption: 'Each dot is one member. A sector whose dots lie far apart moved on a few stocks, not together.',
        },
        {
          type: 'table',
          title: `${rows.length === 1 ? rows[0].label : `All ${rows.length} sectors`}, ${overWords(w, ctx)}`,
          headers: ['Sector', 'Change', 'Best two', 'Worst two'],
          rows: rows.map((r) => ({ cells: [r.label, pct2(r.index), names(r.moved.slice(0, 2)), names(r.moved.slice(-2).reverse())], tones: ['blue', toneOf(r.index), '', ''], action: `/sector ${r.label}${w === '1D' ? '' : ` ${w.toLowerCase()}`}` })),
        },
        up.length > 0 && { type: 'movers', title: `Rose most${rows.length > 1 ? ' in any sector' : ''}`, tone: 'up', rows: up.slice(0, 5).map(row) },
        down.length > 0 && { type: 'movers', title: `Fell most${rows.length > 1 ? ' in any sector' : ''}`, tone: 'down', rows: down.slice(0, 5).map(row) },
        { type: 'note', text: 'Only members of the NSE sector indices are compared here. /movers gainers and /movers losers cover more stocks.' },
      ],
      summary: `${top.m.sym} rose most of ${unique.length} sector stocks ${overWords(w, ctx)} (${pct2(top.change)}) and ${last.m.sym} fell most (${pct2(last.change)}).${rows.length > 1 ? ` Best sector: ${rows[0].label} (${pct2(rows[0].index ?? rows[0].average)}), led by ${names(rows[0].moved.slice(0, 2))}.` : ''}`,
      pills: ['/sectormovers 1w', '/sectormovers 1m', '/movers gainers', '/movers losers', '/sectorwidth'],
      sources: [...MEMBERS_FROM, `NSE closes (${ctx.panel.asOf})`],
    },
    ctx,
  );
}
