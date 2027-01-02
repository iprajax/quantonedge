/** Tax on shares, and the old tax regime against the new one. The rules carry their year, because they change with every budget. */
import { CESS, DP_CHARGE, inHandAfterTax, LTCG_EXEMPT, LTCG_RATE, STCG_RATE, TAX_SOURCE, TAX_YEAR, type TaxKind } from '../../core/whatIfMath';
import type { CardPayload } from '../../types';
import { r2, shortInr } from '../format';
import { needsAmount, readAmounts, readInputs, readNumbers } from '../kit';
import type { RunContext } from '../terminalEngine';
import { MATHS, outOfRange, pick, rate, rs, strayNote, strayWords, usedBlocks, type From } from './toolsInputs';

// ─── Tax on shares ──────────────────────────────────────────────────────────

const KIND: Record<TaxKind, string> = { LTCG: 'Held more than 12 months', STCG: 'Held 12 months or less', SLAB: 'Trading as a business' };
const ESTIMATE = `A general estimate for a person living in India, by the rules of ${TAX_YEAR}. It is not tax advice.`;
/** How long the shares were held, as typed: "6 months", "400 days", "within a year". The law asks one thing of it: 12 months or less, or more. */
const HELD_RE = /(?:(over|above|after|more than)\s+|(under|below|within|less than|in)\s+)?\b(\d+(?:\.\d+)?|an?|one)\s*-?\s*(days?|weeks?|months?|years?|yrs?|y|m)\b/i;
const MONTHS_IN: Record<string, number> = { d: 12 / 365, w: 12 / 52, m: 1, y: 12 };
export function heldFor(text: string): { kind: 'LTCG' | 'STCG'; text: string } | null {
  const m = HELD_RE.exec(text);
  if (!m) return null;
  const months = (Number(m[3]) || 1) * MONTHS_IN[m[4][0].toLowerCase()];
  // "After 1 year" is past the 12 months, "1 year" and "within a year" are not.
  return { kind: months > 12 || (months === 12 && m[1]) ? 'LTCG' : 'STCG', text: [m[1], m[2] === 'in' ? '' : m[2], m[3], m[4]].filter(Boolean).join(' ').toLowerCase() };
}

const TAX_WORDS = /\b(?:after|within|days?|weeks?|ltcg|stcg|slab|long|short|term|held|holding|over|under|less|more|than|capital|gains?|tax|taxes|loss|intraday|business|trading|trader|delivery|shares?|stocks?|equity|regime|new|old)\b/gi;

function taxCard(arg: string, ctx: RunContext): CardPayload {
  const how = '/tax 4 lakh 10 lakh stcg';
  const held = heldFor(arg);
  const [typedGain, typedSell] = readAmounts(arg.replace(new RegExp(HELD_RE, 'gi'), ' '));
  const named: TaxKind | null = /stcg|\bshort\b/i.test(arg) ? 'STCG' : /slab|intraday|business|trad(?:ing|er)/i.test(arg) ? 'SLAB' : /ltcg|\blong\b/i.test(arg) ? 'LTCG' : null;
  const kind: TaxKind = named ?? held?.kind ?? 'LTCG';
  const gain = pick(typedGain != null && /\bloss\b/i.test(arg) ? -Math.abs(typedGain) : typedGain, 400000);
  const pills = [`/tax ${gain.v > 0 ? [gain.v, ...(typedSell ? [typedSell] : [])].join(' ') : '4 lakh'} ${kind === 'STCG' ? 'ltcg' : 'stcg'}`, '/regime80c 20 lakh', '/fd SBIN', '/cashpark 10 lakh'];
  const sources = [TAX_SOURCE, MATHS];
  if (gain.v <= 0) {
    const loss = Math.abs(gain.v);
    const usable = !named && !held ? 'A loss on shares held 12 months or less can be set against gains of both kinds, and a loss on shares held longer only against gains on shares also held longer' : kind === 'LTCG' ? 'A loss on shares held more than 12 months can be set only against gains of the same kind' : kind === 'STCG' ? 'A loss on shares held 12 months or less can be set against gains of both kinds' : 'A trading loss can be set against other business income, and an intraday loss only against intraday profit';
    const carry = kind === 'SLAB' ? '' : ', this year or in the next eight, if the return is filed on time';
    return {
      card: {
        kicker: 'Tax on selling shares',
        accent: 'blue',
        headline: loss ? `No tax on a loss of ${shortInr(loss)}` : 'No profit, so no tax',
        sub: 'Capital-gains tax is charged only on a profit',
        blocks: [{ type: 'verdict', title: loss ? 'What a loss can do' : 'Type a profit to work out the tax', badge: 'No tax', tone: 'blue', summary: loss ? `${usable}${carry}.` : `For example ${how}.` }, { type: 'note', text: ESTIMATE }],
      },
      summary: loss ? `No capital-gains tax is due on a loss of ${shortInr(loss)}. ${usable}${carry}.` : 'No profit, so no capital-gains tax.',
      sources,
      pills,
    };
  }
  const sell = pick(typedSell, gain.v * 2.5);
  if (sell.v < gain.v) return { error: `Shares sold for ${shortInr(sell.v)} cannot have made a profit of ${shortInr(gain.v)}.`, fix: `Type the profit first and then the full sale value, for example ${how}.` };
  const typedRate = readNumbers(arg).find((n) => n.kind === 'percent')?.value;
  const slab = pick(typedRate, 30, ctx.profile, 'taxSlab');
  const bad = outOfRange({ rates: [slab.v] }, '/tax 4 lakh slab 30%');
  if (bad) return bad;
  const all = (['LTCG', 'STCG', 'SLAB'] as TaxKind[]).map((k) => ({ k, res: inHandAfterTax(gain.v, sell.v, k, slab.v) }));
  const { res } = all.find((a) => a.k === kind)!;
  const headline = `${shortInr(res.inHand)} left of a ${shortInr(gain.v)} profit`;
  const taxRate = kind === 'LTCG' ? `${LTCG_RATE}% above ${shortInr(LTCG_EXEMPT)}` : kind === 'STCG' ? `${STCG_RATE}%` : `${rate(slab.v)} slab`;
  const unusedRate = typedRate != null && kind !== 'SLAB' ? `${rate(typedRate)} is left out: the law sets one rate for shares you held, whatever your slab. For trading taxed at your slab, type /tax ${gain.v} slab ${rate(typedRate)}.` : '';
  return {
    card: {
      kicker: `Tax on selling shares · ${TAX_YEAR}`,
      accent: 'green',
      headline,
      sub: `${KIND[kind]}: tax ${rs(res.tax)} (${taxRate}, plus ${CESS}% cess) and charges ${rs(res.charges)}`,
      tone: 'up',
      blocks: [
        ...strayNote(strayWords(arg, TAX_WORDS)),
        ...strayNote(unusedRate),
        {
          type: 'viz',
          viz: 'waterfall',
          height: 215,
          data: { gain: Math.round(gain.v), in_hand: Math.round(res.inHand), tax: Math.round(res.tax), charges: Math.round(res.charges) },
          caption: 'From the profit, through charges and tax, to what is left.',
        },
        {
          type: 'table',
          title: 'The same profit, by how long the shares were held',
          headers: ['Held', 'Rate', 'Tax', 'Left'],
          rows: all.slice(0, kind === 'SLAB' ? 3 : 2).map(({ k, res: r }) => ({
            cells: [k === 'LTCG' ? 'Over 12 months' : k === 'STCG' ? 'Up to 12 months' : 'As a trader', k === 'LTCG' ? `${LTCG_RATE}%` : k === 'STCG' ? `${STCG_RATE}%` : rate(slab.v), rs(r.tax), shortInr(r.inHand)],
            highlight: k === kind,
          })),
        },
        {
          type: 'table',
          title: 'How the tax is worked out',
          headers: ['Step', 'Amount'],
          rows: [
            { cells: ['Profit', rs(gain.v)] },
            { cells: [kind === 'SLAB' ? 'Less charges, which a trader may deduct' : 'Less charges other than STT', `−${rs(kind === 'SLAB' ? res.charges : res.charges - res.stt)}`] },
            ...(kind === 'LTCG' ? [{ cells: ['Less the tax-free part', `−${rs(Math.min(LTCG_EXEMPT, res.taxable))}`] }] : []),
            { cells: [`Tax at ${kind === 'LTCG' ? LTCG_RATE : kind === 'STCG' ? STCG_RATE : slab.v}%, with ${CESS}% cess on it`, rs(res.tax)], highlight: true },
          ],
        },
        ...usedBlocks(
          [
            { what: 'Profit', value: shortInr(gain.v), from: gain.from },
            { what: 'Sale value', value: shortInr(sell.v), from: sell.from === 'typed' ? 'typed' : 'example', why: sell.from === 'typed' ? undefined : '2.5 times the profit. It changes the charges only' },
            { what: 'How long held', value: held && !named ? `${held.text[0].toUpperCase()}${held.text.slice(1)}` : KIND[kind], from: named || held ? 'typed' : 'assumed' },
            ...(kind === 'SLAB' ? [{ what: 'Your tax slab', value: rate(slab.v), from: slab.from }] : []),
            { what: 'Depository charge', value: `₹${DP_CHARGE}`, from: 'assumed', why: "One large broker's charge, per company sold" },
          ],
          `${how} (profit, sale value, then ltcg, stcg or slab). How long you held them works too, as in /tax 4 lakh 6 months.`,
        ),
        {
          type: 'note',
          text: `${ESTIMATE} ${kind === 'LTCG' ? `The tax-free ${shortInr(LTCG_EXEMPT)} is for the whole year and all shares and equity funds together. ` : ''}${kind === 'SLAB' ? '' : 'The rebate on income up to ₹12 lakh does not cover these gains, but if your other income is under ₹4 lakh, the unused part lowers the tax. STT, the tax on each trade, cannot be deducted. '}Brokerage, and the surcharge on income above ₹50 lakh, are left out.`,
        },
      ],
    },
    summary: `On a profit of ${shortInr(gain.v)} (${KIND[kind].toLowerCase()}), tax is about ${rs(res.tax)} and charges ${rs(res.charges)}, which leaves ${shortInr(res.inHand)}. Rules of ${TAX_YEAR}, an estimate.`,
    sources,
    pills,
  };
}

// ─── Old or new regime ──────────────────────────────────────────────────────

type Regime = 'old' | 'new';
/** Slabs of 2026-27 for a resident under 60: [up to, %]. */
const SLABS: Record<Regime, [number, number][]> = {
  new: [[4e5, 0], [8e5, 5], [12e5, 10], [16e5, 15], [20e5, 20], [24e5, 25], [Infinity, 30]],
  old: [[2.5e5, 0], [5e5, 5], [10e5, 20], [Infinity, 30]],
};
const STANDARD: Record<Regime, number> = { new: 75000, old: 50000 };
/** No tax at all up to this taxable income. */
const FREE_UP_TO: Record<Regime, number> = { new: 12e5, old: 5e5 };
const SURCHARGE: Record<Regime, [number, number][]> = { new: [[50e5, 10], [1e7, 15], [2e7, 25]], old: [[50e5, 10], [1e7, 15], [2e7, 25], [5e7, 37]] };

const slabParts = (taxable: number, regime: Regime) =>
  SLABS[regime].map(([to, r], i) => {
    const from = i ? SLABS[regime][i - 1][0] : 0;
    const inside = Math.max(0, Math.min(taxable, to) - from);
    return { from, to: Math.min(taxable, to), rate: r, tax: (inside * r) / 100, inside };
  });
const slabTax = (taxable: number, regime: Regime) => slabParts(taxable, regime).reduce((a, p) => a + p.tax, 0);

/** Tax on a yearly salary, with the rebate, surcharge, both kinds of marginal relief and cess. */
export function salaryTax(salary: number, regime: Regime, deductions = 0): number {
  const taxable = Math.max(0, salary - STANDARD[regime] - (regime === 'old' ? deductions : 0));
  if (taxable <= FREE_UP_TO[regime]) return 0;
  let tax = slabTax(taxable, regime);
  // Just above the limit, the tax may not be more than the income above it. Only the new regime has this.
  if (regime === 'new') tax = Math.min(tax, taxable - FREE_UP_TO.new);
  const steps = SURCHARGE[regime];
  const k = steps.filter(([over]) => taxable > over).length - 1;
  if (k >= 0) {
    const [over, extra] = steps[k];
    const below = slabTax(over, regime) * (1 + (k ? steps[k - 1][1] : 0) / 100);
    tax = Math.min(tax * (1 + extra / 100), below + taxable - over);
  }
  return tax * (1 + CESS / 100);
}

/** The deductions beyond the standard one at which the old regime costs the same as the new. 0 when it already does without any. */
export function evenDeductions(salary: number): number {
  const target = salaryTax(salary, 'new');
  if (salaryTax(salary, 'old') <= target) return 0;
  let [lo, hi] = [0, salary];
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (salaryTax(salary, 'old', mid) > target) lo = mid;
    else hi = mid;
  }
  return hi;
}

function regimeCard(arg: string): CardPayload {
  const how = '/regime80c 20 lakh 4 lakh';
  const t = readInputs(arg, [['salary', 'amount'], ['deductions', 'amount']] as const);
  const salary = pick(t.salary, 2e6);
  if (salary.v <= 0) return needsAmount(how);
  if (t.deductions != null && (t.deductions < 0 || t.deductions > salary.v)) return { error: 'The deductions have to be between zero and the salary.', fix: `For example ${how}.` };
  const newTax = salaryTax(salary.v, 'new');
  const oldTax = salaryTax(salary.v, 'old');
  const even = Math.round(evenDeductions(salary.v));
  const typed = t.deductions;
  const both = newTax === 0 && oldTax === 0;
  const headline = both
    ? `No income tax on ${shortInr(salary.v)} in either regime`
    : typed != null
      ? (() => {
          const gap = salaryTax(salary.v, 'old', typed) - newTax;
          return Math.abs(gap) < 1 ? 'Both regimes cost the same' : `The ${gap > 0 ? 'new' : 'old'} regime is cheaper by ${rs(Math.abs(gap))}`;
        })()
      : even === 0
        ? 'The old regime is cheaper even without deductions'
        : newTax === 0
          ? `The new regime takes no tax on ${shortInr(salary.v)}, so the old one cannot be cheaper`
          : `The old regime wins only above ${shortInr(even)} of deductions`;
  const sub = `On a salary of ${shortInr(salary.v)}: new regime ${rs(newTax)}, old regime ${rs(salaryTax(salary.v, 'old', typed ?? 0))}${typed == null ? ' with no deductions' : ` with ${shortInr(typed)} of deductions`}`;
  const steps = [...new Set([0, 150000, 225000, 425000, even, ...(typed != null ? [typed] : [])])].filter((d) => d <= salary.v).sort((a, b) => a - b);
  const say = (d: number) =>
    d === typed ? `${shortInr(d)}, as you typed` : d === 0 ? 'None' : d === even ? `${shortInr(d)}, where both are equal` : d === 150000 ? '₹1.5 L: the full 80C limit' : d === 225000 ? '₹2.25 L: 80C, ₹50,000 in NPS, ₹25,000 health cover' : '₹4.25 L: all of those and ₹2 L of home-loan interest';
  const top = Math.min(salary.v, Math.max(500000, even * 1.3, (typed ?? 0) * 1.2));
  const taxable = Math.max(0, salary.v - STANDARD.new);
  const parts = slabParts(taxable, 'new').filter((p) => p.inside > 0);
  const relief = taxable > FREE_UP_TO.new && slabTax(taxable, 'new') > taxable - FREE_UP_TO.new;
  return {
    card: {
      kicker: `Old or new tax regime · ${TAX_YEAR}`,
      accent: 'blue',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        ...strayNote(strayWords(arg, /\b(?:80c|80d|regime|tax|new|old|lpa|ctc|per annum|pa)\b/gi)),
        ...(both
          ? []
          : [
              {
                type: 'viz' as const,
                viz: 'curve',
                height: 225,
                data: {
                  xLabel: 'Deductions claimed in the old regime (₹ lakh)',
                  yLabel: 'Tax for the year (₹)',
                  yFmt: 'price',
                  zero: true,
                  series: [
                    { name: 'Old regime', color: 'saffron', points: Array.from({ length: 41 }, (_, i) => [r2((top * i) / 40 / 1e5), Math.round(salaryTax(salary.v, 'old', (top * i) / 40))]) },
                    { name: 'New regime', color: 'blue', points: [[0, Math.round(newTax)], [r2(top / 1e5), Math.round(newTax)]] },
                  ],
                  markers: even > 0 && even <= top ? [{ x: r2(even / 1e5), label: 'Equal at', color: 'green' }] : [],
                },
                caption: 'The new regime ignores these deductions, so its line is flat. Where the lines cross, both cost the same.',
              },
            ]),
        {
          type: 'table',
          title: `Tax in the old regime, against ${rs(newTax)} in the new`,
          headers: ['Deductions', 'Old regime', 'Cheaper'],
          rows: steps.map((d) => {
            const old = salaryTax(salary.v, 'old', d);
            const gap = old - newTax;
            return { cells: [say(d), rs(old), Math.abs(gap) < 2 ? 'Same' : `${gap > 0 ? 'New' : 'Old'} by ${shortInr(Math.abs(gap))}`], tones: ['', '', Math.abs(gap) < 2 ? 'blue' : gap > 0 ? 'blue' : 'warn'], highlight: d === typed };
          }),
        },
        ...(parts.length
          ? [
              {
                type: 'viz' as const,
                viz: 'ladderbars',
                height: 46 + 24 * parts.length,
                data: {
                  xLabel: 'Taxable income (₹)',
                  unit: 'inr',
                  rungs: parts.map((p) => ({ label: p.rate ? `${p.rate}%` : 'No tax', from: p.from, to: p.to, text: p.tax ? rs(p.tax) : '₹0', color: p.rate === 0 ? 'green' : p.rate < 20 ? 'blue' : 'saffron', note: `${shortInr(p.inside)} taxed at ${p.rate}%` })),
                },
                caption: `The new regime, step by step: each part of ${shortInr(taxable)} is taxed at its own rate${taxable <= FREE_UP_TO.new ? '. A rebate then removes all of it, because taxable income is not above ₹12 L' : relief ? '. Just above ₹12 L the tax is held to the income above that limit' : `. ${CESS}% cess is added to the sum`}.`,
              },
            ]
          : []),
        ...usedBlocks(
          [
            { what: 'Yearly salary', value: shortInr(salary.v), from: salary.from },
            ...(typed != null ? [{ what: 'Deductions claimed', value: shortInr(typed), from: 'typed' as From }] : []),
            { what: 'Standard deduction, new and old', value: `${rs(STANDARD.new)} and ${rs(STANDARD.old)}`, from: 'data', why: `Rules of ${TAX_YEAR}` },
          ],
          `${how} (salary, deductions you can claim).`,
        ),
        { type: 'note', text: `${ESTIMATE} For a salaried person under 60 with no other income. The new regime applies unless you choose the old one. House-rent allowance also counts as a deduction in the old regime. Section 80C is section 123 of the Income-tax Act 2025. Surcharge above ₹50 lakh is included.` },
      ],
    },
    summary: `${sub}. ${headline}. Rules of ${TAX_YEAR}, an estimate.`,
    sources: [`Income-tax Act 2025, sections 156 and 202, and slabs for tax year ${TAX_YEAR}`, MATHS],
    pills: [typed == null ? `/regime80c ${salary.v} 425000` : `/regime80c ${salary.v}`, salary.v === 12e5 ? '/regime80c 20 lakh' : '/regime80c 12 lakh', '/tax 4 lakh', '/sip 12500 12% 15y'],
  };
}

// ────────────────────────────────────────────────────────────────────────────

export const TAXES: Record<string, (arg: string, ctx: RunContext) => CardPayload | Promise<CardPayload>> = {
  tax: taxCard,
  regime80c: regimeCard,
};
