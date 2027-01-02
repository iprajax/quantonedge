/**
 * Plain sentences whose meaning is clear from a few words: things to do with what is saved here ("add ITC to my watchlist"),
 * sums with money, one fact about one stock, and lists of the market by their everyday name. Each gives the command that answers it.
 */
import { MARKET_LABELS } from '../core/marketWording';
import { extractPersonalFacts } from '../core/personalization';
import type { StockOntology } from '../core/stockOntology';
import { stemSet } from '../core/webIntent';
import { PLAIN_NAMES } from './contextPills';
import { shortInr } from './format';
import { amountsIn, one, percentIn, whenIn, yearsIn, type Plan } from './planner';
import { periodIn, scopeIn } from './sectorQuestions';

const EXPLAIN_RE = /^(?:what(?:'s| is| are| does)|explain|define|meaning of|how (?:does|do))\b/i;
const STOCKS_RE = /\b(?:stocks?|shares?|companies|scrips?)\b/i;
const MONTH_BESIDE = /(?:₹|\brs\.?)?\s*\d[\d,.]*\s*(?:k|lakhs?|lacs?|l|thousand|crores?|cr|rupees|rs)?\s*(?:\/|per|a|every|each)?\s*(?:month\b|monthly\b|mahin\w*)|\bmonthly\s+(?:sip\s+)?(?:of\s+)?(?:₹|rs\.?)?\s*\d/i;

// ─── What is saved in this browser ──────────────────────────────────────────

const NUMBER_AFTER = '(?:\\s+(?:to|at|by|past|level|price|of|the|rs\\.?|₹|inr))*\\s*(?:₹|rs\\.?)?\\s*([\\d,]*\\.?\\d+)\\s*(%|percent\\b|per cent\\b)?';
const ABOVE_RE = new RegExp(`\\b(?:above|over|cross(?:es|ed|ing)?|hits?|reach(?:es)?|touch(?:es)?|ris(?:es|e)|goes up|up|exceeds?|more than|upar)${NUMBER_AFTER}`, 'i');
const BELOW_RE = new RegExp(`\\b(?:below|under|falls?|drops?|goes down|down|slips?|less than|niche|neeche)${NUMBER_AFTER}`, 'i');

/** "Alert me when SBIN goes above 1200": the alert as the command takes it. */
function alertPlan(t: string, sym: string | undefined): Plan | null {
  if (!/\b(?:alert|notify|inform|ping|remind|warn|tell|message|bata\w*)\s+(?:me|mujhe|us)\b.*\b(?:when|if|once|as soon as|jab|agar)\b|\b(?:set|create|add|make|put)\b.*\balerts?\b/i.test(t)) return null;
  // "below" is read before "up", "over" before "falls": the words of a level count more than those of a move.
  const level = /\b(?:above|over|cross\w*|upar)\b/i.test(t) ? ABOVE_RE.exec(t) : /\b(?:below|under|niche|neeche)\b/i.test(t) ? BELOW_RE.exec(t) : null;
  const hit = level || BELOW_RE.exec(t) || ABOVE_RE.exec(t);
  const at = sym && !hit && /\b(?:set|create|add|put|make)\b.*\balerts?\b/i.test(t) ? /(?:\bat|@)\s*(?:₹|rs\.?)?\s*([\d,]*\.?\d+)(?!\s*%)/i.exec(t)?.[1].replace(/,/g, '') : undefined;
  if (at) return one(`Alert on ${sym}`, 'Save a price alert', `/alert ${sym} ${at}`);
  if (!sym || !hit) return /\balert|\bnotify\b/i.test(t) ? one('Price alerts', 'Your price alerts', '/alert', `Nothing was saved yet: ${sym ? 'an alert needs a price, as in' : 'name one stock and a price, as in'} "alert me when ${sym || 'SBIN'} goes above 1200".`) : null;
  const value = hit[1].replace(/,/g, '');
  const below = hit[0] === BELOW_RE.exec(t)?.[0];
  return hit[2]
    ? one(`Alert on ${sym}`, 'Save a price alert', `/alert ${sym} moves ${value}`, `This alert is for a move of ${value}% or more in one day, up or down.`)
    : one(`Alert on ${sym}`, 'Save a price alert', `/alert ${sym} ${below ? 'below' : 'above'} ${value}`);
}

/** Things to do with the watchlist, the alerts, the notes and the chats, and questions about what is kept here. */
export function savedAsk(t: string, syms: string[]): Plan | null {
  const remember = /^(?:please\s+|can you\s+)?(?:remember|note down|make a note|yaad rakh\w*)\b(?!.*\?)(?:\s+(?:that|this))?[\s:,]+(.{3,})$/i.exec(t)?.[1];
  if (remember) return one('A note', 'Save a note', `/remember ${remember}`);

  const list = /\b(watch\s?list|alerts?|notes?|memor(?:y|ies))\b/i.exec(t)?.[1].toLowerCase();
  const kind = !list ? null : list.startsWith('watch') ? 'watch' : list.startsWith('alert') ? 'alert' : 'memory';
  const removes = /\b(?:remove|delete|drop|clear|erase|forget|cancel|hata\w*|take)\b/i.test(t);
  if (kind === 'watch' && !/\?\s*$/.test(t)) {
    if (removes) return one('Your watchlist', 'Take a stock off your watchlist', `/watch remove ${syms.join(' ') || 'all'}`);
    if (/\b(?:add|put|save|include|daal\w*|dal\w*|follow)\b/i.test(t)) return one('Your watchlist', 'Add a stock to your watchlist', `/watch add ${syms.join(' ')}`.trim());
  }
  if (kind === 'alert' && removes) return one('Price alerts', 'Remove price alerts', `/alert remove ${syms[0] || 'all'}`);
  if (kind === 'memory' && removes && /\b(?:all|every|my)\b/i.test(t)) return one('Your notes', 'Forget your notes', '/forget all');
  const mine = /\bmy\b|\bmera\b|\bmere\b|\bmeri\b|\bi (?:have )?(?:saved|set)\b/i.test(t);
  if (kind && !syms.length && (mine || /^(?:show|open|see|list|view)\b/i.test(t)) && !/\bhow\b|\bwhy\b/i.test(t)) {
    const open = { watch: ['Your watchlist', '/watch'], alert: ['Your price alerts', '/alert'], memory: ['Your notes', '/memory'] }[kind];
    return one(open[0], open[0], open[1]);
  }
  const alert = alertPlan(t, syms[0]);
  if (alert) return alert;

  if (/\b(?:delete|clear|remove|erase|wipe)\b.*\b(?:chats?|conversations?|(?:chat|search) history|history)\b/i.test(t) && !syms.length) return one('Your chats', 'How to delete your chats', '/answer chats');
  if (/\b(?:delete|clear|remove|erase|wipe)\b.*\b(?:my|all|the|saved)\b.*\b(?:data|information|info|account)\b|\bmy (?:data|information|info|privacy|details)\b|\b(?:data|information)\b.*\b(?:safe|private|secure|stored|saved|sell)\b.*\?*$|\bprivacy\b|\bdo you (?:store|save|sell|share|collect|track)\b/i.test(t) && !syms.length) return one('What is saved here', 'What this site saves, and how to clear it', '/answer data');
  return null;
}

/** Questions with one fixed answer, which must not be taken for the name of a share. */
export function fixedAsk(t: string, hasStock: boolean): Plan | null {
  if (/^(?:who|what) are you\b|^(?:are you|is this) (?:a |an )?(?:human|person|bot|robot|ai|real|chatgpt|free)\b|^(?:what is|about) (?:this (?:site|website|app)|quant\s?on\s?edge)\b|^who (?:made|built|created|owns|runs) (?:you|this(?: site| website| app)?|quant\s?on\s?edge)\b/i.test(t)) return one('What this is', 'What QuantOnEdge is', '/answer about');
  if (/\bnse\b/i.test(t) && /\bbse\b/i.test(t) && /\b(?:difference|differ|vs\.?|versus|or|and|better|same)\b/i.test(t) && !/\b(?:shares?|stocks?|prices?|filings?|deals?|ipo|ltd|limited|listed|returns?|holidays?|open|gainers?|losers?|movers?|volume|turnover|data)\b/i.test(t)) return one('NSE and BSE', 'How the two exchanges differ', '/answer exchanges');
  if (/\bdividends?\b/i.test(t) && /\btax\w*\b|\btds\b/i.test(t)) return one('Tax on dividends', 'How dividends are taxed', '/answer dividend-tax');
  if (!hasStock && /(?:\b(?:us|usa|u\.s\.|american|asian?|european|chinese|japanese|global|world|foreign|overseas)\b|\bwall street\b|\bdow(?: jones)?\b|\bnasdaq\b|\bs&p\b|\bnikkei\b|\bhang seng\b|\bftse\b)/i.test(t) && (/\b(?:markets?|ind(?:ex|ices|exes)|futures)\b/i.test(t) || /\b(?:wall street|dow|nasdaq|nikkei|hang seng|ftse)\b/i.test(t)) && !/\b(?:impact|effect|affect\w*|why|etfs?|funds?|invest|vs\.?|versus|correlat\w*)\b/i.test(t)) return one('Markets abroad', 'Overseas indices as last recorded', '/global');
  const abroad = hasStock ? null : /\b(google|alphabet|apple|tesla|nvidia|amazon|microsoft|facebook|meta|netflix|openai|spacex)\b(?=.*\b(?:shares?|stocks?|price)\b)/i.exec(t)?.[1];
  if (abroad) return one(`${abroad[0].toUpperCase()}${abroad.slice(1)}`, 'Companies listed abroad', `/answer abroad ${abroad.toLowerCase()}`);
  return null;
}

/** "My name is Asha": the chat has just saved it, so the answer says so. */
export function factAsk(text: string): Plan | null {
  const { note } = extractPersonalFacts(text);
  return note ? one('Saved', 'Saved in this browser', `/answer saved ${note}`) : null;
}

// ─── Sums with money ────────────────────────────────────────────────────────

/** "Held 6 months", "after 8 months", "bought 3 months ago", "within a year". */
function heldIn(t: string): string {
  const m = /\b(?:(more than|over|less than|under|within|after)\s+)?(\d+|an?|one)\s*(day|week|month|year|yr)s?\b/i.exec(t);
  if (!m) return '';
  const n = /^(?:an?|one)$/i.test(m[2]) ? '1' : m[2];
  const year = /^y/i.test(m[3]);
  return ` ${year && n === '1' && m[1] ? `${m[1].toLowerCase()} ` : ''}${n} ${year ? 'year' : m[3].toLowerCase()}${n === '1' ? '' : 's'}`;
}

/** Savings targets, tax on shares, deposits, withdrawals and growth. Read before the rules for a plain SIP. */
export function moneyAsk(t: string): Plan | null {
  const amounts = amountsIn(t);
  const amount = amounts[0];
  const rate = percentIn(t);
  const years = yearsIn(t);
  const given = (...parts: [boolean, string][]) => {
    const words = parts.filter(([typed]) => !typed).map(([, w]) => w);
    return words.length ? `Assumes ${words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0]}. ` : '';
  };
  const byMonth = MONTH_BESIDE.test(t);
  const gains = /\bhow much (?:will|would)\b|\bwhat (?:will|would)\b|\bkitna (?:milega|banega|hoga)\b/i.test(t);

  if (/\bstep[\s-]?up\b|\b(?:increas\w+|rais\w+|top[\s-]?up)\b.*\bsips?\b|\bsips?\b.*\b(?:increas\w+|rais\w+)\b/i.test(t) && amount) {
    return one('SIP raised every year', 'A SIP that grows, next to one kept flat', `/stepup ${amount} ${rate ?? 10}% 12% ${years ?? 15}y`, `${given([rate != null, 'a raise of 10% a year'], [false, 'a return of 12% a year'], [years != null, '15 years'])}Returns are not guaranteed.`);
  }

  const saving = /\b(?:sips?|sav(?:e|ing|ings)|invest\w*|put aside|monthly|(?:every|per|each|a) month)\b/i.test(t);
  const target = /\b(?:need(?:ed)?|requir\w+|goal|target|corpus|to (?:get|reach|make|have|build|become|earn|accumulate|create|collect)|reach(?:ing)?|accumulate|chahiye)\b|\bhow much (?:sip|money|monthly|should|do|must|to|can)\b/i.test(t) || (amount >= 5e5 && /\bfor\s+(?:₹|rs\.?\s*)?\d/i.test(t));
  if (amount && saving && target && !byMonth && !gains && !/\b(?:tax|emi|loan|spend\w*|expens\w*|withdraw\w*|swp|fds?|fixed deposit)\b/i.test(t)) {
    return one(`Reaching ${shortInr(Math.max(...amounts))}`, 'The monthly saving that gets there', `/goal ${Math.max(...amounts)} 0 ${rate ?? 12}% ${years ?? 10}y`, `${given([years != null, '10 years'], [rate != null, '12% a year'])}Returns are not guaranteed.`);
  }

  if (/\btax(?:es)?\b|\b(?:ltcg|stcg)\b/i.test(t) && amount && /\b(?:shares?|stocks?|equity|ltcg|stcg|intraday|f&?o|futures|options|profit|gains?|loss(?:es)?)\b/i.test(t) && !/\b(?:salary|income tax|regime|ctc|harvest\w*|sav(?:e|ing)|gst|budget|collection)\b/i.test(t)) {
    if (/\bloss(?:es)?\b/i.test(t) && !/\bprofit|\bgains?\b/i.test(t)) return one('A loss on shares', 'How a loss on shares is used', `/tax ${amount} loss${heldIn(t)}`);
    if (/\bintraday\b|\bf\s?&?\s?o\b|\bfutures\b|\boptions\b/i.test(t)) return one('Tax on a trading profit', 'What is left after tax', `/tax ${amount} slab ${rate ?? 30}%`, `${/\bintraday\b/i.test(t) ? 'Intraday' : 'F&O'} profit is taxed as business income, at your own slab rate. ${rate ? '' : '30% is an example: add yours, such as 20%.'}`.trim());
    const held = heldIn(t);
    const kind = /\bstcg\b|\bshort[- ]term\b/i.test(t) ? ' stcg' : /\bltcg\b|\blong[- ]term\b/i.test(t) ? ' ltcg' : held;
    return one('Tax on a share profit', 'What is left after tax and charges', `/tax ${amount}${kind}`, kind ? undefined : 'You did not say how long the shares were held, so this is for more than a year. For less, add it: "held 6 months".');
  }

  if (amounts.length > 1 && (/\bswp\b|\bwithdraw\w*|\bnikal\w*/i.test(t) || /\bhow long\b.*\blast\b/i.test(t))) {
    return one('Monthly withdrawals', 'How long the money lasts', `/swp ${Math.max(...amounts)} ${Math.min(...amounts)}${rate ? ` ${rate}%` : ''}`, rate ? undefined : 'Assumes the rest earns 8% a year.');
  }
  if (/\b(?:fds?|fixed deposits?)\b/i.test(t) && /\bliquid\b|\barbitrage\b/i.test(t)) return one('A liquid fund or a deposit', 'What is left after tax in each', `/cashpark${amount ? ` ${amount}` : ''}`, 'Compared after tax. We do not recommend any of them.');
  if (/\b(?:fds?|fixed deposits?)\b/i.test(t) && (amount || years) && !/\b(?:vs\.?|versus|or|better)\b/i.test(t)) return one('Fixed deposit', 'What a fixed deposit grows to', `/fd${amount ? ` ${amount}` : ''} ${years ?? 3}y${rate ? ` ${rate}%` : ''}`, years ? undefined : 'Three years is an example: add your own.');

  if (/\b(?:corpus|sav(?:e|ings?)|need|enough)\b/i.test(t) && /\b(?:expens\w*|spend\w*|live on|living on|kharch\w*)\b/i.test(t) && amount) {
    const yearly = /\b(?:per|a|every|each) (?:year|annum)\b|\byearly\b|\bannual(?:ly)?\b/i.test(t);
    return one('Living off savings', 'The savings it takes', `/fire ${Math.round(yearly ? amount / 12 : amount)}`);
  }
  if (amount && byMonth && years && gains && !/\b(?:emi|loan|rent|expens\w*|spend\w*|withdraw\w*)\b/i.test(t)) return one(`${shortInr(amount)} a month`, 'What the monthly saving could grow to', `/sip ${amount} ${rate ?? 12} ${years}`, `${given([rate != null, '12% a year'])}Returns are not guaranteed.`);
  if (amount && years && !byMonth && !saving && (gains || rate) && /\b(?:be(?:come)?|worth|grow\w*|at \d|invested|after|in)\b/i.test(t) && !/\b(?:emi|loan|sips?|nifty|gold)\b/i.test(t)) return one(`${shortInr(amount)} after ${years} years`, 'What one amount grows to', `/grow ${amount} ${rate ?? 12}% ${years}y`, rate ? undefined : 'Assumes 12% a year. Returns are not guaranteed.');
  return null;
}

// ─── One fact about one stock ───────────────────────────────────────────────

/** Facts of a company with a card of their own: pattern, title, command and what to know. */
const HELD: [RegExp, string, string, string?][] = [
  [/\bp\/e\b|\bpe (?:ratio|multiple|value|of)\b|\b(?:current|ka|what is|its|the|stock) pe\b|\bpe\s*\??$|\bprice[- ]to[- ]earnings\b/i, 'P/E', 'peband'],
  [/\beps\b|\bearnings per share\b/i, 'Earnings per share', 'epstrend'],
  [/\bmarket[- ]?cap(?:itali[sz]ation)?\b|\bmcap\b|\bmarket value\b/i, 'Market value and size', 'snapshot'],
  [/\bdebts?\b|\bborrowings?\b|\bkarz\w*/i, 'What it owes and what that costs', 'wacc', 'Borrowings come with the half-yearly results, to March and September.'],
];
/** Facts that are in no file of this site, with the words the answer uses for them. */
const NOT_HELD: [RegExp, string][] = [
  [/\bp\s?\/?\s?b\b|\bbook value\b|\bprice[- ]to[- ]book\b/i, 'book value'],
  [/\broe\b|\broce\b|\breturn on (?:equity|capital)\b/i, 'return on equity or capital'],
  [/\bface value\b/i, 'face value'],
  [/\b(?:cash flow|balance sheet|assets|liabilities)\b/i, 'balance sheet or cash flow'],
  [/\bfutures?\s+(?:price|rate)\b|\bfutures?\s*$/i, 'futures price'],
];

/** One question about one stock that the general rules would answer with something else. `beside` is the question without the name. */
export function stockAsk(t: string, beside: string, sym: string, name: string): Plan | null {
  const numbers = [...beside.matchAll(/(?:₹|\brs\.?\s*)?(?<![\w.])(\d[\d,]*(?:\.\d+)?)(?![\w%]|\.\d)/gi)].map((m) => ({ at: m.index, v: m[1].replace(/,/g, '') }));
  const paidAt = /(?:\bat|@|\bfor|\bprice|\bpe|\bpar)\s*(?:₹|rs\.?)?\s*(\d[\d,]*(?:\.\d+)?)/i.exec(beside)?.[1].replace(/,/g, '');
  if (paidAt && /\b(?:buy|bought|sell|sold|hold(?:ing)?|have|kharid\w*|purchased?)\b/i.test(t) && /\b(?:profit|loss|gains?|worth|made|making|value|kitna)\b/i.test(t)) {
    const count = numbers.find((n) => n.v !== paidAt && Number.isInteger(Number(n.v)))?.v;
    return count ? one(`${count} shares of ${name}`, 'Profit or loss at the last close', `/move 0 ${sym} ${count} ${paidAt}`) : one(`${name} against your price`, 'Above or below the price you paid', `/breakeven ${sym} ${paidAt}`);
  }
  const amount = amountsIn(beside)[0];
  const when = whenIn(beside);
  if (amount && when && /\bago\b|\bif\b.*\b(?:invested|put|bought)\b|\b(?:invested|put in|bought)\b|\bsince\b/i.test(t) && !/\bwill\b|\bwould\b.*\bbe\b.*\bafter\b/i.test(t)) return one(`${shortInr(amount)} in ${name}`, 'What the money became', `/lumpsum ${sym} ${amount} ${when}`, 'Past prices only: they say nothing certain about what comes next.');

  if (/\blot\s?size\b|\bone lot\b|\blot value\b|\bf\s?&?\s?o lot\b/i.test(t)) return one(`${name} · One lot`, 'Lot size and what one lot is worth', `/lotvalue ${sym}`);
  if (/\b(?:fiis?|diis?|fpis?|mutual funds?|foreign|promoters?)\b.*\b(?:hold(?:s|ing|ings)?|stake|own\w*)\b|\bholdings?\b.*\b(?:in|of)\s*$/i.test(beside)) return one(`${name} · Who owns it`, 'Who owns it', `/shareholding ${sym}`);
  if (/\bwhat (?:does|do|is)\b.*\bdo(?:es|ing)?\b|\b(?:business model|kya (?:karti|karta|kaam)|what kind of company)\b/i.test(t)) return one(`What ${name} is`, 'Its industry, indices and latest headlines', `/profile ${sym}`);
  if (/\ball[- ]?time\b.*\b(?:high|low|peak)\b|\b(?:highest|lowest|record) (?:ever|price)\b|\blife(?:time|[- ]time)? (?:high|low)\b/i.test(t)) return one(`${name} · Highest and lowest closes`, 'Falls from its high', `/drawdown ${sym} max`, 'Prices here begin in Dec 2023, so an older high or low is not known here.');
  const held = HELD.find(([re]) => re.test(beside));
  if (held) return one(`${name} · ${held[1]}`, held[1], `/${held[2]} ${sym}`, held[3]);
  const fact = NOT_HELD.find(([re]) => re.test(beside))?.[1];
  if (fact) return one(`${name}: ${fact} is not held here`, 'Last price', `/quote ${sym}`, `We do not have ${/s$/i.test(name) ? `${name}'` : `${name}'s`} ${fact}. Here is its price.`);
  return null;
}

// ─── Lists of the market ────────────────────────────────────────────────────

const RISE = 'gainers?|ris(?:e|en|ing)|rose|gained|upar|badh\\w*|chadh\\w*|went up|gone up|up the most|up most';
const FALL = 'losers?|fall(?:en|ing)?|fell|lost|gir\\w*|niche|neeche|went down|gone down|down the most|down most';

/** "Top losers in pharma", "stocks that gained most this year", "aaj konse stocks upar gaye". */
function moversPlan(t: string, ontology: StockOntology): Plan | null {
  const asked = /\b(?:gainers?|losers?)\b|\bmost (?:up|down)\b|\b(?:up|down) (?:the )?most\b/i.test(t) || (STOCKS_RE.test(t) && new RegExp(`\\b(?:${RISE}|${FALL})\\b`, 'i').test(t) && /\b(?:most|top|biggest|sabse|konse|kaunse|kaun\s?se|which|what|highest)\b/i.test(t));
  if (!asked || /\b(?:why|kyu|kyun|will|tomorrow|next|ipos?|sectors?|ind(?:ex|ices)|etfs?|funds?|200|50[- ]day)\b/i.test(t.replace(/\bnext\s?50\b/gi, ' '))) return null;
  const up = new RegExp(`\\b(?:${RISE})\\b|\\bmost up\\b`, 'i').test(t);
  const down = new RegExp(`\\b(?:${FALL})\\b|\\bmost down\\b`, 'i').test(t);
  const scope = /\bbank\s?nifty\b/i.test(t) ? ' bank' : /\bf\s?&?\s?o\b|\bfno\b/i.test(t) ? ' fno' : /\bnext\s?50\b/i.test(t) ? ' next50' : scopeIn(t, ontology);
  const period = /\btoday\b|\baaj\b/i.test(t) ? '' : /\bthis year\b|\bytd\b/i.test(t) ? ' ytd' : periodIn(t);
  const side = up === down ? '' : up ? ' gainers' : ' losers';
  return one(side ? (up ? 'Top gainers' : 'Top losers') : 'Top gainers and losers', 'Top gainers and losers', `/movers${scope}${side}${period}`);
}

const LISTS: [RegExp, string, string][] = [
  [/\b(?:most|highly|heavily|top) (?:active|traded)\b|\bhighest (?:volume|traded)\b|\bvolume (?:toppers|leaders)\b/i, 'active', 'Most active stocks'],
  [/\bhow much\b.*\b(?:money|traded|turnover)\b.*\b(?:trad\w*|nse|market|today)\b|\b(?:total|nse|market|today'?s?) turnover\b|\bturnover (?:of|on|in) (?:nse|the market)\b/i, 'turnovertop', 'How much was traded, and in what'],
  [/\bhow many\b.*\b(?:stocks?|shares?|companies)\b.*\b(?:rose|fell|up|down|gained|lost|green|red|advanced?|declined?)\b|\badvance(?:s|rs)?\b.*\bdeclines?\b/i, 'breadth', 'How many stocks rose and fell'],
  [/\b(?:upper|lower)\s+(?:circuits?|price limits?|limits?)\b|\bcircuits?\b.*\b(?:stocks?|shares?|hit|today|list)\b|\b(?:stocks?|shares?)\b.*\bcircuits?\b/i, 'circuits', 'Stocks at a price limit'],
  [/\b(?:high(?:est)?|heavy|most|top) delivery\b|\bdelivery leaders?\b/i, 'delivleaders', 'Stocks that rose with high delivery'],
  [/\bgap(?:ped|s)?[- ]?ups?\b|\bopened\b.*\bgap\b/i, 'gapup', 'Stocks that opened with a gap up'],
  [/\bnr\s?7\b|\bnarrow(?:est)? (?:range|day)s?\b/i, 'narrowrange', 'Uptrends with a narrow day'],
  [/\b(?:trade|ticket) sizes?\b|\b(?:largest|biggest) trades\b/i, 'tradesize', 'Size of trades'],
  [/\bstocks?\b.*\bbreak(?:ing|s)?[- ]?outs?\b|\bbreak(?:ing|s)?[- ]?outs?\b.*\btoday\b/i, 'turtle20', 'Stocks above their 20-session high'],
  [/\bgolden cross(?:over)?\b/i, 'golden', 'Stocks with a fresh golden cross'],
  [/\bdeath cross(?:over)?\b/i, 'deathcross', 'Stocks with a fresh death cross'],
  [/\b(?:above|over|below|under)\b.*\b(?:200|50)[- ]?(?:day|dma|sma|ema|d\b)|\b(?:200|50)[- ]?(?:dma|sma|day (?:average|moving average))\b.*\b(?:above|below|stocks?)\b/i, 'above200', 'Stocks above their averages'],
  [/\b(?:market|bazaa?r) (?:mood|sentiment)\b|\b(?:mood|sentiment)\b.*\bmarket\b|\bfear (?:and|&) greed\b/i, 'mood', 'Market mood'],
];

/** The lists of the market people ask for in everyday words. Not for a question about one stock. */
export function marketAsk(t: string, ontology: StockOntology): Plan | null {
  const stocks = STOCKS_RE.test(t);
  const scope = () => scopeIn(t.replace(/\bdividend yields?\b|\bmarket[- ]?(?:cap|value)\b/gi, ' '), ontology);
  if (/^what is (?:the )?(?:max(?:imum)? pain|put[- ]call ratio|pcr)\b/i.test(t)) return /pain/i.test(t) ? one('Max pain', 'Max pain, with the Nifty as the example', '/maxpain NIFTY') : one('Put-call ratio', 'Put-call ratio, with the Nifty as the example', '/pcr NIFTY');
  const explain = EXPLAIN_RE.test(t) && !/\b(?:today|now|stocks?|shares?|list|current|latest|the market)\b/i.test(t);
  if (explain) return null;

  if (stocks && /\brsi\b|\bover\s?(?:sold|bought)\b/i.test(t)) {
    const low = /\boversold\b/i.test(t) || (/\brsi\b/i.test(t) && /\b(?:below|under|less than|low(?:est)?|niche)\b/i.test(t));
    return low ? one('Oversold stocks', 'Stocks with a low RSI', `/oversold${scope()}`) : one('Overbought stocks', 'Stocks with a high RSI', `/overbought${scope()}`);
  }
  if (/\b52[- ]?(?:week|w|wk)\b|\b(?:yearly|one[- ]year) (?:high|low)s?\b/i.test(t)) {
    const low = /\blows?\b/i.test(t) && !/\bhighs?\b/i.test(t);
    if (/\bnear\b|\bclose to\b|\baround\b/i.test(t)) return low ? one('Near 52-week lows', 'Stocks near their 52-week low', `/nearlows${scope()}`) : one('Near 52-week highs', 'Stocks near their 52-week high', `/newhighs${scope()}`);
    return one('52-week highs and lows', 'Stocks at a new 52-week high or low', `/highs${scope()}`);
  }
  const limit = /\b(above|over|more than|below|under|less than)\s*(?:₹|rs\.?)?\s*(\d[\d,.]*)/i.exec(t);
  const size = limit ? `${/^[amo]/i.test(limit[1]) ? 'above' : 'below'} ${limit[2]}` : '';
  if (stocks && /\bp\s?\/\s?e\b|\bpe\b|\bprice[- ]to[- ]earnings\b/i.test(t)) return one('Stocks by P/E', 'Stocks picked by P/E', `/find ${size ? `p/e ${size}` : `${/\bhigh\w*\b/i.test(t) ? 'high' : 'low'} p/e`}${scope()}`);
  if (stocks && /\bdividend yields?\b/i.test(t)) return one('Stocks by dividend yield', 'Stocks picked by what they pay for their price', `/find ${size ? `dividend yield ${size}%` : 'high dividend yield'}${scope()}`);
  if (stocks && /\bmarket[- ]?(?:cap|value)\b/i.test(t)) return one('Stocks by market value', 'The largest companies by market value', `/find market value above 1 lakh crore${scope()}`);
  const account = stocks ? /\b(roe|roce|debt|eps|sales growth|profit growth|book value)\b/i.exec(t)?.[1].toLowerCase() : undefined;
  if (account) return one(`Stocks by ${account}`, 'What can be sorted here instead', `/answer accounts ${account}`);
  const movers = moversPlan(t, ontology);
  if (movers) return movers;
  const hit = LISTS.find(([re]) => re.test(t));
  return hit ? one(hit[2], hit[2], `/${hit[1]}${['active', 'circuits', 'golden', 'deathcross', 'delivleaders', 'gapup', 'narrowrange', 'tradesize', 'turtle20'].includes(hit[1]) ? scope() : ''}`) : null;
}

const FILLER = stemSet('show list give tell please what which are the now today latest current stock stocks share shares companies nse india indian market all me my of in on for is a an and top');
/** Commands whose plain name leaves out that they need a stock. */
const NEEDS_STOCK = new Set('mtf fib drawdown chart straddle volatility returns levels rsi macd tailrisk breakout trendage liquidity winrate streaks monthheat volprofile obv sortino volcone dowstats volclusters rangestats squeeze zscore skew volregime ace playbook mode artifacts screen algos runalgo results delivery mfi supertrend pivots heikin candlestats gapcheck gapstats atr stoch cci adx rangeexp avwap swingmap history'.split(' '));
const bare = (s: string) => [...stemSet(s)].filter((w) => !FILLER.has(w)).sort().join(' ');
let named: Map<string, string> | null = null;

/** A question that is the plain name of a card, give or take a few small words: "falls and rises" no, "market pulse today" yes. */
export function namedCard(t: string): Plan | null {
  if (EXPLAIN_RE.test(t) && !/^what(?:'s| is| are) (?:the|today)/i.test(t)) return null;
  named ??= new Map(Object.entries({ ...MARKET_LABELS, ...PLAIN_NAMES }).flatMap(([id, label]): [string, string][] => (NEEDS_STOCK.has(id) || bare(label).split(' ').length < 2 ? [] : [[bare(label), id]])));
  const id = named.get(bare(t));
  return id ? one({ ...MARKET_LABELS, ...PLAIN_NAMES }[id], { ...MARKET_LABELS, ...PLAIN_NAMES }[id], `/${id}`) : null;
}

/** "And its dividend", "aur uska rsi": the question with the stock of the answer above in place of the small word. Null when it has none. */
export function aboutActive(t: string, active: string): string | null {
  const own = /\b(?:its|it's|this (?:stock|share|company)(?:'s)?|that (?:stock|share|company)(?:'s)?|the (?:same )?(?:stock|company)(?:'s)?|usk[aie]|isk[aie]|us(?:me|mein)|same (?:stock|company))\b/i;
  const it = /\b(why (?:did|is|has|was)|how (?:is|has|did|risky is)|does|will|is|should i (?:buy|sell|hold))\s+it\b(?!\s+(?:a|an|the|true|ok|okay|safe|good|better|possible|open|time|sectors?|stocks?|ind\w+|raining)\b)/i;
  if (own.test(t)) return t.replace(own, active);
  return /\bIT\b/.test(t) || !it.test(t) ? null : t.replace(it, `$1 ${active}`);
}
