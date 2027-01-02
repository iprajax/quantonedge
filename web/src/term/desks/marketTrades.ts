/** /tradesize: how large the average trade was, across the market or a group. One stock's own history of it is a card of the stock desk. */
import { dayRanges, rangeOf } from '../../core/dataFiles';
import type { CardPayload } from '../../types';
import { inr, num, r2 } from '../format';
import { count, crore } from '../kit';
import { median, quantile } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { closeDay, firstOf, groupNoun, noListCard, readScope, sessionStocks, stockTable, unknownNote } from './marketShared';
import { tradesOfNse } from './marketSession';
import { stockDesk } from './stock';

/** Enough trading for its average trade to mean something. */
const LEAST = 25;
const SHOWN = 10;
const rupees = (v: number) => `₹${num(Math.round(v), 0)}`;
const times = (v: number | null) => (v == null ? '—' : `${num(v, 2)}×`);

export async function tradesizeCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'stock') return (await stockDesk('tradesize', arg, ctx))!;
  if (scope.kind === 'nolist') return noListCard('tradesize', scope.name, ctx);
  const day = closeDay(ctx);
  const file = await dayRanges(ctx.panel.panelBuiltAt || ctx.panel.asOf);
  const { list, whole } = sessionStocks(ctx);
  const rows = (file?.dates[file.dates.length - 1] === ctx.panel.asOf ? list : [])
    .filter((u) => !scope.members || scope.members.has(u.sym))
    .flatMap((u) => {
      const d = rangeOf(u.sym, file!);
      return d ? [{ sym: u.sym, cr: u.valCr, close: u.close, trades: d.trades, size: (u.valCr * 1e7) / d.trades, usual: d.lot20 ? d.lot / d.lot20 : null }] : [];
    })
    .sort((a, b) => b.cr - a.cr);
  const noun = scope.members ? groupNoun(scope.name) : whole ? 'NSE companies' : 'leading NSE stocks';
  const note = unknownNote(scope, 'the whole market is shown', ctx);
  if (!rows.length) {
    return {
      card: { kicker: `Size of trades · ${day}`, accent: 'blue', headline: `The number of trades on ${day} has not arrived yet`, sub: `Without it, the average trade of the ${noun} cannot be worked out`, blocks: note },
      summary: `The number of trades on ${day} has not arrived yet, so the average trade cannot be worked out.`,
      sources: ['NSE daily price file'],
      pills: ['/turnovertop', '/tape deals', '/delivmap'],
    };
  }
  const trades = rows.reduce((s, r) => s + r.trades, 0);
  const average = (rows.reduce((s, r) => s + r.cr, 0) * 1e7) / trades;
  const middle = median(rows.map((r) => r.size));
  const big = rows.filter((r) => r.cr >= LEAST);
  const largest = [...big].sort((a, b) => b.size - a.size);
  const swelled = big.filter((r) => r.usual != null).sort((a, b) => b.usual! - a.usual!);
  const busiest = rows.slice(0, 100);
  const row = (r: (typeof rows)[number]) => ({ cells: [r.sym, rupees(r.size), times(r.usual), crore(r.cr)], tones: ['', '', r.usual != null && r.usual >= 1.5 ? 'up' : '', ''] });
  const tiers = [['Top 100', 0, 100], ['101 to 500', 100, 500], ['501 to 1,000', 500, 1000], ['The rest', 1000, rows.length]] as const;
  const spread = tiers.flatMap(([label, from, to]) => {
    const part = rows.slice(from, to).map((r) => r.size).sort((a, b) => a - b);
    const at = (q: number) => Math.round(quantile(part, q));
    return part.length >= 20 ? [{ label, lo: at(0.1), q1: at(0.25), med: at(0.5), q3: at(0.75), hi: at(0.9), n: part.length, mark: null }] : [];
  });
  return {
    card: {
      kicker: `Size of trades · ${scope.members ? `${scope.name} · ` : ''}${day}`,
      accent: 'blue',
      headline: `${rupees(average)} in the average trade`,
      sub: `The ${count(rows.length)} ${noun} made ${num(trades / 1e5, 1)} lakh trades on ${day}. In the middle stock the average trade was ${rupees(middle)}`,
      blocks: [
        ...note,
        ...(largest.length ? [stockTable(`Largest average trade: ${firstOf(Math.min(SHOWN, largest.length), largest.length)} with ${crore(LEAST)} or more traded`, ['Stock', 'Each trade', 'Vs usual', 'Traded'], largest.slice(0, SHOWN).map(row), ctx, '/tradesize')] : []),
        ...(swelled.length > SHOWN ? [stockTable('Trades most above their usual size', ['Stock', 'Each trade', 'Vs usual', 'Traded'], swelled.slice(0, SHOWN).map(row), ctx, '/tradesize')] : []),
        ...(spread.length > 1
          ? [{
              type: 'viz' as const, viz: 'boxplot', height: 225,
              data: { unit: '₹', digits: 0, log: true, yLabel: 'Rupees in a trade', xLabel: 'Stocks, by rank in money traded', box: 'Middle half of stocks', whisker: 'All but the top and bottom tenth', groups: spread },
              caption: 'Heavily traded stocks are not always the ones with large trades.',
            }]
          : []),
        ...(busiest.length >= 5
          ? [{
              type: 'viz' as const, viz: 'strip', height: 190,
              data: {
                xLabel: 'Rupees in the average trade', unit: '₹', digits: 0, log: true, sizeLabel: 'Bigger dot: more traded', legend: [['Larger trades than usual', 'green'], ['Smaller', 'red']], refs: [{ value: Math.round(middle), label: `Middle ${rupees(middle)}` }],
                rows: [{ label: '', points: busiest.map((r) => ({ label: r.sym, x: Math.round(r.size), size: r2(r.cr), color: r.usual == null ? 'grey' : r.usual >= 1 ? 'green' : 'red', note: `${times(r.usual)} its usual shares in a trade, ${crore(r.cr)} traded`, tag: r.sym === largest[0]?.sym || busiest.indexOf(r) < 4 })) }],
              },
              caption: `The ${busiest.length} most traded ${scope.members ? noun : 'stocks'}.`,
            }]
          : []),
        ...(scope.members ? [] : await tradesOfNse(ctx)),
        { type: 'note', text: '“Vs usual” is the shares in a trade against the average of the 20 sessions before: 2× is twice as many. Large trades usually come from funds and firms, but big orders are often cut into many small ones, so this is a hint and no more.' },
      ],
    },
    summary: `The average trade in the ${count(rows.length)} ${noun} was ${rupees(average)} on ${day}.${largest.length ? ` Largest, with ${crore(LEAST)} or more traded: ${largest.slice(0, 5).map((r) => `${r.sym} ${rupees(r.size)} (close ${inr(r.close)})`).join(', ')}.` : ''}`,
    sources: ['NSE daily price file'],
    pills: [...(largest[0] ? [`/tradesize ${largest[0].sym}`] : []), '/tape deals', '/turnovertop', '/delivmap'],
  };
}
