/** The day's market report, warning signs in chosen stocks, dividend yields, and what foreign and domestic institutions traded. */
import { factsOf, stockFacts, type FactSource, type FactsFile } from '../../core/dataFiles';
import type { CardBlock, CardPayload, MoverRow } from '../../types';
import { num, pct, r2, toneOf } from '../format';
import { buildTag, coreSnaps, loadHistory, marketBreadth, niceDate, plural, readPeriod, sentence, seriesOf, snapOf, type PeriodKey, type Snap } from '../kit';
import { SESSIONS_BACK } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { companyFilings, listed, marketEvents, notByIndex, readAsk, stockName, stories, unknownNote, type Cards, type Question } from './eventsData';
import { eventRow } from './eventsDates';
import { PAYOUT_SOURCE, yieldsOf, type YieldOf } from './companyPayouts';

const SECTORS = ['Nifty Auto', 'Nifty Bank', 'Nifty Consumer Durables', 'Nifty Energy', 'Nifty FMCG', 'Nifty Financial Services', 'Nifty Healthcare Index', 'Nifty IT', 'Nifty Media', 'Nifty Metal', 'Nifty Oil & Gas', 'Nifty Pharma', 'Nifty PSU Bank', 'Nifty Private Bank', 'Nifty Realty'];
const short = (index: string) => index.replace(/^Nifty /, '').replace(/ Index$/, '');
const moveWord = (chg: number) => (Math.abs(chg) < 0.05 ? 'little changed' : `${chg > 0 ? 'up' : 'down'} ${Math.abs(chg).toFixed(2)}%`);

// ─── Foreign and domestic institutions, used by /fiidii and /report ─────────

/** FII and DII cash-market totals: NSE's latest day, and the earlier days this site has recorded. */
function flowsCard(ctx: RunContext): CardPayload {
  const days = new Map<string, { fii?: number[]; dii?: number[] }>();
  for (const r of ctx.feeds.fiidii || []) {
    if (!r.date || !r.category) continue;
    const d = days.get(r.date) || {};
    d[/FII/i.test(r.category) ? 'fii' : 'dii'] = [Number(r.buyValue), Number(r.sellValue), Number(r.netValue)];
    days.set(r.date, d);
  }
  const rows = [...days.entries()].filter(([, d]) => d.fii && d.dii) as [string, { fii: number[]; dii: number[] }][];
  const sources = ['NSE FII/DII cash-market totals'];
  const pills = ['/partoi', '/pulse', '/deals', '/news fii'];
  if (!rows.length) {
    return {
      card: { kicker: 'NSE Cash Market · FII & DII', accent: 'blue', headline: 'FII/DII totals have not loaded', sub: 'NSE sent no totals in this data build. Run /sync to try again.', blocks: [] },
      summary: 'FII/DII cash totals are not available right now.',
      sources,
      pills,
    };
  }
  const [given, { fii, dii }] = rows[0];
  const iso = new Date(`${given} 12:00 UTC`).toISOString().slice(0, 10);
  const date = niceDate(iso);
  const cr = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr`;
  const verb = (n: number) => (n >= 0 ? 'bought' : 'sold');
  const line = `FIIs ${verb(fii[2])} a net ${cr(Math.abs(fii[2]))} and DIIs ${verb(dii[2])} a net ${cr(Math.abs(dii[2]))} on ${date}`;
  return {
    card: {
      kicker: `NSE Cash Market · FII & DII · ${date}`,
      accent: fii[2] + dii[2] >= 0 ? 'green' : 'red',
      headline: line,
      sub: iso < ctx.panel.asOf ? `Latest totals NSE gave us are for ${date}; prices here are to ${niceDate(ctx.panel.asOf)}` : 'Shares bought and sold in the cash market, ₹ crore',
      tone: fii[2] + dii[2] >= 0 ? 'up' : 'down',
      blocks: [
        {
          type: 'kpis',
          items: [
            { label: 'FII / FPI net', value: cr(fii[2]), sub: `Bought ${cr(fii[0])} · sold ${cr(fii[1])}` },
            { label: 'DII net', value: cr(dii[2]), sub: `Bought ${cr(dii[0])} · sold ${cr(dii[1])}` },
            { label: 'Together', value: cr(fii[2] + dii[2]), sub: date },
          ],
        },
        {
          type: 'viz',
          viz: 'netbars',
          height: 190,
          data: {
            unit: '₹ Cr',
            signed: true,
            yLabel: 'Net bought (₹ Cr)',
            xLabel: 'Investor group',
            items: [
              { label: 'FII/FPI', value: fii[2] },
              { label: 'DII', value: dii[2] },
              { label: 'Combined', value: Math.round((fii[2] + dii[2]) * 100) / 100 },
            ],
          },
          caption: `Bought minus sold on ${date}, ₹ crore. Above zero is net buying.`,
        },
        {
          type: 'viz',
          viz: 'groupbars',
          height: 200,
          data: { unit: '₹ Cr', xLabel: 'Investor group', series: ['Sold', 'Bought'], items: [{ label: 'FII/FPI', values: [fii[1], fii[0]] }, { label: 'DII', values: [dii[1], dii[0]] }] },
          caption: `Shares bought and sold by each group on ${date}, ₹ crore.`,
        },
        ...(rows.length > 1
          ? [{
              type: 'table' as const,
              title: 'Net bought, ₹ crore, day by day',
              headers: ['Date', 'FII', 'DII'],
              rows: rows.slice(0, 20).map(([d, x]) => ({ cells: [d, cr(x.fii[2]), cr(x.dii[2])], tones: ['blue', x.fii[2] >= 0 ? 'up' : 'down', x.dii[2] >= 0 ? 'up' : 'down'] })),
            }]
          : []),
      ],
    },
    summary: `${line}.`,
    sources: [`${sources[0]} (${date})`],
    pills,
    _dataDate: iso,
  };
}

// ─── /report ────────────────────────────────────────────────────────────────

function reportCard(q: Question): CardPayload {
  const { ctx, today } = q;
  const { indices, indexMembers } = ctx.panel;
  const nifty = indices['Nifty 50'];
  const day = niceDate(nifty?.date || ctx.panel.asOf);
  const { leading, all } = marketBreadth(ctx);
  const snaps = new Map(coreSnaps(ctx).map((s) => [s.sym, s]));
  const groups = Object.entries(indexMembers || {}).filter(([name]) => !/Dividend/.test(name)).map(([name, members]) => {
    const moves = members.flatMap((m) => snaps.get(m)?.r1d ?? []);
    return { label: short(name) === '50' ? 'Nifty 50' : short(name), up: moves.filter((m) => m > 0).length, down: moves.filter((m) => m < 0).length, flat: moves.filter((m) => m === 0).length, value: indices[name]?.chg ?? null, note: `${moves.filter((m) => m > 0).length} of ${moves.length} members rose` };
  });
  const sectors = SECTORS.filter((s) => indices[s]?.date === nifty?.date).map((s) => ({ name: s, label: short(s), value: indices[s].chg })).sort((a, b) => b.value - a.value);
  const fifty = (indexMembers?.['Nifty 50'] || []).flatMap((m) => snaps.get(m) || []).filter((s) => s.r1d !== null).sort((a, b) => b.r1d! - a.r1d!);
  const mover = (s: Snap): MoverRow => ({ symbol: s.sym, sub: s.name, price: s.last, change: r2(s.r1d!), spark: seriesOf(ctx.panel, s.sym)?.close.slice(-22) });
  const watched = ctx.watchlist.flatMap((w) => snapOf(w.toUpperCase(), ctx) || []);
  const flows = flowsCard(ctx);
  const kpi = flows.card?.blocks.find((b) => b.type === 'kpis');
  const coming = marketEvents(ctx).filter((e) => e.date >= today).slice(0, 5);
  const vix = indices['India VIX'];
  const headline = nifty ? `The Nifty 50 closed at ${num(nifty.close)}, ${moveWord(nifty.chg)}, on ${day}` : `The market on ${day}`;
  return {
    card: {
      kicker: `Market report · ${day}`,
      accent: toneOf(nifty?.chg || 0) === 'down' ? 'red' : 'green',
      headline,
      sub: `${leading.rose} of ${leading.total} leading NSE stocks rose and ${leading.fell} fell${sectors.length ? `. ${sectors[0].label} did best (${pct(sectors[0].value, 2)}), ${sectors[sectors.length - 1].label} worst (${pct(sectors[sectors.length - 1].value, 2)})` : ''}`,
      blocks: [
        { type: 'kpis', items: [...['Nifty 50', 'Nifty Bank', 'Nifty Next 50'].filter((n) => indices[n]).map((n) => ({ label: n, value: num(indices[n].close), change: indices[n].chg })), ...(vix ? [{ label: 'India VIX', value: vix.close.toFixed(2), change: vix.chg, sub: 'Expected swings' }] : [])] },
        { type: 'breadth', title: `Leading NSE stocks, ${day}`, up: leading.rose, down: leading.fell, flat: leading.unchanged },
        ...(groups.length > 1 ? [{ type: 'viz' as const, viz: 'breadthbar', height: 70 + groups.length * 30, data: { yLabel: 'Index', xLabel: 'Share of members', valueLabel: 'Index that day', unit: '%', rows: groups }, caption: `Members that rose (green), did not move (grey) and fell (red) on ${day}, from large companies at the top to small ones. The index's own move is at the right.` }] : []),
        ...(fifty.length > 9 ? [{ type: 'movers' as const, title: 'Nifty 50: largest rises', tone: 'up', rows: fifty.slice(0, 5).map(mover) }, { type: 'movers' as const, title: 'Nifty 50: largest falls', tone: 'down', rows: fifty.slice(-5).reverse().map(mover) }] : []),
        ...(sectors.length ? [{ type: 'bars' as const, title: `Sector indices, ${day}`, unit: '%', rows: sectors.map((s) => ({ label: s.label, value: s.value })) }] : []),
        ...(kpi ? [{ type: 'section' as const, title: 'Foreign and domestic institutions' }, kpi] : []),
        ...(watched.length ? [{ type: 'movers' as const, title: 'Your watchlist', rows: watched.slice(0, 10).map((s) => ({ symbol: s.sym, sub: s.name, price: s.last, change: s.r1d === null ? null : r2(s.r1d), spark: seriesOf(ctx.panel, s.sym)?.close.slice(-22) })) }] : []),
        ...(coming.length ? [{ type: 'rows' as const, title: 'Coming up', rows: coming.map((e) => eventRow(e, today, ctx)) }] : []),
        ...unknownNote(q.arg.trim(), 'report', ctx, 'none; /sector bank and /ta SBIN cover one sector or stock', `The report covers the whole market, so "${q.arg.trim()}" was left out.`),
      ],
    },
    summary: `${headline}. ${leading.rose} of ${leading.total} leading NSE stocks rose and ${leading.fell} fell${all ? `; of all ${all.total.toLocaleString('en-IN')} NSE securities traded, ${all.rose.toLocaleString('en-IN')} rose` : ''}. ${flows.summary || ''}`.trim(),
    sources: ['NSE index and share closes', 'NSE FII/DII cash-market totals', 'NSE corporate actions and board meeting notices'],
    pills: ['/sectorboard', '/movers', '/calendar', '/news'],
    _dataDate: nifty?.date,
  };
}

// ─── /redflags ──────────────────────────────────────────────────────────────

const [FALL, SWING, DROP] = [30, 45, 7];
const [NEAR_LIMIT, NARROW, LENT] = [80, 5, 5];

interface Signs {
  sym: string;
  name: string;
  signs: { flag: string; mark: string; said: string; action?: string }[];
}
const FLAGS = ['F&O ban', 'F&O limit', 'Watch list', 'Narrow band', 'Borrowed', 'Big fall', 'Swings', 'Downtrend', 'Bad day', 'Regulator'];

/** What can be read from closes, NSE's daily lists, filings and headlines. Each sign has a fixed limit, printed on the card. */
function signsOf(sym: string, file: FactsFile | null, ctx: RunContext): Signs | null {
  const s = snapOf(sym, ctx);
  const u = ctx.universe?.bySymbol.get(sym);
  if (!s && !u) return null;
  const signs: Signs['signs'] = [];
  const add = (flag: string, mark: string, said: string, action?: string) => signs.push({ flag, mark, said, action });
  if (ctx.feeds.foBan?.symbols.includes(sym)) add('F&O ban', 'Ban', 'On NSE\'s F&O ban list: no new futures or options positions', '/foban');
  if (file?.stocks[sym]) {
    const f = factsOf(sym, file);
    const used = f.limitShares && f.openShares != null ? (f.openShares / f.limitShares) * 100 : 0;
    if (used >= NEAR_LIMIT) add('F&O limit', `${Math.round(used)}%`, `Open futures and options use ${used.toFixed(0)}% of the limit; the ban starts above 95%`, `/foban ${sym}`);
    const lists = [f.asm && `ASM (${f.asm[0] === 'L' ? 'long-term' : 'short-term'}, stage ${f.asm[1]})`, f.gsm != null && `GSM (stage ${f.gsm})`, f.esm != null && `ESM (stage ${f.esm})`].filter((x): x is string => Boolean(x));
    if (lists.length) add('Watch list', lists.map((l) => l.slice(0, 3)).join(' '), `On NSE's surveillance list: ${lists.join(', ')}`, `/riskflags ${sym}`);
    if (f.band && f.band <= NARROW) add('Narrow band', `${f.band}%`, `NSE lets it move only ${f.band}% in a day`, `/pricebands ${sym}`);
    const lent = f.marginShares && f.shares ? (f.marginShares / f.shares) * 100 : 0;
    if (lent >= LENT) add('Borrowed', `${Math.round(lent)}%`, `${lent.toFixed(1)}% of the company is held with money borrowed from brokers`, `/borrowed ${sym}`);
  }
  if (s?.distHi52 != null && s.distHi52 <= -FALL) add('Big fall', `${Math.round(s.distHi52)}%`.replace('-', '−'), `${Math.abs(s.distHi52).toFixed(0)}% below its highest close of the past year`, `/drawdown ${sym}`);
  if (s?.volAnn != null && s.volAnn >= SWING) add('Swings', `${Math.round(s.volAnn)}%`, `Its price swings are large: volatility of ${s.volAnn.toFixed(0)}% a year`, `/volatility ${sym}`);
  if (s?.sma200 != null && s.last < s.sma200) add('Downtrend', `${Math.round((s.last / s.sma200 - 1) * 100)}%`.replace('-', '−'), `${Math.abs((s.last / s.sma200 - 1) * 100).toFixed(1)}% below its average close of the last 200 sessions`, `/ta ${sym}`);
  const day = s?.r1d ?? u?.chg ?? null;
  if (day !== null && day <= -DROP) add('Bad day', `${Math.round(day)}%`.replace('-', '−'), `Fell ${Math.abs(day).toFixed(1)}% on ${niceDate(s?.date || ctx.panel.asOf)}`, `/why ${sym}`);
  const filed = companyFilings(ctx).find((f) => f.sym === sym && f.act === 'Regulator or court');
  const told = stories(ctx).find((n) => n.kind === 'Regulator or court' && n.syms.includes(sym));
  if (filed || told) add('Regulator', 'Yes', filed ? `Filed with NSE: ${filed.subject.toLowerCase()}` : `In the news: ${told!.title}`, filed?.link || told!.link);
  return { sym, name: stockName(sym, ctx), signs };
}

async function redFlagsCard(q: Question): Promise<CardPayload> {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, /red ?flags?|warnings?|signs?|risks?|watch ?list/, true);
  const picked = ask.stocks.length ? ask.stocks : ask.members ? [...ask.members] : ctx.watchlist.map((w) => w.toUpperCase());
  if (!picked.length)
    return {
      card: {
        kicker: 'Warning signs', accent: 'blue', headline: 'Your watchlist is empty. Which stocks should be checked?', sub: 'Type names or an index, for example /redflags SBIN ITC, or add stocks with /watch SBIN',
        blocks: [...unknownNote(ask.unknown, 'redflags', ctx, 'stock names or an index, for example /redflags SBIN ITC'), { type: 'note', text: `Checked for each stock: ${LIMITS}` }],
      },
      summary: 'The watchlist is empty. Type stock names or an index after /redflags.',
      sources: ['NSE closing prices', 'NSE F&O ban list', "NSE's daily lists"],
      pills: ['/redflags SBIN', '/redflags nifty 50', '/watch SBIN', '/riskflags'],
      nothingToday: true,
    };
  if (!ask.members) await Promise.all(picked.slice(0, 12).map((s) => loadHistory(s, ctx)));
  const file = await stockFacts(buildTag(ctx));
  const checked = picked.flatMap((s) => signsOf(s, file, ctx) || []);
  const late = ['asm', 'gsm', 'esm'].filter((k) => !file?.dates[k as FactSource]).map((k) => k.toUpperCase());
  const flagged = checked.filter((c) => c.signs.length).sort((a, b) => b.signs.length - a.signs.length);
  const one = checked.length === 1 ? checked[0] : null;
  const from = ask.stocks.length ? 'stocks you typed' : ask.group ? `${ask.group} stocks` : 'stocks you watch';
  const headline = one
    ? one.signs.length ? `${one.name} shows ${plural(one.signs.length, 'warning sign')}` : `${one.name} shows none of the ${FLAGS.length} warning signs`
    : flagged.length ? `${flagged.length} of ${checked.length} ${from} ${flagged.length === 1 ? 'shows' : 'show'} a warning sign` : `No warning sign in the ${checked.length} ${from}`;
  const counts = FLAGS.map((f) => ({ label: f, value: checked.filter((c) => c.signs.some((s) => s.flag === f)).length })).filter((c) => c.value);
  const shown = flagged.slice(0, 15);
  return {
    card: {
      kicker: 'Warning signs',
      accent: flagged.length ? 'saffron' : 'green',
      headline,
      sub: one ? one.signs.map((s) => s.flag.toLowerCase().replace('f&o', 'F&O')).join(', ').replace(/^./, (c) => c.toUpperCase()) || `From closes up to ${niceDate(ctx.panel.asOf)}` : flagged[0]?.signs.length > 1 ? `Most signs: ${flagged[0].name}, ${flagged[0].signs.length}. From closes up to ${niceDate(ctx.panel.asOf)}` : `From closes up to ${niceDate(ctx.panel.asOf)}`,
      blocks: [
        ...(!one && shown.length ? [{ type: 'viz' as const, viz: 'flagmatrix', height: 80 + shown.length * 28, data: { cols: FLAGS, rowLabel: 'Stock', colLabel: 'Sign', rows: shown.map((c) => ({ label: c.sym, cells: FLAGS.map((f) => { const s = c.signs.find((x) => x.flag === f); return s ? { t: s.mark, tone: f === 'F&O ban' || f === 'Regulator' ? 'red' : 'saffron', tip: s.said } : null; }) })) }, caption: `A filled cell is a sign the stock shows${flagged.length > 15 ? `. The 15 of ${flagged.length} with the most signs are drawn` : ''}. Tap a cell for what it means.` }] : []),
        ...(!one && counts.length > 1 && checked.length > 5 ? [{ type: 'viz' as const, viz: 'netbars', height: 50 + counts.length * 24, data: { unit: '', horizontal: true, color: 'saffron', yLabel: 'Sign', xLabel: 'Stocks', items: counts }, caption: 'How many of the stocks show each sign.' }] : []),
        ...(one ? (one.signs.length ? [{ type: 'rows' as const, title: 'What was found', rows: one.signs.map((s) => ({ title: s.said, badge: s.flag, badgeTone: 'warn', action: s.action })) }] : []) : shown.length ? [{ type: 'rows' as const, title: 'What was found', rows: shown.map((c) => ({ title: c.name, sub: c.signs.map((s) => s.said).join(' · '), value: plural(c.signs.length, 'sign'), action: `/redflags ${c.sym}` })) }] : []),
        ...unknownNote(ask.unknown, 'redflags', ctx, 'stock names or an index, for example /redflags SBIN ITC'),
        { type: 'note', text: `Checked: ${LIMITS}${late.length ? ` The ${late.join(', ')} ${late.length === 1 ? 'list has' : 'lists have'} not come in yet, so a stock on ${late.length === 1 ? 'it' : 'them'} is not marked.` : ''}` },
      ],
    },
    summary: `${headline}${one?.signs.length ? `: ${one.signs.map((s) => s.said).join('; ')}` : flagged.length ? `: ${listed(flagged.map((f) => `${f.name} (${f.signs.length})`), 5)}` : ''}.`,
    sources: ['NSE closing prices', 'NSE F&O ban list', "NSE's daily lists", 'NSE filings', 'News feeds'],
    pills: one ? [`/drawdown ${one.sym}`, `/volatility ${one.sym}`, `/news ${one.sym}`, `/riskflags ${one.sym}`] : ['/foban', '/riskflags', '/penalties', '/watch'],
    symbols: picked.slice(0, 8),
    nothingToday: shown.length < 2 || undefined,
    _dataDate: ctx.panel.asOf,
  };
}
const LIMITS = `NSE's F&O ban; ${NEAR_LIMIT}% or more of the F&O limit in use; a place on NSE's surveillance lists (ASM, GSM, ESM); a daily price band of ${NARROW}% or less; ${LENT}% or more of the company held with borrowed money; a close ${FALL}% or more below the highest of the past year; volatility of ${SWING}% a year or more; a close under the 200-session average; a fall of ${DROP}% or more in the last session; and a regulator or court matter in the latest filings or news.`;

// ─── /divleaders, /divyield ─────────────────────────────────────────────────

const DIVIDEND_50 = 'Nifty Dividend Opportunities 50';
const SPANS: Partial<Record<PeriodKey, { key: 'r1w' | 'r1m' | 'r3m' | 'r6m' | 'r1y'; said: string }>> = { '1W': { key: 'r1w', said: 'one week' }, '1M': { key: 'r1m', said: 'one month' }, '3M': { key: 'r3m', said: 'three months' }, '6M': { key: 'r6m', said: 'six months' }, '1Y': { key: 'r1y', said: 'one year' } };

async function divLeadersCard(q: Question): Promise<CardPayload> {
  const { ctx } = q;
  const members = ctx.panel.indexMembers?.[DIVIDEND_50] || [];
  const index = ctx.panel.indices[DIVIDEND_50];
  const period = readPeriod(q.arg, '6M');
  const over = SPANS[period.key] ? period.key : '6M';
  const span = SPANS[over]!;
  const ask = readAsk(period.unknown, ctx, q.nowMs, null);
  const list = members.flatMap((m) => snapOf(m, ctx) || []).filter((s) => s[span.key] !== null).sort((a, b) => b[span.key]! - a[span.key]!);
  if (!list.length) return { error: 'The members of Nifty Dividend Opportunities 50 have not loaded.', fix: 'Try /sync, then /divleaders again.' };
  const rose = list.filter((s) => s[span.key]! > 0).length;
  const top = list.slice(0, 12);
  const vols = list.flatMap((s) => s.volAnn ?? []).sort((a, b) => a - b);
  const middle = vols[Math.floor(vols.length / 2)] || 0;
  const other = span.key === 'r1y' ? { key: 'r6m' as const, head: '6M' } : { key: 'r1y' as const, head: '1Y' };
  const asked = ask.stocks.map((s) => ({ sym: s, at: list.findIndex((x) => x.sym === s) }));
  const yields = new Map((await yieldsOf(members, ctx)).map((y) => [y.sym, y.yield12]));
  const value = (s: Snap) => s[span.key]!;
  const lo = Math.floor(value(list[list.length - 1]) / 10) * 10;
  const bins = Array.from({ length: Math.ceil((value(list[0]) + 0.01 - lo) / 10) }, (_, i) => ({ x0: lo + i * 10, x1: lo + (i + 1) * 10 })).map((b) => ({ ...b, count: list.filter((s) => value(s) >= b.x0 && value(s) < b.x1).length, picks: top.filter((s) => value(s) >= b.x0 && value(s) < b.x1).length }));
  const headline = asked[0] ? (asked[0].at >= 0 ? `${stockName(asked[0].sym, ctx)} is number ${asked[0].at + 1} of ${list.length} high-dividend stocks over ${span.said}` : `${stockName(asked[0].sym, ctx)} is not in the Nifty Dividend Opportunities 50`) : `${stockName(list[0].sym, ctx)} leads the 50 high-dividend stocks: ${pct(value(list[0]), 1)} in ${span.said}`;
  return {
    card: {
      kicker: 'Nifty Dividend Opportunities 50, ranked by return',
      accent: 'green',
      headline,
      sub: `${rose} of ${list.length} rose over ${span.said} to ${niceDate(ctx.panel.asOf)}${index?.dy ? `. The index pays ${index.dy}% a year in dividends, against ${ctx.panel.indices['Nifty 50']?.dy}% for the Nifty 50` : ''}`,
      blocks: [
        { type: 'viz', viz: 'screenmap', height: 200, data: { xLabel: `Return over ${span.said} (%)`, yLabel: 'Stocks', unit: '%', restLabel: 'Other members', pickLabel: 'Top 12', bins }, caption: `All ${list.length} members by their return over ${span.said}. The filled part is the top 12.` },
        { type: 'viz', viz: 'quadrant', height: 260, data: { xLabel: 'Volatility (% a year)', yLabel: `Return over ${span.said} (%)`, xUnit: '%', yUnit: '%', xMid: r2(middle), yMid: 0, quads: ['Calmer, up', 'Bumpier, up', 'Calmer, down', 'Bumpier, down'], points: top.filter((s) => s.volAnn !== null).map((s) => ({ label: s.sym, x: r2(s.volAnn!), y: r2(value(s)), color: 'green' })) }, caption: `The top 12. Left of the dashed line is calmer than the middle member, whose volatility is ${middle.toFixed(0)}% a year.` },
        { type: 'table', title: `Ranked by return over ${span.said}`, headers: ['#', 'Stock', over, other.head, 'Dividends'], rows: (asked[0]?.at > 19 ? [...list.slice(0, 19), list[asked[0].at]] : list.slice(0, 20)).map((s) => ({ cells: [String(list.indexOf(s) + 1), s.sym, pct(value(s), 1), s[other.key] === null ? 'not held' : pct(s[other.key], 1), yields.has(s.sym) ? `${yields.get(s.sym)!.toFixed(2)}%` : '—'], tones: ['', '', toneOf(value(s)), '', ''], action: `/ta ${s.sym}`, highlight: asked.some((a) => a.sym === s.sym) })) },
        ...(period.typed && !SPANS[period.key] ? [{ type: 'note' as const, text: 'The list can be ranked over 1W, 1M, 3M, 6M or 1Y. Six months is used here.' }] : []),
        ...unknownNote(ask.unknown, 'divleaders', ctx, 'a period such as 3M or 1Y, or a stock of the index'),
        ...(ask.group === DIVIDEND_50 ? [] : notByIndex(ask, `this list is always the ${DIVIDEND_50}`)),
        { type: 'note', text: `NSE picks these 50 for their dividends. ${over in SESSIONS_BACK ? `${sentence(span.said)} is counted as ${SESSIONS_BACK[over as keyof typeof SESSIONS_BACK]} trading days. ` : ''}Returns are from share prices and leave dividends out. The last column has those: the dividends of the last 12 months as a share of the price.` },
      ],
    },
    summary: `${headline}. ${top.slice(0, 5).map((s) => `${s.sym} ${pct(value(s), 1)}`).join(', ')}.`,
    sources: ['NSE closing prices', 'NSE index members', PAYOUT_SOURCE],
    pills: ['/divleaders 1Y', '/divyield', '/divcal', `/ta ${list[0].sym}`],
    symbols: top.slice(0, 8).map((s) => s.sym),
    _dataDate: ctx.panel.asOf,
  };
}

const YIELD_INDICES = ['Nifty 50', 'Nifty Next 50', 'Nifty Midcap 150', 'Nifty Smallcap 250', DIVIDEND_50, ...SECTORS, 'Nifty PSE', 'Nifty Commodities', 'Nifty Infrastructure'];

/** NSE gives the yield of an index. That of a share is worked out from the dividends it paid. */
async function divYieldCard(q: Question): Promise<CardPayload> {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, /dividends?|yields?|div/, true);
  const index = ask.group && ctx.panel.indices[ask.group]?.dy ? ask.group : ask.stocks.length ? null : 'Nifty 50';
  const rows = [...new Set([...(index ? [index] : []), ...YIELD_INDICES])].flatMap((n) => { const i = ctx.panel.indices[n]; return i?.dy ? [{ name: n, dy: i.dy, chg: i }] : []; }).sort((a, b) => b.dy - a.dy);
  if (!rows.length) return { error: 'NSE\'s index yields have not loaded.', fix: 'Try /sync, then /divyield again.' };
  const mine = rows.find((r) => r.name === index);
  const day = niceDate(ctx.panel.indices[mine?.name || rows[0].name].date);
  const name = ask.stocks.length ? stockName(ask.stocks[0], ctx) : '';
  const shares = await yieldsOf(ask.stocks.length ? ask.stocks : ask.members || ctx.panel.indexMembers?.[index || ''] || [], ctx);
  const own = ask.stocks.length ? shares.find((s) => s.sym === ask.stocks[0]) : undefined;
  const paid = (s: YieldOf) => `₹${num(s.total12)} a share in ${plural(s.times, 'dividend')}`;
  const headline = mine ? `The ${mine.name} pays ${mine.dy.toFixed(2)}% a year in dividends, as of ${day}` : !own ? `The dividend yield of ${name} is not on the website` : own.times ? `${name} paid ${own.yield12.toFixed(2)}% of its price in dividends over 12 months` : `${name} has paid no dividend in the last 12 months`;
  const past = marketEvents(ctx).filter((e) => e.kinds.includes('Dividend') && e.basis === 'ex' && (ask.stocks.length ? ask.stocks.includes(e.sym || '') : !ask.members || ask.members.has(e.sym || '')));
  return {
    card: {
      kicker: 'Dividend yield',
      accent: mine ? 'green' : 'saffron',
      headline,
      sub: mine ? `₹${mine.dy.toFixed(2)} a year for each ₹100 of the index's shares. ${shares.length ? `Highest in it: ${shares[0].sym}, ${shares[0].yield12.toFixed(2)}%` : 'The list of its stocks is not on the website'}` : own ? `${own.times ? `${paid(own)}, against the close` : 'Close'} of ₹${num(own.close)} on ${niceDate(own.date)}. The Nifty 50 pays ${ctx.panel.indices['Nifty 50']?.dy}%` : 'Dividends here are those of companies on NSE, not of funds or of stocks that only trade on the BSE',
      blocks: [
        ...(shares.length > 1 ? [{ type: 'table' as const, title: ask.stocks.length ? 'Dividends of the last 12 months' : `${mine!.name}, highest yield first${shares.length > 15 ? ` (15 of ${shares.length})` : ''}`, headers: ['Stock', 'Yield', 'Paid a share', 'Close'], rows: shares.slice(0, 15).map((s) => ({ cells: [s.sym, s.times ? `${s.yield12.toFixed(2)}%` : 'None', s.times ? `₹${num(s.total12)}` : '—', `₹${num(s.close)}`], action: `/divhistory ${s.sym}` })) }] : []),
        { type: 'viz', viz: 'netbars', height: 56 + rows.length * 22, data: { unit: '%', horizontal: true, color: 'green', yLabel: 'Index', xLabel: 'Dividends paid over the past year, % of price', items: [...rows.map((r) => ({ label: r.name === DIVIDEND_50 ? 'Dividend Opp. 50' : r.name === 'Nifty 50' ? 'Nifty 50' : short(r.name), value: r.dy })), ...(own?.times ? [{ label: `★ ${own.sym}`, value: r2(own.yield12) }] : [])].sort((a, b) => b.value - a.value) }, caption: `Dividend yield of ${own?.times ? `${own.sym} among ` : ''}NSE's main and sector indices on ${day}, highest first.` },
        ...(past.length ? [{ type: 'rows' as const, title: 'Dividends in the latest notices', rows: past.map((e) => eventRow(e, q.today, ctx)) }] : []),
        ...unknownNote(ask.unknown, 'divyield', ctx, 'an index such as NIFTY 50, BANK or PSU BANK'),
        { type: 'note', text: 'The yield is the dividends of the past year divided by the last close. It rises when the price falls, so a high one is not always good news. A one-off special dividend counts too, and may not come again. Coming dividends are in /divcal.' },
      ],
    },
    summary: `${headline}.${shares.length > 1 ? ` ${shares.slice(0, 3).map((s) => `${s.sym} ${s.yield12.toFixed(2)}%`).join(', ')}.` : ''} Highest indices: ${rows.slice(0, 3).map((r) => `${r.name} ${r.dy}%`).join(', ')}.`,
    sources: ['NSE index figures', ...(shares.length ? [PAYOUT_SOURCE, 'NSE closing prices'] : [])],
    pills: [...(own ? [`/divhistory ${own.sym}`, `/divgrowth ${own.sym}`] : []), '/divleaders', '/divcal', '/indexyield', '/indexpe'],
    _dataDate: ctx.panel.indices[mine?.name || rows[0].name].date,
  };
}

// ─── /fiidii ────────────────────────────────────────────────────────────────

function fiiDiiCard(q: Question): CardPayload {
  const { ctx } = q;
  const card = flowsCard(ctx);
  const ask = readAsk(q.arg, ctx, q.nowMs, /fiis?|diis?|fpis?|flows?|cash|net|foreign|domestic|institutions?|investors?|activity|buying|selling/, true);
  const only = ctx.feeds.fiidii?.[0]?.date;
  const note = (text: string): CardBlock[] => [{ type: 'note', text }];
  const held = only ? new Date(`${only} 12:00 UTC`).toISOString().slice(0, 10) : '';
  const notes = [
    ...(ask.span && held && (held < ask.span.from || held > ask.span.to || ask.span.from !== ask.span.to) ? note(`You asked about ${ask.span.said}. The website holds one day of these totals, ${niceDate(held)}.`) : []),
    ...(ask.stocks.length || ask.group ? note(`NSE gives these totals for the whole market, not for ${ask.group || listed(ask.stocks.map((s) => stockName(s, ctx)))}. Named large trades in one stock are in /deals.`) : []),
    ...unknownNote(ask.unknown, 'fiidii', ctx, 'none; the card shows the latest day'),
  ];
  return card.card && notes.length ? { ...card, card: { ...card.card, blocks: [...card.card.blocks, ...notes] } } : card;
}

export const MARKET_CARDS: Cards = {
  report: reportCard,
  redflags: redFlagsCard,
  divleaders: divLeadersCard,
  divyield: divYieldCard,
  fiidii: fiiDiiCard,
};
