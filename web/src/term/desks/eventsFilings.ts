/**
 * What companies, the exchanges and SEBI published: filings by kind, exchange notices and regulator orders. The feed holds one
 * day of filings, so every card gives that day, and a kind nobody filed is said to be missing instead of showing other filings.
 */
import { formatNewsTime, newsTimeMs } from '../../core/marketRefresher';
import { stocksInSentence } from '../../core/sentenceStocks';
import type { CardBlock, CardPayload, CardRow, LiveFeedsData } from '../../types';
import { num, pct, r2 } from '../format';
import { crore, niceDate, plural, quoteOf, sentence } from '../kit';
import type { RunContext } from '../terminalEngine';
import { calmName, longDate, plainName } from './askDesk';
import {
  companyFilings, dayRange, feedDay, istDay, listed, marketEvents, meaning, notByIndex, notHeld, readAsk, stockName, stories, unknownNote, within,
  withoutCopies, type Act, type Ask, type Cards, type Filing, type NewsKind, type Question, type Story,
} from './eventsData';
import { eventRow, newsRows, whose } from './eventsDates';

type FeedItem = LiveFeedsData['filings'][number];

const ACT_COLORS: Record<Act, string> = {
  Orders: 'green', Deals: 'violet', 'Raising money': 'saffron', 'Returning money': 'green', 'Credit rating': 'blue', People: 'pink', 'Regulator or court': 'red', 'Board and shareholders': 'blue', 'Business update': 'blue',
  'Guarantees and loans': 'saffron', 'Annual report': 'violet', 'Splits and bonuses': 'violet', 'Subject not given': 'muted', Routine: 'muted',
};
const ACT_TONE: Partial<Record<Act, string>> = { Orders: 'up', 'Returning money': 'up', 'Raising money': 'warn', 'Guarantees and loans': 'warn', 'Regulator or court': 'down', Deals: 'violet', 'Splits and bonuses': 'violet' };

/** Filings, and the ex-dates and board meetings NSE sends in lists of their own, as one list. */
function companyActs(ctx: RunContext): Filing[] {
  const day = feedDay(ctx);
  const dated = marketEvents(ctx).flatMap((e): Filing[] => {
    if ((e.basis !== 'ex' && e.basis !== 'board') || e.date < day) return [];
    const act: Act = e.basis === 'board' ? 'Board and shareholders' : e.kinds.some((k) => k === 'Dividend' || k === 'Buyback') ? 'Returning money' : e.kinds.includes('Rights issue') ? 'Raising money' : 'Splits and bonuses';
    return [{ sym: e.sym || '', name: e.name, subject: sentence(e.what), detail: `${e.basis === 'ex' ? 'Ex-date' : 'Meets on'} ${longDate(e.date)}`, act, date: day, time: '', link: e.link }];
  });
  const meeting = new Set(dated.filter((d) => d.act === 'Board and shareholders').map((d) => d.sym));
  return [...withoutCopies(companyFilings(ctx)).filter((f) => !(meeting.has(f.sym) && /^board meeting intimation/i.test(f.subject))), ...dated];
}

/** NSE's heading and its text, or the text alone when it repeats the heading. */
const filingText = (f: Filing) => (meaning(f).toLowerCase().startsWith(f.subject.toLowerCase()) ? meaning(f) : [f.subject, meaning(f)].filter(Boolean).join(' · '));
const filingRow = (f: Filing): CardRow => ({ title: f.name, sub: [filingText(f), f.time && formatNewsTime(f.time)].filter(Boolean).join(' · '), badge: f.act, badgeTone: ACT_TONE[f.act] || 'blue', action: f.link });
const ofWhom = (sym: string, ask: Ask) => (!ask.stocks.length && !ask.group) || ask.stocks.includes(sym) || Boolean(ask.members?.has(sym));
const TRIES = 'a company name, a sector such as pharma, or a word such as orders, ratings or buyback';

/** "on 1 Jan 2027", or "from 31 Dec 2026 to 2 Jan 2027", for the days of the rows a card really lists. The feed's own day when it lists none. */
const onDays = (days: string[], ctx: RunContext) => {
  const { from, to } = dayRange(days);
  return !to ? `on ${niceDate(feedDay(ctx))}` : from === to ? `on ${niceDate(to)}` : `from ${niceDate(from)} to ${niceDate(to)}`;
};

const wireNote = (ctx: RunContext, more = ''): CardBlock => ({
  type: 'note',
  text: `The feed holds NSE's filings of ${dayRange(companyFilings(ctx).map((f) => f.date)).said || 'the latest day'} only, as NSE's short text, which often gives no amount or name. Tap a row to open the filing, or the NSE list it is in.${more}`,
});

// ─── One kind of filing, with the news about it ─────────────────────────────

interface KindCard {
  kicker: string;
  /** "order filing" */
  one: string;
  act: Act;
  news: NewsKind | null;
  /** What the rupee amounts in the headlines are, for the chart. */
  sums?: string;
  note: string;
  pills: string[];
}

/** NSE's heading for an order a company placed with someone else. */
const GIVEN_OUT = /^awarding of order/i;

const KIND_CARDS: Record<string, KindCard> = {
  orderwins: { kicker: 'Orders and contracts won', one: 'order filing', act: 'Orders', news: 'Orders won', sums: 'Order value in the headline', note: 'An order won by a joint venture is shown at its full value, of which the company gets its share.', pills: ['/mna', '/acts', '/newsacts', '/radar'] },
  mna: { kicker: 'Stake sales, mergers and acquisitions', one: 'deal filing', act: 'Deals', news: 'Deals and stakes', sums: 'Amount in the headline', note: 'Bulk and block trades on the exchange are in /deals.', pills: ['/dealflow', '/deals', '/orderwins', '/radar'] },
};

/** "Chartered Speed" from "Chartered Speed files for ₹600-crore IPO": who a headline about an unlisted company is about. */
const headlineName = (s: Story, ctx: RunContext) => (s.syms[0] ? stockName(s.syms[0], ctx) : s.title.split(/:\s+/).pop()!.split(/\s+(?:files?|raises?|gets?|to raise|seeks?)\b/i)[0].trim());

/** Headlines of one kind, the same news in two papers counted once: same company and amount. */
function newsOf(ctx: RunContext, kind: NewsKind, ask: Ask): Story[] {
  const seen = new Set<string>();
  return stories(ctx).filter((s) => {
    if (s.kind !== kind || ((ask.stocks.length || ask.group) && !s.syms.some((x) => ofWhom(x, ask)))) return false;
    const key = s.crore === null ? s.title : `${headlineName(s, ctx).slice(0, 12).toLowerCase()}|${Math.round(s.crore)}`;
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

/** Bars of the rupee amounts headlines state, largest first. Nothing under two amounts. */
function sumsChart(list: Story[], label: string, ctx: RunContext): CardBlock[] {
  const sized = list.filter((s) => s.crore !== null && s.crore >= 1).sort((a, b) => b.crore! - a.crore!).slice(0, 10);
  if (sized.length < 2) return [];
  return [{
    type: 'viz',
    viz: 'netbars',
    height: 56 + sized.length * 26,
    data: { unit: '₹ Cr', horizontal: true, color: 'green', yLabel: 'Company', xLabel: `${label} (₹ crore)`, items: sized.map((s) => ({ label: s.syms[0] || headlineName(s, ctx).slice(0, 18), value: r2(s.crore!), note: s.title })) },
    caption: `${label}, ₹ crore. Only headlines that give an amount are drawn. Tap a bar for the headline.`,
  }];
}

function kindCard(q: Question): CardPayload {
  const { ctx } = q;
  const k = KIND_CARDS[q.id];
  const ask = readAsk(q.arg, ctx, q.nowMs, /orders?|contracts?|wins?|won|deals?|mergers?|acquisitions?|stakes?/, true);
  const ours = companyActs(ctx).filter((f) => f.act === k.act && ofWhom(f.sym, ask) && within(f.date, ask.span));
  const given = ours.filter((f) => GIVEN_OUT.test(f.subject));
  const filed = ours.filter((f) => !given.includes(f));
  const news = newsOf(ctx, k.news!, ask).filter((s) => within(istDay(s.at), ask.span));
  const sized = news.filter((s) => s.crore !== null).sort((a, b) => b.crore! - a.crore!);
  const day = niceDate(feedDay(ctx));
  const who = whose(ask, ctx);
  const total = sized.reduce((a, s) => a + s.crore!, 0);
  const on = onDays([...filed.map((f) => f.date), ...news.map((s) => istDay(s.at))], ctx);
  const headline = filed.length || news.length
    ? `${[filed.length ? plural(filed.length, k.one) : '', news.length ? plural(news.length, 'news story', 'news stories') : ''].filter(Boolean).join(' and ')}${who} ${on}`
    : `No ${k.one} or news story${who} in the feed for ${ask.span?.said || day}`;
  return {
    card: {
      kicker: k.kicker,
      accent: 'green',
      headline,
      sub: sized.length ? `Largest in the news: ${headlineName(sized[0], ctx)}, ${crore(sized[0].crore!)}${sized.length > 1 ? `. ${sized.length} headlines give an amount, ${crore(total)} in all` : ''}` : filed.length ? `Filed by ${listed([...new Set(filed.map((f) => f.name))])}` : `The feed holds one day of filings, ${day}`,
      blocks: [
        ...sumsChart(news, k.sums!, ctx),
        ...(news.length ? [{ type: 'rows' as const, title: 'In the news', rows: news.slice(0, 10).map((s) => ({ title: s.title, sub: `${s.source} · ${formatNewsTime(new Date(s.at).toISOString())}`, value: s.crore === null ? undefined : crore(s.crore), action: s.link })) }] : []),
        ...(filed.length ? [{ type: 'rows' as const, title: 'Filed with NSE', rows: filed.slice(0, 15).map(filingRow) }] : []),
        ...(given.length ? [{ type: 'rows' as const, title: 'Orders given out, by NSE\'s heading', rows: given.map((f) => ({ ...filingRow(f), sub: 'Awarding of an order: work this company gives to another. Not counted above', badge: 'Given out', badgeTone: 'warn' })) }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, TRIES),
        wireNote(ctx, ` ${k.note}`),
      ],
    },
    summary: `${headline}.${sized.length ? ` Largest in the news: ${sized.slice(0, 3).map((s) => `${headlineName(s, ctx)} ${crore(s.crore!)}`).join(', ')}.` : ''}${filed.length ? ` Filed with NSE: ${listed([...new Set(filed.map((f) => f.name))], 5)}.` : ''}`,
    sources: ['NSE filings', 'News feeds'],
    pills: k.pills,
    symbols: [...news.flatMap((s) => s.syms), ...filed.map((f) => f.sym)].slice(0, 8),
    nothingToday: sized.length < 2,
    _dataDate: feedDay(ctx),
  };
}

function fundraiseCard(q: Question): CardPayload {
  const { ctx, today } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, /fund ?rais\w*|ipos?|qips?|rights|preferential|debt/, true);
  const filed = companyActs(ctx).filter((f) => f.act === 'Raising money' && ofWhom(f.sym, ask));
  const boards = marketEvents(ctx).filter((e) => e.basis === 'board' && e.kinds.includes('Fund raising') && e.date >= today && ofWhom(e.sym || '', ask));
  const news = newsOf(ctx, 'Raising money', ask);
  const sized = news.filter((s) => s.crore !== null).sort((a, b) => b.crore! - a.crore!);
  const who = whose(ask, ctx);
  const parts = [boards.length && `${plural(boards.length, 'board')} about to decide`, filed.length && plural(filed.length, 'filing'), news.length && plural(news.length, 'news story', 'news stories')].filter(Boolean) as string[];
  const headline = parts.length ? `Raising money${who}: ${listed(parts)}` : `Nothing about raising money${who} in the latest feed`;
  return {
    card: {
      kicker: 'Who is raising money',
      accent: 'saffron',
      headline,
      sub: boards[0] ? `Next board: ${boards[0].name}, ${longDate(boards[0].date)}` : sized[0] ? `Largest in the news: ${headlineName(sized[0], ctx)}, ${crore(sized[0].crore!)}` : `From the feed of ${niceDate(feedDay(ctx))}`,
      blocks: [
        ...(boards.length ? [{ type: 'rows' as const, title: 'Boards meeting on it', rows: boards.map((e) => eventRow(e, today, ctx)) }] : []),
        ...(filed.length ? [{ type: 'rows' as const, title: 'Filed with NSE', rows: filed.map(filingRow) }] : []),
        ...sumsChart(news, 'Amount in the headline', ctx),
        ...(news.length ? [{ type: 'rows' as const, title: 'In the news', rows: news.slice(0, 10).map((s) => ({ title: s.title, sub: `${s.source} · ${formatNewsTime(new Date(s.at).toISOString())}`, value: s.crore === null ? undefined : crore(s.crore), action: s.link })) }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, TRIES),
        wireNote(ctx, ' An amount in a headline can be a plan or a limit, not money already raised.'),
      ],
    },
    summary: `${headline}.${sized.length ? ` ${sized.slice(0, 3).map((s) => `${headlineName(s, ctx)} ${crore(s.crore!)}`).join(', ')}.` : ''}`,
    sources: ['NSE filings', 'NSE board meeting notices', 'News feeds'],
    pills: ['/capitalacts', '/rightsissues', '/ipo', '/boardcal fund raising'],
    nothingToday: sized.length < 2,
    _dataDate: feedDay(ctx),
  };
}

/** Groups filings by company, so a resignation filed under two headings is one row. */
function byCompany(filed: Filing[]): CardRow[] {
  return [...new Set(filed.map((f) => f.sym))].map((sym) => {
    const mine = filed.filter((f) => f.sym === sym);
    const said = mine.find((f) => f.detail)?.detail;
    return { title: mine[0].name, sub: said || [...new Set(mine.map((f) => f.subject))].join(' · '), badge: mine[0].subject.split(/[/(]/)[0].trim().slice(0, 22), badgeTone: 'blue', action: (mine.find((f) => f.detail) || mine[0]).link };
  });
}

function exitsCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, /exits?|resign\w*|retire\w*|appoint\w*|ceos?|cfos?|directors?/, true);
  const filed = companyActs(ctx).filter((f) => f.act === 'People' && ofWhom(f.sym, ask));
  const rows = byCompany(filed);
  const day = niceDate(feedDay(ctx));
  const leaving = new Set(filed.filter((f) => /retire|resign|cessation|death|superannuat/i.test(`${f.subject} ${f.detail}`)).map((f) => f.sym));
  const joining = new Set(filed.filter((f) => /appointment/i.test(`${f.subject} ${f.detail}`) && !/cessation|resign/i.test(f.subject)).map((f) => f.sym));
  const rest = rows.length - new Set([...leaving, ...joining]).size;
  const headline = rows.length ? `${plural(rows.length, 'company', 'companies')}${whose(ask, ctx)} told NSE about a change of people on ${day}` : `No filing about people leaving or joining${whose(ask, ctx)} on ${day}`;
  const split = [{ label: 'Someone leaving', value: leaving.size, color: 'saffron' }, { label: 'Someone joining', value: joining.size, color: 'green' }, { label: 'Not said in the text', value: rest, color: 'muted' }].filter((x) => x.value > 0);
  return {
    card: {
      kicker: 'People leaving and joining',
      accent: 'blue',
      headline,
      sub: rows.length ? [leaving.size && `${leaving.size} with someone leaving`, joining.size && `${joining.size} with someone joining`, rest && `${rest} where NSE's text does not say which`].filter(Boolean).join(', ') : 'Directors, chief executives, finance heads, auditors and compliance officers are filed here',
      blocks: [
        ...(rows.length ? [{ type: 'rows' as const, title: 'Filed with NSE', rows }] : []),
        ...(split.length > 1 ? [{ type: 'viz' as const, viz: 'donut', height: 170, data: { centre: String(rows.length), centreLabel: 'companies', nameLabel: 'What the filing says', valueLabel: 'Companies', items: split.map((x) => ({ ...x, color: x.color === 'muted' ? 'blue' : x.color })) }, caption: `Companies that filed a change of people on ${day}, by what NSE's text says.` }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, 'a company name or a sector such as pharma'),
        wireNote(ctx),
      ],
    },
    summary: `${headline}: ${listed(rows.map((r) => r.title), 6)}.`.replace(/: \.$/, '.'),
    sources: ['NSE filings'],
    pills: ['/acts', '/radar', '/boardmeets', '/bse'],
    nothingToday: split.length < 2,
    _dataDate: feedDay(ctx),
  };
}

function ratingsCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, /ratings?|credit|upgrades?|downgrades?/, true);
  const filed = companyActs(ctx).filter((f) => f.act === 'Credit rating' && ofWhom(f.sym, ask));
  const way = (f: Filing) => {
    const t = `${f.subject} ${f.detail}`;
    return /upgrad/i.test(t) ? 'Upgrade' : /downgrad/i.test(t) ? 'Downgrade' : /withdraw/i.test(t) ? 'Withdrawn' : /reaffirm/i.test(t) ? 'Unchanged' : /new|assign/i.test(t) ? 'New' : 'Not said';
  };
  const day = niceDate(feedDay(ctx));
  const ups = filed.filter((f) => way(f) === 'Upgrade').length;
  const downs = filed.filter((f) => way(f) === 'Downgrade').length;
  const headline = filed.length
    ? `${plural(filed.length, 'credit-rating filing')}${whose(ask, ctx)} on ${day}${ups || downs ? `: ${[ups && plural(ups, 'upgrade'), downs && plural(downs, 'downgrade')].filter(Boolean).join(' and ')}` : ''}`
    : `No credit-rating filing${whose(ask, ctx)} on ${day}`;
  return {
    card: {
      kicker: 'Credit ratings',
      accent: 'blue',
      headline,
      sub: filed.length ? 'The grade itself is inside the filing. NSE\'s text gives only the kind of change' : 'The feed holds one day of filings',
      blocks: [
        ...(filed.length ? [{ type: 'rows' as const, title: 'Filed with NSE', rows: filed.map((f) => ({ ...filingRow(f), badge: way(f), badgeTone: way(f) === 'Upgrade' ? 'up' : way(f) === 'Downgrade' ? 'down' : 'blue' })) }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, 'a company name or a sector such as pharma'),
        { type: 'note', text: 'A credit rating is an agency\'s view of how safely a company can repay its debt, from AAA (safest) to D (has defaulted). It is not a view on the share price.' },
        wireNote(ctx),
      ],
    },
    summary: `${headline}.${filed.length ? ` ${filed.map((f) => `${f.name}: ${way(f).toLowerCase()}`).join('; ')}.` : ''}`,
    sources: ['NSE filings'],
    pills: ['/radar', '/acts', '/fundraise', '/bse'],
    symbols: filed.map((f) => f.sym).slice(0, 8),
    _dataDate: feedDay(ctx),
  };
}

function capitalActsCard(q: Question): CardPayload {
  const { ctx, today } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, /capital|raising|returning|buybacks?|dividends?/, true);
  const day = feedDay(ctx);
  const acts = companyActs(ctx).filter((f) => ofWhom(f.sym, ask));
  const events = marketEvents(ctx).filter((e) => e.date >= day && ofWhom(e.sym || '', ask));
  const raisingNews = newsOf(ctx, 'Raising money', ask);
  const returningNews = stories(ctx).filter((s) => s.kind === 'Dividends and splits' && /buy\s?back/i.test(s.title) && (!(ask.stocks.length || ask.group) || s.syms.some((x) => ofWhom(x, ask))));
  const notices = ask.stocks.length || ask.group ? [] : ctx.feeds.filings.filter((f) => /notice|circular/i.test(f.kind) && /\bbuy\s?-?back\b/i.test(f.title));
  const boards = events.filter((e) => e.basis === 'board' && e.kinds.includes('Fund raising'));
  const back = events.filter((e) => e.basis === 'ex' && e.kinds.some((k) => k === 'Dividend' || k === 'Buyback'));
  const filedIn = acts.filter((f) => f.act === 'Raising money');
  const filedOut = withoutCopies(companyFilings(ctx)).filter((f) => f.act === 'Returning money' && ofWhom(f.sym, ask));
  const raising = boards.length + filedIn.length + raisingNews.length;
  const returning = back.length + filedOut.length + returningNews.length + notices.length;
  const dividends = back.filter((e) => e.kinds.includes('Dividend')).length;
  const bars = [
    { label: 'Raising: boards', value: boards.length, note: 'Board meetings called to decide on raising money' },
    { label: 'Raising: filings', value: filedIn.length, note: 'Filings with NSE about raising money' },
    { label: 'Raising: news', value: raisingNews.length, note: 'Headlines about raising money, IPOs included' },
    { label: 'Returning: dividends', value: -dividends, note: 'Dividend ex-dates in the latest notices' },
    { label: 'Returning: buybacks', value: -(returning - dividends), note: 'Buyback dates, filings, notices and headlines' },
  ].filter((b) => b.value !== 0);
  const headline = raising + returning ? `${plural(raising, 'item')} about raising money and ${returning} about giving it back${whose(ask, ctx)}` : `Nothing about raising or returning money${whose(ask, ctx)} in the latest feed`;
  return {
    card: {
      kicker: 'Raising money or giving it back',
      accent: 'saffron',
      headline,
      sub: `Items in the feed up to ${niceDate(day)}: board meetings, ex-dates, filings, exchange notices and headlines`,
      blocks: [
        ...(bars.length > 1 ? [{ type: 'viz' as const, viz: 'divbars', height: 60 + bars.length * 28, data: { unit: '', digits: 0, xLabel: 'Number of items: giving back (left), raising (right)', yLabel: 'Kind', items: bars.map((b) => ({ ...b, tone: b.value > 0 ? 'blue' : 'up' })) }, caption: 'To the right: companies taking money in. To the left: companies paying it out through dividends and buybacks. Counts, not rupees.' }] : []),
        ...(boards.length ? [{ type: 'rows' as const, title: 'Raising: boards about to decide', rows: boards.map((e) => eventRow(e, today, ctx)) }] : []),
        ...(filedIn.length ? [{ type: 'rows' as const, title: 'Raising: filed with NSE', rows: filedIn.map(filingRow) }] : []),
        ...(raisingNews.length ? [{ type: 'rows' as const, title: 'Raising: in the news', rows: newsRows(raisingNews) }] : []),
        ...(back.length || filedOut.length || notices.length ? [{ type: 'rows' as const, title: 'Giving back', rows: [...back.map((e) => eventRow(e, today, ctx)), ...filedOut.map(filingRow), ...notices.map((f) => ({ title: sentence(f.title), sub: `${f.kind} · ${formatNewsTime(f.pubDate)}`, action: f.link }))] }] : []),
        ...(returningNews.length ? [{ type: 'rows' as const, title: 'Giving back: in the news', rows: newsRows(returningNews) }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, TRIES),
        wireNote(ctx),
      ],
    },
    summary: `${headline}, by number of items in the feed up to ${niceDate(day)}.`,
    sources: ['NSE corporate actions', 'NSE filings', 'News feeds'],
    pills: ['/fundraise', '/buybacks', '/divcal', '/rightsissues'],
    nothingToday: bars.length < 2,
    _dataDate: day,
  };
}

// ─── /acts, /actsmix, /radar ────────────────────────────────────────────────

const ACT_WORDS: [Act, string][] = [
  ['Orders', 'orders?|contracts?|order ?wins?'], ['Deals', 'deals?|mergers?|acquisitions?|stakes?|m&a'], ['Raising money', 'fund ?rais\\w*|raising|rights|qips?|allotments?'], ['Returning money', 'buy ?backs?|dividends?|returning'],
  ['Splits and bonuses', 'splits?|bonus(?:es)?'], ['Credit rating', 'credit ratings?|ratings?|credit'], ['People', 'people|resign\\w*|retire\\w*|appoint\\w*|exits?|directors?|management'], ['Regulator or court', 'regulators?|regulatory|court|legal|penalt(?:y|ies)|orders passed'],
  ['Board and shareholders', 'board|meetings?|agms?|egms?'], ['Business update', 'business|updates?|press releases?'], ['Subject not given', 'subjects?|unnamed'], ['Guarantees and loans', 'guarantees?|loans?'], ['Routine', 'routine|trading windows?|newspapers?'],
];
const KNOWS_ACTS = new RegExp(ACT_WORDS.map(([, w]) => w).join('|'));
/** Words for one thing inside a wider kind: "buyback" must not bring dividends. */
const EXACT = /^(?:buy ?backs?|dividends?|splits?|bonus(?:es)?|rights|agms?|egms?)$/i;
const actsAsked = (ask: Ask): Act[] => ACT_WORDS.filter(([, w]) => ask.words.some((x) => new RegExp(`^(?:${w})$`, 'i').test(x))).map(([a]) => a);
/** What moves a share most comes first. */
const WEIGHT: Act[] = ['Deals', 'Orders', 'Regulator or court', 'Credit rating', 'Raising money', 'Returning money', 'Splits and bonuses', 'People', 'Guarantees and loans', 'Business update', 'Board and shareholders', 'Annual report', 'Subject not given', 'Routine'];

const tally = (acts: Filing[]) => WEIGHT.map((act) => ({ act, n: acts.filter((f) => f.act === act).length })).filter((x) => x.n).sort((a, b) => b.n - a.n);

function actsCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS_ACTS, true);
  const kinds = actsAsked(ask);
  const all = companyActs(ctx).filter((f) => ofWhom(f.sym, ask));
  const exact = ask.words.find((w) => EXACT.test(w)) || '';
  const only = exact && new RegExp(`\\b${exact.replace(/(?:es|s)$/, '').replace(/^buy ?back$/, 'buy\\s?-?back')}`, 'i');
  const real = all.filter((f) => (kinds.length ? kinds.includes(f.act) && (!only || only.test(`${f.subject} ${f.detail}`)) : f.act !== 'Routine')).sort((a, b) => WEIGHT.indexOf(a.act) - WEIGHT.indexOf(b.act));
  const mix = tally(real);
  const day = niceDate(feedDay(ctx));
  const names = [...new Set(real.map((f) => f.name))];
  const busy = names.map((name) => ({ name, kinds: [...new Set(real.filter((f) => f.name === name).map((f) => f.act.toLowerCase()))] })).filter((x) => x.kinds.length > 1).sort((a, b) => b.kinds.length - a.kinds.length);
  const kindName = kinds.length ? ` about ${exact || listed(kinds.map((k) => k.toLowerCase()))}` : '';
  const told = mix.filter((x) => x.act !== 'Subject not given');
  const on = onDays(real.map((f) => f.date), ctx);
  const headline = real.length ? `${plural(real.length, 'act')}${kindName}${ask.stocks.length ? whose(ask, ctx) : ` by ${plural(names.length, 'company', 'companies')}${whose(ask, ctx)}`}${kinds.length ? '' : ', routine paperwork left out'}` : `No company act${kindName}${whose(ask, ctx)} in the feed for ${day}`;
  return {
    card: {
      kicker: 'What companies did',
      accent: 'violet',
      headline,
      sub: real.length ? `NSE filings and notices ${on.replace(/^on/, 'of')}${told.length > 1 ? `. Most common: ${told[0].act.toLowerCase()}, ${told[0].n}` : ''}${mix.length > told.length ? `. NSE's feed gives no subject for ${mix.find((x) => x.act === 'Subject not given')!.n}` : ''}` : 'The feed holds one day of NSE filings',
      blocks: [
        ...(mix.length > 2 ? [{ type: 'viz' as const, viz: 'actwheel', height: 250, data: { centre: String(real.length), centreLabel: 'acts', unit: 'acts', listLabel: 'By kind', groups: mix.map((x) => ({ label: x.act, color: ACT_COLORS[x.act], items: [{ label: x.act, value: x.n }] })) }, caption: 'One spoke for each kind of act; a longer spoke means more of them. Trading-window notices and newspaper copies are left out.' }] : []),
        ...(real.length ? [{ type: 'rows' as const, title: kinds.length ? sentence(listed(kinds)) : 'Every act, the weightiest first', rows: real.slice(0, 24).map(filingRow) }] : []),
        ...(busy.length ? [{ type: 'note' as const, text: `More than one kind of act: ${listed(busy.slice(0, 4).map((x) => `${x.name} (${listed(x.kinds)})`), 4)}.` }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, TRIES),
        wireNote(ctx),
      ],
    },
    summary: `${headline}${real.length ? `, ${on.replace(/^on /, '')}` : ''}. ${mix.slice(0, 4).map((x) => `${x.act} ${x.n}`).join(', ')}.`.replace(/\. \.$/, '.'),
    sources: ['NSE filings', 'NSE corporate actions and board meeting notices'],
    pills: ['/acts orders', '/actsmix', '/radar', '/newsacts'],
    symbols: real.map((f) => f.sym).filter(Boolean).slice(0, 8),
    nothingToday: mix.length < 3,
    _dataDate: feedDay(ctx),
  };
}

const NEWS_PAIR: [string, Act[], NewsKind][] = [
  ['Orders', ['Orders'], 'Orders won'], ['Deals', ['Deals'], 'Deals and stakes'], ['Raising', ['Raising money'], 'Raising money'], ['Payouts', ['Returning money', 'Splits and bonuses'], 'Dividends and splits'], ['Regulator', ['Regulator or court'], 'Regulator or court'],
];

function actsMixCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS_ACTS, true);
  const all = companyActs(ctx).filter((f) => ofWhom(f.sym, ask));
  const mix = tally(all);
  const routine = all.filter((f) => f.act === 'Routine').length;
  const blank = all.filter((f) => f.act === 'Subject not given').length;
  const day = niceDate(feedDay(ctx));
  const timed = companyFilings(ctx).some((f) => f.time);
  const pairs = NEWS_PAIR.map(([label, acts, kind]) => ({ label, values: [all.filter((f) => acts.includes(f.act)).length, newsOf(ctx, kind, ask).length] })).filter((p) => p.values[0] + p.values[1] > 0);
  const on = onDays(all.map((f) => f.date), ctx);
  const headline = all.length ? `${all.length - routine - blank} of ${plural(all.length, 'filing')}${whose(ask, ctx)} ${on} ${all.length - routine - blank === 1 ? 'says' : 'say'} something new` : `No filing${whose(ask, ctx)} in the feed for ${day}`;
  return {
    card: {
      kicker: 'Filings by kind',
      accent: 'violet',
      headline,
      sub: all.length ? [blank && `For ${blank} NSE's feed gives no subject`, routine && `${routine} ${routine === 1 ? 'is' : 'are'} routine: trading-window notices and newspaper copies`].filter(Boolean).join('. ') || 'None is routine paperwork' : 'The feed holds one day of NSE filings',
      blocks: [
        ...(mix.length > 2 ? [{ type: 'viz' as const, viz: 'donut', height: 230, data: { centre: String(all.length), centreLabel: 'filings', nameLabel: 'Kind', valueLabel: 'Filings', items: mix.slice(0, 8).map((x) => ({ label: x.act, value: x.n, color: ACT_COLORS[x.act] })) }, caption: `NSE filings and notices of ${day} by kind, the same news filed twice counted once.` }] : []),
        ...(pairs.length > 1 ? [{ type: 'viz' as const, viz: 'groupbars', height: 200, data: { unit: '', yLabel: 'How many', xLabel: 'Kind of act', series: ['NSE filings', 'News stories'], items: pairs }, caption: 'The same kinds of act in NSE filings (first bar) and in the news feed (second bar).' }] : []),
        ...(mix.length ? [{ type: 'table' as const, title: 'By kind', headers: ['Kind', 'Filings', 'Companies'], rows: mix.map((x) => ({ cells: [x.act, String(x.n), listed([...new Set(all.filter((f) => f.act === x.act).map((f) => f.sym || f.name))], 4)], tones: ['', '', ''], action: `/acts ${x.act.split(' ')[0].toLowerCase()}` })) }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, TRIES),
        { type: 'note', text: `A mix day by day cannot be shown: the feed holds one day of filings.${timed ? ' /filingrush shows the hours they came in.' : ' It gives no time for them, so how many came after the close is not known.'}` },
      ],
    },
    summary: `${headline}. ${mix.slice(0, 5).map((x) => `${x.act} ${x.n}`).join(', ')}.`,
    sources: ['NSE filings', 'News feeds'],
    pills: ['/acts', '/radar', '/newsacts', '/bse'],
    nothingToday: mix.length < 3 || pairs.length < 2,
    _dataDate: feedDay(ctx),
  };
}

function radarCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS_ACTS, true);
  const kinds = actsAsked(ask);
  const all = withoutCopies(companyFilings(ctx)).filter((f) => ofWhom(f.sym, ask) && (!kinds.length || kinds.includes(f.act)));
  const watched = new Set(ctx.watchlist.map((s) => s.toUpperCase()));
  const real = all.filter((f) => f.act !== 'Routine' || kinds.includes('Routine') || ask.stocks.length > 0);
  const routine = all.filter((f) => !real.includes(f));
  const ranked = [...real].sort((a, b) => Number(watched.has(b.sym)) - Number(watched.has(a.sym)) || WEIGHT.indexOf(a.act) - WEIGHT.indexOf(b.act));
  const mine = [...new Set(all.filter((f) => watched.has(f.sym)).map((f) => f.name))];
  const day = niceDate(feedDay(ctx));
  const mix = tally(real);
  const blank = real.filter((f) => f.act === 'Subject not given').length;
  const on = onDays(real.map((f) => f.date), ctx);
  const headline = real.length ? `${plural(real.length, 'filing')}${whose(ask, ctx)} ${blank ? '' : 'worth a look '}${on}` : `No filing${kinds.length ? ` about ${listed(kinds.map((k) => k.toLowerCase()))}` : ''}${whose(ask, ctx)} on ${day}`;
  return {
    card: {
      kicker: 'Filings, the weightiest first',
      accent: 'violet',
      headline,
      sub: [blank && `NSE's feed gives no subject for ${blank === real.length ? (blank === 1 ? 'it' : 'any of them') : `${blank} of them`}`, routine.length && `${plural(routine.length, 'routine filing')} left out`, ask.stocks.length ? '' : mine.length ? `From your watchlist: ${listed(mine)}` : 'None is from a stock on your watchlist'].filter(Boolean).join('. '),
      blocks: [
        ...(mix.length > 2 ? [{ type: 'viz' as const, viz: 'netbars', height: 50 + mix.length * 22, data: { unit: '', horizontal: true, color: 'violet', yLabel: 'Kind of filing', xLabel: 'Filings', items: mix.map((x) => ({ label: x.act, value: x.n, note: listed([...new Set(real.filter((f) => f.act === x.act).map((f) => f.name))], 5) })) }, caption: 'Filings by kind. Tap a bar for the companies.' }] : []),
        ...(ranked.length ? [{ type: 'rows' as const, title: 'Deals and orders first, updates last', rows: ranked.slice(0, 24).map((f) => ({ ...filingRow(f), pinned: watched.has(f.sym) })) }] : []),
        ...(routine.length ? [{ type: 'note' as const, text: `Left out as routine: ${listed([...new Set(routine.map((f) => f.name))], 8)}. These are mostly trading-window notices, when company insiders may not trade until results are out.` }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, TRIES),
        wireNote(ctx),
      ],
    },
    summary: `${headline}. ${mix.length ? `${mix.slice(0, 4).map((x) => `${x.act} ${x.n}`).join(', ')}. ` : ''}${ranked[0] ? `First: ${ranked[0].name}, ${ranked[0].subject.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}.` : ''}`.trim(),
    sources: ['NSE filings'],
    pills: ['/acts', '/bse', '/calendar', '/news'],
    symbols: ranked.map((f) => f.sym).slice(0, 8),
    nothingToday: mix.length < 3,
    _dataDate: feedDay(ctx),
  };
}

// ─── Exchange notices ───────────────────────────────────────────────────────

const NOTICE_KINDS: [string, RegExp, string][] = [
  ['Surveillance', /surveillance|\b[AGE]SM\b|price band|encumbrance|trade.for.trade/i, 'surveillance|asm|gsm|esm|price ?bands?|pledged?'],
  ['Mutual funds', /MF (?:Invest )?Platform|\bNFO\b|new fund offer|mutual fund/i, 'mutual funds?|funds?|nfos?'],
  ['Listings', /^listing of|new securities|further issue|privately placed/i, 'listings?|listed|ipos?'],
  ['Trading systems', /\bmock (?:trading|session)|software|\bSaaS\b/i, 'systems?|mock(?: trading)?'],
  ['Broker members', /membership|members?\b/i, 'brokers?|members?(?:hip)?'],
  ['Changes to a share', /suspension|no dealings|change in name|buy\s?-?back|delisting|face value|scheme of/i, 'suspensions?|name changes?|delistings?'],
];
const noticeKind = (title: string) => NOTICE_KINDS.find(([, re]) => re.test(title))?.[0] || 'Other';
const KNOWS_NOTICES = new RegExp(`${NOTICE_KINDS.map(([, , w]) => w).join('|')}|bse|nse|notices?|circulars?|filings?`);
const isNotice = (f: FeedItem) => f.kind === 'BSE Notice' || f.kind === 'NSE Circular';
const noticeRow = (f: FeedItem): CardRow => ({ title: f.title.replace(/_/g, ': '), sub: `${f.kind} · ${formatNewsTime(f.pubDate)}`, badge: noticeKind(f.title), badgeTone: noticeKind(f.title) === 'Surveillance' ? 'warn' : 'blue', action: f.link });
const noticeDays = (list: FeedItem[]) => dayRange(list.map((f) => istDay(newsTimeMs(f.pubDate))));
/** Whether a notice's title names one of these companies. "BSE" in a title is the exchange, not the share. */
const names = (f: FeedItem, syms: string[], ctx: RunContext) => syms.some((s) => s !== 'BSE' && s !== 'NSE' && stocksInSentence(f.title, ctx.ontology).stocks.some((x) => x.sym === s));

function bseCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS_NOTICES, true);
  const kinds = NOTICE_KINDS.filter(([, , w]) => ask.words.some((x) => new RegExp(`^(?:${w})$`).test(x))).map(([k]) => k);
  const typed = ask.unknown.toLowerCase();
  const about = Boolean(ask.stocks.length || ask.group);
  const notices = ctx.feeds.filings.filter((f) => isNotice(f) && (about ? names(f, ask.members ? [...ask.members] : ask.stocks, ctx) : !typed || f.title.toLowerCase().includes(typed)) && (!kinds.length || kinds.includes(noticeKind(f.title))));
  const filed = kinds.length ? [] : companyActs(ctx).filter((f) => ofWhom(f.sym, ask) && (about || !typed || `${f.name} ${f.subject} ${f.detail}`.toLowerCase().includes(typed))).sort((a, b) => WEIGHT.indexOf(a.act) - WEIGHT.indexOf(b.act));
  const bse = notices.filter((f) => f.kind === 'BSE Notice');
  const nse = notices.filter((f) => f.kind === 'NSE Circular');
  const day = niceDate(feedDay(ctx));
  const what = about ? whose(ask, ctx).replace(/^ (?:for|among) /, '') : kinds.length ? listed(kinds).toLowerCase() : ask.unknown ? `"${ask.unknown}"` : '';
  const total = ctx.feeds.filings.length;
  const none = !notices.length && !filed.length;
  const headline = none ? (what ? `Nothing about ${what} in the latest ${plural(total, 'filing or notice', 'filings and notices')}` : 'The feed of filings and notices is empty in today\'s file') : `${[bse.length && plural(bse.length, 'BSE notice'), nse.length && plural(nse.length, 'NSE circular'), filed.length && plural(filed.length, 'NSE company filing')].filter(Boolean).join(', ')}${what ? ` about ${what}` : ''}`;
  const mix = [...new Set(notices.map((f) => noticeKind(f.title)))].map((k) => ({ label: k, value: notices.filter((f) => noticeKind(f.title) === k).length })).sort((a, b) => b.value - a.value);
  return {
    card: {
      kicker: 'BSE notices and NSE filings',
      accent: 'violet',
      headline,
      sub: none ? `The feed covers ${day}. Older filings are on the company's page at NSE and BSE` : `${noticeDays(notices).said || day}. BSE's feed gives notices from the exchange; company filings come from NSE`,
      blocks: [
        ...(bse.length ? [{ type: 'rows' as const, title: `From BSE${bse.length > 12 ? ` · newest 12 of ${bse.length}` : ''}`, rows: bse.slice(0, 12).map(noticeRow) }] : []),
        ...(filed.length ? [{ type: 'rows' as const, title: `Companies to NSE${filed.length > 12 ? ` · the weightiest 12 of ${filed.length}` : ''}`, rows: filed.slice(0, 12).map(filingRow) }] : []),
        ...(nse.length && (about || typed || kinds.length || !filed.length) ? [{ type: 'rows' as const, title: 'From NSE', rows: nse.slice(0, 12).map(noticeRow) }] : []),
        ...(mix.length > 2 ? [{ type: 'viz' as const, viz: 'netbars', height: 50 + mix.length * 24, data: { unit: '', horizontal: true, color: 'violet', yLabel: 'Subject', xLabel: 'Notices', items: mix }, caption: `The ${notices.length} exchange notices of BSE and NSE by subject, sorted by the words of each title.` }] : []),
      ],
    },
    summary: none ? `${headline}.` : `${headline}, ${noticeDays(notices).said || day}. ${bse[0] ? `Newest from BSE: ${bse[0].title}.` : filed[0] ? `${filed[0].name}: ${filed[0].subject.toLowerCase()}.` : ''}`.trim(),
    sources: ['BSE notices', 'NSE filings and circulars'],
    pills: about && ask.stocks[0] ? [`/news ${ask.stocks[0]}`, `/events ${ask.stocks[0]}`, `/deals ${ask.stocks[0]}`, '/bse'] : ['/circulars', '/radar', '/acts', '/sebi'],
    symbols: about ? ask.stocks : [],
    nothingToday: mix.length < 3,
    _dataDate: feedDay(ctx),
  };
}

function circularsCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS_NOTICES, true);
  const kinds = NOTICE_KINDS.filter(([, , w]) => ask.words.some((x) => new RegExp(`^(?:${w})$`).test(x))).map(([k]) => k);
  const only = ask.words.includes('nse') ? 'NSE Circular' : ask.words.includes('bse') ? 'BSE Notice' : '';
  const typed = ask.unknown.toLowerCase();
  const all = ctx.feeds.filings.filter((f) => isNotice(f) && (!only || f.kind === only));
  const about = Boolean(ask.stocks.length || ask.group);
  const list = all.filter((f) => (!kinds.length || kinds.includes(noticeKind(f.title))) && (!typed || f.title.toLowerCase().includes(typed)) && (!about || names(f, ask.members ? [...ask.members] : ask.stocks, ctx)) && within(istDay(newsTimeMs(f.pubDate)), ask.span));
  const day = noticeDays(list.length ? list : all).said;
  const kindsHere = [...new Set(list.map((f) => noticeKind(f.title)))].map((k) => ({ label: k, list: list.filter((f) => noticeKind(f.title) === k) })).sort((a, b) => Number(b.label === 'Surveillance') - Number(a.label === 'Surveillance') || b.list.length - a.list.length);
  const count = (kind: string) => list.filter((f) => f.kind === kind).length;
  const what = [kinds.length && listed(kinds).toLowerCase(), ask.unknown && `"${ask.unknown}"`, about && whose(ask, ctx).replace(/^ (?:for|among) /, '')].filter(Boolean).join(' and ');
  const headline = list.length ? `${plural(list.length, 'exchange notice')}${what ? ` about ${what}` : ''}, ${[count('NSE Circular') && `${count('NSE Circular') === list.length ? 'all' : count('NSE Circular')} from NSE`, count('BSE Notice') && `${count('BSE Notice') === list.length ? 'all' : count('BSE Notice')} from BSE`].filter(Boolean).join(' and ')}` : what ? `No exchange notice about ${what} in the latest ${all.length}` : 'The feed of exchange notices is empty in today\'s file';
  const mixCard = q.id === 'circmix';
  const bars = kindsHere.map((k) => ({ label: k.label, values: [k.list.filter((f) => f.kind === 'NSE Circular').length, k.list.filter((f) => f.kind === 'BSE Notice').length] }));
  return {
    card: {
      kicker: mixCard ? 'Exchange notices by subject' : 'Exchange notices',
      accent: 'violet',
      headline,
      sub: `${day}${mixCard ? '. The feed holds the newest 25 from each exchange, not two weeks' : kindsHere.length > 1 ? `. Most are about ${[...kindsHere].sort((a, b) => b.list.length - a.list.length)[0].label.toLowerCase()}` : ''}`,
      blocks: [
        ...(mixCard && bars.length > 1 ? [{ type: 'viz' as const, viz: 'groupbars', height: 220, data: { unit: '', yLabel: 'Notices', xLabel: 'Subject', series: ['NSE', 'BSE'], items: bars.map((b) => ({ ...b, label: b.label.split(' ')[0] })) }, caption: 'First bar NSE, second bar BSE. Tap a bar for the number.' }] : []),
        ...(mixCard && kindsHere.length ? [{ type: 'table' as const, title: 'By subject', headers: ['Subject', 'NSE', 'BSE', 'Newest'], rows: kindsHere.map((k, i) => ({ cells: [k.label, String(bars[i].values[0]), String(bars[i].values[1]), k.list[0].title.slice(0, 60)], tones: ['blue', '', '', ''], action: k.list[0].link })) }] : []),
        ...(!mixCard && kindsHere.length > 2 ? [{ type: 'viz' as const, viz: 'netbars', height: 50 + kindsHere.length * 24, data: { unit: '', horizontal: true, color: 'violet', yLabel: 'Subject', xLabel: 'Notices', items: [...kindsHere].sort((a, b) => b.list.length - a.list.length).map((k) => ({ label: k.label, value: k.list.length })) }, caption: 'Notices by subject, sorted by the words of each title.' }] : []),
        ...(mixCard ? [] : kindsHere.map((k) => ({ type: 'rows' as const, title: k.list.length > 8 && kindsHere.length > 1 ? `${k.label} · newest 8 of ${k.list.length}` : k.label, rows: k.list.slice(0, kindsHere.length > 1 ? 8 : 25).map(noticeRow) }))),
        ...(list.length ? [{ type: 'note' as const, text: 'The feed gives a notice\'s title and link. The lists of stocks are inside the notices.' }] : []),
      ],
    },
    summary: `${headline}, ${day}. ${kindsHere.map((k) => `${k.label} ${k.list.length}`).join(', ')}.`.replace(/\. \.$/, '.'),
    sources: ['NSE circulars', 'BSE notices'],
    pills: ['/regmap', '/sebi', '/bse', mixCard ? '/circulars' : '/circmix'],
    nothingToday: (mixCard ? bars.length : kindsHere.length) < 3,
    _dataDate: noticeDays(all).to || feedDay(ctx),
  };
}

/** What each surveillance measure is, in plain words. The stocks under it are inside the notice. */
const MEASURES: { short: string; name: string; what: string; re: RegExp }[] = [
  { short: 'Short ASM', name: 'Short-term ASM', what: 'Shares with sudden jumps in price or volume. Buyers must pay a higher share of the trade up front.', re: /short.?term additional|st-asm/i },
  { short: 'Long ASM', name: 'Long-term ASM', what: 'The same watch over a longer period, in stages with tighter rules.', re: /long.?term additional|lt-asm|^applicability of additional surveillance/i },
  { short: 'ESM', name: 'Enhanced surveillance (ESM)', what: 'Small companies with big price moves. Trades must be settled in full, within a narrow daily price limit.', re: /enhanced surveillance/i },
  { short: 'GSM', name: 'Graded surveillance (GSM)', what: 'Companies whose price looks out of line with their accounts. Each stage adds limits, up to trading once a week or less.', re: /graded surveillance/i },
  { short: 'Price bands', name: 'Price bands', what: 'How far a share may move in one day. A narrower band is a brake.', re: /price band/i },
  { short: 'Pledges', name: 'Pledged promoter shares', what: 'Companies whose owners have put up a large part of their shares as security for loans.', re: /encumbrance|pledge/i },
];

const measureRows = (ctx: RunContext, re: RegExp | null = null): CardRow[] =>
  ctx.feeds.filings.filter((f) => isNotice(f) && noticeKind(f.title) === 'Surveillance' && (!re || re.test(f.title))).map((f) => ({ ...noticeRow(f), sub: `${MEASURES.find((m) => m.re.test(f.title))?.what || ''} ${f.kind}, ${formatNewsTime(f.pubDate)}`.trim() }));

/** The newest notice of each measure, for cards where the notices are only a pointer. */
const oneEach = (ctx: RunContext) => MEASURES.flatMap((m) => measureRows(ctx, m.re).slice(0, 1));

function regMapCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS_NOTICES, true);
  const list = ctx.feeds.filings.filter((f) => isNotice(f) && noticeKind(f.title) === 'Surveillance');
  const day = noticeDays(list).said || niceDate(feedDay(ctx));
  const rows = MEASURES.map((m) => ({ ...m, nse: list.filter((f) => m.re.test(f.title) && f.kind === 'NSE Circular'), bse: list.filter((f) => m.re.test(f.title) && f.kind === 'BSE Notice') })).filter((m) => m.nse.length + m.bse.length);
  const cell = (found: FeedItem[], m: (typeof rows)[number]) => (found.length ? { t: String(found.length), tone: m.short === 'GSM' ? 'red' : 'saffron', tip: found.map((f) => f.title).join(' · ') } : null);
  const headline = list.length ? `${plural(list.length, 'surveillance notice')} on ${day}, covering ${plural(rows.length, 'measure')}` : `No surveillance notice in the feed for ${day}`;
  return {
    card: {
      kicker: 'Surveillance notices',
      accent: 'saffron',
      headline,
      sub: list.length ? `${list.filter((f) => f.kind === 'BSE Notice').length} from BSE and ${list.filter((f) => f.kind === 'NSE Circular').length} from NSE. Each updates a list of stocks under extra rules` : 'The feed holds the newest notices of each exchange',
      blocks: [
        ...(rows.length > 1 ? [{ type: 'viz' as const, viz: 'flagmatrix', height: 60 + rows.length * 30, data: { cols: ['NSE', 'BSE'], rowLabel: 'Measure', colLabel: 'Exchange', rows: rows.map((m) => ({ label: m.short, cells: [cell(m.nse, m), cell(m.bse, m)] })) }, caption: `Which measures each exchange sent a notice about on ${day}. The number is how many notices.` }] : []),
        ...(list.length ? [{ type: 'rows' as const, title: 'What each one means', rows: measureRows(ctx) }] : []),
        ...unknownNote(ask.unknown || (ask.stocks.length ? ask.stocks.join(', ') : ''), q.id, ctx, '/regmap on its own'),
        ...notByIndex(ask),
        { type: 'note', text: 'The feed gives the titles and links only. Which stocks are on a list is inside each notice.' },
      ],
    },
    summary: `${headline}: ${listed(rows.map((m) => m.name), 6)}.`.replace(/: \.$/, '.'),
    sources: ['NSE circulars', 'BSE notices'],
    pills: ['/circulars surveillance', '/riskflags SBIN', '/redflags', '/foban'],
    nothingToday: rows.length < 2,
    _dataDate: feedDay(ctx),
  };
}

// ─── SEBI ───────────────────────────────────────────────────────────────────

type SebiKind = 'Consultation paper' | 'Circular' | 'Rule change' | 'Press release' | 'Order' | 'Settlement' | 'Recovery' | 'Appeal' | 'Report';
const SEBI_WORDS: [SebiKind, string][] = [
  ['Consultation paper', 'consultation(?: papers?)?|proposals?'], ['Circular', 'circulars?'], ['Rule change', 'rules?|regulations?|amendments?'], ['Press release', 'press(?: releases?)?'], ['Order', 'orders?|penalt(?:y|ies)|enforcement'],
  ['Settlement', 'settlements?'], ['Recovery', 'recover(?:y|ies)'], ['Appeal', 'appeals?'], ['Report', 'reports?'],
];
const SEBI_TONE: Record<SebiKind, string> = { 'Consultation paper': 'violet', Circular: 'warn', 'Rule change': 'warn', 'Press release': 'blue', Order: 'down', Settlement: 'down', Recovery: 'down', Appeal: 'blue', Report: 'blue' };

interface SebiItem {
  title: string;
  link: string;
  day: string;
  kind: SebiKind;
}

/** SEBI's releases with their kind, which its web address gives: /legal/circulars/, /enforcement/orders/ and so on. */
function sebiItems(ctx: RunContext): SebiItem[] {
  const kindOf = (t: string, l: string): SebiKind =>
    /consultation/i.test(`${t} ${l}`) ? 'Consultation paper' : /\/press-releases\//.test(l) ? 'Press release' : /\/(?:master-)?circulars\//.test(l) ? 'Circular' : /\/regulations\/|\/rules\/|\/gazette/.test(l) ? 'Rule change'
      : /\/recovery-proceedings\//.test(l) ? 'Recovery' : /^appeal no/i.test(t) ? 'Appeal' : /^settlement/i.test(t) ? 'Settlement' : /\/enforcement\//.test(l) ? 'Order' : 'Report';
  return (ctx.feeds.official || [])
    .filter((o) => o.source === 'SEBI')
    .map((o) => ({ title: o.title.replace(/[\u200b\s]+/g, ' ').trim(), link: o.link, day: istDay(newsTimeMs(o.pubDate)), kind: kindOf(o.title, o.link) }))
    .sort((a, b) => b.day.localeCompare(a.day));
}
const sebiRow = (s: SebiItem): CardRow => ({ title: s.title.replace(/^Securities and Exchange Board of India \((.+)\) Regulations/, 'SEBI ($1) Regulations').replace(/\s*\(PAN:? *\w+\)/g, ''), sub: niceDate(s.day), badge: s.kind, badgeTone: SEBI_TONE[s.kind], action: s.link });
const SEBI_LANES: [string, SebiKind[], string][] = [['Proposed', ['Consultation paper'], 'violet'], ['New rules', ['Circular', 'Rule change'], 'saffron'], ['Orders', ['Order', 'Settlement', 'Recovery'], 'red'], ['Other', ['Press release', 'Report', 'Appeal'], 'blue']];

function noSebi(q: Question): CardPayload {
  return { nothingToday: true, ...notHeld({ kicker: 'SEBI', headline: 'SEBI sent nothing in the latest feed', why: `The feed was built on ${niceDate(istDay(Date.parse(q.ctx.feeds.generatedAt)))}`, instead: [], pills: ['/circulars', '/news sebi', '/bse'], sources: ['SEBI website'] }) };
}

function sebiCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, new RegExp(`${SEBI_WORDS.map(([, w]) => w).join('|')}|sebi`), true);
  const kinds = SEBI_WORDS.filter(([, w]) => ask.words.some((x) => new RegExp(`^(?:${w})$`).test(x))).map(([k]) => k);
  const all = sebiItems(ctx);
  if (!all.length) return noSebi(q);
  const typed = (ask.unknown || (ask.stocks.length ? q.arg.trim() : '')).toLowerCase();
  const hits = all.filter((s) => (!kinds.length || kinds.includes(s.kind)) && (!typed || s.title.toLowerCase().includes(typed)) && within(s.day, ask.span));
  const list = [...hits].sort((a, b) => Number(a.kind === 'Appeal') - Number(b.kind === 'Appeal') || b.day.localeCompare(a.day));
  const span = dayRange(all.map((s) => s.day)).said;
  const lead = list.find((s) => s.kind === 'Circular' || s.kind === 'Consultation paper') || list.find((s) => s.kind === 'Press release') || list[0];
  const what = [kinds.length && listed(kinds.map((k) => k.toLowerCase())), typed && `"${typed}"`].filter(Boolean).join(' and ');
  const news = stories(ctx).filter((s) => /\bSEBI\b/i.test(s.title) && (!typed || s.title.toLowerCase().includes(typed)));
  const days = [...new Set(hits.map((s) => s.day))].sort();
  const lanes = SEBI_WORDS.map(([k]) => k).filter((k) => hits.some((s) => s.kind === k));
  const kindWord = kinds.length === 1 ? kinds[0].toLowerCase() : '';
  const headline = hits.length ? `${plural(hits.length, `SEBI ${kindWord || 'release'}`, kindWord === 'recovery' ? 'SEBI recoveries' : undefined)}${typed ? ` about "${typed}"` : ''}, ${dayRange(hits.map((s) => s.day)).said}` : `No SEBI release about ${what || ask.span?.said || 'this'} in the latest ${all.length}`;
  return {
    card: {
      kicker: 'SEBI, the market regulator',
      accent: 'blue',
      headline,
      sub: lead ? `${lead.kind}: ${lead.title}` : `The feed covers ${span}`,
      blocks: [
        ...(lanes.length > 1 ? [{ type: 'viz' as const, viz: 'flowriver', height: 70 + lanes.length * 28, data: { lanes, xLabel: 'Day', yLabel: 'Type', sizeLabel: 'Bigger = more that day', points: lanes.flatMap((lane) => days.map((d) => ({ d, n: hits.filter((s) => s.kind === lane && s.day === d).length })).filter((x) => x.n).map((x) => ({ t: x.d, lane, n: x.n, label: hits.find((s) => s.kind === lane && s.day === x.d)!.title }))) }, caption: 'Each mark is one type of release on the day SEBI published it; a number is how many that day. The figure at the right is the total.' }] : []),
        ...(list.length ? [{ type: 'rows' as const, title: `${what ? 'Matching releases' : 'Releases, rules first and appeals last'}${list.length > 20 ? ` · 20 of ${list.length}` : ''}`, rows: (what ? list : [...list].sort((a, b) => laneRank(a.kind) - laneRank(b.kind))).slice(0, 20).map(sebiRow) }] : []),
        ...(news.length && !kinds.length ? [{ type: 'rows' as const, title: 'SEBI in the news', rows: newsRows(news, 5) }] : []),
        ...notByIndex(ask),
      ],
    },
    summary: `${headline}.${lead ? ` ${lead.kind}: ${lead.title}.` : ''}`,
    sources: ['SEBI website', 'News feeds'],
    pills: ['/sebi orders', '/sebi circulars', '/sebilanes', '/penalties', '/circulars'],
    nothingToday: lanes.length < 2,
    _dataDate: dayRange(all.map((s) => s.day)).to,
  };
}
const laneRank = (k: SebiKind) => ['Consultation paper', 'Circular', 'Press release', 'Rule change', 'Order', 'Settlement', 'Recovery', 'Report', 'Appeal'].indexOf(k);

function sebiLanesCard(q: Question): CardPayload {
  const { ctx } = q;
  const all = sebiItems(ctx);
  if (!all.length) return noSebi(q);
  const lanes = SEBI_LANES.map(([label, kinds]) => ({ label, items: all.filter((s) => kinds.includes(s.kind)) }));
  const range = dayRange(all.map((s) => s.day));
  const days = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000) + 1;
  const n = (label: string) => lanes.find((l) => l.label === label)!.items.length;
  const headline = `SEBI in ${plural(days, 'day')}: ${n('Proposed') || 'no'} proposals, ${plural(n('New rules'), 'new rule')}, ${plural(n('Orders'), 'order')}`;
  return {
    card: {
      kicker: 'SEBI: proposed, decided, enforced',
      accent: 'blue',
      headline,
      sub: `${range.said}. The feed holds SEBI's newest ${all.length} releases, not months of them`,
      blocks: [
        { type: 'viz', viz: 'timeline', height: 210, data: { xLabel: 'Day SEBI published it', yLabel: 'Stage', lanes: lanes.filter((l) => l.items.length).map((l) => l.label), points: lanes.flatMap((l) => l.items.map((s) => ({ t: s.day, label: s.title.slice(0, 90), lane: l.label }))) }, caption: 'One dot for each release. New rules are circulars and amended regulations. Other holds press releases and replies to appeals.' },
        ...lanes.filter((l) => l.items.length && l.label !== 'Other').map((l) => ({ type: 'rows' as const, title: `${l.label} · ${l.items.length}`, rows: l.items.slice(0, 8).map(sebiRow) })),
        ...unknownNote(readAsk(q.arg, ctx, q.nowMs).unknown, q.id, ctx, 'none; use /sebi with a word, such as /sebi settlement'),
        ...notByIndex(readAsk(q.arg, ctx, q.nowMs)),
      ],
    },
    summary: `${headline}, ${range.said}.${lanes[1].items[0] ? ` Newest rule: ${lanes[1].items[0].title}.` : ''}`,
    sources: ['SEBI website'],
    pills: ['/sebi', '/penalties', '/regmap', '/circulars'],
    nothingToday: lanes.filter((l) => l.items.length).length < 2,
    _dataDate: range.to,
  };
}

function penaltiesCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, /penalt(?:y|ies)|orders?|sebi|court|regulators?|regulatory/, true);
  const about = ask.stocks.length > 0 || Boolean(ask.group);
  const typed = ask.unknown.toLowerCase();
  const orders = sebiItems(ctx).filter((s) => ['Order', 'Settlement', 'Recovery'].includes(s.kind) && (about ? stocksInSentence(s.title, ctx.ontology).stocks.some((x) => ofWhom(x.sym, ask)) : !typed || s.title.toLowerCase().includes(typed)));
  const filed = companyActs(ctx).filter((f) => f.act === 'Regulator or court' && ofWhom(f.sym, ask) && (about || !typed || f.name.toLowerCase().includes(typed)));
  const news = newsOf(ctx, 'Regulator or court', ask).filter((s) => about || !typed || s.title.toLowerCase().includes(typed));
  const kinds = [{ label: 'SEBI orders', value: orders.filter((o) => o.kind === 'Order').length }, { label: 'SEBI settlements', value: orders.filter((o) => o.kind === 'Settlement').length }, { label: 'SEBI recovery', value: orders.filter((o) => o.kind === 'Recovery').length }, { label: 'Company filings', value: filed.length }, { label: 'News stories', value: news.length }].filter((k) => k.value);
  const total = orders.length + filed.length + news.length;
  const who = about ? whose(ask, ctx) : typed ? ` about "${ask.unknown}"` : '';
  const span = dayRange([...sebiItems(ctx).map((s) => s.day), feedDay(ctx)]).said;
  const headline = total ? `${plural(total, 'regulator or court item')}${who}: ${[orders.length && plural(orders.length, 'SEBI order'), filed.length && plural(filed.length, 'company filing'), news.length && plural(news.length, 'news story', 'news stories')].filter(Boolean).join(', ')}` : `No regulator or court item${who} in the latest feed`;
  return {
    card: {
      kicker: 'Penalties, orders and disputes',
      accent: 'red',
      headline,
      sub: about && filed[0] ? `${filed[0].name}: ${filingText(filed[0]).toLowerCase()}` : `${span}. Most SEBI orders are about brokers, advisers and individuals, not listed companies`,
      blocks: [
        ...(kinds.length > 2 ? [{ type: 'viz' as const, viz: 'netbars', height: 50 + kinds.length * 26, data: { unit: '', horizontal: true, color: 'red', yLabel: 'Where it comes from', xLabel: 'Items', items: kinds }, caption: `Regulator and court items by where they come from, ${span}.` }] : []),
        ...(filed.length ? [{ type: 'rows' as const, title: 'Companies that told NSE', rows: filed.map(filingRow) }] : []),
        ...(news.length ? [{ type: 'rows' as const, title: 'In the news', rows: newsRows(news) }] : []),
        ...(orders.length ? [{ type: 'rows' as const, title: 'SEBI orders, settlements and recoveries', rows: orders.slice(0, 15).map(sebiRow) }] : []),
      ],
    },
    summary: `${headline}, ${span}.`,
    sources: ['SEBI website', 'NSE filings', 'News feeds'],
    pills: ['/sebi orders', '/sebilanes', '/radar', '/redflags'],
    symbols: [...filed.map((f) => f.sym), ...news.flatMap((s) => s.syms)].slice(0, 8),
    nothingToday: kinds.length < 3,
    _dataDate: feedDay(ctx),
  };
}

// ─── What the website does not hold ─────────────────────────────────────────

function annualReportsCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, /annual reports?|reports?/, true);
  const filed = companyActs(ctx).filter((f) => f.act === 'Annual report' && ofWhom(f.sym, ask));
  const day = niceDate(feedDay(ctx));
  if (!filed.length)
    return notHeld({
      kicker: 'Annual reports',
      headline: `No annual report${whose(ask, ctx)} reached NSE's feed on ${day}`,
      why: 'Companies with a March year-end send them before their shareholder meeting, mostly from June to September',
      instead: [...unknownNote(ask.unknown, q.id, ctx, 'a company name'), { type: 'note', text: 'The feed holds one day of filings. Earlier annual reports are on each company\'s page at NSE and BSE, and are not stored here.' }],
      pills: [ask.stocks[0] ? `/events ${ask.stocks[0]}` : '/calendar', '/bse', '/acts', '/results'],
      sources: ['NSE filings'],
      date: feedDay(ctx),
    });
  const headline = `${plural(filed.length, 'annual report')}${whose(ask, ctx)} sent to NSE on ${day}`;
  return { card: { kicker: 'Annual reports', accent: 'blue', headline, sub: listed(filed.map((f) => f.name), 4), blocks: [{ type: 'rows', rows: filed.map(filingRow) }, wireNote(ctx)] }, summary: `${headline}: ${listed(filed.map((f) => f.name), 6)}.`, sources: ['NSE filings'], pills: ['/bse', '/acts', '/results'], _dataDate: feedDay(ctx) };
}

const INSIDER_ASKS: Record<string, string> = {
  insidermap: 'Insider buying and selling by company', insidernet: 'Insider buying minus selling', promoterbuys: 'Promoters trading their own shares', pitmix: 'Who the insiders are and how they traded',
};

/** Insiders are a company's directors, staff and owners. NSE's feed names the company but not the person, side or amount. */
function insiderCard(q: Question): CardPayload {
  const { ctx, today } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, /insiders?|promoters?/, true);
  const rows = ctx.feeds.filings.filter((f) => f.kind === 'Insider Trade').map((f) => ({ sym: ctx.ontology.resolveExact(f.title)?.symbol || '', name: calmName(plainName(f.title)), day: istDay(newsTimeMs(f.pubDate)), link: f.link })).sort((a, b) => b.day.localeCompare(a.day));
  const newest = rows[0]?.day;
  const fresh = rows.filter((r) => Date.parse(today) - Date.parse(r.day) <= 10 * 86_400_000 && ofWhom(r.sym, ask));
  const shut = companyActs(ctx).filter((f) => /^trading window/i.test(f.subject) && ofWhom(f.sym, ask));
  const closed = [...new Map(shut.map((f) => [f.sym, f])).values()];
  return notHeld({
    kicker: INSIDER_ASKS[q.id],
    headline: 'Insider trades are not in the website\'s data',
    why: newest ? `The newest insider filing NSE's feed sent is from ${niceDate(newest)}, and the feed never says who traded, which way or how much` : 'NSE\'s feed sent no insider filing',
    instead: [
      ...(fresh.length ? [{ type: 'rows' as const, title: 'Companies with a recent insider filing', rows: fresh.slice(0, 10).map((r) => ({ title: r.name, sub: 'Open the filing for the person, side and number of shares', value: niceDate(r.day), action: r.link })) }] : []),
      ...(closed.length ? [{ type: 'rows' as const, title: `Closed to insiders, as told to NSE on ${niceDate(closed[0].date)}`, rows: closed.slice(0, 10).map((f) => ({ title: f.name, sub: 'Directors and staff may not trade its shares until results are out', action: f.link })) }] : []),
      ...unknownNote(ask.unknown, q.id, ctx, 'a company name'),
      { type: 'note', text: 'Insiders are a company\'s directors, staff and main owners. Large trades by funds and trading firms are a different thing: see /deals. NSE and BSE list insider trades on each company\'s page, under disclosures.' },
    ],
    pills: ['/deals', '/dealers', '/radar', '/exits'],
    sources: ['NSE filings'],
    date: feedDay(ctx),
  });
}

interface MissingList {
  kicker: string;
  headline: string;
  why: string;
  /** The notices that hold the list. */
  notices: RegExp;
  note: string;
  pills: string[];
}
const MISSING: Record<string, MissingList> = {
  asmmap: { kicker: 'Additional surveillance (ASM) list', headline: 'The list of stocks under ASM is not in the website\'s data', why: 'The exchanges put the stocks in a file inside each notice. The feed gives the notice itself', notices: /additional surveillance|\bASM\b/i, note: 'ASM is a watch on shares with unusual price or volume moves. While a share is on it, a larger part of each trade must be paid up front, up to all of it.', pills: ['/regmap', '/gsmlist', '/redflags', '/foban'] },
  gsmlist: { kicker: 'Graded surveillance (GSM) list', headline: 'The list of stocks under GSM is not in the website\'s data', why: 'The exchanges put the stocks in a file inside each notice. The feed gives the notice itself', notices: /graded surveillance|\bGSM\b/i, note: 'GSM is for companies whose price looks out of line with their accounts. Each stage adds limits, up to trading once a week or less.', pills: ['/regmap', '/asmmap', '/redflags', '/foban'] },
  survmix: { kicker: 'Stocks under surveillance', headline: 'How many stocks are on each surveillance list is not in the website\'s data', why: 'The counts are in files inside the exchanges\' notices. The feed gives the notices themselves', notices: /./, note: 'ASM watches unusual price and volume moves, GSM prices out of line with a company\'s accounts, and ESM small companies with big moves.', pills: ['/regmap', '/asmmap', '/gsmlist', '/redflags'] },
  shorts: { kicker: 'Short sales', headline: 'Short sales are not in the website\'s data', why: 'NSE publishes a daily file of shares sold short by stock. The website does not hold it', notices: /$^/, note: 'Selling short is selling shares one does not own, to buy them back later. The nearest figures here: F&O positions by kind of trader in /partoi, and the share of trades taken for delivery in /delivery.', pills: ['/partoi', '/foban', '/pcr', '/delivery SBIN'] },
  varmargin: { kicker: 'Margin needed to trade a share', headline: 'NSE\'s margin rates are not in the website\'s data', why: 'NSE Clearing publishes a daily file of the minimum margin for every stock. The website does not hold it', notices: /$^/, note: 'The margin is the part of a trade\'s value that must be paid up front. It is set mainly by how much the price swings: /var shows that for one stock, and /margincheck what a margin call would take.', pills: ['/var SBIN', '/volatility SBIN', '/margincheck', '/foban'] },
};

function missingCard(q: Question): CardPayload {
  const { ctx } = q;
  const m = MISSING[q.id];
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS_NOTICES, true);
  const rows = measureRows(ctx, m.notices);
  const sym = ask.stocks[0];
  const u = sym ? quoteOf(sym, ctx) : null;
  return {
    ...notHeld({
      kicker: m.kicker,
      headline: m.headline,
      why: m.why,
      instead: [
        ...(rows.length ? [{ type: 'rows' as const, title: 'The notices that hold the lists', rows }] : []),
        ...(u ? [{ type: 'rows' as const, title: 'What is known here', rows: [{ title: stockName(sym, ctx), sub: `${ctx.feeds.foBan?.symbols.includes(sym) ? 'On' : 'Not on'} NSE's F&O ban list of ${banDay(ctx)} · closed on ${niceDate(u.date)}`, value: `₹${num(u.close)} (${pct(u.chg, 2)})`, action: `/quote ${sym}` }] }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, 'a company name'),
        { type: 'note', text: m.note },
      ],
      pills: sym ? m.pills.map((p) => p.replace('SBIN', sym)) : m.pills,
      sources: ['NSE and BSE notices'],
      date: feedDay(ctx),
    }),
    symbols: ask.stocks,
  };
}

const banDay = (ctx: RunContext) => niceDate(new Date(`${ctx.feeds.foBan?.date} UTC`).toISOString().slice(0, 10));

function riskFlagsCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, /flags?|ban|risks?/, true);
  const ban = ctx.feeds.foBan;
  const held = Boolean(ban?.date);
  const day = held ? banDay(ctx) : '';
  const banned = ban?.symbols || [];
  const inGroup = ask.members ? banned.filter((s) => ask.members!.has(s)) : banned;
  const names = (list: string[]) => listed(list.map((s) => stockName(s, ctx)), 5);
  const mine = ask.stocks.map((s) => ({ sym: s, on: banned.includes(s) }));
  const headline = !held
    ? 'The F&O ban list did not load, and the other flags are not in the website\'s data'
    : mine.length === 1
      ? `${stockName(mine[0].sym, ctx)} is ${mine[0].on ? 'on' : 'not on'} the F&O ban list for ${day}`
      : mine.length
        ? `${mine.filter((m) => m.on).length || 'None'} of ${mine.length} stocks ${mine.filter((m) => m.on).length === 1 ? 'is' : 'are'} on the F&O ban list for ${day}`
        : inGroup.length
          ? `${plural(inGroup.length, 'stock')}${whose(ask, ctx)} ${inGroup.length === 1 ? 'is' : 'are'} on the F&O ban list for ${day}: ${names(inGroup)}`
          : `No stock is on the F&O ban list for ${day}${whose(ask, ctx)}`;
  return {
    card: {
      kicker: 'Exchange flags',
      accent: (mine.length ? mine.some((m) => m.on) : inGroup.length) ? 'saffron' : 'blue',
      headline,
      sub: 'The ban is the one flag the website holds stock by stock. ASM, GSM, ESM, price bands and margins are not in its data',
      blocks: [
        ...(mine.length ? [{ type: 'rows' as const, title: `F&O ban, ${day}`, rows: mine.map((m) => ({ title: stockName(m.sym, ctx), sub: m.on ? 'No new futures or options positions may be opened, only closed' : 'Not banned. Only stocks that have futures and options can be', badge: m.on ? 'On the list' : 'Not on it', badgeTone: m.on ? 'down' : 'up', action: `/redflags ${m.sym}` })) }] : []),
        ...(!mine.length && inGroup.length ? [{ type: 'rows' as const, title: `On the ban list for ${day}`, rows: inGroup.map((s) => ({ title: stockName(s, ctx), sub: 'No new futures or options positions may be opened, only closed', badge: 'F&O ban', badgeTone: 'down', action: `/redflags ${s}` })) }] : []),
        ...(measureRows(ctx).length ? [{ type: 'rows' as const, title: 'The other flags: notices that hold the lists', rows: oneEach(ctx) }] : []),
        ...unknownNote(ask.unknown, q.id, ctx, 'stock names or an index, for example /riskflags SBIN ITC'),
        { type: 'note', text: 'A share goes on the ban list when open futures and options in it pass 95% of the limit NSE sets. It comes off when they fall below 80%.' },
      ],
    },
    summary: `${headline}. ASM, GSM, ESM, price bands and margins by stock are not in the website's data.`,
    sources: ['NSE F&O ban list', 'NSE and BSE notices'],
    pills: [mine[0] ? `/redflags ${mine[0].sym}` : '/redflags', '/foban', '/regmap', '/penalties'],
    symbols: ask.stocks,
    _dataDate: feedDay(ctx),
  };
}

function bandChangesCard(q: Question): CardPayload {
  const { ctx } = q;
  const ask = readAsk(q.arg, ctx, q.nowMs, KNOWS_NOTICES, true);
  const rows = measureRows(ctx, /price band/i);
  const on = onDays(ctx.feeds.filings.filter((f) => isNotice(f) && /price band/i.test(f.title)).map((f) => istDay(newsTimeMs(f.pubDate))), ctx);
  return notHeld({
    kicker: 'Price-band changes',
    headline: rows.length ? `${plural(rows.length, 'price-band notice')} ${on}; the stocks are listed inside ${rows.length === 1 ? 'it' : 'them'}` : `No price-band notice in the feed ${on.replace(/^on/, 'for')}`,
    why: 'The website holds the notices, not the stocks and their bands',
    instead: [
      ...(rows.length ? [{ type: 'rows' as const, title: 'Open the notice for the list', rows }] : []),
      ...unknownNote(ask.unknown, q.id, ctx, 'a company name'),
      ...notByIndex(ask),
      { type: 'note', text: 'A price band is how far a share may move in one day: 2%, 5%, 10% or 20% either way. Shares with futures and options have no fixed band. Exchanges narrow a band to slow a share down.' },
    ],
    pills: ['/regmap', '/circulars surveillance', '/movers', '/redflags'],
    sources: ['BSE notices', 'NSE circulars'],
    date: feedDay(ctx),
  });
}

export const FILING_CARDS: Cards = {
  orderwins: kindCard,
  mna: kindCard,
  fundraise: fundraiseCard,
  exits: exitsCard,
  ratingacts: ratingsCard,
  capitalacts: capitalActsCard,
  acts: actsCard,
  actsmix: actsMixCard,
  radar: radarCard,
  bse: bseCard,
  circulars: circularsCard,
  circmix: circularsCard,
  regmap: regMapCard,
  bandchanges: bandChangesCard,
  sebi: sebiCard,
  sebilanes: sebiLanesCard,
  penalties: penaltiesCard,
  annualreports: annualReportsCard,
  insidermap: insiderCard,
  insidernet: insiderCard,
  promoterbuys: insiderCard,
  pitmix: insiderCard,
  asmmap: missingCard,
  gsmlist: missingCard,
  survmix: missingCard,
  shorts: missingCard,
  varmargin: missingCard,
  riskflags: riskFlagsCard,
};
