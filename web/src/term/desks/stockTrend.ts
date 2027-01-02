import type { CardBlock, CardPayload, CardRow } from '../../types';
import { level, num, pct, r2, toneOf } from '../format';
import { niceDate } from '../kit';
import { emaSeries, mean, rsiSeries, smaSeries, stdev } from '../quantMath';
import { binned, channel, later, median, quantile, runs, shareBelow, swings, turningPoints } from './stockMath';
import { answer, axisOf, daysBelow, extremes, listed, moved, plural, size, unitOf, windowOf, type Ask, type StockCommand } from './stockShared';

const held = (v: (number | null)[]) => v.filter((x): x is number => x != null);
const signed = (v: number, digits = 2) => `${v < 0 ? '−' : '+'}${num(Math.abs(v), digits)}`;
/** The look-back typed, kept to one that can be worked out. */
const look = (a: Ask, usual: number, most = 100) => Math.max(2, Math.min(a.size ?? usual, most, a.s.close.length - 2));
/** "on 3 Dec 2026, 20 sessions ago" */
const ago = (a: Ask, i: number) => {
  const n = a.s.close.length - 1 - i;
  return n === 0 ? `on ${a.on}` : `on ${niceDate(a.s.dates[i])}, ${plural(n, 'session')} ago`;
};
const lastWhere = (a: Ask, test: (i: number) => boolean) => {
  for (let i = a.s.close.length - 1; i >= a.cut.start; i--) if (test(i)) return i;
  return -1;
};

/** What the price did n sessions after certain days, next to what it did after any day. */
function afterwards(a: Ask, at: number[], n: number): string {
  const then = later(a.s.close, at, n);
  const any = later(a.s.close, a.s.close.map((_, i) => i), n);
  if (then.length < 5) return `That has happened too few times here (${then.length}) to say what came next.`;
  return `${n} sessions after each of ${then.length} such times it was ${pct(mean(then))} on average and higher in ${then.filter((v) => v > 0).length}, against ${pct(mean(any))} after any day.`;
}

/** The close alone, drawn under an indicator so both can be read on the same days. */
function closeUnder(a: Ask, w: ReturnType<typeof windowOf>, lines: { name: string; color: string; v: (number | null)[] }[] = []): CardBlock {
  return { type: 'viz', viz: 'overlay', height: 185, data: { t: w.t, price: w.price, name: a.sym, unit: unitOf(a), yLabel: axisOf(a), xLabel: 'Date', lines }, caption: lines.length ? `The close, with ${listed(lines.map((l) => l.name))}.` : 'The close on the same days.' };
}

// ─── /rsi and /macd ─────────────────────────────────────────────────────────

function rsiCard(a: Ask): CardPayload {
  const n = look(a, 14);
  const all = rsiSeries(a.s.close, n);
  const last = all.length - 1;
  const now = all[last]!;
  const seen = held(all.slice(a.cut.start));
  const high = lastWhere(a, (i) => (all[i] ?? 0) >= 70);
  const low = lastWhere(a, (i) => (all[i] ?? 100) <= 30);
  const word = now >= 70 ? 'Above 70: it has risen fast' : now <= 30 ? 'Below 30: it has fallen fast' : now >= 50 ? 'Between 30 and 70, no extreme: rises have outweighed falls lately' : 'Between 30 and 70, no extreme: falls have outweighed rises lately';
  const starts = all.flatMap((v, i) => (v != null && i > 0 && all[i - 1] != null && ((now >= 50 && v >= 70 && all[i - 1]! < 70) || (now < 50 && v <= 30 && all[i - 1]! > 30)) ? [i] : []));
  const w = windowOf(a, 250);
  return answer(a, {
    about: `RSI over ${n} days`,
    headline: `RSI ${now.toFixed(1)}`,
    sub: `${word}. At ${a.price(a.snap.last)} on ${a.on}`,
    tone: now >= 70 ? 'warn' : now <= 30 ? 'down' : '',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(all, 1), name: `RSI (${n})`, min: 0, max: 100, digits: 1, zones: [{ from: 70, to: 100, color: 'red', label: 'Above 70' }, { from: 0, to: 30, color: 'green', label: 'Below 30' }], thresholds: [{ value: 70 }, { value: 30 }], yLabel: 'RSI (0 to 100)', xLabel: 'Date' },
        caption: `RSI sets the size of the rises of the last ${n} sessions against the falls. 50 means they match, 100 that it only rose.`,
      },
      closeUnder(a, w),
      {
        type: 'stats',
        items: [
          { label: 'A week before', value: all[last - 5] == null ? '—' : all[last - 5]!.toFixed(1) },
          { label: `Highest and lowest ${a.span}`, value: `${Math.max(...seen).toFixed(1)} / ${Math.min(...seen).toFixed(1)}` },
          { label: 'Last at 70 or more', value: high < 0 ? `Not ${a.span}` : niceDate(a.s.dates[high]) },
          { label: 'Last at 30 or less', value: low < 0 ? `Not ${a.span}` : niceDate(a.s.dates[low]) },
        ],
      },
      { type: 'note', text: `When it ${now >= 50 ? 'rose past 70' : 'fell past 30'} before: ${afterwards(a, starts, 20)}` },
    ],
    summary: `${a.name}'s ${n}-day RSI is ${now.toFixed(1)} on ${a.on}. ${word}. ${a.span[0].toUpperCase()}${a.span.slice(1)} it ran from ${Math.min(...seen).toFixed(1)} to ${Math.max(...seen).toFixed(1)}.`,
    next: ['macd', 'stoch', 'zscore', 'ta'],
    method: `Wilder's RSI over ${n} sessions, worked out from every close held.`,
  });
}

function macdCard(a: Ask): CardPayload {
  const { dates, close } = a.s;
  const [fast, slow] = [emaSeries(close, 12), emaSeries(close, 26)];
  const line = fast.map((v, i) => v - slow[i]);
  const signal = emaSeries(line, 9);
  const gap = line.map((v, i) => v - signal[i]);
  const last = close.length - 1;
  const crosses = gap.flatMap((v, i) => (i >= 35 && Math.sign(v) !== Math.sign(gap[i - 1]) && v !== 0 ? [i] : []));
  const now = crosses[crosses.length - 1];
  const above = gap[last] > 0;
  const until = (k: number) => (close[crosses[k + 1] ?? last] / close[crosses[k]] - 1) * 100;
  const done = crosses.slice(0, -1);
  const right = done.filter((c, k) => Math.sign(until(k)) === Math.sign(gap[c])).length;
  const w = windowOf(a, 250);
  return answer(a, {
    about: 'MACD (12, 26, 9)',
    headline: `MACD ${signed(line[last])}, ${above ? 'above' : 'below'} its signal line`,
    sub: `Signal ${signed(signal[last])}, difference ${signed(gap[last])} on ${a.on}.${now == null ? '' : ` It crossed ${above ? 'above' : 'below'} ${ago(a, now)}`}`,
    tone: above ? 'up' : 'down',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 225,
        data: { t: w.t, line: w.pick(line), name: 'MACD', signal: w.pick(signal), signalName: 'Signal', hist: w.pick(gap), histName: 'Difference', digits: 2, yLabel: a.isIndex ? 'MACD (points)' : 'MACD (₹)', xLabel: 'Date' },
        caption: `MACD is the 12-day average less the 26-day one: above 0 the price has lately been rising. The signal line is its own 9-day average.`,
      },
      closeUnder(a, w, [{ name: '12-day average', color: 'saffron', v: w.pick(fast) }, { name: '26-day average', color: 'violet', v: w.pick(slow) }]),
      crosses.length > 1 && {
        type: 'table', title: `Last crossings of ${crosses.length}`, headers: ['Date', 'MACD went', 'Close then', 'Price until the next'],
        rows: crosses.map((c, k) => ({ c, k })).slice(-6).reverse().map(({ c, k }) => ({
          cells: [niceDate(dates[c]), gap[c] > 0 ? 'Above' : 'Below', a.price(close[c]), `${pct(until(k))}${c === now ? ' so far' : ''}`],
          tones: ['', gap[c] > 0 ? 'up' : 'down', '', toneOf(until(k))], highlight: c === now,
        })),
      },
      done.length > 4 && { type: 'note', text: `A crossing follows the price, it does not lead it: the price went on the same way until the next crossing in ${right} of the ${done.length} finished cases since ${niceDate(dates[0])}.` },
    ],
    summary: `${a.name}'s MACD (12, 26, 9) is ${signed(line[last])} on ${a.on}, ${above ? 'above' : 'below'} its signal line at ${signed(signal[last])} (difference ${signed(gap[last])}).${now == null ? '' : ` It crossed ${above ? 'above' : 'below'} ${ago(a, now)}.`}`,
    next: ['rsi', 'mtf', 'trendage', 'ta'],
    method: 'Exponential averages of 12 and 26 closes, their difference, and a 9-day exponential average of that, from every close held.',
  });
}

// ─── /levels and /fib ───────────────────────────────────────────────────────

/** Prices where closes turned at least once, close ones put together, lowest first. */
function turnLevels(a: Ask): { value: number; turns: number; last: number }[] {
  const { close } = a.s;
  const turns = turningPoints(close, 10).filter((t) => t.at >= a.cut.start).map((t) => t.at).sort((x, y) => close[x] - close[y]);
  const groups: number[][] = [];
  for (const i of turns) {
    const g = groups[groups.length - 1];
    if (g && close[i] / close[g[0]] - 1 <= 0.02) g.push(i);
    else groups.push([i]);
  }
  return groups.map((g) => ({ value: mean(g.map((i) => close[i])), turns: g.length, last: Math.max(...g) }));
}

function levelsCard(a: Ask): CardPayload {
  const { dates } = a.s;
  const { last } = a.snap;
  const all = turnLevels(a);
  const x = extremes(a);
  const below = all.filter((l) => l.value < last).slice(-3).reverse();
  const above = all.filter((l) => l.value >= last).slice(0, 3);
  const named = [...above.map((l, i) => ({ ...l, label: `R${i + 1}`, up: true })).reverse(), ...below.map((l, i) => ({ ...l, label: `S${i + 1}`, up: false }))];
  const w = windowOf(a);
  const near = [below[0] && `${a.price(below[0].value)} below`, above[0] && `${a.price(above[0].value)} above`].filter(Boolean) as string[];
  const gap = (v: number) => pct((v / last - 1) * 100);
  const edge = (label: string, v: number, on: string) => (named.some((l) => l.value === v) ? [] : [{ cells: [label, a.price(v), gap(v), on], tones: ['', '', toneOf(v - last), ''] }]);
  const times = (l: { turns: number; last: number }) => `${l.turns === 1 ? 'Once,' : l.turns === 2 ? 'Twice, last' : `${l.turns} times, last`} ${niceDate(dates[l.last])}`;
  return answer(a, {
    about: 'Support and resistance',
    headline: near.length ? `Nearest level${near.length > 1 ? 's' : ''}: ${listed(near)}` : `No turning points ${a.span}`,
    sub: `Prices where the close turned before, ${a.span}. It closed at ${a.price(last)} on ${a.on}${!above.length ? ', with no earlier turn above it' : !below.length ? ', with no earlier turn below it' : ''}`,
    blocks: [
      named.length > 0 && {
        type: 'viz', viz: 'overlay', height: 250,
        data: { t: w.t, price: w.price, name: a.sym, unit: unitOf(a), yLabel: axisOf(a), xLabel: 'Date', levels: named.map((l) => ({ label: l.label, short: l.label, value: r2(l.value), color: l.up ? 'red' : 'green', fit: true })) },
        caption: 'S: below the price, where falls stopped or rises stalled before (support). R: above it (resistance). S1 and R1 are the nearest.',
      },
      {
        type: 'table', title: 'Each level', headers: ['Level', 'Price', 'From the close', 'Closes turned here'],
        rows: [
          ...edge('Highest close', x.hi, x.hiOn),
          ...named.map((l) => ({ cells: [l.label, a.price(l.value), gap(l.value), times(l)], tones: ['', '', l.up ? 'up' : 'down', ''] })),
          ...edge('Lowest close', x.lo, x.loOn),
        ],
      },
      { type: 'note', text: 'A level says only that the price turned there before. The more often and the more recently it did, the more people watch it; it can be passed at any time.' },
    ],
    summary: `${a.name} closed at ${a.price(last)} on ${a.on}.${below[0] ? ` Nearest support ${a.price(below[0].value)} (${gap(below[0].value)}).` : ' No earlier turn lies below it.'}${above[0] ? ` Nearest resistance ${a.price(above[0].value)} (${gap(above[0].value)}).` : ' No earlier turn lies above it.'} Both are prices where its close turned ${a.span}.`,
    next: ['fib', 'breakout', 'volprofile', 'chart'],
    method: 'A turn is a close that is the highest or lowest of the 10 sessions on each side. Turns within 2% of each other count as one level, at their average.',
  });
}

const FIBS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

function fibCard(a: Ask): CardPayload {
  const { last } = a.snap;
  const x = extremes(a);
  const way = ((x.hi - last) / (x.hi - x.lo)) * 100;
  const rows = FIBS.map((f) => ({ f, label: f === 0 ? 'Highest close' : f === 1 ? 'Lowest close' : `${num(f * 100, f === 0.5 ? 0 : 1)}%`, value: x.hi - f * (x.hi - x.lo) }));
  const under = rows.find((r) => r.value < last);
  const over = [...rows].reverse().find((r) => r.value > last);
  const zone = (v: number) => (Math.abs(v / last - 1) < 0.0005 ? 'At the price' : v > last ? 'Above price (resistance)' : 'Below price (support)');
  const w = windowOf(a);
  const say = (r: { label: string; value: number }) => `${/%/.test(r.label) ? `the ${r.label} level` : `its ${r.label.toLowerCase()}`} (${a.price(r.value)})`;
  return answer(a, {
    about: 'Fibonacci levels',
    headline: under && over ? `Between ${say(over)} and ${say(under)}` : over ? `At its lowest close ${a.span}` : `At its highest close ${a.span}`,
    sub: `It closed at ${a.price(last)} on ${a.on}, ${level(way, 0)} of the way down from ${a.price(x.hi)} (${x.hiOn}) to ${a.price(x.lo)} (${x.loOn})`,
    blocks: [
      {
        type: 'viz', viz: 'overlay', height: 260,
        data: { t: w.t, price: w.price, name: a.sym, unit: unitOf(a), yLabel: axisOf(a), xLabel: 'Date', levels: rows.map((r) => ({ label: r.label, short: r.f === 0 ? 'High' : r.f === 1 ? 'Low' : num(r.f * 100, r.f === 0.5 ? 0 : 1), value: r2(r.value), color: r.f === 0 ? 'green' : r.f === 1 ? 'red' : r.f === 0.5 ? 'blue' : 'saffron', fit: true })) },
        caption: `The range between the highest and the lowest close ${a.span}, split at the usual Fibonacci shares, measured down from the high.`,
      },
      {
        type: 'table', title: 'Each level', headers: ['Level', 'Price', 'From the close', 'Where it is'],
        rows: rows.map((r) => ({ cells: [r.label, a.price(r.value), pct((r.value / last - 1) * 100), zone(r.value)], tones: ['', '', toneOf(r.value - last), ''], highlight: r === under || r === over })),
      },
      { type: 'note', text: 'These are fixed shares of the last range, not prices where anything has to happen. People watch them because others do.' },
    ],
    summary: `${a.name} closed at ${a.price(last)} on ${a.on}, ${level(way, 0)} of the way down from its high of ${a.price(x.hi)} to its low of ${a.price(x.lo)} ${a.span}.${over ? ` Next level above: ${say(over)}.` : ''}${under ? ` Next below: ${say(under)}.` : ''}`,
    next: ['levels', 'breakout', 'drawdown', `/fib ${a.sym} 6m`],
  });
}

// ─── /mtf and /trendage ─────────────────────────────────────────────────────

function mtfCard(a: Ask): CardPayload {
  const { close } = a.s;
  const last = close.length - 1;
  const rows = ([['Short term', 20, 5, 21], ['Medium term', 50, 10, 63], ['Long term', 200, 20, 250]] as const).map(([name, n, back, span]) => {
    const avg = smaSeries(close, n);
    const now = avg[last];
    const was = avg[last - back];
    const gap = now == null ? null : (close[last] / now - 1) * 100;
    const slope = now == null || was == null ? null : (now / was - 1) * 100;
    const trend = gap == null || slope == null ? 'Too short' : gap > 0 && slope > 0 ? 'Up' : gap < 0 && slope < 0 ? 'Down' : 'Mixed';
    return { name, n, back, now, gap, slope, trend, change: last >= span ? (close[last] / close[last - span] - 1) * 100 : null, span };
  });
  const known = rows.filter((r) => r.gap != null && r.slope != null);
  const same = known.length > 1 && known.every((r) => r.trend === known[0].trend) ? known[0].trend : '';
  const say = listed(known.map((r) => `${r.name.toLowerCase()} ${r.trend.toLowerCase()}`));
  const tone = same === 'Up' ? 'up' : same === 'Down' ? 'down' : 'warn';
  const tones = { Up: 'up', Down: 'down', Mixed: 'warn', 'Too short': '' } as const;
  return answer(a, {
    about: 'Trend on three time frames',
    headline: same ? `${same === 'Mixed' ? 'No clear trend' : `Trend ${same.toLowerCase()}`} on ${known.length === 3 ? 'all three' : 'both'} time frames` : `${say[0].toUpperCase()}${say.slice(1)}`,
    sub: `At ${a.price(a.snap.last)} on ${a.on}, against its average close of the last 20, 50 and 200 sessions`,
    tone,
    blocks: [
      {
        type: 'table', title: 'Time frames', headers: ['Time frame', 'Close against its average', 'The average is', 'Price change', 'Trend'],
        rows: rows.map((r) => ({
          cells: [`${r.name}, ${r.n} days`, r.gap == null ? `Needs ${r.n} closes` : `${pct(r.gap)} (${a.price(r.now)})`, r.slope == null ? '—' : r.slope > 0 ? 'Rising' : 'Falling', r.change == null ? '—' : `${pct(r.change)} in ${r.span === 250 ? '250 sessions' : r.span === 21 ? 'a month' : '3 months'}`, r.trend],
          tones: ['', toneOf(r.gap), '', toneOf(r.change), tones[r.trend as keyof typeof tones]],
        })),
      },
      {
        type: 'viz', viz: 'divbars', height: 52 + known.length * 28,
        data: { unit: '%', digits: 1, xLabel: 'Close above (+) or below (−) the average', yLabel: 'Average', legend: ['Above', 'Below'], items: known.map((r) => ({ label: `${r.n} days`, value: r2(r.gap!), note: `${a.price(a.snap.last)} against ${a.price(r.now)}` })) },
      },
      { type: 'note', text: 'Up: the close is above the average and the average is rising. Down: below it and falling. Mixed: one of each, which is common when a trend is turning.' },
    ],
    summary: `${a.name}'s trend on ${a.on}: ${say}. Against its averages the close is ${known.map((r) => `${pct(r.gap)} (${r.n}-day)`).join(', ')}.`,
    next: ['ta', 'trendage', 'macd', 'chart'],
    method: 'An average is rising when it is higher than 5, 10 and 20 sessions before, for the 20, 50 and 200-day one.',
  });
}

function trendageCard(a: Ask): CardPayload {
  const { dates, close } = a.s;
  const [s50, s200] = [smaSeries(close, 50), smaSeries(close, 200)];
  const side = close.map((_, i) => (s200[i] == null ? 0 : s50[i]! >= s200[i]! ? 1 : -1));
  const first = side.findIndex((v) => v !== 0);
  const last = close.length - 1;
  const spells: { up: boolean; from: number; to: number }[] = [];
  for (let i = first; i <= last; i++) {
    const cur = spells[spells.length - 1];
    if (cur && cur.up === side[i] > 0) cur.to = i;
    else spells.push({ up: side[i] > 0, from: i, to: i });
  }
  const now = spells[spells.length - 1];
  const crossed = spells.length > 1;
  const days = (s: (typeof spells)[number]) => s.to - s.from + 1;
  const move = (s: (typeof spells)[number]) => (close[s.to] / close[s.from] - 1) * 100;
  const gap = (s50[last]! / s200[last]! - 1) * 100;
  const w = windowOf({ ...a, cut: { ...a.cut, start: Math.max(a.cut.start, first) } });
  const finished = spells.slice(1, -1).map(days);
  return answer(a, {
    about: 'Age of the long trend',
    headline: `${now.up ? 'Up' : 'Down'}-trend, ${crossed ? '' : 'at least '}${plural(days(now), 'session')} old`,
    sub: `Its 50-day average ${crossed ? `went ${now.up ? 'above' : 'below'} the 200-day one on ${niceDate(dates[now.from])}` : `has been ${now.up ? 'above' : 'below'} the 200-day one since the first day both are known, ${niceDate(dates[now.from])}`}. The price ${moved(move(now))} since`,
    tone: now.up ? 'up' : 'down',
    blocks: [
      {
        type: 'viz', viz: 'overlay', height: 245,
        data: { t: w.t, price: w.price, name: a.sym, unit: unitOf(a), yLabel: axisOf(a), xLabel: 'Date', lines: [{ name: '50-day average', color: 'saffron', v: w.pick(s50) }, { name: '200-day average', color: 'violet', v: w.pick(s200) }] },
        caption: `The trend counts as up while the 50-day average is above the 200-day one. It is ${size(gap)} ${gap >= 0 ? 'above' : 'below'} it on ${a.on}.`,
      },
      spells.length > 1 && {
        type: 'table', title: 'Each trend since both averages are known', headers: ['Began', 'Trend', 'Lasted', 'Price over it'],
        rows: spells.slice(-7).reverse().map((s) => ({ cells: [`${niceDate(dates[s.from])}${s.from === first ? ' or before' : ''}`, s.up ? 'Up' : 'Down', `${plural(days(s), 'session')}${s === now ? ' so far' : ''}`, pct(move(s))], tones: ['', s.up ? 'up' : 'down', '', toneOf(move(s))], highlight: s === now })),
      },
      { type: 'note', text: `${finished.length ? `The ${plural(finished.length, 'finished trend')} held here lasted ${finished.length > 1 ? `${Math.min(...finished)} to ${Math.max(...finished)} sessions` : plural(finished[0], 'session')}. ` : ''}Averages follow the price: by the time they cross, much of the move has happened.` },
    ],
    summary: `${a.name} is in ${now.up ? 'an up' : 'a down'}-trend that is ${crossed ? '' : 'at least '}${plural(days(now), 'session')} old on ${a.on}: its 50-day average is ${size(gap)} ${gap >= 0 ? 'above' : 'below'} the 200-day one. The price ${moved(move(now))} since ${niceDate(dates[now.from])}.`,
    next: ['mtf', 'swingmap', 'ta', 'macd'],
  });
}

// ─── /squeeze, /breakout and /zscore ────────────────────────────────────────

/** How many standard deviations each close is from its n-day average, and the width of two of them either way in %. */
function bands(close: number[], n: number) {
  const avg = smaSeries(close, n);
  const sd = close.map((_, i) => (i < n - 1 ? null : stdev(close.slice(i - n + 1, i + 1))));
  return { avg, sd, z: close.map((c, i) => (sd[i] ? (c - avg[i]!) / sd[i]! : null)), width: close.map((_, i) => (sd[i] == null ? null : ((4 * sd[i]!) / avg[i]!) * 100)) };
}

function squeezeCard(a: Ask): CardPayload {
  const { close } = a.s;
  const n = look(a, 20);
  const { avg, sd, width } = bands(close, n);
  const last = close.length - 1;
  const now = width[last]!;
  const seen = held(width.slice(a.cut.start));
  const [tight, wide] = [quantile(seen, 0.15), quantile(seen, 0.85)];
  const rank = shareBelow(seen, now);
  const on = now <= tight;
  const w = windowOf(a, 250);
  const from = lastWhere(a, (i) => width[i] != null && width[i]! <= tight);
  const starts = width.flatMap((v, i) => (i > a.cut.start && v != null && width[i - 1] != null && v <= tight && width[i - 1]! > tight && i + 10 <= last ? [i] : []));
  const jump = (at: number[]) => mean(later(close, at, 10).map(Math.abs));
  return answer(a, {
    about: 'Bollinger band squeeze',
    headline: on ? `In a squeeze: its bands are only ${level(now)} wide` : `No squeeze: its bands are ${level(now)} wide`,
    sub: `Wider than on ${daysBelow(rank)} ${a.span}. A squeeze is the tightest 15%, under ${level(tight)}. To ${a.on}`,
    tone: on ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(width), name: 'Band width', suffix: '%', digits: 1, color: 'violet', thresholds: [{ value: r2(tight), label: 'Squeeze' }, { value: r2(wide), label: 'Widest 15%' }], yLabel: 'Band width (% of price)', xLabel: 'Date' },
        caption: `The bands are the ${n}-day average, two standard deviations either way. When they are tight, the price has hardly moved for weeks.`,
      },
      {
        type: 'stats',
        items: [
          { label: 'Upper band', value: a.price(avg[last]! + 2 * sd[last]!) },
          { label: `${n}-day average`, value: a.price(avg[last]) },
          { label: 'Lower band', value: a.price(avg[last]! - 2 * sd[last]!) },
          { label: 'Last squeezed', value: from < 0 ? `Not ${a.span}` : niceDate(a.s.dates[from]) },
        ],
      },
      { type: 'note', text: starts.length >= 3 ? `After the ${starts.length} squeezes that began ${a.span} it moved ${level(jump(starts))} in 10 sessions on average, up or down, against ${level(jump(close.map((_, i) => i).slice(a.cut.start)))} from any day. A squeeze does not say which way.` : 'A squeeze says the price has been quiet. It does not say when it will move, or which way.' },
    ],
    summary: `${a.name} is ${on ? 'in a squeeze' : 'not in a squeeze'} on ${a.on}: its Bollinger bands are ${level(now)} wide, wider than on ${daysBelow(rank)} ${a.span}. They run from ${a.price(avg[last]! - 2 * sd[last]!)} to ${a.price(avg[last]! + 2 * sd[last]!)}.`,
    next: ['breakout', 'volatility', 'zscore', 'rangeexp'],
    method: `Band width = 4 standard deviations of the last ${n} closes ÷ their average.`,
  });
}

function breakoutCard(a: Ask): CardPayload {
  const { close } = a.s;
  const n = look(a, 20, 250);
  const wide = Math.min(Math.max(55, n * 2), close.length - 2);
  const [near, far] = [channel(close, n), channel(close, wide)];
  const last = close.length - 1;
  const [hi, lo] = [near.hi[last]!, near.lo[last]!];
  const now = a.snap.last;
  const state = (i: number) => (near.hi[i] == null ? 0 : close[i] > near.hi[i]! ? 1 : close[i] < near.lo[i]! ? -1 : 0);
  const s = state(last);
  const starts = (way: number) => close.flatMap((_, i) => (i > n && state(i) === way && state(i - 1) !== way ? [i] : []));
  const before = lastWhere({ ...a, cut: { ...a.cut, start: 0 } }, (i) => state(i) !== 0);
  const w = windowOf(a);
  return answer(a, {
    about: `${n}-day breakout`,
    headline: s > 0 ? `Breakout: above its ${n}-day high of ${a.price(hi)}` : s < 0 ? `Broke down: below its ${n}-day low of ${a.price(lo)}` : `No breakout: inside its ${n}-day range`,
    sub: `It closed at ${a.price(now)} on ${a.on}. ${s > 0 ? `That is ${size((now / hi - 1) * 100)} past the highest close of the ${n} sessions before` : s < 0 ? `That is ${size((now / lo - 1) * 100)} under the lowest close of the ${n} sessions before` : `The range is ${a.price(lo)} to ${a.price(hi)}: ${size((hi / now - 1) * 100)} to the top, ${size((lo / now - 1) * 100)} to the bottom`}`,
    tone: s > 0 ? 'up' : s < 0 ? 'down' : '',
    blocks: [
      {
        type: 'viz', viz: 'overlay', height: 245,
        data: {
          t: w.t, price: w.price, name: a.sym, unit: unitOf(a), yLabel: axisOf(a), xLabel: 'Date',
          lines: [{ name: `${n}-day high`, color: 'green', v: w.pick(near.hi) }, { name: `${n}-day low`, color: 'red', v: w.pick(near.lo) }],
          band: { name: `${wide}-day range`, upper: w.pick(far.hi), lower: w.pick(far.lo) },
        },
        caption: `The close with the highest and lowest close of the ${n} sessions before each day. The shaded range is the same over ${wide}.`,
      },
      {
        type: 'table', title: 'Distance to each edge', headers: ['Sessions before', 'Highest close', 'Lowest close', 'Now'],
        rows: [[n, near], [wide, far]].map(([days, c]) => {
          const { hi: h, lo: l } = c as typeof near;
          const word = now > h[last]! ? 'Above it' : now < l[last]! ? 'Below it' : 'Inside';
          return { cells: [String(days), `${a.price(h[last])} (${pct((h[last]! / now - 1) * 100)})`, `${a.price(l[last])} (${pct((l[last]! / now - 1) * 100)})`, word], tones: ['', '', '', word === 'Above it' ? 'up' : word === 'Below it' ? 'down' : ''] };
        }),
      },
      { type: 'note', text: `${s === 0 && before >= 0 ? `It last closed outside the ${n}-day range ${ago(a, before)}, ${state(before) > 0 ? 'above' : 'below'} it. ` : ''}Upward breakouts since ${niceDate(a.s.dates[0])}: ${afterwards(a, starts(1), 20)}` },
    ],
    summary: `${a.name} ${s > 0 ? `broke out above its ${n}-day high of ${a.price(hi)}` : s < 0 ? `broke down below its ${n}-day low of ${a.price(lo)}` : `is inside its ${n}-day range of ${a.price(lo)} to ${a.price(hi)}`}, closing at ${a.price(now)} on ${a.on}.`,
    next: ['squeeze', 'levels', 'liquidity', '/breakouts'],
    method: 'From closing prices, so a high or low touched within a day does not count.',
  });
}

function zscoreCard(a: Ask): CardPayload {
  const { close } = a.s;
  const n = look(a, 20, 250);
  const { avg, z } = bands(close, n);
  const last = close.length - 1;
  const now = z[last] ?? 0;
  const seen = z.slice(a.cut.start).filter((v) => v != null) as number[];
  const beyond = seen.filter((v) => Math.abs(v) > 2).length;
  const w = windowOf(a, 250);
  const word = Math.abs(now) < 1 ? 'close to its average' : Math.abs(now) < 2 ? `${now > 0 ? 'above' : 'below'} its average, but not by much` : `unusually far ${now > 0 ? 'above' : 'below'} its average`;
  const starts = z.flatMap((v, i) => (v != null && i > 0 && z[i - 1] != null && (now >= 0 ? v > 2 && z[i - 1]! <= 2 : v < -2 && z[i - 1]! >= -2) ? [i] : []));
  const sizes = [...new Set([n, 20, 50, 200])].filter((k) => close.length >= k + 20).sort((x, y) => x - y);
  return answer(a, {
    about: 'Distance from its average',
    headline: `${signed(now)} standard deviations: ${word}`,
    sub: `It closed at ${a.price(a.snap.last)} on ${a.on}; its ${n}-day average is ${a.price(avg[last])}. It was more than 2 away on ${beyond} of ${seen.length} days ${a.span}`,
    tone: Math.abs(now) >= 2 ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(z), name: `${n}-day z-score`, digits: 1, zones: [{ from: 2, to: 100, color: 'saffron', label: 'Above +2' }, { from: -100, to: -2, color: 'blue', label: 'Below −2' }], yLabel: 'Standard deviations from average', xLabel: 'Date' },
        caption: `How far each close was from its ${n}-day average, in standard deviations of those ${n} closes. 0 is right on the average.`,
      },
      {
        type: 'table', title: 'Against other averages', headers: ['Average of', 'Average', 'Close against it', 'Standard deviations'],
        rows: sizes.map((k) => {
          const b = bands(close, k);
          return { cells: [`${k} sessions`, a.price(b.avg[last]), pct((a.snap.last / b.avg[last]! - 1) * 100), b.z[last] == null ? '—' : signed(b.z[last]!)], tones: ['', '', toneOf(a.snap.last - b.avg[last]!), ''], highlight: k === n };
        }),
      },
      { type: 'note', text: `When it went more than 2 ${now >= 0 ? 'above' : 'below'} before: ${afterwards(a, starts, 10)}` },
    ],
    summary: `${a.name} closed ${signed(now)} standard deviations from its ${n}-day average on ${a.on}: ${word}. The average is ${a.price(avg[last])} and the close ${a.price(a.snap.last)}.`,
    next: ['rsi', 'squeeze', 'levels', 'ta'],
  });
}

// ─── /stoch, /cci, /mfi and /adx, on closes ─────────────────────────────────

const NO_BARS = "each day's high and low, which are not held here";

function stochCard(a: Ask): CardPayload {
  const { close } = a.s;
  const n = look(a, 14);
  const k = close.map((c, i) => {
    if (i < n - 1) return null;
    const near = close.slice(i - n + 1, i + 1);
    const [hi, lo] = [Math.max(...near), Math.min(...near)];
    return hi === lo ? 50 : ((c - lo) / (hi - lo)) * 100;
  });
  const d = k.map((_, i) => (i < n + 1 ? null : mean(k.slice(i - 2, i + 1) as number[])));
  const last = close.length - 1;
  const now = k[last]!;
  const near = close.slice(-n);
  const seen = held(k.slice(a.cut.start));
  const w = windowOf(a, 130);
  const word = now >= 80 ? 'near the top of its recent range' : now <= 20 ? 'near the bottom of its recent range' : 'inside its recent range';
  return answer(a, {
    about: 'Stochastic, on closes',
    headline: `%K ${now.toFixed(0)}: ${word}`,
    sub: `${now.toFixed(0)}% of the way from the lowest (${a.price(Math.min(...near))}) to the highest close (${a.price(Math.max(...near))}) of ${n} sessions, to ${a.on}. %D, its 3-day average, is ${d[last]!.toFixed(0)}`,
    tone: now >= 80 || now <= 20 ? 'warn' : '',
    blocks: [
      { type: 'note', text: `The usual stochastic measures the range by ${NO_BARS}. This is the closing-price version: it reaches 0 and 100 more often.` },
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(k, 1), name: '%K', signal: w.pick(d, 1), signalName: '%D', min: 0, max: 100, digits: 0, zones: [{ from: 80, to: 100, color: 'saffron', label: 'Above 80' }, { from: 0, to: 20, color: 'blue', label: 'Below 20' }], yLabel: 'Place in the range (%)', xLabel: 'Date' },
        caption: `0 is the lowest close of the ${n} sessions, 100 the highest.`,
      },
      closeUnder(a, w),
      {
        type: 'stats',
        items: [
          { label: `Days above 80 ${a.span}`, value: `${seen.filter((v) => v > 80).length} of ${seen.length}` },
          { label: `Days below 20 ${a.span}`, value: `${seen.filter((v) => v < 20).length} of ${seen.length}` },
          { label: 'A week before', value: k[last - 5] == null ? '—' : k[last - 5]!.toFixed(0) },
        ],
      },
    ],
    summary: `${a.name}'s ${n}-day stochastic on closing prices is %K ${now.toFixed(0)}, %D ${d[last]!.toFixed(0)} on ${a.on}: ${word}. The usual version needs ${NO_BARS}.`,
    next: ['rsi', 'zscore', 'breakout', 'levels'],
  });
}

function cciCard(a: Ask): CardPayload {
  const { close } = a.s;
  const n = look(a, 20);
  const avg = smaSeries(close, n);
  const cci = close.map((c, i) => {
    if (i < n - 1) return null;
    const off = mean(close.slice(i - n + 1, i + 1).map((v) => Math.abs(v - avg[i]!)));
    return off ? (c - avg[i]!) / (0.015 * off) : 0;
  });
  const last = close.length - 1;
  const now = cci[last]!;
  const seen = held(cci.slice(a.cut.start));
  const w = windowOf(a, 130);
  const word = now > 100 ? 'unusually far above its average' : now < -100 ? 'unusually far below its average' : 'inside its usual range';
  return answer(a, {
    about: 'Commodity Channel Index, on closes',
    headline: `CCI ${now < 0 ? '−' : ''}${Math.abs(now).toFixed(0)}: ${word}`,
    sub: `Between −100 and +100 is usual. It closed at ${a.price(a.snap.last)} on ${a.on}; its ${n}-day average is ${a.price(avg[last])}`,
    tone: Math.abs(now) > 100 ? 'warn' : '',
    blocks: [
      { type: 'note', text: `The usual CCI uses the average of the close and ${NO_BARS}. This version uses the close alone.` },
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(cci, 0), name: `CCI (${n})`, digits: 0, color: 'blue', zones: [{ from: 100, to: 1000, color: 'saffron', label: 'Above +100' }, { from: -1000, to: -100, color: 'violet', label: 'Below −100' }], yLabel: 'CCI', xLabel: 'Date' },
        caption: `How far the close is from its ${n}-day average, measured in its own typical distance. 0 is right on the average.`,
      },
      closeUnder(a, w, [{ name: `${n}-day average`, color: 'saffron', v: w.pick(avg) }]),
      {
        type: 'stats',
        items: [
          { label: `Days above +100 ${a.span}`, value: `${seen.filter((v) => v > 100).length} of ${seen.length}` },
          { label: `Days below −100 ${a.span}`, value: `${seen.filter((v) => v < -100).length} of ${seen.length}` },
          { label: 'A week before', value: cci[last - 5] == null ? '—' : num(cci[last - 5]!, 0) },
        ],
      },
    ],
    summary: `${a.name}'s ${n}-day CCI on closing prices is ${now < 0 ? '−' : ''}${Math.abs(now).toFixed(0)} on ${a.on}: ${word}. The usual version also needs ${NO_BARS}.`,
    next: ['zscore', 'rsi', 'stoch', 'ta'],
    method: 'CCI = (close − average) ÷ (0.015 × average distance from the average).',
  });
}

/** Shares traded on days the price rose and on days it fell. */
function volumeSides(a: Ask, from: number) {
  let up = 0;
  let down = 0;
  for (let i = Math.max(1, from); i < a.s.close.length; i++) {
    const d = a.s.close[i] - a.s.close[i - 1];
    if (d > 0) up += a.s.vol[i];
    else if (d < 0) down += a.s.vol[i];
  }
  return { up, down };
}

/** For a card that needs volume, asked of an index or of a stock with none. */
function noVolume(a: Ask, about: string, next: string[]): CardPayload {
  return answer(a, {
    about, headline: a.isIndex ? 'An index has no volume of its own' : 'No volume is held for it', sub: `${about} weighs each day by the shares traded. Type a stock, such as /${a.id} SBIN`, tone: 'warn',
    blocks: [], summary: `${about} weighs each day by the shares traded, and none are held for ${a.sym}. It works for a stock, such as /${a.id} SBIN.`, next,
  });
}
const hasVolume = (a: Ask) => !a.isIndex && mean(a.s.vol.slice(-60)) > 0;

function mfiCard(a: Ask): CardPayload {
  if (!hasVolume(a)) return noVolume(a, 'Money Flow Index', ['rsi', `/mfi SBIN`]);
  const { close, valCr } = a.s;
  const n = look(a, 14);
  const mfi = close.map((_, i) => {
    if (i < n) return null;
    let up = 0;
    let down = 0;
    for (let j = i - n + 1; j <= i; j++) {
      if (close[j] > close[j - 1]) up += valCr[j];
      else if (close[j] < close[j - 1]) down += valCr[j];
    }
    return up + down ? (up / (up + down)) * 100 : 50;
  });
  const last = close.length - 1;
  const now = mfi[last]!;
  const seen = held(mfi.slice(a.cut.start));
  const rises = close.slice(-n).filter((c, i) => c > close[last - n + i]).length;
  const w = windowOf(a, 130);
  return answer(a, {
    about: 'Money Flow Index, on closes',
    headline: `MFI ${now.toFixed(0)}: ${now.toFixed(0)}% of the value was traded on days it rose`,
    sub: `Over the last ${n} sessions to ${a.on}, ${rises} of them up. ${now >= 80 ? 'Above 80 is unusually high' : now <= 20 ? 'Below 20 is unusually low' : 'Between 20 and 80 is usual'}`,
    tone: now >= 80 || now <= 20 ? 'warn' : '',
    blocks: [
      { type: 'note', text: `The usual MFI calls a day up or down by the average of the close and ${NO_BARS}. This version uses the close alone, with the real value traded.` },
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(mfi, 1), name: `MFI (${n})`, min: 0, max: 100, digits: 0, color: 'green', zones: [{ from: 80, to: 100, color: 'saffron', label: 'Above 80' }, { from: 0, to: 20, color: 'blue', label: 'Below 20' }], yLabel: 'MFI (0 to 100)', xLabel: 'Date' },
        caption: `Share of the value traded in the ${n} sessions before each day that fell on days the price rose. 50 is even.`,
      },
      closeUnder(a, w),
      {
        type: 'stats',
        items: [
          { label: `Days above 80 ${a.span}`, value: `${seen.filter((v) => v > 80).length} of ${seen.length}` },
          { label: `Days below 20 ${a.span}`, value: `${seen.filter((v) => v < 20).length} of ${seen.length}` },
          { label: 'A week before', value: mfi[last - 5] == null ? '—' : mfi[last - 5]!.toFixed(0) },
        ],
      },
    ],
    summary: `${a.name}'s ${n}-day Money Flow Index on closing prices is ${now.toFixed(0)} on ${a.on}: that share of the value traded came on days the price rose. The usual version also needs ${NO_BARS}.`,
    next: ['obv', 'liquidity', 'rsi', 'volprofile'],
  });
}

function obvCard(a: Ask): CardPayload {
  if (!hasVolume(a)) return noVolume(a, 'On-balance volume', ['rsi', '/obv SBIN']);
  const { close, vol } = a.s;
  const obv: number[] = [0];
  for (let i = 1; i < close.length; i++) obv.push(obv[i - 1] + Math.sign(close[i] - close[i - 1]) * vol[i]);
  const start = a.cut.start;
  const last = close.length - 1;
  const place = (v: number[]) => {
    const part = v.slice(start);
    const [hi, lo] = [Math.max(...part), Math.min(...part)];
    return v.map((x) => (hi === lo ? 50 : ((x - lo) / (hi - lo)) * 100));
  };
  const [p, o] = [place(close), place(obv)];
  const back = Math.min(63, last - start);
  const price = (close[last] / close[last - back] - 1) * 100;
  const flow = obv[last] - obv[last - back];
  const agree = Math.sign(price) === Math.sign(flow);
  const { up, down } = volumeSides(a, last - back + 1);
  const shares = (v: number) => `${v >= 1e9 ? num(Math.round(v / 1e7), 0) : num(v / 1e7, v >= 1e8 ? 1 : 2)} crore`;
  const w = windowOf(a, 250);
  const when = back === 63 ? 'over the last 3 months' : `over the last ${back} sessions`;
  return answer(a, {
    about: 'On-balance volume',
    headline: agree ? `Volume backs the ${price >= 0 ? 'rise' : 'fall'}` : `Volume does not back the ${price >= 0 ? 'rise' : 'fall'}`,
    sub: `The price ${moved(price)} ${when}, with ${shares(up)} shares traded on days it rose and ${shares(down)} on days it fell. To ${a.on}`,
    tone: agree ? (price >= 0 ? 'up' : 'down') : 'warn',
    blocks: [
      {
        type: 'viz', viz: 'multiline', height: 235,
        data: { t: w.t, yLabel: `Place in its range ${a.span} (0 to 100)`, xLabel: 'Date', series: [{ name: 'Price', color: 'blue', v: w.pick(p, 1) }, { name: 'On-balance volume', color: 'saffron', v: w.pick(o, 1) }] },
        caption: 'On-balance volume adds the shares traded on a day the price rises and takes them off on a day it falls. Both lines are drawn from their own lowest (0) to highest point (100).',
      },
      {
        type: 'table', title: 'Shares traded on rising and falling days', headers: ['Last', 'Price', 'Up days', 'Down days', 'Up ÷ down'],
        rows: [21, 63, 126, 250].filter((d) => d <= last).map((d) => {
          const v = volumeSides(a, last - d + 1);
          const c = (close[last] / close[last - d] - 1) * 100;
          return { cells: [`${d} sessions`, pct(c), shares(v.up), shares(v.down), v.down ? `${num(v.up / v.down)}×` : '—'], tones: ['', toneOf(c), '', '', ''], highlight: d === back };
        }),
      },
      { type: 'note', text: 'When the two lines part, trading was heavier on the days against the trend. That is worth a look, not a forecast.' },
    ],
    summary: `${a.name} ${moved(price)} ${when} to ${a.on}, and volume ${agree ? 'agrees' : 'does not agree'}: ${shares(up)} shares traded on rising days against ${shares(down)} on falling ones.`,
    next: ['mfi', 'liquidity', 'volprofile', 'delivtrend'],
  });
}

function adxCard(a: Ask): CardPayload {
  const { close } = a.s;
  const n = look(a, 20);
  const move = close.map((c, i) => (i ? Math.abs(c - close[i - 1]) : 0));
  const er = close.map((c, i) => {
    if (i < n) return null;
    const path = move.slice(i - n + 1, i + 1).reduce((s, v) => s + v, 0);
    return path ? (Math.abs(c - close[i - n]) / path) * 100 : 0;
  });
  const last = close.length - 1;
  const now = er[last]!;
  const seen = held(er.slice(a.cut.start));
  const [usual, strong] = [median(seen), quantile(seen, 0.8)];
  const change = (close[last] / close[last - n] - 1) * 100;
  const rank = shareBelow(seen, now);
  const word = now >= strong ? 'a strong trend for it' : now <= quantile(seen, 0.3) ? 'hardly any trend' : 'a middling trend';
  const w = windowOf(a, 250);
  return answer(a, {
    about: 'Strength of the trend, on closes',
    headline: `${level(now, 0)} of its moves went one way: ${word}`,
    sub: `It ${moved(change)} over ${n} sessions to ${a.on}. Stronger than on ${daysBelow(rank)} ${a.span} (usual ${level(usual, 0)})`,
    tone: now >= strong ? (change >= 0 ? 'up' : 'down') : '',
    blocks: [
      { type: 'note', text: `This is not ADX: that needs ${NO_BARS}. Kaufman's efficiency ratio answers the same question, how strong the trend is, from closes alone.` },
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(er, 1), name: `Efficiency ratio (${n})`, min: 0, max: 100, digits: 0, suffix: '%', color: 'violet', thresholds: [{ value: r2(strong), label: 'Strongest fifth' }, { value: r2(usual), label: 'Usual' }], yLabel: 'Net move ÷ all moves (%)', xLabel: 'Date' },
        caption: `The change over ${n} sessions, up or down, as a share of all the daily moves added up. 100% is a straight line, 0% is back where it began.`,
      },
      closeUnder(a, w),
    ],
    summary: `ADX needs ${NO_BARS}. By Kaufman's efficiency ratio, which uses closes alone, ${a.name}'s trend strength is ${level(now, 0)} over ${n} sessions to ${a.on}: ${word}, against a usual ${level(usual, 0)}. It ${moved(change)} in that time.`,
    next: ['mtf', 'trendage', 'macd', 'breakout'],
  });
}

// ─── /avwap and /volprofile ─────────────────────────────────────────────────

/** First session whose share count can be compared with today's: shares before a demerger were shares of a bigger company. */
function comparableFrom(a: Ask): { at: number; note: string } {
  const split = [...a.actions].reverse().find((x) => x.kind === 'demerger' && x.exDate > a.s.dates[a.cut.start]);
  if (!split) return { at: a.cut.start, note: '' };
  return { at: Math.max(a.cut.start, a.s.dates.findIndex((d) => d >= split.exDate)), note: `This starts on ${niceDate(split.exDate)}, the day of its demerger: shares traded before it were shares of a bigger company. ` };
}

function avwapCard(typed: Ask): CardPayload {
  if (!hasVolume(typed)) return noVolume(typed, 'Average price paid', ['ta', '/avwap SBIN']);
  const { at, note } = comparableFrom(typed);
  const a = { ...typed, cut: { ...typed.cut, start: at } };
  const { dates, close, vol, valCr } = a.s;
  const x = extremes(a);
  const paid = (from: number) => {
    let value = 0;
    let shares = 0;
    return close.map((_, i) => {
      if (i < from) return null;
      value += valCr[i] * 1e7;
      shares += vol[i];
      return shares ? value / shares : null;
    });
  };
  const last = close.length - 1;
  const anchors = [
    { name: `Since ${niceDate(dates[at])}`, short: 'Whole period', color: 'blue', at },
    { name: `Since the high, ${x.hiOn}`, short: 'Since the high', color: 'red', at: x.hiAt },
    { name: `Since the low, ${x.loOn}`, short: 'Since the low', color: 'green', at: x.loAt },
  ].filter((r, i) => i === 0 || (r.at !== at && last - r.at >= 5)).map((r) => ({ ...r, v: paid(r.at) }));
  const main = anchors[0].v[last]!;
  const gap = (a.snap.last / main - 1) * 100;
  const w = windowOf(a);
  return answer(a, {
    about: 'Average price paid (anchored VWAP)',
    headline: `${a.price(main)} paid on average ${note ? `since ${niceDate(dates[at])}` : a.span}`,
    sub: `The close of ${a.price(a.snap.last)} on ${a.on} is ${size(gap)} ${gap >= 0 ? 'above' : 'below'} that, so the average share bought in that time is ${gap >= 0 ? 'in profit' : 'at a loss'}`,
    tone: gap >= 0 ? 'up' : 'down',
    blocks: [
      {
        type: 'viz', viz: 'overlay', height: 245,
        data: { t: w.t, price: w.price, name: a.sym, unit: '₹', yLabel: 'Price (₹)', xLabel: 'Date', lines: anchors.map((r) => ({ name: r.short, color: r.color, v: w.pick(r.v) })) },
        caption: `${note}Each line is the average price of every share traded since its first day.`,
      },
      {
        type: 'table', title: 'Average price paid', headers: ['Counting from', 'Average', 'Close against it'],
        rows: anchors.map((r) => ({ cells: [r.name, a.price(r.v[last]), pct((a.snap.last / r.v[last]! - 1) * 100)], tones: ['', '', toneOf(a.snap.last - r.v[last]!)] })),
      },
      { type: 'note', text: 'Many shares change hands more than once, and holders from before are not counted, so this is the average of the trading, not of all shareholders.' },
    ],
    summary: `Shares of ${a.name} traded at ${a.price(main)} on average since ${niceDate(dates[at])}. The close of ${a.price(a.snap.last)} on ${a.on} is ${size(gap)} ${gap >= 0 ? 'above' : 'below'} that.`,
    next: ['volprofile', 'ta', 'levels', 'obv'],
    method: 'Value traded ÷ shares traded, added up from the first day on. Splits and bonuses are adjusted for.',
  });
}

function volprofileCard(typed: Ask): CardPayload {
  if (!hasVolume(typed)) return noVolume(typed, 'Volume by price', ['levels', '/volprofile SBIN']);
  const { at, note } = comparableFrom(typed);
  const a = { ...typed, cut: { ...typed.cut, start: at } };
  const { close, vol } = a.s;
  const x = extremes(a);
  const n = 18;
  const wide = (x.hi - x.lo) / n || 1;
  const bins = Array.from({ length: n }, (_, i) => ({ lo: x.lo + i * wide, hi: x.lo + (i + 1) * wide, up: 0, down: 0, v: 0 }));
  for (let i = at; i < close.length; i++) {
    const b = bins[Math.min(n - 1, Math.floor((close[i] - x.lo) / wide))];
    b.v += vol[i];
    if (i > 0 && close[i] >= close[i - 1]) b.up += vol[i];
    else b.down += vol[i];
  }
  const total = bins.reduce((s, b) => s + b.v, 0);
  const top = bins.reduce((best, b, i) => (b.v > bins[best].v ? i : best), 0);
  // Grow out from the busiest price, always to the busier side, until 70% of the shares are inside.
  let [from, to, inside] = [top, top, bins[top].v];
  while (inside < total * 0.7) {
    const [l, h] = [bins[from - 1]?.v ?? -1, bins[to + 1]?.v ?? -1];
    if (h >= l) inside += bins[++to].v;
    else inside += bins[--from].v;
  }
  const mid = (bins[top].lo + bins[top].hi) / 2;
  const poc = mid >= 100 ? Math.round(mid) : mid;
  const [val, vah] = [bins[from].lo, bins[to].hi];
  const now = a.snap.last;
  const where = now > vah ? 'above' : now < val ? 'below' : 'inside';
  const w = windowOf(a, 130);
  const share = (v: number) => (v / total) * 100;
  const row = (label: string, v: number, highlight = false) => ({ cells: [label, a.price(v), pct((v / now - 1) * 100)], tones: ['', '', toneOf(v - now)], highlight });
  return answer(a, {
    about: 'Volume by closing price',
    headline: `Most shares traded around ${a.price(poc)}`,
    sub: `${level(share(bins[top].v), 0)} of ${note ? `those since ${niceDate(a.s.dates[at])}` : `the shares traded ${a.span}`} changed hands on days it closed between ${a.price(bins[top].lo)} and ${a.price(bins[top].hi)}. The close of ${a.price(now)} on ${a.on} is ${where} the busy zone`,
    blocks: [
      {
        type: 'viz', viz: 'volprofile', height: 290,
        data: { unit: '₹', yLabel: 'Price (₹)', xLabel: 'Date, and shares traded at each price', t: w.t, c: w.price, poc: r2(poc), vah: r2(vah), val: r2(val), last: now, bins: bins.map((b) => ({ lo: r2(b.lo), hi: r2(b.hi), v: Math.round(b.v), share: Number(share(b.v).toFixed(1)) })) },
        caption: `${note}Each day's shares are counted at its closing price, because trading within the day is not held here. A true volume profile would spread them over the day's range.`,
      },
      {
        type: 'table', title: 'Where the shares changed hands', headers: ['Level', 'Price', 'From the close'],
        rows: [row('Top of the busy zone', vah), row('Busiest price', poc, true), row('Bottom of the busy zone', val)],
      },
      {
        type: 'viz', viz: 'butterfly', height: 300,
        data: { left: 'Falling days', right: 'Rising days', spot: now, unit: '₹', yLabel: 'Closing price (₹)', xLabel: 'Shares traded', rows: bins.filter((b) => b.v > 0).map((b) => ({ strike: Math.round((b.lo + b.hi) / 2), left: Math.round(b.down), right: Math.round(b.up) })) },
        caption: 'The same shares, split by whether the price fell or rose that day.',
      },
      { type: 'note', text: 'The busy zone is the span of prices around the busiest one that holds 70% of the shares traded.' },
    ],
    summary: `Most shares of ${a.name} ${note ? `since ${niceDate(a.s.dates[at])}` : a.span} traded around ${a.price(poc)}, with 70% between ${a.price(val)} and ${a.price(vah)}. The close of ${a.price(now)} on ${a.on} is ${where} that zone. Each day is counted at its close.`,
    next: ['levels', 'avwap', 'obv', 'liquidity'],
  });
}

// ─── /swingmap ──────────────────────────────────────────────────────────────

function swingmapCard(a: Ask): CardPayload {
  const { dates, close } = a.s;
  const min = a.size ?? (a.isIndex ? 5 : 10);
  const list = swings(close.slice(a.cut.start), min).map((s) => ({ from: s.from + a.cut.start, to: s.to + a.cut.start })).map((s) => ({ ...s, change: (close[s.to] / close[s.from] - 1) * 100, days: s.to - s.from }));
  const last = close.length - 1;
  const now = list[list.length - 1];
  if (!now) {
    return answer(a, {
      about: 'Swings', headline: `No swing of ${min}% or more ${a.span}`, sub: `Its closes stayed within ${min}% of each other. Type a smaller size after the stock, such as /swingmap ${a.sym} ${Math.max(2, Math.floor(min / 2))}`,
      blocks: [closeUnder(a, windowOf(a))], summary: `${a.name} had no swing of ${min}% or more ${a.span}.`, next: ['chart', 'levels', `/swingmap ${a.sym} ${Math.max(2, Math.floor(min / 2))}`],
    });
  }
  const since = (close[last] / close[now.to] - 1) * 100;
  const done = list.slice(0, -1);
  const ups = done.filter((s) => s.change > 0);
  const downs = done.filter((s) => s.change < 0);
  const turns = [list[0].from, ...list.map((s) => s.to)];
  const w = windowOf(a);
  const at = [...new Set([...w.at, ...turns])].sort((p, q) => p - q);
  const path = at.map((i) => {
    const s = list.find((v) => i >= v.from && i <= v.to);
    return s ? r2(close[s.from] + ((close[s.to] - close[s.from]) * (i - s.from)) / s.days) : null;
  });
  const typical = (v: typeof list) => `${pct(median(v.map((s) => s.change)))} over ${plural(Math.round(median(v.map((s) => s.days))), 'session')}`;
  return answer(a, {
    about: `Swings of ${min}% or more`,
    headline: `${now.change > 0 ? 'Up' : 'Down'} swing: ${pct(now.change)} since ${niceDate(dates[now.from])}`,
    sub: `From ${a.price(close[now.from])} to ${a.price(close[now.to])} on ${niceDate(dates[now.to])}. ${now.to === last ? 'That is the latest close' : `It is ${pct(since)} from there on ${a.on}. A close ${now.change > 0 ? 'below' : 'above'} ${a.price(close[now.to] * (1 + ((now.change > 0 ? -1 : 1) * min) / 100))} would end the swing`}`,
    tone: now.change > 0 ? 'up' : 'down',
    blocks: [
      {
        type: 'viz', viz: 'overlay', height: 245,
        data: { t: at.map((i) => dates[i]), price: at.map((i) => r2(close[i])), name: a.sym, unit: unitOf(a), yLabel: axisOf(a), xLabel: 'Date', lines: [{ name: `Swings of ${min}%+`, color: 'saffron', v: path }] },
        caption: `The straight lines join the highs and lows from which the close turned by at least ${min}%. Small wobbles are left out.`,
      },
      list.length > 1 && {
        type: 'viz', viz: 'netbars', height: 48 + Math.min(10, list.length) * 24,
        data: { unit: '%', signed: true, horizontal: true, yLabel: 'Swing', xLabel: 'Move (%)', items: list.slice(-10).map((s) => ({ label: `${niceDate(dates[s.from]).replace(/ 20(\d\d)$/, " '$1")}, ${s.days}d`, value: r2(s.change), note: `${a.price(close[s.from])} to ${a.price(close[s.to])}` })) },
        caption: 'Each swing by the day it began and the sessions it took, oldest first.',
      },
      {
        type: 'stats',
        items: [
          { label: `Swings ${a.span}`, value: String(list.length) },
          { label: 'Usual up swing', value: ups.length ? typical(ups) : 'None finished' },
          { label: 'Usual down swing', value: downs.length ? typical(downs) : 'None finished' },
        ],
      },
    ],
    summary: `${a.name} is in ${now.change > 0 ? 'an up' : 'a down'} swing: ${pct(now.change)} from ${niceDate(dates[now.from])} to ${niceDate(dates[now.to])}, and ${now.to === last ? 'that is its latest close' : `${pct(since)} since, to ${a.on}`}. It made ${plural(list.length, 'swing')} of ${min}% or more ${a.span}.`,
    next: [`/swingmap ${a.sym} ${min === 5 ? 3 : 5}`, 'trendage', 'levels', 'drawdown'],
    method: `A swing ends when the close moves ${min}% back from its furthest point. Type another size after the stock.`,
  });
}

// ─── /rangeexp, and what closes cannot answer ───────────────────────────────

function rangeexpCard(a: Ask): CardPayload {
  const { close } = a.s;
  const move = close.slice(1).map((c, i) => Math.abs(c / close[i] - 1) * 100);
  const ratio = close.map((_, i) => (i < 100 ? null : mean(move.slice(i - 10, i)) / mean(move.slice(i - 100, i))));
  const last = close.length - 1;
  const now = ratio[last]!;
  const word = now >= 1.25 ? 'its moves are growing' : now <= 0.75 ? 'its moves are shrinking' : 'its moves are about their usual size';
  const seen = held(ratio.slice(a.cut.start));
  const w = windowOf(a, 250);
  const year = move.slice(-250);
  const top = Math.ceil(quantile(year, 0.98));
  const today = move[move.length - 1];
  return answer(a, {
    about: 'Are its moves growing',
    headline: `${num(now)}× the usual: ${word}`,
    sub: `${level(mean(move.slice(-10)), 2)} a day over 10 sessions against ${level(mean(move.slice(-100)), 2)} over 100, from close to close, to ${a.on}`,
    tone: now >= 1.25 ? 'warn' : '',
    blocks: [
      { type: 'note', text: `The usual test compares each day's high-to-low range. That needs ${NO_BARS}, so this compares the moves from one close to the next.` },
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(ratio), name: 'Last 10 ÷ last 100 days', digits: 2, suffix: '×', color: 'saffron', min: r2(Math.min(0.4, ...seen)), max: r2(Math.max(1.8, ...seen)), zones: [{ from: 1.25, to: 9, color: 'red', label: 'Growing' }, { from: 0, to: 0.75, color: 'blue', label: 'Shrinking' }], thresholds: [{ value: 1, label: 'Usual' }], yLabel: 'Times the usual move', xLabel: 'Date' },
        caption: `It was above 1.25× on ${level((seen.filter((v) => v >= 1.25).length / seen.length) * 100, 0)} of days ${a.span} and below 0.75× on ${level((seen.filter((v) => v <= 0.75).length / seen.length) * 100, 0)}.`,
      },
      {
        type: 'viz', viz: 'histogram', height: 190,
        data: { xLabel: 'Size of the day\'s move (%)', yLabel: 'Sessions', xUnit: '%', countLabel: 'sessions', bins: binned(year, 0, top, 14).map((b) => ({ ...b, tail: false })), markers: [{ x: r2(Math.min(top, today)), label: `Last ${level(today)}`, color: 'saffron' }, { x: r2(median(year)), label: 'Median', color: 'blue' }] },
        caption: `How big its moves were over the last ${year.length} sessions, up or down.`,
      },
    ],
    summary: `${a.name}'s daily moves over the last 10 sessions are ${num(now)}× their usual size on ${a.on}: ${word}. This is from close to close, because the high-to-low range needs ${NO_BARS}.`,
    next: ['squeeze', 'volatility', 'rangestats', 'volregime'],
  });
}

/** For a question closes cannot answer: what is missing, and what they do show about the same thing for this stock. */
function notHeld(a: Ask, what: string, needs: string, rows: CardRow[]): CardPayload {
  const lower = (s: string) => s[0].toLowerCase() + s.slice(1);
  return answer(a, {
    about: what[0].toUpperCase() + what.slice(1),
    headline: `The data here can't show ${what}`,
    sub: `${needs}, and only each day's closing price and the value traded are held here. ${a.sym} closed at ${a.price(a.snap.last)} on ${a.on}`,
    tone: 'warn',
    blocks: [{ type: 'rows', title: `What its closes do show`, rows }],
    summary: `${needs}, and only closing prices are held here, so this can't be shown for ${a.name}. Its closes do show: ${rows.map((r) => `${lower(r.title)} ${r.value}`).join('; ')}.`,
    next: rows.map((r) => r.action!).filter((v, i, all) => all.indexOf(v) === i),
  });
}

const runRow = (a: Ask): CardRow => {
  const run = runs(a.s.close).pop();
  const on = run && run.end === a.s.close.length - 1 ? run : null;
  return { title: 'Closes in a row', sub: 'How long the present run is, and how long its runs last', value: on ? `${on.days} ${on.up ? 'up' : 'down'}` : 'Unchanged', tone: on ? (on.up ? 'up' : 'down') : '', action: `/streaks ${a.sym}` };
};
const trendRow = (a: Ask): CardRow => ({ title: 'Against its 50-day average', sub: 'The trend on three time frames', value: a.snap.sma50 == null ? 'Too short' : pct((a.snap.last / a.snap.sma50 - 1) * 100), tone: a.snap.sma50 == null ? '' : toneOf(a.snap.last - a.snap.sma50), action: `/mtf ${a.sym}` });
const moveRow = (a: Ask): CardRow => ({ title: 'Usual move in a day', sub: 'From one close to the next, over the past year', value: level(median(a.s.close.slice(-250).slice(1).map((c, i) => Math.abs(c / a.s.close.slice(-250)[i] - 1) * 100)), 2), action: `/rangestats ${a.sym}` });
const worstRow = (a: Ask): CardRow => {
  const year = a.s.close.slice(-250);
  return { title: 'Biggest fall in a day', sub: 'Its extreme days, from close to close', value: pct(Math.min(...year.slice(1).map((c, i) => (c / year[i] - 1) * 100))), tone: 'down', action: `/tailrisk ${a.sym}` };
};
const channelRow = (a: Ask): CardRow => {
  const near = a.s.close.slice(-21, -1);
  return { title: 'Its range of the 20 sessions before', sub: 'Whether it broke out of it', value: `${a.price(Math.min(...near))} to ${a.price(Math.max(...near))}`, action: `/breakout ${a.sym}` };
};

function pivotsCard(a: Ask): CardPayload {
  const all = turnLevels(a);
  const below = all.filter((l) => l.value < a.snap.last).pop();
  const above = all.find((l) => l.value >= a.snap.last);
  return notHeld(a, 'pivot points', "Pivot points are worked out from the last session's high, low and close", [
    { title: 'Nearest level above', sub: 'Where its close turned before, over the past year', value: above ? a.price(above.value) : 'None', action: `/levels ${a.sym}` },
    { title: 'Nearest level below', sub: 'Where its close turned before, over the past year', value: below ? a.price(below.value) : 'None', action: `/levels ${a.sym}` },
    channelRow(a),
    { title: 'Middle of its one-year range', sub: 'With the other Fibonacci levels', value: a.price((a.snap.hi + a.snap.lo) / 2), action: `/fib ${a.sym}` },
  ]);
}

const supertrendCard = (a: Ask) => notHeld(a, 'the Supertrend line', "Supertrend is drawn from each day's high and low", [
  trendRow(a),
  { title: 'Against its 200-day average', sub: 'How old the long trend is', value: a.snap.sma200 == null ? 'Too short' : pct((a.snap.last / a.snap.sma200 - 1) * 100), tone: a.snap.sma200 == null ? '' : toneOf(a.snap.last - a.snap.sma200), action: `/trendage ${a.sym}` },
  channelRow(a),
]);

const heikinCard = (a: Ask) => notHeld(a, 'Heikin-Ashi candles', "Heikin-Ashi candles are built from each day's open, high, low and close", [
  runRow(a),
  trendRow(a),
  { title: 'Change over the past month', sub: 'Its closing line with the value traded', value: a.snap.r1m == null ? '—' : pct(a.snap.r1m), tone: toneOf(a.snap.r1m), action: `/chart ${a.sym}` },
]);

const candlestatsCard = (a: Ask) => {
  const year = a.s.close.slice(-250);
  const up = year.slice(1).filter((c, i) => c > year[i]).length;
  return notHeld(a, 'candle patterns', "Candles need each day's open, high, low and close", [
    { title: 'Days it closed higher', sub: 'How often it rose by the day, week and month', value: `${up} of ${year.length - 1}`, action: `/winrate ${a.sym}` },
    runRow(a),
    moveRow(a),
  ]);
};

const gapCard = (a: Ask) => notHeld(a, 'opening gaps', "A gap is the jump from one day's close to the next day's opening price", [
  { title: `Move on ${a.on}`, sub: 'From the close before, gap included', value: pct(a.snap.r1d), tone: toneOf(a.snap.r1d), action: `/history ${a.sym}` },
  worstRow(a),
  moveRow(a),
]);

export const TREND_COMMANDS: Record<string, StockCommand> = {
  rsi: { what: 'its RSI (how fast it has risen or fallen)', needs: 20, sized: true, card: rsiCard },
  macd: { what: 'its MACD', needs: 60, card: macdCard },
  levels: { what: 'its support and resistance levels', needs: 40, card: levelsCard },
  fib: { what: 'its Fibonacci levels', needs: 20, card: fibCard },
  mtf: { what: 'its trend on three time frames', needs: 60, card: mtfCard },
  trendage: { what: 'how old its long trend is', needs: 220, period: 'MAX', card: trendageCard },
  squeeze: { what: 'whether its price has gone quiet', needs: 80, sized: true, card: squeezeCard },
  breakout: { what: 'whether it broke out of its recent range', needs: 30, period: '6M', sized: true, card: breakoutCard },
  zscore: { what: 'how far it is from its average', needs: 60, sized: true, card: zscoreCard },
  stoch: { what: 'where it stands in its recent range', needs: 30, period: '6M', sized: true, card: stochCard },
  cci: { what: 'its Commodity Channel Index', needs: 40, period: '6M', sized: true, card: cciCard },
  mfi: { what: 'its Money Flow Index', needs: 30, period: '6M', sized: true, card: mfiCard },
  obv: { what: 'whether volume backs its moves', needs: 40, card: obvCard },
  adx: { what: 'how strong its trend is', needs: 60, sized: true, card: adxCard },
  avwap: { what: 'the average price paid for it', needs: 20, card: avwapCard },
  volprofile: { what: 'at what prices most shares traded', needs: 40, period: '6M', card: volprofileCard },
  swingmap: { what: 'its big swings up and down', needs: 40, period: '2Y', sized: true, card: swingmapCard },
  rangeexp: { what: 'whether its daily moves are growing', needs: 150, card: rangeexpCard },
  pivots: { what: 'the levels nearest to its price', needs: 30, card: pivotsCard },
  supertrend: { what: 'its trend', needs: 30, card: supertrendCard },
  heikin: { what: 'its trend from day to day', needs: 30, card: heikinCard },
  candlestats: { what: 'how often it closes higher', needs: 30, card: candlestatsCard },
  gapcheck: { what: 'its jumps from one day to the next', needs: 30, card: gapCard },
  gapstats: { what: 'its jumps from one day to the next', needs: 30, card: gapCard },
};
