import type { AlgoDirection, AlgoSpec } from '../../core/algoLibrary';
import { ALGO_BY_ID, ALGO_FAMILY_MAP, ALGO_LIBRARY } from '../../core/algoLibrary';
import type { MarketAnomalyScanReport } from '../../core/algoRouter';
import {
  buildAlgoContext,
  getAlgoCatalogSummary,
  getPanelSeriesViews,
  getSingleSeriesView,
  matchAlgos,
  pickAcrossKinds,
  runMarketAnomalyScan,
  runSingleAlgoScan,
  runStockFullAnomalyProfile,
  selectAlgosForQuery,
  STANDARD_SCAN,
} from '../../core/algoRouter';
import { viewUpTo } from '../../core/algoMath';
import { SESSIONS_AFTER, passesByChance, signalRecord, withoutJumps, type SignalRecord } from '../../core/signalRecord';
import { stocksIn } from '../../core/stockLookup';
import type { CardBlock, CardPayload, CardRow, MoverRow } from '../../types';
import { inr, pct, r2, toneOf } from '../format';
import { isFund, loadHistory, niceDate, type DataCtx } from '../kit';
import { priceOnlyCard } from '../plainCards';
import type { RunContext } from '../terminalEngine';
import { aceCard } from './anomalyAce';
import { findCard } from './anomalyFind';
import { count } from './anomalyParts';
import { screenCard, screensCard, strategiesCard } from './anomalyScreens';

/** Answers the commands this desk has rebuilt. Null hands the command on to the older code. */
export async function anomalyDesk(id: string, arg: string, ctx: RunContext): Promise<CardPayload | null> {
  switch (id) {
    case 'anomalies':
    case 'anomaly':
    case 'scan':
    case 'detect':
      return anomaliesCard(arg, ctx);
    case 'algos':
    case 'algo':
      return algosCard(arg, ctx);
    case 'runalgo':
      return runAlgoCard(arg, ctx);
    case 'screen':
      return screenCard(arg, ctx);
    case 'strategies':
      return strategiesCard(arg, ctx);
    case 'screens':
      return screensCard(arg);
    case 'find':
      return findCard(arg, ctx);
    case 'ace':
      return aceCard();
    default:
      return null;
  }
}

// ─── Words shared by these cards ────────────────────────────────────────────

const READ_AS: Record<AlgoDirection, { word: string; tone: 'up' | 'down' | '' }> = {
  bullish: { word: 'Rise', tone: 'up' },
  bearish: { word: 'Fall', tone: 'down' },
  neutral: { word: 'Neither', tone: '' },
};
const times = (v: number | null) => (v == null ? '' : `${v.toFixed(1)}× usual volume`);

/** "3 usually read as a rise, 1 as a fall". Leaves out what is zero. */
const sides = (up: number, down: number, rest = 0) =>
  [[up, 'as a rise'], [down, 'as a fall'], [rest, 'as neither']]
    .filter(([n]) => n)
    .map(([n, how], i) => `${n} ${i ? '' : 'usually read '}${how}`)
    .join(', ');

// ─── /anomalies ─────────────────────────────────────────────────────────────

interface Target {
  sym?: string;
  /** An index whose member stocks are to be scanned */
  index?: string;
  /** What is left to look for among the detectors */
  words: string;
}

/**
 * A stock, an index or neither in "TATASTEEL", "500325", "state bank of india", "bank nifty" or "volatility squeeze". Words the
 * detectors use come first, as some funds and small companies have such words for a name.
 */
function targetOf(arg: string, ctx: RunContext): Target {
  const words = arg.trim();
  if (!words) return { words };
  const code = words.toUpperCase();
  if (ctx.panel.stocks[code] || ctx.universe?.bySymbol.has(code)) {
    const known = matchAlgos(words);
    if (!(isFund(code, ctx) && known.algos.length && !known.unknown.length)) return { sym: code, words: '' };
  }
  const known = matchAlgos(words);
  if (known.algos.length && !known.unknown.length) return { words };
  const { symbols, indices } = stocksIn(words, ctx);
  if (symbols.length) return { sym: symbols[0], words: '' };
  if (indices.length && membersOf(indices[0], ctx)) return { index: indices[0], words: '' };
  return { words };
}

const membersOf = (index: string, ctx: DataCtx) => ctx.panel.indexMembers?.[index] || ctx.panel.sectorMembers?.[index];

async function anomaliesCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const { sym, index, words } = targetOf(arg, ctx);
  if (sym) return profileCard(sym, ctx);
  const { algos, mode, rationale, unknown } = selectAlgosForQuery(words, ctx.panel, ctx.feeds, ctx.universe);
  if (mode === 'standard' && unknown.length) {
    return { error: `No stock, index or detector goes by ${unknown.map((w) => `"${w}"`).join(', ')}.`, fix: 'Type /anomalies for the market, /anomalies SBIN for one stock, or /anomalies volatility squeeze for a kind of signal.' };
  }
  const report = runMarketAnomalyScan(algos.map((a) => a.id), ctx.panel, ctx.feeds, ctx.universe, {
    selectionMode: mode,
    selectionRationale: rationale,
    only: index ? new Set(membersOf(index, ctx)) : undefined,
  });
  return buildMarketAnomalyCard(report, { among: index, words });
}

/** The card of a scan over many stocks. `llmModelName` is the AI model that chose the detectors, if one did. */
export function buildMarketAnomalyCard(report: MarketAnomalyScanReport, opts?: { among?: string; words?: string; llmModelName?: string }): CardPayload {
  const { stockHits, algoStats, regime } = report;
  const day = niceDate(report.asOf);
  const whose = opts?.among ? `${opts.among} stocks` : 'leading NSE stocks';
  const up = stockHits.reduce((a, s) => a + s.bullishCount, 0);
  const down = stockHits.reduce((a, s) => a + s.bearishCount, 0);
  const first = stockHits.slice(0, 10);
  const placed = stockHits.filter((s) => s.volTimes != null).slice(0, 24);
  const chosen = opts?.llmModelName && report.selectionMode === 'llm' ? `Chosen by ${opts.llmModelName}: ${report.selectionRationale}` : report.selectionRationale;
  const blocks: CardBlock[] = [{ type: 'note', text: chosen }];
  if (first.length) {
    blocks.push(
      {
        type: 'movers',
        title: first.length < stockHits.length ? `The first ${first.length} of ${stockHits.length}, most kinds of signal first` : 'Stocks with a signal, most kinds of signal first',
        rows: first.map((s): MoverRow => ({
          symbol: s.sym,
          sub: [s.algoCount === 1 ? s.hits[0].algoName : `${count(s.algoCount, 'signal')}: ${s.hits.slice(0, 2).map((h) => h.algoName).join('; ')}`, times(s.volTimes)].filter(Boolean).join(' · '),
          price: s.close,
          change: r2(s.dayChgPct),
          spark: s.spark,
        })),
      },
      {
        type: 'viz',
        viz: 'scatter',
        height: 250,
        data: {
          xLabel: 'Move on the day (%)',
          yLabel: 'Volume ÷ its 20-day average',
          xUnit: '%',
          yUnit: '×',
          xShort: 'Move',
          yShort: 'Volume',
          xZero: true,
          refs: [{ axis: 'y', value: 1, label: 'usual volume' }],
          legend: [['More signals of a rise', 'green'], ['More of a fall', 'red'], ['Even', 'blue']],
          points: placed.map((s) => ({
            label: s.sym,
            x: r2(s.dayChgPct),
            y: r2(s.volTimes!),
            size: s.algoCount,
            color: s.bias === 'bullish' ? 'green' : s.bias === 'bearish' ? 'red' : 'blue',
            note: count(s.algoCount, 'signal'),
          })),
        },
        caption: `How far each one moved and how heavy its volume was on ${day}. High and far from the middle: a large move with real volume behind it.`,
      },
    );
  }
  blocks.push(
    {
      type: 'table',
      title: `The ${algoStats.length} ${algoStats.length === 1 ? 'detector' : 'detectors'} that ran. Tap one for how often it was right`,
      headers: ['Detector', 'Stocks', 'Strongest', 'Read as'],
      rows: algoStats.map((s) => ({
        cells: [s.algo.name, `${s.hitCount} of ${s.checked}`, s.topSym ? `${s.topSym} ${s.topMetric}` : '—', READ_AS[s.algo.direction].word],
        tones: ['', s.hitCount ? '' : 'muted', '', READ_AS[s.algo.direction].tone],
        action: `/runalgo ${s.algo.id}`,
      })),
    },
    { type: 'note', text: 'A signal means the stock did something unusual for itself. It does not say why, or what comes next.' },
  );
  const headline = first.length
    ? `${stockHits.length} of ${report.scannedStocks} ${whose} ${report.selectionMode === 'standard' ? 'did something unusual' : opts?.words ? `show a signal for "${opts.words}"` : 'set off one or more of these detectors'} on ${day}`
    : `None of ${report.scannedStocks} ${whose} set off ${opts?.words ? `the detectors for "${opts.words}"` : 'these detectors'} on ${day}`;
  return {
    card: {
      kicker: `Market scan · ${report.algosRun.length} of ${ALGO_LIBRARY.length} detectors`,
      accent: regime.tone === 'down' ? 'red' : regime.tone === 'up' ? 'green' : 'blue',
      headline,
      sub: first.length ? `${up + down ? `${count(up + down, 'signal')} with a direction: ${sides(up, down)}` : 'These signals have no direction'}. ${regime.label} that day` : `${regime.label} that day`,
      tone: 'blue',
      blocks,
    },
    summary: `${headline}. ${ALGO_LIBRARY.length}-Algo Anomaly Scan: ran ${report.algosRun.length} detectors over ${report.scannedStocks} NSE stocks and found ${count(report.totalHits, 'signal')}${first.length ? `, led by ${first.slice(0, 4).map((s) => s.sym).join(', ')}` : ''}. ${chosen}`,
    sources: [`NSE closes, volume and delivery (${report.asOf})`],
    pills: [first[0] ? `/anomalies ${first[0].sym}` : '/breadth', '/anomalies high delivery', '/anomalies volatility squeeze', '/anomalies new high', '/algos'],
    nothingToday: !first.length,
  };
}

/** Every detector on one stock. */
async function profileCard(sym: string, ctx: RunContext): Promise<CardPayload> {
  await loadHistory(sym, ctx);
  const p = runStockFullAnomalyProfile(sym, ctx.panel, ctx.feeds, ctx.universe);
  if (!p) return priceOnlyCard(sym, ctx);
  const day = niceDate(p.date);
  const shown = p.hits.slice(0, 14);
  const blocks: CardBlock[] = [];
  if (p.checkable < p.totalAlgosEvaluated) {
    blocks.push({ type: 'note', text: `${p.totalAlgosEvaluated - p.checkable} detectors need more than the ${p.sessions} sessions of prices held for ${sym}, so they were left out.` });
  }
  if (p.hits.length) {
    blocks.push(
      {
        type: 'rows',
        title: shown.length < p.hits.length ? `The strongest ${shown.length} of ${p.hits.length}` : 'What they found, strongest first',
        rows: shown.map((h): CardRow => ({
          title: h.algoName,
          sub: h.reason,
          value: h.metric.length <= 14 ? h.metric : undefined,
          badge: READ_AS[h.direction].word,
          badgeTone: READ_AS[h.direction].tone || 'blue',
          action: `/runalgo ${h.algoId} ${sym}`,
        })),
      },
      {
        type: 'table',
        title: 'By kind of check',
        headers: ['Kind', 'Found', 'Detectors run'],
        rows: p.byFamily.map((f) => ({ cells: [f.short, `${f.count}`, `${f.total}`], action: `/algos ${f.short}` })),
      },
    );
  }
  blocks.push({ type: 'note', text: 'Many detectors look at the same thing over different periods, so count the kinds, not the number. A few go off on most days for most stocks.' });
  const headline = p.hits.length ? `${p.hits.length} of ${p.checkable} detectors found something unusual in ${sym}` : `None of ${p.checkable} detectors found anything unusual in ${sym}`;
  return {
    card: {
      kicker: `${p.name} · every detector`,
      accent: p.bias === 'bullish' ? 'green' : p.bias === 'bearish' ? 'red' : 'blue',
      headline,
      sub: `${inr(p.close)} (${pct(p.dayChgPct, 2)}) on ${day}${p.hits.length ? `. Of the ${p.hits.length}, ${sides(p.bullishCount, p.bearishCount, p.neutralCount)}` : ''}`,
      tone: toneOf(p.dayChgPct),
      blocks,
    },
    summary: `${headline} at its close of ${day} (${inr(p.close)}, ${pct(p.dayChgPct, 2)})${p.hits.length ? `: ${sides(p.bullishCount, p.bearishCount, p.neutralCount)}` : ''}.${p.hits[0] ? ` Strongest: ${p.hits[0].algoName} (${p.hits[0].metric}).` : ''}`,
    sources: [`NSE closes, volume and delivery (${p.date})`],
    pills: [`/ta ${sym}`, `/chart ${sym}`, `/news ${sym}`, '/anomalies', '/algos'],
    symbols: [sym],
    _dataDate: p.date,
  };
}

// ─── /algos ─────────────────────────────────────────────────────────────────

const WHOLE_LIBRARY = /^(?:catalog(?:ue)?|list|all|library|lab|families|browse)?$/i;

async function algosCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const query = arg.trim();
  if (WHOLE_LIBRARY.test(query)) return libraryCard();
  const { sym } = targetOf(query, ctx);
  if (sym) return profileCard(sym, ctx);
  const { algos, unknown, family } = matchAlgos(query);
  const missing = unknown.map((w) => `"${w}"`).join(', ');
  if (!algos.length) {
    return { error: `No detector or stock goes by ${missing || `"${query}"`}.`, fix: 'Try /algos volume, /algos rsi divergence or /algos for the whole list.' };
  }
  const shown = family ? pickAcrossKinds(algos, query, 30) : algos.slice(0, 20);
  const headline = family ? `${algos.length} detectors: ${family.title.toLowerCase()}` : `${count(algos.length, 'detector')} ${algos.length === 1 ? 'fits' : 'fit'} "${query}"`;
  return {
    card: {
      kicker: `Detectors · ${algos.length} of ${ALGO_LIBRARY.length}`,
      accent: 'blue',
      headline,
      sub: family ? family.summary : 'Tap one to run it on the leading stocks and see how often it was right',
      blocks: [
        ...(missing ? [{ type: 'note' as const, text: `No detector goes by ${missing}. These fit the rest of your words.` }] : []),
        {
          type: 'table',
          title: shown.length < algos.length ? `${shown.length} of them${family ? ', each kind once before other windows' : ', closest first'}` : null,
          headers: ['Detector', 'Rule', 'Read as'],
          rows: shown.map((a) => ({ cells: [a.name, a.formula, READ_AS[a.direction].word], tones: ['', '', READ_AS[a.direction].tone], action: `/runalgo ${a.id}` })),
        },
      ],
    },
    summary: `${headline}. ${shown.slice(0, 3).map((a) => a.name).join('; ')}.`,
    sources: ['Detector library'],
    pills: [`/anomalies ${query}`, `/runalgo ${shown[0].id}`, '/algos', '/anomalies'],
  };
}

function libraryCard(): CardPayload {
  const { total, byFamily } = getAlgoCatalogSummary();
  return {
    card: {
      kicker: 'Detector library',
      accent: 'blue',
      headline: `${total} detectors in ${byFamily.length} families`,
      sub: 'Each is one rule on closing prices, volume, delivery or the Nifty 50, worked out in your browser',
      blocks: [
        {
          type: 'rows',
          title: 'Tap a family to see its detectors',
          rows: byFamily.map((f) => ({ title: f.title, sub: f.summary, value: `${f.count}`, action: `/algos ${f.short}` })),
        },
        { type: 'note', text: `Most rules come with several windows, such as 20, 60 and 120 sessions, and each window counts as one detector. /anomalies runs ${STANDARD_SCAN.length} of them over the leading stocks; /anomalies with a stock runs every one on it.` },
      ],
    },
    summary: `${total} detectors in ${byFamily.length} families: ${byFamily.map((f) => `${f.title} (${f.count})`).join(', ')}.`,
    sources: ['Detector library'],
    pills: ['/anomalies', '/algos volume', '/algos momentum', '/runalgo golden cross', '/strategies'],
  };
}

// ─── /runalgo ───────────────────────────────────────────────────────────────

/** The stock in "cusum SBIN", "golden cross tata steel" or "SBIN rsi": the longest run of words at either end that names one. */
function splitStock(arg: string, ctx: RunContext): { words: string; sym?: string; unknown?: string } {
  const all = arg.trim().split(/\s+/).filter(Boolean);
  const named = (text: string) => {
    const found = stocksIn(text, ctx);
    return found.symbols.length === 1 && !found.unknown.length && !found.indices.length ? found.symbols[0] : undefined;
  };
  const whole = matchAlgos(arg);
  if (whole.algos.length && !whole.unknown.length) return { words: arg };
  for (let size = all.length - 1; size > 0; size--) {
    for (const [stock, words] of [[all.slice(-size), all.slice(0, -size)], [all.slice(0, size), all.slice(size)]]) {
      const sym = matchAlgos(words.join(' ')).algos.length && !matchAlgos(words.join(' ')).unknown.length ? named(stock.join(' ')) : undefined;
      if (sym) return { words: words.join(' '), sym };
    }
  }
  return { words: arg, unknown: whole.unknown.join(' ') };
}

async function runAlgoCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  if (!arg.trim()) return pickDetectorCard();
  const { words, sym, unknown } = splitStock(arg, ctx);
  const { algos } = matchAlgos(words);
  if (!algos.length) {
    const { symbols } = stocksIn(arg, ctx);
    return symbols.length
      ? { error: `${symbols[0]} is a stock. Which detector should run on it?`, fix: `For example /runalgo cusum ${symbols[0]}, or /anomalies ${symbols[0]} to run all ${ALGO_LIBRARY.length}.` }
      : { error: `No detector goes by "${arg.trim()}".`, fix: 'Try /runalgo golden cross, /runalgo cusum SBIN or /algos for the whole list.' };
  }
  const kinds = pickAcrossKinds(algos, words, 6);
  if (sym) return detectorOnStockCard(kinds, sym, ctx);
  return detectorCard(kinds[0], kinds.slice(1), algos.length, unknown || '', ctx);
}

function pickDetectorCard(): CardPayload {
  return {
    card: {
      kicker: 'Run one detector',
      accent: 'blue',
      headline: 'Name a detector, and a stock if you want one',
      sub: 'For example /runalgo golden cross, or /runalgo cusum SBIN',
      blocks: [
        {
          type: 'rows',
          title: 'The ones in the standard market scan',
          rows: STANDARD_SCAN.map((id) => ALGO_BY_ID.get(id)!).map((a) => ({ title: a.name, sub: a.formula, badge: READ_AS[a.direction].word, badgeTone: READ_AS[a.direction].tone || 'blue', action: `/runalgo ${a.id}` })),
        },
      ],
    },
    summary: `Name one of the ${ALGO_LIBRARY.length} detectors, for example /runalgo golden cross or /runalgo cusum SBIN. /algos lists them all.`,
    sources: ['Detector library'],
    pills: ['/runalgo golden cross', '/runalgo cusum SBIN', '/algos', '/anomalies'],
  };
}

const ruleBlock = (algo: AlgoSpec): CardBlock => ({
  type: 'verdict',
  title: 'The rule',
  badge: algo.direction === 'neutral' ? 'No direction' : `Usually read as a ${READ_AS[algo.direction].word.toLowerCase()}`,
  tone: READ_AS[algo.direction].tone || 'blue',
  summary: `${algo.formula}. ${algo.description}`,
});

/** One detector over the leading stocks, with what came after its past signals. */
async function detectorCard(algo: AlgoSpec, others: AlgoSpec[], matching: number, unknown: string, ctx: RunContext): Promise<CardPayload> {
  const scan = runSingleAlgoScan(algo.id, ctx.panel, ctx.feeds, ctx.universe)!;
  const views = withoutJumps(getPanelSeriesViews(ctx.panel, ctx.feeds, ctx.universe).values(), ctx.panel);
  const algoCtx = buildAlgoContext(ctx.panel, ctx.feeds);
  const record = await signalRecord(algo, views, algoCtx);
  const day = niceDate(scan.asOf);
  const { hits, checked } = scan;
  const ranked = hits.some((h) => h.result.score !== hits[0].result.score);
  const blocks: CardBlock[] = [];
  if (unknown) blocks.push({ type: 'note', text: `No detector or stock goes by "${unknown}". This is the closest fit to the rest of your words.` });
  blocks.push(ruleBlock(algo));
  if (hits.length) {
    blocks.push({
      type: 'movers',
      title: `${hits.length > 8 ? `The first 8 of ${hits.length}, ` : ''}${ranked ? 'strongest' : 'most traded'} first`.replace(/^./, (c) => c.toUpperCase()),
      rows: hits.slice(0, 8).map((h) => ({ symbol: h.sym, sub: h.result.metric, price: h.close, change: r2(h.dayChgPct), spark: h.spark })),
    });
    if (hits.length > 8) blocks.push({ type: 'note', text: `Also: ${hits.slice(8, 40).map((h) => h.sym).join(', ')}${hits.length > 40 ? ` and ${hits.length - 40} more` : ''}.` });
  }
  if (algo.chanceCheck) {
    const luck = passesByChance(algo, views.filter((v) => v.close.length >= algo.needs), algoCtx);
    const shown = luck >= 10 ? Math.round(luck).toString() : luck.toFixed(1).replace(/\.0$/, '');
    blocks.push({
      type: 'note',
      text: `By luck alone: with each stock's days put in a random order, about ${shown} of these ${checked} would pass. ${hits.length} did, ${hits.length > 2 * Math.max(luck, 1) ? 'clearly more than that' : 'so this says little about any one of them'}.`,
    });
  }
  blocks.push(...recordBlocks(algo, record, ctx));
  if (others.length) {
    blocks.push({ type: 'rows', title: `Your words also fit ${matching - 1} ${matching === 2 ? 'other' : 'others'}`, rows: others.slice(0, 4).map((a) => ({ title: a.name, sub: a.formula, badge: READ_AS[a.direction].word, badgeTone: READ_AS[a.direction].tone || 'blue', action: `/runalgo ${a.id}` })) });
  }
  const headline = hits.length ? `${hits.length} of ${checked} stocks on ${day}: ${algo.name}` : `No stock of ${checked} on ${day}: ${algo.name}`;
  return {
    card: {
      kicker: `Detector · ${algo.id}`,
      accent: algo.direction === 'bullish' ? 'green' : algo.direction === 'bearish' ? 'red' : 'blue',
      headline,
      sub: `${ALGO_FAMILY_MAP[algo.family].title} · leading NSE stocks${checked < scan.scannedStocks ? `, without ${scan.scannedStocks - checked} that have too short a history` : ''}`,
      blocks,
    },
    summary: `${headline}.${hits.length ? ` First: ${hits.slice(0, 5).map((h) => `${h.sym} (${h.result.metric})`).join(', ')}.` : ''}${record ? ` ${recordWords(record)}` : ''}`,
    sources: [`NSE closes and volume (${scan.asOf})`],
    pills: [...(hits[0] ? [`/runalgo ${algo.id} ${hits[0].sym}`, `/anomalies ${hits[0].sym}`] : []), ...others.slice(0, 1).map((a) => `/runalgo ${a.id}`), `/algos ${ALGO_FAMILY_MAP[algo.family].short}`, '/anomalies'],
    nothingToday: !hits.length,
  };
}

const share = (v: number) => `${v.toFixed(1)}%`;

function recordWords(r: SignalRecord): string {
  const gap = r.signals.beat - r.anyDay.beat;
  return `After ${count(r.signals.days, 'past signal')}, the stock beat the Nifty 50 over the next ${SESSIONS_AFTER} sessions ${share(r.signals.beat)} of the time, against ${share(r.anyDay.beat)} after any day${Math.abs(gap) < 0.05 ? '' : ` (${Math.abs(gap).toFixed(1)} points ${gap > 0 ? 'more' : 'less'})`}.`;
}

/** "How often did this signal work?": what came after it, next to what came after any other day. */
function recordBlocks(algo: AlgoSpec, r: SignalRecord | null, ctx: RunContext): CardBlock[] {
  const title = `How often was it right? The ${SESSIONS_AFTER} sessions after`;
  if (!r) {
    const why = algo.lastSessionOnly
      ? `Only the last session's ${algo.lastSessionOnly} are held, so there is no past to check this rule against.`
      : ctx.panel.indices['Nifty 50']?.series
        ? 'It has not gone off once in the days checked, so there is nothing to compare.'
        : 'The Nifty 50 history needed for the comparison is not loaded.';
    return [{ type: 'note', text: why }];
  }
  return [
    {
      type: 'table',
      title,
      headers: ['', 'After this signal', 'After any day'],
      rows: [
        { cells: ['Stock beat the Nifty 50', share(r.signals.beat), share(r.anyDay.beat)], highlight: true },
        { cells: ['Middle result against it', pct(r.signals.median, 2), pct(r.anyDay.median, 2)], tones: ['', toneOf(r.signals.median), toneOf(r.anyDay.median)] },
        { cells: ['Times counted', r.signals.days.toLocaleString('en-IN'), r.anyDay.days.toLocaleString('en-IN')] },
      ],
    },
    {
      type: 'note',
      text: `${
        r.clear
          ? `The gap is wider than luck usually makes it. With ${ALGO_LIBRARY.length} detectors to look at, some will show such a gap by luck.`
          : r.signals.days < 30
            ? 'There are too few signals to say anything.'
            : 'The gap is small enough to be luck: this signal has told little about what came next.'
      } Checked ${niceDate(r.from)} to ${niceDate(r.to)}${r.everyDay ? '' : ', on a part of the days spread evenly'}, each time with the closes up to that day only. It uses today's list of leading stocks, which leaves out those that did badly enough to drop off it.`,
    },
  ];
}

const PAST_YEAR = 250;

/** The days of the last `PAST_YEAR` sessions on which a detector went off for a stock, newest first. */
function pastSignals(algo: AlgoSpec, sym: string, ctx: RunContext): string[] {
  const sv = getSingleSeriesView(sym, ctx.panel, ctx.feeds, ctx.universe)!;
  const algoCtx = buildAlgoContext(ctx.panel, ctx.feeds);
  const out: string[] = [];
  for (let n = sv.close.length - 1; n >= algo.needs && n > sv.close.length - PAST_YEAR; n--) {
    if (algo.evaluate(viewUpTo(sv, n, algo.wholeHistory ? undefined : algo.needs), algoCtx).triggered) out.push(sv.dates[n - 1]);
  }
  return out;
}

/** The detectors that fit some words, on one stock. */
async function detectorOnStockCard(algos: AlgoSpec[], sym: string, ctx: RunContext): Promise<CardPayload> {
  await loadHistory(sym, ctx);
  const sv = getSingleSeriesView(sym, ctx.panel, ctx.feeds, ctx.universe);
  if (!sv) return priceOnlyCard(sym, ctx);
  const algoCtx = buildAlgoContext(ctx.panel, ctx.feeds);
  const results = algos.map((algo) => ({ algo, able: sv.close.length >= algo.needs, res: algo.evaluate(sv, algoCtx) }));
  // The one asked for is the first; when several fit the words, one that went off is more useful to show.
  const main = results.find((r) => r.res.triggered) || results[0];
  const { algo, res } = main;
  const date = sv.dates[sv.dates.length - 1];
  const day = niceDate(date);
  const past = main.able && !algo.lastSessionOnly ? pastSignals(algo, sym, ctx) : [];
  const says = res.triggered ? res.reason : main.able ? `Its figures do not meet the rule on ${day}.` : `The rule needs ${algo.needs} sessions of prices, and ${sv.close.length} are held for ${sym}.`;
  const sessions = Math.min(PAST_YEAR, sv.close.length - algo.needs + 1);
  const record = algo.lastSessionOnly
    ? `Only the last session's ${algo.lastSessionOnly} are held, so its past signals cannot be shown.`
    : !main.able
      ? ''
      : past.length
        ? `Before that it went off on ${past.length} of the ${sessions - 1} sessions checked, last on ${niceDate(past[0])}.`
        : `It did not go off on any of the ${sessions - 1} sessions before that.`;
  const headline = `${sym} ${res.triggered ? 'sets off' : main.able ? 'does not set off' : 'is too new for'} this detector: ${algo.name}`;
  const rest = results.filter((r) => r !== main);
  return {
    card: {
      kicker: `${sv.name} · ${algo.id}`,
      accent: res.triggered ? (READ_AS[res.direction ?? algo.direction].tone === 'down' ? 'red' : 'green') : 'blue',
      headline,
      sub: `${inr(sv.lastClose)} (${pct(sv.dayChgPct, 2)}) on ${day}${res.triggered ? ` · ${res.metric}` : ''}`,
      tone: toneOf(sv.dayChgPct),
      blocks: [
        { type: 'verdict', title: res.triggered ? res.metric : main.able ? 'Not met' : 'Too little history', badge: res.triggered ? READ_AS[res.direction ?? algo.direction].word : 'No signal', tone: res.triggered ? READ_AS[res.direction ?? algo.direction].tone || 'blue' : 'blue', summary: `${says} ${record}`.trim() },
        ruleBlock(algo),
        ...(rest.length
          ? [{
              type: 'rows' as const,
              title: 'Others that fit your words',
              rows: rest.map((r): CardRow => ({ title: r.algo.name, sub: r.res.triggered ? r.res.reason : r.able ? 'Not met' : 'Too little history', badge: r.res.triggered ? 'Signal' : 'No signal', badgeTone: r.res.triggered ? 'warn' : '', action: `/runalgo ${r.algo.id} ${sym}` })),
            }]
          : []),
      ],
    },
    summary: `${headline}. ${says} ${record}`.trim(),
    sources: [`NSE closes and volume (${date})`],
    pills: [`/runalgo ${algo.id}`, `/anomalies ${sym}`, `/ta ${sym}`, '/algos'],
    symbols: [sym],
    _dataDate: date,
  };
}
