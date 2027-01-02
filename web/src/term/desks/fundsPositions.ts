/** Who holds futures and options, which stocks are banned from new positions, what a lot is worth, and India VIX. */
import { indexHistory } from '../../core/indexHistory';
import { indexIn, stocksIn } from '../../core/stockLookup';
import type { CardBlock, CardPayload, LiveFeedsData } from '../../types';
import { inr, level, num, pct, r2, r4, shortInr, toneOf } from '../format';
import { count, loadHistory, niceDate, note, plural, quoteOf, snapOf, subjectOf } from '../kit';
import { recordedCharts } from '../recorded';
import { annualizedVol, dailyReturns, mean, spanStart } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { smileOf } from './fundsIv';
import { chainFor, chart, closeOf, impliedMove, loadChains, lotOf, oneLine, sessionsBetween, shortDate, signedCount, straddleOf, unread } from './fundsShared';

const WHO: Record<string, string> = { FII: 'FIIs', DII: 'DIIs', Pro: 'Brokers', Client: 'Clients' };
const ORDER = ['FII', 'DII', 'Pro', 'Client'];
const SAID: [string, RegExp][] = [['FII', /\b(?:fiis?|fpis?|foreign\w*)\b/i], ['DII', /\b(?:diis?|domestic|mutual funds?|insurers?)\b/i], ['Pro', /\b(?:pros?|prop|proprietary|brokers?)\b/i], ['Client', /\b(?:clients?|retail|individuals?)\b/i]];
const WHO_NOTE = 'FIIs are foreign funds, DIIs Indian funds and insurers, Brokers trade with their own money, and Clients are everyone else, mostly individuals. Every contract has a buyer and a seller, so the four always cancel out. It is not a forecast.';
const SHORT_LONG = { left: 'Short', right: 'Long', unit: 'contracts' };
const side = (net: number) => (net > 0 ? 'long' : net < 0 ? 'short' : 'level');

type Desk = LiveFeedsData['participantOi'][number];
const desks = (ctx: RunContext): Desk[] => ORDER.flatMap((t) => ctx.feeds.participantOi.find((r) => r.type === t) ?? []);
const noDesks = (): CardPayload => ({ error: 'The file of who holds futures and options did not load.', fix: 'Try /sync, or /pcr NIFTY for open options by strike.' });

function futuresBars(rows: Desk[], day: string): CardBlock {
  return chart('flowbars', 190, { ...SHORT_LONG, yLabel: 'Group', xLabel: 'Open index futures (contracts)', netLabel: 'Net', rows: rows.map((r) => ({ label: WHO[r.type], left: r.futIdxShort, right: r.futIdxLong, note: `${level(r.futIdxLongPct)} long` })) }, `Open index futures on ${day}: contracts that gain from a fall on the left, contracts that gain from a rise on the right, and the net beside each row.`);
}

function participants(id: string, arg: string, ctx: RunContext): CardPayload {
  const rows = desks(ctx);
  const fii = rows[0];
  if (fii?.type !== 'FII') return noDesks();
  const asked = SAID.find(([, words]) => words.test(arg))?.[0];
  const one = rows.find((r) => r.type === asked) ?? fii;
  const rest = SAID.reduce((t, [, words]) => t.replace(new RegExp(words, 'gi'), ' '), arg).replace(/\b(?:and|vs|data|position\w*|index|futures|options)\b/gi, ' ').trim();
  const date = ctx.feeds.participantDate;
  const day = niceDate(date);
  const inOptions = id === 'positioning';
  const headline = `${WHO[one.type]} hold ${level(one.futIdxLongPct)} of their index futures long, a net ${side(one.futIdxNet)} of ${count(Math.abs(one.futIdxNet))} contracts`;
  const bias = (n: number, what: string) => `${count(Math.abs(n))} more index ${what} ${n >= 0 ? 'bought than sold' : 'sold than bought'}`;
  const sub = inOptions
    ? `At the close of ${day}. In options they have ${bias(one.optIdxPutNet, 'puts')} and ${bias(one.optIdxCallNet, 'calls')}.`
    : `At the close of ${day}. ${rows.filter((r) => r !== one).map((r) => `${WHO[r.type]} ${level(r.futIdxLongPct)}`).join(', ')}. Long gains if the index rises, short if it falls.`;
  const options: CardBlock[] = [
    chart('divbars', 250, { unit: '', digits: 0, xLabel: 'Net contracts (bought minus sold)', yLabel: 'Group', legend: ['More bought', 'More sold'], items: rows.flatMap((r) => [{ label: `${WHO[r.type]} calls`, value: r.optIdxCallNet }, { label: `${WHO[r.type]} puts`, value: r.optIdxPutNet }]) }, 'Index options, bought minus sold. Bought calls and sold puts gain from a rise; bought puts and sold calls gain from a fall.'),
  ];
  const cells = (r: Desk) =>
    inOptions
      ? [WHO[r.type], signedCount(r.futIdxNet), signedCount(r.optIdxCallNet), signedCount(r.optIdxPutNet)]
      : [WHO[r.type], level(r.futIdxLongPct), signedCount(r.futIdxNet), signedCount(r.futStkNet)];
  return {
    card: {
      kicker: `Who holds futures and options · ${day}`,
      accent: 'blue',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        ...(inOptions ? [{ type: 'kpis' as const, items: rows.map((r) => ({ label: `${WHO[r.type]} long`, value: level(r.futIdxLongPct), sub: `net ${signedCount(r.futIdxNet)}` })) }] : []),
        futuresBars(rows, day),
        ...(inOptions ? options : []),
        {
          type: 'table',
          title: 'Net contracts by group (long minus short)',
          headers: inOptions ? ['Group', 'Index futures', 'Index calls', 'Index puts'] : ['Group', 'Long share', 'Index futures', 'Stock futures'],
          rows: rows.map((r) => ({ cells: cells(r), highlight: r === one })),
        },
        note(WHO_NOTE),
        ...unread([rest]),
      ],
    },
    summary: `${headline}. ${sub}`,
    sources: [`NSE participant-wise open positions (${date})`],
    pills: [inOptions ? '/partoi' : '/positioning', '/fiidii', '/foban', '/pcr NIFTY', '/vix'],
    _dataDate: date,
  };
}

/** The day a recorded chart was made, read from its caption. */
export const recordedDay = (charts: CardBlock[]): string | null => {
  for (const b of charts) {
    const day = b.type === 'viz' ? /(\d{4}-\d\d-\d\d)\)/.exec(b.caption || '')?.[1] : undefined;
    if (day) return day;
  }
  return null;
};

async function traded(ctx: RunContext): Promise<CardPayload> {
  const rows = desks(ctx);
  const charts = await recordedCharts('partvol', '', ctx);
  const day = recordedDay(charts);
  const held = rows.reduce((a, r) => a + r.totalLong + r.totalShort, 0);
  const share = rows.map((r) => ({ who: WHO[r.type], part: ((r.totalLong + r.totalShort) / held) * 100, r })).sort((a, b) => b.part - a.part);
  const date = ctx.feeds.participantDate;
  const sub = held ? `What is held is who has contracts open. On ${niceDate(date)}: ${share.map((s) => `${s.who} ${level(s.part, 0)}`).join(', ')}.` : '';
  return {
    card: {
      kicker: 'Futures and options trading by group',
      accent: 'saffron',
      headline: 'How much each group traded in futures and options is not updated on this website',
      sub,
      tone: 'warn',
      blocks: [
        ...(held ? [{ type: 'table' as const, title: `Share of open contracts on ${niceDate(date)}`, headers: ['Group', 'Share', 'Long', 'Short'], rows: share.map((s) => ({ cells: [s.who, level(s.part), count(s.r.totalLong), count(s.r.totalShort)] })) }] : []),
        ...(day ? [note(`The last day of trading by group we recorded is ${niceDate(day)}. It is shown below for reference and is not current.`)] : []),
        ...charts,
        note(WHO_NOTE),
      ],
    },
    summary: `The day's trading volume by group is not updated on this website. ${sub}`,
    sources: [`NSE participant-wise open positions (${date})`],
    pills: ['/partoi', '/positioning', '/fiidii', '/oispurts'],
    _dataDate: date,
  };
}

// ─── Ban list ───────────────────────────────────────────────────────────────

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** NSE's "04-JAN-2027" as 2027-01-04. */
function nseDate(s: string): string | null {
  const [, d, m, y] = /^(\d{1,2})-([A-Z]{3})-(\d{4})$/i.exec(s.trim()) ?? [];
  const month = MONTHS.indexOf((m || '').toUpperCase()) + 1;
  return month ? `${y}-${String(month).padStart(2, '0')}-${d.padStart(2, '0')}` : null;
}
const BAN_RULE = 'A stock enters the ban when its open futures and options pass 95% of the limit set for the whole market, and leaves it below 80%. Until then only trades that reduce a position are allowed. Buying and selling the shares themselves goes on as usual.';

const banList = (ctx: RunContext) => {
  const { date, symbols } = ctx.feeds.foBan;
  const iso = nseDate(date || '');
  return { symbols, iso, day: iso ? niceDate(iso) : date || niceDate(ctx.feeds.deliveryDate) };
};

function banTable(symbols: string[], ctx: RunContext): CardBlock {
  const mine = new Set(ctx.watchlist.map((s) => s.toUpperCase()));
  return {
    type: 'table',
    title: `${plural(symbols.length, 'stock')} in the ban`,
    headers: ['Stock', 'Close', 'Day', 'Year'],
    rows: symbols.map((s) => {
      const q = quoteOf(s, ctx);
      const snap = snapOf(s, ctx);
      return { cells: [`${s}${mine.has(s) ? ' · on your watchlist' : ''}`, inr(q?.close ?? snap?.last), pct(q?.chg ?? snap?.r1d), pct(snap?.r1y)], tones: ['', '', toneOf(q?.chg ?? snap?.r1d), toneOf(snap?.r1y)], action: `/quote ${s}`, highlight: mine.has(s) };
    }),
  };
}

async function ban(arg: string, ctx: RunContext): Promise<CardPayload> {
  const { symbols, day } = banList(ctx);
  const { symbols: asked, unknown } = stocksIn(arg, ctx);
  await Promise.all(symbols.slice(0, 20).map((s) => loadHistory(s, ctx)));
  const list = symbols.length ? `${plural(symbols.length, 'stock is', 'stocks are')} in the F&O ban for ${day}: ${symbols.slice(0, 6).join(', ')}${symbols.length > 6 ? ` and ${symbols.length - 6} more` : ''}` : `No stock is in the F&O ban for ${day}`;
  const headline = asked.length ? `${asked[0]} is ${symbols.includes(asked[0]) ? '' : 'not '}in the F&O ban for ${day}` : list;
  return {
    card: {
      kicker: `F&O ban list · ${day}`,
      accent: symbols.length ? 'saffron' : 'green',
      headline,
      sub: asked.length ? `${list}.` : symbols.length ? `No new futures or options positions may be opened in ${symbols.length > 1 ? 'them' : 'it'} that day.` : 'New futures and options positions are allowed in every stock that has them.',
      tone: symbols.length ? 'warn' : 'up',
      blocks: [...unread(asked.length ? [] : unknown), ...(symbols.length ? [banTable(symbols, ctx)] : []), note(BAN_RULE)],
    },
    symbols,
    summary: `${asked.length ? `${headline}. ` : ''}${list}.`,
    _dataDate: ctx.feeds.deliveryDate,
    sources: [`NSE F&O ban list (${day})`],
    pills: [...symbols.slice(0, 2).map((s) => `/quote ${s}`), '/partoi', '/oispurts', '/lotvalue'],
    nothingToday: !symbols.length,
  };
}

async function banRuns(arg: string, ctx: RunContext): Promise<CardPayload> {
  const { symbols, day } = banList(ctx);
  const typed = stocksIn(arg, ctx);
  const asked = typed.symbols.filter((s) => !symbols.includes(s));
  const charts = await recordedCharts('banstreak', '', ctx);
  const recorded = recordedDay(charts);
  const now = symbols.length ? `${symbols.join(', ')} ${symbols.length > 1 ? 'are' : 'is'} in the ban for ${day}` : `No stock is in the ban for ${day}`;
  return {
    card: {
      kicker: 'F&O ban history',
      accent: 'saffron',
      headline: 'How long stocks have been in the F&O ban is not kept on this website',
      sub: `Only the latest list is. ${asked.length ? `${asked.join(', ')} ${asked.length > 1 ? 'are' : 'is'} not in it. ` : ''}${now}.`,
      tone: 'warn',
      blocks: [
        ...(symbols.length ? [banTable(symbols, ctx)] : []),
        ...(recorded ? [note(`We recorded the daily lists once, up to ${niceDate(recorded)}. They are shown below for reference and are not current.`)] : []),
        ...charts,
        note(BAN_RULE),
        ...unread(typed.unknown),
      ],
    },
    summary: `The history of the F&O ban is not kept on this website, only the latest list. ${now}.`,
    _dataDate: ctx.feeds.deliveryDate,
    sources: [`NSE F&O ban list (${day})`],
    pills: ['/foban', '/partoi', '/oispurts'],
    nothingToday: !symbols.length,
  };
}

// ─── Across all underlyings ─────────────────────────────────────────────────

const noFile: CardPayload = { error: 'The options file did not load.', fix: 'Check your connection and try again.' };
/** Smaller than this and one large order moves the figure by half. */
const MIN_OPEN_CR = 100;

async function spurts(arg: string, ctx: RunContext): Promise<CardPayload> {
  const data = await loadChains(ctx);
  if (!data) return noFile;
  const all = Object.entries(data.chains).map(([code, c]) => {
    const rows = c.expiries.flatMap((e) => e.strikes);
    const lot = lotOf(c.expiries[0]);
    const open = rows.reduce((a, s) => a + s[1] + s[4], 0);
    const added = rows.reduce((a, s) => a + s[2] + s[5], 0);
    return { code, open: open / lot, added: added / lot, worth: (open * closeOf(code, data, ctx)) / 1e7, change: open > added ? (added / (open - added)) * 100 : null };
  });
  const known = all.filter((x): x is typeof x & { change: number } => x.change != null);
  const big = known.filter((x) => x.worth >= MIN_OPEN_CR).sort((a, b) => b.change - a.change);
  const q = arg.trim() ? await chainFor('oispurts', arg, ctx) : null;
  const asked = q && !('none' in q) ? known.find((x) => x.code === q.code) : undefined;
  const day = niceDate(data.asOf);
  const rising = big.filter((x) => x.change > 0);
  const top = big[0];
  const line = (x: (typeof big)[number]) => `open ${x.code} options ${x.change >= 0 ? 'grew' : 'shrank'} ${Math.abs(x.change).toFixed(1)}%`;
  const headline = `${asked ? line(asked).replace(/^open/, 'Open') : line(top).replace(/^open/, 'Open')} on ${day}${asked ? '' : `, the most of ${big.length}`}`;
  const ends = [...big.slice(0, 7), ...big.slice(-3)];
  const table = (title: string, rows: typeof big): CardBlock => ({
    type: 'table',
    title,
    headers: ['Name', 'Change', 'Added', 'Open now'],
    rows: rows.map((x) => ({ cells: [x.code, pct(x.change), signedCount(x.added), count(x.open)], action: `/oichange ${x.code}`, highlight: x === asked })),
  });
  return {
    card: {
      kicker: `Change in open options · ${day}`,
      accent: 'violet',
      headline,
      sub: `${rising.length} of ${big.length} names gained open options in the day and ${big.filter((x) => x.change < 0).length} lost some. Names with less than ₹${MIN_OPEN_CR} Cr of open options are left out.`,
      tone: 'blue',
      blocks: [
        ...unread(arg.trim() && !asked ? [arg.trim()] : []),
        chart('netbars', 300, { unit: '%', signed: true, horizontal: true, color: 'saffron', yLabel: 'Name', xLabel: 'Change in open options (%)', items: ends.map((x) => ({ label: x.code, value: r4(x.change), note: `${count(x.open)} open, ${signedCount(x.added)} in the day` })) }, 'The seven largest rises and three largest falls. One colour on purpose: more open contracts is neither good nor bad.'),
        chart('scatter', 250, { xLabel: 'Change in open options (%)', yLabel: 'Shares behind them (₹ crore)', xUnit: '%', yUnit: '', refs: [{ axis: 'x', value: 0, label: 'No change' }], points: big.filter((x) => ctx.panel.stocks[x.code]).sort((a, b) => b.worth - a.worth).slice(0, 14).map((x) => ({ label: x.code, x: r2(x.change), y: Math.round(x.worth), size: Math.round(x.worth), color: x === asked ? 'blue' : 'saffron' })) }, 'The 14 leading stocks with the most open options. To the right, contracts were added in the day. Higher up, more shares stand behind them.'),
        table('Largest rises', big.slice(0, 10)),
        table('Largest falls', big.slice(-5).reverse()),
        note('Counts open calls and puts of the nearest expiry (the nearest three for Nifty and Bank Nifty), at the strikes held. Open futures are not held on this website, so they are not in it.'),
      ],
    },
    summary: `${headline}. ${rising.length} of ${big.length} names gained open options.`,
    sources: [`NSE daily F&O file (${data.asOf})`],
    pills: [`/oichange ${(asked ?? top).code}`, `/optionchain ${(asked ?? top).code}`, '/foban', '/partoi'],
    _dataDate: data.asOf,
  };
}

const LOT_BANDS = [0, 4, 5, 6, 7, 8, 10, Infinity];

async function lots(arg: string, ctx: RunContext): Promise<CardPayload> {
  const data = await loadChains(ctx);
  if (!data) return noFile;
  const q = arg.trim() ? await chainFor('lotvalue', arg, ctx) : null;
  if (q && 'none' in q) return q.none;
  if (q) await loadHistory(q.code, ctx);
  const names: Record<string, string> = { NIFTY: 'Nifty 50', BANKNIFTY: 'Nifty Bank', FINNIFTY: 'Nifty Financial Services', MIDCPNIFTY: 'Nifty Midcap Select' };
  const all = Object.entries(data.chains).map(([code, c]) => {
    const lot = lotOf(c.expiries[0]);
    const close = subjectOf(names[code] || code, ctx)?.series.close.slice(-21) ?? [];
    const swing = close.length > 20 ? mean(dailyReturns(close).map(Math.abs)) * 100 : null;
    const spot = closeOf(code, data, ctx);
    return { code, lot, spot, worth: lot * spot, swing, open: c.expiries[0].callOi + c.expiries[0].putOi, index: Boolean(names[code]) };
  });
  const stocks = all.filter((x) => !x.index).sort((a, b) => a.worth - b.worth);
  const mid = stocks[Math.floor(stocks.length / 2)];
  const one = q && all.find((x) => x.code === q.code)!;
  const day = niceDate(data.asOf);
  const swingText = (x: (typeof all)[number]) => (x.swing == null ? '—' : `±${shortInr((x.worth * x.swing) / 100)}`);
  const unit = one?.index ? 'units' : 'shares';
  const headline = one ? `One ${q.name} lot is worth ${shortInr(one.worth)}: ${count(one.lot)} ${unit} at ${one.index ? '' : '₹'}${num(one.spot)}` : `One stock lot is worth ${shortInr(stocks[0].worth)} to ${shortInr(stocks[stocks.length - 1].worth)}, half of them under ${shortInr(mid.worth)}`;
  const rank = one && !one.index ? stocks.filter((x) => x.worth < one.worth).length : 0;
  const sub = one
    ? `${one.swing == null ? '' : `On a usual day it moves ${swingText(one).replace('±', '')} either way. `}${one.index ? '' : `Larger than the lot of ${rank} of ${stocks.length} stocks. `}Close of ${day}.`
    : `${stocks.length} stocks with futures and options, at the close of ${day}.`;
  const busiest = stocks.filter((x) => x.swing != null).sort((a, b) => b.open * b.spot - a.open * a.spot).slice(0, 14);
  const shown = one && !one.index && !busiest.includes(one) && one.swing != null ? [one, ...busiest] : busiest;
  const row = (x: (typeof all)[number]) => ({ cells: [x.code, count(x.lot), num(x.spot), oneLine(shortInr(x.worth)), oneLine(swingText(x))], action: `/lotvalue ${x.code}`, highlight: x === one });
  const bands = LOT_BANDS.slice(1).map((to, i) => ({ label: to === Infinity ? `₹${LOT_BANDS[i]} L and over` : i === 0 ? `Under ₹${to} L` : `₹${LOT_BANDS[i]}–${to} L`, of: stocks.filter((x) => x.worth / 1e5 >= LOT_BANDS[i] && x.worth / 1e5 < to) }));
  return {
    card: {
      kicker: `Value of one lot · ${day}`,
      accent: 'violet',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        ...(q?.notes ?? []),
        chart('netbars', 244, { unit: '', horizontal: true, color: 'blue', yLabel: 'Value of one lot', xLabel: 'Stocks', items: bands.map((b) => ({ label: b.label, value: b.of.length, note: b.of.slice(0, 5).map((x) => x.code).join(', ') })) }, `How many of the ${stocks.length} stocks have a lot worth that much, in ₹ lakh.`),
        chart('scatter', 270, { xLabel: 'One lot (₹ lakh)', yLabel: 'Usual daily move (%)', xUnit: '', yUnit: '%', xZero: false, sizeLabel: 'Bubble = ₹ moved in a day', points: shown.map((x) => ({ label: x.code, x: r2(x.worth / 1e5), y: r2(x.swing!), size: Math.round((x.worth * x.swing!) / 100), color: x === one ? 'saffron' : 'blue', note: `${count(x.lot)} shares · ${swingText(x)} a day` })) }, `The ${busiest.length} leading stocks with the most open options${one && shown.length > busiest.length ? `, and ${one.code}` : ''}: what a lot is worth, and how much the share usually moves in a day.`),
        { type: 'table', title: 'Stocks with the most open options', headers: ['Stock', 'Lot', 'Close ₹', 'One lot', 'Usual day'], rows: shown.map(row) },
        { type: 'table', title: 'Index lots', headers: ['Index', 'Lot', 'Close', 'One lot', 'Usual day'], rows: all.filter((x) => x.index).sort((a, b) => b.open * b.spot - a.open * a.spot).map(row) },
        note('A lot is the smallest number of shares a contract covers. This is the size of the position, not the money needed: for a future the broker asks for a part of it, and an option buyer pays only the price of the option. Lot sizes are read from the open contracts, which always come in whole lots. The usual day is the average move over the last 20 sessions.'),
      ],
    },
    ...(one && !one.index ? { symbols: [one.code] } : {}),
    summary: `${headline}. ${sub}`,
    sources: [`NSE daily F&O file (${data.asOf})`, 'NSE closing prices'],
    pills: one ? [`/straddle ${one.code}`, `/optionchain ${one.code}`, `/expmove ${one.code}`, '/lotvalue'] : ['/lotvalue RELIANCE', '/lotvalue NIFTY', '/foban', '/oispurts'],
    _dataDate: data.asOf,
  };
}

// ─── Expiry weeks ───────────────────────────────────────────────────────────

/** From September 2025 NSE's monthly contracts end on the last Tuesday; before that, on the last Thursday. */
const TUESDAY_FROM = '2025-09';
const WEEK_MS = 7 * 86_400_000;
const mondayOf = (iso: string) => {
  const t = Date.parse(iso);
  return t - ((new Date(t).getUTCDay() + 6) % 7) * 86_400_000;
};
function lastWeekday(month: string, weekday: number): string {
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
  end.setUTCDate(end.getUTCDate() - ((end.getUTCDay() - weekday + 7) % 7));
  return end.toISOString().slice(0, 10);
}

async function expiryWeeks(arg: string, ctx: RunContext): Promise<CardPayload> {
  const index = arg.trim() ? indexIn(arg, ctx.panel) : 'Nifty 50';
  const found = index ? null : stocksIn(arg, ctx);
  const code = index ?? found?.symbols[0];
  if (code && !index) await loadHistory(code, ctx);
  const s = code ? subjectOf(code, ctx) : null;
  if (!s || s.series.close.length < 120)
    return { error: code ? `There are too few closing prices of ${code} to compare weeks.` : `No index or share matches "${arg.trim()}".`, fix: 'For example /expiryweek NIFTY or /expiryweek SBIN.' };
  const { dates, close } = s.series;
  const weeks = new Map<number, { last: string; close: number }>();
  dates.forEach((d, i) => weeks.set(mondayOf(d), { last: d, close: close[i] }));
  const expiry = new Map([...new Set(dates.map((d) => d.slice(0, 7)))].map((m) => {
    const day = lastWeekday(m, m >= TUESDAY_FROM ? 2 : 4);
    return [mondayOf(day), day] as const;
  }));
  const newest = mondayOf(dates[dates.length - 1]);
  const list = [...weeks].flatMap(([monday, w]) => {
    const before = weeks.get(monday - WEEK_MS);
    const done = monday < newest || new Date(Date.parse(w.last)).getUTCDay() === 5;
    return before && done ? [{ monday, last: w.last, change: (w.close / before.close - 1) * 100, expiry: expiry.get(monday) }] : [];
  });
  const inWeek = list.filter((w) => w.expiry);
  const rest = list.filter((w) => !w.expiry);
  const size = (rows: typeof list) => mean(rows.map((w) => Math.abs(w.change)));
  const change = (rows: typeof list) => mean(rows.map((w) => w.change));
  const rose = (rows: typeof list) => (rows.filter((w) => w.change > 0).length / rows.length) * 100;
  const worst = (rows: typeof list) => rows.reduce((a, b) => (Math.abs(b.change) > Math.abs(a.change) ? b : a));
  const month = (iso: string) => `${niceDate(iso, false).split(' ')[1]} ${iso.slice(2, 4)}`;
  const headline = `${s.name} moved ${size(inWeek).toFixed(2)}% in monthly expiry weeks, against ${size(rest).toFixed(2)}% in other weeks`;
  const sub = `The average size of a week's move, up or down: ${inWeek.length} expiry weeks and ${rest.length} others since ${niceDate(dates[0])}.`;
  return {
    card: {
      kicker: `Monthly expiry weeks · ${s.name} · to ${niceDate(list[list.length - 1].last)}`,
      accent: 'violet',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        ...unread(found?.unknown ?? []),
        chart('slope', 190, { leftLabel: 'Other weeks', rightLabel: 'Expiry weeks', unit: '%', items: [{ label: 'Change', color: 'green', a: r2(change(rest)), b: r2(change(inWeek)), textA: pct(change(rest), 2), textB: pct(change(inWeek), 2) }, { label: 'Size', color: 'blue', a: r2(size(rest)), b: r2(size(inWeek)), textA: level(size(rest), 2), textB: level(size(inWeek), 2) }] }, 'Averages per week. Size ignores whether the week went up or down.'),
        chart('netbars', 304, { unit: '%', signed: true, horizontal: true, yLabel: 'Expiry month', xLabel: "Week's change (%)", items: inWeek.slice(-12).map((w) => ({ label: month(w.expiry!), value: r4(w.change), note: `Week to ${niceDate(w.last)}` })) }, `Change of ${s.name} in each of the last 12 monthly expiry weeks, from the close of the week before.`),
        {
          type: 'table',
          title: 'Expiry weeks against the rest',
          headers: ['Per week', 'Expiry', 'Other'],
          rows: [
            ['Average change', pct(change(inWeek), 2), pct(change(rest), 2)],
            ['Size of move', level(size(inWeek), 2), level(size(rest), 2)],
            ['Weeks that rose', level(rose(inWeek), 0), level(rose(rest), 0)],
            ['Largest move', pct(worst(inWeek).change), pct(worst(rest).change)],
            ['Weeks counted', String(inWeek.length), String(rest.length)],
          ].map((cells) => ({ cells, tones: ['blue'] })),
        },
        note(`Expiry days follow NSE's rule for Nifty and stock contracts: the last Thursday of the month until August 2025 and the last Tuesday since.${index && index !== 'Nifty 50' ? ' Other indices ended on another weekday for part of 2024, which can put a month in the wrong week.' : ''} Highs and lows within the week are not held, only closes.`),
      ],
    },
    ...(s.isIndex ? { _index: s.code } : { symbols: [s.code] }),
    summary: `${headline}. ${sub}`,
    sources: ['NSE closing prices'],
    pills: [`/expiries ${index === 'Nifty 50' ? 'NIFTY' : index === 'Nifty Bank' ? 'BANKNIFTY' : code}`, index === 'Nifty 50' ? '/expiryweek BANKNIFTY' : '/expiryweek NIFTY', '/voldays'],
    _dataDate: dates[dates.length - 1],
  };
}

// ─── India VIX ──────────────────────────────────────────────────────────────

const VIX_NOTE = "India VIX is NSE's own figure, worked out from Nifty option prices: the yearly swing traders expect over the next 30 days. A high VIX means larger moves are expected, in either direction. It is not a forecast of a fall.";
const noVix: CardPayload = { error: 'There are no India VIX closes in the price file.', fix: 'Try /sync.' };

function histogram(values: number[], n: number): { x0: number; x1: number; count: number }[] {
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  const step = (hi - lo) / n || 1;
  return Array.from({ length: n }, (_, i) => ({ x0: r2(lo + i * step), x1: r2(lo + (i + 1) * step), count: values.filter((v) => Math.min(n - 1, Math.floor((v - lo) / step)) === i).length }));
}

async function vix(ctx: RunContext): Promise<CardPayload> {
  const { dates, close } = indexHistory(ctx.panel, 'India VIX');
  const nifty = indexHistory(ctx.panel, 'Nifty 50');
  const start = spanStart(dates, '1Y');
  if (close.length < 2 || start == null) return noVix;
  const year = close.slice(start);
  const now = close[close.length - 1];
  const date = dates[dates.length - 1];
  // NSE's own change for the day, as on every other index card.
  const given = ctx.panel.indices['India VIX'];
  const day = given?.date === date && given.chg != null ? given.chg : (now / close[close.length - 2] - 1) * 100;
  const [lo, hi] = [Math.min(...year), Math.max(...year)];
  const under = (year.filter((v) => v < now).length / year.length) * 100;
  const daily = now / Math.sqrt(252);
  const level50 = nifty.close[nifty.close.length - 1];
  const realised = annualizedVol(dailyReturns(nifty.close.slice(-21)));
  const q = await chainFor('vix', 'NIFTY', ctx);
  const options = 'none' in q ? [] : q.expiries.flatMap((e) => {
    const s = smileOf(q, e);
    const x = straddleOf(e, q.spot);
    return s && x && impliedMove(e, q.spot) != null ? [{ e, atm: s.atm, move: impliedMove(e, q.spot)!, points: (impliedMove(e, q.spot)! * q.spot) / 100, sessions: sessionsBetween(q.asOf, e.expiry, ctx) }] : [];
  });
  const near = options[0];
  const headline = `India VIX closed at ${num(now)} on ${niceDate(date)}, ${pct(day)} on the day`;
  const sub = `Higher than on ${level(under, 0)} of the days in the past year. It implies a usual Nifty day of about ±${daily.toFixed(2)}%, or ${count((level50 * daily) / 100)} points.`;
  return {
    card: {
      kicker: `India VIX · ${niceDate(date)}`,
      accent: 'saffron',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        {
          type: 'kpis',
          items: [
            { label: 'India VIX', value: num(now), change: r2(day), sub: niceDate(date) },
            { label: 'Past year', value: `${num(lo)}–${num(hi)}`, sub: `${level(((now - lo) / (hi - lo)) * 100, 0)} of the way up` },
            { label: 'Implied day', value: `±${daily.toFixed(2)}%`, sub: `±${count((level50 * daily) / 100)} Nifty points` },
            ...(near ? [{ label: `Options to ${shortDate(near.e.expiry)}`, value: `±${near.move.toFixed(2)}%`, sub: `±${count(near.points)} points, ${plural(near.sessions, 'session')}` }] : []),
          ],
        },
        chart('sparkgrid', 190, { cols: 1, yLabel: 'India VIX', xLabel: 'Date', items: [{ label: 'India VIX', t: dates.slice(start), v: year, digits: 2, change: r2((now / year[0] - 1) * 100), changeLabel: '1 year', color: 'saffron' }] }, `Every close of India VIX from ${niceDate(dates[start])} to ${niceDate(date)}.`),
        chart('histogram', 200, { xLabel: 'India VIX at the close', yLabel: 'Days', xUnit: '', bins: histogram(year, 9), markers: [{ x: now, label: `Now ${num(now)}`, color: 'saffron' }, { x: r2(mean(year)), label: `Average ${num(mean(year))}`, color: 'violet' }] }, `How many of the past year's ${year.length} closes fell in each band.`),
        {
          type: 'table',
          title: 'Yearly Nifty swing, by each measure',
          headers: ['Measure', 'Covers', 'A year'],
          rows: [
            { cells: ['India VIX', 'the next 30 days', level(now)], tones: ['blue'], highlight: true },
            ...options.map((o) => ({ cells: [`Options to ${shortDate(o.e.expiry)}`, `${plural(o.sessions, 'session')}, ±${o.move.toFixed(2)}%`, level(o.atm)], tones: ['blue'] })),
            { cells: ['What the Nifty did', 'the last 20 sessions', level(realised)], tones: ['blue'] },
          ],
        },
        note(`${VIX_NOTE} The option rows are worked out here from closing prices.`),
      ],
    },
    summary: `${headline}. ${sub} Its year ran from ${num(lo)} to ${num(hi)}.`,
    sources: [`NSE index closes (${date})`, ...('none' in q ? [] : [`NSE daily F&O file (${q.asOf})`])],
    pills: ['/voldays', '/expmove NIFTY', '/ivterm NIFTY', '/straddle NIFTY'],
    _index: 'India VIX',
    _dataDate: date,
  };
}

const NEXT_MONTH = 21;

function calmAndStorm(ctx: RunContext): CardPayload {
  const v = indexHistory(ctx.panel, 'India VIX');
  const nifty = indexHistory(ctx.panel, 'Nifty 50');
  const at = new Map(nifty.dates.map((d, i) => [d, i]));
  const days = v.dates.flatMap((d, i) => (at.has(d) ? [{ d, vix: v.close[i], i: at.get(d)! }] : []));
  if (days.length < 120) return noVix;
  const sorted = days.map((x) => x.vix).sort((a, b) => a - b);
  const [lo, hi] = [sorted[Math.floor(sorted.length / 4)], sorted[Math.floor((sorted.length * 3) / 4)]];
  const kind = (x: number) => (x < lo ? 0 : x > hi ? 2 : 1);
  const bands: { from: string; to: string; k: number; n: number }[] = [];
  for (const x of days) {
    const last = bands[bands.length - 1];
    if (last?.k === kind(x.vix)) Object.assign(last, { to: x.d, n: last.n + 1 });
    else bands.push({ from: x.d, to: x.d, k: kind(x.vix), n: 1 });
  }
  const NAMES = ['Calm', 'Normal', 'Stormy'];
  const now = days[days.length - 1];
  const spell = bands[bands.length - 1];
  const after = days.flatMap((x) => {
    const next = nifty.close.slice(x.i, x.i + NEXT_MONTH + 1);
    return next.length > NEXT_MONTH ? [{ vix: x.vix, swing: annualizedVol(dailyReturns(next)), change: (next[NEXT_MONTH] / next[0] - 1) * 100 }] : [];
  });
  const byVix = [...after].sort((a, b) => a.vix - b.vix);
  const tenth = Math.floor(byVix.length / 10);
  const steps = Array.from({ length: 10 }, (_, i) => byVix.slice(i * tenth, i === 9 ? undefined : (i + 1) * tenth)).map((g) => ({ x: r2(mean(g.map((p) => p.vix))), swing: r2(mean(g.map((p) => p.swing))) }));
  const tooHigh = (after.filter((p) => p.swing < p.vix).length / after.length) * 100;
  const everyThird = days.filter((_, i) => i % 3 === 0 || i === days.length - 1);
  const rows = NAMES.map((name, k) => {
    const mine = days.filter((x) => kind(x.vix) === k);
    const moves = mine.flatMap((x) => (x.i > 0 ? [Math.abs(nifty.close[x.i] / nifty.close[x.i - 1] - 1) * 100] : []));
    const next = after.filter((p) => kind(p.vix) === k);
    return { cells: [`${name}${k === 0 ? `, under ${num(lo)}` : k === 2 ? `, over ${num(hi)}` : ''}`, String(mine.length), level(mean(moves), 2), next.length ? level(mean(next.map((p) => p.swing))) : '—'], tones: ['blue'], highlight: k === kind(now.vix) };
  });
  const headline = `India VIX is in a ${NAMES[spell.k].toLowerCase()} spell: ${num(now.vix)} on ${niceDate(now.d)}, ${plural(spell.n, 'session')} long`;
  const sub = `Over the past three years a quarter of days were under ${num(lo)} (calm) and a quarter over ${num(hi)} (stormy).`;
  return {
    card: {
      kicker: `Calm and stormy spells · ${niceDate(days[0].d)} to ${niceDate(now.d)}`,
      accent: 'saffron',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        chart('regimeband', 300, { t: everyThird.map((x) => x.d), v: everyThird.map((x) => nifty.close[x.i]), name: 'Nifty 50', unit: '', yLabel: 'Nifty 50', xLabel: 'Date', regimes: [{ label: 'Calm', color: 'blue' }, { label: 'Normal', color: '' }, { label: 'Stormy', color: 'saffron' }], bands: bands.filter((b) => b.n >= 3).map(({ from, to, k }) => ({ from, to, k })), driver: { name: 'India VIX', v: everyThird.map((x) => x.vix), unit: '', lo: r2(lo), hi: r2(hi) } }, 'The Nifty 50 above, shaded in calm and stormy spells of three sessions or more. India VIX below, with the two cut-off lines.'),
        chart('curve', 220, { xLabel: 'India VIX at the close', yLabel: 'Yearly swing of the Nifty (%)', yFmt: 'pct', series: [{ name: 'VIX expected', color: 'saffron', points: steps.map((s) => [s.x, s.x]) }, { name: 'Nifty then did', color: 'blue', points: steps.map((s) => [s.x, s.swing]) }], markers: [{ x: now.vix, label: 'Now' }] }, `Days grouped into ten bands by VIX. The Nifty's swing over the next ${NEXT_MONTH} sessions was smaller than VIX expected ${level(tooHigh, 0)} of the time.`),
        { type: 'table', title: 'The Nifty in each kind of spell', headers: ['Spell', 'Days', 'Usual day', 'Next month'], rows },
        note(`"Usual day" is the average size of the Nifty's move on those days. "Next month" is its yearly swing over the ${NEXT_MONTH} sessions that followed. ${VIX_NOTE}`),
      ],
    },
    summary: `${headline}. ${sub} The Nifty then moved less than VIX expected ${level(tooHigh, 0)} of the time.`,
    sources: [`NSE index closes (${now.d})`],
    pills: ['/vix', '/expiryweek NIFTY', '/expmove NIFTY', '/regime'],
    _index: 'India VIX',
    _dataDate: now.d,
  };
}

/** For cards that are the same whatever is typed: names what was typed and changes nothing. */
const fixedCard = (p: CardPayload, arg: string): CardPayload => (p.card ? { ...p, card: { ...p.card, blocks: [...p.card.blocks, ...unread([arg])] } } : p);

export async function positionsCard(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  if (id === 'partoi' || id === 'positioning') return participants(id, arg, ctx);
  if (id === 'partvol') return fixedCard(await traded(ctx), arg);
  if (id === 'foban') return ban(arg, ctx);
  if (id === 'banstreak') return banRuns(arg, ctx);
  if (id === 'oispurts') return spurts(arg, ctx);
  if (id === 'lotvalue') return lots(arg, ctx);
  if (id === 'expiryweek') return expiryWeeks(arg, ctx);
  const rest = arg.replace(/\b(?:india|vix|nifty|today|now)\b/gi, ' ');
  if (id === 'vix') return fixedCard(await vix(ctx), rest);
  if (id === 'voldays') return fixedCard(calmAndStorm(ctx), rest);
  return null;
}
