import type { StockOntology } from '../core/stockOntology';
import { ipoNameIn } from '../core/ipoBooks';
import { THEMES, type Plan } from './planner';

/** Which command answers a plain question about IPOs, sectors or indices, with the name and the period that were typed. */

const EXPLAIN_RE = /^(?:what(?:'s| is| are)|explain|define|meaning of|how (?:does|do))\b/i;
const NOW_RE = /\b(?:today|now|current|currently|latest|next|upcoming|open|this|aaj)\b/i;
const IPO_NEWEST = /\b(?:how many|recent|last month|this month|in (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*)\b/i;
const CAUSE_RE = /\b(?:impact|effect|benefit|breakout|because|due to|news|headlines?|why)\b/i;

const plan = (goal: string, title: string, command: string, caution?: string): Plan => ({ goal, steps: [{ title, command }], ...(caution ? { caution } : {}) });

const IPO_TOPICS: [RegExp, string, string][] = [
  [/\bgmp\b|\bgr[ae]y[- ]?market\b/i, 'gmp', 'No grey-market prices, but what NSE does publish'],
  [/\b(?:over\s?)?subscri\w*|\bdemand\b|\bbids?\b/i, 'ipodemand', 'How many times each IPO is subscribed'],
  [/\b(?:calendar|dates?|schedule|allotment|timeline)\b/i, 'ipocal', 'When bids close and shares are due to list'],
  [/\blisting (?:gains?|day|returns?)\b|\b(?:returns?|perform\w*|gain(?:s|ed)?|debut|doubled|flop\w*|successful)\b|\b(?:below|above|under|over) (?:the |their |its )?issue\b|\blo(?:ss(?:es)?|st|se)\b|\bhow (?:did|have|are|were)\b.*\bipos?\b|\b(?:best|worst|top)\b.*\blist(?:ings?|ed)\b/i, 'ipogains', 'How the IPOs of the last 180 days have done'],
  [/\b(?:latest|recent|new|newly|just) (?:ipo )?list(?:ings?|ed)\b/i, 'listings', 'The newest listings'],
  [/\bsme\b/i, 'smeipo', 'SME IPOs: issues in play and past listings'],
];

/** "Which IPO is open", "should I apply for Oswal Cables IPO", "SME IPO listing gains". */
export function ipoQuestion(t: string): Plan | null {
  if (!/\bipos?\b|\bgmp\b|\bsubscription (?:status|figures?)\b|\boversubscribed\b/i.test(t) || CAUSE_RE.test(t) || /\b(?:(?:after|since) (?:the |its )?ipo|who is|ceo|founder)\b/i.test(t)) return null;
  if (/\bmean(?:s|ing)?\b/i.test(t) || (EXPLAIN_RE.test(t) && !NOW_RE.test(t))) return null;
  const topic = IPO_TOPICS.find(([re]) => re.test(t));
  const name = ipoNameIn(t);
  const caution = /\b(?:should|shall|can) i\b|\bworth\b|\bgood\b|\bbest\b|\bbuy\b/i.test(t) ? 'We do not say which IPO to apply for.' : undefined;
  if (name) {
    const id = topic && ['gmp', 'ipodemand'].includes(topic[1]) ? topic[1] : 'ipo';
    return plan(`IPO · ${name}`, `What NSE lists for ${name}`, `/${id} ${name}`, caution);
  }
  if (!topic && IPO_NEWEST.test(t)) return plan('Latest listings', 'The newest listings, with their dates', '/listings', caution);
  return topic ? plan('IPOs', topic[2], `/${topic[1]}${topic[1] === 'ipogains' && /\bsme\b/i.test(t) ? ' sme' : ''}`, caution) : plan('IPOs', 'IPOs open now, coming up and just listed', '/ipo', caution);
}

const COST_RE = /\b(?:p\/e|pe|cheap(?:est|er)?|expensive|costly|costliest|dear|over\s?valued|under\s?valued|valuations?)\b/i;
const INDEX_RE = /\bbank\s*nifty\b|\bnifty(?:\s+(?:next|midcap|smallcap|microcap|psu|private|bank|it|auto|pharma|fmcg|metal|realty|media|energy|oil(?: (?:&|and) gas)?|insurance|housing finance|housing|hospitals|power|retail|cement|nbfc|telecommunications|construction|chemicals|commodities|healthcare|infrastructure|rural|mobility|mnc|cpse|pse|capital goods|capital markets|consumer durables|consumer services|financial services|total market|high beta|low volatility|alpha|reits & invits|(?:india )?(?:defence|digital|internet|manufacturing|tourism|consumption)))*(?:\s*\d{2,4})?\b/i;
const WHOLE: Record<string, string> = { nifty: 'Nifty 50', nifty50: 'Nifty 50', 'bank nifty': 'Nifty Bank', banknifty: 'Nifty Bank' };

/** "Nifty 50" for "nifty", "Nifty Bank" for "bank nifty", "Nifty PSU Bank" for "nifty psu bank", "Nifty India Defence" for "nifty defence". */
export function indexIn(t: string): string | null {
  const typed = INDEX_RE.exec(t)?.[0].toLowerCase().replace(/\s+/g, ' ');
  if (!typed) return null;
  const full = typed.replace(/ and gas/, ' & gas').replace(/^nifty (?=defence|digital|internet|manufacturing|tourism|consumption)/, 'nifty india ');
  return WHOLE[typed] || full.replace(/[a-z]+/g, (w) => (/^(?:it|psu|fmcg|nbfc|mnc|cpse|pse)$/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)));
}

const UNITS: Record<string, string> = { w: 'w', m: 'm', y: 'y' };
/** The period in a question, as the commands take it: "last 6 months" gives " 6m", "this month" " 1m". */
export function periodIn(t: string): string {
  const n = /\b(\d{1,2})\s*-?\s*(week|month|year|yr|[wmy])s?\b/i.exec(t);
  if (n) return ` ${n[1]}${UNITS[n[2][0].toLowerCase()]}`;
  const unit = /\b(week|month|quarter|year)(?:ly)?\b/i.exec(t)?.[1].toLowerCase();
  return unit ? ({ week: ' 1w', month: ' 1m', quarter: ' 3m', year: ' 1y' } as Record<string, string>)[unit] : '';
}

/** "Companies in Nifty Bank", "is Nifty expensive", "how risky is Nifty Midcap 150", "Bank Nifty vs Nifty". */
export function indexQuestion(t: string): Plan | null {
  const index = indexIn(t);
  if (!index || CAUSE_RE.test(t) || /\bbees\b|\betfs?\b|\bfunds?\b|\boptions?\b|\bfutures?\b/i.test(t) || (EXPLAIN_RE.test(t) && !NOW_RE.test(t) && !/\d|\bbank\b/i.test(index))) return null;
  if (/\bbank\s*nifty\b.*\b(?:vs\.?|versus|or|and)\b.*\bnifty\b|\bnifty(?:\s*50)?\b.*\b(?:vs\.?|versus|or|and)\b.*\bbank\s*nifty\b/i.test(t)) return plan('Nifty Bank against the Nifty 50', 'Both over every period', `/sector Nifty Bank${periodIn(t)}`);
  if (/\b(?:constituents?|members?)\b|\b(?:companies|stocks|shares)\b.*\b(?:in|of|list)\b|\blist\b.*\b(?:companies|stocks|shares)\b|\bcompanies\b|^what(?:'s| is| are)\s+(?:in|inside)\b|^nifty\b.*\d\s+(?:stocks|shares)[?.! ]*$/i.test(t)) return plan(`Companies in the ${index}`, 'The members of the index', `/constituents ${index}`);
  if (COST_RE.test(t)) return plan(`P/E of ${index}`, 'What the index costs against its earnings', `/indexpe ${index}`);
  if (/\b(?:risky|risks?|drawdown|volatile)\b/i.test(t)) return plan(`How far ${index} has fallen`, 'Its falls and its swings', `/indexrisk ${index}`);
  return null;
}

/** The sectors named in a question, each once. "It" counts as the sector only in capitals or before "sector" or "stocks". */
function sectorsIn(t: string, ontology: StockOntology): string[] {
  const found = [
    ...THEMES.filter(([re]) => re.test(t)).map(([, name]) => name),
    ...ontology.findInText(t).filter((m) => m.entity.type === 'SECTOR').map((m) => m.entity.name),
    ...(/\bIT\b|\b[Ii]t (?:sectors?|stocks?|index|companies)\b/.test(t) ? ['IT'] : []),
  ];
  if (/\bbank(?:s|ing)?\b/i.test(t) && !found.some((n) => /bank/i.test(n))) found.push('Bank');
  return [...new Set(found)];
}

const CAPS: [RegExp, string][] = [[/\bmid\s?-?caps?\b/i, 'Nifty Midcap 150'], [/\bsmall\s?-?caps?\b/i, 'Nifty Smallcap 250']];

/** The index or sector a list of stocks is asked for, as a command takes it: " Nifty 50", " Pharma". Empty for the whole market. */
export function scopeIn(t: string, ontology: StockOntology): string {
  const index = indexIn(t);
  // "Losers in pharma": one word is enough here, where the question is already about a list.
  const word = () => (t.match(/[a-z]{4,}/gi) || []).map((w) => sectorsIn(`${w} stocks`, ontology)[0]).find(Boolean);
  const name = index ?? CAPS.find(([re]) => re.test(t))?.[1] ?? (/\boil\b/i.test(t) ? 'Nifty Oil & Gas' : undefined) ?? sectorsIn(t, ontology)[0] ?? word();
  return name ? ` ${name}` : '';
}

/** "Cheapest sector", "IT or bank sector", "metal stocks this month". */
export function sectorQuestion(t: string, ontology: StockOntology, advice: boolean): Plan | null {
  if (CAUSE_RE.test(t)) return null;
  const named = sectorsIn(t, ontology);
  const sectors = /\bsectors?\b/i.test(t);
  const indices = /\bind(?:ex(?:es)?|ices)\b/i.test(t);
  const period = periodIn(t);

  if (indices && /\b(?:dividend|yields?)\b/i.test(t)) return plan('Indices that pay the most', 'NSE indices by dividend yield', '/indexyield');
  if (COST_RE.test(t)) {
    if (named.length && (sectors || indices)) return plan(`P/E of ${named[0]}`, 'What the sector costs against its earnings', `/indexpe ${named[0]}`);
    if (sectors) return plan('What sectors cost', 'Sectors by P/E, cheapest first', '/sectorvalue');
    if (indices) return plan('What indices cost', 'NSE indices by P/E', '/indexval');
  }
  if (sectors && /\bheat\s?(?:map|grid)\b/i.test(t)) return plan('Sector heat grid', 'Every sector over every period', '/sectorheat');
  if (sectors && /\brotat\w*\b/i.test(t)) return plan('Sector rotation', 'Which sectors lead, weaken, lag or improve', '/rrg');
  if (named.length > 1 && (sectors || /\bstocks?\b/i.test(t)) && /\b(?:vs\.?|versus|compare|or|better)\b/i.test(t)) return plan(`${named[0]} and ${named[1]}`, 'Both sectors over every period', `/sectorheat ${named.slice(0, 3).join(', ')}`);
  if (named.length && !advice && /\b(?:sectors?|stocks?|shares?|index|companies)\b/i.test(t)) {
    return plan(`Sector · ${named[0]}`, `${named[0]}: the sector and its stocks`, `/sector ${named[0]}${period}`, /\bbest\b|\btop\b/i.test(t) ? 'We do not pick stocks.' : undefined);
  }
  if (sectors && /\b(?:best|worst|top|performance|performing|today|which|wise|all|leading|strong\w*|weak\w*)\b/i.test(t)) return plan('All sectors ranked', 'All NSE sectors ranked', `/sectorboard${period}`);
  if (/\b(?:nse|nifty|all) ind(?:exes|ices)\b/i.test(t)) return plan('NSE indices', 'NSE indices ranked', `/indices${period}`);
  return null;
}
