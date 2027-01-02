/** What one company filed and what is written about it, from the latest feeds, and plain words for the accounts the website does not have. */
import { formatNewsTime } from '../../core/marketRefresher';
import type { CardBlock, CardPayload, CardRow } from '../../types';
import { inr } from '../format';
import { listed, niceDate, note, plural, quoteOf, sectorOf, sentence, shareChangesOf } from '../kit';
import { missingBlock, missingDataFor } from '../notOnWeb';
import { recordedCard, recordedCharts, recordedFile } from '../recorded';
import type { RunContext } from '../terminalEngine';
import { dealRow, dealsOf, nameOf } from './askDesk';
import { worksFor, type Asked } from './companyBase';
import { filingWords, lastDay, NO_SUBJECT, spanOf, wireAbout, type Filing, type Story } from './companyWire';
import { termsOf } from './eventsData';

const filingRow = (f: Filing, sym: string, ctx: RunContext): CardRow => {
  const { subject, gist } = filingWords(f, sym, ctx);
  return { title: subject, sub: [gist, `${f.source}, ${formatNewsTime(f.pubDate)}`].filter(Boolean).join(' · '), badge: f.kind === 'NSE Filing' || f.kind === f.source ? 'Filing' : f.kind, badgeTone: 'blue', action: f.link };
};
const storyRow = (n: Story): CardRow => ({ title: n.title, sub: `${n.source} · ${formatNewsTime(n.pubDate)}`, badge: 'News', badgeTone: 'violet', action: n.link });
/** NSE's own page for a stock, where every filing and result is. */
const exchangeRow = (sym: string, ctx: RunContext): CardRow[] =>
  quoteOf(sym, ctx)?.exchange === 'NSE' ? [{ title: `${sym} on the NSE website`, sub: 'All its filings, results, dividends and shareholding, from the source', badge: 'NSE', badgeTone: 'blue', action: `https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(sym)}` }] : [];
const priced = (sym: string, ctx: RunContext) => { const q = quoteOf(sym, ctx); return q ? `${inr(q.close)} on ${niceDate(q.date)}` : ''; };

// ─── Filings and headlines ──────────────────────────────────────────────────

const ACTS: [string, RegExp][] = [
  ['Results and board meetings', /\bresults?\b|board meeting|earnings|\bq[1-4]\b|profit/i],
  ['Payouts and capital', /dividend|buy ?back|split|sub-division|bonus|rights issue|allotment|fund ?rais|preferential|debenture|\bncds?\b|\bqip\b|esop/i],
  ['Deals, orders and projects', /acqui|order|contract|joint venture|agreement|merger|amalgam|stake|partner|\bmou\b|plant|capacity|expansion|launch/i],
  ['People', /appoint|resign|retire|management|director|auditor|\bceo\b|\bmd\b/i],
  ['Ratings, law and tax', /rating|penalt|\btax\b|\bgst\b|litigation|court|tribunal|\bsebi\b|fine\b/i],
];
const actOf = (text: string) => ACTS.find(([, re]) => re.test(text))?.[0] ?? 'Everything else';
const byAct = (rows: { act: string; row: CardRow }[]): CardBlock[] =>
  [...ACTS.map(([name]) => name), 'Everything else'].flatMap((name) => { const own = rows.filter((r) => r.act === name).map((r) => r.row); return own.length ? [{ type: 'rows' as const, title: name, rows: own }] : []; });

/** What each command promises beyond the latest feed, which the website does not hold. */
const YEAR_OF_FILINGS: Record<string, string> = {
  companyacts: 'A full year of its filings is not on the website, only the latest feed',
  actlanes: 'A timeline needs a year of its filings, and only the latest feed is on the website',
  actcal: 'A calendar needs a year of its filings, and only the latest feed is on the website',
};
/** NSE's insider disclosures come in the same feed but are months older, so they have a command of their own. */
const recent = (f: Filing) => f.kind !== 'Insider Trade';

export async function filingsCard({ id, sym, ctx }: Asked): Promise<CardPayload> {
  const wire = wireAbout(sym, ctx);
  const filings = wire.filings.filter(recent);
  const pool = ctx.feeds.filings.filter(recent);
  const onlyNews = id === 'whatdoes';
  const withNews = id !== 'announcements';
  const news = withNews ? wire.news : [];
  const deals = id === 'announcements' ? [] : dealsOf(sym, ctx);
  const changes = id === 'filings' || id === 'companyacts' ? (await shareChangesOf(sym, ctx)) || [] : [];
  const recorded = (await recordedCharts(id, sym, ctx)).length > 0;
  const name = nameOf(sym, ctx);
  const sector = sectorOf(sym, ctx);
  const checked = `the latest ${plural(pool.length, 'filing and notice', 'filings and notices')}${withNews ? ` and ${plural(ctx.feeds.news.length, 'headline')}` : ''}, up to ${lastDay([...pool, ...(withNews ? ctx.feeds.news : [])])}`;
  const found = [filings.length && plural(filings.length, 'filing'), news.length && plural(news.length, 'headline')].filter((x): x is string => Boolean(x));
  const said = onlyNews ? undefined : filings.map((f) => filingWords(f, sym, ctx).subject).find((s) => s !== NO_SUBJECT);
  const lead = said ?? news[0]?.title ?? (filings.length && !onlyNews ? 'NSE\'s feed gives no subject, so open a filing to read it' : undefined);
  const headline = found.length
    ? `${listed(found)} name${filings.length + news.length === 1 ? 's' : ''} ${name} in the latest feeds`
    : withNews ? `No filing or story naming ${name} is in the latest feeds` : `No filing naming ${name} is in the latest feed`;
  const gap = YEAR_OF_FILINGS[id];
  const sub = gap ? `${gap}${recorded ? '. The chart below is an older recording' : ''}` : lead ? (lead.startsWith('NSE\'s feed') ? lead : `Latest: ${lead}`) : `Checked: ${checked}`;
  const sorted = [
    ...filings.map((f) => ({ act: f.kind === 'Board Meeting' || f.kind === 'NSE Results' ? ACTS[0][0] : f.kind === 'Corporate Action' ? ACTS[1][0] : actOf(filingWords(f, sym, ctx).subject), row: filingRow(f, sym, ctx) })),
    ...news.map((n) => ({ act: actOf(n.title), row: storyRow(n) })),
  ];
  const blocks: CardBlock[] = id === 'companyacts' || onlyNews
    ? byAct(onlyNews ? [...sorted.filter((x) => x.row.badge === 'News'), ...sorted.filter((x) => x.row.badge !== 'News')] : sorted)
    : [
        ...(filings.length ? [{ type: 'rows' as const, title: 'Filings', rows: filings.map((f) => filingRow(f, sym, ctx)) }] : []),
        ...(news.length ? [{ type: 'rows' as const, title: 'Headlines', rows: news.slice(0, 8).map(storyRow) }] : []),
      ];
  return {
    card: {
      kicker: `${onlyNews ? 'What it has been doing' : 'Filings'} · ${sym}`,
      accent: 'blue',
      headline,
      sub,
      tone: 'blue',
      blocks: [
        ...blocks,
        ...(deals.length ? [{ type: 'rows' as const, title: 'Large deals in its shares', rows: deals.slice(0, 6).map(dealRow) }] : []),
        ...(changes.length ? [{ type: 'table' as const, title: `Splits, bonuses and demergers since ${niceDate(ctx.panel.dates[0])}`, headers: ['Ex-date', 'What'], rows: changes.map((c) => ({ cells: [niceDate(c.exDate), sentence(termsOf(c.text).what)] })) }] : []),
        ...(onlyNews && sector ? [{ type: 'rows' as const, title: 'Its line of business', rows: [{ title: ctx.universe?.bySymbol.get(sym)?.sector || sector.list, sub: `One of ${sector.members.length} stocks in the ${sector.list} list here`, badge: 'Peers', badgeTone: 'blue', action: `/peers ${sym}` }] }] : []),
        { type: 'rows', title: 'Look further', rows: [...exchangeRow(sym, ctx), { title: `Search the web for news on ${name}`, sub: 'The card lists every search made and the words sent', badge: 'Web', badgeTone: 'violet', action: `/web ${name} latest news` }] },
        note(`${sub.startsWith('Checked') ? '' : `Checked: ${checked}. `}Only items that name ${name} are listed.`),
      ],
    },
    summary: `${headline}.${lead ? ` ${lead.startsWith('NSE\'s feed') ? '' : 'Latest: '}${lead.replace(/\.$/, '')}.` : ''}${gap ? ` ${gap}.` : ''}`,
    _dataDate: ctx.panel.asOf,
    sources: ['NSE and BSE filings', ...(withNews ? ['News headlines'] : []), ...(deals.length ? ['NSE bulk and block deals'] : [])],
    symbols: [sym],
    pills: [`/news ${sym}`, `/why ${sym}`, `/storyline ${sym}`, `/quote ${sym}`],
    ...(found.length || deals.length || changes.length ? {} : { nothingToday: true }),
  };
}

// ─── Accounts, owners, dividends, calls and insiders ────────────────────────

/** What each command shows when the figures exist, and which filings in the feed come closest. */
const ACCOUNTS: Record<string, string> = {
  flow: 'its income, costs and profit by quarter', qoq: 'each quarter against the one before', yoy: 'each quarter against the same one a year earlier', salesgrowth: 'how fast its sales grow',
  margintrend: 'its profit margins by quarter', epstrend: 'its earnings per share by quarter', profitbridge: 'the steps from sales to profit', costmix: 'where each ₹100 of sales goes', earnvs: 'their results side by side',
  shareholding: 'who owns it', holdtrend: 'who owned it quarter by quarter', holdmix: 'its owners by kind', fiishift: 'how foreign and Indian funds moved', promotershift: 'how the founders’ stake changed',
  publicfloat: 'how many shares the public holds', holdvs: 'who owns each of them',
  divhistory: 'the dividends it paid', divgrowth: 'how its dividend grew',
  concall: 'its earnings calls', insider: 'what its insiders bought and sold', insiderlanes: 'what its insiders bought and sold',
};
const GROUPS: { ids: RegExp; missing: string; near: (f: Filing) => boolean }[] = [
  { ids: /^(divhistory|divgrowth)$/, missing: 'Dividend records', near: (f) => /dividend/i.test(f.title + f.summary) },
  { ids: /^(shareholding|holdtrend|holdmix|fiishift|promotershift|publicfloat|holdvs)$/, missing: 'Shareholding figures', near: (f) => /shareholding|pledge|takeover|\bSAST\b/i.test(f.title + f.summary) },
  { ids: /^concall$/, missing: 'Earnings-call transcripts', near: (f) => /earnings call|con(?:ference)?\.? ?call|transcript|analysts?\b|investors? meet/i.test(f.title + f.summary) },
  { ids: /^insider/, missing: 'Insider-trade figures', near: (f) => f.kind === 'Insider Trade' },
  { ids: /./, missing: 'Quarterly results', near: (f) => /\bresults?\b/i.test(f.title + f.summary) },
];

/** What the recording of a command holds, when there is one for exactly this company, under its own date. */
function recordingCard(who: string, arg: string, { pack, upTo }: { pack: CardPayload; upTo: string }, near: CardRow[], group: string, rows: CardRow[]): CardPayload {
  const { headline = '', sub = '', blocks } = pack.card!;
  const day = niceDate(upTo);
  const basis = /\b(standalone|consolidated)\b/i.exec(`${pack.summary} ${JSON.stringify(blocks)}`)?.[1].toLowerCase();
  return {
    card: {
      kicker: `${group} · ${who} · to ${day}`,
      accent: 'saffron',
      headline: `${who}: ${headline}`,
      sub: sub.replace(/^./, (c) => c.toUpperCase()),
      tone: 'blue',
      blocks: [
        { type: 'verdict', title: 'A recording, not a live figure', badge: `To ${day}`, tone: 'warn', summary: `These figures come from its filings up to ${day}. Anything filed since is not on the website.${basis ? ` They are its ${basis} figures: ${basis === 'consolidated' ? 'with' : 'without'} the companies it owns.` : ''}` },
        ...(near.length ? [{ type: 'rows' as const, title: 'Newer, in the latest exchange feed', rows: near }] : []),
        ...blocks,
        { type: 'rows', title: 'Newer figures, and the last close', rows },
      ],
    },
    summary: `${pack.summary || `${who}: ${headline}`} Figures up to ${day}; nothing newer is on the website.`,
    sources: ['Company filings, archived'],
    _dataDate: upTo,
    symbols: who.split(' and '),
    pills: [...(who.includes(' and ') ? [`/deepcompare ${arg}`] : []), ...rows.filter((r) => r.action!.startsWith('/')).slice(0, 4).map((r) => r.action!)],
  };
}

export async function accountsCard({ id, sym, ctx }: Asked, both = [sym]): Promise<CardPayload> {
  const groupOf = (of: string) => GROUPS.find((g) => g.ids.test(of))!;
  const group = groupOf(id);
  const near = both.flatMap((code) => wireAbout(code, ctx).filings.filter(group.near).map((f) => filingRow(f, code, ctx)));
  const who = listed(both);
  const insider = id.startsWith('insider');
  const works = [
    ...exchangeRow(sym, ctx),
    ...(both.length > 1 ? [{ title: `${both[0]} against ${both[1]}`, sub: 'Returns, risk and delivery side by side', badge: 'Compare', badgeTone: 'blue', action: `/deepcompare ${both[0]} ${both[1]}` }] : []),
    ...(insider ? [{ title: `Large deals in ${sym}`, sub: 'Who bought or sold a big block, with price and value', badge: 'Deals', badgeTone: 'blue', action: `/deals ${sym}` }] : []),
    ...worksFor(sym, ctx),
  ];
  // A recording of "INFY TCS" answers "TCS INFY" too.
  const pair = [both, [...both].reverse()].map((codes) => codes.join(' ')).find((codes) => recordedFile(id, codes, ctx)) || both.join(' ');
  const recorded = await recordedCard(id, pair, ctx);
  if (recorded) return recordingCard(who, pair, recorded, near, group.missing, works);

  // Another command of the same kind may hold a recording for this company.
  const older = both.flatMap((code) => Object.keys(ACCOUNTS).filter((other) => groupOf(other) === group && recordedFile(other, code, ctx)).map((other) => ({ id: other, code })));
  const held = [...new Set(older.map((o) => o.code))];
  const without = both.filter((code) => !held.includes(code));
  const pool = ctx.feeds.filings.filter((f) => f.kind === 'Insider Trade');
  const headline = !older.length ? `${group.missing} of ${who} are not on the website` : without.length ? `${group.missing} of ${listed(without)} are not on the website, and those of ${listed(held)} only as an older recording` : `${group.missing} of ${who} are here only as an older recording`;
  const price = priced(sym, ctx);
  const sub = near.length
    ? `Latest on this in the exchange feed: ${near[0].title}`
    : older.length
      ? `See ${listed(older.map((o) => `/${o.id} ${o.code}`))}. Newer ones are on the NSE website`
      : insider
        ? `The feed has ${plural(pool.length, 'disclosure')}, filed ${spanOf(pool)}, and none is about it`
        : `The NSE website has them.${price && both.length === 1 ? ` Here: ${sym} closed at ${price}` : ' Here there are prices, not accounts'}`;
  return {
    card: {
      kicker: `${group.missing} · ${who}`,
      accent: 'saffron',
      headline,
      sub,
      tone: 'warn',
      blocks: [
        missingBlock('What is missing', `/${id} shows ${ACCOUNTS[id]}. ${older.length ? `The website does not have that view for ${who}, only the recording below.` : `That needs ${missingDataFor(id)}, which the website does not have for ${who}.`} ${insider && near.length ? 'The feed says only that a disclosure was filed: open the document for who traded and how much.' : 'Nothing is estimated in their place.'}`),
        ...(near.length ? [{ type: 'rows' as const, title: 'In the latest exchange feed', rows: near }] : []),
        { type: 'rows', title: 'What does work', rows: [...older.map((o) => ({ title: `Recorded: ${ACCOUNTS[o.id]}`, sub: `/${o.id} ${o.code}, with the date its figures go up to`, badge: 'Recording', badgeTone: 'warn', action: `/${o.id} ${o.code}` })), ...works] },
      ],
    },
    summary: `${headline}. ${sub}.`,
    _dataDate: ctx.panel.asOf,
    sources: ['NSE and BSE filings'],
    symbols: both,
    pills: [...older.slice(0, 2).map((o) => `/${o.id} ${o.code}`), ...(both.length > 1 ? [`/deepcompare ${both.join(' ')}`] : []), ...worksFor(sym, ctx).slice(0, 4).map((r) => r.action!)],
  };
}
