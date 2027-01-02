/**
 * NSE's watch lists and the daily lists beside them: additional (ASM), graded (GSM) and enhanced (ESM) surveillance, the part of a trade that
 * must be paid up front, and shares sold short. A list that has not arrived yet has no date in the file, and its card says so.
 */
import { factsOf, marketDays, stockFacts, type FactsFile, type FactSource, type StockFacts } from '../../core/dataFiles';
import type { CardBlock, CardPayload, CardRow } from '../../types';
import { inr, level, pct, r2, shortInr, toneOf } from '../format';
import { buildTag, count, isFund, niceDate, plural, quoteOf } from '../kit';
import { median } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { feedDay, listed, notHeld, readAsk, stockName, unknownNote, type Ask, type Cards, type Question } from './eventsData';
import { measureRows } from './eventsFilings';
import { bandChangesCard, bandsOn, noFile } from './marketBands';
import { firstOf } from './marketShared';

type Watch = 'asm' | 'gsm' | 'esm';
interface WatchList {
  short: string;
  name: string;
  what: string;
  notices: RegExp;
}
const WATCH: Record<Watch, WatchList> = {
  asm: { short: 'ASM', name: 'additional surveillance (ASM)', what: 'ASM is a watch on shares with unusual price or volume moves, short-term after a sudden jump and long-term when it goes on. While a share is on it, a larger part of each trade must be paid up front, up to all of it.', notices: /additional surveillance|\bASM\b/i },
  gsm: { short: 'GSM', name: 'graded surveillance (GSM)', what: "GSM is for companies whose price looks out of line with their accounts. Stage 0 is a shortlist; each stage after it adds limits, up to trading once a week or less.", notices: /graded surveillance|\bGSM\b/i },
  esm: { short: 'ESM', name: 'enhanced surveillance (ESM)', what: 'ESM is for small companies with big price moves. Every trade must be paid in full, within a narrow daily price limit.', notices: /enhanced surveillance|\bESM\b/i },
};
const KEYS = Object.keys(WATCH) as Watch[];
const SOURCE: Record<FactSource, string> = { asm: 'NSE ASM list', gsm: 'NSE GSM list', esm: 'NSE ESM list', var: 'NSE Clearing margins', short: 'NSE short selling', band: 'NSE price bands', limit: 'NSE F&O limits', pe: 'NSE P/E file', shares: 'NSE share capital', margin: 'NSE margin trading' };

/** "long-term, stage 2", "stage 1", "on the shortlist (stage 0)". Null when the stock is not on the list. */
function stageOf(key: Watch, f: StockFacts): string | null {
  const v = f[key];
  if (v == null) return null;
  if (key === 'asm') return `${String(v)[0] === 'L' ? 'long-term' : 'short-term'}, stage ${String(v)[1]}`;
  return Number(v) === 0 ? 'on the shortlist (stage 0)' : `stage ${v}`;
}
const stageNumber = (key: Watch, f: StockFacts) => Number(key === 'asm' ? String(f.asm)[1] : f[key]);

interface Row extends StockFacts {
  sym: string;
}
const rowsOf = (file: FactsFile, ask: Ask): Row[] => Object.keys(file.stocks).filter((s) => !ask.members || ask.members.has(s)).map((sym) => ({ sym, ...factsOf(sym, file) }));
const whose = (ask: Ask) => (ask.group && ask.members ? ` in the ${ask.group}` : '');
const marginTip = (f: StockFacts) => (f.allMargin == null ? '' : ` · pay ${level(f.allMargin, 0)} up front`);
const askOf = (q: Question, words: RegExp) => readAsk(q.arg, q.ctx, q.nowMs, words, true);
const leftOut = (ask: Ask, q: Question) => [
  ...unknownNote(ask.unknown, q.id, q.ctx, 'a company name or an index'),
  ...(ask.group && !ask.members ? [{ type: 'note' as const, text: `The website has no list of the stocks in the ${ask.group}, so all stocks are shown.` }] : []),
];

/** The list has not come in since the website began to read it. What is known without it follows. */
function notInYet(q: Question, o: { kicker: string; list: string; headline?: string; so: string; notices?: RegExp; note: string; pills: string[]; source: string }, known: CardRow[] = []): CardPayload {
  const ask = askOf(q, WORDS);
  const notices = o.notices ? measureRows(q.ctx, o.notices) : [];
  return {
    ...notHeld({
      kicker: o.kicker,
      headline: o.headline ?? `${o.list} has not come in yet`,
      why: `The website reads it from NSE once a night, and no night has brought it so far. ${o.so}`,
      instead: [
        ...(known.length ? [{ type: 'rows' as const, title: 'What is known here', rows: known }] : []),
        ...(notices.length ? [{ type: 'rows' as const, title: 'The notices that hold it', rows: notices }] : []),
        ...leftOut(ask, q),
        { type: 'note', text: o.note },
      ],
      pills: ask.stocks[0] ? o.pills.map((p) => p.replace('SBIN', ask.stocks[0])) : o.pills,
      sources: [o.source],
      date: feedDay(q.ctx),
    }),
    symbols: ask.stocks,
    nothingToday: true,
  };
}
const WORDS = /asm|gsm|esm|lists?|watch(?:list)?|surveillance|flags?|risks?|bans?|margins?|shorts?|sold|selling/;

const openRow = (sym: string, ctx: RunContext, sub: string, badge: string, badgeTone: string): CardRow => ({ title: stockName(sym, ctx), sub, badge, badgeTone, action: `/riskflags ${sym}` });
const middleMargin = (rows: Row[]) => { const v = rows.flatMap((r) => r.allMargin ?? []); return v.length ? median(v) : null; };

function marginBars(groups: { label: string; rows: Row[] }[], file: FactsFile, ctx: RunContext): CardBlock[] {
  if (!file.dates.var) return [];
  const free = Object.keys(file.stocks).filter((s) => !isFund(s, ctx)).map((sym) => ({ sym, ...factsOf(sym, file) })).filter((r) => KEYS.every((k) => r[k] == null));
  const items = [...groups, { label: 'On no list', rows: free }].flatMap((g) => { const v = middleMargin(g.rows); return v == null ? [] : [{ label: g.label, value: r2(v), note: plural(g.rows.length, 'stock') }]; });
  return items.length > 1 ? [{ type: 'viz', viz: 'netbars', height: 60 + items.length * 26, data: { unit: '%', color: 'saffron', horizontal: true, yLabel: 'Stage', xLabel: 'Paid up front, % of a trade', items }, caption: `What the middle stock of each group must have paid up front to trade, NSE Clearing's file of ${niceDate(file.dates.var)}.` }] : [];
}

const ofStocks = (ask: Ask, file: FactsFile, keys: Watch[], ctx: RunContext): CardBlock => ({
  type: 'rows',
  title: 'The stocks you typed',
  rows: ask.stocks.flatMap((s) => keys.map((k) => { const stage = stageOf(k, factsOf(s, file)); return openRow(s, ctx, `${WATCH[k].short} list of ${niceDate(file.dates[k]!)}: ${stage ?? 'not on it'}`, stage ? WATCH[k].short : 'Not on it', stage ? 'warn' : 'up'); })),
});

// ─── /asmmap and /gsmlist ───────────────────────────────────────────────────

async function watchCard(q: Question): Promise<CardPayload> {
  const { ctx } = q;
  const key: Watch = q.id === 'gsmlist' ? 'gsm' : 'asm';
  const w = WATCH[key];
  const file = await stockFacts(buildTag(ctx));
  const kicker = `Watch list · ${w.short}`;
  const pills = [key === 'asm' ? '/gsmlist' : '/asmmap', '/survmix', '/riskflags SBIN', '/regmap'];
  if (!file?.dates[key]) return notInYet(q, { kicker, list: `NSE's list of stocks under ${w.name}`, so: 'Which stocks are on it is not known here', notices: w.notices, note: w.what, pills, source: 'NSE and BSE notices' });
  const ask = askOf(q, WORDS);
  const day = niceDate(file.dates[key]);
  const on = rowsOf(file, ask).filter((r) => r[key] != null).sort((a, b) => stageNumber(key, b) - stageNumber(key, a) || a.sym.localeCompare(b.sym));
  const strict = on.filter((r) => stageNumber(key, r) > (key === 'asm' ? 1 : 0));
  const sides = key === 'asm' ? [['L', 'Long-term'], ['S', 'Short-term']] : [['', '']];
  const groups = sides.flatMap(([letter, side]) => [6, 5, 4, 3, 2, 1, 0].map((n) => ({ label: `${side} stage ${n}`.trim().replace(/^s/, 'S'), n, rows: on.filter((r) => stageNumber(key, r) === n && (!letter || String(r.asm)[0] === letter)) }))).filter((g) => g.rows.length);
  const mine = ask.stocks.length === 1 ? { sym: ask.stocks[0], stage: stageOf(key, factsOf(ask.stocks[0], file)) } : null;
  const headline = mine ? `${stockName(mine.sym, ctx)} is ${mine.stage ? `on NSE's ${w.short} list: ${mine.stage}` : `not on NSE's ${w.short} list`}` : on.length ? `${plural(on.length, 'stock')}${whose(ask)} ${on.length === 1 ? 'is' : 'are'} under ${w.name}` : `No stock${whose(ask)} is under ${w.name}`;
  const long = on.filter((r) => String(r.asm)[0] === 'L').length;
  const sub = `List of ${day}. ${key === 'asm' ? `${long} long-term and ${on.length - long} short-term, ${strict.length} of them in stage 2 or higher` : `${on.length - strict.length} on the shortlist (stage 0), ${strict.length} in a stage with limits`}`;
  return {
    card: {
      kicker: `${kicker} · ${day}`,
      accent: mine && !mine.stage ? 'green' : 'saffron',
      headline,
      sub: mine ? `List of ${day}, which holds ${plural(on.length, 'stock')}` : sub,
      blocks: [
        ...leftOut(ask, q),
        ...(ask.stocks.length ? [ofStocks(ask, file, [key], ctx)] : []),
        ...(on.length ? [{ type: 'viz' as const, viz: 'tiles', height: 320, data: { unit: 'stocks', one: 'stock', groups: groups.map((g) => ({ label: g.label, tone: g.n >= 3 ? 'red' : g.n === 2 ? 'saffron' : g.n === 1 ? 'blue' : 'muted', items: g.rows.map((r) => ({ label: r.sym, tip: `${stockName(r.sym, ctx)}${marginTip(r)}` })) })) }, caption: `One tile for each stock on the list of ${day}, by stage. Tap a tile for its name.` }] : []),
        ...marginBars(groups, file, ctx),
        ...(strict.length ? [{ type: 'table' as const, title: `${key === 'asm' ? 'Stage 2 and higher' : 'In a stage with limits'}: ${firstOf(Math.min(12, strict.length), strict.length)}`, headers: ['Stock', 'Stage', 'Paid up front'], rows: strict.slice(0, 12).map((r) => ({ cells: [r.sym, stageOf(key, r)!.replace(/^./, (c) => c.toUpperCase()), level(r.allMargin, 0)], action: `/riskflags ${r.sym}` })) }] : []),
        { type: 'note', text: `${w.what} A place on the list is NSE's caution about trading, not a finding against the company.` },
      ],
    },
    summary: mine ? `${headline}, by the list of ${day}, which holds ${plural(on.length, 'stock')}.` : `${headline}. ${sub}.${strict.length ? ` Highest stages: ${listed(strict.map((r) => r.sym), 5)}.` : ''}`,
    sources: [SOURCE[key], ...(file.dates.var ? [SOURCE.var] : [])],
    pills: mine ? [`/riskflags ${mine.sym}`, ...pills.filter((p) => !p.includes('SBIN'))] : pills,
    _dataDate: file.dates[key],
    symbols: ask.stocks.length ? ask.stocks : strict.slice(0, 8).map((r) => r.sym),
    ...(on.length ? {} : { nothingToday: true }),
  };
}

// ─── /survmix ───────────────────────────────────────────────────────────────

async function mixCard(q: Question): Promise<CardPayload> {
  const { ctx } = q;
  const file = await stockFacts(buildTag(ctx));
  const kicker = 'Stocks under watch';
  const held = KEYS.filter((k) => file?.dates[k]);
  const pills = ['/asmmap', '/gsmlist', '/riskflags', '/foban'];
  if (!file || !held.length) return notInYet(q, { kicker, list: '', headline: "None of NSE's watch lists (ASM, GSM and ESM) has come in yet", so: 'Which stocks are on them is not known here', notices: /./, note: KEYS.map((k) => WATCH[k].what.split('. ')[0]).join('. ') + '.', pills: ['/regmap', ...pills], source: 'NSE and BSE notices' });
  const ask = askOf(q, WORDS);
  const all = rowsOf(file, ask);
  const on = all.filter((r) => held.some((k) => r[k] != null));
  const several = on.filter((r) => held.filter((k) => r[k] != null).length > 1);
  const ban = (ctx.feeds.foBan?.symbols || []).filter((s) => !ask.members || ask.members.has(s));
  const lists = [
    ...(held.includes('asm') ? [['Long-term ASM', 'asm', 'L', 'saffron'], ['Short-term ASM', 'asm', 'S', 'violet']] as const : []),
    ...(held.includes('gsm') ? [['GSM', 'gsm', '', 'red']] as const : []),
    ...(held.includes('esm') ? [['ESM', 'esm', '', 'blue']] as const : []),
  ].map(([label, key, letter, color]) => { const rows = all.filter((r) => r[key] != null && (!letter || String(r.asm)[0] === letter)); return { label, key, color, rows, stages: [0, 1, 2, 3, 4, 5, 6].map((n) => ({ n, c: rows.filter((r) => stageNumber(key, r) === n).length })).filter((s) => s.c) }; });
  const day = niceDate(held.map((k) => file.dates[k]!).sort()[0]);
  const late = KEYS.filter((k) => !held.includes(k)).map((k) => WATCH[k].short);
  const headline = `${plural(on.length, 'stock')}${whose(ask)} ${on.length === 1 ? 'is' : 'are'} on at least one of NSE's watch lists`;
  const sub = `${listed(lists.map((l) => `${l.label} ${count(l.rows.length)}`), 6)}, lists of ${day}. ${several.length ? `${count(several.length)} are on more than one` : 'None is on more than one'}`;
  const filled = lists.filter((l) => l.rows.length);
  return {
    card: {
      kicker: `${kicker} · ${day}`,
      accent: 'saffron',
      headline,
      sub,
      blocks: [
        ...leftOut(ask, q),
        ...(ask.stocks.length ? [ofStocks(ask, file, held, ctx)] : []),
        ...(filled.length ? [{ type: 'viz' as const, viz: 'sunburst', height: 320, data: { centre: 'List places', unit: '', inner: 'list', outer: 'stage', measure: 'stocks', root: { name: 'Watch lists', children: filled.map((l) => ({ name: l.label, color: l.color, children: l.stages.map((s) => ({ name: `Stage ${s.n}`, value: s.c })) })) } }, caption: 'Inner ring: the list. Outer ring: the stage on it. A stock on two lists is counted in both.' }] : []),
        ...marginBars(filled.map((l) => ({ label: l.label, rows: l.rows })), file, ctx),
        { type: 'table', title: 'List by list', headers: ['List', 'Stocks', 'Highest stage'], rows: [...lists.map((l) => ({ cells: [l.label, count(l.rows.length), l.stages.length ? `Stage ${l.stages[l.stages.length - 1].n}` : '—'], action: l.key === 'asm' ? '/asmmap' : l.key === 'gsm' ? '/gsmlist' : '/riskflags' })), ...(ctx.feeds.foBan?.date ? [{ cells: ['F&O ban', count(ban.length), '—'], action: '/foban' }] : [])] },
        { type: 'note', text: `${KEYS.map((k) => WATCH[k].what.split('. ')[0]).join('. ')}. Each stage up means tighter rules.${late.length ? ` ${late.join(' and ')} ${late.length === 1 ? 'has' : 'have'} not come in yet.` : ''}` },
      ],
    },
    summary: `${headline}: ${sub}.`,
    sources: held.map((k) => SOURCE[k]),
    _dataDate: held.map((k) => file.dates[k]!).sort()[0],
    pills,
    symbols: ask.stocks,
  };
}

// ─── /riskflags ─────────────────────────────────────────────────────────────


const banDay = (ctx: RunContext) => (ctx.feeds.foBan?.date ? niceDate(new Date(`${ctx.feeds.foBan.date} UTC`).toISOString().slice(0, 10)) : '');

interface Flag {
  col: string;
  /** What is known, in a few words; null when its list has not come in. */
  said: string | null;
  mark: string;
  on: boolean;
  tone: 'red' | 'saffron';
  day?: string;
}

/** Margins and bands are given for every stock, so one the file leaves out is not known: that is no clean bill. */
const UNNAMED = "NSE's file does not name it";
const checked = (f: Flag) => f.said !== null && f.said !== UNNAMED;

/** Everything NSE has put on one stock, list by list. */
function flagsOf(sym: string, file: FactsFile, ctx: RunContext): Flag[] {
  const f = factsOf(sym, file);
  const band = bandsOn(file, file.dates.band || '')(sym);
  const used = f.limitShares && f.openShares != null ? (f.openShares / f.limitShares) * 100 : null;
  const banned = Boolean(ctx.feeds.foBan?.symbols.includes(sym));
  return [
    ...KEYS.map((k): Flag => { const stage = file.dates[k] ? stageOf(k, f) : null; return { col: WATCH[k].short, said: file.dates[k] ? (stage ? stage.replace(/^./, (c) => c.toUpperCase()) : 'Not on it') : null, mark: stage ? (k === 'asm' ? `${String(f.asm)[0] === 'L' ? 'L' : 'S'}${stageNumber(k, f)}` : String(f[k])) : '', on: Boolean(stage), tone: stage && stageNumber(k, f) >= 2 ? 'red' : 'saffron', day: file.dates[k] }; }),
    { col: 'F&O ban', said: !ctx.feeds.foBan?.date ? null : banned ? 'Banned: open positions may only be closed' : used != null ? 'Not banned' : 'Has no futures and options', mark: 'Ban', on: banned, tone: 'red', day: ctx.feeds.foBan?.date ? banDay(ctx) : undefined },
    { col: 'F&O limit', said: used == null ? 'Has no futures and options' : `${level(used)} of the limit is used`, mark: used == null ? '' : `${used.toFixed(0)}%`, on: used != null && used >= 80, tone: 'saffron', day: file.dates.limit },
    { col: 'Band', said: band == null ? UNNAMED : band ? `May move ${band}% in a day` : 'No fixed band', mark: band ? `${band}%` : '', on: Boolean(band && band <= 5), tone: band === 2 ? 'red' : 'saffron', day: file.dates.band },
    { col: 'Margin', said: file.dates.var ? (f.allMargin == null ? UNNAMED : `${level(f.allMargin)} of a trade is paid up front`) : null, mark: f.allMargin == null ? '' : `${f.allMargin.toFixed(0)}%`, on: f.allMargin != null && f.allMargin >= 50, tone: f.allMargin === 100 ? 'red' : 'saffron', day: file.dates.var },
  ];
}
const ABOUT: Record<string, string> = { ASM: 'Unusual price or volume moves', GSM: 'Price out of line with the accounts', ESM: 'Small company with big price moves', 'F&O ban': 'A stock is banned once open futures and options pass 95% of the limit', 'F&O limit': 'A flag from 80% up; the ban comes at 95%', Band: 'A flag at 5% or less', Margin: 'A flag at half of the trade or more' };
const dayOf = (f: Flag) => (!f.day ? '' : f.col === 'F&O ban' ? f.day : niceDate(f.day));

async function riskFlagsCard(q: Question): Promise<CardPayload> {
  const { ctx } = q;
  const file = await stockFacts(buildTag(ctx));
  if (!file) return noFile("NSE's daily lists");
  const ask = askOf(q, WORDS);
  const late = KEYS.filter((k) => !file.dates[k]).map((k) => WATCH[k].short);
  if (!file.dates.var) late.push('margins');
  const waiting = late.length ? ` ${late.join(', ')}: ${late.length === 1 ? 'this list has' : 'these lists have'} not come in yet, so they count for nothing here.` : '';
  const sources = ['NSE F&O ban list', ...(Object.keys(SOURCE) as FactSource[]).filter((k) => ['asm', 'gsm', 'esm', 'band', 'limit', 'var'].includes(k) && file.dates[k]).map((k) => SOURCE[k])];
  if (ask.stocks.length === 1) {
    const sym = ask.stocks[0];
    const flags = flagsOf(sym, file, ctx);
    const on = flags.filter((f) => f.on);
    const q1 = quoteOf(sym, ctx);
    const bse = q1?.exchange === 'BSE';
    const headline = bse ? `${stockName(sym, ctx)} trades only on BSE, and these are NSE's lists` : on.length ? `NSE has ${plural(on.length, 'flag')} on ${stockName(sym, ctx)}: ${listed(on.map((f) => `${f.col} ${f.mark}`.replace('F&O ban Ban', 'F&O ban')), 7)}` : `NSE has no flag on ${stockName(sym, ctx)}${late.length ? ' in the lists held here' : ''}`;
    return {
      card: {
        kicker: `${sym} · NSE's flags`,
        accent: on.some((f) => f.tone === 'red') ? 'red' : on.length ? 'saffron' : 'green',
        headline,
        sub: `Checked: ${flags.filter(checked).map((f) => f.col).join(', ')}.${waiting}`,
        blocks: [
          ...leftOut(ask, q),
          ...(bse ? [] : [{ type: 'rows' as const, title: 'List by list', rows: flags.map((f) => ({ title: f.col, sub: `${f.said === null ? 'This list has not come in yet' : f.said}. ${ABOUT[f.col]}${f.day ? ` · ${dayOf(f)}` : ''}`, badge: f.said === null ? 'Not in yet' : !checked(f) ? 'Not known' : f.on ? 'Flag' : 'Clear', badgeTone: !checked(f) ? 'blue' : f.on ? (f.tone === 'red' ? 'down' : 'warn') : 'up' })) }]),
          { type: 'note', text: "A flag is NSE's caution about how a share trades, not a finding against the company." },
        ],
      },
      summary: `${headline}.${waiting}`,
      sources,
      pills: [`/redflags ${sym}`, `/pricebands ${sym}`, '/survmix', '/foban'],
      symbols: [sym],
    };
  }
  const universe = ask.stocks.length ? ask.stocks : Object.keys(file.stocks).filter((s) => (!ask.members || ask.members.has(s)) && !isFund(s, ctx));
  const all = universe.map((sym) => { const flags = flagsOf(sym, file, ctx); return { sym, flags, n: flags.filter((f) => f.on).length, red: flags.filter((f) => f.on && f.tone === 'red').length }; });
  const flagged = all.filter((x) => x.n).sort((a, b) => b.n - a.n || b.red - a.red || (quoteOf(b.sym, ctx)?.turnoverCr || 0) - (quoteOf(a.sym, ctx)?.turnoverCr || 0));
  const many = flagged.filter((x) => x.n > 1);
  const cols = all[0]?.flags.filter((f) => f.said !== null).map((f) => f.col) || [];
  const perFlag = cols.map((c) => ({ label: c, value: all.filter((x) => x.flags.some((f) => f.col === c && f.on)).length })).filter((c) => c.value).sort((a, b) => b.value - a.value);
  const shown = ask.stocks.length ? all : flagged.slice(0, 15);
  const noun = ask.stocks.length ? `of the ${all.length} stocks` : `of ${count(all.length)} ${ask.members ? `stocks in the ${ask.group}` : 'NSE companies'}`;
  const headline = flagged.length ? `${count(flagged.length)} ${noun} carry a flag from NSE, ${many.length ? `${count(many.length)} of them more than one` : 'none more than one'}` : `None ${noun} carries a flag from NSE`;
  return {
    card: {
      kicker: "NSE's flags on stocks",
      accent: flagged.length ? 'saffron' : 'green',
      headline,
      sub: `${listed(perFlag.map((p) => `${p.label} ${count(p.value)}`), 7) || 'Nothing to list'}.${waiting}`,
      blocks: [
        ...leftOut(ask, q),
        ...(shown.length ? [{ type: 'viz' as const, viz: 'flagmatrix', height: 80 + shown.length * 26, data: { cols, rowLabel: 'Stock', colLabel: 'Flag', legend: [['Strict', 'red'], ['Flag', 'saffron']], rows: shown.map((x) => ({ label: x.sym, cells: x.flags.filter((f) => f.said !== null).map((f) => (f.on ? { t: f.mark, tone: f.tone, tip: `${f.col}: ${f.said}` } : null)) })) }, caption: `${ask.stocks.length ? 'The stocks typed' : `The ${shown.length} stocks with the most flags`}. A dot: no flag. Tap a cell for what it means.` }] : []),
        ...(perFlag.length > 1 ? [{ type: 'viz' as const, viz: 'netbars', height: 60 + perFlag.length * 26, data: { unit: '', horizontal: true, color: 'saffron', yLabel: 'Flag', xLabel: 'Stocks', items: perFlag }, caption: 'How many stocks carry each flag.' }] : []),
        ...(flagged.length ? [{ type: 'rows' as const, title: `Most flags: ${firstOf(Math.min(8, flagged.length), flagged.length)}`, rows: flagged.slice(0, 8).map((x) => ({ title: stockName(x.sym, ctx), sub: x.flags.filter((f) => f.on).map((f) => `${f.col}: ${f.said!.toLowerCase().replace('f&o', 'F&O')}`).join(' · '), badge: plural(x.n, 'flag'), badgeTone: x.red ? 'down' : 'warn', action: `/riskflags ${x.sym}` })) }] : []),
        { type: 'note', text: `Flags counted: a place on the ASM, GSM or ESM watch list, the F&O ban, 80% or more of the F&O limit used, a price band of 5% or less, and half of a trade or more to be paid up front.${waiting}` },
      ],
    },
    summary: `${headline}. ${listed(perFlag.map((p) => `${p.label} ${count(p.value)}`), 7)}.${waiting}`,
    sources,
    pills: ['/redflags', '/survmix', '/pricebands', '/foban'],
    symbols: flagged.slice(0, 8).map((x) => x.sym),
    ...(shown.length ? {} : { nothingToday: true }),
  };
}

// ─── /varmargin ─────────────────────────────────────────────────────────────

const MARGIN_NOTE = "To trade a share, this part of its value must be with the broker up front. NSE Clearing sets it each day, mostly by how much the price swings; a hundred percent means no credit at all. Brokers may ask for more.";

async function varMarginCard(q: Question): Promise<CardPayload> {
  const { ctx } = q;
  const file = await stockFacts(buildTag(ctx));
  const pills = ['/margincheck', '/borrowed', '/riskflags SBIN', '/volatility SBIN'];
  if (!file?.dates.var) return notInYet(q, { kicker: 'Margin to trade a share', list: "NSE Clearing's file of margins", so: 'How much of a trade must be paid up front is not known here', note: `${MARGIN_NOTE} Until the file is in, /volatility shows how much a price swings, and /margincheck what a margin call would take.`, pills, source: 'NSE Clearing margins' });
  const ask = askOf(q, WORDS);
  const day = niceDate(file.dates.var);
  const rows = rowsOf(file, ask).filter((r): r is Row & { allMargin: number; varMargin: number } => r.allMargin != null && r.varMargin != null);
  const sorted = rows.map((r) => r.allMargin).sort((a, b) => a - b);
  const usual = median(sorted);
  if (ask.stocks.length === 1) {
    const sym = ask.stocks[0];
    const f = factsOf(sym, file);
    const u = quoteOf(sym, ctx);
    const headline = f.allMargin == null ? `NSE Clearing's file of ${day} does not name ${stockName(sym, ctx)}` : `To trade ${stockName(sym, ctx)}, ${level(f.allMargin)} of the value is paid up front`;
    const below = f.allMargin == null ? 0 : (sorted.filter((v) => v < f.allMargin!).length / sorted.length) * 100;
    const sub = f.allMargin == null ? (u?.exchange === 'BSE' ? 'It trades only on BSE, and the file is of NSE' : 'How much of a trade in it must be paid up front is not known here') : `${inr(f.allMargin * 1000)} for a trade of ₹1,00,000, by the file of ${day}. The middle stock: ${level(usual)}`;
    return {
      card: {
        kicker: `${sym} · Margin to trade · ${day}`,
        accent: f.allMargin != null && f.allMargin >= 50 ? 'saffron' : 'blue',
        headline,
        sub,
        blocks: [
          ...leftOut(ask, q),
          ...(f.allMargin == null ? [] : [{ type: 'kpis' as const, items: [{ label: 'Paid up front', value: level(f.allMargin) }, { label: 'For price swings', value: level(f.varMargin), sub: 'value at risk' }, { label: 'Other margins', value: level(f.allMargin - f.varMargin!) }, { label: 'Higher than', value: `${below.toFixed(0)}%`, sub: 'of NSE stocks' }] }]),
          ...(u ? [{ type: 'rows' as const, title: 'One share', rows: [{ title: `Close of ${niceDate(u.date)}`, value: inr(u.close), sub: f.allMargin == null ? pct(u.chg, 2) : `${inr((u.close * f.allMargin) / 100)} of it up front` }] }] : []),
          { type: 'note', text: MARGIN_NOTE },
        ],
      },
      summary: `${headline}. ${sub}.`,
      sources: [SOURCE.var],
      pills: [`/margincheck 2 ${sym}`, `/riskflags ${sym}`, `/volatility ${sym}`, '/varmargin'],
      _dataDate: file.dates.var,
      symbols: [sym],
    };
  }
  const bins = Array.from({ length: 10 }, (_, i) => ({ x0: i * 10, x1: (i + 1) * 10, count: sorted.filter((v) => v >= i * 10 && (v < (i + 1) * 10 || (i === 9 && v === 100))).length, tail: i >= 5 }));
  const busy = rows.filter((r) => (quoteOf(r.sym, ctx)?.turnoverCr || 0) >= 5).sort((a, b) => b.allMargin - a.allMargin || (quoteOf(b.sym, ctx)!.turnoverCr - quoteOf(a.sym, ctx)!.turnoverCr));
  const full = sorted.filter((v) => v === 100).length;
  const headline = rows.length ? `The middle stock${whose(ask)} needs ${level(usual)} of a trade up front` : `No margin is known for the stocks${whose(ask)}`;
  const sub = `${count(full)} of ${count(rows.length)} stocks must be paid in full, by NSE Clearing's file of ${day}`;
  return {
    card: {
      kicker: `Margin to trade a share · ${day}`,
      accent: 'saffron',
      headline,
      sub,
      blocks: [
        ...leftOut(ask, q),
        ...(rows.length ? [{ type: 'viz' as const, viz: 'histogram', height: 200, data: { xLabel: 'Paid up front, % of a trade', yLabel: 'Stocks', xUnit: '%', countLabel: 'stocks', bins, markers: [{ x: r2(usual), label: `Middle ${level(usual)}` }] }, caption: 'How many stocks need how much up front. Shaded: half of the trade or more.' }] : []),
        ...(busy.length ? [
          { type: 'viz' as const, viz: 'netbars', height: 260, data: { unit: '%', horizontal: true, color: 'saffron', yLabel: 'Stock', xLabel: 'Paid up front, % of a trade', items: busy.slice(0, 10).map((r) => ({ label: r.sym, value: r2(r.allMargin), note: stockName(r.sym, ctx) })) }, caption: `The highest margins among the ${count(busy.length)} stocks with ₹5 Cr or more traded on ${niceDate(ctx.panel.asOf)}.` },
          { type: 'table' as const, title: 'Highest among the much traded', headers: ['Stock', 'Up front', 'For swings', 'Day'], rows: busy.slice(0, 10).map((r) => { const chg = quoteOf(r.sym, ctx)!.chg; return { cells: [r.sym, level(r.allMargin), level(r.varMargin), pct(chg, 2)], tones: ['', 'warn', '', toneOf(chg)], action: `/varmargin ${r.sym}` }; }) },
        ] : []),
        { type: 'note', text: MARGIN_NOTE },
      ],
    },
    summary: `${headline}. ${sub}.`,
    sources: [SOURCE.var],
    _dataDate: file.dates.var,
    pills,
    symbols: busy.slice(0, 6).map((r) => r.sym),
  };
}

// ─── /shorts ────────────────────────────────────────────────────────────────

const SHORT_NOTE = 'Selling short is selling shares one does not own, to buy them back later, which pays when the price falls. NSE lists the sales that brokers reported to it, on the next trading day. Bets on a fall made with futures and options are not in it.';

async function shortsCard(q: Question): Promise<CardPayload> {
  const { ctx } = q;
  const [file, days] = await Promise.all([stockFacts(buildTag(ctx)), marketDays(buildTag(ctx))]);
  const pills = ['/partoi', '/borrowed', '/delivery SBIN', '/foban'];
  if (!file?.dates.short || !days) return notInYet(q, { kicker: 'Shares sold short', list: "NSE's list of shares sold short", so: 'Which shares were sold short is not known here', note: SHORT_NOTE, pills, source: 'NSE short selling' });
  const ask = askOf(q, WORDS);
  const day = niceDate(file.dates.short);
  const rows = rowsOf(file, ask).filter((r) => r.soldShort).map((r) => { const u = quoteOf(r.sym, ctx); return { sym: r.sym, n: r.soldShort!, value: u ? (r.soldShort! * u.close) / 1e7 : null }; }).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const sum = rows.reduce((a, r) => a + (r.value ?? 0), 0);
  const money = (v: number | null) => shortInr(v == null ? null : v * 1e7);
  const close = niceDate(ctx.panel.asOf);
  const mine = ask.stocks.length === 1 ? ask.stocks[0] : null;
  const own = mine ? rows.find((r) => r.sym === mine) : null;
  const headline = mine ? (own ? `${plural(own.n, 'share')} of ${stockName(mine, ctx)} ${own.n === 1 ? 'was' : 'were'} sold short on ${day}` : `No short sale of ${stockName(mine, ctx)} was reported for ${day}`) : rows.length ? `Shares of ${plural(rows.length, 'stock')}${whose(ask)} were sold short on ${day}, worth about ${money(sum)}` : `No short sale${whose(ask)} was reported for ${day}`;
  const past = days.dates.flatMap((d, i) => (days.soldShort?.[i] == null ? [] : [{ d, n: days.soldShort[i]! }])).slice(-60);
  const sub = mine ? (own ? `About ${money(own.value)} at the close of ${close}. In all, ${plural(rows.length, 'stock')} on the list` : `The list of that day names ${plural(rows.length, 'stock')}`) : `The money is shares times the close of ${close}${rows[0]?.value ? `. Most in ${rows[0].sym}, ${money(rows[0].value)}` : ''}`;
  return {
    card: {
      kicker: `Shares sold short · ${day}`,
      accent: 'saffron',
      headline,
      sub,
      blocks: [
        ...leftOut(ask, q),
        ...(past.length > 1 && !mine && !ask.members ? [{ type: 'viz' as const, viz: 'combo', height: 180, data: { unit: 'lakh', bars: ['Shares sold short'], barColors: ['saffron'], yLabel: 'Shares, lakh', xLabel: 'Session', labels: 'none', items: past.map((p) => ({ label: niceDate(p.d).replace(/ \d{4}$/, ''), bars: [r2(p.n / 1e5)] })) }, caption: `Shares sold short in all of NSE, session by session since ${niceDate(past[0].d)}.` }] : []),
        ...(rows.length > 2 && !mine ? [{ type: 'viz' as const, viz: 'netbars', height: 250, data: { unit: '₹ Cr', horizontal: true, color: 'saffron', yLabel: 'Stock', xLabel: 'Sold short, ₹ Cr', items: rows.filter((r) => r.value).slice(0, 10).map((r) => ({ label: r.sym, value: r2(r.value!), note: plural(r.n, 'share') })) }, caption: `The most money sold short by stock on ${day}.` }] : []),
        ...(rows.length ? [{ type: 'table' as const, title: `By stock: ${firstOf(Math.min(10, rows.length), rows.length)}, most money first`, headers: ['Stock', 'Shares', 'Worth'], rows: rows.slice(0, 10).map((r) => ({ cells: [r.sym, count(r.n), money(r.value)], action: `/shorts ${r.sym}`, highlight: r.sym === mine })) }] : []),
        { type: 'note', text: SHORT_NOTE },
      ],
    },
    summary: `${headline}. ${sub}.`,
    sources: [SOURCE.short],
    pills: mine ? pills.map((p) => p.replace('SBIN', mine)) : pills,
    _dataDate: file.dates.short,
    symbols: mine ? [mine] : rows.slice(0, 6).map((r) => r.sym),
    ...(rows.length ? {} : { nothingToday: true }),
  };
}

export const SURVEIL_CARDS: Cards = { asmmap: watchCard, gsmlist: watchCard, survmix: mixCard, riskflags: riskFlagsCard, varmargin: varMarginCard, shorts: shortsCard, bandchanges: (q) => bandChangesCard(q.arg, q.ctx) };
