/**
 * Cards for plain questions: is the market open, when is the next holiday, why did a stock move, which company is meant.
 * Everything shown is read from the files on the device, and a part that is missing from them is said to be missing.
 */
import { allDeals } from '../../core/deals';
import { indexHistory } from '../../core/indexHistory';
import { formatIsoDate, formatNewsTime, getMarketSessionPhase, toIstParts } from '../../core/marketRefresher';
import { closeNames, NOT_LISTED, stocksInSentence } from '../../core/sentenceStocks';
import { indexIn, stocksIn } from '../../core/stockLookup';
import type { CardBlock, CardPayload, CardRow, KpiItem, UniverseStock } from '../../types';
import { num, pct, r2, toneOf } from '../format';
import { crore, daySplit, indexDayMove, isFund, loadHistory, MONTHS, moved, niceDate, quoteOf, sectorOf, seriesOf, signed, type DaySplit } from '../kit';
import { priceOnlyCard } from '../plainCards';
import { MIN_CLOSES } from '../../core/stockHistory';
import { spanStart } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { answerCard } from './answers';
import { filingWords, wireAbout } from './companyWire';

const DAY_MS = 86_400_000;
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const addDays = (iso: string, n: number) => new Date(utc(iso).getTime() + n * DAY_MS).toISOString().slice(0, 10);
export const weekday = (iso: string) => utc(iso).getUTCDay();
export const longDate = (iso: string, year = false) =>
  new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', ...(year ? { year: 'numeric' as const } : {}), timeZone: 'UTC' }).format(utc(iso)).replace(/,/g, '');
export const plainName = (name: string) => name.replace(/\s+(?:Limited|Ltd\.?)$/i, '');
export const nameOf = (sym: string, ctx: RunContext) => plainName(ctx.ontology.resolveExact(sym)?.shortName || ctx.universe?.bySymbol.get(sym)?.name || ctx.panel.names[sym] || sym);

// ─── Is the market open ─────────────────────────────────────────────────────

/** The day a question means: "tomorrow", "friday", "26 jan", "2027-01-26". Null when it names none. */
function dayAsked(arg: string, today: string): string | null {
  const a = arg.trim().toLowerCase();
  if (/^\d{4}-\d\d-\d\d$/.test(a)) return a;
  if (a === 'today') return today;
  if (a === 'tomorrow') return addDays(today, 1);
  if (a === 'day after tomorrow') return addDays(today, 2);
  const wd = WEEKDAYS.indexOf(a);
  if (wd >= 0) return addDays(today, (wd - weekday(today) + 7) % 7);
  const day = /\b(\d{1,2})(?:st|nd|rd|th)?\b/.exec(a)?.[1];
  const month = MONTHS.findIndex((m) => new RegExp(`\\b${m}`).test(a));
  if (!day || month < 0) return null;
  const year = Number(/\b20\d\d\b/.exec(a)?.[0]) || Number(today.slice(0, 4));
  const iso = formatIsoDate(year, month + 1, Number(day));
  if (new Date(`${iso}T00:00:00Z`).getUTCMonth() !== month) return null;
  return iso < today && !/\b20\d\d\b/.test(a) ? formatIsoDate(year + 1, month + 1, Number(day)) : iso;
}

/** The year's holidays on a time line, and the trading days each month is left with. */
function holidayCharts(year: string, holidays: { date: string; name: string }[], today: string): CardBlock[] {
  const inYear = holidays.filter((h) => h.date.startsWith(year) && weekday(h.date) % 6 !== 0);
  const ahead = inYear.filter((h) => h.date >= today).slice(0, 8);
  const sessions = MONTHS.map((m, i) => {
    const days = Array.from({ length: new Date(Date.UTC(Number(year), i + 1, 0)).getUTCDate() }, (_, d) => formatIsoDate(Number(year), i + 1, d + 1));
    return { label: m[0].toUpperCase() + m.slice(1), value: days.filter((d) => weekday(d) % 6 !== 0 && !inYear.some((h) => h.date === d)).length };
  });
  const total = sessions.reduce((t, s) => t + s.value, 0);
  return [
    ...(ahead.length ? [{ type: 'viz' as const, viz: 'calendar', height: 80 + ahead.length * 34, data: { today, events: ahead.map((h) => ({ date: h.date, kind: 'Holiday', title: h.name, upcoming: true })) }, caption: `The next ${ahead.length} weekday holidays on a time line.` }] : []),
    { type: 'viz', viz: 'netbars', height: 190, data: { unit: '', color: 'blue', yLabel: 'Trading days', xLabel: `Month of ${year}`, items: sessions }, caption: `Trading days in each month of ${year}: weekdays less the holidays on NSE's list, ${total} in all. Special weekend sessions are not counted.` },
  ];
}

function marketOpenCard(arg: string, ctx: RunContext, nowMs: number): CardPayload {
  const now = toIstParts(nowMs);
  const today = formatIsoDate(now.year, now.month, now.day);
  const holidays = [...(ctx.feeds.holidays || [])].sort((a, b) => (a.date < b.date ? -1 : 1));
  const named = new Map(holidays.map((h) => [h.date, h.name]));
  const covered = new Set(holidays.map((h) => h.date.slice(0, 4)));
  const weekend = (iso: string) => weekday(iso) === 0 || weekday(iso) === 6;
  const shut = (iso: string) => weekend(iso) || named.has(iso);
  const nextSession = (from: string) => {
    let d = from;
    while (shut(d)) d = addDays(d, 1);
    return d;
  };
  const ahead = holidays.filter((h) => h.date >= today);
  const next = ahead.find((h) => !weekend(h.date));
  const open = getMarketSessionPhase(nowMs).phase;
  const over = open === 'POST_CLOSE_PENDING' || open === 'EOD_EXPECTED';
  const day = dayAsked(arg, today);
  const later = day !== null && day > today;
  const session = nextSession(later ? addDays(day, 1) : shut(today) || over ? addDays(today, 1) : today);
  const sessionLine = `${session === today ? 'today' : longDate(session)}, 9:15 am`;

  const wantsList = /^holidays\b/i.test(arg);
  const wantsNext = /^next holiday$/i.test(arg);
  const why = (iso: string) => named.get(iso) || (weekend(iso) ? 'it is the weekend' : '');
  let headline: string;
  let closed = false;
  const lost = ahead.filter((h) => !weekend(h.date)).length;
  const year = /\b20\d\d\b/.exec(arg)?.[0] || ahead[0]?.date.slice(0, 4) || today.slice(0, 4);
  const month = wantsList ? MONTHS.findIndex((m) => new RegExp(`\\b${m}`, 'i').test(arg)) : -1;
  const festival = wantsList ? arg.replace(/\b(?:holidays?|markets?|nse|bse|stock|trading|list|all|in|of|for|on|the|this|year|upcoming|20\d\d)\b/gi, ' ').replace(new RegExp(`\\b(?:${MONTHS.join('|')})[a-z]*`, 'gi'), ' ').replace(/\s+/g, ' ').trim() : '';
  const byName = festival ? holidays.filter((h) => h.name.toLowerCase().includes(festival.toLowerCase())) : [];
  const picked = byName.length ? byName : month >= 0 ? holidays.filter((h) => h.date.startsWith(`${year}-${String(month + 1).padStart(2, '0')}`)) : null;
  const MONTH = month >= 0 ? `${longDate(formatIsoDate(Number(year), month + 1, 1)).split(' ')[2]} ${year}` : '';
  if (wantsList && !covered.has(year)) headline = `The ${year} holiday list is not in the website's data${covered.size ? `, which has ${[...covered].join(' and ')}` : ''}`;
  else if (byName.length) headline = `${byName[0].name}: ${longDate(byName[0].date, true)}${weekend(byName[0].date) ? ', on a weekend' : ', market closed'}`;
  else if (picked) headline = picked.some((h) => !weekend(h.date)) ? `The market shuts on ${picked.filter((h) => !weekend(h.date)).length} weekday${picked.filter((h) => !weekend(h.date)).length > 1 ? 's' : ''} in ${MONTH}` : `No weekday holiday in ${MONTH}`;
  else if (wantsList) headline = next ? `The market shuts on ${lost} more weekday${lost > 1 ? 's' : ''} in ${ahead[ahead.length - 1].date.slice(0, 4)}` : 'No more holidays in the list we hold';
  else if (wantsNext) headline = next ? `Next holiday: ${longDate(next.date, true)}, ${next.name}` : 'No more holidays in the list we hold';
  else if (/^hours$/i.test(arg)) headline = 'NSE and BSE trade 9:15 am to 3:30 pm, Monday to Friday';
  else if (!day || day === today) {
    closed = shut(today) || over || open === 'PRE_OPEN';
    headline = shut(today)
      ? `Closed today: ${why(today)}`
      : open === 'MARKET_OPEN'
        ? 'Open now, until 3:30 pm'
        : over
          ? 'Closed for today: trading ended at 3:30 pm'
          : 'Not open yet: trading starts at 9:15 am today';
  } else {
    closed = shut(day);
    headline = closed ? `Closed on ${longDate(day, true)}: ${why(day)}` : `Open on ${longDate(day, true)}, 9:15 am to 3:30 pm`;
  }
  const unknownYear = day && day !== today && !shut(day) && !covered.has(day.slice(0, 4)) ? day.slice(0, 4) : null;
  if (unknownYear) headline = `${longDate(day!, true)} is a weekday, but we do not hold the ${unknownYear} holiday list`;

  const listed = picked || (wantsList ? ahead : ahead.slice(0, 4));
  const rows: CardRow[] = listed.map((h) => {
    const wd = weekday(h.date);
    return {
      title: h.name,
      sub: weekend(h.date) ? `Falls on a ${wd === 6 ? 'Saturday' : 'Sunday'}, so no trading day is lost` : wd === 1 || wd === 5 ? 'Makes a three-day weekend' : 'Market closed for the day',
      value: longDate(h.date),
      tone: weekend(h.date) ? '' : 'warn',
    };
  });
  const nextLine = next ? `Next holiday: ${longDate(next.date, true)}, ${next.name}.` : 'The holiday list we hold has no later dates.';
  const sessionLabel = later ? 'Session after that' : 'Next session';
  const openNow = session === today && open === 'MARKET_OPEN';
  const weekends = ahead.length - lost;
  const then = [
    wantsList && weekends && !picked && covered.has(year) ? `${weekends} more on the list fall${weekends === 1 ? 's' : ''} on a weekend.` : '',
    openNow && !later ? '' : `${sessionLabel}: ${sessionLine}.`,
    wantsNext ? '' : nextLine,
  ].filter(Boolean);
  const understood = day !== null || wantsList || wantsNext || /^(?:(?:hours|now|open|closed?|is|it|the|markets?|nse|bse|trading|shut|status|timings?)\b[\s?]*)*$/i.test(arg.trim());
  const blocks: CardBlock[] = [
    ...(understood ? [] : [{ type: 'note' as const, text: `"${arg.trim()}" is not a date, so this is about today. Every share and fund keeps the same hours.` }]),
    {
      type: 'kpis',
      items: [
        { label: sessionLabel, value: session === today ? 'Today' : longDate(session).replace(/^(\w{3})\w*/, '$1'), sub: openNow ? 'Open until 3:30 pm' : 'Opens 9:15 am' },
        ...(next ? [{ label: 'Next holiday', value: longDate(next.date).replace(/^(\w{3})\w*/, '$1'), sub: next.name }] : []),
      ],
    },
    ...(rows.length ? [{ type: 'rows' as const, title: byName.length ? 'On the list' : picked ? `Holidays in ${MONTH}` : wantsList ? `NSE trading holidays from today to ${longDate(ahead[ahead.length - 1].date, true)}` : 'Coming up', rows }] : []),
    ...(wantsList && covered.has(year) ? holidayCharts(year, holidays, today) : []),
    ...(festival && !byName.length ? [{ type: 'note' as const, text: `No holiday on the list is called "${festival}", so it was left out. A month, such as /holidays march, or a festival, such as /holidays diwali, works.` }] : []),
    { type: 'note', text: `Shares on NSE and BSE trade from 9:15 am to 3:30 pm IST, with a pre-open session from 9:00. Special sessions, such as Diwali muhurat trading, are announced separately and are not in this list.` },
  ];
  return {
    card: {
      kicker: 'Market hours and holidays',
      accent: closed ? 'saffron' : 'green',
      headline,
      sub: then.join(' ').replace(/\.$/, ''),
      tone: closed ? 'warn' : 'up',
      blocks,
    },
    summary: [`${headline}.`, ...then].join(' '),
    sources: ['NSE trading holiday list', 'Clock on this device, in Indian time'],
    pills: wantsList ? ['/pulse', '/expiries NIFTY', '/divcal'] : ['/holidays', '/pulse', '/movers'],
  };
}

// ─── Why did it move ────────────────────────────────────────────────────────

export const ddMonYyyy = (s: string) => {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(s.trim());
  return m ? formatIsoDate(Number(m[3]), MONTHS.indexOf(m[2].toLowerCase()) + 1, Number(m[1])) : '';
};
/** Some companies come in capitals, "JTL INDUSTRIES": words read as words, and initials stay. */
export const calmName = (name: string) => (/[a-z]/.test(name) || !/\s/.test(name) ? name : name.replace(/\b(?!(?:ICICI|IDBI|IDFC|CPSE)\b)(?=[A-Z]*[AEIOUY])[A-Z]{4,}\b/g, (w) => w[0] + w.slice(1).toLowerCase()).replace(/\b(?:OF|AND|THE|FOR)\b/g, (w) => w.toLowerCase()));
const FIRM_WORDS = /[\s,]+(?:private|pvt\.?|\(p\)|limited|ltd\.?|llp|company|b\.v\.?)(?=\s|$)/gi;
/** "JUMP TRADING FINANCIAL INDIA PRIVATE LIMITED" read as "Jump Trading Financial India". */
export const clientName = (raw: string) =>
  calmName(raw.replace(/\s+/g, ' ').trim().replace(FIRM_WORDS, '')).replace(/\b(?:HRTI|IRAGE|ONE|NEO|APEX|JAIN|GUPTA|JEET|JI)\b/g, (w) => (w === 'HRTI' ? w : w[0] + w.slice(1).toLowerCase())).trim();

export function dealsOf(sym: string, ctx: RunContext) {
  return allDeals(ctx.feeds).filter((d) => d.symbol.toUpperCase() === sym);
}

export const dealRow = (d: ReturnType<typeof dealsOf>[number]): CardRow => ({
  title: clientName(d.client),
  sub: `${d.kind} deal · ${d.buy ? 'bought' : 'sold'} ${d.qty.toLocaleString('en-IN')} shares at ₹${num(d.price)} · ${niceDate(ddMonYyyy(d.date))}`,
  value: crore(d.valueCr),
  tone: d.buy ? 'up' : 'down',
  badge: d.buy ? 'Bought' : 'Sold',
  badgeTone: d.buy ? 'up' : 'down',
});

/** Which of the three parts of a day's move did the most, in words. */
function mostly(parts: DaySplit): { title: string; text: string } {
  const all = [
    { title: 'Mostly the market', part: parts.marketPart },
    ...(parts.sector ? [{ title: 'Mostly its sector', part: parts.sectorPart }] : []),
    { title: 'Mostly its own move', part: parts.ownPart },
  ];
  const same = all.filter((x) => x.part * parts.move > 0).sort((a, b) => Math.abs(b.part) - Math.abs(a.part))[0];
  const point = (v: number) => `${signed(v)} point${Math.abs(v) === 1 ? '' : 's'}`;
  const text = [
    parts.beta == null
      ? `The Nifty 50 ${moved(parts.market, 2)}. There is too little history to say how closely this stock follows it, so that move is taken as the market’s part.`
      : `The Nifty 50 ${moved(parts.market, 2)}, and this stock usually moves ${parts.beta.toFixed(2)}% for each 1% of it: about ${point(parts.marketPart)}.`,
    parts.sector ? `Its sector index, ${parts.sector.name}, ${moved(parts.sector.move, 2)}: a further ${point(parts.sectorPart)}.` : 'No sector index here fits it.',
    `The remaining ${point(parts.ownPart)} ${Math.abs(parts.ownPart) === 1 ? 'is' : 'are'} its own.`,
  ].join(' ');
  return { title: same && Math.abs(same.part) >= Math.abs(parts.move) / 2 ? same.title : 'A mix of all three', text };
}

/** A stock's last day: how far it moved, how much of that was the market and its sector, and what was filed, written and traded around it. */
function whyCard(sym: string, ctx: RunContext): CardPayload {
  const held = seriesOf(ctx.panel, sym);
  const q = quoteOf(sym, ctx);
  const s = held && held.close.length > 1 ? held : null;
  const name = nameOf(sym, ctx);
  const n = s ? s.close.length : 0;
  // The directory can be a day ahead of the history, and is all there is for BSE-only and just-listed stocks.
  const ahead = q?.traded && (!s || q.date > s.dates[n - 1]) ? q : null;
  if (!s && !ahead) return priceOnlyCard(sym, ctx);
  const date = ahead ? ahead.date : s!.dates[n - 1];
  const last = ahead ? ahead.close : s!.close[n - 1];
  const prev = ahead ? ahead.close / (1 + ahead.chg / 100) : s!.close[n - 2];
  const chg = (last / prev - 1) * 100;
  const quiet = Math.abs(chg) < 0.05;
  const verb = quiet ? 'hardly moved' : chg > 0 ? 'rose' : 'fell';
  const headline = quiet ? `${name} hardly moved: ₹${num(last)}` : `${name} ${verb} ${Math.abs(chg).toFixed(2)}% to ₹${num(last)}`;

  const parts = quiet ? null : daySplit(sym, chg, date, ctx);
  const split = parts && mostly(parts);
  const market = indexDayMove('Nifty 50', date, ctx);
  const index = sectorOf(sym, ctx)?.index ?? null;
  const today = q?.date === date ? q : null;
  const delivery = ctx.feeds.deliveryDate === date ? ctx.feeds.delivery.find((d) => d.symbol.toUpperCase() === sym)?.deliveryPct || today?.deliveryPct : today?.deliveryPct;
  const turnover = today?.turnoverCr || (ahead ? null : s!.valCr[n - 1]) || null;
  const before = s ? s.valCr.slice(ahead ? -20 : -21, ahead ? undefined : -1).filter((v) => v > 0).sort((a, b) => a - b) : [];
  const usual = before.length >= 10 ? before[Math.floor(before.length / 2)] : null;
  const times = turnover && usual ? turnover / usual : null;
  const yearAt = s ? spanStart(s.dates, '1Y') : null;
  const closes = s ? [...s.close.slice(yearAt ?? 0), ...(ahead ? [last] : [])] : [];
  const low = closes.length > 5 ? Math.min(...closes) : null;
  const high = closes.length > 5 ? Math.max(...closes) : null;
  const span = yearAt !== null ? 'in a year' : s ? `since ${niceDate(s.dates[0])}` : '';

  const { filings, news: headlines } = wireAbout(sym, ctx);
  const recent = filings.filter((f) => f.kind !== 'Insider Trade');
  const deals = dealsOf(sym, ctx);
  const sum = (buy: boolean) => deals.filter((d) => d.buy === buy).reduce((t, d) => t + d.valueCr, 0);

  const evidence = [
    times ? `Shares worth ${crore(turnover!)} changed hands, ${times >= 1.5 || times <= 0.67 ? `${times.toFixed(1)} times its usual day` : 'about its usual day'}.` : '',
    deals.length ? `Large deals: ${crore(sum(true))} bought and ${crore(sum(false))} sold${times && Math.max(sum(true), sum(false)) > turnover! ? ', which the figure before does not include' : ''}.` : '',
    headlines.length ? `${headlines.length} recent headline${headlines.length > 1 ? 's name' : ' names'} it.` : 'No headline in the latest file names it.',
    recent.length ? `${recent.length} exchange filing${recent.length > 1 ? 's' : ''}.` : 'No exchange filing in the latest file.',
  ].filter(Boolean);
  const against = quiet && market !== null ? `The Nifty 50 ${moved(market, 2)} on the same day.` : '';

  const kpis: KpiItem[] = [
    { label: 'Close', value: `₹${num(last)}`, change: r2(chg), sub: `from ₹${num(prev)}` },
    ...(delivery ? [{ label: 'Taken to delivery', value: `${delivery.toFixed(1)}%`, sub: turnover ? `of ${crore(turnover)} traded` : undefined }] : turnover ? [{ label: 'Traded', value: crore(turnover) }] : []),
    ...(low !== null ? [{ label: `Lowest close ${span}`, value: `₹${num(low)}`, sub: `${Math.abs((last / low - 1) * 100) < 0.005 ? 'This is it' : `now ${pct((last / low - 1) * 100)} above`}`.replace('+', '') }] : []),
    ...(high !== null ? [{ label: `Highest close ${span}`, value: `₹${num(high)}`, sub: `${Math.abs((last / high - 1) * 100) < 0.005 ? 'This is it' : `now ${Math.abs((last / high - 1) * 100).toFixed(1)}% below`}` }] : []),
  ];

  const from = s ? Math.max(0, n - 64) : 0;
  const t = s ? s.dates.slice(from) : [];
  const line = (label: string, color: string, dates: string[], close: number[]) => {
    const at = new Map(dates.map((d, i) => [d, close[i]]));
    const base = at.get(t[0]);
    return base ? [{ name: label, color, v: t.map((d) => (at.has(d) ? r2((at.get(d)! / base) * 100) : null)) }] : [];
  };
  const nifty = indexHistory(ctx.panel, 'Nifty 50');
  const sectorHistory = index ? indexHistory(ctx.panel, index) : null;
  const blocks: CardBlock[] = [
    ...(parts && split
      ? [
          { type: 'verdict' as const, title: split.title, badge: pct(chg, 2), tone: toneOf(chg) || 'blue', summary: split.text },
          {
            type: 'viz' as const,
            viz: 'netbars',
            height: parts.sector ? 176 : 146,
            data: {
              unit: '%', horizontal: true, signed: true, yLabel: 'Part of the move', xLabel: 'Percentage points',
              items: [
                { label: 'Market', value: r2(parts.marketPart), note: 'Nifty 50' },
                ...(parts.sector ? [{ label: 'Sector', value: r2(parts.sectorPart), note: parts.sector.name }] : []),
                { label: 'Its own', value: r2(parts.ownPart) },
                { label: 'All of it', value: r2(chg) },
              ],
            },
            caption: 'The parts add up to the day’s move.',
          },
        ]
      : []),
    { type: 'kpis', items: kpis },
    { type: 'verdict', title: 'What went on around it', badge: niceDate(date), tone: 'blue', summary: [against, ...evidence].filter(Boolean).join(' ') },
    ...(deals.length ? [{ type: 'rows' as const, title: 'Bulk and block deals', rows: deals.slice(0, 6).map(dealRow) }] : []),
    ...(headlines.length ? [{ type: 'rows' as const, title: `Headlines that name ${name}`, rows: headlines.slice(0, 5).map((x): CardRow => ({ title: x.title, sub: `${x.source} · ${formatNewsTime(x.pubDate)}`, badge: 'News', badgeTone: 'blue', action: x.link })) }] : []),
    ...(recent.length ? [{ type: 'rows' as const, title: 'Exchange filings', rows: recent.slice(0, 5).map((f): CardRow => { const { subject, gist } = filingWords(f, sym, ctx); return { title: subject, sub: [gist, `${f.source}, ${formatNewsTime(f.pubDate)}`].filter(Boolean).join(' · '), badge: 'Filing', badgeTone: 'blue', action: f.link }; }) }] : []),
    ...(s && t.length > 5
      ? [
          {
            type: 'viz' as const,
            viz: 'multiline',
            height: 205,
            data: {
              t,
              base: 100,
              yLabel: 'Value of ₹100',
              series: [...line(sym, chg >= 0 ? 'green' : 'red', s.dates, s.close), ...line('Nifty 50', 'blue', nifty.dates, nifty.close), ...(sectorHistory ? line(index!.replace(/^Nifty /, ''), 'saffron', sectorHistory.dates, sectorHistory.close) : [])],
            },
            caption: `${sym} against the market, ${niceDate(t[0])} to ${niceDate(s.dates[n - 1])}.`,
          },
        ]
      : []),
    {
      type: 'rows',
      title: 'Look further',
      rows: [{ title: quiet ? `Search the web for news on ${name}` : `Search the web for why ${name} ${verb}`, sub: 'The card lists every search made and the words sent', badge: 'Web', badgeTone: 'violet', action: quiet ? `/web ${name} share news ${niceDate(date)}` : `/web why did ${name} share price ${chg > 0 ? 'rise' : 'fall'} ${niceDate(date)}` }],
    },
    { type: 'note', text: `These are the facts around the move. They cannot prove what caused it.${deals.length ? '' : ` No bulk or block deal in ${sym} is in the latest file.`}` },
  ];
  const inParts = parts ? `${signed(parts.marketPart)} with the market, ${parts.sector ? `${signed(parts.sectorPart)} with its sector, ` : ''}${signed(parts.ownPart)} its own` : '';
  return {
    card: {
      kicker: `Why it moved · ${sym} · ${niceDate(date)}`,
      accent: quiet ? 'blue' : chg > 0 ? 'green' : 'red',
      headline,
      sub: inParts ? `In percentage points: ${inParts}` : `Close on ${longDate(date, true)}, from the previous close of ₹${num(prev)}`,
      tone: toneOf(chg) || 'blue',
      blocks,
    },
    summary: `${headline} on ${niceDate(date)}. ${split ? split.text : against} ${evidence.join(' ')}`,
    sources: ['NSE and BSE closing prices', 'NSE index closes', 'NSE delivery and deals', ...(headlines.length ? ['News headlines'] : []), ...(recent.length ? ['Exchange filings'] : [])],
    symbols: [sym],
    pills: n >= MIN_CLOSES ? [`/ta ${sym}`, `/peers ${sym}`, `/filings ${sym}`, `/delivery ${sym}`, `/var ${sym}`] : [`/quote ${sym}`, `/filings ${sym}`, `/deals ${sym}`],
    _dataDate: date,
  };
}

// ─── Which company, which move ──────────────────────────────────────────────

const byTurnover = (a: UniverseStock, b: UniverseStock) => b.valCr - a.valCr;
const fullName = (u: UniverseStock, ctx: RunContext) => (/[a-z]/.test(u.name) ? plainName(u.name) : nameOf(u.sym, ctx));
const stockRow = (u: UniverseStock, ctx: RunContext, action: string, sub = ''): CardRow => ({ title: fullName(u, ctx), sub: [u.sym, u.sector, sub].filter(Boolean).join(' · '), value: `₹${num(u.close)}`, badge: pct(u.chg, 2), badgeTone: toneOf(u.chg) || 'blue', action });

/** The companies a name may mean, each with its price. */
const closest = (headline: string, sub: string, list: UniverseStock[], ctx: RunContext): CardPayload => ({
  card: {
    kicker: 'Which company?',
    accent: 'blue',
    headline,
    sub,
    tone: 'blue',
    blocks: list.length ? [{ type: 'rows', title: `Closes on ${niceDate(ctx.universe?.asOf || ctx.panel.asOf)}`, rows: list.slice(0, 10).map((u) => stockRow(u, ctx, `/quote ${u.sym}`)) }] : [],
  },
  summary: `${headline}${headline.endsWith('?') ? '' : '.'} ${sub}${list.length > 1 || headline.endsWith('?') ? ` ${list.slice(0, 5).map((u) => `${fullName(u, ctx)} (${u.sym})`).join(', ')}.` : ''}`,
  sources: ['NSE and BSE directory'],
  pills: list.length ? list.slice(0, 5).map((u) => `/quote ${u.sym}`) : ['/ipo', '/movers'],
});

function whichCard(typed: string, ctx: RunContext): CardPayload {
  const named = stocksInSentence(`${typed} share price`, ctx.ontology);
  const codes = [...new Set([...named.stocks.map((s) => s.sym), ...named.unclear.flatMap((x) => x.options)])];
  const found = codes.flatMap((c) => ctx.universe?.bySymbol.get(c) || []).sort(byTurnover);
  const parent = NOT_LISTED[typed.toLowerCase()];
  if (!found.length && parent === undefined) {
    const close = closeNames(typed, ctx.ontology).flatMap((c) => ctx.universe?.bySymbol.get(c) || []).filter((u) => !isFund(u.sym, ctx));
    return close.length
      ? closest(`No listed company is called "${typed}"`, `Did you mean ${close.map((u) => fullName(u, ctx)).join(', ').replace(/, ([^,]*)$/, ' or $1')}?`, close, ctx)
      : { error: `No NSE or BSE company is called "${typed}".`, fix: 'Check the spelling, or use its NSE code, for example /quote SBIN.' };
  }
  const words = typed.toLowerCase();
  if (parent !== undefined && !found.some((f) => f.name.toLowerCase().startsWith(words))) {
    const own = found.filter((f) => f.sym === parent);
    return closest(own.length ? `${typed} is not listed on its own` : `${typed} is not listed on NSE or BSE`, own.length ? `It is part of ${fullName(own[0], ctx)}, which is.` : `No share has this name in the directory of ${niceDate(ctx.universe?.asOf || ctx.panel.asOf)}, so there is no share price.`, own, ctx);
  }
  const starts = found.filter((f) => f.name.toLowerCase().startsWith(words)).length;
  if (starts && starts < found.length) return closest(`Which company do you mean by "${typed}"?`, 'Pick one. Most traded first.', found, ctx);
  const exact = starts > 0;
  return {
    card: {
      kicker: 'Which company?',
      accent: 'blue',
      headline: exact ? `${found.length} listed companies start with "${typed}"` : `No listed company is called "${typed}"`,
      sub: exact ? 'Pick the one you mean. Most traded first.' : 'These come closest. Most traded first.',
      tone: 'blue',
      blocks: [{ type: 'rows', title: `Closes on ${niceDate(ctx.universe?.asOf || ctx.panel.asOf)}`, rows: found.slice(0, 10).map((u) => stockRow(u, ctx, `/quote ${u.sym}`)) }, ...(found.length > 10 ? [{ type: 'note' as const, text: `${found.length - 10} more with this name. Type more of the name to narrow it down.` }] : [])],
    },
    summary: `${exact ? `${found.length} listed companies start with "${typed}"` : `No listed company is called "${typed}". The closest`}: ${found.slice(0, 5).map((u) => `${fullName(u, ctx)} (${u.sym})`).join(', ')}${found.length > 5 ? ' and more' : ''}.`,
    sources: ['NSE and BSE directory'],
    pills: found.slice(0, 5).map((u) => `/quote ${u.sym}`),
  };
}

/** "What if the market falls 10%", "what if SBI moves": a projection needs one stock and one percentage, so offer both. */
function whatIfCard(arg: string, ctx: RunContext): CardPayload | null {
  const move = /(?:^|\s)([+-]?\d+(?:\.\d+)?)%?(?=\s|$)/.exec(arg)?.[1];
  const sym = stocksIn(arg.replace(/[+-]?\d+(?:\.\d+)?%?/g, ' '), ctx).symbols[0];
  if (sym) {
    const s = seriesOf(ctx.panel, sym);
    const last = s ? s.close[s.close.length - 1] : ctx.universe?.bySymbol.get(sym)?.close;
    if (!last) return { error: `There is no price for ${sym} in the files on this device.` };
    const rows = [-30, -20, -10, 10, 20, 30].map((m): CardRow => ({ title: `${m > 0 ? 'Rises' : 'Falls'} ${Math.abs(m)}%`, sub: 'Tap for the full sum', value: `₹${num(last * (1 + m / 100))}`, tone: m > 0 ? 'up' : 'down', action: `/move ${m} ${sym}` }));
    return {
      card: { kicker: `What if · ${sym}`, accent: 'blue', headline: `How big a move in ${sym}?`, sub: `It closed at ₹${num(last)}. Pick a move, or type one: what if ${sym} falls 15%.`, tone: 'blue', blocks: [{ type: 'rows', title: 'Price after the move', rows }] },
      summary: `${sym} closed at ₹${num(last)}. Say how big a move: a fall of 10% would be ₹${num(last * 0.9)}, a rise of 10% ₹${num(last * 1.1)}.`,
      sources: ['NSE closing prices'],
      symbols: [sym],
      pills: [`/move -10 ${sym}`, `/move 10 ${sym}`, `/var ${sym}`],
    };
  }
  const { dates, close } = indexHistory(ctx.panel, 'Nifty 50');
  let peak = 0;
  let worst = { drop: 0, from: 0, to: 0 };
  close.forEach((c, i) => {
    if (c > close[peak]) peak = i;
    const drop = (c / close[peak] - 1) * 100;
    if (drop < worst.drop) worst = { drop, from: peak, to: i };
  });
  const top = [...(ctx.universe?.list || [])].filter((u) => ctx.panel.stocks[u.sym] && !isFund(u.sym, ctx)).sort(byTurnover).slice(0, 6);
  const asked = move ? Number(move) : null;
  const last = close[close.length - 1];
  const headline = asked === null || !last ? 'How big a move in the market?' : `A ${Math.abs(asked)}% ${asked < 0 ? 'fall' : 'rise'} takes the Nifty 50 to ${num(last * (1 + asked / 100))}`;
  const from = last ? `The Nifty 50 closed at ${num(last)} on ${niceDate(dates[dates.length - 1])}.` : '';
  return {
    card: {
      kicker: 'What if · the market',
      accent: 'blue',
      headline,
      sub: `${from} Stocks do not all move with the market by the same amount: pick one to see its own sum.`.trim(),
      tone: 'blue',
      blocks: [
        ...(worst.drop < 0
          ? [{ type: 'verdict' as const, title: 'What the Nifty 50 has really done', badge: pct(worst.drop), tone: 'down', summary: `Its deepest fall since ${niceDate(dates[0])} was ${Math.abs(worst.drop).toFixed(1)}%, from ${num(close[worst.from])} on ${niceDate(dates[worst.from])} to ${num(close[worst.to])} on ${niceDate(dates[worst.to])}.` }]
          : []),
        { type: 'rows', title: `Most traded on ${niceDate(ctx.universe?.asOf || ctx.panel.asOf)}`, rows: top.map((u) => stockRow(u, ctx, asked === null ? `/whatif ${u.sym}` : `/move ${asked} ${u.sym}`, asked === null ? '' : `${asked > 0 ? 'up' : 'down'} ${Math.abs(asked)}% would be ₹${num(u.close * (1 + asked / 100))}`)) },
      ],
    },
    summary: `${headline}${asked === null ? '' : '.'} ${from}${worst.drop < 0 ? ` Its deepest fall since ${niceDate(dates[0])} was ${Math.abs(worst.drop).toFixed(1)}%.` : ''}`.trim(),
    sources: ['NSE closing prices'],
    pills: [...top.slice(0, 4).map((u) => (asked === null ? `/whatif ${u.sym}` : `/move ${asked} ${u.sym}`)), '/pulse'],
  };
}

// ─── Shares under a price ───────────────────────────────────────────────────

function underCard(price: number, ctx: RunContext): CardPayload | null {
  const all = (ctx.universe?.list || []).filter((u) => u.close > 0 && u.close < price && u.vol > 0 && !isFund(u.sym, ctx));
  if (!all.length) return null;
  const top = [...all].sort(byTurnover).slice(0, 12);
  const day = ctx.universe?.asOf || ctx.panel.asOf;
  const up = all.filter((u) => u.chg > 0).length;
  const down = all.filter((u) => u.chg < 0).length;
  const count = (n: number) => n.toLocaleString('en-IN');
  return {
    card: {
      kicker: `Shares priced under ₹${price} · ${niceDate(day)}`,
      accent: 'blue',
      headline: `${count(all.length)} shares closed under ₹${price}`,
      sub: `Of these, ${count(up)} rose and ${count(down)} fell on the day. The most traded come first.`,
      tone: 'blue',
      blocks: [
        {
          type: 'table',
          title: 'Most traded',
          headers: ['Company', 'Close', 'Day', 'Traded', 'Delivered'],
          rows: top.map((u) => ({ cells: [u.sym, `₹${num(u.close)}`, pct(u.chg, 2), crore(u.valCr), u.delivPct > 0 ? `${u.delivPct.toFixed(1)}%` : '—'], tones: ['', '', toneOf(u.chg), '', ''], action: `/quote ${u.sym}` })),
        },
        { type: 'note', text: 'A low price does not make a share cheap: a company with more shares simply has a lower price for each. Little-traded shares can be hard to sell.' },
      ],
    },
    summary: `${count(all.length)} shares closed under ₹${price} on ${niceDate(day)}. The most traded: ${top.slice(0, 4).map((u) => `${u.sym} ₹${num(u.close)}`).join(', ')}.`,
    sources: ['NSE and BSE daily price lists'],
    pills: [...top.slice(0, 3).map((u) => `/quote ${u.sym}`), '/movers', '/breadth'],
    _dataDate: day,
  };
}

// ─── Sensex ─────────────────────────────────────────────────────────────────

function sensexCard(ctx: RunContext): CardPayload {
  const rows = ['Nifty 50', 'Nifty Bank', 'Nifty Next 50', 'Nifty Midcap 150', 'Nifty Smallcap 250'].flatMap((name): CardRow[] => {
    const { dates, close } = indexHistory(ctx.panel, name);
    const n = close.length;
    if (n < 2) return [];
    const chg = (close[n - 1] / close[n - 2] - 1) * 100;
    return [{ title: name, sub: niceDate(dates[n - 1]), value: num(close[n - 1]), badge: pct(chg, 2), badgeTone: toneOf(chg) || 'blue' }];
  });
  const first = rows[0];
  return {
    card: {
      kicker: `Sensex · ${niceDate(ctx.panel.asOf)}`,
      accent: 'blue',
      headline: 'The Sensex level is not in our data',
      sub: 'It is the BSE index of 30 large companies. Our index closes come from NSE, so here are the NSE indices for the same day.',
      tone: 'blue',
      blocks: [{ type: 'rows', title: 'NSE index closes', rows }],
    },
    summary: `The Sensex level is not in our data, which has NSE indices only.${first ? ` The Nifty 50 closed at ${first.value} (${first.badge}) on ${first.sub}.` : ''}`,
    sources: ['NSE index closes'],
    pills: ['/pulse', '/sectorboard', '/movers', '/fiidii'],
  };
}

/** Answers the commands listed here. Null hands the command on to the older code. */
export async function askDesk(id: string, arg: string, ctx: RunContext, nowMs = Date.now()): Promise<CardPayload | null> {
  if (id === 'marketopen' || id === 'status') return marketOpenCard(arg || 'today', ctx, nowMs);
  if (id === 'holidays') return marketOpenCard(`holidays ${arg}`.trim(), ctx, nowMs);
  if (id === 'sensex') return sensexCard(ctx);
  if (id === 'answer') return answerCard(arg, ctx);
  if (id === 'whatif') return whatIfCard(arg, ctx);
  if (id === 'under') return Number(arg) > 0 ? underCard(Number(arg), ctx) : { error: 'Name a price, for example /under 50.', fix: 'It lists the shares that closed under that price.' };
  if (id === 'which') return arg.trim() ? whichCard(arg.trim(), ctx) : { error: 'Type part of a company name, for example /which Tata.', fix: 'It lists the companies with that name.' };
  if (id !== 'why') return null;
  const sym = stocksIn(arg, ctx).symbols[0];
  if (!sym) {
    const index = indexIn(arg, ctx.panel);
    return index
      ? { error: `/why is about one stock, and ${index} is an index.`, fix: `For what moved it, type ${index === 'Nifty 50' ? '/pulse' : `/peers ${index}`}. For a stock, type /why SBIN.` }
      : { error: 'Name one stock, for example /why SBIN.', fix: 'For the whole market, type /pulse.' };
  }
  await loadHistory(sym, ctx);
  return whyCard(sym, ctx);
}
