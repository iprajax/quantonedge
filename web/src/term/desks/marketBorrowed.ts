/** /borrowed: shares held with money lent by brokers (margin trading funding), in the whole market, a group of stocks or one stock. */
import { factsOf, marketDays, stockFacts } from '../../core/dataFiles';
import type { CardBlock, CardPayload } from '../../types';
import { inr, num, pct, r2 } from '../format';
import { buildTag, count, crore, listed, niceDate, plural, quoteOf } from '../kit';
import type { RunContext } from '../terminalEngine';
import { noFile } from './marketBands';
import { firstOf, groupNoun, noListCard, readScope, stockTable, unknownNote } from './marketShared';

const WHAT = "With margin trading a buyer pays part of the price and the broker lends the rest, with the shares as security. NSE names this margin trading funding (MTF).";
const WHY = 'If the price falls far enough the broker sells the shares, so much borrowed money can make a fall steeper.';

export interface Lent {
  sym: string;
  /** ₹ crore lent, and the shares it holds. */
  money: number;
  shares: number;
  /** Percent of all the company's shares. */
  part: number | null;
}

/** Every stock with borrowed money in it, most first, with the day of the list. */
export async function lentList(ctx: RunContext): Promise<{ on: string; list: Lent[] } | null> {
  const file = await stockFacts(buildTag(ctx));
  if (!file?.dates.margin) return null;
  const list = Object.keys(file.stocks).flatMap((sym): Lent[] => {
    const f = factsOf(sym, file);
    return f.marginLakh && f.marginShares ? [{ sym, money: f.marginLakh / 100, shares: f.marginShares, part: f.shares ? (f.marginShares / f.shares) * 100 : null }] : [];
  });
  return { on: file.dates.margin, list: list.sort((a, b) => b.money - a.money) };
}

const ofCompany = (v: number | null) => (v == null ? '—' : `${num(v, v < 0.1 ? 3 : 2)}%`);

export async function borrowedCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg.replace(/\b(?:mtf|margin|trading|funding|borrowed|money)\b/gi, ' '), ctx);
  if (scope.kind === 'nolist') return noListCard('borrowed', scope.name, ctx);
  const [lent, days] = await Promise.all([lentList(ctx), marketDays(buildTag(ctx))]);
  if (!lent || !days) return noFile("NSE's list of shares bought with borrowed money");
  const day = niceDate(lent.on);
  if (scope.kind === 'stock') return ofOne(scope.name, lent.list, lent.on, ctx);
  const list = scope.members ? lent.list.filter((x) => scope.members!.has(x.sym)) : lent.list;
  const sum = list.reduce((a, x) => a + x.money, 0);
  const at = days.dates.indexOf(lent.on);
  const [end, added, closed] = (['marginEnd', 'marginAdded', 'marginClosed'] as const).map((k) => (scope.members || days[k]?.[at] == null ? null : days[k]![at]! / 100));
  const total = end ?? sum;
  const known = days.dates.flatMap((d, i) => (days.marginEnd?.[i] == null ? [] : [{ d, v: days.marginEnd[i]! / 100 }])).slice(-125);
  const top = list.slice(0, 10).reduce((a, x) => a + x.money, 0);
  const headline = list.length ? `Brokers have lent ${crore(total)} for buying ${scope.members ? groupNoun(scope.name) : 'shares'}` : `NSE's list of ${day} names no borrowed money in the ${groupNoun(scope.name)}`;
  const flow = added != null && closed != null ? `On ${day} buyers borrowed ${crore(added)} more and paid back ${crore(closed)}` : `On ${day}, in ${plural(list.length, 'stock')}`;
  const sub = `${flow}${list.length > 10 ? `. Ten stocks hold ${num((top / sum) * 100, 0)}% of it` : ''}`;
  const most = list.filter((x) => x.part != null).sort((a, b) => b.part! - a.part!);
  const row = (x: Lent) => ({ cells: [x.sym, crore(x.money), ofCompany(x.part)] });
  const heads = ['Stock', 'Lent', 'Of the company'];
  return {
    card: {
      kicker: `Borrowed money · ${scope.members ? `${scope.name} · ` : ''}${day}`,
      accent: 'saffron',
      headline,
      sub,
      blocks: [
        ...unknownNote(scope, 'the whole of NSE is shown', ctx),
        ...(known.length > 1 && !scope.members ? [{ type: 'viz' as const, viz: 'multiline', height: 180, data: { t: known.map((k) => k.d), yLabel: '₹ Cr', xLabel: 'Session', series: [{ name: 'Lent by brokers', v: known.map((k) => Math.round(k.v)), color: 'saffron' }] }, caption: `Money lent by brokers for shares at the end of each session since ${niceDate(known[0].d)}, when the record here starts.` }] : []),
        ...(list.length ? [
          { type: 'viz' as const, viz: 'netbars', height: 260, data: { unit: '₹ Cr', horizontal: true, color: 'saffron', yLabel: 'Stock', xLabel: 'Money lent, ₹ Cr', items: list.slice(0, 12).map((x) => ({ label: x.sym, value: Math.round(x.money), note: `${count(x.shares)} shares` })) }, caption: `The stocks with the most borrowed money in them, ${day}.` },
          stockTable(`Most borrowed money: ${firstOf(Math.min(8, list.length), list.length)}`, heads, list.slice(0, 8).map(row), ctx, '/borrowed'),
          stockTable('Largest part of the company held with borrowed money', heads, most.slice(0, 8).map(row), ctx, '/borrowed'),
        ] : []),
        { type: 'note', text: `${WHAT} ${WHY} NSE's figures come about a day later than prices. Type /borrowed and a stock for its own.` },
      ],
    },
    summary: `${headline} (${day}). ${flow}.${list.length ? ` Most of it in ${listed(list.slice(0, 4).map((x) => `${x.sym} (${crore(x.money)})`))}.` : ''}`,
    sources: ['NSE margin trading'],
    pills: ['/margincheck', '/foban', '/circuits', '/riskflags'],
    _dataDate: lent.on,
  };
}

function ofOne(sym: string, list: Lent[], on: string, ctx: RunContext): CardPayload {
  const day = niceDate(on);
  const q = quoteOf(sym, ctx);
  const x = list.find((l) => l.sym === sym);
  const rank = list.findIndex((l) => l.sym === sym) + 1;
  const traded = ctx.universe?.bySymbol.get(sym)?.vol;
  const headline = x ? `Brokers have lent ${crore(x.money)} for buying ${sym}` : `NSE's list of ${day} names no borrowed money in ${sym}`;
  const sub = x
    ? `${count(x.shares)} shares on ${day}${x.part == null ? '' : `, ${ofCompany(x.part)} of the company`}. Number ${count(rank)} of ${count(list.length)} stocks by money lent`
    : q?.exchange === 'BSE' ? 'It trades only on BSE, and this list is of NSE' : 'Brokers may lend only for stocks on a list of actively traded ones';
  const near = x ? list.slice(Math.max(0, rank - 3), rank + 2) : [];
  const blocks: CardBlock[] = x
    ? [
        { type: 'kpis', items: [{ label: 'Money lent', value: crore(x.money), sub: day }, { label: 'Shares', value: count(x.shares) }, ...(x.part == null ? [] : [{ label: 'Of the company', value: ofCompany(x.part) }]), ...(traded && q?.traded ? [{ label: 'To sell it all', value: `${num(x.shares / traded, 1)} days`, sub: `at the trading of ${niceDate(q.date)}` }] : [])] },
        stockTable('Around it on the list', ['Stock', 'Lent', 'Of the company'], near.map((n) => ({ cells: [n.sym, crore(n.money), ofCompany(n.part)], highlight: n.sym === sym })), ctx, '/borrowed'),
      ]
    : q ? [{ type: 'kpis', items: [{ label: `Close, ${niceDate(q.date)}`, value: inr(q.close), change: q.traded ? r2(q.chg) : null }] }] : [];
  return {
    card: { kicker: `${sym}${q ? ` · ${q.name}` : ''} · Borrowed money`, accent: x ? 'saffron' : 'blue', headline, sub, blocks: [...blocks, { type: 'note', text: `${WHAT} ${WHY}` }] },
    summary: `${headline}. ${sub}.${x && q ? ` It closed at ${inr(q.close)} on ${niceDate(q.date)} (${pct(q.chg, 2)}).` : ''}`,
    sources: ['NSE margin trading'],
    pills: [`/margincheck 2 ${sym}`, `/riskflags ${sym}`, '/borrowed'],
    _dataDate: on,
    symbols: [sym],
  };
}

/** For /margincheck: how much others have borrowed for the stock typed, or for all shares, and the margin NSE asks for it. */
export async function lentNote(sym: string | null, ctx: RunContext): Promise<CardBlock[]> {
  const [lent, file] = await Promise.all([lentList(ctx), stockFacts(buildTag(ctx))]);
  if (!lent) return [];
  const mine = sym ? lent.list.find((x) => x.sym === sym) : null;
  const day = niceDate(lent.on);
  const margin = sym && file?.dates.var ? factsOf(sym, file).allMargin : null;
  const text = mine
    ? `On ${day} brokers had lent ${crore(mine.money)} for ${sym}${mine.part == null ? '' : ` shares, ${ofCompany(mine.part)} of the company`}.`
    : sym ? `NSE's list of ${day} names no money lent by brokers for ${sym}.` : `On ${day} brokers had lent ${crore(lent.list.reduce((a, x) => a + x.money, 0))} for buying shares on NSE.`;
  const asks = margin ? ` NSE's clearing house asked for a margin of ${num(margin)}% on it on ${niceDate(file!.dates.var!)}; a broker can ask for more.` : '';
  return [{ type: 'note', text: `${text}${asks} /borrowed${mine ? ` ${sym}` : ''} has more.` }];
}
