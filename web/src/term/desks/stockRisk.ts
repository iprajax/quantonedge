import type { CardBlock, CardPayload } from '../../types';
import { inr, level, num, pct, r2, toneOf } from '../format';
import { CASH_RATE, coreSnaps, cutPeriod, niceDate, subjectOf } from '../kit';
import { cagr, dailyReturns, drawdownSeries, mean, stdev } from '../quantMath';
import { bellTail, binned, falls, median, moment, quantile, rollingVol, sampleStdev, shareBelow, weightedVol, yearMoves } from './stockMath';
import {
  answer, axisOf, onSameDays, plural, priceLine, rankWords, size, takeNumber, unitOf, windowOf, type Ask, type StockCommand,
} from './stockShared';

const DAY = Math.sqrt(252);
const WINDOWS = [10, 20, 30, 60, 120, 250];
const held = (v: (number | null)[]) => v.filter((x): x is number => x != null);
const daysOf = (a: Ask) => dailyReturns(a.s.close.slice(a.cut.start)).map((v) => v * 100);
const shortDay = (iso: string) => niceDate(iso).replace(/ 20(\d\d)$/, " '$1");

/** Where the 30-day volatility stands in the stock's own past year. */
function volNow(a: Ask, n = 30) {
  const all = rollingVol(a.s.close, n);
  const year = held(all.slice(-252));
  const now = year[year.length - 1];
  return { all, year, now, rank: shareBelow(year, now), lo: Math.min(...year), hi: Math.max(...year), usual: median(year) };
}

const volWord = (rank: number) => (rank >= 80 ? 'wilder than usual' : rank <= 20 ? 'calmer than usual' : 'about usual');
const volTone = (rank: number): 'warn' | 'up' | '' => (rank >= 80 ? 'warn' : rank <= 20 ? 'up' : '');

// ─── /volatility and /volcone ───────────────────────────────────────────────

function volatilityCard(a: Ask): CardPayload {
  const n = Math.max(5, Math.min(a.size ?? 30, 250));
  const all = rollingVol(a.s.close, n);
  const seen = held(all.slice(a.cut.start));
  const now = seen[seen.length - 1];
  const [lo, hi, usual, rank] = [Math.min(...seen), Math.max(...seen), median(seen), shareBelow(seen, now)];
  const w = windowOf(a, 250);
  const others = held(coreSnaps(a.ctx).map((s) => s.volAnn));
  return answer(a, {
    about: 'Volatility',
    headline: `${level(now)} a year over the last ${n} sessions: ${volWord(rank)} for it`,
    sub: `Higher than on ${rank.toFixed(0)}% of days ${a.span}, when it ran from ${level(lo)} to ${level(hi)}. To ${a.on}`,
    tone: volTone(rank),
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 220,
        data: {
          t: w.t, line: w.pick(all), name: `${n}-day volatility`, color: 'saffron', suffix: '%', digits: 1, yLabel: 'Volatility (% a year)', xLabel: 'Date',
          thresholds: [{ value: r2(hi), label: `High ${level(hi)}` }, { value: r2(usual), label: `Usual ${level(usual)}` }, { value: r2(lo), label: `Low ${level(lo)}` }],
        },
        caption: `How widely the daily returns of the ${n} sessions before each day were spread, as a yearly figure. It measures the size of moves, not their direction.`,
      },
      {
        type: 'kpis',
        items: [
          { label: 'Now, on a usual day', value: `±${(now / DAY).toFixed(2)}%`, sub: `about ${a.price((a.snap.last * now) / DAY / 100)} on ${a.price(a.snap.last)}` },
          { label: 'Over the whole year', value: level(a.snap.volAnn), sub: a.snap.volAnn == null ? 'needs 60 sessions' : 'from every daily return of the past year' },
          ...(a.isIndex ? [] : [{ label: 'Middle leading stock', value: level(median(others)), sub: a.snap.volAnn != null ? `${a.sym} swings more than ${shareBelow(others, a.snap.volAnn).toFixed(0)}% of ${others.length}` : 'over the past year' }]),
          { label: `Usual ${a.span}`, value: level(usual), sub: 'half the days were higher, half lower' },
        ],
      },
    ],
    summary: `${a.name}'s ${n}-day volatility is ${level(now)} a year on ${a.on}, higher than on ${rank.toFixed(0)}% of days ${a.span} (range ${level(lo)} to ${level(hi)}, usual ${level(usual)}). That is about ±${(now / DAY).toFixed(2)}% on a usual day.`,
    next: ['volcone', 'volregime', 'var', 'tailrisk'],
    method: `Standard deviation of the last ${n} daily returns × √252. Worked out from closing prices, not from option prices.`,
  });
}

function volconeCard(a: Ask): CardPayload {
  const rows = WINDOWS.flatMap((n) => {
    const seen = held(rollingVol(a.s.close, n).slice(a.cut.start));
    if (seen.length < 60) return [];
    const now = seen[seen.length - 1];
    return [{ n, now, rank: shareBelow(seen, now), lo: Math.min(...seen), q1: quantile(seen, 0.25), mid: median(seen), q3: quantile(seen, 0.75), hi: Math.max(...seen) }];
  });
  const main = rows.find((r) => r.n === 20) ?? rows[0];
  const long = rows[rows.length - 1];
  const year = volNow(a);
  return answer(a, {
    about: 'Volatility now against its own past',
    headline: `${level(main.now)} a year over ${main.n} sessions: ${volWord(main.rank)}`,
    sub: `Higher than on ${main.rank.toFixed(0)}% of days ${a.span} (usual ${level(main.mid)}). Over ${long.n} sessions it is ${level(long.now)}, higher than on ${long.rank.toFixed(0)}%`,
    tone: volTone(main.rank),
    blocks: [
      {
        type: 'viz', viz: 'cone', height: 245,
        data: { unit: '%', digits: 1, xLabel: 'Sessions looked back', yLabel: 'Volatility (% a year)', nowLabel: 'Now', points: rows.map((r) => ({ label: `${r.n}d`, min: r2(r.lo), p25: r2(r.q1), p50: r2(r.mid), p75: r2(r.q3), max: r2(r.hi), now: r2(r.now), rank: Number(r.rank.toFixed(1)) })) },
        caption: `For each look-back: the outer band runs from the calmest to the wildest it has been ${a.span}, the inner band is the middle half of days, and the dots are ${a.on}.`,
      },
      {
        type: 'table', title: 'Now against its own past', headers: ['Last', 'Now', 'Usual', 'Lowest to highest', 'Higher than'],
        rows: rows.map((r) => ({ cells: [`${r.n} sessions`, level(r.now), level(r.mid), `${level(r.lo)} to ${level(r.hi)}`, `${r.rank.toFixed(0)}% of days`], tones: ['', volTone(r.rank), '', '', ''], highlight: r === main })),
      },
      { type: 'note', text: `In the past year alone its 30-day volatility ran from ${level(year.lo)} to ${level(year.hi)} and is ${level(year.now)} now, ${rankWords(year.rank)}.` },
    ],
    summary: `${a.name}'s ${main.n}-day volatility is ${level(main.now)} a year on ${a.on}, higher than on ${main.rank.toFixed(0)}% of days ${a.span} (usual ${level(main.mid)}, range ${level(main.lo)} to ${level(main.hi)}).`,
    next: ['volatility', 'volregime', 'volclusters', 'tailrisk'],
    method: 'Standard deviation of daily returns in each look-back × √252, for every day of the history.',
  });
}

// ─── /volregime ─────────────────────────────────────────────────────────────

const SPELLS = ['Calm', 'Normal', 'Stormy'];

function volregimeCard(a: Ask): CardPayload {
  const { dates, close } = a.s;
  const vol = weightedVol(close, 0.94).map((v) => (v == null ? null : v * DAY));
  const known = held(vol);
  const [calm, storm] = [quantile(known, 0.25), quantile(known, 0.75)];
  const kind = vol.map((v) => (v == null ? -1 : v < calm ? 0 : v > storm ? 2 : 1));
  const spells: { k: number; from: number; to: number }[] = [];
  kind.forEach((k, i) => {
    const last = spells[spells.length - 1];
    if (k < 0) return;
    if (last?.k === k) last.to = i;
    else spells.push({ k, from: i, to: i });
  });
  const now = spells[spells.length - 1];
  const storms = spells.filter((s) => s.k === 2 && s.to - s.from >= 2);
  const move = (s: (typeof spells)[number]) => (close[s.to] / close[Math.max(0, s.from - 1)] - 1) * 100;
  const nextDay = (k: number) => mean(kind.flatMap((x, i) => (x === k && i + 1 < close.length ? [Math.abs(close[i + 1] / close[i] - 1) * 100] : [])));
  const days = (k: number) => kind.filter((x) => x === k).length;
  const w = windowOf({ ...a, cut: { ...a.cut, start: Math.max(a.cut.start, kind.findIndex((k) => k >= 0)) } });
  const first = w.t[0];
  const value = vol[vol.length - 1]!;
  const rose = storms.filter((s) => s !== now && move(s) > 0).length;
  const past = storms.filter((s) => s !== now).length;
  return answer(a, {
    about: 'Calm, normal and stormy spells',
    headline: `${SPELLS[now.k]}, for ${plural(now.to - now.from + 1, 'session')} now`,
    sub: `Volatility ${level(value)} a year on ${a.on}. Under ${level(calm)} counts as calm for it, over ${level(storm)} as stormy`,
    tone: now.k === 2 ? 'warn' : now.k === 0 ? 'up' : '',
    blocks: [
      {
        type: 'viz', viz: 'regimeband', height: 290,
        data: {
          t: w.t, v: w.price, name: a.sym, unit: unitOf(a), yLabel: axisOf(a), xLabel: 'Date',
          regimes: [{ label: 'Calm', color: 'blue' }, { label: 'Normal', color: '' }, { label: 'Stormy', color: 'saffron' }],
          bands: spells.filter((s) => dates[s.to] >= first).map((s) => ({ from: dates[s.from] < first ? first : dates[s.from], to: dates[s.to], k: s.k })),
          driver: { name: 'Volatility (% a year)', v: w.pick(vol), unit: '%', lo: r2(calm), hi: r2(storm) },
        },
        caption: 'Above: the close, shaded blue in calm spells and orange in stormy ones. Below: the volatility that decides it. A quarter of its days count as calm and a quarter as stormy.',
      },
      storms.length > 1 && {
        type: 'viz', viz: 'divbars', height: 60 + Math.min(7, storms.length) * 24,
        data: {
          unit: '%', digits: 1, xLabel: 'Price change over the spell', yLabel: 'Stormy spell', legend: ['Higher', 'Lower'],
          items: storms.slice(-7).reverse().map((s) => ({ label: `${s === now ? 'Now' : shortDay(dates[s.from]).replace(/^\d+ /, '')}, ${s.to - s.from + 1}d`, value: r2(move(s)), note: `${shortDay(dates[s.from])} to ${shortDay(dates[s.to])}` })),
        },
        caption: `Its last stormy spells of three sessions or more, when each began and how many sessions it ran. The price ended ${rose} of ${past} finished ones higher: a storm says how big the moves are, not which way.`,
      },
      {
        type: 'table', title: 'What each spell has been like', headers: ['Spell', 'Days', 'Usual move next day'],
        rows: [0, 1, 2].map((k) => ({ cells: [k === 0 ? `Calm, under ${level(calm)}` : k === 2 ? `Stormy, over ${level(storm)}` : 'Normal', String(days(k)), `±${nextDay(k).toFixed(2)}%`], tones: [k === 2 ? 'warn' : k === 0 ? 'blue' : '', '', ''], highlight: k === now.k })),
      },
    ],
    summary: `${a.name} is in a ${SPELLS[now.k].toLowerCase()} spell, ${plural(now.to - now.from + 1, 'session')} old on ${a.on}, with volatility at ${level(value)} a year (calm under ${level(calm)}, stormy over ${level(storm)}). After stormy days the next session moved ±${nextDay(2).toFixed(2)}% on average, against ±${nextDay(0).toFixed(2)}% after calm ones.`,
    next: ['volcone', 'volclusters', 'volatility', 'var'],
    method: 'Volatility that counts recent days most: each new day weighs 6% (RiskMetrics, λ = 0.94), × √252. Calm and stormy are the lowest and highest quarter of its own history.',
  });
}

// ─── /volclusters and /tailrisk ─────────────────────────────────────────────

function volclustersCard(a: Ask): CardPayload {
  const { dates } = a.s;
  const r = daysOf(a);
  const on = (i: number) => dates[a.cut.start + 1 + i];
  const sd = stdev(r);
  const big = r.flatMap((v, i) => (Math.abs(v - mean(r)) > 2 * sd ? [i] : []));
  const near = big.filter((i) => big.some((j) => j !== i && Math.abs(j - i) <= 5)).length;
  const share = big.length ? (near / big.length) * 100 : 0;
  const random = (1 - (1 - big.length / r.length) ** 10) * 100;
  const usual = mean(r.map(Math.abs));
  const after = Array.from({ length: 10 }, (_, k) => r2(mean(big.flatMap((i) => (i + k + 1 < r.length ? [Math.abs(r[i + k + 1])] : [])))));
  const bunches = big.reduce<number[][]>((out, i) => {
    const last = out[out.length - 1];
    if (last && i - last[last.length - 1] <= 5) last.push(i);
    else out.push([i]);
    return out;
  }, []).filter((b) => b.length > 1);
  const from = Math.max(0, r.length - 250);
  const sizes = r.map((_, i) => (i < 19 ? null : r2(mean(r.slice(i - 19, i + 1).map(Math.abs)))));
  const yes = share > random * 1.3;
  const last = big[big.length - 1];
  const net = (b: number[]) => (b.length ? (r.slice(b[0], b[b.length - 1] + 1).reduce((p, v) => p * (1 + v / 100), 1) - 1) * 100 : 0);
  return answer(a, {
    about: 'Do big days come in bunches',
    headline: `${yes ? 'Yes' : 'Hardly'}: ${share.toFixed(0)}% of its big days came within a week of another`,
    sub: `Scattered by chance it would be ${random.toFixed(0)}%. A big day is a move beyond about ±${level(2 * sd)}: ${big.length} of ${plural(r.length, 'session')} ${a.span}`,
    tone: yes ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 225,
        data: { t: r.slice(from).map((_, i) => on(from + i)), line: sizes.slice(from), name: 'Average size, 20 days', color: 'saffron', digits: 1, suffix: '%', hist: r.slice(from).map(r2), histName: 'Move in the day', thresholds: [{ value: r2(mean(r) + 2 * sd), label: 'Big day' }, { value: r2(mean(r) - 2 * sd), label: 'Big day' }], yLabel: 'Move in the day (%)', xLabel: 'Date' },
        caption: `Each bar is one day's move over the last ${r.length - from} sessions, the line their average size. Dashed: where a big day begins.`,
      },
      big.length > 7 && {
        type: 'viz', viz: 'curve', height: 190,
        data: { xLabel: 'Sessions after a big day', yLabel: 'Average size of move (%)', yFmt: 'pct', series: [{ name: 'After a big day', color: 'saffron', points: after.map((v, i) => [i + 1, v]) }, { name: 'Any day', color: 'blue', points: after.map((_, i) => [i + 1, r2(usual)]) }] },
        caption: `The day after a big day moved ±${level(after[0], 2)} on average, against ±${level(usual, 2)} for any day.`,
      },
      bunches.length > 0 && {
        type: 'table', title: `Latest of ${plural(bunches.length, 'bunch', 'bunches')}, newest first`, headers: ['When', 'Big days', 'Price over it'],
        rows: bunches.slice(-6).reverse().map((b) => ({ cells: [`${shortDay(on(b[0]))} – ${shortDay(on(b[b.length - 1]))}`, `${b.length} in ${b[b.length - 1] - b[0] + 1} sessions`, pct(net(b))], tones: ['', '', toneOf(net(b))] })),
      },
    ],
    summary: `${a.name} had ${big.length} big days (beyond about ±${level(2 * sd)}) ${a.span}; ${share.toFixed(0)}% of them came within 5 sessions of another, against ${random.toFixed(0)}% by chance. The day after one moved ±${level(after[0], 2)} on average, against ±${level(usual, 2)} for any day.${last == null ? '' : ` The last was ${niceDate(on(last))} (${pct(r[last])}).`}`,
    next: ['volregime', 'tailrisk', 'volatility', 'skew'],
    method: 'A big day is more than 2 standard deviations from the average day. A week is 5 sessions either way.',
  });
}

/** "once in 12 years", for a chance per day. */
function oncePer(p: number): string {
  const years = 1 / (p * 252);
  return years > 1000 ? 'less than once in 1,000 years' : years < 1 ? `${Math.round(p * 252)} times a year` : `once in ${years < 10 ? years.toFixed(1) : Math.round(years)} years`;
}

function tailriskCard(a: Ask): CardPayload {
  const { dates } = a.s;
  const r = daysOf(a);
  const on = (i: number) => dates[a.cut.start + 1 + i];
  const m = mean(r);
  const sd = stdev(r);
  const z = (v: number) => (v - m) / sd;
  const count = (k: number, up: boolean) => r.filter((v) => (up ? z(v) > k : z(v) < -k)).length;
  const expect = (k: number) => r.length * bellTail(k);
  const order = r.map((_, i) => i).sort((x, y) => r[x] - r[y]);
  const worst = order[0];
  const best = order[order.length - 1];
  const extreme = count(3, true) + count(3, false);
  const say = (n: number) => (n < 0.1 ? 'under 0.1' : n < 10 ? n.toFixed(1) : n.toFixed(0));
  const fat = extreme > 2 * expect(3) * 1.5;
  const top = [...order.slice(0, 5), ...order.slice(-5).reverse()];
  return answer(a, {
    about: 'Extreme days',
    headline: `${plural(extreme, 'extreme day')}, where a bell curve expects ${say(2 * expect(3))}`,
    sub: `Moves beyond about ±${level(3 * sd)}, in ${plural(r.length, 'session')} ${a.span}. Worst day ${pct(r[worst])} on ${niceDate(on(worst))}`,
    tone: fat ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'bullet', height: 150,
        data: {
          items: [2, 3].flatMap((k) => [false, true].map((up) => {
            const n = count(k, up);
            const e = expect(k);
            return { label: `${up ? 'Rises' : 'Falls'} over ${(k * sd).toFixed(1)}%`, value: n, target: r2(e), max: Math.ceil(Math.max(n, e) * 1.2), text: `${n}, not ${say(e)}`, status: n > e * 1.5 ? 'warn' : '', note: `${n} days; a bell curve expects ${say(e)}` };
          })),
        },
        caption: 'Bar: days that moved that much. Tick: how many a bell curve with the same volatility expects.',
      },
      {
        type: 'viz', viz: 'divbars', height: 262,
        data: { unit: '%', digits: 1, xLabel: 'Move in one day', yLabel: 'Date', legend: ['Rise', 'Fall'], items: top.map((i) => ({ label: shortDay(on(i)), value: r2(r[i]), note: `bell curve: ${oncePer(bellTail(Math.abs(z(r[i]))))}` })) },
        caption: `Its 5 biggest falls and 5 biggest rises ${a.span}. Tap one to see how rarely a bell curve expects it.`,
      },
      {
        type: 'verdict', title: fat ? 'Extreme days come more often than a bell curve says' : 'About as many extreme days as a bell curve says', badge: fat ? 'Fat tails' : 'Near normal', tone: fat ? 'warn' : 'blue',
        summary: `The worst day, ${pct(r[worst])} on ${niceDate(on(worst))}, was ${Math.abs(z(r[worst])).toFixed(1)} standard deviations from the average: on a bell curve, ${oncePer(bellTail(Math.abs(z(r[worst]))))}. ${fat ? 'So a risk figure built on a bell curve is too low for it.' : ''}`.trim(),
        items: [{ label: '5 worst days together', detail: pct((order.slice(0, 5).reduce((p, i) => p * (1 + r[i] / 100), 1) - 1) * 100), tone: 'down' }, { label: '5 best days together', detail: pct((order.slice(-5).reduce((p, i) => p * (1 + r[i] / 100), 1) - 1) * 100), tone: 'up' }],
      },
    ],
    summary: `${a.name} had ${plural(extreme, 'day')} beyond about ±${level(3 * sd)} in ${plural(r.length, 'session')} ${a.span}, where a bell curve expects ${say(2 * expect(3))}. Its worst day was ${pct(r[worst])} on ${niceDate(on(worst))}, its best ${pct(r[best])} on ${niceDate(on(best))}.`,
    next: ['var', 'skew', 'volclusters', 'drawdown'],
    method: 'An extreme day is more than 3 standard deviations from the average day.',
  });
}

function skewCard(a: Ask): CardPayload {
  const r = daysOf(a);
  const m = mean(r);
  const sd = stdev(r);
  const skew = moment(r, 3) / sd ** 3;
  const kurt = moment(r, 4) / sd ** 4 - 3;
  const beyond = r.filter((v) => Math.abs(v - m) > 3 * sd).length;
  const expected = 2 * r.length * bellTail(3);
  const lo = m - 5 * sd;
  const hi = m + 5 * sd;
  // Standard errors of both measures for a sample of this size: under two of them the figure may be chance.
  const sure = Math.abs(skew) > 2 * Math.sqrt(6 / r.length);
  const lean = !sure ? 'rises and falls about balanced' : skew < 0 ? 'the big surprises were falls' : 'the big surprises were rises';
  return answer(a, {
    about: 'Shape of its daily returns',
    headline: `Skew ${num(skew)}: ${lean}`,
    sub: `${plural(beyond, 'day')} beyond about ±${level(3 * sd)}, where a bell curve expects ${expected.toFixed(1)}. ${plural(r.length, 'session')} ${a.span}`,
    tone: sure ? (skew < 0 ? 'down' : 'up') : '',
    blocks: [
      {
        type: 'viz', viz: 'histogram', height: 215,
        data: { xLabel: 'Change in the day (%)', yLabel: 'Sessions', xUnit: '%', countLabel: 'sessions', bins: binned(r, lo, hi, 20).map((b) => ({ ...b, tail: b.x1 <= m - 2 * sd || b.x0 >= m + 2 * sd })), markers: [{ x: r2(m - 3 * sd), label: '−3 sd', color: 'red' }, { x: r2(m + 3 * sd), label: '+3 sd', color: 'red' }] },
        caption: 'How many sessions moved by each amount. Red: more than 2 standard deviations (sd) from the average. Moves beyond the axis are counted in the end bars.',
      },
      {
        type: 'kpis',
        items: [
          { label: 'Skewness', value: num(skew), sub: '0 is balanced, below 0 leans to big falls' },
          { label: 'Excess kurtosis', value: num(kurt, 1), sub: '0 is a bell curve, more means wilder extremes' },
          { label: 'Best day', value: pct(Math.max(...r)) },
          { label: 'Worst day', value: pct(Math.min(...r)) },
        ],
      },
    ],
    summary: `${a.name}'s daily returns ${a.span} have a skewness of ${num(skew)} (${lean}) and an excess kurtosis of ${num(kurt, 1)}. ${plural(beyond, 'day')} moved more than 3 standard deviations, where a bell curve expects ${expected.toFixed(1)}.`,
    next: ['tailrisk', 'var', 'winrate', 'volclusters'],
    method: 'Skewness is the third, and kurtosis the fourth, standardised moment of daily returns.',
  });
}

// ─── /var ───────────────────────────────────────────────────────────────────

function varCard(typed: Ask): CardPayload {
  const { value, a } = takeNumber(typed, 'amount');
  const r = daysOf(a);
  const amount = value && value > 0 ? value : 1e5;
  const cost = (v: number) => inr(Math.round((Math.abs(v) / 100) * amount));
  const v95 = quantile(r, 0.05);
  const v99 = quantile(r, 0.01);
  const tail = mean(r.filter((v) => v <= v95));
  const { close } = a.s;
  const ten = close.slice(a.cut.start + 10).map((c, i) => (c / close[a.cut.start + i] - 1) * 100);
  const ten95 = ten.length >= 60 ? quantile(ten, 0.05) : null;
  const sd = stdev(r);
  const lo = Math.floor(Math.max(-12, mean(r) - 5 * sd));
  const hi = Math.ceil(Math.min(12, mean(r) + 5 * sd));
  const vol = a.s.close.length > 90 ? volNow(a) : null;
  const on = value ? `On ${inr(amount)}` : 'On ₹1 lakh';
  return answer(a, {
    about: 'Loss on a bad day (value at risk)',
    headline: `One day in 20 it lost ${size(v95)} or more`,
    sub: `One day in 100, ${size(v99)} or more. The worst 5% of days averaged ${pct(tail)}. ${plural(r.length, 'session')} ${a.span}, to ${a.on}`,
    tone: 'down',
    blocks: [
      {
        type: 'viz', viz: 'histogram', height: 205,
        data: { xLabel: 'Change in the day (%)', yLabel: 'Sessions', xUnit: '%', countLabel: 'sessions', bins: binned(r, lo, hi, Math.min(24, (hi - lo) * 2)).map((b) => ({ ...b, tail: b.x1 <= v95 })), markers: [{ x: r2(v95), label: '95% VaR', color: 'red' }, { x: r2(v99), label: '99%', color: 'saffron' }] },
        caption: 'How many sessions moved by each amount. Red: the worst one in 20. Moves beyond the axis are counted in the end bars.',
      },
      {
        type: 'table', title: value ? '' : 'What that is on ₹1 lakh, an example', headers: ['Loss', 'Move', on],
        rows: [
          { cells: ['One day in 20 (95% VaR)', pct(v95), cost(v95)], tones: ['', 'down', ''], highlight: true },
          { cells: ['One day in 100 (99% VaR)', pct(v99), cost(v99)], tones: ['', 'down', ''] },
          { cells: ['Average of the worst 5% (CVaR)', pct(tail), cost(tail)], tones: ['', 'down', ''] },
          ...(ten95 == null ? [] : [{ cells: ['One 10-day stretch in 20', pct(ten95), cost(ten95)], tones: ['', 'down', ''] }]),
          { cells: ['Worst day', pct(Math.min(...r)), cost(Math.min(...r))], tones: ['', 'down', ''] },
        ],
      },
      vol && { type: 'note', text: `Is now calmer or wilder? Its 30-day volatility is ${level(vol.now)} a year, ${rankWords(vol.rank)} (${level(vol.lo)} to ${level(vol.hi)}). ${vol.rank >= 80 ? 'Bad days may be worse than these figures while that lasts.' : vol.rank <= 20 ? 'Bad days have lately been milder than these figures.' : 'So these figures fit the present.'}` },
    ],
    summary: `${a.name} lost ${size(v95)} or more on one day in 20 and ${size(v99)} or more on one day in 100 ${a.span}, over ${plural(r.length, 'session')} to ${a.on}. The worst 5% of days averaged ${pct(tail)}.`,
    next: ['tailrisk', 'drawdown', 'volatility', `/var ${a.sym} 5 lakh`],
    method: 'Historical value at risk: the 5th and 1st percentile of its actual daily returns, with no bell curve assumed. It says what happened, not the most that can be lost.',
  });
}

// ─── /drawdown and /ulcer ───────────────────────────────────────────────────

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

function underwater(a: Ask, height: number, caption: string): CardBlock {
  const { dates, close } = a.s;
  const start = a.cut.start;
  const dd = drawdownSeries(close.slice(start));
  const worst = falls(close.slice(start))[0];
  const w = windowOf(a);
  const low = worst ? worst.low + start : -1;
  const at = low >= 0 && !w.at.includes(low) ? [...w.at, low].sort((x, y) => x - y) : w.at;
  return {
    type: 'viz', viz: 'underwater', height,
    data: {
      t: at.map((i) => dates[i]), dd: at.map((i) => r2(dd[i - start])), yLabel: 'Below the highest close so far (%)', xLabel: 'Date',
      ...(worst ? { marks: { peak: dates[worst.peak + start], trough: dates[low], ...(worst.back == null ? {} : { recovered: dates[worst.back + start] }) } } : {}),
    },
    caption,
  };
}

function drawdownCard(a: Ask): CardPayload {
  const { dates, close } = a.s;
  const start = a.cut.start;
  const list = falls(close.slice(start)).map((f) => ({ ...f, from: dates[f.peak + start], lowest: dates[f.low + start], top: close[f.peak + start], end: f.back == null ? null : dates[f.back + start] }));
  const worst = list[0];
  const dd = drawdownSeries(close.slice(start));
  const now = dd[dd.length - 1];
  const peak = Math.max(...close.slice(start));
  if (!worst) {
    return answer(a, { about: 'Falls from its high', headline: `No fall at all ${a.span}`, sub: `Every close was at or above the one before, up to ${a.price(a.snap.last)} on ${a.on}`, tone: 'up', blocks: [priceLine(a)], summary: `${a.name} had no fall from a high ${a.span}.`, next: ['chart', 'returns'] });
  }
  const years = [...new Set(dates.slice(start).map((d) => d.slice(0, 4)))].map((y) => ({ y, v: Math.min(...dd.filter((_, i) => dates[start + i].startsWith(y))), n: dates.slice(start).filter((d) => d.startsWith(y)).length })).filter((y) => y.n >= 20);
  const rough = dd.filter((v) => v <= -10).length / dd.length;
  return answer(a, {
    about: 'Falls from its high',
    headline: `Deepest fall ${pct(worst.depth)}, ${now === 0 ? 'and at its highest close now' : `and ${size(now)} below its high now`}`,
    sub: `From ${a.price(worst.top)} on ${niceDate(worst.from)} to ${a.price(close[worst.low + start])} on ${niceDate(worst.lowest)}. ${worst.end ? `Back at the old high on ${niceDate(worst.end)}` : `Not back at the old high by ${a.on}`}`,
    tone: 'down',
    blocks: [
      underwater(a, 220, `How far each close was below the highest one before it, ${a.span}. Shaded: the deepest fall${worst.end ? ' until it was made good' : ', not yet made good'}.`),
      {
        type: 'table', title: 'Deepest falls', headers: ['From', 'Lowest', 'Fall', 'Back at the high'],
        rows: list.slice(0, 5).map((f) => ({ cells: [niceDate(f.from), niceDate(f.lowest), pct(f.depth), f.end ? `${niceDate(f.end)}, ${plural(daysBetween(f.lowest, f.end), 'day')}` : 'Not yet'], tones: ['', '', 'down', f.end ? '' : 'warn'], highlight: f === worst })),
      },
      years.length > 1 && {
        type: 'viz', viz: 'netbars', height: 165,
        data: { unit: '%', yLabel: 'Deepest point below its high (%)', xLabel: 'Calendar year', items: years.map((y) => ({ label: y.y, value: r2(y.v) })) },
        caption: 'The furthest it was below its highest close so far, in each year.',
      },
      {
        type: 'stats',
        items: [
          { label: 'Below its high now', value: pct(now) },
          { label: 'Rise needed to get back', value: now === 0 ? 'None' : pct((peak / a.snap.last - 1) * 100) },
          { label: 'Days spent 10% or more below', value: `${(rough * 100).toFixed(0)}%` },
          { label: 'Highest close', value: a.price(peak) },
        ],
      },
    ],
    summary: `${a.name}'s deepest fall ${a.span} was ${pct(worst.depth)}, from ${niceDate(worst.from)} to ${niceDate(worst.lowest)}${worst.end ? `, made good by ${niceDate(worst.end)}` : ', not yet made good'}. It is ${now === 0 ? 'at its highest close' : `${size(now)} below its highest close`} at ${a.price(a.snap.last)} on ${a.on}.`,
    next: ['ulcer', 'var', 'sortino', '/breakeven', 'chart'],
    method: 'From closing prices: lows within a day were deeper. Dividends are not included.',
  });
}

const yearsBetween = (a: string, b: string) => daysBetween(a, b) / 365.25;

/** Return a year, falls and swings of a stretch of closes, and the three ratios built from them. */
function ratios(dates: string[], close: number[], cash: number) {
  const r = dailyReturns(close);
  const years = yearsBetween(dates[0], dates[dates.length - 1]);
  const rate = years > 1.05 ? cagr(close[0], close[close.length - 1], years) : (close[close.length - 1] / close[0] - 1) * 100;
  const downside = Math.sqrt(mean(r.map((v) => Math.min(0, v - cash / 100 / 252) ** 2)) * 252) * 100;
  const vol = stdev(r) * DAY * 100;
  const dd = drawdownSeries(close);
  const deepest = Math.min(...dd);
  const ulcer = Math.sqrt(mean(dd.map((v) => v * v)));
  const per = (top: number, under: number) => (under > 0 ? top / under : null);
  return { rate, downside, vol, deepest, ulcer, sortino: per(rate - cash, downside), sharpe: per(rate - cash, vol), calmar: per(rate, Math.abs(deepest)), martin: per(rate - cash, ulcer) };
}

/** A ratio over less than a year says next to nothing, so a shorter period typed becomes a year, and the card says so. */
function atLeastAYear(a: Ask): Ask {
  if (yearsBetween(a.cut.from, a.snap.date) > 0.95) return a;
  const cut = cutPeriod('1Y', a.s.dates, a.s.close);
  return { ...a, cut: { ...cut, note: 'This needs at least a year of prices to mean anything, so it covers 1 year.' }, span: 'over the past year' };
}

/** The same figures for the Nifty 50 between the same days. Null for the Nifty 50 itself. */
function niftyRatios(a: Ask, cash: number) {
  const s = a.sym === 'Nifty 50' ? null : subjectOf('Nifty 50', a.ctx)?.series;
  if (!s) return null;
  const from = s.dates.findIndex((d) => d >= a.cut.from);
  return from < 0 ? null : ratios(s.dates.slice(from), s.close.slice(from), cash);
}

const cashWords = (typed: number | undefined) => (typed == null ? `cash assumed to earn ${CASH_RATE}% a year; type another rate after the stock to change it, such as 7%` : `cash at the ${typed}% a year you typed`);

function sortinoCard(typed: Ask): CardPayload {
  const { value, a: b } = takeNumber(typed, 'percent');
  const a = atLeastAYear(b);
  const cash = value ?? CASH_RATE;
  const { dates, close } = a.s;
  const own = ratios(dates.slice(a.cut.start), close.slice(a.cut.start), cash);
  const index = niftyRatios(a, cash);
  const years = yearMoves(dates, close).filter((y) => y.to - y.from >= 60);
  const fell = years.map((y) => ({ ...y, downside: ratios(dates.slice(y.from, y.to + 1), close.slice(y.from, y.to + 1), cash).downside }));
  const good = own.sortino == null ? '' : own.sortino >= 1 ? 'well paid for its falls' : own.sortino > 0 ? 'paid a little for its falls' : 'did not beat cash';
  const row = (label: string, k: 'sortino' | 'sharpe' | 'calmar' | 'rate' | 'downside' | 'vol' | 'deepest', show: (v: number | null) => string) => ({ cells: [label, show(own[k]), ...(index ? [show(index[k])] : [])] });
  return answer(a, {
    about: 'Return for the risk taken',
    headline: own.sortino == null ? 'No Sortino ratio: it had no day below the cash rate' : `Sortino ${num(own.sortino)}: ${good}`,
    sub: `${pct(own.rate)} a year ${a.span} against ${cash}% for cash, with downside swings of ${level(own.downside)} a year. To ${a.on}`,
    tone: own.sortino == null ? '' : own.sortino >= 1 ? 'up' : own.sortino > 0 ? '' : 'down',
    blocks: [
      years.length > 1 && {
        type: 'viz', viz: 'groupbars', height: 210,
        data: { unit: '%', yLabel: '%', xLabel: 'Calendar year', series: ['Return', 'Downside swings'], items: fell.map((y) => ({ label: y.whole ? String(y.year) : `${y.year} part`, values: [r2(y.change), r2(y.downside)] })) },
        caption: 'Each year: the price return beside how widely it swung below the cash rate. A good year has the first bar well above the second.',
      },
      {
        type: 'table', title: `Three ratios ${a.span}`, headers: ['', a.sym, ...(index ? ['Nifty 50'] : [])],
        rows: [
          { ...row('Sortino: excess return ÷ downside swings', 'sortino', (v) => num(v)), highlight: true },
          row('Sharpe: excess return ÷ all swings', 'sharpe', (v) => num(v)),
          row('Calmar: return ÷ deepest fall', 'calmar', (v) => num(v)),
          row('Return a year', 'rate', (v) => pct(v)),
          row('Downside swings, a year', 'downside', (v) => level(v)),
          row('All swings, a year', 'vol', (v) => level(v)),
          row('Deepest fall', 'deepest', (v) => pct(v)),
        ],
      },
      { type: 'note', text: `Higher is better, and below 0 means cash did better. Excess return is the return a year less ${cashWords(value)}. Dividends are not included.` },
    ],
    summary: `${a.name}'s Sortino ratio ${a.span} is ${num(own.sortino)}, Sharpe ${num(own.sharpe)} and Calmar ${num(own.calmar)}: ${pct(own.rate)} a year with downside swings of ${level(own.downside)}, ${value == null ? `cash assumed at ${CASH_RATE}%` : `cash at ${value}%`}.${index ? ` The Nifty 50's Sortino is ${num(index.sortino)}.` : ''}`,
    next: ['ulcer', 'returns', 'drawdown', 'cagrbench'],
    method: 'Downside swings = √(average over all sessions of the squared shortfall below the daily cash rate) × √252. Days above it count as zero.',
  });
}

function ulcerCard(typed: Ask): CardPayload {
  const { value, a: b } = takeNumber(typed, 'percent');
  const a = atLeastAYear(b);
  const cash = value ?? CASH_RATE;
  const close = a.s.close.slice(a.cut.start);
  const own = ratios(a.s.dates.slice(a.cut.start), close, cash);
  const index = niftyRatios(a, cash);
  const dd = drawdownSeries(close);
  const below = (dd.filter((v) => v < -1).length / dd.length) * 100;
  const word = own.ulcer < 5 ? 'shallow, short falls' : own.ulcer < 12 ? 'moderate falls' : 'deep or long falls';
  return answer(a, {
    about: 'Depth and length of its falls',
    headline: `Ulcer Index ${num(own.ulcer, 1)}: ${word}`,
    sub: `It was more than 1% below its high on ${below.toFixed(0)}% of days ${a.span}, ${size(own.deepest)} at worst and ${size(dd[dd.length - 1])} on ${a.on}`,
    tone: own.ulcer >= 12 ? 'down' : '',
    blocks: [
      underwater(a, 215, `How far each close was below the highest one before it, ${a.span}. The Ulcer Index grows with both the depth and the length of these dips.`),
      {
        type: 'table', title: `Side by side ${a.span}`, headers: ['', a.sym, ...(index ? ['Nifty 50'] : [])],
        rows: [
          { cells: ['Ulcer Index', num(own.ulcer, 1), ...(index ? [num(index.ulcer, 1)] : [])], highlight: true },
          { cells: ['Deepest fall', pct(own.deepest), ...(index ? [pct(index.deepest)] : [])] },
          { cells: ['Return a year', pct(own.rate), ...(index ? [pct(index.rate)] : [])] },
          { cells: ['Excess return ÷ Ulcer Index', num(own.martin), ...(index ? [num(index.martin)] : [])] },
        ],
      },
      { type: 'note', text: `0 would mean it never fell from a high. Excess return is the return a year less ${cashWords(value)}.` },
    ],
    summary: `${a.name}'s Ulcer Index ${a.span} is ${num(own.ulcer, 1)} (${word})${index ? `, against ${num(index.ulcer, 1)} for the Nifty 50` : ''}. Its deepest fall was ${pct(own.deepest)} and it is ${size(dd[dd.length - 1])} below its high on ${a.on}.`,
    next: ['drawdown', 'sortino', 'returns', 'volatility'],
    method: 'Ulcer Index = √(average of the squared % distance below the highest close so far), by Peter Martin.',
  });
}

// ─── /kelly ─────────────────────────────────────────────────────────────────

function bets(close: number[]) {
  const r = dailyReturns(close);
  const [up, down] = [r.filter((v) => v > 0), r.filter((v) => v < 0)];
  const p = up.length / (up.length + down.length);
  const b = mean(up) / Math.abs(mean(down));
  return { n: r.length, p, b, win: mean(up) * 100, loss: Math.abs(mean(down)) * 100, kelly: (p - (1 - p) / b) * 100 };
}

function kellyCard(a: Ask): CardPayload {
  const { dates, close } = a.s;
  const k = bets(close.slice(a.cut.start));
  const spans = (['3M', '6M', '1Y', '2Y', '3Y'] as const).flatMap((key) => {
    const c = cutPeriod(key, dates, close);
    return c.note ? [] : [{ key, ...bets(close.slice(c.start)) }];
  });
  const range = spans.map((s) => s.kelly);
  const top = Math.max(20, Math.min(95, k.kelly * 2.4));
  const growth = (f: number) => (k.p * Math.log(1 + f * k.b) + (1 - k.p) * Math.log(1 - f)) * 100;
  return answer(a, {
    about: 'The Kelly formula on past days',
    headline: k.kelly > 0 ? `Kelly fraction ${level(k.kelly)}, on past days only` : `Kelly fraction below zero (${pct(k.kelly)}): no edge in past days`,
    sub: `It rose on ${level(k.p * 100, 0)} of the days it moved ${a.span}; an average rise was ${num(k.b)}× an average fall. This is arithmetic, not a suggestion of how much to invest`,
    blocks: [
      {
        type: 'table', title: 'The same formula over other periods', headers: ['Period', 'Days up', 'Rise ÷ fall', 'Kelly fraction'],
        rows: spans.map((s) => ({ cells: [s.key, level(s.p * 100, 0), `${num(s.b)}×`, pct(s.kelly)], highlight: s.key === a.cut.label })),
      },
      {
        type: 'viz', viz: 'curve', height: 205,
        data: { xLabel: 'Share of the money lost on a losing day (%)', yLabel: 'Growth a day (%)', yFmt: 'num', zero: true, series: [{ name: 'Growth, if the past repeated', color: 'blue', points: Array.from({ length: 41 }, (_, i) => (i / 40) * top).map((f) => [r2(f), Number(growth(f / 100).toFixed(4))]) }], markers: k.kelly > 0 ? [{ x: r2(k.kelly), label: `Kelly ${level(k.kelly)}`, color: 'saffron' }] : [] },
        caption: 'Growth is highest at the Kelly fraction, and staking more than that makes it lower: that is the lesson of the formula.',
      },
      { type: 'note', text: `Why not to rely on it: with other periods the answer runs from ${pct(Math.min(...range))} to ${pct(Math.max(...range))}. The formula is for bets with known, fixed odds, and a share has none.` },
    ],
    summary: `On ${a.name}'s past days ${a.span} the Kelly formula gives ${pct(k.kelly)}: up on ${level(k.p * 100, 0)} of the days it moved, with an average rise ${num(k.b)}× an average fall. With other periods it runs from ${pct(Math.min(...range))} to ${pct(Math.max(...range))}. It is arithmetic on the past, not a suggestion of how much to invest.`,
    next: ['winrate', 'var', 'sortino', 'drawdown'],
    method: 'Kelly fraction = p − (1 − p) ÷ b, where p is the share of days that rose and b is the average rise ÷ the average fall.',
  });
}

// ─── /hurst ─────────────────────────────────────────────────────────────────

const HORIZONS = [1, 2, 5, 10, 20, 40];

/** Spread of the changes over each horizon, against what daily changes that don't depend on each other would give. */
function spreadBy(logs: number[]): number[] {
  const sums = [0];
  for (const v of logs) sums.push(sums[sums.length - 1] + v);
  const sd = HORIZONS.map((h) => stdev(sums.slice(h).map((v, i) => v - sums[i])));
  return sd.map((v, i) => v / (sd[0] * Math.sqrt(HORIZONS[i])));
}

/** Slope of log spread against log horizon: 0.5 when the days do not depend on each other. */
function hurstOf(spread: number[]): number {
  const x = HORIZONS.map(Math.log);
  const y = spread.map((v, i) => Math.log(v) + 0.5 * x[i]);
  const mx = mean(x);
  const my = mean(y);
  return x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / x.reduce((s, v) => s + (v - mx) ** 2, 0);
}

/** The same days in another order. The order is fixed by the seed, so a card shows the same figures each time. */
function shuffled(list: number[], seed: number): number[] {
  const out = [...list];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 48271) % 2147483647;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function hurstCard(a: Ask): CardPayload {
  const close = a.s.close.slice(a.cut.start);
  const logs = close.slice(1).map((c, i) => Math.log(c / close[i]));
  const own = spreadBy(logs);
  const h = hurstOf(own);
  const chance = Array.from({ length: 200 }, (_, i) => spreadBy(shuffled(logs, 1009 + i * 7919)));
  const hs = chance.map(hurstOf);
  const [lo, hi] = [quantile(hs, 0.05), quantile(hs, 0.95)];
  const word = h > hi ? 'its moves tended to carry on' : h < lo ? 'its moves tended to turn back' : 'no different from chance';
  const line = (f: (i: number) => number) => HORIZONS.map((x, i) => [x, r2((f(i) - 1) * 100)]);
  return answer(a, {
    about: 'Do its moves carry on or turn back',
    headline: `Hurst ${num(h)}: ${word}`,
    sub: `Above 0.5 moves carry on, below it they turn back. The same days in random order gave ${num(lo)} to ${num(hi)} nine times in ten. ${plural(logs.length, 'session')} to ${a.on}`,
    tone: h > hi || h < lo ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'curve', height: 215,
        data: {
          xLabel: 'Days held', yLabel: 'Spread against a random walk (%)', yFmt: 'pct', zero: true,
          series: [
            { name: a.sym, color: 'blue', points: line((i) => own[i]) },
            { name: 'Chance, upper edge', color: 'muted', points: line((i) => quantile(chance.map((c) => c[i]), 0.95)) },
            { name: 'Chance, lower edge', color: 'muted', points: line((i) => quantile(chance.map((c) => c[i]), 0.05)) },
          ],
        },
        caption: 'How much more (+) or less (−) widely its changes over 1 to 40 sessions spread than independent days would. Between the two grey lines, chance alone explains it.',
      },
      { type: 'stats', items: [{ label: 'Hurst exponent', value: num(h) }, { label: 'Range by chance', value: `${num(lo)} to ${num(hi)}` }, { label: '20-day changes', value: `${pct((own[4] - 1) * 100)} against a random walk` }] },
    ],
    summary: `${a.name}'s Hurst exponent ${a.span} is ${num(h)}: ${word}. The same days in random order gave ${num(lo)} to ${num(hi)} nine times in ten.`,
    next: ['skew', 'trendage', 'volclusters', 'streaks'],
    method: 'Slope of the spread of price changes over 1, 2, 5, 10, 20 and 40 sessions against the length, both as logarithms. The chance range comes from 200 random orders of the same days.',
  });
}

// ─── /cmvolt ────────────────────────────────────────────────────────────────

const LAMBDA = 0.995;
const YEAR_DAYS = Math.sqrt(365);
/** NSE Clearing's formula on the closes held: each new day counts for half a percent. */
const clearingVol = (close: number[]) => {
  const v = weightedVol(close, LAMBDA);
  return v[v.length - 1];
};
const CLEARING = "NSE Clearing's own file is not held here, so this is its published formula on the closes that are.";

function marketClearing(ctx: Ask['ctx']) {
  return coreSnaps(ctx).filter((s) => s.sessions >= 250).flatMap((s) => {
    const sub = subjectOf(s.sym, ctx);
    const v = sub && clearingVol(sub.series.close);
    return v ? [{ sym: s.sym, last: s.last, day: v, year: v * YEAR_DAYS }] : [];
  });
}

const clearingBins = (all: { year: number }[]) => binned(all.map((x) => x.year), 15, 85, 14).map((b, i) => ({ ...b, picks: 0, ...(i === 0 ? { open: 'lo' } : i === 13 ? { open: 'hi' } : {}) }));

function cmvoltCard(a: Ask): CardPayload {
  const day = clearingVol(a.s.close)!;
  const year = day * YEAR_DAYS;
  const all = marketClearing(a.ctx);
  const years = all.map((x) => x.year);
  const rank = shareBelow(years, year);
  const mid = median(years);
  return answer(a, {
    about: "Volatility by NSE Clearing's method",
    headline: `±${level(day, 2)} a day, or ${level(year)} a year`,
    sub: `${rank < 1 ? 'The lowest of' : `Higher than ${rank.toFixed(0)}% of`} ${all.length} leading NSE stocks; the middle one is at ${level(mid)}. To ${a.on}`,
    tone: rank >= 80 ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'screenmap', height: 210,
        data: { xLabel: 'Volatility (% a year)', yLabel: 'Stocks', unit: '%', restLabel: 'Leading NSE stocks', bins: clearingBins(all), markers: [{ x: r2(Math.min(84, Math.max(16, year))), label: `${a.sym} ${level(year)}`, color: 'saffron' }, { x: r2(mid), label: `Middle ${level(mid)}`, color: '' }] },
        caption: `All ${all.length} leading NSE stocks with a year of prices, by volatility. ${CLEARING}`,
      },
      {
        type: 'stats',
        items: [
          { label: 'A usual day, from this close', value: `${a.price(a.snap.last * (1 - day / 100))} to ${a.price(a.snap.last * (1 + day / 100))}` },
          { label: 'Usual move in a day', value: `±${level(day, 2)}` },
          { label: 'Plain 1-year volatility', value: level(a.snap.volAnn) },
        ],
      },
    ],
    summary: `By NSE Clearing's formula ${a.name}'s volatility is ±${level(day, 2)} a day (${level(year)} a year) on ${a.on}, higher than ${rank.toFixed(0)}% of ${all.length} leading NSE stocks. ${CLEARING}`,
    next: ['volatility', 'volcone', 'var', '/cmvolt'],
    method: 'Variance = 0.995 × the day before\'s + 0.005 × the day\'s squared log return, and × √365 for the yearly figure. NSE Clearing uses the daily figure to set margins.',
  });
}

/** /cmvolt with no stock: how volatile the leading stocks are. */
export function cmvoltMarketCard(ctx: Ask['ctx']): CardPayload {
  const all = marketClearing(ctx).sort((x, y) => x.year - y.year);
  const mid = median(all.map((x) => x.year));
  const day = niceDate(ctx.panel.dates[ctx.panel.dates.length - 1]);
  const row = (x: (typeof all)[number]) => ({ cells: [x.sym, inr(x.last), `±${level(x.day, 2)}`, level(x.year)], action: `/cmvolt ${x.sym}` });
  const calm = all.slice(0, 6);
  const wild = all.slice(-6).reverse();
  return {
    card: {
      kicker: "Leading NSE stocks · Volatility by NSE Clearing's method",
      accent: 'blue',
      headline: `The middle stock swings ${level(mid)} a year`,
      sub: `${all.length} leading stocks to ${day}. Calmest ${calm[0].sym} (${level(calm[0].year)}), wildest ${wild[0].sym} (${level(wild[0].year)})`,
      blocks: [
        { type: 'viz', viz: 'screenmap', height: 210, data: { xLabel: 'Volatility (% a year)', yLabel: 'Stocks', unit: '%', restLabel: 'Leading NSE stocks', bins: clearingBins(all), markers: [{ x: r2(mid), label: `Middle ${level(mid)}`, color: 'saffron' }] }, caption: `All ${all.length} with a year of prices. ${CLEARING}` },
        { type: 'table', title: 'Calmest 6, then wildest 6', headers: ['Stock', 'Close', 'A day', 'A year'], rows: [...calm.map(row), ...wild.map(row)] },
      ],
    },
    summary: `By NSE Clearing's formula the middle of ${all.length} leading NSE stocks swings ${level(mid)} a year on ${day}. Calmest: ${calm.slice(0, 3).map((x) => `${x.sym} (${level(x.year)})`).join(', ')}; wildest: ${wild.slice(0, 3).map((x) => `${x.sym} (${level(x.year)})`).join(', ')}. ${CLEARING}`,
    sources: ['NSE daily closing prices'],
    pills: [`/cmvolt ${calm[0].sym}`, `/cmvolt ${wild[0].sym}`, '/lowvol', '/highvol'],
    _dataDate: ctx.panel.dates[ctx.panel.dates.length - 1],
  };
}

// ─── /volvs ─────────────────────────────────────────────────────────────────

function volvsCard(typed: Ask): CardPayload {
  const assumed = !typed.other;
  const second = typed.other ?? (typed.sym === 'Nifty 50' ? 'Nifty Bank' : 'Nifty 50');
  const b = subjectOf(second, typed.ctx);
  const a: Ask = { ...typed, other: null };
  if (!b || b.snap.sessions < 60) {
    return answer({ ...a }, {
      about: 'Side by side', headline: `${second} has too little price history to compare`, sub: 'Volatility needs 60 sessions of closing prices', tone: 'warn',
      blocks: [{ type: 'rows', title: 'What works', rows: [{ title: `${a.sym} on its own`, action: `/volatility ${a.sym}` }, { title: `${a.sym} against the Nifty 50`, action: `/volvs ${a.sym} NIFTY` }] }],
      summary: `${second} has too little price history here to compare its volatility with ${a.sym}'s.`, next: ['volatility', `/quote ${second}`],
    });
  }
  const two = [{ sym: a.sym, s: a.s, snap: a.snap, color: 'blue' }, { sym: second, s: b.series, snap: b.snap, color: 'saffron' }].map((x) => ({ ...x, roll: rollingVol(x.s.close, 20), r: dailyReturns(x.s.close.slice(-252)).map((v) => v * 100) }));
  const now = two.map((x) => x.roll[x.roll.length - 1]!);
  const w = windowOf(a);
  const second20 = onSameDays(a.s, { ...b.series, close: two[1].roll as number[] });
  const both = a.s.dates.flatMap((_, i) => (i >= a.cut.start && two[0].roll[i] != null && second20[i] != null ? [two[0].roll[i]! > second20[i]!] : []));
  const first = (both.filter(Boolean).length / both.length) * 100;
  const windows = WINDOWS.filter((n) => two.every((x) => x.s.close.length > n));
  const at = (x: (typeof two)[number], n: number) => sampleStdev(dailyReturns(x.s.close.slice(-n - 1))) * DAY * 100;
  const wilder = now[0] >= now[1] ? 0 : 1;
  const row = (label: string, v: [number | null, number | null], show: (x: number | null) => string) => ({ cells: [label, show(v[0]), show(v[1])], tones: ['', v[0] != null && v[1] != null && Math.abs(v[0]) > Math.abs(v[1]) ? 'warn' : '', v[0] != null && v[1] != null && Math.abs(v[1]) > Math.abs(v[0]) ? 'warn' : ''] });
  const big = (x: (typeof two)[number]) => x.r.filter((v) => Math.abs(v) >= 3).length;
  return answer(a, {
    about: `Side by side with ${second}`,
    headline: `${two[wilder].sym} is the wilder one now`,
    sub: `20-day volatility ${level(now[wilder])} a year against ${level(now[1 - wilder])} for ${two[1 - wilder].sym}, to ${a.on}. ${first >= 50 ? a.sym : second} was wilder on ${Math.max(first, 100 - first).toFixed(0)}% of days ${a.span}`,
    blocks: [
      assumed && { type: 'note', text: `Only one name was typed, so it is set against the ${second}. Type two to choose, such as /volvs ${a.sym} HDFCBANK.` },
      {
        type: 'viz', viz: 'multiline', height: 235,
        data: { t: w.t, yLabel: '20-day volatility (% a year)', xLabel: 'Date', series: [{ name: a.sym, color: 'blue', v: w.pick(two[0].roll) }, { name: second, color: 'saffron', v: w.pick(second20) }] },
        caption: 'How widely the daily returns of the 20 sessions before each day were spread.',
      },
      {
        type: 'viz', viz: 'curve', height: 190,
        data: { xLabel: 'Sessions looked back', yLabel: 'Volatility now (% a year)', yFmt: 'pct', series: two.map((x) => ({ name: x.sym, color: x.color, points: windows.map((n) => [n, r2(at(x, n))]) })) },
        caption: 'Left: only the latest swings. Right: the whole year.',
      },
      {
        type: 'table', title: 'Side by side (orange: the wilder)', headers: ['', a.sym, second],
        rows: [
          row('20-day volatility', [now[0], now[1]], (v) => level(v)),
          row('1-year volatility', [two[0].snap.volAnn, two[1].snap.volAnn], (v) => level(v)),
          row('Days of 3% or more, past year', [big(two[0]), big(two[1])], (v) => String(v)),
          row('Worst day, past year', [Math.min(...two[0].r), Math.min(...two[1].r)], (v) => pct(v)),
          row('Deepest fall, past year', [two[0].snap.maxDd, two[1].snap.maxDd], (v) => pct(v)),
        ],
      },
    ],
    summary: `Side by side, ${a.sym} and ${second}: ${two[wilder].sym} is the wilder one now, with a 20-day volatility of ${level(now[wilder])} a year against ${level(now[1 - wilder])} on ${a.on}. ${first >= 50 ? a.sym : second} was wilder on ${Math.max(first, 100 - first).toFixed(0)}% of days ${a.span}.`,
    next: [`/deepcompare ${a.sym} ${second}`, 'volatility', `/volatility ${second}`, 'volcone'],
  });
}

// ─── /atr and /rangestats, which need highs and lows ────────────────────────

const NO_RANGES = "each day's high and low, which are not held here";

function atrCard(a: Ask): CardPayload {
  const { close } = a.s;
  const n = Math.max(2, Math.min(a.size ?? 14, 100));
  const move = close.map((c, i) => (i ? Math.abs(c - close[i - 1]) : 0));
  const avg = close.map((_, i) => (i < n ? null : mean(move.slice(i - n + 1, i + 1))));
  const share = avg.map((v, i) => (v == null ? null : (v / close[i]) * 100));
  const now = avg[avg.length - 1]!;
  const nowPct = share[share.length - 1]!;
  const seen = held(share.slice(a.cut.start));
  const usual = median(seen);
  const w = windowOf(a, 250);
  const year = daysOf({ ...a, cut: cutPeriod('1Y', a.s.dates, close) }).map(Math.abs);
  const bigger = (k: number) => (year.filter((v) => v > k * nowPct).length / year.length) * 100;
  return answer(a, {
    about: 'Average daily move',
    headline: `${a.price(now)} a day from close to close, not a true ATR`,
    sub: `Average True Range needs ${NO_RANGES}. On closes alone it moved ${level(nowPct, 2)} a day over the last ${n} sessions, usually ${level(usual, 2)}`,
    tone: 'warn',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 205,
        data: { t: w.t, line: w.pick(share), name: `Average move, ${n} days`, suffix: '%', digits: 2, color: 'saffron', thresholds: [{ value: r2(usual), label: 'Usual' }], yLabel: 'Move in a day (% of price)', xLabel: 'Date' },
        caption: `Average size of the move from one close to the next over ${n} sessions, up or down. A true ATR also counts the swing within the day, so it is larger than this.`,
      },
      {
        type: 'table', title: `From the close of ${a.price(a.snap.last)}`, headers: ['Move', 'Down to', 'Up to', 'Days that moved more'],
        rows: [1, 2, 3].map((k) => ({ cells: [`${k}× = ${a.price(now * k)}`, a.price(a.snap.last - now * k), a.price(a.snap.last + now * k), level(bigger(k), 0)] })),
      },
    ],
    summary: `A true ATR needs ${NO_RANGES}. From closes alone, ${a.name} moved ${a.price(now)} (${level(nowPct, 2)}) a day on average over the last ${n} sessions to ${a.on}, against a usual ${level(usual, 2)} ${a.span}.`,
    next: ['rangestats', 'volatility', 'var', 'squeeze'],
    method: `Average of |close − close before| over ${n} sessions.`,
  });
}

function rangestatsCard(a: Ask): CardPayload {
  const { dates } = a.s;
  const r = daysOf(a).map(Math.abs);
  const on = (i: number) => dates[a.cut.start + 1 + i];
  const now = r[r.length - 1];
  const usual = median(r);
  const years = [...new Set(r.map((_, i) => on(i).slice(0, 4)))].map((y) => ({ y, v: r.filter((_, i) => on(i).startsWith(y)) })).filter((x) => x.v.length >= 40);
  const week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d, k) => ({ d, v: r.filter((_, i) => new Date(on(i)).getUTCDay() === k + 1) }));
  const ladder: [string, number][] = [['Half of all days', 0.5], ['3 days in 4', 0.75], ['9 days in 10', 0.9], ['19 days in 20', 0.95]];
  const widest = r.indexOf(Math.max(...r));
  return answer(a, {
    about: 'How far it moves in a day',
    headline: `${level(usual, 2)} on a usual day, from close to close`,
    sub: `The day's high-to-low range needs ${NO_RANGES}. On ${a.on} it moved ${level(now, 2)}, more than on ${shareBelow(r, now).toFixed(0)}% of days ${a.span}`,
    tone: 'warn',
    blocks: [
      years.length > 1 && {
        type: 'viz', viz: 'violin', height: 250,
        data: { unit: '%', digits: 2, xLabel: 'Year', yLabel: 'Move in the day (%)', cap: r2(quantile(r, 0.985)), ref: { value: r2(mean(r.slice(-20))), label: 'Last 20 sessions' }, groups: years.map((x) => ({ label: x.y, values: x.v.map(r2) })) },
        caption: 'One shape a year: the wider it is at a level, the more days moved by that much, up or down. The dot and the figure below are the median.',
      },
      {
        type: 'table', title: `How big a day gets, at ${a.price(a.snap.last)}`, headers: ['How often', 'Moved up to', 'Today that is'],
        rows: [
          ...ladder.map(([label, q]) => ({ cells: [label, level(quantile(r, q), 2), a.price((a.snap.last * quantile(r, q)) / 100)], highlight: q === 0.5 })),
          { cells: [`Biggest, ${niceDate(on(widest))}`, level(r[widest], 2), a.price((a.snap.last * r[widest]) / 100)] },
        ],
      },
      {
        type: 'viz', viz: 'netbars', height: 170,
        data: { unit: '%', color: 'blue', yLabel: 'Usual move (%)', xLabel: 'Weekday', items: week.map((x) => ({ label: x.d, value: r2(median(x.v)), note: `${x.v.length} sessions` })) },
        caption: 'The median move on each weekday, up or down.',
      },
    ],
    summary: `The high-to-low range needs ${NO_RANGES}. From close to close, ${a.name} moved ${level(usual, 2)} on a usual day ${a.span}, and under ${level(quantile(r, 0.9), 2)} on 9 days in 10. On ${a.on} it moved ${level(now, 2)}.`,
    next: ['atr', 'volatility', 'tailrisk', 'dowstats'],
  });
}

export const RISK_COMMANDS: Record<string, StockCommand> = {
  volatility: { what: 'how widely it swings', needs: 60, sized: true, card: volatilityCard },
  volcone: { what: 'its swings now against its own past', needs: 150, period: 'MAX', card: volconeCard },
  volregime: { what: 'its calm and stormy spells', needs: 150, period: 'MAX', card: volregimeCard },
  volclusters: { what: 'whether its big days come in bunches', needs: 120, period: 'MAX', card: volclustersCard },
  tailrisk: { what: 'its extreme days', needs: 120, period: 'MAX', card: tailriskCard },
  skew: { what: 'the shape of its daily returns', needs: 120, period: '3Y', card: skewCard },
  var: { what: 'how much it loses on a bad day', needs: 60, period: '2Y', card: varCard },
  drawdown: { what: 'its falls from its high', period: 'MAX', card: drawdownCard },
  sortino: { what: 'its return for the risk taken', needs: 250, period: '3Y', card: sortinoCard },
  ulcer: { what: 'the depth and length of its falls', needs: 250, period: '3Y', card: ulcerCard },
  kelly: { what: 'what the Kelly formula makes of its past days', needs: 60, card: kellyCard },
  hurst: { what: 'whether its moves carry on or turn back', needs: 250, period: 'MAX', card: hurstCard },
  cmvolt: { what: "its volatility by NSE Clearing's method", needs: 120, card: cmvoltCard },
  volvs: { what: 'which of two swings more', needs: 60, card: volvsCard },
  atr: { what: 'its average daily move', needs: 30, period: '6M', sized: true, card: atrCard },
  rangestats: { what: 'how far it moves in a day', needs: 60, period: 'MAX', card: rangestatsCard },
};
