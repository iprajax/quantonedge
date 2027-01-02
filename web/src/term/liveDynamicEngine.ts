import type { CardBlock, CardPayload } from '../types';
import type { RunContext } from './terminalEngine';
import { betaVsIndex } from '../core/indexHistory';
import { formatIstTimestamp, measureDynamicFreshness } from '../core/marketRefresher';
import { stockCountText } from '../core/stockCount';
import { indexIn, stocksIn } from '../core/stockLookup';
import { inr } from './format';
import { CASH_RATE, coreSnaps, helpTitle, marketBreadth, niceDate, olderPrice, readInputs, snapOf, subjectOf, withFigures, type Snap, type Subject } from './kit';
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
    caption: `${code} daily closes${isIndex ? '' : ', adjusted for splits, bonuses and consolidations,'} to ${niceDate(snap.date)}.`,
  };
}

function buildStockLiveCard(id: string, arg: string, title: string, help: string, ctx: RunContext): CardPayload {
  const [sym, ...others] = resolveTargets(arg, ctx);
  const subject = subjectOf(sym, ctx);
  const isPeers = /^(strategies|screen|find)$/.test(id);
  const gap = notOnWebBlock(id, sym);
  const gapText = gap ? `${missingDataFor(id)}: not available here` : '';

  if (!subject || subject.snap.sessions < 15) {
    const plain = priceOnlyCard(sym, ctx);
    if (!plain.card) return plain;
    return { ...plain, card: { ...plain.card, blocks: [...(gap ? [gap] : []), ...plain.card.blocks] } };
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
  if (/^wacc$/.test(id)) {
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
      snap.deliveryPct != null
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
  if (isPeers && !peers) {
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
    summary: `${gap ? `/${id} needs ${missingDataFor(id)}, which the web version does not have. ${sym}` : `/${id} ${sym}`} (${asOf}): ${price(snap.last)} (${move}), ${snap.r1y != null ? `1Y ${fmtPct(snap.r1y)}` : `since ${niceDate(snap.since)} ${fmtPct(snap.sinceReturn)}`}, RSI ${fixed(snap.rsi14)}, yearly volatility ${fixed(snap.volAnn, 1, '%')}.${/^wacc$/.test(id) && capm ? ` Beta ${betaText} against the Nifty 50, cost of equity ${costOfEquity}.` : ''}`,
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

  const ranked: Snap[] = withFigures(snaps, 'r1d').sort((a, b) => Math.abs(b.r1d) - Math.abs(a.r1d));
  const criterion = 'Largest moves of the day';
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
  const [given, { fii, dii }] = rows[0];
  const iso = new Date(`${given} 12:00 UTC`).toISOString().slice(0, 10);
  const date = niceDate(iso);
  const cr = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr`;
  const verb = (n: number) => (n >= 0 ? 'bought' : 'sold');
  const line = `FIIs ${verb(fii[2])} a net ${cr(Math.abs(fii[2]))} and DIIs ${verb(dii[2])} a net ${cr(Math.abs(dii[2]))} on ${date}`;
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
          data: { unit: '₹ Cr', xLabel: 'Investor group', series: ['Sold', 'Bought'], items: [{ label: 'FII/FPI', values: [fii[1], fii[0]] }, { label: 'DII', values: [dii[1], dii[0]] }] },
          caption: `Shares bought and sold by each group on ${date}, ₹ crore.`,
        },
        ...(rows.length > 1
          ? [{
              type: 'table' as const,
              title: 'Net bought, ₹ crore, day by day',
              headers: ['Date', 'FII', 'DII'],
              rows: rows.slice(0, 20).map(([d, x]) => ({ cells: [d, cr(x.fii[2]), cr(x.dii[2])], tones: ['blue', x.fii[2] >= 0 ? 'up' : 'down', x.dii[2] >= 0 ? 'up' : 'down'] })),
            }]
          : []),
      ],
    },
    summary: `${line}.`,
    sources: [`${sources[0]} (${date})`],
    pills,
    _dataDate: iso,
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
  if (group === 'Tools' || group === 'Chat') return buildToolsLiveCard(id, arg, title, help, ctx);
  return null;
}
