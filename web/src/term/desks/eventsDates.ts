/**
 * What is coming up and what has just happened to a company's shares: ex-dates, board meetings, results dates, splits and
 * bonuses. Every date comes from NSE's lists and notices, or from the list the price history was adjusted with. eventsResults.ts has results.
 */
import { formatNewsTime } from '../../core/marketRefresher';
import type { CardBlock, CardPayload, CardRow } from '../../types';
import { inr, level, num, pct, r2, r4, toneOf } from '../format';
import { count, loadHistory, niceDate, plural, quoteOf, sentence, seriesOf } from '../kit';
import type { RunContext } from '../terminalEngine';
import { calmName, addDays, longDate, plainName } from './askDesk';
import {
  companyFilings, dayLabel, dayRange, during, feedDay, holdBy, listed, marketEvents, meaning, pastActions, readAsk,
  stockName, stories, termsOf, unknownNote, within, withoutCopies, type Ask, type Cards, type EventKind, type MarketEvent, type PastAction,
  type Question, type Story,
} from './eventsData';

const KIND_WORDS: [EventKind, string][] = [
  ['Results', 'results?|earnings'], ['Dividend', 'dividends?'], ['Bonus', 'bonus(?:es)?'], ['Stock split', 'splits?'], ['Buyback', 'buy ?backs?'], ['Rights issue', 'rights(?: issues?)?'],
  ['Fund raising', 'fund ?rais(?:e|es|ing)|raising money'], ['Demerger', 'demergers?'], ['AGM / EGM', 'agms?|egms?|shareholder meetings?'], ['IPO opens', 'ipos?'], ['Market holiday', 'holidays?'], ['Board meeting', 'board(?: meetings?)?|meetings?|boards'],
];
export const KNOWS = new RegExp(KIND_WORDS.map(([, w]) => w).join('|'));
export const KIND_TRIES = 'a company name, a sector such as pharma, a day such as tomorrow, next week or 12 Jan, or a type such as dividend, split or results';
const BADGE: Partial<Record<EventKind, { label: string; tone: string }>> = {
  Results: { label: 'Results', tone: 'blue' }, Dividend: { label: 'Dividend', tone: 'up' }, Bonus: { label: 'Bonus', tone: 'violet' }, 'Stock split': { label: 'Split', tone: 'violet' }, Buyback: { label: 'Buyback', tone: 'warn' },
  'Rights issue': { label: 'Rights', tone: 'warn' }, 'Fund raising': { label: 'Raising money', tone: 'warn' }, 'Market holiday': { label: 'Holiday', tone: 'down' }, 'IPO opens': { label: 'IPO', tone: 'blue' }, 'IPO closes': { label: 'IPO', tone: 'blue' },
};
const PAINT: Partial<Record<EventKind, string>> = { Results: 'blue', Dividend: 'green', Bonus: 'violet', 'Stock split': 'violet', Buyback: 'saffron', 'Rights issue': 'saffron', 'Fund raising': 'saffron' };

/** The kinds of event a person typed: "dividend", "results". */
const kindsAsked = (ask: Ask): EventKind[] => KIND_WORDS.filter(([, w]) => ask.words.some((x) => new RegExp(`^(?:${w})$`, 'i').test(x))).map(([k]) => k);

const ofKind = (e: MarketEvent, kinds: EventKind[]) =>
  !kinds.length || kinds.some((k) => e.kinds.includes(k) || (k === 'IPO opens' && e.basis === 'ipo') || (k === 'Board meeting' && e.basis === 'board'));
const ofWhom = (e: MarketEvent, ask: Ask) => (!ask.stocks.length && !ask.group) || (e.sym !== null && (ask.stocks.includes(e.sym) || Boolean(ask.members?.has(e.sym))));

/** " for SBI", " among Nifty Pharma stocks", or nothing. */
export const whose = (ask: Ask, ctx: RunContext) => (ask.stocks.length ? ` for ${listed(ask.stocks.map((s) => stockName(s, ctx)))}` : ask.group ? ` among ${ask.group} stocks` : '');

export const daysTo = (iso: string, today: string) => Math.round((Date.parse(iso) - Date.parse(today)) / 86_400_000);
export const away = (iso: string, today: string) => {
  const n = daysTo(iso, today);
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n > 60 || n < -60 ? `${n > 0 ? 'in ' : ''}${Math.round(Math.abs(n) / 30.4)} months${n < 0 ? ' ago' : ''}` : n > 0 ? `in ${n} days` : `${-n} days ago`;
};
/** A day months away needs its year; one nearby says its weekday. */
const far = (iso: string, today: string) => Math.abs(daysTo(iso, today)) > 200;
const onDay = (iso: string, today: string) => (far(iso, today) ? niceDate(iso) : longDate(iso));

/** `own`: on a card about one company, where its name would repeat in every row and the tap opens the notice itself. */
export const eventRow = (e: MarketEvent, today: string, ctx: RunContext, own = false): CardRow => {
  const b = BADGE[e.kinds[0]];
  const entitled = e.basis === 'ex' && e.date > today ? [`counts shares owned at the close of ${dayLabel(holdBy(e.date, ctx))}`] : [];
  return {
    title: own ? sentence(e.what) : e.name,
    sub: sentence([...(own ? [] : [e.what]), ...entitled, away(e.date, today)].join(' · ')),
    value: far(e.date, today) ? niceDate(e.date) : dayLabel(e.date),
    badge: b?.label || (e.basis === 'board' ? 'Board' : e.kinds[0]),
    badgeTone: b?.tone || 'blue',
    action: e.sym && e.basis !== 'ipo' && !own ? `/events ${e.sym}` : e.link,
  };
};
export const rowsOf = (title: string, events: MarketEvent[], q: Question, max = 12, own = false): CardBlock[] =>
  events.length ? [{ type: 'rows', title: events.length > max ? `${title} · first ${max} of ${events.length}` : title, rows: events.slice(0, max).map((e) => eventRow(e, q.today, q.ctx, own)) }] : [];

export const noticeNote = (ctx: RunContext): CardBlock => ({
  type: 'note',
  text: `Dates come from NSE's ${ctx.dated?.asOf ? `list of board meetings and ex-dates of ${niceDate(ctx.dated.asOf)}, and its ` : ''}notices up to ${niceDate(feedDay(ctx))}, or from a news report where a row says so. Companies announce more every day, so an empty day can still fill up.`,
});
const SOURCES = ['NSE corporate actions and board meeting notices'];

/** Days back that count as just passed when no company is named. */
const RECENT = 45;

export interface Found {
  /** On the days asked for, or from today on when no day was typed. */
  hits: MarketEvent[];
  /** After those days. */
  next: MarketEvent[];
  /** Before today, newest first: of the last weeks, or all there are of the companies typed. */
  past: MarketEvent[];
}
export function find(q: Question, ask: Ask, wanted: (e: MarketEvent) => boolean): Found {
  const all = marketEvents(q.ctx, true).filter((e) => wanted(e) && ofWhom(e, ask));
  const end = ask.span?.to || '';
  return {
    hits: all.filter((e) => (ask.span ? within(e.date, ask.span) : e.date >= q.today)),
    next: ask.span ? all.filter((e) => e.date > end && e.date >= q.today) : [],
    past: all.filter((e) => e.date < q.today && !(ask.span && within(e.date, ask.span)) && (ask.stocks.length || e.date >= addDays(q.today, -RECENT))).reverse(),
  };
}
export const nextLine = (e: MarketEvent | undefined) => (e ? `Next: ${e.name}, ${longDate(e.date)}, ${e.what}` : '');

// ─── /calendar ──────────────────────────────────────────────────────────────

function calendarCard(q: Question): CardPayload {
  const { ctx, today } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS);
  const kinds = kindsAsked(ask);
  const typedSpan = ask.span;
  ask.span ||= { from: today, to: addDays(today, 7), said: `the next 7 days` };
  const { hits, next, past } = find(q, ask, (e) => ofKind(e, kinds));
  const kindName = kinds.length ? `${listed(kinds.map((k) => (k === 'IPO opens' ? 'IPO' : k).toLowerCase()))} ` : '';
  const headline = hits.length
    ? `${plural(hits.length, `${kindName}event`)}${whose(ask, ctx)} ${typedSpan && typedSpan.from === typedSpan.to ? `on ${longDate(typedSpan.from)}` : during(ask.span)}`
    : `No ${kindName}event${whose(ask, ctx)} is listed for ${ask.span.said}`;
  const soon = next.filter((e) => daysTo(e.date, today) <= 45);
  const later = (soon.length ? soon : next.slice(0, 3)).slice(0, hits.length >= 8 ? 4 : 12);
  const shown = [...hits, ...later].filter((e) => e.date >= today && daysTo(e.date, today) <= 30);
  const blocks: CardBlock[] = [
    ...(shown.length > 1
      ? [{
          type: 'viz' as const,
          viz: 'agenda',
          height: 200,
          data: { from: today, to: shown[shown.length - 1].date, today, events: shown.map((e) => ({ date: e.date, kind: e.kinds[0] === 'Fund raising' ? 'Board meeting' : e.kinds[0] === 'Demerger' ? 'Other' : e.kinds[0], title: `${e.name}: ${e.what}` })) },
          caption: `Dated events from today to ${longDate(shown[shown.length - 1].date)}. Grey bars are board meetings about something other than results. Tap a bar.`,
        }]
      : []),
    ...rowsOf(hits.length ? sentence(ask.span.said) : '', hits, q, 20),
    ...rowsOf(hits.length ? 'After that' : 'The next dated events', later, q),
    ...(hits.length || later.length ? [] : rowsOf('The last ones', past, q, 5)),
    ...unknownNote(ask.unknown, q.id, ctx, KIND_TRIES),
    ...(marketEvents(ctx).some((e) => e.basis === 'ipo' && e.date >= today) ? [] : [{ type: 'note' as const, text: 'No IPO in the data has bidding dates ahead.' }]),
    noticeNote(ctx),
  ];
  return {
    card: {
      kicker: 'Market calendar',
      accent: 'blue',
      headline,
      sub: hits.length ? `First: ${hits[0].name}, ${longDate(hits[0].date)}, ${hits[0].what}` : nextLine(later[0]) || 'Nothing later is listed either',
      blocks,
    },
    summary: `${headline}.${hits.length ? ` ${hits.slice(0, 3).map((e) => `${dayLabel(e.date)}: ${e.name}, ${e.what}`).join('. ')}.` : later[0] ? ` ${nextLine(later[0])}.` : ''}`,
    sources: [...SOURCES, 'NSE trading holiday list', 'NSE IPO bidding dates'],
    pills: ['/exdates', '/results', '/boardmeets', '/holidays', '/ipo'],
    symbols: hits.flatMap((e) => e.sym || []).slice(0, 8),
    nothingToday: shown.length < 2,
    _dataDate: feedDay(ctx),
  };
}

export const newsRows = (list: Story[], max = 6): CardRow[] =>
  list.slice(0, max).map((s) => ({ title: s.title, sub: `${s.source} · ${formatNewsTime(new Date(s.at).toISOString())}`, action: s.link }));

export function noSuchCompany(typed: string, q: Question): CardPayload {
  const note = unknownNote(typed, q.id, q.ctx, '')[0];
  const like = note?.type === 'note' ? /Names that start the same way: .*$/.exec(note.text)?.[0] : '';
  return { error: `No NSE or BSE stock matches "${typed}".`, fix: like || `Check the spelling or use its NSE code, for example /${q.id} SBIN.` };
}

// ─── /events ────────────────────────────────────────────────────────────────

const actionTerms = (a: PastAction) => sentence(termsOf(a.text).what);

async function eventsCard(q: Question): Promise<CardPayload> {
  const { ctx, today } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS);
  if (ask.unknown && !ask.stocks.length) return noSuchCompany(ask.unknown, q);
  if (!ask.stocks.length) {
    const card = calendarCard(q);
    const ahead = new Set(marketEvents(ctx).filter((e) => e.sym && e.date >= today && e.basis !== 'ipo').map((e) => e.sym));
    return ask.span || ask.words.length || ask.group || !card.card ? card : { ...card, card: { ...card.card, kicker: 'Company events', headline: `Which company? ${plural(ahead.size, 'company has', 'companies have')} a dated event ahead`, sub: 'Type a name after the command, for example /events IRCTC' } };
  }
  const sym = ask.stocks[0];
  const name = stockName(sym, ctx);
  const mine = marketEvents(ctx, true).filter((e) => e.sym === sym && within(e.date, ask.span));
  const ahead = mine.filter((e) => e.date >= today);
  const before = mine.filter((e) => e.date < today).reverse();
  const paid = before.filter((e) => e.perShare != null);
  const gone = before.filter((e) => e.perShare == null || e.date >= addDays(today, -RECENT));
  const past = ((await pastActions(ctx)) || []).filter((a) => a.symbol === sym && within(a.exDate, ask.span) && !gone.some((e) => e.date === a.exDate));
  const filed = withoutCopies(companyFilings(ctx).filter((f) => f.sym === sym));
  const news = stories(ctx).filter((s) => s.syms.includes(sym));
  const first = ahead[0];
  const lately = before[0] && !(past[0]?.exDate > before[0].date) ? before[0] : null;
  const last = lately ? { what: lately.what, date: lately.date } : past[0] ? { what: actionTerms(past[0]).toLowerCase(), date: past[0].exDate } : null;
  const headline = first ? `${name}: ${first.what.replace(/^split: /, '')}, ${longDate(first.date)}` : last ? `${name}: nothing dated ahead; last was ${last.what.split(':')[0].replace(/^bonus.*$/, 'a bonus issue').replace(/^split$/, 'a split').replace(/, .*$/, '')} on ${niceDate(last.date)}` : `${name}: no dated event on record`;
  const from = niceDate(ctx.panel.dates[0]);
  const cut = past.some((a) => a.kind === 'split');
  const dots = [
    ...past.map((a) => ({ date: a.exDate, kind: termsOf(a.text).kinds[0], title: actionTerms(a), upcoming: false })),
    ...[...before].reverse().map((e) => ({ date: e.date, kind: e.kinds[0], title: sentence(e.what), upcoming: false })),
    ...ahead.map((e) => ({ date: e.date, kind: e.kinds[0], title: sentence(e.what), upcoming: true })),
  ]
    .map((d) => ({ ...d, title: d.title.replace(/^Split: /, '') }))
    .sort((a, b) => a.date.localeCompare(b.date));
  // The time line is marked in months: a single event next week is a dot beside TODAY.
  const drawn = dots.length > 0 && Math.max(daysTo(today, dots[0].date), daysTo(dots[dots.length - 1].date, dots[0].date)) >= 120;
  return {
    card: {
      kicker: `${sym} · Company events`,
      accent: 'violet',
      headline,
      sub: `Dividends, splits, bonuses and demergers since ${from}, and the board meetings and ex-dates NSE had listed by ${niceDate(ctx.dated?.asOf || feedDay(ctx))}`,
      blocks: [
        ...(drawn ? [{ type: 'viz' as const, viz: 'calendar', height: 80 + Math.min(8, dots.length) * 34, data: { today, events: dots }, caption: `Dated events of ${name} on a time line${dots.length > 8 ? ', the latest 8' : ''}. Ringed dots are still ahead.` }] : []),
        ...rowsOf('Coming up', ahead, q, 12, true),
        ...rowsOf('Just passed', gone, q, 12, true),
        ...(paid.length
          ? [{
              type: 'table' as const,
              title: `Dividends since ${from}${paid.length > 8 ? ` · latest 8 of ${paid.length}` : ''}`,
              headers: ['Ex-date', 'Paid on a share', ...(cut ? ['For a share of today'] : [])],
              rows: paid.slice(0, 8).map((e) => ({ cells: [niceDate(e.date), sentence(e.what.replace(/ dividend of /g, ' ').replace(/ a share/g, '')), ...(cut ? [inr(e.perShare!)] : [])], tones: ['blue', '', ''] })),
            }]
          : []),
        ...(past.length
          ? [{
              type: 'table' as const,
              title: `Splits, bonuses and demergers since ${from}`,
              headers: ['Ex-date', 'Action', '100 shares became'],
              rows: past.map((a) => ({ cells: [niceDate(a.exDate), actionTerms(a), a.kind === 'demerger' ? '100, plus shares of the new company' : num(100 / a.ratio, 0)], tones: ['blue', '', ''] })),
            }]
          : []),
        ...(filed.length ? [{ type: 'rows' as const, title: `Filed with NSE on ${dayRange(filed.map((f) => f.date)).said}`, rows: filed.slice(0, 6).map((f) => ({ title: f.subject, sub: meaning(f) || undefined, badge: f.act, badgeTone: 'blue', action: f.link })) }] : []),
        ...(news.length ? [{ type: 'rows' as const, title: 'In the news', rows: newsRows(news, 4) }] : []),
        {
          type: 'note',
          text: `${first ? '' : `NSE lists no dividend, buyback or board meeting ahead for ${name}. `}Dates of shareholder meetings, and buybacks and rights issues of past months, are not in the website's data.`,
        },
      ],
    },
    symbols: [sym],
    summary: `${headline}. ${paid.length ? plural(paid.length, 'dividend') : 'No dividend'} and ${past.length ? plural(past.length, 'split, bonus or demerger', 'splits, bonuses and demergers') : 'no split, bonus or demerger'} since ${from}.`,
    sources: ['NSE corporate actions', 'NSE board meeting notices', 'NSE filings'],
    pills: [...(paid.length ? [`/divhistory ${sym}`] : []), `/results ${sym}`, `/quote ${sym}`, `/news ${sym}`, `/deals ${sym}`],
    nothingToday: !drawn,
    _dataDate: feedDay(ctx),
  };
}

// ─── Ex-dates ───────────────────────────────────────────────────────────────

function exDatesCard(q: Question): CardPayload {
  const { ctx, today } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS);
  const kinds = kindsAsked(ask);
  const { hits, next, past } = find(q, ask, (e) => e.basis === 'ex' && ofKind(e, kinds));
  const kindName = kinds.length ? `${listed(kinds.map((k) => k.toLowerCase()))} ` : '';
  const ahead = [...hits, ...next].filter((e) => e.date >= today);
  const wire = q.id === 'corpactions';
  const headline = hits.length
    ? `${plural(hits.length, `${kindName}ex-date`)}${whose(ask, ctx)}${ask.span ? ` ${during(ask.span)}` : ' coming up'}`
    : `No ${kindName}ex-date${whose(ask, ctx)} is listed${ask.span ? ` for ${ask.span.said}` : ' after today'}`;
  return {
    card: {
      kicker: wire ? 'Corporate actions' : 'Ex-dates',
      accent: 'violet',
      headline,
      sub: hits.length ? `First: ${hits[0].name}, ${longDate(hits[0].date)}, ${hits[0].what}` : nextLine(next[0]) || (past[0] ? `The last one was ${past[0].name}, ${onDay(past[0].date, today)}, ${past[0].what}` : 'Nothing has just passed either'),
      blocks: [
        ...(ahead.length
          ? [{
              type: 'viz' as const,
              viz: 'gantt',
              height: 76 + Math.min(16, ahead.length) * 34,
              data: {
                today,
                xLabel: 'Date',
                yLabel: 'Stock',
                legend: [...new Set(ahead.map((e) => e.kinds[0]))].map((k) => [k, PAINT[k] || 'blue']),
                rows: ahead.slice(0, 16).map((e) => ({ label: e.sym || e.name.slice(0, 12), from: today, to: e.date, color: PAINT[e.kinds[0]] || 'blue', note: `${longDate(e.date)}: ${e.what}` })),
              },
              caption: 'Each bar runs from today to the ex-date, so a longer bar is further away.',
            }]
          : []),
        ...rowsOf('Coming up', hits.filter((e) => e.date >= today), q, 20),
        ...rowsOf(hits.length ? 'After that' : 'The next ex-dates', next, q),
        ...rowsOf('Already passed, latest first', [...past, ...hits.filter((e) => e.date < today)], q, 8),
        ...unknownNote(ask.unknown, q.id, ctx, KIND_TRIES),
        { type: 'note', text: 'The ex-date is the first day a share trades without the dividend, bonus or split. The price usually drops by about that much at the open, so it is not a loss.' },
        noticeNote(ctx),
      ],
    },
    summary: `${headline}.${hits.length ? ` ${hits.slice(0, 4).map((e) => `${e.name} ${dayLabel(e.date)}, ${e.what}`).join('. ')}.` : past[0] ? ` Last: ${past[0].name} on ${onDay(past[0].date, today)}, ${past[0].what}.` : ''}`,
    sources: ['NSE corporate actions'],
    pills: ['/divcal', '/splits', '/bonuses', '/calendar'],
    symbols: ahead.flatMap((e) => e.sym || []).slice(0, 8),
    nothingToday: !ahead.length,
    _dataDate: feedDay(ctx),
  };
}

/** Rupees a share in a dividend notice, all payouts of that day together. Null when the notice gives no amount. */
const rupeesPaid = (what: string): number | null => {
  const paid = [...what.matchAll(/dividend of ₹([\d,.]+)/g)].map((m) => Number(m[1].replace(/,/g, '')));
  return paid.length ? paid.reduce((a, v) => a + v, 0) : null;
};

function dividendCard(q: Question): CardPayload {
  const { ctx, today } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS);
  const { hits, next, past } = find(q, ask, (e) => e.kinds.includes('Dividend'));
  const boards = find(q, ask, (e) => e.basis === 'board' && e.kinds.includes('Results')).hits;
  const ex = hits.filter((e) => e.basis === 'ex');
  const share = (e: MarketEvent) => {
    const paid = e.perShare ?? rupeesPaid(e.what);
    const price = e.sym ? quoteOf(e.sym, ctx)?.close : null;
    return paid && price ? { paid, ofPrice: (paid / price) * 100, price } : null;
  };
  const row = (e: MarketEvent): CardRow => {
    const s = share(e);
    return { ...eventRow(e, today, ctx), ...(s ? { sub: `${sentence(e.what)}, ${level(s.ofPrice, 2)} of the ${inr(s.price)} price · ${away(e.date, today)}` } : {}) };
  };
  const old = past.find((e) => e.basis === 'ex');
  const headline = ex.length
    ? `${plural(ex.length, 'dividend ex-date')}${whose(ask, ctx)}${ask.span ? ` ${during(ask.span)}` : ' coming up'}`
    : `No dividend ex-date${whose(ask, ctx)} is listed${ask.span ? ` for ${ask.span.said}` : ' after today'}`;
  const month = { from: ask.span?.from || `${today.slice(0, 7)}-01`, to: [...boards, ...hits].reduce((m, e) => (e.date > m ? e.date : m), ask.span?.to || addDays(today, 21)) };
  const near = marketEvents(ctx, true).filter((e) => (e.basis === 'ex' ? e.kinds.includes('Dividend') : e.basis === 'board' && e.kinds.includes('Results')) && ofWhom(e, ask) && e.date >= month.from && e.date <= month.to);
  const days = [...new Set(near.map((e) => e.date))].map((d) => {
    const on = near.filter((e) => e.date === d);
    const paid = on.filter((e) => e.basis === 'ex');
    return { d, n: paid.length, top: (paid[0] || on[0]).sym || undefined, mark: !paid.length, lines: on.slice(0, 6).map((e) => `${e.sym || e.name}: ${e.basis === 'ex' ? e.what : 'board meets on results'}`) };
  });
  return {
    card: {
      kicker: 'Dividend calendar',
      accent: 'green',
      headline,
      sub: ex.length ? `First: ${ex[0].name}, ${longDate(ex[0].date)}, ${ex[0].what}` : old ? `The last one was ${old.name} on ${onDay(old.date, today)}: ${old.what}` : 'None has just passed either',
      blocks: [
        ...(ex.length ? [{ type: 'rows' as const, title: `Dividends on those days${ex.length > 20 ? ` · first 20 of ${ex.length}` : ''}`, rows: ex.slice(0, 20).map(row) }] : []),
        ...(next.length ? [{ type: 'rows' as const, title: 'After that', rows: next.slice(0, 10).map(row) }] : []),
        ...(past.length ? [{ type: 'rows' as const, title: `Already gone ex-dividend, latest first${past.length > 8 ? ` · 8 of ${past.length}` : ''}`, rows: past.slice(0, 8).map(row) }] : []),
        ...(days.length
          ? [{ type: 'viz' as const, viz: 'monthgrid', height: 250, data: { ...month, today, unit: 'dividend ex-dates', markLabel: 'Board meets on results', days }, caption: 'Filled days have a dividend ex-date. On dashed days a board meets to approve results, which is when many dividends are decided. Tap a day.' }]
          : []),
        ...rowsOf('Boards meeting on results, when a dividend is often decided', boards, q, 8),
        ...unknownNote(ask.unknown, q.id, ctx, KIND_TRIES),
        noticeNote(ctx),
      ],
    },
    summary: `${headline}.${ex.length ? ` ${ex.slice(0, 4).map((e) => `${e.name} ${dayLabel(e.date)}, ${e.what}`).join('. ')}.` : old ? ` Last: ${old.name} on ${onDay(old.date, today)}, ${old.what}.` : ''}`,
    sources: SOURCES,
    pills: ['/exdates', '/divyield', '/divleaders', '/boardmeets'],
    symbols: [...ex, ...past].flatMap((e) => e.sym || []).slice(0, 8),
    nothingToday: !days.length,
    _dataDate: feedDay(ctx),
  };
}

// ─── Board meetings ─────────────────────────────────────────────────────────

const purpose = (e: MarketEvent) => (e.kinds[0] === 'Board meeting' ? 'Other business' : e.kinds[0]);

function boardCard(q: Question): CardPayload {
  const { ctx, today } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS);
  const kinds = kindsAsked(ask).filter((k) => k !== 'Board meeting');
  const { hits, next } = find(q, ask, (e) => e.basis === 'board' && ofKind(e, kinds));
  const on = kinds.length ? ` on ${listed(kinds.map((k) => k.toLowerCase()))}` : '';
  const headline = hits.length
    ? `${plural(hits.length, 'board meeting')}${on}${whose(ask, ctx)}${ask.span ? ` ${during(ask.span)}` : ' coming up'}`
    : `No board meeting${on}${whose(ask, ctx)} is listed${ask.span ? ` for ${ask.span.said}` : ''}`;
  const ahead = [...hits, ...next].filter((e) => e.date >= today);
  const groups = [...new Set(ahead.map(purpose))].map((label) => ({ label, n: ahead.filter((e) => purpose(e) === label).length, color: PAINT[label as EventKind] || 'muted' })).sort((a, b) => b.n - a.n);
  const calendar = q.id === 'boardcal';
  const to = ahead.reduce((m, e) => (e.date > m ? e.date : m), addDays(today, 20));
  const charts: CardBlock[] = !ahead.length
    ? []
    : calendar
      ? [
          {
            type: 'viz',
            viz: 'weekstrip',
            height: 230,
            data: {
              from: today, to, today, unit: 'meetings', dimPast: true,
              kinds: groups.map((g) => ({ key: g.label, label: g.label, color: g.color })),
              days: [...new Set(ahead.map((e) => e.date))].map((d) => {
                const day = ahead.filter((e) => e.date === d);
                return { date: d, counts: Object.fromEntries(groups.map((g) => [g.label, day.filter((e) => purpose(e) === g.label).length])), names: day.map((e) => e.sym || e.name).join(', ') };
              }),
            },
            caption: 'The number in a day is how many boards meet. Today is outlined. Tap a day for the companies.',
          },
          ...(groups.length > 1 ? [{ type: 'viz' as const, viz: 'donut', height: 190, data: { centre: String(ahead.length), centreLabel: 'meetings', nameLabel: 'Main purpose', valueLabel: 'Meetings', items: groups.map((g) => ({ label: g.label, value: g.n, color: g.color === 'muted' ? 'violet' : g.color })) }, caption: 'Board meetings ahead by the main thing each will decide.' }] : []),
        ]
      : [{
          type: 'viz',
          viz: 'timeline',
          height: 60 + groups.length * 40,
          data: { xLabel: 'Date of the meeting', yLabel: 'What it will decide', lanes: groups.map((g) => g.label), points: ahead.map((e) => ({ t: e.date, label: `${e.name}: ${e.what}`, lane: purpose(e) })) },
          caption: 'One dot for each board meeting, on its day. Tap a dot for the company.',
        }];
  return {
    card: {
      kicker: 'Board meetings',
      accent: 'blue',
      headline,
      sub: hits.length ? `First: ${hits[0].name}, ${longDate(hits[0].date)}, ${hits[0].what.replace('board meets ', '')}` : nextLine(next[0]) || 'No later meeting is listed either',
      blocks: [...rowsOf(ask.span ? sentence(ask.span.said) : 'Coming up', hits, q, 20), ...rowsOf('After that', next, q), ...charts, ...unknownNote(ask.unknown, q.id, ctx, KIND_TRIES), noticeNote(ctx)],
    },
    summary: `${headline}.${hits.length ? ` ${hits.slice(0, 5).map((e) => `${e.name} ${dayLabel(e.date)}`).join(', ')}.` : ''}`,
    sources: ['NSE board meeting notices'],
    pills: calendar ? ['/boardmeets', '/results next week', '/earnseason', '/calendar'] : ['/boardcal results', '/results next week', '/calendar', '/exdates'],
    symbols: ahead.flatMap((e) => e.sym || []).slice(0, 8),
    nothingToday: !ahead.length || (calendar && groups.length < 2),
    _dataDate: feedDay(ctx),
  };
}

// ─── Splits, bonuses, buybacks and rights ───────────────────────────────────

const yearAgo = (iso: string) => `${Number(iso.slice(0, 4)) - 1}${iso.slice(4)}`;

/** Price move since an ex-date, for stocks whose history is on the device. Earlier prices are already adjusted, so the two are alike. */
function moveSince(sym: string, exDate: string, ctx: RunContext): number | null {
  const s = seriesOf(ctx.panel, sym);
  const at = s ? s.dates.findIndex((d) => d >= exDate) : -1;
  return s && at > 0 ? (s.close[s.close.length - 1] / s.close[at - 1] - 1) * 100 : null;
}

async function shareCountCard(q: Question): Promise<CardPayload> {
  const { ctx, today } = q;
  const bonus = q.id === 'bonuses';
  const word = bonus ? 'bonus issue' : 'split';
  const kind: EventKind = bonus ? 'Bonus' : 'Stock split';
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS, true);
  const all = await pastActions(ctx);
  if (!all) return { error: `The list of past ${word}s did not load.`, fix: `Check the connection and run /${q.id} again.` };
  if (ask.stocks.length) await Promise.all(ask.stocks.slice(0, 3).map((s) => loadHistory(s, ctx)));
  const mine = (sym: string | null) => (!ask.stocks.length && !ask.group) || (sym !== null && (ask.stocks.includes(sym) || Boolean(ask.members?.has(sym))));
  const since = ask.span?.from || (ask.stocks.length ? ctx.panel.dates[0] : yearAgo(today));
  const until = ask.span?.to || today;
  const past = all
    .filter((a) => a.exDate >= since && a.exDate <= until && mine(a.symbol))
    .map((a) => ({ ...a, terms: termsOf(a.text), move: moveSince(a.symbol, a.exDate, ctx) }))
    .filter((a) => a.terms.kinds.includes(kind));
  const ahead = marketEvents(ctx).filter((e) => e.basis === 'ex' && e.date >= today && e.kinds.includes(kind) && mine(e.sym));
  const period = ask.span ? during(ask.span) : ask.stocks.length ? `since ${niceDate(since)}` : 'in the last 12 months';
  const made = (a: (typeof past)[number]) => {
    const extra = bonus ? a.terms.bonus && (a.terms.bonus[0] / a.terms.bonus[1]) * 100 : a.terms.split ? (a.terms.split[0] / a.terms.split[1]) * (a.terms.bonus ? (a.terms.bonus[0] + a.terms.bonus[1]) / a.terms.bonus[1] : 1) : 1 / a.ratio;
    return extra ? r2(extra) : null;
  };
  const who = whose(ask, ctx);
  const headline = `${past.length ? plural(past.length, word) : `No ${word}`}${who} ${period}${ahead.length ? `, ${ahead.length} more ahead` : past.length ? '' : ', none ahead'}`;
  const funds = past.filter((a) => /\bunit\b/i.test(a.text) || ctx.universe?.bySymbol.get(a.symbol)?.fund).length;
  const moved = past.filter((a) => a.move !== null).slice(0, 12);
  const chart = past.filter((a) => made(a) !== null).slice(0, 12);
  return {
    card: {
      kicker: bonus ? 'Bonus issues' : 'Stock splits',
      accent: 'violet',
      headline,
      sub: ahead[0] ? `Next: ${ahead[0].name}, ${longDate(ahead[0].date)}, ${ahead[0].what}` : past[0] ? `Latest: ${stockName(past[0].symbol, ctx)}, ${niceDate(past[0].exDate)}` : `The list covers NSE stocks since ${niceDate(ctx.panel.dates[0])}`,
      blocks: [
        ...rowsOf('Coming up', ahead, q),
        ...(chart.length > 1
          ? [{
              type: 'viz' as const,
              viz: 'netbars',
              height: 60 + chart.length * 22,
              data: { unit: '', horizontal: true, color: 'violet', yLabel: 'Stock, latest first', xLabel: bonus ? 'Free shares for every 100 held' : 'Shares after the split for each one before', items: chart.map((a) => ({ label: a.symbol, value: made(a), note: `${stockName(a.symbol, ctx)}, ${niceDate(a.exDate)}: ${a.terms.what}` })) },
              caption: `${bonus ? 'Free shares received for every 100 held' : 'How many shares one share became; below 1 is a consolidation'}, the latest ${chart.length}. Tap a bar.`,
            }]
          : []),
        ...(past.length
          ? [{
              type: 'table' as const,
              title: `${bonus ? 'Bonus issues' : 'Splits'} ${period}${past.length > 25 ? ` · latest 25 of ${past.length}` : ''}`,
              headers: ['Stock', 'Ex-date', 'Holders got'],
              rows: past.slice(0, 25).map((a) => ({ cells: [a.symbol, niceDate(a.exDate), sentence(a.terms.what.replace(bonus ? /^bonus / : /^split: /, ''))], tones: ['blue', '', ''], action: `/events ${a.symbol}` })),
            }]
          : []),
        ...(moved.length
          ? [{
              type: 'viz' as const,
              viz: 'divbars',
              height: 60 + moved.length * 24,
              data: { unit: '%', digits: 1, xLabel: 'Price change since the day before the ex-date', yLabel: 'Stock', items: moved.map((a) => ({ label: a.symbol, value: r4(a.move!), tone: toneOf(a.move) || 'blue', note: `${stockName(a.symbol, ctx)}: ${pct(a.move)} since ${niceDate(a.exDate)}` })) },
              caption: `Price change to ${niceDate(ctx.panel.asOf)} with the new share count taken into account${ask.stocks.length ? '' : ', for the leading stocks on the list'}.`,
            }]
          : []),
        ...unknownNote(ask.unknown, q.id, ctx, 'a company name, or a period such as last month'),
        { type: 'note', text: `${bonus ? 'A bonus gives free shares' : 'A split cuts one share into several'} and the price falls in proportion, so the value of a holding does not change on the day.${funds ? ` ${plural(funds, 'of these is a fund', 'of these are funds')} such as gold or index ETFs.` : ''}` },
      ],
    },
    summary: `${headline}.${ahead.length ? ` ${ahead.slice(0, 3).map((e) => `${e.name} ${dayLabel(e.date)}, ${e.what}`).join('. ')}.` : ''}${past[0] ? ` Latest: ${stockName(past[0].symbol, ctx)} on ${niceDate(past[0].exDate)}, ${past[0].terms.what}.` : ''}`,
    sources: ['NSE corporate actions'],
    pills: [bonus ? '/splits' : '/bonuses', '/exdates', '/payouts', '/calendar'],
    symbols: [...ahead.flatMap((e) => e.sym || []), ...past.map((a) => a.symbol)].slice(0, 8),
    nothingToday: chart.length < 2 || !moved.length,
    _dataDate: feedDay(ctx),
  };
}

function buybacksCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS);
  const { hits, next, past } = find(q, ask, (e) => e.kinds.includes('Buyback'));
  const typed = ask.stocks.map((s) => stockName(s, ctx).toLowerCase());
  const open = ctx.feeds.filings.filter((f) => /notice|circular/i.test(f.kind) && /\bbuy\s?-?back\b/i.test(f.title) && (!typed.length || typed.some((n) => f.title.toLowerCase().includes(n))));
  const news = stories(ctx).filter((s) => /\bbuy\s?-?backs?\b/i.test(s.title) && (!ask.stocks.length || s.syms.some((x) => ask.stocks.includes(x))));
  const latest = past[0];
  const ahead = [...hits, ...next];
  const headline = ahead.length ? `${plural(ahead.length, 'buyback date')} ahead${whose(ask, ctx)}` : latest ? `No buyback date ahead; the last was ${latest.name}, ${longDate(latest.date)}` : `No buyback date${whose(ask, ctx)} in the latest notices`;
  const company = (title: string) => {
    const named = title.replace(/^.*?\bshares of\s+/i, '').replace(/\s+from .*$/i, '').trim();
    const sym = ctx.ontology.resolveExact(named)?.symbol;
    return sym ? stockName(sym, ctx) : calmName(plainName(named));
  };
  return {
    card: {
      kicker: 'Share buybacks',
      accent: 'saffron',
      headline,
      sub: ahead[0] ? nextLine(ahead[0]) : open[0] ? `BSE also has a notice about ${company(open[0].title)}'s buyback` : `From the notices sent by ${niceDate(feedDay(ctx))}`,
      blocks: [
        ...rowsOf('Coming up', ahead, q),
        ...rowsOf('Record date passed', past, q, 8),
        ...(open.length ? [{ type: 'rows' as const, title: `Exchange notices about buybacks${ask.group ? ` of any company, not only ${ask.group}` : ''}`, rows: open.map((f) => ({ title: company(f.title), sub: /open market/i.test(f.title) ? 'Buying its own shares through the exchange, at market prices' : f.title, value: formatNewsTime(f.pubDate), action: f.link })) }] : []),
        ...(news.length ? [{ type: 'rows' as const, title: 'In the news', rows: newsRows(news) }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, KIND_TRIES),
        { type: 'note', text: 'In a tender-offer buyback, whoever owns shares at the record date may offer them to the company at its price. Buybacks of past months, and their prices, are not in the website\'s data.' },
      ],
    },
    summary: `${headline}.${open.length ? ` BSE notice: ${listed(open.map((f) => company(f.title)))}.` : ''}`,
    sources: ['NSE corporate actions', 'BSE and NSE notices', 'News feeds'],
    pills: ['/exdates', '/capitalacts', '/splits', '/calendar'],
    _dataDate: feedDay(ctx),
  };
}

function rightsCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS);
  const { hits, next, past } = find(q, ask, (e) => e.kinds.includes('Rights issue'));
  const ahead = [...hits, ...next];
  // While a rights issue is open, the right to buy trades under the company's code with -RE after it.
  const inDeals = [...new Set([...ctx.feeds.bulkDeals, ...ctx.feeds.blockDeals].filter((d) => /-RE\d?$/.test(d.symbol)).map((d) => `${d.symbol}|${d.company}`))].map((x) => x.split('|')).filter(([s]) => !ask.stocks.length || ask.stocks.includes(s.replace(/-RE\d?$/, '')));
  const filed = withoutCopies(companyFilings(ctx).filter((f) => /\brights issue\b/i.test(`${f.subject} ${f.detail}`)));
  const news = stories(ctx).filter((s) => /\brights issue\b/i.test(s.title));
  const headline = ahead.length ? `${plural(ahead.length, 'rights issue')} ahead${whose(ask, ctx)}` : `No rights issue${whose(ask, ctx)} has an ex-date in the latest notices`;
  return {
    card: {
      kicker: 'Rights issues',
      accent: 'saffron',
      headline,
      sub: ahead[0] ? nextLine(ahead[0]) : inDeals[0] ? `The right to buy ${inDeals[0][0].replace(/-RE\d?$/, '')} shares was trading on ${niceDate(ctx.feeds.deliveryDate)}, so that issue was open then` : `From the notices sent by ${niceDate(feedDay(ctx))}`,
      blocks: [
        ...rowsOf('Coming up', ahead, q),
        ...rowsOf('Already passed', past, q, 6),
        ...(inDeals.length ? [{ type: 'rows' as const, title: `Rights that changed hands on ${niceDate(ctx.feeds.deliveryDate)}, seen in bulk deals${ask.group ? ` of any company, not only ${ask.group}` : ''}`, rows: inDeals.map(([s, c]) => ({ title: plainName(c || s), sub: 'Holders can use this right to buy new shares, or sell it', value: s, action: `/deals ${s.replace(/-RE\d?$/, '')}` })) }] : []),
        ...(filed.length ? [{ type: 'rows' as const, title: 'Filed with NSE', rows: filed.map((f) => ({ title: f.name, sub: f.detail || f.subject, action: f.link })) }] : []),
        ...(news.length ? [{ type: 'rows' as const, title: 'In the news', rows: newsRows(news) }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, KIND_TRIES),
        { type: 'note', text: 'In a rights issue a company offers new shares to its own shareholders, usually below the market price. Rights issues of past months, and their prices, are not in the website\'s data.' },
      ],
    },
    summary: `${headline}.${inDeals.length ? ` Seen trading on ${niceDate(ctx.feeds.deliveryDate)}: ${listed(inDeals.map(([s]) => s))}.` : ''} Past rights issues are not in the website's data.`,
    sources: ['NSE corporate actions', 'NSE filings'],
    pills: ['/fundraise', '/exdates', '/bonuses', '/calendar'],
    _dataDate: feedDay(ctx),
  };
}

async function payoutsCard(q: Question): Promise<CardPayload> {
  const { ctx, today } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS, true);
  const all = await pastActions(ctx);
  if (!all) return { error: 'The list of past corporate actions did not load.', fix: 'Check the connection and run /payouts again.' };
  const mine = (sym: string) => (!ask.stocks.length && !ask.group) || ask.stocks.includes(sym) || Boolean(ask.members?.has(sym));
  const from = ask.span?.from || yearAgo(today);
  const to = ask.span?.to || today;
  const year = all.filter((a) => a.exDate >= from && a.exDate <= to && mine(a.symbol));
  const group = (a: PastAction) => {
    const { kinds, what } = termsOf(a.text);
    return a.kind === 'demerger' ? 'Demerger' : kinds.length > 1 ? 'Bonus + split' : kinds[0] === 'Bonus' ? 'Bonus' : /consolidation/.test(what) ? 'Consolidation' : 'Split';
  };
  const COLORS: Record<string, string> = { Split: 'violet', Bonus: 'blue', 'Bonus + split': 'green', Demerger: 'saffron', Consolidation: 'pink' };
  const mix = Object.keys(COLORS).map((label) => ({ label, n: year.filter((a) => group(a) === label).length })).filter((m) => m.n).sort((a, b) => b.n - a.n);
  const events = marketEvents(ctx, true).filter((e) => e.basis === 'ex' && e.sym && mine(e.sym));
  const paid = events.filter((e) => e.kinds.includes('Dividend') && e.date >= from && e.date <= to).reverse();
  const payers = new Set(paid.map((e) => e.sym)).size;
  const inMonth = (m: string) => paid.filter((e) => e.date.startsWith(m));
  const months = [...new Set(paid.map((e) => e.date.slice(0, 7)))].sort();
  const monthName = (m: string, as: 'short' | 'long' = 'short') => new Intl.DateTimeFormat('en-IN', { month: as, year: as === 'long' ? 'numeric' : '2-digit', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`));
  const busiest = [...months].sort((a, b) => inMonth(b).length - inMonth(a).length)[0];
  const period = ask.span ? during(ask.span) : 'in the last 12 months';
  const others = year.length ? `${listed(mix.map((m) => (m.label === 'Bonus + split' ? `${plural(m.n, 'bonus', 'bonuses')} with a split` : plural(m.n, m.label.toLowerCase(), m.label === 'Bonus' ? 'bonuses' : `${m.label.toLowerCase()}s`))), 5)}` : 'no split, bonus or demerger';
  const headline = `${paid.length ? plural(paid.length, 'dividend') : 'No dividend'}${payers > 1 ? ` by ${plural(payers, 'company', 'companies')}` : ''}${mix.length > 1 ? ',' : ' and'} ${others}${whose(ask, ctx)} ${period}`;
  return {
    card: {
      kicker: 'Corporate actions by type',
      accent: 'violet',
      headline,
      sub: `NSE ex-dates from ${niceDate(from)} to ${niceDate(to)}${payers > 1 && months.length > 1 ? `. Most dividends went ex in ${monthName(busiest, 'long')}: ${inMonth(busiest).length}` : ''}`,
      blocks: [
        ...(mix.length > 1 ? [{ type: 'viz' as const, viz: 'donut', height: 210, data: { centre: String(year.length), centreLabel: 'actions', nameLabel: 'Type', valueLabel: 'Actions', items: mix.map((m) => ({ label: m.label, value: m.n, color: COLORS[m.label] })) }, caption: `What changed the number of shares, by type. Dividends are not in this chart.` }] : []),
        ...(payers > 1 && months.length > 1 ? [{ type: 'viz' as const, viz: 'netbars', height: 200, data: { unit: '', color: 'green', yLabel: 'Dividends', xLabel: 'Month of the ex-date', items: months.map((m) => ({ label: monthName(m), value: inMonth(m).length, note: `${monthName(m)}: ${listed(inMonth(m).map((e) => e.sym!), 6)}` })) }, caption: 'Dividends by month: most follow the yearly results, from June to September. The first and last month can be part-months.' }] : []),
        ...(year.length ? [{ type: 'table' as const, title: `Splits, bonuses and demergers · latest ${Math.min(10, year.length)} of ${year.length}`, headers: ['Stock', 'Ex-date', 'Holders got'], rows: year.slice(0, 10).map((a) => ({ cells: [a.symbol, niceDate(a.exDate), actionTerms(a)], tones: ['blue', '', ''], action: `/events ${a.symbol}` })) }] : []),
        ...(paid.length ? [{ type: 'table' as const, title: `Dividends · latest ${Math.min(10, paid.length)} of ${count(paid.length)}`, headers: ['Stock', 'Ex-date', 'Paid'], rows: paid.slice(0, 10).map((e) => ({ cells: [e.sym!, niceDate(e.date), sentence(e.what)], tones: ['blue', '', ''], action: `/events ${e.sym}` })) }] : []),
        ...rowsOf('Coming up', events.filter((e) => e.date >= today), q, 8),
        ...unknownNote(ask.unknown, q.id, ctx, 'a company name, a sector such as pharma, or a period such as last month'),
        { type: 'note', text: `Buybacks and rights issues of past months are not in the website's data, so they are not counted. ${mix.some((m) => m.label === 'Split') ? 'Splits include gold and index funds.' : ''}`.trim() },
      ],
    },
    summary: `${headline}.`,
    sources: ['NSE corporate actions'],
    pills: ['/splits', '/bonuses', '/exdates', '/divcal'],
    nothingToday: mix.length < 2 || months.length < 2,
    _dataDate: feedDay(ctx),
  };
}

/** A stock's next events, for the cards about that stock. */
export function comingUp(sym: string, ctx: RunContext, today: string): CardBlock[] {
  const next = marketEvents(ctx).filter((e) => e.sym === sym && e.date >= today && e.basis !== 'ipo');
  return next.length ? [{ type: 'rows', title: 'Coming up', rows: next.slice(0, 2).map((e) => eventRow(e, today, ctx, true)) }] : [];
}

export const DATE_CARDS: Cards = {
  calendar: calendarCard,
  events: eventsCard,
  exdates: exDatesCard,
  corpactions: exDatesCard,
  divcal: dividendCard,
  boardmeets: boardCard,
  boardcal: boardCard,
  splits: shareCountCard,
  bonuses: shareCountCard,
  buybacks: buybacksCard,
  rightsissues: rightsCard,
  payouts: payoutsCard,
};
