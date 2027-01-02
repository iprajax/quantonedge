import { ALGO_COUNT } from '../core/algoCount';
import type { CardPayload, CommandMeta, OntologySeed, PersonalizationProfile } from '../types';
import { EVERYDAY_WORDS, QUESTION_WORDS } from '../core/everydayWords';
import { isOwnFigure } from '../core/personalization';
import { closeNames, NOT_LISTED, stocksInSentence } from '../core/sentenceStocks';
import type { StockOntology } from '../core/stockOntology';
import { GENERIC, INTEREST_RATE_RE, salientTerms, stemSet } from '../core/webIntent';
import { eventQuestion } from './eventQuestions';
import { pillLabel } from './contextPills';
import { shortInr } from './format';
import { aboutActive, factAsk, fixedAsk, marketAsk, moneyAsk, namedCard, savedAsk, stockAsk } from './plainAsks';
import { indexIn, indexQuestion, ipoQuestion, sectorQuestion } from './sectorQuestions';

export interface PlanStep {
  title: string;
  command: string;
  optional?: boolean;
}

export interface Plan {
  goal: string;
  steps: PlanStep[];
  caution?: string;
}

export interface PlanDone {
  step: PlanStep;
  command: string;
  summary?: string;
  error?: string;
  card?: CardPayload;
}

const NO_CALLS = 'For learning only, not a recommendation to buy or sell.';
const NO_PICKS = 'We do not pick stocks.';

const DAY_RE = /^(?:please |can you )?(?:what should i (?:do|look at|focus on)(?: today| now)?|plan my (?:day|week)|give me (?:a |my )?(?:daily |morning )?(?:plan|brief|briefing)|daily plan)\s*[?.!]*$/i;
const MARKET_RE = /(?:why (?:is|did|has) the (?:market|nifty|sensex) (?:fall|fell|drop|down|rise|rose|up|move|moving)|what(?:'s| is) happening (?:in|with) the (?:market|nifty|sensex|nse)|market (?:update|today|pulse)|morning (?:desk )?(?:note|brief))/i;
const TEARSHEET_RE = /^(?:please |can you )?(?:DES|tearsheet|tear[- ]sheet|desk note(?: on| for)?|full (?:analysis|report|research)(?: on| of| for)?|deep dive(?: into| on)?|analy[sz]e|tell me about)\s+@?(.+?)(?:\s+(?:if\b.*|but\b.*|for\b.*))?\s*[?.!]*$/i;
const TECH_RE = /^(?:show (?:me )?)?(?:the )?(?:technical (?:setup|desk|check|analysis|view)|technicals|chart setup)\b/i;
const DERIV_RE = /^(?:derivatives (?:check|setup|desk)|f&o (?:setup|check|desk)|options (?:setup|desk|check))\b/i;
export const ANOMALY_INTENT_RE =
  /\b(?:anomal(?:y|ies)|algo(?:s|rithms?)?|cusum|changepoints?|structural\s+breaks?|hurst|entropy|amihud|illiquidity|stealth\s+(?:accum\w*|absorp\w*|buying)|regime\s+(?:shift|flip|break)|z-?scores?|mad\s+outlier|tukey\s+iqr|capm\s+residual|idiosyncratic|ornstein|half-?life|stat[- ]?arb|time[- ]?series\s+(?:pattern|anomal|detect)|variance\s+ratio|vol(?:atility)?\s+squeeze|tail\s+shock|var\s+breach|unusual\s+(?:volume|delivery|activity|moves?))\b/i;

export function isAnomalyIntentQuery(text: string): boolean {
  const t = text.trim();
  if (!t || t.startsWith('/')) return false;
  // "What is algo trading" asks for an explanation, "algo trading in India" for the business: neither asks for a scan.
  if (/^(?:what(?:'s| is| are)|explain|define|meaning of|how (?:does|do))\b/i.test(t) && !/\b(?:today|now|stocks?)\b/i.test(t)) return false;
  return ANOMALY_INTENT_RE.test(t.replace(/\balgo(?:rithmic)?\s+(?:trading|traders?)\b/gi, ' '));
}

const MARKET_WORD = /\b(?:markets?|bazaa?r|nifty|sensex)\b/i;
const WHY_RE = /\b(?:why|reason|kyu|kyun|kyon|what happened|what(?:'s| is) (?:happening|driving|wrong))\b/i;
const FALL_WORDS = 'falls?|fell|fallen|falling|drops?|dropped|dropping|crash(?:es|ed|ing)?|down|loses?|lost|losing|declin(?:e|es|ed|ing)|sinks?|sank|sinking|slips?|slipped|slid|slides?|sliding|tanks?|tanked|tanking|plung(?:e|es|ed|ing)|tumbl(?:e|es|ed|ing)|corrects?|gir\\w*|niche|neeche';
const RISE_WORDS = 'ris(?:e|es|ing|en)|rose|up|jump(?:s|ed|ing)?|gain(?:s|ed|ing)?|surg(?:e|es|ed|ing)|soar(?:s|ed|ing)?|rall(?:y|ies|ied|ying)|climb(?:s|ed|ing)?|grows?|badh\\w*|chadh\\w*|upar';
const FALL_RE = new RegExp(`\\b(?:${FALL_WORDS})\\b`, 'i');
const MOVE_RE = new RegExp(`\\b(?:${FALL_WORDS}|${RISE_WORDS}|red|green|mov(?:e|es|ed|ing))\\b`, 'i');
const ADVICE_RE = /\b(?:should i|shall i|can i|buy or sell|sell or buy|hold or sell|good (?:buy|time to|stock)|right time to|worth (?:buying|it)|target|le ?lu|lena chahiye|khar?e?e?d\w*|bech\w*)\b/i;
const PRICE_RE = /\b(?:prices?|quote|ltp|cmp|rate|bhav|daam|dam|kitne ka|kitna|trading at)\b/i;

const PERCENT = '(?:%|percent\\b|per\\s?cent\\b|pct\\b|pratishat\\b)';
const AMOUNT_RE = /(?:₹|\brs\.?|\binr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|l|thousand|hazaa?r|k)?(?![a-z0-9])(?!\s*(?:%|(?:percent|per cent|years?|yrs?|months?|weeks?|days?|saal)\b))/gi;
const UNITS: Record<string, number> = { c: 1e7, l: 1e5, t: 1e3, h: 1e3, k: 1e3 };

/** The rupee amounts in a question: "50000", "₹1,50,000", "1.5 lakh", "2 cr", "80k". Years and "%" figures are not amounts. */
export function amountsIn(text: string): number[] {
  return [...text.matchAll(AMOUNT_RE)]
    .map((m) => ({ value: Number(m[1].replace(/,/g, '')) * (UNITS[m[2]?.[0].toLowerCase()] || 1), bare: !m[2] && !/₹|rs|inr/i.test(m[0]), digits: m[1] }))
    .filter((a) => a.value > 0 && !(a.bare && (a.value < 100 || /^(?:19|20)\d\d$/.test(a.digits))))
    .map((a) => Math.round(a.value));
}

export const percentIn = (t: string) => Number(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${PERCENT}`, 'i').exec(t)?.[1]) || null;
export const yearsIn = (t: string) => Number(/(\d+(?:\.\d+)?)\s*(?:years?|yrs?|y|saal)\b/i.exec(t)?.[1]) || null;

/** The move a "what if" asks about, in percent and with its sign, or null when none is stated. */
export function askedMove(t: string): number | null {
  if (/\bdoubles?\b/i.test(t)) return 100;
  if (/\bhal(?:f|ves?)\b/i.test(t)) return -50;
  const m = new RegExp(`([+\\-−]?)\\s*(\\d+(?:\\.\\d+)?)\\s*${PERCENT}`, 'i').exec(t);
  if (!m) return null;
  return m[1] === '-' || m[1] === '−' || (m[1] !== '+' && FALL_RE.test(t)) ? -Number(m[2]) : Number(m[2]);
}

/** One-company questions with a command of their own, most specific first. */
const ABOUT_ONE: [RegExp, string, string][] = [
  [/\b(?:bulk|block|big)\b.*\bdeals?\b/i, 'deals', 'Bulk and block deals'],
  [/\b(?:filings?|announcements?|board meetings?|notices?)\b/i, 'bse', 'Exchange filings and notices'],
  [/\binsider\b/i, 'insider', 'Insider trades'],
  [/\b(?:sales|revenue) growth\b/i, 'salesgrowth', 'Sales growth by quarter'],
  [/\b(?:profit|net|operating) margins?\b/i, 'margintrend', 'How much of its income it keeps'],
  [/\b(?:yoy|year[- ]on[- ]year)\b/i, 'yoy', 'Against the same quarter a year earlier'],
  [/\b(?:results?|earnings|quarterly|q[1-4]|profits?|revenue|sales)\b/i, 'flow', 'Its latest quarterly results'],
  [/\b(?:bonus|split|record date|ex[- ]date|agm)\b/i, 'events', 'Dividends, splits and other events'],
  [/\bdividends?\b/i, 'divhistory', 'The dividends it paid'],
  [/\bdelivery\b.*\b(?:trend|history|over time|by (?:day|session|month))\b|\b(?:trend|history) (?:of|in) (?:the )?delivery\b/i, 'delivtrend', 'Delivery over time'],
  [/\bdelivery\b/i, 'delivery', 'Delivery share'],
  [/\b(?:share ?holding|promoters?|who owns|owner of|stake)\b/i, 'shareholding', 'Who owns it'],
  [/\b52[- ]?(?:week|w|wk)\b|\b(?:year|yearly) (?:high|low)\b/i, 'wk52', '52-week high and low'],
  [/\b(?:peers|competitors?|rivals?)\b/i, 'peers', 'Companies in the same business'],
  [/\b(?:dcf|fair value|intrinsic|valuation|overvalued|undervalued)\b/i, 'dcf', 'What the price assumes'],
];

/** Questions about the price of one stock or index, most specific first. */
const ABOUT_PRICE: [RegExp, string, string][] = [
  [/\bsuper\s?trend\b/i, 'supertrend', 'Supertrend'],
  [/\bpivots?\b/i, 'pivots', 'Pivot points'],
  [/\batr\b|\b(?:average )?true range\b/i, 'atr', 'Average True Range'],
  [/\badx\b|\btrend strength\b/i, 'adx', 'How strong its trend is'],
  [/\bstochastics?\b/i, 'stoch', 'Place in its recent range'],
  [/\bcci\b|\bcommodity channel\b/i, 'cci', 'Commodity Channel Index'],
  [/\bmfi\b|\bmoney flow\b/i, 'mfi', 'Money Flow Index'],
  [/\bheikin\b/i, 'heikin', 'Heikin-Ashi candles'],
  [/\bcandle(?:stick)? patterns?\b|\b(?:inside|outside) days?\b|\bdoji\b/i, 'candlestats', 'Kinds of days'],
  [/\bgap(?:s|ped|ping)?[- ]?(?:up|down)s?\b|\bopening gaps?\b/i, 'gapstats', 'Opening gaps'],
  [/\bovernight\b/i, 'gapcheck', 'Overnight and daytime moves'],
  [/\bvolume profile\b|\bvolume (?:by|at) (?:each )?price\b/i, 'volprofile', 'Volume by price'],
  [/\bvwap\b/i, 'avwap', 'Average price paid'],
  [/\b(?:trade|ticket) size\b|\b(?:number of|how many) trades\b/i, 'tradesize', 'Size of its trades'],
  [/\bdonchian\b|\bbreak(?:ing|s)?[- ]?outs?\b|\bbroken? out\b|\b\d+[- ]?(?:day|session)s? (?:high|low)\b/i, 'breakout', 'Whether it left its recent range'],
  [/\bbollinger\b|\bsqueeze\b/i, 'squeeze', 'Bollinger bands'],
  [/\b(?:daily|usual|average|normal) range\b|\bhow (?:much|far) (?:does|do|can|did)\b.*\bmoves?\b.*\b(?:a|one|each|every) day\b/i, 'rangestats', 'How far it moves in a day'],
  [/\bohlc\b|\bopen,? high,? (?:and )?low\b|\bday(?:'?s)? (?:high|low|range|open)\b|\btoday'?s? (?:high|low|range|open(?:ing)?)\b|\b(?:high|low|open(?:ing)?|range)\b.*\btoday\b/i, 'quote', 'Open, high, low and close'],
  [/\b(?:rsi|overbought|oversold)\b/i, 'rsi', 'RSI'],
  [/\bmacd\b/i, 'macd', 'MACD'],
  [/\b(?:support|resistance)\b/i, 'levels', 'Support and resistance'],
  [/\bfib(?:onacci)?\b/i, 'fib', 'Fibonacci levels'],
  [/\b(?:one|single)[- ]day (?:fall|rise|loss|gain|drop)\b|\b(?:worst|best|biggest) days?\b/i, 'tailrisk', 'Its biggest one-day moves'],
  [/\bdraw\s?downs?\b|\b(?:from|below|off) (?:its |the )?(?:high(?:est)?|peak|top)\b|\b(?:biggest|worst|deepest|maximum|max) (?:fall|crash|loss|drop)\b/i, 'drawdown', 'Falls from its high'],
  [/\bseason\w*\b|\b(?:best|worst|which|every|each) months?\b/i, 'seasonality', 'How each month went'],
  [/\b(?:in a row|streaks?|consecutive)\b/i, 'streaks', 'Closes in a row, up or down'],
  [/\bhad\b.*\b(?:invested|bought|put)\b|\b(?:invested|bought|put)\b.*\bago\b/i, 'cagrbench', 'What the money would have become'],
  [/\b(?:returns?|cagr|past performance|given|grown|beat(?:en)?|outperform\w*)\b|\bvs\.?\s+(?:the\s+)?nifty\b/i, 'returns', 'Past returns'],
  [/\b(?:charts?|graph|candles?|candlesticks?)\b/i, 'chart', 'Price chart'],
  [/\b(?:volatility|volatile)\b/i, 'volatility', 'How widely it swings'],
  [/\b(?:risky|risks?)\b/i, 'var', 'How much it moves on a bad day'],
  [/\bbeta\b/i, 'stockbeta', 'How far it moves with the Nifty 50'],
  [/\b(?:volumes?|liquid\w*|value traded)\b/i, 'liquidity', 'How much of it is traded'],
  [/\b(?:moving averages?|dma|sma|ema|(?:up|down)?-?trend\w*|technicals?)\b/i, 'ta', 'Price, trend and averages'],
  [/\bhistor\w+\b|\b(?:last|past|previous) (?:week|month)\b|\byesterday\b|\bpast prices?\b/i, 'history', 'Past prices'],
];
/** Price commands that take a period or a date. */
const TAKES_PERIOD = new Set(['returns', 'chart', 'history', 'drawdown', 'volatility', 'cagrbench']);

const WEEKDAY = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;
export const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE_RE = new RegExp(`\\b(\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?)(?:,?\\s+(20\\d\\d))?\\b`, 'i');

/** "Is the market open on Monday", "next trading holiday", "market timings", "kal market band hai kya". */
function marketOpenQuestion(t: string): string | null {
  const exchange = /\b(?:markets?|nse|bse|exchange|trading|bazaa?r)\b/i.test(t);
  const holiday = /\bholidays?\b|\bchutti\b/i.test(t) && !/\bbank\b/i.test(t);
  const hours = /\b(?:timings?|trading hours|market hours|(?:what|which) time|kitne baje|when (?:does|do|will) .*\b(?:open|close))\b/i.test(t);
  const open = /\b(?:open(?:ing)?|closed?|closes|shut|khul\w*|bandh?|chalu|trading day|status)\b/i.test(t);
  if (!holiday && !(exchange && (open || hours))) return null;
  if (/\b(?:ipos?|open interest|open position|price|highs?|lows?|gap|circuit|why|kyun?|options?)\b/i.test(t)) return null;
  if (!exchange && !/\b(?:next|upcoming|today|tomorrow|kal|aaj|trading|list)\b/i.test(t) && !WEEKDAY.test(t) && !DATE_RE.test(t)) return null;
  const date = DATE_RE.exec(t);
  if (date) return date[2] ? `${date[1]} ${date[2]}` : date[1];
  if (/\bday after tomorrow\b|\bparso\b/i.test(t)) return 'day after tomorrow';
  if (/\btomorrow\b|\bkal\b/i.test(t)) return 'tomorrow';
  const day = WEEKDAY.exec(t);
  if (day) return day[1].toLowerCase();
  if (holiday && !/\btoday\b|\baaj\b/i.test(t)) return /\bnext\b|\bupcoming\b/i.test(t) && !/\bholidays\b/i.test(t) ? 'next holiday' : ['holidays', new RegExp(`\\b${MONTH}\\b`, 'i').exec(t)?.[0], /\b20\d\d\b/.exec(t)?.[0]].filter(Boolean).join(' ').toLowerCase();
  return hours ? 'hours' : 'today';
}

const PERIOD_RE = /\b(\d{1,2})\s*-?\s*(years?|yrs?|months?|mos?|weeks?)\b/i;
const ONE_RE = /\b(?:last|past|previous|one|an?)\s+(year|month|week)\b/i;

/** The day, month, year or length of time a price question asks about, as the price commands take it: "15 mar 2026", "mar 2026", "2025", "3y". */
export function whenIn(t: string): string {
  const day = DATE_RE.exec(t);
  if (day?.[2]) return `${day[1].replace(/(\d)(?:st|nd|rd|th)/i, '$1')} ${day[2]}`;
  const month = new RegExp(`\\b(${MONTH})\\s+(20\\d\\d)\\b`, 'i').exec(t);
  if (month) return `${month[1]} ${month[2]}`;
  const year = /\b(20\d\d)\b/.exec(t);
  if (year) return year[1];
  const span = PERIOD_RE.exec(t);
  if (span) return `${span[1]}${span[2][0].toLowerCase()}`;
  const single = ONE_RE.exec(t);
  if (single) return `1${single[1][0].toLowerCase()}`;
  return /\bthis year\b|\bytd\b/i.test(t) ? 'ytd' : '';
}

/** The command for a question about the price of a stock or an index, or null when it asks for something else. */
function pricePlan(code: string, name: string, t: string): Plan | null {
  const row = ABOUT_PRICE.find(([re]) => re.test(t));
  if (!row) return null;
  const when = TAKES_PERIOD.has(row[1]) ? whenIn(t) : '';
  return one(`${name} · ${row[2]}`, row[2], `/${row[1]} ${code}${when ? ` ${when}` : ''}`);
}

export const one = (goal: string, title: string, command: string, caution?: string): Plan => ({ goal, steps: [{ title, command }], ...(caution ? { caution } : {}) });

/** Two things people weigh up that are not two stocks. */
function otherPair(t: string): Plan | null {
  const pair = /\b(?:vs\.?|versus|or|and|better)\b/i.test(t);
  const both = (a: RegExp, b: RegExp) => pair && a.test(t) && b.test(t);
  if (both(/\bgold\b/i, /\bsilver\b/i)) return one('Gold or silver', 'Gold against silver over a year', '/goldsilver');
  if (both(/\b(?:rupee|inr)\b/i, /\b(?:dollar|usd)\b/i)) return one('Rupee and dollar', 'The rupee against the dollar', '/fx');
  if (both(/\bold\b.*\bregime\b|\bregime\b.*\bold\b/i, /\bnew\b/i)) return one('Old or new tax regime', 'Old and new tax regime side by side', `/regime80c${amountsIn(t)[0] ? ` ${amountsIn(t)[0]}` : ''}`);
  if (both(/\bsip\b/i, /\blump\s?sum\b/i)) {
    const years = yearsIn(t) ?? 10;
    const amount = amountsIn(t)[0];
    return one('SIP or lump sum', 'The same money at once and month by month', `/lumpsum ${amount || 1200000} ${percentIn(t) ?? 12}% ${years}y`, `${amount ? '' : '₹12 lakh is an example. '}${percentIn(t) ? '' : 'The 12% yearly return is an assumption, not a promise.'}`.trim());
  }
  if (both(/\bgold\b/i, /\b(?:nifty|stocks?|shares?|equity)\b/i)) return one('Gold against the Nifty 50', 'Their largest exchange-traded funds side by side', '/deepcompare GOLDBEES NIFTYBEES', 'Compared through the largest fund that tracks each.');
  if (both(/\b(?:fds?|fixed deposits?|ppf)\b/i, /\b(?:sips?|mutual funds?|stocks?|shares?|nifty)\b/i)) return one('Fixed deposit or the market', 'What the same money grows to in each', `/fd${amountsIn(t)[0] ? ` ${amountsIn(t)[0]}` : ''}`);
  if (both(/\bnifty\b/i, /\bsensex\b/i)) return one('Nifty and Sensex', 'Nifty 50, and what we hold on the Sensex', '/sensex');
  return null;
}

/** Questions about the market, money and tax that a local command answers. */
function everydayPlan(t: string, ontology: StockOntology, profile?: PersonalizationProfile): Plan | null {
  const explain = /^(?:what(?:'s| is| are)|explain|define|meaning of|how (?:does|do))\b/i.test(t) && !/\b(?:today|now|prices?|rates?|current|latest|gainers|losers|aaj|this week)\b/i.test(t);
  const amount = amountsIn(t)[0];
  const rate = percentIn(t);
  const years = yearsIn(t);

  if (/\bplan\s+fire\b|\bfire\s+(?:for|with|on)\b|\b(?:can|could|when|want|how)\b.*\bretire\b|\bretir(?:e|ing)\b.*\b(?:at|with|on|by)\s+(?:₹|rs\.?\s*)?\d|\bretirement (?:corpus|plan|planning)\b/i.test(t)) return firePlan(t, amount, profile);

  if (/\b(?:emi|home loan|car loan|personal loan)\b/i.test(t) && (amount || /\bemi\b/i.test(t)) && !explain) {
    const given = [amount ? '' : '₹50 lakh', rate ? '' : '8.5% interest', years ? '' : '20 years'].filter(Boolean);
    return one('Loan EMI', 'Monthly payment and total interest', `/emi ${amount || 5000000} ${rate ?? 8.5}% ${years ?? 20}y`, given.length ? `${given.join(' and ')} ${given.length > 1 ? 'are examples' : given[0].endsWith('years') ? 'are an example' : 'is an example'}: type your own figures.` : undefined);
  }
  const monthly = /\bsips?\b/i.test(t) || /\b(?:invest|save|put)\b.*\b(?:per|a|every|each) month\b|\b(?:invest|save|put)\b.*\bmonthly\b/i.test(t);
  if (monthly && amount && !/\b(?:stop(?:ped)?|missed)\b/i.test(t)) {
    const assumed = [years ? '' : '10 years', rate ? '' : '12% a year'].filter(Boolean).join(' and ');
    return one(`SIP of ${shortInr(amount)} a month`, 'What the SIP could grow to', `/sip ${amount} ${rate ?? 12} ${years ?? 10}`, assumed ? `Assumes ${assumed}. Returns are not guaranteed.` : 'Returns are not guaranteed.');
  }
  if (/\bsips?\b/i.test(t) && /\b(?:calculat\w*|best|good|plan|start|about)\b/i.test(t) && !/\b(?:my|stop\w*|missed)\b/i.test(t)) return one('SIP calculator', 'What a monthly SIP could grow to', '/sip', `An example: type your own, such as "sip of 5000 for 10 years".${/\bbest|good\b/i.test(t) ? ' We do not pick funds.' : ''}`);
  if (amount && /\bwhere\b.*\b(?:invest|put|park|keep)\b/i.test(t)) return one(`Where ${shortInr(amount)} can wait`, 'What arbitrage funds, liquid funds and deposits leave after tax', `/cashpark ${amount}`, 'Places to keep money for a while, compared after tax. We do not recommend any of them.');
  if (/\blump\s?sum\b/i.test(t) && amount) return one('Lump sum', 'Invested at once and month by month', `/lumpsum ${amount} ${rate ?? 12}% ${years ?? 10}y`, rate && years ? undefined : `Assumes ${[years ? '' : '10 years', rate ? '' : '12% a year'].filter(Boolean).join(' and ')}. Returns are not guaranteed.`);
  if (/\btax(?:es)?\b|\b(?:ltcg|stcg)\b/i.test(t) && !/\b(?:harvest\w*|sav(?:e|ing)|collection|cut|gst|budget)\b/i.test(t) && !explain) {
    if (/\b(?:salary|income|earn|regime|ctc)\b/i.test(t)) return one('Income tax on a salary', 'Old and new tax regime side by side', `/regime80c${amount ? ` ${amount}` : ''}`);
    const short = /\bstcg\b|\bshort[- ]term\b|\bintraday\b/i.test(t) ? ' stcg' : '';
    if (amount || /\b(?:ltcg|stcg|shares?|stocks?|profit)\b/i.test(t)) return one('Tax on a share profit', 'What is left after tax and charges', `/tax ${amount || 200000}${short}`, amount ? undefined : '₹2 lakh is an example: type your own profit.');
  }
  if (explain || INTEREST_RATE_RE.test(t)) return null;

  const cheap = /\b(?:under|below|less than|up\s?to|within)\s*(?:₹|rs\.?|inr)?\s*(\d{1,5})\b(?!\s*(?:%|pe\b|p\/e))/i.exec(t)?.[1];
  if (/\b(?:stocks?|shares?)\b/i.test(t) && (cheap || /\bpenny\b/i.test(t))) return one(`Shares priced under ₹${cheap || 10}`, `The most traded shares priced under ₹${cheap || 10}`, `/under ${cheap || 10}`, /\bbest\b|\bgood\b|\btop\b/i.test(t) ? NO_PICKS : undefined);

  if (/\b(?:fiis?|diis?|fpis?|foreign investors?)\b/i.test(t)) return one('FII and DII money', 'What FIIs and DIIs bought and sold', '/fiidii', whenIn(t) || new RegExp(`\\b${MONTH}\\b`, 'i').test(t) || /\b(?:week|month|quarter|year)\b/i.test(t) ? 'This is for the latest session only. What they bought and sold over a week, a month or a year is not held here.' : undefined);
  if (/\bsensex\b/i.test(t)) return one('Sensex', 'Nifty 50, and what we hold on the Sensex', '/sensex');
  if (/\b(?:predict\w*|forecast|tomorrow|next week|will)\b/i.test(t) && /\bnifty\b/i.test(t)) {
    const index = /\bbank\s*nifty\b/i.test(t) ? 'BANKNIFTY' : 'NIFTY';
    return {
      goal: `${index === 'NIFTY' ? 'Nifty' : 'Bank Nifty'}: what option prices expect`,
      steps: [
        { title: 'The move option prices allow for, by expiry', command: `/expiries ${index}` },
        { title: 'Where the market stands', command: '/pulse' },
      ],
      caution: 'Nobody can know tomorrow\'s close. This is what traders have paid for, not a forecast.',
    };
  }
  if (/\b(?:usd|dollar|rupee|inr|euro|pound|yen|dirham|forex)\b/i.test(t) && /\b(?:rates?|today|now|prices?|inr|rupee|aaj|level)\b/i.test(t)) return one('Rupee exchange rates', 'The rupee against major currencies', '/fx');
  if (/\b(?:gold|sona)\b/i.test(t) && /\b(?:prices?|rates?|today|now|bhav|aaj)\b/i.test(t)) return one('Gold price', 'Gold funds and bonds at the last close, and the price per 10 grams as last recorded', '/gold');
  if (/\b(?:silver|chandi|crude|oil|copper|natural gas|commodit(?:y|ies))\b/i.test(t) && /\b(?:prices?|rates?|today|now|bhav|aaj)\b/i.test(t) && !/\b(?:stocks?|shares?|impact|effect)\b/i.test(t)) return one('Commodity prices', 'Gold and silver in rupees now, and world prices as last recorded', '/commodities');
  if (/\b(?:bitcoin|crypto|ethereum)\b/i.test(t) && /\b(?:prices?|rates?|today|now)\b/i.test(t)) return one('Crypto prices', 'Bitcoin and ether as last recorded', '/crypto');
  if (/\b(?:inflation|cpi)\b/i.test(t) && !/\b(?:impact|effect|stocks?)\b/i.test(t)) return one('Inflation in India', 'Consumer inflation by year', '/inflation');
  if (/\bgdp\b/i.test(t) && !/\b(?:impact|effect|stocks?)\b/i.test(t)) return one('India GDP growth', 'GDP growth by year', '/gdp');

  const sectors = sectorQuestion(t, ontology, ADVICE_RE.test(t));
  if (sectors) return sectors;
  if (/\b(?:stocks?|shares?) to (?:buy|invest)\b|\b(?:best|good|top|konsa|kaunsa|which)\b.*\b(?:stocks?|shares?)\b.*\b(?:buy|invest|kharid\w*|intraday|today|aaj|double)\b|\bmulti\s?baggers?\b|\bwhich\b(?!.*\bif\b).*\b(?:stocks?|shares?)\b.*\b(?:will|would|going to|can|may|could)\b.*\b(?:go up|go down|rise|fall|grow|double|jump|rally|gain|perform)\b|\b(?:sure\s?shot|intraday|stock|share|trading) tips?\b|\bguarantee\w*\b.*\b(?:returns?|profits?)\b/i.test(t)) {
    return {
      goal: 'We do not pick stocks: here is what moved',
      steps: [
        { title: 'Top gainers and losers', command: '/movers' },
        { title: 'Stocks near their 52-week high', command: '/newhighs' },
      ],
      caution: NO_CALLS,
    };
  }

  if (/\bgold\b/i.test(t) && /\b(?:good time|right time|should i (?:buy|invest))\b/i.test(t)) return one('Gold price', 'Gold funds and bonds at the last close', '/gold', 'Nobody can know the right day to buy.');
  if (/^should i invest\b|\b(?:safe|good time|right time|sahi time)\b.*\b(?:to (?:buy|invest|enter)|(?:money|paisa)\b.*\b(?:shares?|stocks?|market))\b|\b(?:money|paisa)\b.*\bsafe\b/i.test(t)) return { ...marketPlan(), goal: 'Where the market stands', caution: 'Nobody can know the right day to buy, and shares can lose money. These are the facts from the last session.' };
  if (MARKET_WORD.test(t) && (WHY_RE.test(t) || /\bkais[aei]\b/i.test(t) || (MOVE_RE.test(t) && /\b(?:today|aaj|now)\b/i.test(t)))) return marketPlan();
  if (/^(?:bank\s*)?nifty(?:\s*(?:50|bank))?\b/i.test(t) && /\b(?:today|now|price|level|live|aaj|kitna|close)\b/i.test(t)) return one('Nifty 50 and Bank Nifty', 'Where the market stands', '/pulse');
  return null;
}

/** "Fire for 50000 per month" is spending; "fire for 2 crore" is the corpus someone hopes to reach. */
function firePlan(t: string, amount: number | undefined, profile?: PersonalizationProfile): Plan {
  const corpus = amount && (/\bcorpus\b/i.test(t) || amount >= 1e7) && !/\b(?:per|a|every|each) month\b|\bmonthly\b/i.test(t) ? amount : null;
  const yearly = /\b(?:per|a|every|each) (?:year|annum)\b|\byearly\b|\bannual(?:ly)?\b/i.test(t);
  const saved = profile && isOwnFigure(profile, 'monthlyExpense') ? profile.monthlyExpense : 0;
  const spend = corpus ? Math.round(corpus / 360) : amount ? Math.round(yearly ? amount / 12 : amount) : saved || 100_000;
  return {
    goal: corpus ? `Retiring on ${shortInr(corpus)}: about ${shortInr(spend)} a month` : `Retiring on ${shortInr(spend)} a month`,
    steps: [
      { title: 'The savings it takes', command: `/fire ${spend}` },
      { title: 'How savings could grow, in good and bad years', command: '/montecarlo' },
      { title: 'What a year of parked cash leaves after tax', command: '/cashpark 1000000', optional: true },
    ],
    caution: corpus
      ? `${shortInr(corpus)} supports about ${shortInr(spend)} a month at 30 times a year's spending.`
      : amount
        ? yearly
          ? `${shortInr(amount)} a year is ${shortInr(spend)} a month.`
          : undefined
        : saved
          ? `Uses the ${shortInr(spend)} monthly expense saved in your profile.`
          : '₹1 lakh a month is an example: type your own, such as "fire for 60000 per month".',
  };
}

function marketPlan(): Plan {
  return {
    goal: "What moved the market",
    steps: [
      { title: 'Rises, falls and the main indices', command: '/pulse' },
      { title: 'NSE sectors, best first', command: '/sectorboard' },
      { title: 'Who holds index futures', command: '/partoi' },
      { title: 'News, newest first', command: '/news' },
    ],
  };
}

/** Kinds of company people ask for by a word that is not a sector's name, with the NSE index that follows them. */
export const THEMES: [RegExp, string][] = [
  [/\brail(?:ways?)?\b/i, 'Nifty India Railways PSU'],
  [/\b(?:ev|electric vehicles?)\b/i, 'Nifty EV & New Age Automotive'],
  [/\b(?:psu|public sector) banks?\b/i, 'Nifty PSU Bank'],
  [/\bpsus?\b/i, 'Nifty PSE'],
  [/\bcements?\b/i, 'Nifty Cement'],
  [/\bdefen[cs]e\b/i, 'Nifty India Defence'],
  [/\b(?:sugar|ethanol)\b/i, 'Nifty Sugar & Ethanol'],
  [/\b(?:solar|renewables?|green energy|wind energy|coal)\b/i, 'Nifty Energy'],
  [/\bpower\b/i, 'Nifty Power'],
  [/\bchemicals?\b/i, 'Nifty Chemicals'],
  [/\btelecom\b/i, 'Nifty Telecommunications'],
  [/\b(?:tourism|hotels?|travel)\b/i, 'Nifty India Tourism'],
  [/\binsurance\b/i, 'Nifty Insurance'],
  [/\bdividends?\b/i, 'Nifty Dividend Opportunities 50'],
];
const HELLO_RE = /^(?:hi+|hello|hey|namaste|namaskar|help|thanks?|thank you|what can you do|how (?:do|does) (?:this|it) work)(?:\s+(?:there|ji|bhai|sir|team))?[!.?\s]*$/i;

/** Words in many questions and many command descriptions alike, so a match on one says nothing. */
const COMMON = stemSet('best good top new old buy sell invest investing investor money price prices value today daily company companies nse bse one two per based live long term short need want know like use using between difference beginners guide interest rate ratio trading capital work stop loss');

/** The commands whose help is about the specific words of a question. Common market words on their own match nothing. */
export function matchingTools(text: string, commands: CommandMeta[], limit = 5): { c: CommandMeta; hits: number }[] {
  const words = salientTerms(text.replace(/\bp\/e\b/gi, 'multiple')).filter((w) => w.length > 2 && !GENERIC.has(w) && !COMMON.has(w));
  const phrase = text.toLowerCase().replace(/^(?:what(?:'s| is| are)|explain|define|show(?: me)?|how (?:does|do)|meaning of)\s+(?:the |an? )?|\s+(?:mean|work|works|today|now)\b|[?!.,]/g, '').trim();
  return commands
    .map((c) => {
      const has = stemSet(`${c.id} ${c.help.replace(/\bP\/E\b/g, 'multiple')}`);
      // "Max pain", word for word in a command's help, is about that command.
      const exact = phrase.includes(' ') && [c.help, pillLabel(`/${c.id}`)].some((x) => x.toLowerCase().includes(phrase)) ? 10 : 0;
      return { c, hits: words.filter((w) => has.has(w)).length + (words.includes(c.id) ? 1 : 0) + exact };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, limit);
}

const NO_FUNDS = 'Past returns say nothing certain about the next ones, and we do not pick funds.';
const FUND_KIND = /\b(?:(?:large|mid|small|flexi|multi)[ -]?cap|elss|index|gold|silver|liquid|overnight|arbitrage)\b/i;
const MONEY = '(?:(?:us |uae )?(?:dollars?|dirhams?)|usd|euros?|eur|pounds?|gbp|yen|jpy|aed|rupees?|inr)';
const CONVERT_RE = new RegExp(`\\d[\\d,.]*\\s*(?:(?:k|lakhs?|crores?|thousand|million)\\s+)?${MONEY}\\s+(?:in|to|into)\\s+(?:indian\\s+)?${MONEY}\\b`, 'i');

/** Plain questions about funds, ETFs, currencies, yields and yearly figures that one card answers. */
function fundsAndMacroPlan(t: string, sym?: string): Plan | null {
  if (/\b(?:impact|effect|affect\w*|why|news)\b/i.test(t)) return null;
  const has = (re: RegExp) => re.test(t);
  const without = (filler: RegExp) => t.replace(filler, ' ').replace(/[?!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (has(/\bnavs?\b/i)) {
    const name = without(/\b(?:what(?:'s| is)?|the|navs?|of|for|current|latest|today(?:'s)?|now|price|mutual|funds?|show|tell|me|ka|ki|kya|hai)\b/gi);
    return one('Fund NAV', 'The latest NAV and how it has changed', name ? `/fund ${name}` : '/amfi');
  }
  if (has(/\bvix\b/i) && !has(/\b(?:us|cboe)\b/i)) return one('India VIX', 'The swing traders expect in the Nifty', '/vix');
  if (has(/^(?:what (?:is|are|does)|explain|define|meaning of|how (?:does|do))\b/i) && !has(/\b(?:today|now|rate|price|india(?:'s)?|us)\b/i)) return null;
  if (has(/\bban(?:ned)?\b/i) && has(/(?:\bf\s?&\s?o\b|\bfno\b|\bf and o\b|\bfutures\b|\bban list\b)/i)) {
    // "Is sail in the F&O ban": a name that is also a word goes along as typed, and the card reads it.
    const named = sym || /^is\s+(?!any\b|there\b|the\b)(.{2,30}?)\s+(?:in|on|under)\b/i.exec(t)?.[1];
    return one('F&O ban', 'Stocks in the F&O ban', `/foban${named ? ` ${named}` : ''}`);
  }
  if (has(/\b(?:fiis?|diis?|fpis?|foreign investors?)\b/i) && has(/\b(?:futures?|longs?|short|positions?|open interest)\b/i) && !has(/\blong[- ]term\b/i)) return one('Who holds index futures', 'Who holds index futures', '/partoi');
  if (has(/\b(?:sgbs?|sovereign gold bonds?)\b/i)) return one('Sovereign gold bonds', 'Gold bonds at the last close', '/sgb');
  const ranks = has(/\b(?:best|top|good|which|highest|rank\w*|should i)\b/i);
  if (!sym && has(/\betfs?\b/i) && !has(/\b(?:vs\.?|versus|or|better|difference|tax\w*|hold\w*)\b/i)) {
    const kind = without(/\b(?:what|list|all|of|the|best|top|good|which|highest|should|i|buy|in|india|indian|show|me|prices?|rates?|today|now|etfs?|traded|most|on|nse)\b/gi);
    return one('ETFs', 'ETFs by value traded', `/etfs${kind ? ` ${kind}` : ''}`, ranks ? NO_FUNDS : undefined);
  }
  if (ranks && has(/\bfunds?\b/i) && !has(/\b(?:hold\w*|own\w*|vs\.?|versus|tax\w*|hedge|sips?)\b/i)) {
    const kind = FUND_KIND.exec(t)?.[0];
    if (kind) return one(`Funds: ${kind.toLowerCase()}`, 'Funds of this kind by past return', `/mfrank ${kind.toLowerCase().replace('-', ' ')}`, NO_FUNDS);
    if (has(/\bmutual\b/i)) return one('Mutual funds by kind', 'How many funds there are of each kind', '/mfcat', NO_FUNDS);
  }
  const convert = CONVERT_RE.exec(t)?.[0];
  if (convert) return one('Rupee exchange rates', 'The amount at the latest rate', `/fx ${convert}`);
  const other = /\b(euro|pound|yen|dirham)s?\b/i.exec(t)?.[1];
  if (other && has(/\b(?:rates?|today|now|prices?|inr|rupee|aaj|level)\b/i)) return one('Rupee exchange rates', `The rupee against the ${other.toLowerCase()}`, `/fx ${other.toLowerCase()}`);
  if (has(/\byield curve\b/i)) return one('Yields by length of loan', 'US government yields as last recorded', '/yieldcurve');
  if (has(/\b(?:bonds?|treasury|g-?secs?|gilts?|10[- ]?year)\b.*\byields?\b|\byields?\b.*\b(?:bonds?|treasury)\b/i)) return one('Bond yields', 'Indian bond prices now, and US yields as last recorded', '/yields');
  if (has(/\b(?:bitcoin|btc|ethereum|ether|crypto)\b/i) && has(/\b(?:up|down|doing|fall\w*|fell|ris\w+|rose|kitna|level)\b/i) && !has(/\b(?:tax\w*|stocks?|shares?)\b/i)) return one('Crypto prices', 'Bitcoin and ether as last recorded', '/crypto');
  if (has(/\b(?:forex|foreign(?: exchange)?)\s+reserves?\b/i)) return one('Foreign reserves', "India's reserves by year", '/reserves');
  if (has(/\b(?:trade|current account)\s+(?:deficit|balance|surplus)\b/i)) return one('Trade and current account', "India's balance by year", '/tradebal');
  return null;
}

/** `active` is the stock of the answer above, for a question such as "and its dividend". */
export function planQuery(text: string, ontology: StockOntology, profile?: PersonalizationProfile, active?: string): Plan | null {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t.startsWith('/') || t.split(' ').length > 24) return null;

  if (HELLO_RE.test(t)) return one('What you can ask', 'Every command, by subject', '/help');
  if (DAY_RE.test(t)) {
    return {
      goal: 'The market today, in four steps',
      steps: [
        { title: 'Where the market stands', command: '/pulse' },
        { title: 'Who holds index futures', command: '/partoi' },
        { title: 'Stocks that stood out', command: '/tape' },
        { title: 'Stocks in a steady uptrend', command: '/minervini', optional: true },
      ],
    };
  }

  const { stocks, unclear } = stocksInSentence(t, ontology);
  const syms = [...new Set(stocks.map((s) => s.sym))];
  const sym = syms[0];
  const nameOf = (s: string) => ontology.resolveExact(s)?.shortName || s;

  const followUp = active && !sym && !unclear.length ? aboutActive(t, active) : null;
  const about = followUp && planQuery(followUp, ontology, profile);
  if (about) return { ...about, caution: [`For ${nameOf(active!)}, from the answer above.`, about.caution].filter(Boolean).join(' ') };

  const plain = savedAsk(t, syms) || fixedAsk(t, Boolean(sym || unclear.length));
  if (plain) return plain;
  const absent = unclear.find((u) => u.typed.toLowerCase() in NOT_LISTED);
  if (absent && !WHY_RE.test(t)) return one(`"${absent.typed}"`, 'Whether it is listed', `/which ${absent.typed}`);
  const openOn = marketOpenQuestion(t);
  if (openOn) return one('Is the market open', 'Market hours and holidays', `/marketopen ${openOn}`);
  if (MARKET_RE.test(t)) return marketPlan();
  const money = !sym || /\btax/i.test(t) ? moneyAsk(t) : null;
  if (money) return money;
  const why = WHY_RE.test(t) && MOVE_RE.test(t);
  const whatIf = /\bwhat\s+if\b/i.test(t) || (/\b(?:if|agar)\b/i.test(t) && askedMove(t) !== null && MOVE_RE.test(t));

  if (!why && !whatIf) {
    const pair = comparedStocks(t, stocks, ontology);
    if (pair && 'unclear' in pair) return one(`Which company is "${pair.unclear}"?`, 'Companies with that name', `/which ${pair.unclear}`);
    if (pair && pair.syms.length > 2) return one(`Side by side: ${pair.syms.map(nameOf).join(', ')}`, 'Prices rebased to 100', `/compare ${pair.syms.slice(0, 4).join(' ')}`);
    if (pair) {
      const [a, b] = pair.syms;
      return {
        goal: `${nameOf(a)} (${a}) against ${nameOf(b)} (${b})`,
        steps: [
          { title: 'Returns, risk and delivery, side by side', command: `/deepcompare ${a} ${b}` },
          { title: 'Price ratio against its usual range', command: `/pairs ${a} ${b}`, optional: true },
          { title: `Nine price and delivery checks · ${a}`, command: `/fscore ${a}`, optional: true },
          { title: `Latest news · ${a}`, command: `/news ${a}`, optional: true },
        ],
        caution: /long|investor|5y|valuation|better|buy/i.test(t) ? NO_CALLS : undefined,
      };
    }
    const other = sym ? null : otherPair(t);
    if (other) return other;
  }

  if (sym && syms.length === 1 && !unclear.length && !why && !whatIf) {
    const fact = stockAsk(t, `${t.slice(0, stocks[0].start)} ${t.slice(stocks[0].end)}`, sym, nameOf(sym));
    if (fact) return fact;
  }

  const optionsAsked = /\b(?:option chain|pcr|put[- ]call ratio|max pain)\b/i.test(t) && !(/^(?:what is|explain|define)\b/i.test(t) && !sym && !/\bnifty\b/i.test(t));
  const expiryAsked = /\bexpir(?:y|ies)\b/i.test(t) && /\b(?:when|next|dates?|kab)\b/i.test(t) && !/\boption chain\b/i.test(t);
  if (DERIV_RE.test(t) || optionsAsked || expiryAsked) {
    const index = /\bbank\s*nifty\b/i.test(t) ? 'BANKNIFTY' : /\bfin\s*nifty\b/i.test(t) ? 'FINNIFTY' : /\bmid\s*cap\s*nifty\b/i.test(t) ? 'MIDCPNIFTY' : 'NIFTY';
    const on = sym || (unclear.length ? null : index);
    if (on) {
      if (expiryAsked) return one('Expiry dates', 'Coming option expiries', `/expiries ${on}`);
      if (/\bmax pain\b/i.test(t)) return one('Max pain', 'Where option buyers would be paid the least', `/maxpain ${on}`);
      if (optionsAsked && !/\boption chain\b/i.test(t)) return one('Put-call ratio', 'Open puts for each open call', `/pcr ${on}`);
      return {
        goal: `Options on ${on}`,
        steps: [
          { title: 'Open calls and puts at each strike', command: `/optionchain ${on}` },
          { title: 'Put-call ratio by expiry', command: `/pcr ${on}` },
          ...(sym ? [] : [{ title: 'Who holds index futures', command: '/partoi' }]),
          ...(DERIV_RE.test(t) ? [{ title: 'Stocks in the F&O ban', command: '/foban', optional: true }] : []),
        ],
      };
    }
  }

  const figures = fundsAndMacroPlan(t, sym);
  if (figures) return figures;

  const list = sym || unclear.length || why || whatIf ? null : marketAsk(t, ontology);
  if (list) return list;

  if (TECH_RE.test(t) && sym) {
    return {
      goal: `${nameOf(sym)}: trend and price levels`,
      steps: [
        { title: 'Price, averages and usual range', command: `/ta ${sym}` },
        { title: 'Trend over days, weeks and months', command: `/mtf ${sym}` },
        { title: 'Levels between the year\'s high and low', command: `/fib ${sym}` },
        { title: 'How much it moves on a bad day', command: `/var ${sym}`, optional: true },
      ],
    };
  }

  const ts = TEARSHEET_RE.exec(t);
  if (ts) {
    if (sym) {
      return {
        goal: `${nameOf(sym)} (${sym}) in short`,
        steps: [
          { title: 'Price, trend and averages', command: `/ta ${sym}` },
          { title: 'Nine price and delivery checks', command: `/fscore ${sym}` },
          { title: 'What the price assumes', command: `/dcf ${sym}`, optional: true },
          { title: 'News and exchange filings', command: `/news ${sym}`, optional: true },
        ],
        caution: NO_CALLS,
      };
    }
    const ent: OntologySeed | undefined = ontology.resolveExact(ts[1]);
    if (ent?.type === 'INDEX') {
      return {
        goal: `Index Desk · ${ent.name}`,
        steps: [
          { title: 'Market pulse & mood', command: '/pulse' },
          { title: 'NSE sectors, best first', command: '/sectorboard' },
          { title: 'Who holds index futures', command: '/partoi' },
        ],
      };
    }
    if (ent?.type === 'SECTOR') {
      return {
        goal: `Sector Desk · ${ent.name}`,
        steps: [
          { title: `${ent.name} sector overview`, command: `/sector ${ent.name}` },
          { title: 'Sector rotation against the Nifty', command: '/rrg' },
          { title: `Latest ${ent.name} headlines`, command: `/news ${ent.name}`, optional: true },
        ],
      };
    }
  }

  if (/\b(?:fii|dii).*(?:oi|participant|derivatives|positioning)\b|\bparticipant oi\b/i.test(t)) {
    return {
      goal: 'FII / DII / Pro Derivatives Positioning',
      steps: [
        { title: 'Participant F&O net OI', command: '/partoi' },
        { title: 'Market pulse & mood', command: '/pulse' },
        { title: 'Live institutional flow tape', command: '/tape' },
      ],
    };
  }

  // "IRCTC ex dividend date": "ex" is no part of the name.
  const exDate = t.replace(/\bex[- ]?(?=dividend|date|bonus|split)/gi, '');
  const clear = exDate === t ? { stocks, unclear } : stocksInSentence(exDate, ontology);
  const event = why || whatIf || clear.unclear.length || syms.length > 1 ? null : eventQuestion(t, clear.stocks[0]?.sym);
  if (event) return one(event.title, event.title, event.command);

  const filings = { title: 'Latest BSE corporate filings & notices', command: '/bse' };
  const deals = { title: 'NSE & BSE bulk and block deals tape', command: '/tape deals' };
  if (!sym && !unclear.length && /\b(?:bse.*filings?|corporate filings?|board meetings?|bulk.*deals?|block.*deals?)\b/i.test(t)) {
    return {
      goal: 'NSE & BSE Filings & Institutional Deals Wire',
      steps: [
        ...(/\bdeals?\b/i.test(t) ? [deals, filings] : [filings, deals]),
        { title: 'High-delivery accumulation leaders', command: '/delivleaders', optional: true },
      ],
    };
  }

  if (whatIf && (sym || MARKET_WORD.test(t) || askedMove(t) !== null) && !unclear.length) {
    const move = askedMove(t);
    if (sym && move !== null) {
      const shown = `${move > 0 ? '+' : ''}${move}%`;
      return {
        goal: `What if ${nameOf(sym)} moves ${shown}?`,
        steps: [
          { title: `The price after a move of ${shown}`, command: `/move ${move} ${sym}` },
          { title: 'Price, trend and averages', command: `/ta ${sym}` },
          { title: 'How much it moves on a bad day', command: `/var ${sym}`, optional: true },
        ],
        caution: NO_CALLS,
      };
    }
    if (sym && /\binvest|\bput\b|\bbought\b|\bbuy\b/i.test(t)) return one(`${nameOf(sym)}: how it has done so far`, 'Past returns', `/returns ${sym}`, 'Past returns say nothing certain about the next ones.');
    return one(sym ? `What if ${nameOf(sym)} moves?` : 'What if the market moves?', 'Pick a move and a stock', `/whatif ${[move, sym].filter((x) => x != null).join(' ')}`.trim());
  }

  if (isAnomalyIntentQuery(t)) {
    if (sym && /\b(?:on|for|of|in|check|profile|scan)\b/i.test(t)) {
      return {
        goal: `Anything unusual in ${nameOf(sym)} (${sym})`,
        steps: [
          { title: `Run all ${ALGO_COUNT} detectors on ${sym}`, command: `/anomalies ${sym}` },
          { title: 'Price, trend and averages', command: `/ta ${sym}` },
          { title: 'How much it moves on a bad day', command: `/var ${sym}`, optional: true },
        ],
      };
    }
    return {
      goal: `Market anomaly scan · ${t}`,
      steps: [
        { title: 'Run the detectors that fit your words', command: `/anomalies ${t}` },
        { title: 'Today’s NSE & BSE market pulse & breadth', command: '/pulse', optional: true },
      ],
    };
  }

  if (sym && why) return one(`Why ${nameOf(sym)} moved`, `Why ${nameOf(sym)} moved`, `/why ${sym}`);

  const ipoOrIndex = ipoQuestion(t) || indexQuestion(t);
  // "LG Electronics IPO listing price": a company that trades already has its own line there.
  if (ipoOrIndex?.steps[0].command === '/ipo' && sym && syms.length === 1) return one(`${nameOf(sym)} IPO`, 'What NSE lists for it', `/ipo ${sym}`);
  if (ipoOrIndex) return ipoOrIndex;

  if (!sym && /\b(?:risky|riskiest|high(?:est)?[- ]risk|(?:most|highly) volatile|high volatility)\b/i.test(t) && /\b(?:stocks?|shares?|(?:small|mid|large)\s?caps?)\b/i.test(t)) return one('The shares that swing the most', 'Most volatile of the leading shares', '/highbeta');
  const isLowVol = /\b(?:safe(?:st)?|low(?:est)?[- ]risk|low\s*vol(?:atility)?|least volatile)\s+(?:(?!to\b|in\b)\S+\s+){0,2}(?:stocks?|shares?|(?:small|mid|large)\s?caps?)\b/i.test(t);
  if (!sym && !unclear.length && (isLowVol || /\b(?:minervini|breakout stocks?)\b/i.test(t))) {
    return {
      goal: isLowVol ? 'Stocks that swing the least' : 'Stocks in a steady uptrend near their high',
      steps: [
        { title: isLowVol ? 'Calmest risers' : 'Steady uptrends near the high', command: isLowVol ? '/lowvol' : '/minervini' },
        ...(isLowVol ? [{ title: 'About low-volatility investing', command: '/learn lowvol' }] : []),
        { title: 'Best one-year return for the risk', command: '/sharpe1y' },
        { title: 'Where the market stands', command: '/pulse', optional: true },
      ],
    };
  }

  if (sym) {
    if (INTEREST_RATE_RE.test(t) || /\b(?:who is|ceo|chairman|founder|news|headlines?|latest on)\b/i.test(t) || syms.length > 1) return null;
    const name = nameOf(sym);
    if (ADVICE_RE.test(t)) {
      return {
        goal: `${name}: the facts, not a call`,
        steps: [
          { title: 'Price, trend and averages', command: `/ta ${sym}` },
          { title: 'Nine price and delivery checks', command: `/fscore ${sym}` },
          { title: 'How much it moves on a bad day', command: `/var ${sym}`, optional: true },
        ],
        caution: NO_CALLS,
      };
    }
    for (const [re, id, title] of ABOUT_ONE) if (re.test(t)) return one(`${name} · ${title}`, title, `/${id} ${sym}`);
    const beside = `${t.slice(0, stocks[0].start)} ${t.slice(stocks[0].end)}`;
    const price = pricePlan(sym, name, beside);
    if (price) return price;
    const rest = beside.replace(/\b(?:shares?|stocks?|ltd|limited|ka|ki|ke)\b|[?!.@\s]/gi, '');
    const when = whenIn(beside);
    if (when && PRICE_RE.test(t)) return one(`${name} price`, 'Past closes', `/history ${sym} ${when}`);
    if (PRICE_RE.test(t) || !rest) return one(`${name} price`, 'Last price', `/quote ${sym}`);
    if (when && /\b(?:how|did|done|perform\w*|moved?|last|past)\b/i.test(beside)) return one(`${name} · Past returns`, 'Past returns', `/returns ${sym} ${when}`);
    if (/\b(?:how(?:'s| is)?|kais[aei]|doing|performing|outlook)\b/i.test(t)) return one(name, 'Price, trend and averages', `/ta ${sym}`);
    return null;
  }

  if (unclear.length) return one(`Which company is "${unclear[0].typed}"?`, 'Companies with that name', `/which ${unclear[0].typed}`);
  if (/^(?:mid\s?cap nifty|nifty mid\s?cap select)\b[?.! ]*$/i.test(t)) return one('Nifty Midcap Select', 'Last price', '/quote Nifty Midcap Select');
  const index = /\b(?:bank\s?nifty|nifty\s?bank)\b/i.test(t) ? 'BANKNIFTY' : /\bnifty(?:\s?50)?(?=(?:\s+(?:in|for|over|last|past|of|the|this|one|\d{1,2}))*(?:\s*-?\s*(?:years?|yrs?|months?|mos?|weeks?|days?|ytd|[ymw]))?\s+(?:returns?|chart|graph|history|rsi|macd|volatility|drawdown|support|seasonality|moving|pivots?|super\s?trend|atr|adx|stochastic|cci|heikin|candles?|candlesticks?|gap|daily range|day'?s? range|ohlc|breakout|bollinger)\b|$|\?)/i.test(t) ? 'NIFTY' : null;
  if (index) {
    const name = index === 'NIFTY' ? 'Nifty 50' : 'Nifty Bank';
    const about = pricePlan(index, name, t) ?? (/^(?:bank\s?nifty|nifty(?:\s?(?:50|bank))?)(?:\s+(?:kahan?|kidhar|where|hai|abhi|is|pe|par))*\s*\??$/i.test(t) ? one(name, 'Last price', `/quote ${index}`) : null);
    if (about) return about;
  }
  const other = indexIn(t);
  const ofOther = other && !/^Nifty (?:50|Bank)$/.test(other) && (pricePlan(other, other, t) ?? (t.replace(/[?.! ]+$/, '').length <= other.length ? one(other, 'Last price', `/quote ${other}`) : null));
  if (ofOther) return ofOther;
  const everyday = everydayPlan(t, ontology, profile);
  if (everyday) return everyday;
  const named = namedCard(t) || factAsk(text);
  if (named) return named;
  // "Integrated industries share price": a share was asked for by a name no listed company has.
  const asked = /^(?:what(?:'s| is)\s+)?(?:the\s+)?(.{2,40}?)(?:'s)?\s+(?:shares?|stocks?)\s+(?:ka\s+|ki\s+)?(?:price|rate|bhav)\b/i.exec(t)?.[1];
  if (asked && !/\bcaps?\b/i.test(asked) && asked.split(' ').some((w) => !QUESTION_WORDS.has(w.toLowerCase()) && !EVERYDAY_WORDS.has(w.toLowerCase()))) return one(`"${asked}"`, 'Companies with that name', `/which ${asked}`);
  const misspelt = /^(?:what(?:'s| is)\s+)?(?:the\s+)?([a-z&.]{4,20}(?:\s+[a-z&.]{3,20})?)\s+(?:price|rate|bhav|quote|results?|chart|dividend)\b/i.exec(t)?.[1];
  if (misspelt && closeNames(misspelt, ontology).length) return one(`"${misspelt}"`, 'Companies with that name', `/which ${misspelt}`);
  return null;
}

/** The stocks a question sets side by side, or the side that could be several companies. Null when it is not a comparison of stocks. */
function comparedStocks(t: string, stocks: { sym: string; start: number; end: number }[], ontology: StockOntology): { syms: string[] } | { unclear: string } | null {
  const syms = [...new Set(stocks.map((s) => s.sym))];
  const asked = /\b(?:vs\.?|versus|v\/s)(?=\s)|\b(?:compare|contrast|better|difference between|head[- ]to[- ]head)\b/i.test(t);
  if (syms.length > 1) {
    const beside = stocks.slice(1).some((s, i) => /^\s*(?:,|&|vs\.?|versus|v\/s|or|and|ya|aur|with|than|se)\s*$/i.test(t.slice(stocks[i].end, s.start)));
    return asked || beside ? { syms } : null;
  }
  if (!asked) return null;
  // One side was not recognised on its own ("idea vs airtel"): read each side again as the name of a share.
  const sides = t
    .replace(/^.*?\b(?:compare|contrast|which is better|difference between|head[- ]to[- ]head)\b(?:\s+(?:between|of))?\s*,?\s*/i, '')
    .split(/\s+(?:vs\.?|versus|v\/s|or|and|with)\s+/i);
  if (sides.length !== 2) return null;
  const read = sides.map((s) => stocksInSentence(`${s.replace(/[?.!]+$/, '')} share price`, ontology));
  if (read.every((r) => r.stocks.length === 1) && read[0].stocks[0].sym !== read[1].stocks[0].sym) return { syms: read.map((r) => r.stocks[0].sym) };
  const which = read.find((r) => r.unclear.length)?.unclear[0].typed;
  return which && read.some((r) => r.stocks.length || r.unclear.length) && read.every((r) => r.stocks.length || r.unclear.length) ? { unclear: which } : null;
}

/** A plan with one step is that step's own card, with the plan's note in front of its first line. */
export function withPlanNote(plan: Plan, card: CardPayload): CardPayload {
  if (!plan.caution || !card.card) return card;
  return { ...card, card: { ...card.card, sub: [plan.caution, card.card.sub].filter(Boolean).join(' ') } };
}

function firstSentence(s: string): string {
  const clean = s
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('|') && !l.startsWith('---'))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const idx = clean.search(/(?<=[.!?])\s+(?=[A-Z0-9])/);
  const sent = idx > 0 ? clean.slice(0, idx) : clean;
  return sent.length > 180 ? sent.slice(0, 177).replace(/\s\S*$/, '') + '…' : sent;
}

function clipWords(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  const base = sp >= Math.floor(max * 0.55) ? cut.slice(0, sp) : cut;
  return base.replace(/[\s·,:;(\/-]+$/, '') + '…';
}

/** Closes a plan of several steps: the first finding in full, then one row for each step. */
export function buildPlanWrapUpCard(plan: Plan, done: PlanDone[], nextPills: string[]): CardPayload {
  const ran = done.filter((d) => !d.error && d.summary);
  const failed = done.filter((d) => d.error && !d.step.optional);
  const total = Math.max(ran.length, done.filter((d) => !d.step.optional || !d.error).length);
  const tally = ran.map((d) => d.card?.tally).find(Boolean);
  const badge = tally || `${ran.length} of ${total} done`;
  const tone = failed.length > 0 ? 'warn' : ran.length === 0 ? 'down' : 'up';
  const lead = ran[0]?.summary ? firstSentence(ran[0].summary) : `${ran.length} of ${total} steps gave an answer.`;

  const chips = ran.slice(0, 4).map((d) => ({
    label: clipWords(d.step.title.split(':')[0], 30),
    detail: clipWords(firstSentence(d.summary || ''), 88),
    tone: 'up',
  }));

  const rows = [
    ...ran.map((d) => ({
      cells: [d.step.title.split(':')[0], clipWords(firstSentence(d.summary || ''), 120), 'Done'],
      tones: ['', '', 'up'],
      action: d.command,
    })),
    ...failed.map((d) => ({
      cells: [d.step.title.split(':')[0], clipWords(d.error || 'Unavailable', 88), 'Check'],
      tones: ['', '', 'warn'],
      action: d.command,
    })),
  ];

  return {
    card: {
      kicker: 'In short',
      accent: failed.length === 0 ? 'blue' : 'saffron',
      headline: plan.goal,
      sub: plan.caution || `From ${ran.length} ${ran.length === 1 ? 'card' : 'cards'} above. Tap a row to open one.`,
      tone,
      blocks: [
        {
          type: 'verdict',
          title: 'First finding',
          badge,
          tone,
          summary: lead,
          items: chips,
        },
        ...(rows.length
          ? [
              {
                type: 'table' as const,
                title: 'Every step',
                headers: ['Step', 'What it found', 'Status'],
                rows,
              },
            ]
          : []),
      ],
    },
    summary: `${plan.goal}: ${lead}`,
    sources: [...new Set(ran.flatMap((d) => d.card?.sources || []))],
    pills: nextPills.slice(0, 5),
  };
}
