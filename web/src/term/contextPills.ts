import { ALGO_COUNT } from '../core/algoCount';
import { MARKET_LABELS } from '../core/marketWording';
import type { OntologySeed } from '../types';
import type { StockOntology } from '../core/stockOntology';
import { shortInr } from './format';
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
      const peer = [...(primary.peers ?? []), ...ontology.peersOf(primary)].find((s) => s !== sym && s !== 'INFY');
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

/** What a command is called on its button, where that is more than its first word. */
export const PLAIN_NAMES: Record<string, string> = {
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
  margincheck: 'Borrowed money and a fall',
  borrowed: 'Shares bought with borrowed money',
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
  screen: 'Run a strategy',
  chart: 'Price chart',
  etfs: 'ETFs by money traded',
  dealers: 'Who bought and sold',
  drawdown: 'Falls from the high',
  straddle: 'Cost of a bet on a big move',
  volatility: 'How widely it swings',
  maxpain: 'Max pain',
  oiwall: 'Largest open strikes',
  calendar: 'What is coming up',
  returns: 'Past returns',
  radar: 'Company news by kind',
  newsacts: 'News by kind',
  mfcat: 'Funds by kind',
  dealside: 'Bought minus sold by stock',
  fx: 'Rupee exchange rates',
  acts: 'Company announcements',
  bse: 'Exchange filings',
  deals: 'Large deals',
  exdates: 'What goes ex next',
  mfrank: 'Funds by past return',
  results: 'Results dates',
  levels: 'Support and resistance',
  dealvalue: 'Deals by value',
  dealsankey: 'From sellers to buyers',
  regmap: 'Notices by regulator',
  redflags: 'Warning signs',
  rsi: 'RSI, from 0 to 100',
  tailrisk: 'Biggest one-day moves',
  breakout: 'Out of its 20-day range',
  goldsilver: 'Gold against silver',
  sebi: 'Latest from SEBI',
  divcal: 'Dividend dates',
  gold: 'Gold prices',
  expmove: 'Move options allow for',
  trendage: 'How old the trend is',
  macd: 'MACD lines',
  circulars: 'Exchange notices',
  boardmeets: 'Board meetings ahead',
  liquidity: 'How much is traded',
  winrate: 'How often it rises',
  streaks: 'Closes in a row',
  monthheat: 'Returns month by month',
  inflation: 'Inflation in India',
  macroboard: 'India in yearly figures',
  gdp: 'GDP growth',
  volprofile: 'Money traded at each price',
  obv: 'Volume on rises and falls',
  boardcal: 'Board meetings by day',
  splits: 'Share splits',
  sortino: 'Return for the bad days',
  volcone: 'Volatility over many spans',
  bonuses: 'Bonus issues',
  etftrack: 'ETFs against their index',
  dowstats: 'Day by day of the week',
  volclusters: 'Calm and stormy spells',
  vix: 'India VIX',
  amfi: 'All mutual funds',
  crossasset: 'Shares, gold and bonds',
  rangestats: 'Usual move in a day',
  squeeze: 'Quiet before a move',
  oispurts: 'Jump in open contracts',
  earnseason: 'Results season',
  newsmap: 'News by stock and kind',
  fundraise: 'Who is raising money',
  zscore: 'Distance from its average',
  globalheat: 'World markets',
  usindia: 'US and Indian shares',
  grow: 'What money grows to',
  goldinr: 'Gold in rupees by year',
  reserves: 'Foreign reserves',
  skew: 'Price of puts and calls',
  exits: 'People leaving and joining',
  volregime: 'Calm or stormy now',
  penalties: 'Fines and orders',
  strategies: 'Strategies that fit',
  amcmap: 'Fund houses',
  assetcorr: 'What moves together',
  rs: 'Strength against the Nifty',
  holidays: 'Trading holidays',
  metals: 'Metal prices',
  mna: 'Mergers and stake sales',
  divyield: 'Dividend yields',
  divleaders: 'High-dividend stocks',
  fxboard: 'Currencies over time',
  itfx: 'IT shares and the dollar',
  turnofmonth: 'Around the month end',
  etfmap: 'Map of ETFs',
  etfpremium: 'ETF price against value',
  voldays: 'Calm and stormy days',
  newspulse: 'Headlines by hour',
  lotvalue: 'What one lot is worth',
  history: 'Past prices',
  macroclock: 'Growth and inflation',
  goal: 'Saving for a goal',
  sgb: 'Gold bonds',
  profile: 'About the company',
  mfrisk: 'Risk of a fund',
  buzz: 'Most named in the news',
  tax: 'Tax on a share profit',
  cagrbench: 'Money then and now',
  gsmlist: 'Graded surveillance',
  assetquilt: 'Best assets by year',
  payouts: 'Dividends, splits and bonuses of the year',
  capitalacts: 'Raising or returning money',
  rightsissues: 'Rights issues',
  stoch: 'Place in the recent range',
  commodities: 'Commodity prices',
  yields: 'Bond yields',
  ulcer: 'Depth and length of falls',
  expiries: 'Expiry dates',
  expiryweek: 'Expiry weeks',
  fundcompare: 'Two funds side by side',
  dollarpulse: 'The dollar',
  asmmap: 'Extra surveillance',
  survmix: 'NSE watch lists, counted',
  varmargin: 'Margin to pay up front',
  shorts: 'Shares sold short',
  ivterm: 'Volatility by expiry',
  tradebal: 'Trade and current account',
  mfdd: 'Falls of a fund',
  mfroll: 'Fund returns by start day',
  mfsipx: 'A SIP in a fund',
  mfvs: 'One fund against another',
  orderwins: 'Orders won',
  seasonality: 'How each month went',
  yearpath: 'This year against others',
  newswho: 'Who is in the news',
  newsriver: 'News over time',
  oichange: 'Change in open contracts',
  positioning: 'Who is betting which way',
  sebilanes: 'SEBI notices by date',
  price: 'Price history',
  riskflags: 'Exchange flags',
  stockbeta: 'Moves with the Nifty',
  sipreal: 'A SIP that really ran',
  swingmap: 'Swings up and down',
  actsmix: 'Announcements by kind',
  globalcorr: 'Links with world markets',
  sectorcycles: 'Banks against daily goods',
  buybacks: 'Share buybacks',
  circmix: 'Notices by kind',
  cmvolt: 'Volatility as NSE works it out',
  setup: 'Settings',
  dealnet: 'Net buyers and sellers',
  resultswire: 'Results as they come',
  banstreak: 'Days in the F&O ban',
  global: 'World markets in short',
  eventcal: 'Events by day',
  ivsmile: 'Volatility by strike',
  newlisted: 'Newly listed stocks',
  indiaworld: 'India against the world',
  dealflow: 'Deals over time',
  tonemap: 'Headline tone by sector',
  filingrush: 'Filings by hour',
  mfi: 'Money flow',
  delivtrend: 'Delivery over time',
  oiladder: 'Open contracts by strike',
  bandchanges: 'Price limits changed',
  atr: 'Usual daily range',
  watch: 'My watchlist',
  riskmeter: 'Market risk',
  rupeecost: 'Buying a little each month',
  bankniftyratio: 'Banks against the Nifty',
  gainers: 'Top gainers',
  losers: 'Top losers',
  sgbmap: 'Gold bonds compared',
  rangeexp: 'Daily ranges now and usually',
  supertrend: 'Supertrend line',
  pivots: 'Pivot points',
  heikin: 'Smoothed candles',
  candlestats: 'Kinds of days',
  gapcheck: 'Overnight against daytime',
  gapstats: 'Opening gaps',
  data: 'What data is here',
  tergap: 'Cost of fund fees',
  emvsindia: 'India against its peers',
  avwap: 'Average price paid',
  kelly: 'Size of a bet',
};

/** Calculators whose words are a sum, a rate and years. */
const SUMS = new Set(['sip', 'stepup', 'swp', 'goal', 'grow', 'fd', 'fire', 'cashpark']);

/** Human-readable pill display label while keeping underlying slash command intact. */
export function pillLabel(raw: string): string {
  const t = raw.trim();
  if (t.startsWith('@@')) {
    const AT_MAP: Record<string, string> = {
      '@@open-ace': 'Edit the rules',
      '@@open-models': 'AI models',
      '@@open-data-setup': 'Market data',
      '@@open-profile': 'Profile',
      '@@bare-minimum': 'Go on without AI',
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
    profitbridge: (a) => (a ? `${a}: income to profit` : 'From income to profit'),
    qoq: (a) => (a ? `${a} against last quarter` : 'Against last quarter'),
    yoy: (a) => (a ? `${a} against last year` : 'Against last year'),
    salesgrowth: (a) => (a ? `How fast ${a} grows` : 'How fast sales grow'),
    margintrend: (a) => (a ? `What ${a} keeps of ₹100` : 'What is kept of each ₹100'),
    epstrend: (a) => (a ? `${a}: profit per share` : 'Profit per share'),
    costmix: (a) => (a ? `Where ${a} spends` : 'Where a company spends'),
    earnvs: (a) => (a ? `Results: ${versus(a)}` : 'Results of two companies'),
    divhistory: (a) => (a ? `Dividends of ${a}` : 'Dividends of a stock'),
    divgrowth: (a) => (a ? `${a}: dividend by year` : 'Dividend by year'),
    ddm: (a) => (a ? `${a}: return from dividends` : 'Return from dividends'),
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
    partvol: () => 'F&O trading by group',
    fiidii: () => 'What FIIs and DIIs bought',
    wk52: (a) => (a ? `${a} 52-week range` : '52-week highs and lows'),
    bulktape: () => 'Bulk deals tape',
    blocktape: () => 'Block deals tape',
    sectors: (a) => (a ? `Sectors ranked · ${a}` : 'Sectors ranked'),
    sectorheat: (a) => (a ? `Sector heat grid · ${a}` : 'Sector heat grid'),
    sectorwidth: (a) => (a ? `Risers and fallers · ${a}` : 'Risers and fallers by sector'),
    sectormovers: (a) => (a ? `Best and worst by sector · ${a}` : 'Best and worst by sector'),
    sectorlead: (a) => (a ? `Sectors vs Nifty · ${a}` : 'Sectors vs Nifty'),
    sectorpath: (a) => (a ? `${a} vs Nifty` : 'One sector vs Nifty'),
    sectorbump: (a) => (a ? `Sector ranks · ${a}` : 'Sector ranks over a year'),
    sectorcorr: (a) => (a ? `Sectors that move together · ${a}` : 'Sectors that move together'),
    sectorvalue: (a) => (a ? `What ${a} costs (P/E)` : 'What sectors cost (P/E)'),
    sectormix: (a) => (a ? `Where money trades · ${a}` : 'Where money trades'),
    indices: (a) => (a ? `NSE indices · ${a}` : 'All NSE indices'),
    indexpe: (a) => `P/E of ${a || 'Nifty 50'}`,
    indexval: (a) => (a ? `Index P/Es · ${a}` : 'Index P/Es ranked'),
    indexmap: () => 'Index return vs P/E',
    indexyield: (a) => (a ? `Index dividend yields · ${a}` : 'Index dividend yields'),
    indexladder: (a) => (a ? `Indices by return · ${a}` : 'Indices by return'),
    indexrange: (a) => (a ? `${a}: its range` : 'Indices in their range'),
    indexrisk: (a) => (a ? `${a}: falls and swings` : 'Risk of indices'),
    indexlist: (a) => (a ? `Companies in ${a}` : 'Index member lists'),
    constituents: (a) => `Members of ${a || 'Nifty 50'}`,
    indexmix: (a) => `Industries in ${a || 'Nifty 50'}`,
    ipopipe: () => 'IPO pipeline',
    ipocal: () => 'IPO dates',
    listings: (a) => (a ? `Latest listings · ${a}` : 'Latest listings'),
    ipoyear: () => 'IPOs over time',
    ipovintage: (a) => (a ? `IPOs of ${a}` : 'IPOs by year'),
    yieldcurve: () => 'Yield curve',
    riskon: () => 'Four signs of market nerves',
    scan: (a) => (a ? `Unusual moves · ${a}` : 'Unusual moves today'),
    detect: (a) => (a ? `Unusual moves · ${a}` : 'Unusual moves today'),
  };
  if (id === 'web') {
    if (/^on$/i.test(arg)) return 'Always search the web when needed';
    if (/^off$/i.test(arg)) return 'Stop searching the web';
    return arg ? 'Search the web for this' : 'Web search';
  }
  if (ASK[id]) return ASK[id](arg);
  const nice = PLAIN_NAMES[id] || (Object.hasOwn(MARKET_LABELS, id) ? MARKET_LABELS[id] : id.charAt(0).toUpperCase() + id.slice(1));
  if (SUMS.has(id)) {
    // "10000000 0 12% 15y" is ₹1 Cr over 15 years. The rest is on the card.
    const said = arg.split(/\s+/).flatMap((w) => (/^\d{4,}$/.test(w) ? [shortInr(Number(w))] : /^\d+y$/i.test(w) ? [w.toLowerCase()] : /^[A-Za-z&-]/.test(w) ? [w] : []));
    return said.length ? `${nice} · ${said.join(', ')}` : nice;
  }
  return arg ? `${nice} · ${arg}` : nice;
}
