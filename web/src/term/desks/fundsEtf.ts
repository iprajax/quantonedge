/** Exchange-traded funds, sovereign gold bonds, gold and silver, at exchange closing prices. */
import { outsideCallsAllowed } from '../../core/marketRefresher';
import type { CardBlock, CardPayload, UniverseStock } from '../../types';
import { inr, level, num, pct, r2, r4, toneOf } from '../format';
import { count, crore, cutPeriod, daysBetween, indexSnap, loadHistory, niceDate, note, plural, seriesOf, snapOf, type Snap } from '../kit';
import { spanStart } from '../quantMath';
import { recordedCharts } from '../recorded';
import type { RunContext } from '../terminalEngine';
import { askMfapi, loadNavs, monthsEarlier, onOrBefore, schemesOf, wordsOf, type Scheme } from './fundsNav';
import { chart, inSpan, oneLine, periodTyped, startsNote, unread, yearTyped } from './fundsShared';

const SOURCE = 'NSE and BSE closing prices';

// ─── What an ETF holds ──────────────────────────────────────────────────────

type Holds = 'Overnight cash' | 'Gold' | 'Silver' | 'Government bonds' | 'Overseas shares' | 'Indian shares';
const inText = (h: Holds) => (h === 'Indian shares' ? h : h.toLowerCase());
/** Read from the ETF's name, which SEBI makes say what the fund follows. The first match counts. */
const HOLDS: [Holds, RegExp][] = [
  ['Overnight cash', /liquid|1d rate|overnight/i],
  ['Gold', /\bgold\b/i],
  ['Silver', /\bsilver\b/i],
  ['Overseas shares', /nasdaq|nyse|s&p 500|hang ?seng/i],
  ['Government bonds', /g-?\s?sec\b|gilt|bond/i],
];
const SAID: [Holds[], RegExp][] = [
  [['Gold', 'Silver'], /^(?:commodity|commodities|metals?)$/i],
  [['Government bonds', 'Overnight cash'], /^debt$/i],
  [['Government bonds'], /^(?:bonds?|g-?secs?|government bonds?)$/i],
  [['Overseas shares'], /^(?:global|overseas|foreign|international|us)$/i],
  [['Indian shares'], /^(?:equity|shares|stocks?)$/i],
  [['Overnight cash'], /^(?:cash|liquid|overnight)$/i],
];
const HOUSES = /\b(?:nippon india|sbi|hdfc|icici prudential|kotak|uti|axis|mirae asset|motilal oswal|aditya birla sun life|dsp|edelweiss|zerodha case|groww|tata|bandhan|lic mf|invesco india|baroda bnp paribas|angel one|360 one|quantum|quant|union|bajaj finserv|shriram|choice|hsbc|the wealth company)\b/gi;

export interface Etf {
  row: UniverseStock;
  holds: Holds;
  /** The index or metal it follows: "Nifty PSU Bank". */
  follows: string;
}

const etfCache = new WeakMap<UniverseStock[], Etf[]>();

/** Every ETF that traded on NSE in the last session, most traded first. */
export function etfsOf(ctx: RunContext): Etf[] {
  const list = ctx.universe?.list;
  if (!list) return [];
  let all = etfCache.get(list);
  if (!all) {
    all = list
      .filter((u) => u.fund && u.ex !== 'BSE' && u.vol > 0)
      .map((row) => {
        const holds = HOLDS.find(([, re]) => re.test(row.name))?.[0] ?? 'Indian shares';
        const index = row.name.replace(HOUSES, ' ').replace(/\b(?:etf|bees|exchange traded fund|scheme|growth|idcw|junior|mutual fund)\b/gi, ' ').replace(/([a-z])(\d)/gi, '$1 $2').replace(/NIFTY/g, 'Nifty').replace(/[\s-]+/g, ' ').trim();
        return { row, holds, follows: holds === 'Gold' || holds === 'Silver' || holds === 'Overnight cash' ? holds : index || row.sym };
      })
      .sort((a, b) => b.row.valCr - a.row.valCr);
    etfCache.set(list, all);
  }
  return all;
}

/** The ETFs for the words typed: a code, a kind such as "gold" or "debt", or words of the name. A name with the words side by side wins over one with them apart. */
function pickEtfs(typed: string, ctx: RunContext): Etf[] {
  const all = etfsOf(ctx);
  const text = typed.trim();
  const code = all.filter((e) => e.row.sym === text.toUpperCase());
  const kind = SAID.find(([, re]) => re.test(text))?.[0];
  if (!text || code.length) return text ? code : all;
  if (kind) return all.filter((e) => kind.includes(e.holds));
  const words = wordsOf(text).filter((w) => w !== 'etf' && w !== 'etfs');
  if (!words.length) return all;
  const named = all.map((e) => ({ e, name: wordsOf(`${e.row.name} ${e.follows}`) }));
  const phrase = named.filter(({ name }) => ` ${name.join(' ')} `.includes(` ${words.join(' ')} `));
  return (phrase.length ? phrase : named.filter(({ name }) => words.every((w) => name.includes(w)))).map(({ e }) => e);
}

const noDirectory = (): CardPayload => ({ error: 'The list of every traded ETF and bond did not load.', fix: 'Try /sync, or come back in a minute.' });

const card = (c: NonNullable<CardPayload['card']>, pills: string[], date: string, sources = [SOURCE]): CardPayload => ({ card: c, summary: `${c.headline}${c.headline?.endsWith('?') ? '' : '.'} ${c.sub || ''}`.trim(), sources, pills, _dataDate: date });

const noMatch = (id: string, typed: string, ctx: RunContext): CardPayload =>
  card(
    {
      kicker: 'ETFs on NSE',
      accent: 'saffron',
      headline: `No ETF that traded on ${niceDate(ctx.universe!.asOf)} matches "${typed.trim()}"`,
      sub: 'Type a code such as NIFTYBEES, or what it follows, such as gold, silver, nifty bank or nasdaq.',
      tone: 'warn',
      blocks: [],
    },
    [`/${id}`, `/${id} gold`, `/${id} nifty bank`, `/amfi ${typed.trim()}`],
    ctx.universe!.asOf,
  );

const openEtf = (sym: string) => `/chart ${sym}`;

// ─── Price tables ───────────────────────────────────────────────────────────

const priceTable = (title: string, list: Etf[]): CardBlock => ({
  type: 'table',
  title,
  headers: ['ETF', 'Follows', 'Price', 'Day', '₹ Cr'],
  rows: list.map(({ row, follows }) => ({ cells: [row.sym, follows, inr(row.close), pct(row.chg, 2), num(row.valCr)], tones: ['', '', '', toneOf(row.chg), ''], action: openEtf(row.sym) })),
});

const tradedBars = (list: Etf[]): CardBlock =>
  chart(
    'netbars',
    70 + 20 * list.length,
    { unit: '₹ Cr', horizontal: true, color: 'blue', yLabel: 'ETF', xLabel: 'Traded value (₹ Cr)', items: list.map(({ row }) => ({ label: row.sym, value: row.valCr, note: `${row.name}<br>${inr(row.close)}, ${pct(row.chg, 2)} on the day` })) },
    'Value traded in the session, in ₹ crore. Tap a bar for the full name.',
  );

const totalOf = (list: Etf[]) => list.reduce((a, e) => a + e.row.valCr, 0);

function etfsCard(arg: string, ctx: RunContext): CardPayload {
  const list = pickEtfs(arg, ctx);
  if (!list.length) return noMatch('etfs', arg, ctx);
  const day = niceDate(ctx.universe!.asOf);
  const typed = arg.trim();
  const shown = list.slice(0, 15);
  const top = list[0].row;
  const other = typed ? null : list.find((e) => e.holds !== 'Overnight cash')?.row;
  const rose = list.filter((e) => e.row.chg > 0).length;
  const fell = list.filter((e) => e.row.chg < 0).length;
  return card(
    {
      kicker: `ETFs on NSE${typed ? ` · ${typed}` : ''} · close of ${day}`,
      accent: 'blue',
      headline: list.length === 1 ? `${top.sym} closed at ${inr(top.close)} (${pct(top.chg, 2)}) on ${day}` : `${top.sym} was the most traded of ${count(list.length)} ${typed ? `"${typed}" ETFs` : 'ETFs'} on ${day}: ${crore(top.valCr)}`,
      sub: list.length === 1
        ? `${top.name}. ${crore(top.valCr)} traded.`
        : `${other ? `It holds overnight loans, a place to keep cash. Apart from those, ${other.sym} led with ${crore(other.valCr)}. ` : `It closed at ${inr(top.close)}, ${pct(top.chg, 2)} on the day. `}${count(rose)} rose and ${count(fell)} fell.`,
      tone: '',
      blocks: [
        ...(list.length > 1 ? [tradedBars(list.slice(0, 10))] : []),
        priceTable(list.length > shown.length ? `${shown.length} most traded of ${count(list.length)}` : `${plural(list.length, 'ETF')}, most traded first`, shown),
        note('An ETF is a fund you buy and sell like a share. Few trades make it harder to get a price close to what the fund holds.'),
      ],
    },
    list.length === 1 ? [openEtf(top.sym), `/etftrack ${top.sym}`, '/etfs'] : [`/etftrack ${(other ?? top).sym}`, '/etfs gold', '/etfs nifty 50', '/etfmap'],
    ctx.universe!.asOf,
  );
}

/** One-year change of what an ETF follows: the index itself, or the largest gold or silver ETF. */
function yearOf(e: Etf, ctx: RunContext): number | null {
  if (e.holds === 'Gold' || e.holds === 'Silver') return snapOf(e.holds === 'Gold' ? 'GOLDBEES' : 'SILVERBEES', ctx)?.r1y ?? null;
  const key = (s: string) => s.toLowerCase().replace(/\bindex\b|[^a-z0-9]/g, '');
  const name = Object.keys(ctx.panel.indices).find((n) => key(n) === key(e.follows));
  return name ? indexSnap(name, ctx)?.r1y ?? null : null;
}

const MAPPED = 10;
/** An index name short enough for a tile on a phone: "Nifty Smallcap 250" is "Small 250". */
const onTile = (name: string) => name.replace(/^(?:Nifty|BSE) (?=[A-Z])/, '').replace(/\b(Small|Mid|Micro)cap\b/, '$1').replace(/^Nasdaq 100$/, 'Nasdaq').replace(/^Overnight cash$/, 'Cash');

function etfMap(arg: string, ctx: RunContext): CardPayload {
  const typed = arg.trim();
  const list = pickEtfs(typed, ctx);
  if (!list.length) return noMatch('etfmap', arg, ctx);
  const day = niceDate(ctx.universe!.asOf);
  const groups = new Map<string, Etf[]>();
  for (const e of list) groups.set(e.follows.toLowerCase(), [...(groups.get(e.follows.toLowerCase()) ?? []), e]);
  const rows = [...groups.values()].map((es) => ({ label: es[0].follows, holds: es[0].holds, n: es.length, cr: totalOf(es), chg: es[0].row.chg, lead: es[0].row.sym, year: yearOf(es[0], ctx) })).sort((a, b) => b.cr - a.cr);
  const total = totalOf(list);
  const kinds = [...new Set(list.map((e) => e.holds))].map((k) => ({ k, cr: totalOf(list.filter((e) => e.holds === k)) })).sort((a, b) => b.cr - a.cr);
  const years = rows.filter((r) => r.year != null).slice(0, 12).sort((a, b) => b.year! - a.year!);
  const share = (v: number) => level((v / total) * 100, 0);
  return card(
    {
      kicker: `Where ETF money traded · NSE · ${day}`,
      accent: 'blue',
      headline: `${crore(total)} traded in ${plural(list.length, typed ? `"${typed}" ETF` : 'ETF')} on ${day}, ${kinds.length > 1 ? `${share(kinds[0].cr)} of it in ${inText(kinds[0].k)} funds` : `${share(rows[0].cr)} of it following ${rows[0].label}`}`,
      sub: kinds.length > 1 ? `Then ${kinds.slice(1, 4).map((x) => `${inText(x.k)} ${crore(x.cr)}`).join(', ')}.` : `${plural(rows.length, 'different index', 'different indices')} or metals are followed.`,
      tone: '',
      blocks: [
        ...(rows.length > 2 ? [chart('treemap', 270, { items: rows.slice(0, MAPPED).map((r) => ({ label: onTile(r.label), value: r2(r.cr), change: r2(r.chg) })) }, `Tile size: value traded, drawn on a compressed scale so small ones can be seen. Colour: the day's price change of the most traded ETF on it.${rows.length > MAPPED ? ` These are the ${MAPPED} most traded; the other ${count(rows.length - MAPPED)} came to ${crore(rows.slice(MAPPED).reduce((a, r) => a + r.cr, 0))} together.` : ''}`)] : []),
        ...(years.length > 1 ? [chart('rankbars', 64 + 20 * years.length, { unit: '%', digits: 1, yLabel: 'Follows', xLabel: 'Change over one year (%)', items: years.map((r) => ({ label: r.label, value: r4(r.year!), note: `Most traded ETF on it: ${r.lead}` })) }, 'One-year change of the index itself, or of GOLDBEES and SILVERBEES for the metals. Dividends are not counted.')] : []),
        { type: 'table', title: rows.length > 15 ? `What they follow: 15 most traded of ${rows.length}` : 'What they follow', headers: ['Follows', 'ETFs', '₹ Cr', 'Day', '1 year'], rows: rows.slice(0, 15).map((r) => ({ cells: [r.label, count(r.n), num(r.cr), pct(r.chg, 2), pct(r.year)], tones: ['', '', '', toneOf(r.chg), toneOf(r.year)], action: `/etfs ${r.label === 'Overnight cash' ? 'cash' : r.label}` })) },
        note('A dash under "1 year" means a year of that index is not held here, mostly BSE and overseas ones.'),
      ],
    },
    ['/etfs', '/etfmap equity', '/etfmap commodity', '/etfpremium'],
    ctx.universe!.asOf,
  );
}

// ─── Price against NAV ──────────────────────────────────────────────────────

const sameName = (a: string, b: string) => wordsOf(a).sort().join(' ') === wordsOf(b).sort().join(' ');

/** ETFs whose NAV of the same day is in AMFI's list. Most are missing there, as they have no direct plan. */
function withNav(list: Etf[], ctx: RunContext): { e: Etf; s: Scheme; gap: number }[] {
  const schemes = schemesOf(ctx.feeds).filter((s) => s.date === ctx.universe!.asOf && /\betf\b|exchange traded/i.test(s.name) && !/fund of funds?|\bfof\b/i.test(s.name));
  return list.flatMap((e) => {
    const s = schemes.find((x) => sameName(x.name, e.row.name));
    return s ? [{ e, s, gap: (e.row.close / s.nav - 1) * 100 }] : [];
  });
}

const GAP_NOTE = 'NAV is the value of what one unit holds, worked out after the close. An ETF above it costs more than it holds, and one below it costs less.';

function etfPremium(arg: string, ctx: RunContext): CardPayload {
  const typed = arg.trim();
  const list = pickEtfs(typed, ctx);
  if (!list.length) return noMatch('etfpremium', arg, ctx);
  const rows = withNav(list, ctx);
  const day = niceDate(ctx.universe!.asOf);
  const lead = (list.find((e) => e.holds !== 'Overnight cash') ?? list[0]).row.sym;
  const many = typed ? `${plural(list.length, `"${typed}" ETF`)}` : `${count(list.length)} ETFs`;
  if (!rows.length)
    return card(
      {
        kicker: `ETF price against NAV · ${typed}`,
        accent: 'saffron',
        headline: `The NAV of ${list.length === 1 ? list[0].row.sym : `these ${many}`} is not held here, so the gap to the price cannot be shown`,
        sub: `AMFI's list on this site has only direct plans, and most ETFs have none. /etftrack looks up one ETF's NAV history.`,
        tone: 'warn',
        blocks: [priceTable(`Prices at the close of ${day}`, list.slice(0, 8))],
      },
      [`/etftrack ${lead}`, '/etfpremium', `/etfs ${typed}`],
      ctx.universe!.asOf,
    );
  const sorted = [...rows].sort((a, b) => b.gap - a.gap);
  const mid = sorted[Math.floor(sorted.length / 2)].gap;
  const wide = rows.reduce((a, b) => (Math.abs(b.gap) > Math.abs(a.gap) ? b : a));
  const shown = sorted.length > 16 ? [...sorted.slice(0, 11), ...sorted.slice(-5)] : sorted;
  const where = (g: number) => `${level(Math.abs(g), 2)} ${g >= 0 ? 'above' : 'below'}`;
  return card(
    {
      kicker: `ETF price against NAV${typed ? ` · ${typed}` : ''} · ${day}`,
      accent: 'blue',
      headline: rows.length === 1 ? `${wide.e.row.sym} closed ${where(wide.gap)} its NAV on ${day}` : `The middle ETF closed ${where(mid)} its NAV on ${day}; ${wide.e.row.sym} was furthest, ${where(wide.gap)}`,
      sub: `Based on the ${plural(rows.length, 'ETF')} whose NAV of that day is held, out of ${many} that traded. The largest ETFs are not among them.`,
      tone: '',
      blocks: [
        ...(rows.length > 1 ? [chart('rankbars', 64 + 20 * shown.length, { unit: '%', digits: 2, yLabel: 'ETF', xLabel: 'Close against NAV (%)', ref: { value: r4(mid), label: `Middle ${pct(mid, 2)}` }, items: shown.map((r) => ({ label: r.e.row.sym, value: r4(r.gap), color: r.gap >= 0 ? 'saffron' : 'blue', note: `Close ${inr(r.e.row.close)}, NAV ${inr(r.s.nav)}, ${crore(r.e.row.valCr)} traded` })) }, `Right of zero closed above its NAV, left of it below.${sorted.length > shown.length ? ` The ${shown.length} ends of ${sorted.length}.` : ''}`)] : []),
        { type: 'table', title: rows.length > 15 ? `15 most traded of ${rows.length}` : 'Price and NAV', headers: ['ETF', 'Close', 'NAV', 'Gap', '₹ Cr'], rows: rows.slice(0, 15).map((r) => ({ cells: [r.e.row.sym, inr(r.e.row.close), inr(r.s.nav), pct(r.gap, 2), num(r.e.row.valCr)], action: openEtf(r.e.row.sym) })) },
        note(`${GAP_NOTE} The gap is often widest where little is traded. For a large ETF, /etftrack looks up its NAV history.`),
      ],
    },
    [`/etftrack ${lead}`, '/etfpremium gold', '/etfpremium silver', '/etfs'],
    ctx.universe!.asOf,
    [SOURCE, 'AMFI daily NAV list'],
  );
}

/** The fund's number at AMFI: from the site's list, or by searching mfapi.in for the ETF's own name. */
async function schemeCodes(e: Etf, ctx: RunContext): Promise<string[]> {
  const own = schemesOf(ctx.feeds).find((s) => sameName(s.name, e.row.name));
  if (own) return [own.code];
  if (!outsideCallsAllowed()) return [];
  const found = (await askMfapi(`search?q=${encodeURIComponent(e.row.name)}`)) as { schemeCode: number; schemeName: string }[] | null;
  return (found || []).filter((s) => sameName(s.schemeName.replace(/\b(?:regular|idcw)\b/gi, ' '), e.row.name)).map((s) => String(s.schemeCode)).slice(0, 3);
}

async function etfTrack(arg: string, ctx: RunContext): Promise<CardPayload> {
  const typed = arg.trim();
  const list = typed ? pickEtfs(typed, ctx) : [];
  if (!list.length && typed) return noMatch('etftrack', arg, ctx);
  if (!list.length) return card({ kicker: 'ETF price against NAV over a year', accent: 'blue', headline: 'Which ETF?', sub: 'Type its code after /etftrack, such as /etftrack NIFTYBEES.', tone: '', blocks: [] }, ['/etftrack NIFTYBEES', '/etftrack GOLDBEES', '/etfs'], ctx.universe!.asOf);
  const e = list[0];
  const { sym, name } = e.row;
  const also = list.length > 1 ? [note(`${count(list.length)} ETFs match "${typed}". This is the most traded of them.`)] : [];
  const [codes] = await Promise.all([schemeCodes(e, ctx), loadHistory(sym, ctx)]);
  const prices = seriesOf(ctx.panel, sym);
  const from = monthsEarlier(ctx.panel.asOf, 12);
  const at = new Map(prices?.dates.map((d, i) => [d, prices.close[i]]) ?? []);
  let days: { t: string; nav: number; close: number; gap: number }[] = [];
  for (const code of codes) {
    const h = await loadNavs(code, null);
    days = (h?.dates ?? []).flatMap((t, i) => (t >= from && at.has(t) ? [{ t, nav: h!.nav[i], close: at.get(t)!, gap: (at.get(t)! / h!.nav[i] - 1) * 100 }] : []));
    // A scheme with a like name but another unit size would sit far from the price on every day.
    if (days.length > 1 && Math.abs(days[days.length - 1].gap) < 15) break;
    days = [];
  }
  if (days.length < 2) {
    const off = !outsideCallsAllowed();
    return card(
      {
        kicker: `${sym} · price against NAV`,
        accent: 'saffron',
        headline: `The NAV history of ${sym} ${off ? 'is switched off' : 'did not load'}, so its gap to the price cannot be shown`,
        sub: `It closed at ${inr(e.row.close)} on ${niceDate(ctx.universe!.asOf)} (${pct(e.row.chg, 2)}). NAVs come from mfapi.in when this card is opened, ${off ? 'and outside services are off. Type /web on to allow them' : 'which did not answer or does not have this ETF. Try again in a moment'}.`,
        tone: 'warn',
        blocks: also,
      },
      [`/chart ${sym}`, '/etfpremium', ...(off ? ['/web on'] : [`/etftrack ${sym}`])],
      ctx.universe!.asOf,
    );
  }
  const now = days[days.length - 1];
  const gaps = days.map((d) => d.gap).sort((a, b) => a - b);
  const mid = gaps[Math.floor(gaps.length / 2)];
  const high = days.reduce((a, b) => (b.gap > a.gap ? b : a));
  const low = days.reduce((a, b) => (b.gap < a.gap ? b : a));
  const grew = (k: 'nav' | 'close') => (now[k] / days[0][k] - 1) * 100;
  const side = (g: number, nav = 'it') => (Math.abs(g) < 0.005 ? `level with ${nav}` : `${level(Math.abs(g), 2)} ${g >= 0 ? 'above' : 'below'} ${nav}`);
  return {
    ...card(
      {
        kicker: `${sym} · price against NAV · ${niceDate(days[0].t)} to ${niceDate(now.t)}`,
        accent: 'blue',
        headline: `${sym} usually closed ${side(mid, 'its NAV')} over the past year, and ${side(now.gap)} on ${niceDate(now.t)}`,
        sub: `${name}. It closed above its NAV on ${count(days.filter((d) => r2(d.gap) > 0).length)} of ${count(days.length)} days; the gap ran from ${pct(low.gap, 2)} to ${pct(high.gap, 2)}.`,
        tone: '',
        blocks: [
          chart('balance', 220, { x: 'date', unit: 'nav', xLabel: 'Date', yLabel: '₹ a unit', series: [{ name: 'NAV', color: 'blue', points: days.map((d) => [d.t, d.nav]) }, { name: 'Closing price', color: 'saffron', points: days.map((d) => [d.t, d.close]) }] }, `NAV and closing price on the ${count(days.length)} days that have both.`),
          chart('premium', 200, { t: days.map((d) => d.t), v: days.map((d) => r2(d.gap)), median: r2(mid), yLabel: 'Close against NAV (%)', xLabel: 'Date', above: 'above NAV', below: 'below' }, 'Closing price against that day\'s NAV. Dashed line: the middle day.'),
          {
            type: 'table',
            title: 'Gap to NAV',
            headers: ['Measure', 'Gap', 'Day'],
            rows: [
              { cells: ['Latest', pct(now.gap, 2), niceDate(now.t)], highlight: true },
              { cells: ['Middle day', pct(mid, 2), '—'] },
              { cells: ['Furthest above', pct(high.gap, 2), niceDate(high.t)] },
              { cells: ['Furthest below', pct(low.gap, 2), niceDate(low.t)] },
            ],
          },
          note(`Over this time the NAV changed ${pct(grew('nav'))} and the price ${pct(grew('close'))}. ${GAP_NOTE}${now.t < ctx.panel.asOf ? ` mfapi.in has NAVs up to ${niceDate(now.t)}; the last close is ${inr(e.row.close)} on ${niceDate(ctx.universe!.asOf)}.` : ''}`),
          ...also,
        ],
      },
      [`/chart ${sym}`, '/etfpremium', `/etfs ${e.follows === 'Overnight cash' ? 'cash' : e.follows}`],
      now.t,
      ['mfapi.in (AMFI NAV history)', SOURCE],
    ),
    _liveSync: true,
  };
}

// ─── Sovereign gold bonds ───────────────────────────────────────────────────

const MONTH_OF: Record<string, number> = { JAN: 1, FEB: 2, MAR: 3, MR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, OC: 10, NOV: 11, NV: 11, N: 11, DEC: 12, DE: 12, DC: 12 };

interface Bond {
  row: UniverseStock;
  /** "2031-12", read from the code. */
  month: string | null;
  years: number | null;
}

function bondsOf(ctx: RunContext): Bond[] {
  return (ctx.universe?.list ?? [])
    .filter((u) => /^SGB[A-Z]/.test(u.sym) && u.vol > 0)
    .sort((a, b) => b.close * b.vol - a.close * a.vol)
    .map((row) => {
      const m = /^SGB([A-Z]{1,3}?)(\d\d)[IVX]*$/.exec(row.sym);
      const no = m && MONTH_OF[m[1]];
      const month = no ? `20${m[2]}-${String(no).padStart(2, '0')}` : null;
      return { row, month, years: month ? daysBetween(ctx.universe!.asOf, `${month}-15`) / 365.25 : null };
    });
}

const monthName = (m: string | null) => (m ? niceDate(`${m}-01`).replace(/^\d+ /, '') : '—');
const BOND_NOTE = 'One bond is one gram of gold, repaid by the government at the gold price of the day it matures. It also pays 2.5% a year on its issue price. Issue prices are not held here, so neither the gain since issue nor the interest yield can be shown.';

const bondTable = (title: string, list: Bond[]): CardBlock => ({
  type: 'table',
  title,
  headers: ['Bond', 'Matures', 'Price', 'Day', 'Units'],
  rows: list.map(({ row, month }) => ({ cells: [row.sym, oneLine(monthName(month)), inr(row.close), pct(row.chg, 2), count(row.vol)], tones: ['', '', '', toneOf(row.chg), ''] })),
});

function sgbCard(arg: string, ctx: RunContext): CardPayload {
  const all = bondsOf(ctx);
  const word = arg.trim().toUpperCase().replace(/\s+/g, '');
  const list = word ? all.filter((b) => b.row.sym.includes(word) || monthName(b.month).toUpperCase().replace(' ', '').includes(word)) : all;
  const date = ctx.universe!.bseDate || ctx.universe!.asOf;
  const day = niceDate(date);
  if (!all.length) return card({ kicker: 'Sovereign gold bonds', accent: 'saffron', headline: `No sovereign gold bond traded on ${day}`, sub: 'Gold ETFs trade every day.', tone: 'warn', blocks: [] }, ['/etfs gold', '/gold'], date);
  const rows = list.length ? list : all;
  const top = rows[0];
  const shown = rows.slice(0, 10);
  return card(
    {
      kicker: `Sovereign gold bonds · BSE close of ${day}`,
      accent: 'saffron',
      headline: rows.length === 1 ? `${top.row.sym} closed at ${inr(top.row.close)} (${pct(top.row.chg, 2)}) on ${day}` : `${top.row.sym}, the most traded gold bond, closed at ${inr(top.row.close)} (${pct(top.row.chg, 2)}) on ${day}`,
      sub: `Each bond is one gram of gold. ${plural(all.length, 'series', 'series')} traded, from ${inr(Math.min(...all.map((b) => b.row.close)))} to ${inr(Math.max(...all.map((b) => b.row.close)))}.`,
      tone: toneOf(top.row.chg),
      blocks: [
        ...(rows.length > 1 ? [chart('netbars', 70 + 20 * shown.length, { unit: 'units', horizontal: true, color: 'saffron', yLabel: 'Bond', xLabel: 'Units traded', items: shown.map((b) => ({ label: b.row.sym, value: b.row.vol, note: `${inr(b.row.close)}, matures ${monthName(b.month)}` })) }, 'Units traded in the session, one gram each. With so few trades, a price can be some way off the last one.')] : []),
        bondTable(rows.length > 1 ? `All ${count(rows.length)} that traded, by value` : 'Price', rows),
        note(BOND_NOTE),
        ...(word && !list.length ? unread([arg]) : []),
      ],
    },
    ['/sgbmap', '/etfs gold', '/gold'],
    date,
    ['BSE closing prices'],
  );
}

function sgbMap(arg: string, ctx: RunContext): CardPayload {
  const all = bondsOf(ctx).filter((b): b is Bond & { years: number } => b.years != null);
  const date = ctx.universe!.bseDate || ctx.universe!.asOf;
  if (all.length < 3) return sgbCard('', ctx);
  const mid = [...all].map((b) => b.row.close).sort((a, b) => a - b)[Math.floor(all.length / 2)];
  const against = (b: Bond) => (b.row.close / mid - 1) * 100;
  const cheap = all.reduce((a, b) => (b.row.close < a.row.close ? b : a));
  const dear = all.reduce((a, b) => (b.row.close > a.row.close ? b : a));
  const sorted = [...all].sort((a, b) => a.years - b.years);
  return card(
    {
      kicker: `Gold bonds by price and time left · BSE close of ${niceDate(date)}`,
      accent: 'saffron',
      headline: `The same gram of gold costs ${inr(cheap.row.close)} in ${cheap.row.sym} and ${inr(dear.row.close)} in ${dear.row.sym}, on ${niceDate(date)}`,
      sub: `${plural(all.length, 'series', 'series')} traded; the middle price is ${inr(mid)}. Today's gold price is not held here, so the bonds are compared with each other and not with gold.`,
      tone: '',
      blocks: [
        chart('scatter', 260, { xLabel: 'Years until it matures', yLabel: 'Price of one bond (₹)', xShort: 'Years left', yShort: 'Price', xUnit: '', yUnit: '', xZero: false, sizeLabel: 'Bubble = units traded', refs: [{ axis: 'y', value: mid, label: `Middle ${inr(Math.round(mid))}` }], points: all.map((b) => ({ label: b.row.sym.slice(3), x: r2(b.years), y: b.row.close, size: b.row.vol, color: 'saffron', note: `${pct(against(b))} against the middle price, matures ${monthName(b.month)}` })) }, 'Each bubble is one series. All are repaid at the same gold price on the day they mature; a longer life means more years of interest.'),
        { type: 'table', title: 'Soonest to mature first', headers: ['Bond', 'Matures', 'Price', 'Against middle', 'Units'], rows: sorted.map((b) => ({ cells: [b.row.sym, oneLine(monthName(b.month)), inr(b.row.close), pct(against(b)), count(b.row.vol)] })) },
        note(`${BOND_NOTE} A bond that few people trade can sit at an odd price.`),
        ...(arg.trim() ? unread([arg]) : []),
      ],
    },
    ['/sgb', '/etfs gold', '/gold'],
    date,
    ['BSE closing prices'],
  );
}

// ─── Gold and silver ────────────────────────────────────────────────────────

/** The last value and day of the first line in a recorded chart. */
async function lastRecorded(id: string, viz: string, ctx: RunContext): Promise<{ value: number; date: string } | null> {
  const block = (await recordedCharts(id, '', ctx)).find((b) => b.type === 'viz' && b.viz === viz);
  const d = (block?.type === 'viz' ? block.data : null) as { t?: string[]; price?: number[]; items?: { t: string[]; v: number[] }[] } | null;
  const [t, v] = [d?.items?.[0]?.t ?? d?.t, d?.items?.[0]?.v ?? d?.price];
  return t?.length && v?.length ? { value: v[v.length - 1], date: t[t.length - 1] } : null;
}

const yearLine = (sym: string, ctx: RunContext): { dates: string[]; close: number[] } | null => {
  const s = seriesOf(ctx.panel, sym);
  const at = s && (spanStart(s.dates, '1Y') ?? 0);
  return s && at != null ? { dates: s.dates.slice(at), close: s.close.slice(at) } : null;
};

export const overYear = (s: Snap) => (s.r1y != null ? `${pct(s.r1y)} over one year` : `${pct(s.sinceReturn)} since ${niceDate(s.since)}`);

async function goldCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const bees = snapOf('GOLDBEES', ctx)!;
  const line = yearLine('GOLDBEES', ctx)!;
  const last = await lastRecorded('gold', 'sparkgrid', ctx);
  const gold = etfsOf(ctx).filter((e) => e.holds === 'Gold');
  const bonds = bondsOf(ctx);
  return card(
    {
      kicker: `Gold · close of ${niceDate(bees.date)}`,
      accent: 'saffron',
      headline: `The gold price per 10 grams is not held for today. GOLDBEES, a fund that holds gold, closed at ${inr(bees.last)} on ${niceDate(bees.date)} (${pct(bees.r1d, 2)})`,
      sub: `That is ${overYear(bees)}.${last ? ` The last price recorded here was ${inr(Math.round(last.value))} per 10 grams on ${niceDate(last.date)}, before import duty and GST.` : ''}`,
      tone: toneOf(bees.r1d),
      blocks: [
        chart('sparkgrid', 190, { cols: 1, yLabel: 'GOLDBEES close (₹)', xLabel: 'Date', items: [{ label: 'GOLDBEES', t: line.dates, v: line.close, digits: 2, prefix: '₹', change: r2(bees.r1y ?? bees.sinceReturn ?? 0), changeLabel: '1 year', color: 'saffron' }] }, `Every close from ${niceDate(line.dates[0])} to ${niceDate(bees.date)}. It follows the gold price in rupees, less the fund's costs.`),
        ...(gold.length ? [priceTable(gold.length > 8 ? `8 most traded of ${gold.length} gold ETFs` : 'Gold ETFs', gold.slice(0, 8))] : []),
        ...(bonds.length ? [bondTable(`5 most traded of ${bonds.length} gold bonds, one gram each`, bonds.slice(0, 5))] : []),
        note('ETF units hold different amounts of gold, so their prices cannot be compared with each other; their changes can. A jeweller\'s price also has GST and making charges.'),
        ...unread([arg.replace(/\b(?:10\s*(?:g|gms?|grams?)|price|rate|today|tola|sona|24\s*(?:k|carat|karat))\b/gi, ' ').trim()]),
      ],
    },
    ['/goldsilver', '/goldinr', '/sgb', '/etfs gold'],
    bees.date,
  );
}

async function goldSilver(arg: string, ctx: RunContext): Promise<CardPayload> {
  const [g, s] = [snapOf('GOLDBEES', ctx)!, snapOf('SILVERBEES', ctx)!];
  const [gl, sl] = [seriesOf(ctx.panel, 'GOLDBEES')!, seriesOf(ctx.panel, 'SILVERBEES')!];
  const silver = new Map(sl.dates.map((d, i) => [d, sl.close[i]]));
  const held = gl.dates.flatMap((d, i) => (silver.has(d) ? [{ d, g: gl.close[i], s: silver.get(d)! }] : []));
  const period = periodTyped(arg);
  const cut = cutPeriod(period.key, held.map((x) => x.d), held.map((x) => x.g));
  const days = held.slice(cut.start);
  const base = days[0];
  const end = days[days.length - 1];
  const [gp, sp] = [(end.g / base.g - 1) * 100, (end.s / base.s - 1) * 100];
  const last = await lastRecorded('goldsilver', 'overlay', ctx);
  const spans: [string, number | null, number | null][] = [['1 day', g.r1d, s.r1d], ['1 month', g.r1m, s.r1m], ['3 months', g.r3m, s.r3m], ['6 months', g.r6m, s.r6m], ['1 year', g.r1y, s.r1y]];
  const etfs = etfsOf(ctx).filter((e) => e.holds === 'Gold' || e.holds === 'Silver');
  return card(
    {
      kicker: `Gold against silver · ${niceDate(base.d)} to ${niceDate(g.date)}`,
      accent: 'saffron',
      headline: `Gold did ${gp >= sp ? 'better' : 'worse'} than silver ${inSpan(period.key, cut)}, to ${niceDate(end.d)}: ${pct(gp)} against ${pct(sp)}`,
      sub: `Measured by GOLDBEES and SILVERBEES, funds that hold the metals.${last ? ` How many ounces of silver one ounce of gold buys was last recorded here on ${niceDate(last.date)}: ${num(last.value, 1)}.` : ''}`,
      tone: '',
      blocks: [
        chart('multiline', 220, { t: days.map((x) => x.d), base: 100, yLabel: 'First day = 100', xLabel: 'Date', series: [{ name: 'Gold', color: 'saffron', v: days.map((x) => r2((x.g / base.g) * 100)) }, { name: 'Silver', color: 'blue', v: days.map((x) => r2((x.s / base.s) * 100)) }] }, 'Both funds set to 100 on the first day. Where the gold line is higher, gold has done better since then.'),
        { type: 'table', title: `Change to ${niceDate(g.date)}`, headers: ['Over', 'Gold', 'Silver', 'Gap'], rows: spans.map(([label, x, y]) => ({ cells: [label, pct(x), pct(y), x == null || y == null ? '—' : `${Math.abs(x - y) < 0.05 ? '' : x > y ? '+' : '−'}${Math.abs(x - y).toFixed(1)} pts`], tones: ['', toneOf(x), toneOf(y), ''] })) },
        ...(etfs.length ? [priceTable(`8 most traded of ${etfs.length} gold and silver ETFs`, etfs.slice(0, 8))] : []),
        note('Silver is also an industrial metal and usually moves more than gold, both up and down. The changes are after the funds\' costs.'),
        ...startsNote(period, cut),
        ...unread([period.unknown]),
      ],
    },
    ['/gold', '/etfs silver', '/etfs gold', '/goldinr'],
    g.date,
  );
}

function goldYears(arg: string, ctx: RunContext): CardPayload {
  const s = seriesOf(ctx.panel, 'GOLDBEES')!;
  const now = { d: s.dates[s.dates.length - 1], v: s.close[s.close.length - 1] };
  const endOf = (y: number) => {
    const at = onOrBefore(s.dates, `${y}-12-31`);
    return at == null ? null : s.close[at];
  };
  const first = Number(s.dates[0].slice(0, 4));
  const years = Array.from({ length: Number(now.d.slice(0, 4)) - first }, (_, i) => first + 1 + i).flatMap((y) => {
    const [a, b] = [endOf(y - 1), endOf(y)];
    return a && b ? [{ y, a, b, pct: (b / a - 1) * 100, running: now.d < `${y}-12-25` }] : [];
  });
  const full = years.filter((x) => !x.running);
  const typed = yearTyped(arg, full.map((x) => x.y));
  const last = full.find((x) => x.y === typed.year) ?? full[full.length - 1];
  const snap = snapOf('GOLDBEES', ctx)!;
  return card(
    {
      kicker: `Gold in rupees, year by year · GOLDBEES to ${niceDate(now.d)}`,
      accent: 'saffron',
      headline: `Gold in rupees ${last.pct >= 0 ? 'rose' : 'fell'} ${level(Math.abs(last.pct))} in ${last.y}, by the price of GOLDBEES`,
      sub: `It closed at ${inr(now.v)} on ${niceDate(now.d)}, ${overYear(snap)}. Today's dollar gold price and past USD/INR rates are not held, so how much of it came from the rupee is shown only in the recorded charts below, with their own dates.`,
      tone: toneOf(last.pct),
      blocks: [
        chart('yearbars', 200, { unit: '%', yLabel: 'Change in the year (%)', xLabel: 'Calendar year', items: full.map((x) => ({ label: String(x.y), value: r2(x.pct) })) }, 'Change of GOLDBEES from the last close of one year to the last close of the next, after the fund\'s costs.'),
        { type: 'table', title: 'GOLDBEES by calendar year', headers: ['Year', 'Start', 'End', 'Change'], rows: [...years].reverse().map((x) => ({ cells: [x.running ? `${x.y} so far` : String(x.y), inr(x.a), inr(x.b), pct(x.pct)], tones: ['', '', '', toneOf(x.pct)] })) },
        note(`Prices here start on ${niceDate(s.dates[0])}, so ${first + 1} is the first full year.`),
        ...typed.notes,
        ...unread([typed.rest]),
      ],
    },
    ['/gold', '/goldsilver', '/fx', '/sgb'],
    now.d,
  );
}

const CARDS: Record<string, (arg: string, ctx: RunContext) => CardPayload | Promise<CardPayload>> = {
  etfs: etfsCard, etfmap: etfMap, etfpremium: etfPremium, etftrack: etfTrack, sgb: sgbCard, sgbmap: sgbMap, gold: goldCard, goldsilver: goldSilver, goldinr: goldYears,
};

export async function etfCard(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  const build = CARDS[id];
  if (!build) return null;
  const needsList = id.startsWith('etf') || id.startsWith('sgb');
  return needsList && !ctx.universe ? noDirectory() : build(arg, ctx);
}
