/**
 * Implied volatility and gamma. NSE's daily file has no volatility figures, so they are worked out from closing prices with the
 * usual model (Black, 1976): the forward price is read from the call and the put nearest the price, and only options beyond the
 * forward are used, because those are the ones that trade.
 */
import type { OptionExpiry } from '../../core/optionsData';
import { indexHistory } from '../../core/indexHistory';
import type { CardPayload } from '../../types';
import { level, num, r2, r4 } from '../format';
import { CASH_RATE, daysBetween, loadHistory, niceDate, note, subjectOf } from '../kit';
import { annualizedVol, dailyReturns } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { optionsCard } from './fundsOptions';
import { chart, oneLine, plain, shortDate, signedCount, straddleOf, type Chain } from './fundsShared';

const RATE = CASH_RATE / 100;

/** The normal distribution: share below x (Abramowitz and Stegun 26.2.17, good to seven decimals) and height at x. */
const height = (x: number) => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
function below(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const tail = height(x) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - tail : tail;
}

/** What an option is worth in the model. `years` to expiry, `vol` as a fraction a year. */
export function optionValue(call: boolean, forward: number, strike: number, years: number, vol: number): number {
  const s = vol * Math.sqrt(years);
  const d1 = Math.log(forward / strike) / s + s / 2;
  const d2 = d1 - s;
  return Math.exp(-RATE * years) * (call ? forward * below(d1) - strike * below(d2) : strike * below(-d2) - forward * below(-d1));
}

/** The volatility at which the model gives this price, or null when the price holds no time value. */
export function impliedVol(call: boolean, paid: number, forward: number, strike: number, years: number): number | null {
  let [lo, hi] = [0.01, 5];
  if (paid <= optionValue(call, forward, strike, years, lo) || paid >= optionValue(call, forward, strike, years, hi)) return null;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (optionValue(call, forward, strike, years, mid) > paid) hi = mid;
    else lo = mid;
  }
  return lo;
}

interface Smile {
  e: OptionExpiry;
  days: number;
  years: number;
  forward: number;
  strike: number;
  /** At the money, % a year. */
  atm: number;
  points: { strike: number; iv: number; call: boolean }[];
}

/** Null when nothing near the price traded, or on the expiry day itself. */
export function smileOf(q: Chain, e: OptionExpiry): Smile | null {
  const near = straddleOf(e, q.spot);
  const days = daysBetween(q.asOf, e.expiry);
  if (!near || days <= 0) return null;
  const years = days / 365;
  const forward = near.strike + (near.call - near.put) * Math.exp(RATE * years);
  const points = e.strikes.flatMap(([strike, , , callPrice, , , putPrice]) => {
    const call = strike >= forward;
    const paid = call ? callPrice : putPrice;
    const iv = paid && impliedVol(call, paid, forward, strike, years);
    return iv ? [{ strike, iv: iv * 100, call }] : [];
  });
  const atm = impliedVol(near.strike >= forward, near.strike >= forward ? near.call : near.put, forward, near.strike, years);
  return atm && points.length > 2 ? { e, days, years, forward, strike: near.strike, atm: atm * 100, points } : null;
}

/** The volatility at any level, drawn straight between the two nearest strikes. Null outside the strikes that traded. */
function ivAt(s: Smile, strike: number): number | null {
  const i = s.points.findIndex((p) => p.strike >= strike);
  if (i < 0 || (i === 0 && s.points[0].strike !== strike)) return null;
  const b = s.points[i];
  if (b.strike === strike) return b.iv;
  const a = s.points[i - 1];
  return a.iv + ((b.iv - a.iv) * (strike - a.strike)) / (b.strike - a.strike);
}

const HOW = `Implied volatility is the yearly swing that option prices assume. NSE's daily file does not give it, so it is worked out here from closing prices with the Black model and ${CASH_RATE}% interest. Figures on NSE's own site differ a little.`;
const nothing = (q: Chain) => ({ headline: `Too few ${q.name} options traded to work out volatility`, sub: `Closing prices of ${niceDate(q.asOf)}.`, blocks: [] });
const smiles = (q: Chain) => q.expiries.flatMap((e) => smileOf(q, e) ?? []);
const strongest = <T>(rows: T[], of: (r: T) => number) => rows.reduce((a, b) => (of(b) > of(a) ? b : a));

function smile(q: Chain) {
  const all = smiles(q);
  const s = all.find((x) => x.e === q.e);
  if (!s) return nothing(q);
  const side = (call: boolean) => s.points.filter((p) => p.call === call).map((p) => [p.strike, r2(p.iv)]);
  const [low, high] = [s.points[0], s.points[s.points.length - 1]];
  const goes = (p: { strike: number; iv: number }) => (level(p.iv) === level(s.atm) ? `It is the same at ${plain(p.strike)}` : `It ${p.iv > s.atm ? 'rises' : 'falls'} to ${level(p.iv)} at ${plain(p.strike)}`);
  return {
    headline: `${q.name} options assume ${level(s.atm)} yearly volatility for the ${shortDate(q.e.expiry)} expiry`,
    sub: `At the ${plain(s.strike)} strike, nearest the close. ${goes(low)} and ${goes(high).replace(/^It /, '')}.`,
    blocks: [
      chart('curve', 230, { xLabel: 'Strike', yLabel: 'Implied volatility (% a year)', yFmt: 'pct', series: [{ name: 'Puts', color: 'saffron', points: side(false) }, { name: 'Calls', color: 'blue', points: side(true) }], markers: [{ x: q.spot, label: 'Close' }] }, 'Puts are drawn below the price and calls above it, where they trade most. A line that turns up at both ends is called the smile.'),
      ...(all.length > 1 ? [chart('netbars', 180, { unit: '%', color: 'violet', yLabel: 'Implied volatility (% a year)', xLabel: 'Expiry', items: all.map((x) => ({ label: shortDate(x.e.expiry), value: r2(x.atm) })) }, 'Implied volatility at the strike nearest the price, for each expiry whose prices are held.')] : []),
      note(`A higher figure means that option costs more for its distance from the price. ${HOW}`),
    ],
  };
}

function smirk(q: Chain) {
  const all = smiles(q);
  const s = all.find((x) => x.e === q.e);
  if (!s) return nothing(q);
  const steps = q.code === q.history ? [2, 4, 6, 8, 10] : [1, 2, 3, 4, 5, 6];
  const pairs = steps.flatMap((d) => {
    const [put, call] = [ivAt(s, s.forward * (1 - d / 100)), ivAt(s, s.forward * (1 + d / 100))];
    return put && call ? [{ d, put, call, gap: put - call }] : [];
  });
  if (!pairs.length) return nothing(q);
  const at = pairs[Math.min(2, pairs.length - 1)];
  const colours = ['blue', 'saffron', 'violet'];
  return {
    headline: `${q.name} puts ${at.d}% below the price assume ${Math.abs(at.gap).toFixed(1)} points ${at.gap >= 0 ? 'more' : 'less'} volatility than calls ${at.d}% above`,
    sub: `${level(at.put)} against ${level(at.call)} a year, for the ${shortDate(q.e.expiry)} expiry. Nearest the price it is ${level(s.atm)}.`,
    blocks: [
      chart('curve', 240, { xLabel: 'Distance from the price (%)', yLabel: 'Implied volatility (% a year)', yFmt: 'pct', series: all.map((x, i) => ({ name: shortDate(x.e.expiry), color: colours[i], points: x.points.map((p) => [r2((p.strike / x.forward - 1) * 100), r2(p.iv)]) })), markers: [{ x: 0, label: 'Price' }] }, 'Puts are on the left, below the price, and calls on the right. One line per expiry.'),
      chart('netbars', 200, { unit: 'pts', signed: true, color: 'violet', yLabel: 'Put minus call (points)', xLabel: 'Distance from the price, each side', items: pairs.map((p) => ({ label: `${p.d}%`, value: r2(p.gap), note: `Put ${level(p.put)} · call ${level(p.call)}` })) }, `How much more volatility the put assumes than the call equally far away, ${shortDate(q.e.expiry)} expiry.`),
      { type: 'table' as const, title: `Puts against calls, ${shortDate(q.e.expiry)} expiry`, headers: ['Distance', 'Put', 'Call', 'Gap'], rows: pairs.map((p) => ({ cells: [`${p.d}%`, level(p.put), level(p.call), `${p.gap >= 0 ? '+' : '−'}${Math.abs(p.gap).toFixed(1)} pts`], tones: ['blue'] })) },
      note(`When puts assume more, protection against a fall costs more than a bet on an equal rise. That is usual for an index. ${HOW}`),
    ],
  };
}

async function term(q: Chain, ctx: RunContext) {
  if (q.code === q.history) await loadHistory(q.code, ctx);
  const all = smiles(q);
  if (!all.length) return nothing(q);
  const close = subjectOf(q.history, ctx)?.series.close ?? [];
  const realised = close.length > 20 ? annualizedVol(dailyReturns(close.slice(-21))) : null;
  const vix = q.code === 'NIFTY' ? indexHistory(ctx.panel, 'India VIX').close.slice(-1)[0] : undefined;
  const [first, last] = [all[0], all[all.length - 1]];
  const between = all.slice(1).flatMap((b, i) => {
    const a = all[i];
    const v = (b.atm ** 2 * b.years - a.atm ** 2 * a.years) / (b.years - a.years);
    return v > 0 ? [{ label: `${shortDate(a.e.expiry)} to ${shortDate(b.e.expiry)}`, value: r2(Math.sqrt(v)) }] : [];
  });
  const keys = [...new Set(all.flatMap((s) => s.points.map((p) => p.strike)))].sort((a, b) => Math.abs(a - q.spot) - Math.abs(b - q.spot));
  const gap = Math.min(...[...keys].sort((a, b) => a - b).slice(1).map((s, i, x) => s - (i ? x[i - 1] : Math.min(...keys))));
  const step = gap * Math.max(1, Math.round((Math.max(...keys) - Math.min(...keys)) / 2 / 14 / gap));
  const rows = [...new Set(keys.filter((k) => Math.abs(k - q.spot) <= 7 * step && Math.round(k / gap) % Math.round(step / gap) === 0))].sort((a, b) => b - a);
  const compare = [vix != null ? `India VIX is ${num(vix)}` : '', realised != null ? `${q.name} itself moved at a rate of ${level(realised)} a year over the last 20 sessions` : ''].filter(Boolean).join(' and ');
  return {
    headline:
      all.length > 1
        ? `${q.name} options assume ${level(first.atm)} yearly volatility to ${shortDate(first.e.expiry)} and ${level(last.atm)} to ${shortDate(last.e.expiry)}`
        : `${q.name} options assume ${level(first.atm)} yearly volatility to ${shortDate(first.e.expiry)}`,
    sub: `${compare ? `${compare}. ` : ''}${all.length > 1 ? '' : 'Prices of later expiries are not held, so there is no line across expiries.'}`.trim(),
    blocks: [
      chart('termcurve', 250, { unit: '%', digits: 1, name: 'At the price', yLabel: 'Implied volatility (% a year)', xLabel: 'Expiry', refs: [...(vix != null ? [{ value: vix, label: `India VIX ${num(vix)}`, color: 'saffron' }] : []), ...(realised != null ? [{ value: r4(realised), label: `Last 20 sessions ${level(realised)}`, color: 'violet' }] : [])], points: all.map((s) => ({ days: s.days, label: shortDate(s.e.expiry), value: r4(s.atm), note: `${plain(s.strike)} strike` })) }, 'Implied volatility at the strike nearest the price, for each expiry whose prices are held. Dashed lines are what to compare it with.'),
      ...(between.length ? [chart('netbars', 90 + 28 * between.length, { unit: '%', horizontal: true, color: 'blue', yLabel: 'Between expiries', xLabel: 'Volatility assumed in between (% a year)', items: between }, 'What the prices of two expiries together assume for the days between them. A high figure means traders expect news in that stretch.')] : []),
      ...(all.length > 1 ? [chart('surface', 300, { cols: all.map((s) => shortDate(s.e.expiry)), colNotes: all.map((s) => `${s.days}d`), unit: '%', digits: 1, yLabel: 'Strike', xLabel: 'Expiry', mark: { value: q.spot, label: `Close ${plain(q.spot)}` }, rows: rows.map((k) => ({ label: plain(k), key: k, values: all.map((s) => { const v = ivAt(s, k); return v == null ? null : r2(v); }) })) }, 'Implied volatility (%) by strike and expiry: puts below the price, calls above. A stronger colour is higher.')] : []),
      { type: 'table' as const, title: 'At the price, by expiry', headers: ['Expiry', 'Days', 'Strike', 'Volatility'], rows: all.map((s) => ({ cells: [oneLine(shortDate(s.e.expiry)), String(s.days), plain(s.strike), level(s.atm)], tones: ['blue'] })) },
      note(HOW),
    ],
  };
}

const CRORE = 1e7;

/** Gamma times open contracts, in ₹ crore of shares for a 1% move, if the price were at `at`. Calls count as plus and puts as minus. */
function gammaAt(q: Chain, all: Smile[], at: number): { strike: number; call: number; put: number }[] {
  const sums = new Map<number, { call: number; put: number }>();
  for (const s of all) {
    const forward = (s.forward * at) / q.spot;
    for (const [strike, callOi, , , putOi] of s.e.strikes) {
      const iv = ivAt(s, strike);
      if (!iv) continue;
      const sd = (iv / 100) * Math.sqrt(s.years);
      const gamma = (Math.exp(-RATE * s.years) * height(Math.log(forward / strike) / sd + sd / 2) * (forward / at) ** 2) / (forward * sd);
      const worth = (gamma * at * at * 0.01) / CRORE;
      const row = sums.get(strike) ?? { call: 0, put: 0 };
      sums.set(strike, { call: row.call + worth * callOi, put: row.put + worth * putOi });
    }
  }
  return [...sums].map(([strike, v]) => ({ strike, ...v }));
}
const netOf = (rows: { call: number; put: number }[]) => rows.reduce((a, r) => a + r.call - r.put, 0);
const crore = (v: number) => `${v < 0 ? '−' : ''}₹${Math.abs(v) < 10 ? Math.abs(v).toFixed(1) : signedCount(Math.abs(v)).slice(1)} Cr`;

function gammaExposure(q: Chain) {
  const all = smiles(q);
  if (!all.length) return nothing(q);
  const now = gammaAt(q, all, q.spot);
  const net = netOf(now);
  const reach = q.code === q.history ? 0.1 : 0.06;
  const line = Array.from({ length: 61 }, (_, i) => q.spot * (1 - reach + (2 * reach * i) / 60)).map((x) => [x, netOf(gammaAt(q, all, x))]);
  const flips = line.slice(1).flatMap(([x, v], i) => {
    const [x0, v0] = line[i];
    return v0 * v < 0 ? [x0 + ((x - x0) * -v0) / (v - v0)] : [];
  });
  const flip = flips.sort((a, b) => Math.abs(a - q.spot) - Math.abs(b - q.spot))[0];
  const peak = strongest(now, (r) => r.call + r.put);
  const rows = [...now].sort((a, b) => Math.abs(a.strike - q.spot) - Math.abs(b.strike - q.spot)).slice(0, 17).sort((a, b) => a.strike - b.strike);
  const used = all.map((s) => shortDate(s.e.expiry)).join(', ');
  return {
    headline: `${q.name} option gamma is ${crore(net)} net for a 1% move, by the usual model`,
    sub: `Most of it sits at ${plain(peak.strike)}. ${flip ? `The sign would change near ${plain(Math.round(flip))}, ${Math.abs((flip / q.spot - 1) * 100).toFixed(1)}% ${flip > q.spot ? 'above' : 'below'} the close.` : `The sign does not change within ${reach * 100}% of the close.`}`,
    blocks: [
      {
        type: 'verdict' as const,
        title: net >= 0 ? 'Calls outweigh puts' : 'Puts outweigh calls',
        badge: 'Model, not data',
        tone: 'blue',
        summary: `Gamma is how fast an option seller's risk changes as the price moves. The common reading assumes sellers' firms are long the calls and short the puts. ${net >= 0 ? 'Above zero, their hedging would work against moves and calm them.' : 'Below zero, their hedging would go with moves and can make them bigger.'} Nobody publishes who really holds the contracts.`,
      },
      chart('ladder', 340, { left: 'Put gamma', right: 'Call gamma', unit: '₹ Cr per 1% move', spot: q.spot, yLabel: 'Strike', xLabel: 'Gamma (₹ Cr per 1% move)', rows: rows.map((r) => ({ strike: r.strike, left: r2(r.put), right: r2(r.call) })), ...(rows.some((r) => r.strike === peak.strike) ? { tags: [{ strike: peak.strike, side: peak.call >= peak.put ? 'right' : 'left', text: 'Most' }] } : {}) }, `Gamma at the strikes nearest the price, all held expiries together (${used}).`),
      chart('curve', 230, { xLabel: `${q.name} level`, yLabel: 'Net gamma (₹ Cr per 1% move)', yFmt: 'num', zero: true, series: [{ name: 'Calls minus puts', color: 'violet', points: line.map(([x, v]) => [r2(x), r2(v)]) }], markers: [{ x: q.spot, label: 'Close' }, ...(flip ? [{ x: Math.round(flip), label: 'Changes sign', color: 'saffron' }] : [])] }, `What the net figure would be if ${q.name} stood at each level, with today's open contracts and volatility unchanged.`),
      note(`Uses open contracts of ${niceDate(q.asOf)} at the strikes held. ${HOW}`),
    ],
  };
}

const CARDS = { ivsmile: smile, ivsmirk: smirk, ivterm: term, gex: gammaExposure };

export const ivCard = (id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> => optionsCard(id, arg, ctx, CARDS);
