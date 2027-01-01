import type { CardBlock, CardPayload } from '../types';
import type { OptionExpiry, OptionsData } from '../core/optionsData';
import { stocksIn } from '../core/stockLookup';
import type { RunContext } from './terminalEngine';

/** Options questions that NSE's end-of-day file answers. */
export const OPTION_COMMANDS = new Set(['optionchain', 'pcr', 'maxpain', 'oichange', 'oiwall', 'oiladder', 'oishift', 'strikeheat', 'expiries', 'straddle', 'expmove']);

const num = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const signed = (n: number) => `${n >= 0 ? '+' : '−'}${num(Math.abs(n))}`;
/** Open interest in lakh shares or units, which is how NSE's file counts it. */
const lakh = (n: number) => `${(n / 1e5).toFixed(1)} L`;

function pickUnderlying(arg: string, data: OptionsData, ctx: RunContext): string | null {
  const words = arg.toUpperCase().split(/[^A-Z0-9&-]+/).filter(Boolean);
  if (!words.length) return 'NIFTY';
  const direct = words.find((w) => data.chains[w]) || stocksIn(arg, ctx).symbols.find((s) => data.chains[s]);
  if (direct) return direct;
  return /\bBANK\b/.test(arg.toUpperCase()) ? 'BANKNIFTY' : /^(NIFTY|INDEX)/.test(words[0]) ? 'NIFTY' : null;
}

/** Price of the call plus the put at the strike nearest spot, when both traded. */
function straddle(e: OptionExpiry, spot: number): { strike: number; cost: number } | null {
  const near = [...e.strikes].filter((s) => s[3] != null && s[6] != null).sort((a, b) => Math.abs(a[0] - spot) - Math.abs(b[0] - spot))[0];
  return near ? { strike: near[0], cost: near[3]! + near[6]! } : null;
}

export function buildOptionsCard(id: string, arg: string, title: string, help: string, ctx: RunContext, data: OptionsData | null): CardPayload {
  const sym = data && pickUnderlying(arg, data, ctx);
  if (!data || !sym) {
    const why = data ? `${arg.toUpperCase()} has no listed options on NSE.` : 'The NSE options file did not load. Run /sync, then try again.';
    return {
      card: { kicker: `NSE Options · /${id}`, accent: 'violet', headline: data ? 'No options for this name' : 'Options data has not loaded', sub: why, tone: 'warn', blocks: [] },
      summary: why,
      sources: ['NSE F&O bhavcopy'],
      pills: [`/${id} NIFTY`, `/${id} BANKNIFTY`, '/sync'],
    };
  }
  const { spot, expiries } = data.chains[sym];
  const e = expiries[0];
  const st = straddle(e, spot);
  const near = [...e.strikes].sort((a, b) => Math.abs(a[0] - spot) - Math.abs(b[0] - spot)).slice(0, 15).sort((a, b) => a[0] - b[0]);
  const painGap = (e.maxPain / spot - 1) * 100;

  const kpis: CardBlock = {
    type: 'kpis',
    items: [
      { label: `${sym} (${data.asOf})`, value: num(spot), sub: `Expiry ${e.expiry}` },
      { label: 'Max pain', value: num(e.maxPain), sub: `${painGap >= 0 ? '+' : ''}${painGap.toFixed(2)}% from spot` },
      { label: 'Put/call ratio (OI)', value: e.pcr.toFixed(2), sub: `Puts ${lakh(e.putOi)} · Calls ${lakh(e.callOi)}` },
      st
        ? { label: 'Straddle', value: `₹${num(st.cost)}`, sub: `${num(st.strike)} strike · ±${((st.cost / spot) * 100).toFixed(2)}%` }
        : { label: 'Straddle', value: '—', sub: 'Did not trade' },
    ],
  };
  const painCurve: CardBlock = {
    type: 'viz',
    viz: 'curve',
    height: 230,
    data: { xLabel: 'Level at expiry', yLabel: 'Worth of all open options (₹ crore)', yFmt: 'num', series: [{ name: 'Pay-out', color: 'saffron', points: e.pain }] },
    caption: `What every open ${sym} call and put for ${e.expiry} would be worth at each level. The lowest point, ${num(e.maxPain)}, is max pain.`,
  };
  const sides = (viz: 'butterfly' | 'ladder'): CardBlock => ({
    type: 'viz',
    viz,
    height: 358,
    data: {
      left: 'Puts',
      right: 'Calls',
      unit: 'shares',
      spot,
      yLabel: 'Strike',
      xLabel: 'Open interest (shares)',
      rows: near.map((s) => ({ strike: s[0], left: s[4], right: s[1], ...(viz === 'ladder' ? { dLeft: s[5], dRight: s[2] } : {}) })),
    },
    caption: `Open interest at the strikes nearest spot for ${e.expiry}, at the close on ${data.asOf}: puts left, calls right.`,
  });
  const chainTable: CardBlock = {
    type: 'table',
    title: `${sym} option chain · ${e.expiry} (close of ${data.asOf})`,
    headers: ['Strike', 'Call OI', 'Change', 'Call ₹', 'Put ₹', 'Change', 'Put OI'],
    rows: near.map((s) => ({
      cells: [num(s[0]), lakh(s[1]), lakh(s[2]), s[3] == null ? '—' : num(s[3]), s[6] == null ? '—' : num(s[6]), lakh(s[5]), lakh(s[4])],
      tones: ['blue', '', s[2] >= 0 ? 'up' : 'down', '', '', s[5] >= 0 ? 'up' : 'down', ''],
      highlight: s[0] === e.maxPain || s[0] === st?.strike,
    })),
  };
  const daysTo = (x: OptionExpiry) => Math.round((Date.parse(x.expiry) - Date.parse(data.asOf)) / 86400000);
  const expiryTable: CardBlock = {
    type: 'table',
    title: `${sym} by expiry`,
    headers: ['Expiry', 'Days', 'Max pain', 'PCR', 'Top put strike', 'Top call strike', 'Straddle'],
    rows: expiries.map((x) => {
      const s = straddle(x, spot);
      return {
        cells: [x.expiry, String(daysTo(x)), num(x.maxPain), x.pcr.toFixed(2), num(x.putWall), num(x.callWall), s ? `₹${num(s.cost)} (±${((s.cost / spot) * 100).toFixed(2)}%)` : '—'],
        tones: ['blue', '', '', '', 'up', 'down', ''],
      };
    }),
  };
  const moved = [...e.strikes]
    .flatMap((s) => [
      { side: 'Call', strike: s[0], chg: s[2], oi: s[1] },
      { side: 'Put', strike: s[0], chg: s[5], oi: s[4] },
    ])
    .sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg))
    .slice(0, 12);
  const changeTable: CardBlock = {
    type: 'table',
    title: `Biggest changes in open interest · ${e.expiry}`,
    headers: ['Strike', 'Side', 'Change', 'Open interest'],
    rows: moved.map((m) => ({ cells: [num(m.strike), m.side, lakh(m.chg), lakh(m.oi)], tones: ['blue', '', m.chg >= 0 ? 'up' : 'down', ''] })),
  };
  const expiryBars: CardBlock = {
    type: 'viz',
    viz: 'netbars',
    height: 190,
    data: { unit: 'days', yLabel: 'Days to go', xLabel: 'Expiry', items: expiries.map((x) => ({ label: x.expiry, value: daysTo(x) })) },
    caption: `Days from ${data.asOf} to each ${sym} expiry.`,
  };
  const changeBars: CardBlock = {
    type: 'viz',
    viz: 'groupbars',
    height: 210,
    data: {
      unit: 'L',
      xLabel: 'Strike',
      series: ['Call change', 'Put change'],
      items: near.slice(3, 12).map((s) => ({ label: num(s[0]), values: [Math.round(s[2] / 1e4) / 10, Math.round(s[5] / 1e4) / 10] })),
    },
    caption: `Change in open interest on ${data.asOf}, lakh shares, at the strikes nearest spot.`,
  };
  const ratioBars: CardBlock = {
    type: 'viz',
    viz: 'groupbars',
    height: 210,
    data: { unit: 'L', xLabel: 'Expiry', series: ['Call OI', 'Put OI'], items: expiries.map((x) => ({ label: x.expiry, values: [Math.round(x.callOi / 1e4) / 10, Math.round(x.putOi / 1e4) / 10] })) },
    caption: `Open interest in lakh shares by expiry. The put/call ratio is the put bar over the call bar.`,
  };

  const [lead, blocks]: [string, CardBlock[]] =
    id === 'maxpain'
      ? [`Max pain is ${num(e.maxPain)} for ${e.expiry}, ${Math.abs(painGap).toFixed(2)}% ${painGap >= 0 ? 'above' : 'below'} spot`, [painCurve, expiryTable]]
      : id === 'pcr'
        ? [`Put/call ratio is ${e.pcr.toFixed(2)} for ${e.expiry}`, [...(expiries.length > 1 ? [ratioBars] : []), expiryTable]]
        : id === 'oichange' || id === 'oishift'
          ? [`Largest change: ${moved[0].side.toLowerCase()} ${num(moved[0].strike)}, ${signed(Math.round(moved[0].chg / 1e4) / 10)} lakh`, [changeBars, changeTable, sides('ladder')]]
          : id === 'straddle' || id === 'expmove' || id === 'expiries'
            ? [st ? `Options price in ±${((st.cost / spot) * 100).toFixed(2)}% by ${e.expiry}` : `Next expiry ${e.expiry}`, [...(id === 'expiries' ? [expiryBars] : []), expiryTable, chainTable]]
            : id === 'optionchain' || id === 'strikeheat'
              ? [`Most puts at ${num(e.putWall)}, most calls at ${num(e.callWall)} for ${e.expiry}`, [sides('butterfly'), chainTable, expiryTable]]
              : [`Most puts at ${num(e.putWall)}, most calls at ${num(e.callWall)} for ${e.expiry}`, [sides('ladder'), changeTable, expiryTable]];
  return {
    card: {
      kicker: `NSE Options · /${id} ${sym} · ${data.asOf}`,
      accent: 'violet',
      headline: `${sym} · ${lead}`,
      sub: `${title}. ${help}`.slice(0, 180),
      tone: 'blue',
      blocks: [kpis, ...blocks, { type: 'note', text: `From NSE's end-of-day F&O file for ${data.asOf}, not live ticks. Max pain and ratios use every strike of the expiry. Educational only.` }],
    },
    summary: `${sym} options (${data.asOf}): ${lead}. Spot ${num(spot)}, put/call ratio ${e.pcr.toFixed(2)}, max pain ${num(e.maxPain)}.`,
    sources: [`NSE F&O bhavcopy (${data.asOf})`],
    pills: [`/maxpain ${sym}`, `/pcr ${sym}`, `/optionchain ${sym}`, `/straddle ${sym}`].filter((p) => !p.startsWith(`/${id} `)),
  };
}
