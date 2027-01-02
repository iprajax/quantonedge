import type { CardBlock, CardPayload, IpoBook, IpoListing } from '../types';
import { ipoPipeline } from '../core/ipoBooks';
import { formatNewsTime } from '../core/marketRefresher';
import type { RunContext } from './terminalEngine';

export const IPO_COMMANDS = new Set(['ipo', 'gmp', 'ipopipe', 'ipodemand', 'iposize', 'ipocal', 'listings', 'ipogains', 'ipoyear', 'ipovintage', 'smeipo']);

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
const day = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
};
const times = (n: number | undefined) => (n == null ? '—' : `${n.toFixed(2)}×`);
const band = (b: IpoBook) => (b.low && b.high ? `₹${b.low}–₹${b.high}` : 'Band not out');
const lotCost = (b: IpoBook) => (b.lot && b.high ? b.lot * b.high : null);
/** Rough chance of one lot when retail is oversubscribed and every applicant asks for one. */
const odds = (b: IpoBook) => (b.demand?.retail ? Math.min(100, Math.round(100 / Math.max(1, b.demand.retail))) : null);

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The IPO named in free text or after the command, among the books in play and the last 180 days of listings. */
function findIpo(text: string, ctx: Pick<RunContext, 'feeds'>): { book?: IpoBook; listing?: IpoListing } {
  const skip = new Set(['the', 'ipo', 'ipos', 'limited', 'india', 'indian', 'for', 'and', 'should', 'how', 'judge', 'odds']);
  const words = text.toLowerCase().split(/[^a-z0-9&]+/).filter((w) => w.length >= 3 && !skip.has(w));
  const hit = (x: { symbol: string; name: string }) =>
    words.some((w) => x.symbol.toLowerCase() === w || x.symbol.toLowerCase().includes(w) || x.name.toLowerCase().split(/\s+/)[0] === w);
  const listing = ctx.feeds.ipo?.listed.find(hit);
  return listing ? { listing } : { book: ctx.feeds.ipo?.books.find(hit) };
}

function demandChart(books: IpoBook[], asOf: string): CardBlock | null {
  const one = books.length === 1 ? books[0] : null;
  const items = one
    ? [
        { label: 'Institutions (QIB)', times: one.demand?.qib },
        { label: 'Non-institutional', times: one.demand?.nii },
        { label: 'Retail', times: one.demand?.retail },
        { label: 'Whole issue', times: one.demand?.total, bold: true },
      ]
    : books.map((b) => ({ label: b.name.replace(/ Limited$/i, ''), times: b.demand?.total, sub: `QIB ${times(b.demand?.qib)} · Retail ${times(b.demand?.retail)}` }));
  const known = items.filter((i) => i.times != null);
  if (!known.length) return null;
  return {
    type: 'viz',
    viz: 'subscribe',
    height: Math.min(320, 90 + known.length * 34),
    data: { xLabel: 'Times subscribed (×)', items: known },
    caption: `Bids against shares on offer, NSE and BSE together (NSE, ${asOf}).`,
  };
}

function gainsByMonth(listed: IpoListing[], pricesAsOf: string): CardBlock {
  const by = new Map<string, IpoListing[]>();
  for (const x of listed) by.set(x.listed.slice(0, 7), [...(by.get(x.listed.slice(0, 7)) || []), x]);
  return {
    type: 'viz',
    viz: 'divbars',
    height: 228,
    data: {
      unit: '%',
      digits: 1,
      xLabel: 'Median change from issue price',
      yLabel: 'Listed in',
      legend: ['Above issue', 'Below issue'],
      items: [...by.entries()].sort().map(([m, xs]) => ({
        label: day(`${m}-01`).slice(2),
        value: Math.round(median(xs.map((x) => x.gain)) * 10) / 10,
        note: `${xs.length} listings, ${xs.filter((x) => x.gain > 0).length} above issue`,
      })),
    },
    caption: `The middle IPO of each month's listings, from issue price to the close on ${pricesAsOf}.`,
  };
}

/** One dot per listing, main board and SME apart. */
function gainsDots(listed: IpoListing[], pricesAsOf: string): CardBlock {
  const rows = (['Mainboard', 'SME'] as const).flatMap((board) => {
    const xs = listed.filter((x) => x.board === board);
    if (!xs.length) return [];
    const mid = median(xs.map((x) => x.gain));
    return [
      {
        label: board,
        value: pct(mid),
        tone: mid >= 0 ? 'up' : 'down',
        mark: mid,
        note: `${xs.length} listings`,
        dots: xs.map((x) => ({ v: x.gain, tone: x.gain >= 0 ? 'up' : 'down', label: x.symbol, note: `${inr(x.issue)} → ${inr(x.last)} · listed ${day(x.listed)}` })),
      },
    ];
  });
  return {
    type: 'viz',
    viz: 'dotplot',
    height: 90 + rows.length * 65,
    data: {
      scale: 'linear',
      unit: '%',
      digits: 1,
      zero: 0,
      zeroLabel: 'Issue price',
      clamp: [-100, 200],
      markLabel: 'median',
      valueLabel: 'Median',
      xLabel: 'Change from issue price',
      yLabel: 'Board',
      legend: [['At or above issue', 'up'], ['Below issue', 'down']],
      rows,
    },
    caption: `One dot per IPO of the last 180 days: its close on ${pricesAsOf} against issue price. The tick is the median.`,
  };
}

function listingsTable(title: string, rows: IpoListing[]): CardBlock {
  return {
    type: 'table',
    title,
    headers: ['IPO', 'Listed', 'Issue', 'First close', 'Now'],
    rows: rows.map((x) => ({
      cells: [`${x.name.replace(/ Limited$/i, '')} (${x.symbol})`, day(x.listed), inr(x.issue), `${inr(x.firstClose)} (${pct(x.firstGain)})`, `${inr(x.last)} (${pct(x.gain)})`],
      tones: ['blue', '', '', x.firstGain >= 0 ? 'up' : 'down', x.gain >= 0 ? 'up' : 'down'],
      action: `/quote ${x.symbol}`,
    })),
  };
}

function baseRates(ctx: RunContext): string {
  const s = ctx.feeds.ipo?.stats || {};
  return (['Mainboard', 'SME'] as const)
    .flatMap((b) => (s[b] ? [`${b}: ${s[b].aboveIssue} of ${s[b].count} are above issue price, median ${pct(s[b].medianNow)} (first day ${pct(s[b].medianFirstDay)})`] : []))
    .join('. ');
}

export function buildIpoCard(id: string, arg: string, ctx: RunContext, nowMs: number = Date.now()): CardPayload {
  const ipo = ctx.feeds.ipo;
  if (!ipo?.asOf) {
    return {
      card: {
        kicker: 'NSE IPO Desk',
        accent: 'blue',
        headline: 'IPO data has not loaded',
        sub: 'The NSE IPO list is missing from this data build. Run /sync to try again.',
        blocks: [],
      },
      summary: 'The NSE IPO list is not available right now.',
      sources: ['NSE IPO lists'],
      pills: ['/sync', '/news ipo'],
    };
  }
  const sources = [`NSE IPO lists (${ipo.asOf})`, `NSE closes (${ipo.pricesAsOf})`];
  const { open, upcoming, awaiting } = ipoPipeline(ctx.feeds, nowMs);
  const note: CardBlock = {
    type: 'note',
    text: `IPO dates, bands and demand are from NSE, read on ${ipo.asOf}. Retail odds are a rough 1 ÷ retail demand. Educational only, not advice to apply or avoid.`,
  };

  const found = arg.trim() ? findIpo(arg, ctx) : {};
  if (found.listing) {
    const x = found.listing;
    return {
      card: {
        kicker: `${x.symbol} · Listed IPO · ${ipo.pricesAsOf}`,
        accent: x.gain >= 0 ? 'green' : 'red',
        headline: `${x.name} · ${pct(x.gain)} from issue price`,
        sub: `${x.board} · listed on ${day(x.listed)}. Bidding is over; it now trades like any other stock.`,
        tone: x.gain >= 0 ? 'up' : 'down',
        blocks: [
          {
            type: 'kpis',
            items: [
              { label: 'Issue price', value: inr(x.issue), sub: x.board },
              { label: 'First close', value: inr(x.firstClose), change: x.firstGain, sub: day(x.listed) },
              { label: `Close (${ipo.pricesAsOf})`, value: inr(x.last), change: x.gain, sub: 'From issue price' },
            ],
          },
          listingsTable('Other recent listings', ipo.listed.filter((o) => o.board === x.board && o.symbol !== x.symbol).slice(0, 8)),
          note,
        ],
      },
      symbols: [x.symbol],
      summary: `${x.name} listed on ${day(x.listed)} at an issue price of ${inr(x.issue)}. It closed at ${inr(x.last)} on ${ipo.pricesAsOf}, ${pct(x.gain)} from issue.`,
      sources,
      pills: [`/quote ${x.symbol}`, '/ipo', '/ipogains', '/listings'],
    };
  }

  if (found.book) {
    const b = found.book;
    const phase = open.includes(b) ? `Open until ${day(b.end)}` : upcoming.includes(b) ? `Opens ${day(b.start)}` : `Closed ${day(b.end)}, waiting to list`;
    const cost = lotCost(b);
    const first = ipo.stats[b.board]?.medianFirstDay;
    const chart = demandChart([b], ipo.asOf);
    const cases: [string, number][] = [
      ['Lists 15% below', -15],
      ['Lists at the upper price', 0],
      ...(first != null ? ([[`${b.board} median first day (180 days)`, first]] as [string, number][]) : []),
      ['Lists 35% above', 35],
    ];
    return {
      card: {
        kicker: `${b.symbol} · ${b.board} IPO · NSE ${ipo.asOf}`,
        accent: 'blue',
        headline: `${b.name} · ${band(b)}`,
        sub: `${phase}${cost ? ` · 1 lot = ${b.lot} shares (${inr(cost)})` : ''}`,
        tone: 'blue',
        blocks: [
          {
            type: 'kpis',
            items: [
              { label: '1-lot cost', value: cost ? inr(cost) : '—', sub: b.lot ? `${b.lot} shares at ₹${b.high}` : 'Lot not out' },
              { label: 'Total demand', value: times(b.demand?.total), sub: b.demand?.total != null ? `QIB ${times(b.demand.qib)} · NII ${times(b.demand.nii)}` : 'Not published' },
              { label: 'Retail demand', value: times(b.demand?.retail), sub: odds(b) != null ? `Rough odds of a lot: ${odds(b)}%` : 'Not published' },
              { label: 'Bidding', value: day(b.end), sub: phase },
            ],
          },
          ...(chart ? [chart] : []),
          ...(cost
            ? [
                {
                  type: 'table' as const,
                  title: `What 1 lot (${inr(cost)}) would be worth on listing`,
                  headers: ['If it', 'Price', 'Lot value', 'Gain or loss'],
                  rows: cases.map(([label, g]) => ({
                    cells: [label, inr((b.high || 0) * (1 + g / 100)), inr(Math.round(cost * (1 + g / 100))), `${g >= 0 ? '+' : '−'}${inr(Math.abs(Math.round((cost * g) / 100)))}`],
                    tones: ['', '', '', g > 0 ? 'up' : g < 0 ? 'down' : ''],
                    highlight: label.includes('median'),
                  })),
                },
              ]
            : []),
          note,
        ],
      },
      summary: `${b.name} IPO (${band(b)}): ${phase}. ${b.demand?.total != null ? `Demand ${times(b.demand.total)} overall, QIB ${times(b.demand.qib)}, retail ${times(b.demand.retail)}.` : 'No demand figures published.'}${cost ? ` 1-lot cost ${inr(cost)}.` : ''}`,
      sources,
      pills: ['/ipo', '/ipogains', '/listings', '/smeipo'],
    };
  }

  const sme = id === 'smeipo';
  const keep = (b: { board: string }) => !sme || b.board === 'SME';
  const books = [...open.map((b) => ({ b, s: 'Open' })), ...upcoming.map((b) => ({ b, s: 'Upcoming' })), ...awaiting.map((b) => ({ b, s: 'Waiting to list' }))].filter((x) => keep(x.b));
  const listed = ipo.listed.filter(keep);
  const count = (xs: IpoBook[]) => xs.filter(keep).length;
  const headline = `${count(open) || 'No'} IPO${count(open) === 1 ? '' : 's'} open${sme ? ' (SME)' : ''} · ${count(upcoming)} upcoming · ${count(awaiting)} waiting to list`;
  const booksTable: CardBlock[] = books.length
    ? [
        {
          type: 'table',
          title: 'IPOs in play (tap a row for lot cost and demand)',
          headers: ['Issue', 'Status', 'Bidding', '1-lot cost', 'Demand'],
          rows: books.map(({ b, s }) => ({
            cells: [`${b.name.replace(/ Limited$/i, '')} (${band(b)})`, s, `${day(b.start).replace(/ \d{4}$/, '')} – ${day(b.end)}`, lotCost(b) ? inr(lotCost(b)!) : '—', times(b.demand?.total)],
            tones: ['blue', s === 'Open' ? 'up' : '', '', '', (b.demand?.total || 0) >= 1 ? 'up' : ''],
            action: `/ipo ${b.symbol}`,
            highlight: s === 'Open',
          })),
        },
      ]
    : [];
  const chart = demandChart(books.map((x) => x.b), ipo.asOf);
  const rates = baseRates(ctx);
  const results: CardBlock[] = listed.length ? [gainsDots(listed, ipo.pricesAsOf), gainsByMonth(listed, ipo.pricesAsOf), listingsTable(`Latest listings (closes of ${ipo.pricesAsOf})`, listed.slice(0, 12))] : [];
  const wantsGains = /^(listings|ipogains|ipoyear|ipovintage)$/.test(id);
  const lead: CardBlock =
    id === 'gmp'
      ? {
          type: 'verdict',
          title: 'Grey-market premium is not shown',
          badge: 'No official source',
          tone: 'warn',
          summary: `Grey-market quotes are unofficial and nobody publishes a checkable record of them, so this desk does not show any. What NSE data does show for the last 180 days: ${rates || 'no listings yet'}.`,
        }
      : id === 'iposize'
        ? {
            type: 'verdict',
            title: 'Issue sizes are not available here',
            badge: 'Not in NSE list',
            tone: 'warn',
            summary: "NSE's IPO lists do not carry issue size in rupees, so this card shows price band, lot cost and demand instead.",
          }
        : {
            type: 'verdict',
            title: 'How the last 180 days of IPOs have done',
            badge: `NSE ${ipo.pricesAsOf}`,
            tone: 'blue',
            summary: `${rates || 'No listings in the last 180 days'}.`,
          };
  const stories = ctx.feeds.news.filter((n) => /\bipo\b|drhp|allotment/i.test(`${n.title} ${n.summary}`)).slice(0, 5);
  return {
    card: {
      kicker: `NSE IPO Desk · ${ipo.asOf}`,
      accent: 'blue',
      headline,
      sub: `Read from NSE on ${ipo.asOf}; each issue's status is worked out for today`,
      tone: 'blue',
      blocks: [
        lead,
        ...(wantsGains ? [...results, ...booksTable] : [...booksTable, ...(chart ? [chart] : []), ...results]),
        ...(stories.length
          ? [{ type: 'rows' as const, title: 'IPO headlines', rows: stories.map((n) => ({ title: n.title, sub: `${n.source} · ${formatNewsTime(n.pubDate)}`, badge: 'News', badgeTone: 'blue', action: n.link || '/news ipo' })) }]
          : []),
        note,
      ],
    },
    summary: `${headline} (NSE, ${ipo.asOf}). ${rates}.`,
    sources,
    pills: [...books.slice(0, 2).map((x) => `/ipo ${x.b.symbol}`), '/ipogains', '/smeipo', '/news ipo'],
    nothingToday: !chart,
  };
}

/** Facts for the on-device model when the question is about IPOs. */
export function ipoFacts(query: string, ctx: Pick<RunContext, 'feeds'>, nowMs: number = Date.now()): string {
  const ipo = ctx.feeds.ipo;
  if (!ipo?.asOf) return 'NSE IPO list: not available right now.';
  const { open, upcoming, awaiting } = ipoPipeline(ctx.feeds, nowMs);
  const line = (b: IpoBook, s: string) =>
    `${b.name} (${b.symbol}, ${b.board}, ${s}, bidding ${b.start} to ${b.end}): price band ${band(b)}, lot ${b.lot ?? 'not published'}${lotCost(b) ? `, 1-lot cost ${inr(lotCost(b)!)}` : ''}, demand total ${times(b.demand?.total)}, QIB ${times(b.demand?.qib)}, retail ${times(b.demand?.retail)}.`;
  const { listing } = findIpo(query, ctx);
  return [
    `NSE IPO list read on ${ipo.asOf}: ${open.length} open, ${upcoming.length} upcoming, ${awaiting.length} waiting to list.`,
    `Last 180 days: ${baseRates(ctx as RunContext) || 'no listings'}.`,
    ...(listing
      ? [`${listing.name} (${listing.symbol}) is already listed (${listing.listed}): issue price ${inr(listing.issue)}, close ${inr(listing.last)} on ${ipo.pricesAsOf} (${pct(listing.gain)}). Applications are closed.`]
      : []),
    ...open.slice(0, 4).map((b) => line(b, 'open')),
    ...upcoming.slice(0, 2).map((b) => line(b, 'upcoming')),
    ...awaiting.slice(0, 2).map((b) => line(b, 'waiting to list')),
  ].join('\n');
}
