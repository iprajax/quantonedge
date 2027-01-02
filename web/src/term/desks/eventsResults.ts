/** Results: who reports when, how the season stands, what was filed, and the last quarter of the company asked about. */
import { quartersOf, type Quarter } from '../../core/dataFiles';
import { formatNewsTime, newsTimeMs } from '../../core/marketRefresher';
import type { CardBlock, CardPayload, CardRow } from '../../types';
import { inr, pct } from '../format';
import { buildTag, crore, niceDate, plural, quoteOf, sentence } from '../kit';
import type { RunContext } from '../terminalEngine';
import { addDays, calmName, longDate, plainName, weekday, WEEKDAYS } from './askDesk';
import {
  companyFilings, dayLabel, dayRange, during, feedDay, istDay, marketEvents, meaning, notHeld, readAsk, stockName, stories, unknownNote, within, withoutCopies,
  type Cards, type Filing, type Question,
} from './eventsData';
import { away, daysTo, eventRow, find, KIND_TRIES, KNOWS, newsRows, noSuchCompany, noticeNote, rowsOf, whose } from './eventsDates';

/** What a company said about the quarter in the news: results stories and the sales updates that come before them. */
const quarterNews = (ctx: RunContext, syms?: string[]) => stories(ctx).filter((s) => (s.kind === 'Results' || s.kind === 'Sales and output') && !/\b(?:to (?:declare|announce|report|consider|approve)|results? (?:date|on)\b|when will)/i.test(s.title) && (!syms || s.syms.some((x) => syms.includes(x))));

const FIGURES: CardBlock = { type: 'note', text: 'The revenue, costs and profit a company filed are in /flow and its name, such as /flow SBIN.' };

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const INCOME: Record<number, string> = { 1: 'sales', 2: 'revenue', 3: 'interest earned', 4: 'premium', 5: 'premium', 6: 'insurance revenue' };
/** The newest quarter a company filed whose income and profit are both given. */
async function lastQuarter(sym: string, ctx: RunContext): Promise<Quarter | null> {
  const rows = (await quartersOf(sym, buildTag(ctx))) || [];
  return rows.filter((r) => r.revenue != null && r.profit != null).pop() || null;
}
const spanOf = (r: Quarter) => `the ${r.months === 6 ? 'six months' : 'quarter'} to ${MONTHS_LONG[(r.end % 100) - 1]} ${Math.floor(r.end / 100)}`;
const figuresOf = (r: Quarter) => `${INCOME[r.kind]} ${crore(r.revenue as number)}, ${(r.profit as number) < 0 ? `a loss of ${crore(-(r.profit as number))}` : `profit ${crore(r.profit as number)}`}`;
const filedDay = (r: Quarter) => `${String(r.filed).slice(0, 4)}-${String(r.filed).slice(4, 6)}-${String(r.filed).slice(6)}`;

async function resultsCard(q: Question): Promise<CardPayload> {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS);
  if (ask.unknown && !ask.stocks.length && !ask.group && !ask.span) return noSuchCompany(ask.unknown, q);
  if (ask.stocks.length === 1 && !ask.span) return companyResults(ask.stocks[0], q);
  const { hits, next } = find(q, ask, (e) => e.kinds.includes('Results'));
  const when = ask.span ? ` ${during(ask.span)}` : '';
  const headline = hits.length
    ? `${plural(hits.length, 'company', 'companies')}${ask.group ? ` in ${ask.group}` : ''} ${hits.length === 1 ? 'has' : 'have'} a results date${when || ' coming up'}`
    : `No company${whose(ask, ctx) || ''} has a results date listed${when ? ` for ${ask.span!.said}` : ''}`;
  const updates = quarterNews(ctx, ask.stocks.length ? ask.stocks : ask.members ? [...ask.members] : undefined);
  return {
    card: {
      kicker: 'Results dates',
      accent: 'blue',
      headline,
      sub: hits.length ? `First: ${hits[0].name}, ${longDate(hits[0].date)}` : next[0] ? `The next one is ${next[0].name}, ${longDate(next[0].date)}` : 'No later date is in the notices either',
      blocks: [
        ...rowsOf('Boards meeting to approve results', hits, q, 20),
        ...rowsOf('The next dates', next, q),
        ...(updates.length ? [{ type: 'rows' as const, title: `Sales and results updates in the news${whose(ask, ctx)}`, rows: newsRows(updates) }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, KIND_TRIES),
        noticeNote(ctx),
        FIGURES,
      ],
    },
    summary: `${headline}.${hits.length ? ` ${hits.slice(0, 5).map((e) => `${e.name} ${dayLabel(e.date)}`).join(', ')}.` : next[0] ? ` Next: ${next.slice(0, 3).map((e) => `${e.name} ${dayLabel(e.date)}`).join(', ')}.` : ''}`,
    sources: ['NSE board meeting notices', 'News feeds'],
    pills: ['/results next week', '/earnseason', '/boardmeets', '/calendar'],
    symbols: [...hits, ...next].flatMap((e) => e.sym || []).slice(0, 8),
    _dataDate: feedDay(ctx),
  };
}

async function companyResults(sym: string, q: Question): Promise<CardPayload> {
  const { ctx, today } = q;
  const name = stockName(sym, ctx);
  const date = marketEvents(ctx).find((e) => e.sym === sym && e.kinds.includes('Results') && e.date >= today);
  const news = quarterNews(ctx, [sym]);
  const filed = withoutCopies(companyFilings(ctx).filter((f) => f.sym === sym && /result|outcome of board|press release|business update/i.test(`${f.subject} ${f.detail}`)));
  const u = quoteOf(sym, ctx);
  const last = await lastQuarter(sym, ctx);
  const said = last ? `Last filed: ${figuresOf(last)} in ${spanOf(last)}` : '';
  const headline = date ? `${name} reports results on ${longDate(date.date, true)}` : `${name} has not given a date for its next results`;
  return {
    card: {
      kicker: `${sym} · Results`,
      accent: date ? 'blue' : 'saffron',
      headline,
      sub: date ? `${sentence(away(date.date, today))}. ${date.basis === 'news' ? 'The date is from a news report: NSE\'s notice of it is not in the feed' : 'Its board meets that day to approve them'}` : said || `Companies give NSE a few days' notice before the board meets`,
      blocks: [
        ...(date ? [{ type: 'rows' as const, title: date.basis === 'news' ? 'The report' : 'The notice', rows: [eventRow(date, today, ctx, true)] }] : []),
        ...(last ? [{ type: 'rows' as const, title: 'The last results filed', rows: [{ title: sentence(spanOf(last).replace(/^the /, '')), sub: `${sentence(figuresOf(last))} · ${last.basis ? 'with the companies it owns' : 'of the company alone'} · filed ${niceDate(filedDay(last))}`, action: `/flow ${sym}` }] }] : [{ type: 'note' as const, text: `No results of ${name} are held: they are of companies on NSE that filed since March 2025.` }]),
        ...(news.length ? [{ type: 'rows' as const, title: 'Sales and results updates in the news', rows: newsRows(news) }] : []),
        ...(filed.length ? [{ type: 'rows' as const, title: 'Filed with NSE', rows: filed.map((f) => ({ title: f.subject, sub: [meaning(f), niceDate(f.date)].filter(Boolean).join(' · '), action: f.link })) }] : []),
        ...(u ? [{ type: 'note' as const, text: `${name} closed at ${inr(u.close)} (${pct(u.chg, 2)}) on ${niceDate(u.date)}.` }] : []),
      ],
    },
    symbols: [sym],
    summary: `${headline}.${said ? ` ${said}, filed on ${niceDate(filedDay(last!))}.` : ''}`,
    sources: ['NSE board meeting notices', ...(last ? ['Company results filed with NSE'] : []), 'News feeds'],
    pills: [...(last ? [`/flow ${sym}`] : []), `/events ${sym}`, `/news ${sym}`, `/quote ${sym}`, '/results next week'],
    _dataDate: feedDay(ctx),
  };
}

/** The quarter companies are reporting on now, and the last day SEBI's listing rules allow: 45 days after it ends, 60 after March. */
function season(today: string): { name: string; ended: string; due: string } {
  const m = Number(today.slice(5, 7));
  const year = Number(today.slice(0, 4));
  const at = Math.floor((m - 1) / 3);
  const ended = [`${year - 1}-12-31`, `${year}-03-31`, `${year}-06-30`, `${year}-09-30`][at];
  const fy = Number(ended.slice(0, 4)) + (at === 1 ? 0 : 1);
  return { name: `Q${[3, 4, 1, 2][at]} FY${String(fy).slice(2)}`, ended, due: addDays(ended, at === 1 ? 60 : 45) };
}

function seasonCard(q: Question): CardPayload {
  const { ctx, today } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS);
  const s = season(today);
  const all = find(q, { ...ask, span: null }, (e) => e.kinds.includes('Results')).hits;
  const shown = ask.span ? all.filter((e) => within(e.date, ask.span)) : all;
  const updates = quarterNews(ctx, ask.stocks.length ? ask.stocks : ask.members ? [...ask.members] : undefined);
  const companies = new Set(updates.flatMap((x) => x.syms));
  const days = [...new Set(all.map((e) => e.date))];
  const headline = all.length ? `${plural(all.length, 'company has', 'companies have')} given a date for ${s.name} results${whose(ask, ctx)}` : `No company${whose(ask, ctx)} has given a date for ${s.name} results yet`;
  let done = 0;
  return {
    card: {
      kicker: `Results season · ${s.name}`,
      accent: 'blue',
      headline,
      sub: `For the quarter that ended on ${niceDate(s.ended)}. SEBI's rules give companies until ${longDate(s.due, true)}`,
      blocks: [
        {
          type: 'kpis',
          items: [
            { label: 'Dates given', value: String(all.length), sub: all[0] ? `First ${dayLabel(all[0].date)}` : 'None yet' },
            { label: 'Days left', value: String(Math.max(0, daysTo(s.due, today))), sub: `To ${dayLabel(s.due)}` },
            { label: 'Sales updates', value: String(companies.size), sub: 'Companies in the news feed' },
          ],
        },
        ...(days.length > 1
          ? [{
              type: 'viz' as const,
              viz: 'combo',
              height: 210,
              data: { unit: '', yLabel: 'Companies', bars: ['That day'], lineUnit: '', lineLabel: 'In all', lines: ['Dates so far'], items: days.map((d) => ({ label: dayLabel(d).replace(/^\w+ /, ''), bars: [all.filter((e) => e.date === d).length], lines: [(done += all.filter((e) => e.date === d).length)], note: all.filter((e) => e.date === d).map((e) => e.name).join(', ') })) },
              caption: 'Bars: companies whose board meets for results that day. Line: the running total of dates given so far.',
            }]
          : []),
        ...rowsOf(ask.span ? sentence(ask.span.said) : 'Results dates ahead', shown, q, 20),
        ...(ask.span && !shown.length ? [{ type: 'note' as const, text: `No results date is listed for ${ask.span.said}.` }] : []),
        ...(updates.length ? [{ type: 'rows' as const, title: 'Sales updates companies gave ahead of results', rows: newsRows(updates, 8) }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, KIND_TRIES),
        { type: 'note', text: 'This counts the dates companies have given, not the companies that have already reported. /resultswire lists the newest results filed.' },
        noticeNote(ctx),
      ],
    },
    summary: `${headline}. ${all.slice(0, 5).map((e) => `${e.name} ${dayLabel(e.date)}`).join(', ')}${all.length ? '. ' : ''}The last day allowed is ${longDate(s.due, true)}.`,
    sources: ['NSE board meeting notices', 'News feeds'],
    pills: ['/results next week', '/boardcal results', '/resultswire', '/calendar'],
    symbols: all.flatMap((e) => e.sym || []).slice(0, 8),
    nothingToday: days.length < 2,
    _dataDate: feedDay(ctx),
  };
}

async function resultsWireCard(q: Question): Promise<CardPayload> {
  const { ctx, today } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS, true);
  const filed = ctx.feeds.filings.filter((f) => f.kind === 'NSE Results').map((f) => ({ name: calmName(plainName(f.title)), sym: ctx.ontology.resolveExact(f.title)?.symbol || null, day: istDay(newsTimeMs(f.pubDate)), period: /RELATING TO:([^|]*)/.exec(f.summary)?.[1].trim() || '', ended: /PERIOD ENDED:\s*(\d{1,2}-\w{3}-\d{4})/i.exec(f.summary)?.[1] || '', link: f.link }));
  const span = ask.span || { from: addDays(today, -7), to: today, said: 'the last 7 days' };
  const mine = (x: { sym: string | null }) => (!ask.stocks.length && !ask.group) || (x.sym !== null && (ask.stocks.includes(x.sym) || Boolean(ask.members?.has(x.sym))));
  const recent = filed.filter((f) => within(f.day, span) && mine(f));
  const names = [...new Set(recent.map((f) => f.name))];
  const older = filed.filter((f) => !recent.includes(f) && mine(f)).sort((a, b) => b.day.localeCompare(a.day));
  const coming = find(q, { ...ask, span: null }, (e) => e.kinds.includes('Results')).hits;
  const news = quarterNews(ctx, ask.stocks.length ? ask.stocks : ask.members ? [...ask.members] : undefined);
  const shown = recent.slice(0, 20);
  const figures = new Map(await Promise.all([...new Set(shown.flatMap((f) => f.sym || []))].map(async (sym) => [sym, await lastQuarter(sym, ctx)] as const)));
  const filedBy = [...figures].flatMap(([sym, r]) => (r && filedDay(r) >= span.from ? [{ title: stockName(sym, ctx), sub: `${sentence(figuresOf(r))} in ${spanOf(r)}`, value: niceDate(filedDay(r)), action: `/flow ${sym}` }] : []));
  const row = (f: (typeof filed)[number]): CardRow => ({ title: f.name, sub: [f.period, f.ended && `period ended ${f.ended.replace(/-/g, ' ')}`].filter(Boolean).join(' · '), value: niceDate(f.day), action: f.link });
  const headline = names.length ? `${plural(names.length, 'company', 'companies')} filed results ${during(span)}` : `No results filed ${during(span)}${whose(ask, ctx)}`;
  return {
    card: {
      kicker: 'Results filed with NSE',
      accent: names.length ? 'blue' : 'saffron',
      headline,
      sub: names.length ? `Newest: ${shown[0].name}, ${niceDate(shown[0].day)}` : older[0] ? `The newest results file in the feed is ${older[0].name}'s, sent on ${niceDate(older[0].day)}` : 'The feed holds no older results file either',
      blocks: [
        ...(filedBy.length ? [{ type: 'rows' as const, title: 'What they earned', rows: filedBy }] : []),
        ...(shown.length ? [{ type: 'rows' as const, title: `${sentence(span.said)}: the files at NSE`, rows: shown.map(row) }] : []),
        ...rowsOf('Who reports next', coming, q, 8),
        ...(news.length ? [{ type: 'rows' as const, title: 'Sales and results updates in the news', rows: newsRows(news) }] : []),
        ...(older.length && !recent.length ? [{ type: 'rows' as const, title: 'Older files in the feed', rows: older.slice(0, 3).map(row) }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, KIND_TRIES),
        FIGURES,
      ],
    },
    summary: `${headline}. ${coming[0] ? `Next to report: ${coming.slice(0, 3).map((e) => `${e.name} ${dayLabel(e.date)}`).join(', ')}.` : ''}`,
    sources: ['NSE financial results feed', 'NSE board meeting notices', 'News feeds'],
    pills: ['/results next week', '/earnseason', '/boardcal results', '/newsacts'],
    _dataDate: names.length ? dayRange(recent.map((f) => f.day)).to : feedDay(ctx),
  };
}

const hourName = (h: number) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
const SAMPLE = 'The feed holds the newest filings only, not every filing of the day.';

/** When the feed gives a time for each filing: how many came in each hour. */
function filingHoursCard(all: Filing[], q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS);
  const asked = ask.stocks.length > 0 || Boolean(ask.group);
  const own = asked ? all.filter((f) => ask.stocks.includes(f.sym) || ask.members?.has(f.sym)) : all;
  const filed = own.length ? own : all;
  const day = dayRange(filed.map((f) => f.date));
  const hour = (f: Filing) => new Date(newsTimeMs(f.time) + 5.5 * 3_600_000).getUTCHours();
  const hours = filed.map(hour);
  const from = Math.min(...hours);
  const bars = Array.from({ length: Math.max(...hours) - from + 1 }, (_, i) => ({ h: from + i, n: hours.filter((h) => h === from + i).length }));
  const most = [...bars].sort((a, b) => b.n - a.n)[0];
  const late = hours.filter((h, i) => h > 15 || (h === 15 && new Date(newsTimeMs(filed[i].time) + 5.5 * 3_600_000).getUTCMinutes() >= 30)).length;
  const wd = weekday(day.to);
  const shut = wd === 0 || wd === 6 ? sentence(WEEKDAYS[wd]) : (ctx.feeds.holidays || []).some((h) => h.date === day.to) ? 'market holiday' : '';
  const afterClose = shut ? `${niceDate(day.to)} was a ${shut}, with no trading` : late ? `${late} came after the market closes at 3:30 pm` : 'None came after the market closes at 3:30 pm';
  const headline = filed.length === 1 ? `One company filing came in, at ${formatNewsTime(filed[0].time)}` : `Most filings came between ${hourName(most.h)} and ${hourName(most.h + 1)}: ${most.n} of ${filed.length}`;
  return {
    card: {
      kicker: `When companies file · ${day.said}`,
      accent: 'blue',
      headline,
      sub: `${SAMPLE} ${afterClose}`,
      blocks: [
        ...(asked && !own.length ? [{ type: 'note' as const, text: `No filing${whose(ask, ctx)} is in the feed, so these are all of them.` }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, 'a company name or a sector'),
        ...(bars.length > 1 ? [{ type: 'viz' as const, viz: 'netbars', height: 190, data: { unit: '', color: 'blue', yLabel: 'Filings', xLabel: 'Hour, Indian time', items: bars.map((b) => ({ label: hourName(b.h), value: b.n, note: `${hourName(b.h)} to ${hourName(b.h + 1)}` })) }, caption: `The ${filed.length} company filings in the feed, by the hour they reached NSE.` }] : []),
        { type: 'rows', title: filed.length > 10 ? `Newest 10 of ${filed.length}` : 'Newest first', rows: filed.slice(0, 10).map((f) => ({ title: f.name, sub: f.subject, value: formatNewsTime(f.time).replace(/^.*?,\s*/, '').replace(/ IST$/, ''), action: f.link })) },
        { type: 'note', text: 'Results come in the same way, and many of them after the close. The feed does not always say which filing is a result.' },
      ],
    },
    summary: `${headline} (${day.said}). ${SAMPLE}`,
    sources: ['NSE filings'],
    pills: ['/newspulse', '/results next week', '/earnseason', '/acts'],
    _dataDate: day.to,
    ...(bars.length > 1 ? {} : { nothingToday: true }),
  };
}

function filingRushCard(q: Question): CardPayload {
  const { ctx } = q;
  const filed = companyFilings(ctx);
  const timed = filed.filter((f) => f.time);
  if (timed.length) return filingHoursCard([...timed].sort((a, b) => b.time.localeCompare(a.time)), q);
  const day = dayRange(filed.map((f) => f.date));
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS);
  const coming = find(q, ask, (e) => e.kinds.includes('Results')).hits;
  return notHeld({
    kicker: 'When results are filed',
    headline: 'The hour a results filing arrives is not in the website\'s data',
    why: `NSE's feed gives the day a filing was made, not the time. It holds ${plural(filed.length, 'company filing')} for ${day.said || 'the latest day'}`,
    instead: [
      ...rowsOf(`Who reports next${whose(ask, ctx)}`, coming, q, 8),
      ...(whose(ask, ctx) && !coming.length ? [{ type: 'note' as const, text: `No results date${whose(ask, ctx)} is in the latest notices.` }] : []),
      ...unknownNote(ask.unknown, q.id, ctx, 'a company name or a sector'),
      { type: 'note', text: 'Results may reach the exchange at any hour, and many come after the 3:30 pm close. News stories do carry a time: /newspulse shows when company news came out.' },
    ],
    pills: ['/newspulse', '/results next week', '/earnseason', '/acts'],
    sources: ['NSE filings'],
    date: feedDay(ctx),
  });
}

export const RESULT_CARDS: Cards = { results: resultsCard, earnseason: seasonCard, resultswire: resultsWireCard, filingrush: filingRushCard };
