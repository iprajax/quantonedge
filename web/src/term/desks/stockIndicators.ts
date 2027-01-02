import type { CardPayload } from '../../types';
import { level, num, pct, r2, toneOf } from '../format';
import { held, niceDate, plural } from '../kit';
import { mean, median, smaSeries } from '../quantMath';
import { adxSeries, atrSeries, cciSeries, extent, mfiSeries, stochSeries, supertrend } from './barMath';
import { shareBelow } from './stockMath';
import { afterwards, answer, axisOf, closeUnder, daysBelow, look, size, unitOf, windowOf, withBars, withVolume, type Ask, type BarAsk, type StockCommand } from './stockShared';

/** Cards of indicators worked out from each day's high, low and close. */

const whole = (v: number) => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(0)}`;

/** How often a reading was past two marks over the period, and where it stood a week ago. */
function readings(a: Ask, all: (number | null)[], low: number, high: number, show: (v: number) => string) {
  const seen = held(all.slice(a.cut.start));
  const before = all[all.length - 6];
  return {
    type: 'stats' as const,
    items: [
      { label: `Days above ${show(high)} ${a.span}`, value: `${seen.filter((v) => v > high).length} of ${seen.length}` },
      { label: `Days below ${show(low)} ${a.span}`, value: `${seen.filter((v) => v < low).length} of ${seen.length}` },
      { label: 'A week before', value: before == null ? '—' : show(before) },
    ],
  };
}

/** The days a reading went past a mark after being on its usual side. */
const crossings = (all: (number | null)[], mark: number, up: boolean) =>
  all.flatMap((v, i) => (v != null && i > 0 && all[i - 1] != null && (up ? v > mark && all[i - 1]! <= mark : v < mark && all[i - 1]! >= mark) ? [i] : []));

// ─── /atr ───────────────────────────────────────────────────────────────────

function atrCard(a: BarAsk): CardPayload {
  const n = look(a, 14);
  const { close } = a.s;
  const atr = atrSeries(a.bars, n);
  const share = atr.map((v, i) => (v == null ? null : (v / close[i]) * 100));
  const now = atr[atr.length - 1]!;
  const nowPct = share[share.length - 1]!;
  const seen = held(share.slice(a.cut.start));
  const usual = median(seen);
  const w = windowOf(a, 250);
  const year = a.bars.slice(-250);
  // How far from the close before the price went, up or down, at any time of the day.
  const reach = year.slice(1).map((b, i) => Math.max(b.high - year[i].close, year[i].close - b.low) / year[i].close * 100);
  const word = nowPct > usual * 1.15 ? 'wider than usual for it' : nowPct < usual * 0.85 ? 'narrower than usual for it' : 'about usual for it';
  return answer(a, {
    about: `Average True Range over ${n} days`,
    headline: `ATR ${a.price(now)}: it swings ${level(nowPct, 2)} in a day`,
    sub: `That is ${word}: the middle reading ${a.span} is ${level(usual, 2)}. It closed at ${a.price(a.snap.last)} on ${a.on}`,
    tone: nowPct > usual * 1.15 ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(share), name: `ATR (${n}) in % of the price`, suffix: '%', digits: 2, color: 'saffron', thresholds: [{ value: r2(usual), label: 'Usual' }], yLabel: 'Swing in a day (% of price)', xLabel: 'Date' },
        caption: "The true range is the distance from a day's lowest to its highest price, counting any jump from the close before. ATR is its average.",
      },
      {
        type: 'table', title: `Distances from the close of ${a.price(a.snap.last)}`, headers: ['ATRs', 'Down to', 'Up to', 'Days it went so far'],
        rows: [1, 2, 3].map((k) => ({ cells: [`${k} = ${a.price(now * k)}`, a.price(a.snap.last - now * k), a.price(a.snap.last + now * k), level((reach.filter((v) => v >= k * nowPct).length / reach.length) * 100, 0)] })),
      },
      { type: 'note', text: `The last column is the share of the last ${reach.length} sessions in which the price, at its furthest in the day, was at least that many % from the close before. ATR says how far it moves, not which way.` },
    ],
    summary: `${a.name}'s ${n}-day Average True Range is ${a.price(now)} on ${a.on}, ${level(nowPct, 2)} of its price: ${word}. The middle reading ${a.span} is ${level(usual, 2)}.`,
    next: ['rangestats', 'supertrend', 'volatility', 'var'],
    method: `Wilder's average of the true range over ${n} sessions.`,
  });
}

// ─── /adx ───────────────────────────────────────────────────────────────────

function adxCard(a: BarAsk): CardPayload {
  const n = look(a, 14, Math.min(50, Math.floor(a.bars.length / 2) - 1));
  const { adx, plus, minus } = adxSeries(a.bars, n);
  const last = adx.length - 1;
  const now = adx[last]!;
  const up = plus[last]! >= minus[last]!;
  const seen = held(adx.slice(a.cut.start));
  const before = adx[last - 5];
  const way = up ? 'upward' : 'downward';
  const word = now >= 40 ? `a very strong ${way} trend` : now >= 25 ? `a clear ${way} trend` : now >= 20 ? `a weak ${way} trend` : 'no clear trend';
  const w = windowOf(a, 250);
  const starts = crossings(adx, 25, true);
  const sides = (rising: boolean) => starts.filter((i) => plus[i]! >= minus[i]! === rising);
  return answer(a, {
    about: `Strength of the trend, ADX over ${n} days`,
    headline: `ADX ${num(now, 1)}: ${word}`,
    sub: `ADX says how strong a trend is, not its direction: 25 or more is a clear one. ${up ? 'Rises' : 'Falls'} have the upper hand, ${num(plus[last]!, 1)} up against ${num(minus[last]!, 1)} down, to ${a.on}`,
    tone: now >= 25 ? (up ? 'up' : 'down') : '',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 235,
        data: { t: w.t, line: w.pick(adx, 1), name: `ADX (${n})`, hist: w.pick(plus.map((v, i) => (v == null ? null : v - minus[i]!)), 1), histName: 'Rises minus falls', digits: 0, color: 'violet', thresholds: [{ value: 25, label: '25: clear trend' }], yLabel: 'ADX (0 to 100)', xLabel: 'Date' },
        caption: `The line is the strength of the trend, 25 or more on ${seen.filter((v) => v >= 25).length} of ${seen.length} days ${a.span}. The bars are its direction: above 0 rises had the upper hand (+DI minus −DI), below 0 falls.`,
      },
      closeUnder(a, w),
      {
        type: 'stats',
        items: [
          { label: 'A week before', value: before == null ? '—' : num(before, 1) },
          { label: `Highest and lowest ${a.span}`, value: `${num(Math.max(...seen), 1)} / ${num(Math.min(...seen), 1)}` },
          { label: 'Stronger than on', value: daysBelow(shareBelow(seen, now)) },
        ],
      },
      { type: 'note', text: `When ADX rose past 25 in ${up ? 'a rise' : 'a fall'}, since ${niceDate(a.s.dates[0])}: ${afterwards(a, sides(up), 20)}` },
    ],
    summary: `${a.name}'s ${n}-day ADX is ${num(now, 1)} on ${a.on}: ${word}. +DI is ${num(plus[last]!, 1)} and −DI ${num(minus[last]!, 1)}, so ${up ? 'rises' : 'falls'} have the upper hand.`,
    next: ['supertrend', 'mtf', 'macd', 'breakout'],
    method: `Wilder's ADX, +DI and −DI over ${n} sessions.`,
  });
}

// ─── /cci, /stoch and /mfi ──────────────────────────────────────────────────

function cciCard(a: BarAsk): CardPayload {
  const n = look(a, 20);
  const cci = cciSeries(a.bars, n);
  const now = cci[cci.length - 1]!;
  const typical = a.bars.map((b) => (b.high + b.low + b.close) / 3);
  const avg = smaSeries(typical, n);
  const w = windowOf(a, 130);
  const word = now > 100 ? 'unusually far above its average' : now < -100 ? 'unusually far below its average' : 'inside its usual range';
  return answer(a, {
    about: `Commodity Channel Index over ${n} days`,
    headline: `CCI ${whole(now)}: ${word}`,
    sub: `Between −100 and +100 is usual. It closed at ${a.price(a.snap.last)} on ${a.on}; its ${n}-day average is ${a.price(avg[avg.length - 1])}`,
    tone: Math.abs(now) > 100 ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(cci, 0), name: `CCI (${n})`, digits: 0, color: 'blue', zones: [{ from: 100, to: 1000, color: 'saffron', label: 'Above +100' }, { from: -1000, to: -100, color: 'violet', label: 'Below −100' }], yLabel: 'CCI', xLabel: 'Date' },
        caption: `How far the day's typical price (the average of its high, low and close) is from its ${n}-day average, measured in its own usual distance. 0 is right on the average.`,
      },
      closeUnder(a, w, [{ name: `${n}-day average`, color: 'saffron', v: w.pick(avg) }]),
      readings(a, cci, -100, 100, (v) => (v > 0 ? '+' : '') + whole(v)),
      { type: 'note', text: `When it went ${now >= 0 ? 'above +100' : 'below −100'} before, since ${niceDate(a.s.dates[0])}: ${afterwards(a, crossings(cci, now >= 0 ? 100 : -100, now >= 0), 10)}` },
    ],
    summary: `${a.name}'s ${n}-day CCI is ${whole(now)} on ${a.on}: ${word}. Between −100 and +100 is usual.`,
    next: ['zscore', 'rsi', 'stoch', 'ta'],
    method: 'CCI = (typical price − its average) ÷ (0.015 × average distance from that average).',
  });
}

function stochCard(a: BarAsk): CardPayload {
  const n = look(a, 14);
  const { k, d } = stochSeries(a.bars, n);
  const { hi, lo } = extent(a.bars, n);
  const last = k.length - 1;
  const now = k[last]!;
  const w = windowOf(a, 130);
  const word = now >= 80 ? 'near the top of its recent range' : now <= 20 ? 'near the bottom of its recent range' : 'inside its recent range';
  return answer(a, {
    about: `Stochastic over ${n} days`,
    headline: `%K ${now.toFixed(0)}: ${word}`,
    sub: `The close is ${now.toFixed(0)}% of the way from the lowest (${a.price(lo[last])}) to the highest price (${a.price(hi[last])}) of ${n} sessions, to ${a.on}. %D, its 3-day average, is ${d[last]!.toFixed(0)}`,
    tone: now >= 80 || now <= 20 ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(k, 1), name: '%K', signal: w.pick(d, 1), signalName: '%D', min: 0, max: 100, digits: 0, zones: [{ from: 80, to: 100, color: 'saffron', label: 'Above 80' }, { from: 0, to: 20, color: 'blue', label: 'Below 20' }], yLabel: 'Place in the range (%)', xLabel: 'Date' },
        caption: `0 is the lowest price traded in the ${n} sessions, 100 the highest.`,
      },
      closeUnder(a, w, [{ name: `${n}-day high`, color: 'green', v: w.pick(hi) }, { name: `${n}-day low`, color: 'red', v: w.pick(lo) }]),
      readings(a, k, 20, 80, (v) => v.toFixed(0)),
      { type: 'note', text: `When it went ${now >= 50 ? 'above 80' : 'below 20'} before, since ${niceDate(a.s.dates[0])}: ${afterwards(a, crossings(k, now >= 50 ? 80 : 20, now >= 50), 10)}` },
    ],
    summary: `${a.name}'s ${n}-day stochastic is %K ${now.toFixed(0)}, %D ${d[last]!.toFixed(0)} on ${a.on}: ${word}, ${a.price(lo[last])} to ${a.price(hi[last])}.`,
    next: ['rsi', 'zscore', 'breakout', 'levels'],
    method: `%K = (close − lowest low) ÷ (highest high − lowest low) over ${n} sessions; %D is its 3-day average.`,
  });
}

function mfiCard(a: BarAsk): CardPayload {
  const n = look(a, 14);
  const mfi = mfiSeries(a.bars, n);
  const last = mfi.length - 1;
  const now = mfi[last]!;
  const typical = a.bars.map((b) => b.high + b.low + b.close);
  const rises = typical.slice(-n).filter((v, i) => v > typical[last - n + i]).length;
  const w = windowOf(a, 130);
  return answer(a, {
    about: `Money Flow Index over ${n} days`,
    headline: `MFI ${now.toFixed(0)}: ${now >= 80 ? 'most of the money traded on rising days' : now <= 20 ? 'most of the money traded on falling days' : `${now.toFixed(0)}% of the money traded on rising days`}`,
    sub: `Over the last ${n} sessions to ${a.on}, ${rises} of them up. ${now >= 80 ? 'Above 80 is unusually high' : now <= 20 ? 'Below 20 is unusually low' : 'Between 20 and 80 is usual'}`,
    tone: now >= 80 || now <= 20 ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(mfi, 1), name: `MFI (${n})`, min: 0, max: 100, digits: 0, color: 'green', zones: [{ from: 80, to: 100, color: 'saffron', label: 'Above 80' }, { from: 0, to: 20, color: 'blue', label: 'Below 20' }], yLabel: 'MFI (0 to 100)', xLabel: 'Date' },
        caption: `Of the money traded over ${n} sessions, the share on days it rose. 50 is even. A day counts as up when its typical price, the average of its high, low and close, is above the day before.`,
      },
      closeUnder(a, w),
      readings(a, mfi, 20, 80, (v) => v.toFixed(0)),
      { type: 'note', text: `When it went ${now >= 50 ? 'above 80' : 'below 20'} before, since ${niceDate(a.s.dates[0])}: ${afterwards(a, crossings(mfi, now >= 50 ? 80 : 20, now >= 50), 10)}` },
    ],
    summary: `${a.name}'s ${n}-day Money Flow Index is ${now.toFixed(0)} on ${a.on}: that share of the money traded came on days its typical price rose. Between 20 and 80 is usual.`,
    next: ['obv', 'liquidity', 'rsi', 'volprofile'],
    method: `Money flow of a day = (high + low + close) ÷ 3 × shares traded. MFI = flow on rising days ÷ flow on rising and falling days, over ${n} sessions.`,
  });
}

// ─── /supertrend ────────────────────────────────────────────────────────────

function supertrendCard(typed: BarAsk): CardPayload {
  // "/supertrend SBIN 10 3": days, then how many average ranges away the line runs.
  const second = /^\d+(?:\.\d+)?$/.exec(typed.words)?.[0];
  const times = second ? Math.max(0.5, Math.min(Number(second), 10)) : 3;
  const a = second ? { ...typed, words: '' } : typed;
  const n = look(a, 10);
  const { dates, close } = a.s;
  const { line, up } = supertrend(a.bars, n, times);
  const last = close.length - 1;
  const rising = up[last]!;
  const turns = up.flatMap((v, i) => (i && up[i - 1] != null && v !== up[i - 1] ? [i] : []));
  const since = turns[turns.length - 1];
  const gap = (close[last] / line[last]! - 1) * 100;
  const until = (k: number) => (close[turns[k + 1] ?? last] / close[turns[k]] - 1) * 100;
  const done = turns.slice(0, -1).map((at, k) => ({ up: up[at]!, change: until(k) }));
  const right = done.filter((t) => t.up === t.change > 0);
  const ups = done.filter((t) => t.up);
  const shown = turns.slice(-6);
  const w = windowOf(a, 250);
  const part = (way: boolean) => w.pick(line.map((v, i) => (up[i] === way ? v : null)));
  const now = since == null ? '' : `${rising ? 'Up' : 'Down'} ${since === last ? `since ${a.on}, the latest session` : `since ${niceDate(dates[since])}, ${plural(last - since, 'session')} ago`}. `;
  return answer(a, {
    about: `Supertrend (${n} days, ${num(times, Number.isInteger(times) ? 0 : 1)} ranges)`,
    headline: `${rising ? 'Uptrend' : 'Downtrend'}: its close is ${rising ? 'above' : 'below'} the line at ${a.price(line[last])}`,
    sub: `${now}It closed at ${a.price(close[last])} on ${a.on}, ${size(gap)} ${rising ? 'above' : 'below'} the line`,
    tone: rising ? 'up' : 'down',
    blocks: [
      {
        type: 'viz', viz: 'overlay', height: 255,
        data: { t: w.t, price: w.price, name: a.sym, unit: unitOf(a), yLabel: axisOf(a), xLabel: 'Date', lines: [{ name: 'Supertrend, rising', color: 'green', v: part(true), gaps: true }, { name: 'Supertrend, falling', color: 'red', v: part(false), gaps: true }] },
        caption: `The line runs ${num(times, Number.isInteger(times) ? 0 : 1)} average daily ranges from the middle of each day's prices and only moves with the trend. A close on its other side turns it.`,
      },
      shown.length > 0 && {
        type: 'table', title: `The last ${plural(shown.length, 'turn')}`, headers: ['Day', 'Turned', 'Close', 'Until the next'],
        rows: shown.reverse().map((i) => {
          const k = turns.indexOf(i);
          return { cells: [niceDate(dates[i]), up[i] ? 'Up' : 'Down', a.price(close[i]), `${pct(until(k))}${k === turns.length - 1 ? ' so far' : ''}`], tones: ['', up[i] ? 'up' : 'down', '', toneOf(until(k))] };
        }),
      },
      { type: 'note', text: done.length >= 4 ? `Since ${niceDate(dates[0])} it turned ${turns.length} times. The price then went the way of the turn, up to the next one, in ${right.length} of ${done.length}${ups.length ? `; after the ${plural(ups.length, 'turn')} up the change was ${pct(mean(ups.map((t) => t.change)))} on average` : ''}. In a market without a trend it turns often, and late.` : 'It has turned too few times here to judge how well it followed the price. In a market without a trend it turns often, and late.' },
    ],
    summary: `${a.name} is in ${rising ? 'an uptrend' : 'a downtrend'} by Supertrend (${n}, ${times}): it closed at ${a.price(close[last])} on ${a.on}, ${size(gap)} ${rising ? 'above' : 'below'} the line at ${a.price(line[last])}. ${now}A close ${rising ? 'below' : 'above'} the line would turn it.`,
    next: ['adx', 'atr', 'mtf', 'trendage'],
    method: `Middle of the day's high and low ± ${times} × Wilder's ATR over ${n} sessions. Type other settings after the stock, such as /supertrend ${a.sym} 7 2.`,
  });
}

export const INDICATOR_COMMANDS: Record<string, StockCommand> = {
  atr: withBars({ what: 'its average daily swing', needs: 30, period: '6M', sized: true, least: '1M', bars: 'period' }, atrCard),
  adx: withBars({ what: 'how strong its trend is', needs: 60, sized: true, least: '3M', bars: 'all' }, adxCard),
  cci: withBars({ what: 'its Commodity Channel Index', needs: 40, period: '6M', sized: true, least: '1M', bars: 'period' }, cciCard),
  stoch: withBars({ what: 'where it stands in its recent range', needs: 30, period: '6M', sized: true, least: '1M', bars: 'period' }, stochCard),
  supertrend: withBars({ what: 'its trend by the Supertrend line', needs: 30, sized: true, least: '3M', bars: 'all' }, supertrendCard),
  mfi: withVolume(withBars({ what: 'its Money Flow Index', needs: 30, period: '6M', sized: true, least: '1M', bars: 'period' }, mfiCard), 'Money Flow Index', ['rsi']),
};
