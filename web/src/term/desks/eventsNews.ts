/**
 * The news feed: the newest 20 to 25 headlines of each of five outlets. What a headline says a company did, and whether it
 * speaks of a rise or a fall, comes from its words alone, and every card that counts them says so.
 */
import { formatNewsTime, toIstParts } from '../../core/marketRefresher';
import type { CardBlock, CardPayload, CardRow } from '../../types';
import { pct, r2, toneOf } from '../format';
import { crore, escaped, indexFor, niceDate, plural, seriesOf } from '../kit';
import type { RunContext } from '../terminalEngine';
import { weekday } from './askDesk';
import {
  companyFilings, dayRange, istDay, listed, marketEvents, meaning, onMarkets, readAsk, stockName, stories, unknownNote, within, withoutCopies, type Ask,
  type Cards, type NewsKind, type Question, type Story,
} from './eventsData';
import { eventRow, whose } from './eventsDates';

const KINDS: [NewsKind, string, string][] = [
  ['Orders won', 'green', 'orders?|contracts?'], ['Sales and output', 'blue', 'sales|production'], ['Results', 'violet', 'results?|profits?'], ['Deals and stakes', 'saffron', 'deals?|stakes?|mergers?|acquisitions?'],
  ['Raising money', 'pink', 'fund ?rais\\w*'], ['Dividends and splits', 'green', 'dividends?|splits?|buy ?backs?|bonus'], ['Regulator or court', 'red', 'regulators?|penalt(?:y|ies)|court'], ['Plants and business', 'blue', 'plants?|launch(?:es)?'],
];
const KNOWS = new RegExp(`${KINDS.map(([, , w]) => w).join('|')}|news|headlines?|stor(?:y|ies)`);
const kindsAsked = (ask: Ask) => KINDS.filter(([, , w]) => ask.words.some((x) => new RegExp(`^(?:${w})$`).test(x))).map(([k]) => k);

const timeOf = (ms: number) => formatNewsTime(new Date(ms).toISOString());
const spanOf = (list: Story[]) => dayRange(list.map((s) => istDay(s.at))).said;
const TONE_NOTE = 'A headline counts as rising when its first such word is one like "jumps", "wins" or "record", and as falling for words like "slips", "loss" or "penalty". The rest have neither. It is a count of words, not a view on the company.';
const TRIES = 'a company name, a sector such as pharma, a day, or a word such as orders, gold or IPO';
const toneWord = (s: Story) => (s.tone > 0 ? 'Rising' : s.tone < 0 ? 'Falling' : 'Neither');
const storyRow = (s: Story): CardRow => ({ title: s.title, sub: `${s.source} · ${timeOf(s.at)}`, badge: s.kind || undefined, badgeTone: s.kind === 'Regulator or court' ? 'down' : s.kind === 'Orders won' ? 'up' : 'blue', action: s.link });

/** Stories about something a company did. Two outlets telling the same news are two stories. */
const companyNews = (list: Story[]) => list.filter((s) => s.kind);
const sectorOf = (sym: string, ctx: RunContext) => ctx.universe?.bySymbol.get(sym)?.sector || '';
const moveOf = (sym: string, ctx: RunContext) => ctx.universe?.bySymbol.get(sym)?.chg ?? null;

interface Named {
  sym: string;
  list: Story[];
  /** Headlines with a rising word minus those with a falling one. */
  net: number;
}
const byCompany = (list: Story[]): Named[] =>
  [...new Set(list.flatMap((s) => s.syms))].map((sym) => ({ sym, list: list.filter((s) => s.syms.includes(sym)) })).map((x) => ({ ...x, net: x.list.reduce((a, s) => a + s.tone, 0) })).sort((a, b) => b.list.length - a.list.length || b.list[0].at - a.list[0].at);

/** A stock, sector or day narrows every news card. */
function readNews(q: Question): { list: Story[]; all: Story[]; ask: Ask; label: string; notes: CardBlock[] } {
  const ask = readAsk(q.arg, q.ctx, q.nowMs, KNOWS, true);
  const all = stories(q.ctx);
  const ofWhom = (s: Story) => (!ask.stocks.length && !ask.members) || s.syms.some((x) => ask.stocks.includes(x) || ask.members?.has(x));
  return { all, ask, list: all.filter((s) => ofWhom(s) && within(istDay(s.at), ask.span)), label: whose(ask, q.ctx), notes: unknownNote(ask.unknown, q.id, q.ctx, 'a company name, a sector such as pharma, or a day') };
}

/** The companies the stories name, or only those typed: a story about one often names others. */
const asked = (r: ReturnType<typeof readNews>) => byCompany(r.list).filter((n) => (!r.ask.stocks.length && !r.ask.members) || r.ask.stocks.includes(n.sym) || r.ask.members?.has(n.sym));

interface Body {
  kicker: string;
  headline: string;
  sub: string;
  blocks: CardBlock[];
  quiet?: boolean;
  pills: string[];
  symbols?: string[];
}
function newsCard(q: Question, r: ReturnType<typeof readNews>, b: Body): CardPayload {
  return {
    card: { kicker: b.kicker, accent: 'blue', headline: b.headline, sub: b.sub, blocks: [...b.blocks, ...r.notes] },
    summary: `${b.headline}. ${b.sub}`.replace(/\.\.$/, '.'),
    sources: [...new Set(r.list.map((s) => s.source))].slice(0, 5).concat(r.list.length ? [] : ['News feeds']),
    pills: b.pills,
    symbols: b.symbols,
    nothingToday: b.quiet || Boolean(q.arg.trim()) || undefined,
    _dataDate: dayRange(r.all.map((s) => istDay(s.at))).to || undefined,
  };
}

const nothing = (q: Question, r: ReturnType<typeof readNews>, kicker: string, what: string): CardPayload =>
  newsCard(q, r, {
    kicker,
    headline: r.all.length ? `No ${what}${r.label} in the latest ${plural(r.all.length, 'story', 'stories')}` : 'The news feed is empty in today\'s file',
    sub: r.all.length ? `The feed covers ${spanOf(r.all)}` : 'News returns with the next update',
    blocks: r.all.length ? [{ type: 'rows', title: 'Newest stories on any company', rows: companyNews(r.all).slice(0, 6).map(storyRow) }] : [],
    quiet: true,
    pills: ['/news', '/newsacts', '/bse', '/calendar'],
  });

/** Names that fit beside a chart at 390 px. */
const SHORT_SECTOR: Record<string, string> = { 'Financial Services': 'Financials', 'Consumer Services': 'Consumer svc', 'Capital Goods': 'Cap. goods', 'Consumer Durables': 'Durables', Telecommunications: 'Telecom', 'Construction Materials': 'Cement', 'Media Entertainment & Publication': 'Media' };
const ONE_WORD: Record<string, string> = { 'Sales and output': 'Sales', 'Orders won': 'Orders', 'Raising money': 'Money', 'Deals and stakes': 'Stakes', 'Dividends and splits': 'Payouts', 'Regulator or court': 'Legal', 'Plants and business': 'Business' };

// ─── /news ──────────────────────────────────────────────────────────────────

/** The newest stories with no outlet filling the list: one outlet's late burst would push out the other four. */
function mixed(list: Story[], rows: number): Story[] {
  const outlets = new Set(list.map((s) => s.source)).size;
  const each = Math.ceil(rows / Math.max(1, outlets));
  const taken = new Map<string, number>();
  const first = list.filter((s) => {
    const n = taken.get(s.source) || 0;
    taken.set(s.source, n + 1);
    return n < each;
  });
  return first.slice(0, rows);
}

/** Words the papers use for the same thing. */
const ALSO_SAID: [RegExp, string][] = [[/^f[ip]i$/i, 'fiis?|fpis?|foreign (?:portfolio |institutional )?investors?'], [/^dii$/i, 'diis?|domestic (?:institutional )?investors?'], [/^(?:crude|oil|crude oil)$/i, 'crude|brent|oil(?!\\s+india)']];
const wording = (w: string) => ALSO_SAID.find(([re]) => re.test(w))?.[1] || `${escaped(w)}s?`;

/** Goods that are also the code or the short name of a company. Typed in small letters, they mean the goods. */
const GOODS = /^(?:crude(?: oil)?|oil|gold|silver|copper|gas|coal|steel|sugar|power|cement)$/;

/** Whether a headline is about an index or a sector: by its full name, or by its own word. Never by a bare number, and "it" only as IT. */
function namesGroup(group: string): (title: string) => boolean {
  const short = group.replace(/^nifty /i, '');
  if (short === 'IT') return (title) => /\bIT\b/.test(title) && title !== title.toUpperCase();
  if (/^nifty 50$/i.test(group)) return (title) => /\bnifty\b(?!\s*(?:(?!50\b)\d|bank|it\b|auto|next|mid|small|micro|metal|pharma|fmcg|media|realty|energy|psu|private))/i.test(title);
  const words = [group, ...(/\d/.test(short) ? [] : [short])].map((w) => escaped(w).replace(/\s+/g, '\\s*')).join('|');
  const re = new RegExp(`\\b(?:${words})s?(?![a-z0-9])`, 'i');
  return (title) => re.test(title);
}

function newsFeedCard(q: Question): CardPayload {
  const { ctx, today } = q;
  const all = stories(ctx);
  const NEWS = /news|headlines?|stor(?:y|ies)/;
  const plain = readAsk(q.arg, ctx, q.nowMs, NEWS, true);
  // "gold" finds a gold fund and "it" an IT fund. News is about gold, and about the IT sector.
  const typed = q.arg.replace(new RegExp(`\\b(?:${NEWS.source})\\b`, 'gi'), '').trim();
  const hit = plain.stocks.length === 1 ? plain.stocks[0] : '';
  const goods = Boolean(hit) && GOODS.test(typed);
  const asFund = Boolean(hit) && Boolean(ctx.universe?.bySymbol.get(hit)?.fund);
  const asSector = asFund ? indexFor(`nifty ${typed}`, ctx) : null;
  const fund = goods || Boolean(asSector) || (asFund && hit !== typed.toUpperCase());
  const asked: Ask = fund ? { ...plain, stocks: [], group: asSector, members: asSector ? new Set(ctx.panel.sectorMembers?.[asSector] || []) : null, unknown: asSector ? '' : typed } : plain.stocks.length || plain.group || plain.span ? plain : readAsk(q.arg, ctx, q.nowMs, KNOWS, true);
  const kinds = kindsAsked(asked);
  const about = asked.stocks.length > 0 || Boolean(asked.group);
  const says = asked.unknown.length > 1 ? new RegExp(`(^|[^a-z0-9])(?:${wording(asked.unknown)})(?![a-z0-9])`, 'i') : null;
  const ofGroup = asked.group ? namesGroup(asked.group) : null;
  const ofWhom = (x: string) => asked.stocks.includes(x) || Boolean(asked.members?.has(x));
  const list = all.filter((s) => {
    if (!within(istDay(s.at), asked.span) || (kinds.length && !kinds.includes(s.kind!))) return false;
    // One member named inside a story does not make it a story about the index.
    if (about) return s.syms.some(ofWhom) || (!ofGroup && s.also.some(ofWhom)) || Boolean(ofGroup?.(s.title));
    return !says || says.test(s.title) || says.test(s.summary);
  });
  const name = asked.stocks.length ? listed(asked.stocks.map((s) => stockName(s, ctx))) : asked.group ? `${asked.group.startsWith('Nifty') ? 'the ' : ''}${asked.group}${asked.members ? ' and its companies' : ''}` : (kinds.length ? listed(kinds).toLowerCase() : asked.unknown ? `"${asked.unknown}"` : '');
  const when = asked.span ? ` from ${asked.span.said}` : '';
  const filings = about ? withoutCopies(companyFilings(ctx)).filter((f) => ofWhom(f.sym)) : [];
  const coming = about ? marketEvents(ctx).filter((e) => e.sym && ofWhom(e.sym) && e.date >= today) : [];
  const outlets = [...new Set(all.map((s) => s.source))];
  const perOutlet = outlets.map((o) => `${o} ${list.filter((s) => s.source === o).length}`);
  const narrowed = Boolean(name || when);
  const aboutIt = `${name ? ` about ${name}` : ''}${when}`;
  const headline = !all.length ? 'The news feed is empty in today\'s file' : list.length ? (narrowed ? `${plural(list.length, 'story', 'stories')}${aboutIt}` : `${all.length} stories from ${outlets.length} outlets, up to ${timeOf(all[0].at)}`) : `Nothing${aboutIt} in the latest ${all.length} stories`;
  const hours = (o: string) => {
    const by = new Map<string, Story[]>();
    for (const s of all.filter((x) => x.source === o)) {
      const hour = new Date(s.at + 19_800_000).toISOString().slice(0, 13);
      by.set(hour, [...(by.get(hour) || []), s]);
    }
    return [...by].map(([hour, l]) => ({ t: `${hour}:30`, lane: o, n: l.length, label: l.length > 1 ? plural(l.length, 'story', 'stories') : l[0].title, when: `${niceDate(hour.slice(0, 10))}, ${Number(hour.slice(11))}:00 to ${Number(hour.slice(11)) + 1}:00` }));
  };
  const shown = narrowed ? list.slice(0, 20) : mixed(list, 20);
  return {
    card: {
      kicker: 'News, newest first',
      accent: 'blue',
      headline,
      sub: !all.length ? 'News returns with the next update' : list.length ? (narrowed ? list.length === 1 ? `${list[0].source}, ${timeOf(list[0].at)}` : `The newest is from ${list[0].source}, ${timeOf(list[0].at)}` : listed(perOutlet, 6)) : `The feed covers ${spanOf(all)}${filings.length || coming.length ? '. What the company filed, or has coming up, is below' : ''}`,
      blocks: [
        ...(shown.length ? [{ type: 'rows' as const, title: narrowed ? (list.length > 20 ? `Newest 20 of ${list.length}` : 'Stories') : 'The newest from every outlet', rows: shown.map((s) => ({ ...storyRow(s), ...(narrowed && s.summary ? { sub: `${s.source} · ${timeOf(s.at)} · ${s.summary.slice(0, 180)}` } : {}) })) }] : []),
        ...(!narrowed && outlets.length > 1 ? [{ type: 'viz' as const, viz: 'flowriver', height: 70 + outlets.length * 30, data: { lanes: outlets, xLabel: 'Time (IST)', yLabel: 'Outlet', sizeLabel: 'Bigger = more stories', points: outlets.flatMap(hours) }, caption: 'Each mark is one hour of one outlet. The feed holds each outlet\'s newest 20 to 25 stories, so an outlet that writes more covers fewer hours.' }] : []),
        ...(filings.length ? [{ type: 'rows' as const, title: `Filed with NSE, ${niceDate(filings[0].date)}`, rows: filings.slice(0, 6).map((f) => ({ title: f.name, sub: [f.subject, meaning(f)].filter(Boolean).join(' · '), action: f.link })) }] : []),
        ...(coming.length ? [{ type: 'rows' as const, title: 'Coming up', rows: coming.slice(0, 4).map((e) => eventRow(e, today, ctx)) }] : []),
        ...(asked.unknown && !list.length ? unknownNote(asked.unknown, 'news', ctx, TRIES, `"${asked.unknown}" is in no story of the feed.`) : []),
        ...(!list.length && all.length ? [{ type: 'rows' as const, title: `Newest stories on the market${name ? `, not about ${name}` : ''}`, rows: mixed(all.filter((s) => onMarkets(s.title, s.link, ctx)), 5).slice(0, 5).map(storyRow) }] : []),
        ...(goods && ctx.universe?.bySymbol.has(hit) && !asFund ? [{ type: 'rows' as const, title: 'Looking for the company?', rows: [{ title: stockName(hit, ctx), sub: 'News and filings about it', action: `/news ${hit}` }] }] : []),
      ],
    },
    summary: list.length ? `${headline}. Newest: ${list[0].title} (${list[0].source}, ${timeOf(list[0].at)}).` : `${headline}.${filings.length ? ` It filed "${filings[0].subject}" with NSE on ${niceDate(filings[0].date)}.` : ''}`,
    sources: [...new Set((list.length ? list : all).map((s) => s.source)), ...(filings.length ? ['NSE filings'] : [])],
    pills: asked.stocks.length === 1 ? [`/why ${asked.stocks[0]}`, `/events ${asked.stocks[0]}`, `/bse ${asked.stocks[0]}`, `/quote ${asked.stocks[0]}`] : ['/newsacts', '/buzz', '/newsmap', '/bse'],
    symbols: asked.stocks.length ? asked.stocks : undefined,
    nothingToday: narrowed || outlets.length < 2 || undefined,
    _dataDate: all.length ? istDay(all[0].at) : undefined,
  };
}

// ─── What companies did: /newsacts, /newsmap, /buzz ─────────────────────────

const toneCount = (list: Story[]) => ({ up: list.filter((s) => s.tone > 0).length, down: list.filter((s) => s.tone < 0).length });

function newsActsCard(q: Question): CardPayload {
  const r = readNews(q);
  const wanted = kindsAsked(r.ask);
  const acts = companyNews(r.list).filter((s) => !wanted.length || wanted.includes(s.kind!));
  if (!acts.length) return nothing(q, r, 'What companies did, in the news', `story about what a company did${wanted.length ? ` under ${listed(wanted).toLowerCase()}` : ''}`);
  const kinds = KINDS.map(([kind, color]) => ({ kind, color, list: acts.filter((s) => s.kind === kind) })).filter((k) => k.list.length).sort((a, b) => b.list.length - a.list.length);
  const label = (s: Story) => s.syms[0] || s.title.split(/\s+/).slice(0, 2).join(' ');
  return newsCard(q, r, {
    kicker: 'What companies did, in the news',
    headline: wanted.length ? `${plural(acts.length, 'story', 'stories')} about ${listed(wanted).toLowerCase()}${r.label}` : `${acts.length} of ${r.list.length} stories${r.label} say what a company did`,
    sub: wanted.length ? `The newest is from ${acts[0].source}, ${timeOf(acts[0].at)}` : `Most are about ${kinds[0].kind.toLowerCase()}, ${kinds[0].list.length}. ${spanOf(r.list)}`,
    blocks: [
      { type: 'viz', viz: 'bubbles', height: 300, data: { unit: 'stories', colorBy: 'group', groups: kinds.map((k) => ({ name: k.kind, color: k.color, items: [...new Set(k.list.map(label))].map((l) => ({ label: l, value: k.list.filter((s) => label(s) === l).length, note: k.list.find((s) => label(s) === l)!.title })) })) }, caption: 'One ring for each kind of act, one bubble for each company, sized by the number of headlines. Tap a bubble for a headline.' },
      { type: 'table', title: 'By kind', headers: ['Kind', 'Stories', 'Rising', 'Falling'], rows: kinds.map((k) => ({ cells: [k.kind, String(k.list.length), String(toneCount(k.list).up), String(toneCount(k.list).down)], tones: ['', '', 'up', 'down'], action: `/newsacts ${k.kind.split(' ')[0].toLowerCase()}` })) },
      ...(kinds.length > 2 ? [{ type: 'viz' as const, viz: 'divbars', height: 64 + kinds.length * 26, data: { unit: '', digits: 0, xLabel: 'Rising headlines minus falling ones', yLabel: 'Kind', items: kinds.map((k) => ({ label: k.kind, value: toneCount(k.list).up - toneCount(k.list).down, tone: toneCount(k.list).up >= toneCount(k.list).down ? 'up' : 'down', note: `${toneCount(k.list).up} rising, ${toneCount(k.list).down} falling, ${k.list.length} in all` })) }, caption: 'Which kinds of news speak of rises more often than falls.' }] : []),
      ...kinds.map((k) => ({ type: 'rows' as const, title: `${k.kind} · ${k.list.length}`, rows: k.list.slice(0, wanted.length ? 15 : 3).map((s) => ({ ...storyRow(s), badge: undefined, value: s.crore ? crore(s.crore) : undefined })) })),
      { type: 'note', text: TONE_NOTE },
    ],
    quiet: kinds.length < 3,
    pills: ['/newsmap', '/orderwins', '/mna', '/news'],
    symbols: acts.flatMap((s) => s.syms).slice(0, 8),
  });
}

function newsMapCard(q: Question): CardPayload {
  const { ctx } = q;
  const r = readNews(q);
  const named = asked(r);
  if (!named.length) return nothing(q, r, 'Companies in the news', 'company');
  const sectors = [...new Set(named.map((n) => sectorOf(n.sym, ctx)))].map((s) => ({ name: s || 'Sector not held', list: named.filter((n) => sectorOf(n.sym, ctx) === s) })).sort((a, b) => Number(a.name === 'Sector not held') - Number(b.name === 'Sector not held') || b.list.length - a.list.length);
  const top = sectors[0];
  const moved = named.filter((n) => moveOf(n.sym, ctx) !== null);
  return newsCard(q, r, {
    kicker: 'Companies in the news, by sector',
    headline: r.ask.stocks.length && named.length === 1 ? `${stockName(named[0].sym, ctx)} is named in ${named[0].list.length} of the latest ${r.all.length} headlines` : `${plural(named.length, 'company', 'companies')}${r.label} ${named.length === 1 ? 'is' : 'are'} named in the headlines`,
    sub: `${top.name === 'Sector not held' ? '' : `${top.name} has the most, ${top.list.length}. `}${spanOf(r.list)}`,
    blocks: [
      { type: 'viz', viz: 'bubbles', height: 320, data: { unit: 'headlines', colorBy: 'tone', groups: sectors.slice(0, 9).map((s) => ({ name: s.name, items: s.list.map((n) => ({ label: n.sym, value: n.list.length, tone: Math.sign(n.net), note: n.list[0].title })) })) }, caption: 'One ring for each sector, one bubble for each company, sized by headlines. Green headlines speak of a rise, red of a fall, grey of neither.' },
      ...(moved.length > 1 ? [{ type: 'viz' as const, viz: 'treemap', height: 220, data: { items: moved.slice(0, 18).map((n) => ({ label: n.sym, value: n.list.length, change: moveOf(n.sym, ctx)! })) }, caption: `The same companies. Tile size is the number of headlines, colour is how the share moved on ${niceDate(ctx.universe!.asOf)}.` }] : []),
      { type: 'table', title: `By company${named.length > 20 ? ` · 20 of ${named.length}` : ''}`, headers: ['Company', 'Headlines', 'Day'], rows: named.slice(0, 20).map((n) => ({ cells: [n.sym, `${n.list.length} · ${n.net > 0 ? 'rising' : n.net < 0 ? 'falling' : 'neither'}`, moveOf(n.sym, ctx) === null ? 'not held' : pct(moveOf(n.sym, ctx)!, 2)], tones: ['', n.net > 0 ? 'up' : n.net < 0 ? 'down' : '', toneOf(moveOf(n.sym, ctx) || 0)], action: `/news ${n.sym}` })) },
      { type: 'note', text: `${TONE_NOTE} Sectors are held for about 500 large stocks.` },
    ],
    quiet: moved.length < 2,
    pills: ['/tonemap', '/buzz', '/newsacts', '/news'],
    symbols: named.slice(0, 8).map((n) => n.sym),
  });
}

function buzzCard(q: Question): CardPayload {
  const { ctx } = q;
  const r = readNews(q);
  const named = asked(r);
  if (!named.length) return nothing(q, r, 'Most named in the news', 'company');
  const top = named.slice(0, 12);
  const most = named.filter((n) => n.list.length === named[0].list.length);
  const priced = top.flatMap((n) => {
    const s = seriesOf(ctx.panel, n.sym);
    return s && s.close.length > 22 ? [{ sym: n.sym, t: s.dates.slice(-22), v: s.close.slice(-22) }] : [];
  });
  return newsCard(q, r, {
    kicker: 'Most named in the news',
    headline: r.ask.stocks.length && named.length === 1 ? `${stockName(named[0].sym, ctx)} is named in ${named[0].list.length} of the latest ${r.all.length} headlines` : most.length > 3 ? `${most.length} companies are named in ${plural(most[0].list.length, 'headline')} each` : `${listed(most.map((n) => stockName(n.sym, ctx)))} ${most.length > 1 ? 'are' : 'is'} named most${r.label}: ${plural(most[0].list.length, 'headline')}${most.length > 1 ? ' each' : ''}`,
    sub: `${plural(named.length, 'company', 'companies')} in ${plural(r.list.length, 'story', 'stories')}, ${spanOf(r.list)}`,
    blocks: [
      ...(top.length > 1 ? [{ type: 'viz' as const, viz: 'lollipop', height: 50 + top.length * 24, data: { unit: 'headlines', xLabel: 'Headlines', legend: [['mostly rising words', 'green'], ['mostly falling words', 'red'], ['neither', 'blue']], items: top.map((n) => ({ label: n.sym, value: n.list.length, color: n.net > 0 ? 'green' : n.net < 0 ? 'red' : 'blue', note: n.list[0].title })) }, caption: 'Headlines that name each company. Tap a dot for the newest one.' }] : []),
      ...(priced.length > 1 ? [{ type: 'viz' as const, viz: 'sparkgrid', height: 60 + Math.ceil(priced.length / 2) * 74, data: { cols: 2, items: priced.slice(0, 8).map((p) => ({ label: p.sym, t: p.t, v: p.v, digits: 1, prefix: '₹', change: r2((p.v[p.v.length - 1] / p.v[0] - 1) * 100) })) }, caption: `Closing prices over the last month, to ${niceDate(ctx.panel.asOf)}. The percentage is the move over that month.` }] : []),
      { type: 'table', title: 'Most named', headers: ['Company', 'Headlines', 'Day'], rows: top.map((n) => ({ cells: [n.sym, `${n.list.length} · ${n.net > 0 ? 'rising' : n.net < 0 ? 'falling' : 'neither'}`, moveOf(n.sym, ctx) === null ? 'not held' : pct(moveOf(n.sym, ctx)!, 2)], tones: ['', n.net > 0 ? 'up' : n.net < 0 ? 'down' : '', toneOf(moveOf(n.sym, ctx) || 0)], action: `/news ${n.sym}` })) },
      { type: 'rows', title: 'Their newest headlines', rows: [...new Set(top.slice(0, 8).map((n) => n.list[0]))].map((n) => storyRow(n)) },
      { type: 'note', text: TONE_NOTE },
    ],
    quiet: top.length < 2 || priced.length < 2,
    pills: ['/newsmap', '/newsacts', `/news ${top[0].sym}`, `/why ${top[0].sym}`],
    symbols: top.slice(0, 8).map((n) => n.sym),
  });
}

// ─── /tonemap ───────────────────────────────────────────────────────────────

/** NSE's own index for each of its sectors. Textiles, diversified and services have none of their own. */
const SECTOR_INDEX: Record<string, string> = {
  'Financial Services': 'Nifty Financial Services', 'Capital Goods': 'Nifty Capital Goods', Healthcare: 'Nifty Healthcare Index', 'Automobile and Auto Components': 'Nifty Auto', 'Fast Moving Consumer Goods': 'Nifty FMCG', Chemicals: 'Nifty Chemicals',
  'Information Technology': 'Nifty IT', 'Consumer Services': 'Nifty Consumer Services', 'Metals & Mining': 'Nifty Metal', 'Oil Gas & Consumable Fuels': 'Nifty Oil & Gas', Power: 'Nifty Power', 'Consumer Durables': 'Nifty Consumer Durables',
  Construction: 'Nifty Construction', Telecommunication: 'Nifty Telecommunications', 'Construction Materials': 'Nifty Cement', Realty: 'Nifty Realty', 'Media Entertainment & Publication': 'Nifty Media',
};

function toneMapCard(q: Question): CardPayload {
  const { ctx } = q;
  const r = readNews(q);
  const sectors = [...new Set(r.list.flatMap((s) => s.syms.map((x) => sectorOf(x, ctx))))].filter(Boolean).map((name) => {
    const list = r.list.filter((s) => s.syms.some((x) => sectorOf(x, ctx) === name));
    return { name, short: (SECTOR_INDEX[name] || name).replace(/^Nifty /, '').replace(/ Index$/, ''), list, ...toneCount(list), index: ctx.panel.indices[SECTOR_INDEX[name]] };
  }).map((s) => ({ ...s, net: s.up - s.down })).sort((a, b) => b.net - a.net || b.list.length - a.list.length);
  if (!sectors.length) return nothing(q, r, 'Headline tone by sector', 'headline with a company whose sector is held');
  const [best, worst] = [sectors[0], sectors[sectors.length - 1]];
  const points = sectors.filter((s) => s.index).map((s) => ({ label: SHORT_SECTOR[s.short] || s.short, x: s.net, y: s.index.chg, size: s.list.length, color: s.net > 0 ? 'green' : s.net < 0 ? 'red' : 'blue', note: `${s.up} rising, ${s.down} falling of ${s.list.length}` }));
  const agree = points.filter((p) => p.x && Math.sign(p.x) === Math.sign(p.y)).length;
  const toned = points.filter((p) => p.x).length;
  const day = points.length ? niceDate(sectors.find((s) => s.index)!.index.date) : '';
  return newsCard(q, r, {
    kicker: 'Headline tone by sector',
    headline: best.net > 0 ? `${best.short} has the most rising headlines: ${best.up} against ${best.down} falling` : `No sector has more rising headlines than falling ones${r.label}`,
    sub: `${worst.net < 0 ? `${worst.short} has the most falling ones, ${worst.down} against ${worst.up} rising. ` : ''}${toned ? `In ${agree} of ${toned} sectors the index moved the same way on ${day}` : spanOf(r.list)}`,
    blocks: [
      ...(sectors.length > 1 ? [{ type: 'viz' as const, viz: 'divbars', height: 64 + sectors.length * 25, data: { unit: '', digits: 0, xLabel: 'Rising headlines minus falling ones', yLabel: 'Sector', items: sectors.map((s) => ({ label: SHORT_SECTOR[s.short] || s.short, value: s.net, tone: s.net > 0 ? 'up' : s.net < 0 ? 'down' : 'blue', note: `${s.up} rising, ${s.down} falling of ${s.list.length}` })) }, caption: 'Headlines naming a company of each sector.' }] : []),
      ...(points.length > 2 ? [{ type: 'viz' as const, viz: 'quadrant', height: 260, data: { xLabel: 'Rising headlines minus falling ones', yLabel: `Sector index on ${day} (%)`, xUnit: '', yUnit: '%', xMid: 0, yMid: 0, quads: ['Falling news, up', 'Rising news, up', 'Falling news, down', 'Rising news, down'], points }, caption: 'Each dot is a sector: right means more rising headlines, up means its index rose. Dot size is the number of headlines.' }] : []),
      { type: 'table', title: 'Rising and falling headlines, and the sector index that day', headers: ['Sector', 'Rising', 'Falling', 'Index'], rows: sectors.map((s) => ({ cells: [SHORT_SECTOR[s.short] || s.short, `${s.up} of ${s.list.length}`, String(s.down), s.index ? pct(s.index.chg, 2) : 'none'], tones: ['', 'up', 'down', toneOf(s.index?.chg || 0)], action: s.index ? `/sector ${s.short}` : undefined })) },
      { type: 'note', text: `${TONE_NOTE} Only companies whose sector is held are counted, about 500 large stocks.` },
    ],
    quiet: sectors.length < 2 || points.length < 3,
    pills: ['/newsmap', '/sectorboard', '/buzz', '/news'],
  });
}

// ─── Who carries what, and when: /newsriver, /newswho, /newspulse ───────────

type Part = 'Before the open' | 'Market hours' | 'After the close' | 'On a day off';
const PARTS: [Part, string][] = [['Before the open', 'saffron'], ['Market hours', 'blue'], ['After the close', 'violet'], ['On a day off', 'muted']];

function partOf(ms: number, holidays: Set<string>): Part {
  const p = toIstParts(ms);
  const at = p.hour * 60 + p.minute;
  const day = istDay(ms);
  if (weekday(day) % 6 === 0 || holidays.has(day)) return 'On a day off';
  return at < 9 * 60 + 15 ? 'Before the open' : at < 15 * 60 + 30 ? 'Market hours' : 'After the close';
}
const FEED_NOTE = 'The feed holds each outlet\'s newest 20 to 25 stories. An outlet that writes a lot fills that in a few hours, so its earlier stories are missing here.';
const outletsOf = (list: Story[]) => [...new Set(list.map((s) => s.source))].map((name) => ({ name, list: list.filter((s) => s.source === name) })).sort((a, b) => companyNews(b.list).length - companyNews(a.list).length);

function newsPulseCard(q: Question): CardPayload {
  const r = readNews(q);
  const acts = companyNews(r.list);
  if (!acts.length) return nothing(q, r, 'When company news lands', 'company news');
  const off = new Set((q.ctx.feeds.holidays || []).map((h) => h.date));
  const parts = PARTS.map(([name, color]) => ({ name, color, list: acts.filter((s) => partOf(s.at, off) === name) })).filter((p) => p.list.length);
  const most = [...parts].sort((a, b) => b.list.length - a.list.length)[0];
  const outlets = outletsOf(r.list);
  const clock = (ms: number) => timeOf(ms).replace(/^.*?,\s*/, '').replace(/ IST$/, '');
  return newsCard(q, r, {
    kicker: 'When company news lands',
    headline: `${most.list.length} of ${acts.length} company stories came ${most.name === 'Market hours' ? 'in market hours' : most.name.toLowerCase()}`,
    sub: `${listed(parts.filter((p) => p !== most).map((p) => `${p.list.length} ${p.name === 'Market hours' ? 'in market hours' : p.name.toLowerCase()}`)) || 'None at another time'}. ${spanOf(r.list)}`,
    blocks: [
      ...(parts.length > 1 ? [{ type: 'viz' as const, viz: 'donut', height: 190, data: { centre: String(acts.length), centreLabel: 'stories', nameLabel: 'When', valueLabel: 'Stories', items: parts.map((p) => ({ label: p.name, value: p.list.length, color: p.color === 'muted' ? 'green' : p.color })) }, caption: 'Market hours are 9:15 am to 3:30 pm on trading days.' }] : []),
      ...(outlets.length > 1 ? [{ type: 'viz' as const, viz: 'lollipop', height: 56 + outlets.length * 26, data: { unit: 'stories', xLabel: 'Stories about what a company did', items: outlets.map((o) => ({ label: o.name, value: companyNews(o.list).length, color: 'blue', sub: `of ${o.list.length}`, note: `${companyNews(o.list).length} of its ${o.list.length} stories` })) }, caption: 'Company stories from each outlet, out of all its stories in the feed.' }] : []),
      { type: 'table', title: 'The hours each outlet covers here', headers: ['Outlet', 'Stories', 'First', 'Last'], rows: outlets.map((o) => ({ cells: [o.name, String(o.list.length), clock(o.list[o.list.length - 1].at), clock(o.list[0].at)] })) },
      ...parts.filter((p) => p !== most).slice(0, 2).map((p) => ({ type: 'rows' as const, title: p.name, rows: p.list.slice(0, 4).map(storyRow) })),
      { type: 'note', text: FEED_NOTE },
    ],
    quiet: parts.length < 2 || outlets.length < 2,
    pills: ['/newswho', '/newsriver', '/newsacts', '/filingrush'],
  });
}

function newsWhoCard(q: Question): CardPayload {
  const r = readNews(q);
  const acts = companyNews(r.list);
  if (!acts.length) return nothing(q, r, 'Which outlet carries what', 'company news');
  const outlets = outletsOf(r.list);
  const share = (o: (typeof outlets)[number]) => Math.round((100 * companyNews(o.list).length) / o.list.length);
  const ranked = [...outlets].sort((a, b) => share(b) - share(a));
  const kinds = KINDS.map(([k]) => k).filter((k) => acts.some((s) => s.kind === k));
  const count = (o: (typeof outlets)[number], k: NewsKind) => o.list.filter((s) => s.kind === k).length;
  const own = outlets.map((o) => ({ o, top: [...kinds].sort((a, b) => count(o, b) - count(o, a))[0] })).filter((x) => count(x.o, x.top) > 0);
  return newsCard(q, r, {
    kicker: 'Which outlet carries what',
    headline: `${ranked[0].name} has the largest part of company news${r.label}: ${companyNews(ranked[0].list).length} of its ${ranked[0].list.length} stories`,
    sub: `All outlets together: ${acts.length} of ${r.list.length}${ranked.length > 1 ? `. ${ranked[ranked.length - 1].name} has the smallest part, ${share(ranked[ranked.length - 1])}%` : ''}`,
    blocks: [
      ...(outlets.length > 1 ? [{ type: 'viz' as const, viz: 'percentbars', height: 50 + outlets.length * 30, data: { label: 'Company news as part of all its stories (%)', signed: false, digits: 0, items: ranked.map((o) => ({ label: o.name, value: share(o) })) }, caption: 'The rest is about markets, the economy, funds and tips.' }] : []),
      ...(outlets.length > 1 && kinds.length > 1 ? [{ type: 'viz' as const, viz: 'heatgrid', height: 110 + kinds.length * 30, data: { cols: outlets.map((o) => o.name.replace('Economic Times', 'ET').replace('BusinessLine', 'B.Line').replace('CNBC-TV18', 'CNBC').replace('NDTV Profit', 'NDTV')), rows: kinds.map((k) => ONE_WORD[k] || k), cells: kinds.map((k) => outlets.map((o) => count(o, k))), min: 0, digits: 0, unit: 'stories', xLabel: 'Outlet', yLabel: 'Kind' }, caption: 'How many stories of each kind each outlet carries.' }] : []),
      { type: 'table', title: 'What each outlet carries most', headers: ['Outlet', 'Mostly', 'Stories'], rows: own.map(({ o, top }) => ({ cells: [o.name, top, `${count(o, top)} of ${companyNews(o.list).length}`] })) },
      { type: 'note', text: FEED_NOTE },
    ],
    quiet: outlets.length < 2 || kinds.length < 2,
    pills: ['/newspulse', '/newsriver', '/newsacts', '/news'],
  });
}

function newsRiverCard(q: Question): CardPayload {
  const r = readNews(q);
  const acts = companyNews(r.list);
  if (!acts.length) return nothing(q, r, 'Outlet, kind and tone', 'company news');
  const outlets = outletsOf(acts);
  const kinds = KINDS.map(([kind, color]) => ({ kind, color, list: acts.filter((s) => s.kind === kind) })).filter((k) => k.list.length).sort((a, b) => b.list.length - a.list.length);
  const tones = ['Rising', 'Falling', 'Neither'].filter((t) => acts.some((s) => toneWord(s) === t));
  const t = toneCount(acts);
  const off = new Set((q.ctx.feeds.holidays || []).map((h) => h.date));
  const parts = PARTS.map(([name]) => name).filter((p) => acts.some((s) => partOf(s.at, off) === p));
  return newsCard(q, r, {
    kicker: 'Outlet, kind and tone',
    headline: `${plural(acts.length, 'company story', 'company stories')}${r.label}: ${t.up} ${t.up === 1 ? 'speaks' : 'speak'} of a rise, ${t.down} of a fall`,
    sub: `The widest stream is ${kinds[0].kind.toLowerCase()}, ${kinds[0].list.length}. ${spanOf(r.list)}`,
    blocks: [
      { type: 'viz', viz: 'sankey', height: Math.max(300, 60 + Math.max(kinds.length, outlets.length) * 34), data: { unit: 'stories', nodes: [...outlets.map((o) => ({ id: `o:${o.name}`, label: o.name, col: 0, color: 'blue' })), ...kinds.map((k) => ({ id: k.kind, label: k.kind.replace(' and ', ', '), col: 1, color: k.color })), ...tones.map((x) => ({ id: `t:${x}`, label: x, col: 2, color: x === 'Rising' ? 'green' : x === 'Falling' ? 'red' : 'blue' }))], links: [...outlets.flatMap((o) => kinds.map((k) => ({ from: `o:${o.name}`, to: k.kind, value: o.list.filter((s) => s.kind === k.kind).length }))), ...kinds.flatMap((k) => tones.map((x) => ({ from: k.kind, to: `t:${x}`, value: k.list.filter((s) => toneWord(s) === x).length })))].filter((l) => l.value > 0) }, caption: 'From outlet, to what the company did, to whether the headline speaks of a rise or a fall. Wider means more stories.' },
      { type: 'table', title: 'Each kind by time of day', headers: ['Kind', ...parts.map((p) => p.replace('Before the open', 'Before 9:15').replace('Market hours', 'In hours').replace('After the close', 'After 3:30').replace('On a day off', 'Day off'))], rows: kinds.map((k) => ({ cells: [k.kind, ...parts.map((p) => String(k.list.filter((s) => partOf(s.at, off) === p).length))], action: `/newsacts ${k.kind.split(' ')[0].toLowerCase()}` })) },
      { type: 'note', text: `${TONE_NOTE} ${FEED_NOTE}` },
    ],
    pills: ['/newsacts', '/newswho', '/newspulse', '/news'],
  });
}

// ─── /dealflow ──────────────────────────────────────────────────────────────

/** Who did what to whom, when a headline names both sides: "X buys 10% stake in Y", "X offloads Y shares". */
const BOTH_SIDES: [RegExp, string][] = [
  [/^(.+?)\s+(?:to\s+)?(?:offloads?|sells?|exits?|dumps?)\s+(?:(?:its\s+|entire\s+|[\d.]+%\s+)*(?:stake|shares?)\s+in\s+)?(.+?)(?:\s+(?:shares?|stake)\b|\s+(?:worth|for|in|via|through)\b|[;,:]|$)/i, 'sold shares of'],
  [/^(.+?)\s+(?:to\s+)?(?:acquires?|buys?|picks? up|takes?|purchases?)\s+(?:(?:an?\s+|its\s+|entire\s+|majority\s+|controlling\s+|[\d.]+%\s+)*(?:stake|shares?)\s+in\s+)(.+?)(?:\s+(?:worth|for|from|via|through|at)\b|[;,:]|$)/i, 'bought into'],
  [/^(.+?)\s+(?:to\s+)?(?:acquires?|merges? with)\s+(.+?)(?:\s+(?:worth|for|from|via|in|at)\b|[;,:]|$)/i, 'takes over'],
  [/^(.+?)\s+(?:partners?|ties? up|tied up|joins hands|(?:signs?|inks?)\s+(?:an?\s+)?(?:pact|MoU|deal|agreement))\s+with\s+(.+?)(?:\s+(?:for|to|in|on)\b|[;,:]|$)/i, 'works with'],
  [/^(.+?)\s+to seek .*\bfor\s+(.+?)\s+(?:board control|stake|investment)\b/i, 'asks shareholders about'],
];

function dealFlowCard(q: Question): CardPayload {
  const r = readNews(q);
  const deals = r.list.filter((s) => s.kind === 'Deals and stakes');
  if (!deals.length) return nothing(q, r, 'Deals in the news', 'story about a stake, merger or pact');
  const pairs = deals.flatMap((s) => {
    const hit = BOTH_SIDES.map(([re, verb]) => ({ m: re.exec(s.title), verb })).find((x) => x.m);
    return hit ? [{ s, a: hit.m![1].trim().slice(0, 40), b: hit.m![2].trim().slice(0, 40), verb: hit.verb }] : [];
  }).filter((p) => p.a.split(' ').length <= 5 && p.b.split(' ').length <= 5);
  const rest = deals.filter((s) => !pairs.some((p) => p.s === s));
  const ends = [...new Set(pairs.flatMap((p) => [p.a, p.b]))];
  return newsCard(q, r, {
    kicker: 'Deals in the news',
    headline: `${plural(deals.length, 'story', 'stories')} about stakes, mergers and pacts${r.label}, ${pairs.length || 'none'} naming both sides`,
    sub: `${pairs[0] ? `${pairs[0].a} ${pairs[0].verb} ${pairs[0].b}${pairs[0].s.crore ? `, ${crore(pairs[0].s.crore)}` : ''}. ` : ''}${spanOf(r.list)}`,
    blocks: [
      ...(pairs.length > 1 ? [{ type: 'viz' as const, viz: 'arcs', height: 90 + ends.length * 30, data: { unit: '₹ Cr', nodes: ends.map((e) => ({ id: e, label: e.slice(0, 22) })), links: pairs.map((p) => ({ from: p.a, to: p.b, label: p.verb, color: 'violet', ...(p.s.crore ? { value: r2(p.s.crore) } : {}), note: p.s.title })) }, caption: 'Each arc joins the two sides a headline names. Tap one for the headline.' }] : []),
      ...(pairs.length ? [{ type: 'table' as const, title: 'Who with whom', headers: ['Who', 'What', 'Whom'], rows: pairs.map((p) => ({ cells: [p.a, p.s.crore ? `${p.verb} (${crore(p.s.crore).replace('.00 ', ' ')})` : p.verb, p.b], action: p.s.link })) }] : []),
      { type: 'rows', title: 'The stories', rows: deals.slice(0, 12).map((s) => ({ ...storyRow(s), badge: undefined, value: s.crore ? crore(s.crore) : undefined })) },
      ...(rest.length && pairs.length ? [{ type: 'note' as const, text: `${plural(rest.length, 'story names', 'stories name')} one side only, so ${rest.length === 1 ? 'it is' : 'they are'} in the list and not in the table.` }] : []),
      { type: 'note', text: 'These are deals between companies as reported in headlines. Large trades on the exchange are in /deals, and what companies filed is in /mna.' },
    ],
    quiet: pairs.length < 2,
    pills: ['/mna', '/deals', '/fundraise', '/newsacts'],
    symbols: deals.flatMap((s) => s.syms).slice(0, 8),
  });
}

export const NEWS_CARDS: Cards = {
  news: newsFeedCard,
  newsacts: newsActsCard,
  newsmap: newsMapCard,
  buzz: buzzCard,
  tonemap: toneMapCard,
  newsriver: newsRiverCard,
  newswho: newsWhoCard,
  newspulse: newsPulseCard,
  dealflow: dealFlowCard,
};
