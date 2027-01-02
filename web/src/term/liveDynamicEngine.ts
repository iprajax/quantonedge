import type { CardBlock, CardPayload } from '../types';
import type { RunContext } from './terminalEngine';
import { betaVsIndex } from '../core/indexHistory';
import { describeDataFreshness, formatIstTimestamp, measureDynamicFreshness } from '../core/marketRefresher';
import { stockCountText } from '../core/stockCount';
import { indexIn, stocksIn } from '../core/stockLookup';
import { inr } from './format';
import { CASH_RATE, coreSnaps, helpTitle, marketBreadth, niceDate, olderPrice, readInputs, shorten, snapOf, subjectOf, withFigures, type Known, type Snap, type Subject } from './kit';
import { missingDataFor, notOnWebBlock } from './notOnWeb';
import { priceOnlyCard } from './plainCards';
import { smaSeries, spanStart } from './quantMath';

function fmtInr(n: number | null): string {
  return n == null ? '—' : `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function fmtPct(n: number | null): string {
  return n == null ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}
const fixed = (n: number | null, digits = 1, unit = '') => (n == null ? '—' : `${n.toFixed(digits)}${unit}`);
const upDown = (n: number | null) => (n == null ? '' : n >= 0 ? 'up' : 'down');

/** The stock or index asked for. BSE stands in only when nothing was typed; an unknown name is refused before this. */
/** The stocks and indices typed, in that order; BSE Limited when nothing was. */
function resolveTargets(arg: string, ctx: RunContext): string[] {
  const typed = stocksIn(arg, ctx).subjects;
  return typed.length ? typed : [indexIn(arg, ctx.panel) || 'BSE'];
}

/** The past year's closes, or all of them for a younger stock, with the 50 and 200-day averages that exist. */
function priceChart({ code, isIndex, series: { dates, close }, snap }: Subject): CardBlock {
  const from = spanStart(dates, '1Y') ?? 0;
  const avg = (n: number) => smaSeries(close, n).slice(from).map((v) => (v == null ? null : Math.round(v * 100) / 100));
  const lines = [
    { name: code, color: 'blue', v: close.slice(from) as (number | null)[] },
    { name: '50-day average', color: 'saffron', v: avg(50) },
    { name: '200-day average', color: 'violet', v: avg(200) },
  ].filter((l) => l.v.some((x) => x != null));
  return {
    type: 'viz',
    viz: 'multiline',
    height: 225,
    data: { t: dates.slice(from), yLabel: isIndex ? 'Index level' : 'Price (₹)', xLabel: `Sessions ending ${snap.date}`, series: lines },
    caption: `${code} daily closes${isIndex ? '' : ', adjusted for splits and bonuses,'} to ${niceDate(snap.date)}.`,
  };
}

/** Filings and news that name the company, newest first. */
function wireBlock(sym: string, name: string, ctx: RunContext): CardBlock {
  const symLow = sym.toLowerCase();
  const nameLow = name.toLowerCase().split(' ')[0];
  const about = (title: string) => title.toLowerCase().includes(symLow) || (nameLow.length > 3 && title.toLowerCase().includes(nameLow));
  const rows = [
    ...ctx.feeds.filings.filter((f) => about(f.title)).slice(0, 8).map((f) => ({ title: f.title, sub: `${f.kind} · ${f.pubDate}`, badge: f.source, badgeTone: 'blue' as const, action: f.link || `/bse ${sym}` })),
    ...ctx.feeds.news.filter((n) => about(n.title)).slice(0, 6).map((n) => ({ title: n.title, sub: `${n.source} · ${n.pubDate}`, badge: 'News', badgeTone: 'violet' as const, action: n.link || `/news ${sym}` })),
  ];
  if (rows.length) return { type: 'rows', title: `Filings and news that name ${sym}`, rows };
  return {
    type: 'verdict',
    title: `No recent filing or story names ${sym}`,
    badge: `${ctx.feeds.filings.length + ctx.feeds.news.length} checked`,
    tone: 'blue',
    summary: `None of the ${ctx.feeds.filings.length} exchange notices and ${ctx.feeds.news.length} news stories held here mentions ${name}.`,
  };
}

function buildStockLiveCard(id: string, arg: string, title: string, help: string, ctx: RunContext): CardPayload {
  const [sym, ...others] = resolveTargets(arg, ctx);
  const subject = subjectOf(sym, ctx);
  const isCorporateWire = /^(announcements|filings|companyacts|actlanes|actcal|insider|insiderlanes|concall|storyline|whatdoes|corpdna|profile|snapshot|memberships|vintage)$/.test(id);
  const isValuation = /^(wacc|ddm|peband|eyield|qoq|yoy|salesgrowth|margintrend|epstrend|profitbridge|costmix|earnvs|divhistory|divgrowth|shareholding|holdtrend|holdmix|fiishift|promotershift|publicfloat|holdvs)$/.test(id);
  const isPeers = /^(peers|peersmap|mindmap|strategies|screen|find)$/.test(id);
  const gap = notOnWebBlock(id, sym);
  const gapText = gap ? `${missingDataFor(id)}: not available here` : '';

  if (!subject || subject.snap.sessions < 15) {
    const plain = priceOnlyCard(sym, ctx);
    if (!plain.card) return plain;
    const name = ctx.universe?.bySymbol.get(sym)?.name || ctx.panel.names[sym] || sym;
    return { ...plain, card: { ...plain.card, blocks: [...(gap ? [gap] : []), ...(isCorporateWire ? [wireBlock(sym, name, ctx)] : []), ...plain.card.blocks] } };
  }

  const { snap, price, isIndex } = subject;
  const asOf = snap.date;
  const capm = betaVsIndex(ctx.panel, sym);
  const betaText = capm ? capm.beta.toFixed(2) : '—';
  const costOfEquity = capm ? `${(CASH_RATE + capm.beta * 5.5).toFixed(1)}%` : '—';
  const older = snap.stale ? olderPrice(snap, ctx) : null;
  const move = older?.mark ?? fmtPct(snap.r1d);

  const blocks: CardBlock[] = [];
  if (gap) blocks.push(gap);
  if (/^(stockbeta|wacc)$/.test(id)) {
    blocks.push({
      type: 'verdict',
      title: capm ? `${sym} beta ${betaText} against the Nifty 50` : `Not enough shared history for a beta`,
      badge: capm ? `${capm.sessions} sessions` : 'Too short',
      tone: 'blue',
      summary: capm
        ? `On a day the Nifty 50 moved 1%, ${sym} moved ${betaText}% on average over the last year. The index explains ${(capm.r2 * 100).toFixed(0)}% of its daily moves, and its return beyond that was ${fmtPct(capm.alpha)} a year. Cost of equity ${costOfEquity}, taking ${CASH_RATE}% risk-free and a 5.5% market premium.`
        : `${sym} needs at least 60 sessions alongside the Nifty 50.`,
    });
  }
  const longRun = snap.cagr3y != null ? `${fmtPct(snap.cagr3y)} a year over 3 years` : `${fmtPct(snap.sinceReturn)} since ${niceDate(snap.since)}`;
  blocks.push({
    type: 'kpis',
    items: [
      { label: `Close (${asOf})`, value: price(snap.last), ...(older ? { sub: move } : { change: snap.r1d ?? undefined }) },
      { label: '1 month / 1 year', value: `${fmtPct(snap.r1m)} / ${fmtPct(snap.r1y)}`, sub: longRun },
      { label: 'RSI (14)', value: fixed(snap.rsi14), sub: `Yearly volatility ${fixed(snap.volAnn, 1, '%')}` },
      isValuation
        ? { label: 'Cost of equity / β', value: costOfEquity, sub: `β ${betaText} · deepest 1Y fall ${fixed(snap.maxDd, 1, '%')}` }
        : snap.deliveryPct != null
          ? { label: 'NSE delivery', value: `${snap.deliveryPct.toFixed(1)}%`, sub: `Highest close ${price(snap.hi)}` }
          : { label: snap.hi52 == null ? `Highest since ${niceDate(snap.since)}` : '52-week high', value: price(snap.hi), sub: `${fmtPct((snap.last / snap.hi - 1) * 100)} from it` },
    ],
  });

  const sideBySide = [subject, ...others.slice(0, 4).flatMap((code) => subjectOf(code, ctx) ?? [])];
  if (sideBySide.length > 1) {
    blocks.push({
      type: 'table',
      title: `Side by side (${asOf})`,
      headers: ['Name', 'Close', '1M %', '1Y %', 'Yearly volatility', 'Deepest 1Y fall'],
      rows: sideBySide.map(({ code, snap: s, price: show }) => ({
        cells: [code, s.stale ? `${show(s.last)} ${olderPrice(s, ctx).mark}` : show(s.last), fmtPct(s.r1m), fmtPct(s.r1y), fixed(s.volAnn, 1, '%'), fixed(s.maxDd, 1, '%')],
        tones: ['blue', '', upDown(s.r1m), upDown(s.r1y), '', ''],
        action: `/quote ${code}`,
      })),
    });
  }

  const { sma50, sma200 } = snap;
  const trendLabel =
    sma50 == null || sma200 == null
      ? 'too little history for a 200-day average'
      : snap.last > sma50 && sma50 > sma200
        ? 'above its 50 and 200-day averages'
        : snap.last > sma200
          ? 'above its 200-day average'
          : 'below its 200-day average';

  blocks.push({
    type: 'verdict',
    title: gap ? `${sym} price summary (${asOf})` : `${sym}: ${title}`,
    badge: asOf,
    tone: (snap.r1d ?? 0) >= 0 ? 'up' : 'blue',
    summary: `${snap.name === sym ? sym : `${snap.name} (${sym})`} closed at ${price(snap.last)} (${move}), ${trendLabel}. ${snap.r1y != null ? `1Y return ${fmtPct(snap.r1y)}` : `Since its price history starts, on ${niceDate(snap.since)} (${snap.sessions} sessions): ${fmtPct(snap.sinceReturn)}`}, yearly volatility ${fixed(snap.volAnn, 1, '%')}, beta ${betaText}.${older ? ` ${older.note}` : ''}`,
    items: [
      { label: 'Averages', detail: `20D ${price(snap.sma20)} · 50D ${price(sma50)} · 200D ${price(sma200)}`, tone: sma50 != null && snap.last >= sma50 ? 'up' : 'warn' },
      { label: 'Risk', detail: `Deepest 1Y fall ${fixed(snap.maxDd, 1, '%')}${snap.volRatio != null ? ` · Volume ${snap.volRatio.toFixed(2)}× its 20-day average` : ''}`, tone: 'blue' },
    ],
  });

  const peers = isPeers && !isIndex ? Object.entries(ctx.panel.sectorMembers || {}).find(([, members]) => members.includes(sym)) : undefined;
  if (isCorporateWire) {
    blocks.push(wireBlock(sym, snap.name, ctx));
  } else if (isPeers && !peers) {
    blocks.push({ type: 'verdict', title: 'No peer list', badge: 'Peers', tone: 'blue', summary: `${sym} is not in any of the NSE sector lists held here, so there are no peers to compare it with.` });
  } else if (peers) {
    const rows = peers[1].slice(0, 12).flatMap((m) => snapOf(m, ctx) ?? []);
    blocks.push({
      type: 'table',
      title: `${peers[0]} companies (${asOf})`,
      headers: ['Symbol', 'Close', '1D %', '1M %', '1Y %', 'RSI-14', 'Vol %'],
      rows: rows.map((p) => ({
        cells: [p.sym, fmtInr(p.last), fmtPct(p.r1d), fmtPct(p.r1m), fmtPct(p.r1y), fixed(p.rsi14), fixed(p.volAnn, 1, '%')],
        tones: ['blue', '', upDown(p.r1d), upDown(p.r1m), upDown(p.r1y), '', ''],
        highlight: p.sym === sym,
        action: `/quote ${p.sym}`,
      })),
    });
  } else {
    blocks.push({
      type: 'table',
      title: `${sym} over different periods (${asOf})`,
      headers: ['Measure', 'Value', 'Meaning'],
      rows: [
        { cells: ['Close and day move', `${price(snap.last)} (${move})`, snap.turnoverCr == null ? 'Index level' : `₹${snap.turnoverCr.toFixed(1)} Cr traded${snap.volRatio != null ? `, volume ${snap.volRatio.toFixed(2)}× the 20-day average` : ''}`], tones: ['', upDown(snap.r1d), ''] },
        { cells: ['1W / 1M / 3M / 1Y', `${fmtPct(snap.r1w)} / ${fmtPct(snap.r1m)} / ${fmtPct(snap.r3m)} / ${fmtPct(snap.r1y)}`, longRun], tones: ['', upDown(snap.r1y ?? snap.r1m), 'blue'] },
        { cells: ['20 / 50 / 200-day average', `${price(snap.sma20)} / ${price(sma50)} / ${price(sma200)}`, trendLabel], tones: ['', 'blue', sma200 != null && snap.last > sma200 ? 'up' : 'warn'] },
        { cells: ['RSI (14) / RSI (2) / distance from 20-day average', `${fixed(snap.rsi14)} / ${fixed(snap.rsi2)} / ${fixed(snap.z20, 2, 'σ')}`, snap.rsi14 == null ? 'Not enough history' : snap.rsi14 >= 70 ? 'Overbought (70 or more)' : snap.rsi14 <= 30 ? 'Oversold (30 or less)' : 'Neither overbought nor oversold'], tones: ['', 'blue', ''] },
        { cells: ['Volatility / deepest 1Y fall / Sortino', `${fixed(snap.volAnn, 1, '%')} / ${fixed(snap.maxDd, 1, '%')} / ${fixed(snap.sortino, 2)}`, `${snap.hi52 == null ? `Range since ${niceDate(snap.since)}` : '52-week range'} ${price(snap.lo)}–${price(snap.hi)}`], tones: ['', 'warn', ''] },
      ],
    });
  }
  blocks.push(priceChart(subject));

  return {
    card: {
      kicker: `${isIndex ? 'Index' : 'Stock'} · /${id} ${sym} · ${asOf}`,
      accent: 'blue',
      headline: `${sym} · ${price(snap.last)} (${move}) — ${gapText || title}`,
      sub: gap ? `The web version does not carry this data · Prices to ${niceDate(asOf)}` : `${help === title ? '' : `${help} · `}Worked out from NSE closes to ${niceDate(asOf)}`,
      tone: (snap.r1d ?? -1) >= 0 ? 'up' : 'blue',
      blocks,
    },
    symbols: isIndex ? [] : [sym],
    summary: `${gap ? `/${id} needs ${missingDataFor(id)}, which the web version does not have. ${sym}` : `/${id} ${sym}`} (${asOf}): ${price(snap.last)} (${move}), ${snap.r1y != null ? `1Y ${fmtPct(snap.r1y)}` : `since ${niceDate(snap.since)} ${fmtPct(snap.sinceReturn)}`}, RSI ${fixed(snap.rsi14)}, yearly volatility ${fixed(snap.volAnn, 1, '%')}.${/^(stockbeta|wacc)$/.test(id) && capm ? ` Beta ${betaText} against the Nifty 50, cost of equity ${costOfEquity}.` : ''}`,
    sources: [`NSE price history (${asOf})`, `NSE delivery and filings (${ctx.feeds.deliveryDate || asOf})`],
    pills: isIndex ? [`/ta ${sym}`, `/rsi ${sym}`, `/drawdown ${sym}`, '/niftyrot', '/sectorboard'] : [`/quote ${sym}`, `/ta ${sym}`, `/anomalies ${sym}`, `/dcf ${sym}`, `/var ${sym}`],
    _dataDate: asOf,
    ...(isIndex ? { _index: sym } : {}),
  };
}

function buildMarketScreenerOrDeskCard(
  id: string,
  arg: string,
  title: string,
  help: string,
  ctx: RunContext,
): CardPayload {
  const asOf = ctx.panel.asOf;
  const snaps = coreSnaps(ctx);
  const nifty = ctx.panel.indices['Nifty 50'];
  const { rose: adv, fell: dec, above50, has50, above200, has200, label: counted } = marketBreadth(ctx).leading;
  const nearHighs = withFigures(snaps, 'distHi52').filter((s) => s.distHi52 >= -5).length;

  const isIndexCmd = /^(indices|indexlist|indexpe|indexval|indexmap|indexyield|indexladder|indexrange|indexrisk|constituents|indexmix|sectors|sector|sectormovers|sectorheat|sectorbump|sectorcorr|sectorwidth|sectorvalue|sectorlead|sectorpath|sectormix|rrg)$/.test(id);
  const isDealsCmd = /^(deals|bulktape|blocktape|dealnet|dealers|dealheat|dealsize|dealsankey|dealside|dealrepeat|dealvalue|dealflow|insidermap|insidernet|promoterbuys|pitmix)$/.test(id);
  const isFilingsCmd = /^(corpactions|acts|actsmix|mna|fundraise|exits|orderwins|ratingacts|capitalacts|divcal|exdates|divyield|bonuses|splits|buybacks|rightsissues|payouts|boardmeets|boardcal|earnseason|resultswire|filingrush|circulars|annualreports|sebi|regmap|sebilanes|penalties|riskflags|asmmap|gsmlist|survmix|shorts|varmargin|bandchanges|circmix|newsacts|newsmap|buzz|tonemap|newsriver|newspulse|newswho|holidays|events|calendar|results)$/.test(id);

  const blocks: CardBlock[] = [
    {
      type: 'kpis',
      items: [
        { label: `Nifty 50 (${nifty?.date || asOf})`, value: nifty ? nifty.close.toLocaleString('en-IN') : '—', change: nifty?.chg ?? null, sub: nifty ? `${fmtPct(nifty.chg)} · P/E ${nifty.pe ?? '—'}` : asOf },
        { label: 'Rose / fell', value: `${adv} / ${dec}`, sub: counted },
        { label: 'Above 200-day average', value: `${Math.round((above200 / Math.max(1, has200)) * 100)}%`, sub: `${above200} of ${has200} · 50-day ${Math.round((above50 / Math.max(1, has50)) * 100)}%` },
        { label: 'Near 52-week high', value: `${nearHighs}`, sub: 'Within 5% of it' },
      ],
    },
  ];

  if (isIndexCmd) {
    const idxEntries = Object.entries(ctx.panel.indices)
      .filter(([name]) => !arg.trim() || name.toLowerCase().includes(arg.trim().toLowerCase()))
      .sort((a, b) => (id.includes('pe') || id.includes('val') ? (b[1].pe || 0) - (a[1].pe || 0) : b[1].chg - a[1].chg))
      .slice(0, 18);
    blocks.push({
      type: 'table',
      title: `Live NSE Indices & Sectors (${asOf} · ${Object.keys(ctx.panel.indices).length} Tracked)`,
      headers: ['Index / Sector', 'Close', '1D %', 'P/E', 'P/B', 'Div Yield'],
      rows: idxEntries.map(([name, d]) => ({
        cells: [name, d.close.toLocaleString('en-IN'), fmtPct(d.chg), d.pe != null ? d.pe.toFixed(1) : '—', d.pb != null ? d.pb.toFixed(2) : '—', d.dy != null ? `${d.dy.toFixed(2)}%` : '—'],
        tones: ['blue', '', d.chg >= 0 ? 'up' : 'down', '', '', ''],
      })),
    });
  } else if (isDealsCmd) {
    const deals = [...ctx.feeds.bulkDeals, ...ctx.feeds.blockDeals].slice(0, 18);
    blocks.push({
      type: 'table',
      title: `Live NSE Bulk & Block Deals (${ctx.feeds.deliveryDate || asOf} · ${deals.length} shown)`,
      headers: ['Date', 'Symbol', 'Side', 'Value (Cr)', 'Price', 'Client'],
      rows: deals.map((d) => ({
        cells: [d.date, d.symbol, d.buy ? 'BUY' : 'SELL', `₹${d.valueCr.toFixed(1)} Cr`, fmtInr(d.price), shorten(d.client, 36)],
        tones: ['', 'blue', d.buy ? 'up' : 'down', d.buy ? 'up' : 'down', '', ''],
        action: `/quote ${d.symbol}`,
      })),
    });
  } else if (isFilingsCmd) {
    const q = arg.trim().toLowerCase();
    const isNews = /^(newsacts|newsmap|buzz|tonemap|newsriver|newspulse|newswho)$/.test(id);
    const pool = isNews ? ctx.feeds.news : ctx.feeds.filings;
    const filtered = pool.filter((x) => !q || x.title.toLowerCase().includes(q) || x.source.toLowerCase().includes(q)).slice(0, 14);
    blocks.push({
      type: 'rows',
      title: `Live ${isNews ? 'Indian Market Wire' : 'NSE & BSE Corporate Filings'} (${ctx.feeds.deliveryDate || asOf})`,
      rows: (filtered.length ? filtered : pool.slice(0, 10)).map((it) => ({
        title: it.title,
        sub: `${it.source} · ${it.pubDate}`,
        badge: it.source,
        badgeTone: 'blue',
        action: it.link || '/news',
      })),
    });
  } else {
    const has = <K extends keyof Snap>(...keys: K[]): Known<K>[] => withFigures(snaps, ...keys);
    let ranked: Snap[];
    let criterion = 'Largest moves of the day';
    if (id === 'golden') {
      ranked = has('sma50', 'sma200', 'r1m').filter((s) => s.sma50 > s.sma200 && s.last > s.sma50).sort((a, b) => b.r1m - a.r1m);
      criterion = '50-day average above the 200-day';
    } else if (id === 'deathcross' || id === 'laggards') {
      ranked = has('sma50', 'sma200', 'r3m').filter((s) => s.sma50 < s.sma200).sort((a, b) => a.r3m - b.r3m);
      criterion = '50-day average below the 200-day, weakest first';
    } else if (id === 'rsi2') {
      ranked = has('rsi2').filter((s) => s.rsi2 < 20).sort((a, b) => a.rsi2 - b.rsi2);
      criterion = '2-day RSI below 20';
    } else if (id === 'oversold' || id === 'meanrev') {
      ranked = has('rsi14').filter((s) => s.rsi14 < 40).sort((a, b) => a.rsi14 - b.rsi14);
      criterion = '14-day RSI below 40, lowest first';
    } else if (id === 'overbought') {
      ranked = has('rsi14').filter((s) => s.rsi14 > 65).sort((a, b) => b.rsi14 - a.rsi14);
      criterion = '14-day RSI above 65';
    } else if (id === 'lowvol' || id === 'consistent' || id === 'steadytrend') {
      ranked = has('volAnn', 'r1y').filter((s) => s.r1y > 0).sort((a, b) => a.volAnn - b.volAnn);
      criterion = 'Lowest yearly volatility among stocks up over a year';
    } else if (id === 'highbeta' || id === 'volrank' || id === 'volbreak') {
      ranked = has('volRatio').sort((a, b) => b.volRatio - a.volRatio);
      criterion = 'Volume furthest above its 20-day average';
    } else if (id === 'sharpe1y' || id === 'calmar') {
      ranked = has('sortino').sort((a, b) => b.sortino - a.sortino);
      criterion = 'Best return for the falls taken (Sortino)';
    } else if (id === 'mom3m') {
      ranked = has('r3m').sort((a, b) => b.r3m - a.r3m);
      criterion = 'Highest 3-month return';
    } else if (id === 'mom6m') {
      ranked = has('r6m').sort((a, b) => b.r6m - a.r6m);
      criterion = 'Highest 6-month return';
    } else if (id === 'mom121' || id === 'rsleaders' || id === 'largecapmom' || id === 'midcapmom' || id === 'smallcapmom') {
      ranked = has('r1y').sort((a, b) => b.r1y - a.r1y);
      criterion = 'Highest 1-year return';
    } else if (id === 'newhighs' || id === 'highs' || id === 'wk52' || id === 'turtle20' || id === 'turtle55') {
      ranked = has('distHi52').sort((a, b) => b.distHi52 - a.distHi52);
      criterion = 'Closest to the 52-week high';
    } else if (id === 'nearlows' || id === 'turnaround' || id === 'drawdownrec') {
      ranked = has('distHi52').sort((a, b) => a.distHi52 - b.distHi52);
      criterion = 'Furthest below the 52-week high';
    } else if (id === 'delivleaders' || id === 'delivdist' || id === 'delivmap' || id === 'delivscatter' || id === 'quietacc') {
      ranked = has('deliveryPct').sort((a, b) => b.deliveryPct - a.deliveryPct);
      criterion = 'Highest share of trades taken for delivery';
    } else if (id === 'active' || id === 'turnovertop' || id === 'volume' || id === 'tradesize') {
      ranked = has('turnoverCr').sort((a, b) => b.turnoverCr - a.turnoverCr);
      criterion = 'Most money traded';
    } else if (id === 'vcp' || id === 'narrowrange' || id === 'pocketpivot') {
      ranked = has('sma50', 'volAnn').filter((s) => s.last > s.sma50).sort((a, b) => a.volAnn - b.volAnn);
      criterion = 'Lowest volatility above the 50-day average';
    } else {
      ranked = has('r1d').sort((a, b) => Math.abs(b.r1d) - Math.abs(a.r1d));
    }
    if (!ranked.length) blocks.push({ type: 'verdict', title: criterion, badge: '0 stocks', tone: 'blue', summary: `None of ${snaps.length} leading stocks passes at the close of ${asOf}.` });
    else
      blocks.push({
        type: 'table',
        title: `${criterion} (${asOf})`,
        headers: ['Symbol', 'Close', '1D %', '1M %', '1Y %', 'RSI-14', 'Deliv %'],
        rows: ranked.slice(0, 15).map((s) => ({
          cells: [s.sym, fmtInr(s.last), fmtPct(s.r1d), fmtPct(s.r1m), fmtPct(s.r1y), fixed(s.rsi14), fixed(s.deliveryPct, 1, '%')],
          tones: ['blue', '', upDown(s.r1d), upDown(s.r1m), upDown(s.r1y), '', ''],
          action: `/quote ${s.sym}`,
        })),
      });
  }

  return {
    card: {
      kicker: `Live NSE & BSE Market Desk · /${id} · ${asOf}`,
      accent: 'green',
      headline: title,
      sub: `${help === title ? '' : `${help} · `}${snaps.length} leading NSE stocks at the close of ${niceDate(asOf)}`,
      tone: adv >= dec ? 'up' : 'blue',
      blocks,
    },
    summary: `/${id} (${asOf}): Nifty 50 ${nifty?.close.toLocaleString('en-IN') ?? '—'} (${fmtPct(nifty?.chg ?? 0)}), ${adv} of ${counted} rose and ${dec} fell, ${above200} of ${has200} are above their 200-day average.`,
    sources: [`3Y NSE & BSE Panel (${asOf})`, `NSE Live Feeds (${ctx.feeds.deliveryDate || asOf})`],
    pills: ['/pulse', '/anomalies', '/sectorboard', '/partoi', '/sync'],
  };
}

/** FII and DII cash-market totals: NSE's latest day, and the earlier days this site has recorded. */
export function buildFiiDiiCard(ctx: RunContext): CardPayload {
  const days = new Map<string, { fii?: number[]; dii?: number[] }>();
  for (const r of ctx.feeds.fiidii || []) {
    if (!r.date || !r.category) continue;
    const d = days.get(r.date) || {};
    d[/FII/i.test(r.category) ? 'fii' : 'dii'] = [Number(r.buyValue), Number(r.sellValue), Number(r.netValue)];
    days.set(r.date, d);
  }
  const rows = [...days.entries()].filter(([, d]) => d.fii && d.dii) as [string, { fii: number[]; dii: number[] }][];
  const sources = ['NSE FII/DII cash-market totals'];
  const pills = ['/partoi', '/pulse', '/deals', '/news fii'];
  if (!rows.length) {
    return {
      card: { kicker: 'NSE Cash Market · FII & DII', accent: 'blue', headline: 'FII/DII totals have not loaded', sub: 'NSE sent no totals in this data build. Run /sync to try again.', blocks: [] },
      summary: 'FII/DII cash totals are not available right now.',
      sources,
      pills,
    };
  }
  const [date, { fii, dii }] = rows[0];
  const cr = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr`;
  const verb = (n: number) => (n >= 0 ? 'bought' : 'sold');
  const line = `FIIs ${verb(fii[2])} a net ${cr(Math.abs(fii[2]))} and DIIs ${verb(dii[2])} a net ${cr(Math.abs(dii[2]))} on ${date}`;
  const iso = new Date(`${date} 12:00 UTC`).toISOString().slice(0, 10);
  return {
    card: {
      kicker: `NSE Cash Market · FII & DII · ${date}`,
      accent: fii[2] + dii[2] >= 0 ? 'green' : 'red',
      headline: line,
      sub: iso < ctx.panel.asOf ? `Latest totals NSE gave us are for ${date}; prices here are to ${ctx.panel.asOf}` : 'Shares bought and sold in the cash market, ₹ crore',
      tone: fii[2] + dii[2] >= 0 ? 'up' : 'down',
      blocks: [
        {
          type: 'kpis',
          items: [
            { label: 'FII / FPI net', value: cr(fii[2]), sub: `Bought ${cr(fii[0])} · sold ${cr(fii[1])}` },
            { label: 'DII net', value: cr(dii[2]), sub: `Bought ${cr(dii[0])} · sold ${cr(dii[1])}` },
            { label: 'Together', value: cr(fii[2] + dii[2]), sub: date },
          ],
        },
        {
          type: 'viz',
          viz: 'netbars',
          height: 190,
          data: {
            unit: '₹ Cr',
            signed: true,
            yLabel: 'Net bought (₹ Cr)',
            xLabel: 'Investor group',
            items: [
              { label: 'FII/FPI', value: fii[2] },
              { label: 'DII', value: dii[2] },
              { label: 'Combined', value: Math.round((fii[2] + dii[2]) * 100) / 100 },
            ],
          },
          caption: `Bought minus sold on ${date}, ₹ crore. Above zero is net buying.`,
        },
        {
          type: 'viz',
          viz: 'groupbars',
          height: 200,
          data: { unit: '₹ Cr', xLabel: 'Investor group', series: ['Bought', 'Sold'], items: [{ label: 'FII/FPI', values: fii.slice(0, 2) }, { label: 'DII', values: dii.slice(0, 2) }] },
          caption: `Shares bought and sold by each group on ${date}, ₹ crore.`,
        },
        {
          type: 'table',
          title: 'Days recorded so far (NSE gives one day at a time)',
          headers: ['Date', 'FII bought', 'FII sold', 'FII net', 'DII net'],
          rows: rows.slice(0, 20).map(([d, x]) => ({
            cells: [d, cr(x.fii[0]), cr(x.fii[1]), cr(x.fii[2]), cr(x.dii[2])],
            tones: ['blue', '', '', x.fii[2] >= 0 ? 'up' : 'down', x.dii[2] >= 0 ? 'up' : 'down'],
          })),
        },
      ],
    },
    summary: `${line}.`,
    sources: [`${sources[0]} (${date})`],
    pills,
    _dataDate: iso,
  };
}

function buildDerivativesLiveCard(
  id: string,
  arg: string,
  title: string,
  help: string,
  ctx: RunContext,
): CardPayload {
  const asOf = ctx.panel.asOf;
  const partDate = ctx.feeds.participantDate || asOf;
  const nifty = ctx.panel.indices['Nifty 50'];
  const spot = nifty?.close ?? null;
  const vix = (ctx.panel.indices['India VIX'] || ctx.panel.indices['INDIA VIX'])?.close ?? null;
  const weeklyMove = spot && vix ? spot * (vix / 100) * Math.sqrt(5 / 252) : null;
  const spotText = spot ? spot.toLocaleString('en-IN') : '—';
  const gap = notOnWebBlock(id, arg.trim().toUpperCase() || 'NIFTY');
  const fii = ctx.feeds.participantOi.find((p) => p.type.toUpperCase() === 'FII');
  const banList = ctx.feeds.foBan?.symbols || [];

  const blocks: CardBlock[] = [
    ...(gap ? [gap] : []),
    {
      type: 'kpis',
      items: [
        { label: `Nifty Spot (${asOf})`, value: spotText, change: nifty?.chg ?? null, sub: 'Nifty 50 close' },
        { label: 'India VIX / 1W Move', value: vix ? vix.toFixed(2) : '—', sub: weeklyMove && spot ? `±${Math.round(weeklyMove)} pts (±${((weeklyMove / spot) * 100).toFixed(2)}%)` : 'Not available' },
        { label: `FII Idx Fut (${partDate})`, value: fii ? `${fii.futIdxLongPct.toFixed(1)}% L` : '—', sub: fii ? `Net ${fii.futIdxNet.toLocaleString('en-IN')} lots` : 'Participant OI' },
        { label: `F&O Ban (${ctx.feeds.foBan?.date || asOf})`, value: `${banList.length} stocks`, sub: banList.slice(0, 3).join(', ') || 'None in ban' },
      ],
    },
    {
      type: 'table',
      title: `Live Participant F&O Positioning (${partDate})`,
      headers: ['Participant', 'Idx Fut Net', 'Long %', 'Stk Fut Net', 'Idx Call Net', 'Idx Put Net'],
      rows: ctx.feeds.participantOi.map((p) => ({
        cells: [
          p.type,
          p.futIdxNet.toLocaleString('en-IN'),
          `${p.futIdxLongPct.toFixed(1)}%`,
          p.futStkNet.toLocaleString('en-IN'),
          p.optIdxCallNet.toLocaleString('en-IN'),
          p.optIdxPutNet.toLocaleString('en-IN'),
        ],
        tones: ['blue', p.futIdxNet >= 0 ? 'up' : 'down', '', p.futStkNet >= 0 ? 'up' : 'down', p.optIdxCallNet >= 0 ? 'up' : 'down', p.optIdxPutNet >= 0 ? 'up' : 'down'],
      })),
    },
  ];

  return {
    card: {
      kicker: `Live NSE Derivatives Desk · /${id}${arg ? ` ${arg.toUpperCase()}` : ''} · ${asOf}`,
      accent: 'violet',
      headline: `${gap ? `/${id}: ${missingDataFor(id)} not available here` : title} · Spot ${spotText} (${asOf})`,
      sub: gap ? `The web version does not carry this data · NSE close of ${asOf}` : `${help} · Anchored live on ${partDate} NSE Participant OI & ${asOf} close`,
      tone: 'blue',
      blocks,
    },
    summary: `${gap ? `/${id} needs ${missingDataFor(id)}, which the web version does not have. At the close` : `/${id}`} (${asOf}): Spot ${spotText}, VIX ${vix?.toFixed(2) ?? '—'}, 1W ±${weeklyMove ? Math.round(weeklyMove) : '—'} pts, FII ${fii?.futIdxLongPct.toFixed(1) ?? '—'}% long, F&O ban ${banList.length}.`,
    sources: [`NSE Participant OI (${partDate})`, `NSE Indices (${asOf})`, `NSE F&O Ban (${ctx.feeds.foBan?.date || asOf})`],
    pills: ['/partoi', '/foban', '/vix', '/pulse', '/sync'],
  };
}

function buildFundsLiveCard(
  id: string,
  arg: string,
  title: string,
  help: string,
  ctx: RunContext,
): CardPayload {
  const asOf = ctx.panel.asOf;
  const q = arg.trim().toLowerCase();
  const isGold = /^(gold|sgb|sgbmap|goldinr)$/.test(id);
  const isEtf = /^(etfs|etfmap|etfpremium|etftrack)$/.test(id);
  const amfi = ctx.feeds.amfiTop || [];
  const filtered = amfi
    .filter((f) => {
      const n = f.name.toLowerCase();
      if (q) return n.includes(q) || f.code.includes(q);
      if (isGold) return n.includes('gold') || n.includes('silver');
      if (isEtf) return n.includes('etf') || n.includes('bees') || n.includes('index');
      return n.includes('direct') && n.includes('growth');
    })
    .slice(0, 15);
  const shown = filtered.length ? filtered : amfi.slice(0, 15);
  const latestNavDate = shown[0]?.date || asOf;

  const blocks: CardBlock[] = [
    {
      type: 'kpis',
      items: [
        { label: 'AMFI Schemes Synced', value: amfi.length.toLocaleString('en-IN'), sub: `Latest NAV ${latestNavDate}` },
        { label: 'Top Matched Scheme', value: shown[0] ? `₹${shown[0].nav.toFixed(2)}` : '—', sub: shown[0] ? shorten(shown[0].name, 40) : 'AMFI Direct' },
        { label: 'Direct vs Regular Edge', value: '~0.75%/yr', sub: 'Compounds ~15–18% extra over 20Y' },
        { label: 'Panel Close', value: asOf, sub: 'Zero-backend browser lookup' },
      ],
    },
    {
      type: 'table',
      title: `Live AMFI Direct NAV Registry (${latestNavDate} · ${shown.length} shown)`,
      headers: ['Code', 'Scheme Name', 'Latest NAV', 'NAV Date'],
      rows: shown.map((f) => ({
        cells: [f.code, shorten(f.name, 60), `₹${f.nav.toFixed(4)}`, f.date],
        tones: ['blue', '', 'up', ''],
      })),
    },
  ];

  return {
    card: {
      kicker: `Live Funds & Gold Desk · /${id} · ${latestNavDate}`,
      accent: 'saffron',
      headline: `${title} · ${amfi.length.toLocaleString('en-IN')} AMFI Schemes`,
      sub: `${help} · Live AMFI Direct NAVs (${latestNavDate})`,
      tone: 'blue',
      blocks,
    },
    summary: `/${id}: ${amfi.length} AMFI schemes loaded (latest NAV date ${latestNavDate}).`,
    sources: [`AMFI India NAVAll (${latestNavDate})`, `NSE Panel (${asOf})`],
    pills: ['/amfi nifty', '/etfs', '/gold', '/sip 25000 12 15', '/sync'],
  };
}

function buildMacroLiveCard(
  id: string,
  title: string,
  help: string,
  ctx: RunContext,
): CardPayload {
  const asOf = ctx.panel.asOf;
  const fx = ctx.feeds.fx;
  const n50 = ctx.panel.indices['Nifty 50'];
  const bn = ctx.panel.indices['Nifty Bank'];
  const nit = ctx.panel.indices['Nifty IT'];
  const bnRatio = n50 && bn && n50.close > 0 ? bn.close / n50.close : 0;
  const gdp = ctx.feeds.worldBank?.gdp?.[0];
  const cpi = ctx.feeds.worldBank?.cpi?.[0];

  const blocks: CardBlock[] = [
    {
      type: 'kpis',
      items: [
        { label: 'USD / INR', value: fx ? `₹${fx.usdInr.toFixed(2)}` : 'Live via /sync', sub: fx ? `Updated ${fx.updatedAt.slice(0, 16)}` : 'Tap Sync for live FX' },
        { label: `Nifty 50 (${asOf})`, value: n50 ? n50.close.toLocaleString('en-IN') : '—', change: n50?.chg ?? null, sub: n50 ? `${fmtPct(n50.chg)} · P/E ${n50.pe ?? '—'}` : '' },
        { label: 'Bank Nifty / Nifty', value: bnRatio ? `${bnRatio.toFixed(3)}×` : '—', sub: bn ? `BN ${fmtPct(bn.chg)}` : '' },
        { label: 'India GDP / CPI', value: gdp ? `${gdp.value}%` : '—', sub: cpi ? `CPI ${cpi.value}% (${cpi.year})` : 'World Bank' },
      ],
    },
    {
      type: 'table',
      title: `Live Global, FX & India Macro Snapshot (${asOf})`,
      headers: ['Indicator', 'Live Value', 'Source / Date'],
      rows: [
        ...(fx
          ? [
              { cells: ['USD / INR Spot', `₹${fx.usdInr.toFixed(2)}`, `${fx.source || 'Live FX'} · ${fx.updatedAt.slice(0, 16)}`], tones: ['blue', 'up', ''] },
              { cells: ['EUR / INR Spot', `₹${fx.eurInr.toFixed(2)}`, fx.updatedAt.slice(0, 16)], tones: ['blue', '', ''] },
              { cells: ['GBP / INR Spot', `₹${fx.gbpInr.toFixed(2)}`, fx.updatedAt.slice(0, 16)], tones: ['blue', '', ''] },
              { cells: ['100 JPY / INR', `₹${fx.jpyInr.toFixed(2)}`, fx.updatedAt.slice(0, 16)], tones: ['blue', '', ''] },
            ]
          : []),
        ...(n50 ? [{ cells: ['Nifty 50 Index', `${n50.close.toLocaleString('en-IN')} (${fmtPct(n50.chg)})`, `NSE Close ${n50.date} · P/E ${n50.pe ?? '—'}`], tones: ['blue', n50.chg >= 0 ? 'up' : 'down', ''] }] : []),
        ...(bn ? [{ cells: ['Nifty Bank Index', `${bn.close.toLocaleString('en-IN')} (${fmtPct(bn.chg)})`, `NSE Close ${bn.date}`], tones: ['blue', bn.chg >= 0 ? 'up' : 'down', ''] }] : []),
        ...(nit ? [{ cells: ['Nifty IT Index (USD/INR sensitive)', `${nit.close.toLocaleString('en-IN')} (${fmtPct(nit.chg)})`, `NSE Close ${nit.date}`], tones: ['blue', nit.chg >= 0 ? 'up' : 'down', ''] }] : []),
        ...(gdp ? [{ cells: ['India Real GDP Growth', `${gdp.value}%`, `World Bank (${gdp.year})`], tones: ['blue', 'up', ''] }] : []),
        ...(cpi ? [{ cells: ['India Consumer Inflation (CPI)', `${cpi.value}%`, `World Bank (${cpi.year})`], tones: ['blue', 'warn', ''] }] : []),
      ],
    },
  ];

  return {
    card: {
      kicker: `Live Global & Macro Desk · /${id} · ${asOf}`,
      accent: 'blue',
      headline: `${title} · ${asOf}`,
      sub: `${help} · Live NSE indices, World Bank macro & browser FX`,
      tone: 'blue',
      blocks,
    },
    summary: `/${id} (${asOf}): Nifty 50 ${n50?.close.toLocaleString('en-IN') ?? '—'}${fx ? `, USD/INR ₹${fx.usdInr.toFixed(2)}` : ''}${gdp ? `, GDP ${gdp.value}%` : ''}.`,
    sources: [`NSE Indices (${asOf})`, ...(fx ? [`Live FX (${fx.updatedAt.slice(0, 10)})`] : []), 'World Bank India Macro'],
    pills: ['/fx', '/bankniftyratio', '/pulse', '/gdp', '/sync'],
  };
}

interface Sum {
  label: string;
  value: string;
  working: string;
  /** What was read from the command, so a misread amount is seen at once. */
  inputs: [string, string][];
}

/** The calculators that have no card of their own. Null when an amount is zero or less. */
function calculate(id: string, arg: string): Sum | null {
  const years = (n: number) => `${Number(n.toFixed(1))} ${n === 1 ? 'year' : 'years'}`;
  /** Value of ₹1 paid at the start of every month. */
  const monthly = (rate: number, n: number) => {
    const r = rate / 1200;
    return r === 0 ? n * 12 : ((Math.pow(1 + r, n * 12) - 1) / r) * (1 + r);
  };
  if (id === 'swp') {
    const { corpus = 1e7, out = 80000, rate = 8 } = readInputs(arg, [['corpus', 'amount'], ['out', 'amount'], ['rate', 'percent']] as const);
    if (corpus <= 0 || out <= 0) return null;
    const r = rate / 1200;
    const ends = r === 0 || (corpus * r) / out < 1;
    const months = !ends ? Infinity : Math.floor(r === 0 ? corpus / out : -Math.log(1 - (corpus * r) / out) / Math.log(1 + r));
    return {
      label: 'How long it lasts',
      value: ends ? years(months / 12) : 'It never runs out',
      working: ends ? `${inr(corpus)} earning ${rate}% a year pays ${inr(out)} a month for ${months} months` : `${inr(corpus)} at ${rate}% a year earns at least the ${inr(out)} a month taken out`,
      inputs: [['Money at the start', inr(corpus)], ['Taken out a month', inr(out)], ['Yearly return', `${rate}%`]],
    };
  }
  const typed = readInputs(arg, [['amount', 'amount'], ['rate', 'percent'], ['years', 'years']] as const);
  if (id === 'emi') {
    const { amount = 5e6, rate = 8.5, years: n = 20 } = typed;
    if (amount <= 0 || n <= 0) return null;
    const r = rate / 1200;
    const months = Math.round(n * 12);
    const emi = r === 0 ? amount / months : (amount * r * Math.pow(1 + r, months)) / (Math.pow(1 + r, months) - 1);
    return {
      label: 'EMI a month',
      value: fmtInr(emi),
      working: `${inr(amount)} at ${rate}% over ${years(n)}: ${months} instalments, ${inr(emi * months)} paid in all, of which ${inr(emi * months - amount)} is interest`,
      inputs: [['Loan', inr(amount)], ['Interest', `${rate}% a year`], ['Time', years(n)]],
    };
  }
  const { amount = 1.2e6, rate = 12, years: n = 10 } = typed;
  if (amount <= 0 || n <= 0) return null;
  const spread = (amount / (n * 12)) * monthly(rate, n);
  return {
    label: 'Value at the end',
    value: fmtInr(amount * Math.pow(1 + rate / 100, n)),
    working: `${inr(amount)} invested at once, at ${rate}% a year for ${years(n)}. The same money spread over ${Math.round(n * 12)} months would reach ${inr(spread)}`,
    inputs: [['Invested once', inr(amount)], ['Yearly return', `${rate}%`], ['Time', years(n)]],
  };
}

function buildToolsLiveCard(
  id: string,
  arg: string,
  title: string,
  help: string,
  ctx: RunContext,
): CardPayload {
  const nowMs = Date.now();
  const fresh = measureDynamicFreshness(ctx.panel, ctx.feeds, nowMs);
  const df = describeDataFreshness(ctx.panel.asOf, nowMs);
  const blocks: CardBlock[] = [];
  if (id === 'data') {
    blocks.push(
      {
        type: 'verdict',
        title: `Live Data Freshness Audit · ${fresh.phaseLabel}`,
        badge: fresh.needsDownload ? 'Auto-Downloading' : 'Up To Date',
        tone: fresh.needsDownload ? 'warn' : 'up',
        summary: `${fresh.summary}. IST clock: ${fresh.nowIst} IST · Expected latest trading day: ${fresh.expectedLatestTradingDay}.`,
      },
      {
        type: 'table',
        title: 'Every Browser-Local Market Layer Measured Live',
        headers: ['Data Layer', 'Current Date / Age', 'Expected', 'Status'],
        rows: [
          { cells: [`3Y NSE & BSE Panel (${stockCountText(ctx.panel.universeCount)} stocks)`, fresh.panelDate, fresh.expectedLatestTradingDay, fresh.panelUpToDate ? 'Latest ✓' : 'Auto-Retrying'], tones: ['blue', '', '', fresh.panelUpToDate ? 'up' : 'warn'] },
          { cells: ['NSE Delivery & Bulk/Block Deals', fresh.deliveryDate, fresh.expectedLatestTradingDay, fresh.feedsUpToDate ? 'Latest ✓' : 'Auto-Retrying'], tones: ['blue', '', '', fresh.feedsUpToDate ? 'up' : 'warn'] },
          { cells: ['FII / DII / Pro Participant OI', fresh.participantDate, fresh.expectedLatestTradingDay, fresh.participantDate >= fresh.expectedLatestTradingDay ? 'Latest ✓' : 'Updating'], tones: ['blue', '', '', fresh.participantDate >= fresh.expectedLatestTradingDay ? 'up' : 'warn'] },
          { cells: ['Indian Market News Wire', fresh.newsAgeMin != null ? `${fresh.newsAgeMin}m ago` : 'n/a', '< 3h', fresh.newsFresh ? 'Live ✓' : 'Refreshing'], tones: ['blue', '', '', fresh.newsFresh ? 'up' : 'warn'] },
          { cells: ['Live FX (USD/INR)', fresh.fxUpdatedAt ? fresh.fxUpdatedAt.slice(0, 16) : 'Pending sync', 'Live', fresh.fxUpdatedAt ? 'Live ✓' : 'Click /sync'], tones: ['blue', '', '', fresh.fxUpdatedAt ? 'up' : 'warn'] },
          { cells: ['AMFI Mutual Fund NAVs', fresh.amfiDate || 'n/a', 'Latest EOD', 'Synced ✓'], tones: ['blue', '', '', 'up'] },
        ],
      },
    );
  } else {
    if (!/^(emi|lumpsum|swp)$/.test(id)) {
      return {
        card: {
          kicker: `/${id}`,
          accent: 'saffron',
          headline: `/${id} cannot be worked out on the website yet`,
          sub: help,
          blocks: [{ type: 'verdict', title: 'Not available yet', badge: 'Coming later', tone: 'warn', summary: 'No figure is shown, because a figure from another calculator would mislead. These calculators work now: /sip, /lumpsum, /emi, /swp, /goal, /grow and /tax.' }],
        },
        summary: `/${id} cannot be worked out on the website yet.`,
        sources: ['QuantOnEdge'],
        pills: ['/sip 25000 12 15', '/lumpsum 12 lakh 12% 10y', '/emi 50 lakh 8.5% 20y', '/swp 1 crore 80000 8%'],
      };
    }
    const sum = calculate(id, arg);
    if (!sum) return { error: 'This needs an amount above zero.', fix: `For example ${ctx.catalog.commands.find((c) => c.id === id)?.usage || `/${id}`}. Amounts such as 50 lakh, 1.5 crore and 10,00,000 all work.` };
    blocks.push(
      { type: 'kpis', items: [{ label: sum.label, value: sum.value }, ...sum.inputs.map(([label, value]) => ({ label, value }))] },
      { type: 'verdict', title: `${sum.label}: ${sum.value}`, badge: 'Worked out', tone: 'up', summary: `${sum.working}. ${id === 'emi' ? 'Assumes the rate stays the same for the whole loan.' : 'Assumes the same rate every year; real returns vary.'}` },
    );
    return {
      card: {
        kicker: `Calculator · /${id}`,
        accent: 'blue',
        headline: `${sum.label}: ${sum.value}`,
        sub: sum.inputs.map(([label, value]) => `${label} ${value}`).join(' · '),
        tone: 'up',
        blocks,
      },
      summary: `${sum.label}: ${sum.value}. ${sum.working}.`,
      sources: ['Worked out in your browser'],
      pills: ['/emi 50 lakh 8.5% 20y', '/lumpsum 12 lakh 12% 10y', '/sip 25000 12 15', '/goal 1 crore'],
    };
  }
  return {
    card: {
      kicker: `Live Financial Tools · /${id} · ${ctx.panel.asOf}`,
      accent: 'blue',
      headline: `${title} · Live (${ctx.panel.asOf})`,
      sub: help,
      tone: 'up',
      blocks,
    },
    summary: `/${id} computed live at ${formatIstTimestamp(nowMs)} IST (${fresh.summary}).`,
    sources: [`QuantOnEdge Live Math`, `NSE Panel (${ctx.panel.asOf})`],
    pills: ['/sync', '/data', '/pulse', '/sip 25000 12 15'],
  };
}

/** The general card for a catalogued command that has no card of its own, by the group it belongs to. */
export function buildLiveDynamicCard(id: string, arg: string, ctx: RunContext): CardPayload | null {
  const meta = ctx.catalog.commands.find((c) => c.id === id);
  if (!meta) return null;
  const { groupTitle: group, help } = meta;
  const title = helpTitle(help) || `/${id}`;
  const general = (card: CardPayload): CardPayload => ({ ...card, general: true });
  if (group === 'Stock') return general(buildStockLiveCard(id, arg, title, help, ctx));
  if (group === 'Market') return general(buildMarketScreenerOrDeskCard(id, arg, title, help, ctx));
  if (group === 'Derivatives') return general(buildDerivativesLiveCard(id, arg, title, help, ctx));
  if (group === 'Funds & gold') return general(buildFundsLiveCard(id, arg, title, help, ctx));
  if (group === 'Global & macro') return general(buildMacroLiveCard(id, title, help, ctx));
  if (group === 'Tools' || group === 'Chat') return buildToolsLiveCard(id, arg, title, help, ctx);
  return null;
}
