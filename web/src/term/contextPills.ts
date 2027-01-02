import { ALGO_COUNT } from '../core/algoCount';
import type { OntologySeed } from '../types';
import type { StockOntology } from '../core/stockOntology';
import type { ConversationContext } from '../state/conversationContext';

/** Commands that compute from a stock's daily closes, so they have nothing to say about one without them. */
const NEEDS_HISTORY = /^(ta|chart|rsi|macd|drawdown|var|fib|levels|mtf|volatility|volcone|stockbeta|seasonality|monthheat|yearpath|trendage|sortino|why|scorecard|dcf|fscore|deepcompare|compare|pairs|anomal(y|ies)|algo|peers|delivery|breakeven|health)$/i;

/** Questions about a company's profits or its sector peers, which a fund has none of. */
const COMPANY_ONLY = /^(dcf|fscore)$/i;

/**
 * Follow-up suggestions under an answer. People ask questions; they do not think in commands. So the row is a small
 * mix, in this order, and never more than [limit]:
 *   1. a paused plan to resume and the way back, if there is one
 *   2. at most two of the answer's own next views
 *   3. the news question about what is on screen ("Latest news on HDFC Bank")
 *   4. one or two deeper looks at it (worth, health, a peer comparison …), skipping what was just run
 *   5. one thing the news feed is talking about right now
 *   6. the market overview, only if there is still room
 * Commands stay underneath as what a tap runs; [pillLabel] shows them in plain words.
 */
export function buildContextPills(opts: {
  cardPills?: string[];
  entities: OntologySeed[];
  ontology: StockOntology;
  context: ConversationContext;
  lastCommand?: string;
  /** Questions from the news feed (see trending.ts). */
  trending?: { ask: string; symbol?: string }[];
  /** The answer was about something else (a web answer on a rate, say): do not fall back to the last stock on screen. */
  freshTopic?: boolean;
  /** The question this answer is for: never offered back as the next one. */
  justAsked?: string;
  /** False when a stock is known to have too few closes for any analysis. */
  hasHistory?: (sym: string) => boolean | null;
  /** True for an index, gold or cash fund, which has no profits to value. */
  isFund?: (sym: string) => boolean;
  limit?: number;
}): string[] {
  const { cardPills = [], entities, ontology, context, lastCommand = '', trending = [], freshTopic = false, justAsked = '', hasHistory, isFund, limit = 5 } = opts;
  const askKey = (q: string) => q.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const seen = new Set<string>(justAsked.trim() ? [justAsked.trim().toLowerCase()] : []);
  const asked = askKey(justAsked);
  const lastCmdId = lastCommand.trim().replace(/^\//, '').split(' ')[0].toLowerCase();
  const out: string[] = [];

  const push = (p: string): boolean => {
    const clean = p.trim();
    if (!clean || out.length >= limit) return false;
    const key = clean.toLowerCase();
    if (seen.has(key)) return false;
    if (clean.startsWith('/')) {
      const [cmdId, sym] = clean.slice(1).split(' ');
      // The list after saving an alert and "forget all" after the list of notes are next steps, not repeats.
      if (cmdId.toLowerCase() === lastCmdId && !/^(alert|forget)$/.test(lastCmdId)) return false;
      if (sym && NEEDS_HISTORY.test(cmdId) && hasHistory?.(sym.toUpperCase()) === false) return false;
      if (sym && COMPANY_ONLY.test(cmdId) && isFund?.(sym.toUpperCase())) return false;
    }
    seen.add(key);
    out.push(clean);
    return true;
  };
  const pushSome = (list: string[], max: number) => {
    let n = 0;
    for (const p of list) {
      if (n >= max) break;
      if (push(p)) n++;
    }
    return n;
  };

  pushSome(context.resumePills(entities[0]?.id), 2);
  // The answer's own views and the deeper looks share three places, so the news and trending questions always fit.
  const deeper = 3 - pushSome(cardPills, 2);

  const primary = entities[0] || (freshTopic ? undefined : context.active);
  if (primary) {
    const name = primary.shortName || primary.name;
    if (primary.type === 'STOCK' && primary.symbol) {
      const sym = primary.symbol;
      const peer = primary.peers?.[0] || ontology.peersOf(primary)[0];
      push(`Latest news on ${name}`);
      if (hasHistory?.(sym) === false) pushSome([`/quote ${sym}`, `/move 10 ${sym}`], deeper);
      // Right after its price, the next question is often how far it has fallen.
      pushSome([/^(quote|price|chart|ta|drawdown|returns)$/.test(lastCmdId) ? `/breakeven ${sym}` : '', `/dcf ${sym}`, isFund?.(sym) ? `/compare ${sym} NIFTY` : peer && peer !== sym ? `/deepcompare ${sym} ${peer}` : '', isFund?.(sym) ? `/drawdown ${sym}` : '', `/fscore ${sym}`, `/ta ${sym}`, `/anomalies ${sym}`, `/var ${sym}`], deeper);
    } else if (primary.type === 'SECTOR') {
      push(`Latest news on the ${primary.name} sector`);
      pushSome([`/sector ${primary.name}`, '/rrg', '/sectorboard'], deeper);
    } else if (primary.type === 'INDEX') {
      push("What's moving the market today?");
      pushSome(['/sectorboard', '/partoi', '/tape'], deeper);
    } else if (primary.type === 'IPO') {
      push(`Latest news on the ${name} IPO`);
      pushSome([`/ipo ${name}`, '/ipo'], deeper);
    }
  }

  // With nothing on screen to dig into, the feed's topics are the best next questions.
  pushSome(trending.filter((t) => (!t.symbol || t.symbol !== primary?.symbol) && (!asked || askKey(t.ask) !== asked)).map((t) => t.ask), primary ? 1 : 3);

  push('/pulse');
  return out;
}

/** Human-readable pill display label while keeping underlying slash command intact. */
export function pillLabel(raw: string): string {
  const t = raw.trim();
  if (t.startsWith('@@')) {
    const AT_MAP: Record<string, string> = {
      '@@open-ace': 'Edit the rules',
      '@@open-models': '11 AI Models',
      '@@open-data-setup': '1-Tap Data',
      '@@open-profile': 'Profile',
      '@@bare-minimum': '0 MB Instant Mode',
    };
    return AT_MAP[t.toLowerCase()] || t.slice(2).replace(/-/g, ' ');
  }
  if (!t.startsWith('/')) return t;
  const sp = t.indexOf(' ');
  const id = (sp < 0 ? t.slice(1) : t.slice(1, sp)).toLowerCase();
  const arg = sp < 0 ? '' : t.slice(sp + 1).trim();
  // "SBIN Nifty 50 1y" is two names and a period: an index name, always last, keeps its spaces.
  const versus = (a: string) => {
    const [, names, index, period] = /^(.*?)(?:\s+(Nifty\b.*?))?(?:\s+(\d+\s?[a-z]+|ytd|max))?$/i.exec(a)!;
    return `${[...names.split(/\s+/), ...(index ? [index] : [])].join(' vs ')}${period ? `, ${period}` : ''}`;
  };
  // What a tap does, the way a person would ask for it. `a` is the argument (a symbol, a sector …).
  const ASK: Record<string, (a: string) => string> = {
    deepcompare: (a) => (a ? versus(a) : 'Compare two stocks'),
    compare: (a) => (a ? versus(a) : 'Compare two stocks'),
    pairs: (a) => (a ? a.split(/\s+/).join(' ÷ ') : 'Price ratio of two stocks'),
    flow: (a) => (a ? `Results of ${a}` : 'Results of a company'),
    profitbridge: (a) => (a ? `${a}: sales to profit` : 'From sales to profit'),
    holdmix: (a) => (a ? `Who owns ${a}?` : 'Who owns a company?'),
    insider: (a) => (a ? `Insider trades in ${a}` : 'Insider trades'),
    dcf: (a) => (a ? `What is ${a} worth?` : 'What is a stock worth?'),
    fscore: (a) => (a ? `Nine price checks on ${a}` : 'Nine price checks'),
    ta: (a) => (a ? `${a} chart & trend` : 'Chart & trend'),
    var: (a) => (a ? `How risky is ${a}?` : 'How risky is it?'),
    anomalies: (a) => (a ? `Anything unusual in ${a}?` : 'Unusual moves today'),
    anomaly: (a) => (a ? `Anything unusual in ${a}?` : 'Unusual moves today'),
    algo: (a) => (a ? `Anything unusual in ${a}?` : 'Unusual moves today'),
    news: (a) => (a ? `Headlines on ${a}` : "Today's headlines"),
    why: (a) => (a ? `Why did ${a} move?` : 'Why did it move?'),
    quote: (a) => (a ? `${a} price` : 'Price of a stock'),
    peers: (a) => (a ? `${a} and its sector` : 'A stock and its sector'),
    peersmap: (a) => (a ? `${a} among its peers` : 'A stock among its peers'),
    peband: (a) => (a ? `Is ${a} dear or cheap?` : 'Is a stock dear or cheap?'),
    eyield: (a) => (a ? `What ${a} earns on its price` : 'What a stock earns on its price'),
    wacc: (a) => (a ? `Return to ask of ${a}` : 'Return to ask of a stock'),
    corpdna: (a) => (a ? `Traits of ${a}` : 'Traits of a stock'),
    scorecard: (a) => (a ? `${a} scores` : 'Scores of a stock'),
    snapshot: (a) => (a ? `${a} on one screen` : 'A stock on one screen'),
    storyline: (a) => (a ? `${a}: the year so far` : 'A stock over the year'),
    memberships: (a) => (a ? `Indices with ${a}` : 'Indices a stock is in'),
    vintage: (a) => (a ? `${a} since it began` : 'A stock since it began'),
    filings: (a) => (a ? `${a} filings` : 'Latest filings'),
    pulse: () => 'How is the market today?',
    partoi: () => 'What are FIIs & DIIs doing?',
    tape: () => 'Live prices',
    sectorboard: () => 'Which sectors are leading?',
    sector: (a) => (a ? `${a} sector` : 'Sectors'),
    niftyrot: () => 'Large or small companies ahead?',
    rrg: () => 'Where is money rotating?',
    minervini: () => 'Stocks in a strong uptrend',
    darvas: () => 'Fresh breakouts',
    magic: () => 'Cheap & good companies',
    multibagger: () => 'Long-term compounders',
    delivery: () => 'Where is real buying?',
    bulk: () => 'Big deals today',
    foban: () => 'Stocks in F&O ban',
    ipo: (a) => (a ? `${a} IPO` : 'Open IPOs'),
    ipodemand: () => 'IPO demand',
    ipogains: () => 'IPO listing gains',
    gmp: () => 'Why no grey-market price',
    smeipo: () => 'SME IPOs',
    macro: () => 'India macro',
    fund: (a) => (a ? `${a} fund` : 'Mutual funds'),
    sync: () => 'Refresh data',
    breakeven: (a) => (/[a-z]/i.test(a) ? `How far is ${a.split(/\s+\d/)[0]} from its high?` : 'Getting back after a fall'),
    health: (a) => (a ? `Is the trend of ${a} healthy?` : 'Health of my stocks'),
    fd: (a) => (/[a-z]{2}/i.test(a) ? `${a} against a fixed deposit` : 'Fixed deposit against shares'),
    help: (a) => (a ? `Commands: ${a}` : 'All commands by group'),
    learn: (a) => (a ? `Explain ${a}` : 'The 25 strategies'),
    move: (a) => (/^[+-]?\d+%?\s+\S/.test(a) ? `If ${a.split(/\s+/).slice(1).join(' ')} moves ${a.split(/\s+/)[0].replace('%', '')}%` : 'What if it moves'),
    alert: (a) => (!a ? 'My price alerts' : /^remove\b/i.test(a) ? 'Remove this alert' : `Alert me: ${a}`),
    memory: () => 'My saved notes',
    forget: (a) => (!a ? 'Forget a note' : /^all$/i.test(a) ? 'Forget all notes' : 'Forget this note'),
  };
  const MAP: Record<string, string> = {
    mtf: 'Multi-TF Trend',
    fib: 'Fibonacci',
    montecarlo: 'Possible futures',
    fire: 'Living off savings',
    sip: 'Monthly SIP',
    stepup: 'SIP with a yearly raise',
    swp: 'Monthly withdrawals',
    emi: 'Loan EMI',
    retire: 'Retirement plan',
    lumpsum: 'At once or monthly',
    regime80c: 'Old or new tax regime',
    debtladder: 'Emergency money',
    glidepath: 'Mix by age',
    xirr: 'Yearly return',
    margincheck: 'Borrowed money',
    divladder: 'Dividend income',
    deskindex: 'Every command',
    cashpark: 'Parked cash after tax',
    optionchain: 'Option Chain',
    pcr: 'Put-call ratio',
    algos: `${ALGO_COUNT} detectors`,
    runalgo: 'Run a detector',
    iposize: 'IPO Sizes',
    ace: 'What the chat remembers',
    playbook: 'What the chat remembers',
    mode: 'Mode & Setup',
    artifacts: 'Visuals',
  };
  if (id === 'web') {
    if (/^on$/i.test(arg)) return 'Always search the web when needed';
    if (/^off$/i.test(arg)) return 'Stop searching the web';
    return arg ? 'Search the web for this' : 'Web search';
  }
  if (ASK[id]) return ASK[id](arg);
  const nice = MAP[id] || id.charAt(0).toUpperCase() + id.slice(1);
  return arg ? `${nice} · ${arg}` : nice;
}
