/**
 * NSE's bulk and block deals: who bought, who sold, and who ended the day holding more. The lists cover one day. A trade
 * NSE reports in both lists counts once, and a stock, client, sector, side or kind that is typed narrows every card.
 */
import { allDeals } from '../../core/deals';
import type { CardBlock, CardPayload, CardRow } from '../../types';
import { num, pct, r2, toneOf } from '../format';
import { crore as inCrore, niceDate, plural } from '../kit';
import type { RunContext } from '../terminalEngine';
import { ddMonYyyy } from './askDesk';
import { calmName, listed, readAsk, stockName, unknownNote, within, type Cards, type Question } from './eventsData';
import { whose } from './eventsDates';

interface Deal {
  sym: string;
  client: string;
  buy: boolean;
  qty: number;
  price: number;
  cr: number;
  kind: string;
}

/** What one client, or one stock, comes to over the day. */
interface Book {
  key: string;
  bought: number;
  sold: number;
  net: number;
  traded: number;
  deals: Deal[];
}

const FIRM_WORDS = /[\s,]+(?:private|pvt\.?|\(p\)|limited|ltd\.?|llp|company|b\.v\.?)(?=\s|$)/gi;
/** "JUMP TRADING FINANCIAL INDIA PRIVATE LIMITED" read as "Jump Trading Financial India". */
const clientName = (raw: string) =>
  calmName(raw.replace(/\s+/g, ' ').trim().replace(FIRM_WORDS, '')).replace(/\b(?:HRTI|IRAGE|ONE|NEO|APEX|JAIN|GUPTA|JEET|JI)\b/g, (w) => (w === 'HRTI' ? w : w[0] + w.slice(1).toLowerCase())).trim();

/** A client's name cut at a word, for a chart. */
function shortClient(name: string, max = 16): string {
  let out = '';
  for (const w of name.split(' ')) {
    if (out && out.length + w.length + 1 > max) break;
    out = out ? `${out} ${w}` : w;
  }
  return out.slice(0, max);
}

/** The funds of one house get the same short name on a chart, so they are added up there: "Motilal Oswal (7)". Buyers and sellers stay apart. */
function shortNamed(list: Book[], max: number, bySide = true): (Book & { label: string })[] {
  const by = new Map<string, Book[]>();
  for (const b of list) {
    const key = `${bySide && Math.sign(b.net)}|${shortClient(b.key, max)}`;
    by.set(key, [...(by.get(key) || []), b]);
  }
  return [...by.values()].map((l) => {
    const name = shortClient(l[0].key, max);
    return { ...books(l.flatMap((b) => b.deals), () => name)[0], label: l.length > 1 ? `${name} (${l.length})` : name };
  });
}
const addedUp = (list: { label: string }[]) => (list.some((b) => b.label.endsWith(')')) ? ' A number in brackets is how many funds or clients of that name are added up.' : '');

const books = (deals: Deal[], key: (d: Deal) => string): Book[] => {
  const by = new Map<string, Book>();
  for (const d of deals) {
    const b = by.get(key(d)) || { key: key(d), bought: 0, sold: 0, net: 0, traded: 0, deals: [] };
    b[d.buy ? 'bought' : 'sold'] += d.cr;
    b.net = b.bought - b.sold;
    b.traded = b.bought + b.sold;
    b.deals.push(d);
    by.set(b.key, b);
  }
  return [...by.values()].sort((a, b) => b.traded - a.traded);
};
const byClient = (deals: Deal[]) => books(deals, (d) => d.client);
const byStock = (deals: Deal[]) => books(deals, (d) => d.sym);
/** A deal in rights or a very cheap share can be a few thousand rupees, which is ₹0.00 Cr. */
const crore = (v: number) => (v > 0 && v < 0.005 ? `₹${num(v * 1e7, 0)}` : inCrore(v));
const sum = (deals: Deal[], buy: boolean) => deals.reduce((a, d) => a + (d.buy === buy ? d.cr : 0), 0);

/** A trading firm that buys and sells nearly the same amount in a day holds almost nothing at the end of it. */
const roundTrip = (b: Book) => Math.min(b.bought, b.sold) >= 0.9 * Math.max(b.bought, b.sold);
const oneWay = (b: Book) => Math.min(b.bought, b.sold) <= 0.1 * Math.max(b.bought, b.sold);
const ROUND_TRIP = 'Bought and sold about the same means the smaller side is at least 90% of the larger. These are mostly trading firms that hold little overnight.';
const SMALL = 'Trades of under 0.5% of a company\'s shares are not in these lists.';
const WHAT = 'A bulk deal is a client trading more than 0.5% of a company\'s shares in a day. A block deal is one large trade in a separate window. Smaller trades are in neither list, so buying and selling need not match.';

interface Asked {
  /** The deals that match what was typed. */
  deals: Deal[];
  /** The same with both sides, when only buying or only selling was asked for. */
  both: Deal[];
  side: '' | 'buy' | 'sell';
  all: Deal[];
  /** " in Cupid", " by clients named graviton", or nothing. */
  label: string;
  sym: string;
  client: boolean;
  day: string;
  /** The day that was asked for, when it is not the one the file holds. */
  otherDay: string;
  notes: CardBlock[];
}

const KNOWS = /bulk|block|deals?|all|buy(?:s|ing|ers?)?|bought|sell(?:s|ing|ers?)?|sold|stocks?|clients?|who|trades?/;

/** Cards that list deals, so "buy" or "sell" can narrow them. The others set one side against the other. */
const LISTS = new Set(['deals', 'bulktape', 'blocktape', 'dealsize']);

function readDeals(q: Question): Asked {
  const { ctx } = q;
  const typedKind = /\bblock\b/i.test(q.arg) === /\bbulk\b/i.test(q.arg) ? '' : /\bblock\b/i.test(q.arg) ? 'block' : 'bulk';
  const kind = q.id === 'bulktape' ? 'bulk' : q.id === 'blocktape' ? 'block' : typedKind;
  const pool = kind === 'bulk' ? ctx.feeds.bulkDeals : kind === 'block' ? ctx.feeds.blockDeals : allDeals(ctx.feeds);
  const all = pool.map((d): Deal => ({ sym: d.symbol, client: clientName(d.client), buy: d.buy, qty: d.qty, price: d.price, cr: d.valueCr || (d.qty * d.price) / 1e7, kind: d.kind })).sort((a, b) => b.cr - a.cr);
  const day = pool.map((d) => ddMonYyyy(d.date)).sort().pop() || ctx.feeds.deliveryDate;
  const phrase = q.arg.toLowerCase().replace(new RegExp(`\\b(?:${KNOWS.source})\\b`, 'g'), ' ').replace(/\s+/g, ' ').trim();
  const listedSym = all.find((d) => d.sym === phrase.toUpperCase())?.sym;
  // A client is looked up first: "hdfc mutual fund" is a client here, not HDFC Bank.
  const named = phrase.length > 2 && !listedSym ? all.filter((d) => ` ${d.client.toLowerCase()}`.includes(` ${phrase}`)) : [];
  const ask = readAsk(named.length ? q.arg.toLowerCase().replace(phrase, ' ') : q.arg, ctx, q.nowMs, KNOWS, true);
  const said = (re: RegExp) => ask.words.some((w) => re.test(w));
  const side = said(/^(?:buy|bought)/) && !said(/^(?:sell|sold)/) ? 'buy' : said(/^(?:sell|sold)/) && !said(/^(?:buy|bought)/) ? 'sell' : '';
  const stocks = listedSym ? [listedSym] : named.length ? [] : ask.stocks;
  const both = (named.length ? named : all).filter((d) => (!stocks.length || stocks.includes(d.sym)) && (!ask.members || ask.members.has(d.sym)) && within(day, ask.span));
  const deals = side && LISTS.has(q.id) ? both.filter((d) => d.buy === (side === 'buy')) : both;
  const label = [
    named.length ? ` by ${new Set(named.map((d) => d.client)).size === 1 ? named[0].client : `clients named "${phrase}"`}` : stocks.length ? ` in ${listed(stocks.map((s) => stockName(s, ctx)))}` : ask.group ? whose(ask, ctx) : '',
  ].filter(Boolean).join('');
  return {
    deals, both, side: LISTS.has(q.id) ? side : '', all, label, sym: stocks.length === 1 ? stocks[0] : '', client: named.length > 0, day, otherDay: ask.span && !within(day, ask.span) ? ask.span.said : '',
    notes: [
      ...(side && !LISTS.has(q.id) ? [{ type: 'note' as const, text: `"${side}" was left out: this card sets buying against selling. /deals ${side} lists one side.` }] : []),
      ...(listedSym || named.length ? [] : unknownNote(ask.unknown, q.id, ctx, 'a stock, a client such as Jump Trading, a sector, or the words bulk, block, buy and sell')),
    ],
  };
}

const of = (sym: string, ctx: RunContext) => (ctx.universe?.bySymbol.get(sym) || ctx.ontology.resolveExact(sym) ? stockName(sym, ctx) : sym);
const dealRow = (d: Deal, ctx: RunContext, named = true): CardRow => ({
  title: named ? `${of(d.sym, ctx)} · ${d.client}` : d.client,
  sub: `${d.kind} deal · ${d.qty.toLocaleString('en-IN')} shares at ₹${num(d.price)}`,
  value: crore(d.cr),
  badge: d.buy ? 'Bought' : 'Sold',
  badgeTone: d.buy ? 'up' : 'down',
  action: `/deals ${d.sym}`,
});
const flow = (b: Book) => (b.bought && b.sold ? `bought ${crore(b.bought)}, sold ${crore(b.sold)}` : b.bought ? `bought ${crore(b.bought)}` : `sold ${crore(b.sold)}`);
const netSaid = (b: Book) => (Math.abs(b.net) < 0.05 && b.bought && b.sold ? 'even' : `${b.net > 0 ? '+' : '−'}${crore(Math.abs(b.net))}`);
const bookRow = (b: Book, title: string, more = ''): CardRow => ({ title, sub: `${flow(b)}${more}`, value: netSaid(b), tone: roundTrip(b) ? '' : toneOf(b.net) });

interface Body {
  kicker: string;
  headline: string;
  sub: string;
  blocks: CardBlock[];
  /** True when the card's charts are not all drawn. */
  quiet?: boolean;
  pills?: string[];
  note?: string;
}

function dealCard(q: Question, a: Asked, b: Body): CardPayload {
  return {
    card: { kicker: `${b.kicker} · ${niceDate(a.day)}`, accent: 'blue', headline: b.headline, sub: b.sub, blocks: [...b.blocks, ...a.notes, { type: 'note', text: LISTS.has(q.id) || !b.note ? [b.note, WHAT].filter(Boolean).join(' ') : `${b.note} ${SMALL}` }] },
    summary: `${b.headline}. ${b.sub}`.replace(/\.\.$/, '.'),
    sources: ['NSE bulk and block deals'],
    pills: b.pills || (a.sym ? [`/dealers`, `/delivery ${a.sym}`, `/news ${a.sym}`, '/deals'] : ['/dealers', '/dealside', '/dealvalue', '/dealsankey']),
    symbols: byStock(a.deals).slice(0, 8).map((x) => x.key),
    nothingToday: b.quiet || a.deals.length < a.all.length || undefined,
    _dataDate: a.day,
  };
}

/** Nothing matches: the card says so for what was typed, and lists the stocks that do have deals. */
function noDeals(q: Question, a: Asked, kicker: string): CardPayload {
  const kind = q.id === 'bulktape' ? 'bulk' : q.id === 'blocktape' ? 'block' : 'bulk or block';
  const top = byStock(a.all).slice(0, 8);
  return dealCard(q, a, {
    kicker,
    headline: a.otherDay ? `The website does not hold the deals of ${a.otherDay}` : `No ${kind} deal${a.label} on ${niceDate(a.day)}`,
    sub: a.all.length ? `${a.otherDay ? `It holds one day, ${niceDate(a.day)}: ` : 'The list has '}${plural(a.all.length, 'deal')} in ${plural(byStock(a.all).length, a.otherDay ? 'stock' : 'other stock')}` : `NSE's ${kind.replace(' or ', ' and ')} ${/ or /.test(kind) ? 'lists are' : 'list is'} empty in today's file`,
    blocks: top.length ? [{ type: 'rows', title: 'Stocks that did have deals', rows: top.map((b) => ({ ...bookRow(b, of(b.key, q.ctx), ` · ${plural(byClient(b.deals).length, 'client')}`), action: `/${q.id} ${b.key}` })) }] : [],
    quiet: true,
  });
}

const withDeals = (kicker: string, make: (q: Question, a: Asked) => Body) => (q: Question): CardPayload => {
  const a = readDeals(q);
  return a.deals.length ? dealCard(q, a, { ...make(q, a) }) : noDeals(q, a, kicker);
};

/** Clients who ended the day with more, or fewer, shares of one stock. */
const holdersChanged = (deals: Deal[]) => byStock(deals).flatMap((s) => byClient(s.deals).filter(oneWay).map((b) => ({ ...b, sym: s.key }))).sort((x, y) => Math.abs(y.net) - Math.abs(x.net));

// ─── /deals, /bulktape, /blocktape, /dealvalue, /dealsize ───────────────────

const valueBars = (list: Book[], ctx: RunContext | null, what: string): CardBlock => {
  const bars = (ctx ? list.map((b) => ({ ...b, label: b.key })) : shortNamed(list, 16, false).sort((a, b) => b.traded - a.traded)).slice(0, 10);
  return {
  type: 'viz',
  viz: 'netbars',
  height: 56 + bars.length * 24,
  data: { unit: '₹ Cr', horizontal: true, color: 'blue', yLabel: ctx ? 'Stock' : 'Client', xLabel: 'Bought plus sold (₹ crore)', items: bars.map((b) => ({ label: b.label, value: r2(b.traded), note: flow(b) })) },
  caption: `${what}, bought and sold added, ₹ crore. Tap a bar for the two sides.${ctx ? '' : addedUp(bars)}`,
  };
};

/** "Sold ₹462.11 Cr" in the middle: at 390 px the last column of four is off the screen. */
const dealTable = (title: string, deals: Deal[], rows: number): CardBlock => ({
  type: 'table',
  title: `${title}${deals.length > rows ? ` · ${rows} of ${deals.length}` : ''}`,
  headers: ['Stock', 'Deal', 'Client'],
  rows: deals.slice(0, rows).map((d) => ({ cells: [d.sym, `${d.buy ? 'Bought' : 'Sold'} ${crore(d.cr)}`, shortClient(d.client, 30)], tones: ['', d.buy ? 'up' : 'down', ''], action: `/deals ${d.sym}` })),
});

const dealsCard = withDeals('Bulk and block deals', ({ ctx }, a) => {
  const stocks = byStock(a.deals);
  const clients = byClient(a.deals);
  const changed = holdersChanged(a.both).filter((b) => !a.side || b.net > 0 === (a.side === 'buy'));
  const what = a.side === 'buy' ? plural(a.deals.length, 'purchase') : a.side === 'sell' ? plural(a.deals.length, 'sale') : plural(a.deals.length, 'bulk or block deal', 'bulk and block deals');
  return {
    kicker: 'Bulk and block deals',
    headline: `${what}${a.label}${a.sym ? '' : ` in ${plural(stocks.length, 'stock')}`}`,
    sub: changed[0] ? `Largest one-way trade: ${changed[0].key} ${changed[0].net > 0 ? 'bought' : 'sold'} ${crore(Math.abs(changed[0].net))} of ${of(changed[0].sym, ctx)}` : stocks.length > 1 ? `Most traded: ${of(stocks[0].key, ctx)}, ${crore(stocks[0].traded)}` : `${of(stocks[0].key, ctx)}: ${flow(stocks[0])}`,
    blocks: [
      ...(stocks.length > 1 ? [valueBars(stocks, ctx, 'The stocks with the largest deals')] : clients.length > 1 ? [valueBars(clients, null, 'The clients with the largest deals')] : []),
      ...(changed.length ? [{ type: 'rows' as const, title: `Ended the day with more or fewer shares${changed.length > 8 ? ` · 8 largest of ${changed.length}` : ''}`, rows: changed.slice(0, 8).map((b) => ({ ...bookRow(b, `${of(b.sym, ctx)} · ${b.key}`), action: `/deals ${b.sym}` })) }] : []),
      { type: 'rows', title: `Largest single deals${a.deals.length > 10 ? ` · 10 of ${a.deals.length}` : ''}`, rows: a.deals.slice(0, 10).map((d) => dealRow(d, ctx)) },
    ],
  };
});

const bulkCard = withDeals('NSE bulk deals', (_q, a) => {
  const [bought, sold] = [sum(a.deals, true), sum(a.deals, false)];
  const even = Math.abs(bought - sold) < 0.01 * (bought + sold);
  const stocks = byStock(a.deals);
  return {
    kicker: 'NSE bulk deals',
    headline: `${plural(a.deals.length, 'bulk deal')}${a.label}`,
    sub: `Buying ₹${bought.toFixed(1)} Cr · Selling ₹${sold.toFixed(1)} Cr`,
    blocks: [
      { type: 'verdict', title: 'Named buying against named selling', badge: even ? 'Balanced' : bought > sold ? 'More buying' : 'More selling', tone: even ? 'blue' : bought > sold ? 'up' : 'down', summary: `${crore(Math.abs(bought - sold))} ${bought >= sold ? 'more bought than sold' : 'more sold than bought'} by the clients NSE names, in ${plural(stocks.length, 'stock')}.` },
      { type: 'viz', viz: 'flowbars', height: 70 + Math.min(10, stocks.length) * 26, data: { left: 'Sold', right: 'Bought', unit: '₹ Cr', digits: 0, yLabel: 'Stock', xLabel: 'Value (₹ crore)', netLabel: 'Net', rows: stocks.slice(0, 10).map((b) => ({ label: b.key, left: r2(b.sold), right: r2(b.bought), note: plural(byClient(b.deals).length, 'client') })) }, caption: 'The stocks with the largest bulk deals. Red is sold, green is bought, and the last column is bought minus sold.' },
      dealTable('Largest bulk deals', a.deals, 14),
    ],
    pills: ['/blocktape', '/dealers', '/dealside', '/deals'],
  };
});

const blockCard = withDeals('NSE block deals', ({ ctx }, a) => {
  const stocks = byStock(a.deals);
  const side = (buy: boolean) => byClient(a.deals.filter((d) => d.buy === buy));
  const [buyers, sellers] = [side(true), side(false)];
  const value = stocks.reduce((t, b) => t + Math.max(b.bought, b.sold), 0);
  const several = stocks.length > 1;
  return {
    kicker: 'NSE block deals',
    headline: `${crore(value)} of ${stocks.length <= 2 ? listed(stocks.map((b) => of(b.key, ctx))) : `${stocks.length} stocks`} changed hands in block deals${a.client ? a.label : ''}`,
    sub: `${sellers.length ? `Sold by ${listed(sellers.map((b) => b.key), 2)}` : 'No seller is named'}. ${buyers.length ? `${plural(buyers.length, 'buyer')}, the largest ${buyers[0].key} with ${crore(buyers[0].bought)}` : 'No buyer is named'}`,
    blocks: [
      ...sankey(a.deals, 'Who sold to whom: sellers on the left, buyers on the right'),
      ...(several ? [{ type: 'rows' as const, title: 'By stock', rows: stocks.map((b) => ({ title: of(b.key, ctx), sub: `${plural(byClient(b.deals.filter((d) => !d.buy)).length, 'seller')}, ${plural(byClient(b.deals.filter((d) => d.buy)).length, 'buyer')}`, value: crore(Math.max(b.bought, b.sold)), action: `/blocktape ${b.key}` })) }] : []),
      dealTable('Block deals', a.deals, 30),
    ],
    note: 'NSE lists both sides of a block, so buying and selling add up to the same trade and say nothing about direction.',
    pills: ['/bulktape', '/dealers', '/dealside', '/deals'],
  };
});

const valueCard = withDeals('Deal value', ({ ctx }, a) => {
  const stocks = byStock(a.deals);
  const total = a.deals.reduce((t, d) => t + d.cr, 0);
  if (a.sym) {
    const b = stocks[0];
    const u = ctx.universe?.bySymbol.get(a.sym);
    const clients = byClient(a.deals);
    const qty = a.deals.reduce((t, d) => t + d.qty, 0);
    const paid = a.deals.reduce((t, d) => t + d.qty * d.price, 0) / qty;
    return {
      kicker: 'Deal value',
      headline: `${of(a.sym, ctx)}: ${flow(b)} in ${plural(a.deals.length, 'deal')}`,
      sub: `Average price ₹${num(r2(paid))}${u ? `, against a close of ₹${num(u.close)}` : ''}. ${listed(['Bulk', 'Block'].map((k) => [k, a.deals.filter((d) => d.kind === k).length] as const).filter(([, n]) => n).map(([k, n]) => `${n} ${k.toLowerCase()}`))}`,
      blocks: [...(clients.length > 1 ? [valueBars(clients, null, `Clients in ${a.sym}`)] : []), { type: 'rows', title: 'Each client', rows: clients.slice(0, 15).map((c) => ({ ...bookRow(c, c.key), action: `/dealers ${c.key}` })) }],
      note: 'The website holds one day of deals, so there is no day-by-day history of a stock.',
      quiet: true,
    };
  }
  // For one client in one stock: what was both bought and sold that day, against what it was left with.
  const left = stocks.flatMap((s) => byClient(s.deals)).reduce((t, c) => t + Math.abs(c.net), 0);
  const kinds = [{ label: 'Both ways', value: r2(total - left), color: 'blue' }, { label: 'One way', value: r2(left), color: 'saffron' }].filter((k) => k.value > 0);
  return {
    kicker: 'Deal value',
    headline: `${crore(total)} of bulk and block deals${a.label}, bought and sold added`,
    sub: stocks.length > 1 ? `In ${stocks.length} stocks. ${of(stocks[0].key, ctx)} leads with ${Math.round((100 * stocks[0].traded) / total)}% of it. ${Math.round((100 * left) / total)}% was one way` : `All in ${of(stocks[0].key, ctx)}`,
    blocks: [
      ...(stocks.length > 1 ? [{ type: 'viz' as const, viz: 'treemap', height: 230, data: { items: stocks.slice(0, 16).filter((b) => b.traded > 0).map((b) => ({ label: b.key, value: r2(b.traded), change: ctx.universe?.bySymbol.get(b.key)?.chg ?? 0 })) }, caption: 'Tile size is the value of the deals. Colour is how the share moved that day.' }] : []),
      ...(kinds.length > 1 ? [{ type: 'viz' as const, viz: 'donut', height: 170, data: { centre: crore(total).replace(/\.\d+/, ''), centreLabel: 'in all', nameLabel: 'Kind', valueLabel: 'Value', unit: '₹ Cr', items: kinds }, caption: 'Both ways: bought and sold by the same client in the same stock that day. One way: what clients ended the day holding more, or less, of.' }] : []),
      { type: 'table', title: `By stock, ₹ crore${stocks.length > 15 ? ` · 15 of ${stocks.length}` : ''}`, headers: ['Stock', 'Bought', 'Sold', 'Deals'], rows: stocks.slice(0, 15).map((b) => ({ cells: [b.key, num(b.bought, 1), num(b.sold, 1), String(b.deals.length)], action: `/dealvalue ${b.key}` })) },
    ],
    quiet: stocks.length < 2 || kinds.length < 2,
  };
});

const sizeCard = withDeals('Deal sizes', ({ ctx }, a) => {
  const sized = a.deals.filter((d) => d.cr > 0);
  const middle = [...sized].sort((x, y) => x.cr - y.cr)[Math.floor(sized.length / 2)]?.cr || 0;
  const big = a.deals[0];
  const top = byStock(a.deals).filter((b) => (ctx.universe?.bySymbol.get(b.key)?.valCr || 0) > 0).map((b) => ({ ...b, day: ctx.universe!.bySymbol.get(b.key)!.valCr, side: Math.max(b.bought, b.sold) }));
  // A block window's trades are not in a stock's normal turnover, so only bulk deals are set against it.
  const shares = top.filter((b) => b.deals.every((d) => d.kind === 'Bulk')).map((b) => ({ ...b, share: (100 * b.side) / b.day })).sort((x, y) => y.side - x.side);
  return {
    kicker: 'Deal sizes',
    headline: `The largest deal${a.label} was ${crore(big.cr)}: ${big.client} ${big.buy ? 'bought' : 'sold'} ${of(big.sym, ctx)}`,
    sub: `${plural(a.deals.length, 'deal')}. Half were under ${crore(middle)}`,
    blocks: [
      ...(sized.length > 2 ? [{ type: 'viz' as const, viz: 'beeswarm', height: 210, data: { xLabel: 'Deal size (₹ crore)', unit: '₹', log: true, lanes: ['Bought', 'Sold'], legend: [['bought', 'green'], ['sold', 'red']], refs: [{ value: r2(middle), label: 'middle deal' }], points: sized.filter((d) => d.cr >= 0.1).map((d, i) => ({ label: d.sym, value: d.cr, lane: d.buy ? 'Bought' : 'Sold', color: d.buy ? 'green' : 'red', note: `${d.client}, ${d.kind.toLowerCase()} deal`, tag: i < 2 })) }, caption: `One dot for each deal${sized.some((d) => d.cr < 0.1) ? ' of ₹10 lakh or more' : ''}. Each step to the right is ten times larger. Tap a dot for the stock and the client.` }] : []),
      ...(shares.length > 2 ? [{ type: 'viz' as const, viz: 'scatter', height: 230, data: { xLabel: 'All trading in the stock (₹ crore)', yLabel: 'Bulk deals (₹ crore)', xUnit: '', yUnit: '', points: shares.slice(0, 16).map((b) => ({ label: b.key, x: r2(b.day), y: r2(b.side), size: r2(b.share), note: `${Math.round(b.share)}% of the day's trading` })) }, caption: 'Bulk deals against all trading in the stock that day. The larger the bubble, the larger the part of the day\'s trading that was bulk deals.' }] : []),
      dealTable('Largest deals', a.deals, 12),
      ...(shares.length ? [{ type: 'rows' as const, title: 'Bulk deals as part of the day\'s trading', rows: [...shares].sort((x, y) => y.share - x.share).slice(0, 6).map((b) => ({ title: of(b.key, ctx), sub: `${crore(b.side)} of ${crore(b.day)} traded`, value: `${Math.round(b.share)}%`, action: `/deals ${b.key}` })) }] : []),
    ],
    note: 'The larger of bought and sold is used for a stock, so a trade between two named clients is not counted twice.',
    quiet: sized.length < 3 || shares.length < 3,
  };
});

// ─── Who: /dealers, /dealrepeat, /dealheat, /dealnet ────────────────────────

const dealersCard = withDeals('Who is dealing', ({ ctx }, a) => {
  const clients = byClient(a.deals);
  if (a.client && clients.length === 1) {
    const c = clients[0];
    const stocks = byStock(c.deals);
    return {
      kicker: 'One client\'s deals',
      headline: `${c.key} ${flow(c)}`,
      sub: `In ${listed(stocks.map((s) => of(s.key, ctx)), 4)}. ${roundTrip(c) ? 'It ended the day with almost nothing' : c.net > 0 ? `It ended the day holding ${crore(c.net)} more` : `It ended the day holding ${crore(-c.net)} less`}`,
      blocks: [
        ...(stocks.length > 1 ? [{ type: 'viz' as const, viz: 'flowbars', height: 70 + stocks.length * 28, data: { left: 'Sold', right: 'Bought', unit: '₹ Cr', digits: 1, yLabel: 'Stock', xLabel: 'Value (₹ crore)', rows: stocks.slice(0, 10).map((s) => ({ label: s.key, left: r2(s.sold), right: r2(s.bought) })) }, caption: `What ${c.key} sold (left) and bought (right) in each stock.` }] : []),
        { type: 'rows', title: 'Each deal', rows: c.deals.slice(0, 15).map((d) => ({ ...dealRow(d, ctx), title: of(d.sym, ctx) })) },
      ],
      note: ROUND_TRIP,
    };
  }
  const round = clients.filter(roundTrip);
  const changed = clients.filter((c) => !roundTrip(c)).sort((x, y) => Math.abs(y.net) - Math.abs(x.net));
  const bars = shortNamed(changed, 18).sort((x, y) => Math.abs(y.net) - Math.abs(x.net)).slice(0, 12);
  const top = clients[0];
  return {
    kicker: 'Who is dealing',
    headline: a.client ? `${clients.length} clients${a.label.replace(' by clients', '')} ${flow(books(a.deals, () => '')[0])}` : `${top.key} dealt the most${a.label}: ${flow(top)}`,
    sub: round.length && changed.length ? `Of ${clients.length} clients, ${round.length} bought and sold about the same. ${changed.length} ended the day holding more or less` : clients.length === 1 ? 'No other client is named' : round.length ? `All ${clients.length} clients bought and sold about the same` : `All ${clients.length} clients ended the day holding more or less than they began`,
    blocks: [
      ...(changed.length > 1 ? [{ type: 'viz' as const, viz: 'divbars', height: 64 + bars.length * 24, data: { unit: '₹ Cr', digits: 1, xLabel: 'Bought minus sold (₹ crore)', yLabel: 'Client', items: bars.map((c) => ({ label: c.label, value: r2(c.net), tone: c.net > 0 ? 'up' : 'down', note: listed(byStock(c.deals).map((s) => s.key)) })) }, caption: `Clients whose buying and selling did not cancel out. Green ended with more shares, red with fewer.${addedUp(bars)}` }] : []),
      ...(changed.length ? [{ type: 'rows' as const, title: `Ended the day holding more or less${changed.length > 10 ? ` · 10 largest of ${changed.length}` : ''}`, rows: changed.slice(0, 10).map((c) => ({ ...bookRow(c, c.key, ` · ${listed(byStock(c.deals).map((s) => s.key))}`), action: `/dealers ${c.key}` })) }] : []),
      ...(round.length ? [valueBars(round, null, 'Clients who bought and sold about the same'), { type: 'rows' as const, title: `Bought and sold about the same${round.length > 10 ? ` · 10 largest of ${round.length}` : ''}`, rows: round.slice(0, 10).map((c) => ({ ...bookRow(c, c.key, ` · ${plural(byStock(c.deals).length, 'stock')}`), action: `/dealers ${c.key}` })) }] : []),
    ],
    note: ROUND_TRIP,
    quiet: changed.length < 2 || !round.length,
  };
});

const repeatCard = withDeals('The same clients in several stocks', ({ ctx }, a) => {
  const inStock = new Set(a.deals.map((d) => d.client));
  const many = byClient(a.sym ? a.all.filter((d) => inStock.has(d.client)) : a.deals).map((c) => ({ ...c, stocks: byStock(c.deals).filter((s) => s.traded > 0) })).filter((c) => c.stocks.length > 1).sort((x, y) => y.stocks.length - x.stocks.length || y.traded - x.traded);
  if (!many.length)
    return {
      kicker: 'The same clients in several stocks',
      headline: a.sym ? `No client in ${of(a.sym, ctx)} dealt in another stock` : `No client dealt in two stocks${a.label}`,
      sub: `${plural(inStock.size, 'client')} dealt, each in one stock`,
      blocks: [{ type: 'rows', title: 'The clients', rows: byClient(a.deals).slice(0, 12).map((c) => bookRow(c, c.key, ` · ${byStock(c.deals)[0].key}`)) }],
      quiet: true,
    };
  const pool = many.flatMap((c) => c.deals);
  const stocks = byStock(pool).filter((s) => byClient(s.deals).length > 1);
  const who = (sym: string) => new Set(pool.filter((d) => d.sym === sym).map((d) => d.client));
  const pairs = stocks.flatMap((x, i) => stocks.slice(i + 1).map((y) => ({ a: x.key, b: y.key, n: [...who(x.key)].filter((c) => who(y.key).has(c)).length }))).sort((x, y) => y.n - x.n);
  const grid = stocks.slice(0, 7).map((s) => s.key);
  const drawn = many.slice(0, 8);
  const ends = [...new Set(drawn.flatMap((c) => c.stocks.slice(0, 6).map((s) => s.key)))];
  const most = many.filter((c) => c.stocks.length === many[0].stocks.length);
  return {
    kicker: 'The same clients in several stocks',
    headline: a.sym ? `${many.length} of ${plural(inStock.size, 'client')} in ${of(a.sym, ctx)} also dealt in other stocks` : `${plural(many.length, 'client')} dealt in two or more stocks${a.label}`,
    sub: `${listed(most.map((c) => c.key))} in ${many[0].stocks.length}${most.length > 1 ? ' each' : ''}${pairs[0]?.n > 1 ? `. ${pairs[0].a} and ${pairs[0].b} share the most, ${pairs[0].n} clients` : ''}`,
    blocks: [
      { type: 'viz', viz: 'chord', height: 330, data: { unit: '₹ Cr', aLabel: 'Clients', bLabel: 'Stocks', groups: [...drawn.map((c, i) => ({ id: `c${i}`, label: shortClient(c.key, 12), side: 'a', color: ['blue', 'violet', 'green', 'saffron', 'pink'][i % 5], note: c.key })), ...ends.map((s) => ({ id: s, label: s, side: 'b', color: 'muted' }))], links: drawn.flatMap((c, i) => c.stocks.slice(0, 6).map((s) => ({ a: `c${i}`, b: s.key, value: r2(s.traded), note: flow(s) }))) }, caption: `The ${drawn.length} clients with the most stocks, and what they traded, ₹ crore. Tap a name to follow it.` },
      ...(grid.length > 2 ? [{ type: 'viz' as const, viz: 'heatgrid', height: 150 + grid.length * 26, data: { rows: grid, cols: grid, cells: grid.map((x) => grid.map((y) => [...who(x)].filter((c) => who(y).has(c)).length)), min: 0, max: Math.max(1, pairs[0]?.n || 1), digits: 0, unit: 'clients in both', xLabel: 'Stock', yLabel: 'Stock' }, caption: 'How many of these clients dealt in both stocks the same day.' }] : []),
      { type: 'rows', title: `Clients in two or more stocks${many.length > 12 ? ` · 12 of ${many.length}` : ''}`, rows: many.slice(0, 12).map((c) => ({ ...bookRow(c, c.key, ` · ${listed(c.stocks.map((s) => s.key), 6)}`), action: `/dealers ${c.key}` })) },
    ],
    note: ROUND_TRIP,
    quiet: grid.length < 3,
  };
});

const heatCard = withDeals('Clients by stock', ({ ctx }, a) => {
  const clients = byClient(a.deals);
  const stocks = byStock(a.deals);
  const net = (c: Book, sym: string) => c.deals.filter((d) => d.sym === sym).reduce((t, d) => t + (d.buy ? d.cr : -d.cr), 0);
  if (stocks.length === 1) {
    const rows = shortNamed(clients, 10, false).slice(0, 12);
    return {
      kicker: 'Clients in one stock',
      headline: `${plural(clients.length, 'client')} dealt in ${of(stocks[0].key, ctx)}`,
      sub: `Together they ${flow(stocks[0])}. ${clients[0].key} dealt the most, ${crore(clients[0].traded)}`,
      blocks: [
        { type: 'viz', viz: 'heatgrid', height: 110 + rows.length * 30, data: { rows: rows.map((c) => c.label), cols: ['Bought', 'Sold'], cells: rows.map((c) => [r2(c.bought), r2(c.sold)]), min: 0, max: Math.ceil(Math.max(...rows.map((c) => Math.max(c.bought, c.sold)))), digits: 1, unit: '₹ crore', xLabel: 'Side', yLabel: 'Client' }, caption: `What each client bought and sold in ${stocks[0].key}, ₹ crore. A stronger colour is a larger amount.` },
        { type: 'rows', title: 'Each client', rows: clients.slice(0, 15).map((c) => ({ ...bookRow(c, c.key), action: `/dealers ${c.key}` })) },
      ],
      note: 'The website holds one day of deals, so there is no grid of earlier days.',
    };
  }
  const cols = stocks.slice(0, 7);
  const rows = shortNamed(clients, 10, false).sort((x, y) => y.traded - x.traded).filter((c) => cols.some((s) => c.deals.some((d) => d.sym === s.key))).slice(0, 10);
  const inMost = [...stocks].sort((x, y) => byClient(y.deals).length - byClient(x.deals).length)[0];
  return {
    kicker: 'Clients by stock',
    headline: `${of(inMost.key, ctx)} drew the most clients${a.label}: ${byClient(inMost.deals).length}`,
    sub: `${plural(clients.length, 'client')} dealt in ${plural(stocks.length, 'stock')}`,
    blocks: [
      { type: 'viz', viz: 'heatgrid', height: 110 + rows.length * 30, data: { rows: rows.map((c) => c.label), cols: cols.map((s) => s.key), cells: rows.map((c) => cols.map((s) => (c.deals.some((d) => d.sym === s.key) ? r2(c.deals.filter((d) => d.sym === s.key).reduce((t, d) => t + d.cr, 0)) : null))), min: 0, max: Math.ceil(Math.max(...rows.flatMap((c) => cols.map((s) => c.deals.filter((d) => d.sym === s.key).reduce((t, d) => t + d.cr, 0))))), digits: 0, unit: '₹ crore bought and sold', xLabel: 'Stock', yLabel: 'Client' }, caption: `The ${rows.length} most active clients in the ${cols.length} stocks with the largest deals, bought and sold added, ₹ crore. An empty cell means no deal.` },
      { type: 'rows', title: 'Stocks by number of clients', rows: [...stocks].sort((x, y) => byClient(y.deals).length - byClient(x.deals).length).slice(0, 10).map((s) => { const held = byClient(s.deals).filter((c) => !roundTrip(c)); return { title: of(s.key, ctx), sub: held.length ? `Ended with more or less: ${listed(held.map((c) => `${shortClient(c.key, 22)} ${netSaid({ ...c, net: net(c, s.key) })}`), 2)}` : 'Every client bought and sold about the same', value: plural(byClient(s.deals).length, 'client'), action: `/dealheat ${s.key}` }; }) },
    ],
    note: ROUND_TRIP,
  };
});

const netCard = withDeals('Deals as a network', ({ ctx }, a) => {
  const stocks = byStock(a.deals).filter((s) => s.traded > 0).slice(0, a.sym || a.client ? 10 : 6);
  const links = stocks.flatMap((s) => byClient(s.deals).slice(0, stocks.length > 1 ? 6 : 16).map((c) => ({ sym: s.key, c })));
  const leaves = [...new Set(links.map((l) => l.c.key))];
  const color = (b: Book) => (roundTrip(b) ? 'blue' : b.net > 0 ? 'green' : 'red');
  const clients = byClient(a.deals);
  const net = links.filter((l) => !roundTrip(l.c)).sort((x, y) => Math.abs(y.c.net) - Math.abs(x.c.net));
  const bars = shortNamed(books(net.flatMap((n) => n.c.deals), (d) => d.client), 18).sort((x, y) => Math.abs(y.net) - Math.abs(x.net)).slice(0, 10);
  const count = (up: boolean) => clients.filter((c) => !roundTrip(c) && (up ? c.net > 0 : c.net < 0)).length;
  return {
    kicker: 'Deals as a network',
    headline: a.sym ? `${plural(clients.length, 'client')} dealt in ${of(a.sym, ctx)}: ${count(true)} ended with more, ${count(false)} with fewer` : `${plural(clients.length, 'client')} dealt in ${plural(byStock(a.deals).length, 'stock')}${a.label}`,
    sub: net[0] ? `Largest one-sided link: ${net[0].c.key} ${net[0].c.net > 0 ? 'bought' : 'sold'} ${crore(Math.abs(net[0].c.net))} of ${of(net[0].sym, ctx)}` : 'Every client bought and sold about the same',
    blocks: [
      { type: 'viz', viz: 'network', height: 340, data: { hubLabel: 'stock', leafLabel: 'client', sizeLabel: 'size = value of the deals', legend: [['bought more', 'green'], ['sold more', 'red'], ['about the same', 'blue']], nodes: [...stocks.map((s) => ({ id: s.key, label: of(s.key, ctx), short: s.key, kind: 'hub', value: r2(s.traded), note: flow(s) })), ...leaves.map((k) => { const c = clients.find((x) => x.key === k)!; return { id: `c:${k}`, label: k, short: shortClient(k, 12), kind: 'leaf', value: r2(c.traded), color: color(c), note: flow(c), tag: net.slice(0, 4).some((n) => n.c.key === k) }; })], links: links.map((l) => ({ a: l.sym, b: `c:${l.c.key}`, value: Math.max(0.1, r2(l.c.traded)), color: color(l.c), note: flow(l.c) })) }, caption: `${stocks.length > 1 ? `Squares are the ${stocks.length} stocks with the largest deals` : 'The square is the stock'}, circles are clients. A line joins a client to a stock it dealt in. Tap one to follow it.` },
      ...(net.length > 1 ? [{ type: 'viz' as const, viz: 'netbars', height: 56 + bars.length * 24, data: { unit: '₹ Cr', horizontal: true, signed: true, yLabel: 'Client', xLabel: 'Bought minus sold (₹ crore)', items: bars.map((b) => ({ label: b.label, value: r2(b.net), note: listed(byStock(b.deals).map((x) => x.key)) })) }, caption: `The clients in the picture above who did not buy and sell the same. Right is bought, left is sold.${addedUp(bars)}` }] : []),
      ...(net.length ? [{ type: 'rows' as const, title: 'One-sided links', rows: net.slice(0, 10).map((n) => ({ ...bookRow(n.c, `${n.c.key} · ${n.sym}`), action: `/deals ${n.sym}` })) }] : []),
    ],
    note: ROUND_TRIP,
    quiet: net.length < 2,
  };
});

// ─── Which way: /dealside, /dealsankey ──────────────────────────────────────

const sideCard = withDeals('Which way the named clients went', ({ ctx }, a) => {
  const stocks = byStock(a.deals);
  const way = stocks.filter((s) => !roundTrip(s)).sort((x, y) => Math.abs(y.net) - Math.abs(x.net));
  const u = (sym: string) => ctx.universe?.bySymbol.get(sym);
  const ups = way.filter((s) => s.net > 0);
  const moved = way.filter((s) => u(s.key));
  const against = moved.filter((s) => Math.sign(u(s.key)!.chg) === -Math.sign(s.net));
  const points = moved.map((s) => ({ label: s.key, x: r2(s.net), y: u(s.key)!.chg, size: r2(s.traded), color: s.net > 0 ? 'green' : 'red', note: flow(s) }));
  return {
    kicker: 'Which way the named clients went',
    headline: way.length ? `Named clients ended up buying ${plural(ups.length, 'stock')} and selling ${way.length - ups.length}${a.label}` : `Named clients bought and sold about the same${a.label}`,
    sub: `${way[0] ? `Largest: ${of(way[0].key, ctx)}, ${crore(Math.abs(way[0].net))} more ${way[0].net > 0 ? 'bought' : 'sold'}. ` : ''}In ${plural(stocks.length - way.length, 'other stock')} the two sides were about equal`,
    blocks: [
      ...(way.length > 1 ? [{ type: 'viz' as const, viz: 'divbars', height: 64 + Math.min(14, way.length) * 24, data: { unit: '₹ Cr', digits: 1, xLabel: 'Bought minus sold by named clients (₹ crore)', yLabel: 'Stock', items: way.slice(0, 14).map((s) => ({ label: s.key, value: r2(s.net), tone: s.net > 0 ? 'up' : 'down', note: flow(s) })) }, caption: 'Green: named clients bought more than they sold. Red: they sold more.' }] : []),
      ...(points.length > 2 ? [{ type: 'viz' as const, viz: 'quadrant', height: 260, data: { xLabel: 'Bought minus sold (₹ crore)', yLabel: 'Share price that day (%)', xUnit: '', yUnit: '%', xMid: 0, yMid: 0, quads: ['Sold, price rose', 'Bought, price rose', 'Sold, price fell', 'Bought, price fell'], points }, caption: 'Each dot is a stock: right means named clients bought more, up means the share rose that day.' }] : []),
      { type: 'table', title: 'Bought minus sold, ₹ crore, against the day\'s price', headers: ['Stock', 'Net', 'Day'], rows: (way.length ? way : stocks).slice(0, 15).map((s) => ({ cells: [s.key, Math.abs(s.net) < 0.005 ? 'under 0.01' : `${s.net < 0 ? '−' : '+'}${num(r2(Math.abs(s.net)))}`, u(s.key) ? pct(u(s.key)!.chg, 2) : 'not known'], tones: ['', s.net > 0 ? 'up' : 'down', toneOf(u(s.key)?.chg || 0)], action: `/deals ${s.key}` })) },
      ...(against.length ? [{ type: 'note' as const, text: `The price went the other way in ${listed(against.map((s) => s.key), 5)}.` }] : []),
    ],
    note: `${ROUND_TRIP} One day's deals do not show where a price goes next.`,
    quiet: way.length < 2 || points.length < 3,
  };
});

/** Sellers, the stock, buyers. Only what did not cancel out within a client's own day is drawn. */
function sankey(deals: Deal[], what: string): CardBlock[] {
  const links = byStock(deals).flatMap((s) => shortNamed(byClient(s.deals).filter((c) => !roundTrip(c) && Math.abs(c.net) >= 0.1), 15).map((c) => ({ sym: s.key, client: c.label, net: c.net })));
  // Thin streams have no room for their names.
  const most = Math.max(0, ...links.map((l) => Math.abs(l.net)));
  const main = [...links].sort((x, y) => Math.abs(y.net) - Math.abs(x.net)).filter((l) => Math.abs(l.net) >= 0.03 * most).slice(0, 12);
  if (main.length < 2) return [];
  const syms = [...new Set(main.map((l) => l.sym))];
  const side = (net: number) => (net < 0 ? 's' : 'b');
  const ends = [...new Map(main.map((l) => [`${side(l.net)}:${l.client}`, l])).entries()];
  return [{
    type: 'viz',
    viz: 'sankey',
    height: Math.max(220, 30 + Math.max(ends.length, syms.length) * 28),
    data: {
      unit: '₹ Cr',
      nodes: [...ends.map(([id, l]) => ({ id, label: l.client, col: l.net < 0 ? 0 : 2, color: l.net < 0 ? 'red' : 'green' })), ...syms.map((s) => ({ id: s, label: s, col: 1, color: 'blue' }))],
      links: main.map((l) => (l.net < 0 ? { from: `s:${l.client}`, to: l.sym, value: r2(-l.net) } : { from: l.sym, to: `b:${l.client}`, value: r2(l.net) })),
    },
    caption: `${what}, ₹ crore.${links.length > main.length ? ` The ${main.length} largest of ${links.length} are drawn.` : ''} Clients too small to be named are missing, so the two sides need not match.${addedUp(main.map((l) => ({ label: l.client })))}`,
  }];
}

const sankeyCard = withDeals('From sellers to buyers', ({ ctx }, a) => {
  const changed = byStock(a.deals).flatMap((s) => byClient(s.deals).filter((c) => !roundTrip(c)).map((c) => ({ ...c, sym: s.key }))).sort((x, y) => Math.abs(y.net) - Math.abs(x.net));
  const [buyers, sellers] = [changed.filter((c) => c.net > 0), changed.filter((c) => c.net < 0)];
  const total = (l: Book[]) => l.reduce((t, c) => t + Math.abs(c.net), 0);
  const chart = sankey(a.deals, 'Sellers on the left, stocks in the middle, buyers on the right');
  const row = (c: (typeof changed)[number]) => ({ ...bookRow(c, `${c.key} · ${c.sym}`), action: `/deals ${c.sym}` });
  return {
    kicker: 'From sellers to buyers',
    headline: changed.length ? `Named sellers let go of ${crore(total(sellers))}${a.label}; named buyers took ${crore(total(buyers))}` : `Every named client bought and sold about the same${a.label}`,
    sub: [sellers[0] && `Largest seller: ${sellers[0].key}, ${crore(-sellers[0].net)} of ${of(sellers[0].sym, ctx)}`, buyers[0] && `largest buyer: ${buyers[0].key}, ${crore(buyers[0].net)} of ${of(buyers[0].sym, ctx)}`].filter(Boolean).join('; ').replace(/^l/, 'L') || `${plural(byClient(a.deals).length, 'client')} dealt`,
    blocks: [
      ...chart,
      ...(buyers.length ? [{ type: 'rows' as const, title: 'Buyers', rows: buyers.slice(0, 8).map(row) }] : []),
      ...(sellers.length ? [{ type: 'rows' as const, title: 'Sellers', rows: sellers.slice(0, 8).map(row) }] : []),
      ...(changed.length ? [] : [{ type: 'rows' as const, title: 'Each client', rows: byClient(a.deals).slice(0, 10).map((c) => ({ ...bookRow(c, c.key), action: `/dealers ${c.key}` })) }]),
    ],
    note: `${ROUND_TRIP} ${changed.length ? 'They are left out here. ' : ''}The website holds one day of deals, not a year.`,
    quiet: !chart.length,
  };
});

export const DEAL_CARDS: Cards = {
  deals: dealsCard,
  bulktape: bulkCard,
  blocktape: blockCard,
  dealvalue: valueCard,
  dealsize: sizeCard,
  dealers: dealersCard,
  dealrepeat: repeatCard,
  dealheat: heatCard,
  dealnet: netCard,
  dealside: sideCard,
  dealsankey: sankeyCard,
};
