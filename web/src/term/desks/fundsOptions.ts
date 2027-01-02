/** Cards about one option chain, from NSE's end-of-day file: closing prices and open contracts by strike. */
import type { OptionExpiry, StrikeRow } from '../../core/optionsData';
import type { CardBlock, CardPayload, TableRow } from '../../types';
import { level, num, pct, r2, shortInr } from '../format';
import { count, daysBetween, loadHistory, niceDate, note, plural, subjectOf } from '../kit';
import type { RunContext } from '../terminalEngine';
import { chainFor, chart, impliedMove, oneLine, plain, price, sessionsBetween, shortDate, signedCount, straddleOf, type Chain } from './fundsShared';

interface Answer {
  headline: string;
  sub: string;
  blocks: CardBlock[];
  /** Set by the cards that make use of a strike typed after the name. */
  usesStrike?: boolean;
}

const WHAT_IS_OPEN = 'An open contract is an option that was sold and is not yet closed. It shows where traders have positions, not who is right or where the price will go.';

/** Contracts at each strike: NSE's file counts shares, and a contract is one lot. */
interface Rung {
  strike: number;
  call: number;
  callAdded: number;
  callPrice: number | null;
  put: number;
  putAdded: number;
  putPrice: number | null;
}
const rungs = (q: Chain, e: OptionExpiry): Rung[] =>
  e.strikes.map(([strike, call, callAdded, callPrice, put, putAdded, putPrice]: StrikeRow) => ({
    strike,
    call: call / q.lot,
    callAdded: callAdded / q.lot,
    callPrice,
    put: put / q.lot,
    putAdded: putAdded / q.lot,
    putPrice,
  }));
/** The strikes nearest the price, or nearest the strike typed, lowest first. */
function around(q: Chain, n: number): Rung[] {
  const at = q.strike ?? q.spot;
  return rungs(q, q.e).sort((a, b) => Math.abs(a.strike - at) - Math.abs(b.strike - at)).slice(0, n).sort((a, b) => a.strike - b.strike);
}
const most = <T>(rows: T[], of: (r: T) => number): T => rows.reduce((a, b) => (of(b) > of(a) ? b : a));

/** The strikes that box in the price: the most open puts at or below it and the most open calls at or above it. */
export function wallsOf(q: Chain, e: OptionExpiry, added = 0): { put: Rung; call: Rung } | null {
  const rows = rungs(q, e);
  const below = rows.filter((r) => r.strike <= q.spot);
  const above = rows.filter((r) => r.strike >= q.spot);
  if (!below.length || !above.length) return null;
  return { put: most(below, (r) => r.put - added * r.putAdded), call: most(above, (r) => r.call - added * r.callAdded) };
}
/** The same two strikes over every strike NSE lists. The file counts all of them, but holds the contracts only of strikes near the price. */
function wallStrikes(q: Chain, e: OptionExpiry, held: { put: Rung; call: Rung }) {
  return { put: e.putWall <= q.spot ? e.putWall : held.put.strike, call: e.callWall >= q.spot ? e.callWall : held.call.strike };
}
/** Says so when a strike named in the headline is not among those whose contracts are held. */
function farNote(e: OptionExpiry, strikes: number[]): CardBlock[] {
  const at = e.strikes.map((s) => s[0]);
  const far = [...new Set(strikes)].filter((s) => !at.includes(s));
  return far.length ? [note(`The ${far.map(plain).join(' and ')} strike${far.length > 1 ? 's are' : ' is'} far from the price, so ${far.length > 1 ? 'their' : 'its'} prices and contracts are not held here. Strikes from ${plain(Math.min(...at))} to ${plain(Math.max(...at))} are.`)] : [];
}
const fromSpot = (q: Chain, strike: number) => `${Math.abs((strike / q.spot - 1) * 100).toFixed(1)}% ${strike >= q.spot ? 'above' : 'below'}`;
const expiryLabel = (q: Chain, e = q.e) => `${shortDate(e.expiry)} expiry`;
const optionPrice = (v: number | null) => num(v);
const rupees = (v: number) => `₹${num(v)}`;
const perShare = (q: Chain) => (q.code === q.history ? 'share' : 'unit');

const byExpiry = (q: Chain, title: string, headers: string[], cells: (e: OptionExpiry) => string[]): CardBlock => ({
  type: 'table',
  title,
  headers: ['Expiry', ...headers],
  rows: q.expiries.map((e): TableRow => ({ cells: [oneLine(shortDate(e.expiry)), ...cells(e)], tones: ['blue'], highlight: e === q.e && q.expiries.length > 1 })),
});

function chain(q: Chain): Answer {
  const rows = around(q, 15);
  return {
    headline: `${q.name}: most open calls at ${plain(q.e.callWall)}, most open puts at ${plain(q.e.putWall)}`,
    sub: `For the ${expiryLabel(q)}. ${q.name} closed at ${price(q, q.spot)}.`,
    usesStrike: true,
    blocks: [
      chart('butterfly', 358, { left: 'Puts', right: 'Calls', unit: 'contracts', spot: q.spot, yLabel: 'Strike', xLabel: 'Open contracts', rows: rows.map((r) => ({ strike: r.strike, left: Math.round(r.put), right: Math.round(r.call) })) }, `Open contracts at the ${rows.length} strikes nearest ${q.strike ? plain(q.strike) : 'the price'}: puts on the left, calls on the right. The dashed line is where ${q.name} closed.`),
      {
        type: 'table',
        title: `Prices and open contracts, ${expiryLabel(q)}`,
        headers: ['Strike', 'Call ₹', 'Call open', 'Put ₹', 'Put open'],
        rows: rows.map((r) => ({ cells: [plain(r.strike), optionPrice(r.callPrice), count(r.call), optionPrice(r.putPrice), count(r.put)], tones: ['blue'], highlight: r.strike === (q.strike ?? straddleOf(q.e, q.spot)?.strike) })),
      },
      ...farNote(q.e, [q.e.callWall, q.e.putWall]),
      note(`${WHAT_IS_OPEN} One contract is ${count(q.lot)} ${perShare(q)}s. "—" means it did not trade that day.`),
    ],
  };
}

function pcr(q: Chain): Answer {
  const several = q.expiries.length > 1;
  const near = around(q, 7);
  const bars = several
    ? { xLabel: 'Expiry', items: q.expiries.map((e) => ({ label: shortDate(e.expiry), values: [Math.round(e.callOi / q.lot), Math.round(e.putOi / q.lot)] })) }
    : { xLabel: 'Strike', items: near.map((r) => ({ label: plain(r.strike), values: [Math.round(r.call), Math.round(r.put)] })) };
  return {
    headline: `${q.name} put-call ratio is ${q.e.pcr.toFixed(2)}: ${plural(Math.round(q.e.pcr * 100), 'open put')} for every 100 calls`,
    sub: `For the ${expiryLabel(q)}, counting every strike: ${count(q.e.putOi / q.lot)} puts and ${count(q.e.callOi / q.lot)} calls are open.`,
    blocks: [
      chart('groupbars', 210, { unit: '', yLabel: 'Open contracts', series: ['Calls', 'Puts'], ...bars }, several ? 'Open calls and puts for each expiry whose prices are held, all strikes.' : 'Open calls and puts at the strikes nearest the price.'),
      ...(several ? [chart('netbars', 170, { unit: '', color: 'blue', yLabel: 'Put-call ratio', xLabel: 'Expiry', items: q.expiries.map((e) => ({ label: shortDate(e.expiry), value: e.pcr })) }, 'The put-call ratio of each expiry: puts divided by calls.')] : []),
      byExpiry(q, 'Put-call ratio by expiry', ['Ratio', 'Puts open', 'Calls open'], (e) => [e.pcr.toFixed(2), count(e.putOi / q.lot), count(e.callOi / q.lot)]),
      note('Above 1 there are more open puts than calls. Some read a high ratio as caution and others as support, because nobody can see who holds the contracts. The ratio here counts open contracts; the number traded in the day is not held on this website.'),
    ],
  };
}

function maxPain(q: Chain): Answer {
  const gap = (e: OptionExpiry) => (e.maxPain / q.spot - 1) * 100;
  return {
    headline: `${q.name} max pain is ${plain(q.e.maxPain)} for the ${expiryLabel(q)}`,
    sub: `That is ${Math.abs(gap(q.e)).toFixed(2)}% ${gap(q.e) >= 0 ? 'above' : 'below'} its close of ${price(q, q.spot)}.`,
    blocks: [
      chart('curve', 230, { xLabel: `${q.name} at expiry`, yLabel: 'Paid to option buyers (₹ crore)', yFmt: 'num', series: [{ name: 'Pay-out', color: 'saffron', points: q.e.pain }], markers: [{ x: q.spot, label: 'Close' }] }, `What all open ${q.name} options would pay their buyers if it ended the expiry at each level. The lowest point, ${plain(q.e.maxPain)}, is max pain.`),
      byExpiry(q, 'Max pain by expiry', ['Max pain', 'From close', 'Days'], (e) => [plain(e.maxPain), pct(gap(e), 2), String(daysBetween(q.asOf, e.expiry))]),
      note('Max pain is the level at which option buyers would be paid the least. Some expect the price to drift towards it on expiry day. It moves every day as positions change, and the price often ends elsewhere.'),
    ],
  };
}

function straddle(q: Chain): Answer {
  const s = straddleOf(q.e, q.strike ?? q.spot);
  if (!s) return untraded(q);
  const [low, high] = [s.strike - s.cost, s.strike + s.cost];
  const share = (s.cost / q.spot) * 100;
  const wide = Array.from({ length: 41 }, (_, i) => s.strike + (i / 20 - 1) * 2.2 * s.cost);
  const costs = q.e.strikes.flatMap((x) => (x[3] != null && x[6] != null ? [[x[0], r2(x[3] + x[6])]] : []));
  return {
    headline: `${q.name} ${plain(s.strike)} straddle to ${shortDate(q.e.expiry)} costs ${rupees(s.cost)}, ${share.toFixed(2)}% of the price`,
    sub: `A straddle is one call and one put at the same strike. It pays only if ${q.name} ends outside ${plain(r2(low))} to ${plain(r2(high))}.`,
    usesStrike: true,
    blocks: [
      {
        type: 'stats',
        items: [
          { label: 'Call', value: rupees(s.call) },
          { label: 'Put', value: rupees(s.put) },
          { label: `One lot (${count(q.lot)})`, value: shortInr(s.cost * q.lot) },
          { label: 'Close', value: price(q, q.spot) },
        ],
      },
      chart('payoff', 210, { spot: q.spot, spotLabel: 'Close', xLabel: `${q.name} at expiry`, yLabel: `Gain or loss per ${perShare(q)} (₹)`, breakevens: [r2(low), r2(high)], points: wide.map((x) => [r2(x), r2(Math.abs(x - s.strike) - s.cost)]) }, `What buying both at the closing prices would gain or lose, by where ${q.name} ends on ${shortDate(q.e.expiry)}. The dots are the two break-even levels.`),
      chart('curve', 220, { xLabel: 'Strike', yLabel: 'Call + put (₹)', yFmt: 'price', series: [{ name: 'Straddle', color: 'blue', points: costs }], markers: [{ x: q.spot, label: 'Close' }] }, 'The price of the call plus the put at every strike where both traded. It is lowest near the price.'),
      byExpiry(q, 'The straddle nearest the price, by expiry', ['Strike', 'Cost', 'Of the price'], (e) => {
        const x = straddleOf(e, q.spot);
        return x ? [plain(x.strike), rupees(x.cost), `${((x.cost / q.spot) * 100).toFixed(2)}%`] : ['—', '—', '—'];
      }),
    ],
  };
}

const untraded = (q: Chain): Answer => ({
  headline: `No ${q.name} strike had both a call and a put trade on ${niceDate(q.asOf)}`,
  sub: `So there is no straddle price for the ${expiryLabel(q)}.`,
  blocks: [],
});

interface Change {
  strike: number;
  side: 'call' | 'put';
  added: number;
  open: number;
  last: number | null;
}
const changesOf = (q: Chain): Change[] =>
  rungs(q, q.e)
    .flatMap((r): Change[] => [
      { strike: r.strike, side: 'call', added: r.callAdded, open: r.call, last: r.callPrice },
      { strike: r.strike, side: 'put', added: r.putAdded, open: r.put, last: r.putPrice },
    ])
    .filter((c) => c.added !== 0)
    .sort((a, b) => Math.abs(b.added) - Math.abs(a.added));
const SIGNED_NOTE = 'A plus means new contracts were opened in the day, a minus that positions were closed. Neither says whether buyers or sellers started it.';

function oiChange(q: Chain): Answer {
  const list = changesOf(q);
  const up = list.find((c) => c.added > 0);
  const down = list.find((c) => c.added < 0);
  const picked = [...new Set(list.slice(0, 12).map((c) => c.strike))].slice(0, 6).sort((a, b) => a - b);
  const rows = rungs(q, q.e).filter((r) => picked.includes(r.strike));
  const words = (c: Change) => `${plain(c.strike)} ${c.side} (${signedCount(c.added)})`;
  const close = list.slice(0, 12).sort((a, b) => a.strike - b.strike);
  return {
    headline: up ? `${q.name}: the most contracts were added at the ${words(up)}` : `${q.name}: no option gained open contracts`,
    sub: `${down ? `The most were closed at the ${words(down)}. ` : 'None were closed. '}Changes on ${niceDate(q.asOf)} for the ${expiryLabel(q)}.`,
    blocks: [
      chart('groupbars', 220, { unit: '', yLabel: 'Change in open contracts', xLabel: 'Strike', series: ['Calls', 'Puts'], items: rows.map((r) => ({ label: plain(r.strike), values: [Math.round(r.callAdded), Math.round(r.putAdded)] })) }, 'The strikes that changed most. Above zero contracts were added in the day, below zero they were closed.'),
      chart(
        'scatter',
        250,
        {
          xLabel: 'Strike',
          yLabel: 'Change in open contracts',
          xUnit: '',
          yUnit: '',
          xZero: false,
          legend: [['Calls', 'blue'], ['Puts', 'green']],
          refs: [{ axis: 'x', value: q.spot, label: 'Close' }, { axis: 'y', value: 0 }],
          points: close.map((c) => ({ label: plain(c.strike), x: c.strike, y: Math.round(c.added), size: Math.round(c.open), color: c.side === 'call' ? 'blue' : 'green', note: `${c.side}, now ${count(c.open)} open` })),
        },
        'The 12 options that changed most, by strike. Up means contracts were added. A bigger dot has more contracts open.',
      ),
      { type: 'table', title: 'Largest changes in the day', headers: ['Option', 'Change', 'Open now', 'Close ₹'], rows: list.slice(0, 12).map((c) => ({ cells: [oneLine(`${plain(c.strike)} ${c.side}`), signedCount(c.added), count(c.open), optionPrice(c.last)], tones: ['blue'] })) },
      note(SIGNED_NOTE),
    ],
  };
}

function oiLadder(q: Chain): Answer {
  const rows = around(q, 17);
  const total = (side: 'callAdded' | 'putAdded') => rungs(q, q.e).reduce((a, r) => a + r[side], 0);
  const [calls, puts] = [total('callAdded'), total('putAdded')];
  return {
    headline: `${q.name}: ${signedCount(calls)} open calls and ${signedCount(puts)} open puts in a day`,
    sub: `Net change on ${niceDate(q.asOf)}, ${expiryLabel(q)}, over the ${q.e.strikes.length} strikes held.`,
    usesStrike: true,
    blocks: [
      chart('ladder', 358, { mode: 'change', left: 'Puts', right: 'Calls', unit: 'contracts', added: 'added that day', removed: 'closed that day', spot: q.spot, yLabel: 'Strike', xLabel: 'Change in open contracts', rows: rows.map((r) => ({ strike: r.strike, left: Math.round(r.putAdded), right: Math.round(r.callAdded) })) }, `Change in the day at the ${rows.length} strikes nearest ${q.strike ? plain(q.strike) : 'the price'}. A solid bar means contracts were added, a dashed outline that they were closed.`),
      { type: 'table', title: 'Strike by strike', headers: ['Strike', 'Calls', 'Call ₹', 'Puts', 'Put ₹'], rows: [...rows].reverse().map((r) => ({ cells: [plain(r.strike), signedCount(r.callAdded), optionPrice(r.callPrice), signedCount(r.putAdded), optionPrice(r.putPrice)], tones: ['blue'] })) },
      note(`${SIGNED_NOTE} The prices are closing prices: how much each option's price moved in the day is not held.`),
    ],
  };
}

function oiWall(q: Chain): Answer {
  const w = wallsOf(q, q.e);
  if (!w) return { headline: `${q.name} closed outside the strikes held`, sub: 'So no strikes stand on both sides of the price.', blocks: [] };
  const rows = rungs(q, q.e).sort((a, b) => b.call + b.put - a.call - a.put).slice(0, 17).sort((a, b) => a.strike - b.strike);
  const boxes = q.expiries.flatMap((e) => {
    const x = wallsOf(q, e);
    return x ? [{ e, ...x, at: wallStrikes(q, e, x) }] : [];
  });
  const at = wallStrikes(q, q.e, w);
  const top = rungs(q, q.e).flatMap((r) => [{ r, side: 'Call', open: r.call, added: r.callAdded }, { r, side: 'Put', open: r.put, added: r.putAdded }]).sort((a, b) => b.open - a.open).slice(0, 8);
  return {
    headline: `${q.name} sits between ${plain(at.put)} and ${plain(at.call)}`,
    sub: `The most open puts below the price are at ${plain(at.put)} (${fromSpot(q, at.put)}), the most open calls above it at ${plain(at.call)} (${fromSpot(q, at.call)}). ${expiryLabel(q)}.`,
    blocks: [
      chart(
        'ladder',
        358,
        {
          left: 'Puts', right: 'Calls', unit: 'contracts', spot: q.spot, yLabel: 'Strike', xLabel: 'Open contracts', added: 'added that day', removed: 'closed that day',
          rows: rows.map((r) => ({ strike: r.strike, left: Math.round(r.put), right: Math.round(r.call), dLeft: Math.round(r.putAdded), dRight: Math.round(r.callAdded) })),
          tags: [{ strike: at.put, side: 'left', text: 'Most' }, { strike: at.call, side: 'right', text: 'Most' }].filter((t) => rows.some((r) => r.strike === t.strike)),
        },
        `The ${rows.length} strikes with the most open contracts, in price order. The bright end of a bar was added in the day; a dashed outline was closed.`,
      ),
      ...(boxes.length > 1
        ? [chart('termcurve', 230, { unit: '', digits: 0, shape: 'range', name: 'Max pain', band: 'Most puts below to most calls above', yLabel: `${q.name} level`, xLabel: 'Expiry', start: { value: q.spot, label: `Close ${plain(q.spot)}` }, points: boxes.map((b) => ({ days: daysBetween(q.asOf, b.e.expiry), label: shortDate(b.e.expiry), value: b.e.maxPain, low: b.at.put, high: b.at.call, note: b.at.put === b.put.strike && b.at.call === b.call.strike ? `${count(b.put.put)} puts · ${count(b.call.call)} calls` : '' })) }, 'One bar per expiry, from the strike with the most open puts below the price to the one with the most open calls above it. The dot is max pain.')]
        : []),
      { type: 'table', title: `Strikes with the most open contracts, ${expiryLabel(q)}`, headers: ['Strike', 'Open', 'In the day', 'From close'], rows: top.map((t) => ({ cells: [oneLine(`${plain(t.r.strike)} ${t.side.toLowerCase()}`), count(t.open), signedCount(t.added), pct((t.r.strike / q.spot - 1) * 100)], tones: ['blue'], highlight: (t.side === 'Put' && t.r.strike === at.put) || (t.side === 'Call' && t.r.strike === at.call) })) },
      ...farNote(q.e, [at.put, at.call]),
      note(`Traders call these strikes walls and watch them as possible floors and ceilings. Prices do go through them. ${WHAT_IS_OPEN}`),
    ],
  };
}

function oiShift(q: Chain): Answer {
  const before = (oi: number, added: number) => oi - added;
  const centre = (rows: Rung[], oi: (r: Rung) => number) => rows.reduce((a, r) => a + r.strike * oi(r), 0) / rows.reduce((a, r) => a + oi(r), 0);
  const sums = q.expiries.map((e) => {
    const rows = rungs(q, e);
    const sum = (k: keyof Rung) => rows.reduce((a, r) => a + (r[k] as number), 0);
    return { e, calls: sum('call'), callAdded: sum('callAdded'), puts: sum('put'), putAdded: sum('putAdded') };
  });
  const x = sums.find((s) => s.e === q.e)!;
  const ratio = (puts: number, calls: number) => (calls > 0 ? (puts / calls).toFixed(2) : '—');
  const then = ratio(before(x.puts, x.putAdded), before(x.calls, x.callAdded));
  const now = ratio(x.puts, x.calls);
  const rows = rungs(q, q.e);
  const [wallNow, wallThen] = [wallsOf(q, q.e), wallsOf(q, q.e, 1)];
  const levels: [string, number, number][] = [
    ...(wallNow && wallThen ? ([['Most calls above', wallThen.call.strike, wallNow.call.strike], ['Most puts below', wallThen.put.strike, wallNow.put.strike]] as [string, number, number][]) : []),
    ['Average call', centre(rows, (r) => before(r.call, r.callAdded)), centre(rows, (r) => r.call)],
    ['Average put', centre(rows, (r) => before(r.put, r.putAdded)), centre(rows, (r) => r.put)],
  ];
  const went = (a: number, b: number) => (a === b ? `stay at ${plain(b)}` : `moved from ${plain(a)} to ${plain(b)}`);
  const listed = wallNow && wallStrikes(q, q.e, wallNow);
  const held = levels.filter(([, a, b]) => Number.isFinite(a) && Number.isFinite(b));
  const share = (added: number, total: number) => (before(total, added) > 0 ? r2((added / before(total, added)) * 100) : 0);
  return {
    headline: wallNow && wallThen ? `${q.name}: most open puts below the price ${went(wallThen.put.strike, wallNow.put.strike)}, most open calls above it ${went(wallThen.call.strike, wallNow.call.strike)}` : `${q.name}: ${signedCount(x.putAdded)} open puts and ${signedCount(x.callAdded)} open calls in a day`,
    sub: `From the day before to ${niceDate(q.asOf)}, ${expiryLabel(q)}. Open puts ${signedCount(x.putAdded)}, open calls ${signedCount(x.callAdded)}.`,
    blocks: [
      chart('divbars', 90 + 44 * sums.length, { unit: '%', digits: 1, xLabel: 'Change in open contracts (%)', yLabel: 'Expiry', legend: ['Added', 'Closed'], items: sums.flatMap((s) => [{ label: `${shortDate(s.e.expiry)} calls`, value: share(s.callAdded, s.calls), note: `${signedCount(s.callAdded)}, now ${count(s.calls)}` }, { label: `${shortDate(s.e.expiry)} puts`, value: share(s.putAdded, s.puts), note: `${signedCount(s.putAdded)}, now ${count(s.puts)}` }]) }, 'How much the open calls and puts of each expiry grew or shrank in the day.'),
      chart('netbars', 190, { unit: '', horizontal: true, signed: true, color: 'saffron', yLabel: 'Now at', xLabel: 'Moved in the day (points)', items: held.map(([label, a, b]) => ({ label: `${label} ${plain(Math.round(b))}`, value: r2(b - a), note: `${plain(Math.round(a))} a day earlier` })) }, 'How far the heaviest strikes and the average strike of all open contracts moved in the day. The number beside each name is where it is now.'),
      { type: 'table', title: `A day earlier and now, ${expiryLabel(q)}`, headers: ['Level', 'Earlier', 'Now'], rows: [[`Puts per call, ${q.e.strikes.length} strikes held`, then, now], ...held.map(([label, a, b]) => [label, plain(Math.round(a)), plain(Math.round(b))])].map((cells) => ({ cells, tones: ['blue'] })) },
      ...(listed && (listed.put !== wallNow.put.strike || listed.call !== wallNow.call.strike) ? [note(`This compares the strikes from ${plain(rows[0].strike)} to ${plain(rows[rows.length - 1].strike)}, the ones held for both days. Over every strike NSE lists, the most open puts below the price are at ${plain(listed.put)} and the most open calls above it at ${plain(listed.call)}.`)] : []),
      note(WHAT_IS_OPEN),
    ],
  };
}

function strikeHeat(q: Chain): Answer {
  const prices = rungs(q, q.e).map((r) => r.strike);
  const gaps = prices.slice(1).map((s, i) => s - prices[i]);
  const gap = Math.min(...gaps);
  const nearest = [...prices].sort((a, b) => Math.abs(a - q.spot) - Math.abs(b - q.spot));
  const reach = Math.max(...nearest.slice(0, 32).map((s) => Math.abs(s - q.spot)));
  const step = Math.max(gap, Math.ceil((2 * reach) / 14 / gap) * gap);
  const first = Math.floor((q.spot - reach) / step) * step;
  const keys = Array.from({ length: Math.ceil((2 * reach) / step) + 1 }, (_, i) => first + i * step);
  const sum = (e: OptionExpiry, key: number, k: 'put' | 'call' | 'putAdded' | 'callAdded') => Math.round(rungs(q, e).filter((r) => r.strike >= key && r.strike < key + step).reduce((a, r) => a + r[k], 0));
  const board = (a: 'put' | 'putAdded', b: 'call' | 'callAdded') =>
    [...keys].reverse().map((key) => ({ label: plain(key), key, tip: step > gap ? `${plain(key)} to ${plain(key + step - gap)}` : plain(key), values: q.expiries.map((e) => [sum(e, key, a), sum(e, key, b)]) }));
  const shared = { cols: q.expiries.map((e) => shortDate(e.expiry)), colNotes: q.expiries.map((e) => `${daysBetween(q.asOf, e.expiry)}d`), split: ['Puts', 'Calls'], norm: 'col', unit: 'contracts', yLabel: 'Strike', xLabel: 'Expiry', step, mark: { value: q.spot, label: `Close ${plain(q.spot)}` } };
  const open = (e: OptionExpiry) => (e.callOi + e.putOi) / q.lot;
  const all = q.expiries.reduce((a, e) => a + open(e), 0);
  const heavy = [...q.expiries].sort((a, b) => open(b) - open(a))[0];
  return {
    headline: q.expiries.length > 1 ? `${q.name}: the ${shortDate(heavy.expiry)} expiry holds ${level((open(heavy) / all) * 100, 0)} of open contracts` : `${q.name}: ${count(all)} contracts are open for ${shortDate(heavy.expiry)}`,
    sub: `Most calls at ${plain(heavy.callWall)} and most puts at ${plain(heavy.putWall)}. ${q.expiries.length > 1 ? `Of the ${q.expiries.length} expiries whose prices are held.` : 'Strike prices of later expiries are not held.'}`,
    blocks: [
      chart('surface', 300, { ...shared, rows: board('put', 'call') }, `Each cell holds the open puts (left) and calls (right) of a band of strikes. A stronger colour means more, compared within its own expiry. The dashed line is the close.`),
      chart('surface', 300, { ...shared, mode: 'change', rows: board('putAdded', 'callAdded') }, 'The same board for the change in the day: green was added, red was closed.'),
      byExpiry(q, 'By expiry', ['Open', 'Share', 'Ratio', 'Max pain'], (e) => [count(open(e)), level((open(e) / all) * 100, 0), e.pcr.toFixed(2), plain(e.maxPain)]),
      ...farNote(heavy, [heavy.callWall, heavy.putWall]),
      note(WHAT_IS_OPEN),
    ],
  };
}

const weekdayOf = (iso: string) => new Intl.DateTimeFormat('en-IN', { weekday: 'long', timeZone: 'UTC' }).format(Date.parse(iso));

function expiryDates(q: Chain): Answer {
  const days = (d: string) => daysBetween(q.asOf, d);
  const next = q.dates.slice(0, 8);
  const lastOfMonth = (d: string) => !q.dates.some((x) => x.slice(0, 7) === d.slice(0, 7) && x > d);
  const move = impliedMove(q.e, q.spot);
  const withYear = (d: string) => niceDate(d, d.slice(0, 4) !== q.asOf.slice(0, 4));
  return {
    headline: `The next ${q.name} expiry is ${weekdayOf(q.dates[0])}, ${niceDate(q.dates[0])}`,
    sub: `${plural(days(q.dates[0]), 'day')} after the close of ${niceDate(q.asOf)}. ${move != null ? `Option prices allow for a move of about ±${move.toFixed(2)}% by ${shortDate(q.e.expiry)}.` : ''}`.trim(),
    blocks: [
      chart('netbars', 200, { unit: 'days', color: 'blue', yLabel: 'Days left', xLabel: 'Expiry', items: next.map((d) => ({ label: shortDate(d), value: days(d), note: `${weekdayOf(d)} ${niceDate(d)}` })) }, `Days from ${niceDate(q.asOf)} to ${next.length < q.dates.length ? `the next ${next.length} of ${q.dates.length}` : 'each of the'} expiries NSE lists.`),
      {
        type: 'table',
        title: `All ${q.dates.length} listed expiries`,
        headers: ['Expiry', 'Kind', 'Days', 'Move'],
        rows: q.dates.map((d) => {
          const held = q.expiries.find((e) => e.expiry === d);
          const m = held && impliedMove(held, q.spot);
          return { cells: [oneLine(withYear(d)), oneLine(`${weekdayOf(d).slice(0, 3)}, ${lastOfMonth(d) ? 'monthly' : 'weekly'}`), count(days(d)), m ? `±${m.toFixed(2)}%` : '—'], tones: ['blue'], highlight: d === q.e.expiry };
        }),
      },
      note('The move is what a call plus a put at the price would cost, as a share of the price. It is a size either way, not a forecast. "—" means option prices for that expiry are not held here.'),
    ],
  };
}

/** How often the price has moved less than this, either way, over that many sessions. */
function stayedWithin(close: number[], sessions: number, move: number): { share: number; average: number; windows: number } | null {
  const moves = close.slice(sessions).map((c, i) => Math.abs(c / close[i] - 1) * 100);
  return moves.length < 60 ? null : { share: (moves.filter((m) => m < move).length / moves.length) * 100, average: moves.reduce((a, b) => a + b, 0) / moves.length, windows: moves.length };
}

async function expectedMove(q: Chain, ctx: RunContext): Promise<Answer> {
  if (q.code === q.history) await loadHistory(q.code, ctx);
  const expected = impliedMove(q.e, q.spot);
  if (expected == null) return untraded(q);
  const held = subjectOf(q.history, ctx)?.series;
  const close = held?.close ?? [];
  const points = q.expiries.flatMap((e) => {
    const move = impliedMove(e, q.spot);
    if (move == null) return [];
    const sessions = sessionsBetween(q.asOf, e.expiry, ctx);
    return [{ e, points: (move * q.spot) / 100, sessions, move, past: stayedWithin(close, sessions, move) }];
  });
  const now = points.find((p) => p.e === q.e)!;
  const size = plain(now.points < 100 ? r2(now.points) : Math.round(now.points));
  const far = Math.max(...points.map((p) => p.sessions));
  const history = Array.from({ length: Math.min(far + 2, 60) }, (_, i) => i + 1).flatMap((n) => {
    const past = stayedWithin(close, n, 0);
    return past ? [[n, r2(past.average)]] : [];
  });
  return {
    headline: `Option prices allow for ±${now.move.toFixed(2)}% in ${q.name} by ${shortDate(q.e.expiry)}`,
    sub: now.past
      ? `About ±${size} ${q.code === q.history ? 'rupees' : 'points'}. Over ${plural(now.sessions, 'session')} it has stayed inside that ${level(now.past.share, 0)} of the time since ${niceDate(held!.dates[0])}.`
      : `About ±${size}. No price history is held to compare it with.`,
    blocks: [
      chart('termcurve', 260, { unit: '', digits: q.spot < 2000 ? 1 : 0, name: 'Close', band: 'Range the options allow for', yLabel: `${q.name} level`, xLabel: 'Expiry', start: { value: q.spot, label: `Close ${plain(q.spot)}` }, ...(points.length === 1 ? { shape: 'range' } : {}), points: points.map((p) => ({ days: daysBetween(q.asOf, p.e.expiry), label: shortDate(p.e.expiry), value: q.spot, low: r2(q.spot - p.points), high: r2(q.spot + p.points), note: `±${p.move.toFixed(2)}%` })) }, `The last close, plus and minus the move each expiry's options allow for. It is worked out from the call and put nearest the price.`),
      ...(history.length > 1
        ? [chart('curve', 220, { xLabel: 'Sessions ahead', yLabel: 'Move either way (%)', yFmt: 'pct', series: [{ name: 'Options allow for', color: 'blue', points: points.map((p) => [p.sessions, r2(p.move)]) }, { name: 'Usual move in the past', color: 'saffron', points: history }] }, `The move option prices allow for, against the average move of ${q.name} over as many sessions since ${niceDate(held!.dates[0])}.`)]
        : []),
      {
        type: 'table',
        title: 'Expected move against the past, by expiry',
        headers: ['Expiry', 'Sessions', 'Options', 'Usual', 'Stayed inside'],
        rows: points.map((p) => ({ cells: [oneLine(shortDate(p.e.expiry)), String(p.sessions), `±${p.move.toFixed(2)}%`, p.past ? `±${p.past.average.toFixed(2)}%` : '—', p.past ? level(p.past.share, 0) : '—'], tones: ['blue'], highlight: p === now && points.length > 1 })),
      },
      note('This is the size of move option buyers paid for, in either direction. It is not a forecast of where the price will go.'),
    ],
  };
}

const CARDS: Record<string, (q: Chain, ctx: RunContext) => Answer | Promise<Answer>> = {
  optionchain: chain,
  pcr,
  maxpain: maxPain,
  straddle,
  oichange: oiChange,
  oiladder: oiLadder,
  oiwall: oiWall,
  oishift: oiShift,
  strikeheat: strikeHeat,
  expiries: expiryDates,
  expmove: expectedMove,
};
/** Which other view of the same chain helps most after each card. */
const NEXT = ['optionchain', 'maxpain', 'pcr', 'straddle', 'oiwall', 'expmove'];

export async function optionsCard(id: string, arg: string, ctx: RunContext, extra?: typeof CARDS): Promise<CardPayload | null> {
  const build = (extra ?? CARDS)[id];
  if (!build) return null;
  const q = await chainFor(id, arg, ctx);
  if ('none' in q) return q.none;
  const a = await build(q, ctx);
  const unused = q.strike && !a.usesStrike ? [note(`This card does not use a strike. For the ${plain(q.strike)} strike, type /straddle ${q.code} ${q.strike}.`)] : [];
  return {
    card: {
      kicker: `${q.name} options · Close of ${niceDate(q.asOf)}`,
      accent: 'violet',
      headline: a.headline,
      sub: a.sub,
      tone: 'blue',
      blocks: [...q.notes, ...unused, ...a.blocks],
    },
    summary: `${a.headline}. ${a.sub} (Close of ${niceDate(q.asOf)}.)`,
    sources: [`NSE daily F&O file (${q.asOf})`],
    pills: NEXT.filter((x) => x !== id).slice(0, 5).map((x) => `/${x} ${q.code}`),
    _dataDate: q.asOf,
  };
}
