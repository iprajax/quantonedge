import { ALGO_COUNT } from '../core/algoCount';
import type { OntologySeed } from '../types';
import type { StockOntology } from '../core/stockOntology';
import type { ConversationContext } from '../state/conversationContext';

/** Commands that compute from a stock's daily closes, so they have nothing to say about one without them. */
const NEEDS_HISTORY = /^(ta|chart|rsi|macd|drawdown|var|fib|pivots|mtf|why|scorecard|dcf|fscore|deepcompare|compare|pairs|anomal(y|ies)|algo|peers|delivery|breakeven|health)$/i;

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
  limit?: number;
}): string[] {
  const { cardPills = [], entities, ontology, context, lastCommand = '', trending = [], freshTopic = false, justAsked = '', hasHistory, limit = 5 } = opts;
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
      pushSome([/^(quote|price|chart|ta|drawdown|returns)$/.test(lastCmdId) ? `/breakeven ${sym}` : '', `/dcf ${sym}`, peer && peer !== sym ? `/deepcompare ${sym} ${peer}` : '', `/fscore ${sym}`, `/ta ${sym}`, `/anomalies ${sym}`, `/var ${sym}`], deeper);
    } else if (primary.type === 'SECTOR') {
      push(`Latest news on the ${primary.name} sector`);
      pushSome([`/sector ${primary.name}`, '/niftyrot', '/sectorboard'], deeper);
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
      '@@open-ace': 'ACE Studio',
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
  // What a tap does, the way a person would ask for it. `a` is the argument (a symbol, a sector …).
  const ASK: Record<string, (a: string) => string> = {
    deepcompare: (a) => (a ? a.split(/\s+/).join(' vs ') : 'Compare two stocks'),
    compare: (a) => (a ? a.split(/\s+/).join(' vs ') : 'Compare two stocks'),
    dcf: (a) => (a ? `What is ${a} worth?` : 'What is a stock worth?'),
    fscore: (a) => (a ? `How healthy is ${a}?` : 'Financial health check'),
    ta: (a) => (a ? `${a} chart & trend` : 'Chart & trend'),
    var: (a) => (a ? `How risky is ${a}?` : 'How risky is it?'),
    anomalies: (a) => (a ? `Anything unusual in ${a}?` : 'Unusual moves today'),
    anomaly: (a) => (a ? `Anything unusual in ${a}?` : 'Unusual moves today'),
    algo: (a) => (a ? `Anything unusual in ${a}?` : 'Unusual moves today'),
    news: (a) => (a ? `Headlines on ${a}` : "Today's headlines"),
    filings: (a) => (a ? `${a} filings` : 'Latest filings'),
    pulse: () => 'How is the market today?',
    partoi: () => 'What are FIIs & DIIs doing?',
    tape: () => 'Live prices',
    sectorboard: () => 'Which sectors are leading?',
    sector: (a) => (a ? `${a} sector` : 'Sectors'),
    niftyrot: () => 'Where is money rotating?',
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
    gmp: () => 'IPO grey market',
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
    pairs: 'Pairs Spread',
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
    cashpark: 'Cash Parking',
    optionchain: 'Option Chain',
    pcr: 'PCR & Max Pain',
    algos: `${ALGO_COUNT} Algos`,
    runalgo: 'Run Algo',
    iposize: 'IPO Sizes',
    ace: 'ACE Playbook',
    playbook: 'ACE Playbook',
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
