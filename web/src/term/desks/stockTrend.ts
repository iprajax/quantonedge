import type { CardPayload } from '../../types';
import { level, num, pct, r2, r4, toneOf } from '../format';
import { held, listed, niceDate, plural } from '../kit';
import { emaSeries, mean, median, quantile, rsiSeries, smaSeries, stdev } from '../quantMath';
import { atrSeries, barSwings, channelBefore, renko } from './barMath';
import { later, shareBelow, turningPoints } from './stockMath';
import { afterwards, ago, answer, axisOf, closeUnder, daysBelow, extremes, lastWhere, look, signed, size, unitOf, windowOf, withBars, type Ask, type BarAsk, type StockCommand } from './stockShared';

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
        type: 'table', title: `Last crossings of ${crosses.length}`, headers: ['Date', 'MACD', 'Close', 'Until the next'],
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
        type: 'table', title: 'Each level', headers: ['Level', 'Price', 'Distance', 'Turned here'],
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
  const zone = (v: number) => (Math.abs(v / last - 1) < 0.0005 ? 'At the price' : v > last ? 'Resistance' : 'Support');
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
        type: 'table', title: 'Support is below the price, resistance above it', headers: ['Level', 'Price', 'Distance', 'Zone'],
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
  const rows = ([['Short term', 20, 5], ['Medium term', 50, 10], ['Long term', 200, 20]] as const).map(([name, n, back]) => {
    const avg = smaSeries(close, n);
    const now = avg[last];
    const was = avg[last - back];
    const gap = now == null ? null : (close[last] / now - 1) * 100;
    const slope = now == null || was == null ? null : (now / was - 1) * 100;
    const trend = gap == null || slope == null ? 'Too short' : gap > 0 && slope > 0 ? 'Up' : gap < 0 && slope < 0 ? 'Down' : 'Mixed';
    return { name, n, now, gap, slope, trend };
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
        type: 'table', title: 'Close against its averages: short, medium and long term', headers: ['Over', 'Trend', 'Distance', 'The average'],
        rows: rows.map((r) => ({
          cells: [`${r.n} days`, r.trend, r.gap == null ? `Needs ${r.n} closes` : pct(r.gap), r.now == null ? '—' : `${a.price(r.now)}${r.slope == null ? '' : r.slope > 0 ? ', rising' : ', falling'}`],
          tones: ['', tones[r.trend as keyof typeof tones], toneOf(r.gap), ''],
        })),
      },
      {
        type: 'viz', viz: 'divbars', height: 52 + known.length * 28,
        data: { unit: '%', digits: 1, xLabel: 'Close above (+) or below (−) the average', yLabel: 'Average', legend: ['Above', 'Below'], items: known.map((r) => ({ label: `${r.n} days`, value: r4(r.gap!), note: `${a.price(a.snap.last)} against ${a.price(r.now)}` })) },
        caption: 'How far the close is from each average, in %.',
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
    sub: `Its 50-day average ${crossed ? `went ${now.up ? 'above' : 'below'} the 200-day one on ${niceDate(dates[now.from])}` : `has been ${now.up ? 'above' : 'below'} the 200-day one since the first day both are known, ${niceDate(dates[now.from])}`}. Price change from then to ${a.on}: ${pct(move(now))}`,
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
    summary: `${a.name} is in ${now.up ? 'an up' : 'a down'}-trend that is ${crossed ? '' : 'at least '}${plural(days(now), 'session')} old on ${a.on}: its 50-day average is ${size(gap)} ${gap >= 0 ? 'above' : 'below'} the 200-day one. The price change since ${niceDate(dates[now.from])} is ${pct(move(now))}.`,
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

function squeezeCard(a: BarAsk): CardPayload {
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
  // The other common test: the bands fit inside the average ± 1.5 average true ranges (the Keltner channel).
  const atr = atrSeries(a.bars, n);
  const inside = sd.map((v, i) => v != null && atr[i] != null && 2 * v < 1.5 * atr[i]!);
  const inFor = inside[last] ? last - inside.lastIndexOf(false) : 0;
  const wasIn = inside.lastIndexOf(true);
  return answer(a, {
    about: 'Bollinger band squeeze',
    headline: on ? `In a squeeze: its bands are only ${level(now)} wide` : `No squeeze: its bands are ${level(now)} wide`,
    sub: `Wider than on ${daysBelow(rank)} ${a.span}. A squeeze is the tightest 15%, under ${level(tight)}. To ${a.on}`,
    tone: on ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(width), name: 'Band width', suffix: '%', digits: 1, color: 'violet', thresholds: [{ value: r4(tight), label: 'Squeeze' }, { value: r4(wide), label: 'Widest 15%' }], yLabel: 'Band width (% of price)', xLabel: 'Date' },
        caption: `The bands are the ${n}-day average, two standard deviations either way. When they are tight, the price has hardly moved for weeks.`,
      },
      {
        type: 'stats',
        items: [
          { label: 'Upper band', value: a.price(avg[last]! + 2 * sd[last]!) },
          { label: `${n}-day average`, value: a.price(avg[last]) },
          { label: 'Lower band', value: a.price(avg[last]! - 2 * sd[last]!) },
          { label: 'Last squeezed', value: from < 0 ? `Not ${a.span}` : niceDate(a.s.dates[from]) },
          { label: 'Inside the Keltner channel', value: inFor ? `For ${plural(inFor, 'session')}` : wasIn < a.cut.start ? `Not ${a.span}` : `Last on ${niceDate(a.s.dates[wasIn])}` },
        ],
      },
      { type: 'note', text: starts.length >= 3 ? `After the ${starts.length} squeezes that began ${a.span} it moved ${level(jump(starts))} in 10 sessions on average, up or down, against ${level(jump(close.map((_, i) => i).slice(a.cut.start)))} from any day. A squeeze does not say which way.` : 'A squeeze says the price has been quiet. It does not say when it will move, or which way.' },
    ],
    summary: `${a.name} is ${on ? 'in a squeeze' : 'not in a squeeze'} on ${a.on}: its Bollinger bands are ${level(now)} wide, wider than on ${daysBelow(rank)} ${a.span}. They run from ${a.price(avg[last]! - 2 * sd[last]!)} to ${a.price(avg[last]! + 2 * sd[last]!)}.`,
    next: ['breakout', 'volatility', 'zscore', 'rangeexp'],
    method: `Band width = 4 standard deviations of the last ${n} closes ÷ their average. The Keltner channel is the same average ± 1.5 average true ranges; many charts call it a squeeze when the bands fit inside it.`,
  });
}

function breakoutCard(a: BarAsk): CardPayload {
  const { close } = a.s;
  const n = look(a, 20, 250);
  const wide = Math.min(Math.max(55, n * 2), close.length - 2);
  const [near, far] = [channelBefore(a.bars, n), channelBefore(a.bars, wide)];
  const last = close.length - 1;
  const [hi, lo] = [near.hi[last]!, near.lo[last]!];
  const now = a.snap.last;
  const today = a.bars[last];
  const state = (i: number) => (near.hi[i] == null ? 0 : close[i] > near.hi[i]! ? 1 : close[i] < near.lo[i]! ? -1 : 0);
  const s = state(last);
  const tried = s === 0 && (today.high > hi ? `It went above the top in the day, to ${a.price(today.high)}, and closed back inside. ` : today.low < lo ? `It went below the bottom in the day, to ${a.price(today.low)}, and closed back inside. ` : '');
  const starts = (way: number) => close.flatMap((_, i) => (i > n && state(i) === way && state(i - 1) !== way ? [i] : []));
  const before = lastWhere({ ...a, cut: { ...a.cut, start: 0 } }, (i) => state(i) !== 0);
  const w = windowOf(a);
  return answer(a, {
    about: `${n}-day breakout`,
    headline: s > 0 ? `Breakout: above its ${n}-day high of ${a.price(hi)}` : s < 0 ? `Broke down: below its ${n}-day low of ${a.price(lo)}` : `No breakout: inside its ${n}-day range`,
    sub: `It closed at ${a.price(now)} on ${a.on}. ${s > 0 ? `That is ${size((now / hi - 1) * 100)} past the highest price of the ${n} sessions before` : s < 0 ? `That is ${size((now / lo - 1) * 100)} under the lowest price of the ${n} sessions before` : `The range is ${a.price(lo)} to ${a.price(hi)}: ${size((hi / now - 1) * 100)} to the top, ${size((lo / now - 1) * 100)} to the bottom`}`,
    tone: s > 0 ? 'up' : s < 0 ? 'down' : '',
    blocks: [
      {
        type: 'viz', viz: 'overlay', height: 245,
        data: {
          t: w.t, price: w.price, name: a.sym, unit: unitOf(a), yLabel: axisOf(a), xLabel: 'Date',
          lines: [{ name: `${n}-day high`, color: 'green', v: w.pick(near.hi) }, { name: `${n}-day low`, color: 'red', v: w.pick(near.lo) }],
          band: { name: `${wide}-day range`, upper: w.pick(far.hi), lower: w.pick(far.lo) },
        },
        caption: `The close, with the highest and lowest price traded in the ${n} sessions before each day. The shaded range is the same over ${wide}. Traders call these Donchian channels.`,
      },
      {
        type: 'table', title: 'Distance to each edge', headers: ['Sessions', 'Highest', 'Lowest', 'Now'],
        rows: [[n, near], [wide, far]].map(([days, c]) => {
          const { hi: h, lo: l } = c as typeof near;
          const word = now > h[last]! ? 'Above it' : now < l[last]! ? 'Below it' : 'Inside';
          return { cells: [String(days), `${a.price(h[last])} (${pct((h[last]! / now - 1) * 100)})`, `${a.price(l[last])} (${pct((l[last]! / now - 1) * 100)})`, word], tones: ['', '', '', word === 'Above it' ? 'up' : word === 'Below it' ? 'down' : ''] };
        }),
      },
      { type: 'note', text: `${tried || ''}${s === 0 && before >= 0 ? `It last closed outside the ${n}-day range ${ago(a, before)}, ${state(before) > 0 ? 'above' : 'below'} it. ` : ''}Upward breakouts since ${niceDate(a.s.dates[0])}: ${afterwards(a, starts(1), 20)}` },
    ],
    summary: `${a.name} ${s > 0 ? `broke out above its ${n}-day high of ${a.price(hi)}` : s < 0 ? `broke down below its ${n}-day low of ${a.price(lo)}` : `is inside its ${n}-day range of ${a.price(lo)} to ${a.price(hi)}`}, closing at ${a.price(now)} on ${a.on}.`,
    next: ['squeeze', 'levels', 'liquidity', '/screen breakout'],
    method: `The range is from each day's high and low. A breakout counts only when the day closes outside it.`,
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
        type: 'table', title: 'Against other averages (sd: standard deviations)', headers: ['Sessions', 'Average', 'Distance', 'In sd'],
        rows: sizes.map((k) => {
          const b = bands(close, k);
          return { cells: [String(k), a.price(b.avg[last]), pct((a.snap.last / b.avg[last]! - 1) * 100), b.z[last] == null ? '—' : signed(b.z[last]!)], tones: ['', '', toneOf(a.snap.last - b.avg[last]!), ''], highlight: k === n };
        }),
      },
      { type: 'note', text: `When it went more than 2 ${now >= 0 ? 'above' : 'below'} before: ${afterwards(a, starts, 10)}` },
    ],
    summary: `${a.name} closed ${signed(now)} standard deviations from its ${n}-day average on ${a.on}: ${word}. The average is ${a.price(avg[last])} and the close ${a.price(a.snap.last)}.`,
    next: ['rsi', 'squeeze', 'levels', 'ta'],
  });
}

// ─── /swingmap ──────────────────────────────────────────────────────────────

function swingmapCard(a: BarAsk): CardPayload {
  const { dates, close } = a.s;
  const min = a.size ?? (a.isIndex ? 5 : 10);
  const start = a.cut.start;
  const list = barSwings(a.bars.slice(start), min).map((s) => {
    const [from, to] = [s.from + start, s.to + start];
    const [p, q] = s.up ? [a.bars[from].low, a.bars[to].high] : [a.bars[from].high, a.bars[to].low];
    return { from, to, up: s.up, p, q, change: (q / p - 1) * 100, days: to - from };
  });
  const last = close.length - 1;
  const now = list[list.length - 1];
  const smaller = Math.max(2, Math.floor(min / 2));
  if (!now) {
    return answer(a, {
      about: 'Swings', headline: `No swing of ${min}% or more ${a.span}`, sub: `Its highs and lows stayed within ${min}% of each other. Type a smaller size after the stock, such as /swingmap ${a.sym} ${smaller}`,
      blocks: [closeUnder(a, windowOf(a))], summary: `${a.name} had no swing of ${min}% or more ${a.span}.`, next: ['chart', 'levels', `/swingmap ${a.sym} ${smaller}`],
    });
  }
  const since = (close[last] / now.q - 1) * 100;
  const done = list.slice(0, -1);
  const ups = done.filter((s) => s.up);
  const downs = done.filter((s) => !s.up);
  const w = windowOf(a);
  const at = [...new Set([...w.at, ...list.flatMap((s) => [s.from, s.to])])].sort((p, q) => p - q);
  const path = at.map((i) => {
    const s = list.find((v) => i >= v.from && i <= v.to);
    return s ? r2(s.p + ((s.q - s.p) * (i - s.from)) / s.days) : null;
  });
  const typical = (v: typeof list) => `${pct(median(v.map((s) => s.change)))} over ${plural(Math.round(median(v.map((s) => s.days))), 'session')}`;
  const over = now.q * (1 + ((now.up ? -1 : 1) * min) / 100);
  // A brick of half a swing: small wobbles go, and each swing still takes two or more.
  const step = (a.snap.last * min) / 200;
  const brick = Number(step.toPrecision(2));
  const wall = renko(a.bars.slice(start), brick);
  return answer(a, {
    about: `Swings of ${min}% or more`,
    headline: `${now.up ? 'Up' : 'Down'} swing: ${pct(now.change)} since ${niceDate(dates[now.from])}`,
    sub: `From a ${now.up ? 'low' : 'high'} of ${a.price(now.p)} to a ${now.up ? 'high' : 'low'} of ${a.price(now.q)} on ${niceDate(dates[now.to])}. It closed at ${a.price(close[last])} on ${a.on}, ${pct(since)} from there. ${now.up ? 'A fall to' : 'A rise to'} ${a.price(over)} would end the swing`,
    tone: now.up ? 'up' : 'down',
    blocks: [
      {
        type: 'viz', viz: 'overlay', height: 245,
        data: { t: at.map((i) => dates[i]), price: at.map((i) => r2(close[i])), name: `${a.sym} close`, unit: unitOf(a), yLabel: axisOf(a), xLabel: 'Date', lines: [{ name: `Swings of ${min}%+`, color: 'saffron', v: path }] },
        caption: `The straight lines join the highest and lowest prices from which it turned by at least ${min}%. They reach past the close, because a day's high and low do. Small wobbles are left out.`,
      },
      list.length > 1 && {
        type: 'viz', viz: 'netbars', height: 48 + Math.min(10, list.length) * 24,
        data: { unit: '%', signed: true, horizontal: true, yLabel: 'Swing', xLabel: 'Move (%)', items: list.slice(-10).map((s) => ({ label: `${niceDate(dates[s.from]).replace(/ 20(\d\d)$/, " '$1")}, ${s.days}d`, value: r4(s.change), note: `${a.price(s.p)} to ${a.price(s.q)}` })) },
        caption: 'Each swing by the day it began and the sessions it took, oldest first.',
      },
      wall.bricks.length > 3 && {
        type: 'viz', viz: 'renko', height: 215,
        data: { unit: unitOf(a), brick, reversal: r2(wall.turn), last: r2(close[last]), yLabel: axisOf(a), xLabel: 'Bricks, oldest first', bricks: wall.bricks.slice(-40).map((b) => ({ ...b, lo: r2(b.lo), hi: r2(b.hi) })) },
        caption: `The same closes as Renko bricks: one for each ${a.price(brick)} moved, however long it took. It turns only after coming back two bricks.`,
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
    summary: `${a.name} is in ${now.up ? 'an up' : 'a down'} swing: ${pct(now.change)} from ${a.price(now.p)} on ${niceDate(dates[now.from])} to ${a.price(now.q)} on ${niceDate(dates[now.to])}. It closed at ${a.price(close[last])} on ${a.on}. It made ${plural(list.length, 'swing')} of ${min}% or more ${a.span}.`,
    next: [`/swingmap ${a.sym} ${min === 5 ? 3 : 5}`, 'trendage', 'levels', 'drawdown'],
    method: `Measured from each day's high and low. A swing ends when the price moves ${min}% back from its furthest point. Type another size after the stock.`,
  });
}

export const TREND_COMMANDS: Record<string, StockCommand> = {
  rsi: { what: 'its RSI (how fast it has risen or fallen)', needs: 20, sized: true, least: '1M', card: rsiCard },
  macd: { what: 'its MACD', needs: 60, least: '1M', card: macdCard },
  levels: { what: 'its support and resistance levels', needs: 40, least: '3M', card: levelsCard },
  fib: { what: 'its Fibonacci levels', needs: 20, least: '1W', card: fibCard },
  mtf: { what: 'its trend on three time frames', needs: 60, fixed: 'it always looks at the last 20, 50 and 200 sessions', card: mtfCard },
  trendage: { what: 'how old its long trend is', needs: 220, period: 'MAX', least: '3M', card: trendageCard },
  squeeze: withBars({ what: 'whether its price has gone quiet', needs: 80, sized: true, least: '3M', bars: 'period' }, squeezeCard),
  breakout: withBars({ what: 'whether it broke out of its recent range', needs: 30, period: '6M', sized: true, least: '1M', bars: 'all' }, breakoutCard),
  zscore: { what: 'how far it is from its average', needs: 60, sized: true, least: '1M', card: zscoreCard },
  swingmap: withBars({ what: 'its big swings up and down', needs: 40, period: '2Y', sized: true, least: '1M', bars: 'period' }, swingmapCard),
};
