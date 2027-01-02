/** One company's filed results: the latest quarter as a flow, against the quarter before and a year earlier, its margins, costs and earnings per share. */
import type { Quarter } from '../../core/dataFiles';
import type { CardBlock, CardPayload, TableRow } from '../../types';
import { inr, num, r2 } from '../format';
import { listed, moved, niceDate, note, sentence, shareChangesOf, signed, type CorporateAction } from '../kit';
import { asShown, type Asked } from './companyBase';
import { termsOf } from './eventsData';
import {
  against, againstBefore, at, cr, crMove, dayOf, earlier, earned, FACTS_SOURCE, figure, filedOn, growth, incomeOf, isInsurer, lastYearOf, linesOf, nameOfQuarter, noResults, operatingOf, perHundred, profitOf,
  quarterBefore, quarterMonths, quarterName, RESULTS_SOURCE, resultsOf, rupees, salesOf, salesWord, shareCount, spanWord, toneOfChange, unreadNote, valueOf, versus, withSubsidiaries, yearBefore, type Results,
} from './companyResults';

const TITLES: Record<string, string> = {
  flow: 'Where its money went', qoq: 'Against the quarter before', yoy: 'Against a year earlier', salesgrowth: 'Sales growth', margintrend: 'Margins',
  costmix: 'Where each ₹100 goes', profitbridge: 'From sales to profit', epstrend: 'Earnings per share',
};
const points = (now: number | null, then: number | null) => (now == null || then == null ? '—' : `${signed(asShown(now) - asShown(then), 1)} pts`);
const before = (r: Results) => `the ${spanWord(r.last)} before`;
/** "3.2%", without the sign, for a margin. */
const share = (v: number | null) => (v == null ? '—' : `${v < 0 ? '−' : ''}${num(Math.abs(v), v && Math.abs(v) < 0.05 ? 2 : 1)}%`);

/** What stands behind the figures: when they were filed, for whom, and which quarters are left out and why. */
function basisNote(r: Results, extra = ''): CardBlock {
  const q = r.last;
  const others = r.all.length - r.run.length;
  return note([
    `Figures ${withSubsidiaries(q)} (${q.basis === 1 ? 'consolidated' : 'standalone'}), filed with NSE on ${filedOn(q)}${q.audited ? ' and audited' : ', not audited'}.`,
    others ? `${others === 1 ? 'One other period is' : `${others} other periods are`} filed on another form or basis, or for another length, so ${others === 1 ? 'it is' : 'they are'} not set beside these.` : '',
    unreadNote(r),
    salesOf(q) < 0 ? `Its ${salesWord(q).toLowerCase()} is below zero: for a company that holds investments, a fall in their value is taken off it.` : '',
    extra.trim(),
  ].filter(Boolean).join(' '));
}

interface Parts { headline: string; sub?: string; tone?: string; blocks: CardBlock[]; summary?: string; note?: string; sources?: string[] }
function resultsCard({ id, sym, ctx }: Asked, r: Results, p: Parts): CardPayload {
  const sub = p.sub ?? `${quarterMonths(r.last.end, r.last.months)}, ${withSubsidiaries(r.last)}`;
  const next = ['qoq', 'profitbridge', 'margintrend', 'costmix', 'epstrend', 'flow'].filter((x) => x !== id).slice(0, 3);
  return {
    card: { kicker: `${id === 'profitbridge' && r.last.kind !== 1 ? 'From income to profit' : TITLES[id]} · ${sym} · ${nameOfQuarter(r.last)}`, accent: 'blue', headline: p.headline, sub, tone: p.tone ?? 'blue', blocks: [...p.blocks, basisNote(r, p.note)] },
    summary: p.summary ?? `${p.headline}. ${sub}.`,
    sources: [RESULTS_SOURCE, ...(p.sources || [])],
    symbols: [sym],
    pills: [...next.map((x) => `/${x} ${sym}`), `/peband ${sym}`, `/peers ${sym}`],
    _dataDate: ctx.panel.asOf,
  };
}

/** Every quarter from the first held to the last, with null where one is missing, so a table can name the gap. */
function calendar(r: Results): { end: number; q: Quarter | undefined }[] {
  const out: { end: number; q: Quarter | undefined }[] = [];
  for (let end = r.last.end; end >= r.run[0].end; end = earlier(end, r.last.months)) out.unshift({ end, q: at(r, end) });
  return out;
}
const missingRow = (r: Results, end: number, cells: number): TableRow => ({ cells: [quarterName(end, r.last.months), 'not held', ...Array<string>(cells - 2).fill('')] });

/** Which lines moved the profit between two quarters: what each added to it, or took from it. */
function movesBetween(now: Quarter, then: Quarter): { label: string; value: number; note: string }[] {
  const [a, b] = [linesOf(now), linesOf(then)];
  const keys = [...a, ...b.filter((l) => !a.some((x) => x.key === l.key))];
  return keys.map(({ key, label }) => {
    const [x, y] = [a, b].map((lines) => lines.find((l) => l.key === key)?.effect ?? 0);
    const size = (v: number) => cr(x * y < 0 ? v : Math.abs(v));
    return { label, value: r2(x - y), note: `${size(y)} → ${size(x)}` };
  }).filter((m) => m.value !== 0);
}
function movesChart(now: Quarter, then: Quarter): CardBlock {
  const items = movesBetween(now, then).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const small = items.some((m) => Math.abs(m.value) < 100);
  return {
    type: 'viz', viz: 'divbars', height: 66 + items.length * 24,
    data: { unit: '₹ Cr', digits: small ? 1 : 0, xLabel: `Effect on profit, ${nameOfQuarter(then)} to ${nameOfQuarter(now)} (₹ Cr)`, yLabel: 'Line', legend: ['Added to profit', 'Took from profit'], items },
    caption: `What each line added to profit or took from it. A cost that grew takes from it. Together: ${crMove(profitOf(now) - profitOf(then))}.`,
  };
}

// ─── /flow ──────────────────────────────────────────────────────────────────

/** Names short enough for the room beside the flow. The table below it has the full ones. */
const BESIDE: Record<string, string> = { materials: 'Materials', afterTax: 'After-tax items', rest: 'Claims and costs' };
function flowCard(a: Asked, r: Results): CardPayload {
  const q = r.last;
  const lines = linesOf(q).filter((l) => r2(l.effect));
  const profit = profitOf(q);
  const into = [...lines.filter((l) => l.effect > 0), ...(profit < 0 ? [{ key: 'loss', label: 'Loss', effect: -profit }] : [])];
  const out = [...lines.filter((l) => l.effect < 0).sort((x, y) => x.effect - y.effect), ...(r2(profit) > 0 ? [{ key: 'profit', label: 'Profit', effect: -profit }] : [])];
  const all = into.reduce((t, l) => t + l.effect, 0);
  const top = out.find((l) => l.key !== 'profit' && l.key !== 'revenue');
  const kept = perHundred(profit, q);
  const headline = `${a.sym} ${earned(profit)} in ${nameOfQuarter(q)}${profit > 0 && kept != null ? `: ${rupees(kept)} ${isInsurer(q) ? 'for each ₹100 of premium' : 'of each ₹100 that came in'}` : ''}`;
  const history = calendar(r).filter((c) => c.q);
  return resultsCard(a, r, {
    headline,
    sub: `${quarterMonths(q.end, q.months)}, ${withSubsidiaries(q)}. ${salesWord(q)} ${cr(salesOf(q))}${top && !isInsurer(q) ? `; the largest cost was ${top.label.toLowerCase()}, ${cr(-top.effect)}` : ''}`,
    tone: profit < 0 ? 'down' : 'blue',
    blocks: [
      {
        type: 'viz', viz: 'sankey', height: 150 + Math.max(into.length, out.length) * 36,
        data: {
          unit: '₹ Cr',
          nodes: [
            ...into.map((l) => ({ id: `in-${l.key}`, label: BESIDE[l.key] ?? l.label, col: 0, color: l.key === 'loss' ? 'red' : l.key === 'revenue' ? 'blue' : 'violet' })),
            { id: 'all', label: 'Money in', col: 1, color: 'blue' },
            ...out.map((l) => ({ id: `out-${l.key}`, label: BESIDE[l.key] ?? l.label, col: 2, color: l.key === 'profit' ? 'green' : l.key === 'tax' ? 'red' : 'saffron' })),
          ],
          links: [...into.map((l) => ({ from: `in-${l.key}`, to: 'all', value: r2(l.effect) })), ...out.map((l) => ({ from: 'all', to: `out-${l.key}`, value: r2(-l.effect) }))],
        },
        caption: `Left: where ${cr(all)} came from. Right: where it went.${profit < 0 ? ' Costs were larger than what came in, and the loss is the difference.' : ''}`,
      },
      ...(history.length > 1
        ? [{
            type: 'viz' as const, viz: 'combo', height: 215,
            data: { unit: '₹ Cr', yLabel: '₹ Cr', xLabel: sentence(spanWord(q)), bars: [incomeName(q), 'Net profit'], barColors: ['blue', history.every((c) => profitOf(c.q!) < 0) ? 'red' : 'green'], lines: [], items: history.map((c) => ({ label: quarterName(c.end, q.months), bars: [r2(incomeOf(c.q!)), r2(profitOf(c.q!))], lines: [] })) },
            caption: `${incomeName(q)} and the profit left of it, in each ${spanWord(q)} held.`,
          }]
        : []),
      {
        type: 'table', title: `${nameOfQuarter(q)}, line by line`, headers: ['', 'Amount', 'Of each ₹100'],
        rows: [...lines.map((l) => ({ cells: [l.label, cr(l.effect), rupees(perHundred(l.effect, q))] })), { cells: ['Net profit', cr(profit), rupees(kept)], highlight: true }],
      },
    ],
    note: isInsurer(q) ? 'The filing form of insurers gives no single costs, so they are in one line: profit before tax less premium.' : `"Of each ₹100" is a share of all income. ${lines.some((l) => l.key === 'depreciation') ? 'Depreciation is the cost of machines and buildings spread over the years they last.' : ''}`,
  });
}
const noIncome = (q: Quarter) => (incomeOf(q) < 0 ? 'an income below zero' : 'no income');
const incomeName = (q: Quarter) => (isInsurer(q) ? salesWord(q) : 'All income');

// ─── /qoq and /yoy ──────────────────────────────────────────────────────────

/** Sales and profit of each quarter held with the change from the one `gap` months earlier. */
function sideBySide(r: Results, gap: number, when: string): CardBlock[] {
  const cal = calendar(r);
  const older = (q: Quarter) => at(r, earlier(q.end, gap));
  const grew = (q: Quarter, of: (x: Quarter) => number) => { const o = older(q); return o ? growth(of(q), of(o)) : null; };
  const lines = cal.some((c) => c.q && older(c.q));
  return [
    ...(r.run.length > 1
      ? [{
          type: 'viz' as const, viz: 'combo', height: 235,
          data: {
            unit: '₹ Cr', yLabel: '₹ Cr', xLabel: sentence(spanWord(r.last)), bars: [salesWord(r.last), 'Net profit'], barColors: ['blue', cal.every((c) => !c.q || profitOf(c.q) < 0) ? 'red' : 'green'],
            ...(lines ? { lineUnit: '%', lineLabel: 'Change', lines: [`${salesWord(r.last)}, change`], lineColors: ['saffron'] } : { lines: [] }),
            items: cal.filter((c) => c.q).map((c) => ({ label: quarterName(c.end, r.last.months), bars: [r2(salesOf(c.q!)), r2(profitOf(c.q!))], lines: lines ? [grew(c.q!, salesOf) == null ? null : r2(grew(c.q!, salesOf)!)] : [] })),
          },
          caption: `${salesWord(r.last)} and net profit by ${spanWord(r.last)}${lines ? `. The line is the change in ${salesWord(r.last).toLowerCase()} from ${when}` : ''}.${cal.some((c) => !c.q) ? ` Not held: ${listed(cal.filter((c) => !c.q).map((c) => quarterName(c.end, r.last.months)))}.` : ''}`,
        }]
      : []),
    lines
      ? {
      type: 'table', title: `Each ${spanWord(r.last)} and its change from ${when}`, headers: [sentence(spanWord(r.last)), salesWord(r.last), 'Change', 'Net profit', 'Change'],
      rows: [...cal].reverse().map(({ end, q }) => {
        if (!q) return missingRow(r, end, 5);
        const o = older(q);
        return { cells: [nameOfQuarter(q), cr(salesOf(q)), versus(salesOf(q), o && salesOf(o)), cr(profitOf(q)), versus(profitOf(q), o && profitOf(o))], tones: ['', '', toneOfChange(salesOf(q), o && salesOf(o)), '', toneOfChange(profitOf(q), o && profitOf(o))], highlight: q === r.last };
      }),
    }
      : { type: 'table', title: `Every ${spanWord(r.last)} held`, headers: [sentence(spanWord(r.last)), salesWord(r.last), 'Net profit', sentence(when)], rows: [...r.run].reverse().map((q) => ({ cells: [nameOfQuarter(q), cr(salesOf(q)), cr(profitOf(q)), `${quarterName(earlier(q.end, gap), q.months)} not held`], highlight: q === r.last })) },
  ];
}

function changeCard(a: Asked, r: Results): CardPayload {
  const year = a.id === 'yoy';
  const q = r.last;
  const then = year ? yearBefore(r) : quarterBefore(r);
  const wanted = earlier(q.end, year ? 12 : q.months);
  const when = year ? 'a year earlier' : before(r);
  const profit = profitOf(q);
  const older = quarterName(wanted, q.months);
  const headline = then
    ? `${a.sym} ${earned(profit)} in ${nameOfQuarter(q)}, ${againstBefore(profit, profitOf(then), year ? 'in the same quarter a year earlier' : when).replace(/^(after .*) in the same/, '$1 in the same')}`
    : `${a.sym} ${earned(profit)} in ${nameOfQuarter(q)}. ${older} is not held, so the change ${year ? 'over a year' : `from ${when}`} is not known`;
  const sales = `${salesWord(q)} ${cr(salesOf(q))}${then ? `, ${against(salesOf(q), salesOf(then))} in ${older}` : ''}`;
  const held = r.run.map(nameOfQuarter);
  return resultsCard(a, r, {
    headline,
    sub: `${quarterMonths(q.end, q.months)}, ${withSubsidiaries(q)}. ${sales}`,
    tone: then ? (profit >= profitOf(then) ? 'up' : 'down') : 'blue',
    blocks: [...(then ? [movesChart(q, then)] : []), ...sideBySide(r, year ? 12 : q.months, when)],
    summary: `${headline}. ${sales}. Figures of ${quarterMonths(q.end, q.months)}, ${withSubsidiaries(q)}.`,
    note: [
      then ? '' : `Held for ${a.sym}: ${listed(held)}.${year ? ` The change over a year needs ${older} as well.` : ''}`,
      year ? `The same ${spanWord(q)} a year earlier has the same seasons and festivals in it, so this change says more than one from the ${spanWord(q)} before.` : `Many businesses sell more in some months than in others, so a change from ${when} can be the season. /yoy ${a.sym} sets the same ${spanWord(q)} a year earlier beside it where that is held.`,
    ].filter(Boolean).join(' '),
  });
}

const needsYear = (r: Results) => `That needs ${r.last.months === 6 ? 'two half-years' : 'four quarters'} in a row, and ${r.run.length === 1 ? 'one is' : `${r.run.length} are`} held${r.run.length >= 12 / r.last.months ? ', with gaps between them' : ''}`;

// ─── /salesgrowth ───────────────────────────────────────────────────────────

/** A bank's interest earned less the interest it paid. */
const netInterest = (q: Quarter) => salesOf(q) - (figure(q, 'finance') ?? 0);
/** All costs before tax and one-off items. */
const costsOf = (q: Quarter) => incomeOf(q) + (figure(q, 'exceptional') ?? 0) - figure(q, 'pbt')!;

function salesCard(a: Asked, r: Results): CardPayload {
  const q = r.last;
  const [prev, year] = [quarterBefore(r), yearBefore(r)];
  const word = salesWord(q);
  const base = year ?? prev;
  const headline = prev || year
    ? `${a.sym} had ${word.toLowerCase()} of ${cr(salesOf(q))} in ${nameOfQuarter(q)}, ${year ? againstBefore(salesOf(q), salesOf(year), 'a year earlier') : againstBefore(salesOf(q), salesOf(prev!), before(r))}`
    : `${a.sym} had ${word.toLowerCase()} of ${cr(salesOf(q))} in ${nameOfQuarter(q)}, the only ${spanWord(q)} held`;
  const four = lastYearOf(r);
  const cal = calendar(r);
  const change = (x: Quarter, months: number) => { const o = at(r, earlier(x.end, months)); return o ? growth(salesOf(x), salesOf(o)) : null; };
  const anyYear = r.run.some((x) => change(x, 12) != null);
  const costs = base && !isInsurer(q) ? { now: costsOf(q), then: costsOf(base) } : null;
  const [s, c] = [base ? growth(salesOf(q), salesOf(base)) : null, costs ? growth(costs.now, costs.then) : null];
  const speed = s != null && c != null ? (Math.abs(s - c) < 0.5 ? 'In step' : s > c ? `${word} did better` : 'Costs rose more') : '';
  return resultsCard(a, r, {
    headline,
    tone: base ? (salesOf(q) >= salesOf(base) ? 'up' : 'down') : 'blue',
    blocks: [
      ...(r.run.length > 1
        ? [{
            type: 'viz' as const, viz: 'combo', height: 235,
            data: {
              unit: '₹ Cr', yLabel: `${word} (₹ Cr)`, xLabel: sentence(spanWord(q)), bars: [word], barColors: ['blue'], lineUnit: '%', lineLabel: 'Change',
              lines: [`From ${before(r)}`, ...(anyYear ? ['From a year earlier'] : [])], lineColors: ['saffron', 'pink'],
              items: cal.filter((x) => x.q).map((x) => ({ label: quarterName(x.end, q.months), bars: [r2(salesOf(x.q!))], lines: [change(x.q!, q.months), ...(anyYear ? [change(x.q!, 12)] : [])].map((v) => (v == null ? null : r2(v))) })),
            },
            caption: `${word} in each ${spanWord(q)} held, with the change on the right.${cal.some((x) => !x.q) ? ` Not held: ${listed(cal.filter((x) => !x.q).map((x) => quarterName(x.end, q.months)))}.` : ''}`,
          }]
        : []),
      {
        type: 'table', title: `${word} by ${spanWord(q)}`, headers: [sentence(spanWord(q)), word, `From ${before(r)}`, 'From a year earlier'],
        rows: [...cal].reverse().map(({ end, q: x }) => {
          if (!x) return missingRow(r, end, 4);
          const [p, y] = [quarterBefore(r, x), yearBefore(r, x)];
          return { cells: [nameOfQuarter(x), cr(salesOf(x)), p ? versus(salesOf(x), salesOf(p)) : 'not held', y ? versus(salesOf(x), salesOf(y)) : 'not held'], tones: ['', '', toneOfChange(salesOf(x), p && salesOf(p)), toneOfChange(salesOf(x), y && salesOf(y))], highlight: x === q };
        }),
      },
      ...(q.kind === 3 && figure(q, 'finance') != null
        ? [{ type: 'stats' as const, items: [{ label: `Net interest income, ${nameOfQuarter(q)}`, value: cr(netInterest(q)) }, ...(base ? [{ label: `Change from ${nameOfQuarter(base)}`, value: versus(netInterest(q), netInterest(base)) }] : [])] }]
        : []),
      ...(speed
        ? [{ type: 'verdict' as const, title: 'Sales against costs', badge: speed, tone: speed === 'In step' ? 'blue' : s! > c! ? 'up' : 'down', summary: `From ${nameOfQuarter(base!)} to ${nameOfQuarter(q)}, ${word.toLowerCase()} ${moved(s!)} and all costs before tax ${moved(c!)}.` }]
        : []),
    ],
    summary: `${headline}.${speed ? ` ${word} ${moved(s!)} and costs ${moved(c!)}.` : ''}${four ? ` Over twelve months: ${cr(four.revenue)}.` : ''}`,
    note: `${four ? `Over the twelve months of ${four.from} it was ${cr(four.revenue)}.` : `Twelve months cannot be added up. ${needsYear(r)}.`}${q.kind === 3 ? ' Interest earned is what its loans and bonds brought in. Net interest income is what is left after the interest it paid on deposits.' : ''}`,
  });
}

// ─── /margintrend ───────────────────────────────────────────────────────────

interface Margin { label: string; of: (q: Quarter) => number | null }
function marginsOf(q: Quarter): Margin[] {
  const net: Margin[] = [{ label: 'Before tax', of: (x) => perHundred(figure(x, 'pbt'), x) }, { label: 'Net profit', of: (x) => perHundred(profitOf(x), x) }];
  if (isInsurer(q)) return net;
  const first: Margin = q.kind === 1 ? { label: 'Operating', of: (x) => (salesOf(x) > 0 ? (operatingOf(x)! / salesOf(x)) * 100 : null) } : { label: 'Before bad loans', of: (x) => perHundred(operatingOf(x), x) };
  return [first, ...net];
}
/** Tax as a share of profit before tax. Null for a loss or a tax credit. */
const taxRate = (q: Quarter) => { const [tax, pbt] = [figure(q, 'tax'), figure(q, 'pbt')!]; return tax != null && tax >= 0 && pbt > 0 ? (tax / pbt) * 100 : null; };

function marginCard(a: Asked, r: Results): CardPayload {
  const q = r.last;
  const kinds = marginsOf(q);
  const prev = quarterBefore(r);
  const [now, then] = [perHundred(profitOf(q), q), prev ? perHundred(profitOf(prev), prev) : null];
  if (now == null) {
    return resultsCard(a, r, { headline: `${a.sym} had ${noIncome(q)} in ${nameOfQuarter(q)}, so it has no margin`, tone: 'warn', blocks: [{ type: 'stats', items: [{ label: incomeName(q), value: cr(incomeOf(q)) }, { label: 'Net profit', value: cr(profitOf(q)) }] }] });
  }
  const of = isInsurer(q) ? 'premium' : 'income';
  const said = (v: number) => (v < 0 ? `lost ${rupees(-v)} for each ₹100 of ${of}` : `kept ${rupees(v)} of each ₹100 of ${of} as profit`);
  const headline = `${a.sym} ${said(now)} in ${nameOfQuarter(q)}${then == null ? '' : rupees(then) === rupees(now) ? `, the same as ${before(r)}` : `, against ${then < 0 ? `a loss of ${rupees(-then)}` : rupees(then)} ${before(r)}`}`;
  const wide = kinds[0].of(q);
  return resultsCard(a, r, {
    headline,
    tone: then == null ? (now < 0 ? 'down' : 'blue') : asShown(now) >= asShown(then) ? 'up' : 'down',
    sub: `${quarterMonths(q.end, q.months)}, ${withSubsidiaries(q)}${q.kind === 1 && wide != null ? `. Operating margin ${share(wide)}` : ''}`,
    blocks: [
      {
        type: 'viz', viz: 'combo', height: 220,
        data: { unit: '%', yLabel: 'Margin (%)', xLabel: sentence(spanWord(q)), bars: kinds.map((k) => k.label), barColors: kinds.length > 2 ? ['blue', 'violet', 'green'] : ['violet', 'green'], barLabels: r.run.length < 3, lines: [], items: r.run.map((x) => ({ label: nameOfQuarter(x), bars: kinds.map((k) => { const v = k.of(x); return v == null ? null : r2(v); }), lines: [] })) },
        caption: `What was left of each ₹100 in each ${spanWord(q)} held.`,
      },
      {
        type: 'table', title: 'Margin by margin', headers: ['', nameOfQuarter(q), prev ? nameOfQuarter(prev) : sentence(before(r)), 'Change'],
        rows: [
          ...kinds.map((k, i) => ({ cells: [k.label, share(k.of(q)), prev ? share(k.of(prev)) : 'not held', points(k.of(q), prev ? k.of(prev) : null)], tones: ['', '', '', prev ? toneOfChange(k.of(q), k.of(prev)) : ''], highlight: i === kinds.length - 1 })),
          { cells: ['Tax rate', share(taxRate(q)), prev ? share(taxRate(prev)) : 'not held', points(taxRate(q), prev ? taxRate(prev) : null)] },
        ],
      },
    ],
    note: `${q.kind === 1 ? 'Operating: sales less materials, staff and other costs, as a share of sales. The other two are shares of all income, which adds interest and dividends received.' : isInsurer(q) ? `Both are shares of the ${salesWord(q).toLowerCase()}. An insurer also earns from its investments, so these are not a margin on sales.` : 'Before bad loans: income less interest, staff and other costs, before money set aside for loans that may not be repaid. All are shares of all income, interest earned included.'} The tax rate is tax ÷ profit before tax; a loss or a tax refund has none.`,
  });
}

// ─── /costmix ───────────────────────────────────────────────────────────────

const costWords = (effect: number) => (effect > 0 ? `a gain of ${cr(effect)}` : cr(-effect));
function costCard(a: Asked, r: Results): CardPayload {
  const q = r.last;
  const profit = profitOf(q);
  if (isInsurer(q) || incomeOf(q) <= 0) {
    return resultsCard(a, r, {
      headline: isInsurer(q) ? `The costs of ${a.sym} are not split in what insurers file` : `${a.sym} had ${noIncome(q)} in ${nameOfQuarter(q)}, so there is nothing to split`,
      tone: 'warn',
      blocks: [{ type: 'table', title: nameOfQuarter(q), headers: ['', 'Amount'], rows: [...linesOf(q).map((l) => ({ cells: [l.label, cr(l.effect)] })), { cells: ['Net profit', cr(profit)], highlight: true }] }],
      note: isInsurer(q) ? 'The filing form for insurers gives premium, profit before tax, tax and profit. Claims and running costs are not in it.' : '',
    });
  }
  const prev = quarterBefore(r);
  const names = [...new Map(r.run.flatMap((x) => linesOf(x).filter((l) => l.effect < 0).map((l) => [l.key, l.label]))).entries()];
  const costs = linesOf(q).filter((l) => l.effect < 0).sort((x, y) => x.effect - y.effect);
  const order = [...costs.map((c) => names.find(([k]) => k === c.key)!), ...names.filter(([k]) => !costs.some((c) => c.key === k))];
  const of = (x: Quarter, key: string) => { const l = linesOf(x).find((line) => line.key === key); return l && l.effect < 0 ? perHundred(-l.effect, x) : null; };
  const top = costs[0];
  const headline = `Of each ₹100 that came in, ${a.sym} ${top ? `spent ${rupees(of(q, top.key))} on ${{ employees: 'staff', finance: 'interest', otherExpenses: 'other costs', materials: 'materials and goods', provisions: 'bad loans' }[top.key] || top.label.toLowerCase()} and ` : ''}${profit < 0 ? `ended with a loss of ${rupees(-perHundred(profit, q)!)}` : `kept ${rupees(perHundred(profit, q))}`}`;
  const shown = order.slice(0, 6);
  const small = order.slice(6);
  const rest = (x: Quarter) => small.reduce((t, [key]) => t + (of(x, key) ?? 0), 0);
  return resultsCard(a, r, {
    headline,
    tone: profit < 0 ? 'down' : 'blue',
    blocks: [
      {
        type: 'viz', viz: 'combo', height: 250,
        data: { unit: '₹', stacked: true, yLabel: 'Of each ₹100 of income', xLabel: sentence(spanWord(q)), bars: [...shown.map(([, label]) => label), ...(small.length ? ['Smaller costs'] : []), 'Net profit'], barColors: [...['saffron', 'blue', 'violet', 'pink', 'red', 'muted'].slice(0, shown.length), ...(small.length ? ['mid'] : []), 'green'], lines: [], items: r.run.filter((x) => incomeOf(x) > 0).map((x) => ({ label: nameOfQuarter(x), bars: [...shown.map(([key]) => of(x, key)), ...(small.length ? [rest(x)] : []), profitOf(x) > 0 ? perHundred(profitOf(x), x) : null].map((v) => (v == null ? null : r2(v))), lines: [] })) },
        caption: `How each ₹100 of income was used in each ${spanWord(q)} held. A bar above ₹100 means costs were larger than income, or a one-off gain or tax refund came on top.`,
      },
      {
        type: 'table', title: `${nameOfQuarter(q)}${prev ? ` against ${nameOfQuarter(prev)}` : ''}`, headers: ['', 'Amount', 'Of each ₹100', ...(prev ? [nameOfQuarter(prev)] : [])],
        rows: [...order.map(([key, label]) => ({ cells: [label, costWords(linesOf(q).find((l) => l.key === key)?.effect ?? 0), rupees(of(q, key)), ...(prev ? [rupees(of(prev, key))] : [])] })), { cells: ['Net profit', cr(profit), rupees(perHundred(profit, q)), ...(prev ? [rupees(perHundred(profitOf(prev), prev))] : [])], highlight: true }],
      },
    ],
    note: `Income is ${salesWord(q).toLowerCase()} and other income together: ${cr(incomeOf(q))}.${prev ? '' : ` ${quarterName(earlier(q.end, q.months), q.months)} is not held, so nothing stands beside it.`}`,
  });
}

// ─── /profitbridge ──────────────────────────────────────────────────────────

function bridgeCard(a: Asked, r: Results): CardPayload {
  const q = r.last;
  const profit = profitOf(q);
  const then = yearBefore(r) ?? quarterBefore(r);
  const lines = linesOf(q);
  const of = (v: number) => { const x = perHundred(v, q); return x == null ? undefined : `${num(Math.abs(x), 1)}%`; };
  const moves = then ? movesBetween(q, then) : [];
  const biggest = [...moves].sort((x, y) => Math.abs(y.value) - Math.abs(x.value))[0];
  const headline = `From ${cr(salesOf(q))} of ${salesWord(q).toLowerCase()} to ${profit < 0 ? `a loss of ${cr(-profit)}` : `${cr(profit)} of profit`}: ${a.sym} in ${nameOfQuarter(q)}`;
  return resultsCard(a, r, {
    headline,
    tone: profit < 0 ? 'down' : 'blue',
    sub: `${quarterMonths(q.end, q.months)}, ${withSubsidiaries(q)}${then ? `. Profit was ${cr(profitOf(then))} in ${nameOfQuarter(then)}` : ''}`,
    blocks: [
      {
        type: 'viz', viz: 'bridge', height: 60 + (lines.length + 1) * 24,
        data: { unit: '₹ Cr', xLabel: '₹ crore', yLabel: `${nameOfQuarter(q)}: ${salesWord(q).toLowerCase()} to profit`, shareOf: 'of all income', steps: [...lines.map((l, i) => ({ label: l.label, value: r2(l.effect), kind: i ? 'delta' : 'total', share: i ? of(l.effect) : undefined })), { label: 'Net profit', value: r2(profit), kind: 'total', share: of(profit) }] },
        caption: 'Each step adds to what is left or takes from it. The percentages are shares of all income.',
      },
      ...(then
        ? [{
            type: 'viz' as const, viz: 'bridge', height: 60 + (moves.length + 2) * 24,
            data: { unit: '₹ Cr', xLabel: '₹ crore', yLabel: `${nameOfQuarter(then)} profit to ${nameOfQuarter(q)} profit`, steps: [{ label: `${nameOfQuarter(then)} profit`, value: r2(profitOf(then)), kind: 'total' }, ...moves.map((m) => ({ ...m, kind: 'delta' })), { label: `${nameOfQuarter(q)} profit`, value: r2(profit), kind: 'total' }] },
            caption: `What changed the profit. The largest step is ${biggest ? `${biggest.label.toLowerCase()}, ${crMove(biggest.value)}` : 'none'}. A cost that grew takes from profit.`,
          }]
        : []),
      {
        type: 'table', title: `${nameOfQuarter(q)}, line by line`, headers: ['', 'Amount', 'Of each ₹100', ...(then ? [`From ${nameOfQuarter(then)}`] : [])],
        rows: [...lines, { key: 'profit', label: 'Net profit', effect: profit }].map((l) => {
          const old = then ? (l.key === 'profit' ? profitOf(then) : linesOf(then).find((x) => x.key === l.key)?.effect ?? 0) : null;
          return { cells: [l.label, cr(l.effect), rupees(perHundred(l.effect, q)), ...(old == null ? [] : [old === 0 ? 'new' : l.key === 'profit' ? versus(l.effect, old) : l.effect * old < 0 ? `was ${old < 0 ? 'a cost' : 'a gain'}` : versus(Math.abs(l.effect), Math.abs(old))])], highlight: l.key === 'profit' };
        }),
      },
    ],
    summary: `${headline}.${then && biggest ? ` Against ${nameOfQuarter(then)}, what moved profit most was ${biggest.label.toLowerCase()} (${crMove(biggest.value)}).` : ''}`,
    note: `${then ? (then === yearBefore(r) ? '' : `The comparison is with ${before(r)}: ${quarterName(earlier(q.end, 12), q.months)}, a year earlier, is not held.`) : 'No earlier quarter is held to compare it with.'}${lines.some((l) => l.key === 'depreciation') ? ' Depreciation is the cost of machines and buildings spread over the years they last.' : ''}`.trim(),
  });
}

// ─── /epstrend ──────────────────────────────────────────────────────────────

/** A split or bonus between two filings changes the number of shares, so their earnings per share cannot be compared. */
const splitBetween = (then: Quarter, now: Quarter, changes: CorporateAction[]) => changes.find((c) => c.kind === 'split' && c.exDate > `${Math.floor(then.end / 100)}-${String(then.end % 100).padStart(2, '0')}-31` && c.exDate <= dayOf(now.filed));

async function epsCard(a: Asked, r: Results): Promise<CardPayload> {
  const q = r.last;
  const [changes, v] = [(await shareChangesOf(a.sym, a.ctx)) || [], await valueOf(a.sym, a.ctx)];
  const eps = (x: Quarter) => figure(x, 'eps');
  const shares = (x: Quarter) => { const [paid, face] = [figure(x, 'paidUp'), figure(x, 'face')]; return paid && face ? (paid * 1e7) / face : null; };
  const prev = quarterBefore(r);
  const split = prev && splitBetween(prev, q, changes);
  const since = changes.filter((c) => c.kind === 'split' && c.exDate > dayOf(q.filed));
  const four = lastYearOf(r);
  const clean = four && !changes.some((c) => c.kind === 'split' && c.exDate > `${Math.floor(four.rows[0].end / 100)}-01-01`) && four.rows.every((x) => eps(x) != null);
  const sum = clean ? four!.rows.reduce((t, x) => t + eps(x)!, 0) : null;
  const now = eps(q);
  const per = (x: number) => `${x < 0 ? 'lost' : 'earned'} ${inr(Math.abs(x))} a share`;
  const old = prev && !split ? eps(prev) : null;
  const headline = now == null
    ? `${a.sym} gives no usable earnings per share for ${nameOfQuarter(q)}`
    : `${a.sym} ${per(now)} in ${nameOfQuarter(q)}${old == null ? '' : `, ${old > 0 && now >= 0 ? `${against(now, old)} ${before(r)}` : `after ${old < 0 ? 'a loss of ' : ''}${inr(Math.abs(old))} ${before(r)}`}`}`;
  const withEps = r.run.filter((x) => eps(x) != null);
  return resultsCard(a, r, {
    headline,
    sub: `${quarterMonths(q.end, q.months)}, ${withSubsidiaries(q)}. ${sum != null ? `Over twelve months: ${inr(sum)}` : `Net profit ${cr(profitOf(q))}`}`,
    tone: now == null ? 'warn' : old == null ? 'blue' : now >= old ? 'up' : 'down',
    blocks: [
      ...(withEps.length > 1
        ? [{
            type: 'viz' as const, viz: 'combo', height: 215,
            data: { unit: '₹', yLabel: '₹ a share', xLabel: sentence(spanWord(q)), bars: ['Earnings per share'], barColors: ['blue'], barLabels: true, lines: [], items: withEps.map((x) => ({ label: nameOfQuarter(x), bars: [eps(x)], lines: [] })) },
            caption: `Earnings per share of each ${spanWord(q)} as the company filed it${split ? `. The bars before and after ${niceDate(split.exDate)} cannot be compared: the number of its shares changed that day` : ''}.`,
          }]
        : []),
      {
        type: 'table', title: 'Earnings per share, as filed', headers: [sentence(spanWord(q)), 'A share', 'Change', 'Net profit', 'Shares'],
        rows: [...calendar(r)].reverse().map(({ end, q: x }) => {
          if (!x) return missingRow(r, end, 5);
          const p = quarterBefore(r, x);
          const cut = p && splitBetween(p, x, changes);
          return { cells: [nameOfQuarter(x), eps(x) == null ? (x.left?.includes('e') ? 'left out' : 'not given') : inr(eps(x)), p ? (cut ? 'shares changed' : versus(eps(x), eps(p))) : '—', cr(profitOf(x)), shares(x) ? shareCount(shares(x)!) : '—'], tones: ['', '', p && !cut ? toneOfChange(eps(x), eps(p)) : ''], highlight: x === q };
        }),
      },
      ...(v?.pe || sum ? [{ type: 'stats' as const, items: [{ label: `Close, ${niceDate(v!.date)}`, value: inr(v!.close) }, ...(v!.pe ? [{ label: `P/E by NSE, ${v!.peOn ? niceDate(v!.peOn) : 'no date'}`, value: num(v!.pe) }] : []), ...(sum != null && sum > 0 ? [{ label: 'Close ÷ twelve months of earnings', value: num(v!.close / sum) }] : []), ...(v!.worth ? [{ label: 'Market value', value: cr(v!.worth) }] : [])] }] : []),
    ],
    sources: [FACTS_SOURCE],
    note: [
      'Earnings per share is the profit that belongs to shareholders ÷ the number of shares.',
      ...since.map((c) => `The number of shares changed on ${niceDate(c.exDate)} (${termsOf(c.text).what}), after this was filed, so these figures are per share of before.`),
      r.run.some((x) => x.left?.includes('e')) ? 'A figure marked left out does not fit the profit and share count in the same filing.' : '',
      four ? (clean ? '' : 'Twelve months are not added up, because the number of shares changed in them or a figure is missing.') : `Earnings of twelve months are not shown. ${needsYear(r)}.`,
    ].filter(Boolean).join(' '),
  });
}

// ─── /earnvs ────────────────────────────────────────────────────────────────

/** Two companies in the newest quarter both have filed. */
export async function versusCard(a: Asked, both: string[]): Promise<CardPayload> {
  const [x, y] = both;
  if (!y) return { error: `Name a second company to compare ${x} with.`, fix: `For example /earnvs ${x} ${x === 'SBIN' ? 'HDFCBANK' : 'SBIN'}.` };
  const [rx, ry] = await Promise.all(both.map((sym) => resultsOf(sym, a.ctx)));
  if (!rx || !ry) return noResults(rx ? y : x, 'Results side by side', (rx ? ry : rx) === null, a.ctx);
  const end = [...rx.run].reverse().map((q) => q.end).find((e) => at(ry, e));
  const [qx, qy] = [rx, ry].map((r) => at(r, end!)!);
  if (!end || qx.months !== qy.months) {
    const held = (r: Results) => `${r.sym}: ${listed(r.run.map(nameOfQuarter))}`;
    return {
      card: { kicker: `Results side by side · ${x} and ${y}`, accent: 'saffron', headline: `${x} and ${y} have no quarter in common here`, sub: 'Results are compared only for the same three months', tone: 'warn', blocks: [{ type: 'table', title: 'The newest of each', headers: ['', 'Period', 'Net profit'], rows: [rx, ry].map((r) => ({ cells: [r.sym, nameOfQuarter(r.last), cr(profitOf(r.last))], action: `/flow ${r.sym}` })) }, note(`Held for ${held(rx)}; ${held(ry)}.`)] },
      summary: `${x} and ${y} have no quarter in common here. Held for ${held(rx)}; ${held(ry)}.`,
      sources: [RESULTS_SOURCE], symbols: both, pills: [`/flow ${x}`, `/flow ${y}`, `/deepcompare ${x} ${y}`], _dataDate: a.ctx.panel.asOf,
    };
  }
  const when = quarterName(end, qx.months);
  const [vx, vy] = await Promise.all(both.map((sym) => valueOf(sym, a.ctx)));
  const [px, py] = [qx, qy].map((q) => earlier(q.end, q.months)).map((e, i) => at([rx, ry][i], e));
  const [kx, ky] = [qx, qy].map((q) => perHundred(profitOf(q), q));
  const [nx, ny] = [profitOf(qx), profitOf(qy)];
  const [first, second, big, small] = nx >= ny ? [x, y, nx, ny] : [y, x, ny, nx];
  const ratio = small > 0 ? big / small : null;
  const headline = `${first} ${earned(big)} in ${when}, ${ratio == null ? `and ${second} ${earned(small)}` : ratio < 1.05 ? `about as much as ${second} (${cr(small)})` : `${ratio >= 2 ? `${num(ratio, 1)} times the` : `${num((ratio - 1) * 100, 0)}% more than the`} ${cr(small)} of ${second}`}`;
  const sameKind = qx.kind === qy.kind;
  const shared = rx.run.filter((q) => at(ry, q.end));
  const word = sameKind ? salesWord(qx) : 'Sales or income';
  const row = (label: string, p: string, q: string, more?: boolean | null): TableRow => ({ cells: [label, p, q], tones: ['', more === true ? 'up' : '', more === false ? 'up' : ''] });
  const more = (p: number | null | undefined, q: number | null | undefined) => (p == null || q == null || p === q ? null : p > q);
  const basis = qx.basis === qy.basis ? `Both ${withSubsidiaries(qx)}` : `${x} ${withSubsidiaries(qx)}, ${y} ${withSubsidiaries(qy)}`;
  const sub = `${quarterMonths(end, qx.months)}. ${basis}${kx != null && ky != null ? `. Kept of each ₹100 of income: ${x} ${rupees(kx)}, ${y} ${rupees(ky)}` : ''}`;
  return {
    card: {
      kicker: `Results side by side · ${x} and ${y} · ${when}`,
      accent: 'blue',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        {
          type: 'table', title: when, headers: ['', x, y],
          rows: [
            row(word, cr(salesOf(qx)), cr(salesOf(qy)), more(salesOf(qx), salesOf(qy))),
            ...(px && py ? [row(`${word}, from ${before(rx)}`, versus(salesOf(qx), salesOf(px)), versus(salesOf(qy), salesOf(py)), more(growth(salesOf(qx), salesOf(px)), growth(salesOf(qy), salesOf(py))))] : []),
            ...(sameKind && qx.kind === 3 ? [row('Net interest income', cr(netInterest(qx)), cr(netInterest(qy)), more(netInterest(qx), netInterest(qy)))] : []),
            row('Net profit', cr(nx), cr(ny), more(nx, ny)),
            ...(px && py ? [row(`Net profit, from ${before(rx)}`, versus(nx, profitOf(px)), versus(ny, profitOf(py)), more(growth(nx, profitOf(px)), growth(ny, profitOf(py))))] : []),
            ...(sameKind && qx.kind === 1 ? [row('Operating margin', share(marginsOf(qx)[0].of(qx)), share(marginsOf(qy)[0].of(qy)), more(marginsOf(qx)[0].of(qx), marginsOf(qy)[0].of(qy)))] : []),
            row(`Kept of each ₹100 of ${sameKind && isInsurer(qx) ? 'premium' : 'income'}`, rupees(kx), rupees(ky), more(kx, ky)),
            row('Earnings per share, as filed', inr(figure(qx, 'eps')), inr(figure(qy, 'eps'))),
            row(`Market value, ${vx ? niceDate(vx.date) : ''}`, cr(vx?.worth), cr(vy?.worth), more(vx?.worth, vy?.worth)),
            row(`P/E by NSE, ${vx?.peOn ? niceDate(vx.peOn) : 'no date'}`, num(vx?.pe), num(vy?.pe)),
          ],
        },
        {
          type: 'viz', viz: 'combo', height: 215,
          data: { unit: '₹', yLabel: 'Kept of each ₹100', xLabel: sentence(spanWord(qx)), bars: both, barColors: ['blue', 'saffron'], barLabels: shared.length < 5, lines: [], items: shared.map((q) => ({ label: nameOfQuarter(q), bars: [q, at(ry, q.end)!].map((z) => { const v = perHundred(profitOf(z), z); return v == null ? null : r2(v); }), lines: [] })) },
          caption: 'Net profit out of each ₹100 of income, in each period both have filed. This allows for their different sizes.',
        },
        note(`${sameKind ? '' : `${x} and ${y} file different forms (${[qx, qy].map((q) => ['', 'a company', 'a finance company', 'a bank', 'an insurer', 'an insurer', 'an insurer'][q.kind]).join(' and ')}), so their sales and margins do not mean the same thing. `}Green marks the larger figure, which is not always the better one. Earnings per share depend on how many shares each has, so they are not a measure of size. Filed on ${filedOn(qx)} and ${filedOn(qy)}.`),
      ],
    },
    summary: `${headline}. ${sub}.`,
    sources: [RESULTS_SOURCE, FACTS_SOURCE],
    symbols: both,
    pills: [`/deepcompare ${x} ${y}`, `/margintrend ${x}`, `/margintrend ${y}`, `/peband ${x}`, `/peband ${y}`],
    _dataDate: a.ctx.panel.asOf,
  };
}

const CARDS: Record<string, (a: Asked, r: Results) => CardPayload | Promise<CardPayload>> = { flow: flowCard, qoq: changeCard, yoy: changeCard, salesgrowth: salesCard, margintrend: marginCard, costmix: costCard, profitbridge: bridgeCard, epstrend: epsCard };

export async function quartersCard(a: Asked): Promise<CardPayload> {
  const r = await resultsOf(a.sym, a.ctx);
  return r ? CARDS[a.id](a, r) : noResults(a.sym, TITLES[a.id], r === null, a.ctx);
}
