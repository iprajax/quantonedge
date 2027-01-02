/** The rupee, and India's yearly economic figures. */
import { outsideCallsAllowed } from '../../core/marketRefresher';
import { LATEST_CPI } from '../../core/whatIfMath';
import type { CardBlock, CardPayload } from '../../types';
import { inr, level, num, pct, r2, toneOf } from '../format';
import { count, niceDate, note, readNumbers } from '../kit';
import { mean, median } from '../quantMath';
import { recordedCharts } from '../recorded';
import type { RunContext } from '../terminalEngine';
import { getJson, onOrBefore } from './fundsNav';
import { recordedDay } from './fundsPositions';
import { chart, plain, unread, yearTyped } from './fundsShared';

/** The recorded chart of one kind, for the figures in it. */
export const drawnIn = <T>(charts: CardBlock[], viz: string): T | null => {
  const b = charts.find((c) => c.type === 'viz' && c.viz === viz);
  return b?.type === 'viz' ? (b.data as T) : null;
};

/** A rate with a proper minus sign: "−5.78%". */
const rate = (v: number, digits = 2) => level(v, digits).replace('-', '−');

const isoOf = (when: string | undefined): string | null => {
  const ms = Date.parse(when || '');
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;
};

// ─── The rupee ──────────────────────────────────────────────────────────────

interface Money {
  code: string;
  name: string;
  /** Units the rate is for: the yen is quoted per 100. */
  per: number;
  rate: number;
  words: RegExp;
}

function ratesOf(ctx: RunContext): { list: Money[]; day: string } | null {
  const fx = ctx.feeds.fx;
  const day = isoOf(fx?.updatedAt);
  if (!fx?.usdInr || !day) return null;
  const list: Money[] = [
    { code: 'USD', name: 'US dollar', per: 1, rate: fx.usdInr, words: /\b(?:usd(?:\s?inr)?|us|dollars?)\b/i },
    { code: 'EUR', name: 'Euro', per: 1, rate: fx.eurInr, words: /\b(?:eur(?:\s?inr)?|euros?)\b/i },
    { code: 'GBP', name: 'British pound', per: 1, rate: fx.gbpInr, words: /\b(?:gbp(?:\s?inr)?|british|uk|pounds?|sterling)\b/i },
    { code: 'JPY', name: '100 Japanese yen', per: 100, rate: fx.jpyInr, words: /\b(?:jpy(?:\s?inr)?|japanese|yen)\b/i },
    { code: 'AED', name: 'UAE dirham', per: 1, rate: fx.aedInr ?? 0, words: /\b(?:aed(?:\s?inr)?|uae|dubai|dirhams?)\b/i },
  ];
  return { list: list.filter((m) => m.rate > 0), day };
}

/** The dollar now, and the rate recorded nearest to a year before it. */
export async function dollarOf(ctx: RunContext): Promise<{ rate: number; day: string; ago: { rate: number; day: string; change: number } | null } | null> {
  const now = ratesOf(ctx);
  if (!now) return null;
  const usd = drawnIn<{ items: { t: string[]; v: number[] }[] }>(await recordedCharts('fx', '', ctx), 'sparkgrid')?.items[0];
  const from = `${Number(now.day.slice(0, 4)) - 1}${now.day.slice(4)}`;
  const at = usd && from <= usd.t[usd.t.length - 1] ? onOrBefore(usd.t, from) : null;
  const rate = now.list[0].rate;
  return { rate, day: now.day, ago: at == null ? null : { rate: usd!.v[at], day: usd!.t[at], change: (rate / usd!.v[at] - 1) * 100 } };
}

const NO_RATES: CardPayload = { error: 'The exchange rates did not load.', fix: 'Try /sync, or come back in a minute.' };
const RATE_NOTE = 'These are middle rates, published once a day. A bank or card adds its own margin.';

async function fxCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const now = ratesOf(ctx);
  if (!now) return NO_RATES;
  const usd = await dollarOf(ctx);
  const charts = await recordedCharts('fx', '', ctx);
  const asked = now.list.filter((m) => m.words.test(arg));
  const amount = readNumbers(arg)[0]?.value;
  const m = asked[0] ?? now.list[0];
  const left = now.list.reduce((t, x) => t.replace(new RegExp(x.words, 'gi'), ' '), arg).replace(/[\d.,]+|\b(?:to|in|into|inr|rupees?|rs|rate|rates|today|price|per|of|the|vs|lakhs?|crores?|k)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const day = niceDate(now.day);
  const one = m.name.replace(/^100 /, '').replace('Euro', 'euro');
  const nameOf = (n: string) => `${n} ${one}${n === '1' || m.code === 'JPY' ? '' : 's'}`;
  const inRupees = /(?:₹|\brs\.?|\binr)\s*\d|\d\s*(?:k|lakhs?|lacs?|crores?|cr|l)?\s*(?:rupees?|rs|inr)\b/i.test(arg);
  const sum = amount && amount > 0 ? (inRupees ? (amount / m.rate) * m.per : (amount / m.per) * m.rate) : null;
  const headline = left && !asked.length
    ? `"${left}" is not one of the ${now.list.length} exchange rates held here; one US dollar is ${inr(m.rate)} on ${day}`
    : sum ? (inRupees ? `₹${plain(amount!)} is ${nameOf(plain(r2(sum)))} at the rate of ${day}` : `${nameOf(plain(amount!))} ${amount === 1 || m.code === 'JPY' ? 'is' : 'are'} worth ${inr(r2(sum))} at the rate of ${day}`) : `${m.per === 1 ? `One ${one}` : m.name} is ${inr(m.rate)} on ${day}`;
  const sub = [
    sum && amount !== m.per && `${m.per === 1 ? `One ${one}` : m.name} is ${inr(m.rate)}.`,
    m.code === 'USD' && usd?.ago && `That is ${pct(usd.ago.change)} against ${inr(usd.ago.rate)} on ${niceDate(usd.ago.day)}, so the rupee is ${usd.ago.change > 0 ? 'weaker' : 'stronger'} than a year ago.`,
  ].filter(Boolean).join(' ') || 'A higher figure means a weaker rupee.';
  return {
    card: {
      kicker: `Rupee exchange rates · ${day}`,
      accent: 'blue',
      headline,
      sub,
      tone: '',
      blocks: [
        { type: 'table', title: `Rupees for each currency · ${day}`, headers: ['Currency', 'Costs', '₹1,000 buys'], rows: now.list.map((x) => ({ cells: [x.name, inr(x.rate), `${num((1000 / x.rate) * x.per)} ${x.code}`], highlight: asked.includes(x) })) },
        ...(asked.length ? unread([left]) : []),
        note(RATE_NOTE),
        ...(charts.length ? [note(`Past rates were last recorded on ${niceDate(recordedDay(charts)!)}, so the charts below stop there.`), ...charts] : []),
      ],
    },
    summary: `${headline}. ${sub}`,
    sources: [(ctx.feeds.fx!.source || 'ExchangeRate API').replace(/^Live /, '')],
    pills: ['/fxboard', '/fx 1000 usd', '/itfx', '/goldinr'],
    _dataDate: now.day,
  };
}

async function fxBoard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const now = ratesOf(ctx);
  if (!now) return NO_RATES;
  const usd = await dollarOf(ctx);
  const charts = await recordedCharts('fxboard', '', ctx);
  const day = recordedDay(charts);
  const year = drawnIn<{ series: { name: string; v: number[] }[] }>(charts, 'multiline')?.series ?? [];
  const quarter = drawnIn<{ items: { label: string; value: number }[] }>(charts, 'divbars')?.items ?? [];
  const yearOf = (code: string) => {
    const v = year.find((s) => s.name === code)?.v;
    return v ? v[v.length - 1] - 100 : null;
  };
  const codes = [...new Set([...now.list.map((m) => m.code), ...quarter.map((q) => q.label)])];
  const headline = usd?.ago
    ? `The rupee is ${level(Math.abs(usd.ago.rate / usd.rate - 1) * 100)} ${usd.ago.change > 0 ? 'weaker' : 'stronger'} against the US dollar than a year ago: ${inr(usd.rate)} on ${niceDate(usd.day)}`
    : `The US dollar costs ${inr(now.list[0].rate)} on ${niceDate(now.day)}`;
  const sub = `${usd?.ago ? `It was ${inr(usd.ago.rate)} on ${niceDate(usd.ago.day)}. ` : ''}${day ? `Against the other currencies only today's rate is held; how far the rupee moved was last recorded on ${niceDate(day)}.` : ''}`;
  return {
    card: {
      kicker: `The rupee against other currencies · ${niceDate(now.day)}`,
      accent: 'blue',
      headline,
      sub,
      tone: '',
      blocks: [
        {
          type: 'table',
          title: day ? `Rates now · rupee's change to ${niceDate(day)}` : 'Rates now',
          headers: ['Currency', `Rate ${niceDate(now.day, false)}`, '3 months', '1 year'],
          rows: codes.map((c) => {
            const m = now.list.find((x) => x.code === c);
            const [q, y] = [quarter.find((x) => x.label === c)?.value ?? null, yearOf(c)];
            return { cells: [m?.name ?? (c === 'SGD' ? 'Singapore dollar' : c), m ? inr(m.rate) : 'not held', pct(q), pct(y)], tones: ['', '', toneOf(q), toneOf(y)] };
          }),
        },
        note('A plus means the rupee gained against that currency. The dirham is fixed to the dollar, so the two move together.'),
        ...charts,
        ...unread([arg]),
      ],
    },
    summary: `${headline}. ${sub}`,
    sources: [(ctx.feeds.fx!.source || 'ExchangeRate API').replace(/^Live /, '')],
    pills: ['/fx', '/itfx', '/dollarpulse'],
    _dataDate: now.day,
  };
}

// ─── Growth and inflation ───────────────────────────────────────────────────

type Yearly = { year: number; value: number }[];
const WORLD_BANK = 'World Bank yearly data';
const LAG_NOTE = 'The World Bank publishes these once a year and revises them later.';
/** World Bank growth for India follows its fiscal year; its inflation is the average of the calendar year. */
const FISCAL_NOTE = "India's growth is for its fiscal year, April to March, shown under the year it starts in. Inflation is for the calendar year.";
const tenYears = (rows: Yearly) => mean(rows.slice(-10).map((r) => r.value));
const sorted = (rows: { year: string; value: number }[] | undefined): Yearly => (rows ?? []).map((r) => ({ year: Number(r.year), value: r.value })).sort((a, b) => a.year - b.year);
/** The file is written the morning after a close. Dated by that morning, a card would speak of a close that has not happened. */
const savedOn = (ctx: RunContext) => [isoOf(ctx.feeds.generatedAt) ?? ctx.panel.asOf, ctx.panel.asOf].sort()[0];

async function yearly(kind: 'gdp' | 'cpi', ctx: RunContext): Promise<{ rows: Yearly; fetched: boolean }> {
  const held = sorted(ctx.feeds.worldBank?.[kind]);
  if (held.length || !outsideCallsAllowed()) return { rows: held, fetched: false };
  const reply = (await getJson(() => `https://api.worldbank.org/v2/country/IND/indicator/${kind === 'gdp' ? 'NY.GDP.MKTP.KD.ZG' : 'FP.CPI.TOTL.ZG'}?format=json&per_page=16`)) as [unknown, { date: string; value: number | null }[]?] | null;
  return { rows: sorted((reply?.[1] ?? []).flatMap((r) => (r.value == null ? [] : [{ year: r.date, value: r2(r.value) }]))), fetched: true };
}

/** The newest month of inflation, as long as the yearly figures do not reach that year yet. */
const newerCpi = (lastYear: number) => (LATEST_CPI.year > lastYear ? LATEST_CPI : null);
const CPI_MIX = 'The first figure compares one month with the same month a year before. The second, and the chart, are the average of a whole calendar year, and the newest year is not out yet.';

/** On cards of yearly figures: inflation is known to a later month. */
const cpiNote = (lastYear: number): CardBlock[] => {
  const c = newerCpi(lastYear);
  return c ? [note(`Inflation is known to a later month than these yearly figures: in ${c.month} prices were ${rate(c.rate)} higher than a year before (${c.source}). /inflation shows both.`)] : [];
};

async function growthCard(id: 'gdp' | 'inflation', arg: string, ctx: RunContext): Promise<CardPayload> {
  const gdp = id === 'gdp';
  const { rows, fetched } = await yearly(gdp ? 'gdp' : 'cpi', ctx);
  const what = gdp ? 'GDP growth' : 'inflation';
  if (rows.length < 2) return { error: `India's ${what} figures did not load.`, fix: outsideCallsAllowed() ? 'Try /sync, or come back in a minute.' : 'Outside services are off. Type /web on to let this card ask the World Bank.' };
  const last = rows[rows.length - 1];
  const before = rows[rows.length - 2];
  const avg = tenYears(rows);
  const ten = rows.slice(-10);
  const typed = yearTyped(arg, rows.map((r) => r.year));
  const at = rows.find((r) => r.year === typed.year) ?? last;
  const moved = (v: number, up: string, down: string) => `${v < 0 ? down : up} ${rate(Math.abs(v))}`;
  const start = rows[0].year - 1;
  let size = 100;
  const index = [[start, 100], ...rows.map((r) => [r.year, r2((size *= 1 + r.value / 100))])];
  const newer = gdp ? null : newerCpi(last.year);
  const yearWords = `Prices in India ${moved(at.value, 'rose', 'fell')} in ${at.year}`;
  const headline = gdp ? `India's economy ${moved(at.value, 'grew', 'shrank')} in ${at.year}, after inflation` : newer && !typed.year ? `Prices in India were ${rate(newer.rate)} higher in ${newer.month} than a year before` : yearWords;
  const sub = `${newer ? (typed.year ? `The latest month, ${newer.month}: ${rate(newer.rate)} over a year before. ` : `${yearWords} as a whole. `) : ''}${at === last ? `${before.year}: ${rate(before.value)}` : `The latest year, ${last.year}: ${rate(last.value)}`}. Average of the ten years ${ten[0].year} to ${last.year}: ${rate(avg)}.${gdp ? '' : ' This is consumer price inflation (CPI).'}`;
  const top = rows.reduce((a, b) => (b.value > a.value ? b : a));
  const low = rows.reduce((a, b) => (b.value < a.value ? b : a));
  return {
    card: {
      kicker: `India · ${gdp ? 'real GDP growth' : 'consumer price inflation'} by year · ${WORLD_BANK}${fetched ? '' : ', saved with the last data update'}`,
      accent: gdp ? 'green' : 'saffron',
      headline,
      sub,
      tone: '',
      blocks: [
        ...(newer ? [{ type: 'kpis' as const, items: [{ label: `Year to ${newer.month}`, value: rate(newer.rate), sub: `${newer.source}, one month` }, { label: `${last.year} as a whole`, value: rate(last.value), sub: `${WORLD_BANK}, the average of the year` }] }, note(CPI_MIX)] : []),
        chart('yearbars', 210, { unit: '%', yLabel: gdp ? 'Growth (% a year)' : 'Inflation (% a year)', xLabel: 'Year', avg: r2(avg), avgLabel: '10-year average', items: rows.map((r) => ({ label: String(r.year), value: r.value })) }, `${gdp ? 'Growth in what the economy makes, with price rises taken out' : 'Rise in the prices people pay, over the year before'}. Dashed: average of the last ten years.`),
        chart('balance', 210, { x: 'year', unit: 'num', yLabel: `${start} = 100`, xLabel: 'Year', series: [{ name: gdp ? 'Size of the economy' : 'Price level', color: gdp ? 'green' : 'saffron', points: index }] }, `The same yearly rates added up, with ${start} set to 100: ${gdp ? 'the economy is now' : 'what cost ₹100 then costs'} ${gdp ? num(size / 100, 2) + ' times as large' : inr(Math.round(size))}.`),
        { type: 'stats', items: [{ label: `Highest, ${top.year}`, value: rate(top.value) }, { label: `Lowest, ${low.year}`, value: rate(low.value) }, { label: '10-year average', value: rate(avg) }, { label: 'Last 5 years', value: rate(mean(rows.slice(-5).map((r) => r.value))) }] },
        note(gdp ? `${LAG_NOTE} India's year here is its fiscal year: ${last.year} means April ${last.year} to March ${last.year + 1}.` : LAG_NOTE),
        ...typed.notes,
        ...(typed.rest ? [note(`Yearly figures are held for India only, so "${typed.rest}" was left out. /indiaworld compares India with other large economies.`)] : []),
      ],
    },
    summary: `${headline}. ${sub}`,
    sources: [WORLD_BANK, ...(newer ? [newer.source] : [])],
    pills: [gdp ? '/inflation' : '/gdp', '/macroclock IN', '/macroboard', '/reserves'],
    _dataDate: savedOn(ctx),
    ...(fetched ? { _liveSync: true } : {}),
  };
}

/** Years with both growth and inflation. */
const bothYears = (ctx: RunContext) => {
  const cpi = new Map(sorted(ctx.feeds.worldBank?.cpi).map((r) => [r.year, r.value]));
  return sorted(ctx.feeds.worldBank?.gdp).flatMap((r) => (cpi.has(r.year) ? [{ year: r.year, g: r.value, p: cpi.get(r.year)! }] : []));
};

function macroClock(arg: string, ctx: RunContext): CardPayload {
  const asked = arg.trim();
  const other = asked && !/^(?:in|ind|india)$/i.test(asked);
  const years = bothYears(ctx);
  if (years.length < 2) return { error: 'India\'s growth and inflation figures did not load.', fix: 'Try /sync, or come back in a minute.' };
  const [g, p] = [median(years.map((y) => y.g)), median(years.map((y) => y.p))];
  const phase = (y: (typeof years)[number]) => [y.g >= g ? 'faster' : 'slower', y.p >= p ? 'higher' : 'lower'];
  const last = years[years.length - 1];
  const range = `${years[0].year} to ${last.year}`;
  const headline = other ? `Yearly figures are held for India only, not for "${asked}"` : `In ${last.year} India had ${phase(last)[0]} growth and ${phase(last)[1]} inflation than in its usual year: ${rate(last.g)} and ${rate(last.p)}`;
  const sub = `${other ? `India in ${last.year}: growth ${rate(last.g)}, inflation ${rate(last.p)}. ` : ''}The middle of ${range} is ${rate(g)} for growth and ${rate(p)} for inflation.`;
  return {
    card: {
      kicker: `India · growth against inflation · ${range} · ${WORLD_BANK}`,
      accent: other ? 'saffron' : 'blue',
      headline,
      sub,
      tone: other ? 'warn' : '',
      blocks: [
        chart('clockpath', 270, { xLabel: 'Real GDP growth (%)', yLabel: 'Inflation (%)', unit: '%', xMid: r2(g), yMid: r2(p), quads: ['Slow · hot', 'Fast · hot', 'Slow · cool', 'Fast · cool'], points: years.map((y) => ({ label: String(y.year), x: y.g, y: y.p })) }, `Each dot is a year, joined in order; the ringed one is ${last.year}. Dashed: the middle year for each. "Hot" means prices rose faster than usual.`),
        chart('balance', 200, { x: 'year', unit: 'num', yLabel: '% a year', xLabel: 'Year', marker: { value: 0, label: '' }, series: [{ name: 'Growth', color: 'blue', points: years.map((y) => [y.year, y.g]) }, { name: 'Inflation', color: 'saffron', points: years.map((y) => [y.year, y.p]) }] }, 'The same two figures side by side, year by year.'),
        { type: 'table', title: 'Last eight years', headers: ['Year', 'Growth', 'Inflation', 'Against usual'], rows: years.slice(-8).reverse().map((y) => ({ cells: [String(y.year), rate(y.g), rate(y.p), `${phase(y)[0]}, ${phase(y)[1]}`], highlight: y === last })) },
        note(`${LAG_NOTE} ${FISCAL_NOTE}`),
      ],
    },
    summary: `${headline}. ${sub}`,
    sources: [WORLD_BANK],
    pills: ['/gdp', '/inflation', '/macroboard', '/indiaworld'],
    _dataDate: savedOn(ctx),
  };
}

interface Panel {
  label: string;
  t: number[];
  v: number[];
  value: string;
  ref?: number;
  refLabel?: string;
  [more: string]: unknown;
}

const FULL: Record<string, string> = { 'Current acct': 'Current account, % of GDP', 'Trade bal.': 'Goods & services, % of GDP', 'Import cover': 'Reserves, months of imports', Reserves: 'Reserves incl. gold' };

async function macroBoard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const charts = await recordedCharts('macroboard', '', ctx);
  // Growth and inflation come from the last data update, as the World Bank has revised them since the recording.
  const old = (drawnIn<{ items: Panel[] }>(charts, 'smallmult')?.items ?? []).filter((i) => !/gdp growth|inflation/i.test(i.label));
  const fresh: Panel[] = ([['GDP growth', 'gdp'], ['Inflation', 'cpi']] as const).flatMap(([label, key]) => {
    const rows = sorted(ctx.feeds.worldBank?.[key]);
    return rows.length < 2 ? [] : [{ label, t: rows.map((r) => r.year), v: rows.map((r) => r.value), value: rate(rows[rows.length - 1].value, 1), ref: tenYears(rows), refLabel: '10-year average', suffix: '%', digits: 1, tone: 'blue' }];
  });
  const panels = [...fresh, ...old];
  if (!panels.length) return { error: 'India\'s yearly figures did not load.', fix: 'Try /sync, or come back in a minute.' };
  const lastOf = (p: Panel) => `${p.value} (${p.t[p.t.length - 1]})`;
  const avgOf = (p: Panel) => (p.ref == null ? '—' : `${p.prefix ?? ''}${num(p.ref, 1)}${p.suffix ?? ''}`);
  const headline = `India: ${panels.slice(0, 2).map((p) => `${p.label.replace('GDP growth', 'growth').toLowerCase()} ${p.value}`).join(' and ')} in ${panels[0].t[panels[0].t.length - 1]}`;
  const lately = (label: string) => old.find((p) => p.label === label)?.value;
  const sub = old.length ? `Current account ${lately('Current acct')} of GDP, goods and services alone ${lately('Trade bal.')}. Foreign reserves ${lately('Reserves')}, enough for ${lately('Import cover')?.replace('mo', 'months')} of imports.` : 'The other yearly figures did not load.';
  return {
    card: {
      kicker: `India's main yearly figures · ${WORLD_BANK}`,
      accent: 'blue',
      headline,
      sub,
      tone: '',
      blocks: [
        chart('smallmult', 110 * Math.ceil(panels.length / 2) + 20, { cols: 2, shared: false, x: 'year', yLabel: 'Yearly · dashed = 10-year average', xLabel: 'Year', items: panels }, 'Each panel has its own scale. Current account is what India earns abroad less what it spends, as % of GDP.'),
        { type: 'table', title: 'Latest year against the ten-year average', headers: ['Figure', 'Latest', '10-year average'], rows: panels.map((p) => ({ cells: [FULL[p.label] ?? p.label, lastOf(p), avgOf(p)] })) },
        note(`${old.length ? 'Growth and inflation are from the last data update. The other four were saved in late 2026 and are not updated here. ' : ''}${LAG_NOTE} ${FISCAL_NOTE}`),
        ...cpiNote(Math.max(0, ...sorted(ctx.feeds.worldBank?.cpi).map((r) => r.year))),
        ...unread([arg.replace(/\bindia\b/i, '')]),
      ],
    },
    summary: `${headline}. ${sub}`,
    sources: [WORLD_BANK],
    pills: ['/gdp', '/inflation', '/reserves', '/tradebal'],
    _dataDate: savedOn(ctx),
  };
}

const LONG: Record<string, string> = { UK: 'United Kingdom', 'S. Africa': 'South Africa' };

async function indiaWorld(arg: string, ctx: RunContext): Promise<CardPayload> {
  const charts = await recordedCharts('indiaworld', '', ctx);
  const points = drawnIn<{ points: { label: string; x: number; y: number }[] }>(charts, 'scatter')?.points ?? [];
  const tens = drawnIn<{ items: { label: string; value: number }[] }>(charts, 'divbars')?.items ?? [];
  const now = bothYears(ctx).pop();
  const old = points.find((p) => p.label === 'India');
  if (!old || !now) return { error: 'The World Bank figures of the other countries did not load.', fix: 'Try /gdp for India alone.' };
  const others = points.filter((p) => p !== old).sort((a, b) => b.y - a.y);
  const nameIn = (p: { label: string }) => LONG[p.label] ?? p.label;
  const asked = others.find((p) => [p.label, nameIn(p)].some((w) => arg.toLowerCase().includes(w.toLowerCase())));
  const ahead = others.filter((p) => p.y > now.g).length;
  const revised = Math.abs(now.g - old.y) >= 0.1;
  const headline = `India grew ${level(now.g)} in ${now.year}, ${ahead ? `behind ${ahead} of` : 'faster than'} the ${others.length} other economies compared here`;
  const sub = `${asked ? `${nameIn(asked)} grew ${level(asked.y)}, and its prices rose ${level(asked.x)}` : `${ahead ? 'First' : 'Next'} was ${nameIn(others[0])} at ${level(others[0].y)}`}. Prices rose ${level(now.p)} in India.`;
  return {
    card: {
      kicker: `India against other large economies · ${now.year} · ${WORLD_BANK}`,
      accent: 'blue',
      headline,
      sub,
      tone: '',
      blocks: [
        {
          type: 'table',
          title: `Growth and inflation in ${now.year}`,
          headers: ['Economy', 'Growth', 'Inflation', '10-yr growth'],
          rows: [{ label: 'India', x: now.p, y: now.g }, ...others].sort((a, b) => b.y - a.y).map((p) => ({ cells: [p.label, level(p.y), level(p.x), level(p.label === 'India' ? tenYears(sorted(ctx.feeds.worldBank?.gdp)) : tens.find((t) => t.label === (LONG[p.label] ?? p.label))?.value)], highlight: p.label === 'India' || p === asked })),
        },
        note(`The other countries' figures were saved in late 2026 and are not updated here.${revised ? ` The World Bank has since changed India's growth for ${now.year} from ${level(old.y)} to ${level(now.g)}; the charts still show the first figure.` : ''}`),
        ...charts,
        note(`${LAG_NOTE} ${FISCAL_NOTE}`),
        ...cpiNote(now.year),
        ...unread([asked ? '' : arg.replace(/\bindia\b|\bvs\b/gi, '')]),
      ],
    },
    summary: `${headline}. ${sub}`,
    sources: [WORLD_BANK],
    pills: ['/gdp', '/inflation', '/macroclock IN', '/macroboard'],
    _dataDate: savedOn(ctx),
  };
}

/** Reserves, and the balance of what India earns and spends abroad: yearly figures that are held only as recorded. */
async function abroad(id: 'reserves' | 'tradebal', arg: string, ctx: RunContext): Promise<CardPayload> {
  const charts = await recordedCharts(id, '', ctx);
  const bars = drawnIn<{ items: { label: string; value: number }[]; avg?: number }>(charts, 'yearbars');
  const lines = drawnIn<{ series: { name: string; points: [number, number][] }[] }>(charts, 'balance')?.series ?? [];
  if (!bars?.items.length || !lines.length) return { error: 'The World Bank figures did not load.', fix: 'Try again in a minute.' };
  const money = id === 'reserves';
  const last = bars.items[bars.items.length - 1];
  const first = bars.items[0];
  const second = lines[lines.length - 1].points;
  const end = second[second.length - 1][1];
  const typed = yearTyped(arg, bars.items.map((b) => Number(b.label)));
  const at = bars.items.find((b) => Number(b.label) === typed.year) ?? last;
  const other = at === last ? end : second.find((p) => String(p[0]) === at.label)?.[1] ?? null;
  const headline = money
    ? `India held $${count(at.value)} billion in foreign reserves at the end of ${at.label}, gold included`
    : `India ${at.value < 0 ? 'spent more abroad than it earned' : 'earned more abroad than it spent'} in ${at.label}: a current account ${at.value < 0 ? 'deficit' : 'surplus'} of ${level(Math.abs(at.value))} of GDP`;
  const sub = money
    ? `${other == null ? '' : `That would pay for ${num(other, 1)} months of imports. `}It was $${count((at === last ? first : last).value)} billion in ${(at === last ? first : last).label}. Weekly figures come from the Reserve Bank of India and are not held here.`
    : `${other == null ? '' : `Goods and services alone were ${pct(other)} of GDP. `}The ten-year average of the current account is ${pct(bars.avg)}.`;
  const byYear = new Map(bars.items.map((b) => [b.label, b.value]));
  return {
    card: {
      kicker: `${money ? 'India\'s foreign reserves' : 'What India earns and spends abroad'} · yearly to ${last.label} · World Bank`,
      accent: 'blue',
      headline,
      sub,
      tone: '',
      blocks: [
        {
          type: 'table',
          title: money ? 'Reserves by year-end' : 'Balance by year, % of GDP',
          headers: money ? ['Year', 'Reserves', 'Months of imports'] : ['Year', 'Current account', 'Goods & services'],
          rows: [...byYear].reverse().slice(0, 6).map(([y, v]) => {
            const s = second.find((p) => String(p[0]) === y)?.[1];
            return { cells: money ? [y, `$${count(v)} bn`, s == null ? '—' : num(s, 1)] : [y, pct(v), pct(s)], tones: money ? [] : ['', toneOf(v), toneOf(s)], highlight: y === at.label };
          }),
        },
        ...charts,
        note(money ? 'Reserves are what a country can use to pay for imports and steady its currency. Three months of imports is a common minimum.' : 'The current account also counts money sent home by people working abroad, which is why it is smaller than the gap in goods and services.'),
        note(`Saved in late 2026 and not updated here. ${LAG_NOTE}`),
        ...typed.notes,
        ...unread([typed.rest]),
      ],
    },
    summary: `${headline}. ${sub}`,
    sources: [WORLD_BANK],
    pills: [money ? '/tradebal' : '/reserves', '/macroboard', '/fx', '/gdp'],
    _dataDate: `${last.label}-12-31`,
  };
}

export async function macroCard(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  if (id === 'fx') return fxCard(arg, ctx);
  if (id === 'fxboard') return fxBoard(arg, ctx);
  if (id === 'gdp' || id === 'inflation') return growthCard(id, arg, ctx);
  if (id === 'macroclock') return macroClock(arg, ctx);
  if (id === 'macroboard') return macroBoard(arg, ctx);
  if (id === 'indiaworld') return indiaWorld(arg, ctx);
  if (id === 'reserves' || id === 'tradebal') return abroad(id, arg, ctx);
  return null;
}
