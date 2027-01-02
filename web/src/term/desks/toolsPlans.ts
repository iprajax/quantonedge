/** Loans, living off savings, possible futures, and other plans. Each card lists every figure it used and draws the same sum it states. */
import { isOwnFigure } from '../../core/personalization';
import { indexHistory } from '../../core/indexHistory';
import { ASSUMED, ASSUMED_WHY, benchmarkRows, fdRate, fdValue, perRupee } from '../../core/whatIfMath';
import type { CardPayload } from '../../types';
import { pct, r2, shortInr, toneOf } from '../format';
import { niceDate, readNumbers } from '../kit';
import { annualizedVol, cagr, dailyReturns, simulateMonteCarlo } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { assume, inflationUsed, MATHS, monthsText, needsAmount, outOfRange, ownSip, ownSpend, ownYears, pick, rate, readFigures, rs, spanText, strayNote, strayWords, usedBlocks, yearEnds, yearsUsed } from './toolsInputs';

// ─── Loan ───────────────────────────────────────────────────────────────────

function emiCard(arg: string): CardPayload {
  const t = readFigures(arg, [['loan', 'amount'], ['rate', 'percent'], ['years', 'years']] as const);
  const how = '/emi 50 lakh 8.5% 20y';
  const loan = pick(t.loan, 5e6);
  const yearly = pick(t.rate, 8.5);
  const years = pick(t.years, 20);
  if (loan.v <= 0) return needsAmount(how);
  const bad = outOfRange({ rates: [yearly.v], years: [years.v], maxYears: 40 }, how);
  if (bad) return bad;
  const months = Math.max(1, Math.round(years.v * 12));
  const i = yearly.v / 1200;
  const emi = i === 0 ? loan.v / months : (loan.v * i * Math.pow(1 + i, months)) / (Math.pow(1 + i, months) - 1);
  const interest = emi * months - loan.v;
  const left: [number, number][] = [[0, loan.v]];
  const split: { x: number; a: number; b: number }[] = [];
  let owed = loan.v;
  let year = { a: 0, b: 0 };
  let halfway = 0;
  for (let m = 1; m <= months; m++) {
    const due = owed * i;
    owed = Math.max(0, owed - (emi - due));
    year = { a: year.a + emi - due, b: year.b + due };
    if (!halfway && owed <= loan.v / 2) halfway = m;
    if (m % 12 === 0 || m === months) {
      left.push([m / 12, Math.round(owed)]);
      split.push({ x: Math.ceil(m / 12), a: Math.round(year.a), b: Math.round(year.b) });
      year = { a: 0, b: 0 };
    }
  }
  // One more EMI at the end of every year, all of it off the loan.
  let extraOwed = loan.v;
  let extraMonths = 0;
  let extraInterest = 0;
  while (extraOwed > 0.5 && extraMonths < months) {
    extraMonths++;
    extraInterest += extraOwed * i;
    extraOwed -= emi - extraOwed * i;
    if (extraMonths % 12 === 0) extraOwed -= emi;
  }
  const sooner = months - extraMonths;
  return {
    card: {
      kicker: 'Loan instalment (EMI)',
      accent: 'blue',
      headline: `${rs(emi)} a month`,
      sub: `${shortInr(loan.v)} at ${rate(yearly.v)} for ${spanText(years.v)}: ${shortInr(interest)} interest on top of the loan, ${shortInr(emi * months)} paid in all`,
      tone: 'blue',
      blocks: [
        ...strayNote(strayWords(arg)),
        {
          type: 'kpis',
          items: [
            { label: 'EMI', value: `₹${emi.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`, sub: 'a month' },
            { label: 'Total interest', value: shortInr(interest), sub: `${((interest / loan.v) * 100).toFixed(0)}% of the loan` },
            { label: 'Paid in all', value: shortInr(emi * months), sub: `${months} instalments` },
            { label: 'Half repaid after', value: `${(halfway / 12).toFixed(1)} years`, sub: 'interest is paid first' },
          ],
        },
        {
          type: 'viz',
          viz: 'stackarea',
          height: 225,
          data: { series: ['Off the loan', 'Interest'], colors: ['green', 'saffron'], step: true, xLabel: 'Year of the loan', yLabel: 'Paid in the year (₹)', points: split },
          caption: 'Where each year of instalments goes. The early years are mostly interest.',
        },
        {
          type: 'viz',
          viz: 'balance',
          height: 200,
          data: { x: 'year', unit: 'inr', xLabel: 'Years from now', yLabel: 'Loan left (₹)', series: [{ name: 'Loan left', color: 'blue', points: left }], ...(halfway ? { marks: [{ x: r2(halfway / 12), label: 'Half repaid' }] } : {}) },
          caption: 'What is still owed at the end of each year.',
        },
        ...(sooner > 0
          ? [
              {
                type: 'verdict' as const,
                title: `One extra EMI a year ends it ${monthsText(sooner)} sooner`,
                badge: `Saves ${shortInr(interest - extraInterest)}`,
                tone: 'up',
                summary: `Paying ${rs(emi)} more at the end of every year, taken off the loan, cuts the interest from ${shortInr(interest)} to ${shortInr(extraInterest)}. This assumes the lender charges nothing for it.`,
              },
            ]
          : []),
        ...usedBlocks(
          [
            { what: 'Loan', value: shortInr(loan.v), from: loan.from },
            { what: 'Interest a year', value: rate(yearly.v), from: yearly.from },
            yearsUsed(years.v, years.from),
          ],
          how,
        ),
        { type: 'note', text: 'The rate is taken as fixed for the whole loan. Most home loans in India have a rate that changes, so the EMI or the number of years will change with it. Fees and insurance are left out.' },
      ],
    },
    summary: `A loan of ${shortInr(loan.v)} at ${rate(yearly.v)} for ${spanText(years.v)} has an EMI of ${rs(emi)}. Interest comes to ${shortInr(interest)}, and ${shortInr(emi * months)} is paid in all.`,
    sources: [MATHS],
    pills: [`/emi ${loan.v} ${yearly.v}% ${Math.max(1, Math.round(years.v * 0.75))}y`, `/sip ${Math.round(emi)} 12% ${years.v}y`, '/debtladder', '/regime80c 2000000'],
  };
}

// ─── Living off savings ─────────────────────────────────────────────────────

const TIMES = [25, 30, 40];

function fireCard(arg: string, ctx: RunContext): CardPayload {
  const t = readFigures(arg, [['spend', 'amount'], ['inflation', 'percent']] as const);
  const how = '/fire 1 lakh 6%';
  const spend = ownSpend(t.spend, ctx);
  const inflation = assume(t.inflation, ASSUMED.inflation);
  if (spend.v <= 0) return needsAmount(how);
  const bad = outOfRange({ rates: [inflation.v] }, how);
  if (bad) return bad;
  const year = spend.v * 12;
  const at = (times: number, y: number) => year * times * Math.pow(1 + inflation.v / 100, y);
  const ownMonthly = isOwnFigure(ctx.profile, 'monthlySip') ? ctx.profile.monthlySip : null;
  let reached: number | null = null;
  if (ownMonthly) {
    for (let m = 1, worth = 0; m <= 720 && reached == null; m++) {
      worth = (worth + ownMonthly) * (1 + ASSUMED.shares / 1200);
      if (worth >= at(30, m / 12)) reached = m / 12;
    }
  }
  const headline = `${shortInr(at(30, 0))} to live on ${rs(spend.v)} a month`;
  return {
    card: {
      kicker: 'Living off your savings (FIRE)',
      accent: 'blue',
      headline,
      sub: `30 times a year's spending of ${shortInr(year)}. 25 times is ${shortInr(at(25, 0))}, and 40 times is ${shortInr(at(40, 0))}`,
      tone: 'blue',
      blocks: [
        ...strayNote(strayWords(arg)),
        {
          type: 'viz',
          viz: 'balance',
          height: 225,
          data: {
            x: 'year',
            unit: 'inr',
            xLabel: 'Years from now that you stop working',
            yLabel: 'Savings needed (₹)',
            series: TIMES.map((k, i) => ({ name: `${k} times`, color: ['saffron', 'green', 'blue'][i], points: Array.from({ length: 31 }, (_, y) => [y, Math.round(at(k, y))]) })),
          },
          caption: `The amount needed rises every year you wait, because the same life costs ${rate(inflation.v)} more each year.`,
        },
        {
          type: 'table',
          title: 'Savings needed if you stop working',
          headers: ['When', ...TIMES.map((k) => `${k} times`)],
          rows: [0, 5, 10, 15, 20, 30].map((y) => ({ cells: [y ? `In ${y} years` : 'Now', ...TIMES.map((k) => shortInr(at(k, y)))], highlight: y === 0 })),
        },
        {
          type: 'note',
          text: '25 times means taking out 4% of the savings in the first year, 30 times 3.3% and 40 times 2.5%, then raising the amount with prices. The larger the multiple, the longer the money is likely to last. 25 times comes from a study of American retirements of 30 years, so 30 or more is the more careful choice for India, where prices rise faster.',
        },
        ...(ownMonthly
          ? [
              {
                type: 'verdict' as const,
                title: `Your Monthly SIP of ${rs(ownMonthly)}`,
                badge: reached ? `${Math.round(reached)} years` : 'Not in 60 years',
                tone: reached ? 'blue' : 'warn',
                summary: `At an assumed ${ASSUMED.shares}% a year, starting from nothing, it ${reached ? `reaches 30 times spending in about ${Math.round(reached)} years` : 'does not reach 30 times spending within 60 years'}, with the amount needed rising ${rate(inflation.v)} a year meanwhile.`,
              },
            ]
          : []),
        ...usedBlocks(
          [{ what: 'Spending a month', value: rs(spend.v), from: spend.from }, inflationUsed(inflation)],
          `${how} (spending a month, price rise a year).`,
        ),
      ],
    },
    summary: `Living on ${rs(spend.v)} a month needs ${shortInr(at(30, 0))} at 30 times a year's spending (${shortInr(at(25, 0))} at 25 times, ${shortInr(at(40, 0))} at 40 times).`,
    sources: [MATHS],
    pills: [`/retire ${spend.v} 25y 25y`, `/swp ${at(30, 0)} ${spend.v} 8%`, `/divladder ${spend.v}`, '/stepup'],
  };
}

// ─── Many possible futures ──────────────────────────────────────────────────

const FUTURES = 1000;

function montecarloCard(arg: string, ctx: RunContext): CardPayload {
  const t = readFigures(arg, [['years', 'years'], ['sip', 'amount'], ['start', 'amount'], ['rate', 'percent']] as const);
  const how = '/montecarlo 10 25000';
  const typedYears = ownYears(t.years, ctx);
  const sip = ownSip(t.sip, ctx);
  const start = { v: t.start ?? 0, from: t.start == null ? ('assumed' as const) : ('typed' as const) };
  if (sip.v < 0 || start.v < 0 || sip.v + start.v === 0) return needsAmount(how);
  const bad = outOfRange({ rates: t.rate == null ? [] : [t.rate], years: [typedYears.v], maxYears: 40 }, how);
  if (bad) return bad;
  const years = Math.max(1, Math.round(typedYears.v));
  const { dates, close } = indexHistory(ctx.panel, 'Nifty 50');
  if (close.length < 250) return { error: 'The Nifty 50 history needed for this has not loaded.', fix: 'Reload the page, then try again.' };
  const held = (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / (365.25 * 86_400_000);
  const nifty = cagr(close[0], close[close.length - 1], held);
  const swing = annualizedVol(dailyReturns(close));
  const growth = t.rate ?? nifty;
  const sigma = swing / 100;
  // The middle path grows at `growth`, so the average of all paths sits half the variance higher.
  const { finals, fanPoints } = simulateMonteCarlo(start.v, sip.v, years, Math.log(1 + growth / 100) + (sigma * sigma) / 2, sigma, FUTURES);
  const paid = start.v + sip.v * years * 12;
  const at = (q: number) => finals[Math.floor(finals.length * q)];
  const fdPct = fdRate(years);
  const fd = fdValue(start.v, years, fdPct) + sip.v * perRupee(fdPct, years * 12);
  const beatFd = (finals.filter((v) => v > fd).length / finals.length) * 100;
  const lost = (finals.filter((v) => v < paid).length / finals.length) * 100;
  const since = `${niceDate(dates[0])} to ${niceDate(dates[dates.length - 1])}`;
  const row = (name: string, v: number, highlight = false) => ({ cells: [name, shortInr(v), pct((v / paid - 1) * 100)], tones: ['', '', toneOf(v - paid)], highlight });
  const headline = `The middle result is ${shortInr(at(0.5))} after ${years} year${years === 1 ? '' : 's'}`;
  return {
    card: {
      kicker: `${FUTURES.toLocaleString('en-IN')} possible futures`,
      accent: 'violet',
      headline,
      sub: `${start.v ? `${shortInr(start.v)} now and ` : ''}${rs(sip.v)} a month, ${shortInr(paid)} paid in. 8 in 10 results fall between ${shortInr(at(0.1))} and ${shortInr(at(0.9))}`,
      tone: at(0.5) >= paid ? 'up' : 'down',
      blocks: [
        ...strayNote(strayWords(arg)),
        {
          type: 'viz',
          viz: 'fan',
          height: 225,
          data: { unit: 'inr', xLabel: 'Years from now', yLabel: 'Worth (₹)', target: { value: Math.round(fd), label: `FD ${shortInr(fd)}` }, points: fanPoints },
          caption: 'The line is the middle result. The darker band holds half of all results, the lighter one 8 in 10.',
        },
        {
          type: 'verdict',
          title: `${Math.round(beatFd)} in 100 end above a fixed deposit`,
          badge: `${Math.round(lost)} in 100 lose`,
          tone: beatFd >= 65 ? 'up' : 'warn',
          summary: `The deposit is taken at ${rate(fdPct)} a year, which gives ${shortInr(fd)}. In ${Math.round(lost)} of 100 results less is left than was paid in.`,
        },
        {
          type: 'table',
          title: `After ${years} year${years === 1 ? '' : 's'}`,
          headers: ['Result', 'Worth', 'Against paid in'],
          rows: [
            row('Poor: 1 in 10 is below', at(0.1)),
            row('Below the middle: 1 in 4', at(0.25)),
            row('Middle', at(0.5), true),
            row('Above the middle: 1 in 4', at(0.75)),
            row('Good: 1 in 10 is above', at(0.9)),
            row(`Fixed deposit at ${rate(fdPct)}`, fd),
          ],
        },
        ...usedBlocks(
          [
            { ...yearsUsed(years, typedYears.from) },
            { what: 'Paid every month', value: rs(sip.v), from: sip.from },
            { what: 'Money at the start', value: start.v ? shortInr(start.v) : 'None', from: start.from },
            { what: 'Growth a year, middle path', value: rate(growth), from: t.rate == null ? 'data' : 'typed', why: t.rate == null ? `Nifty 50 price growth, ${since}` : undefined },
            { what: 'Ups and downs a year', value: rate(swing), from: 'data', why: 'How much the Nifty 50 moved around day to day over the same time' },
            { what: 'Fixed deposit a year', value: rate(fdPct), from: 'assumed', why: ASSUMED_WHY.fd },
          ],
          `${how} 2 lakh 12% (years, amount a month, money at the start, return).`,
        ),
        { type: 'note', text: `This is not a forecast. Each future takes random monthly steps of the size the Nifty 50 took in ${spanText(held)}, which is a short time to judge by. Dividends, costs and tax are left out.` },
      ],
    },
    summary: `${headline} with ${rs(sip.v)} a month (${shortInr(paid)} paid in). 8 in 10 results fall between ${shortInr(at(0.1))} and ${shortInr(at(0.9))}. Based on Nifty 50 prices from ${since}: ${rate(growth)} a year.`,
    sources: [`Nifty 50 closes, ${since}`, MATHS],
    pills: [`/montecarlo ${years} ${sip.v} 12%`, `/sip ${sip.v} 12% ${years}y`, '/glidepath', '/volcone NIFTY'],
  };
}

// ─── Mix by age ─────────────────────────────────────────────────────────────

const GOLD_SHARE = 10;

function glidepathCard(arg: string, ctx: RunContext): CardPayload {
  const how = '/glidepath 35 100';
  const [typedAge, typedBase] = readNumbers(arg).map((n) => n.value);
  const age = pick(typedAge, ctx.profile.age, ctx.profile, 'age');
  const base = assume(typedBase, 105);
  if (age.v < 18 || age.v > 100) return { error: 'Type an age between 18 and 100.', fix: `For example ${how}.` };
  if (base.v < 90 || base.v > 125) return { error: 'The number that age is taken from has to be between 90 and 125.', fix: `For example ${how}, for 100 minus age.` };
  const mix = (a: number) => {
    const equity = Math.max(25, Math.min(80, Math.round(base.v - a)));
    return { equity, debt: 100 - equity - GOLD_SHARE };
  };
  const you = mix(age.v);
  const ages = [...new Set([30, 40, 50, 60, 70, age.v])].sort((a, b) => a - b);
  return {
    card: {
      kicker: `Mix of savings by age${age.from === 'example' ? ' (example)' : ''}`,
      accent: 'blue',
      headline: `At ${age.v}: ${you.equity}% shares, ${you.debt}% debt, ${GOLD_SHARE}% gold`,
      sub: `A rule of thumb: ${base.v} minus age in shares, kept between 25% and 80%. A tenth in gold, the rest in deposits and bonds`,
      tone: 'blue',
      blocks: [
        ...strayNote(strayWords(arg)),
        {
          type: 'viz',
          viz: 'glide',
          height: 230,
          data: {
            xLabel: 'Age',
            yLabel: 'Share of savings',
            unit: '%',
            series: ['Shares', 'Debt', 'Gold'],
            colors: ['blue', 'violet', 'saffron'],
            points: Array.from({ length: 56 }, (_, i) => ({ x: 20 + i, values: [mix(20 + i).equity, mix(20 + i).debt, GOLD_SHARE] })),
            marker: { x: Math.max(20, Math.min(75, age.v)), label: `Age ${age.v}` },
          },
          caption: 'The same rule at every age from 20 to 75.',
        },
        {
          type: 'table',
          title: 'By age',
          headers: ['Age', 'Shares', 'Debt', 'Gold'],
          rows: ages.map((a) => ({ cells: [`${a}`, `${mix(a).equity}%`, `${mix(a).debt}%`, `${GOLD_SHARE}%`], highlight: a === age.v })),
        },
        ...usedBlocks(
          [
            { what: 'Age', value: `${age.v}`, from: age.from },
            { what: 'Number age is taken from', value: `${base.v}`, from: base.from, why: '90 is careful, 125 holds many more shares' },
          ],
          `${how} (age, number age is taken from).`,
        ),
        { type: 'note', text: 'A rule of thumb knows only your age. It does not know your income, loans, other savings or when you need the money, so treat it as a starting point and not as advice.' },
      ],
    },
    summary: `By the rule ${base.v} minus age, a person of ${age.v} holds ${you.equity}% in shares, ${you.debt}% in debt and ${GOLD_SHARE}% in gold.`,
    sources: [MATHS],
    pills: ['/montecarlo', '/retire', '/debtladder', `/glidepath ${age.v} ${base.v === 100 ? 120 : 100}`],
  };
}

// ─── Return you really got ──────────────────────────────────────────────────

function xirrCard(arg: string): CardPayload {
  const t = readFigures(arg, [['paid', 'amount'], ['now', 'amount'], ['years', 'years'], ['inflation', 'percent']] as const);
  const how = '/xirr 5 lakh 9.5 lakh 4y';
  const paid = pick(t.paid, 500000);
  const now = pick(t.now, t.paid != null ? Math.round(t.paid * 1.5) : 950000);
  const years = pick(t.years, 4);
  const inflation = assume(t.inflation, ASSUMED.inflation);
  if (paid.v <= 0 || now.v <= 0) return needsAmount(how);
  const bad = outOfRange({ rates: [inflation.v], years: [years.v] }, how);
  if (bad) return bad;
  if (t.paid != null && t.now == null) return { error: 'This needs two amounts: what was put in, and what it is worth now.', fix: `For example ${how}.` };
  const growth = cagr(paid.v, now.v, years.v);
  const real = ((1 + growth / 100) / (1 + inflation.v / 100) - 1) * 100;
  const months = Math.max(2, Math.round(years.v * 12));
  // The rate at which equal monthly payments of the same total reach the same value.
  const spreadYearly = (() => {
    let lo = -0.5;
    let hi = 1;
    for (let k = 0; k < 200; k++) {
      const i = (lo + hi) / 2;
      const sum = Math.abs(i) < 1e-12 ? months : ((Math.pow(1 + i, months) - 1) / i) * (1 + i);
      if ((paid.v / months) * sum > now.v) hi = i;
      else lo = i;
    }
    return (Math.pow(1 + lo, 12) - 1) * 100;
  })();
  const fd = benchmarkRows(paid.v, years.v)[0];
  const ahead = now.v - fd.value;
  const headline = `${pct(growth, 2)} a year, or ${pct(real, 2)} after price rises`;
  return {
    card: {
      kicker: 'Yearly return (CAGR and XIRR)',
      accent: growth >= 0 ? 'green' : 'red',
      headline,
      sub: `${shortInr(paid.v)} became ${shortInr(now.v)} in ${spanText(years.v)}, ${pct((now.v / paid.v - 1) * 100)} in all`,
      tone: toneOf(growth),
      blocks: [
        ...strayNote(strayWords(arg)),
        {
          type: 'viz',
          viz: 'balance',
          height: 220,
          data: {
            x: 'year',
            unit: 'inr',
            xLabel: 'Years since it was invested',
            yLabel: 'Worth (₹)',
            series: [
              { name: 'Your money', color: growth >= 0 ? 'green' : 'red', points: yearEnds(years.v).map((y) => [y, Math.round(paid.v * Math.pow(now.v / paid.v, y / years.v))]) },
              { name: 'Keeping up with prices', color: 'saffron', dashed: true, points: yearEnds(years.v).map((y) => [y, Math.round(paid.v * Math.pow(1 + inflation.v / 100, y))]) },
            ],
          },
          caption: 'Drawn as steady growth between the two amounts. The real path in between is not known here.',
        },
        {
          type: 'table',
          title: 'Read it another way',
          headers: ['Question', 'Answer'],
          rows: [
            { cells: ['If it was all put in at the start', `${pct(growth, 2)} a year`], highlight: true },
            { cells: ['If it was put in monthly, in equal amounts', `${pct(spreadYearly, 2)} a year`] },
            { cells: [`What a fixed deposit at ${rate(fd.rate)} would be now`, `${shortInr(fd.value)}, ${shortInr(Math.abs(ahead))} ${ahead >= 0 ? 'less' : 'more'}`] },
            { cells: ['What it had to become to keep up with prices', shortInr(paid.v * Math.pow(1 + inflation.v / 100, years.v))] },
          ],
        },
        ...usedBlocks(
          [
            { what: 'Put in', value: shortInr(paid.v), from: paid.from },
            { what: 'Worth now', value: shortInr(now.v), from: now.from },
            yearsUsed(years.v, years.from),
            inflationUsed(inflation),
          ],
          `${how} 5% (put in, worth now, years, price rise).`,
        ),
        { type: 'note', text: 'CAGR is the steady yearly rate for one payment. XIRR is the same idea when money went in on several dates, so for one payment the two are equal. Add dividends you received to "worth now" to count them.' },
      ],
    },
    summary: `${shortInr(paid.v)} growing to ${shortInr(now.v)} in ${spanText(years.v)} is ${pct(growth, 2)} a year, or ${pct(real, 2)} a year after prices rising ${rate(inflation.v)}.`,
    sources: [MATHS],
    pills: [`/fd ${years.v} ${paid.v} ${now.v}`, `/tax ${Math.max(0, now.v - paid.v) || 100000} ${now.v}`, '/sip SBIN', '/grow 1 lakh 12% 10y'],
  };
}

// ─── Emergency money ────────────────────────────────────────────────────────

function debtladderCard(arg: string, ctx: RunContext): CardPayload {
  const how = '/debtladder 50000 6 months';
  const typed = readNumbers(arg);
  const time = typed.find((n) => n.kind === 'years');
  const plain = typed.filter((n) => n !== time && n.kind !== 'percent');
  const spend = ownSpend(plain[0]?.value, ctx);
  const months = assume(time ? Math.round(time.value * 12) : plain[1]?.value, 12);
  if (spend.v <= 0) return needsAmount(how);
  if (months.v < 1 || months.v > 60) return { error: 'The cover has to be between 1 and 60 months.', fix: `For example ${how}.` };
  const total = spend.v * months.v;
  const steps = [
    { label: 'At once', share: 1 / 6, color: 'green', where: 'Savings account' },
    { label: 'In a day', share: 1 / 3, color: 'blue', where: 'Liquid fund, or a deposit that can be broken online' },
    { label: 'In a few days', share: 1 / 2, color: 'violet', where: 'Fixed deposit, or a short-term debt fund' },
  ];
  let from = 0;
  const rungs = steps.map((s) => {
    const rung = { ...s, from, to: from + s.share * months.v, money: total * s.share };
    from = rung.to;
    return rung;
  });
  const span = (r: (typeof rungs)[number]) => `${Number((r.to - r.from).toFixed(1))} months`;
  return {
    card: {
      kicker: 'Emergency money, in three steps',
      accent: 'blue',
      headline: `Keep ${shortInr(total)}: ${rungs.map((r) => `${shortInr(r.money)} ${r.label.toLowerCase()}`).join(', ')}`,
      sub: `${months.v} months of spending at ${rs(spend.v)} a month`,
      tone: 'blue',
      blocks: [
        ...strayNote(strayWords(arg)),
        {
          type: 'viz',
          viz: 'ladderbars',
          height: 190,
          data: { xLabel: 'Months of spending covered', unit: '', rungs: rungs.map((r) => ({ label: r.label, from: r2(r.from), to: r2(r.to), text: shortInr(r.money), color: r.color, note: r.where })) },
          caption: 'The first step is used first, which gives time to get at the next.',
        },
        {
          type: 'table',
          title: 'Where each part can sit',
          headers: ['Can be had', 'Covers', 'Amount', 'For example in'],
          rows: rungs.map((r) => ({ cells: [r.label, span(r), rs(r.money), r.where] })),
        },
        ...usedBlocks(
          [
            { what: 'Spending a month', value: rs(spend.v), from: spend.from },
            { what: 'Months to cover', value: `${months.v}`, from: months.from, why: months.from === 'assumed' ? '6 to 12 is usual. Take more if your income is uneven' : undefined },
            { what: 'Split', value: '1/6, 1/3, 1/2', from: 'assumed', why: 'A fixed rule on this site' },
          ],
          `${how} (spending a month, months to cover).`,
        ),
        { type: 'note', text: `No interest is counted. A one-year deposit at SBI earns ${rate(fdRate(1))} (rates of 15 Dec 2026), and a savings account ${rate(ASSUMED.savings)}. Debt funds can fall in value.` },
      ],
    },
    summary: `${months.v} months of spending at ${rs(spend.v)} a month is ${shortInr(total)}: ${rungs.map((r) => `${shortInr(r.money)} ${r.label.toLowerCase()}`).join(', ')}.`,
    sources: [MATHS],
    pills: ['/cashpark 10 lakh', '/fd 1', '/retire', '/amfi liquid'],
  };
}

// ─── Income from dividends ──────────────────────────────────────────────────

/** Indices a person can name or buy a fund of, with a label short enough for the chart. */
const YIELD_INDICES: Record<string, string> = {
  'Nifty 50': 'Nifty 50',
  'Nifty Next 50': 'Next 50',
  'Nifty 500': 'Nifty 500',
  'Nifty Midcap 150': 'Midcap 150',
  'Nifty Bank': 'Bank',
  'Nifty IT': 'IT',
  'Nifty FMCG': 'FMCG',
  'Nifty Energy': 'Energy',
  'Nifty CPSE': 'CPSE',
  'Nifty Dividend Opportunities 50': 'Dividend Opp.',
  'Nifty High Dividend Yield 15': 'High Yield 15',
};

function divladderCard(arg: string, ctx: RunContext): CardPayload {
  const t = readFigures(arg, [['monthly', 'amount'], ['yield', 'percent']] as const);
  const how = '/divladder 50000 2.5%';
  const monthly = pick(t.monthly, 50000);
  if (monthly.v <= 0) return needsAmount(how);
  if (t.yield != null && (t.yield <= 0 || t.yield > 100)) return { error: 'A dividend yield has to be above 0%.', fix: `For example ${how}.` };
  const need = (dy: number) => (monthly.v * 12) / (dy / 100);
  const known = Object.entries(YIELD_INDICES).flatMap(([name, label]) => {
    const dy = ctx.panel.indices[name]?.dy;
    return dy ? [{ name, label, dy, money: need(dy) }] : [];
  });
  if (!known.length && !t.yield) return { error: 'The index dividend yields have not loaded.', fix: `Type a yield yourself, for example ${how}.` };
  const own = t.yield ? [{ name: 'The yield you typed', label: 'Yours', dy: t.yield, money: need(t.yield) }] : [];
  const rows = [...own, ...known].sort((a, b) => b.dy - a.dy);
  const lead = own[0] || known.find((k) => k.name === 'Nifty 50') || known[0];
  const day = niceDate(ctx.panel.indices['Nifty 50']?.date || ctx.panel.asOf);
  const headline = `${shortInr(lead.money)} at ${own[0] ? `a ${rate(lead.dy)} yield` : `the ${lead.name}'s ${rate(lead.dy)} yield`}`;
  return {
    card: {
      kicker: `Dividend income of ${rs(monthly.v)} a month`,
      accent: 'blue',
      headline,
      sub: `Money needed for ${shortInr(monthly.v * 12)} of dividends a year · yields NSE published for ${day}`,
      tone: 'blue',
      blocks: [
        ...strayNote(strayWords(arg)),
        {
          type: 'viz',
          viz: 'bars',
          height: Math.max(180, 34 * rows.length + 20),
          data: { items: rows.map((r) => ({ label: r.label, value: Math.round(r.money), highlight: r === lead })) },
          caption: 'Money needed in each index. The higher the yield, the less is needed.',
        },
        {
          type: 'table',
          title: 'Yield and money needed',
          headers: ['Index', 'Dividend yield', 'Money needed'],
          rows: rows.map((r) => ({ cells: [r.name, rate(r.dy), shortInr(r.money)], highlight: r === lead, ...(r === own[0] ? {} : { action: `/returns ${r.name}` }) })),
        },
        ...usedBlocks(
          [
            { what: 'Income wanted a month', value: rs(monthly.v), from: monthly.from },
            ...(own[0] ? [{ what: 'Dividend yield', value: rate(own[0].dy), from: 'typed' as const }] : []),
            { what: 'Index yields', value: `${known.length} indices`, from: 'data', why: `Dividends of the past year as a share of the price, ${day}` },
          ],
          `${how} (income a month, a yield of your own).`,
        ),
        { type: 'note', text: 'Dividends are taxed as income at your slab, change every year and are never promised. A very high yield often means the price has fallen. An index is a list of shares: a fund that follows it may reinvest the dividends instead of paying them out.' },
      ],
    },
    summary: `${rs(monthly.v)} a month from dividends needs ${headline} (${day})${own[0] ? '' : `, or ${shortInr(rows[0].money)} at the ${rows[0].name}'s ${rate(rows[0].dy)}`}.`,
    sources: [`NSE index dividend yields, ${day}`],
    pills: ['/divladder 1 lakh', '/indexyield', '/swp 1 crore 80000 8%', '/fire'],
  };
}

// ────────────────────────────────────────────────────────────────────────────

export const PLANS: Record<string, (arg: string, ctx: RunContext) => CardPayload | Promise<CardPayload>> = {
  emi: emiCard,
  fire: fireCard,
  montecarlo: montecarloCard,
  glidepath: glidepathCard,
  xirr: xirrCard,
  debtladder: debtladderCard,
  divladder: divladderCard,
};
