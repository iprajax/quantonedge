/** One stock among its peers, and two to four stocks side by side. Everything compared is on the dates all of them share. */
import { MIN_CLOSES } from '../../core/stockHistory';
import { stocksIn, type StocksInText } from '../../core/stockLookup';
import type { CardBlock, CardPayload } from '../../types';
import { inr, level, num, pct, r2, toneOf } from '../format';
import {
  correlationOf, crore, cutPeriod, indexFor, listed, loadHistory, moved, niceDate, note, olderPrice, plural, readPeriod, sectorNamed, sectorOf,
  MAP_TILES, shortHistory, signed, subjectOf, volatilityOf, type PeriodKey, type Snap, type Subject,
} from '../kit';
import { maxDrawdown, mean, median, stdev } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { asShown, historyOf } from './companyBase';
import { BANDS, examplePeer, noSector, onBand, peersOf, shown } from './companyFacts';
import { hasMoney, moneyNote, moneyOf, moneyRanking, moneyTable, moneyTerms, moneyWords, MONEY_SOURCES, ordinal } from './companyMoney';
import { cr } from './companyResults';

// ─── Peers ──────────────────────────────────────────────────────────────────

/** Every stock of a sector, or of the sector of the stock typed: the day, a year, and the money traded. */
export async function peersCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  if (!arg.trim()) return { error: 'Name a stock or a sector, for example /peers SBIN or /peers IT.', fix: 'For every sector at once, type /sectorboard.' };
  const named = sectorNamed(arg, ctx);
  const index = indexFor(arg, ctx);
  const sym = named || index ? null : stocksIn(arg, ctx).symbols[0];
  if (!named && !sym) {
    return index
      ? { error: `The list of stocks in ${index} is not on the website.`, fix: 'Sector lists are held for IT, bank, auto, metal, pharma, FMCG, realty, media, oil and gas and more, for example /peers bank.' }
      : { error: `No stock or sector here is called "${arg}".`, fix: 'Type an NSE code or a sector, for example /peers SBIN or /peers IT.' };
  }
  const sector = named || sectorOf(sym!, ctx);
  if (!sector) return noSector(sym!, ctx);
  await Promise.all([...sector.members, ...(sym ? [sym] : [])].map((m) => loadHistory(m, ctx)));
  const all = peersOf(sym || sector.members[0], sector, ctx);
  const day = ctx.panel.dates[ctx.panel.dates.length - 1];
  const ranked = all.filter((s) => s.r1d != null).sort((a, b) => b.r1d! - a.r1d!);
  const own = sym ? all.find((s) => s.sym === sym)! : null;
  const rose = ranked.filter((s) => s.r1d! > 0).length;
  const fell = ranked.filter((s) => s.r1d! < 0).length;
  const index1 = sector.index ? ctx.panel.indices[sector.index] : null;
  const [top, low] = [ranked[0], ranked[ranked.length - 1]];
  const spread = `${rose} of ${ranked.length} ${sector.list} stocks rose and ${fell} fell on ${niceDate(day)}`;
  const headline = own?.r1d != null ? `${own.sym} ${moved(own.r1d, 2)} on ${niceDate(day)}, ${ordinal(ranked.indexOf(own) + 1)} best of ${ranked.length} in ${sector.list}` : spread;
  const sub = [own?.r1d != null ? `${rose} rose, ${fell} fell` : '', index1 ? `${sector.index} ${moved(index1.chg, 2)}` : '', `best ${top.sym} ${pct(top.r1d, 2)}, worst ${low.sym} ${pct(low.r1d, 2)}`].filter(Boolean).join('. ').replace(/\. best/, '; best');
  const rows = shown(all, sym || '', 30);
  const byYear = shown(all.filter((s) => s.r1y != null).sort((a, b) => b.r1y! - a.r1y!), sym || '', 16);
  const money = await Promise.all(all.map((s) => moneyOf(s.sym, ctx)));
  const worth = moneyRanking(money, sym || '', 30, shown);
  const sized = shown(all.filter((s) => s.r1d != null && s.turnoverCr), sym || '', MAP_TILES);
  return {
    card: {
      kicker: `Peers · ${sector.list} · ${niceDate(day)}`,
      accent: 'blue',
      headline,
      sub,
      tone: toneOf(own ? own.r1d : index1?.chg) || 'blue',
      blocks: [
        { type: 'viz', viz: 'treemap', height: 230, data: { items: sized.map((s) => ({ label: s.sym, value: s.turnoverCr, change: r2(s.r1d!), price: r2(s.last), mine: s.sym === sym })) }, caption: `${all.length > sized.length ? `The ${sized.length} most traded. ` : ''}Colour is the day’s change. A larger tile had more money traded.` },
        {
          type: 'table',
          title: `${plural(all.length, 'stock')}, most traded first${all.length > rows.length ? ` (${rows.length} shown)` : ''}`,
          headers: ['Stock', 'Close', 'Day', '1 month', '1 year', 'Traded'],
          rows: rows.map((s) => ({ cells: [s.sym, `${inr(s.last)}${s.stale ? ` ${olderPrice(s, ctx).mark}` : ''}`, pct(s.r1d, 2), pct(s.r1m), pct(s.r1y), s.turnoverCr == null ? '—' : crore(s.turnoverCr)], tones: ['', '', toneOf(s.r1d), toneOf(s.r1m), toneOf(s.r1y), ''], highlight: s.sym === sym, action: `/quote ${s.sym}` })),
        },
        ...(worth ? [worth.block] : []),
        ...(byYear.length > 1 ? [{ type: 'viz' as const, viz: 'percentbars', height: 34 + byYear.length * 22, data: { label: 'Return over one year', items: byYear.map((s) => ({ label: s.sym === sym ? `★ ${s.sym}` : s.sym, value: asShown(s.r1y!) })) }, caption: 'The same stocks by what they did in a year.' }] : []),
        note(`${sector.list.startsWith('Nifty ') ? `The stocks are NSE’s list for the ${sector.list} index` : `The stocks are those NSE puts in the ${sector.list} industry, among the leading companies`}. A dash in the year column means less than a year of prices.${worth ? ` The ${worth.counted} with a known number of shares are together worth ${cr(worth.worth)}. ${moneyTerms(money)} Dividends are those of 12 months as a share of the price.` : ''}`),
      ],
    },
    summary: `${headline}. ${sub}.${own && moneyWords(money[all.indexOf(own)]) ? ` ${own.sym}: ${moneyWords(money[all.indexOf(own)])}.` : ''}`,
    sources: ['NSE closing prices', 'NSE industry and index lists', ...(worth ? MONEY_SOURCES : [])],
    ...(sym ? { symbols: [sym] } : {}),
    pills: sym ? [`/peersmap ${sym}`, `/corpdna ${sym}`, ...[examplePeer(sym, ctx)].flatMap((peer) => (peer ? [`/deepcompare ${sym} ${peer}`] : [])), `/why ${sym}`] : [`/peersmap ${all.find((s) => s.sym !== 'INFY')!.sym}`, '/sectorboard', '/niftyrot', ...(sector.index ? [`/chart ${sector.index}`] : [])],
    _dataDate: day,
  };
}

/** One dot for each stock of the sector: the year's return against how widely it swings. */
export async function peersmapCard(sym: string, ctx: RunContext): Promise<CardPayload> {
  const held = historyOf(sym, 'The place among its peers', ctx);
  if ('card' in held) return held.card;
  const sector = sectorOf(sym, ctx);
  if (!sector) return noSector(sym, ctx);
  await Promise.all(sector.members.map((m) => loadHistory(m, ctx)));
  const { snap } = held;
  const all = peersOf(sym, sector, ctx);
  const full = all.filter((s): s is Snap & { r1y: number; volAnn: number } => s.r1y != null && s.volAnn != null);
  const own = full.find((s) => s.sym === sym);
  const young = all.filter((s) => s.r1y == null).map((s) => s.sym);
  if (!own) {
    return {
      card: { kicker: `Among its peers · ${sym}`, accent: 'saffron', headline: `${sym} has less than a year of prices, so it has no place on this map`, sub: `Its ${shortHistory(snap)}. It is ${pct(snap.sinceReturn)} since then`, tone: 'warn', blocks: [{ type: 'verdict', title: 'What does work', badge: 'Under a year', tone: 'warn', summary: `The map needs a one-year return. /peers ${sym} shows the day and the past month for ${sector.list}, with ${sym} among them.` }] },
      summary: `${sym} has less than a year of prices (${shortHistory(snap)}), so its one-year return against its peers cannot be shown.`,
      sources: ['NSE closing prices'],
      symbols: [sym],
      pills: [`/peers ${sym}`, `/snapshot ${sym}`],
      _dataDate: snap.date,
    };
  }
  const byReturn = [...full].sort((a, b) => b.r1y - a.r1y);
  const bySwing = [...full].sort((a, b) => a.volAnn - b.volAnn);
  const [midX, midY] = [median(full.map((s) => s.volAnn)), median(full.map((s) => s.r1y))];
  const headline = `${sym}: ${pct(own.r1y)} in a year, ${ordinal(byReturn.indexOf(own) + 1)} best of ${full.length} in ${sector.list}`;
  const sub = `Its yearly volatility is ${level(own.volAnn)}, ${ordinal(bySwing.indexOf(own) + 1)} steadiest. The middle stock returned ${pct(midY)} with ${level(midX)}`;
  const rows = shown(byReturn, sym, 30);
  return {
    card: {
      kicker: `Among its peers · ${sym} · ${niceDate(snap.date)}`,
      accent: 'blue',
      headline,
      sub,
      tone: toneOf(own.r1y) || 'blue',
      blocks: [
        {
          type: 'viz',
          viz: 'quadrant',
          height: 300,
          data: {
            xLabel: 'Yearly volatility (%)', yLabel: 'One-year return (%)', xUnit: '%', yUnit: '%', xMid: r2(midX), yMid: r2(midY),
            quads: ['Calm, better', 'Bumpy, better', 'Calm, worse', 'Bumpy, worse'],
            // The chart names the first points only, so the stock asked about comes first.
            points: [own, ...shown(all, sym, 30).filter((s) => s.sym !== sym && full.includes(s as typeof own))].map((s) => ({ label: s.sym, x: r2(s.volAnn!), y: r2(s.r1y!), size: s.sym === sym ? 9 : 5, color: s.sym === sym ? 'saffron' : 'blue' })),
          },
          caption: 'Higher is a better year. Further right is a bumpier one. The lines are the middle of the group.',
        },
        { type: 'table', title: `${sector.list}, best year first${full.length > rows.length ? ` (${rows.length} of ${full.length} shown)` : ''}`, headers: ['Stock', '1 year', 'Volatility'], rows: rows.map((s) => ({ cells: [s.sym, pct(s.r1y), level(s.volAnn)], tones: ['', toneOf(s.r1y), ''], highlight: s.sym === sym, action: `/peersmap ${s.sym}` })) },
        ...(young.length ? [note(`Left out, with less than a year of prices: ${listed(young)}.`)] : []),
      ],
    },
    summary: `${headline}. ${sub}.`,
    sources: ['NSE closing prices', 'NSE industry and index lists'],
    symbols: [sym],
    pills: [`/peers ${sym}`, `/corpdna ${sym}`, `/scorecard ${sym}`],
    _dataDate: snap.date,
  };
}

// ─── Side by side ───────────────────────────────────────────────────────────

/** The stocks and indices typed for a comparison, or the card that asks for what is missing. */
async function sidesOf(id: string, typed: StocksInText, most: number, what: string, ctx: RunContext): Promise<{ sides: Subject[]; notes: string[] } | { card: CardPayload }> {
  const codes = typed.subjects;
  if (codes.length < 2) {
    const one = codes[0];
    const other = (one && examplePeer(one, ctx)) || (one === 'Nifty 50' ? 'SBIN' : 'NIFTY');
    return { card: one ? { error: `${one} needs a second, different stock or index to be compared with.`, fix: `For example /${id} ${one} ${other}.` } : { error: 'Name two stocks or indices to compare.', fix: `For example /${id} RELIANCE HDFCBANK.` } };
  }
  const used = codes.slice(0, most);
  await Promise.all(used.map((c) => (ctx.panel.indices[c] ? null : loadHistory(c, ctx))));
  const held = used.map((c) => ({ code: c, subject: subjectOf(c, ctx) }));
  const sides = held.flatMap((h) => (h.subject && h.subject.snap.sessions >= MIN_CLOSES ? [h.subject] : []));
  const without = held.filter((h) => !sides.includes(h.subject!)).map((h) => h.code);
  if (sides.length < 2) {
    const plain = historyOf(without[0], what, ctx);
    return { card: 'card' in plain ? plain.card : { error: `${listed(without)} cannot be compared.` } };
  }
  return {
    sides,
    notes: [
      ...(codes.length > most ? [`Left out: ${listed(codes.slice(most))}. This card takes ${most === 2 ? 'two' : 'up to four'}${most === 2 ? `; /compare takes up to four` : ''}.`] : []),
      ...(without.length ? [`Left out: ${listed(without)}, because no price history is held for ${without.length === 1 ? 'it' : 'them'}.`] : []),
    ],
  };
}

/** The dates every side has a close for, with those closes in the same order. */
function sharedCloses(sides: Subject[]): { dates: string[]; closes: number[][] } {
  const maps = sides.map((s) => new Map(s.series.dates.map((d, i) => [d, s.series.close[i]])));
  const dates = sides[0].series.dates.filter((d) => maps.every((m) => m.has(d)));
  return { dates, closes: maps.map((m) => dates.map((d) => m.get(d)!)) };
}

const COLORS = ['blue', 'saffron', 'green', 'pink'];
/** The closes rebased to 100, thinned to what a phone can show, always with the last day. */
function rebasedChart(sides: Subject[], dates: string[], closes: number[][]): CardBlock {
  const step = Math.max(1, Math.floor(dates.length / 150));
  const keep = dates.map((_, i) => i).filter((i) => i % step === 0 || i === dates.length - 1);
  return {
    type: 'viz',
    viz: 'multiline',
    height: 225,
    data: { t: keep.map((i) => dates[i]), base: 100, yLabel: 'Value of ₹100', series: sides.map((s, k) => ({ name: s.code, color: COLORS[k], v: keep.map((i) => r2((closes[k][i] / closes[k][0]) * 100)) })) },
    caption: `₹100 in each on ${niceDate(dates[0])}, to ${niceDate(dates[dates.length - 1])}. Dividends are not counted.`,
  };
}

const PERIOD_WORDS: Record<PeriodKey, string> = { '1W': 'one week', '1M': 'one month', '3M': 'three months', '6M': 'six months', YTD: 'the year so far', '1Y': 'one year', '2Y': 'two years', '3Y': 'three years', '5Y': 'five years', MAX: '' };

/** The period typed for a comparison, and the words of it that are not a period held here. */
function periodOf(typed: StocksInText, fallback: PeriodKey) {
  const rest = typed.text.split(/\s+/).filter((w) => !typed.symbols.includes(w)).join(' ');
  // No history here is longer than five years, so "10y" asks for all of it.
  const long = /\b(\d+)\s*(?:years?|yrs?|y)\b/i.exec(rest);
  const all = long && Number(long[1]) > 5 ? `${long[1]} years` : '';
  const period = readPeriod(all ? rest.replace(long![0], 'max') : rest, fallback);
  return { ...period, asked: all || PERIOD_WORDS[period.key], unknown: period.unknown.split(' ').filter((w) => /^\d/.test(w)) };
}

/** Two to four stocks or indices over one period. */
export async function compareCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const typed = stocksIn(arg, ctx);
  const got = await sidesOf('compare', typed, 4, 'A comparison', ctx);
  if ('card' in got) return got.card;
  const { sides, notes } = got;
  const shared = sharedCloses(sides);
  if (shared.dates.length < 2) return { error: `${listed(sides.map((s) => s.code))} have no trading days in common.` };
  const period = periodOf(typed, '1Y');
  const cut = cutPeriod(period.key, shared.dates, shared.closes[0]);
  const dates = shared.dates.slice(cut.start);
  const closes = shared.closes.map((c) => c.slice(cut.start));
  const last = dates[dates.length - 1];
  const rows = sides
    .map((s, k) => ({ s, from: closes[k][0], to: closes[k][closes[k].length - 1], change: (closes[k][closes[k].length - 1] / closes[k][0] - 1) * 100, vol: dates.length > 60 ? volatilityOf(dates, closes[k]) : null, fall: maxDrawdown(closes[k]) }))
    .sort((a, b) => b.change - a.change);
  const [best, ...rest] = rows;
  const money = await Promise.all(sides.map((s) => moneyOf(s.code, ctx)));
  const some = money.some(hasMoney);
  const over = cut.label === period.key ? `over ${period.asked} to ${niceDate(last)}` : `from ${niceDate(dates[0])} to ${niceDate(last)}`;
  const headline = `${best.s.code} did ${sides.length === 2 ? 'better' : 'best'}: ${pct(best.change)} ${over}`;
  const sub = `Against ${listed(rest.map((r) => `${pct(r.change)} for ${r.s.code}`))}`;
  return {
    card: {
      kicker: sides.map((s) => s.code).join(' vs '),
      accent: 'blue',
      headline,
      sub,
      tone: toneOf(best.change) || 'blue',
      blocks: [
        rebasedChart(sides, dates, closes),
        { type: 'table', title: `${niceDate(dates[0])} to ${niceDate(last)}, ${plural(dates.length, 'shared session')}`, headers: ['', 'Return', 'Volatility', 'Deepest fall', 'From', 'To'], rows: rows.map((r) => ({ cells: [r.s.code, pct(r.change), level(r.vol), pct(r.fall), r.s.price(r.from), r.s.price(r.to)], tones: ['', toneOf(r.change), '', '', '', ''], action: r.s.isIndex ? `/chart ${r.s.code}` : `/quote ${r.s.code}` })) },
        ...moneyTable(money, ctx),
        note([
          (cut.note || (period.key === 'MAX' && period.asked)) && `You asked for ${period.asked}. ${shared.dates[0] > ctx.panel.dates[0] ? `The prices of all ${sides.length} go back together only to ${niceDate(shared.dates[0])}` : `Prices here start on ${niceDate(shared.dates[0])}`}, so that is what is used.`,
          period.unknown.length ? `"${period.unknown.join(' ')}" is not a period here: use 1w, 1m, 3m, 6m, ytd, 1y, 2y, 3y or max.` : '',
          ...notes,
          'Volatility is how widely the price swings in a year. The deepest fall is from a high to a later low in this period.',
          moneyNote(money),
        ].filter(Boolean).join(' ')),
      ],
    },
    summary: `${headline}. ${sub}.`,
    sources: ['NSE closing prices', ...(sides.some((s) => s.isIndex) ? ['NSE index closes'] : []), ...(some ? MONEY_SOURCES : [])],
    symbols: sides.filter((s) => !s.isIndex).map((s) => s.code),
    pills: [...(sides.length === 2 ? [`/deepcompare ${sides[0].code} ${sides[1].code}`, `/pairs ${sides[0].code} ${sides[1].code}`] : []), ...['6m', '3y'].filter((p) => p.toUpperCase() !== period.key).map((p) => `/compare ${sides.map((s) => s.code).join(' ')} ${p}`)],
    _dataDate: last,
  };
}

/** Two stocks on growth, steadiness, falls, trend and delivery, with their size and results beside. */
export async function deepcompareCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const typed = stocksIn(arg, ctx);
  const got = await sidesOf('deepcompare', typed, 2, 'A comparison', ctx);
  if ('card' in got) return got.card;
  const { sides: [A, B], notes } = got;
  const [a, b] = [A.snap, B.snap];
  const shared = sharedCloses([A, B]);
  if (shared.dates.length < 2) return { error: `${A.code} and ${B.code} have no trading days in common.` };
  for (const s of [A, B]) if (!s.isIndex) ctx.onTrackWatch?.(s.code);
  const period = periodOf(typed, 'MAX');
  const cut = cutPeriod(period.key, shared.dates, shared.closes[0]);
  const dates = shared.dates.slice(cut.start);
  const closes = shared.closes.map((c) => c.slice(cut.start));
  const money = await Promise.all([A, B].map((s) => moneyOf(s.code, ctx)));
  const ratio = (v: number | null) => (v == null ? '—' : num(v));

  const measures: { label: string; of: (s: Snap) => number | null; show: (v: number | null) => string; lower?: boolean }[] = [
    { label: '3-year return, a year', of: (s) => s.cagr3y, show: pct },
    { label: '1-year return', of: (s) => s.r1y, show: pct },
    { label: '6-month return', of: (s) => s.r6m, show: pct },
    { label: 'From its year’s high', of: (s) => s.distHi52, show: pct },
    { label: 'Yearly volatility', of: (s) => s.volAnn, show: level, lower: true },
    { label: 'Deepest fall in a year', of: (s) => s.maxDd, show: pct },
    { label: 'Return for the risk (Sharpe)', of: (s) => s.sharpe, show: ratio },
    { label: 'Taken to delivery', of: (s) => s.deliveryPct, show: level },
  ];
  const rows = measures.map((m) => {
    const [x, y] = [m.of(a), m.of(b)];
    const gap = x == null || y == null || m.show(x) === m.show(y) ? 0 : (x - y) * (m.lower ? -1 : 1);
    return { ...m, x, y, better: x == null || y == null ? '' : gap > 0 ? A.code : gap < 0 ? B.code : 'Even' };
  });
  const judged = rows.filter((r) => r.better);
  const wins = (code: string) => judged.filter((r) => r.better === code).length;
  const [lead, behind] = wins(A.code) >= wins(B.code) ? [A, B] : [B, A];
  const headline = judged.length < 3 ? `${A.code} and ${B.code} share too little history to compare fully` : wins(A.code) === wins(B.code) ? `${A.code} and ${B.code} each do better on ${wins(A.code)} of ${judged.length} measures` : `${lead.code} does better than ${behind.code} on ${wins(lead.code)} of ${judged.length} measures`;
  const change = (k: number) => (closes[k][closes[k].length - 1] / closes[k][0] - 1) * 100;
  const sub = `Since ${niceDate(dates[0])}: ${A.code} ${pct(change(0))}, ${B.code} ${pct(change(1))}`;
  const priced = (s: Subject) => `${s.price(s.snap.last)}${s.snap.stale ? ` ${olderPrice(s.snap, ctx).mark}` : ''}`;
  const spokes = [{ label: '3-year growth', short: '3-year growth', from: -10, to: 30, of: (s: Snap) => s.cagr3y, show: (v: number) => pct(v) }, ...BANDS];
  const axes = spokes.flatMap((m) => {
    const [x, y] = [m.of(a), m.of(b)];
    return x == null || y == null ? [] : [{ label: m.short, a: onBand(x, m.from, m.to), b: onBand(y, m.from, m.to), textA: m.show(x), textB: m.show(y) }];
  });
  const young = [A, B].filter((s) => s.snap.r1y == null).map((s) => `${s.code}: ${shortHistory(s.snap)}, so longer figures do not exist for it.`);
  const corr = correlationOf(A.series, B.series);
  return {
    card: {
      kicker: `${A.code} vs ${B.code}`,
      accent: 'blue',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        {
          type: 'table',
          title: `Side by side, to ${niceDate(dates[dates.length - 1])}. ✓ marks the better one`,
          headers: ['Measure', A.code, B.code],
          rows: [{ cells: ['Last close', priced(A), priced(B)] }, ...rows.map((r) => ({ cells: [r.label, `${r.show(r.x)}${r.better === A.code ? '\u00a0✓' : ''}`, `${r.show(r.y)}${r.better === B.code ? '\u00a0✓' : ''}`] }))],
        },
        ...moneyTable(money, ctx),
        ...(axes.length >= 3 ? [{ type: 'viz' as const, viz: 'duel', height: 265, data: { a: A.code, b: B.code, colorA: 'blue', colorB: 'saffron', axes }, caption: 'Further out is better. Each spoke runs from 0 to 100 on a band that is the same for every stock.' }] : []),
        rebasedChart([A, B], dates, closes),
        {
          type: 'verdict',
          title: 'Do they move together?',
          badge: corr == null ? 'Too little history' : `r = ${corr.toFixed(2)}`,
          tone: 'blue',
          summary: corr == null ? 'This needs at least 60 sessions that both traded.' : `Over the past year their daily moves ${corr >= 0.7 ? 'were mostly the same, so holding both spreads little risk' : corr >= 0.4 ? 'were partly the same' : corr >= 0.15 ? 'had little in common' : 'had almost nothing in common'}. 1 means always together, 0 means no link.`,
        },
        note([...(cut.note ? [cut.note] : period.key === 'MAX' && period.asked ? [`You asked for ${period.asked}. Prices here start on ${niceDate(dates[0])}.`] : []), period.unknown.length ? `"${period.unknown.join(' ')}" is not a period here: use 1m, 3m, 6m, ytd, 1y, 2y, 3y or max.` : '', ...young, ...notes, 'Sharpe is the one-year return above 6.5% cash for each point of volatility.', moneyNote(money)].filter(Boolean).join(' ')),
      ],
    },
    summary: `${headline}. ${A.code} ${A.price(a.last)}: 1 year ${pct(a.r1y)}, volatility ${level(a.volAnn)}, deepest fall ${pct(a.maxDd)}. ${B.code} ${B.price(b.last)}: ${pct(b.r1y)}, ${level(b.volAnn)}, ${pct(b.maxDd)}. ${sub}.${money.filter(hasMoney).map((m) => ` ${m.sym}: ${moneyWords(m)}.`).join('')}`,
    sources: ['NSE closing prices', ...(A.isIndex && B.isIndex ? [] : ['NSE delivery']), ...(money.some(hasMoney) ? MONEY_SOURCES : [])],
    symbols: [A, B].filter((s) => !s.isIndex).map((s) => s.code),
    pills: [`/pairs ${A.code} ${B.code}`, `/compare ${A.code} ${B.code} 1y`, ...[A, B].map((s) => (s.isIndex ? `/ta ${s.code}` : `/scorecard ${s.code}`))],
    _dataDate: dates[dates.length - 1],
  };
}

// ─── The price ratio of two stocks ──────────────────────────────────────────

/** Four significant digits, so a ratio of 0.0000744 does not print as 0.000. */
const sig = (v: number) => (v === 0 ? '0' : Math.abs(v) >= 1000 ? num(v) : Math.abs(v) >= 1 ? v.toFixed(3) : v.toFixed(Math.min(12, 2 - Math.floor(Math.log10(Math.abs(v))))));
const WINDOW = 60;
const FEWEST = 20;
/** Distance from the usual ratio, in standard deviations, past which the gap counts as unusual. */
const WIDE = 2;

export async function pairsCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const got = await sidesOf('pairs', stocksIn(arg, ctx), 2, 'The price ratio', ctx);
  if ('card' in got) return got.card;
  const { sides: [A, B], notes } = got;
  const { dates, closes } = sharedCloses([A, B]);
  if (dates.length < FEWEST) return { error: `${A.code} and ${B.code} have ${plural(dates.length, 'trading day')} in common, and this needs at least ${FEWEST}.`, fix: `Try /compare ${A.code} ${B.code}.` };
  const ratios = dates.map((_, i) => closes[0][i] / closes[1][i]);
  const recent = ratios.slice(-WINDOW);
  const now = ratios[ratios.length - 1];
  const usual = mean(recent);
  const spread = stdev(recent);
  const z = spread > 0 ? (now - usual) / spread : 0;
  const last = dates[dates.length - 1];
  const corr = correlationOf(A.series, B.series);
  const span = `${recent.length}-session average`;
  const gap = (now / usual - 1) * 100;
  const wide = Math.abs(z) >= WIDE;
  const headline = `${A.code} ÷ ${B.code} is ${sig(now)}, ${Math.abs(gap).toFixed(1)}% ${gap >= 0 ? 'above' : 'below'} its ${span}`;
  const sub = `${wide ? 'An unusual gap' : Math.abs(z) < 1 ? 'Within its normal range' : 'Towards the edge of its normal range'}: Z ${signed(z)}, where ${wide ? `${WIDE} or more` : `under ${WIDE}`} is ${wide ? 'rare' : 'common'}. Closes of ${niceDate(last)}`;
  const from = Math.max(0, dates.length - 250);
  const rolling = (k: (xs: number[]) => number) => ratios.map((_, i) => (i + 1 < recent.length ? null : k(ratios.slice(i + 1 - recent.length, i + 1)))).slice(from);
  const [avgs, sds] = [rolling(mean), rolling(stdev)];
  // Drawn with its usual level as 100: a ratio can be far below 1, where an axis has no room for the digits.
  const asIndex = (v: number | null) => (v == null ? null : r2((v / usual) * 100));
  const drawBand = dates.length - from > recent.length + 5;
  const cols = (fn: (i: number) => number | null) => avgs.map((_, i) => asIndex(fn(i)));
  return {
    card: {
      kicker: `Price ratio · ${A.code} ÷ ${B.code} · ${niceDate(last)}`,
      accent: wide ? 'saffron' : 'blue',
      headline,
      sub,
      tone: wide ? 'warn' : 'blue',
      blocks: [
        {
          type: 'viz',
          viz: 'overlay',
          height: 240,
          data: {
            t: dates.slice(from), price: ratios.slice(from).map((v) => asIndex(v)), name: `${A.code} ÷ ${B.code}`, unit: '', yLabel: 'Usual ratio = 100',
            lines: drawBand ? [{ name: `${span}`, color: 'saffron', v: avgs.map(asIndex) }] : [],
            ...(drawBand ? { band: { name: `${WIDE} deviations either side`, upper: cols((i) => (avgs[i] == null ? null : avgs[i]! + WIDE * sds[i]!)), lower: cols((i) => (avgs[i] == null ? null : avgs[i]! - WIDE * sds[i]!)) } } : { levels: [{ label: span, short: 'average', value: 100, color: 'saffron' }] }),
          },
          caption: `Up means ${A.code} did better than ${B.code}. 100 is today’s ${span}, ${sig(usual)}.`,
        },
        {
          type: 'table',
          title: 'The figures',
          headers: ['Figure', 'Value', 'What it is'],
          rows: [
            { cells: ['Ratio now', sig(now), `${A.price(A.snap.last)} ÷ ${B.price(B.snap.last)}`] },
            { cells: ['Usual ratio', sig(usual), `Mean of the last ${recent.length} shared sessions`] },
            { cells: ['Usual spread', sig(spread), 'One standard deviation around it'] },
            { cells: ['Z-score', signed(z), 'Distance from usual, in spreads'], tones: ['', wide ? 'warn' : '', ''], highlight: true },
            { cells: ['Correlation, 1 year', corr == null ? '—' : corr.toFixed(2), corr == null ? 'Needs over 60 shared sessions' : corr >= 0.7 ? 'They mostly move together' : corr >= 0.4 ? 'They partly move together' : 'They mostly move on their own, so a gap has little reason to close'] },
          ],
        },
        note([`${recent.length < WINDOW ? `They have ${recent.length} shared sessions, from ${niceDate(dates[0])}, so the average uses those and not ${WINDOW}. ` : ''}A wide gap can close, stay or widen: two companies can part for good.`, ...notes].join(' ')),
      ],
    },
    summary: `${headline} (${sig(usual)}) on ${niceDate(last)}. Z-score ${signed(z)}${corr == null ? '' : `, one-year correlation ${corr.toFixed(2)}`}.`,
    sources: ['NSE closing prices'],
    symbols: [A, B].filter((s) => !s.isIndex).map((s) => s.code),
    pills: [`/deepcompare ${A.code} ${B.code}`, `/compare ${A.code} ${B.code} 1y`, `/pairs ${B.code} ${A.code}`],
    _dataDate: last,
  };
}
