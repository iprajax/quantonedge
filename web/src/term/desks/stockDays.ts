import type { CardPayload } from '../../types';
import { level, num, pct, r2, r4, toneOf } from '../format';
import { held, niceDate, plural } from '../kit';
import { mean, median, quantile } from '../quantMath';
import { heikin, pivotLevels, trueRanges, type Bar } from './barMath';
import { binned, later, shareBelow } from './stockMath';
import { answer, axisOf, candleChart, daysBelow, rankWords, size, unitOf, windowOf, withBars, type BarAsk, type StockCommand } from './stockShared';

/** Cards about what happens within a day: its range, its open against the close before, and the shape of its candle. */

const upFirst = (s: string) => s[0].toUpperCase() + s.slice(1);
/** Sessions of the period, each with the one before it. */
const daysIn = (a: BarAsk) => a.bars.slice(a.cut.start + 1).map((b, i) => ({ b, before: a.bars[a.cut.start + i], at: a.cut.start + 1 + i }));
/** "61 of 143 (43%)" */
const ofAll = (n: number, all: number) => `${n} of ${all} (${level((n / all) * 100, 0)})`;

// ─── /pivots ────────────────────────────────────────────────────────────────

function pivotsCard(a: BarAsk): CardPayload {
  const last = a.bars[a.bars.length - 1];
  const price = (v: number) => `${unitOf(a)}${num(v)}`;
  const p = pivotLevels(last);
  const levels: [string, string, keyof Omit<typeof p, 'camarilla'>, string][] = [
    ['R3', 'Third level above', 'r3', 'red'], ['R2', 'Second level above', 'r2', 'red'], ['R1', 'First level above', 'r1', 'red'], ['P', 'Pivot point', 'pivot', 'violet'],
    ['S1', 'First level below', 's1', 'green'], ['S2', 'Second level below', 's2', 'green'], ['S3', 'Third level below', 's3', 'green'],
  ];
  const days = daysIn({ ...a, cut: { ...a.cut, start: Math.max(0, a.bars.length - 251) } });
  // How often a session went as far as the level worked out from the session before it.
  const reached = (k: (typeof levels)[number][2]) => days.filter(({ b, before }) => { const v = pivotLevels(before)[k]; return k === 'pivot' ? b.low <= v && b.high >= v : k[0] === 'r' ? b.high >= v : b.low <= v; }).length / days.length * 100;
  const now = last.close;
  const above = [...levels].reverse().find(([, , k]) => p[k] > now);
  const below = levels.find(([, , k]) => p[k] < now);
  const month = { ...a, cut: { ...a.cut, start: Math.max(0, a.bars.length - 22) } };
  const w = windowOf(month);
  const rate = new Map(levels.map(([, , k]) => [k, reached(k)]));
  return answer(a, {
    about: 'Pivot points for the next session',
    headline: `Pivot ${price(p.pivot)}: it closed ${Math.abs(now / p.pivot - 1) < 0.0005 ? 'right at' : now > p.pivot ? 'above' : 'below'} it, at ${price(now)}`,
    sub: `${above ? `Next level up ${price(p[above[2]])} (${above[0]})` : 'No level above'}, next down ${below ? `${price(p[below[2]])} (${below[0]})` : 'none'}. From the high, low and close of ${a.on}`,
    tone: now > p.pivot ? 'up' : 'down',
    blocks: [
      {
        type: 'viz', viz: 'overlay', height: 255,
        data: {
          t: w.t, price: w.price, name: `${a.sym} close`, unit: unitOf(a), yLabel: axisOf(a), xLabel: 'Date', lines: [],
          levels: levels.map(([short, label, k, color]) => ({ label, short, value: r2(p[k]), color, fit: !/3$/.test(k) })),
          zones: [{ lo: r2(p.camarilla.s3), hi: r2(p.camarilla.r3), color: 'blue', label: 'Camarilla S3 to R3' }],
        },
        caption: 'The last month of closes against the levels for the next session. Some traders watch them as places where a price may pause or turn.',
      },
      {
        type: 'table', title: 'Levels for the next session', headers: ['Level', 'Price', 'From close', 'Reached'],
        rows: levels.map(([short, , k]) => ({ cells: [short, price(p[k]), pct((p[k] / now - 1) * 100, 2), level(rate.get(k)!, 0)], tones: [k === 'pivot' ? 'blue' : '', '', toneOf(p[k] - now), ''], highlight: k === 'pivot' })),
      },
      {
        type: 'stats',
        items: [
          { label: `High and low of ${a.on}`, value: `${price(last.high)} / ${price(last.low)}` },
          { label: 'Camarilla R3 / R4', value: `${price(p.camarilla.r3)} / ${price(p.camarilla.r4)}` },
          { label: 'Camarilla S3 / S4', value: `${price(p.camarilla.s3)} / ${price(p.camarilla.s4)}` },
        ],
      },
      { type: 'note', text: `“Reached” is how often, over the last ${days.length} sessions, the day's trading got as far as the level worked out from the day before. A level says nothing about which way the price goes.` },
    ],
    summary: `Pivot points of ${a.name} for the session after ${a.on}: pivot ${price(p.pivot)}, R1 ${price(p.r1)}, R2 ${price(p.r2)}, S1 ${price(p.s1)}, S2 ${price(p.s2)}. It closed at ${price(now)}. Over the last ${days.length} sessions R1 was reached on ${level(rate.get('r1')!, 0)} and S1 on ${level(rate.get('s1')!, 0)} of days.`,
    next: ['levels', 'fib', 'atr', 'chart'],
    method: 'P = (high + low + close) ÷ 3, R1 = 2P − low, S1 = 2P − high, R2 and S2 = P ± (high − low), R3 = high + 2(P − low), S3 = low − 2(high − P). Camarilla: close ± 1.1 × (high − low) ÷ 4 and ÷ 2.',
  });
}

// ─── /heikin ────────────────────────────────────────────────────────────────

function heikinCard(a: BarAsk): CardPayload {
  const all = heikin(a.bars);
  const up = (b: Bar) => b.close >= b.open;
  const runs: { up: boolean; from: number; to: number }[] = [];
  for (let i = a.cut.start; i < all.length; i++) {
    const last = runs[runs.length - 1];
    if (last && last.up === up(all[i])) last.to = i;
    else runs.push({ up: up(all[i]), from: i, to: i });
  }
  const long = (r: (typeof runs)[number]) => r.to - r.from + 1;
  const now = runs[runs.length - 1];
  const done = runs.slice(1, -1).filter((r) => r.up === now.up);
  const usual = done.length ? median(done.map(long)) : null;
  const last = all[all.length - 1];
  // A candle with nothing beyond its body on the side it came from is read as a strong one.
  const bare = now.up ? last.low >= last.open - 1e-9 : last.high <= last.open + 1e-9;
  const shown = runs.slice(-12);
  const colour = now.up ? 'Rising' : 'Falling';
  return answer(a, {
    about: 'Heikin-Ashi candles',
    headline: `${colour} for ${plural(long(now), 'session')} in a row`,
    sub: `Since ${niceDate(all[now.from].date)}${usual == null ? '' : `; its ${colour.toLowerCase()} runs usually last ${plural(Math.round(usual), 'session')}`}. The real close was ${a.price(a.snap.last)} on ${a.on}`,
    tone: now.up ? 'up' : 'down',
    blocks: [
      candleChart(a, all.slice(-60), 245, `The last ${Math.min(60, all.length)} sessions. Heikin-Ashi candles average the day with the one before, so small wobbles fade: a run of light candles is a rise, of grey ones a fall. The prices on them are averages, not prices that traded.`),
      {
        type: 'viz', viz: 'netbars', height: 190,
        data: { unit: '', signed: true, yLabel: 'Sessions in a row', xLabel: 'Run, by the day it began', items: shown.map((r) => ({ label: niceDate(all[r.from].date, false), value: r.up ? long(r) : -long(r), note: `${niceDate(all[r.from].date)} to ${niceDate(all[r.to].date)}` })) },
        caption: `Its last ${shown.length} runs: up for rising candles, down for falling ones. The last bar is still going on.`,
      },
      {
        type: 'verdict', title: bare ? `The last candle is a strong ${now.up ? 'rise' : 'fall'}` : 'The last candle is undecided', badge: a.on, tone: bare ? (now.up ? 'up' : 'down') : 'blue',
        summary: bare ? `It has no tail ${now.up ? 'below' : 'above'} its body: the price never went far against the ${now.up ? 'rise' : 'fall'}.` : `It has a tail ${now.up ? 'below' : 'above'} its body, which means the price also moved against the ${now.up ? 'rise' : 'fall'} during the day.`,
      },
    ],
    summary: `${a.name}'s Heikin-Ashi candles have been ${colour.toLowerCase()} for ${plural(long(now), 'session')}, since ${niceDate(all[now.from].date)}${usual == null ? '' : `. Such runs ${a.span} usually lasted ${plural(Math.round(usual), 'session')}`}. It closed at ${a.price(a.snap.last)} on ${a.on}.`,
    next: ['chart', 'supertrend', 'streaks', 'mtf'],
    method: 'Close = (open + high + low + close) ÷ 4. Open = middle of the candle before. High and low take in both.',
  });
}

// ─── /candlestats ───────────────────────────────────────────────────────────

const KINDS = {
  inside: ['Inside day', 'stayed within the range of the day before', 'blue'],
  outside: ['Outside day', 'went above and below the range of the day before', 'violet'],
  higher: ['Higher day', 'had a higher high, and did not go below the low of the day before', 'green'],
  lower: ['Lower day', 'had a lower low, and did not go above the high of the day before', 'red'],
} as const;
const kindOf = (b: Bar, before: Bar): keyof typeof KINDS => (b.high > before.high ? (b.low < before.low ? 'outside' : 'higher') : b.low < before.low ? 'lower' : 'inside');

function candlestatsCard(a: BarAsk): CardPayload {
  const days = daysIn(a);
  const { close } = a.s;
  const last = days[days.length - 1];
  const now = kindOf(last.b, last.before);
  const body = (b: Bar) => Math.abs(b.close - b.open) / (b.high - b.low);
  const after = (list: typeof days) => later(close, list.map((d) => d.at), 1);
  const groups = (Object.keys(KINDS) as (keyof typeof KINDS)[]).map((k) => ({ k, name: KINDS[k][0] as string, list: days.filter((d) => kindOf(d.b, d.before) === k) })).filter((g) => g.list.length);
  const extra = [
    { name: 'Gap up kept', list: days.filter((d) => d.b.low > d.before.high) },
    { name: 'Gap down kept', list: days.filter((d) => d.b.high < d.before.low) },
    { name: 'Doji', list: days.filter((d) => d.b.high > d.b.low && body(d.b) <= 0.1) },
  ].filter((g) => g.list.length);
  const any = after(days);
  const row = (name: string, list: typeof days, highlight = false) => {
    const then = after(list);
    return { cells: [name, ofAll(list.length, days.length).replace(` of ${days.length}`, ''), then.length ? pct(mean(then), 2) : '—', then.length ? level((then.filter((v) => v > 0).length / then.length) * 100, 0) : '—'], tones: ['', '', then.length ? toneOf(mean(then)) : '', ''], highlight };
  };
  return answer(a, {
    about: 'Kinds of days',
    headline: `${a.on} was ${/^[io]/i.test(KINDS[now][0]) ? 'an' : 'a'} ${KINDS[now][0].toLowerCase()}`,
    sub: `It ${KINDS[now][1]}. ${ofAll(groups.find((g) => g.k === now)!.list.length, days.length)} sessions ${a.span} did the same`,
    blocks: [
      {
        type: 'viz', viz: 'donut', height: 160,
        data: { centre: String(days.length), centreLabel: 'sessions', nameLabel: 'Kind of day', valueLabel: 'Days', unit: '', items: groups.map((g) => ({ label: g.name, value: g.list.length, color: KINDS[g.k][2] })) },
        caption: 'Every session by its high and low against those of the day before.',
      },
      {
        type: 'table', title: 'What the next day did', headers: ['Kind', 'Days', 'Next day', 'Rose'],
        rows: [...groups.map((g) => row(g.name, g.list, g.k === now)), ...extra.map((g) => row(g.name, g.list)), { ...row('Any day', days), tones: ['blue', '', toneOf(mean(any)), ''] }],
      },
      {
        type: 'viz', viz: 'divbars', height: 60 + (groups.length + extra.length) * 24,
        data: { unit: '%', digits: 2, xLabel: 'Average change on the next day', yLabel: 'Kind of day', legend: ['Higher on average', 'Lower on average'], items: [...groups, ...extra].flatMap((g) => { const then = after(g.list); return then.length ? [{ label: g.name, value: r4(mean(then)), note: plural(then.length, 'day') }] : []; }) },
        caption: `From close to close, against ${pct(mean(any), 2)} after any day. With few days behind it, an average is mostly chance.`,
      },
      { type: 'note', text: 'A doji closed almost where it opened: the gap between the two is at most a tenth of the day’s range. A gap is kept when the day never came back into the range of the day before. These can also be counted as one of the four kinds.' },
    ],
    summary: `${a.name}'s session of ${a.on} was ${/^[io]/i.test(KINDS[now][0]) ? 'an' : 'a'} ${KINDS[now][0].toLowerCase()}: it ${KINDS[now][1]}. ${upFirst(a.span)} it had ${groups.map((g) => `${g.list.length} ${g.name.toLowerCase()}s`).join(', ')}.`,
    next: ['heikin', 'rangeexp', 'gapstats', 'streaks'],
  });
}

// ─── /gapcheck and /gapstats ────────────────────────────────────────────────

function gapcheckCard(a: BarAsk): CardPayload {
  const days = daysIn(a).map(({ b, before }) => ({ night: b.open / before.close, day: b.close / b.open }));
  const grown = (k: 'night' | 'day') => days.reduce((all, d) => [...all, all[all.length - 1] * d[k]], [100]);
  const [night, day] = [grown('night'), grown('day')];
  const total = a.s.close.slice(a.cut.start).map((c) => (c / a.s.close[a.cut.start]) * 100);
  const end = (v: number[]) => v[v.length - 1] - 100;
  const w = windowOf(a);
  const pick = (v: number[]) => w.at.map((i) => r2(v[i - a.cut.start]));
  const [n, d] = [end(night), end(day)];
  const more = n > d ? 'overnight' : 'during the day';
  const avg = (k: 'night' | 'day') => mean(days.map((x) => (x[k] - 1) * 100));
  return answer(a, {
    about: 'Overnight and daytime moves',
    headline: `${pct(n)} overnight, ${pct(d)} during the day`,
    sub: `The two together make its ${pct(end(total))} ${a.span}, to ${a.on}. It did better ${more}`,
    tone: toneOf(end(total)),
    blocks: [
      {
        type: 'viz', viz: 'multiline', height: 245,
        data: { t: w.t, base: 100, yLabel: 'Growth of 100', xLabel: 'Date', series: [{ name: 'Overnight', color: 'violet', v: pick(night) }, { name: 'During the day', color: 'saffron', v: pick(day) }, { name: 'Both', color: 'blue', v: pick(total) }] },
        caption: 'Overnight is from each close to the next opening price, during the day from the open to the close. Each line grows as if only that part of every day were held.',
      },
      {
        type: 'table', title: `Over ${plural(days.length, 'session')}`, headers: ['Part', 'In all', 'Average', 'Rose'],
        rows: (['night', 'day'] as const).map((k) => ({ cells: [k === 'night' ? 'Overnight' : 'During the day', pct(k === 'night' ? n : d), pct(avg(k), 2), level((days.filter((x) => x[k] > 1).length / days.length) * 100, 0)], tones: ['', toneOf(k === 'night' ? n : d), toneOf(avg(k)), ''] })),
      },
      { type: 'note', text: `${a.isIndex ? '' : 'On the day a dividend goes off the price, the fall counts as an overnight one. '}Holding only one part would mean buying and selling every day, and charges would eat most of it.` },
    ],
    summary: `${a.name} made ${pct(n)} overnight and ${pct(d)} during trading hours ${a.span}, ${pct(end(total))} together, to ${a.on}.`,
    next: ['gapstats', 'dowstats', 'returns', 'candlestats'],
    method: 'Overnight = open ÷ close before. During the day = close ÷ open. Each is multiplied up from 100.',
  });
}

const GAP_SIZES: [number, number, string][] = [[0.25, 0.5, '0.25 to 0.5%'], [0.5, 1, '0.5 to 1%'], [1, 2, '1 to 2%'], [2, Infinity, 'over 2%']];

function gapstatsCard(a: BarAsk): CardPayload {
  const days = daysIn(a).map(({ b, before }) => {
    const gap = (b.open / before.close - 1) * 100;
    return { gap, filled: gap > 0 ? b.low <= before.close : b.high >= before.close, after: (b.close / b.open - 1) * 100 };
  });
  const last = days[days.length - 1];
  const small = Math.abs(last.gap) < GAP_SIZES[0][0];
  const all = days.map((d) => d.gap);
  const edge = Math.max(0.5, Math.ceil(quantile(all.map(Math.abs), 0.97) * 2) / 2);
  const groups = [1, -1].flatMap((way) => GAP_SIZES.map(([lo, hi, label]) => ({ way, label, list: days.filter((d) => d.gap * way >= lo && d.gap * way < hi) }))).filter((g) => g.list.length);
  const filled = (list: typeof days) => (list.filter((d) => d.filled).length / list.length) * 100;
  const side = (way: number) => days.filter((d) => d.gap * way >= GAP_SIZES[0][0]);
  const word = (way: number) => { const list = side(way); return list.length ? `${level(filled(list), 0)} of ${list.length} gaps ${way > 0 ? 'up' : 'down'}` : `none of its gaps ${way > 0 ? 'up' : 'down'}`; };
  const today = small ? `opened ${pct(last.gap, 2)} from the close before on ${a.on}, hardly a gap` : `opened ${size(last.gap, 2)} ${last.gap > 0 ? 'above' : 'below'} the close before on ${a.on}, and ${last.filled ? 'came back to it' : 'did not come back to it'} that day`;
  return answer(a, {
    about: 'Opening gaps',
    headline: small ? `No real gap on ${a.on}: it opened ${pct(last.gap, 2)}` : `Gap ${last.gap > 0 ? 'up' : 'down'} of ${size(last.gap, 2)} on ${a.on}, ${last.filled ? 'filled the same day' : 'not filled'}`,
    sub: `${upFirst(a.span)} ${word(1)} and ${word(-1)} were filled the same day: the price came back to the close before`,
    tone: small ? '' : toneOf(last.gap),
    blocks: [
      groups.length > 0 && {
        type: 'table', title: 'Gaps of 0.25% or more, by size', headers: ['Gap', 'Days', 'Filled', 'After open'],
        rows: groups.map((g) => ({ cells: [`${g.way > 0 ? 'Up' : 'Down'} ${g.label}`, String(g.list.length), level(filled(g.list), 0), pct(mean(g.list.map((d) => d.after)), 2)], tones: [g.way > 0 ? 'up' : 'down', '', '', toneOf(mean(g.list.map((d) => d.after)))] })),
      },
      groups.length > 1 && {
        type: 'viz', viz: 'divbars', height: 60 + groups.length * 24,
        data: { unit: '', digits: 0, xLabel: 'Filled the same day (% of such gaps)', yLabel: 'Gap', legend: ['Gap up', 'Gap down'], items: groups.map((g) => ({ label: `${g.way > 0 ? 'Up' : 'Down'} ${g.label}`, value: Math.round(filled(g.list)), tone: g.way > 0 ? 'up' : 'down', note: plural(g.list.length, 'day') })) },
        caption: 'Small gaps are usually filled within the day. Large ones, which come with news, less often.',
      },
      {
        type: 'viz', viz: 'histogram', height: 195,
        data: { xLabel: 'Opening price against the close before', yLabel: 'Sessions', xUnit: '%', countLabel: 'sessions', bins: binned(all, -edge, edge, 16).map((b) => ({ ...b, tail: false })), markers: [{ x: r2(Math.max(-edge, Math.min(edge, last.gap))), label: `Last ${pct(last.gap, 2)}`, color: 'saffron' }] },
        caption: `How far from the close before it opened on each of ${days.length} sessions. Bigger gaps are counted in the end bars.`,
      },
      { type: 'note', text: '“After open” is the average move from the opening price to the close. A row with only a few days behind it says little.' },
    ],
    summary: `${a.name} ${today}. ${upFirst(a.span)}, ${word(1)} and ${word(-1)} were filled the same day.`,
    next: ['gapcheck', 'candlestats', 'atr', 'tailrisk'],
    method: 'Gap = open ÷ close before − 1. A gap up is filled when the low is at or under the close before, a gap down when the high is at or over it.',
  });
}

// ─── /rangestats and /rangeexp ──────────────────────────────────────────────

/** Each day's true range in % of the close before, null on the first. */
const rangePct = (a: BarAsk) => trueRanges(a.bars).map((v, i) => (i ? (v / a.bars[i - 1].close) * 100 : null));

function rangestatsCard(a: BarAsk): CardPayload {
  const on = (i: number) => a.s.dates[a.cut.start + 1 + i];
  const r = rangePct(a).slice(a.cut.start + 1) as number[];
  const now = r[r.length - 1];
  const usual = median(r);
  const years = [...new Set(r.map((_, i) => on(i).slice(0, 4)))].map((y) => ({ y, v: r.filter((_, i) => on(i).startsWith(y)) })).filter((x) => x.v.length >= 40);
  const week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d, k) => ({ d, v: r.filter((_, i) => new Date(on(i)).getUTCDay() === k + 1) })).filter((x) => x.v.length);
  const ladder: [string, number][] = [['Half of all days', 0.5], ['3 days in 4', 0.75], ['9 days in 10', 0.9], ['19 days in 20', 0.95]];
  const widest = r.indexOf(Math.max(...r));
  const unit = a.isIndex ? 'In points' : 'In rupees';
  return answer(a, {
    about: 'How far it moves in a day',
    headline: `${level(usual, 2)} from low to high on a usual day`,
    sub: `On ${a.on} it was ${level(now, 2)}, more than on ${daysBelow(shareBelow(r, now))} ${a.span}. Any jump from the close before is counted in`,
    blocks: [
      years.length > 1 && {
        type: 'viz', viz: 'violin', height: 250,
        data: { unit: '%', digits: 2, xLabel: 'Year', yLabel: 'Range of the day (%)', cap: r2(quantile(r, 0.985)), ref: { value: r4(mean(r.slice(-20))), label: 'Last 20 sessions' }, groups: years.map((x) => ({ label: x.y, values: x.v.map(r2) })) },
        caption: 'One shape a year: the wider it is at a level, the more days had that range. The dot and the figure below are the median.',
      },
      {
        type: 'table', title: `How wide a day gets, at ${a.price(a.snap.last)}`, headers: ['How often', 'Range up to', unit],
        rows: [
          ...ladder.map(([label, q]) => ({ cells: [label, level(quantile(r, q), 2), a.price((a.snap.last * quantile(r, q)) / 100)], highlight: q === 0.5 })),
          { cells: [`Widest, ${niceDate(on(widest))}`, level(r[widest], 2), a.price((a.snap.last * r[widest]) / 100)] },
        ],
      },
      {
        type: 'viz', viz: 'netbars', height: 170,
        data: { unit: '%', color: 'blue', yLabel: 'Usual range (%)', xLabel: 'Weekday', items: week.map((x) => ({ label: x.d, value: r4(median(x.v)), note: `${x.v.length} sessions` })) },
        caption: 'The median range on each weekday.',
      },
    ],
    summary: `${a.name} moves ${level(usual, 2)} from low to high on a usual day ${a.span}, and under ${level(quantile(r, 0.9), 2)} on 9 days in 10. On ${a.on} the range was ${level(now, 2)}.`,
    next: ['atr', 'rangeexp', 'volatility', 'dowstats'],
    method: 'True range: from the low or the close before, whichever is lower, to the high or that close, whichever is higher, in % of the close before.',
  });
}

function rangeexpCard(a: BarAsk): CardPayload {
  const r = rangePct(a);
  const ratio = r.map((_, i) => (i < 100 ? null : mean(r.slice(i - 9, i + 1) as number[]) / mean(r.slice(i - 99, i + 1) as number[])));
  const last = r.length - 1;
  const now = ratio[last]!;
  const seen = held(ratio.slice(a.cut.start));
  const w = windowOf(a, 250);
  const year = held(r).slice(-250);
  const top = Math.ceil(quantile(year, 0.98));
  const today = year[year.length - 1];
  const phase = now >= 1.25 ? 'growing' : now <= 0.75 ? 'shrinking' : 'usual';
  // Narrowest day of seven, by high minus low.
  const wide = a.bars.map((b) => b.high - b.low);
  const nr7 = last >= 6 && wide[last] < Math.min(...wide.slice(last - 6, last));
  const quiet = ratio.flatMap((v, i) => (v != null && i > 100 && v <= 0.75 && ratio[i - 1]! > 0.75 ? [i] : []));
  const moved = (at: number[]) => mean(later(a.s.close, at, 10).map(Math.abs));
  const known = later(a.s.close, quiet, 10).length;
  const word = phase === 'growing' ? 'its daily ranges are growing' : phase === 'shrinking' ? 'its daily ranges are shrinking' : 'its daily ranges are about their usual size';
  return answer(a, {
    about: 'Are its daily ranges growing',
    headline: `${num(now)}× the usual: ${word}`,
    sub: `${level(mean(year.slice(-10)), 2)} a day from low to high over 10 sessions, against ${level(mean(year.slice(-100)), 2)} over 100, to ${a.on}`,
    tone: phase === 'growing' ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(ratio), name: 'Last 10 ÷ last 100 days', digits: 2, suffix: '×', color: 'saffron', min: r2(Math.min(0.4, ...seen)), max: r2(Math.max(1.8, ...seen)), zones: [{ from: 1.25, to: 9, color: 'red', label: 'Growing' }, { from: 0, to: 0.75, color: 'blue', label: 'Shrinking' }], thresholds: [{ value: 1, label: 'Usual' }], yLabel: 'Times the usual range', xLabel: 'Date' },
        caption: `It was above 1.25× on ${level((seen.filter((v) => v >= 1.25).length / seen.length) * 100, 0)} of days ${a.span} and below 0.75× on ${level((seen.filter((v) => v <= 0.75).length / seen.length) * 100, 0)}.`,
      },
      {
        type: 'viz', viz: 'histogram', height: 190,
        data: { xLabel: 'Range of the day (%)', yLabel: 'Sessions', xUnit: '%', countLabel: 'sessions', bins: binned(year, 0, top, 14).map((b) => ({ ...b, tail: false })), markers: [{ x: r2(Math.min(top, today)), label: `Last ${level(today)}`, color: 'saffron' }, { x: r2(median(year)), label: 'Median', color: 'blue' }] },
        caption: `The high-to-low range of each of its last ${year.length} sessions, in % of the close before.`,
      },
      {
        type: 'verdict', title: nr7 ? `${a.on} was its narrowest day of seven` : `The last day's range was ${level(today, 2)}, ${rankWords(shareBelow(year, today))}`, badge: phase === 'usual' ? 'Usual size' : phase === 'growing' ? 'Growing' : 'Shrinking', tone: phase === 'growing' ? 'warn' : 'blue',
        summary: known >= 3 ? `After its ranges shrank below 0.75× (${known} times since ${niceDate(a.s.dates[100])}), the price moved ${level(moved(quiet))} in 10 sessions on average, up or down, against ${level(moved(a.s.close.map((_, i) => i)))} from any day.` : 'Its ranges have shrunk below 0.75× too few times here to say what usually follows.',
      },
    ],
    summary: `${a.name}'s daily range over the last 10 sessions is ${num(now)}× its usual size on ${a.on}: ${word}. ${level(mean(year.slice(-10)), 2)} a day against ${level(mean(year.slice(-100)), 2)}.`,
    next: ['squeeze', 'volatility', 'rangestats', 'volregime'],
    method: 'Average true range in % over 10 sessions ÷ the same over 100.',
  });
}

export const DAY_COMMANDS: Record<string, StockCommand> = {
  pivots: withBars({ what: 'the pivot points for its next session', needs: 30, fixed: 'the levels come from the last session alone', bars: 'period' }, pivotsCard),
  heikin: withBars({ what: 'its trend in smoothed candles', needs: 30, least: '3M', bars: 'period' }, heikinCard),
  candlestats: withBars({ what: 'what kinds of days it has', needs: 30, least: '1M', bars: 'period' }, candlestatsCard),
  gapcheck: withBars({ what: 'its overnight and daytime moves', needs: 30, least: '1W', bars: 'period' }, gapcheckCard),
  gapstats: withBars({ what: 'its jumps at the open', needs: 30, least: '1M', bars: 'period' }, gapstatsCard),
  rangestats: withBars({ what: 'how far it moves in a day', needs: 60, period: 'MAX', least: '1M', bars: 'period' }, rangestatsCard),
  rangeexp: withBars({ what: 'whether its daily ranges are growing', needs: 150, least: '1M', bars: 'period' }, rangeexpCard),
};
