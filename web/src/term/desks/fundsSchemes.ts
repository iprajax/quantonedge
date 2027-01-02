/** One mutual fund, or two: NAV and returns, a past SIP, rolling years, falls from a high. All from the fund's own NAV history. */
import { outsideCallsAllowed } from '../../core/marketRefresher';
import type { CardBlock, CardPayload } from '../../types';
import { inr, level, num, pct, r2, r4, shortInr, toneOf } from '../format';
import { count, daysBetween, niceDate, note, plural } from '../kit';
import { drawdownSeries, median, quantile } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import {
  changeOver, fallsOver, findSchemes, instalments, kindOf, loadNavs, monthsEarlier, onOrBefore, rolling, schemesOf, thin, usualDay, xirr,
  type Found, type Navs, type Scheme,
} from './fundsNav';
import { chart, oneLine, shortDate, unread } from './fundsShared';

const SOURCE = 'AMFI daily NAV list';
const LIVE_SOURCE = 'mfapi.in (AMFI NAV history)';
const PERIOD = /\b(\d+(?:\.\d+)?)\s*(y|yrs?|years?|m|mo|months?)\b/i;
/** "5 years", or "6 months" when it is not a number of whole years. */
const lasting = (years: number) => (Number.isInteger(years) ? plural(years, 'year') : plural(Math.round(years * 12), 'month'));
const typedAs = (years: number) => (Number.isInteger(years) ? `${years}y` : `${Math.round(years * 12)} months`);
const navDay = (s: { nav: number; date: string }) => `${inr(s.nav)} on ${niceDate(s.date)}`;

// ─── Which fund ─────────────────────────────────────────────────────────────

export const schemeTable = (title: string, list: Scheme[], command: (s: Scheme) => string, highlight?: string): CardBlock => ({
  type: 'table',
  title,
  headers: ['Fund', 'NAV', 'Day'],
  rows: list.map((s) => ({ cells: [s.name, inr(s.nav), oneLine(shortDate(s.date))], action: command(s), highlight: s.code === highlight })),
});

interface Inputs {
  words: string;
  amount: number | null;
  years: number | null;
}

/** Takes "10000" and "5y" out of "parag flexi 10000 5y", and leaves the 50 of "nifty 50" and the 250 of "smallcap 250". */
function readFund(text: string): Inputs {
  // "10000 5" is an amount and then a number of years.
  const length = PERIOD.test(text) ? PERIOD : /(?<=\b\d[\d,]{2,}\s+)(\d{1,2})\s*$/;
  const period = length.exec(text);
  let amount: number | null = null;
  const words = text.replace(length, ' ').replace(/([^\s\d]\S*\s+)?(?:₹|rs\.?\s*)?(?<![\w.])(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|l|crores?|cr)?\b(?:\s*(?:a|per)\s+month)?/gi, (all, before = '', digits: string, unit = '') => {
    const value = Number(digits.replace(/,/g, '')) * (/^(?:k|t)/i.test(unit) ? 1e3 : /^l/i.test(unit) ? 1e5 : /^c/i.test(unit) ? 1e7 : 1);
    if (amount != null || value < 100 || (!unit && /^(?:nifty|bse|nse|sensex|next|top|cap|\w+cap|nasdaq|crisil|in)\s*$/i.test(before))) return all;
    amount = value;
    return `${before} `;
  });
  return { words: words.trim(), amount, years: period ? Number(period[1]) / (/^m/i.test(period[2] || '') ? 12 : 1) : null };
}

/** Asks which fund, or says that none matches. */
function askWhich(id: string, typed: string, f: Found, ctx: RunContext, command: (s: Scheme) => string): CardPayload {
  const all = schemesOf(ctx.feeds);
  const list = (f.hits.length ? f.hits : f.near).slice(0, 12);
  const said = `"${typed.trim()}"`;
  const headline = !f.words.length
    ? 'Which mutual fund?'
    : f.hits.length
      ? `${plural(f.hits.length, 'fund')} ${f.hits.length === 1 ? 'matches' : 'match'} ${said}. Which one?`
      : `No direct growth plan matches ${said}`;
  const sub = !f.words.length
    ? `Type part of its name after /${id}. The site holds the NAV of ${count(all.length)} direct growth plans from AMFI's daily list.`
    : f.hits.length
      ? 'Tap a fund, or type more of its name.'
      : f.strange.length
        ? `${f.strange.length === 1 ? 'No fund name has the word' : 'No fund name has the words'} "${f.strange.join('", "')}". Regular plans and most ETFs are not in this list.`
        : 'Each word is in some fund name, but no name has them all. Regular plans and most ETFs are not in this list.';
  return {
    card: {
      kicker: 'Mutual funds · direct growth plans',
      accent: 'blue',
      headline,
      sub,
      tone: f.hits.length || !f.words.length ? '' : 'warn',
      blocks: list.length ? [schemeTable(f.hits.length ? (f.hits.length > list.length ? `${list.length} of ${count(f.hits.length)} that match` : 'Funds that match') : 'Funds with most of these words', list, command)] : [],
    },
    summary: `${headline}${/[.?]$/.test(headline) ? '' : '.'} ${sub}`,
    sources: [SOURCE],
    pills: f.words.length && /\betfs?\b/i.test(typed) ? [`/etfs ${typed.replace(/\betfs?\b/i, '').trim()}`.trim(), '/etfs', '/mfcat'] : [`/${id} parag parikh flexi cap`, `/${id} hdfc mid cap`, '/mfcat'],
    _dataDate: usualDay(all),
  };
}

interface Picked {
  scheme: Scheme;
  /** The other funds the words could have meant. */
  others: Scheme[];
  notes: CardBlock[];
}

/** The one fund the words mean, or a card that asks. `pair` takes the likeliest when several match equally, and says so. */
function pickFund(id: string, typed: string, ctx: RunContext, command: (s: Scheme) => string, pair = false): Picked | { none: CardPayload } {
  const code = /\b\d{6}\b/.exec(typed)?.[0];
  const byCode = code && schemesOf(ctx.feeds).find((s) => s.code === code);
  if (byCode) return { scheme: byCode, others: [], notes: [] };
  const f = findSchemes(typed, ctx.feeds);
  const scheme = f.only ?? (pair && f.hits.length ? f.exact.reduce((a, b) => (Number(b.code) < Number(a.code) ? b : a)) : null);
  if (!scheme) return { none: askWhich(id, typed, f, ctx, command) };
  const regular = f.strange.includes('regular');
  return {
    scheme,
    others: f.hits.filter((s) => s !== scheme),
    notes: [
      ...unread(f.strange.filter((w) => w !== 'regular')),
      ...(regular ? [note('Only direct plans are held here. A regular plan of the same fund holds the same investments but charges more, so its NAV is lower.')] : []),
      ...(f.only ? [] : [note(`${plural(f.exact.length, 'fund')} ${f.exact.length === 1 ? 'fits' : 'fit'} "${typed.trim()}" equally well. This uses ${scheme.name}; add the fund house to choose another.`)]),
    ],
  };
}

/** Why there is no history to work from, with the one NAV the site does hold. `what` is empty when that NAV is half the answer. */
function withoutHistory(what: string, schemes: Scheme[], command: string, notes: CardBlock[] = []): CardPayload {
  const off = !outsideCallsAllowed();
  const missing = `${what} cannot be shown: past NAVs ${off ? 'are switched off' : 'did not load'}`;
  const headline = what ? missing : `NAV ${navDay(schemes[0])}`;
  const why = off
    ? 'The site holds only the latest NAV of each fund. Older ones come from mfapi.in when a card is opened, and outside services are off. Type /web on to allow them.'
    : 'The site holds only the latest NAV of each fund. Older ones come from mfapi.in when a card is opened, and it did not answer. Try again in a moment.';
  return {
    card: {
      kicker: schemes.map((s) => s.name).join(' and '),
      accent: 'saffron',
      headline,
      sub: what ? `Latest NAV: ${schemes.map(navDay).join(' and ')}.` : `Direct growth plan. Its past returns ${off ? 'are switched off' : 'did not load'}.`,
      tone: 'warn',
      blocks: [note(why), ...notes],
    },
    summary: `${headline}. ${schemes.map((s) => `${s.name}: NAV ${navDay(s)}`).join('; ')}. ${why}`,
    sources: [SOURCE],
    pills: [command, ...(off ? ['/web on'] : []), ...schemes.map((s) => `/amfi ${s.name}`)],
    _dataDate: schemes[0].date,
  };
}

const done = (h: Navs, card: NonNullable<CardPayload['card']>, pills: string[]): CardPayload => ({
  card,
  summary: `${card.headline}. ${card.sub}`,
  sources: [LIVE_SOURCE, SOURCE],
  pills,
  _liveSync: true,
  _dataDate: h.dates[h.dates.length - 1],
});

const from = (h: Navs, day: string): Navs => {
  const at = onOrBefore(h.dates, day) ?? 0;
  return { ...h, dates: h.dates.slice(at), nav: h.nav.slice(at) };
};
const lastOf = (h: Navs) => ({ nav: h.nav[h.nav.length - 1], date: h.dates[h.dates.length - 1] });
const yearsHeld = (h: Navs) => daysBetween(h.dates[0], lastOf(h).date) / 365.25;
/** "Parag Parikh" from "Parag Parikh Flexi Cap Fund", for a chart label beside another fund. */
function shortNames(a: string, b: string): [string, string] {
  const cut = (x: string, y: string) => {
    const other = new Set(y.toLowerCase().split(/\s+/));
    const own = x.replace(/\bfund\b/gi, '').split(/\s+/).filter((w) => w && !other.has(w.toLowerCase()));
    return own.slice(0, 3).join(' ') || x;
  };
  return [cut(a, b), cut(b, a)];
}

// ─── One fund ───────────────────────────────────────────────────────────────

const SPANS: [string, number][] = [['1 month', 1], ['3 months', 3], ['6 months', 6], ['1 year', 12], ['3 years', 36], ['5 years', 60]];

function fundCard(h: Navs, s: Scheme | null): CardPayload {
  const now = lastOf(h);
  const held = SPANS.flatMap(([label, months]) => {
    const c = changeOver(h, months);
    return c ? [{ label, c }] : [];
  });
  const year = held.find((x) => x.label === '1 year');
  const whole = (now.nav / h.nav[0] - 1) * 100;
  const five = from(h, monthsEarlier(now.date, 60));
  const shown = thin(five.dates.map((t, i) => ({ t, v: five.nav[i], dd: 0 })));
  const dd = drawdownSeries(five.nav);
  const worst = fallsOver(five, 0)[0];
  const falls = thin(five.dates.map((t, i) => ({ t, v: r2(dd[i]) })), 160, (p) => turns(worst).includes(p.t));
  const kind = h.category.split(' - ').pop() || (s && kindOf(s).kind) || '';
  return done(
    h,
    {
      kicker: h.name,
      accent: (year ? year.c.total : whole) >= 0 ? 'green' : 'red',
      headline: `NAV ${navDay(now)}, ${year ? `${pct(year.c.total)} over one year` : `${pct(whole)} since ${niceDate(h.dates[0])}`}`,
      sub: [h.house, s ? 'direct growth plan' : '', kind].filter(Boolean).join(' · '),
      tone: toneOf(year ? year.c.total : whole),
      blocks: [
        chart('balance', 220, { x: 'date', unit: 'nav', xLabel: 'Date', yLabel: 'NAV (₹)', series: [{ name: 'NAV', color: 'green', points: shown.map((p) => [p.t, p.v]) }] }, `NAV, the price of one unit, from ${niceDate(five.dates[0])} to ${niceDate(now.date)}.`),
        {
          type: 'table',
          title: `Change to ${niceDate(now.date)}`,
          headers: ['Over', 'NAV then', 'Change', 'A year'],
          rows: [
            ...held.map(({ label, c }) => ({ cells: [oneLine(label), `${inr(h.nav[c.start])} on ${oneLine(niceDate(c.from))}`, pct(c.total), c.yearly == null ? '—' : pct(c.yearly)], tones: ['', '', toneOf(c.total), toneOf(c.yearly)], highlight: label === '1 year' })),
            { cells: ['Since start', `${inr(h.nav[0])} on ${oneLine(niceDate(h.dates[0]))}`, pct(whole), yearsHeld(h) > 1 ? pct(((now.nav / h.nav[0]) ** (1 / yearsHeld(h)) - 1) * 100) : '—'], tones: ['', '', toneOf(whole), toneOf(whole)] },
          ],
        },
        ...(worst
          ? [chart('underwater', 190, { t: falls.map((p) => p.t), dd: falls.map((p) => p.v), marks: { peak: worst.high, trough: worst.low, ...(worst.back ? { recovered: worst.back } : {}) }, yLabel: 'Below highest NAV so far (%)', xLabel: 'Date' }, `How far the NAV stood below its highest so far. Deepest: ${pct(worst.pct)} from ${niceDate(worst.high)} to ${niceDate(worst.low)}${worst.back ? `, regained by ${niceDate(worst.back)}` : ', not regained yet'}.`)]
          : []),
        ...(/\b(?:idcw|dividend (?:payout|reinvest))/i.test(h.name) ? [note('This plan pays out part of its gains, and each payout lowers its NAV. So these changes leave out the payouts; the growth plan of the same fund shows the full return.')] : []),
        note('"A year" is the steady yearly rate that gives the same change. NAVs are after the fund\'s costs and before tax.'),
      ],
    },
    [`/mfroll ${h.ask}`, `/mfdd ${h.ask}`, `/sipreal ${h.ask} 10000 5y`, `/fundcompare ${h.ask} vs nifty 50 index`],
  );
}

function sipCard(h: Navs, { amount, years }: Inputs): CardPayload {
  const put = amount ?? 10_000;
  const asked = years ?? 5;
  const now = lastOf(h);
  const wanted = monthsEarlier(now.date, Math.round(asked * 12));
  const first = wanted < h.dates[0] ? h.dates[0] : wanted;
  const s = instalments(h, first, Math.round(asked * 12), put);
  const total = put * s.paid.length;
  const rate = xirr(s.paid, now.date, s.value);
  let units = 0;
  const line = s.paid.map((p, i) => {
    units += p.v / h.nav[p.at];
    return { t: p.t, value: units * h.nav[p.at], paid: put * (i + 1) };
  });
  line.push({ t: now.date, value: s.value, paid: total });
  const byYear = new Map<string, { put: number; worth: number }>();
  for (const p of s.paid) {
    const y = byYear.get(p.t.slice(0, 4)) ?? { put: 0, worth: 0 };
    byYear.set(p.t.slice(0, 4), { put: y.put + p.v, worth: y.worth + (p.v / h.nav[p.at]) * now.nav });
  }
  const gain = (s.value / total - 1) * 100;
  const short = first !== wanted;
  const typed = `${amount == null ? '₹10,000 a month is an example: type another amount after the name.' : ''}${years == null ? ' Five years is the usual length: type 3y or 10y for another.' : ''}`.trim();
  return done(
    h,
    {
      kicker: `SIP in ${h.name}`,
      accent: gain >= 0 ? 'green' : 'red',
      headline: `${inr(put)} a month ${short ? `since ${niceDate(first)}` : `for ${lasting(asked)}`} is now worth ${shortInr(s.value)}`,
      sub: `Put in ${shortInr(total)} in ${plural(s.paid.length, 'instalment')}, ${gain >= 0 ? 'gain' : 'loss'} ${shortInr(Math.abs(s.value - total))} (${pct(gain)})${rate == null ? '' : `, ${pct(rate)} a year on the money while it was invested (XIRR)`}. NAV of ${niceDate(now.date)}.`,
      tone: toneOf(gain),
      blocks: [
        chart('balance', 230, { x: 'date', unit: 'inr', xLabel: 'Date', yLabel: 'Amount (₹)', series: [{ name: 'Value', color: 'green', points: line.map((p) => [p.t, Math.round(p.value)]) }, { name: 'Put in', color: 'muted', dashed: true, points: line.map((p) => [p.t, p.paid]) }] }, 'What the units were worth on each instalment day, against the money put in by then.'),
        chart('groupbars', 200, { unit: '₹', xLabel: 'Year the units were bought', yLabel: 'Amount (₹)', series: ['Put in', 'Worth now'], items: [...byYear].map(([label, y]) => ({ label, values: [Math.round(y.put), Math.round(y.worth)] })) }, 'The instalments paid in each calendar year, and what the units they bought are worth now.'),
        { type: 'stats', items: [{ label: 'First instalment', value: niceDate(s.paid[0].t) }, { label: 'Units held', value: num(s.units) }, { label: 'Average cost a unit', value: inr(total / s.units) }, { label: 'NAV now', value: inr(now.nav) }] },
        ...(short ? [note(`The NAVs start on ${niceDate(h.dates[0])}, so this covers ${plural(s.paid.length, 'instalment')}, not ${lasting(asked)}.`)] : []),
        note(`Each instalment buys units at the NAV of the same day of the month, or the next one published. Exit charges and tax are not taken off.${typed ? ` ${typed}` : ''}`),
      ],
    },
    [`/mfsipx ${h.ask} ${put} 3y`, `/fund ${h.ask}`, `/sipreal ${h.ask} ${put} ${asked === 3 ? 5 : 3}y`, '/tergap 25000 15'],
  );
}

const spread = (rows: { v: number }[]) => {
  const v = rows.map((r) => r.v).sort((a, b) => a - b);
  return { median: median(v), low: quantile(v, 0.25), high: quantile(v, 0.75), worst: v[0], best: v[v.length - 1], lost: (v.filter((x) => x < 0).length / v.length) * 100 };
};

function bands(values: number[], width: number) {
  const lo = Math.floor(Math.min(...values) / width) * width;
  const bins = Array.from({ length: Math.floor((Math.max(...values) - lo) / width) + 1 }, (_, i) => ({ x0: lo + i * width, x1: lo + (i + 1) * width, count: 0, tail: lo + (i + 1) * width <= 0 }));
  for (const v of values) bins[Math.floor((v - lo) / width)].count++;
  return bins;
}

const tooYoung = (h: Navs, needs: string): CardPayload =>
  done(
    h,
    {
      kicker: h.name,
      accent: 'saffron',
      headline: `Too new: ${needs}, and its NAVs start on ${niceDate(h.dates[0])}`,
      sub: `NAV ${navDay(lastOf(h))}, ${pct((lastOf(h).nav / h.nav[0] - 1) * 100)} since the start.`,
      tone: 'warn',
      blocks: [],
    },
    [`/fund ${h.ask}`, '/mfcat'],
  );

function rollingCard(h: Navs): CardPayload {
  const one = rolling(h, 1);
  if (one.length < 20) return tooYoung(h, 'a one-year return needs a year of NAVs');
  const three = rolling(h, 3);
  const y1 = spread(one);
  const y3 = three.length >= 20 ? spread(three) : null;
  const now = one[one.length - 1];
  const at3 = new Map(three.map((r) => [r.t, r.v]));
  const line = thin(one);
  const width = y1.best - y1.worst > 60 ? 10 : 5;
  const row = (label: string, s: typeof y1, last: number) => ({ cells: [label, pct(s.median), `${pct(s.worst)} / ${pct(s.best)}`, level(s.lost, 0), pct(last)], tones: ['', toneOf(s.median), '', '', toneOf(last)] });
  return done(
    h,
    {
      kicker: `${h.name} · returns over every year it has run`,
      accent: y1.lost > 25 ? 'saffron' : 'green',
      headline: `${y1.lost === 0 ? 'None' : level(y1.lost, 0)} of its one-year periods lost money; the middle one returned ${pct(y1.median)}`,
      sub: `${count(one.length)} one-year periods ending ${niceDate(one[0].t)} to ${niceDate(now.t)}. Worst ${pct(y1.worst)}, best ${pct(y1.best)}, latest ${pct(now.v)}.`,
      tone: '',
      blocks: [
        chart('rolling', 240, { t: line.map((r) => r.t), series: [{ name: '1 year', color: 'blue', v: line.map((r) => r2(r.v)) }, ...(y3 ? [{ name: '3 years, % a year', color: 'saffron', v: line.map((r) => (at3.has(r.t) ? r2(at3.get(r.t)!) : null)) }] : [])], unit: '%', yLabel: 'Return (%)', xLabel: 'Period ending', band: { lo: r2(y1.low), hi: r2(y1.high), label: 'Middle half of the one-year returns' } }, 'The return over the year (and three years) that ended on each day.'),
        chart('histogram', 200, { xLabel: 'One-year return (%)', yLabel: 'Periods', xUnit: '', bins: bands(one.map((r) => r.v), width), markers: [{ x: r2(y1.median), label: `Middle ${pct(y1.median)}`, color: 'violet' }, { x: r2(now.v), label: `Latest ${pct(now.v)}`, color: 'saffron' }] }, `How many one-year periods ended in each ${width}-point band.`),
        { type: 'table', title: 'Every period in its history', headers: ['Length', 'Middle', 'Worst / best', 'Lost money', 'Latest'], rows: [row('1 year', y1, now.v), ...(y3 ? [row('3 years, a year', y3, three[three.length - 1].v)] : [])] },
        note('One period starts on each day a NAV was published, so neighbouring periods overlap almost fully. Past NAVs say how the fund behaved, not what it will do.'),
      ],
    },
    [`/mfdd ${h.ask}`, `/fund ${h.ask}`, `/mfvs ${h.ask} vs nifty 50 index`],
  );
}

/** The days a fall's chart must not skip. */
const turns = (f?: { high: string; low: string; back?: string | null }) => (f ? [f.high, f.low, f.back] : []);

function fallsCard(all: Navs): CardPayload {
  const h = from(all, monthsEarlier(lastOf(all).date, 120));
  const now = lastOf(h);
  const falls = fallsOver(h, 5);
  const deepest = fallsOver(h, 0)[0];
  const below = drawdownSeries(h.nav).pop()!;
  const line = thin(h.dates.map((t, i) => ({ t, v: i })), 200, (p) => falls.slice(0, 8).concat(deepest ?? []).some((f) => turns(f).includes(p.t)));
  const dd = drawdownSeries(h.nav);
  const state = below > -0.005 ? 'now at its highest' : `now ${pct(below)} from its highest`;
  if (!deepest) return tooYoung(h, 'there is no fall to measure yet');
  return done(
    h,
    {
      kicker: `${h.name} · falls from a high`,
      accent: 'red',
      headline: `Its deepest fall was ${pct(deepest.pct)}, from ${niceDate(deepest.high)} to ${niceDate(deepest.low)}`,
      sub: `${deepest.back ? `It was back at the old high ${plural(daysBetween(deepest.low, deepest.back), 'day')} after the low` : 'It has not regained the old high'}; ${state} (${niceDate(now.date)}).`,
      tone: 'down',
      blocks: [
        chart('underwater', 230, { t: line.map((p) => p.t), dd: line.map((p) => r2(dd[p.v])), marks: { peak: deepest.high, trough: deepest.low, ...(deepest.back ? { recovered: deepest.back } : {}) }, yLabel: 'Below its highest so far (%)', xLabel: 'Date' }, `How far the NAV stood below its highest so far, ${niceDate(h.dates[0])} to ${niceDate(now.date)}.`),
        ...(falls.length
          ? [
              chart('rankbars', 60 + 24 * Math.min(8, falls.length), { unit: '%', digits: 1, yLabel: 'Month of the low', xLabel: 'Fall from the high (%)', items: falls.slice(0, 8).map((f, i) => ({ rank: i + 1, label: niceDate(f.low).replace(/^\d+ /, ''), value: r4(f.pct), hl: !f.back, note: `High ${niceDate(f.high)}, low ${niceDate(f.low)}, ${f.back ? `regained ${niceDate(f.back)}` : 'not regained yet'}` })) }, 'The deepest falls of more than 5%, by the month of the low.'),
              { type: 'table', title: `${plural(falls.length, 'fall')} of more than 5%${falls.length > 8 ? ', deepest 8' : ''}`, headers: ['Fall', 'High', 'Low', 'Days to regain'], rows: falls.slice(0, 8).map((f) => ({ cells: [pct(f.pct), niceDate(f.high), niceDate(f.low), f.back ? count(daysBetween(f.low, f.back)) : 'not yet'], tones: ['down', '', '', f.back ? '' : 'warn'] })) } as CardBlock,
            ]
          : [note('No fall reached 5% in this history.')]),
        note(`Measured on each day's NAV${h.dates[0] > all.dates[0] ? ', over the last ten years' : ', from its first NAV here'}. Days are calendar days from the low to the first NAV at or above the old high.`),
      ],
    },
    [`/mfroll ${h.ask}`, `/fund ${h.ask}`, `/mfrisk ${kindOf({ name: h.name } as Scheme).kind.toLowerCase()}`],
  );
}

function lumpOrSip(h: Navs, { amount, years }: Inputs): CardPayload {
  const put = amount ?? 10_000;
  const n = Math.round((years ?? 3) * 12);
  const now = lastOf(h);
  const total = put * n;
  const starts: { t: string; lead: number; lump: number; sip: number }[] = [];
  for (let k = 0; ; k++) {
    const first = monthsEarlier(h.dates[0], -k);
    const last = monthsEarlier(first, -n);
    if (last > now.date) break;
    const end = onOrBefore(h.dates, last)!;
    const s = instalments(h, first, n, put, end);
    const lump = (total * h.nav[end]) / h.nav[s.paid[0].at];
    starts.push({ t: s.paid[0].t, lead: (lump / s.value - 1) * 100, lump, sip: s.value });
  }
  const length = lasting(years ?? 3);
  if (starts.length < 2) return tooYoung(h, `comparing ${length} of SIP with a lump sum needs more than ${length} of NAVs`);
  const wins = starts.filter((s) => s.lead > 0).length;
  const sorted = starts.map((s) => s.lead).sort((a, b) => a - b);
  const mid = median(sorted);
  const best = starts.reduce((a, b) => (b.lead > a.lead ? b : a));
  const worst = starts.reduce((a, b) => (b.lead < a.lead ? b : a));
  const last = starts[starts.length - 1];
  const at = onOrBefore(h.dates, last.t)!;
  const end = onOrBefore(h.dates, monthsEarlier(last.t, -n)) ?? h.dates.length - 1;
  const buys = instalments(h, last.t, n, put, end);
  let units = 0;
  const days = buys.paid.map((p, i) => {
    units += p.v / h.nav[p.at];
    return { t: p.t, lump: (total * h.nav[p.at]) / h.nav[at], sip: units * h.nav[p.at], paid: put * (i + 1) };
  });
  days.push({ t: h.dates[end], lump: last.lump, sip: last.sip, paid: total });
  const ahead = wins * 2 >= starts.length;
  return done(
    h,
    {
      kicker: `${h.name} · lump sum or SIP over ${length}`,
      accent: 'blue',
      headline: `The lump sum ended ahead in ${count(wins)} of ${count(starts.length)} start months`,
      sub: `${shortInr(total)} invested at once, against ${inr(put)} a month for ${length}. Middle result: the lump sum ${level(Math.abs(mid))} ${mid >= 0 ? 'ahead' : 'behind'}. NAVs to ${niceDate(now.date)}.`,
      tone: '',
      blocks: [
        chart('rolling', 230, { t: starts.map((s) => s.t), unit: '%', yLabel: 'Lump sum vs SIP (%)', xLabel: 'Month it started', series: [{ name: 'Lump sum vs SIP', v: starts.map((s) => r2(s.lead)) }], fill: { pos: 'blue', neg: 'saffron', posLabel: 'Lump sum ahead', negLabel: 'SIP ahead' } }, `For each start month, how much more or less the lump sum was worth than the SIP after ${length}.`),
        chart('balance', 220, { x: 'date', unit: 'inr', xLabel: 'Date', yLabel: 'Value (₹)', series: [{ name: 'Lump sum', color: 'blue', points: days.map((d) => [d.t, Math.round(d.lump)]) }, { name: 'SIP', color: 'green', points: days.map((d) => [d.t, Math.round(d.sip)]) }, { name: 'Put in by SIP', color: 'muted', dashed: true, points: days.map((d) => [d.t, d.paid]) }] }, `The latest ${length}, from ${niceDate(last.t)}: value of the lump sum and of the SIP.`),
        {
          type: 'verdict',
          title: 'What made the difference',
          badge: `${ahead ? 'Lump sum' : 'SIP'} ahead more often`,
          tone: 'blue',
          summary: 'The lump sum is invested for the whole time, the SIP for about half of it on average. So the lump sum gains more when the NAV rises and loses more when it falls.',
          items: [
            { label: 'Best start for the lump sum', detail: `${niceDate(best.t)}: ${pct(best.lead)}`, tone: 'up' },
            { label: 'Worst start for the lump sum', detail: `${niceDate(worst.t)}: ${pct(worst.lead)}`, tone: toneOf(worst.lead) || 'blue' },
            { label: 'Latest', detail: `${shortInr(last.lump)} against ${shortInr(last.sip)}`, tone: 'blue' },
          ],
        },
        note(`The SIP's waiting money is counted as earning nothing. ${amount == null || years == null ? 'The amount and the length can be typed after the name, such as 5000 5y.' : ''}`.trim()),
      ],
    },
    [`/sipreal ${h.ask} ${put} 5y`, `/mfroll ${h.ask}`, `/fund ${h.ask}`],
  );
}

// ─── Two funds ──────────────────────────────────────────────────────────────

/** Both histories cut down to the days on which each has a NAV. */
function sharedDays(a: Navs, b: Navs): [Navs, Navs] {
  const other = new Map(b.dates.map((t, i) => [t, b.nav[i]]));
  const at = a.dates.flatMap((t, i) => (other.has(t) ? [i] : []));
  const dates = at.map((i) => a.dates[i]);
  return [{ ...a, dates, nav: at.map((i) => a.nav[i]) }, { ...b, dates, nav: dates.map((t) => other.get(t)!) }];
}

function compareCard(a: Navs, b: Navs, years: number, notes: CardBlock[]): CardPayload {
  const pair = sharedDays(a, b);
  const days = pair[0].dates;
  if (days.length < 2) return tooYoung(a.dates[0] > b.dates[0] ? a : b, 'the two funds have no days in common yet');
  const end = days[days.length - 1];
  const wanted = monthsEarlier(end, Math.round(years * 12));
  const runs = pair.map((h) => from(h, wanted));
  const start = runs[0].dates[0];
  const whole = days[0] <= wanted;
  const grown = runs.map((h) => (h.nav[h.nav.length - 1] / h.nav[0]) * 100);
  const [na, nb] = shortNames(a.name, b.name);
  const periods = SPANS.flatMap(([label, months]) => {
    const [x, y] = pair.map((h) => changeOver(h, months));
    return x && y ? [{ label, x: x.total, y: y.total }] : [];
  });
  const led = grown[0] >= grown[1] ? 0 : 1;
  const length = whole ? `over ${lasting(years)}` : `since ${niceDate(start)}`;
  const names = [a.name, b.name];
  return done(
    pair[0],
    {
      kicker: `${a.name} against ${b.name}`,
      accent: 'blue',
      headline: `${names[led]} did better ${length}: ₹100 became ${inr(grown[led])}, against ${inr(grown[1 - led])}`,
      sub: `Both measured from ${niceDate(start)} to ${niceDate(end)}.`,
      tone: '',
      blocks: [
        chart('balance', 230, { x: 'date', unit: 'num', xLabel: 'Date', yLabel: 'Value of ₹100', series: runs.map((h, i) => ({ name: [na, nb][i], color: ['blue', 'saffron'][i], points: thin(h.dates.map((t, k) => [t, r2((h.nav[k] / h.nav[0]) * 100)])) })), marker: { value: 100, label: 'Start = 100' } }, 'What ₹100 put in each fund on the first day was worth, by date.'),
        ...(periods.length > 1
          ? [chart('netbars', 200, { unit: 'pts', signed: true, xLabel: `Period ending ${niceDate(end)}`, yLabel: `${na} ahead by (points)`, items: periods.map((p) => ({ label: p.label.replace(' months', ' mo').replace(' month', ' mo').replace(' years', ' yr').replace(' year', ' yr'), value: r2(p.x - p.y), note: `${na} ${pct(p.x)}, ${nb} ${pct(p.y)}` })) }, `${na}'s change minus ${nb}'s over each period, in percentage points. Below zero, ${nb} did better.`)]
          : []),
        { type: 'table', title: `Change to ${niceDate(end)}`, headers: ['Over', na, nb, 'Gap'], rows: periods.map((p) => ({ cells: [oneLine(p.label), pct(p.x), pct(p.y), oneLine(`${p.x - p.y >= 0 ? '+' : '−'}${Math.abs(p.x - p.y).toFixed(1)} pts`)], tones: ['', toneOf(p.x), toneOf(p.y), ''] })) },
        { type: 'table', title: `Deepest fall from a high, ${niceDate(start)} to ${niceDate(end)}`, headers: ['Fund', 'Fall', 'Low on'], rows: runs.map((h) => { const f = fallsOver(h, 0)[0]; return { cells: [h.name, f ? pct(f.pct) : 'none', f ? oneLine(niceDate(f.low)) : '—'], tones: ['', f ? 'down' : '', ''] }; }) },
        ...(whole ? [] : [note(`The NAVs of ${a.dates[0] > b.dates[0] ? a.name : b.name} start on ${niceDate(start)}, so the comparison starts there and not ${lasting(years)} back.`)]),
        ...notes,
      ],
    },
    [`/mfvs ${a.ask} vs ${b.ask}`, `/fund ${a.ask}`, `/fund ${b.ask}`],
  );
}

/** Return of each calendar year. A year still running, or just begun, is not one yet. */
function calendarYears(h: Navs): Map<string, number> {
  const out = new Map<string, number>();
  const last = lastOf(h).date;
  for (let y = Number(h.dates[0].slice(0, 4)) + 1; `${y}-12-28` <= last; y++) {
    const [s, e] = [onOrBefore(h.dates, `${y - 1}-12-31`), onOrBefore(h.dates, `${y}-12-31`)];
    if (s != null && e != null) out.set(String(y), (h.nav[e] / h.nav[s] - 1) * 100);
  }
  return out;
}

function leadCard(a: Navs, b: Navs, notes: CardBlock[]): CardPayload {
  const [na, nb] = shortNames(a.name, b.name);
  const [sa, sb] = sharedDays(a, b);
  const ya = rolling(sa, 1);
  const yb = rolling(sb, 1);
  const gap = ya.map((r, i) => ({ t: r.t, v: r.v - yb[i].v }));
  if (gap.length < 20) return tooYoung(a.dates[0] > b.dates[0] ? a : b, 'comparing year by year needs more than a year both funds were running');
  const ahead = (gap.filter((g) => g.v > 0).length / gap.length) * 100;
  const led = ahead >= 50 ? 0 : 1;
  const names = [a.name, b.name];
  const mid = quantile(gap.map((g) => g.v).sort((x, y) => x - y), 0.5);
  const [ca, cb] = [calendarYears(a), calendarYears(b)];
  const years = [...ca].flatMap(([y, v]) => (cb.has(y) ? [{ y, x: v, z: cb.get(y)! }] : []));
  const line = thin(gap);
  const now = gap[gap.length - 1];
  const points = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`;
  return done(
    sa,
    {
      kicker: `${a.name} against ${b.name} · year by year`,
      accent: 'blue',
      headline: `${names[led]} was ahead in ${level(led ? 100 - ahead : ahead, 0)} of the one-year periods both funds have`,
      sub: `${count(gap.length)} periods ending ${niceDate(gap[0].t)} to ${niceDate(now.t)}. Middle gap ${points(mid)} points for ${na}, latest ${points(now.v)}.`,
      tone: '',
      blocks: [
        chart('rolling', 230, { t: line.map((g) => g.t), unit: ' pts', yLabel: 'Gap over one year (points)', xLabel: 'Year ending', series: [{ name: `${na} minus ${nb}`, v: line.map((g) => r2(g.v)) }], fill: { pos: 'blue', neg: 'saffron', posLabel: `${na} ahead`, negLabel: `${nb} ahead` } }, `${na}'s return over the past year minus ${nb}'s, for each day, in percentage points.`),
        ...(years.length
          ? [
              chart('yearbars', 200, { unit: ' pts', yLabel: `${na} minus ${nb} (points)`, xLabel: 'Calendar year', items: years.map((r) => ({ label: r.y, value: r2(r.x - r.z) })) }, 'The same gap for each full calendar year.'),
              { type: 'table', title: 'Full calendar years', headers: ['Year', na, nb, 'Gap'], rows: years.reverse().map((r) => ({ cells: [r.y, pct(r.x), pct(r.z), oneLine(`${points(r.x - r.z)} pts`)], tones: ['', toneOf(r.x), toneOf(r.z), ''] })) } as CardBlock,
            ]
          : []),
        note('Only days on which both funds have a NAV are compared. Funds of different kinds carry different risks, so a lead is not proof of a better fund.'),
        ...notes,
      ],
    },
    [`/fundcompare ${a.ask} vs ${b.ask}`, `/mfroll ${a.ask}`, `/mfroll ${b.ask}`],
  );
}

async function twoFunds(id: string, arg: string, ctx: RunContext): Promise<CardPayload> {
  const { years } = readFund(arg);
  const words = arg.replace(PERIOD, ' ').replace(/\b(\d{6})\s+(?=\d{6}\b)/, '$1 vs ');
  const sides = words.split(/\s+(?:vs?\.?|versus|against|or)\s+|\s*,\s*/i).filter((s) => s.trim());
  const command = (k: number) => (s: Scheme) => `/${id} ${sides.map((x, i) => (i === k ? s.name : x)).join(' vs ')}${years ? ` ${typedAs(years)}` : ''}`;
  if (sides.length < 2) {
    const f = findSchemes(words, ctx.feeds);
    const one = f.only?.name ?? 'parag parikh flexi cap';
    const headline = sides.length ? 'Which second fund?' : 'Which two funds?';
    const sub = `Type two names with "vs" between them, such as /${id} ${one} vs nifty 50 index.`;
    return { card: { kicker: 'Mutual funds · direct growth plans', accent: 'blue', headline, sub, tone: '', blocks: [] }, summary: `${headline} ${sub}`, sources: [SOURCE], pills: [`/${id} ${one} vs nifty 50 index`, `/${id} ${one} vs hdfc flexi cap`], _dataDate: ctx.panel.asOf };
  }
  const picks = sides.slice(0, 2).map((side, k) => pickFund(id, side, ctx, command(k), true));
  const unclear = picks.find((p) => 'none' in p);
  if (unclear && 'none' in unclear) return unclear.none;
  const [p, q] = picks as Picked[];
  const notes = [...p.notes, ...q.notes, ...(sides.length > 2 ? [note(`Two funds at a time: ${sides.slice(2).join(', ')} left out.`)] : [])];
  if (p.scheme === q.scheme) return askWhich(id, sides[1], { ...findSchemes(sides[1], ctx.feeds), only: null }, ctx, command(1));
  const [a, b] = await Promise.all([p, q].map(({ scheme }) => loadNavs(scheme.code, scheme)));
  if (!a?.dates.length || !b?.dates.length) return withoutHistory('This comparison', [p.scheme, q.scheme], `/${id} ${arg}`, notes);
  return id === 'mfvs' ? leadCard(a, b, notes) : compareCard(a, b, years ?? 3, notes);
}

// ─── Routing ────────────────────────────────────────────────────────────────

const ONE_FUND: Record<string, { needs: string; card: (h: Navs, input: Inputs, s: Scheme | null) => CardPayload; suffix: (i: Inputs) => string }> = {
  fund: { needs: '', card: (h, _i, s) => fundCard(h, s), suffix: () => '' },
  sipreal: { needs: 'A past SIP', card: (h, i) => sipCard(h, i), suffix: (i) => ` ${i.amount ?? 10000} ${typedAs(i.years ?? 5)}` },
  mfroll: { needs: 'Its return in every past year', card: (h) => rollingCard(h), suffix: () => '' },
  mfdd: { needs: 'The falls of this fund', card: (h) => fallsCard(h), suffix: () => '' },
  mfsipx: { needs: 'A lump sum against a SIP', card: (h, i) => lumpOrSip(h, i), suffix: (i) => ` ${i.amount ?? 10000} ${typedAs(i.years ?? 3)}` },
};

export async function schemeCard(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  if (id === 'fundcompare' || id === 'mfvs') return twoFunds(id, arg, ctx);
  const spec = ONE_FUND[id];
  if (!spec) return null;
  const code = /^\s*(\d{6})\b(?![^a-z]*[a-z]{3})/i.exec(arg.replace(PERIOD, ' '))?.[1];
  const input = readFund(code ? arg.replace(code, ' ') : arg);
  const picked = pickFund(id, code ?? input.words, ctx, (s) => `/${id} ${s.name}${spec.suffix(input)}`);
  // A number that is not in the list can still be a scheme: a payout or regular plan, or one that has closed.
  if ('none' in picked && !code) return picked.none;
  const scheme = 'none' in picked ? null : picked.scheme;
  const h = await loadNavs(code ?? scheme!.code, scheme);
  if (!h?.dates.length) {
    if (scheme) return withoutHistory(spec.needs, [scheme], `/${id} ${arg}`, 'none' in picked ? [] : picked.notes);
    const headline = h ? `No fund has the number ${code}` : `Scheme ${code} is not in AMFI's list of direct growth plans`;
    const sub = h ? 'Neither AMFI\'s daily list nor mfapi.in knows it. Type part of the fund\'s name instead.' : 'Other plans are looked up at mfapi.in, which did not answer or is switched off. Type part of the fund\'s name instead.';
    return { card: { kicker: 'Mutual funds', accent: 'saffron', headline, sub, tone: 'warn', blocks: [] }, summary: `${headline}. ${sub}`, sources: [SOURCE], pills: ['/fund parag parikh flexi cap', '/mfcat'], _dataDate: ctx.panel.asOf };
  }
  const payload = spec.card(h, input, scheme);
  if ('none' in picked) return payload;
  return {
    ...payload,
    card: { ...payload.card!, blocks: [...payload.card!.blocks, ...picked.notes] },
    pills: [...picked.others.slice(0, 2).map((s) => `/${id} ${s.name}${spec.suffix(input)}`), ...(payload.pills || [])],
  };
}
