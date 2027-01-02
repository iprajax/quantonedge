/** Calculators about putting money away and taking it out again. Each reads what was typed, lists every figure it used, and draws the same sum it states. */
import { isOwnFigure } from '../../core/personalization';
import { monthlySince, type PastResult } from '../../core/pastReturns';
import { ASSUMED, ASSUMED_WHY, formatYears, once, perRupee, yearsToGoal } from '../../core/whatIfMath';
import type { CardBlock, CardPayload } from '../../types';
import { pct, r2, shortInr, toneOf } from '../format';
import { loadHistory, needsAmount, niceDate, subjectOf } from '../kit';
import type { RunContext } from '../terminalEngine';
import { assume, inflationUsed, MATHS, monthsText, monthYear, noHistory, NOT_A_FORECAST, outOfRange, ownSip, ownSpend, ownYears, pick, rate, readFigures, rs, someYears, spanText, strayNote, strayWords, thin, typedWithName, usedBlocks, yearEnds, yearsUsed } from './toolsInputs';

// ─── SIP ────────────────────────────────────────────────────────────────────

async function pastSips(names: string[], monthly: number, years: number | undefined, ctx: RunContext): Promise<{ name: string; past: PastResult | null }[]> {
  return Promise.all(
    names.map(async (name) => {
      if (!ctx.panel.indices[name]) await loadHistory(name, ctx);
      const s = subjectOf(name, ctx)?.series;
      return { name, past: s ? monthlySince(s.dates, s.close, monthly, years) : null };
    }),
  );
}

/** Why a stock has no result of its own: no prices held, or too few of them for two monthly payments. */
function whyNot(names: string[], ctx: RunContext): string {
  const since = (n: string) => subjectOf(n, ctx)?.series.dates[0];
  const none = names.filter((n) => !since(n));
  return [...(none.length ? [noHistory(none)] : []), ...names.filter(since).map((n) => `${n} is too new for this: its prices begin on ${niceDate(since(n)!)}`)].join('. ');
}

async function sipCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const { figures, subjects, stray, lost } = typedWithName(arg, ctx, '/sip SBIN 10000');
  if (lost) return lost;
  const t = readFigures(figures, [['monthly', 'amount'], ['rate', 'percent'], ['years', 'years']] as const);
  const monthly = ownSip(t.monthly, ctx);
  const yearly = assume(t.rate, ASSUMED.shares);
  const years = ownYears(t.years, ctx);
  if (monthly.v <= 0) return needsAmount('/sip 10000 12% 15y');
  const bad = outOfRange({ rates: [yearly.v], years: [years.v] }, '/sip 10000 12% 15y');
  if (bad) return bad;

  const months = Math.round(years.v * 12);
  const paid = monthly.v * months;
  const worth = monthly.v * perRupee(yearly.v, months);
  const today = worth / Math.pow(1 + ASSUMED.inflation / 100, years.v);

  const named = subjects.slice(0, 3);
  const mine = await pastSips(named, monthly.v, t.years, ctx);
  // The Nifty 50 is held for the same months as the stock, so that the two can be compared.
  const own = mine.find((r) => r.past)?.past?.payments;
  const results = [...mine, ...(named.includes('Nifty 50') ? [] : await pastSips(['Nifty 50'], monthly.v, own ? own / 12 : t.years, ctx))];
  const known = results.flatMap((r) => (r.past ? [{ name: r.name, past: r.past }] : []));
  const missing = results.filter((r) => !r.past && named.includes(r.name)).map((r) => r.name);
  const lead = known.find((r) => named.includes(r.name));
  const drawn = lead ? known.filter((r) => named.includes(r.name)) : known;
  const window = (p: PastResult) => `${monthYear(p.from)} to ${monthYear(ctx.panel.dates.filter((d) => d < p.to).slice(-1)[0])}`;
  const short = known.find((r) => r.past.cut)?.past;
  const sameTime = new Set(known.map((r) => r.past.from)).size < 2;

  const past: CardBlock[] = known.length
    ? [
        {
          type: 'table',
          title: `What ${rs(monthly.v)} a month${sameTime ? `, ${window(known[0].past)},` : ''} really became by ${niceDate(known[0].past.to)}`,
          headers: ['Put into', 'Paid in', 'Worth', 'A year'],
          rows: known.map(({ name, past: p }) => ({
            cells: [sameTime ? name : `${name}, ${window(p)}`, shortInr(p.paid), shortInr(p.value), p.yearly == null ? 'under a year' : pct(p.yearly)],
            tones: ['', '', toneOf(p.value - p.paid), toneOf(p.yearly)],
            action: `/chart ${name}`,
            highlight: name === lead?.name,
          })),
        },
        {
          type: 'note',
          text: `One payment on the first trading day of each month, at closing prices. Dividends, costs and tax are left out.${short && t.years ? ` Prices here begin in ${monthYear(short.from)}, so this covers ${short.payments} months, not ${spanText(years.v)}.` : ''}${missing.length ? ` ${whyNot(missing, ctx)}.` : ''}`,
        },
      ]
    : [];
  const line: CardBlock[] = drawn.length
    ? [
        {
          type: 'viz',
          viz: 'balance',
          height: 225,
          data: {
            x: 'date',
            unit: 'inr',
            yLabel: 'Worth (₹)',
            xLabel: 'Month',
            series: [
              ...drawn.map((r, i) => ({ name: r.name, color: ['green', 'violet', 'blue'][i], points: thin(r.past.points).map(([d, , v]) => [d, Math.round(v)]) })),
              { name: 'Paid in', color: 'saffron', dashed: true, points: thin(drawn[0].past.points).map(([d, p]) => [d, p]) },
            ],
          },
          caption: `What the payments were worth after each close, against what had been paid in.`,
        },
      ]
    : [];
  const plan: CardBlock[] = [
    {
      type: 'viz',
      viz: 'stackarea',
      height: 225,
      data: {
        series: ['Paid in', 'Growth'],
        colors: ['blue', 'green'],
        xLabel: 'Years from now',
        yLabel: 'Worth (₹)',
        points: yearEnds(years.v).map((y) => {
          const m = Math.round(y * 12);
          return { x: y, a: monthly.v * m, b: Math.round(monthly.v * perRupee(yearly.v, m) - monthly.v * m) };
        }),
      },
      caption: `${rs(monthly.v)} a month at ${rate(yearly.v)} a year: ${shortInr(paid)} paid in and ${shortInr(worth - paid)} growth after ${spanText(years.v)}.`,
    },
    {
      type: 'kpis',
      items: [
        { label: `After ${spanText(years.v)}`, value: shortInr(worth) },
        { label: 'Paid in', value: shortInr(paid) },
        { label: 'Growth', value: shortInr(worth - paid) },
        { label: "In today's money", value: shortInr(today), sub: `if prices rise ${ASSUMED.inflation}% a year` },
      ],
    },
  ];
  const used = usedBlocks(
    [
      { what: 'Paid every month', value: rs(monthly.v), from: monthly.from },
      { what: 'Return a year', value: rate(yearly.v), from: yearly.from, why: yearly.from === 'assumed' ? ASSUMED_WHY.shares : undefined },
      yearsUsed(years.v, years.from),
      inflationUsed({ v: ASSUMED.inflation, from: 'assumed' }),
    ],
    '/sip 10000 12% 15y, and add a stock or index to see what it really did, as in /sip SBIN 10000.',
  );
  const planLine = `${rs(monthly.v)} a month for ${spanText(years.v)} at ${yearly.from === 'assumed' ? 'an assumed ' : ''}${rate(yearly.v)} a year comes to ${shortInr(worth)}, of which ${shortInr(paid)} is paid in`;
  const pills = [lead ? '/sip 10000 12% 15y' : '/sip SBIN', `/stepup ${monthly.v} 10% ${yearly.v}% ${years.v}y`, `/montecarlo ${Math.max(1, Math.round(years.v))} ${monthly.v}`, `/lumpsum ${paid} ${yearly.v}% ${years.v}y`];
  if (lead) {
    const p = lead.past;
    const headline = `${shortInr(p.paid)} put into ${lead.name} became ${shortInr(p.value)} by ${niceDate(p.to)}`;
    return {
      card: {
        kicker: `Monthly investing · ${lead.name}`,
        accent: p.value >= p.paid ? 'green' : 'red',
        headline,
        sub: `${rs(monthly.v)} on the first trading day of each month, ${window(p)}${p.yearly == null ? '' : `: ${pct(p.yearly)} a year`}. Prices only, before dividends and costs`,
        tone: toneOf(p.value - p.paid),
        blocks: [...strayNote(stray), ...line, ...past, { type: 'section', title: `The next ${spanText(years.v)} at ${yearly.from === 'assumed' ? 'an assumed ' : ''}${rate(yearly.v)} a year` }, ...plan, ...used],
      },
      summary: `${headline}, with ${rs(monthly.v)} a month${p.yearly == null ? '' : ` (${pct(p.yearly)} a year)`}, prices only. Looking ahead, ${planLine}.`,
      sources: [`NSE closing prices to ${niceDate(p.to)}`, MATHS],
      pills,
      symbols: named.filter((n) => !ctx.panel.indices[n]),
      _dataDate: p.to,
    };
  }
  return {
    card: {
      kicker: 'Monthly investing (SIP)',
      accent: 'green',
      headline: missing.length ? whyNot(missing, ctx) : `${shortInr(worth)} after ${spanText(years.v)}`,
      sub: missing.length ? `So this looks ahead instead: ${planLine}` : `${rs(monthly.v)} a month at ${yearly.from === 'assumed' ? 'an assumed ' : ''}${rate(yearly.v)} a year: ${shortInr(paid)} paid in, ${shortInr(worth - paid)} growth`,
      tone: 'up',
      blocks: [...strayNote(stray), ...plan, ...used, ...past, { type: 'note', text: NOT_A_FORECAST }],
    },
    summary: `${missing.length ? `${whyNot(missing, ctx)}. ` : ''}${planLine}.${known.length ? ` In real prices, the same ${rs(monthly.v)} a month in the ${known[0].name} from ${monthYear(known[0].past.from)} turned ${shortInr(known[0].past.paid)} into ${shortInr(known[0].past.value)} by ${niceDate(known[0].past.to)}.` : ''}`,
    sources: [MATHS, ...(known.length ? [`NSE closing prices to ${niceDate(known[0].past.to)}`] : [])],
    pills,
  };
}

// ─── Step-up SIP ────────────────────────────────────────────────────────────

function stepupCard(arg: string, ctx: RunContext): CardPayload {
  const t = readFigures(arg, [['monthly', 'amount'], ['step', 'percent'], ['rate', 'percent'], ['years', 'years']] as const);
  const monthly = ownSip(t.monthly, ctx);
  const step = pick(t.step, 10);
  const yearly = assume(t.rate, ASSUMED.shares);
  const years = ownYears(t.years, ctx);
  const how = '/stepup 10000 10% 12% 15y';
  if (monthly.v <= 0) return needsAmount(how);
  const bad = outOfRange({ rates: [step.v, yearly.v], years: [years.v] }, how);
  if (bad) return bad;
  const months = Math.round(years.v * 12);
  const i = yearly.v / 1200;
  const points = [{ y: 0, monthly: monthly.v, paid: 0, worth: 0 }];
  let paid = 0;
  let worth = 0;
  for (let m = 0; m < months; m++) {
    const now = monthly.v * Math.pow(1 + step.v / 100, Math.floor(m / 12));
    paid += now;
    worth = (worth + now) * (1 + i);
    if ((m + 1) % 12 === 0 || m === months - 1) points.push({ y: (m + 1) / 12, monthly: now, paid, worth });
  }
  const flat = monthly.v * perRupee(yearly.v, months);
  const flatPaid = monthly.v * months;
  const end = points[points.length - 1];
  const headline = `${shortInr(worth)} with the raise, ${shortInr(flat)} without`;
  return {
    card: {
      kicker: 'Monthly investing, raised every year',
      accent: 'green',
      headline,
      sub: `${rs(monthly.v)} a month, raised ${rate(step.v)} every 12 months, for ${spanText(years.v)} at ${rate(yearly.v)} a year`,
      tone: 'up',
      blocks: [
        ...strayNote(strayWords(arg)),
        {
          type: 'viz',
          viz: 'balance',
          height: 225,
          data: {
            x: 'year',
            unit: 'inr',
            xLabel: 'Years from now',
            yLabel: 'Worth (₹)',
            series: [
              { name: `Raised ${rate(step.v)} a year`, color: 'green', points: points.map((p) => [p.y, Math.round(p.worth)]) },
              { name: 'Never raised', color: 'blue', dashed: true, points: points.map((p) => [p.y, Math.round(monthly.v * perRupee(yearly.v, Math.round(p.y * 12)))]) },
            ],
          },
          caption: 'The two plans start the same. The gap is what the yearly raise adds.',
        },
        {
          type: 'kpis',
          items: [
            { label: 'Extra at the end', value: shortInr(worth - flat), sub: `for ${shortInr(paid - flatPaid)} more paid in` },
            { label: 'Paid in, raised', value: shortInr(paid) },
            { label: 'Paid in, flat', value: shortInr(flatPaid) },
            { label: 'Last payment', value: rs(end.monthly), sub: 'a month' },
          ],
        },
        {
          type: 'viz',
          viz: 'stackarea',
          height: 210,
          data: { series: ['Paid in', 'Growth'], colors: ['blue', 'green'], xLabel: 'Years from now', yLabel: 'Worth (₹)', points: points.map((p) => ({ x: p.y, a: Math.round(p.paid), b: Math.round(p.worth - p.paid) })) },
          caption: 'The raised plan: what is paid in, and what growth adds on top.',
        },
        {
          type: 'table',
          title: 'Along the way',
          headers: ['Year', 'A month', 'Paid in', 'Worth'],
          rows: someYears(years.v).flatMap((y) => points.filter((p) => p.y === y && y > 0)).map((p) => ({ cells: [String(r2(p.y)), rs(p.monthly), shortInr(p.paid), shortInr(p.worth)] })),
        },
        ...usedBlocks(
          [
            { what: 'First monthly payment', value: rs(monthly.v), from: monthly.from },
            { what: 'Raise a year', value: rate(step.v), from: step.from },
            { what: 'Return a year', value: rate(yearly.v), from: yearly.from, why: yearly.from === 'assumed' ? ASSUMED_WHY.shares : undefined },
            yearsUsed(years.v, years.from),
          ],
          `${how} (amount, raise, return, years).`,
        ),
        { type: 'note', text: NOT_A_FORECAST },
      ],
    },
    summary: `${rs(monthly.v)} a month raised ${rate(step.v)} a year for ${spanText(years.v)} at ${rate(yearly.v)} comes to ${rs(worth)}. Without the raise it is ${rs(flat)}.`,
    sources: [MATHS],
    pills: [`/sip ${monthly.v} ${yearly.v}% ${years.v}y`, '/retire', '/goal 1 crore', '/fire'],
  };
}

// ─── Once or monthly ────────────────────────────────────────────────────────

/** One amount put in at once, and the same amount in equal monthly parts from that day on, in real prices. */
function bothWays(name: string, total: number, years: number | undefined, ctx: RunContext) {
  const s = subjectOf(name, ctx)?.series;
  const unit = s && monthlySince(s.dates, s.close, 1, years);
  if (!s || !unit) return null;
  const each = total / unit.payments;
  const first = s.close[s.dates.indexOf(unit.from)];
  const at = new Map(s.dates.map((d, i) => [d, (total * s.close[i]) / first]));
  return { name, past: unit, each, atOnce: at.get(unit.to)!, spread: unit.value * each, path: unit.points.map(([d, , worth]) => [d, at.get(d)!, worth * each] as const) };
}

async function lumpsumCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const { figures, subjects, stray, lost } = typedWithName(arg, ctx, '/lumpsum SBIN 5 lakh');
  if (lost) return lost;
  const t = readFigures(figures, [['total', 'amount'], ['rate', 'percent'], ['years', 'years']] as const);
  const how = '/lumpsum 12 lakh 12% 10y';
  const total = pick(t.total, 1.2e6);
  const yearly = assume(t.rate, ASSUMED.shares);
  const years = ownYears(t.years, ctx);
  if (total.v <= 0) return needsAmount(how);
  const bad = outOfRange({ rates: [yearly.v], years: [years.v] }, how);
  if (bad) return bad;
  const months = Math.round(years.v * 12);
  const monthly = total.v / months;
  const atOnce = total.v * once(yearly.v, months);
  const spread = monthly * perRupee(yearly.v, months);
  const yearlyCount = total.v * Math.pow(1 + yearly.v / 100, years.v);
  const headline = `${shortInr(atOnce)} if invested at once, ${shortInr(spread)} if spread monthly`;

  const named = subjects.slice(0, 3);
  await Promise.all(named.filter((n) => !ctx.panel.indices[n]).map((n) => loadHistory(n, ctx)));
  const mine = named.flatMap((n) => bothWays(n, total.v, t.years, ctx) ?? []);
  const lead = mine[0];
  const nifty = named.includes('Nifty 50') ? null : bothWays('Nifty 50', total.v, lead ? lead.past.payments / 12 : t.years, ctx);
  const real = nifty ? [...mine, nifty] : mine;
  const gone = named.filter((n) => !real.some((r) => r.name === n));
  const period = real[0] ? `${niceDate(real[0].past.from)} to ${niceDate(real[0].past.to)}` : '';
  const sameTime = new Set(real.map((r) => r.past.from)).size < 2;
  const realTable: CardBlock[] = real.length
    ? [
        {
          type: 'table',
          title: `${shortInr(total.v)} in real prices, ${sameTime ? `${period}` : `worth on ${niceDate(real[0].past.to)}`}`,
          headers: ['Put into', 'At once', 'Monthly'],
          rows: real.map((r) => ({ cells: [sameTime ? r.name : `${r.name}, from ${niceDate(r.past.from)}`, shortInr(r.atOnce), shortInr(r.spread)], tones: ['', toneOf(r.atOnce - total.v), toneOf(r.spread - total.v)], highlight: r === lead, action: `/chart ${r.name}` })),
        },
        {
          type: 'note',
          text: `Monthly is ${real[0].past.payments} equal payments, one on the first trading day of each month. Closing prices only: dividends, costs and what the waiting money earned are left out.${real[0].past.cut && t.years ? ` Prices here begin in ${monthYear(real[0].past.from)}, so this is shorter than ${spanText(t.years)}.` : ''}`,
        },
      ]
    : [];
  if (lead) {
    const best = lead.atOnce >= lead.spread;
    const won = `${shortInr(total.v)} put into ${lead.name} became ${shortInr(lead.atOnce)} at once, ${shortInr(lead.spread)} monthly`;
    return {
      card: {
        kicker: `At once or monthly · ${lead.name}`,
        accent: 'blue',
        headline: won,
        sub: `${niceDate(lead.past.from)} to ${niceDate(lead.past.to)}, prices only. ${best ? 'Putting it all in on the first day' : 'Spreading it out'} left ${shortInr(Math.abs(lead.atOnce - lead.spread))} more`,
        tone: 'blue',
        blocks: [
          ...strayNote(stray),
          {
            type: 'viz',
            viz: 'balance',
            height: 225,
            data: {
              x: 'date',
              unit: 'inr',
              xLabel: 'Date',
              yLabel: 'Worth (₹)',
              series: [
                { name: 'All at once', color: 'green', points: thin(lead.path.map(([d, a]) => [d, Math.round(a)])) },
                { name: 'Paid in monthly', color: 'blue', points: thin(lead.path.map(([d, , m]) => [d, Math.round(m)])) },
              ],
            },
            caption: 'What had been put in was worth this much at each close. The monthly line starts low because the money goes in a part at a time.',
          },
          ...realTable,
          ...usedBlocks([{ what: 'Total amount', value: shortInr(total.v), from: total.from }, { what: 'Months', value: `${lead.past.payments}`, from: t.years && !lead.past.cut ? 'typed' : 'data', why: t.years && !lead.past.cut ? undefined : 'All the whole months held here' }], '/lumpsum SBIN 5 lakh 2y, or leave the stock out for an assumed return, as in /lumpsum 12 lakh 12% 10y.'),
          ...strayNote(t.rate == null ? '' : `The ${rate(t.rate)} is not needed for real prices, so it is left out.`),
        ],
      },
      summary: `${won}, ${niceDate(lead.past.from)} to ${niceDate(lead.past.to)}, prices only.`,
      sources: [`NSE closing prices, ${period}`, MATHS],
      symbols: named.filter((n) => !ctx.panel.indices[n]),
      _dataDate: lead.past.to,
      pills: [`/sip ${lead.name}`, `/fd ${lead.name}`, `/lumpsum ${total.v} 12% 10y`, `/returns ${lead.name}`],
    };
  }
  return {
    card: {
      kicker: 'At once or monthly',
      accent: 'green',
      headline: gone.length ? whyNot(gone, ctx) : headline,
      sub: gone.length ? `At ${yearly.from === 'assumed' ? 'an assumed ' : ''}${rate(yearly.v)} a year, ${shortInr(total.v)} over ${spanText(years.v)} becomes ${headline}` : `${shortInr(total.v)} today, or ${rs(monthly)} a month for ${months} months, both at ${rate(yearly.v)} a year`,
      tone: 'up',
      blocks: [
        ...strayNote(stray),
        {
          type: 'viz',
          viz: 'balance',
          height: 225,
          data: {
            x: 'year',
            unit: 'inr',
            xLabel: 'Years from now',
            yLabel: 'Worth (₹)',
            series: [
              { name: 'All at once', color: 'green', points: yearEnds(years.v).map((y) => [y, Math.round(total.v * once(yearly.v, Math.round(y * 12)))]) },
              { name: 'Spread monthly', color: 'blue', points: yearEnds(years.v).map((y) => [y, Math.round(monthly * perRupee(yearly.v, Math.round(y * 12)))]) },
            ],
          },
          caption: 'The same total, in two ways.',
        },
        {
          type: 'kpis',
          items: [
            { label: 'All at once', value: shortInr(atOnce), sub: `${(atOnce / total.v).toFixed(2)} times` },
            { label: 'Spread monthly', value: shortInr(spread), sub: `${(spread / total.v).toFixed(2)} times` },
            { label: 'Difference', value: shortInr(atOnce - spread) },
          ],
        },
        {
          type: 'verdict',
          title: 'Why at once comes out ahead here',
          badge: 'Time invested',
          tone: 'blue',
          summary: `All the money grows for the whole time, while a monthly payment grows for half of it on average. That holds only while the return is positive. If prices fall first, paying monthly buys more at the lower prices.`,
        },
        ...usedBlocks(
          [
            { what: 'Total amount', value: shortInr(total.v), from: total.from },
            { what: 'Return a year', value: rate(yearly.v), from: yearly.from, why: yearly.from === 'assumed' ? ASSUMED_WHY.shares : undefined },
            yearsUsed(years.v, years.from),
          ],
          how,
        ),
        ...realTable,
        { type: 'note', text: `The yearly return is added as a twelfth each month in both, to compare like with like. Added once a year instead, as /grow does, all at once comes to ${shortInr(yearlyCount)}. ${NOT_A_FORECAST}` },
      ],
    },
    summary: `${gone.length ? `${whyNot(gone, ctx)}. ` : ''}${shortInr(total.v)} at ${rate(yearly.v)} for ${spanText(years.v)}: ${headline}.`,
    sources: [MATHS, ...(real.length ? [`NSE closing prices, ${period}`] : [])],
    pills: [`/grow ${total.v} ${yearly.v}% ${years.v}y`, `/sip ${Math.round(monthly)} ${yearly.v}% ${years.v}y`, '/lumpsum SBIN', '/fd SBIN'],
  };
}

// ─── Growth and goals ───────────────────────────────────────────────────────

function growCard(arg: string, ctx: RunContext): CardPayload {
  const t = readFigures(arg, [['start', 'amount'], ['rate', 'percent'], ['years', 'years'], ['inflation', 'percent']] as const);
  const how = '/grow 1 lakh 12% 10y';
  const start = pick(t.start, 100000);
  const yearly = assume(t.rate, ASSUMED.shares);
  const years = ownYears(t.years, ctx);
  const inflation = assume(t.inflation, ASSUMED.inflation);
  if (start.v <= 0) return needsAmount(how);
  const bad = outOfRange({ rates: [yearly.v, inflation.v], years: [years.v] }, how);
  if (bad) return bad;
  const at = (y: number) => start.v * Math.pow(1 + yearly.v / 100, y);
  const real = (y: number) => at(y) / Math.pow(1 + inflation.v / 100, y);
  const end = at(years.v);
  const doubles = yearly.v > 0 ? Math.log(2) / Math.log(1 + yearly.v / 100) : null;
  return {
    card: {
      kicker: 'Growth of one amount',
      accent: 'green',
      headline: `${shortInr(start.v)} becomes ${shortInr(end)} in ${spanText(years.v)}`,
      sub: `At ${yearly.from === 'assumed' ? 'an assumed ' : ''}${rate(yearly.v)} a year, ${(end / start.v).toFixed(2)} times. It would buy what ${shortInr(real(years.v))} buys today`,
      tone: 'up',
      blocks: [
        ...strayNote(strayWords(arg)),
        { type: 'viz', viz: 'growth', height: 220, data: { start: start.v, rate: yearly.v, years: years.v, inflation: inflation.v }, caption: `The dashed line is the same money in what it can buy today, if prices rise ${rate(inflation.v)} a year.` },
        {
          type: 'table',
          title: 'Along the way',
          headers: ['After', 'Worth', "In today's money"],
          rows: someYears(years.v).map((y) => ({ cells: [spanText(y), shortInr(at(y)), shortInr(real(y))] })),
        },
        ...(doubles ? [{ type: 'note' as const, text: `At ${rate(yearly.v)} a year money doubles in ${doubles.toFixed(1)} years. Growth here is added once a year.` }] : []),
        ...usedBlocks(
          [
            { what: 'Amount at the start', value: shortInr(start.v), from: start.from },
            { what: 'Return a year', value: rate(yearly.v), from: yearly.from, why: yearly.from === 'assumed' ? ASSUMED_WHY.shares : undefined },
            yearsUsed(years.v, years.from),
            inflationUsed(inflation),
          ],
          how,
        ),
        { type: 'note', text: NOT_A_FORECAST },
      ],
    },
    summary: `${shortInr(start.v)} at ${rate(yearly.v)} a year becomes ${shortInr(end)} in ${spanText(years.v)}, which would buy what ${shortInr(real(years.v))} buys today.`,
    sources: [MATHS],
    pills: [`/fd SBIN`, `/goal ${Math.round(end)} ${start.v}`, `/lumpsum ${start.v} ${yearly.v}% ${years.v}y`, '/montecarlo'],
  };
}

function goalCard(arg: string): CardPayload {
  const t = readFigures(arg, [['target', 'amount'], ['now', 'amount'], ['rate', 'percent'], ['years', 'years']] as const);
  const how = '/goal 50 lakh 5 lakh 12% 10y';
  const target = pick(t.target, 5e6);
  // With a goal typed and nothing else, nothing is counted as saved: an example there would pass for the visitor's own money.
  const now = t.target != null && t.now == null ? { v: 0, from: 'assumed' as const } : pick(t.now, Math.min(500000, target.v / 2));
  const yearly = assume(t.rate, ASSUMED.shares);
  if (target.v <= 0 || now.v < 0) return needsAmount(how);
  const bad = outOfRange({ rates: [yearly.v], years: t.years == null ? [] : [t.years] }, how);
  if (bad) return bad;
  const used = usedBlocks(
    [
      { what: 'Amount to reach', value: shortInr(target.v), from: target.from },
      { what: 'Money you have now', value: shortInr(now.v), from: now.from, why: now.from === 'assumed' ? 'None was typed' : undefined },
      { what: 'Return a year', value: rate(yearly.v), from: yearly.from, why: yearly.from === 'assumed' ? ASSUMED_WHY.shares : undefined },
      ...(now.v === 0 || t.years ? [yearsUsed(t.years ?? 10, t.years ? 'typed' : 'example')] : []),
    ],
    `${how} (goal, money now, return, years).`,
  );
  if (now.v >= target.v) {
    return {
      card: { kicker: `Reaching ${shortInr(target.v)}`, accent: 'green', headline: `Already there: ${shortInr(now.v)} now, ${shortInr(target.v)} wanted`, sub: 'Nothing more has to be saved for it', tone: 'up', blocks: [...strayNote(strayWords(arg)), ...used] },
      summary: `${shortInr(now.v)} is already at or above the goal of ${shortInr(target.v)}.`,
      sources: [MATHS],
      pills: ['/goal 1 crore 5 lakh', '/swp 1 crore 80000 8%', '/grow 5 lakh 12% 10y'],
    };
  }
  if (now.v === 0) return goalFromZero(target.v, yearly.v, t.years ?? 10, strayWords(arg), used);
  const alone = yearsToGoal(now.v, target.v, yearly.v);
  const rates = [...new Set([8, 12, 15, 20, yearly.v])].filter((r) => r > 0).sort((a, b) => a - b);
  const paths = rates.length > 4 ? rates.filter((r) => r !== (yearly.v > 15 ? 8 : 20)) : rates;
  // The money there now grows as in /grow, and the monthly saving as in /sip, so the three cards agree.
  const monthly = (years: number) => Math.max(0, target.v - now.v * Math.pow(1 + yearly.v / 100, years)) / perRupee(yearly.v, Math.round(years * 12));
  const spans = [...new Set([5, 10, 15, 20, ...(t.years ? [t.years] : [])])].sort((a, b) => a - b);
  const headline = t.years
    ? monthly(t.years) > 0 ? `${rs(monthly(t.years))} a month reaches ${shortInr(target.v)} in ${spanText(t.years)}` : `${shortInr(now.v)} is enough for ${shortInr(target.v)} in ${spanText(t.years)}`
    : alone == null ? `Never at 0% a year: add ${rs(monthly(10))} a month to get there in 10 years` : `${formatYears(alone)} at ${rate(yearly.v)} a year`;
  const aloneText = alone == null ? 'Without growth or more saving it is never reached' : `${shortInr(now.v)} alone gets there in ${formatYears(alone)} at ${rate(yearly.v)} a year`;
  return {
    card: {
      kicker: `Reaching ${shortInr(target.v)}`,
      accent: 'blue',
      headline,
      sub: t.years ? `On top of ${shortInr(now.v)} now, at ${rate(yearly.v)} a year. ${aloneText}` : `Starting with ${shortInr(now.v)} and adding nothing: it has to grow ${(target.v / now.v).toFixed(1)} times`,
      tone: 'blue',
      blocks: [
        ...strayNote(strayWords(arg)),
        {
          type: 'viz',
          viz: 'goal',
          height: 170,
          data: { now: Math.round(now.v), goal: Math.round(target.v), years: Object.fromEntries(rates.map((r) => [rate(r), r2(yearsToGoal(now.v, target.v, r)!)])) },
          caption: `How much of ${shortInr(target.v)} is there now, and the years it needs at different yearly returns.`,
        },
        { type: 'viz', viz: 'paths', height: 225, data: { now: Math.round(now.v), goal: Math.round(target.v), rates: paths }, caption: `${shortInr(now.v)} growing at ${paths.join('%, ')}% a year, with nothing added.` },
        {
          type: 'table',
          title: `To get there sooner, at ${rate(yearly.v)} a year`,
          headers: ['In', 'Save a month'],
          rows: spans.map((y) => ({ cells: [spanText(y), monthly(y) > 0 ? rs(monthly(y)) : 'Nothing more'], highlight: y === t.years })),
        },
        ...used,
        { type: 'note', text: NOT_A_FORECAST },
      ],
    },
    summary: `From ${shortInr(now.v)} to ${shortInr(target.v)}: ${alone == null ? 'never' : formatYears(alone)} at ${rate(yearly.v)} a year with nothing added.${t.years ? ` ${headline}.` : ` Saving ${rs(monthly(10))} a month as well gets there in 10 years.`}`,
    sources: [MATHS],
    pills: [`/goal ${target.v} ${now.v} ${yearly.v}% 10y`, `/grow ${now.v} ${yearly.v}% 10y`, '/fire', '/montecarlo'],
  };
}

/** Starting from nothing, the only answer is what to put in every month. */
function goalFromZero(target: number, yearly: number, years: number, stray: string, used: CardBlock[]): CardPayload {
  const monthly = (y: number) => target / perRupee(yearly, Math.round(y * 12));
  const paidIn = monthly(years) * Math.round(years * 12);
  const spans = [...new Set([5, 10, 15, 20, years])].sort((a, b) => a - b);
  const headline = `${rs(monthly(years))} a month reaches ${shortInr(target)} in ${spanText(years)}`;
  const sub = `Starting from nothing, at ${rate(yearly)} a year. You would put in ${shortInr(paidIn)}${yearly > 0 ? ` and growth would add ${shortInr(target - paidIn)}` : ''}`;
  return {
    card: {
      kicker: `Reaching ${shortInr(target)}`,
      accent: 'blue',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        ...strayNote(stray),
        {
          type: 'viz',
          viz: 'balance',
          height: 220,
          data: { x: 'year', unit: 'inr', xLabel: 'Years from now', yLabel: 'Savings (₹)', series: [{ name: 'Savings', color: 'green', points: yearEnds(years).map((y) => [y, Math.round(monthly(years) * perRupee(yearly, Math.round(y * 12)))]) }], marker: { value: Math.round(target), label: `Goal ${shortInr(target)}` } },
          caption: `What ${rs(monthly(years))} a month adds up to, year by year.`,
        },
        { type: 'table', title: `Saving a month for ${shortInr(target)}, at ${rate(yearly)} a year`, headers: ['In', 'Save a month'], rows: spans.map((y) => ({ cells: [spanText(y), rs(monthly(y))], highlight: y === years })) },
        ...used,
        { type: 'note', text: NOT_A_FORECAST },
      ],
    },
    summary: `${headline}. ${sub}.`,
    sources: [MATHS],
    pills: [`/sip ${Math.round(monthly(years))} ${yearly} ${years}`, `/goal ${target} ${Math.round(target / 10)} ${yearly}% ${years}y`, '/montecarlo'],
  };
}

// ─── Retirement ─────────────────────────────────────────────────────────────

function retireCard(arg: string, ctx: RunContext): CardPayload {
  const t = readFigures(arg, [['spend', 'amount'], ['until', 'years'], ['during', 'years'], ['inflation', 'percent'], ['before', 'percent'], ['after', 'percent']] as const);
  const how = '/retire 50000 25y 25y 6% 12% 8%';
  const spend = ownSpend(t.spend, ctx);
  const own = isOwnFigure(ctx.profile, 'age') && ctx.profile.age < 59;
  const until = t.until == null && own ? { v: 60 - ctx.profile.age, from: 'saved' as const } : pick(t.until, 25);
  const during = pick(t.during, 25);
  const inflation = assume(t.inflation, ASSUMED.inflation);
  const before = assume(t.before, ASSUMED.shares);
  const after = assume(t.after, ASSUMED.mixed);
  if (spend.v <= 0) return needsAmount(how);
  const bad = outOfRange({ rates: [inflation.v, before.v, after.v], years: [until.v, during.v] }, how);
  if (bad) return bad;
  const yearsIn = Math.max(1, Math.round(during.v));
  const months = Math.round(until.v * 12);
  const firstYear = spend.v * 12 * Math.pow(1 + inflation.v / 100, until.v);
  const step = (1 + inflation.v / 100) / (1 + after.v / 100);
  const corpus = Array.from({ length: yearsIn }, (_, k) => firstYear * Math.pow(step, k)).reduce((a, b) => a + b, 0);
  const sip = corpus / perRupee(before.v, months);
  const points: [number, number][] = yearEnds(until.v).map((y) => [y, Math.round(sip * perRupee(before.v, Math.round(y * 12)))]);
  let left = corpus;
  for (let k = 0; k < yearsIn; k++) {
    left = Math.max(0, (left - firstYear * Math.pow(1 + inflation.v / 100, k)) * (1 + after.v / 100));
    points.push([r2(until.v + k + 1), Math.round(left)]);
  }
  const headline = `${shortInr(corpus)} needed, or ${rs(sip)} a month from now`;
  return {
    card: {
      kicker: 'Retirement plan',
      accent: 'blue',
      headline,
      sub: `To spend what ${rs(spend.v)} a month buys today, for ${spanText(yearsIn)}, starting in ${spanText(until.v)}`,
      tone: 'blue',
      blocks: [
        ...strayNote(strayWords(arg)),
        {
          type: 'viz',
          viz: 'balance',
          height: 230,
          data: { x: 'year', unit: 'inr', xLabel: 'Years from now', yLabel: 'Savings (₹)', series: [{ name: 'Savings', color: 'green', points }], marker: { value: Math.round(corpus), label: `Needed ${shortInr(corpus)}` }, marks: [{ x: until.v, label: 'Retire' }] },
          caption: 'Savings build up until retirement, then pay for each year and reach zero at the end.',
        },
        {
          type: 'kpis',
          items: [
            { label: 'Needed at retirement', value: shortInr(corpus) },
            { label: 'To save from now', value: rs(sip), sub: 'a month' },
            { label: 'Spending then', value: rs(firstYear / 12), sub: `a month, for what ${rs(spend.v)} buys today` },
            { label: 'Paid in by then', value: shortInr(sip * months), sub: `over ${spanText(until.v)}` },
          ],
        },
        ...usedBlocks(
          [
            { what: 'Spending a month, today', value: rs(spend.v), from: spend.from },
            { ...yearsUsed(until.v, until.from, 'Years until retirement'), why: until.from === 'saved' ? 'From the age in your profile to 60' : undefined },
            yearsUsed(yearsIn, during.from, 'Years in retirement'),
            inflationUsed(inflation),
            { what: 'Return before retiring', value: rate(before.v), from: before.from, why: before.from === 'assumed' ? ASSUMED_WHY.shares : undefined },
            { what: 'Return after retiring', value: rate(after.v), from: after.from, why: after.from === 'assumed' ? ASSUMED_WHY.mixed : undefined },
          ],
          `${how} (spending, years until, years in, price rise, return before, return after).`,
        ),
        { type: 'note', text: `Each year's spending is set aside at the start of that year, and the rest keeps earning. Money you already have, a pension and tax are left out. ${NOT_A_FORECAST}` },
      ],
    },
    summary: `Retiring in ${spanText(until.v)} and spending what ${rs(spend.v)} a month buys today for ${spanText(yearsIn)} needs ${shortInr(corpus)}, or ${rs(sip)} saved every month until then.`,
    sources: [MATHS],
    pills: [`/fire ${spend.v}`, `/swp ${Math.round(corpus)} ${Math.round(firstYear / 12)} ${after.v}% ${inflation.v}%`, '/glidepath', `/sip ${Math.round(sip)} ${before.v}% ${until.v}y`],
  };
}

// ─── Monthly withdrawals ────────────────────────────────────────────────────

const LONGEST = 50 * 12;

/** Takes `out` at the end of each month from money earning `yearly`, raising it by `raise` every 12 months. */
function drain(corpus: number, out: number, yearly: number, raise: number): { months: number | null; last: number; points: [number, number][] } {
  const points: [number, number][] = [[0, corpus]];
  let left = corpus;
  for (let m = 1; m <= LONGEST; m++) {
    const now = out * Math.pow(1 + raise / 100, Math.floor((m - 1) / 12));
    left = left * (1 + yearly / 1200) - now;
    if (left < 0) {
      points.push([m / 12, 0]);
      return { months: m - 1, last: left + now, points };
    }
    if (m % 12 === 0) points.push([m / 12, Math.round(left)]);
  }
  return { months: null, last: left, points };
}

function swpCard(arg: string): CardPayload {
  const t = readFigures(arg, [['corpus', 'amount'], ['out', 'amount'], ['rate', 'percent'], ['raise', 'percent']] as const);
  const how = '/swp 1 crore 80000 8%';
  const corpus = pick(t.corpus, 1e7);
  const out = pick(t.out, t.corpus != null ? Math.round(t.corpus * 0.006) : 80000);
  const yearly = assume(t.rate, ASSUMED.mixed);
  const raise = assume(t.raise, ASSUMED.inflation);
  if (corpus.v <= 0 || out.v <= 0) return needsAmount(how);
  const bad = outOfRange({ rates: [yearly.v, raise.v] }, how);
  if (bad) return bad;
  const flat = drain(corpus.v, out.v, yearly.v, 0);
  const rising = drain(corpus.v, out.v, yearly.v, raise.v);
  const lasts = (d: typeof flat) => (d.months == null ? 'more than 50 years' : monthsText(d.months));
  const firstInterest = (corpus.v * yearly.v) / 1200;
  const headline = flat.months == null ? `${shortInr(corpus.v)} is not used up by ${rs(out.v)} a month` : `${shortInr(corpus.v)} lasts ${lasts(flat)}`;
  const sub =
    flat.months == null
      ? `At ${rate(yearly.v)} a year it earns ${rs(firstInterest)} in the first month${firstInterest >= out.v ? ', at least as much as is taken out' : ''}. After 50 years ${shortInr(flat.last)} is left`
      : `Taking out ${rs(out.v)} a month while the rest earns ${rate(yearly.v)} a year. ${flat.months} full withdrawals, then ${rs(flat.last)} is left`;
  return {
    card: {
      kicker: 'Monthly withdrawals (SWP)',
      accent: flat.months == null ? 'green' : 'blue',
      headline,
      sub,
      tone: flat.months == null ? 'up' : 'blue',
      blocks: [
        ...strayNote(strayWords(arg)),
        {
          type: 'viz',
          viz: 'balance',
          height: 225,
          data: {
            x: 'year',
            unit: 'inr',
            xLabel: 'Years from now',
            yLabel: 'Money left (₹)',
            series: [
              { name: 'Same amount every month', color: 'blue', points: flat.points },
              { name: `Raised ${rate(raise.v)} a year`, color: 'saffron', dashed: true, points: rising.points },
            ],
          },
          caption: 'The money left at the end of each year. The dashed line takes out more every year, to keep up with prices.',
        },
        {
          type: 'kpis',
          items: [
            { label: 'Same amount', value: flat.months == null ? '50+ years' : `${(flat.months / 12).toFixed(1)} years`, sub: flat.months == null ? 'not used up' : `${flat.months} months` },
            { label: `Raised ${rate(raise.v)} a year`, value: rising.months == null ? '50+ years' : `${(rising.months / 12).toFixed(1)} years`, sub: rising.months == null ? 'not used up' : `${rising.months} months` },
            { label: 'Taken out in all', value: shortInr(out.v * (flat.months ?? 600) + (flat.months == null ? 0 : flat.last)), sub: flat.months == null ? 'in 50 years, same amount' : 'at the same amount' },
            { label: 'Lasts for ever at', value: rs(firstInterest), sub: 'a month or less' },
          ],
        },
        ...usedBlocks(
          [
            { what: 'Money at the start', value: shortInr(corpus.v), from: corpus.from },
            { what: 'Taken out a month', value: rs(out.v), from: out.from },
            { what: 'Return a year', value: rate(yearly.v), from: yearly.from, why: yearly.from === 'assumed' ? ASSUMED_WHY.mixed : undefined },
            { what: 'Yearly raise, dashed line', value: rate(raise.v), from: raise.from, why: raise.from === 'assumed' ? 'A round guess for how fast prices rise' : undefined },
          ],
          `${how}, or ${how} 5% for a 5% yearly raise.`,
        ),
        { type: 'note', text: `Withdrawals are at the end of each month. Tax is left out. ${NOT_A_FORECAST} A bad first few years would use the money up sooner.` },
      ],
    },
    summary: `${headline}. ${sub}. If the withdrawal is raised ${rate(raise.v)} a year, it lasts ${lasts(rising)}.`,
    sources: [MATHS],
    pills: ['/retire 50000 25y 25y', '/fire', '/divladder 50000', '/debtladder'],
  };
}

// ────────────────────────────────────────────────────────────────────────────

export const SAVING: Record<string, (arg: string, ctx: RunContext) => CardPayload | Promise<CardPayload>> = {
  sip: sipCard,
  stepup: stepupCard,
  lumpsum: lumpsumCard,
  grow: growCard,
  goal: goalCard,
  retire: retireCard,
  swp: swpCard,
};
