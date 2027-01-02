/** What a price is worth against earnings, dividends and a required return. The website has no company accounts, so those figures are typed or marked as assumed. */
import { indexHistory } from '../../core/indexHistory';
import { MIN_CLOSES } from '../../core/stockHistory';
import type { CardPayload } from '../../types';
import { inr, num, pct, r2 } from '../format';
import { CASH_RATE, listed, niceDate, note, readInputs, sectorOf, seriesOf, snapOf, type Snap } from '../kit';
import { missingBlock } from '../notOnWeb';
import { priceOnlyCard } from '../plainCards';
import { dcfValue, impliedGrowth } from '../quantMath';
import { recordedFile } from '../recorded';
import type { RunContext } from '../terminalEngine';
import { historyOf, type Asked } from './companyBase';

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

/** With its earnings typed, what a share is worth and the growth its price counts on. Without them, the earnings its price needs. */
export function dcfCard({ sym, arg, ctx }: Asked): CardPayload {
  const p = priceOf(sym, ctx);
  if (!p) return priceOnlyCard(sym, ctx);
  const past = snapOf(sym, ctx);
  const typed = readInputs(plain(arg, sym), [['growth', 'percent'], ['rate', 'percent'], ['eps', 'amount']] as const);
  const eps = typed.eps && typed.eps > 0 ? typed.eps : null;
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
          title: eps ? 'From the earnings you typed' : 'Check that against what it really earns',
          badge: assumed.length ? 'Has assumptions' : 'Your figures',
          tone: assumed.length || !eps ? 'warn' : 'blue',
          summary: eps
            ? `${inr(p.last)} is ${num(p.last / eps, 1)} times ${inr(eps)}.${made} Change any of them: ${how}${limited.length ? ` ${limited.join(' ')}` : ''}`
            : `Company accounts are not on the website. Take its earnings per share for the past 12 months from its results and type them: ${how}${made}${limited.length ? ` ${limited.join(' ')}` : ''}`,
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
    sources: ['NSE closing prices', ...(sector ? ['NSE index P/E'] : [])],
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

export function waccCard({ sym, arg, ctx }: Asked): CardPayload {
  const held = historyOf(sym, 'The beta and cost of capital', ctx);
  if ('card' in held) return held.card;
  const s = held.snap;
  const path = betaPath(sym, ctx);
  if (!path) return { error: `${sym} has ${s.sessions} sessions of prices, and a beta needs at least 60 alongside the Nifty 50.`, fix: `Try /snapshot ${sym}.` };
  const typed = readInputs(plain(arg, sym), [['free', 'percent'], ['premium', 'percent'], ['debt', 'percent'], ['debtCost', 'percent']] as const);
  const free = typed.free ?? CASH_RATE;
  const premium = typed.premium ?? SHARE_PREMIUM;
  const beta = path.beta[path.beta.length - 1];
  const equity = free + beta * premium;
  const debt = typed.debt != null && typed.debtCost != null && typed.debt >= 0 && typed.debt <= 100 ? typed.debt : null;
  const blended = debt == null ? null : (equity * (100 - debt) + typed.debtCost! * debt) / 100;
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
            ...(blended == null ? [] : [{ cells: ['Debt', `${percent(debt!)} at ${percent(typed.debtCost!)}`, 'You typed it'] }, { cells: ['WACC', `${blended.toFixed(1)}%`, 'The two, weighted'], highlight: true }]),
          ],
        },
        note(`${made.length ? `Assumed, not market figures: ${listed(made)}. ` : ''}${blended == null ? `A full WACC also needs the company’s debt, which is not on the website. Type all four: /wacc ${sym} ${percent(free)} ${percent(premium)} 30% 8% means 30% debt costing 8% after tax.` : 'The cost of debt should be after tax.'}`),
      ],
    },
    summary: `${headline} (${percent(free)} on cash${typed.free == null ? ', assumed' : ''}, ${percent(premium)} extra for shares${typed.premium == null ? ', assumed' : ''}). ${sub}.`,
    sources: ['NSE closing prices', 'NSE index closes'],
    symbols: [sym],
    pills: [`/stockbeta ${sym}`, `/dcf ${sym} 12% ${Math.max(7, Math.round(equity))}%`, `/compare ${sym} NIFTY 1y`],
    _dataDate: s.date,
  };
}

// ─── Dividends, P/E and earnings yield from a typed figure ──────────────────

const usable = (sym: string, ctx: RunContext): Snap | null => { const s = snapOf(sym, ctx); return s && s.sessions >= MIN_CLOSES ? s : null; };
/** A price is all these need, so a stock with no history can be answered too. */
function priceOf(sym: string, ctx: RunContext): { last: number; date: string } | null {
  const s = usable(sym, ctx);
  if (s) return { last: s.last, date: s.date };
  const u = ctx.universe?.bySymbol.get(sym);
  return u && u.close > 0 ? { last: u.close, date: (u.ex === 'BSE' && ctx.universe!.bseDate) || ctx.universe!.asOf } : null;
}

export function ddmCard({ id, sym, arg, ctx }: Asked): CardPayload {
  const p = priceOf(sym, ctx);
  if (!p) return priceOnlyCard(sym, ctx);
  const typed = readInputs(plain(arg, sym), [['dividend', 'amount'], ['growth', 'percent']] as const);
  const index = sectorOf(sym, ctx)?.index;
  const yields = [index, 'Nifty 50'].flatMap((name) => { const e = name ? ctx.panel.indices[name] : undefined; return name && e?.dy ? [{ name, dy: e.dy, date: e.date || ctx.panel.asOf }] : []; });
  const yieldRows = yields.map((y) => ({ cells: [y.name, `${y.dy.toFixed(2)}%`, niceDate(y.date)] }));
  const base = { sources: ['NSE closing prices', 'NSE index dividend yields'], symbols: [sym], pills: [`/ddm ${sym} ₹${Math.max(1, Math.round(p.last * 0.015))} 6%`, `/wacc ${sym}`, `/dcf ${sym}`], _dataDate: p.date };
  if (!(typed.dividend && typed.dividend > 0)) {
    const older = recordedFile(id, sym, ctx);
    const headline = older ? `The dividends of ${sym} are here only as an older recording, so type the latest` : `The dividends of ${sym} are not on the website, so type them`;
    return {
      card: {
        kicker: `Return from dividends · ${sym}`,
        accent: 'saffron',
        headline,
        sub: `For example /ddm ${sym} ₹10 6%: ₹10 a share each year, growing 6%`,
        tone: 'warn',
        blocks: [
          missingBlock(older ? 'Only an older recording' : 'Not on the website', `${older ? 'The dated charts below are from that recording. ' : ''}With its yearly dividend per share, this card works out the return that the last close of ${inr(p.last)} gives if the dividend keeps growing. The company’s results or its NSE page have the figure.`),
          ...(yieldRows.length ? [{ type: 'table' as const, title: 'For comparison: dividends as a share of price', headers: ['Index', 'Yield', 'On'], rows: yieldRows }] : []),
        ],
      },
      summary: `${headline}: /ddm ${sym} ₹10 6% means ₹10 a share each year, growing 6%.${yields[0] ? ` The ${yields[0].name} yields ${yields[0].dy.toFixed(2)}%.` : ''}`,
      ...base,
    };
  }
  const d = typed.dividend;
  const growth = Math.max(-20, Math.min(20, typed.growth ?? 5));
  const now = (d / p.last) * 100;
  const implied = (g: number) => ((d * (1 + g / 100)) / p.last) * 100 + g;
  const headline = `${sym} at ${inr(p.last)} gives ${implied(growth).toFixed(1)}% a year if a ₹${num(d)} dividend grows ${percent(growth)} for good`;
  return {
    card: {
      kicker: `Return from dividends · ${sym}`,
      accent: 'blue',
      headline,
      sub: `${now.toFixed(2)}% is the dividend today, the rest is its growth. Close of ${niceDate(p.date)}`,
      tone: 'blue',
      blocks: [
        { type: 'table', title: 'With other growth rates', headers: ['Growth', 'Return', 'Price for a 12% return'], rows: [growth - 4, growth - 2, growth, growth + 2, growth + 4].map((g) => ({ cells: [`${percent(g)} a year`, `${implied(g).toFixed(1)}%`, g < 12 ? inr((d * (1 + g / 100)) / (0.12 - g / 100)) : '—'], highlight: g === growth })) },
        { type: 'table', title: 'Dividend as a share of price', headers: ['', 'Yield', 'On'], rows: [{ cells: [sym, `${now.toFixed(2)}%`, niceDate(p.date)], highlight: true }, ...yieldRows] },
        note(`Your figure: ₹${num(d)} a share each year.${typed.growth == null ? ` Growth of ${percent(growth)} is assumed: type your own, for example /ddm ${sym} ₹${num(d, 0)} 8%.` : typed.growth !== growth ? ` Growth is limited to between −20% and 20%.` : ''} The sum (Gordon) is next year’s dividend ÷ price + growth. It suits steady payers only.`),
      ],
    },
    summary: `${headline}. The dividend alone is ${now.toFixed(2)}% of the price.`,
    ...base,
  };
}

/** P/E, or its inverse the earnings yield, against the sector index and the Nifty 50. */
export function multipleCard({ id, sym, arg, ctx }: Asked): CardPayload {
  const p = priceOf(sym, ctx);
  if (!p) return priceOnlyCard(sym, ctx);
  const eps = readInputs(plain(arg, sym), [['eps', 'amount']] as const).eps;
  const isYield = id === 'eyield';
  const of = multiples(sym, ctx);
  const asYield = (pe: number) => `${(100 / pe).toFixed(2)}%`;
  const show = (pe: number) => (isYield ? asYield(pe) : num(pe, 1));
  const what = isYield ? 'earnings yield' : 'P/E';
  const rest = listed(of.map((m) => `${m.name} ${show(m.pe)}`));
  const rows = of.map((m) => ({ cells: [m.name, show(m.pe), eps && eps > 0 ? inr(eps * m.pe) : '—', niceDate(m.date)] }));
  const head = ['', isYield ? 'Yield' : 'P/E', `${sym} at that level`, 'On'];
  const base = { sources: ['NSE closing prices', 'NSE index P/E'], symbols: [sym], _dataDate: p.date };
  if (!(eps && eps > 0)) {
    const older = recordedFile(id, sym, ctx);
    const headline = older ? `The earnings of ${sym} are here only as an older recording, so its ${what} today is not known` : `The earnings of ${sym} are not on the website, so its ${what} is not either`;
    return {
      card: {
        kicker: `${isYield ? 'Earnings yield' : 'P/E'} · ${sym}`,
        accent: 'saffron',
        headline,
        sub: of.length ? `For comparison: ${rest}` : `Type its earnings per share, for example /${id} ${sym} 50`,
        tone: 'warn',
        blocks: [
          missingBlock(older ? 'Only an older recording' : 'Not on the website', `${older ? 'The dated charts below are from that recording. ' : ''}Type its earnings per share over the past 12 months and this card works it out at the last close of ${inr(p.last)}: /${id} ${sym} 50 means ₹50 a share. The company’s results have the figure.`),
          ...(rows.length ? [{ type: 'table' as const, title: 'What is known now', headers: [head[0], head[1], head[3]], rows: rows.map((r) => ({ cells: [r.cells[0], r.cells[1], r.cells[3]] })) }] : []),
          note('NSE publishes P/E for its indices each day. Today’s data holds only the latest.'),
        ],
      },
      summary: `${headline}. ${rest ? `For comparison: ${rest}. ` : ''}Type its earnings per share: /${id} ${sym} 50.`,
      pills: [`/${id} ${sym} ₹50`, `/dcf ${sym}`, '/indexpe', `/peers ${sym}`],
      ...base,
    };
  }
  const own = p.last / eps;
  const table = [{ cells: [sym, show(own), inr(p.last), niceDate(p.date)], highlight: true }, ...rows];
  // The day goes in the title when it is the same on every row, as it nearly always is.
  const oneDay = table.every((r) => r.cells[3] === table[0].cells[3]);
  const gaps = of.map((m) => `${Math.abs((isYield ? m.pe / own - 1 : own / m.pe - 1) * 100).toFixed(0)}% ${(isYield ? m.pe > own : own > m.pe) ? 'above' : 'below'} the ${m.name}`);
  const headline = `${sym} has ${isYield ? 'an earnings yield' : 'a P/E'} of ${show(own)}${gaps.length ? `, ${gaps[0]}` : ''}`;
  return {
    card: {
      kicker: `${isYield ? 'Earnings yield' : 'P/E'} · ${sym}`,
      accent: 'blue',
      headline,
      sub: `${inr(p.last)} on ${niceDate(p.date)}, with the ₹${num(eps)} a share you typed`,
      tone: 'blue',
      blocks: [
        { type: 'table', title: `${isYield ? 'Earnings as a share of price' : 'Price for each rupee of earnings'}${oneDay ? `, ${table[0].cells[3]}` : ''}`, headers: oneDay ? head.slice(0, 3) : head, rows: table.map((r) => (oneDay ? { ...r, cells: r.cells.slice(0, 3) } : r)) },
        ...(of.length ? [{ type: 'viz' as const, viz: 'divbars', height: 60 + (of.length + 1) * 26, data: { unit: isYield ? '' : 'x', digits: isYield ? 2 : 1, xLabel: isYield ? 'Earnings yield (%)' : 'P/E', yLabel: 'Stock or index', legend: [sym, '', 'Index'], items: [{ label: sym, value: r2(isYield ? 100 / own : own), tone: 'up' }, ...of.map((m) => ({ label: m.name, value: r2(isYield ? 100 / m.pe : m.pe), tone: 'flat' }))] }, caption: isYield ? 'What each earns in a year for ₹100 of price.' : 'How many rupees are paid for one rupee of yearly earnings.' }] : []),
        note(`The third column is the price ${sym} would have at each ${what}. It is a comparison, not a target: a sector’s P/E is pulled by its largest stocks, and a stock can deserve more or less. Only the latest index P/E is held here, not its history.`),
      ],
    },
    summary: `${headline}: ${inr(p.last)} on ${niceDate(p.date)} ÷ ₹${num(eps)} of earnings a share, as typed. ${rest}.`,
    pills: [`/${isYield ? 'peband' : 'eyield'} ${sym} ₹${num(eps, 0)}`, `/dcf ${sym} 10% 12% ₹${num(eps, 0)}`, '/indexpe'],
    ...base,
  };
}

