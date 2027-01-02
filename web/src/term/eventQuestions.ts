/** Plain questions about dates, filings, deals and news, and the command that answers each: "who reports results tomorrow". */

const WHEN = /\b(day after tomorrow|tomorrow|today|yesterday|(?:this|next|last) (?:week|month)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{1,2}(?:st|nd|rd|th)? (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)\b/i;
const COMING = /\b(?:upcoming|coming|next|this (?:week|month)|today|tomorrow|latest|recent|new|list|which|who|any|all|calendar|dates?|when)\b/i;
const EXPLAIN = /^(?:what(?:'s| is| are| does)?|explain|define|meaning of|how (?:does|do|is|are)|why)\b/i;

/** Pattern, title, command, whether the day or week asked about goes with it, and the command when one company is named. */
const QUESTIONS: [re: RegExp, title: string, command: string, when?: boolean, forOne?: string][] = [
  [/\bwhen\b.*\b(?:results?|earnings)\b|\b(?:results?|earnings)\b.*\b(?:dates?|calendar|season|schedule|tomorrow|today|week|month)\b|\b(?:report|declar|announc)\w*\b.*\b(?:results?|earnings)\b/i, 'Who reports results', '/results', true, '/results'],
  [/\bex[- ]?(?:dates?|dividends?|bonus|split)\b|\brecord dates?\b/i, 'What goes ex next', '/exdates', true, '/events'],
  [/\bdividend yields?\b/i, 'Dividend yields', '/divyield', false, '/divyield'],
  [/\b(?:next|upcoming|coming|when|dates?)\b.*\bdividends?\b|\bdividends?\b.*\b(?:next|upcoming|coming|when|dates?)\b/i, 'Dividend dates', '/divcal', true, '/events'],
  [/\bdividends?\b(?!.*\b(?:stocks?|shares?|tax\w*|funds?|index)\b)/i, 'Dividend dates', '/divcal', true, '/divhistory'],
  [/\b(?:stock|share) splits?\b|\bsplits\b/i, 'Stock splits', '/splits', false, '/events'],
  [/\bbonus (?:issues?|shares?|stocks?)\b/i, 'Bonus issues', '/bonuses', false, '/events'],
  [/\bbuy\s?-?backs?\b/i, 'Share buybacks', '/buybacks', false, '/events'],
  [/\brights issues?\b/i, 'Rights issues', '/rightsissues', false, '/events'],
  [/\bboard meetings?\b/i, 'Board meetings ahead', '/boardmeets', true],
  [/\bcorporate actions?\b/i, 'Ex-dates', '/corpactions', true, '/events'],
  [/\b(?:market|events?|corporate|economic) calendar\b|\bcoming up\b|\b(?:upcoming|market) events?\b|\bevents? (?:this|next) week\b/i, 'What is coming up', '/calendar', true, '/events'],
  [/\bsebi\b.*\bcirculars?\b/i, 'SEBI circulars', '/sebi circulars'],
  [/\bsebi\b.*\borders?\b/i, 'SEBI orders', '/sebi orders'],
  [/\bsebi\b.*\b(?:latest|news|today|releases?|rules?|new)\b|\b(?:latest|news|new)\b.*\bsebi\b/i, 'The latest from SEBI', '/sebi'],
  [/\b(?:nse|bse|exchange) (?:circulars?|notices?)\b/i, 'Exchange notices', '/circulars'],
  [/\b(?:orders?|contracts?)\b.*\b(?:won|wins?|bagged)\b|\b(?:won|wins?|bagged|bags)\b.*\b(?:orders?|contracts?)\b/i, 'Orders and contracts won', '/orderwins', false, '/orderwins'],
  [/\brais(?:e|ed|es|ing)\b.*\b(?:money|funds?|capital)\b|\bfund\s?-?raising\b|\bqips?\b/i, 'Who is raising money', '/fundraise', false, '/fundraise'],
  [/\b(?:mergers?|acquisitions?|takeovers?|m&a|stake sales?)\b/i, 'Stake sales, mergers and acquisitions', '/mna', false, '/mna'],
  [/\b(?:credit )?ratings?\b.*\b(?:upgrad|downgrad|chang|action)\w*/i, 'Credit ratings changed', '/ratingacts', false, '/ratingacts'],
  [/\b(?:resign\w*|stepp(?:ed|ing) down|(?:who|which)\b.*\bquit)\b/i, 'People leaving and joining', '/exits', false, '/exits'],
  [/\basm\b/i, 'Additional surveillance', '/asmmap', false, '/riskflags'],
  [/\bgsm\b/i, 'Graded surveillance', '/gsmlist', false, '/riskflags'],
  [/\bsurveillance\b/i, 'Surveillance notices', '/regmap', false, '/riskflags'],
  [/\bshort[- ]?(?:sell(?:ing|ers)?|sales?|sold)\b.*\b(?:data|list|today|stocks?|most)\b|\bmost shorted\b/i, 'Short sales', '/shorts'],
  [/\b(?:red flags?|warning signs?)\b/i, 'Warning signs', '/redflags', false, '/redflags'],
  [/\b(?:stocks?|companies|shares?)\b.*\bin (?:the )?news\b|\bmost (?:talked about|mentioned|named)\b/i, 'Most named in the news', '/buzz'],
  [/^(?:(?:latest|today'?s?|top|stock|share|indian?|business|the) )*(?:market )?(?:news|headlines)(?: today)?[?.!]*$/i, 'News, newest first', '/news'],
  [/\bmarket report\b/i, 'The market report', '/report'],
];
/** These ask about one company only. */
const ABOUT_A_COMPANY: [RegExp, string, string][] = [
  [/\bwho\b.*\b(?:bought|sold|buying|selling|buys|sells)\b/i, 'Named buyers and sellers', '/deals'],
  [/\bban(?:ned)?\b/i, 'The F&O ban', '/riskflags'],
];

export function eventQuestion(t: string, sym: string | undefined): { title: string; command: string } | null {
  if (EXPLAIN.test(t) && !COMING.test(t)) return null;
  // Short names that are also words, "red flags in cupid" and "is sail in the ban", go to the command as typed: it reads names itself.
  const flags = /\b(?:red flags?|warning signs?)\b.*?\b(?:in|for|of|about|on)\s+(?!my\b|the\b|market)(.{2,40}?)[?.!]*$/i.exec(t)?.[1];
  if (flags) return { title: 'Warning signs', command: `/redflags ${flags}` };
  const listed = /^is\s+(.{2,30}?)\s+(?:in|on|under)\b.*\b(?:ban|asm|gsm)\b/i.exec(t)?.[1];
  if (listed) return { title: 'Exchange flags', command: `/riskflags ${listed}` };
  const about = sym && ABOUT_A_COMPANY.find(([re]) => re.test(t));
  if (about) return { title: about[1], command: `${about[2]} ${sym}` };
  const row = QUESTIONS.find(([re, , , , forOne]) => re.test(t) && (!sym || forOne));
  if (!row) return null;
  const [, title, command, when, forOne] = row;
  if (sym) return { title, command: `${forOne} ${sym}` };
  const day = when ? WHEN.exec(t)?.[1].toLowerCase() : '';
  return { title, command: day ? `${command} ${day}` : command };
}
