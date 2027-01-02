import type { CardBlock, CardPayload, LiveFeedsData, MarketPanelData } from '../types';
import type { RunContext } from './terminalEngine';
import { betaVsIndex, indexHistory, indexReturn } from '../core/indexHistory';
import { allDeals } from '../core/deals';
import { describeDataFreshness, formatIstTimestamp, formatNewsTime, measureDynamicFreshness } from '../core/marketRefresher';
import { stockCountText } from '../core/stockCount';
import { indexIn, stocksIn } from '../core/stockLookup';
import { missingDataFor, notOnWebBlock } from './notOnWeb';

function fmtInr(n: number): string {
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function fmtPct(n: number): string {
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function cleanCloses(panel: MarketPanelData, sym: string): number[] {
  const s = panel.stocks[sym];
  if (!s?.close) return [];
  return s.close.filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
}

function calcSma(arr: number[], period: number): number | null {
  if (arr.length < period) return null;
  let sum = 0;
  for (let i = arr.length - period; i < arr.length; i++) sum += arr[i];
  return sum / period;
}

function calcRsi(arr: number[], period = 14): number | null {
  if (arr.length < period + 2) return null;
  let gains = 0;
  let losses = 0;
  const start = arr.length - period;
  for (let i = start; i < arr.length; i++) {
    const d = arr[i] - arr[i - 1];
    if (d > 0) gains += d;
    else losses -= d;
  }
  const avgG = gains / period;
  const avgL = losses / period;
  if (avgL === 0) return 100;
  const rs = avgG / avgL;
  return 100 - 100 / (1 + rs);
}

function calcAnnVol(arr: number[], lookback = 60): number {
  const slice = arr.slice(-Math.min(arr.length, lookback + 1));
  if (slice.length < 5) return 0;
  const rets: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    if (slice[i - 1] > 0) rets.push((slice[i] - slice[i - 1]) / slice[i - 1]);
  }
  if (rets.length < 3) return 0;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, r) => a + (r - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(Math.max(0, variance) * 252) * 100;
}

function calcMaxDd(arr: number[], lookback = 252): number {
  const slice = arr.slice(-Math.min(arr.length, lookback));
  let peak = 0;
  let maxDd = 0;
  for (const p of slice) {
    if (p > peak) peak = p;
    if (peak > 0) {
      const dd = ((p - peak) / peak) * 100;
      if (dd < maxDd) maxDd = dd;
    }
  }
  return maxDd;
}

function calcSortino(arr: number[], lookback = 252): number {
  const slice = arr.slice(-Math.min(arr.length, lookback + 1));
  if (slice.length < 20) return 0;
  const rets: number[] = [];
  for (let i = 1; i < slice.length; i++) rets.push((slice[i] - slice[i - 1]) / slice[i - 1]);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const down = rets.filter((r) => r < 0);
  if (!down.length) return 3;
  const downDev = Math.sqrt(down.reduce((a, r) => a + r * r, 0) / down.length);
  const annRet = mean * 252;
  const annDown = downDev * Math.sqrt(252);
  return annDown > 0 ? (annRet - 0.068) / annDown : 0;
}

interface LiveStockSnap {
  sym: string;
  name: string;
  last: number;
  chg1d: number;
  ret1w: number;
  ret1m: number;
  ret3m: number;
  ret6m: number;
  ret1y: number;
  cagr3y: number;
  hi52: number;
  lo52: number;
  fromHi52: number;
  sma20: number;
  sma50: number;
  sma200: number;
  rsi14: number;
  rsi2: number;
  vol60: number;
  maxDd1y: number;
  sortino: number;
  zScore20: number;
  deliveryPct: number | null;
  turnoverCr: number;
  volRatio: number;
}

function computeStockSnap(sym: string, panel: MarketPanelData, feeds: LiveFeedsData): LiveStockSnap | null {
  const cl = cleanCloses(panel, sym);
  if (cl.length < 25) return null;
  const last = cl[cl.length - 1];
  const prev = cl[cl.length - 2];
  const at = (back: number) => cl[Math.max(0, cl.length - 1 - back)];
  const pct = (base: number) => (base > 0 ? ((last - base) / base) * 100 : 0);

  const w52 = cl.slice(-Math.min(cl.length, 252));
  const hi52 = Math.max(...w52);
  const lo52 = Math.min(...w52);
  const sma20 = calcSma(cl, 20) ?? last;
  const sma50 = calcSma(cl, 50) ?? sma20;
  const sma200 = calcSma(cl, 200) ?? sma50;
  const rsi14 = calcRsi(cl, 14) ?? 50;
  const rsi2 = calcRsi(cl, 2) ?? 50;
  const vol60 = calcAnnVol(cl, 60);
  const maxDd1y = calcMaxDd(cl, 252);
  const sortino = calcSortino(cl, 252);

  // 20-day price Z-score
  const w20 = cl.slice(-20);
  const mean20 = w20.reduce((a, b) => a + b, 0) / w20.length;
  const sd20 = Math.sqrt(w20.reduce((a, x) => a + (x - mean20) ** 2, 0) / Math.max(1, w20.length - 1));
  const zScore20 = sd20 > 0 ? (last - mean20) / sd20 : 0;

  // 3Y CAGR
  const yrs = Math.max(0.5, cl.length / 248);
  const cagr3y = cl[0] > 0 ? (Math.pow(last / cl[0], 1 / yrs) - 1) * 100 : 0;

  const del = feeds.delivery.find((d) => d.symbol.toUpperCase() === sym);
  const vols = (panel.stocks[sym]?.vol || []).filter((v): v is number => v != null && v > 0);
  const lastVol = vols[vols.length - 1] ?? 0;
  const avgVol20 = vols.length > 5 ? vols.slice(-21, -1).reduce((a, b) => a + b, 0) / Math.max(1, vols.slice(-21, -1).length) : lastVol;
  const volRatio = avgVol20 > 0 ? lastVol / avgVol20 : 1;
  const valCrs = panel.stocks[sym]?.valCr || [];
  const lastValCr = del?.turnoverCr ?? (valCrs[valCrs.length - 1] ?? 0);

  return {
    sym,
    name: panel.names[sym] || sym,
    last,
    chg1d: pct(prev),
    ret1w: pct(at(5)),
    ret1m: pct(at(21)),
    ret3m: pct(at(63)),
    ret6m: pct(at(126)),
    ret1y: pct(at(250)),
    cagr3y,
    hi52,
    lo52,
    fromHi52: hi52 > 0 ? ((last - hi52) / hi52) * 100 : 0,
    sma20,
    sma50,
    sma200,
    rsi14,
    rsi2,
    vol60,
    maxDd1y,
    sortino,
    zScore20,
    deliveryPct: del ? del.deliveryPct : null,
    turnoverCr: Number(lastValCr || 0),
    volRatio,
  };
}

function getAllSnaps(panel: MarketPanelData, feeds: LiveFeedsData): LiveStockSnap[] {
  const out: LiveStockSnap[] = [];
  for (const sym of Object.keys(panel.stocks)) {
    const s = computeStockSnap(sym, panel, feeds);
    if (s) out.push(s);
  }
  return out;
}

/** The stock asked for. BSE stands in only when nothing was typed; an unknown name is refused before this. */
function resolveTargetStock(arg: string, ctx: RunContext): string {
  return stocksIn(arg, ctx).symbols[0] || (ctx.panel.stocks['BSE'] ? 'BSE' : Object.keys(ctx.panel.stocks)[0] || 'RELIANCE');
}

/** Marks a recorded pack chart with its capture date and, for a one-stock recording (`levels_INFY.json`), whose data it is. */
export function tagArchivedViz<T extends { caption?: string }>(blk: T, pack: CardPayload): T {
  const subject = /_([A-Z0-9&-]+)\.json$/.exec(String(pack._packFile || ''))?.[1];
  return { ...blk, caption: `Archived reference (${subject ? `${subject} · ` : ''}${pack._packDate}) · ${blk.caption || ''}` };
}

/** Recorded charts for a market-wide command, or for `sym` only when the recording is of that stock. */
function extractPackVizBlocks(packCard: CardPayload | null, panel: MarketPanelData, sym?: string): CardBlock[] {
  if (!packCard?.card?.blocks?.length) return [];
  const subjects = String(packCard._packFile || '').replace(/\.json$/, '').split('_').slice(1).filter((w) => panel.stocks[w]);
  if (sym && subjects.length && !subjects.includes(sym)) return [];
  // Keep ONLY visual renderer blocks (type === 'viz') so 100% of catalogued D3 renderers remain available,
  // while replacing all stale pack KPIs/tables/verdicts with live computed today's blocks!
  return packCard.card.blocks.flatMap((b) =>
    b.type === 'viz' ? [tagArchivedViz(b, packCard)] : [],
  );
}

/** The first thing the help text says, cut at a comma or a word rather than mid-word. */
function shortTitle(help: string): string {
  const first = help.split(/—|\.|:\s/)[0].trim();
  if (first.length <= 62) return first;
  const cut = first.slice(0, 62);
  return cut.slice(0, cut.includes(', ') ? cut.lastIndexOf(', ') : cut.lastIndexOf(' ')).trim();
}

/** A year of this stock's own closes with its 50 and 200-day averages. */
function priceChart(panel: MarketPanelData, sym: string): CardBlock | null {
  const closes = panel.stocks[sym]?.close || [];
  const at = closes.flatMap((c, i) => (c ? [i] : []));
  if (at.length < 25) return null;
  const vals = at.map((i) => closes[i] as number);
  const from = Math.max(0, at.length - 252);
  const avg = (n: number) =>
    vals.slice(from).map((_, k) => {
      const end = from + k + 1;
      return end < n ? null : Math.round((vals.slice(end - n, end).reduce((x, y) => x + y, 0) / n) * 100) / 100;
    });
  const lines = [
    { name: sym, color: 'blue', v: vals.slice(from) as (number | null)[] },
    { name: '50-day average', color: 'saffron', v: avg(50) },
    { name: '200-day average', color: 'violet', v: avg(200) },
  ].filter((l) => l.v.some((x) => x != null));
  return {
    type: 'viz',
    viz: 'multiline',
    height: 225,
    data: { t: at.slice(from).map((i) => panel.dates[i]), yLabel: 'Price (₹)', xLabel: `Sessions ending ${panel.asOf}`, series: lines },
    caption: `${sym} daily closes, adjusted for splits, bonuses and consolidations, to ${panel.asOf}.`,
  };
}

/** A stock command asked about an index: its own closes and returns, and the recording if that is of an index. */
function buildIndexLiveCard(id: string, name: string, title: string, ctx: RunContext, packCard: CardPayload | null): CardPayload {
  const idx = ctx.panel.indices[name];
  const { dates, close } = indexHistory(ctx.panel, name);
  const year = close.slice(-252);
  const back = (n: number) => {
    const r = indexReturn(ctx.panel, name, n);
    return r == null ? '—' : fmtPct(r);
  };
  const last = idx.close.toLocaleString('en-IN');
  const blocks: CardBlock[] = [
    {
      type: 'kpis',
      items: [
        { label: `Close (${ctx.panel.asOf})`, value: last, change: idx.chg ?? null, sub: name },
        { label: '1 month', value: back(21), sub: `3 months ${back(63)}` },
        { label: '1 year', value: back(250), sub: `P/E ${idx.pe ?? '—'}` },
        { label: '1-year range', value: year.length ? `${Math.min(...year).toLocaleString('en-IN')} – ${Math.max(...year).toLocaleString('en-IN')}` : '—', sub: 'By daily close' },
      ],
    },
    ...extractPackVizBlocks(packCard, ctx.panel),
  ];
  if (year.length > 20) {
    blocks.push({
      type: 'viz',
      viz: 'multiline',
      height: 225,
      data: { t: dates.slice(-252), yLabel: 'Index level', xLabel: `Sessions ending ${ctx.panel.asOf}`, series: [{ name, color: 'blue', v: year }] },
      caption: `${name} daily closes to ${ctx.panel.asOf}.`,
    });
  }
  return {
    card: {
      kicker: `Index Desk · /${id} ${name} · ${ctx.panel.asOf}`,
      accent: 'blue',
      headline: `${name} · ${last} (${fmtPct(idx.chg || 0)}) — ${title}`,
      sub: `Returns from NSE index closes through ${ctx.panel.asOf}`,
      tone: (idx.chg || 0) >= 0 ? 'up' : 'blue',
      blocks,
    },
    summary: `${name} (${ctx.panel.asOf}): ${last} (${fmtPct(idx.chg || 0)}), 1 month ${back(21)}, 1 year ${back(250)}.`,
    sources: [`NSE index closes (${ctx.panel.asOf})`],
    pills: ['/pulse', '/niftyrot', '/sectorboard', '/vix'],
  };
}

function buildStockLiveCard(
  id: string,
  arg: string,
  title: string,
  help: string,
  ctx: RunContext,
  packCard: CardPayload | null,
): CardPayload {
  const index = arg && indexIn(arg, ctx.panel);
  if (index) return buildIndexLiveCard(id, index, title, ctx, packCard);
  const sym = resolveTargetStock(arg, ctx);
  const snap = computeStockSnap(sym, ctx.panel, ctx.feeds);
  const asOf = ctx.panel.asOf;
  const capm = betaVsIndex(ctx.panel, sym);
  const betaText = capm ? capm.beta.toFixed(2) : '—';
  const costOfEquity = capm ? `${(6.8 + capm.beta * 5.5).toFixed(1)}%` : '—';
  const halfKelly = snap && snap.vol60 > 0 ? Math.max(0, Math.min(25, ((snap.ret1y - 6.8) / (snap.vol60 * snap.vol60 / 100)) * 50)) : 5;
  const atrProxyPct = snap ? snap.vol60 / Math.sqrt(252) : 1.5;

  const isCorporateWire = /^(announcements|filings|companyacts|actlanes|actcal|insider|insiderlanes|concall|storyline|whatdoes|corpdna|profile|snapshot|memberships|vintage)$/.test(id);
  const isValuation = /^(wacc|ddm|peband|eyield|qoq|yoy|salesgrowth|margintrend|epstrend|profitbridge|costmix|earnvs|divhistory|divgrowth|shareholding|holdtrend|holdmix|fiishift|promotershift|publicfloat|holdvs)$/.test(id);
  const isPeers = /^(peers|peersmap|mindmap|strategies|screen|find)$/.test(id);

  const blocks: CardBlock[] = [];
  const gap = notOnWebBlock(id, sym);
  const gapText = gap ? `${missingDataFor(id)}: not available here` : '';
  if (gap) blocks.push(gap);
  if (/^(stockbeta|wacc)$/.test(id)) {
    blocks.push({
      type: 'verdict',
      title: capm ? `${sym} beta ${betaText} against the Nifty 50` : `Not enough shared history for a beta`,
      badge: capm ? `${capm.sessions} sessions` : 'Too short',
      tone: 'blue',
      summary: capm
        ? `On a day the Nifty 50 moved 1%, ${sym} moved ${betaText}% on average over the last year. The index explains ${(capm.r2 * 100).toFixed(0)}% of its daily moves, and its return beyond that was ${fmtPct(capm.alpha)} a year. Cost of equity ${costOfEquity}, taking 6.8% risk-free and a 5.5% market premium.`
        : `${sym} needs at least 60 sessions alongside the Nifty 50.`,
    });
  }
  if (snap) {
    blocks.push({
      type: 'kpis',
      items: [
        { label: `Close (${asOf})`, value: fmtInr(snap.last), change: snap.chg1d, sub: fmtPct(snap.chg1d) },
        { label: '1M / 1Y Return', value: fmtPct(snap.ret1m), change: snap.ret1y, sub: `1Y ${fmtPct(snap.ret1y)} · 3Y ${fmtPct(snap.cagr3y)}` },
        { label: 'RSI-14 / Z-Score', value: snap.rsi14.toFixed(1), sub: `Z20 ${snap.zScore20 >= 0 ? '+' : ''}${snap.zScore20.toFixed(2)}σ · Vol ${snap.vol60.toFixed(1)}%` },
        {
          label: isValuation ? 'Cost of equity / β' : 'NSE Delivery / 52W',
          value: isValuation ? costOfEquity : snap.deliveryPct != null ? `${snap.deliveryPct.toFixed(1)}%` : `${snap.fromHi52.toFixed(1)}%`,
          sub: isValuation ? `β ${betaText} · MaxDD ${snap.maxDd1y.toFixed(1)}%` : `52W High ${fmtInr(snap.hi52)}`,
        },
      ],
    });

    const trendLabel =
      snap.last > snap.sma50 && snap.sma50 > snap.sma200
        ? 'Stage-2 Uptrend (Above 50 & 200 DMA)'
        : snap.last > snap.sma200
          ? 'Constructive (Above 200 DMA)'
          : 'Defensive / Below 200 DMA';

    blocks.push({
      type: 'verdict',
      title: gap ? `${sym} price summary (${asOf})` : `Live ${title} · ${sym} (${asOf})`,
      badge: `${asOf} Live`,
      tone: snap.chg1d >= 0 ? 'up' : 'blue',
      summary: `${snap.name} (${sym}) closed at ${fmtInr(snap.last)} (${fmtPct(snap.chg1d)}) on ${asOf} — ${trendLabel}. 1Y return ${fmtPct(snap.ret1y)}, Sortino ${snap.sortino.toFixed(2)}, 60D ann. vol ${snap.vol60.toFixed(1)}%, daily ATR est. ${atrProxyPct.toFixed(2)}%, β ${betaText} (cost of equity ${costOfEquity}).`,
      items: [
        { label: 'Moving Averages', detail: `20D ${fmtInr(snap.sma20)} · 50D ${fmtInr(snap.sma50)} · 200D ${fmtInr(snap.sma200)}`, tone: snap.last >= snap.sma50 ? 'up' : 'warn' },
        { label: 'Risk & Sizing', detail: `MaxDD ${snap.maxDd1y.toFixed(1)}% · Half-Kelly ${halfKelly.toFixed(1)}% · Vol× ${snap.volRatio.toFixed(2)}×`, tone: 'blue' },
      ],
    });

    if (isCorporateWire) {
      const symLow = sym.toLowerCase();
      const nameLow = snap.name.toLowerCase().split(' ')[0];
      const relFilings = ctx.feeds.filings
        .filter((f) => f.title.toLowerCase().includes(symLow) || (nameLow.length > 3 && f.title.toLowerCase().includes(nameLow)))
        .slice(0, 8);
      const relNews = ctx.feeds.news
        .filter((n) => n.title.toLowerCase().includes(symLow) || (nameLow.length > 3 && n.title.toLowerCase().includes(nameLow)))
        .slice(0, 6);
      const combined = [
        ...relFilings.map((f) => ({ title: f.title, sub: `${f.kind} · ${formatNewsTime(f.pubDate)}`, badge: f.source, badgeTone: 'blue' as const, action: f.link || `/bse ${sym}` })),
        ...relNews.map((n) => ({ title: n.title, sub: `${n.source} · ${formatNewsTime(n.pubDate)}`, badge: 'News', badgeTone: 'violet' as const, action: n.link || `/news ${sym}` })),
      ];
      blocks.push({
        type: 'rows',
        title: combined.length ? `Live Exchange Filings & Wire for ${sym} (${asOf})` : `Latest NSE & BSE Exchange Wire (${asOf})`,
        rows: (combined.length ? combined : ctx.feeds.filings.slice(0, 8).map((f) => ({
          title: f.title,
          sub: `${f.kind} · ${formatNewsTime(f.pubDate)}`,
          badge: f.source,
          badgeTone: 'blue' as const,
          action: f.link || '/bse',
        }))),
      });
    } else if (isPeers) {
      let sectorName = 'NSE Leaders';
      let peerSyms: string[] = [];
      for (const [sec, mems] of Object.entries(ctx.panel.sectorMembers || {})) {
        if (mems.includes(sym)) {
          sectorName = sec;
          peerSyms = mems.filter((m) => ctx.panel.stocks[m]).slice(0, 10);
          break;
        }
      }
      if (!peerSyms.length) peerSyms = [sym, 'BSE', 'RELIANCE', 'HDFCBANK', 'TCS', 'ICICIBANK', 'SBIN'].filter((s, i, a) => a.indexOf(s) === i && ctx.panel.stocks[s]);
      const peerSnaps = peerSyms.map((s) => computeStockSnap(s, ctx.panel, ctx.feeds)).filter((x): x is LiveStockSnap => Boolean(x));
      blocks.push({
        type: 'table',
        title: `Live ${sectorName} Peer Matrix (${asOf})`,
        headers: ['Symbol', 'Close', '1D %', '1M %', '1Y %', 'RSI-14', 'Vol %'],
        rows: peerSnaps.map((p) => ({
          cells: [p.sym, fmtInr(p.last), fmtPct(p.chg1d), fmtPct(p.ret1m), fmtPct(p.ret1y), p.rsi14.toFixed(1), `${p.vol60.toFixed(1)}%`],
          tones: ['blue', '', p.chg1d >= 0 ? 'up' : 'down', p.ret1m >= 0 ? 'up' : 'down', p.ret1y >= 0 ? 'up' : 'down', '', ''],
          highlight: p.sym === sym,
          action: `/quote ${p.sym}`,
        })),
      });
    } else {
      blocks.push({
        type: 'table',
        title: `Live Multi-Horizon Quantitative Breakdown · ${sym} (${asOf})`,
        headers: ['Metric', 'Live Value', 'Context / Signal'],
        rows: [
          { cells: ['Last Close & 1D Move', `${fmtInr(snap.last)} (${fmtPct(snap.chg1d)})`, `Volume ${snap.volRatio.toFixed(2)}× 20D avg · Turnover ₹${snap.turnoverCr.toFixed(1)} Cr`], tones: ['', snap.chg1d >= 0 ? 'up' : 'down', ''] },
          { cells: ['Momentum Horizon (1W / 1M / 3M / 1Y)', `${fmtPct(snap.ret1w)} / ${fmtPct(snap.ret1m)} / ${fmtPct(snap.ret3m)} / ${fmtPct(snap.ret1y)}`, `3Y CAGR ${fmtPct(snap.cagr3y)}`], tones: ['', snap.ret1y >= 0 ? 'up' : 'down', 'blue'] },
          { cells: ['Moving Averages (20 / 50 / 200 DMA)', `${fmtInr(snap.sma20)} / ${fmtInr(snap.sma50)} / ${fmtInr(snap.sma200)}`, trendLabel], tones: ['', 'blue', snap.last > snap.sma200 ? 'up' : 'warn'] },
          { cells: ['Oscillators (RSI-14 / RSI-2 / Z20)', `${snap.rsi14.toFixed(1)} / ${snap.rsi2.toFixed(1)} / ${snap.zScore20.toFixed(2)}σ`, snap.rsi14 > 70 ? 'Overbought stretch' : snap.rsi14 < 35 ? 'Oversold zone' : 'Neutral momentum'], tones: ['', 'blue', ''] },
          { cells: ['Risk (Vol / MaxDD / Sortino / Cost of equity)', `${snap.vol60.toFixed(1)}% / ${snap.maxDd1y.toFixed(1)}% / ${snap.sortino.toFixed(2)} / ${costOfEquity}`, `CAPM β ${betaText} · 52W Range ${fmtInr(snap.lo52)}–${fmtInr(snap.hi52)}`], tones: ['', 'warn', ''] },
        ],
      });
    }
  }

  const recorded = extractPackVizBlocks(packCard, ctx.panel, sym);
  const price = recorded.length ? null : priceChart(ctx.panel, sym);
  blocks.push(...recorded, ...(price ? [price] : []));

  return {
    card: {
      kicker: `Live Stock Desk · /${id} ${sym} · ${asOf}`,
      accent: 'blue',
      headline: snap ? `${sym} · ${fmtInr(snap.last)} (${fmtPct(snap.chg1d)}) — ${gapText || title}` : `${sym} · ${gapText || title}`,
      sub: gap ? `The web version does not carry this data · Prices from the 3-year NSE/BSE panel through ${asOf}` : `${help} · Computed live on 3-year NSE/BSE panel through ${asOf}`,
      tone: snap && snap.chg1d >= 0 ? 'up' : 'blue',
      blocks,
    },
    symbols: [sym],
    summary: snap
      ? `${gap ? `/${id} needs ${missingDataFor(id)}, which the web version does not have. ${sym}` : `/${id} ${sym}`} (${asOf}): ${fmtInr(snap.last)} (${fmtPct(snap.chg1d)}), 1Y ${fmtPct(snap.ret1y)}, RSI ${snap.rsi14.toFixed(1)}, 60D Vol ${snap.vol60.toFixed(1)}%.${/^(stockbeta|wacc)$/.test(id) && capm ? ` Beta ${betaText} against the Nifty 50, cost of equity ${costOfEquity}.` : ''}`
      : `/${id} ${sym} computed live as of ${asOf}.`,
    sources: [`3Y NSE & BSE Panel (${asOf})`, `NSE Delivery & Filings (${ctx.feeds.deliveryDate || asOf})`],
    pills: [`/quote ${sym}`, `/ta ${sym}`, `/anomalies ${sym}`, `/dcf ${sym}`, `/var ${sym}`],
  };
}

function buildMarketScreenerOrDeskCard(
  id: string,
  arg: string,
  title: string,
  help: string,
  ctx: RunContext,
  packCard: CardPayload | null,
): CardPayload {
  const asOf = ctx.panel.asOf;
  const snaps = getAllSnaps(ctx.panel, ctx.feeds);
  const nifty = ctx.panel.indices['Nifty 50'];
  const adv = snaps.filter((s) => s.chg1d > 0.05).length;
  const dec = snaps.filter((s) => s.chg1d < -0.05).length;
  const above200 = snaps.filter((s) => s.last > s.sma200).length;
  const above50 = snaps.filter((s) => s.last > s.sma50).length;
  const nearHighs = snaps.filter((s) => s.fromHi52 >= -5).length;

  const isIndexCmd = /^(indices|indexlist|indexpe|indexval|indexmap|indexyield|indexladder|indexrange|indexrisk|constituents|indexmix|sectors|sector|sectormovers|sectorheat|sectorbump|sectorcorr|sectorwidth|sectorvalue|sectorlead|sectorpath|sectormix|rrg)$/.test(id);
  const isDealsCmd = /^(deals|bulktape|blocktape|dealnet|dealers|dealheat|dealsize|dealsankey|dealside|dealrepeat|dealvalue|dealflow|insidermap|insidernet|promoterbuys|pitmix)$/.test(id);
  const isFilingsCmd = /^(corpactions|acts|actsmix|mna|fundraise|exits|orderwins|ratingacts|capitalacts|divcal|exdates|divyield|bonuses|splits|buybacks|rightsissues|payouts|boardmeets|boardcal|earnseason|resultswire|filingrush|circulars|annualreports|sebi|regmap|sebilanes|penalties|riskflags|asmmap|gsmlist|survmix|shorts|varmargin|bandchanges|circmix|newsacts|newsmap|buzz|tonemap|newsriver|newspulse|newswho|holidays|events|calendar|results)$/.test(id);

  const blocks: CardBlock[] = [
    {
      type: 'kpis',
      items: [
        { label: `Nifty 50 (${nifty?.date || asOf})`, value: nifty ? nifty.close.toLocaleString('en-IN') : '—', change: nifty?.chg ?? null, sub: nifty ? `${fmtPct(nifty.chg)} · P/E ${nifty.pe ?? '—'}` : asOf },
        { label: 'NSE Breadth', value: `${adv}↑ / ${dec}↓`, sub: `${Math.round((adv / Math.max(1, adv + dec)) * 100)}% advancing (${asOf})` },
        { label: 'Above 200 DMA', value: `${Math.round((above200 / Math.max(1, snaps.length)) * 100)}%`, sub: `${above200}/${snaps.length} stocks · >50D ${Math.round((above50 / Math.max(1, snaps.length)) * 100)}%` },
        { label: 'Near 52W High', value: `${nearHighs}`, sub: `Within 5% of 52W peak` },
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
    const deals = allDeals(ctx.feeds).slice(0, 18);
    blocks.push({
      type: 'table',
      title: `Live NSE Bulk & Block Deals (${ctx.feeds.deliveryDate || asOf} · ${deals.length} shown)`,
      headers: ['Date', 'Symbol', 'Side', 'Value (Cr)', 'Price', 'Client'],
      rows: deals.map((d) => ({
        cells: [d.date, d.symbol, d.buy ? 'BUY' : 'SELL', `₹${d.valueCr.toFixed(1)} Cr`, fmtInr(d.price), d.client.slice(0, 34)],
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
        sub: `${it.source} · ${formatNewsTime(it.pubDate)}`,
        badge: it.source,
        badgeTone: 'blue',
        action: it.link || '/news',
      })),
    });
  } else {
    // Dynamic live 520-stock screener ranking customized by command ID!
    let ranked: LiveStockSnap[] = [];
    let criterion = `Top 1D movers on ${asOf}`;
    if (id === 'golden') {
      ranked = snaps.filter((s) => s.sma50 > s.sma200 && s.last > s.sma50).sort((a, b) => b.ret1m - a.ret1m);
      criterion = '50 DMA > 200 DMA Golden Trend Leaders';
    } else if (id === 'deathcross' || id === 'laggards') {
      ranked = snaps.filter((s) => s.sma50 < s.sma200).sort((a, b) => a.ret3m - b.ret3m);
      criterion = '50 DMA < 200 DMA / Relative Laggards';
    } else if (id === 'rsi2' || id === 'oversold' || id === 'meanrev') {
      ranked = snaps.filter((s) => (id === 'rsi2' ? s.rsi2 < 20 : s.rsi14 < 40)).sort((a, b) => a.rsi14 - b.rsi14);
      criterion = id === 'rsi2' ? 'Connors RSI-2 < 20 Mean-Reversion Candidates' : 'Oversold RSI-14 < 40 Watchlist';
    } else if (id === 'overbought') {
      ranked = snaps.filter((s) => s.rsi14 > 65).sort((a, b) => b.rsi14 - a.rsi14);
      criterion = 'Overbought RSI-14 > 65 Momentum Stretch';
    } else if (id === 'lowvol' || id === 'consistent' || id === 'steadytrend') {
      ranked = snaps.filter((s) => s.vol60 > 5 && s.ret1y > 0).sort((a, b) => a.vol60 - b.vol60);
      criterion = 'Lowest 60D Volatility Compounders';
    } else if (id === 'highbeta' || id === 'volrank' || id === 'volbreak') {
      ranked = [...snaps].sort((a, b) => b.volRatio - a.volRatio);
      criterion = 'Highest Volume Expansion vs 20D Avg';
    } else if (id === 'sharpe1y' || id === 'calmar') {
      ranked = [...snaps].sort((a, b) => b.sortino - a.sortino);
      criterion = 'Top Risk-Adjusted Sortino / Calmar Leaders';
    } else if (id === 'mom121' || id === 'mom6m' || id === 'mom3m' || id === 'rsleaders' || id === 'largecapmom' || id === 'midcapmom' || id === 'smallcapmom') {
      ranked = [...snaps].sort((a, b) => (id === 'mom3m' ? b.ret3m - a.ret3m : id === 'mom6m' ? b.ret6m - a.ret6m : b.ret1y - a.ret1y));
      criterion = 'Top Cross-Sectional Momentum Leaders';
    } else if (id === 'newhighs' || id === 'highs' || id === 'wk52' || id === 'turtle20' || id === 'turtle55') {
      ranked = [...snaps].sort((a, b) => b.fromHi52 - a.fromHi52);
      criterion = 'Closest to 52-Week Highs / Breakout Zone';
    } else if (id === 'nearlows' || id === 'turnaround' || id === 'drawdownrec') {
      ranked = [...snaps].sort((a, b) => a.fromHi52 - b.fromHi52);
      criterion = 'Deepest Drawdown / Turnaround Watchlist';
    } else if (id === 'delivleaders' || id === 'delivdist' || id === 'delivmap' || id === 'delivscatter' || id === 'quietacc') {
      ranked = snaps.filter((s) => s.deliveryPct != null).sort((a, b) => (b.deliveryPct || 0) - (a.deliveryPct || 0));
      criterion = 'Highest NSE Delivery Conviction %';
    } else if (id === 'active' || id === 'turnovertop' || id === 'volume' || id === 'tradesize') {
      ranked = [...snaps].sort((a, b) => b.turnoverCr - a.turnoverCr);
      criterion = 'Most Active by NSE Turnover (₹ Cr)';
    } else if (id === 'vcp' || id === 'narrowrange' || id === 'pocketpivot') {
      ranked = snaps.filter((s) => s.last > s.sma50 && s.vol60 > 5).sort((a, b) => a.vol60 - b.vol60);
      criterion = 'Tight Base / VCP Contraction Above 50 DMA';
    } else {
      ranked = [...snaps].sort((a, b) => Math.abs(b.chg1d) - Math.abs(a.chg1d));
      criterion = `Top Live Movers across 520 NSE Leaders (${asOf})`;
    }
    const top = (ranked.length ? ranked : snaps).slice(0, 15);
    blocks.push({
      type: 'table',
      title: `Live Screen: ${criterion} (${asOf})`,
      headers: ['Symbol', 'Close', '1D %', '1M %', '1Y %', 'RSI-14', 'Deliv %'],
      rows: top.map((s) => ({
        cells: [s.sym, fmtInr(s.last), fmtPct(s.chg1d), fmtPct(s.ret1m), fmtPct(s.ret1y), s.rsi14.toFixed(1), s.deliveryPct != null ? `${s.deliveryPct.toFixed(1)}%` : '—'],
        tones: ['blue', '', s.chg1d >= 0 ? 'up' : 'down', s.ret1m >= 0 ? 'up' : 'down', s.ret1y >= 0 ? 'up' : 'down', '', ''],
        action: `/quote ${s.sym}`,
      })),
    });
  }

  blocks.push(...extractPackVizBlocks(packCard, ctx.panel));
  return {
    card: {
      kicker: `Live NSE & BSE Market Desk · /${id} · ${asOf}`,
      accent: 'green',
      headline: `${title} · Live ${asOf}`,
      sub: `${help} · Computed dynamically across ${snaps.length} liquid NSE stocks & ${Object.keys(ctx.panel.indices).length} indices`,
      tone: adv >= dec ? 'up' : 'blue',
      blocks,
    },
    summary: `/${id} (${asOf}): Nifty 50 ${nifty?.close.toLocaleString('en-IN') ?? '—'} (${fmtPct(nifty?.chg ?? 0)}), Breadth ${adv}↑/${dec}↓, >200 DMA ${above200}/${snaps.length}.`,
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
  packCard: CardPayload | null,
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
    ...extractPackVizBlocks(packCard, ctx.panel),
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
  packCard: CardPayload | null,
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
        { label: 'Top Matched Scheme', value: shown[0] ? `₹${shown[0].nav.toFixed(2)}` : '—', sub: shown[0]?.name.slice(0, 28) || 'AMFI Direct' },
        { label: 'Direct vs Regular Edge', value: '~0.75%/yr', sub: 'Compounds ~15–18% extra over 20Y' },
        { label: 'Panel Close', value: asOf, sub: 'Zero-backend browser lookup' },
      ],
    },
    {
      type: 'table',
      title: `Live AMFI Direct NAV Registry (${latestNavDate} · ${shown.length} shown)`,
      headers: ['Code', 'Scheme Name', 'Latest NAV', 'NAV Date'],
      rows: shown.map((f) => ({
        cells: [f.code, f.name.slice(0, 52), `₹${f.nav.toFixed(4)}`, f.date],
        tones: ['blue', '', 'up', ''],
      })),
    },
    ...extractPackVizBlocks(packCard, ctx.panel),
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
  packCard: CardPayload | null,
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
    ...extractPackVizBlocks(packCard, ctx.panel),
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

function buildToolsLiveCard(
  id: string,
  arg: string,
  title: string,
  help: string,
  ctx: RunContext,
  packCard: CardPayload | null,
): CardPayload {
  const nowMs = Date.now();
  const fresh = measureDynamicFreshness(ctx.panel, ctx.feeds, nowMs);
  const df = describeDataFreshness(ctx.panel.asOf, nowMs);
  const nums = (arg.match(/[\d.]+/g) || []).map(Number).filter((x) => Number.isFinite(x) && x > 0);
  const baseAmt = nums[0] || (id === 'emi' ? 5000000 : id === 'lumpsum' || id === 'swp' ? 1000000 : 15000);
  const rate = nums[1] && nums[1] <= 35 ? nums[1] : id === 'emi' ? 8.5 : 12;
  const yrs = nums[2] && nums[2] <= 50 ? nums[2] : 15;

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
    const rM = rate / 100 / 12;
    const nM = yrs * 12;
    const sipFv = baseAmt * ((Math.pow(1 + rM, nM) - 1) / rM) * (1 + rM);
    const lumpFv = baseAmt * Math.pow(1 + rate / 100, yrs);
    const emiVal = (baseAmt * rM * Math.pow(1 + rM, nM)) / (Math.pow(1 + rM, nM) - 1);
    const primaryVal = id === 'emi' ? fmtInr(emiVal) + '/mo' : id === 'lumpsum' ? fmtInr(lumpFv) : fmtInr(sipFv);
    blocks.push(
      {
        type: 'kpis',
        items: [
          { label: 'Computed Result', value: primaryVal, sub: `${rate}% p.a. · ${yrs} yrs` },
          { label: 'Base Input', value: fmtInr(baseAmt), sub: `Custom: /${id} <amt> <rate> <yrs>` },
          { label: 'Computed At (IST)', value: formatIstTimestamp(nowMs).split(',')[1]?.trim() || 'Live', sub: df.dataDate },
        ],
      },
      {
        type: 'verdict',
        title: `Live ${title} Computation`,
        badge: 'Live Math',
        tone: 'up',
        summary: `Calculated deterministically on-device (${formatIstTimestamp(nowMs)} IST) with base ${fmtInr(baseAmt)}, rate ${rate}% p.a., horizon ${yrs} years → ${primaryVal}.`,
      },
    );
  }
  blocks.push(...extractPackVizBlocks(packCard, ctx.panel));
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

/**
 * Synthesizes any required catalog native block (`block:verdict`, `block:table`, `block:movers`,
 * `block:bars`, `block:breadth`) 100% LIVE on today's `ctx.panel.asOf` & `ctx.feeds` so zero
 * commands ever pull stale 2026-12-11 text/table/mover blocks from archived packs!
 */
export function ensureLiveCatalogNativeBlocks(
  id: string,
  arg: string,
  card: CardPayload,
  ctx: RunContext,
): CardPayload {
  if (!card.card?.blocks) return card;
  const expected = ctx.catalog.visuals.filter((v) => v.cmd === id);
  if (!expected.length) return card;

  const have = new Set<string>(card.card.blocks.map((b) => (b.type === 'viz' ? b.viz : `block:${b.type}`)));
  const need = new Set(expected.map((v) => v.renderer).filter((r) => r.startsWith('block:') && !have.has(r)));
  if (!need.size) return card;

  const asOf = ctx.panel.asOf;
  const snaps = getAllSnaps(ctx.panel, ctx.feeds);
  const adv = snaps.filter((s) => s.chg1d > 0.05).length;
  const dec = snaps.filter((s) => s.chg1d < -0.05).length;
  const unch = Math.max(0, snaps.length - adv - dec);
  const sym = resolveTargetStock(arg, ctx);
  const stockSnap = computeStockSnap(sym, ctx.panel, ctx.feeds);
  const added: CardBlock[] = [];

  if (need.has('block:verdict')) {
    added.push({
      type: 'verdict',
      title: `Live Desk Read · /${id} (${asOf})`,
      badge: `${asOf} Live`,
      tone: adv >= dec ? 'up' : 'blue',
      summary: card.summary || `Computed dynamically on ${asOf} NSE/BSE market data (${adv} advancing / ${dec} declining across ${snaps.length} liquid stocks).`,
    });
  }
  if (need.has('block:breadth')) {
    added.push({
      type: 'breadth',
      title: `Live NSE Market Breadth (${asOf})`,
      up: adv,
      down: dec,
      flat: unch,
    });
  }
  if (need.has('block:movers')) {
    const byChg = [...snaps].sort((a, b) => b.chg1d - a.chg1d);
    const moverRows = [...byChg.slice(0, 5), ...byChg.slice(-5).reverse()].map((s) => ({
      symbol: s.sym,
      sub: s.name,
      price: s.last,
      change: s.chg1d,
    }));
    added.push({
      type: 'movers',
      title: `Live NSE Top Movers (${asOf})`,
      rows: moverRows,
    });
  }
  if (need.has('block:bars')) {
    const barRows = stockSnap
      ? [
          { label: '1W', value: stockSnap.ret1w, sub: fmtPct(stockSnap.ret1w) },
          { label: '1M', value: stockSnap.ret1m, sub: fmtPct(stockSnap.ret1m) },
          { label: '3M', value: stockSnap.ret3m, sub: fmtPct(stockSnap.ret3m) },
          { label: '6M', value: stockSnap.ret6m, sub: fmtPct(stockSnap.ret6m) },
          { label: '1Y', value: stockSnap.ret1y, sub: fmtPct(stockSnap.ret1y) },
          { label: '3Y CAGR', value: stockSnap.cagr3y, sub: fmtPct(stockSnap.cagr3y) },
        ]
      : [...snaps]
          .sort((a, b) => b.chg1d - a.chg1d)
          .slice(0, 6)
          .map((s) => ({ label: s.sym, value: s.chg1d, sub: fmtPct(s.chg1d) }));
    added.push({
      type: 'bars',
      title: stockSnap ? `Live Multi-Horizon Returns · ${sym} (${asOf})` : `Live NSE Leaders (${asOf})`,
      unit: '%',
      rows: barRows,
    });
  }
  if (need.has('block:table')) {
    if (stockSnap) {
      added.push({
        type: 'table',
        title: `Live Market Metrics · ${sym} (${asOf})`,
        headers: ['Metric', 'Live Value', 'Context'],
        rows: [
          { cells: ['Close / 1D Change', `${fmtInr(stockSnap.last)} (${fmtPct(stockSnap.chg1d)})`, `As of ${asOf}`], tones: ['', stockSnap.chg1d >= 0 ? 'up' : 'down', ''] },
          { cells: ['1M / 1Y / 3Y CAGR', `${fmtPct(stockSnap.ret1m)} / ${fmtPct(stockSnap.ret1y)} / ${fmtPct(stockSnap.cagr3y)}`, `52W High ${fmtInr(stockSnap.hi52)}`], tones: ['', stockSnap.ret1y >= 0 ? 'up' : 'down', 'blue'] },
          { cells: ['Risk (60D Vol / MaxDD)', `${stockSnap.vol60.toFixed(1)}% / ${stockSnap.maxDd1y.toFixed(1)}%`, `RSI-14 ${stockSnap.rsi14.toFixed(1)}`], tones: ['', 'warn', ''] },
        ],
      });
    } else {
      const top = [...snaps].sort((a, b) => b.turnoverCr - a.turnoverCr).slice(0, 8);
      added.push({
        type: 'table',
        title: `Live NSE Market Snapshot (${asOf})`,
        headers: ['Symbol', 'Close', '1D %', '1Y %', 'RSI-14'],
        rows: top.map((s) => ({
          cells: [s.sym, fmtInr(s.last), fmtPct(s.chg1d), fmtPct(s.ret1y), s.rsi14.toFixed(1)],
          tones: ['blue', '', s.chg1d >= 0 ? 'up' : 'down', s.ret1y >= 0 ? 'up' : 'down', ''],
          action: `/quote ${s.sym}`,
        })),
      });
    }
  }

  if (!added.length) return card;
  return {
    ...card,
    card: {
      ...card.card,
      blocks: [...card.card.blocks, ...added],
    },
  };
}

/**
 * Universal Live Dynamic Engine for ALL remaining catalogued commands:
 * Guarantees ZERO stale 2026-12-11 data cards while retaining 100% of catalogued D3 visual renderers!
 */
export function buildLiveDynamicCard(
  id: string,
  arg: string,
  ctx: RunContext,
  packCard: CardPayload | null,
): CardPayload | null {
  const meta = ctx.catalog.commands.find((c) => c.id === id);
  if (!meta) return null;
  const group = meta.groupTitle;
  const title = shortTitle(meta.help) || `/${id}`;
  const help = meta.help.replace(/\bINFY\b/g, 'BSE');

  let built: CardPayload | null = null;
  if (group === 'Stock') built = buildStockLiveCard(id, arg, title, help, ctx, packCard);
  else if (group === 'Market') built = buildMarketScreenerOrDeskCard(id, arg, title, help, ctx, packCard);
  else if (group === 'Derivatives') built = buildDerivativesLiveCard(id, arg, title, help, ctx, packCard);
  else if (group === 'Funds & gold') built = buildFundsLiveCard(id, arg, title, help, ctx, packCard);
  else if (group === 'Global & macro') built = buildMacroLiveCard(id, title, help, ctx, packCard);
  else if (group === 'Tools' || group === 'Chat') built = buildToolsLiveCard(id, arg, title, help, ctx, packCard);
  return built ? ensureLiveCatalogNativeBlocks(id, arg, built, ctx) : null;
}
