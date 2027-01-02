/** The latest session over the whole of NSE: what rose, fell, traded most, and closed at a high, a low or a likely price limit. */
import type { CardBlock, CardPayload, UniverseStock } from '../../types';
import { inr, level, num, pct, r2, toneOf } from '../format';
import { coreSnaps, count, crore, industries, isFund, marketBreadth, niceDate, plural, quoteOf, readPeriod, type PeriodKey, type Snap } from '../kit';
import type { RunContext } from '../terminalEngine';
import { bigMoveBlocks, closeDay, firstOf, groupNoun, middle, noListCard, plainName, readScope, sessionStocks, stockTable, unknownNote, watched, type Scope } from './marketShared';
import { loadMembers, memberChange, memberFigures } from './sectorKit';

const FLOOR = 5;
const nseNoun = (whole: boolean) => (whole ? 'NSE companies' : 'leading NSE stocks');
const total = (list: UniverseStock[]) => list.reduce((a, u) => a + u.valCr, 0);
const byValue = (a: UniverseStock, b: UniverseStock) => b.valCr - a.valCr;
const shares = (v: number) => (v >= 1e7 ? `${num(v / 1e7)} Cr` : v >= 1e5 ? `${num(v / 1e5)} lakh` : count(v));

/** One stock asked for: a stock that did not trade on NSE in the latest session has nothing to rank. */
export function notTraded(id: string, sym: string, ctx: RunContext): CardPayload {
  const q = quoteOf(sym, ctx);
  const why = !q ? 'The website holds no price for it' : q.exchange === 'BSE' ? 'It trades only on BSE, and this covers NSE' : isFund(sym, ctx) ? 'It is a fund, and this lists companies only' : `It did not trade on NSE on ${closeDay(ctx)}`;
  return {
    card: {
      kicker: `${sym} · ${closeDay(ctx)}`,
      accent: 'blue',
      headline: `${sym} is not in this list`,
      sub: why,
      blocks: q ? [{ type: 'kpis', items: [{ label: `Close, ${niceDate(q.date)}`, value: inr(q.close), change: q.traded ? q.chg : null }, { label: 'Traded', value: crore(q.turnoverCr), sub: q.exchange }] }] : [],
    },
    summary: `${sym} is not in this list: ${why[0].toLowerCase()}${why.slice(1)}.${q ? ` It closed at ${inr(q.close)} on ${niceDate(q.date)} (${pct(q.chg, 2)}).` : ''}`,
    sources: [q?.exchange === 'BSE' ? 'BSE Archives' : 'NSE Archives'],
    pills: [`/quote ${sym}`, `/${id}`],
    symbols: [sym],
  };
}

// ─── /movers ────────────────────────────────────────────────────────────────

const moverTable = (title: string, rows: UniverseStock[], ctx: RunContext) =>
  stockTable(title, ['Stock', 'Close', 'Traded', 'Move'], rows.map((u) => ({ cells: [u.sym, inr(u.close), crore(u.valCr), pct(u.chg, 2)], tones: ['', '', '', toneOf(u.chg)] })), ctx, '/why');

export async function moversCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const side = /\b(?:losers?|fall(?:en|ers|ing)?|fell|down|worst)\b/i.test(arg) ? 'down' : /\b(?:gainers?|ris(?:en|ers|ing)|rose|up|best)\b/i.test(arg) ? 'up' : null;
  const both = /\bgainers?\b/i.test(arg) && /\blosers?\b/i.test(arg);
  const period = readPeriod(arg);
  const scope = await readScope((period.typed ? period.unknown : arg).replace(/\b(?:top|biggest|most|and|movers?|gainers?|losers?|fall(?:en|ers|ing)?|fell|down|worst|ris(?:en|ers|ing)|rose|up|best)\b/gi, ' '), ctx);
  if (scope.kind === 'nolist') return noListCard('movers', scope.name, ctx);
  const day = closeDay(ctx);
  const { list: all, whole } = sessionStocks(ctx);
  if (scope.kind === 'stock') return moverRank(scope.name, all, whole, ctx);
  if (period.typed) return periodMovers(period.key, scope, { up: side !== 'down' || both, down: side !== 'up' || both }, ctx);
  const list = all.filter((u) => (scope.members ? scope.members.has(u.sym) : u.valCr >= FLOOR));
  const noun = scope.members ? groupNoun(scope.name) : `${nseNoun(whole)} with at least ₹${FLOOR} Cr traded`;
  const up = list.filter((u) => u.chg > 0).sort((a, b) => b.chg - a.chg);
  const down = list.filter((u) => u.chg < 0).sort((a, b) => a.chg - b.chg);
  const wantUp = side !== 'down' || both;
  const wantDown = side !== 'up' || both;
  const each = wantUp && wantDown ? 7 : 12;
  const bars = [...(wantUp ? up.slice(0, each) : []), ...(wantDown ? down.slice(0, each).reverse() : [])];
  const headline = [wantUp && up[0] ? `${up[0].sym} rose most, ${pct(up[0].chg, 2)}` : '', wantDown && down[0] ? `${down[0].sym} fell most, ${pct(down[0].chg, 2)}` : ''].filter(Boolean).join('; ') || `No price change among ${noun}`;
  return {
    card: {
      kicker: `${wantUp && wantDown ? 'Top gainers and losers' : wantUp ? 'Top gainers' : 'Top losers'} · ${day}`,
      accent: up.length >= down.length ? 'green' : 'red',
      headline,
      sub: `Of ${count(list.length)} ${noun} on ${day}, ${count(up.length)} rose and ${count(down.length)} fell${scope.members ? '' : '. Funds are left out'}`,
      blocks: [
        ...unknownNote(scope, 'the whole of NSE is shown', ctx),
        ...(bars.length
          ? [
              {
                type: 'viz' as const,
                viz: 'divbars',
                height: 44 + bars.length * 19,
                data: { unit: '%', digits: 1, xLabel: 'Change from the close before', yLabel: 'Stock', legend: ['Rose', 'Fell'], items: bars.map((u) => ({ label: u.sym, value: u.chg, note: `${inr(u.close)} · ${crore(u.valCr)} traded` })) },
                caption: 'Measured from one close to the next.',
              },
            ]
          : []),
        ...(wantUp && up.length ? [moverTable(`Rose most: ${firstOf(Math.min(8, up.length), up.length)}`, up.slice(0, 8), ctx)] : []),
        ...(wantDown && down.length ? [moverTable(`Fell most: ${firstOf(Math.min(8, down.length), down.length)}`, down.slice(0, 8), ctx)] : []),
        ...bigMoveBlocks(list, ctx),
        ...(whole ? [] : [{ type: 'note' as const, text: 'The list of all NSE stocks has not loaded, so only the leading ones are covered.' }]),
      ],
    },
    summary: `${headline} on ${day}, of ${count(list.length)} ${noun}. ${wantUp ? `Rose most: ${up.slice(0, 5).map((u) => `${u.sym} ${pct(u.chg, 2)}`).join(', ')}. ` : ''}${wantDown ? `Fell most: ${down.slice(0, 5).map((u) => `${u.sym} ${pct(u.chg, 2)}`).join(', ')}.` : ''}`.trim(),
    sources: ['NSE Archives'],
    pills: [...(scope.members ? ['/movers'] : ['/movers nifty 50', '/movers fno']), '/active', '/heatmap', '/highs', '/breadth'],
  };
}

const OVER: Record<PeriodKey, string> = {
  '1W': 'over 1 week', '1M': 'over 1 month', '3M': 'over 3 months', '6M': 'over 6 months', YTD: 'this year so far', '1Y': 'over 1 year',
  '2Y': 'over 2 years', '3Y': 'over 3 years', '5Y': 'over 5 years', MAX: 'since the prices here begin',
};

/** "/movers losers 1w": the same list over a longer time, for the stocks whose past closes the site keeps. */
async function periodMovers(key: PeriodKey, scope: Scope, want: { up: boolean; down: boolean }, ctx: RunContext): Promise<CardPayload> {
  const day = closeDay(ctx);
  const codes = scope.members ? [...scope.members] : coreSnaps(ctx).map((s) => s.sym);
  await loadMembers(codes, ctx);
  const held = memberFigures(codes, ctx).flatMap((m) => {
    const change = m.snap && !m.snap.stale ? memberChange(m, key, ctx) : null;
    return change == null || m.close == null ? [] : [{ sym: m.sym, close: m.close, change, valCr: m.valCr }];
  });
  const noun = scope.members ? groupNoun(scope.name) : 'leading NSE stocks';
  const over = OVER[key];
  if (!held.length) return { error: `The prices here do not go back far enough for ${over.replace('over ', '')}.`, fix: 'Use a shorter time, for example /movers 1y.' };
  const up = held.filter((m) => m.change > 0).sort((a, b) => b.change - a.change);
  const down = held.filter((m) => m.change < 0).sort((a, b) => a.change - b.change);
  const each = want.up && want.down ? 7 : 12;
  const bars = [...(want.up ? up.slice(0, each) : []), ...(want.down ? down.slice(0, each).reverse() : [])];
  const headline = [want.up && up[0] ? `${up[0].sym} rose most ${over}, ${pct(up[0].change)}` : '', want.down && down[0] ? `${down[0].sym} fell most ${over}, ${pct(down[0].change)}` : ''].filter(Boolean).join('; ') || `No ${want.up ? 'gains' : 'falls'} ${over} among ${noun}`;
  const table = (title: string, rows: typeof held) => stockTable(title, ['Stock', 'Close', 'Traded', 'Move'], rows.map((m) => ({ cells: [m.sym, inr(m.close), crore(m.valCr), pct(m.change)], tones: ['', '', '', toneOf(m.change)] })), ctx, '/returns');
  const short = codes.length - held.length;
  return {
    card: {
      kicker: `${want.up && want.down ? 'Top gainers and losers' : want.up ? 'Top gainers' : 'Top losers'} · ${over[0].toUpperCase()}${over.slice(1)} to ${day}`,
      accent: up.length >= down.length ? 'green' : 'red',
      headline,
      sub: `Of ${count(held.length)} ${noun}, ${count(up.length)} rose and ${count(down.length)} fell. Dividends are left out`,
      blocks: [
        ...unknownNote(scope, 'the leading NSE stocks are shown', ctx),
        ...(bars.length
          ? [
              {
                type: 'viz' as const,
                viz: 'divbars',
                height: 44 + bars.length * 19,
                data: { unit: '%', digits: 1, xLabel: `Change ${over}`, yLabel: 'Stock', legend: ['Rose', 'Fell'], items: bars.map((m) => ({ label: m.sym, value: m.change, note: inr(m.close) })) },
                caption: `Measured to the close of ${day}.`,
              },
            ]
          : []),
        ...(want.up && up.length ? [table(`Rose most: ${firstOf(Math.min(8, up.length), up.length)}`, up.slice(0, 8))] : []),
        ...(want.down && down.length ? [table(`Fell most: ${firstOf(Math.min(8, down.length), down.length)}`, down.slice(0, 8))] : []),
        ...(scope.members ? [] : [{ type: 'note' as const, text: `Past prices of ${count(codes.length)} leading stocks are compared here. Smaller companies are in the list for one day only: /movers.` }]),
        ...(short ? [{ type: 'note' as const, text: `${plural(short, 'stock')} left out: not listed, or not traded, for the whole time.` }] : []),
      ],
    },
    summary: `${headline}, to ${day}, of ${count(held.length)} ${noun}. ${want.up ? `Rose most: ${up.slice(0, 5).map((m) => `${m.sym} ${pct(m.change)}`).join(', ')}. ` : ''}${want.down ? `Fell most: ${down.slice(0, 5).map((m) => `${m.sym} ${pct(m.change)}`).join(', ')}.` : ''}`.trim(),
    sources: ['NSE daily closing prices'],
    pills: [scope.members ? `/movers ${scope.name.startsWith('stocks') ? '' : scope.name}`.trim() : '/movers', '/movers losers 1m', '/movers gainers 1y', '/sectorheat', '/highs'],
  };
}

function moverRank(sym: string, all: UniverseStock[], whole: boolean, ctx: RunContext): CardPayload {
  const u = all.find((x) => x.sym === sym);
  if (!u) return notTraded('movers', sym, ctx);
  const day = closeDay(ctx);
  const better = all.filter((x) => x.chg > u.chg).length;
  const industry = industries(ctx).find(([, syms]) => syms.includes(sym));
  const peers = industry ? all.filter((x) => industry[1].includes(x.sym)).sort((a, b) => b.chg - a.chg) : [];
  const share = Math.round((better / all.length) * 100);
  const moved = u.chg === 0 ? 'did not change' : `${u.chg > 0 ? 'rose' : 'fell'} ${Math.abs(u.chg) < 0.005 ? 'by less than 0.01' : num(Math.abs(u.chg))}%`;
  const headline = `${sym} ${moved}; ${better === 0 ? 'no stock did better' : share < 1 ? `only ${plural(better, 'stock')} did better` : share > 99 ? `only ${plural(all.length - better - 1, 'stock')} did no better` : `${share}% of stocks did better`}`;
  return {
    card: {
      kicker: `${sym} among the day's movers · ${day}`,
      accent: u.chg >= 0 ? 'green' : 'red',
      headline,
      sub: `${plainName(u.name)} closed at ${inr(u.close)} on ${day}: number ${count(better + 1)} of ${count(all.length)} ${nseNoun(whole)} from the biggest rise down`,
      blocks: [
        { type: 'kpis', items: [{ label: 'Close', value: inr(u.close), change: u.chg }, { label: 'Traded', value: crore(u.valCr) }, { label: 'Delivered', value: u.delivPct ? level(u.delivPct) : '—' }] },
        ...(peers.length > 2
          ? [
              {
                type: 'viz' as const,
                viz: 'divbars',
                height: 44 + Math.min(14, peers.length) * 19,
                data: { unit: '%', digits: 1, xLabel: 'Change from the close before', yLabel: 'Stock', legend: ['Rose', 'Fell'], items: around(peers, sym, 14).map((x) => ({ label: x.sym === sym ? `${sym} ◂` : x.sym, value: x.chg })) },
                caption: `${sym} next to ${industry![0]} stocks: number ${peers.findIndex((x) => x.sym === sym) + 1} of ${peers.length}.`,
              },
            ]
          : []),
      ],
    },
    summary: `${headline} on ${day}. It closed at ${inr(u.close)}, number ${count(better + 1)} of ${count(all.length)} ${nseNoun(whole)} by the day's change.${peers.length > 2 ? ` In ${industry![0]} it was number ${peers.findIndex((x) => x.sym === sym) + 1} of ${peers.length}.` : ''}`,
    sources: ['NSE Archives'],
    pills: [`/why ${sym}`, `/ta ${sym}`, '/movers'],
    symbols: [sym],
  };
}

/** Up to `max` of a sorted list with `sym` among them. */
function around(list: UniverseStock[], sym: string, max: number): UniverseStock[] {
  const at = list.findIndex((u) => u.sym === sym);
  const from = Math.max(0, Math.min(list.length - max, at - Math.floor(max / 2)));
  return list.slice(from, from + max);
}

// ─── /active and /turnovertop ───────────────────────────────────────────────

export async function activeCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'nolist') return noListCard('active', scope.name, ctx);
  const { list: all, whole } = sessionStocks(ctx);
  if (scope.kind === 'stock') return turnoverRank('active', scope.name, all, whole, ctx);
  const day = closeDay(ctx);
  const list = all.filter((u) => !scope.members || scope.members.has(u.sym)).sort(byValue);
  const noun = scope.members ? groupNoun(scope.name) : nseNoun(whole);
  const top = list.slice(0, 12);
  if (!top.length) return nothingHere('active', noun, ctx);
  const sum = total(list);
  const byShares = [...list].sort((a, b) => b.vol - a.vol).slice(0, 8);
  const headline = `${top[0].sym} had the most money traded: ${crore(top[0].valCr)}`;
  return {
    card: {
      kicker: `Most active stocks · ${day}`,
      accent: 'blue',
      headline,
      sub: `${level((top[0].valCr / sum) * 100)} of the ${crore(sum)} traded in ${count(list.length)} ${noun} on ${day}. By number of shares: ${byShares[0].sym}, ${shares(byShares[0].vol)}`,
      blocks: [
        ...unknownNote(scope, 'the whole of NSE is shown', ctx),
        {
          type: 'viz',
          viz: 'divbars',
          height: 44 + top.length * 19,
          data: { unit: '₹ Cr', digits: 0, xLabel: 'Money traded, ₹ crore', yLabel: 'Stock', legend: ['Price rose', 'Price fell', 'No change'], items: top.map((u) => ({ label: u.sym, value: Math.round(u.valCr), tone: toneOf(u.chg) || 'flat', note: `${pct(u.chg, 2)} on the day` })) },
          caption: 'Length: rupees traded. Green: the price rose on the day; red: it fell.',
        },
        stockTable(`By money traded: ${firstOf(Math.min(8, list.length), list.length)}`, ['Stock', 'Traded', 'Delivered', 'Move'], top.slice(0, 8).map((u) => ({ cells: [u.sym, crore(u.valCr), u.delivPct ? level(u.delivPct) : '—', pct(u.chg, 2)], tones: ['', '', '', toneOf(u.chg)] })), ctx, '/why'),
        stockTable('By number of shares', ['Stock', 'Shares', 'Close', 'Move'], byShares.map((u) => ({ cells: [u.sym, shares(u.vol), inr(u.close), pct(u.chg, 2)], tones: ['', '', '', toneOf(u.chg)] })), ctx, '/why'),
        ...bigMoveBlocks(list, ctx),
        { type: 'note', text: 'Ranking by shares favours low-priced stocks, where the same money buys many more of them. Money traded is the fairer yardstick.' },
      ],
    },
    summary: `${headline} on ${day}, ${level((top[0].valCr / sum) * 100)} of the ${crore(sum)} traded in ${count(list.length)} ${noun}. Next: ${top.slice(1, 5).map((u) => `${u.sym} ${crore(u.valCr)}`).join(', ')}. Most shares: ${byShares.slice(0, 3).map((u) => `${u.sym} ${shares(u.vol)}`).join(', ')}.`,
    sources: ['NSE Archives'],
    pills: ['/turnovertop', '/volume', '/movers', '/delivmap'],
  };
}

const nothingHere = (id: string, noun: string, ctx: RunContext): CardPayload => ({
  card: { kicker: `/${id} · ${closeDay(ctx)}`, accent: 'blue', headline: `None of the ${noun} traded on ${closeDay(ctx)}`, sub: 'So there is nothing to rank', blocks: [{ type: 'rows', rows: [{ title: 'The whole of NSE instead', action: `/${id}` }] }] },
  summary: `None of the ${noun} traded on ${closeDay(ctx)}.`,
  sources: ['NSE Archives'],
  pills: [`/${id}`],
  nothingToday: true,
});

/** How many of the most traded stocks it takes to reach a share of the whole. */
const reach = (sorted: UniverseStock[], share: number) => {
  const goal = total(sorted) * share;
  let run = 0;
  return sorted.findIndex((u) => (run += u.valCr) >= goal) + 1;
};

export async function turnovertopCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'nolist') return noListCard('turnovertop', scope.name, ctx);
  const { list: all, whole } = sessionStocks(ctx);
  if (scope.kind === 'stock') return turnoverRank('turnovertop', scope.name, all, whole, ctx);
  const day = closeDay(ctx);
  const list = all.filter((u) => !scope.members || scope.members.has(u.sym)).sort(byValue);
  const noun = scope.members ? groupNoun(scope.name) : nseNoun(whole);
  if (list.length < 5) return nothingHere('turnovertop', noun, ctx);
  const sum = total(list);
  const first = Math.min(10, Math.ceil(list.length / 3));
  const top = list.slice(0, first);
  const half = reach(list, 0.5);
  const most = reach(list, 0.8);
  let run = 0;
  const points = [[0, 0], ...list.map((u, i) => [i + 1, r2(((run += u.valCr) / sum) * 100)])];
  const thin = points.filter(([x]) => x <= 60 || x % Math.ceil(list.length / 120) === 0 || x === list.length);
  const headline = `The ${first} most traded stocks made ${level((total(top) / sum) * 100, 0)} of all trading`;
  const row = (u: UniverseStock) => ({ cells: [u.sym, crore(u.valCr), level((u.valCr / sum) * 100), pct(u.chg, 2)], tones: ['', '', '', toneOf(u.chg)] });
  return {
    card: {
      kicker: `How concentrated trading was · ${day}`,
      accent: 'blue',
      headline,
      sub: `${crore(sum)} changed hands in ${count(list.length)} ${noun} on ${day}. Half of it was in ${plural(half, 'stock')}, 80% in ${count(most)}`,
      blocks: [
        ...unknownNote(scope, 'the whole of NSE is shown', ctx),
        {
          type: 'viz',
          viz: 'pareto',
          height: 230,
          data: { unit: '₹ Cr', yLabel: 'Money traded, ₹ Cr', xLabel: 'Stock', shareLabel: 'Running share', total: r2(sum), marks: [25, 50], items: list.slice(0, 12).map((u) => ({ label: u.sym, value: Math.round(u.valCr), note: pct(u.chg, 2) })) },
          caption: 'Bars: money traded in each. Line: the share of the whole they make together, counted from the left.',
        },
        {
          type: 'viz',
          viz: 'curve',
          height: 190,
          data: { xLabel: 'Number of stocks, most traded first', yLabel: 'Share of trading', yFmt: 'pct', zero: true, series: [{ name: 'Running share', color: 'blue', points: thin }], markers: [{ x: half, label: 'Half:', color: 'saffron' }, { x: most, label: '80%:', color: 'muted' }] },
          caption: 'The steeper the start, the more the day was about a few stocks.',
        },
        stockTable(`${first} of ${count(list.length)}, most traded first`, ['Stock', 'Traded', 'Share', 'Move'], top.map(row), ctx, '/why'),
        ...(scope.members ? [] : [{ type: 'note' as const, text: 'Shares of companies only: funds are left out of the total. The website holds the total of each day for the leading stocks alone, so this cannot be compared with an earlier day.' }]),
      ],
    },
    summary: `${headline} on ${day}: ${crore(total(top))} of ${crore(sum)} in ${count(list.length)} ${noun}. Half of all trading was in ${plural(half, 'stock')} and 80% in ${count(most)}. Most traded: ${top.slice(0, 4).map((u) => `${u.sym} ${crore(u.valCr)}`).join(', ')}.`,
    sources: ['NSE Archives'],
    pills: ['/active', '/updownvol', '/delivmap', '/movers'],
  };
}

function turnoverRank(id: string, sym: string, all: UniverseStock[], whole: boolean, ctx: RunContext): CardPayload {
  const sorted = [...all].sort(byValue);
  const at = sorted.findIndex((u) => u.sym === sym);
  if (at < 0) return notTraded(id, sym, ctx);
  const u = sorted[at];
  const day = closeDay(ctx);
  const sum = total(all);
  const headline = `${sym} was number ${count(at + 1)} of ${count(all.length)} by money traded: ${crore(u.valCr)}`;
  return {
    card: {
      kicker: `${sym} · trading · ${day}`,
      accent: 'blue',
      headline,
      sub: `${shares(u.vol)} shares of ${plainName(u.name)} changed hands on ${day}, ${num((u.valCr / sum) * 100)}% of the ${crore(sum)} in all ${nseNoun(whole)}`,
      blocks: [
        { type: 'kpis', items: [{ label: 'Close', value: inr(u.close), change: u.chg }, { label: 'Average price paid', value: inr((u.valCr * 1e7) / u.vol), sub: 'money ÷ shares' }, { label: 'Delivered', value: u.delivPct ? level(u.delivPct) : '—' }] },
        stockTable('Its neighbours in the ranking', ['Stock', 'Traded', 'Shares', 'Move'], around(sorted, sym, 7).map((x) => ({ cells: [x.sym, crore(x.valCr), shares(x.vol), pct(x.chg, 2)], tones: ['', '', '', toneOf(x.chg)], ...(x.sym === sym ? { highlight: true } : {}) })), ctx, '/why'),
      ],
    },
    summary: `${headline} on ${day} (${shares(u.vol)} shares, ${num((u.valCr / sum) * 100)}% of all trading in ${nseNoun(whole)}).`,
    sources: ['NSE Archives'],
    pills: [`/volume ${sym}`, `/delivery ${sym}`, `/${id}`],
    symbols: [sym],
  };
}

// ─── /heatmap ───────────────────────────────────────────────────────────────

const BANDS: { label: string; min: number; max: number; tone: string }[] = [
  { label: 'over +5%', min: 5, max: Infinity, tone: 'up' },
  { label: '+2% to +5%', min: 2, max: 5, tone: 'up' },
  { label: '0 to +2%', min: 1e-9, max: 2, tone: 'up' },
  { label: 'no change', min: 0, max: 1e-9, tone: 'flat' },
  { label: '−2% to 0', min: -2, max: 0, tone: 'down' },
  { label: '−5% to −2%', min: -5, max: -2, tone: 'down' },
  { label: 'under −5%', min: -Infinity, max: -5, tone: 'down' },
];
const LISTED = 60;

export async function heatmapCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  let scope: Scope = await readScope(arg, ctx);
  if (scope.kind === 'nolist') return noListCard('heatmap', scope.name, ctx);
  const day = closeDay(ctx);
  const { list: all, whole } = sessionStocks(ctx);
  const asked = scope.kind === 'stock' ? scope.name : '';
  if (asked) {
    const home = industries(ctx).find(([, syms]) => syms.includes(asked));
    if (!home) return all.some((u) => u.sym === asked) ? moverRank(asked, all, whole, ctx) : notTraded('heatmap', asked, ctx);
    scope = { ...scope, kind: 'group', name: home[0], members: new Set(home[1]) };
  }
  const list = all.filter((u) => !scope.members || scope.members.has(u.sym)).sort(byValue);
  const noun = scope.members ? groupNoun(scope.name) : nseNoun(whole);
  if (!list.length) return nothingHere('heatmap', noun, ctx);
  const mine = watched(ctx);
  const tiles = list.slice(0, scope.members ? 50 : 30);
  const up = list.filter((u) => u.chg > 0);
  const down = list.filter((u) => u.chg < 0);
  const idx = scope.members ? ctx.panel.indices[scope.name] : ctx.panel.indices['Nifty 50'];
  const idxLine = idx && idx.date === ctx.panel.asOf ? `The ${scope.members ? scope.name : 'Nifty 50'} ${idx.chg === 0 ? 'did not change' : `${idx.chg > 0 ? 'rose' : 'fell'} ${num(Math.abs(idx.chg))}%`}` : '';
  const ranked = (scope.members ? [...list] : list.filter((u) => u.valCr >= FLOOR)).sort((a, b) => b.chg - a.chg);
  const extremes = ranked.length ? `${scope.members ? '' : `Of those with ₹${FLOOR} Cr or more traded, `}${ranked[0].sym} did best (${pct(ranked[0].chg, 2)}) and ${ranked[ranked.length - 1].sym} worst (${pct(ranked[ranked.length - 1].chg, 2)})` : '';
  const headline = `${count(up.length)} of ${count(list.length)} ${noun} rose, ${count(down.length)} fell`;
  const bands = BANDS.map((b) => ({ ...b, stocks: list.filter((u) => u.chg >= b.min && u.chg < b.max) }));
  const blocks: CardBlock[] = [
    ...unknownNote(scope, 'the whole of NSE is shown', ctx),
    {
      type: 'viz',
      viz: 'treemap',
      height: 265,
      data: { items: tiles.map((u) => ({ label: u.sym, value: u.valCr * 1e7, change: u.chg, price: u.close, mine: mine.has(u.sym) })) },
      caption: `${tiles.length === list.length ? `All ${list.length} ${noun}` : `The ${tiles.length} ${scope.members ? noun : 'NSE stocks'} with the most money traded`} on ${day}. Bigger tile: more rupees traded. Green rose, red fell.`,
    },
    {
      type: 'viz',
      viz: 'divbars',
      height: 185,
      data: {
        unit: '',
        xLabel: 'Number of stocks',
        yLabel: 'Move on the day',
        legend: ['Rose', 'Fell', 'No change'],
        digits: 0,
        items: bands.map((b) => ({ label: b.label, value: b.stocks.length, tone: b.tone, note: 'Tap to list them' })),
        drilldowns: Object.fromEntries(bands.map((b) => [b.label, { label: b.label, tone: b.tone, items: b.stocks.slice(0, LISTED).map((u) => ({ sym: u.sym, name: plainName(u.name), price: u.close, change: u.chg, turnoverCr: u.valCr, action: `/anomalies ${u.sym}` })) }])),
        drillTitle: `Stocks by move, ${day}`,
      },
      caption: `All ${count(list.length)} ${noun} by how far they moved. Tap a bar to list its stocks${bands.some((b) => b.stocks.length > LISTED) ? `, the ${LISTED} most traded at most` : ''}.`,
    },
    stockTable(ranked.length <= 16 ? 'Every stock, best first' : `The five best and five worst${scope.members ? '' : ` with at least ₹${FLOOR} Cr traded`}`, ['Stock', 'Close', 'Traded', 'Move'], (ranked.length <= 16 ? ranked : [...ranked.slice(0, 5), ...ranked.slice(-5)]).map((u) => ({ cells: [u.sym, inr(u.close), crore(u.valCr), pct(u.chg, 2)], tones: ['', '', '', toneOf(u.chg)], ...(u.sym === asked ? { highlight: true } : {}) })), ctx, '/why'),
    ...(asked ? [{ type: 'note' as const, text: `${asked} belongs to ${scope.name}, so this is that sector. It was number ${ranked.findIndex((u) => u.sym === asked) + 1} of ${ranked.length} on the day.` }] : []),
  ];
  const { leading } = marketBreadth(ctx);
  return {
    card: {
      kicker: `Heatmap · ${scope.members ? scope.name : 'NSE'} · ${day}`,
      accent: up.length >= down.length ? 'green' : 'red',
      headline,
      sub: `Close of ${day}${idxLine ? `. ${idxLine}` : ''}${extremes ? `. ${extremes}` : ''}`,
      tone: up.length >= down.length ? 'up' : 'down',
      blocks: [...blocks, ...(scope.members ? [] : [{ type: 'note' as const, text: `Among the ${leading.total} leading stocks, ${leading.rose} rose and ${leading.fell} fell. Type an index or sector after /heatmap to see only its stocks.` }])],
    },
    summary: `${headline} on ${day}. ${idxLine ? `${idxLine}. ` : ''}${scope.members ? '' : `Among ${leading.total} leading stocks ${leading.rose} rose and ${leading.fell} fell. `}Best: ${ranked.slice(0, 3).map((u) => `${u.sym} ${pct(u.chg, 2)}`).join(', ')}; worst: ${ranked.slice(-3).reverse().map((u) => `${u.sym} ${pct(u.chg, 2)}`).join(', ')}.`,
    sources: ['NSE Archives', ...(scope.members ? ['NSE index lists'] : [])],
    pills: [scope.members ? `/movers ${scope.name}` : '/heatmap bank', scope.members ? `/breadthmap ${scope.name}` : '/heatmap nifty 50', '/sectorboard', '/active'],
    ...(asked ? { symbols: [asked] } : {}),
  };
}

// ─── /highs ─────────────────────────────────────────────────────────────────

export async function highsCard(arg: string, ctx: RunContext, oneStock: (arg: string, ctx: RunContext) => Promise<CardPayload>): Promise<CardPayload> {
  const scope = await readScope(arg.replace(/\b(?:new|52|week|high|highs|low|lows)\b/gi, ' '), ctx);
  if (scope.kind === 'nolist') return noListCard('highs', scope.name, ctx);
  if (scope.kind === 'stock') return oneStock(scope.name, ctx);
  const day = closeDay(ctx);
  const session = sessionStocks(ctx);
  // A directory saved before it carried the yearly range leaves only the leading stocks, whose history is always here.
  const has = session.list.some((u) => u.hi52);
  const ranges = has ? new Map<string, Snap>() : new Map(coreSnaps(ctx).map((s) => [s.sym, s]));
  const whole = session.whole && has;
  const aged = session.list.flatMap((u) => {
    const hi = u.hi52 ?? ranges.get(u.sym)?.hi52;
    const lo = u.lo52 ?? ranges.get(u.sym)?.lo52;
    return hi && lo && (!scope.members || scope.members.has(u.sym)) ? [{ u, high: u.close >= r2(hi), low: u.close <= r2(lo) }] : [];
  });
  const noun = scope.members ? groupNoun(scope.name) : nseNoun(whole);
  const highs = aged.filter((x) => x.high && !x.low).map((x) => x.u).sort(byValue);
  const lows = aged.filter((x) => x.low && !x.high).map((x) => x.u).sort(byValue);
  const none = highs.length + lows.length === 0;
  const headline = none ? `None of ${count(aged.length)} ${noun} closed at a new 52-week high or low` : `${highs.length} closed at a new 52-week high, ${lows.length} at a new low`;
  const moved = [...highs, ...lows].filter((u) => scope.members || u.valCr >= FLOOR).sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg)).slice(0, 12).sort((a, b) => b.chg - a.chg);
  const isHigh = new Set(highs.map((u) => u.sym));
  const list = (title: string, stocks: UniverseStock[]) =>
    stocks.length ? [stockTable(`${title}: ${firstOf(Math.min(8, stocks.length), stocks.length)}, most traded first`, ['Stock', 'Close', 'Traded', 'Move'], stocks.slice(0, 8).map((u) => ({ cells: [u.sym, inr(u.close), crore(u.valCr), pct(u.chg, 2)], tones: ['', '', '', toneOf(u.chg)] })), ctx, '/wk52')] : [];
  return {
    card: {
      kicker: `New 52-week highs and lows · ${day}`,
      accent: highs.length >= lows.length ? 'green' : 'red',
      headline,
      sub: none ? `Close of ${day}. For how near one of them is, type /wk52 and its name` : `Of ${count(aged.length)} ${noun} that traded on ${day} and have a year of prices. ${highs.length === lows.length ? 'The two sides are even' : highs.length > lows.length ? 'Highs lead' : 'Lows lead'}`,
      tone: highs.length >= lows.length ? 'up' : 'down',
      blocks: [
        ...unknownNote(scope, 'the whole of NSE is shown', ctx),
        ...(highs.length + lows.length
          ? [
              {
                type: 'viz' as const,
                viz: 'donut',
                height: 165,
                data: { centre: count(highs.length + lows.length), centreLabel: 'at an extreme', nameLabel: 'Closed at', valueLabel: 'Stocks', unit: '', items: [{ label: 'New high', value: highs.length, color: 'green' }, { label: 'New low', value: lows.length, color: 'red' }] },
                caption: `${level(((highs.length + lows.length) / aged.length) * 100)} of the ${count(aged.length)} ${noun} counted.`,
              },
            ]
          : []),
        ...list('New highs', highs),
        ...list('New lows', lows),
        ...(moved.length > 2
          ? [
              {
                type: 'viz' as const,
                viz: 'divbars',
                height: 44 + moved.length * 19,
                data: { unit: '%', digits: 1, xLabel: 'Change on the day', yLabel: 'Stock', legend: ['At a high', 'At a low'], items: moved.map((u) => ({ label: u.sym, value: u.chg, tone: isHigh.has(u.sym) ? 'up' : 'down', note: isHigh.has(u.sym) ? 'New high' : 'New low' })) },
                caption: `Those that moved most on the day${scope.members ? '' : `, with at least ₹${FLOOR} Cr traded`}.`,
              },
            ]
          : []),
        { type: 'note', text: `Highs and lows are of closing prices, corrected for splits and bonuses, so a peak during the day does not count.${whole ? '' : ' Only the leading stocks are covered.'}` },
      ],
    },
    summary: `${headline} on ${day}, of ${count(aged.length)} ${noun} with a year of prices.${highs.length ? ` Highs: ${highs.slice(0, 5).map((u) => u.sym).join(', ')}.` : ''}${lows.length ? ` Lows: ${lows.slice(0, 5).map((u) => u.sym).join(', ')}.` : ''}`,
    sources: ['NSE Archives', 'NSE History'],
    pills: ['/newhighs', '/nearlows', '/hilo', '/wk52'],
    ...(highs.length && lows.length ? {} : { nothingToday: true }),
  };
}

// ─── /bands and /circuits ───────────────────────────────────────────────────

const LIMITS = [5, 10, 20];
/** NSE's smallest price step at each price. A limit is rounded to a whole step, so a close at it can miss the exact % by that much. */
const step = (price: number) => (price < 250 ? 0.01 : price < 1000 ? 0.05 : price < 5000 ? 0.1 : price < 10000 ? 0.5 : price < 20000 ? 1 : 5);
function atLimit(u: UniverseStock, limit: number): boolean {
  const before = u.close / (1 + u.chg / 100);
  const short = limit - Math.abs(u.chg);
  return short >= -0.006 && short <= (step(before) / before) * 100 + 0.006;
}

const NO_LIST = "NSE's list of stocks that hit their price limit is not among the data files here";

export async function limitsCard(id: string, arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'nolist') return noListCard(id, scope.name, ctx);
  const day = closeDay(ctx);
  const { list: all, whole } = sessionStocks(ctx);
  if (scope.kind === 'stock') return limitOfOne(id, scope.name, all, ctx);
  const list = all.filter((u) => !scope.members || scope.members.has(u.sym));
  const noun = scope.members ? groupNoun(scope.name) : nseNoun(whole);
  const hits = LIMITS.map((limit) => ({ limit, up: list.filter((u) => u.chg > 0 && atLimit(u, limit)), down: list.filter((u) => u.chg < 0 && atLimit(u, limit)) }));
  const up = hits.flatMap((h) => h.up).sort(byValue);
  const down = hits.flatMap((h) => h.down).sort(byValue);
  const limitOf = new Map(hits.flatMap((h) => [...h.up, ...h.down].map((u) => [u.sym, h.limit])));
  // How many stocks end up at 4.5% and 5.5% says how many would be at 5% by chance alone.
  const chance = Math.round([4.5, 5.5].reduce((a, v) => a + list.filter((u) => atLimit(u, v)).length, 0) / 2);
  const both = [...up, ...down].sort(byValue);
  const headline = both.length ? `${count(both.length)} stocks closed at what looks like a price limit` : 'No stock closed at what looks like a price limit';
  const dots = both.filter((u) => u.hi52).slice(0, 80).map((u) => ({ label: u.sym, x: r2((u.close / u.hi52! - 1) * 100), size: u.valCr, color: u.chg > 0 ? 'green' : 'red', note: `${pct(u.chg, 2)} on the day` }));
  const rows = (stocks: UniverseStock[], title: string) =>
    stocks.length ? [stockTable(`${title}: ${firstOf(Math.min(8, stocks.length), stocks.length)}, most traded first`, ['Stock', 'Close', 'Traded', 'Move'], stocks.slice(0, 8).map((u) => ({ cells: [u.sym, inr(u.close), crore(u.valCr), pct(u.chg, 2)], tones: ['', '', '', toneOf(u.chg)] })), ctx, '/why')] : [];
  const five = hits[0].up.length + hits[0].down.length;
  return {
    card: {
      kicker: `Price limits · ${day}`,
      accent: 'saffron',
      headline,
      sub: `${up.length} went up and ${down.length} down by almost exactly 5%, 10% or 20% on ${day}, of ${count(list.length)} ${noun}. ${NO_LIST}, so this is read from closing prices.`,
      blocks: [
        ...unknownNote(scope, 'the whole of NSE is shown', ctx),
        ...(both.length
          ? id === 'bands'
            ? [
                {
                  type: 'viz' as const,
                  viz: 'donut',
                  height: 165,
                  data: { centre: count(both.length), centreLabel: 'likely', nameLabel: 'Closed at its', valueLabel: 'Stocks', unit: '', items: [{ label: 'Upper limit', value: up.length, color: 'green' }, { label: 'Lower limit', value: down.length, color: 'red' }] },
                  caption: 'Stocks whose close is 5%, 10% or 20% away from the close before, to the nearest price step.',
                },
              ]
            : [
                {
                  type: 'viz' as const,
                  viz: 'butterfly',
                  height: 150,
                  data: { left: 'Down', right: 'Up', unit: 'stocks', yLabel: 'Limit, %', xLabel: 'Stocks', rows: hits.map((h) => ({ strike: h.limit, left: h.down.length, right: h.up.length })) },
                  caption: 'Likely limit hits by the size of the limit: down on the left, up on the right.',
                },
              ]
          : []),
        ...rows(up, 'Up to a likely limit'),
        ...rows(down, 'Down to a likely limit'),
        ...(id === 'circuits' && dots.length > 4
          ? [
              {
                type: 'viz' as const,
                viz: 'strip',
                height: 170,
                data: { xLabel: 'Below the 52-week high', unit: '%', digits: 0, sizeLabel: 'Bigger dot: more traded', legend: [['Up', 'green'], ['Down', 'red']], rows: [{ label: 'Likely at a limit', points: dots.map((d, i) => ({ ...d, tag: i < 5 })) }] },
                caption: `How far ${dots.length < both.length ? `${dots.length} of the ${both.length} are below their highest close of the past year; ${both.length > 80 && dots.length === 80 ? 'the most traded are shown' : 'the others have less than a year of prices'}` : 'each of them is below its highest close of the past year'}. Right: near the high.`,
              },
            ]
          : []),
        {
          type: 'note',
          text: `A price limit (circuit) is the most NSE lets a stock move in a day. This is a likeness, not NSE's list: ${five ? `of the ${five} at 5%, about ${Math.min(chance, five)} would be there by chance, while 10% and 20% are rarely chance. ` : ''}The 2% limit cannot be told from an ordinary move, and stocks that touched a limit during the day but closed elsewhere are missed.`,
        },
      ],
    },
    summary: `${NO_LIST}. Read from closes, ${count(both.length)} of ${count(list.length)} ${noun} moved almost exactly 5%, 10% or 20% on ${day}, which looks like a limit: ${up.length} up, ${down.length} down. Most traded: ${both.slice(0, 5).map((u) => `${u.sym} (${pct(u.chg, 2)}, ${limitOf.get(u.sym)}% limit)`).join(', ')}.`,
    sources: ['NSE Archives'],
    pills: [id === 'bands' ? '/circuits' : '/bands', '/movers', '/highs', '/intradaychurn'],
    ...(up.length && down.length ? {} : { nothingToday: true }),
  };
}

function limitOfOne(id: string, sym: string, all: UniverseStock[], ctx: RunContext): CardPayload {
  const u = all.find((x) => x.sym === sym);
  if (!u) return notTraded(id, sym, ctx);
  const hit = LIMITS.find((l) => atLimit(u, l));
  const day = closeDay(ctx);
  const headline = hit ? `${sym} closed ${u.chg > 0 ? 'up' : 'down'} by what looks like a ${hit}% limit` : `${sym} did not close at a price limit, as far as closes can show`;
  return {
    card: {
      kicker: `${sym} · price limit · ${day}`,
      accent: hit ? 'saffron' : 'blue',
      headline,
      sub: `It moved ${pct(u.chg, 2)} to ${inr(u.close)} on ${day}. The website does not know which limit NSE has set for it`,
      blocks: [{ type: 'note', text: 'Limits are usually 2%, 5%, 10% or 20%; stocks with futures and options have none that is fixed. NSE shows the limit of a stock on its own page for it.' }],
    },
    summary: `${headline}: it moved ${pct(u.chg, 2)} to ${inr(u.close)} on ${day}. The limit NSE has set for it is not among the data files here.`,
    sources: ['NSE Archives'],
    pills: [`/why ${sym}`, `/quote ${sym}`, `/${id}`],
    symbols: [sym],
  };
}

// ─── Questions the data cannot answer ───────────────────────────────────────

/** /preopen: the opening auction (9:00 to 9:08 am) is not in any file here. */
export async function preopenCard(ctx: RunContext): Promise<CardPayload> {
  const day = closeDay(ctx);
  const { list } = sessionStocks(ctx);
  const top = list.filter((u) => u.valCr >= 25).sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg)).slice(0, 8);
  return {
    card: {
      kicker: 'Before the market opens',
      accent: 'blue',
      headline: 'This website has no opening-auction prices',
      sub: `NSE matches orders from 9:00 to 9:08 am and shows the likely opening prices on its own site. Here there are closing prices only, the latest of ${day}`,
      blocks: [
        {
          type: 'rows',
          title: 'What you can see here instead',
          rows: [
            { title: 'Is the market open today?', sub: 'Trading hours and the next holiday', action: '/status' },
            { title: 'Latest company filings', sub: 'Results, orders and board news after the close', action: '/bse' },
            { title: 'Latest headlines', sub: 'What came out since the last close', action: '/news' },
          ],
        },
        ...(top.length ? [stockTable(`Biggest moves at the last close, ${day} (₹25 Cr or more traded)`, ['Stock', 'Close', 'Traded', 'Move'], top.map((u) => ({ cells: [u.sym, inr(u.close), crore(u.valCr), pct(u.chg, 2)], tones: ['', '', '', toneOf(u.chg)] })), ctx, '/why')] : []),
        { type: 'note', text: 'These are moves over the whole day, from one close to the next. They are not opening gaps.' },
      ],
    },
    summary: `There are no opening-auction (9:00 to 9:08 am) prices on this website, so it cannot show gap-ups or gap-downs. It holds closing prices, the latest of ${day}: see /movers. NSE shows the auction on its own site.`,
    sources: ['NSE Archives'],
    pills: ['/status', '/movers', '/bse', '/news'],
  };
}

/** /tradesize: the number of trades is not in the data, so rupees per trade cannot be worked out. */
export async function tradesizeCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  const day = closeDay(ctx);
  const { list, whole } = sessionStocks(ctx);
  const u = scope.kind === 'stock' ? list.find((x) => x.sym === scope.name) : null;
  const sorted = [...list].sort(byValue);
  const tiers = [[0, 100, 'The 100 most traded'], [100, 500, 'Ranks 101 to 500'], [500, sorted.length, 'All the others']] as const;
  return {
    card: {
      kicker: u ? `${u.sym} · trade size` : 'Trade size',
      accent: 'blue',
      headline: 'The number of trades is not in the data here, so the average trade size is not known',
      sub: u ? `For ${u.sym} there is the money and the shares traded on ${day}, but not in how many trades` : `There is the money traded in each stock on ${day}, but not in how many trades`,
      blocks: [
        ...unknownNote(scope, `this covers all ${nseNoun(whole)}`, ctx),
        u
          ? { type: 'kpis', items: [{ label: 'Money traded', value: crore(u.valCr), sub: day }, { label: 'Shares traded', value: shares(u.vol) }, { label: 'Average price paid', value: inr((u.valCr * 1e7) / u.vol), sub: 'money ÷ shares' }, { label: 'Delivered', value: u.delivPct ? level(u.delivPct) : '—' }] }
          : {
              type: 'table',
              title: 'What is known: money traded and delivered, by size',
              headers: ['Stocks', 'Middle stock', 'Together', 'Delivered'],
              rows: tiers.flatMap(([from, to, label]) => {
                const part = sorted.slice(from, to);
                return part.length ? [{ cells: [label, crore(middle(part.map((x) => x.valCr)) ?? 0), crore(total(part)), level(middle(part.filter((x) => x.delivPct > 0).map((x) => x.delivPct)))] }] : [];
              }),
            },
        { type: 'rows', title: 'Close to what you asked', rows: [{ title: 'Large single trades', sub: 'Bulk and block deals with the buyer and the seller', action: '/tape deals' }, { title: u ? `${u.sym}: how much was delivered` : 'Who was bought to keep', sub: 'Share of the day\'s trading that was delivered', action: u ? `/delivery ${u.sym}` : '/delivmap' }] },
      ],
    },
    summary: `The average trade size cannot be worked out here: the daily files hold money and shares traded, not the number of trades.${u ? ` ${u.sym} traded ${crore(u.valCr)} in ${shares(u.vol)} shares on ${day}.` : ''} For large single trades, see /tape deals.`,
    sources: ['NSE Archives'],
    pills: ['/tape deals', '/turnovertop', '/delivmap'],
    ...(u ? { symbols: [u.sym] } : {}),
  };
}

/** /pricebands: which limit NSE has set for each stock is not in the daily files. */
export async function pricebandsCard(ctx: RunContext): Promise<CardPayload> {
  return {
    card: {
      kicker: 'Price bands',
      accent: 'blue',
      headline: "Each stock's price band is not in the daily data here",
      sub: 'A price band is the most NSE lets a stock move in a day: 2%, 5%, 10%, 20%, or none that is fixed for stocks with futures and options',
      blocks: [
        {
          type: 'table',
          title: 'What a band means for someone trading the stock',
          headers: ['Band', 'Which stocks', 'If it is hit'],
          rows: [
            { cells: ['2% or 5%', 'Under watch, or swinging wildly', 'Buyers or sellers can be missing for days'] },
            { cells: ['10%', 'In between', 'The price goes no further that day'] },
            { cells: ['20%', 'Most stocks', 'The price goes no further that day'] },
            { cells: ['None fixed', 'With futures and options', 'The range is widened after a pause'] },
          ],
        },
        { type: 'rows', title: 'Close to what you asked', rows: [{ title: 'Stocks that closed at what looks like their limit', sub: `Read from the closes of ${closeDay(ctx)}`, action: '/circuits' }, { title: 'Stocks in the F&O ban', action: '/foban' }] },
      ],
    },
    summary: `Which price band NSE has set for each stock is not in the daily data here. /circuits reads likely limit hits from the closes of ${closeDay(ctx)}.`,
    sources: ['NSE rules'],
    pills: ['/circuits', '/bands', '/foban'],
  };
}

/** /seriesmix: the files do not say which board a stock trades on; they do tell companies from funds. */
export async function seriesmixCard(ctx: RunContext): Promise<CardPayload> {
  const day = closeDay(ctx);
  const nse = ctx.universe?.list.filter((u) => u.ex !== 'BSE' && u.vol > 0) || [];
  const companies = sessionStocks(ctx).list;
  const known = new Set(companies.map((u) => u.sym));
  const funds = nse.filter((u) => !known.has(u.sym)).sort(byValue);
  const sum = total(companies) + total(funds);
  return {
    card: {
      kicker: `Trading by segment · ${day}`,
      accent: 'blue',
      headline: funds.length ? `Companies made ${level((total(companies) / sum) * 100)} of NSE trading, funds ${level((total(funds) / sum) * 100)}` : 'The list of funds has not loaded, so the split is not known yet',
      sub: `${crore(sum)} on ${day}. The data here does not say which board a stock trades on, so the SME, trade-for-trade, REIT and bond shares are not known`,
      blocks: [
        ...(funds.length
          ? [
              { type: 'viz' as const, viz: 'donut', height: 165, data: { centre: crore(sum), centreLabel: 'traded', nameLabel: 'Kind', valueLabel: 'Traded', unit: '₹ Cr', items: [{ label: 'Companies', value: Math.round(total(companies)), color: 'blue' }, { label: 'Funds (ETFs)', value: Math.round(total(funds)), color: 'saffron' }] }, caption: `${count(companies.length)} companies and ${count(funds.length)} exchange-traded funds traded on ${day}.` },
              stockTable(`Most traded funds: ${firstOf(Math.min(6, funds.length), funds.length)}`, ['Fund', 'Traded', 'Close', 'Move'], funds.slice(0, 6).map((u) => ({ cells: [u.sym, crore(u.valCr), inr(u.close), pct(u.chg, 2)], tones: ['', '', '', toneOf(u.chg)] })), ctx, '/quote'),
            ]
          : []),
        { type: 'note', text: 'A fund (ETF) is bought and sold like a share but holds gold, an index or cash.' },
      ],
    },
    summary: `${funds.length ? `On ${day} companies made ${level((total(companies) / sum) * 100)} and exchange-traded funds ${level((total(funds) / sum) * 100)} of the ${crore(sum)} traded on NSE. ` : ''}The data here does not say which board a stock trades on, so the SME, trade-for-trade, REIT and bond shares are not known.`,
    sources: ['NSE Archives'],
    pills: ['/turnovertop', '/active', '/ipo'],
  };
}

