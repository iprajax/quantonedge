/**
 * Decides whether a free-text question needs the web at all. Loaded with the app (it is small and runs on every
 * question); the search itself — queries, fetching, ranking — lives in webSearch.ts and is only downloaded when a
 * search actually runs.
 */

/**
 * explicit = the user asked for a search; mixed = a question that needs both fresh news and background;
 * impact = "what does this announcement mean for sectors and stocks" — a plan: find the event, read who the coverage
 * says is affected, match that to the market data on this device.
 */
export type WebIntentKind = 'explicit' | 'news' | 'knowledge' | 'mixed' | 'impact';

export interface WebDecision {
  use: boolean;
  kind: WebIntentKind | null;
  score: number;
  reason: string;
}

// ---------------------------------------------------------------------------------------------------------- words

const STOP = new Set(
  (
    'a an the and or but of to in on at for from by with about as into over than then so if is are was were be been am do does did has have had ' +
    'will would can could should may might must shall i you he she it we they me my your his her its our their this that these those there here ' +
    'what which who whom whose when where why how please tell show give explain define meaning mean means much many any some all more most ' +
    'not no yes just also very really current currently now right search web internet online google look up find latest news today ' +
    'yesterday tonight week month quarter morning recent recently happened happening'
  ).split(' '),
);

/** Words too common in market talk to prove a result is about the question. */
export const GENERIC = new Set(
  'stock share price market rate bank tax fund india indian company ltd limited nse bse rupee year day'.split(' ').map(stemWord),
);

/** A light stemmer: "shares" and "share", "shedding" and "shed", "closed" and "close" all meet. */
export function stemWord(w: string): string {
  let s = w.toLowerCase();
  let cut = false;
  if (s.length > 4 && (s.endsWith('ies') || s.endsWith('ied'))) s = `${s.slice(0, -3)}y`;
  else if (s.length > 5 && s.endsWith('ing')) {
    s = s.slice(0, -3);
    cut = true;
  } else if (s.length > 4 && s.endsWith('ed')) {
    s = s.slice(0, -2);
    cut = true;
  } else if (s.length > 4 && /(?:ch|sh|x|ss)es$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  if (cut && s.length > 3 && s[s.length - 1] === s[s.length - 2] && !'lsz'.includes(s[s.length - 1])) s = s.slice(0, -1);
  if (s.length >= 4 && s.endsWith('e')) s = s.slice(0, -1);
  return s;
}

export function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9][a-z0-9&.-]*[a-z0-9]|[a-z0-9]/g) || [];
}

export function stemSet(text: string): Set<string> {
  return new Set(wordsOf(text).map(stemWord));
}

/** The words of a text that carry meaning, each with its stem (stems match results; words go into queries). */
export function salientWords(text: string, limit = 10): { word: string; stem: string }[] {
  const out: { word: string; stem: string }[] = [];
  for (const w of wordsOf(text)) {
    if (STOP.has(w) || w.length < 2) continue;
    const stem = stemWord(w);
    // "whats", "hows": typed without the apostrophe, still a question word.
    if (/^(?:what|how|who|why|when|where|that|there)s$/.test(w)) continue;
    if (!out.some((o) => o.stem === stem)) out.push({ word: w, stem });
  }
  return out.slice(0, limit);
}

export function salientTerms(text: string, limit = 10): string[] {
  return salientWords(text, limit).map((o) => o.stem);
}

/** "fell", "up", "rally": in a news search these are better asked as "shares" — a headline may say "slips" or "sheds". */
export const MOVE_STEMS = new Set(
  'fall fell fallen drop down crash tank slump plunge slid slide rise rose risen up rally surge jump soar move gain lost lose'.split(' ').map(stemWord),
);

// ------------------------------------------------------------------------------------------- when to use the web

/** "Google sebi rules" is an order; "google share price" is about the company. Group 1 is what comes before the word. */
export const GOOGLE_ORDER_RE =
  /^((?:(?:please|kindly|hey|ok|okay|can you|could you)\s+)*)google\s+(?!(?:shares?|stocks?|prices?|results?|earnings|dividends?|q[1-4]|ltd|inc|ka|ki|ke|pay|vs|valuation|market\s*cap)\b)(?:(?:it|for)\b\s*)?|()\bgoogle\s+(?:it|for)\b/i;
const EXPLICIT_RE =
  /\b(?:search\s+(?:the\s+)?(?:web|internet|online)|web\s+search|look\s*up|find\s+online|on\s+the\s+(?:web|internet)|from\s+the\s+(?:web|internet)|duckduckgo|ddg)\b/i;
const WEB_SWITCH_NOUN = String.raw`(?:the\s+|your\s+)?(?:auto(?:matic)?\s+)?(?:web|internet|online)(?:\s*(?:search(?:es|ing)?|access|look\s*ups?))?`;
const WEB_OFF_RE = new RegExp(
  String.raw`^(?:(?:turn|switch)\s+off\s+${WEB_SWITCH_NOUN}|(?:turn|switch)\s+${WEB_SWITCH_NOUN}\s+off|(?:disable|deactivate|stop|no)\s+${WEB_SWITCH_NOUN}|${WEB_SWITCH_NOUN}\s+off` +
    String.raw`|(?:stop|no)\s+(?:searching|looking|using|going)(?:\s+(?:things?|stuff|it)?\s*up)?\s*(?:on(?:to)?\s+|in\s+)?(?:the\s+)?(?:web|internet|online)` +
    String.raw`|(?:do\s*n[o'’]?t|never)\s+(?:search|look|use|go)(?:\s+(?:things?|stuff|it|anything)?\s*up)?\s*(?:on(?:to)?\s+|in\s+)?(?:the\s+)?(?:web|internet|online)(?:\s+search)?)$`,
  'i',
);
const WEB_ON_RE = new RegExp(
  String.raw`^(?:(?:turn|switch)\s+(?:back\s+)?on\s+${WEB_SWITCH_NOUN}|(?:turn|switch)\s+${WEB_SWITCH_NOUN}\s+(?:back\s+)?on|(?:enable|activate|allow)\s+${WEB_SWITCH_NOUN}|${WEB_SWITCH_NOUN}\s+on)$`,
  'i',
);

/** "turn off web search", "do not search online": the setting itself, not something to search for. 'about' asks how to change it. */
export function webSwitch(text: string): 'on' | 'off' | 'about' | null {
  const t = text
    .trim()
    .replace(/[.!?\s]+$/, '')
    .replace(/\s+/g, ' ');
  const how = /^how\s+(?:do|can|to|would)\s+(?:(?:i|you|we)\s+)?/i.exec(t);
  if (how) return webSwitch(t.slice(how[0].length)) && 'about';
  const order = t
    .replace(/^(?:(?:please|pls|plz|ok(?:ay)?|can you|could you|i want (?:you )?to|you should)[,\s]+)+/i, '')
    .replace(/[,\s]+(?:please|pls|plz|now|again|anymore|any more|for me|from now on|automatically|by yourself)$/i, '');
  return WEB_OFF_RE.test(order) ? 'off' : WEB_ON_RE.test(order) ? 'on' : null;
}

/** Words that make a question about the asker's own money, in English and in Hinglish. */
const PERSONAL_RE =
  /\b(?:my|mine|our|i\s+(?:am|have|had|own|hold|held|put|lost|made|paid|earn(?:ed)?|sold|bought|invest(?:ed)?)|i['’]?(?:m|ve)|mer[aei]|maine|mujhe|hamar[aei]|humne)\b|₹|\brs\.?\s*\d/i;
const RECENCY_RE =
  /\b(?:latest|news|headlines?|today|yesterday|tonight|this\s+(?:week|month|morning|quarter)|recent(?:ly)?|right\s+now|breaking|just\s+(?:announced|happened)|updates?|happening|happened|currently|so\s+far)\b/i;
const CAUSAL_RE =
  /\bwhy\s+(?:is|are|did|has|have|was|were)\b.*\b(?:fall(?:ing|en)?|fell|drop(?:ped|ping)?|down|crash(?:ed|ing)?|tank(?:ed|ing)?|slump(?:ed)?|plung(?:e|ed|ing)|slid|sliding|ris(?:e|ing)|rose|up|rall(?:y|ied|ying)|surg(?:e|ed|ing)|jump(?:ed|ing)?|soar(?:ed|ing)?|mov(?:e|ed|ing)|gain(?:ed|ing)?|los(?:t|ing))\b/i;
const EVENT_RE =
  /\b(?:merger|demerger|acquisition|acquir(?:e|es|ed|ing)|takeover|stake\s+sale|buyback|bonus\s+issue|stock\s+split|qip|fpo|open\s+offer|delist(?:ing|ed)?|order\s+win|results?|earnings|guidance|concall|downgrad(?:e|ed|es)|upgrad(?:e|ed|es)|sebi\s+(?:order|ban|notice|probe|circular)|rbi\s+(?:policy|mpc)|mpc\s+meeting|rate\s+(?:cut|hike)|union\s+budget|budget\s+20\d\d|fed\s+(?:meeting|decision)|gst\s+council|tariffs?|sanctions?|fraud|scam|raid|resign(?:s|ed|ation)?|appoint(?:s|ed|ment)?|lawsuit|penalty)\b/i;
const FACT_RE =
  /\b(?:who\s+(?:is|are|was|owns?|founded|runs|heads)|ceo|cfo|managing\s+director|chairman|chairperson|founders?|promoters?\s+of|headquarter(?:s|ed)?|head\s+office|when\s+(?:was|did|is|will)|where\s+is|how\s+(?:old|big)|history\s+of|subsidiar(?:y|ies)\s+of|parent\s+company|owned\s+by)\b/i;
const CURRENT_VALUE_RE =
  /\b(?:current|latest|today'?s?|present)\s+(?:repo\s+rate|reverse\s+repo|inflation|cpi|wpi|gdp(?:\s+growth)?|gold\s+(?:price|rate)|silver\s+(?:price|rate)|crude(?:\s+oil)?(?:\s+price)?|interest\s+rates?|fd\s+rates?|ppf\s+rate|crr|slr|bank\s+rate)\b/i;
/** The interest rate of a loan, a deposit or the RBI, which changes and is not in the data: "ppf interest rate", "sbi fd rate". */
export const INTEREST_RATE_RE =
  /\b(?:repo|ppf|epf|nsc|ssy|kvp|scss|fd|rd|fixed\s+deposit|savings?(?:\s+account)?|(?:home|car|personal|gold|education)\s+loan|post\s+office|small\s+savings)\s+(?:interest\s+)?rates?\b/i;
/** A policy or current-affairs event: a trade deal, the budget, a government scheme, a tariff, a rate decision. */
const AFFAIR_RE =
  /\b(?:trade\s+(?:deals?|agreements?|pacts?|wars?|talks)|free\s+trade|ftas?|tariffs?|(?:union|interim|general)\s+budget|budget\s+20\d\d|budget\s+(?:speech|session|proposals?|allocations?|announcements?|day)|the\s+budget|pli|production[- ]linked|yojana|(?:government|govt|pm|central|centre'?s?|state)\s+(?:\w+\s+){0,2}schemes?|cabinet\s+(?:approv\w+|decisions?|nod|clear\w+)|gst\s+(?:council|rates?|cuts?|hikes?|reforms?)|(?:customs?|import|export|excise|anti[- ]dumping)\s+dut(?:y|ies)|export\s+(?:ban|curbs?)|import\s+(?:ban|curbs?)|sanctions?|ceasefire|cbam|h-?1b|rate\s+(?:hikes?|cuts?)|monetary\s+policy|fiscal\s+(?:deficit|policy)|disinvestment|privati[sz]ation|election\s+results?|monsoon|opec|fed\s+(?:decision|meeting|policy|hike|cut))\b/i;
/** Someone with the power to move markets doing something: "Modi signed…", "the government announced…". */
const AFFAIR_ACTOR_RE =
  /\b(?:modi|pm|prime\s+minister|finance\s+minister|sitharaman|fm|government|govt|centre|cabinet|ministry|parliament|rbi|sebi|trump|white\s+house|eu|european\s+union|china|india)\b.{0,60}\b(?:sign(?:ed|s|ing)?|announc\w+|approv\w+|launch\w+|clear(?:ed|s)|impos\w+|cuts?|hik(?:e|es|ed)|rais(?:e|es|ed)|bans?|banned|unveil\w+|slash\w+|scrap\w+)\b/i;
/** A macro driver whose effect people ask about. */
const MACRO_DRIVER_RE = /\b(?:crude|oil\s+prices?|rupee|dollar|inflation|interest\s+rates?|repo\s+rate|bond\s+yields?|fii\s+(?:selling|outflows?|inflows?)|gold\s+prices?|el\s+ni[nñ]o|rainfall|war|conflict|recession)\b/i;
/** Asks about consequences. Typed fast, "effect" and "affect" swap freely — both count. */
const IMPACT_RE =
  /\b(?:impact(?:s|ed)?|ef+ects?|af+ect(?:s|ed)?|implications?|fallout|consequences?|benefit(?:s|ed|ing)?|beneficiar(?:y|ies)|gain(?:s|ers)?|winners?|losers?|hurt|mean(?:s)?\s+for|good\s+for|bad\s+for|in\s+focus|to\s+watch|will\s+focus)\b/i;
const MARKET_SCOPE_RE = /\b(?:sectors?|stocks?|shares|companies|industr(?:y|ies)|markets?|nifty|sensex|exporters?|investors?)\b/i;
const DEFINE_RE = /^(?:what\s+(?:is|are|does)|what's|define|meaning\s+of|explain|how\s+(?:does|do|is|are)|tell\s+me\s+about|what\s+do\s+you\s+know\s+about)\b/i;
const LOCAL_REASONING_RE = /\b(?:expensive|cheap|overvalued|undervalued|valuation|risk(?:y|s)?|resilien\w*|compare|versus|vs\.?|better|should\s+i|worth\s+(?:buying|it))\b/i;
const LOCAL_DESK_RE = /\b(?:ipo|gmp|allotment|subscription|anomal\w*|screen(?:er|s)?|sip|emi|cagr|calculate|compute)\b/i;

/**
 * Should this free-text question go to the web? Called only for questions the desk has not already answered from
 * local data (commands, plans, quotes and anomaly scans never reach here). Conservative: personal statements never
 * trigger it, and anything the local data or playbooks cover stays local.
 */
export function decideWebSearch(
  text: string,
  ctx: { stockEntities?: number; localPlaybookHits?: number } = {},
): WebDecision {
  const t = text.trim().replace(/\s+/g, ' ');
  const no = (reason: string, score = 0): WebDecision => ({ use: false, kind: null, score, reason });
  if (!t || t.startsWith('/') || t.startsWith('@@')) return no('Not a free-text question.');

  if (EXPLICIT_RE.test(t) || GOOGLE_ORDER_RE.test(t)) {
    return { use: true, kind: 'explicit', score: 10, reason: 'You asked for a web search.' };
  }
  if (PERSONAL_RE.test(t)) return no('Mentions your own money or details, so it stays on this device.', -10);
  if (wordsOf(t).length < 2 && !ctx.stockEntities) return no('Too short to search for.');

  // A current-affairs event plus "what does it mean for sectors / stocks": the impact plan.
  const affair = AFFAIR_RE.test(t) || AFFAIR_ACTOR_RE.test(t);
  const asksImpact = IMPACT_RE.test(t);
  if ((affair && (asksImpact || MARKET_SCOPE_RE.test(t))) || (MACRO_DRIVER_RE.test(t) && asksImpact && MARKET_SCOPE_RE.test(t))) {
    return {
      use: true,
      kind: 'impact',
      score: 8,
      reason: 'Asks what an announcement or event means for sectors and stocks — that takes the news and the market data together.',
    };
  }

  const recency = RECENCY_RE.test(t);
  const causal = CAUSAL_RE.test(t);
  const event = EVENT_RE.test(t);
  const fact = FACT_RE.test(t);
  const currentValue = CURRENT_VALUE_RE.test(t) || INTEREST_RATE_RE.test(t);
  const define = DEFINE_RE.test(t);

  let news = (recency ? 3 : 0) + (causal ? 3.5 : 0) + (event ? 2 : 0) + (affair ? 3 : 0) + (/\b20(?:2[5-9]|3\d)\b/.test(t) ? 1 : 0);
  let knowledge = (fact ? 3.5 : 0) + (currentValue ? 3 : 0);
  // "What is X": the desk explains a listed company from its own data and a strategy from its playbooks; anything else is a lookup.
  if (define && !ctx.stockEntities && !ctx.localPlaybookHits) knowledge += 3;

  // Things the desk answers better from its own data.
  if (LOCAL_DESK_RE.test(t) && !recency) {
    news -= 2;
    knowledge -= 3;
  }
  if (LOCAL_REASONING_RE.test(t) && !recency && !causal) {
    news -= 2;
    knowledge -= 2;
  }

  const score = Math.max(news, knowledge);
  if (currentValue && score >= 3) {
    return { use: true, kind: 'mixed', score, reason: 'Asks for a current figure the local data does not hold.' };
  }
  if (score < 3) {
    return no(
      ctx.localPlaybookHits ? 'The local playbooks already cover this.' : 'The local data and model can answer this.',
      score,
    );
  }
  if (news >= knowledge) {
    return {
      use: true,
      kind: 'news',
      score,
      reason: causal
        ? 'Asks why something moved — that needs current news.'
        : recency
          ? 'Asks for something recent, which the local data does not hold.'
          : affair
            ? 'Asks about a policy announcement or current-affairs event.'
            : 'Asks about a company or policy event.',
    };
  }
  return {
    use: true,
    kind: 'knowledge',
    score,
    reason: fact ? 'Asks a factual question about a company or person.' : 'Asks for an explanation the local playbooks do not cover.',
  };
}

/**
 * True when a local playbook is about the same thing as the question: a specific word of the question is in a
 * playbook's name or tags ("what is momentum investing" → the momentum playbook).
 */
export function coveredLocally(text: string, localTopics: string[]): boolean {
  const terms = salientTerms(text).filter((t) => t.length > 2 && !GENERIC.has(t));
  if (!terms.length) return false;
  return localTopics.some((doc) => {
    const w = stemSet(doc);
    return terms.some((t) => w.has(t));
  });
}
