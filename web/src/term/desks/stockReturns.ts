import { betaVsIndex, indexHistory } from '../../core/indexHistory';
import type { CardPayload, TableRow } from '../../types';
import { level, num, pct, r2, r4, toneOf } from '../format';
import { CASH_RATE, correlationOf, listed, moved, niceDate, plural, seriesOf, type Series } from '../kit';
import { cagr, dailyReturns, mean, median, smaSeries, stdev } from '../quantMath';
import { monthMoves, runs, shareBelow, yearMoves, type MonthMove } from './stockMath';
import { cutToDates } from './stockPrice';
import { answer, datedIn, daysBelow, niftyBetween, onSameDays, priceLine, size, spanChanges, spanTable, windowOf, type Ask, type StockCommand } from './stockShared';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PRICE_ONLY = 'Price only: dividends are not included.';
const NOT_A_FORECAST = 'What happened before often fails to repeat.';

const nifty = (a: Ask): Series => ({ name: 'Nifty 50', vol: [], valCr: [], ...indexHistory(a.ctx.panel, 'Nifty 50') });
const yearsIn = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / (365.25 * 86_400_000);
/** The part of the history the period covers, as its own list. */
const part = (a: Ask) => ({ dates: a.s.dates.slice(a.cut.start), close: a.s.close.slice(a.cut.start) });

// ─── /returns ───────────────────────────────────────────────────────────────

function returnsCard(a: Ask): CardPayload {
  const d = datedIn(a.words, a.snap.date);
  const b = (d && d.kind !== 'day' && cutToDates(a, d)) || a;
  const { close, dates } = b.s;
  const end = dates[dates.length - 1];
  const change = b.cut.change ?? 0;
  const own = a.sym === 'Nifty 50';
  const index = own ? null : niftyBetween(a.ctx, b.cut.from, end);
  const years = yearsIn(b.cut.from, end);
  const rate = years > 1.05 ? cagr(close[b.cut.start], close[close.length - 1], years) : null;
  const spans = spanChanges(a);
  const calendar = yearMoves(a.s.dates, a.s.close).filter((y) => y.whole || y.to - y.from >= 40 || y.to === a.s.dates.length - 1).reverse();
  const gap = index == null ? '' : Math.abs(change - index) < 0.5 ? 'level with' : `${num(Math.abs(change - index), 1)} points ${change > index ? 'ahead of' : 'behind'}`;
  return answer(b, {
    about: 'Returns',
    headline: `${change >= 0 ? 'Up' : 'Down'} ${size(change)} ${b.span}${rate == null ? '' : `, ${pct(rate)} a year`}`,
    sub: `${b.price(close[b.cut.start])} on ${niceDate(b.cut.from)} became ${b.price(close[close.length - 1])} on ${niceDate(end)}${index == null ? '' : `, ${gap} the Nifty 50 (${pct(index)})`}`,
    tone: toneOf(change),
    blocks: [
      b !== a && priceLine(b, 190),
      {
        type: 'viz',
        viz: 'netbars',
        height: 52 + spans.length * 22,
        data: { unit: '%', signed: true, horizontal: true, yLabel: `Period to ${a.on}`, xLabel: 'Price change (%)', items: spans.map((s) => ({ label: s.label, value: r4(s.change), note: s.nifty == null || own ? '' : `Nifty 50 ${pct(s.nifty)}` })) },
        caption: `${PRICE_ONLY} 1 week to 6 months are 5, 21, 63 and 126 sessions; a year or more goes by the calendar.`,
      },
      spanTable(a, own ? 'Change over each period' : 'Against the Nifty 50, difference in points'),
      {
        type: 'viz',
        viz: 'divbars',
        height: 56 + calendar.length * 26,
        data: {
          unit: '%', digits: 1, yLabel: 'Calendar year', xLabel: 'Price change in the year', legend: ['Up', 'Down'],
          items: calendar.map((y) => ({ label: y.to === a.s.dates.length - 1 ? `${y.year} so far` : y.whole ? String(y.year) : `${y.year}, part`, value: r4(y.change), note: y.whole ? '' : `from ${niceDate(a.s.dates[y.from])}, ${plural(y.to - y.from, 'session')}` })),
        },
        caption: 'Each calendar year, from the last close of the year before.',
      },
    ],
    summary: `${a.name} ${moved(change)} ${b.span}, from ${b.price(close[b.cut.start])} on ${niceDate(b.cut.from)} to ${b.price(close[close.length - 1])} on ${niceDate(end)}${rate == null ? '' : ` (${pct(rate)} a year)`}.${index == null ? '' : ` The Nifty 50 ${moved(index)} over the same days.`}${a.snap.volAnn == null ? '' : ` Yearly volatility ${level(a.snap.volAnn)}.`} ${PRICE_ONLY}`,
    next: ['chart', 'cagrbench', 'drawdown', 'sortino', 'monthheat', 'history'],
    method: 'Change = last close ÷ first close − 1, on closes adjusted for splits and bonuses. A yearly rate is given for periods over a year.',
  });
}

// ─── /cagrbench ─────────────────────────────────────────────────────────────

function cagrCard(a: Ask): CardPayload {
  const { dates, close } = part(a);
  const gold = seriesOf(a.ctx.panel, 'GOLDBEES');
  const end = dates[dates.length - 1];
  const years = yearsIn(dates[0], end);
  const rate = (list: (number | null)[]) => {
    const held = list.filter((v): v is number => v != null);
    return held.length < list.length * 0.9 ? null : years >= 1 ? cagr(held[0], held[held.length - 1], years) : (held[held.length - 1] / held[0] - 1) * 100;
  };
  const lines = [
    { name: a.sym, v: close as (number | null)[], color: 'blue' },
    ...(a.sym === 'Nifty 50' ? [] : [{ name: 'Nifty 50', v: onSameDays({ ...a.s, dates }, nifty(a)), color: 'saffron' }]),
    ...(gold && a.sym !== 'GOLDBEES' ? [{ name: 'Gold', v: onSameDays({ ...a.s, dates }, gold), color: 'green' }] : []),
  ].map((l) => ({ ...l, rate: rate(l.v) })).filter((l) => l.rate != null);
  const at = windowOf(a).at.map((i) => i - a.cut.start);
  const grown = (v: (number | null)[]) => {
    const first = v.find((x) => x != null)!;
    return at.map((i) => (v[i] == null ? null : r2((v[i]! / first) * 100)));
  };
  const unit = years >= 1 ? 'a year' : 'in all';
  const [own, ...others] = lines;
  const beaten = others.filter((l) => own.rate! > l.rate!);
  return answer(a, {
    about: 'Yearly growth against the Nifty 50 and gold',
    headline: `${pct(own.rate)} ${unit}${others.length ? `, against ${others.map((l) => `${pct(l.rate)} for ${l.name === 'Gold' ? 'gold' : `the ${l.name}`}`).join(' and ')}` : ''}`,
    sub: `Price growth from ${niceDate(dates[0])} to ${a.on}${others.length ? `. ${others.length === 1 ? `${others[0].name === 'Gold' ? 'Gold' : `The ${others[0].name}`} grew ${beaten.length ? 'less' : 'more'}` : `It beat ${beaten.length === 2 ? 'both' : beaten.length ? `only ${beaten[0].name === 'Gold' ? 'gold' : `the ${beaten[0].name}`}` : 'neither'}`}` : ''}`,
    tone: others.length && beaten.length === others.length ? 'up' : beaten.length ? 'warn' : 'down',
    blocks: [
      {
        type: 'viz', viz: 'multiline', height: 235,
        data: { t: at.map((i) => dates[i]), series: lines.map((l) => ({ name: l.name, color: l.color, v: grown(l.v) })), base: 100, yLabel: 'Value of ₹100', xLabel: 'Date' },
        caption: `What ₹100 in each on ${niceDate(dates[0])} became. ${PRICE_ONLY}${gold ? ' Gold is the price of GOLDBEES, a fund that holds gold, after its yearly fee.' : ''}`,
      },
      { type: 'bars', title: years >= 1 ? 'Growth a year' : 'Growth in all', unit: '%', rows: lines.map((l) => ({ label: l.name, value: r2(l.rate!) })) },
      {
        type: 'table', title: `₹1 lakh put in on ${niceDate(dates[0])}`, headers: ['In', 'Worth now', 'Change in all'],
        rows: lines.map((l) => {
          const held = l.v.filter((v): v is number => v != null);
          const grew = held[held.length - 1] / held[0];
          return { cells: [l.name, `₹${Math.round(grew * 1e5).toLocaleString('en-IN')}`, pct((grew - 1) * 100)], tones: ['', '', toneOf(grew - 1)] };
        }),
      },
    ],
    summary: `${a.name} ${moved(own.rate!)} ${unit} ${a.span}${others.length ? `, against ${others.map((l) => `${pct(l.rate)} for ${l.name === 'Gold' ? 'gold (GOLDBEES)' : `the ${l.name}`}`).join(' and ')}` : ''}. ${PRICE_ONLY}`,
    next: ['returns', 'sortino', 'rs', 'deepcompare'],
    method: 'Growth a year (CAGR) is the steady yearly rate that leads from the first close to the last. Periods under a year show the change in all.',
  });
}

// ─── /roc and /rs ───────────────────────────────────────────────────────────

function rocCard(a: Ask): CardPayload {
  const { close, dates } = a.s;
  const n = Math.min(a.size ?? 63, close.length - 2);
  const name = n === 63 ? '3 months' : plural(n, 'session');
  const roc = close.map((c, i) => (i < n ? null : (c / close[i - n] - 1) * 100));
  const now = roc[roc.length - 1]!;
  const w = windowOf(a, 250);
  const seen = roc.slice(a.cut.start).filter((v): v is number => v != null);
  const rank = shareBelow(seen, now);
  const spans = spanChanges(a).filter((s) => s.key !== 'YTD');
  const since = (() => {
    let i = roc.length - 1;
    while (i > n && Math.sign(roc[i - 1]!) === Math.sign(now)) i--;
    return dates[i];
  })();
  return answer(a, {
    about: 'Rate of change',
    headline: `${pct(now)} over the last ${name}`,
    sub: `${now >= 0 ? 'Above' : 'Below'} zero since ${niceDate(since)}. The ${n}-session change was lower than this on ${daysBelow(rank)} ${a.span}, to ${a.on}`,
    tone: toneOf(now),
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 205,
        data: { t: w.t, line: w.pick(roc), name: `Change over ${name}`, suffix: '%', digits: 0, color: 'blue', thresholds: [{ value: 0, label: 'No change' }], yLabel: `Change over ${name} (%)`, xLabel: 'Date' },
        caption: `For each day, how far the price had moved in the ${n} sessions before. Above zero it was higher than then. ${n === 63 ? 'Type a number to change it, such as /roc ' + a.sym + ' 21.' : ''}`,
      },
      { type: 'bars', title: `Change to ${a.on}`, unit: '%', rows: spans.map((s) => ({ label: s.label, value: r2(s.change) })) },
    ],
    summary: `${a.name} ${moved(now)} over the last ${name} to ${a.on}. The ${n}-session change was lower than this on ${daysBelow(rank)} ${a.span}. ${spans.map((s) => `${s.label} ${pct(s.change)}`).join(', ')}.`,
    next: ['returns', 'rs', 'rsi', 'macd'],
    method: `Rate of change = close ÷ close ${n} sessions earlier − 1.`,
  });
}

function strengthCard(a: Ask): CardPayload {
  const { close, dates } = a.s;
  const against = a.sym === 'Nifty 50' ? null : onSameDays(a.s, nifty(a));
  if (!against) {
    return answer(a, {
      about: 'Strength against the market', headline: 'The Nifty 50 is the yardstick here', sub: 'This compares a stock, or another index, with the Nifty 50', tone: 'warn',
      blocks: [{ type: 'rows', title: 'Try one of these', rows: ['Nifty Bank', 'Nifty IT', 'SBIN', 'RELIANCE'].map((x) => ({ title: x, action: `/rs ${x}` })) }],
      summary: 'Relative strength compares a stock, or another index, with the Nifty 50, so there is none for the Nifty 50 itself.', next: ['/rs Nifty Bank', '/rs SBIN', '/niftyrot'],
    });
  }
  let held = 0;
  const ratio = close.map((c, i) => (held = against[i] ? c / against[i]! : held));
  const avg = smaSeries(ratio, 200);
  const rs = ratio.map((v, i) => (avg[i] == null ? null : (v / avg[i]! - 1) * 100));
  const now = rs[rs.length - 1]!;
  let i = rs.length - 1;
  while (i > 200 && rs[i - 1] != null && Math.sign(rs[i - 1]!) === Math.sign(now)) i--;
  const w = windowOf(a, 250);
  const seen = rs.slice(a.cut.start).filter((v): v is number => v != null);
  const gains = spanChanges(a).flatMap((s) => (s.nifty == null || s.key === 'YTD' ? [] : [{ key: s.key, label: s.label, rel: ((1 + s.change / 100) / (1 + s.nifty / 100) - 1) * 100 }]));
  const quarter = gains.find((g) => g.key === '3M')!.rel;
  const word = Math.abs(now) < 1 ? 'keeping pace with' : now > 0 ? 'beating' : 'lagging';
  return answer(a, {
    about: 'Strength against the Nifty 50',
    headline: `Relative strength ${pct(now)}: ${word} the Nifty 50 lately`,
    sub: `${now >= 0 ? 'Above' : 'Below'} zero since ${niceDate(dates[i])}. Over the last 3 months to ${a.on} it ${quarter >= 0 ? 'gained' : 'lost'} ${size(quarter)} against the index`,
    tone: Math.abs(now) < 1 ? '' : toneOf(now),
    blocks: [
      {
        type: 'viz', viz: 'oscillator', height: 215,
        data: { t: w.t, line: w.pick(rs), name: 'Relative strength', suffix: '%', digits: 1, color: 'blue', zones: [{ from: 0, to: 1000, color: 'green', label: 'Ahead of its norm' }, { from: -1000, to: 0, color: 'red' }], yLabel: 'Against its 200-day average (%)', xLabel: 'Date' },
        caption: `${a.sym} ÷ Nifty 50, compared with that ratio's own 200-day average. Above zero, it has been beating the index by more than it usually does.`,
      },
      {
        type: 'table', title: 'Gain or loss against the Nifty 50', headers: ['Last', 'Against the index'],
        rows: gains.map((g) => ({ cells: [g.label, pct(g.rel)], tones: ['', toneOf(g.rel)] })),
      },
      { type: 'stats', items: [{ label: `Highest ${a.span}`, value: pct(Math.max(...seen)) }, { label: `Lowest ${a.span}`, value: pct(Math.min(...seen)) }] },
    ],
    summary: `${a.name}'s relative strength against the Nifty 50 is ${pct(now)} on ${a.on}: ${word} the index lately. It has been ${now >= 0 ? 'above' : 'below'} zero since ${niceDate(dates[i])}.`,
    next: ['returns', 'stockbeta', 'cagrbench', '/niftyrot'],
    method: 'Mansfield relative strength: (stock ÷ Nifty 50) ÷ its 200-day average − 1.',
  });
}

// ─── /stockbeta ─────────────────────────────────────────────────────────────

function betaCard(a: Ask): CardPayload {
  const { panel } = a.ctx;
  const window = panel.dates.length - panel.dates.indexOf(a.cut.from) - 1;
  const b = betaVsIndex(panel, a.sym, 'Nifty 50', window);
  if (!b) {
    const self = a.sym === 'Nifty 50';
    return answer(a, {
      about: 'Beta', headline: self ? 'Beta 1, by definition' : 'Too few sessions for a beta', sub: self ? 'Beta measures how far a stock moves when the Nifty 50 does' : `It needs 60 sessions beside the Nifty 50, and the period typed has ${window}`, tone: 'warn',
      blocks: [{ type: 'rows', title: 'Try', rows: self ? ['SBIN', 'RELIANCE', 'Nifty Bank'].map((x) => ({ title: x, action: `/stockbeta ${x}` })) : [{ title: `${a.sym} over a year`, action: `/stockbeta ${a.sym} 1y` }] }],
      summary: self ? 'The beta of the Nifty 50 to itself is 1.' : `Too few sessions for a beta of ${a.sym} ${a.span}.`, next: ['volatility', 'returns'],
    });
  }
  const jensen = b.alpha - (1 - b.beta) * CASH_RATE;
  const market = nifty(a);
  const own = new Map(monthMoves(a.s.dates, a.s.close).map((m) => [`${m.year}-${m.month}`, m]));
  const dots = monthMoves(market.dates, market.close).flatMap((m) => {
    const mine = own.get(`${m.year}-${m.month}`);
    return mine && !m.running ? [{ label: '', x: r2(m.change), y: r2(mine.change), color: mine.change >= 0 ? 'green' : 'red', note: `${MONTHS[m.month - 1]} ${m.year}` }] : [];
  });
  const corr = correlationOf(a.s, market);
  const how = b.beta > 1.15 ? 'swings more than' : b.beta >= 0.85 ? 'moves about as much as' : b.beta >= 0.1 ? 'swings less than' : b.beta > -0.1 ? 'hardly moves with' : 'tends to move against';
  return answer(a, {
    about: 'Beta against the Nifty 50',
    headline: `Beta ${num(b.beta)}: it ${how} the Nifty 50`,
    sub: `On days the index moved 1%, it moved ${num(Math.abs(b.beta))}% ${b.beta < 0 ? 'the other way' : 'the same way'} on average. ${b.sessions} sessions to ${a.on}`,
    blocks: [
      dots.length > 5 && {
        type: 'viz', viz: 'scatter', height: 250,
        data: { xLabel: 'Nifty 50 in the month (%)', yLabel: `${a.sym} in the month (%)`, xUnit: '%', yUnit: '%', points: dots },
        caption: `Each dot is one of ${dots.length} whole months: the Nifty 50's change across, ${a.sym}'s change up. A tight, steep cloud means a high beta that explains a lot.`,
      },
      {
        type: 'kpis',
        items: [
          { label: 'Beta', value: num(b.beta), sub: 'how far it moves for each 1% of the index' },
          { label: 'Explained by the index (R²)', value: `${(b.r2 * 100).toFixed(0)}%`, sub: 'the rest is its own news' },
          { label: "Jensen's alpha", value: `${pct(jensen)} a year`, sub: `return beyond what its beta earned, cash at ${CASH_RATE}%` },
          { label: 'Correlation', value: num(corr), sub: '1 = always together, past year' },
        ],
      },
      { type: 'table', title: 'If beta held, a day when the Nifty 50', headers: ['Moves', `${a.sym} would move`], rows: [1, 2, -1, -3].map((m) => ({ cells: [pct(m), pct(m * b.beta)], tones: [toneOf(m), toneOf(m * b.beta)] })) },
    ],
    summary: `${a.name} has a beta of ${num(b.beta)} against the Nifty 50 (${b.sessions} sessions to ${a.on}): it ${how} the index, which explains ${(b.r2 * 100).toFixed(0)}% of its daily moves. Jensen's alpha ${pct(jensen)} a year.`,
    next: ['rs', 'volatility', 'correlation', 'returns'],
    method: `Least-squares slope of daily returns on the Nifty 50's. Alpha = its return − [cash + beta × (Nifty 50 − cash)], with cash assumed at ${CASH_RATE}% a year.`,
  });
}

// ─── Months and years ───────────────────────────────────────────────────────

interface MonthStat {
  month: number;
  all: MonthMove[];
  avg: number;
  mid: number;
  up: number;
}

/** Each calendar month's past changes. The month now running is left out until it ends. */
function byMonth(a: Ask): MonthStat[] {
  const moves = monthMoves(a.s.dates, a.s.close).filter((m) => !m.running);
  return Array.from({ length: 12 }, (_, i) => {
    const all = moves.filter((m) => m.month === i + 1);
    const v = all.map((m) => m.change);
    return { month: i + 1, all, avg: all.length ? mean(v) : 0, mid: all.length ? median(v) : 0, up: v.filter((x) => x > 0).length };
  });
}

const monthTyped = (words: string) => MONTHS.findIndex((m) => new RegExp(`\\b${m}`, 'i').test(words));

function monthLines(a: Ask) {
  const stats = byMonth(a);
  const known = stats.filter((m) => m.all.length);
  const typed = monthTyped(a.words);
  const best = [...known].sort((x, y) => y.avg - x.avg)[0];
  const worst = [...known].sort((x, y) => x.avg - y.avg)[0];
  const counts = known.map((m) => m.all.length);
  const readings = Math.min(...counts) === Math.max(...counts) ? plural(counts[0], 'reading') : `${Math.min(...counts)} to ${Math.max(...counts)} readings`;
  const say = (m: MonthStat) => `${FULL[m.month - 1]} ${pct(m.avg)} on average, up in ${m.up} of ${m.all.length}`;
  return { stats, known, best, worst, readings, say, asked: typed >= 0 && stats[typed].all.length ? stats[typed] : null, b: { ...a, words: typed >= 0 ? '' : a.words } };
}

function seasonalityCard(a: Ask): CardPayload {
  const { stats, best, worst, readings, say, asked, b } = monthLines(a);
  const years = [...new Set(stats.flatMap((m) => m.all.map((x) => x.year)))].sort();
  const running = monthMoves(a.s.dates, a.s.close).filter((m) => m.running)[0];
  const rows = [...new Set([...years, ...(running ? [running.year] : [])])];
  const cell = (y: number, m: number) => stats[m - 1].all.find((x) => x.year === y)?.change ?? (running?.year === y && running.month === m ? running.change : null);
  const lead = asked ?? best;
  return answer(b, {
    about: 'Month by year',
    headline: asked ? say(asked) : `Best month so far: ${say(best)}`,
    sub: `Weakest: ${say(worst)}. Only ${readings} of each month, too few to call a habit. To ${a.on}`,
    tone: toneOf(lead.avg),
    blocks: [
      {
        type: 'viz', viz: 'matrix', height: 92 + rows.length * 26,
        data: {
          cols: MONTHS, unit: '%', xLabel: 'Month', yLabel: 'Year', rows: rows.map((y) => ({ label: String(y), values: MONTHS.map((_, i) => (cell(y, i + 1) == null ? null : r2(cell(y, i + 1)!))) })),
          footer: { label: 'Avg', values: stats.map((m) => (m.all.length ? r2(m.avg) : null)) },
          ...(running ? { partial: { row: String(running.year), col: running.month - 1 } } : {}),
        },
        caption: `Change in each month (%), green up and red down; the bottom row is the average of finished months.${running ? ` The dotted cell is ${FULL[running.month - 1]} ${running.year} up to ${a.on}.` : ''} ${PRICE_ONLY}`,
      },
      {
        type: 'table', title: 'Strongest to weakest', headers: ['Month', 'Average', 'Up in', 'Worst to best'],
        rows: [...stats].filter((m) => m.all.length).sort((x, y) => y.avg - x.avg).map((m): TableRow => {
          const v = m.all.map((x) => x.change);
          return { cells: [FULL[m.month - 1], pct(m.avg), `${m.up} of ${m.all.length}`, `${pct(Math.min(...v), 0)} to ${pct(Math.max(...v), 0)}`], tones: ['', toneOf(m.avg), '', ''], highlight: m === asked };
        }),
      },
    ],
    summary: `${a.name}: ${asked ? `${say(asked)}. Strongest` : 'strongest'} month ${say(best)}; weakest ${say(worst)}. There are only ${readings} of each month, from ${niceDate(a.s.dates[0])}. ${NOT_A_FORECAST}`,
    next: ['monthheat', 'yearpath', 'turnofmonth', 'returns'],
  });
}

function monthheatCard(a: Ask): CardPayload {
  const { stats, known, best, worst, readings, say, asked, b } = monthLines(a);
  const now = asked ?? stats[Number(a.snap.date.slice(5, 7)) - 1];
  const years = yearMoves(a.s.dates, a.s.close);
  const whole = years.filter((y) => y.whole);
  const shown = years.filter((y) => y.whole || y.to - y.from >= 40);
  return answer(b, {
    about: 'Each calendar month',
    headline: now.all.length ? say(now) : `Strongest: ${say(best)}`,
    sub: `${now.all.length ? `Strongest ${FULL[best.month - 1]} ${pct(best.avg)}, weakest` : 'Weakest'} ${FULL[worst.month - 1]} ${pct(worst.avg)}. Only ${readings} of each month, to ${a.on}`,
    tone: toneOf(now.all.length ? now.avg : best.avg),
    blocks: [
      {
        type: 'viz', viz: 'polarmonth', height: 320,
        data: {
          unit: '%', current: now.month - 1, from: known[0].all[0].year, to: Math.max(...known.flatMap((m) => m.all.map((x) => x.year))),
          months: stats.map((m) => ({ label: MONTHS[m.month - 1], avg: r2(m.avg), median: r2(m.mid), up: m.up, n: m.all.length, values: m.all.map((x) => [x.year, r2(x.change)]) })),
        },
        caption: 'Each wedge is a calendar month: outward and green when it rose on average, inward and red when it fell. The outer figures count how many of those months were up.',
      },
      shown.length > 1 && {
        type: 'viz', viz: 'yearbars', height: 185,
        data: { unit: '%', yLabel: "Year's change (%)", xLabel: 'Calendar year', ...(whole.length > 1 ? { avg: r4(mean(whole.map((y) => y.change))), avgLabel: `Average of ${whole.length} whole years` } : {}), items: shown.map((y) => ({ label: String(y.year), value: r4(y.change) })) },
        caption: `Each calendar year's change${shown.some((y) => !y.whole) ? `; ${shown.filter((y) => !y.whole).map((y) => y.year).join(' and ')} is only part of a year` : ''}. ${PRICE_ONLY}`,
      },
      {
        type: 'table', title: 'Month by month', headers: ['Month', 'Average', 'Up in', 'Each year'],
        rows: stats.filter((m) => m.all.length).map((m) => ({ cells: [MONTHS[m.month - 1], pct(m.avg), `${m.up} of ${m.all.length}`, m.all.map((x) => pct(x.change, 0)).join(', ')], tones: ['', toneOf(m.avg), '', ''], highlight: m.month === now.month })),
      },
    ],
    summary: `${a.name}: ${now.all.length ? `${say(now)}. Strongest` : 'strongest'} month ${say(best)}; weakest ${say(worst)}. Only ${readings} of each month, from ${niceDate(a.s.dates[0])}. ${NOT_A_FORECAST}`,
    next: ['seasonality', 'yearpath', 'turnofmonth', 'dowstats'],
  });
}

function yearpathCard(a: Ask): CardPayload {
  const { dates, close } = a.s;
  const years = yearMoves(dates, close);
  const running = years[years.length - 1];
  const whole = years.filter((y) => y.whole);
  const typed = whole.find((y) => a.words.includes(String(y.year)));
  const young = Boolean(typed) || running.to - running.from < 10;
  const shown = typed ?? (young ? whole[whole.length - 1] : running);
  const past = whole.filter((y) => y !== shown);
  if (!shown || !past.length) {
    return answer(a, {
      about: 'This year against others', headline: 'Too few whole years to compare', sub: `The price history starts on ${niceDate(dates[0])}`, tone: 'warn', blocks: [priceLine(a)],
      summary: `${a.sym} has too few whole calendar years of prices to compare one with another: the history starts on ${niceDate(dates[0])}.`, next: ['returns', 'chart'],
    });
  }
  /** Its place in a 365-day year, with 29 February counted as the 28th, so the same date lines up in every year. */
  const dayOf = (i: number) => Math.round((Date.parse(`2023${dates[i].slice(4).replace('02-29', '02-28')}`) - Date.parse('2023-01-01')) / 86_400_000) + 1;
  /** Change since the year began, at the last close on or before that day of the year. */
  const standing = (y: (typeof years)[number], day: number) => {
    let at = y.from;
    for (let i = y.from + 1; i <= y.to && dayOf(i) <= day; i++) at = i;
    return (close[at] / close[y.from] - 1) * 100;
  };
  const upTo = dayOf(shown.to);
  const weeks = Array.from({ length: 52 }, (_, i) => (i === 51 ? 365 : i * 7 + 7));
  const avg = weeks.map((d) => [d, r2(mean(past.map((y) => standing(y, d))))]);
  const list = (ys: typeof years) => ys.map((y) => y.year).join(' and ');
  const soFar = shown.change;
  const usual = mean(past.map((y) => standing(y, upTo)));
  const day = niceDate(dates[shown.to], false);
  const items = [...past, shown].sort((x, y) => x.year - y.year);
  return answer({ ...a, words: typed ? '' : a.words }, {
    about: `${shown.year} against other years`,
    headline: young ? `${shown.year} ended ${soFar >= 0 ? 'up' : 'down'} ${size(soFar)}` : `${shown.year} is ${soFar >= 0 ? 'up' : 'down'} ${size(soFar)} by ${day}`,
    sub: `${young && !typed ? `${running.year} has had only ${plural(running.to - running.from, 'session')} (${pct(running.change)} to ${a.on}), so this is the last whole year. ` : ''}The average of ${list(past)} ${young ? 'was' : `stood at`} ${pct(usual)}${young ? '' : ' by then'}`,
    tone: toneOf(soFar),
    blocks: [
      {
        type: 'viz', viz: 'seasonline', height: 245,
        data: {
          xLabel: 'Month', yLabel: 'Change since the year began (%)', year: shown.year, avgName: past.length > 1 ? `Average of ${list(past)}` : String(past[0].year), bandName: 'Lowest to highest of them', nowName: String(shown.year),
          avg, band: past.length > 1 ? weeks.map((d) => [d, r2(Math.min(...past.map((y) => standing(y, d)))), r2(Math.max(...past.map((y) => standing(y, d))))]) : [],
          now: weeks.filter((d) => d <= upTo).concat(upTo).filter((d, i, l) => l.indexOf(d) === i).map((d) => [d, r2(standing(shown, d))]),
        },
        caption: `Change since the last close of the year before, week by week. ${plural(past.length, 'earlier whole year')} ${past.length === 1 ? 'is' : 'are'} held, a very small sample.`,
      },
      {
        type: 'viz', viz: 'yearbars', height: 180,
        data: { unit: '%', yLabel: young ? "Year's change (%)" : `Change to ${day} (%)`, xLabel: 'Year', avg: r4(usual), avgLabel: 'Average of the others', items: items.map((y) => ({ label: String(y.year), value: r2(young ? y.change : standing(y, upTo)) })) },
        caption: young ? `Each whole year's change. ${PRICE_ONLY}` : `What each year had added by ${day}. ${PRICE_ONLY}`,
      },
      {
        type: 'table', title: young ? 'Each year' : `After ${day} in the past`, headers: young ? ['Year', 'First half', 'Second half', 'Whole year'] : ['Year', `By ${day}`, 'Rest of year', 'Whole year'],
        rows: [...items].reverse().filter((y) => young || y !== running).map((y) => {
          const first = standing(y, young ? 181 : upTo);
          const rest = ((1 + y.change / 100) / (1 + first / 100) - 1) * 100;
          return { cells: [String(y.year), pct(first), pct(rest), pct(y.change)], tones: ['', toneOf(first), toneOf(rest), toneOf(y.change)] };
        }),
      },
    ],
    summary: `${a.name} ${moved(soFar)} in ${shown.year}${young ? '' : ` up to ${day}`}, against an average of ${pct(usual)} ${young ? 'in' : 'by that day in'} ${list(past)}.${young && !typed ? ` ${running.year} has had only ${plural(running.to - running.from, 'session')} so far (${pct(running.change)}).` : ''} ${NOT_A_FORECAST}`,
    next: ['monthheat', 'seasonality', 'returns', 'chart'],
  });
}

// ─── Days ───────────────────────────────────────────────────────────────────

const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
/** How many standard errors a group's average is from the others'. Under about two it may well be chance. */
function oddsGap(group: number[], rest: number[]): number {
  const se = Math.sqrt(stdev(group) ** 2 / group.length + stdev(rest) ** 2 / rest.length);
  return se ? (mean(group) - mean(rest)) / se : 0;
}

function weekdayCard(a: Ask): CardPayload {
  const { dates, close } = part(a);
  const days = close.slice(1).map((c, i) => ({ date: dates[i + 1], wd: new Date(dates[i + 1]).getUTCDay(), chg: (c / close[i] - 1) * 100 }));
  const weekend = days.filter((x) => x.wd === 0 || x.wd === 6);
  const stats = WEEK.map((name, i) => {
    const v = days.filter((x) => x.wd === i + 1).map((x) => x.chg);
    return { name, v, avg: mean(v), mid: median(v), up: v.filter((x) => x > 0).length, gap: oddsGap(v, days.filter((x) => x.wd !== i + 1).map((x) => x.chg)) };
  });
  const best = [...stats].sort((x, y) => y.avg - x.avg)[0];
  const worst = [...stats].sort((x, y) => x.avg - y.avg)[0];
  const real = stats.filter((x) => Math.abs(x.gap) >= 2);
  const years = [...new Set(days.map((x) => x.date.slice(0, 4)))].filter((y) => days.filter((x) => x.date.startsWith(y)).length >= 40);
  const cell = (y: string, wd: number) => (days.filter((x) => x.date.startsWith(y) && x.wd === wd).reduce((p, x) => p * (1 + x.chg / 100), 1) - 1) * 100;
  const finding = real.length ? `${listed(real.map((x) => x.name))} stood apart by more than chance usually explains` : 'No weekday stands apart by more than chance can explain';
  return answer(a, {
    about: 'Day of the week',
    headline: `Best on ${best.name}s: ${pct(best.avg, 2)} on average`,
    sub: `Weakest on ${worst.name}s, ${pct(worst.avg, 2)}. ${finding}. ${plural(days.length, 'session')} to ${a.on}`,
    blocks: [
      {
        type: 'viz', viz: 'divbars', height: 175,
        data: { unit: '%', digits: 2, yLabel: 'Weekday', xLabel: 'Average change in the day', legend: ['Rose', 'Fell'], items: stats.map((x) => ({ label: x.name.slice(0, 3), value: r4(x.avg) || 0, note: `up on ${x.up} of ${x.v.length}` })) },
        caption: `Average change from the close before, ${a.span}.${weekend.length ? ` ${plural(weekend.length, 'special weekend session')} left out.` : ''}`,
      },
      years.length > 1 && {
        type: 'viz', viz: 'matrix', height: 92 + years.length * 26,
        data: { cols: WEEK.map((d) => d.slice(0, 3)), unit: '%', xLabel: 'Weekday', yLabel: 'Year', rows: years.map((y) => ({ label: y, values: WEEK.map((_, i) => r2(cell(y, i + 1))) })), footer: { label: 'Avg', values: WEEK.map((_, i) => r2(mean(years.map((y) => cell(y, i + 1))))) } },
        caption: 'What the sessions of each weekday added up to in each year (%). A real habit would have the same colour down a column.',
      },
      {
        type: 'table', title: 'By weekday', headers: ['Day', 'Average', 'Median', 'Up days'],
        rows: stats.map((x) => ({ cells: [x.name, pct(x.avg, 2), pct(x.mid, 2), `${((x.up / x.v.length) * 100).toFixed(0)}% of ${x.v.length}`], tones: ['', toneOf(x.avg), toneOf(x.mid), ''], highlight: x === best })),
      },
    ],
    summary: `${a.name} did best on ${best.name}s (${pct(best.avg, 2)} on average) and worst on ${worst.name}s (${pct(worst.avg, 2)}), over ${plural(days.length, 'session')} to ${a.on}. ${finding}.`,
    next: ['turnofmonth', 'monthheat', 'streaks', 'winrate'],
  });
}

function monthTurnCard(a: Ask): CardPayload {
  const { dates, close } = part(a);
  const chg = close.map((c, i) => (i ? (c / close[i - 1] - 1) * 100 : 0));
  const ends = dates.flatMap((d, i) => (i && dates[i + 1] && dates[i + 1].slice(0, 7) !== d.slice(0, 7) ? [i] : []));
  const full = ends.filter((e) => e >= 1 && e + 3 < close.length);
  const windows = full.map((e) => ({ year: Number(dates[e + 1].slice(0, 4)), chg: (close[e + 3] / close[e - 1] - 1) * 100 }));
  const any = close.slice(4).map((c, i) => (c / close[i] - 1) * 100);
  const near = new Map<number, string>();
  const names: [number, string][] = [[-2, '3rd last'], [-1, '2nd last'], [0, 'Last'], [1, '1st'], [2, '2nd'], [3, '3rd']];
  for (const e of ends) for (const [k, name] of names) if (e + k > 0 && e + k < close.length) near.set(e + k, name);
  const stat = (name: string) => {
    const v = chg.flatMap((c, i) => (i && (near.get(i) ?? 'The rest') === name ? [c] : []));
    return { name, v, avg: mean(v), up: v.filter((x) => x > 0).length };
  };
  const rows = [...names.map(([, n]) => stat(n)), stat('The rest')];
  const avg = mean(windows.map((w) => w.chg));
  const usual = mean(any);
  const up = windows.filter((w) => w.chg > 0).length;
  const gap = oddsGap(windows.map((w) => w.chg), any);
  const years = [...new Set(windows.map((w) => w.year))].map((y) => ({ y, v: windows.filter((w) => w.year === y).map((w) => w.chg) })).filter((x) => x.v.length >= 6);
  const verdict = Math.abs(gap) < 2 ? 'The gap is small enough to be chance' : 'The gap is larger than chance usually gives';
  return answer(a, {
    about: 'Turn of the month',
    headline: `${pct(avg, 2)} on average around the month's turn`,
    sub: `The last session of a month and the first three of the next, ${plural(windows.length, 'time')} ${a.span}. Any four sessions averaged ${pct(usual, 2)}. ${verdict}. To ${a.on}`,
    tone: toneOf(avg),
    blocks: [
      {
        type: 'viz', viz: 'divbars', height: 215,
        data: { unit: '%', digits: 2, yLabel: 'Session of the month', xLabel: 'Average change in the day', legend: ['Rose', 'Fell'], items: rows.map((r) => ({ label: r.name, value: Number(r.avg.toFixed(3)), note: `up on ${r.up} of ${r.v.length}` })) },
        caption: 'Average change on each of the last three sessions of a month, the first three of the next, and all other sessions.',
      },
      years.length > 1 && {
        type: 'viz', viz: 'yearbars', height: 180,
        data: { unit: '%', yLabel: 'Four sessions (%)', xLabel: 'Year', avg: r4(usual), avgLabel: 'Any four sessions', items: years.map((x) => ({ label: String(x.y), value: r4(mean(x.v)) })) },
        caption: 'The average turn of the month in each year, against any four sessions in a row (dashed).',
      },
      { type: 'table', title: 'Session by session', headers: ['Session', 'Average', 'Up days'], rows: rows.map((r) => ({ cells: [r.name, pct(r.avg, 2), `${((r.up / r.v.length) * 100).toFixed(0)}% of ${r.v.length}`], tones: ['', toneOf(r.avg), ''] })) },
    ],
    summary: `Around the turn of the month (the last session and the first three of the next) ${a.name} averaged ${pct(avg, 2)}, up in ${up} of ${windows.length}, against ${pct(usual, 2)} for any four sessions. ${verdict}.`,
    next: ['dowstats', 'monthheat', 'streaks', 'winrate'],
  });
}

function streaksCard(a: Ask): CardPayload {
  const { dates, close } = part(a);
  const all = runs(close);
  const last = all[all.length - 1];
  const on = last && last.end === close.length - 1 ? last : null;
  const done = on ? all.slice(0, -1) : all;
  const kind = (up: boolean) => done.filter((r) => r.up === up);
  const longest = Math.min(12, Math.max(...all.map((r) => r.days)));
  const nextDay = (up: boolean, n: number) => {
    const reached = kind(up).filter((r) => r.days >= n);
    return { reached: reached.length, went: reached.filter((r) => r.days > n).length };
  };
  const move = (r: (typeof all)[number]) => (close[r.end] / close[r.start] - 1) * 100;
  const top = (up: boolean) => all.filter((r) => r.up === up).sort((x, y) => y.days - x.days || Math.abs(move(y)) - Math.abs(move(x))).slice(0, 3);
  const [hi, lo] = [top(true)[0], top(false)[0]];
  const odds = on && nextDay(on.up, on.days);
  const word = on?.up ? 'up' : 'down';
  const curve = (up: boolean) => Array.from({ length: longest }, (_, i) => ({ n: i + 1, ...nextDay(up, i + 1) })).filter((x) => x.reached >= 8).map((x) => [x.n, r2((x.went / x.reached) * 100)]);
  return answer(a, {
    about: 'Runs of up and down days',
    headline: on ? `${on.days === 1 ? `${on.up ? 'Up' : 'Down'} on the last session` : `${on.up ? 'Up' : 'Down'} ${on.days} sessions in a row`}, ${pct(move(on))}` : `Unchanged on ${a.on}, so no run is on`,
    sub: `${odds?.reached ? `Of ${plural(odds.reached, `earlier ${word} run`)} that got this far, ${odds.went} went on for one more. ` : on ? 'No earlier run got this far. ' : ''}Longest ${a.span}: up ${hi?.days ?? 0}, down ${lo?.days ?? 0}. To ${a.on}`,
    tone: on ? (on.up ? 'up' : 'down') : '',
    blocks: [
      {
        type: 'viz', viz: 'butterfly', height: 66 + longest * 19,
        data: { left: 'Down runs', right: 'Up runs', yLabel: 'Sessions', xLabel: 'Number of runs', rows: Array.from({ length: longest }, (_, i) => ({ strike: i + 1, left: kind(false).filter((r) => r.days === i + 1).length, right: kind(true).filter((r) => r.days === i + 1).length })) },
        caption: `How many finished runs had each length, ${a.span}. Most runs are short.${done.some((r) => r.days > longest) ? ` ${plural(done.filter((r) => r.days > longest).length, 'longer run')} not drawn.` : ''}`,
      },
      {
        type: 'viz', viz: 'curve', height: 200,
        data: { xLabel: 'Sessions in a row so far', yLabel: 'Went on for one more (%)', yFmt: 'pct', zero: true, series: [{ name: 'After up runs', color: 'green', points: curve(true) }, { name: 'After down runs', color: 'red', points: curve(false) }].filter((s) => s.points.length > 1), markers: on && curve(on.up).some((p) => p[0] === on.days) ? [{ x: on.days, label: 'Now', color: on.up ? 'green' : 'red' }] : [] },
        caption: 'Near 50% means a run says little about the next day. Lengths reached fewer than 8 times are left out.',
      },
      {
        type: 'table', title: 'Longest runs', headers: ['Run', 'Dates', 'Move'],
        rows: [...top(true), ...top(false)].map((r) => ({ cells: [`${r.up ? 'Up' : 'Down'} ${r.days}`, `${niceDate(dates[r.start + 1], false)} – ${niceDate(dates[r.end])}`, pct(move(r))], tones: [r.up ? 'up' : 'down', '', toneOf(move(r))], highlight: r === on })),
      },
    ],
    summary: `${on ? `${a.name} has closed ${word} ${plural(on.days, 'session')} in a row to ${a.on} (${pct(move(on))}).` : `${a.name} closed unchanged on ${a.on}.`} Its longest runs ${a.span} were ${hi?.days ?? 0} up and ${lo?.days ?? 0} down.${odds?.reached ? ` Of ${plural(odds.reached, `earlier ${word} run`)} this long, ${odds.went} went on for another day.` : ''}`,
    next: ['winrate', 'dowstats', 'rsi', 'tailrisk'],
  });
}

// ─── /winrate ───────────────────────────────────────────────────────────────

function winrateCard(a: Ask): CardPayload {
  const { close } = part(a);
  const daily = dailyReturns(close).map((v) => v * 100);
  const [up, down] = [daily.filter((v) => v > 0), daily.filter((v) => v < 0)];
  const months = monthMoves(a.s.dates, a.s.close).filter((m) => !m.running && m.from + 1 >= a.cut.start);
  const v = months.map((m) => m.change);
  const wins = v.filter((x) => x > 0);
  const losses = v.filter((x) => x < 0);
  const lo = Math.floor(Math.min(...v) / 2) * 2;
  const hi = Math.ceil(Math.max(...v) / 2) * 2;
  const wide = hi - lo > 48 ? 4 : 2;
  const bins = Array.from({ length: Math.max(1, Math.ceil((hi - lo) / wide)) }, (_, i) => lo + i * wide).map((x0) => ({ x0, x1: x0 + wide, count: v.filter((x) => x >= x0 && x < x0 + wide).length, tail: x0 < 0 }));
  const best = months.length ? months.reduce((x, y) => (y.change > x.change ? y : x)) : null;
  const worst = months.length ? months.reduce((x, y) => (y.change < x.change ? y : x)) : null;
  const named = (m: MonthMove) => `${MONTHS[m.month - 1]} ${m.year}`;
  const share = (x: number, of: number) => `${((x / of) * 100).toFixed(0)}%`;
  return answer(a, {
    about: 'How often it rose',
    headline: `Rose on ${share(up.length, daily.length)} of days${months.length > 2 ? ` and in ${wins.length} of ${months.length} months` : ''}`,
    sub: `${up.length} of ${plural(daily.length, 'session')} ${a.span}, to ${a.on}. An average up day gained ${size(mean(up), 2)}, an average down day lost ${size(mean(down), 2)}`,
    tone: up.length >= down.length ? 'up' : 'down',
    blocks: [
      months.length > 2 && {
        type: 'viz', viz: 'histogram', height: 205,
        data: { xLabel: 'Change in the month (%)', yLabel: 'Months', xUnit: '%', countLabel: 'months', bins, markers: [...(wins.length ? [{ x: r2(mean(wins)), label: 'Average up month', color: 'green' }] : []), ...(losses.length ? [{ x: r2(mean(losses)), label: 'Average down month', color: 'red' }] : [])] },
        caption: `${plural(months.length, 'finished month')}, by how far the price moved. Red: months that fell.`,
      },
      {
        type: 'table', title: 'Wins against losses', headers: ['', 'Days', 'Months'],
        rows: [
          { cells: ['Rose', `${up.length} of ${daily.length}`, `${wins.length} of ${months.length}`] },
          { cells: ['Average rise', pct(mean(up), 2), wins.length ? pct(mean(wins)) : '—'] },
          { cells: ['Average fall', pct(mean(down), 2), losses.length ? pct(mean(losses)) : '—'] },
          { cells: ['Rise ÷ fall', `${num(mean(up) / Math.abs(mean(down)))}×`, wins.length && losses.length ? `${num(mean(wins) / Math.abs(mean(losses)))}×` : '—'] },
          { cells: ['Best', pct(Math.max(...daily)), best ? `${pct(best.change)} (${named(best)})` : '—'] },
          { cells: ['Worst', pct(Math.min(...daily)), worst ? `${pct(worst.change)} (${named(worst)})` : '—'] },
        ],
      },
    ],
    summary: `${a.name} rose on ${up.length} of ${daily.length} sessions (${share(up.length, daily.length)}) ${a.span}${months.length > 2 ? ` and in ${wins.length} of ${months.length} months` : ''}. The average up day gained ${size(mean(up), 2)}, the average down day lost ${size(mean(down), 2)}.`,
    next: ['streaks', 'skew', 'kelly', 'monthheat'],
  });
}

export const RETURN_COMMANDS: Record<string, StockCommand> = {
  returns: { what: 'its returns over each period', needs: 2, dated: true, card: returnsCard },
  cagrbench: { what: 'its yearly growth against the Nifty 50 and gold', needs: 60, period: '3Y', card: cagrCard },
  roc: { what: 'how fast its price is changing', needs: 70, period: '2Y', sized: true, least: '3M', card: rocCard },
  rs: { what: 'its strength against the Nifty 50', needs: 260, least: '1M', card: strengthCard },
  stockbeta: { what: 'how far it moves when the Nifty 50 does', needs: 61, least: '3M', card: betaCard },
  seasonality: { what: 'how each month of the year went', needs: 60, period: 'MAX', fixed: 'it always covers every month held', card: seasonalityCard },
  monthheat: { what: 'how each calendar month went', needs: 60, period: 'MAX', bare: 'Nifty 50', fixed: 'it always covers every month held', card: monthheatCard },
  yearpath: { what: 'one year against the others', needs: 60, period: 'MAX', bare: 'Nifty 50', fixed: 'it compares whole calendar years, and a year such as 2025 can be typed', card: yearpathCard },
  dowstats: { what: 'how each day of the week went', needs: 60, period: 'MAX', bare: 'Nifty 50', least: '3M', card: weekdayCard },
  turnofmonth: { what: 'how the turn of each month went', needs: 120, period: 'MAX', bare: 'Nifty 50', least: '1Y', card: monthTurnCard },
  streaks: { what: 'its runs of up and down days', needs: 30, period: 'MAX', bare: 'Nifty 50', least: '1M', card: streaksCard },
  winrate: { what: 'how often it rose', needs: 30, period: '3Y', least: '1M', card: winrateCard },
};
