/** The state of the market on one card: its mood, its breadth, its trend and the day in brief. */
import { formatNewsTime, newsTimeMs } from '../../core/marketRefresher';
import type { CardBlock, CardPayload, CardRow } from '../../types';
import { level, num, pct, r2, r4, toneOf } from '../format';
import { coreSnaps, count, crore, isFund, marketBreadth, membersOf, niceDate, NIFTY, plural, snapOf, snapsIn, tradedCompanies, withFigures, type Snap } from '../kit';
import { indexReturn } from '../../core/indexHistory';
import type { RunContext } from '../terminalEngine';
import { onMarkets } from './eventsData';
import { MOOD_PARTS, marketHistory, moodHistory, moodWord, regimeOf, type Mood } from './marketHistory';
import { BIG_MOVE, bigMoves, closeDay, noListCard, readScope, wholeMarketNote } from './marketShared';
import { breadthInside } from './marketStocks';
import { shortName } from './sectorKit';

const size = (chg: number) => `${Math.abs(chg).toFixed(2)}%`;
const wentTo = (chg: number) => (Math.abs(chg) < 0.005 ? 'did not change' : `${chg > 0 ? 'rose' : 'fell'} ${size(chg)}`);

/** The Nifty 50's move on the latest session. Null when its last value is from an earlier one. */
function niftyMove(ctx: RunContext): number | null {
  const idx = ctx.panel.indices[NIFTY];
  return idx && idx.date === ctx.panel.asOf ? idx.chg : null;
}

/** "2,135 of 3,468 … rose and 1,258 fell, while the Nifty 50 fell 0.14%": shows at once when the index hides what most stocks did. */
function wholeMarket(ctx: RunContext): { line: string; hidden: string } {
  const { all, leading } = marketBreadth(ctx);
  const b = all || leading;
  const nifty = niftyMove(ctx);
  const noun = all ? 'NSE stocks and funds' : 'leading NSE stocks';
  const most = b.rose > b.fell ? 1 : b.fell > b.rose ? -1 : 0;
  const line = `${count(b.rose)} of ${count(b.total)} ${noun} rose and ${count(b.fell)} fell`;
  return {
    line,
    hidden: nifty == null || !most || Math.sign(nifty) === most || Math.abs(nifty) < 0.005 ? '' : `The Nifty 50 ${wentTo(nifty)}, but ${most > 0 ? 'more stocks rose than fell' : 'more stocks fell than rose'}.`,
  };
}

const niftyLine = (ctx: RunContext) => {
  const chg = niftyMove(ctx);
  return chg == null ? '' : `Nifty 50 ${num(ctx.panel.indices[NIFTY].close)} (${pct(chg, 2)})`;
};

const moodGauge = (score: number, before: number | null): CardBlock => ({
  type: 'gauge',
  title: 'Market mood',
  value: Math.round(score),
  label: moodWord(score),
  sub: before == null ? 'From 0 (fear) to 100 (greed)' : `The day before: ${Math.round(before)}`,
  left: 'Fear',
  right: 'Greed',
});

const sectorMoves = (ctx: RunContext, move: (name: string) => number | null) =>
  Object.keys(ctx.panel.sectorMembers)
    .filter((n) => n.startsWith('Nifty') && ctx.panel.indices[n])
    .flatMap((name) => {
      const v = move(name);
      return v == null ? [] : [{ name, label: shortName(name), v }];
    })
    .sort((a, b) => b.v - a.v);

// ─── /mood ──────────────────────────────────────────────────────────────────

export function moodCard(ctx: RunContext): CardPayload {
  const h = marketHistory(ctx);
  const moods = moodHistory(h);
  const last = h.dates.length - 1;
  const now = moods[last];
  const day = closeDay(ctx);
  const { leading } = marketBreadth(ctx);
  const market = wholeMarket(ctx);
  if (!now) return shortMood(ctx);
  const at = (back: number): Mood | null => moods[last - back] || null;
  const since = h.dates.map((d, t) => ({ d, m: moods[t] })).filter((x): x is { d: string; m: Mood } => x.m != null);
  const recent = since.slice(-120);
  const yearly = since.slice(-252);
  const score = Math.round(now.score);
  const lower = yearly.filter((x) => x.m.score < now.score).length;
  const ranked = MOOD_PARTS.map(([id, label, what]) => ({ label, what, v: now.parts[id] })).sort((a, b) => b.v - a.v);
  const headline = `Mood ${score} of 100: ${moodWord(now.score)}`;
  return {
    card: {
      kicker: `Market mood · ${day}`,
      accent: score < 45 ? 'red' : score > 55 ? 'green' : 'blue',
      headline,
      sub: `Close of ${day}. ${market.line}. ${niftyLine(ctx)}`,
      blocks: [
        moodGauge(now.score, at(1)?.score ?? null),
        ...(market.hidden ? [{ type: 'note' as const, text: market.hidden }] : []),
        {
          type: 'table',
          title: 'The six parts, each from 0 (fear) to 100 (greed)',
          headers: ['Part', 'What it measures', 'Score'],
          rows: ranked.map((p) => ({ cells: [p.label, p.what, `${Math.round(p.v)}`], tones: ['', '', p.v >= 55 ? 'up' : p.v < 45 ? 'down' : 'blue'] })),
        },
        {
          type: 'viz',
          viz: 'oscillator',
          height: 210,
          data: {
            t: recent.map((x) => x.d),
            line: recent.map((x) => Math.round(x.m.score * 10) / 10),
            name: 'Mood',
            color: 'blue',
            min: 0,
            max: 100,
            digits: 0,
            yLabel: 'Mood, 0 to 100',
            xLabel: `Last ${recent.length} sessions`,
            zones: [
              { from: 0, to: 25, color: 'red', label: 'Extreme fear' },
              { from: 75, to: 100, color: 'green', label: 'Extreme greed' },
            ],
            thresholds: [{ value: 50, label: 'Neutral' }],
          },
          caption: `Mood at each close since ${niceDate(recent[0].d)}, worked out the same way every day.`,
        },
        {
          type: 'kpis',
          items: [
            { label: 'A week ago', value: at(5) ? `${Math.round(at(5)!.score)}` : '—', sub: at(5) ? moodWord(at(5)!.score) : '' },
            { label: 'A month ago', value: at(21) ? `${Math.round(at(21)!.score)}` : '—', sub: at(21) ? moodWord(at(21)!.score) : '' },
            { label: 'Lower than this', value: `${Math.round((lower / yearly.length) * 100)}%`, sub: `of the last ${yearly.length} sessions` },
          ],
        },
        {
          type: 'note',
          text: `The mood is the plain average of the six parts, over the ${leading.total} leading stocks that traded (${leading.rose} rose, ${leading.fell} fell). Under 25 is extreme fear, under 45 fear, 45 to 55 neutral, over 55 greed, over 75 extreme greed. It describes the day and does not predict the next.`,
        },
      ],
    },
    summary: `${headline} at the close of ${day}. Highest part: ${ranked[0].label.toLowerCase()} (${Math.round(ranked[0].v)}); lowest: ${ranked[5].label.toLowerCase()} (${Math.round(ranked[5].v)}). ${market.line}; among ${leading.total} leading stocks ${leading.rose} rose and ${leading.fell} fell. ${niftyLine(ctx)}.`,
    sources: ['NSE History', 'NSE Indices'],
    pills: ['/breadth', '/regime', '/above200', '/hilo'],
  };
}

/** Before a year of prices is held there is no honest mood: new highs and calm both need one. */
function shortMood(ctx: RunContext): CardPayload {
  const day = closeDay(ctx);
  return {
    card: { kicker: `Market mood · ${day}`, accent: 'blue', headline: 'Not enough price history for a mood score', sub: `It needs more than a year of closes; ${ctx.panel.dates.length} sessions are held`, blocks: [{ type: 'note', text: `${wholeMarket(ctx).line} on ${day}.` }] },
    summary: `A mood score needs more than a year of closes. ${wholeMarket(ctx).line} on ${day}.`,
    sources: ['NSE History'],
    pills: ['/breadth', '/movers'],
  };
}

// ─── /breadth ───────────────────────────────────────────────────────────────

export async function breadthCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const scope = await readScope(arg, ctx);
  if (scope.kind === 'nolist') return noListCard('breadth', scope.name, ctx);
  if (scope.kind === 'group') return breadthInside(scope, 'moves', ctx);
  const { all, leading } = marketBreadth(ctx);
  const b = all || leading;
  const day = closeDay(ctx);
  const market = wholeMarket(ctx);
  const tally = (changes: number[]) => ({ rose: changes.filter((c) => c > 0).length, fell: changes.filter((c) => c < 0).length, total: changes.length });
  const row = (label: string, c: { rose: number; fell: number; total: number }, action?: string) => ({
    cells: [label, count(c.rose), count(c.fell), c.fell ? num(c.rose / c.fell) : '—'],
    tones: ['', 'up', 'down', c.rose > c.fell ? 'up' : c.fell > c.rose ? 'down' : 'blue'],
    ...(action ? { action } : {}),
  });
  const indexRows = ['Nifty 50', 'Nifty Next 50', 'Nifty Midcap 150', 'Nifty Smallcap 250'].flatMap((name) => {
    const members = membersOf(name, ctx);
    const list = members && snapsIn(members, ctx).flatMap((s) => s.r1d ?? []);
    return list?.length ? [row(name, tally(list), `/heatmap ${name}`)] : [];
  });
  const ratio = b.fell ? b.rose / b.fell : null;
  const headline = `${count(b.rose)} rose, ${count(b.fell)} fell${ratio == null ? '' : `: ${num(ratio)} up for each one down`}`;
  const noun = all ? 'NSE stocks and funds that traded' : leading.label;
  return {
    card: {
      kicker: `NSE breadth · ${day}`,
      accent: b.rose >= b.fell ? 'green' : 'red',
      headline,
      sub: `Of ${count(b.total)} ${noun} on ${day}; ${count(b.unchanged)} did not change. ${niftyLine(ctx)}`,
      tone: b.rose >= b.fell ? 'up' : 'down',
      blocks: [
        ...(await wholeMarketNote(arg, 'ta', 'breadth', ctx)),
        ...(market.hidden ? [{ type: 'note' as const, text: market.hidden }] : []),
        {
          type: 'viz',
          viz: 'donut',
          height: 175,
          data: {
            centre: ratio == null ? count(b.rose) : num(ratio),
            centreLabel: ratio == null ? 'rose' : 'up per down',
            nameLabel: 'On the day',
            valueLabel: 'Stocks',
            unit: '',
            items: [
              { label: 'Rose', value: b.rose, color: 'green' },
              { label: 'Fell', value: b.fell, color: 'red' },
              { label: 'No change', value: b.unchanged, color: 'muted' },
            ],
          },
          caption: `Every one of the ${count(b.total)} ${noun} on ${day}.`,
        },
        {
          type: 'table',
          title: 'The same count, group by group',
          headers: ['Group', 'Rose', 'Fell', 'Up per down'],
          rows: [
            ...(all ? [row('All NSE', all), row('Companies only', tally(tradedCompanies(ctx).map((u) => u.chg)), '/movers')] : []),
            row('Leading stocks', leading),
            ...indexRows,
          ],
        },
        {
          type: 'stats',
          items: [
            { label: 'Leading stocks above their 50-day average', value: `${leading.above50} of ${leading.has50} (${level((leading.above50 / leading.has50) * 100, 0)})` },
            { label: 'Above their 200-day average', value: `${leading.above200} of ${leading.has200} (${level((leading.above200 / leading.has200) * 100, 0)})` },
          ],
        },
        { type: 'note', text: 'Breadth counts stocks and ignores their size, while the Nifty 50 gives its largest companies the most weight. That is why the two can point different ways.' },
      ],
    },
    summary: `${headline} on the NSE on ${day} (${count(b.total)} ${noun}, ${count(b.unchanged)} unchanged). ${market.hidden} Among ${leading.label}: ${leading.rose} rose, ${leading.fell} fell. ${niftyLine(ctx)}.`.replace(/\s+/g, ' '),
    sources: ['NSE Archives', 'NSE History'],
    pills: ['/adline', '/breadthmap', '/mood', '/movers'],
  };
}

// ─── /regime ────────────────────────────────────────────────────────────────

/** % of leading stocks above their 50-day and 200-day averages over the last `days` sessions. */
function aboveLines(ctx: RunContext, days: number): CardBlock[] {
  const h = marketHistory(ctx);
  const from = Math.max(h.dates.length - days, h.above[200].findIndex((v) => v != null));
  return from < 0
    ? []
    : [
        {
          type: 'viz',
          viz: 'multiline',
          height: 200,
          data: {
            t: h.dates.slice(from),
            base: 50,
            yLabel: '% of stocks',
            xLabel: `Last ${h.dates.length - from} sessions`,
            series: [
              { name: 'Above 50-day', color: 'blue', v: h.above[50].slice(from).map((v) => r2(v ?? 0)) },
              { name: 'Above 200-day', color: 'saffron', v: h.above[200].slice(from).map((v) => r2(v ?? 0)) },
            ],
          },
          caption: `Share of leading stocks above their own average price of the last 50 and 200 sessions, since ${niceDate(h.dates[from])}.`,
        },
      ];
}

function regimeNow(ctx: RunContext) {
  const { leading } = marketBreadth(ctx);
  const above50 = (leading.above50 / Math.max(1, leading.has50)) * 100;
  const above200 = (leading.above200 / Math.max(1, leading.has200)) * 100;
  const h = marketHistory(ctx);
  const last = h.dates.length - 1;
  return { leading, above50, above200, h, last, ...regimeOf(above200, above50) };
}

export function regimeCard(ctx: RunContext): CardPayload {
  const { leading, above50, above200, h, last, label, why, tone } = regimeNow(ctx);
  const day = closeDay(ctx);
  const back = (n: number) => (h.average[last] / h.average[last - n] - 1) * 100;
  const calm = moodHistory(h)[last]?.parts.calm;
  const state = (back200: number | null, back50: number | null) => (back200 == null || back50 == null ? '—' : regimeOf(back200, back50).label);
  const past = (n: number) => state(h.above[200][last - n], h.above[50][last - n]);
  return {
    card: {
      kicker: `Market regime · ${day}`,
      accent: tone === 'up' ? 'green' : tone === 'down' ? 'red' : tone === 'warn' ? 'saffron' : 'blue',
      headline: `${label}: ${level(above200, 0)} of leading stocks are above their 200-day average`,
      sub: `Close of ${day}. ${level(above50, 0)} are above their 50-day average. Called this because ${why}`,
      tone,
      blocks: [
        ...aboveLines(ctx, 252),
        { type: 'breadth', title: `${leading.label} on ${day}`, up: leading.rose, down: leading.fell, flat: leading.unchanged },
        {
          type: 'table',
          title: 'What it is made of',
          headers: ['Measure', 'Now', 'A month ago'],
          rows: [
            { cells: ['State of the market', label, past(21)] },
            { cells: ['Above the 200-day average', level(above200, 0), level(h.above[200][last - 21], 0)] },
            { cells: ['Above the 50-day average', level(above50, 0), level(h.above[50][last - 21], 0)] },
            { cells: ['New 52-week highs and lows', `${h.highs[last] ?? '—'} and ${h.lows[last] ?? '—'}`, `${h.highs[last - 21] ?? '—'} and ${h.lows[last - 21] ?? '—'}`] },
            { cells: ['Average stock over 21 sessions', pct(back(21)), pct((h.average[last - 21] / h.average[last - 42] - 1) * 100)] },
            ...(calm == null ? [] : [{ cells: ['Price swings of the last 20 sessions', `Larger than in ${Math.round(100 - calm)}% of the past year`, moodHistory(h)[last - 21] ? `${Math.round(100 - moodHistory(h)[last - 21]!.parts.calm)}%` : '—'] }]),
          ],
        },
        {
          type: 'note',
          text: 'Broad uptrend: 60% or more above the 200-day average and 55% above the 50-day. Broad downtrend: 40% or less and 45% or less. Recovering or weakening: the 50-day share is more than 10 points ahead of or behind the 200-day share. Anything else is mixed.',
        },
      ],
    },
    summary: `${label} at the close of ${day}: ${level(above200, 0)} of leading stocks are above their 200-day average and ${level(above50, 0)} above their 50-day. ${h.highs[last] ?? 0} new 52-week highs and ${h.lows[last] ?? 0} new lows; ${leading.rose} rose and ${leading.fell} fell. A month ago: ${past(21).toLowerCase()}.`,
    sources: ['NSE History'],
    pills: ['/above200', '/mood', '/hilo', '/sectorboard'],
  };
}

// ─── Unusual today, for /pulse and /brief ───────────────────────────────────

const heaviest = (ctx: RunContext) => withFigures(coreSnaps(ctx), 'volRatio', 'r1d', 'turnoverCr').filter((s) => s.turnoverCr >= 25).sort((a, b) => b.volRatio - a.volRatio)[0] as (Snap & { volRatio: number; r1d: number }) | undefined;

function unusualRows(ctx: RunContext): CardRow[] {
  const all = tradedCompanies(ctx);
  const busy = [...all].sort((a, b) => b.valCr - a.valCr)[0];
  const big = all.filter((u) => u.valCr >= BIG_MOVE.crore).sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg))[0];
  const quick = bigMoves(all);
  const heavy = heaviest(ctx);
  const aged = all.filter((u) => u.hi52 && u.lo52);
  const highs = aged.filter((u) => u.close >= u.hi52!).length;
  const lows = aged.filter((u) => u.close <= u.lo52!).length;
  return [
    ...(big ? [{ title: big.sym, sub: `Biggest move among stocks with ₹${BIG_MOVE.crore} Cr or more traded`, value: pct(big.chg, 2), tone: toneOf(big.chg), action: `/why ${big.sym}` }] : []),
    ...(busy ? [{ title: busy.sym, sub: `Most money traded: ${crore(busy.valCr)}`, value: pct(busy.chg, 2), tone: toneOf(busy.chg), action: `/why ${busy.sym}` }] : []),
    ...(heavy ? [{ title: heavy.sym, sub: `Volume ${num(heavy.volRatio, 1)} times its 20-day average, the most of any leading stock`, value: pct(heavy.r1d, 2), tone: toneOf(heavy.r1d), action: `/why ${heavy.sym}` }] : []),
    ...(aged.length ? [{ title: 'New 52-week highs and lows', sub: `Among ${count(aged.length)} NSE companies with a year of prices`, value: `${highs} and ${lows}`, tone: (highs >= lows ? 'up' : 'down') as 'up' | 'down', action: '/highs' }] : []),
    ...(quick.length ? [{ title: 'Big move, little delivery', sub: `Moved ${BIG_MOVE.chg}% or more with under ${BIG_MOVE.delivery}% of shares delivered`, value: plural(quick.length, 'stock'), action: '/intradaychurn' }] : []),
  ];
}

/** The feeds carry films and weather too, and lists of stocks to buy. Neither belongs under the state of the market. */
const MONEY = /\b(?:shares?(?!\s+(?:an?|the|his|her|their|new|first|photos?|pics?|pictures?|videos?|glimpse|details|selfies?)\b)|stocks?|nifty|sensex|markets?|sebi|rbi|ipos?|banks?|rupee|crores?|profits?|revenue|sales|investors?|gold|silver|crude|oil|inflation|gdp|budget|tariffs?|tax|gst|exports?|fiis?|dividends?|bonds?|funds?|results|q[1-4])\b/i;
const TIP = /\b(?:upside|target price|multibagger|top picks?|stocks? to (?:buy|sell|watch)|(?:buy|sell) or|should you|according to analysts|recommend\w*)\b/i;

// ─── /pulse ─────────────────────────────────────────────────────────────────

export function pulseCard(ctx: RunContext): CardPayload {
  const day = closeDay(ctx);
  const h = marketHistory(ctx);
  const last = h.dates.length - 1;
  const moods = moodHistory(h);
  const mood = moods[last];
  const { leading } = marketBreadth(ctx);
  const market = wholeMarket(ctx);
  const all = tradedCompanies(ctx);
  const busiest = all.length
    ? [...all].sort((a, b) => b.valCr - a.valCr).slice(0, 20).map((u) => ({ label: u.sym, value: u.valCr * 1e7, change: u.chg, price: u.close }))
    : withFigures(coreSnaps(ctx), 'turnoverCr', 'r1d').sort((a, b) => b.turnoverCr - a.turnoverCr).slice(0, 20).map((s) => ({ label: s.sym, value: s.turnoverCr * 1e7, change: r2(s.r1d), price: r2(s.last) }));
  const sectors = sectorMoves(ctx, (n) => (ctx.panel.indices[n].date === ctx.panel.asOf ? ctx.panel.indices[n].chg : null));
  const ends = sectors.length > 8 ? [...sectors.slice(0, 4), ...sectors.slice(-4)] : sectors;
  const unusual = unusualRows(ctx);
  const news = ctx.feeds.news.filter((n) => MONEY.test(n.title) && !TIP.test(n.title) && onMarkets(n.title, n.link, ctx)).sort((a, b) => newsTimeMs(b.pubDate) - newsTimeMs(a.pubDate)).slice(0, 4);
  const headline = `${niftyLine(ctx) || market.line}${mood ? ` · mood ${Math.round(mood.score)}, ${moodWord(mood.score).toLowerCase()}` : ''}`;
  return {
    card: {
      kicker: `Market pulse · ${day}`,
      accent: (niftyMove(ctx) || 0) >= 0 ? 'green' : 'red',
      headline,
      sub: `Close of ${day}. ${market.line}`,
      tone: toneOf(niftyMove(ctx)),
      blocks: [
        {
          type: 'tape',
          items: [NIFTY, 'Nifty Bank', 'Nifty Midcap 150', 'Nifty Smallcap 250', 'India VIX'].flatMap((name) => {
            const idx = ctx.panel.indices[name];
            return idx && idx.date === ctx.panel.asOf ? [{ label: name.replace('Nifty ', '').replace(/^50$/, 'Nifty 50'), value: num(idx.close, idx.close < 1000 ? 2 : 0), change: idx.chg, action: name === 'India VIX' ? '/vix' : `/sector ${name}` }] : [];
          }),
        },
        ...(market.hidden ? [{ type: 'note' as const, text: market.hidden }] : []),
        ...(mood ? [moodGauge(mood.score, moods[last - 1]?.score ?? null)] : []),
        { type: 'breadth', title: `${leading.label} on ${day}`, up: leading.rose, down: leading.fell, flat: leading.unchanged },
        {
          type: 'viz',
          viz: 'treemap',
          height: 250,
          data: { items: busiest },
          caption: `The ${busiest.length} NSE stocks with the most money traded on ${day}. Bigger tile: more rupees. Colour: the day's move.`,
        },
        ...(ends.length
          ? [{ type: 'bars' as const, title: `Sector indices that rose and fell most on ${day}`, unit: '%', rows: ends.map((r) => ({ label: r.label, value: r2(r.v), action: `/sector ${r.name}` })) }]
          : []),
        ...(unusual.length ? [{ type: 'rows' as const, title: 'What stood out', rows: unusual }] : []),
        ...(news.length ? [{ type: 'rows' as const, title: 'Latest market headlines', rows: news.map((n) => ({ title: n.title, sub: `${n.source} · ${formatNewsTime(n.pubDate)}`, action: n.link })) }] : []),
      ],
    },
    summary: `${headline} at the close of ${day}. ${market.line}. ${market.hidden} ${sectors.length ? `Best sector ${sectors[0].label} (${pct(sectors[0].v, 2)}), worst ${sectors[sectors.length - 1].label} (${pct(sectors[sectors.length - 1].v, 2)}).` : ''}`.replace(/\s+/g, ' ').trim(),
    sources: ['NSE Archives', 'NSE Indices', 'News feeds'],
    pills: ['/breadth', '/mood', '/movers', '/news', '/brief'],
  };
}

// ─── /brief ─────────────────────────────────────────────────────────────────

export function briefCard(ctx: RunContext): CardPayload {
  const day = closeDay(ctx);
  const { label, tone, above200, h, last } = regimeNow(ctx);
  const week = (name: string) => indexReturn(ctx.panel, name, '1W');
  const from = h.dates[last - 5];
  const nifty = week(NIFTY);
  const typical = (h.average[last] / h.average[last - 5] - 1) * 100;
  const sectors = sectorMoves(ctx, week);
  const indices = [NIFTY, 'Nifty Bank', 'Nifty Midcap 150', 'Nifty Smallcap 250'].filter((n) => week(n) != null);
  const mine = ctx.watchlist.flatMap((w) => {
    const s = isFund(w, ctx) ? null : snapOf(w, ctx);
    return s && s.r1w != null ? [s] : [];
  });
  const headline = `${label}; the Nifty 50 ${nifty == null ? 'has no weekly figure' : `${wentTo(nifty)} over the week`}`;
  return {
    card: {
      kicker: `The market in brief · ${day}`,
      accent: tone === 'up' ? 'green' : tone === 'down' ? 'red' : tone === 'warn' ? 'saffron' : 'blue',
      headline,
      sub: `Close of ${day} against ${niceDate(from)}, five sessions earlier. ${level(above200, 0)} of leading stocks are above their 200-day average`,
      tone: toneOf(nifty),
      blocks: [
        { type: 'kpis', items: [...indices.map((n) => ({ label: n.replace(/^Nifty (?=\D)/, ''), value: num(ctx.panel.indices[n].close, 0), change: r2(week(n)!) })), { label: 'Average leading stock', value: pct(typical, 2), sub: 'over the week' }] },
        ...(sectors.length
          ? [
              {
                type: 'viz' as const,
                viz: 'divbars',
                height: 40 + sectors.length * 19,
                data: { unit: '%', digits: 2, xLabel: `Change since ${niceDate(from)}`, yLabel: 'NSE sector', legend: ['Rose', 'Fell'], items: sectors.map((r) => ({ label: r.label, value: r4(r.v) })) },
                caption: `All ${sectors.length} NSE sector indices over five sessions, best first.`,
              },
            ]
          : []),
        ...aboveLines(ctx, 189),
        { type: 'rows', title: `What stood out on ${day}`, rows: unusualRows(ctx) },
        ...(mine.length ? [{ type: 'rows' as const, title: 'Your watchlist over the week', rows: mine.slice(0, 6).map((s) => ({ title: s.sym, sub: `${pct(s.r1d, 2)} on the day`, value: pct(s.r1w), tone: toneOf(s.r1w), action: `/ta ${s.sym}` })) }] : []),
      ],
    },
    summary: `${headline} (close of ${day}). The average leading stock changed ${pct(typical, 2)}. ${sectors.length ? `Best sector this week: ${sectors[0].label} (${pct(sectors[0].v)}); worst: ${sectors[sectors.length - 1].label} (${pct(sectors[sectors.length - 1].v)}).` : ''}`.trim(),
    sources: ['NSE Indices', 'NSE History', 'NSE Archives'],
    pills: ['/regime', '/pulse', '/sectorboard', '/movers', '/news'],
  };
}

