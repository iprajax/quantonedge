/** Sums about cash, fund costs and monthly buying. What was not typed is an assumption, and each card says which. */
import { isOwnFigure } from '../../core/personalization';
import type { CardBlock, CardPayload } from '../../types';
import { inr, level, pct, r2, shortInr, toneOf } from '../format';
import { count, needsAmount, niceDate, note, plural, readInputs, readNumbers, snapOf, subjectOf } from '../kit';
import type { RunContext } from '../terminalEngine';
import { xirr } from './fundsNav';
import { chart, oneLine, plain, unread } from './fundsShared';

/** Says which figures the visitor never gave. Empty when every one is their own. */
function exampleNote(figures: (string | false)[], typing: string): CardBlock[] {
  const made = figures.filter(Boolean);
  return made.length ? [note(`Examples, not your figures: ${made.join(', ')}. Save your own in Profile & Notes, or ${typing}.`)] : [];
}
/** Words of the request that are neither a number nor its unit. */
const strayWords = (arg: string, known: RegExp) => arg.replace(/[₹%\d.,+−-]+/g, ' ').replace(/\b(?:rs|inr|rupees?|lakhs?|lacs?|l|crores?|cr|k|thousand|percent|pct|y|yrs?|years?|months?|mo|m|a|per|for|at|of|in|on|and|the|with|month|monthly|year)\b/gi, ' ').replace(known, ' ').replace(/\s+/g, ' ').trim();

// ─── Parking cash ───────────────────────────────────────────────────────────

/** The same yield before tax is used for every choice, so what differs is the tax alone. */
const ASSUMED_YIELD = 7;
const CESS = 1.04;
const LONG_TAX = 12.5;
const SHORT_TAX = 20;
const FREE_GAIN = 125_000;

function cashPark(arg: string, ctx: RunContext): CardPayload {
  const words = /\b(?:tax\s+)?slab\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*%?|(\d+(?:\.\d+)?)\s*%?\s*(?:tax\s+)?slab\b/i.exec(arg);
  const typed: { amount?: number; yield?: number; slab?: number } = readInputs(words ? arg.replace(words[0], ' ') : arg, [['amount', 'amount'], ['yield', 'percent'], ['slab', 'percent']]);
  if (words) typed.slab = Number(words[1] ?? words[2]);
  // One percentage of 15 or more is a tax slab: no safe place for cash pays that.
  else if (typed.slab == null && typed.yield != null && typed.yield >= 15) [typed.slab, typed.yield] = [typed.yield, undefined];
  const amount = typed.amount ?? 1_000_000;
  if (amount <= 0) return needsAmount('/cashpark 10 lakh');
  const before = typed.yield ?? ASSUMED_YIELD;
  const own = typed.slab != null || isOwnFigure(ctx.profile, 'taxSlab');
  const slab = typed.slab ?? (ctx.profile.taxSlab || 30);
  if (before <= 0 || before > 30 || slab < 0 || slab > 45) return { error: 'The yield must be between 0 and 30%, and the tax slab between 0 and 45%.', fix: 'For example /cashpark 10 lakh 6.5% 20%: the amount, the yield before tax, then your slab.' };
  const earned = (amount * before) / 100;
  const row = (label: string, rule: string, tax: number) => ({ label, rule, tax: tax * CESS, kept: earned * (1 - (tax * CESS) / 100), net: before * (1 - (tax * CESS) / 100) });
  const rows = [
    row('Arbitrage, over 1 year', `${LONG_TAX}% + cess`, LONG_TAX),
    row('Arbitrage, under 1 year', `${SHORT_TAX}% + cess`, SHORT_TAX),
    row('Liquid fund', `slab ${slab}% + cess`, slab),
    row('Bank deposit', `slab ${slab}% + cess`, slab),
  ];
  const best = rows.reduce((a, b) => (b.kept > a.kept ? b : a));
  const bank = rows[3];
  const gap = rows[0].kept - bank.kept;
  const headline = `At ${plain(before)}% before tax, ${shortInr(amount)} leaves ${inr(Math.round(rows[0].kept))} a year in an arbitrage fund held over a year, and ${inr(Math.round(bank.kept))} in a bank deposit`;
  const sub = `That is ${level(rows[0].net, 2)} against ${level(bank.net, 2)} after tax in the ${slab}% slab${Math.abs(gap) < 1 ? '' : `: ${inr(Math.round(Math.abs(gap)))} ${gap > 0 ? 'more' : 'less'}`}. The difference is tax alone.`;
  const cash = snapOf('LIQUIDCASE', ctx);
  return {
    card: {
      kicker: `Keeping ${shortInr(amount)} for a year · ${plain(before)}% before tax · ${slab}% slab`,
      accent: 'green',
      headline,
      sub,
      tone: '',
      blocks: [
        chart('bars', 180, { items: rows.map((r) => ({ label: r.label.replace('Arbitrage, over 1 year', 'Arbitrage >1 yr').replace('Arbitrage, under 1 year', 'Arbitrage <1 yr'), value: Math.round(r.kept), highlight: r === best })) }, `Rupees kept after tax from one year at ${plain(before)}% on ${shortInr(amount)}.`),
        { type: 'table', title: 'Tax on each choice', headers: ['Choice', 'Tax rule', 'Tax', 'After tax'], rows: rows.map((r) => ({ cells: [r.label, r.rule, level(r.tax), level(r.net, 2)], highlight: r === best })) },
        note(`${typed.yield == null ? `The ${ASSUMED_YIELD}% yield is an assumption, the same for every choice; real ones differ a little. Type your own after the amount, such as /cashpark 10 lakh 6.5% 20%.` : `The ${plain(before)}% you typed is used for every choice; real yields differ a little.`}${cash?.r1y != null ? ` For comparison, LIQUIDCASE, a fund of overnight loans, gained ${level(cash.r1y)} in the year to ${niceDate(cash.date)}.` : ''}`),
        note(`The first ₹1.25 lakh a year of long-term gains on shares and equity funds is free of tax, and that is not taken off here.${earned <= FREE_GAIN ? ` A gain of ${inr(Math.round(earned))} is below it, so with no other such gains the first row would pay no tax.` : ''} Cess of 4% is added to every rate; surcharge is left out.`),
        note('An arbitrage fund buys shares and sells their futures at the same time, so it earns the gap between the two prices. It can lose a little over a few weeks; a bank deposit cannot.'),
        ...exampleNote([typed.amount == null && shortInr(amount), !own && `the ${slab}% slab`], 'type it after the yield'),
        ...unread([strayWords(words ? arg.replace(words[0], ' ') : arg, /\b(?:cash|park|parking|yield|tax|fd|deposit|liquid|arbitrage)\b/gi)]),
      ],
    },
    summary: `${headline}. ${sub}`,
    sources: ['Arithmetic on the figures shown', 'Income-tax rates for 2026-27'],
    pills: ['/fd 3', '/mfrank arbitrage', '/mfrank liquid', '/etfs cash'],
    _dataDate: ctx.panel.asOf,
  };
}

// ─── The cost of a regular plan ─────────────────────────────────────────────

const ASSUMED_RETURN = 12;
const ASSUMED_GAP = 1;

function costGap(arg: string, ctx: RunContext): CardPayload {
  const typed: { sip?: number; years?: number; back?: number; gap?: number } = readInputs(arg, [['sip', 'amount'], ['years', 'years'], ['back', 'percent'], ['gap', 'percent']]);
  const sip = typed.sip ?? (isOwnFigure(ctx.profile, 'monthlySip') ? ctx.profile.monthlySip : 25_000);
  if (sip <= 0) return needsAmount('/tergap 25000 15');
  const years = Math.round(typed.years ?? 15);
  // A single small figure is the cost gap: no one expects a return of 0.75% a year.
  if (typed.gap == null && typed.back != null && typed.back <= 3) [typed.gap, typed.back] = [typed.back, undefined];
  const back = typed.back ?? ASSUMED_RETURN;
  const gap = typed.gap ?? ASSUMED_GAP;
  if (years < 1 || years > 40 || back <= 0 || back > 30 || gap <= 0 || gap >= back) return { error: 'This works for 1 to 40 years, a return of up to 30% and a cost gap smaller than the return.', fix: 'For example /tergap 25000 15 12% 1%: the SIP, the years, the yearly return, then the cost gap.' };
  /** Paid at the start of each month. */
  const worth = (rate: number, y: number) => {
    const m = rate / 1200;
    return sip * (((1 + m) ** (12 * y) - 1) / m) * (1 + m);
  };
  const at = Array.from({ length: years + 1 }, (_, y) => ({ y, direct: worth(back, y), regular: worth(back - gap, y) }));
  const end = at[years];
  const lost = end.direct - end.regular;
  const marks = [...new Set([5, 10, 15, 20, 25, 30, 35, 40].filter((y) => y < years).concat(years))].slice(-5);
  const headline = `A yearly cost gap of ${plain(gap)} ${gap === 1 ? 'point' : 'points'} takes ${shortInr(lost)} out of ${inr(sip)} a month over ${plural(years, 'year')}`;
  const sub = `${shortInr(end.direct)} in the direct plan at ${plain(back)}% a year against ${shortInr(end.regular)} in the regular plan at ${plain(back - gap)}%: ${level((lost / end.direct) * 100)} less. You pay in ${shortInr(sip * 12 * years)}.`;
  return {
    card: {
      kicker: `Direct against regular plan · ${inr(sip)} a month · ${plural(years, 'year')}`,
      accent: 'saffron',
      headline,
      sub,
      tone: '',
      blocks: [
        chart('balance', 230, { x: 'year', unit: 'inr', xLabel: 'Years of SIP', yLabel: 'Worth (₹)', series: [{ name: 'Direct plan', color: 'blue', points: at.map((p) => [p.y, Math.round(p.direct)]) }, { name: 'Regular plan', color: 'saffron', points: at.map((p) => [p.y, Math.round(p.regular)]) }] }, 'The same SIP in the two plans of one fund. The gap widens every year, because money paid as cost no longer grows.'),
        { type: 'table', title: 'Worth after', headers: ['', 'Direct', 'Regular', 'Gap'], rows: marks.map((y) => ({ cells: [plural(y, 'year'), shortInr(at[y].direct), shortInr(at[y].regular), shortInr(at[y].direct - at[y].regular)], highlight: y === years })) },
        note(`${typed.back == null ? `The ${ASSUMED_RETURN}% yearly return is an assumption` : `The ${plain(back)}% yearly return is the one you typed`}${typed.gap == null ? `${typed.back == null ? ', and so is' : ';'} the gap of ${ASSUMED_GAP} point a year${typed.back == null ? '' : ' is an assumption'}` : ''}. ${typed.back == null || typed.gap == null ? 'Type your own after the years, such as /tergap 25000 15 10% 0.8%. ' : ''}Each fund publishes the yearly cost (expense ratio) of both its plans; the difference between them is the gap. Real returns are not steady, so this is arithmetic and not a forecast.`),
        note('Both plans of a fund hold the same shares or bonds. The regular plan costs more because it pays the distributor or adviser who sold it.'),
        ...exampleNote([typed.sip == null && !isOwnFigure(ctx.profile, 'monthlySip') && `${inr(sip)} a month`, typed.years == null && `${years} years`], 'type them, such as /tergap 10000 20'),
        ...unread([strayWords(arg, /\b(?:sip|ter|gap|return|cost|direct|regular|plan|vs)\b/gi)]),
      ],
    },
    summary: `${headline}. ${sub}`,
    sources: ['Arithmetic on the figures shown'],
    pills: [`/tergap ${sip} ${Math.min(40, years + 10)}`, '/sip', '/amfi', '/mfrank flexi cap'],
    _dataDate: ctx.panel.asOf,
  };
}

// ─── Buying the index every month ───────────────────────────────────────────

function rupeeCost(arg: string, ctx: RunContext): CardPayload {
  const numbers = readNumbers(arg);
  const time = numbers.find((n) => n.kind === 'years');
  const rest = numbers.filter((n) => n !== time && n.kind !== 'percent');
  const amount = rest[0]?.value ?? 10_000;
  if (amount <= 0) return needsAmount('/rupeecost 10000');
  const wanted = Math.round(time ? time.value * 12 : rest[1]?.value ?? 36);
  const s = subjectOf('Nifty 50', ctx)!;
  const { dates, close } = s.series;
  // The history starts in the middle of a month, and that month's first trading day is not in it.
  const firsts = dates.flatMap((d, i) => (i > 0 && d.slice(0, 7) !== dates[i - 1].slice(0, 7) ? [i] : []));
  const months = Math.max(2, Math.min(wanted, firsts.length));
  const buys = firsts.slice(-months);
  const now = close[close.length - 1];
  const end = dates[dates.length - 1];
  const paid = amount * buys.length;
  const units = buys.reduce((u, i) => u + amount / close[i], 0);
  const worth = units * now;
  const average = paid / units;
  const gain = (worth / paid - 1) * 100;
  const lump = (paid / close[buys[0]]) * now;
  const rate = buys.length > 12 ? xirr(buys.map((i) => ({ t: dates[i], v: amount })), end, worth) : null;
  const ahead = worth >= lump ? 'The monthly SIP did better than putting it all in on the first day' : 'Putting it all in on the first day would have done better';
  const days = dates.slice(buys[0]);
  let [bought, spent, next] = [0, 0, 0];
  const line = days.map((t, k) => {
    const i = buys[0] + k;
    if (buys[next] === i) {
      bought += amount / close[i];
      spent += amount;
      next++;
    }
    return { t, worth: Math.round(bought * close[i]), spent, average: r2(spent / bought) };
  });
  const thinned = line.filter((_, k) => k % 5 === 0 || k === line.length - 1);
  const headline = `${inr(amount)} a month into Nifty 50 for ${plural(buys.length, 'month')} bought it at ${count(average)} on average, against ${count(now)} now`;
  const sub = `${shortInr(paid)} paid in is worth ${shortInr(worth)} on ${niceDate(end)}, ${pct(gain)}${rate == null ? '' : ` in all or ${pct(rate)} a year`}. ${ahead}: ${shortInr(lump)}.`;
  return {
    card: {
      kicker: `Monthly buying of Nifty 50 · ${niceDate(dates[buys[0]])} to ${niceDate(end)}`,
      accent: 'blue',
      headline,
      sub,
      tone: toneOf(gain),
      blocks: [
        chart('overlay', 220, { t: thinned.map((x) => x.t), price: days.map((_, k) => close[buys[0] + k]).filter((_, k) => k % 5 === 0 || k === line.length - 1), name: 'Nifty 50', unit: '', yLabel: 'Nifty 50', xLabel: 'Date', lines: [{ name: 'Your average cost', color: 'saffron', v: thinned.map((x) => x.average) }] }, 'Nifty 50, and the average price paid so far. Money is made while the index is above the average.'),
        chart('balance', 210, { x: 'date', unit: 'inr', yLabel: 'Rupees', xLabel: 'Date', series: [{ name: 'Worth', color: 'blue', points: thinned.map((x) => [x.t, x.worth]) }, { name: 'Paid in', color: 'saffron', dashed: true, points: thinned.map((x) => [x.t, x.spent]) }] }, 'What the units were worth, against the money paid in by then.'),
        { type: 'table', title: 'Every month against all at once', headers: ['', 'Paid in', 'Worth now', 'Gain'], rows: [{ cells: ['Every month', oneLine(shortInr(paid)), shortInr(worth), pct(gain)], tones: ['', '', '', toneOf(gain)], highlight: true }, { cells: [`All on ${niceDate(dates[buys[0]])}`, oneLine(shortInr(paid)), shortInr(lump), pct((lump / paid - 1) * 100)], tones: ['', '', '', toneOf(lump - paid)] }] },
        note(`Units are bought at the close of the first trading day of each month. Dividends and fund costs are left out, so a real index fund differs a little.${wanted > months ? ` You asked for ${count(wanted)} months; the closes held here allow ${count(months)}.` : ''}`),
        ...exampleNote([!rest.length && `${inr(amount)} a month`], 'type an amount, such as /rupeecost 5000 24'),
        ...unread([strayWords(arg, /\b(?:sip|nifty|cost|averaging|average|rupee|index)\b/gi)]),
      ],
    },
    summary: `${headline}. ${sub}`,
    sources: ['NSE index closing prices'],
    pills: [`/rupeecost ${amount} 12`, '/mfrank nifty 50 index', '/sip'],
    _dataDate: end,
    _index: 'Nifty 50',
  };
}

export async function sumsCard(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  if (id === 'cashpark') return cashPark(arg, ctx);
  if (id === 'tergap') return costGap(arg, ctx);
  if (id === 'rupeecost') return rupeeCost(arg, ctx);
  return null;
}
