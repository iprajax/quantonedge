/** A stock's year as a story, and how long it has been here. */
import { payouts } from '../../core/dataFiles';
import { indexHistory } from '../../core/indexHistory';
import type { CardPayload, IpoListing } from '../../types';
import { inr, pct, r2, toneOf } from '../format';
import { buildTag, cutPeriod, listed, niceDate, note, plural, quoteOf, sectorOf, sentence, shareChangesOf, shortHistory, type Snap } from '../kit';
import type { RunContext } from '../terminalEngine';
import { historyOf, type Asked } from './companyBase';
import { loadSector, peersOf, shown, wireRows } from './companyFacts';
import { PAYOUT_SOURCE } from './companyPayouts';
import { dayOf, earned, nameOfQuarter, profitOf, resultsOf, RESULTS_SOURCE } from './companyResults';
import { termsOf } from './eventsData';

/** A year of closes with its biggest days, its results and any split or bonus marked on it. */
export async function storylineCard({ sym, ctx }: Asked): Promise<CardPayload> {
  const held = historyOf(sym, 'The story of the year', ctx);
  if ('card' in held) return held.card;
  const { snap: s, subject } = held;
  const { dates, close } = subject.series;
  const cut = cutPeriod('1Y', dates, close);
  const nifty = indexHistory(ctx.panel, 'Nifty 50');
  const niftyOn = (day: string) => { const i = nifty.dates.indexOf(day); return i > 0 ? (nifty.close[i] / nifty.close[i - 1] - 1) * 100 : null; };
  const days = dates.slice(cut.start + 1).map((t, i) => ({ t, move: (close[cut.start + 1 + i] / close[cut.start + i] - 1) * 100, close: close[cut.start + 1 + i] })).sort((a, b) => b.move - a.move);
  const rises = days.filter((d) => d.move > 0).slice(0, 3);
  const falls = days.filter((d) => d.move < 0).slice(-3);
  const changes = ((await shareChangesOf(sym, ctx)) || []).filter((c) => c.exDate > dates[cut.start]);
  const said = (text: string) => sentence(termsOf(text).what);
  const short = (text: string) => { const { kinds, bonus } = termsOf(text); return bonus ? `Bonus ${bonus[0]}:${bonus[1]}${kinds.includes('Stock split') ? ' and split' : ''}` : kinds[0]; };
  const first = dates[cut.start];
  const [results, file] = await Promise.all([resultsOf(sym, ctx), payouts(buildTag(ctx))]);
  const filed = (results?.run || []).map((q) => ({ q, day: dayOf(q.filed), name: nameOfQuarter(q) })).filter((f) => f.day > first && f.day <= s.date);
  /** The results filed on this day, or since the session before it. */
  const resultsAt = (day: string) => filed.find((f) => f.day <= day && f.day >= dates[dates.indexOf(day) - 1]);
  const big = [...rises, ...falls].map((d) => ({ ...d, of: resultsAt(d.t) }));
  const dividends = (file?.paid[sym] || []).filter((p) => p[0] > first && p[0] <= s.date);
  const events = [
    ...big.map(({ t, move, of }) => ({ t, what: `Big ${move > 0 ? 'rise' : 'fall'}${of ? `, ${of.day === t ? 'the day' : 'the first session after'} its ${of.name} results were filed` : ''}`, label: move > 0 ? 'Best day' : 'Worst day', color: move > 0 ? 'green' : 'red', move: move as number | null })),
    ...filed.filter((f) => !big.some((d) => d.of === f)).map((f) => ({ t: f.day, what: `${f.name} results filed: ${earned(profitOf(f.q))}`, label: 'Results', color: 'blue', move: days.find((d) => d.t === f.day)?.move ?? null })),
    ...changes.map((c) => ({ t: c.exDate, what: `${said(c.text)} (the prices here are adjusted for it)`, label: short(c.text), color: 'violet', move: days.find((d) => d.t === c.exDate)?.move ?? null })),
  ].sort((a, b) => (a.t < b.t ? -1 : 1));
  const from = close[cut.start];
  const change = cut.change ?? 0;
  const span = s.r1y == null ? `since ${niceDate(s.since)}` : `in the year to ${niceDate(s.date)}`;
  const [best, worst] = [days[0], days[days.length - 1]];
  const year = { dates: dates.slice(cut.start), close: close.slice(cut.start) };
  const at = (v: number) => ({ t: year.dates[year.close.indexOf(v)], v: r2(v) });
  const headline = `${sym} ${change >= 0 ? 'rose' : 'fell'} ${Math.abs(change).toFixed(1)}% ${span}, from ${inr(from)} to ${inr(s.last)}`;
  return {
    card: {
      kicker: `The year in price · ${sym}`,
      accent: change >= 0 ? 'green' : 'red',
      headline,
      sub: `Best day ${pct(best.move)} on ${niceDate(best.t)}, worst ${pct(worst.move)} on ${niceDate(worst.t)}`,
      tone: toneOf(change) || 'blue',
      blocks: [
        { type: 'viz', viz: 'annotline', height: 270, data: { t: year.dates, v: year.close.map(r2), unit: '₹', yLabel: 'Close (₹)', events: events.map((e, i) => ({ t: e.t, n: i + 1, label: e.label, text: e.what, color: e.color, ...(e.move == null ? {} : { move: r2(e.move) }) })), rug: dividends.map((p) => ({ t: p[0], label: `${inr(p[3])} a share` })), hi: at(s.hi), lo: at(s.lo) }, caption: `The numbers match the table below.${dividends.length ? ' Small marks along the bottom are ex-dividend days.' : ''}` },
        { type: 'table', title: 'The days that mattered', headers: ['', 'Day', 'What', sym, 'Nifty 50'], rows: events.map((e, i) => ({ cells: [String(i + 1), niceDate(e.t), e.what, pct(e.move), pct(niftyOn(e.t))], tones: ['', '', '', toneOf(e.move), toneOf(niftyOn(e.t))] })) },
        ...wireRows(sym, ctx, 3),
        note(`Its three best and three worst days, by the size of the move${filed.length ? ', and the days its results were filed. Results often come after trading ends, so the price may answer a day later' : ''}. ${dividends.length ? `It paid ${inr(dividends.reduce((t, p) => t + p[3], 0))} a share in ${plural(dividends.length, 'dividend')} in this time, which the prices do not count. ` : ''}A year of its other filings is not on the website, so what else happened on those days is not known here.${s.r1y == null ? ` Its ${shortHistory(s)}.` : ''}`),
      ],
    },
    summary: `${headline}. Its best day was ${pct(best.move)} on ${niceDate(best.t)} and its worst ${pct(worst.move)} on ${niceDate(worst.t)}.`,
    sources: ['NSE closing prices', 'NSE splits and bonuses', ...(filed.length ? [RESULTS_SOURCE] : []), ...(dividends.length ? [PAYOUT_SOURCE] : [])],
    symbols: [sym],
    pills: [...(filed.length ? [`/qoq ${sym}`] : []), `/ta ${sym}`, `/drawdown ${sym}`, `/filings ${sym}`, `/why ${sym}`],
    _dataDate: s.date,
  };
}

/** How far back the prices go for a stock and its peers, and the return since. NSE's listing dates are only held for recent IPOs. */
/** A new listing with too few closes for a chart: its issue price, first close and latest close. */
function justListed(ipo: IpoListing, ctx: RunContext): CardPayload | null {
  const q = quoteOf(ipo.symbol, ctx);
  if (!q) return null;
  const since = (q.close / ipo.issue - 1) * 100;
  const headline = `${ipo.symbol} came to market on ${niceDate(ipo.listed)} at ${inr(ipo.issue)}, and has ${since >= 0 ? 'gained' : 'lost'} ${Math.abs(since).toFixed(1)}% since`;
  const row = (what: string, day: string, price: number) => ({ cells: [what, day, inr(price), what === 'Issue price' ? '—' : pct((price / ipo.issue - 1) * 100)], tones: ['', '', '', toneOf(price - ipo.issue)] });
  return {
    card: {
      kicker: `How long it has traded · ${ipo.symbol}`,
      accent: since >= 0 ? 'green' : 'red',
      headline,
      sub: `Now ${inr(q.close)} on ${niceDate(q.date)}. Too new for a chart`,
      tone: toneOf(since) || 'blue',
      blocks: [
        { type: 'table', title: `${ipo.name}, ${ipo.board}`, headers: ['', 'Date', 'Price', 'Against the issue'], rows: [row('Issue price', '—', ipo.issue), row('First close', niceDate(ipo.listed), ipo.firstClose), row('Latest close', niceDate(q.date), q.close)] },
      ],
    },
    summary: `${headline}. It closed its first day at ${inr(ipo.firstClose)}, and is now at ${inr(q.close)} on ${niceDate(q.date)}.`,
    sources: ['NSE IPO listings', 'NSE closing prices'],
    symbols: [ipo.symbol],
    pills: [`/quote ${ipo.symbol}`, '/listings', '/ipogains'],
    _dataDate: q.date,
  };
}

export async function vintageCard({ sym, ctx }: Asked): Promise<CardPayload> {
  const held = historyOf(sym, 'The return since the first price', ctx);
  const ipo = ctx.feeds.ipo?.listed.find((x) => x.symbol === sym);
  if ('card' in held) return (ipo && justListed(ipo, ctx)) || held.card;
  const { snap: s, subject } = held;
  const sector = sectorOf(sym, ctx);
  await loadSector(sector, ctx);
  const start = ctx.panel.dates[0];
  const years = (x: Snap) => (Date.parse(x.date) - Date.parse(x.since)) / (365.25 * 86_400_000);
  const yearly = (x: Snap) => (x.sinceReturn == null || years(x) < 1 ? null : ((1 + x.sinceReturn / 100) ** (1 / years(x)) - 1) * 100);
  const peers = peersOf(sym, sector, ctx).sort((a, b) => (b.sinceReturn ?? 0) - (a.sinceReturn ?? 0));
  const later = peers.filter((p) => p.since > start);
  const nifty = indexHistory(ctx.panel, 'Nifty 50');
  const sectorLine = sector?.index ? indexHistory(ctx.panel, sector.index) : null;
  const t = subject.series.dates;
  const step = Math.max(1, Math.floor(t.length / 150));
  const days = t.filter((_, i) => i % step === 0 || i === t.length - 1);
  const line = (name: string, color: string, h: { dates: string[]; close: number[] }) => {
    const on = new Map(h.dates.map((d, i) => [d, h.close[i]]));
    const base = on.get(days[0]);
    return base ? [{ name, color, v: days.map((d) => (on.has(d) ? r2((on.get(d)! / base) * 100) : null)) }] : [];
  };
  const headline = ipo
    ? `${sym} came to market on ${niceDate(ipo.listed)} at ${inr(ipo.issue)}, and has ${s.last >= ipo.issue ? 'gained' : 'lost'} ${Math.abs((s.last / ipo.issue - 1) * 100).toFixed(1)}% since`
    : `${sym} has ${(s.sinceReturn ?? 0) >= 0 ? 'gained' : 'lost'} ${Math.abs(s.sinceReturn ?? 0).toFixed(1)}% since ${niceDate(s.since)}, the first price held here`;
  const sub = ipo ? `Now ${inr(s.last)} on ${niceDate(s.date)}` : 'When it first listed on NSE is not on the website: those dates are held for IPOs of the past six months only';
  return {
    card: {
      kicker: `How long it has traded · ${sym}`,
      accent: toneOf(s.sinceReturn) === 'down' ? 'red' : 'green',
      headline,
      sub,
      tone: toneOf(s.sinceReturn) || 'blue',
      blocks: [
        { type: 'viz', viz: 'multiline', height: 215, data: { t: days, base: 100, yLabel: 'Value of ₹100', series: [...line(sym, 'blue', subject.series), ...(sectorLine ? line(sector!.index!.replace(/^Nifty /, ''), 'saffron', sectorLine) : []), ...line('Nifty 50', 'green', nifty)] }, caption: `₹100 in each on ${niceDate(days[0])}, to ${niceDate(s.date)}. Dividends are not counted.` },
        ...(peers.length > 1
          ? [{ type: 'table' as const, title: `${sector!.list}: ${peers.length} stocks, best first${peers.length > 20 ? ', 20 shown' : ''}`, headers: ['Stock', 'Prices from', 'Since then', 'A year'], rows: shown(peers, sym, 20).map((p) => ({ cells: [p.sym, niceDate(p.since), pct(p.sinceReturn), pct(yearly(p))], tones: ['', '', toneOf(p.sinceReturn), toneOf(yearly(p))], highlight: p.sym === sym, action: `/vintage ${p.sym}` })) }]
          : []),
        note(`Prices here start on ${niceDate(start)}.${later.length ? ` ${listed(later.slice(0, 4).map((p) => p.sym))}${later.length > 4 ? ` and ${later.length - 4} more` : ''} ${later.length === 1 ? 'starts' : 'start'} later, because of a listing, a demerger or a new code.` : ''} Compare returns only between stocks that start on the same day.`),
      ],
    },
    summary: `${headline}.${ipo ? '' : ` ${sub}.`}`,
    sources: ['NSE closing prices', ...(ipo ? ['NSE IPO listings'] : [])],
    symbols: [sym],
    pills: [`/returns ${sym}`, `/peers ${sym}`, `/storyline ${sym}`, '/listings'],
    _dataDate: s.date,
  };
}
