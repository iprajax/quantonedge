/** Overseas markets and how different kinds of investment compare. What is held is worked out; the rest is the last recording, named as such. */
import type { CardBlock, CardPayload } from '../../types';
import { inr, level, num, pct, r2, toneOf } from '../format';
import { correlationOf, cutPeriod, indexSnap, loadHistory, niceDate, snapOf, subjectOf, type Snap, type Subject } from '../kit';
import { smaSeries, spanStart } from '../quantMath';
import { recordedCharts } from '../recorded';
import type { RunContext } from '../terminalEngine';
import { etfsOf, overYear } from './fundsEtf';
import { dollarOf, drawnIn } from './fundsMacro';
import { recordedDay } from './fundsPositions';
import { chart, inSpan, note, oneLine, periodTyped, startsNote, unread, yearTyped } from './fundsShared';

const PRICES = 'NSE closing prices';

// ─── Shared parts ───────────────────────────────────────────────────────────

/** A line in a recorded chart: its days and values. */
interface Line {
  label: string;
  t: string[];
  v: number[];
}
const end = <T>(v: T[]): T => v[v.length - 1];
const over = (v: number[]) => (end(v) / v[0] - 1) * 100;

interface Parts {
  kicker: string;
  headline: string;
  sub: string;
  blocks: CardBlock[];
  pills: string[];
  /** The day the card's own figures are from. */
  date: string;
  /** True when the subject's current figure is missing. */
  missing?: boolean;
  sources?: string[];
  accent?: NonNullable<CardPayload['card']>['accent'];
}

const made = (p: Parts, arg: string, recorded: CardBlock[] = []): CardPayload => {
  const day = recordedDay(recorded);
  return {
    card: {
      kicker: p.kicker,
      accent: p.accent ?? (p.missing ? 'saffron' : 'blue'),
      headline: p.headline,
      sub: p.sub,
      tone: p.missing ? 'warn' : '',
      blocks: [...p.blocks, ...(day ? [note(`The charts below were recorded on ${niceDate(day)} and are not updated here.`), ...recorded] : []), ...unread([arg])],
    },
    summary: `${p.headline}. ${p.sub}`,
    sources: p.sources ?? [PRICES],
    pills: p.pills,
    _dataDate: p.date,
  };
};

const spanTable = (title: string, first: string, rows: { label: string; s: Snap; action?: string }[]): CardBlock => ({
  type: 'table',
  title,
  headers: [first, 'Close', '1 month', '3 months', '1 year'],
  rows: rows.map(({ label, s, action }) => ({ cells: [label, `${s.isFund ? '₹' : ''}${num(s.last)}`, pct(s.r1m), pct(s.r3m), pct(s.r1y)], tones: ['', '', toneOf(s.r1m), toneOf(s.r3m), toneOf(s.r1y)], ...(action ? { action } : {}) })),
});

/** Funds on NSE that hold overseas shares: the only overseas prices that are current here. */
async function overseas(ctx: RunContext): Promise<{ label: string; s: Snap; action: string }[]> {
  const funds = etfsOf(ctx).filter((e) => e.holds === 'Overseas shares');
  await Promise.all(funds.map((e) => loadHistory(e.row.sym, ctx)));
  return funds.flatMap((e) => {
    const s = snapOf(e.row.sym, ctx);
    return s ? [{ label: e.follows, s, action: `/etftrack ${e.row.sym}` }] : [];
  });
}
const OVERSEAS_NOTE = 'These funds are priced in rupees by buyers in India, before New York opens. Their price can sit well above or below what they hold; tap one to see by how much.';

/** The recorded lines whose name was typed, or all of them, and the words that named none. */
function namedIn<T extends { label: string }>(lines: T[], arg: string, alsoCalled: Record<string, RegExp> = {}): { lines: T[]; rest: string } {
  const words = arg.toLowerCase().split(/[^a-z0-9&]+/).filter((w) => w && !/^(?:price|prices|index|indices|market|markets|today|the|of|in)$/.test(w));
  const names = (l: T, w: string) => l.label.toLowerCase().split(/[^a-z0-9&]+/).includes(w) || Boolean(alsoCalled[l.label]?.test(w));
  const hit = lines.filter((l) => words.some((w) => names(l, w)));
  return { lines: hit.length ? hit : lines, rest: words.filter((w) => !lines.some((l) => names(l, w))).join(' ') };
}

const nifty = (ctx: RunContext) => indexSnap('Nifty 50', ctx)!;
const niftyRow = (ctx: RunContext) => ({ label: 'Nifty 50', s: nifty(ctx), action: '/chart NIFTY' });

// ─── Overseas indices ───────────────────────────────────────────────────────

async function worldIndices(id: 'global' | 'globalheat', arg: string, ctx: RunContext): Promise<CardPayload> {
  const [charts, funds] = await Promise.all([recordedCharts(id, '', ctx), overseas(ctx)]);
  const day = recordedDay(charts);
  const lines = drawnIn<{ items: Line[] }>(charts, 'sparkgrid')?.items ?? [];
  const heat = drawnIn<{ cols: string[]; rows: { label: string; values: number[] }[] }>(charts, 'matrix');
  const year = heat ? heat.cols.indexOf('1Y') : -1;
  const main = ['S&P 500', 'Nasdaq', 'Nikkei 225', 'Hang Seng'];
  const asked = namedIn(lines, arg, { 'S&P 500': /^(?:us|usa|america|snp|sp500)$/, 'Dow Jones': /^(?:us|usa|america)$/, Nasdaq: /^(?:us|usa|america)$/, 'FTSE 100': /^(?:uk|britain|london)$/, DAX: /^(?:germany|europe)$/, 'Nikkei 225': /^(?:japan|tokyo)$/, 'Hang Seng': /^(?:hongkong|hong|kong)$/, Shanghai: /^china$/ });
  const NAMES: Record<string, string> = { KR: 'South Korea', JP: 'Japan', UK: 'Britain', US: 'the United States', 'US·N': 'the Nasdaq', DE: 'Germany', CN: 'China', HK: 'Hong Kong', IN: 'India' };
  const place = (r: { label: string; values: number[] }) => `${NAMES[r.label] ?? r.label} ${pct(r.values[year])}`;
  const was = lines.length
    ? (asked.lines.length < lines.length ? asked.lines : lines.filter((l) => main.includes(l.label))).map((l) => `${l.label} ${num(end(l.v))}`).join(', ')
    : heat && year >= 0 ? `over one year, ${place(heat.rows[0])} led and ${place(heat.rows[heat.rows.length - 1])} was last` : '';
  const n = nifty(ctx);
  return made(
    {
      kicker: `World stock indices · ${niceDate(n.date)}`,
      headline: 'Levels of overseas indices are not updated on this website',
      sub: `${was && day ? `Last recorded on ${niceDate(day)}: ${was}. ` : ''}Nifty 50 closed at ${num(n.last)} on ${niceDate(n.date)} (${pct(n.r1d, 2)}).`,
      missing: true,
      blocks: [
        ...(funds.length ? [spanTable('Funds on NSE that hold overseas shares', 'Follows', [niftyRow(ctx), ...funds]), note(OVERSEAS_NOTE)] : []),
      ],
      pills: [id === 'global' ? '/globalheat' : '/global', '/usindia', '/etfs nasdaq', '/chart NIFTY'],
      date: n.date,
    },
    lines.length ? asked.rest : arg,
    charts,
  );
}

/** Nifty against an overseas index over a year. */
async function indiaAgainst(id: 'usindia' | 'emvsindia', arg: string, ctx: RunContext): Promise<CardPayload> {
  const us = id === 'usindia';
  const charts = await recordedCharts(id, '', ctx);
  const day = recordedDay(charts);
  const both = drawnIn<{ series: { name: string; v: number[] }[] }>(charts, 'multiline')?.series ?? [];
  const n = nifty(ctx);
  const funds = us ? (await overseas(ctx)).filter((f) => /nasdaq|s&p|nyse/i.test(f.label)) : [];
  return made(
    {
      kicker: `Nifty 50 against ${us ? 'US shares' : 'emerging markets'} · ${niceDate(n.date)}`,
      headline: us ? 'Today\'s S&P 500 is not held on this website, so it cannot be compared with Nifty 50 to the latest close' : 'Today\'s emerging-market indices are not held on this website, so they cannot be compared with Nifty 50 to the latest close',
      sub: `${both.length === 2 && day ? `In the year to ${niceDate(day)}, the last day recorded, Nifty 50 changed ${pct(over(both[0].v))} and ${us ? 'the S&P 500' : 'the emerging-markets fund EEM'} ${pct(over(both[1].v))}, each in its own currency. ` : ''}Nifty 50 is ${overYear(n)}, to ${niceDate(n.date)}.`,
      missing: true,
      blocks: funds.length ? [spanTable('Nifty 50 and the US funds on NSE', 'Follows', [niftyRow(ctx), ...funds]), note(OVERSEAS_NOTE)] : [spanTable('Nifty 50 now', 'Index', [niftyRow(ctx)])],
      pills: us ? ['/globalheat', '/etfs nasdaq', '/etftrack MON100', '/emvsindia'] : ['/globalheat', '/usindia', '/chart NIFTY'],
      date: n.date,
    },
    arg,
    charts,
  );
}

// ─── Kinds of investment side by side ───────────────────────────────────────

interface Asset extends Subject {
  label: string;
  short: string;
  color: string;
}
const ASSETS: [string, string, string, string][] = [
  ['Nifty 50', 'Nifty 50', 'Nifty', 'blue'],
  ['Nifty Midcap 150', 'Midcap 150', 'Midcap', 'teal'],
  ['Nifty Smallcap 250', 'Smallcap 250', 'Small', 'violet'],
  ['GOLDBEES', 'Gold', 'Gold', 'saffron'],
  ['SILVERBEES', 'Silver', 'Silver', 'slate'],
  ['MON100', 'US tech', 'US', 'pink'],
  ['LIQUIDCASE', 'Overnight cash', 'Cash', 'amber'],
];
const assetNote = (ctx: RunContext) => {
  const dividends = ctx.panel.indices['Nifty 50']?.dy;
  return `Gold, silver, US tech (Nasdaq 100) and overnight cash are the funds GOLDBEES, SILVERBEES, MON100 and LIQUIDCASE, at their NSE prices. The three share indices leave out dividends${dividends ? `, now ${level(dividends)} a year for Nifty 50` : ''}. Bitcoin, crude oil and the dollar are left out: their prices are not updated here.`;
};
/** A label in the middle of a sentence. */
const mid = (label: string) => (/^(?:US|Nifty|Midcap|Smallcap)/.test(label) ? label : label.toLowerCase());

async function assetsOf(ctx: RunContext): Promise<Asset[]> {
  await loadHistory('MON100', ctx);
  return ASSETS.flatMap(([code, label, short, color]) => {
    const s = subjectOf(code, ctx);
    return s ? [{ ...s, label, short, color }] : [];
  });
}

const join = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0] ?? '');

async function assetQuilt(arg: string, ctx: RunContext): Promise<CardPayload> {
  const assets = await assetsOf(ctx);
  const { dates } = ctx.panel;
  const [first, last] = [Number(dates[0].slice(0, 4)), Number(ctx.panel.asOf.slice(0, 4))];
  const closeIn = (a: Asset, y: number) => {
    for (let i = a.series.dates.length - 1; i >= 0; i--) if (a.series.dates[i] <= `${y}-12-31`) return a.series.dates[i] >= `${y}-12-01` || y === last ? a.series.close[i] : null;
    return null;
  };
  const yearsAll = Array.from({ length: last - first }, (_, i) => first + 1 + i);
  // A year is left out until a month of it has passed: a few days say nothing.
  const begun = dates.filter((d) => d >= `${last}-01-01`).length >= 21;
  const closed = ctx.panel.asOf >= `${last}-12-31`;
  const years = yearsAll.filter((y) => y < last || closed || begun);
  const change = (a: Asset, y: number) => {
    const [x, z] = [closeIn(a, y - 1), closeIn(a, y)];
    return x && z ? (z / x - 1) * 100 : null;
  };
  const full = years.filter((y) => y < last || closed);
  const typed = yearTyped(arg, full);
  const newest = full[full.length - 1];
  const y = typed.year ?? newest;
  const ranked = assets.map((a) => ({ a, v: change(a, y) })).filter((x): x is { a: Asset; v: number } => x.v != null).sort((p, q) => q.v - p.v);
  const yearly = (a: Asset) => {
    const [x, z] = [closeIn(a, full[0] - 1), closeIn(a, newest)];
    return x && z ? ((z / x) ** (1 / full.length) - 1) * 100 : null;
  };
  const byYearly = assets.map((a) => ({ a, v: yearly(a) })).sort((p, q) => (q.v ?? -Infinity) - (p.v ?? -Infinity));
  const spot = ranked.findIndex((r) => r.a.code === 'Nifty 50') + 1;
  return made(
    {
      kicker: `Yearly returns in rupees · ${full[0]} to ${years[years.length - 1]}`,
      headline: `${ranked[0].a.label} did best in ${y} at ${pct(ranked[0].v)}, and ${mid(ranked[ranked.length - 1].a.label)} worst at ${pct(ranked[ranked.length - 1].v)}`,
      sub: `Nifty 50 came ${spot} of ${ranked.length} at ${pct(ranked[spot - 1].v)}. Over the ${full.length} full years held, ${mid(byYearly[0].a.label)} grew fastest: ${level(byYearly[0].v)} a year.`,
      blocks: [
        chart('quilt', 46 + 32 * years.length, { unit: '%', yLabel: 'Year', xLabel: 'Best → worst', focus: 0, assets: assets.map((a) => ({ name: a.label, short: a.short, color: a.color })), rows: [...years].reverse().map((yr) => ({ label: String(yr), partial: !full.includes(yr), values: assets.map((a) => { const v = change(a, yr); return v == null ? null : r2(v); }) })) }, 'Each row is one calendar year, best on the left. Faded tiles lost money. The line follows Nifty 50.'),
        { type: 'table', title: 'Change in each calendar year', headers: ['', ...full.map(String), 'A year'], rows: byYearly.map(({ a, v }) => ({ cells: [a.label, ...full.map((yr) => pct(change(a, yr))), pct(v)], tones: ['', ...full.map((yr) => toneOf(change(a, yr))), toneOf(v)] })) },
        note(`${assetNote(ctx)} Prices here start on ${niceDate(dates[0])}, so ${full[0]} is the first full year.${byYearly.some((x) => x.v == null) ? ' A dash means the fund did not exist for the whole year.' : ''}`),
        ...typed.notes,
      ],
      pills: ['/crossasset', '/assetcorr', '/goldsilver', '/etfs'],
      date: ctx.panel.asOf,
    },
    typed.rest,
  );
}

/** The closes of the past year as % change since its first day, one a week. */
function weekly(s: Subject): { t: string[]; v: number[] } {
  const at = spanStart(s.series.dates, '1Y') ?? 0;
  const [t, c] = [s.series.dates.slice(at), s.series.close.slice(at)];
  const keep = t.map((_, i) => i).filter((i) => (t.length - 1 - i) % 5 === 0 || i === 0);
  return { t: keep.map((i) => t[i]), v: keep.map((i) => r2((c[i] / c[0] - 1) * 100)) };
}

async function crossAsset(arg: string, ctx: RunContext): Promise<CardPayload> {
  const assets = (await assetsOf(ctx)).filter((a) => a.snap.r1y != null).sort((a, b) => b.snap.r1y! - a.snap.r1y!);
  const [best, worst] = [assets[0], assets[assets.length - 1]];
  const rough = assets.reduce((a, b) => ((b.snap.volAnn ?? 0) > (a.snap.volAnn ?? 0) ? b : a));
  return made(
    {
      kicker: `Kinds of investment in rupees · one year to ${niceDate(ctx.panel.asOf)}`,
      headline: `${best.label} did best over the year at ${pct(best.snap.r1y)}, and ${mid(worst.label)} worst at ${pct(worst.snap.r1y)}`,
      sub: `${rough.label} also had the roughest ride, falling as much as ${level(Math.abs(rough.snap.maxDd ?? 0))} from a high.`.replace('also had', rough === best || rough === worst ? 'also had' : 'had'),
      blocks: [
        chart('smallmult', 100 * Math.ceil(assets.length / 2) + 24, { cols: 2, shared: true, ref: 0, unit: '%', yLabel: 'Change since a year ago (%)', xLabel: 'Date', items: assets.map((a) => ({ label: a.label, ...weekly(a), value: pct(a.snap.r1y), tone: toneOf(a.snap.r1y) || 'blue', suffix: '%', digits: 1 })) }, 'One close a week, as % change from a year ago, all on one scale. Dashed: no change.'),
        chart('scatter', 250, { xLabel: 'Swings (% a year)', yLabel: 'Change over one year (%)', xShort: 'Swings', yShort: '1 year', xUnit: '%', yUnit: '%', points: assets.map((a) => ({ label: a.short, x: r2(a.snap.volAnn ?? 0), y: r2(a.snap.r1y!), color: a.snap.r1y! >= 0 ? 'green' : 'red', note: `Deepest fall in the year ${pct(a.snap.maxDd)}` })) }, 'Further right: the price swung more. Higher up: it gained more.'),
        { type: 'table', title: 'In rupees, best year first', headers: ['', '1 month', '3 months', '1 year', 'Deepest fall'], rows: assets.map((a) => ({ cells: [a.label, pct(a.snap.r1m), pct(a.snap.r3m), pct(a.snap.r1y), pct(a.snap.maxDd)], tones: ['', toneOf(a.snap.r1m), toneOf(a.snap.r3m), toneOf(a.snap.r1y), ''] })) },
        note(assetNote(ctx)),
      ],
      pills: ['/assetquilt', '/assetcorr', '/goldsilver', '/drawdown NIFTY'],
      date: ctx.panel.asOf,
    },
    arg,
  );
}

const LINK_NOTE = 'The figure runs from +1, always up and down on the same days, through 0, no link, to −1, always opposite. It uses each day\'s change over the past year.';
const signed = (r: number) => `${r < 0 ? '−' : r > 0 ? '+' : ''}${Math.abs(r).toFixed(2)}`;
const reading = (r: number) => (r >= 0.7 ? 'strong link' : r >= 0.3 ? 'loose link' : r > -0.3 ? 'little link' : 'opposite');

async function assetCorr(arg: string, ctx: RunContext): Promise<CardPayload> {
  // Cash rises by the same sliver every day, so a link with it means nothing.
  const assets = (await assetsOf(ctx)).filter((a) => a.code !== 'LIQUIDCASE');
  const grid = assets.map((a) => assets.map((b) => (a === b ? 1 : r2(correlationOf(a.series, b.series) ?? 0))));
  const pairs = assets.flatMap((a, i) => assets.slice(i + 1).map((b, k) => ({ a, b, r: grid[i][i + 1 + k] }))).sort((p, q) => q.r - p.r);
  const withNifty = assets.slice(1).map((b, k) => ({ b, r: grid[0][k + 1] }));
  const off = withNifty.filter((x) => !x.b.isIndex).sort((p, q) => Math.abs(q.r) - Math.abs(p.r));
  const loose = off[off.length - 1];
  const one = namedIn(assets, arg, { 'US tech': /^nasdaq$/ });
  const asked = one.lines.length === 1 ? one.lines[0] : null;
  const own = pairs.filter((p) => p.a === asked || p.b === asked).map((p) => ({ label: p.a === asked ? p.b.label : p.a.label, r: p.r }));
  return made(
    {
      kicker: `Which investments move together · one year to ${niceDate(ctx.panel.asOf)}`,
      headline: asked ? `${asked.label} moved most like ${mid(own[0].label)} over the year (${signed(own[0].r)}), and least like ${mid(own[own.length - 1].label)} (${signed(own[own.length - 1].r)})` : `${loose.b.label} had the weakest link with Nifty 50 over the year (${signed(loose.r)}), while ${pairs[0].a.label} and ${pairs[0].b.label} moved almost as one (${signed(pairs[0].r)})`.replace('moved almost as one', pairs[0].r >= 0.8 ? 'moved almost as one' : 'moved together most'),
      sub: `With Nifty 50: ${off.map((x) => `${mid(x.b.label)} ${signed(x.r)}`).join(', ')}.`,
      blocks: [
        chart('heatgrid', 60 + 34 * assets.length, { rows: assets.map((a) => a.short), cols: assets.map((a) => a.short), cells: grid, min: -1, max: 1, unit: 'link', digits: 2, xLabel: 'Investment', yLabel: 'Investment' }, 'The stronger the colour, the more the two rose and fell on the same days. Tap a cell for the pair.'),
        { type: 'table', title: 'Every pair, strongest link first', headers: ['Pair', 'Link', 'In words'], rows: pairs.map((p) => ({ cells: [`${p.a.label} & ${p.b.label}`, signed(p.r), reading(p.r)] })) },
        note(`${LINK_NOTE} ${assetNote(ctx)}`),
      ],
      pills: ['/crossasset', '/assetquilt', '/globalcorr', '/correlation'],
      date: ctx.panel.asOf,
    },
    one.rest,
  );
}

async function globalCorr(arg: string, ctx: RunContext): Promise<CardPayload> {
  const [charts, funds] = await Promise.all([recordedCharts('globalcorr', '', ctx), overseas(ctx)]);
  const n = subjectOf('Nifty 50', ctx)!;
  const rows = [...funds.map((f) => ({ label: f.label, sym: f.s.sym })), { label: 'Gold', sym: 'GOLDBEES' }, { label: 'Silver', sym: 'SILVERBEES' }]
    .flatMap(({ label, sym }) => {
      const s = subjectOf(sym, ctx);
      const r = s && correlationOf(n.series, s.series);
      return r == null ? [] : [{ label, sym, r: r2(r) }];
    })
    .sort((a, b) => b.r - a.r);
  const top = rows[0];
  const day = recordedDay(charts);
  const old = drawnIn<{ items: { label: string; value: number }[] }>(charts, 'divbars')?.items ?? [];
  return made(
    {
      kicker: `Nifty 50 and the world · one year to ${niceDate(n.snap.date)}`,
      headline: `Of the overseas and metal funds on NSE, ${top.label} moved most like Nifty 50 over the year, with a ${reading(top.r)} of ${signed(top.r)}`,
      sub: `${old.length && day ? `The foreign indices themselves are not updated here; to ${niceDate(day)} the closest was ${old[0].label} (${signed(old[0].value)}).` : 'The foreign indices themselves are not updated here.'}`,
      blocks: [
        chart('divbars', 64 + 24 * rows.length, { unit: '', digits: 2, yLabel: 'Fund', xLabel: 'Link with Nifty 50', legend: ['Moves with Nifty', 'Moves against'], items: rows.map((r) => ({ label: r.label, value: r.r, note: `${r.sym}: ${reading(r.r)}` })) }, 'Daily changes over the past year, each fund at its NSE closing price.'),
        note(`${LINK_NOTE} ${OVERSEAS_NOTE}`),
      ],
      pills: ['/assetcorr', '/globalheat', '/usindia'],
      date: n.snap.date,
    },
    arg,
    charts,
  );
}

// ─── Two indices against each other ─────────────────────────────────────────

const RATIOS: Record<string, { a: string; b: string; aName: string; bName: string; means: [string, string]; why: string }> = {
  bankniftyratio: { a: 'Nifty Bank', b: 'Nifty 50', aName: 'Bank Nifty', bName: 'Nifty 50', means: ['banks have beaten the wider market', 'banks have lagged the wider market'], why: 'Banks are the largest part of Nifty 50, so a rising line means the rest of the index did less well than they did.' },
  sectorcycles: { a: 'Nifty Bank', b: 'Nifty FMCG', aName: 'Bank Nifty', bName: 'Nifty FMCG', means: ['banks, which do best when the economy grows, have beaten makers of daily goods', 'makers of daily goods, which sell in good times and bad, have beaten banks'], why: 'Banks earn more when the economy grows; soap, food and other daily goods sell in good times and bad. A rising line usually means investors expect growth.' },
};

function ratioCard(id: string, arg: string, ctx: RunContext): CardPayload {
  const q = RATIOS[id];
  const [a, b] = [subjectOf(q.a, ctx)!, subjectOf(q.b, ctx)!];
  const other = new Map(b.series.dates.map((d, i) => [d, b.series.close[i]]));
  const days = a.series.dates.flatMap((d, i) => (other.has(d) ? [{ d, a: a.series.close[i], b: other.get(d)! }] : []));
  const ratio = days.map((x) => x.a / x.b);
  const period = periodTyped(arg);
  const cut = cutPeriod(period.key, days.map((x) => x.d), ratio);
  const at = cut.start;
  const year = days.slice(at);
  const span = inSpan(period.key, cut);
  const grew = (v: (x: (typeof days)[number]) => number) => (v(end(year)) / v(year[0]) - 1) * 100;
  const now = end(ratio);
  const change = (now / ratio[at] - 1) * 100;
  const avg50 = smaSeries(ratio, 50).slice(at);
  const avgYear = ratio.slice(at).reduce((x, y) => x + y, 0) / (ratio.length - at);
  const date = days[days.length - 1].d;
  const high = ratio.slice(at).reduce((m, v, i, all) => (v > all[m] ? i : m), 0);
  const low = ratio.slice(at).reduce((m, v, i, all) => (v < all[m] ? i : m), 0);
  const from100 = (v: number) => r2((v / ratio[at]) * 100);
  const row = (label: string, x: number | null, y: number | null) => {
    const gap = x == null || y == null ? null : ((1 + x / 100) / (1 + y / 100) - 1) * 100;
    return { cells: [oneLine(label), pct(x), pct(y), pct(gap)], tones: ['', toneOf(x), toneOf(y), toneOf(gap)] };
  };
  return made(
    {
      kicker: `${q.aName} ÷ ${q.bName} · ${niceDate(year[0].d)} to ${niceDate(date)}`,
      headline: `${q.aName} divided by ${q.bName} is ${now.toFixed(3)} on ${niceDate(date)}, ${change >= 0 ? 'up' : 'down'} ${level(Math.abs(change))} ${span}`,
      sub: `So in that time ${q.means[change >= 0 ? 0 : 1]}: ${q.aName} ${pct(grew((x) => x.a))}, ${q.bName} ${pct(grew((x) => x.b))}. The ratio is ${level(Math.abs(now / avgYear - 1) * 100)} ${now >= avgYear ? 'above' : 'below'} its average since ${niceDate(year[0].d)}.`,
      blocks: [
        chart('overlay', 220, { t: year.map((x) => x.d), price: ratio.slice(at).map(from100), name: `${q.aName} ÷ ${q.bName}`, unit: '', yLabel: 'Ratio, first day = 100', xLabel: 'Date', lines: [{ name: '50-day average', color: 'blue', v: avg50.map((v) => (v == null ? null : from100(v))) }, { name: 'Average shown', color: 'saffron', v: year.map(() => from100(avgYear)) }] }, `The ratio, set to 100 on ${niceDate(year[0].d)}, when it was ${ratio[at].toFixed(3)}. Rising: ${q.aName} is doing better than ${q.bName}.`),
        chart('multiline', 210, { t: year.map((x) => x.d), base: 100, yLabel: 'First day = 100', xLabel: 'Date', series: [{ name: q.aName, color: 'blue', v: year.map((x) => r2((x.a / year[0].a) * 100)) }, { name: q.bName, color: 'saffron', v: year.map((x) => r2((x.b / year[0].b) * 100)) }] }, 'Both set to 100 on the first day. The gap between the lines is the change in the ratio.'),
        { type: 'table', title: 'Change over', headers: ['', q.aName, q.bName, 'Ratio'], rows: [row('1 month', a.snap.r1m, b.snap.r1m), row('3 months', a.snap.r3m, b.snap.r3m), row('6 months', a.snap.r6m, b.snap.r6m), row('1 year', a.snap.r1y, b.snap.r1y)] },
        note(`Highest in the chart: ${ratio[at + high].toFixed(3)} on ${niceDate(year[high].d)}. Lowest: ${ratio[at + low].toFixed(3)} on ${niceDate(year[low].d)}. ${q.why}`),
        ...startsNote(period, cut),
      ],
      pills: [id === 'sectorcycles' ? '/bankniftyratio' : '/sectorcycles', '/sectors', '/chart BANKNIFTY', '/rrg'],
      date,
    },
    period.unknown,
  );
}

async function itAgainstDollar(arg: string, ctx: RunContext): Promise<CardPayload> {
  const [charts, usd] = await Promise.all([recordedCharts('itfx', '', ctx), dollarOf(ctx)]);
  const it = subjectOf('Nifty IT', ctx)!;
  const at = spanStart(it.series.dates, '1Y') ?? 0;
  const [t, c] = [it.series.dates.slice(at), it.series.close.slice(at)];
  const year = it.snap.r1y;
  const extreme = (beats: (v: number, best: number) => boolean) => { const i = c.reduce((m, v, k) => (beats(v, c[m]) ? k : m), 0); return { t: t[i], v: c[i] }; };
  const same = usd?.ago && year != null && usd.ago.change > 0 === year > 0;
  return made(
    {
      kicker: `Nifty IT against the US dollar · ${niceDate(t[0])} to ${niceDate(it.snap.date)}`,
      headline: `Nifty IT is ${overYear(it.snap)}${usd?.ago ? `, while the dollar went from ${inr(usd.ago.rate)} to ${inr(usd.rate)} (${pct(usd.ago.change)})` : ''}`,
      sub: usd?.ago
        ? `${same ? 'The two moved the same way' : usd.ago.change > 0 ? 'A dearer dollar did not lift IT shares' : 'IT shares rose although the dollar got cheaper'}. IT companies earn mostly in dollars, so each dollar now brings in ${level(Math.abs(usd.ago.change))} ${usd.ago.change > 0 ? 'more' : 'fewer'} rupees than a year ago.`
        : 'IT companies earn mostly in dollars, so a dearer dollar lifts their income in rupees. The dollar rate did not load.',
      blocks: [
        chart('annotline', 210, { t, v: c, unit: '', yLabel: 'Nifty IT', xLabel: 'Date', hi: extreme((v, best) => v > best), lo: extreme((v, best) => v < best) }, `Nifty IT, every close over the year to ${niceDate(it.snap.date)}.`),
        {
          type: 'table',
          title: 'Change over',
          headers: ['', '1 month', '3 months', '1 year'],
          rows: [
            { cells: ['Nifty IT', pct(it.snap.r1m), pct(it.snap.r3m), pct(year)], tones: ['', toneOf(it.snap.r1m), toneOf(it.snap.r3m), toneOf(year)] },
            { cells: ['Nifty 50', pct(nifty(ctx).r1m), pct(nifty(ctx).r3m), pct(nifty(ctx).r1y)], tones: ['', toneOf(nifty(ctx).r1m), toneOf(nifty(ctx).r3m), toneOf(nifty(ctx).r1y)] },
            { cells: ['US dollar in rupees', '—', '—', pct(usd?.ago?.change)], tones: ['', '', '', toneOf(usd?.ago?.change)] },
          ],
        },
        note(`${usd?.ago ? `The dollar is ${inr(usd.rate)} on ${niceDate(usd.day)}, against ${inr(usd.ago.rate)} recorded for ${niceDate(usd.ago.day)}. ` : ''}Daily rates in between are not held, so a day-by-day comparison exists only in the recorded charts.`),
      ],
      pills: ['/chart NIFTY IT', '/fx', '/heatmap it', '/fxboard'],
      date: it.snap.date,
    },
    arg,
    charts,
  );
}

// ─── Moods: taking risk or avoiding it ──────────────────────────────────────

/** Where the last value sits between the lowest (0) and highest (100) of the past year. */
function inYear(dates: string[], v: number[]): { place: number; now: number; lo: number; hi: number; mid: number } {
  const year = v.slice(spanStart(dates, '1Y') ?? 0);
  const s = [...year].sort((a, b) => a - b);
  const now = end(year);
  return { place: ((now - s[0]) / (s[s.length - 1] - s[0])) * 100, now, lo: s[0], hi: s[s.length - 1], mid: s[Math.floor(s.length / 2)] };
}

async function riskOn(arg: string, ctx: RunContext): Promise<CardPayload> {
  const charts = await recordedCharts('riskon', '', ctx);
  await loadHistory('MON100', ctx);
  const signs = ([
    ['Nifty 50', nifty(ctx), 1, 'shares in India'],
    ['US tech', snapOf('MON100', ctx), 1, 'shares in the US, by the fund MON100'],
    ['Gold', snapOf('GOLDBEES', ctx), -1, 'a refuge, by the fund GOLDBEES'],
    ['India VIX', indexSnap('India VIX', ctx), -1, 'the swings that option prices expect'],
  ] as [string, Snap | null, number, string][]).flatMap(([label, s, way, what]) => (s?.r1m == null ? [] : [{ label, v: s.r1m, what, risk: s.r1m * way > 0 }]));
  const on = signs.filter((s) => s.risk).length;
  const n = nifty(ctx);
  const mood = on / signs.length >= 0.75 ? 'Investors were taking more risk' : on / signs.length <= 0.25 ? 'Investors were avoiding risk' : 'The signs are mixed';
  return made(
    {
      kicker: `Taking risk or avoiding it · one month to ${niceDate(n.date)}`,
      headline: `${mood} over the month to ${niceDate(n.date)}: ${on} of ${signs.length} signs point to taking risk`,
      sub: `${signs.map((s) => `${s.label} ${pct(s.v)}`).join(', ')}. The S&P 500, the US VIX and bitcoin are not updated here.`,
      blocks: [
        chart('divbars', 70 + 30 * signs.length, { unit: '%', digits: 1, xLabel: 'Change over one month (%)', yLabel: 'Sign', legend: ['Rose', 'Fell'], items: [...signs].sort((a, b) => b.v - a.v).map((s) => ({ label: s.label, value: r2(s.v), note: s.what })) }, 'Rising shares point to taking risk. Rising gold or a rising India VIX point to caution.'),
        { type: 'table', title: 'How each sign is read', headers: ['Sign', '1 month', 'Points to'], rows: signs.map((s) => ({ cells: [s.label, pct(s.v), s.risk ? 'taking risk' : 'caution'], tones: ['', '', s.risk ? 'up' : 'warn'] })) },
        note('This describes the past month. It is a count of four signs with equal weight, not a forecast.'),
      ],
      pills: ['/riskmeter', '/vix', '/crossasset', '/mood'],
      date: n.date,
    },
    arg,
    charts,
  );
}

async function riskMeter(arg: string, ctx: RunContext): Promise<CardPayload> {
  const charts = await recordedCharts('riskmeter', '', ctx);
  const [vix, n, gold] = [subjectOf('India VIX', ctx)!, subjectOf('Nifty 50', ctx)!, subjectOf('GOLDBEES', ctx)!];
  const at = new Map(n.series.dates.map((d, i) => [d, n.series.close[i]]));
  const both = gold.series.dates.flatMap((d, i) => (at.has(d) ? [{ d, v: (gold.series.close[i] / at.get(d)!) * 1000 }] : []));
  const gauges = [
    { label: 'India VIX', ...inYear(vix.series.dates, vix.series.close), what: 'Higher: option prices expect bigger swings in Nifty', digits: 2 },
    { label: 'Gold ÷ Nifty', ...inYear(both.map((x) => x.d), both.map((x) => x.v)), what: 'Higher: gold is doing better than shares', digits: 2 },
  ];
  const tense = gauges.filter((g) => g.now > g.mid);
  const day = recordedDay(charts);
  const old = (drawnIn<{ items: { label: string; value: number }[] }>(charts, 'bullet')?.items ?? []).filter((i) => !/india vix|gold/i.test(i.label));
  return made(
    {
      kicker: `Risk gauges against their own year · ${niceDate(vix.snap.date)}`,
      headline: `${tense.length === 0 ? 'Both gauges held here are on the calm side of' : tense.length === 2 ? 'Both gauges held here are on the tense side of' : `${tense[0].label} is on the tense side of`} ${tense.length === 1 ? 'its' : 'their'} usual level on ${niceDate(vix.snap.date)}`,
      sub: `India VIX is ${num(gauges[0].now)}, ${level(gauges[0].place, 0)} of the way from its lowest to its highest of the year. Gold against Nifty is at ${level(gauges[1].place, 0)}.${old.length && day ? ` The other four (${join(old.map((o) => o.label))}) were last recorded in the week of ${niceDate(day)}.` : ''}`,
      blocks: [
        chart('bullet', 90, { max: 100, items: gauges.map((g) => ({ label: g.label, value: Math.round(g.place), target: Math.round(((g.mid - g.lo) / (g.hi - g.lo)) * 100), status: g.now > g.mid ? 'warn' : 'blue', text: `${Math.round(g.place)} / 100`, note: g.what })) }, '0 is the lowest close of the past year and 100 the highest. The tick is the middle day; past it, the gauge is on the tense side.'),
        { type: 'table', title: 'The two gauges', headers: ['Gauge', 'Now', 'Middle', 'Lowest', 'Highest'], rows: gauges.map((g) => ({ cells: [g.label, num(g.now), num(g.mid), num(g.lo), num(g.hi)] })) },
        note('India VIX is the yearly swing in Nifty, in %, that option prices allow for. Gold ÷ Nifty is the price of GOLDBEES for every 1,000 points of Nifty 50.'),
      ],
      pills: ['/vix', '/riskon', '/goldsilver', '/mood'],
      date: vix.snap.date,
    },
    arg,
    charts,
  );
}

// ─── Prices that are held only as recorded ──────────────────────────────────

const metalFunds = (ctx: RunContext) => [['Gold (GOLDBEES)', 'GOLDBEES'], ['Silver (SILVERBEES)', 'SILVERBEES']].flatMap(([label, sym]) => {
  const s = snapOf(sym, ctx);
  return s ? [{ label, s, action: `/chart ${sym}` }] : [];
});
const indexRows = (names: string[], ctx: RunContext) => names.flatMap((name) => {
  const s = indexSnap(name, ctx);
  return s ? [{ label: name, s, action: `/chart ${name.toUpperCase()}` }] : [];
});

async function commodities(arg: string, ctx: RunContext): Promise<CardPayload> {
  const charts = await recordedCharts('commodities', '', ctx);
  const lines = drawnIn<{ items: (Line & { digits: number })[] }>(charts, 'sparkgrid')?.items ?? [];
  const day = recordedDay(charts);
  const gold = snapOf('GOLDBEES', ctx)!;
  const asked = namedIn(lines, arg, { 'WTI crude': /^(?:oil|petrol)$/, 'Brent crude': /^(?:oil|petrol)$/ });
  return made(
    {
      kicker: 'Gold, silver, crude oil, gas and copper in dollars',
      headline: 'World commodity prices are not updated on this website',
      sub: `${lines.length && day ? `Last recorded on ${niceDate(day)}, in US dollars: ${asked.lines.map((l) => `${l.label} $${end(l.v).toLocaleString('en-US', { minimumFractionDigits: l.digits, maximumFractionDigits: l.digits })}`).join(', ')}. ` : ''}Gold and silver in rupees are current, through the funds below.`,
      missing: true,
      blocks: [
        spanTable(`Held here, to ${niceDate(gold.date)}`, 'In rupees', [...metalFunds(ctx), ...indexRows(['Nifty Commodities', 'Nifty Metal', 'Nifty Oil & Gas'], ctx)]),
        note('In the recorded prices gold and silver are per ounce, crude per barrel, gas per million BTU and copper per pound.'),
        note('In the table, the first two are funds that hold the metal. The last three are indices of Indian companies that produce or use commodities, which do not follow the raw prices closely.'),
      ],
      pills: ['/gold', '/goldsilver', '/metals', '/chart NIFTY METAL'],
      date: gold.date,
    },
    lines.length ? asked.rest : arg,
    charts,
  );
}

async function metals(arg: string, ctx: RunContext): Promise<CardPayload> {
  const charts = await recordedCharts('metals', '', ctx);
  const items = drawnIn<{ items: Line[] }>(charts, 'smallmult')?.items ?? [];
  const day = recordedDay(charts);
  const [g, s] = [snapOf('GOLDBEES', ctx)!, snapOf('SILVERBEES', ctx)!];
  return made(
    {
      kicker: `Gold, silver, platinum and copper · ${niceDate(g.date)}`,
      headline: `In rupees gold is ${pct(g.r1y)} and silver ${pct(s.r1y)} over the year to ${niceDate(g.date)}; platinum and copper are not updated here`,
      sub: items.length && day ? `In US dollars, over the year to ${niceDate(day)}, the last day recorded: ${items.map((i) => `${i.label.toLowerCase()} ${pct(end(i.v))}`).join(', ')}.` : 'Dollar prices of all four did not load.',
      blocks: [spanTable('Funds that hold the metal, in rupees', 'Metal', metalFunds(ctx)), note('The fund prices include the move in the dollar, so they differ from the change in the dollar price.')],
      pills: ['/gold', '/goldsilver', '/commodities', '/chart NIFTY METAL'],
      date: g.date,
    },
    arg,
    charts,
  );
}

async function crypto(arg: string, ctx: RunContext): Promise<CardPayload> {
  const charts = await recordedCharts('crypto', '', ctx);
  const lines = drawnIn<{ items: Line[] }>(charts, 'sparkgrid')?.items ?? [];
  const [btc, eth, rupees] = [/bitcoin \(us/i, /ether \(us/i, /bitcoin \(₹/i].map((re) => lines.find((l) => re.test(l.label)));
  const day = recordedDay(charts);
  const usd = (l: Line) => `$${end(l.v).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  return made(
    {
      kicker: 'Bitcoin and ether',
      headline: 'Crypto prices are not updated on this website',
      sub: btc && eth && day ? `Last recorded on ${niceDate(day)}: bitcoin ${usd(btc)}${rupees ? ` (${inr(Math.round(end(rupees.v)))})` : ''}, ${pct(over(btc.v))} in a month, and ether ${usd(eth)}, ${pct(over(eth.v))}. They trade day and night, so any crypto exchange has the price now.` : 'They trade day and night, so any crypto exchange has the price now.',
      missing: true,
      blocks: [],
      pills: ['/crossasset', '/gold', '/etfs nasdaq'],
      sources: [day ? `Prices recorded on ${niceDate(day)}` : 'No current source'],
      date: day ?? ctx.panel.asOf,
    },
    arg.replace(/\b(?:bitcoin|btc|ether|ethereum|eth|crypto|price|today)\b/gi, ' '),
    charts,
  );
}

const BONDS: [string, string][] = [['Nifty 4-8 yr G-Sec Index', '4 to 8 years'], ['Nifty 8-13 yr G-Sec', '8 to 13 years'], ['Nifty 10 yr Benchmark G-Sec', '10 years'], ['Nifty 11-15 yr G-Sec Index', '11 to 15 years'], ['Nifty 15 yr and above G-Sec Index', '15 years and more']];

/** The day's change in Indian government bonds, by how long they run. Their yields are not in any file we hold. */
function bondRows(ctx: RunContext): { table: CardBlock[]; words: string; date: string } {
  const held = BONDS.flatMap(([name, label]) => {
    const i = ctx.panel.indices[name];
    return i?.chg == null ? [] : [{ label, chg: i.chg, close: i.close, date: i.date }];
  });
  const ten = held.find((b) => b.label === '10 years');
  return {
    table: held.length ? [{ type: 'table', title: `Indian government bonds on ${niceDate(held[0].date)}`, headers: ['Repaid in', 'NSE bond index', 'Day'], rows: held.map((b) => ({ cells: [b.label, num(b.close), pct(b.chg, 2)], tones: ['', '', toneOf(b.chg)] })) }, note('When bond prices fall, the yield a new buyer gets rises, and the other way round.')] : [],
    words: ten ? `In India, prices of 10-year government bonds ${ten.chg < 0 ? 'fell' : 'rose'} ${level(Math.abs(ten.chg), 2)} on ${niceDate(ten.date)}, so their yield went ${ten.chg < 0 ? 'up' : 'down'}.` : '',
    date: held[0]?.date ?? ctx.panel.asOf,
  };
}

async function yields(id: 'yields' | 'yieldcurve', arg: string, ctx: RunContext): Promise<CardPayload> {
  const charts = await recordedCharts(id, '', ctx);
  const day = recordedDay(charts);
  const lines = drawnIn<{ items: Line[] }>(charts, 'sparkgrid')?.items ?? [];
  const curve = drawnIn<{ series: { points: [number, number][] }[] }>(charts, 'curve')?.series[0].points ?? [];
  const yieldOf = (years: number) => curve.find((p) => p[0] === years)?.[1];
  const india = bondRows(ctx);
  const was = lines.length >= 2
    ? `the US 10-year yield was ${level(end(lines[0].v), 2)}, the 13-week ${level(end(lines[1].v), 2)}${lines[2] ? ` and the dollar index ${num(end(lines[2].v))}` : ''}`
    : curve.length ? `the US government paid ${level(yieldOf(0.25), 2)} for 3 months, ${level(yieldOf(10), 2)} for 10 years and ${level(yieldOf(30), 2)} for 30` : '';
  return made(
    {
      kicker: id === 'yields' ? 'Bond yields and the dollar index' : 'What government bonds pay, by how long they run',
      headline: `Today's bond yields, in India or the US, are not held on this website`,
      sub: `${was && day ? `On ${niceDate(day)}, the last day recorded, ${was}. ` : ''}${india.words}`,
      missing: true,
      blocks: [...india.table, note('A yield is what a bond pays in a year, as a % of its price now. The Clearing Corporation of India publishes Indian ones every trading day.')],
      pills: [id === 'yields' ? '/yieldcurve' : '/yields', '/etfs bonds', '/inflation', '/fx'],
      date: india.date,
    },
    arg.replace(/\b(?:india|indian|us|usa|bonds?|treasury|treasuries|g-?secs?|yields?|\d+\s?-?\s?(?:y|yrs?|years?|m|months?))\b/gi, ' '),
    charts,
  );
}

async function crudeInRupees(arg: string, ctx: RunContext): Promise<CardPayload> {
  const [charts, usd] = await Promise.all([recordedCharts('crudeinr', '', ctx), dollarOf(ctx)]);
  const day = recordedDay(charts);
  const pts = drawnIn<{ points: { t: string; c: number }[] }>(charts, 'history')?.points.map((p) => p.c) ?? [];
  const parts = drawnIn<{ series: { name: string; v: number[] }[] }>(charts, 'multiline')?.series ?? [];
  const part = (re: RegExp) => parts.find((p) => re.test(p.name));
  const [oil, rupee] = [part(/\(\$\)/), part(/usd/i)];
  return made(
    {
      kicker: 'Brent crude oil in rupees a barrel',
      headline: 'The price of crude oil is not updated on this website',
      sub: `${pts.length && day ? `On ${niceDate(day)}, the last day recorded, a barrel cost ${inr(Math.round(end(pts)))}, ${pct(over(pts))} in a year. ${oil && rupee ? `Oil itself changed ${pct(over(oil.v))} in dollars, and the dollar ${pct(over(rupee.v))} in rupees. ` : ''}` : ''}${usd ? `The dollar is ${inr(usd.rate)} on ${niceDate(usd.day)}.` : ''}`,
      missing: true,
      blocks: [
        spanTable('Indian oil and gas shares, as of the last close', 'Index', indexRows(['Nifty Oil & Gas', 'Nifty Energy'], ctx)),
        note('India buys most of its crude abroad and pays in dollars, so both the oil price and the dollar move the cost in rupees.'),
      ],
      pills: ['/commodities', '/fx', '/chart NIFTY OIL & GAS'],
      date: nifty(ctx).date,
    },
    arg,
    charts,
  );
}

async function dollarPulse(arg: string, ctx: RunContext): Promise<CardPayload> {
  const [charts, usd] = await Promise.all([recordedCharts('dollarpulse', '', ctx), dollarOf(ctx)]);
  const day = recordedDay(charts);
  const two = drawnIn<{ series: { name: string; v: number[] }[] }>(charts, 'multiline')?.series ?? [];
  const [dxy, inrs] = [two.find((s) => /dxy|index/i.test(s.name)), two.find((s) => /usd/i.test(s.name))];
  const [x, y] = [dxy && over(dxy.v), inrs && over(inrs.v)];
  return made(
    {
      kicker: `The US dollar and the rupee${usd ? ` · ${niceDate(usd.day)}` : ''}`,
      headline: usd ? `The dollar costs ${inr(usd.rate)} on ${niceDate(usd.day)}${usd.ago ? `, ${pct(usd.ago.change)} in a year` : ''}; its index against other currencies is not updated here` : 'The dollar index is not updated on this website',
      sub: x != null && y != null && day ? `In the year to ${niceDate(day)}, the last day recorded, the dollar index changed ${pct(x)} and the dollar in rupees ${pct(y)}. ${x > 0 && y > 0 ? (y < x ? 'So the dollar gained against most currencies, and the rupee held up better than they did.' : 'So the rupee lost more than other currencies did.') : ''}`.trim() : 'The dollar index measures the dollar against six large currencies.',
      missing: !usd,
      blocks: [note('The dollar index (DXY) measures the dollar against six large currencies, mostly the euro. If the dollar costs more rupees while the index is flat, the weakness is the rupee\'s own.')],
      pills: ['/fx', '/fxboard', '/itfx', '/yields'],
      sources: ['ExchangeRate API'],
      date: usd?.day ?? ctx.panel.asOf,
    },
    arg,
    charts,
  );
}

export async function worldCard(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  if (RATIOS[id]) return ratioCard(id, arg, ctx);
  switch (id) {
    case 'global':
    case 'globalheat': return worldIndices(id, arg, ctx);
    case 'usindia':
    case 'emvsindia': return indiaAgainst(id, arg, ctx);
    case 'globalcorr': return globalCorr(arg, ctx);
    case 'assetquilt': return assetQuilt(arg, ctx);
    case 'crossasset': return crossAsset(arg, ctx);
    case 'assetcorr': return assetCorr(arg, ctx);
    case 'itfx': return itAgainstDollar(arg, ctx);
    case 'riskon': return riskOn(arg, ctx);
    case 'riskmeter': return riskMeter(arg, ctx);
    case 'commodities': return commodities(arg, ctx);
    case 'metals': return metals(arg, ctx);
    case 'crypto': return crypto(arg, ctx);
    case 'yields':
    case 'yieldcurve': return yields(id, arg, ctx);
    case 'crudeinr': return crudeInRupees(arg, ctx);
    case 'dollarpulse': return dollarPulse(arg, ctx);
    default: return null;
  }
}
