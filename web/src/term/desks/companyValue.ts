/** What a price is worth against earnings, dividends and a required return. It starts from filed figures; typed ones win, and both are named, as is what is assumed. */
import { indexDaysOf, peMonths } from '../../core/dataFiles';
import { indexHistory } from '../../core/indexHistory';
import { MIN_CLOSES } from '../../core/stockHistory';
import type { CardBlock, CardPayload, TableRow } from '../../types';
import { inr, num, pct, r2 } from '../format';
import { buildTag, CASH_RATE, held, listed, niceDate, note, readInputs, sectorOf, sentence, seriesOf, snapOf } from '../kit';
import { priceOnlyCard } from '../plainCards';
import { dcfValue, impliedGrowth, median } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { historyOf, priceOf, type Asked } from './companyBase';
import { indexYields, paidBy, paidGrowth, PAYOUT_SOURCE, regular, sum } from './companyPayouts';
import { cr, earningsOf, FACTS_SOURCE, figure, isInsurer, nameOfQuarter, onDay, RESULTS_SOURCE, resultsOf, valueOf, versus, type Results, type Valued } from './companyResults';

/** Return asked of shares over cash, % a year: the usual textbook figure for India. Shown as an assumption and replaced by a typed one. */
const SHARE_PREMIUM = 5.5;
const FINAL_GROWTH = 5;
const percent = (v: number) => `${num(v, 1).replace(/\.0$/, '')}%`;
/** "eps 80" and "dividend 12" name rupee amounts; words such as "growth" only say which number is which. */
const plain = (arg: string, sym: string) => arg.replace(sym, ' ').replace(/\b(?:eps|earnings|dividend|dps|div|cash flow|fcf)\s*(?:of|is|=|:)?\s*(?:rs\.?|₹)?\s*(?=\d)/gi, '₹').replace(/\b(\d+(?:\.\d+)?)%?\s*(?:growth|wacc|discount(?: rate)?|return|risk-?free|premium)\b/gi, '$1%');

interface Multiple {
  name: string;
  pe: number;
  date: string;
}
/** P/E of the stock's sector index and of the Nifty 50, as NSE published them for the last session. */
function multiples(sym: string, ctx: RunContext): Multiple[] {
  return [sectorOf(sym, ctx)?.index, 'Nifty 50'].flatMap((name) => {
    const index = name ? ctx.panel.indices[name] : undefined;
    return name && index?.pe ? [{ name, pe: index.pe, date: index.date || ctx.panel.asOf }] : [];
  });
}

// ─── Worth from growth ──────────────────────────────────────────────────────

/** What ₹1 of yearly earnings is worth today: ten years of growth and what follows, cut by the return wanted. */
const worthOf = (growth: number, rate: number) => dcfValue(1, growth / 100, rate / 100, FINAL_GROWTH / 100);

/** From its earnings, what a share is worth and the growth its price counts on. Without any, the earnings its price needs. */
export async function dcfCard({ sym, arg, ctx }: Asked): Promise<CardPayload> {
  const p = priceOf(sym, ctx);
  const v = await valueOf(sym, ctx);
  if (!p || !v) return priceOnlyCard(sym, ctx);
  const filed = await earningsOf(sym, ctx, v);
  const past = snapOf(sym, ctx);
  const typed = readInputs(plain(arg, sym), [['growth', 'percent'], ['rate', 'percent'], ['eps', 'amount']] as const);
  const own = typed.eps && typed.eps > 0 ? typed.eps : null;
  const eps = own ?? filed.found?.eps ?? null;
  const growth = Math.max(-30, Math.min(40, typed.growth ?? 12));
  const rate = Math.max(FINAL_GROWTH + 2, Math.min(30, typed.rate ?? 11.5));
  const limited = [
    typed.growth != null && typed.growth !== growth ? `Growth of ${percent(typed.growth)} is outside what this sum can use (−30% to 40%), so ${percent(growth)} is used.` : '',
    typed.rate != null && typed.rate !== rate ? `A return of ${percent(typed.rate)} is outside what this sum can use (${FINAL_GROWTH + 2}% to 30%), so ${percent(rate)} is used.` : '',
  ].filter(Boolean);
  const assumed = [typed.growth == null && `${percent(growth)} growth`, typed.rate == null && `${percent(rate)} a year wanted`].filter((x): x is string => Boolean(x));
  const cases = [growth - 4, growth, growth + 4].map((g) => ({ g, times: worthOf(g, rate) }));
  const times = cases[1].times;
  const growthFor = (pe: number) => impliedGrowth(1, pe, rate / 100, FINAL_GROWTH / 100);
  const countsOn = (pe: number) => {
    const g = growthFor(pe);
    return `earnings ${g > 59 ? 'growing over 60%' : g < -14 ? 'falling over 14%' : `${g < 0 ? 'falling' : 'growing'} ${Math.abs(g).toFixed(1)}%`} a year`;
  };
  const sector = multiples(sym, ctx)[0];
  const level = eps ?? 1;
  const line = eps ? { name: 'Price', value: p.last } : sector ? { name: `${sector.name.replace(/^Nifty (?!50$)/, '')} P/E`, value: sector.pe } : null;
  const meets = line ? growthFor(line.value / level) : growth;
  const inReach = meets >= -14 && meets <= 59;
  const first = Math.min(growth - 15, inReach ? Math.floor(meets) - 2 : growth);
  const points = Array.from({ length: Math.ceil(Math.max(growth + 15, inReach ? meets + 2 : growth) - first) + 1 }, (_, i) => first + i);
  const headline = eps
    ? `At ${inr(p.last)}, the price of ${sym} counts on ${countsOn(p.last / eps)}`
    : `${sym} at ${inr(p.last)} is worth its price if it earns ${inr(p.last / times)} a share a year`;
  const sub = eps
    ? `With ${percent(growth)} growth and ${percent(rate)} a year wanted, a share earning ${inr(eps)} is worth ${inr(eps * times)}`
    : `With ${percent(growth)} growth and ${percent(rate)} a year wanted, a share is worth ${times.toFixed(1)} times its yearly earnings`;
  const made = assumed.length ? ` Assumed, not known: ${listed(assumed)}.` : '';
  const how = `/dcf ${sym} 10% 12% eps 50 means 10% growth, 12% a year wanted and ₹50 earned a share.`;
  const footballRows = [
    { label: 'Growth ±4', low: r2(level * cases[0].times), high: r2(level * cases[2].times), color: 'blue', note: 'Four points less or more growth' },
    { label: 'Return ±2', low: r2(level * worthOf(growth, rate + 2)), high: r2(level * worthOf(growth, Math.max(FINAL_GROWTH + 1, rate - 2))), color: 'green', note: 'Two points more or less a year wanted' },
    ...(eps && past && past.sessions >= MIN_CLOSES ? [{ label: past.hi52 == null ? `Since ${niceDate(past.since)}` : 'Past year', low: r2(past.lo), high: r2(past.hi), color: 'violet', note: 'Lowest and highest close' }] : []),
  ];
  return {
    card: {
      kicker: `Worth from growth · ${sym} · ${niceDate(p.date)}`,
      accent: 'blue',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        {
          type: 'verdict',
          title: own ? 'From the earnings you typed' : filed.found ? (filed.found.from === 'results' ? 'From its last four quarters' : 'From NSE’s P/E') : 'Its earnings are not known here',
          badge: assumed.length ? 'Has assumptions' : 'Your figures',
          tone: assumed.length || !eps ? 'warn' : 'blue',
          summary: eps
            ? `${inr(p.last)} is ${num(p.last / eps, own ? 1 : 2)} times ${own ? inr(eps) : `what it earned in twelve months, ${filed.found!.text}`}.${!own && filed.care ? ` ${filed.care}` : ''}${made} Change any of them: ${how}${limited.length ? ` ${limited.join(' ')}` : ''}`
            : `${filed.why}. Type the earnings per share you expect to see it from there: ${how}${made}${limited.length ? ` ${limited.join(' ')}` : ''}`,
        },
        {
          type: 'table',
          title: `If you want ${percent(rate)} a year`,
          headers: eps ? ['Growth', 'Worth', 'Against the price'] : ['Growth', 'Times earnings', 'Must earn'],
          rows: cases.map((c, i) => ({ cells: [percent(c.g), eps ? inr(eps * c.times) : c.times.toFixed(1), eps ? pct(((eps * c.times) / p.last - 1) * 100) : inr(p.last / c.times)], highlight: i === 1 })),
        },
        {
          type: 'viz', viz: 'curve', height: 225,
          data: { xLabel: 'Growth for five years (% a year)', yLabel: eps ? 'Worth of a share (₹)' : 'Worth, times earnings', yFmt: eps ? 'price' : 'num', series: [{ name: 'Worth', color: 'blue', points: points.map((g) => [g, r2(level * worthOf(g, rate))]) }, ...(line ? [{ name: line.name, color: 'saffron', points: points.map((g) => [g, r2(line.value)]) }] : [])], markers: [{ x: growth, label: typed.growth == null ? 'Assumed' : 'Yours' }] },
          caption: line ? `${inReach ? 'Where the lines cross is the growth' : 'The lines cross outside this picture. That is the growth'} the ${eps ? 'price' : line.name} counts on: ${countsOn(line.value / level).replace('earnings ', '')}.` : 'More growth, more worth.',
        },
        {
          type: 'viz', viz: 'football', height: 75 + footballRows.length * 32,
          data: { unit: '', ...(line ? { current: r2(line.value), currentLabel: eps ? `Price ${inr(p.last)}` : `${line.name} ${num(line.value, 1)}` } : {}), rows: footballRows },
          caption: eps ? `How far the worth of a share, in ₹, shifts with each figure${footballRows.length > 2 ? ', beside the closes it has really had' : ''}.` : 'How many times its earnings a share is worth, and how far that shifts with each figure.',
        },
        note(`The sum: earnings grow at your rate for five years, ease to ${FINAL_GROWTH}% by year ten and stay there, and each year’s amount is cut by the yearly return you want. All earnings count as cash for shareholders, which flatters a company that must reinvest. It tests assumptions and is not a target price.`),
      ],
    },
    summary: `${headline}. ${sub}.${made}${limited.length ? ` ${limited.join(' ')}` : ''}`,
    sources: ['NSE closing prices', ...(own || !filed.found ? [] : [filed.found.from === 'results' ? RESULTS_SOURCE : FACTS_SOURCE]), ...(!eps && sector ? ['NSE index P/E'] : [])],
    symbols: [sym],
    pills: [`/dcf ${sym} 8% 12%`, `/peband ${sym}`, ...(past && past.sessions >= MIN_CLOSES ? [`/wacc ${sym}`, `/ta ${sym}`] : [`/quote ${sym}`])],
    _dataDate: p.date,
  };
}

// ─── The return shareholders should ask for ─────────────────────────────────

/** Beta against the Nifty 50 over the year before each point, from the returns of the sessions both have. */
function betaPath(sym: string, ctx: RunContext): { dates: string[]; beta: number[]; used: number } | null {
  const s = seriesOf(ctx.panel, sym);
  const nifty = indexHistory(ctx.panel, 'Nifty 50');
  if (!s) return null;
  const on = new Map(nifty.dates.map((d, i) => [d, nifty.close[i]]));
  const days = s.dates.flatMap((d, i) => (on.has(d) ? [{ d, x: on.get(d)!, y: s.close[i] }] : []));
  const moves = days.slice(1).map((p, i) => ({ d: p.d, x: p.x / days[i].x - 1, y: p.y / days[i].y - 1 }));
  const used = Math.min(252, moves.length);
  if (used < 60) return null;
  const at = (end: number) => {
    const part = moves.slice(end - used, end);
    const mx = part.reduce((t, p) => t + p.x, 0) / used;
    const my = part.reduce((t, p) => t + p.y, 0) / used;
    return part.reduce((t, p) => t + (p.x - mx) * (p.y - my), 0) / part.reduce((t, p) => t + (p.x - mx) ** 2, 0);
  };
  const ends = Array.from({ length: moves.length - used + 1 }, (_, i) => used + i).filter((e, i, all) => i % 5 === (all.length - 1) % 5);
  return { dates: ends.map((e) => moves[e - 1].d), beta: ends.map(at), used };
}

/** What a company borrows, from its newest balance sheet, and what that costs a year after tax. `why` says what is missing for a WACC. */
interface Debt { share: number; cost: number; rows: TableRow[] }
function debtOf(r: Results | null | undefined, v: Valued | null): { debt: Debt | null; why: string } {
  if (!r) return { debt: null, why: 'its results are not held here' };
  if (r.last.kind !== 1) return { debt: null, why: isInsurer(r.last) ? 'an insurer runs on premiums, not on loans' : 'borrowing is the raw material of a lender, so its debt is not weighed like that of other companies' };
  const sheet = [...r.run].reverse().find((q) => q.borrowings != null);
  if (!sheet) return { debt: null, why: 'no balance sheet of it is held with its borrowings' };
  if (!v?.worth) return { debt: null, why: 'NSE gives no number of shares for it, so its market value is not known' };
  const owed = figure(sheet, 'borrowings')!;
  const share = (owed / (owed + v.worth)) * 100;
  const day = niceDate(`${Math.floor(sheet.end / 100)}-${String(sheet.end % 100).padStart(2, '0')}-${sheet.end % 100 === 6 || sheet.end % 100 === 9 ? 30 : 31}`);
  const first: TableRow = { cells: ['Share of debt', percent(share), `Borrowings of ${cr(owed)} on ${day}, beside a market value of ${cr(v.worth)}`] };
  if (share < 0.05) return { debt: { share: 0, cost: 0, rows: [first] }, why: '' };
  const q = r.last;
  const [paid, tax, pbt] = [figure(q, 'finance') ?? 0, figure(q, 'tax') ?? 0, figure(q, 'pbt')!];
  const before = ((paid * 12) / q.months / owed) * 100;
  // Interest also covers leases and charges. Beside small borrowings it then says nothing about what a loan costs.
  if (before < 2 || before > 20) return { debt: null, why: `its interest of ${cr(paid)} in ${nameOfQuarter(q)} does not fit its borrowings of ${cr(owed)} (interest also covers leases and charges)` };
  const rate = pbt > 0 && tax > 0 && tax / pbt < 0.5 ? tax / pbt : 0;
  return { debt: { share, cost: before * (1 - rate), rows: [first, { cells: ['Cost of debt', `${(before * (1 - rate)).toFixed(1)}%`, `Interest of ${nameOfQuarter(q)} for a full year ÷ borrowings: ${percent(before)}${rate ? `, less tax of ${percent(rate * 100)}` : ', with no tax to save'}`] }] }, why: '' };
}

export async function waccCard({ sym, arg, ctx }: Asked): Promise<CardPayload> {
  const past = historyOf(sym, 'The beta and cost of capital', ctx);
  if ('card' in past) return past.card;
  const s = past.snap;
  const path = betaPath(sym, ctx);
  if (!path) return { error: `${sym} has ${s.sessions} sessions of prices, and a beta needs at least 60 alongside the Nifty 50.`, fix: `Try /snapshot ${sym}.` };
  const typed = readInputs(plain(arg, sym), [['free', 'percent'], ['premium', 'percent'], ['debt', 'percent'], ['debtCost', 'percent']] as const);
  const free = typed.free ?? CASH_RATE;
  const premium = typed.premium ?? SHARE_PREMIUM;
  const beta = path.beta[path.beta.length - 1];
  const equity = free + beta * premium;
  const own = typed.debt != null && typed.debtCost != null && typed.debt >= 0 && typed.debt <= 100;
  const filed = own ? { debt: { share: typed.debt!, cost: typed.debtCost!, rows: [{ cells: ['Debt', `${percent(typed.debt!)} at ${percent(typed.debtCost!)}`, 'You typed it'] }] }, why: '' } : debtOf(await resultsOf(sym, ctx), await valueOf(sym, ctx));
  const debt: Debt | null = filed.debt;
  const blended = debt && (equity * (100 - debt.share) + debt.cost * debt.share) / 100;
  const made = [typed.free == null && `${percent(free)} on cash`, typed.premium == null && `${percent(premium)} more for holding shares`].filter((x): x is string => Boolean(x));
  const headline = blended == null ? `Cost of equity for ${sym}: ${equity.toFixed(1)}% a year, with a beta of ${beta.toFixed(2)}` : `WACC for ${sym}: ${blended.toFixed(1)}% a year, with a beta of ${beta.toFixed(2)}`;
  const swing = beta >= 1.1 ? 'more than' : beta <= 0.9 ? 'less than' : 'about as much as';
  const sub = `${sym} moves ${swing} the Nifty 50: ${beta.toFixed(2)}% for each 1%, over ${path.used} sessions to ${niceDate(s.date)}`;
  const [lo, hi] = [Math.min(...path.beta), Math.max(...path.beta)];
  return {
    card: {
      kicker: `Cost of capital · ${sym}`,
      accent: 'blue',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        ...(path.beta.length > 8 ? [{ type: 'viz' as const, viz: 'oscillator', height: 205, data: { t: path.dates, line: path.beta.map(r2), name: `Beta of ${sym}`, color: 'blue', min: r2(Math.min(0.8, lo - 0.1)), max: r2(Math.max(1.2, hi + 0.1)), digits: 2, yLabel: 'Beta, year before', xLabel: 'Date', thresholds: [{ value: 1, label: '' }] }, caption: `Each point uses the year before it. The dashed line at 1 is a stock that moves like the Nifty 50. It ranged from ${lo.toFixed(2)} to ${hi.toFixed(2)}.` }] : []),
        {
          type: 'table',
          title: 'How it adds up',
          headers: ['Part', 'Figure', 'Where it is from'],
          rows: [
            { cells: ['Return on cash', percent(free), typed.free == null ? 'Assumed' : 'You typed it'] },
            { cells: ['Extra return asked of shares', percent(premium), typed.premium == null ? 'Assumed' : 'You typed it'] },
            { cells: ['Its beta', beta.toFixed(2), `Daily closes, ${path.used} sessions`] },
            { cells: ['Cost of equity', `${equity.toFixed(1)}%`, `${percent(free)} + ${beta.toFixed(2)} × ${percent(premium)}`], highlight: blended == null },
            ...(debt?.rows || []),
            ...(blended == null ? [] : [{ cells: ['WACC', `${blended.toFixed(1)}%`, debt!.share ? 'The two, weighted' : 'It has next to no debt, so the cost of equity'], highlight: true }]),
          ],
        },
        note(`WACC (weighted average cost of capital) is the yearly return that owners and lenders ask together. ${made.length ? `Assumed, not market figures: ${listed(made)}. ` : ''}${blended == null ? `This is the cost of equity only: ${filed.why}. Type all four to weigh debt in: /wacc ${sym} ${percent(free)} ${percent(premium)} 30% 8% means 30% debt costing 8% after tax.` : own ? 'The cost of debt should be after tax.' : 'The debt is from its filings. Typing four figures replaces it.'}`),
      ],
    },
    summary: `${headline} (${percent(free)} on cash${typed.free == null ? ', assumed' : ''}, ${percent(premium)} extra for shares${typed.premium == null ? ', assumed' : ''}${debt && !own ? `, debt ${percent(debt.share)} of the whole` : ''}). ${sub}.`,
    sources: ['NSE closing prices', 'NSE index closes', ...(debt && !own ? [RESULTS_SOURCE, FACTS_SOURCE] : [])],
    symbols: [sym],
    pills: [`/stockbeta ${sym}`, `/dcf ${sym} 12% ${Math.max(7, Math.round(blended ?? equity))}%`, `/compare ${sym} NIFTY 1y`],
    _dataDate: s.date,
  };
}

// ─── Return from dividends ──────────────────────────────────────────────────

export async function ddmCard({ sym, arg, ctx }: Asked): Promise<CardPayload> {
  const p = priceOf(sym, ctx);
  if (!p) return priceOnlyCard(sym, ctx);
  const typed = readInputs(plain(arg, sym), [['dividend', 'amount'], ['growth', 'percent']] as const);
  const paid = await paidBy(sym, ctx);
  const lately = paid ? sum(regular(paid.last12)) : 0;
  const special = paid ? r2(paid.total12 - lately) : 0;
  const own = typed.dividend != null && typed.dividend > 0;
  const d = own ? typed.dividend! : lately;
  const yields = indexYields(sym, ctx);
  const yieldRows = yields.map((y) => ({ cells: [y.name, `${y.dy.toFixed(2)}%`, niceDate(y.date)] }));
  const base = { sources: [...(own ? [] : [PAYOUT_SOURCE]), 'NSE closing prices', 'NSE index dividend yields'], symbols: [sym], _dataDate: p.date };
  if (!d) {
    const latest = paid?.list[paid.list.length - 1];
    const onBse = ctx.universe?.bySymbol.get(sym)?.ex === 'BSE';
    const headline = onBse ? `The dividends of ${sym} are not on the website, so type them` : paid ? `${sym} paid no ${special ? 'regular ' : ''}dividend in the last 12 months, so there is no return from one` : `The dividends of ${sym} could not be loaded, so type them`;
    return {
      card: {
        kicker: `Return from dividends · ${sym}`,
        accent: 'saffron',
        headline,
        sub: latest ? `The latest was ${inr(latest[3])} a share (${latest[1]}), ex-date ${niceDate(latest[0])}` : `To try a figure: /ddm ${sym} ₹10 6% is ₹10 a share each year, growing 6%`,
        tone: 'warn',
        blocks: [
          ...(yieldRows.length ? [{ type: 'table' as const, title: 'For comparison: dividends as a share of price', headers: ['Index', 'Yield', 'On'], rows: yieldRows }] : []),
          note(`This sum suits companies that pay steadily. With a yearly dividend typed, such as /ddm ${sym} ₹10 6%, it works out the return that the last close of ${inr(p.last)} gives if the dividend keeps growing.${onBse ? ' Dividends here come from NSE’s list, and it trades on the BSE only.' : ''}`),
        ],
      },
      summary: `${headline}.${yields[0] ? ` The ${yields[0].name} yields ${yields[0].dy.toFixed(2)}%.` : ''}`,
      pills: [`/divhistory ${sym}`, `/dcf ${sym}`, `/wacc ${sym}`, '/divleaders'],
      ...base,
    };
  }
  const growth = Math.max(-20, Math.min(20, typed.growth ?? 5));
  const now = (d / p.last) * 100;
  const implied = (g: number) => ((d * (1 + g / 100)) / p.last) * 100 + g;
  const headline = `${sym} at ${inr(p.last)} gives ${implied(growth).toFixed(1)}% a year if a ₹${num(d)} dividend grows ${percent(growth)} for good`;
  const pair = paid && paidGrowth(paid);
  const grew = pair && pair.then.regular > 0 ? `Its regular dividend went from ${inr(pair.then.regular)} in ${pair.then.name} to ${inr(pair.now.regular)} in ${pair.now.name} (${versus(pair.now.regular, pair.then.regular)}): one change, which says little about growth for good.` : '';
  return {
    card: {
      kicker: `Return from dividends · ${sym}`,
      accent: 'blue',
      headline,
      sub: `${now.toFixed(2)}% is the dividend ${own ? 'you typed' : 'of the last 12 months'}, the rest is its growth. Close of ${niceDate(p.date)}`,
      tone: 'blue',
      blocks: [
        { type: 'table', title: 'With other growth rates', headers: ['Growth', 'Return', 'Price for a 12% return'], rows: [growth - 4, growth - 2, growth, growth + 2, growth + 4].map((g) => ({ cells: [`${percent(g)} a year`, `${implied(g).toFixed(1)}%`, g < 12 ? inr((d * (1 + g / 100)) / (0.12 - g / 100)) : '—'], highlight: g === growth })) },
        { type: 'table', title: 'Dividend as a share of price', headers: ['', 'Yield', 'On'], rows: [{ cells: [sym, `${now.toFixed(2)}%`, niceDate(p.date)], highlight: true }, ...yieldRows] },
        note(`${own ? `Your figure: ₹${num(d)} a share each year.${paid?.total12 ? ` It paid ${inr(lately)} in the last 12 months.` : ''}` : `₹${num(d)} a share is what it paid in the last 12 months, by ex-date${special ? `, without the special ${inr(special)}` : ''}.`}${typed.growth == null ? ` Growth of ${percent(growth)} is assumed: type your own, for example /ddm ${sym} ₹${num(d, 0)} 8%.` : typed.growth !== growth ? ' Growth is limited to between −20% and 20%.' : ''}${grew ? ` ${grew}` : ''} The sum (Gordon) is next year’s dividend ÷ price + growth. It suits steady payers only.`),
      ],
    },
    summary: `${headline}. The dividend alone is ${now.toFixed(2)}% of the price.${typed.growth == null ? ` Growth of ${percent(growth)} is assumed.` : ''}`,
    pills: [`/divhistory ${sym}`, `/divgrowth ${sym}`, `/wacc ${sym}`, `/dcf ${sym}`],
    ...base,
  };
}

// ─── P/E and earnings yield ─────────────────────────────────────────────────

interface Past { labels: string[]; own: (number | null)[]; index: string; other: (number | null)[]; seen: { pe: number; date: string }[]; gap: string }
/** P/E at the end of each month since the first one held, with an index beside it. Months without a figure stay empty, and `gap` names them. */
async function pastOf(sym: string, ctx: RunContext): Promise<Past | null> {
  const index = multiples(sym, ctx)[0]?.name ?? 'Nifty 50';
  const [file, days] = await Promise.all([peMonths(buildTag(ctx)), indexDaysOf(index, ctx.panel)]);
  const mine = file?.stocks[sym];
  if (!file || !mine) return null;
  const seen = file.dates.flatMap((date, i) => (mine[i] ? [{ pe: mine[i]!, date }] : []));
  if (!seen.length) return null;
  const months: string[] = [];
  for (let m = file.dates[0].slice(0, 7); m <= file.dates[file.dates.length - 1].slice(0, 7); m = m.endsWith('12') ? `${Number(m.slice(0, 4)) + 1}-01` : `${m.slice(0, 5)}${String(Number(m.slice(5)) + 1).padStart(2, '0')}`) months.push(m);
  const word = (m: string) => niceDate(`${m}-01`).slice(2);
  const own = months.map((m) => seen.find((x) => x.date.startsWith(m))?.pe ?? null);
  const empty = months.filter((m) => !file.dates.some((d) => d.startsWith(m)));
  const none = own.filter((pe, i) => pe == null && !empty.includes(months[i])).length;
  return {
    labels: months.map(word), own, index, seen,
    other: months.map((m) => { const at = days ? days.dates.reduce((last, d, i) => (d.startsWith(m) && days.pe[i] ? i : last), -1) : -1; return at < 0 ? null : days!.pe[at]; }),
    gap: [
      empty.length ? `NSE’s P/E of single stocks is not held for ${word(empty[0])} to ${word(empty[empty.length - 1])}, so those months are empty.` : '',
      none ? `In ${none} other month${none > 1 ? 's' : ''} its list had no P/E for ${sym}.` : '',
    ].filter(Boolean).join(' '),
  };
}

/** P/E, or its inverse the earnings yield, against its own past, its sector index and the Nifty 50. */
export async function multipleCard({ id, sym, arg, ctx }: Asked): Promise<CardPayload> {
  const v = await valueOf(sym, ctx);
  if (!v) return priceOnlyCard(sym, ctx);
  const typed = readInputs(plain(arg, sym), [['eps', 'amount']] as const).eps;
  const { found, why, care, byNse, year } = await earningsOf(sym, ctx, v);
  const isYield = id === 'eyield';
  const of = multiples(sym, ctx);
  const turn = (pe: number) => (isYield ? 100 / pe : pe);
  const show = (pe: number, digits = 1) => (isYield ? `${(100 / pe).toFixed(2)}%` : num(pe, digits));
  const what = isYield ? 'earnings yield' : 'P/E';
  const given = typed && typed > 0 ? typed : null;
  const byResults = year?.owners && year.owners > 0 && v.worth ? v.worth / year.owners : null;
  const own = given ? v.close / given : v.pe ?? byResults;
  const past = await pastOf(sym, ctx);
  const base = { symbols: [sym], _dataDate: v.date };
  const rest = listed(of.map((m) => `${m.name} ${show(m.pe)}`));
  const worth = { label: 'Market value', value: cr(v.worth) };
  if (!own) {
    const latest = past?.seen[past.seen.length - 1];
    const headline = why.startsWith('NSE') ? `${sym} has no P/E on NSE’s list${isYield ? ', so it has no earnings yield here' : ''}` : `${sym} has no ${what} here: ${why.replace(/^It/, 'it')}`;
    return {
      card: {
        kicker: `${sentence(what)} · ${sym}`,
        accent: 'saffron',
        headline,
        sub: latest ? `The last one held is ${show(latest.pe, 2)} on ${niceDate(latest.date)}` : of.length ? `For comparison: ${rest}` : `Close ${inr(v.close)} on ${niceDate(v.date)}`,
        tone: 'warn',
        blocks: [
          { type: 'stats', items: [{ label: `Close, ${niceDate(v.date)}`, value: inr(v.close) }, ...(v.worth ? [worth] : []), ...of.map((m) => ({ label: `${m.name}, ${niceDate(m.date)}`, value: show(m.pe) }))] },
          note(`${sentence(what)} sets the price against a year of profit, so it means nothing for a company that made a loss. NSE’s list leaves those out, and some others too. To try a figure, type the earnings per share you expect: /${id} ${sym} 50 means ₹50 a share.`),
        ],
      },
      summary: `${headline}. ${rest ? `For comparison: ${rest}.` : ''}`,
      sources: [FACTS_SOURCE, 'NSE closing prices', 'NSE index P/E'],
      pills: [...((await resultsOf(sym, ctx)) ? [`/flow ${sym}`, `/qoq ${sym}`] : [`/profile ${sym}`]), `/dcf ${sym}`, '/indexpe'],
      ...base,
    };
  }
  const eps = given ?? byNse ?? found?.eps ?? null;
  const gaps = of.map((m) => `${Math.abs((isYield ? m.pe / own - 1 : own / m.pe - 1) * 100).toFixed(0)}% ${(isYield ? m.pe > own : own > m.pe) ? 'above' : 'below'} the ${m.name}`);
  const headline = `${sym} has ${isYield ? 'an earnings yield' : 'a P/E'} of ${show(own, given ? 1 : 2)}${gaps.length ? `, ${gaps[0]}` : ''}`;
  const held12 = past && past.seen.length >= 6 ? past.seen : null;
  const middle = held12 && median(held12.map((x) => x.pe));
  const [low, high] = held12 ? [held12.reduce((a, b) => (b.pe < a.pe ? b : a)), held12.reduce((a, b) => (b.pe > a.pe ? b : a))] : [null, null];
  const atLevel = (pe: number) => (eps ? inr(eps * pe) : '—');
  const rows: TableRow[] = [
    given ? { cells: [`${sym}, with your figure`, show(own), inr(v.close)], highlight: true } : v.pe ? { cells: [`${sym}, by NSE`, show(v.pe, 2), atLevel(v.pe)], highlight: true } : { cells: [`${sym}, by its results`, show(own, 2), inr(v.close)], highlight: true },
    ...(given && v.pe ? [{ cells: [`${sym}, by NSE`, show(v.pe, 2), ''] }] : []),
    ...(byResults && (given || v.pe) ? [{ cells: [`${sym}, by its last four quarters`, show(byResults, 2), ''] }] : []),
    ...(middle ? [{ cells: [`Middle of its ${held12!.length} months held`, show(middle), atLevel(middle)] }] : []),
    ...of.map((m) => ({ cells: [m.name, show(m.pe), atLevel(m.pe)] })),
  ];
  // One month with next to no profit gives a P/E of thousands, which would flatten every other bar.
  const limit = held12 && !isYield ? Math.max(60, 5 * middle!) : Infinity;
  const drawn = past && past.seen.some((x) => x.pe <= limit) ? past : null;
  const cutOff = past ? past.seen.filter((x) => x.pe > limit) : [];
  const range = (pes: (number | null)[]) => { const k = held(pes); return k.length ? [Math.min(...k), Math.max(...k)] : null; };
  const past1y = snapOf(sym, ctx);
  const indexRange = past && range(past.other);
  const football = !isYield && eps && held12
    ? [
        { label: 'Its own P/E', low: r2(eps * low!.pe), mid: r2(eps * middle!), high: r2(eps * Math.min(high!.pe, limit)), color: 'blue', note: `${num(low!.pe, 1)} to ${num(Math.min(high!.pe, limit), 1)} times` },
        ...(indexRange ? [{ label: past!.index.replace(/^Nifty (?!50$)/, ''), low: r2(eps * indexRange[0]), high: r2(eps * indexRange[1]), color: 'green', note: `${num(indexRange[0], 1)} to ${num(indexRange[1], 1)} times` }] : []),
        ...(past1y && past1y.sessions >= MIN_CLOSES ? [{ label: past1y.hi52 == null ? `Since ${niceDate(past1y.since)}` : 'Past year', low: r2(past1y.lo), high: r2(past1y.hi), color: 'violet', note: 'Lowest and highest close' }] : []),
      ]
    : null;
  const blocks: CardBlock[] = [
    { type: 'table', title: isYield ? 'A year’s earnings as a share of the price' : 'Price for each rupee of a year’s earnings', headers: ['', isYield ? 'Yield' : 'P/E', `${sym} at that level`], rows },
    ...(drawn
      ? [{
          type: 'viz' as const, viz: 'combo', height: 235,
          data: { unit: isYield ? '%' : '', yLabel: isYield ? 'Earnings yield (%)' : 'P/E', xLabel: 'Month', bars: [sym], barColors: ['blue'], lineUnit: isYield ? '%' : '', lineSigned: false, sameAxis: true, lines: [drawn.index], lineColors: ['saffron'], items: drawn.labels.map((label, i) => ({ label, bars: [drawn.own[i] && drawn.own[i]! <= limit ? r2(turn(drawn.own[i]!)) : null], lines: [drawn.other[i] ? r2(turn(drawn.other[i]!)) : null] })) },
          caption: `NSE’s P/E of ${sym}${isYield ? ', turned into a yield,' : ''} on the last session read of each month (bars), and the ${drawn.index} (line). ${drawn.gap}${cutOff.length ? ` Not drawn, because it is far above the rest: ${listed(cutOff.slice(0, 3).map((x) => `${num(x.pe, 0)} on ${niceDate(x.date)}`))}${cutOff.length > 3 ? ' and more' : ''}.` : ''}`,
        }]
      : []),
    ...(football ? [{ type: 'viz' as const, viz: 'football', height: 75 + football.length * 32, data: { unit: '', current: r2(v.close), currentLabel: `Price ${inr(v.close)}`, rows: football }, caption: `What a share would cost at the P/E levels of the past, with today’s earnings of ${inr(eps)} a share.` }] : []),
    { type: 'stats', items: [...(v.worth ? [worth] : []), ...(eps ? [{ label: 'Earnings a share, 12 months', value: inr(eps) }] : []), ...(low && high ? (isYield ? [high, low] : [low, high]).map((x, i) => ({ label: `${i ? 'Highest' : 'Lowest'} held, ${niceDate(x.date)}`, value: show(x.pe) })) : []), ...(isYield ? [{ label: 'Return on cash, as used on this site', value: percent(CASH_RATE) }] : [])] },
    note(`${given ? `₹${num(given)} a share is the figure you typed. ` : v.pe ? `The P/E is NSE’s own, ${onDay(v.peOn)}${v.peAdjusted && v.peAdjusted !== v.pe ? `; NSE’s adjusted P/E is ${num(v.peAdjusted)}` : ''}. ` : ''}${byResults ? `By its last four quarters: a market value of ${cr(v.worth)} ÷ ${cr(year!.owners)} earned for shareholders from ${year!.from}. ` : given ? '' : 'The same sum from its own filings needs four quarters in a row, which are not held. '}${!given && care ? `${care} ` : ''}The third column is the price ${sym} would have at each level. It is a comparison, not a target: a sector’s P/E is pulled by its largest stocks, and a stock can deserve more or less.`),
  ];
  return {
    card: {
      kicker: `${sentence(what)} · ${sym}`,
      accent: 'blue',
      headline,
      sub: given ? `${inr(v.close)} on ${niceDate(v.date)}, with the ₹${num(given)} a share you typed` : `${v.pe ? `NSE’s figure ${onDay(v.peOn)}` : 'From its last four quarters'}, at a close of ${inr(v.close)}${middle ? `. The middle of its ${held12!.length} months held is ${show(middle)}` : ''}`,
      tone: 'blue',
      blocks,
    },
    summary: given ? `${headline}: ${inr(v.close)} on ${niceDate(v.date)} ÷ ₹${num(given)} of earnings a share, as typed.${rest ? ` ${rest}.` : ''}` : `${headline}, ${v.pe ? `by NSE ${onDay(v.peOn)}` : `from ${year!.from}`}.${middle ? ` The middle of the ${held12!.length} months held since ${niceDate(held12![0].date)} is ${show(middle)}.` : ''}${rest ? ` ${rest}.` : ''}`,
    sources: [FACTS_SOURCE, 'NSE closing prices', 'NSE index P/E', ...(byResults ? [RESULTS_SOURCE] : [])],
    pills: [`/${isYield ? 'peband' : 'eyield'} ${sym}${given ? ` ₹${num(given, 0)}` : ''}`, `/dcf ${sym}${given ? ` 10% 12% ₹${num(given, 0)}` : ''}`, `/epstrend ${sym}`, `/peers ${sym}`, '/indexpe'],
    ...base,
  };
}
