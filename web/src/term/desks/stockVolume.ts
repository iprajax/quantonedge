import { dayRanges, type DayRangesFile } from '../../core/dataFiles';
import { coreSymbols } from '../../core/universeLoader';
import type { CardPayload } from '../../types';
import { level, num, pct, r2, toneOf } from '../format';
import { crore, moved, niceDate } from '../kit';
import { mean, median } from '../quantMath';
import { shareBelow } from './stockMath';
import { answer, busyDay, dayExtremes, daysBelow, size, windowOf, withBars, withVolume, type Ask, type BarAsk, type StockCommand } from './stockShared';

/** Cards about how much of a stock is traded, at what prices, in what sizes, and how much of it is taken for delivery. */

// ─── /liquidity and /delivtrend ─────────────────────────────────────────────

/** For a card about trading, which belongs to shares: an index has none of its own. */
const ofShares = (cmd: StockCommand, about: string, what: string): StockCommand => ({
  ...cmd,
  card: (a) => {
    if (!a.isIndex) return cmd.card(a);
    return answer(a, {
      about,
      headline: `An index has no ${what} of its own`,
      sub: `${a.name} closed at ${a.price(a.snap.last)} on ${a.on}. It is a number worked out from share prices and has no shares of its own. Type a stock, such as /${a.id} SBIN`,
      tone: 'warn',
      blocks: [],
      summary: `${a.name} is an index, so it has no ${what} of its own. It works for a stock, such as /${a.id} SBIN.`,
      next: [`/${a.id} SBIN`, 'chart', 'returns', 'ta'],
    });
  },
});

function liquidityCard(a: Ask): CardPayload {
  const { dates, valCr, vol } = a.s;
  const busy = busyDay(a)!;
  const start = a.cut.start;
  const w = windowOf(a, 260);
  const usual = median(valCr.slice(start));
  const months = new Map<string, number[]>();
  for (let i = Math.max(0, dates.length - 252); i < dates.length; i++) months.set(dates[i].slice(0, 7), [...(months.get(dates[i].slice(0, 7)) || []), valCr[i]]);
  const groups = [...months].filter(([, v]) => v.length >= 5).slice(-12);
  const q = (v: number[], p: number) => r2([...v].sort((x, y) => x - y)[Math.round((v.length - 1) * p)]);
  const spans = [5, 20, 60, 250].filter((n) => n <= valCr.length);
  const avg = (n: number) => mean(valCr.slice(-n));
  const recent = (avg(20) / usual - 1) * 100;
  return answer(a, {
    about: 'How much is traded',
    headline: `${crore(busy.value)} traded on ${a.on}: ${busy.word.toLowerCase()} for it`,
    sub: `${busy.quieter} of its last ${busy.of} sessions were quieter. A usual day is ${crore(busy.usual)}`,
    tone: busy.word === 'A busy day' ? 'up' : busy.word === 'A quiet day' ? 'warn' : '',
    blocks: [
      {
        type: 'viz',
        viz: 'balance',
        height: 200,
        data: {
          x: 'date', unit: 'num', xLabel: 'Date', yLabel: 'Value traded (₹ crore)',
          series: [{ name: 'Value traded', color: 'blue', points: w.at.map((i) => [dates[i], r2(valCr[i])]) }],
          marker: { value: r2(usual), label: 'Usual' },
        },
        caption: `${w.at.length < dates.length - start ? 'Value traded every few sessions' : 'Value traded each session'} from ${niceDate(a.cut.from)}. The dashed line is the middle value: half the days were busier, half quieter.`,
      },
      {
        type: 'table',
        title: 'An average day',
        headers: ['Last', 'Value a day', 'Shares a day'],
        rows: spans.map((n) => ({ cells: [`${n} sessions`, crore(avg(n)), Math.round(mean(vol.slice(-n))).toLocaleString('en-IN')] })),
      },
      groups.length > 2 && {
        type: 'viz',
        viz: 'boxplot',
        height: 215,
        data: {
          yLabel: '₹ crore a day', xLabel: 'Month', unit: '', digits: 0, box: 'Middle half of days', whisker: 'Busiest and quietest tenth',
          groups: groups.map(([m, v]) => ({ label: niceDate(`${m}-01`).split(' ')[1], lo: q(v, 0.1), q1: q(v, 0.25), med: q(v, 0.5), q3: q(v, 0.75), hi: q(v, 0.9), n: v.length })),
        },
        caption: 'A month to a box, so one wild day does not hide what was usual.',
      },
    ],
    summary: `${a.name}, ${busy.line[0].toLowerCase()}${busy.line.slice(1)} Over the last 20 sessions ${crore(avg(20))} a day changed hands, ${size(recent, 0)} ${recent >= 0 ? 'more' : 'less'} than a usual day ${a.span}.`,
    next: ['delivery', 'quote', 'obv', 'volprofile'],
    method: 'Value traded is the rupee value of all shares that changed hands on NSE that day. "Usual" is the median.',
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

function obvCard(a: Ask): CardPayload {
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
  const crores = (v: number) => (v >= 1e9 ? num(Math.round(v / 1e7), 0) : num(v / 1e7, v >= 1e8 ? 1 : 2));
  const shares = (v: number) => `${crores(v)} crore`;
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
        type: 'table', title: 'Crore shares traded on rising and falling days', headers: ['Sessions', 'Price', 'Rising', 'Falling', 'Ratio'],
        rows: [21, 63, 126, 250].filter((d) => d <= last).map((d) => {
          const v = volumeSides(a, last - d + 1);
          const c = (close[last] / close[last - d] - 1) * 100;
          return { cells: [String(d), pct(c), crores(v.up), crores(v.down), v.down ? `${num(v.up / v.down)}×` : '—'], tones: ['', toneOf(c), '', '', ''], highlight: d === back };
        }),
      },
      { type: 'note', text: 'When the two lines part, trading was heavier on the days against the trend. That is worth a look, not a forecast.' },
    ],
    summary: `${a.name} ${moved(price)} ${when} to ${a.on}, and volume ${agree ? 'agrees' : 'does not agree'}: ${shares(up)} shares traded on rising days against ${shares(down)} on falling ones.`,
    next: ['mfi', 'liquidity', 'volprofile', 'delivtrend'],
  });
}

// ─── /avwap and /volprofile ─────────────────────────────────────────────────

/** First session whose share count can be compared with today's: shares before a demerger were shares of a bigger company. */
function comparableFrom(a: Ask): { at: number; note: string } {
  const split = [...a.actions].reverse().find((x) => x.kind === 'demerger' && x.exDate > a.s.dates[a.cut.start]);
  // A period's change counts from the close before it, so its own trading begins a day later.
  const first = a.cut.start ? a.cut.start + 1 : 0;
  if (!split) return { at: first, note: '' };
  return { at: Math.max(first, a.s.dates.findIndex((d) => d >= split.exDate)), note: `This starts on ${niceDate(split.exDate)}, the day of its demerger: shares traded before it were shares of a bigger company. ` };
}

function avwapCard(typed: BarAsk): CardPayload {
  const { at, note } = comparableFrom(typed);
  const a = { ...typed, cut: { ...typed.cut, start: at } };
  const { dates, close, vol, valCr } = a.s;
  const x = dayExtremes(a);
  // NSE's own value traded is held for the leading stocks. For others it is the day's typical price times its shares.
  const exact = !a.ctx.panel.stocks[a.sym].lookedUp;
  const money = exact ? valCr.map((v) => v * 1e7) : a.bars.map((b) => ((b.high + b.low + b.close) / 3) * b.volume);
  const paid = (from: number) => {
    let value = 0;
    let shares = 0;
    return close.map((_, i) => {
      if (i < from) return null;
      value += money[i];
      shares += vol[i];
      return shares ? value / shares : null;
    });
  };
  const last = close.length - 1;
  const anchors = [
    { name: `Since ${niceDate(dates[at])}`, short: 'Whole period', color: 'saffron', at },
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
    method: `${exact ? 'Value traded' : "Each day's (high + low + close) ÷ 3 × its shares"} ÷ shares traded, added up from the first day on. The high and the low are the highest and lowest price traded. Splits and bonuses are adjusted for.`,
  });
}

function volprofileCard(typed: BarAsk): CardPayload {
  const { at, note } = comparableFrom(typed);
  const a = { ...typed, cut: { ...typed.cut, start: at } };
  const { close } = a.s;
  const x = dayExtremes(a);
  const n = 18;
  const wide = (x.hi - x.lo) / n || 1;
  const bins = Array.from({ length: n }, (_, i) => ({ lo: x.lo + i * wide, hi: x.lo + (i + 1) * wide, up: 0, down: 0, v: 0 }));
  // Each day's shares are spread evenly from its low to its high.
  for (let i = at; i < close.length; i++) {
    const { high, low, volume } = a.bars[i];
    const first = Math.min(n - 1, Math.floor((low - x.lo) / wide));
    for (let k = first; k < n && (k === first || bins[k].lo < high); k++) {
      const part = high > low ? Math.max(0, Math.min(bins[k].hi, high) - Math.max(bins[k].lo, low)) / (high - low) : Number(k === first);
      bins[k].v += volume * part;
      bins[k][i > 0 && close[i] >= close[i - 1] ? 'up' : 'down'] += volume * part;
    }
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
  const width = bins[0].hi - bins[0].lo;
  const digits = width >= 2 ? 0 : width >= 0.2 ? 1 : 2;
  const most = Math.max(...bins.flatMap((b) => [b.up, b.down]));
  // The axis has room for two figures, so the count is given in the unit that leaves two.
  const power = most < 800 ? 0 : Math.min(8, Math.floor(Math.log10(most / 8)));
  const per = 10 ** power;
  const unit = ['', '', 'hundred', 'thousand', '10 thousand', 'lakh', '10 lakh', 'crore', '10 crore'][power];
  const row = (label: string, v: number, highlight = false) => ({ cells: [label, a.price(v), pct((v / now - 1) * 100)], tones: ['', '', toneOf(v - now)], highlight });
  return answer(a, {
    about: 'Volume by price',
    headline: `Most shares traded around ${a.price(poc)}`,
    sub: `${level(share(bins[top].v), 0)} of ${note ? `those since ${niceDate(a.s.dates[at])}` : `the shares traded ${a.span}`} changed hands between ${a.price(bins[top].lo)} and ${a.price(bins[top].hi)}. The close of ${a.price(now)} on ${a.on} is ${where} the busy zone`,
    blocks: [
      {
        type: 'viz', viz: 'volprofile', height: 290,
        data: { unit: '₹', yLabel: 'Price (₹)', xLabel: 'Date, and shares traded at each price', t: w.t, c: w.price, poc: r2(poc), vah: r2(vah), val: r2(val), last: now, bins: bins.map((b) => ({ lo: r2(b.lo), hi: r2(b.hi), v: Math.round(b.v), share: Number(share(b.v).toFixed(1)) })) },
        caption: `${note}Each day's shares are spread evenly from its low to its high, as the price of each trade is not published. POC marks the busiest price, and the value area is the busy zone.`,
      },
      {
        type: 'table', title: 'Where the shares changed hands', headers: ['Level', 'Price', 'Distance'],
        rows: [row('Top of the busy zone', vah), row('Busiest price', poc, true), row('Bottom of the busy zone', val)],
      },
      {
        type: 'viz', viz: 'butterfly', height: 300,
        data: { left: 'Falling days', right: 'Rising days', spot: now, unit: '₹', yLabel: 'Price (₹)', xLabel: unit ? `Shares traded (${unit})` : 'Shares traded', rows: bins.filter((b) => b.v > 0).map((b) => ({ strike: Number(((b.lo + b.hi) / 2).toFixed(digits)), left: r2(b.down / per), right: r2(b.up / per) })) },
        caption: 'The same shares, split by whether the price fell or rose that day.',
      },
      { type: 'note', text: 'The busy zone is the span of prices around the busiest one that holds 70% of the shares traded.' },
    ],
    summary: `Most shares of ${a.name} ${note ? `since ${niceDate(a.s.dates[at])}` : a.span} traded around ${a.price(poc)}, with 70% between ${a.price(val)} and ${a.price(vah)}. The close of ${a.price(now)} on ${a.on} is ${where} that zone.`,
    next: ['levels', 'avwap', 'obv', 'liquidity'],
  });
}

// ─── /delivtrend ────────────────────────────────────────────────────────────

const buildOf = (ctx: Ask['ctx']) => ctx.panel.panelBuiltAt || ctx.panel.asOf;
const monthName = (iso: string) => niceDate(iso).replace(/^\d+ /, '').replace(/ 20/, ' ’');
/** Delivery over several days: all shares delivered in them ÷ all shares traded in them. */
const shareOf = (bars: BarAsk['bars']) => {
  const known = bars.filter((b) => b.delivery != null);
  const shares = known.reduce((s, b) => s + b.volume, 0);
  return shares ? known.reduce((s, b) => s + b.delivery! * b.volume, 0) / shares : null;
};

/** The market's spread on each of the last sessions as boxes, with one stock marked in them. */
const marketBoxes = (file: DayRangesFile, n: number, mark?: (iso: string) => number | null) =>
  file.dates.map((d, i) => ({ d, v: (k: keyof DayRangesFile['delivery']) => file.delivery[k][i] })).slice(-n).filter((x) => x.v('p50') != null)
    .map(({ d, v }) => ({ label: niceDate(d, false), lo: v('p10'), q1: v('p25'), med: v('p50'), q3: v('p75'), hi: v('p90'), n: v('stocks'), mark: mark?.(d) ?? null }));

async function deliveryTrendCard(a: BarAsk): Promise<CardPayload> {
  const days = a.bars.slice(a.cut.start + 1).filter((b) => b.delivery != null);
  const about = 'Share of trading taken for delivery';
  if (days.length < 5) {
    return answer(a, {
      about, headline: 'NSE gives no delivery figure for it', sub: `A share settled trade by trade is always delivered, so NSE leaves the figure out. It closed at ${a.price(a.snap.last)} on ${a.on}`, tone: 'warn',
      blocks: [], summary: `NSE gives no delivery figure for ${a.name}: a share settled trade by trade is always delivered.`, next: ['liquidity', 'tradesize', 'obv', '/delivleaders'],
    });
  }
  const last = days[days.length - 1];
  const now = last.delivery!;
  const month = shareOf(days.slice(-20))!;
  const usual = shareOf(days)!;
  const rank = shareBelow(days.map((b) => b.delivery!), now);
  const months = [...new Set(days.map((b) => b.date.slice(0, 7)))].map((m) => ({ m, bars: days.filter((b) => b.date.startsWith(m)) })).filter((x) => x.bars.length >= 5).slice(-13);
  const way = month - usual;
  const word = Math.abs(way) < 2 ? 'about as much as usual' : way > 0 ? 'more than usual' : 'less than usual';
  const ranges = await dayRanges(buildOf(a.ctx));
  const own = new Map(days.map((b) => [b.date, b.delivery]));
  const at = new Map(a.s.dates.map((d, i) => [d, i]));
  return answer(a, {
    about,
    headline: `${level(month)} delivered over ${Math.min(20, days.length)} sessions, ${word}`,
    sub: `Over the whole period it was ${level(usual)}. On ${niceDate(last.date)} it was ${level(now)}, higher than on ${daysBelow(rank)} ${a.span}`,
    tone: Math.abs(way) < 2 ? '' : way > 0 ? 'up' : 'warn',
    blocks: [
      months.length > 1 && {
        type: 'viz', viz: 'yearbars', height: 205,
        data: { unit: '%', yLabel: 'Taken for delivery (%)', xLabel: 'Month', avg: r2(usual), avgLabel: 'Whole period', items: months.map((x) => ({ label: monthName(`${x.m}-01`), value: r2(shareOf(x.bars)!) })) },
        caption: 'Shares taken for delivery, in % of all its shares traded that month. The rest were bought and sold again within a day.',
      },
      ranges && {
        type: 'viz', viz: 'boxplot', height: 225,
        data: { unit: '%', digits: 0, yLabel: 'Taken for delivery (%)', xLabel: 'Session', box: 'Middle half of stocks', whisker: 'All but the top and bottom tenth', markLabel: a.sym, connect: true, groups: marketBoxes(ranges, 10, (d) => own.get(d) ?? null) },
        caption: 'The stock against NSE stocks with ₹1 crore or more traded on the same day. A move the whole market shares says little about one stock.',
      },
      {
        type: 'table', title: 'The last sessions', headers: ['Date', 'Close', 'Change', 'Delivered', 'In rupees'],
        rows: days.slice(-10).reverse().map((b) => {
          const i = at.get(b.date)!;
          const change = (b.close / a.s.close[i - 1] - 1) * 100;
          return { cells: [niceDate(b.date), a.price(b.close), pct(change), level(b.delivery!), crore((a.s.valCr[i] * b.delivery!) / 100)], tones: ['', '', toneOf(change), b.delivery! >= usual ? 'blue' : '', ''] };
        }),
      },
      { type: 'note', text: 'High delivery says buyers meant to keep the shares for more than a day. It does not say who they were, and every share bought was also sold by someone.' },
    ],
    summary: `${level(month)} of ${a.name} shares traded over the last ${Math.min(20, days.length)} sessions to ${a.on} were taken for delivery, ${word} (${level(usual)} ${a.span}). On ${niceDate(last.date)} it was ${level(now)}.`,
    next: ['liquidity', 'tradesize', 'obv', '/delivleaders'],
    method: 'Delivery over several days = all shares delivered ÷ all shares traded in those days.',
  });
}

/** /delivtrend with no stock: the whole market, session by session. */
export async function deliveryMarketCard(ctx: Ask['ctx']): Promise<CardPayload | null> {
  const file = await dayRanges(buildOf(ctx));
  if (!file) return null;
  const { dates, delivery } = file;
  const last = dates.length - 1;
  const [now, usual] = [delivery.p50[last]!, median(delivery.p50.filter((v): v is number => v != null))];
  const at = new Map(file.fields.map((f, i) => [f, i]));
  const names = new Set(coreSymbols(ctx.panel));
  const rose = Object.entries(file.stocks).flatMap(([sym, row]) => {
    const [d, d20] = [row[at.get('delivery')!], row[at.get('delivery20')!]];
    const u = ctx.universe?.bySymbol.get(sym);
    return names.has(sym) && d != null && d20 != null && u && !u.fund && u.valCr >= 25 ? [{ sym, d, d20, traded: u.valCr }] : [];
  }).sort((x, y) => y.d - y.d20 - (x.d - x.d20)).slice(0, 10);
  const day = niceDate(dates[last]);
  const word = Math.abs(now - usual) < 2 ? 'about as usual' : now > usual ? 'more than usual' : 'less than usual';
  return {
    card: {
      kicker: 'NSE · Share of trading taken for delivery',
      accent: 'blue',
      headline: `${level(now)} in the middle stock on ${day}, ${word}`,
      sub: `The middle of the last ${dates.length} sessions is ${level(usual)}. Counted over ${delivery.stocks[last]!.toLocaleString('en-IN')} NSE stocks with ₹1 crore or more traded`,
      tone: '',
      blocks: [
        {
          type: 'viz', viz: 'multiline', height: 215,
          data: { t: dates, yLabel: 'Taken for delivery (%)', xLabel: 'Date', series: [{ name: 'Middle stock', color: 'blue', v: delivery.p50 }, { name: 'All money traded', color: 'saffron', v: delivery.money }] },
          caption: 'The middle stock has half the others above it. The second line weighs each stock by the money traded in it, so the biggest count most.',
        },
        {
          type: 'viz', viz: 'boxplot', height: 215,
          data: { unit: '%', digits: 0, yLabel: 'Taken for delivery (%)', xLabel: 'Session', box: 'Middle half of stocks', whisker: 'All but the top and bottom tenth', groups: marketBoxes(file, 10) },
          caption: 'How stocks were spread on each of the last ten sessions.',
        },
        {
          type: 'table', title: `Delivery up most against the 20 sessions before, ${day}`, headers: ['Stock', 'That day', '20 sessions', 'Traded'],
          rows: rose.map((x) => ({ cells: [x.sym, level(x.d), level(x.d20), crore(x.traded)], tones: ['', 'blue', '', ''], action: `/delivtrend ${x.sym}` })),
        },
        { type: 'note', text: 'The table lists leading stocks with ₹25 crore or more traded that day.' },
      ],
    },
    summary: `On ${day} the middle NSE stock had ${level(now)} of its traded shares taken for delivery, ${word}: the middle of the last ${dates.length} sessions is ${level(usual)}. Of all the money traded, ${level(delivery.money[last])} was for delivery.`,
    sources: ['NSE daily price file'],
    pills: ['/delivleaders', '/delivdist', '/delivtrend SBIN', '/liquidity SBIN'],
    _dataDate: dates[last],
  };
}

// ─── /tradesize, for one stock ──────────────────────────────────────────────

/** Trades are small sums, so they are given to the rupee. */
const rupees = (v: number) => `₹${num(Math.round(v), 0)}`;

function tradesizeCard(a: BarAsk): CardPayload {
  // The latest value comes from NSE for every stock; of a stock that is not a leading one, older values are its close × its shares.
  const valCr = [...a.s.valCr.slice(0, -1), a.snap.turnoverCr ?? a.s.valCr[a.s.valCr.length - 1]];
  const all = a.bars.map((b, i) => ({ t: b.date, rupees: (valCr[i] * 1e7) / b.trades, shares: b.volume / b.trades, trades: b.trades, value: valCr[i] }));
  const part = all.slice(a.cut.start + 1);
  const now = part[part.length - 1];
  const usual = median(part.map((d) => d.rupees));
  const times = now.rupees / usual;
  const word = times >= 1.25 ? 'larger than usual' : times <= 0.8 ? 'smaller than usual' : 'about its usual size';
  const over = (n: number) => {
    const list = all.slice(-n);
    const sum = (k: 'trades' | 'value') => list.reduce((s, d) => s + d[k], 0);
    return { rupees: (sum('value') * 1e7) / sum('trades'), shares: a.bars.slice(-n).reduce((s, b) => s + b.volume, 0) / sum('trades'), trades: sum('trades') / list.length };
  };
  const w = windowOf(a, 130);
  const t = w.t.filter((d) => d >= part[0].t);
  const by = new Map(all.map((d) => [d.t, d]));
  const spark = (label: string, v: (d: (typeof all)[number]) => number, digits: number, prefix = '', suffix = '') => ({ label, t, v: t.map((d) => Number(v(by.get(d)!).toFixed(digits))), digits, prefix, suffix });
  const exact = !a.ctx.panel.stocks[a.sym].lookedUp;
  const count = (v: number) => Math.round(v).toLocaleString('en-IN');
  return answer(a, {
    about: 'Size of its trades',
    headline: `${rupees(now.rupees)} in the average trade, ${word}`,
    sub: `${crore(now.value)} changed hands in ${count(now.trades)} trades on ${a.on}, ${count(now.shares)} ${Math.round(now.shares) === 1 ? 'share' : 'shares'} each. Its usual trade ${a.span} is ${rupees(usual)}`,
    tone: times >= 1.25 ? 'up' : times <= 0.8 ? 'warn' : '',
    blocks: [
      {
        type: 'viz', viz: 'sparkgrid', height: 250,
        data: { cols: 2, yLabel: 'By session', xLabel: 'Date', items: [spark('Rupees in a trade', (d) => d.rupees, 0, '₹'), spark('Shares in a trade', (d) => d.shares, 1), spark('Trades a day, thousand', (d) => d.trades / 1000, 1), spark('Traded a day, ₹ crore', (d) => d.value, 1)] },
        caption: `Each panel has its own scale. ${t.length < part.length ? 'Every few sessions are drawn.' : 'Every session is drawn.'}`,
      },
      {
        type: 'table', title: 'The average trade', headers: ['Last', 'Rupees', 'Shares', 'Trades a day'],
        rows: [1, 20, 60, 250].filter((n) => n <= all.length).map((n) => { const v = over(n); return { cells: [n === 1 ? 'Session' : `${n} sessions`, rupees(v.rupees), num(v.shares, v.shares < 10 ? 1 : 0), count(v.trades)], highlight: n === 1 }; }),
      },
      { type: 'note', text: `Large trades usually come from funds and firms, small ones from individuals. Big orders are often cut into many small trades, so this is a hint and no more.${exact ? '' : ' For this stock the value of past days is its close × the shares traded, so the rupee figures are close but not exact.'}` },
    ],
    summary: `The average trade in ${a.name} on ${a.on} was ${rupees(now.rupees)} (${count(now.shares)} ${Math.round(now.shares) === 1 ? 'share' : 'shares'}), ${word}: its usual ${a.span} is ${rupees(usual)}. ${count(now.trades)} trades made up ${crore(now.value)}.`,
    next: ['delivtrend', 'liquidity', 'obv', '/tape deals'],
    method: 'Value traded ÷ number of trades, both as NSE publishes them for each session.',
  });
}

export const VOLUME_COMMANDS: Record<string, StockCommand> = {
  liquidity: ofShares({ what: 'how much of it is traded', needs: 60, card: liquidityCard }, 'How much is traded', 'traded value'),
  delivtrend: ofShares(withBars({ what: 'how much of its trading is taken for delivery', needs: 6, least: '1M', bars: 'period' }, deliveryTrendCard), 'Share of trading taken for delivery', 'delivery figure'),
  tradesize: ofShares(withBars({ what: 'the size of its trades', needs: 6, period: '6M', least: '1M', bars: 'period' }, tradesizeCard), 'Size of its trades', 'trades'),
  obv: withVolume({ what: 'whether volume backs its moves', needs: 40, least: '1W', card: obvCard }, 'On-balance volume', ['rsi']),
  avwap: withVolume(withBars({ what: 'the average price paid for it', needs: 20, least: '1W', bars: 'period' }, avwapCard), 'Average price paid', ['ta']),
  volprofile: withVolume(withBars({ what: 'at what prices most shares traded', needs: 40, period: '6M', least: '1M', bars: 'period' }, volprofileCard), 'Volume by price', ['levels']),
};
