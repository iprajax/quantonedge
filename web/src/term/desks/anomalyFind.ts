import { strategyNamed } from '../../core/playbook';
import { stocksIn } from '../../core/stockLookup';
import type { CardPayload } from '../../types';
import { level, num, pct, r2 } from '../format';
import { coreSnaps, niceDate, plural, sectorSpread, seriesOf, withFigures, type DataCtx, type Snap } from '../kit';
import { SESSIONS_BACK, mean, spanReturn } from '../quantMath';
import type { RunContext } from '../terminalEngine';
import { alsoNote, groupNamed, LISTED, monthRow } from './anomalyParts';
import { MONEY_SOURCES, ratiosOf, type Ratios } from './companyMoney';
import { cr } from './companyResults';

/** One thing asked of a stock, in the words the card shows. */
interface Check {
  label: string;
  /** Null when the stock's history is too short, or the figure is not published for it */
  passes: (s: Snap, closes: number[], dates: string[]) => boolean | null;
  /** The figure behind it, for the list of matches */
  shows?: (s: Snap, closes: number[], dates: string[]) => string;
  /** The order it asks for, when it is the first condition to have one: largest value first, said in words */
  order?: { by: (s: Snap, closes: number[], dates: string[]) => number | null; words: string };
  /** It names a sector or an index */
  group?: true;
  /** It is about the company's worth, profit or dividends, and not the price */
  company?: true;
}

const MORE = '(?:above|over|more than|greater than|higher than|at least|minimum|min|>=?|upwards of)';
const LESS = '(?:below|under|less than|lower than|beneath|at most|maximum|max|<=?)';
const SIDE = `(${MORE}|${LESS})`;
const NUMBER = '(\\d[\\d,]*(?:\\.\\d+)?)';
const AVERAGE = '(\\d+)[\\s-]?(?:days?|d|dma|sma|ema)?[\\s-]*(?:simple |exponential )?(?:moving[\\s-])?(?:averages?|avg|dma|sma|ema|ma|days?|d\\b|line)';
const isMore = (word: string) => new RegExp(`^${MORE}$`).test(word.trim());
const toNumber = (text: string) => Number(text.replace(/,/g, ''));
const compare = (v: number | null | undefined, more: boolean, limit: number) => (v == null ? null : more ? v >= limit : v <= limit);

const averageOf = (closes: number[], n: number) => (closes.length >= n ? mean(closes.slice(-n)) : null);

const STEADY = '(?![\\s-]?(?:volat|vol\\b|beta|risk))';
/** A period, but not the one in "52 week high". In "a year low volatility" it is one. */
const SPANS = `(day|today|week|wk|fortnight|month|mth|quarter|year|yr|annum)s?\\b(?![\\s-]*(?:highs?|lows?)\\b(?![\\s-]?(?:vol|beta|risk|deliver|rsi)))`;
type SpanRead = { label: string; change: (s: Snap, closes: number[], dates: string[]) => number | null } | null;

/** "3 months", "a week", "6m": the change over it. Null for a period longer than the prices held. */
function spanOf(countText: string | undefined, unit: string): SpanRead {
  const n = countText ? Number(countText) : 1;
  const u = unit.toLowerCase();
  if (u === 'day' || u === 'today' || u === 'd') {
    return n === 1 ? { label: 'on the day', change: (s) => s.r1d } : sessions(n, `${n} sessions`);
  }
  if (/^(?:week|wk|w)$/.test(u)) return sessions(n * SESSIONS_BACK['1W'], n === 1 ? 'a week' : `${n} weeks`);
  if (u === 'fortnight') return sessions(2 * SESSIONS_BACK['1W'], '2 weeks');
  const months = /^(?:month|mth|mo|m)$/.test(u) ? n : u === 'quarter' ? 3 * n : 12 * n;
  if (months % 12 === 0) {
    const years = months / 12;
    if (years > 3) return null;
    return { label: years === 1 ? 'a year' : `${years} years`, change: (_, closes, dates) => spanReturn(dates, closes, `${years}Y` as '1Y') };
  }
  return sessions(months * SESSIONS_BACK['1M'], months === 1 ? 'a month' : `${months} months`);
}
const sessions = (n: number, label: string): SpanRead => ({ label, change: (_, closes) => (closes.length > n ? (closes[closes.length - 1] / closes[closes.length - 1 - n] - 1) * 100 : null) });

const orderOf = (span: NonNullable<SpanRead>, up: boolean) => ({
  by: (s: Snap, closes: number[], dates: string[]) => (span.change(s, closes, dates) ?? 0) * (up ? 1 : -1),
  words: `largest ${up ? 'rise' : 'fall'} ${span.label === 'on the day' ? 'on the day' : `over ${span.label}`} first`,
});

const moveCheck = (span: NonNullable<SpanRead>, up: boolean, limit: number): Check => ({
  label: `${up ? 'Up' : 'Down'}${limit ? ` ${limit}% or more` : ''} ${span.label === 'on the day' ? 'on the day' : `over ${span.label}`}`,
  passes: (s, closes, dates) => {
    const v = span.change(s, closes, dates);
    return v == null ? null : up ? v >= limit && v > 0 : v <= -limit && v < 0;
  },
  shows: (s, closes, dates) => `${pct(span.change(s, closes, dates))} ${span.label === 'on the day' ? 'on the day' : `in ${span.label}`}`,
  order: orderOf(span, up),
});

const volumeCheck = (limit: number, more = true): Check => ({
  label: `Volume ${more ? 'at least' : 'at most'} ${limit} times its average of the 20 sessions before`,
  passes: (s) => compare(s.volRatio, more, limit),
  shows: (s) => `volume ${s.volRatio!.toFixed(s.volRatio! < 1 ? 2 : 1)}×`,
  order: { by: (s) => (s.volRatio ?? 0) * (more ? 1 : -1), words: `${more ? 'heaviest' : 'lightest'} volume first` },
});

const rsiCheck = (more: boolean, limit: number, why = ''): Check => ({
  label: `RSI (14 days) ${more ? 'above' : 'below'} ${limit}${why}`,
  passes: (s) => (s.rsi14 == null ? null : more ? s.rsi14 > limit : s.rsi14 < limit),
  shows: (s) => `RSI ${s.rsi14!.toFixed(0)}`,
  order: { by: (s) => s.rsi14! * (more ? 1 : -1), words: `${more ? 'highest' : 'lowest'} RSI first` },
});

const NEAR = 5;
const NEAR_AVERAGE = 2;
function extremeCheck(high: boolean, how: 'at' | 'within' | 'away', limit = NEAR): Check {
  const name = high ? 'high' : 'low';
  const distance = (s: Snap) => (high ? s.distHi52 : s.distLo52);
  return {
    label: how === 'at' ? `At its 52-week ${name} by closing price` : how === 'within' ? `Within ${limit}% of its 52-week ${name}` : `At least ${limit}% ${high ? 'below' : 'above'} its 52-week ${name}`,
    passes: (s) => {
      const d = distance(s);
      return d == null ? null : how === 'at' ? Math.abs(d) < 1e-9 : how === 'within' ? Math.abs(d) <= limit : Math.abs(d) >= limit;
    },
    shows: (s) => (Math.abs(distance(s)!) < 1e-9 ? `at its 52-week ${name}` : `${pct(distance(s))} from ${name}`),
  };
}

const averageCheck = (n: number, above: boolean): Check => ({
  label: `Price ${above ? 'above' : 'below'} its ${n}-day average`,
  passes: (s, closes) => {
    const avg = averageOf(closes, n);
    return avg == null ? null : above ? s.last > avg : s.last < avg;
  },
  shows: (s, closes) => `${pct((s.last / averageOf(closes, n)! - 1) * 100)} from ${n}-day avg`,
});

const crossCheck = (fast: number, slow: number, above: boolean): Check => ({
  label: `${fast}-day average ${above ? 'above' : 'below'} the ${slow}-day`,
  passes: (_, closes) => {
    const [a, b] = [averageOf(closes, fast), averageOf(closes, slow)];
    return a == null || b == null ? null : above ? a > b : a < b;
  },
});

/** The close (a 1-day average) or a short average going to the other side of a longer one within some sessions. */
function crossedCheck(fast: number, slow: number, above: boolean, within: number, why = ''): Check {
  const side = (closes: number[], ago: number) => {
    const upTo = ago ? closes.slice(0, -ago) : closes;
    const [a, b] = [averageOf(upTo, fast), averageOf(upTo, slow)];
    return a == null || b == null ? null : (above ? a > b : a < b);
  };
  return {
    label: `${fast === 1 ? 'Price' : `${fast}-day average`} went ${above ? 'above' : 'below'} ${fast === 1 ? 'its' : 'the'} ${slow}-day${fast === 1 ? ' average' : ''} ${within === 1 ? 'in the last session' : `within the last ${within} sessions`}${why}`,
    passes: (_, closes) => {
      const now = side(closes, 0);
      if (!now) return now;
      const before = Array.from({ length: within }, (_, i) => side(closes, i + 1));
      return before.includes(false) ? true : before.includes(null) ? null : false;
    },
    shows: fast === 1 ? averageCheck(slow, above).shows : (_, closes) => `${fast}-day avg ${pct((averageOf(closes, fast)! / averageOf(closes, slow)! - 1) * 100)} from ${slow}-day`,
  };
}

/** The yearly volatility below which a quarter of these stocks lie, or above which a quarter do. */
function volatilityQuarter(snaps: Snap[], calm: boolean): number {
  const all = withFigures(snaps, 'volAnn').map((s) => s.volAnn).sort((a, b) => a - b);
  return r2(all[Math.floor(all.length * (calm ? 0.25 : 0.75))]);
}
const volatilityCheck = (more: boolean, limit: number, why = ''): Check => ({
  label: `Yearly volatility ${more ? 'above' : 'below'} ${limit}%${why}`,
  passes: (s) => compare(s.volAnn, more, limit),
  shows: (s) => `volatility ${level(s.volAnn)}`,
  order: { by: (s) => s.volAnn! * (more ? 1 : -1), words: `${more ? 'largest' : 'smallest'} swings first` },
});

const RATIOS = {
  pe: { name: 'P/E', show: (v: number) => num(v, v % 1 ? 1 : 0), high: 50, low: 15, words: 'P/E' },
  worth: { name: 'Market value', show: (v: number) => cr(v), high: 0, low: 0, words: 'market value' },
  yield12: { name: 'Dividends of 12 months as a share of the price', show: (v: number) => level(v, v % 1 ? 1 : 0), high: 3, low: 1, words: 'dividend yield' },
};
type RatioOf = (s: Snap) => Ratios;
const ratioCheck = (of: RatioOf, key: keyof Ratios, more: boolean, limit: number): Check => ({
  label: `${RATIOS[key].name} ${more ? 'at least' : 'at most'} ${RATIOS[key].show(limit)}`,
  passes: (s) => compare(of(s)[key], more, limit),
  shows: (s) => `${RATIOS[key].words} ${RATIOS[key].show(r2(of(s)[key]!))}`,
  order: { by: (s) => of(s)[key]! * (more ? 1 : -1), words: `${more ? 'highest' : 'lowest'} ${RATIOS[key].words} first` },
  company: true,
});

/** Everything that does not meet all of these. */
function opposite(all: Check[]): Check {
  return {
    label: `Not: ${all.map((c) => c.label.replace(/^[A-Z](?=[a-z])/, (ch) => ch.toLowerCase())).join(' and ')}`,
    passes: (...at) => {
      const each = all.map((c) => c.passes(...at));
      return each.includes(false) ? true : each.includes(null) ? null : false;
    },
    ...(all.some((c) => c.company) ? { company: true as const } : {}),
  };
}

interface Reading {
  checks: Check[];
  /** What was asked for and cannot be checked here, with the reason */
  cannot: string[];
  /** Words that mean nothing to this screener */
  unknown: string[];
}

/** Words that turn round the condition after them */
const NOT = "(?:not|no|non|without|except|excluding|isn't|aren't)";
const ACCOUNTS = /\b(?:p\/?e|p\/?b|peg|eps|roe|roce|roa|debt(?:[\s-](?:free|to[\s-]equity))?|borrowings?|dividends?(?:[\s-]yield)?|promoters?(?:[\s-](?:holding|pledge))?|pledged?|fiis?|diis?|sales(?:[\s-]growth)?|revenue(?:[\s-]growth)?|profits?(?:[\s-]growth)?|earnings|margins?|book value|cash flow|market[\s-]?cap(?:italisation|italization)?|undervalued|overvalued|cheap|expensive|quality|fundamentals?)\b(?:\s*(?:above|over|below|under|more than|less than|>=?|<=?)?\s*\d[\d,.]*\s*(?:%|x|times|cr(?:ores?)?|lakhs?)?)?/g;
/** Words that may stand before "below 50" when it is about the price. After any other word, such as beta, it is not. */
const BEFORE_PRICE = /^(?:prices?|priced|closed|closing|now|stocks?|shares?|companies|trading|traded|costing|and|but|with|is|are|that|all|nse|bse)$/;
const FILLER = /\b(?:stocks?|shares?|companies|company|that|which|who|have|has|had|having|with|are|is|were|been|be|a|an|the|of|in|on|at|to|for|from|by|their|its|it|and|but|also|all|any|find|show|me|list|give|get|screen|scan|nse|bse|indian|india|whose|price|prices|trading|traded|trade|closed?|today|currently|now|right|last|past|please|those|where|i|want|some|good|best|top|very)\b/g;

/** Reads conditions out of plain words. Each one is taken out of the text as it is understood, so what is left was not. */
function readConditions(typed: string, snaps: Snap[], ratios: RatioOf, ctx: DataCtx): Reading {
  const checks: Check[] = [];
  const cannot: string[] = [];
  // "IT" is the sector and "it" is only a word, unless stocks or companies follow.
  const marked = typed.replace(/\bIT\b(?=.*[a-z])|\bit(?= (?:stocks?|shares?|companies|sector)\b)/g, 'information technology');
  let text = ` ${marked.toLowerCase().replace(/[’']s\b/g, '').replace(/%\s*age/g, '%').replace(/\bper\s?cent\b/g, '%')} `;
  const take = (pattern: string, read: (m: string[]) => Check | Check[] | string | null) => {
    text = text.replace(new RegExp(`(\\b${NOT} )?(?:${pattern})`, 'g'), (whole, not: string | undefined, ...m) => {
      const got = read(m.slice(0, -2) as string[]);
      if (!got) return whole;
      if (typeof got === 'string') cannot.push(got);
      else if (not) checks.push(opposite([got].flat()));
      else checks.push(...[got].flat());
      return ' , ';
    });
  };

  // P/E, market value and dividends, before their words and numbers are read as anything else.
  const PE = '(?:p\\/?e|price[\\s-]to[\\s-]earnings)(?: (?:ratio|multiple))?s?';
  take(`\\b${PE} (?:is |of )?${SIDE} ?${NUMBER}`, ([side, n]) => ratioCheck(ratios, 'pe', isMore(side), toNumber(n)));
  take(`\\b${SIDE} ?${NUMBER}x? ${PE}\\b`, ([side, n]) => ratioCheck(ratios, 'pe', isMore(side), toNumber(n)));
  take(`\\b(?:(low(?:er|est)?|cheap(?:est)?)|high(?:er|est)?)[\\s-]${PE}\\b`, ([low]) => ratioCheck(ratios, 'pe', !low, low ? RATIOS.pe.low : RATIOS.pe.high));
  take(`\\b(?:market[\\s-]?(?:cap(?:itali[sz]ation)?|value)|mcap) (?:is |of )?${SIDE} ?(?:₹|rs\\.? ?)?${NUMBER} ?(lakh|lac)? ?(?:cr(?:ores?)?)?\\b`, ([side, n, lakh]) => ratioCheck(ratios, 'worth', isMore(side), toNumber(n) * (lakh ? 1e5 : 1)));
  take(`\\b(?:dividend(?:[\\s-]yield)?|yield)s? (?:is |of )?${SIDE} ?${NUMBER} ?%?`, ([side, n]) => ratioCheck(ratios, 'yield12', isMore(side), toNumber(n)));
  take('\\b(?:(low)|high(?:est)?|good|best|top)[\\s-](?:dividend(?:[\\s-](?:yield|paying|payer))?|yield)(?:ing|s)?\\b', ([low]) => ratioCheck(ratios, 'yield12', !low, low ? RATIOS.yield12.low : RATIOS.yield12.high));

  // Averages against each other, then the price against one. "Crossed" is something that happened, "above" is where it stands.
  if (/\bemas?\b|\bexponential\b/.test(text)) cannot.push('exponential averages: simple averages are used in their place');
  const CROSSED = '(?:cross(?:ed|ing|es)?(?: over)?|broke|breaking|moved|went) ';
  const WHEN = '(?: (today|(?:this|last|past) week|(?:this|last|past) month|recently|just now))?';
  const spell = (when: string | undefined, usual: number) => (!when || when === 'recently' ? usual : when === 'today' || when === 'just now' ? 1 : /week/.test(when) ? SESSIONS_BACK['1W'] : SESSIONS_BACK['1M']);
  take(`\\b(?:fresh |new |recent )?golden[\\s-]cross(?:over|ed)?\\b${WHEN}`, ([when]) => crossedCheck(50, 200, true, spell(when, SESSIONS_BACK['1M']), ' (golden cross)'));
  take(`\\b(?:fresh |new |recent )?death[\\s-]cross(?:over|ed)?\\b${WHEN}`, ([when]) => crossedCheck(50, 200, false, spell(when, SESSIONS_BACK['1M']), ' (death cross)'));
  take(`(?:${SIDE} (?:the |its |their )?)?\\b${AVERAGE} (?:is |are |has |have )?(${CROSSED})?${SIDE} (?:the |its |their )?${AVERAGE}(?![a-z])${WHEN}`, ([price, a, crossed, side, b, when]) => (price ? null : crossed ? crossedCheck(+a, +b, isMore(side), spell(when, SESSIONS_BACK['1M'])) : crossCheck(+a, +b, isMore(side))));
  take(`\\b(?:closed |trading )?${SIDE} (?:both )?(?:the |its |their )?((?:\\d+(?:[\\s-]?(?:days?|dma))?(?:,? and |, ?| ?& ?| ?/ ?)(?:the |its |their )?)+)${AVERAGE}(?![a-z])`, ([side, list, last]) => [...(list.match(/\d+/g) || []), last].map((n) => averageCheck(+n, isMore(side))));
  take(`\\b${CROSSED}${SIDE} (?:the |its |their )?${AVERAGE}(?![a-z])${WHEN}`, ([side, n, when]) => crossedCheck(1, +n, isMore(side), spell(when, SESSIONS_BACK['1W'])));
  take(`\\b(?:closed |trading )?${SIDE} (?:the |its |their )?${AVERAGE}(?![a-z])`, ([side, n]) => averageCheck(+n, isMore(side)));
  take(`\\b${SIDE} (?:all|every) (?:of )?(?:the |its |their )?(?:key |main |major )?(?:moving[\\s-])?(?:averages?|dmas?|smas?)\\b`, ([side]) => [20, 50, 100, 200].map((n) => averageCheck(n, isMore(side))));
  take(`\\b(?:near|close to|around|at) (?:the |its |their )?${AVERAGE}(?![a-z])`, ([n]) => ({ ...averageCheck(+n, true), label: `Price within ${NEAR_AVERAGE}% of its ${n}-day average`, passes: (s, closes) => {
      const avg = averageOf(closes, +n);
      return avg == null ? null : Math.abs(s.last / avg - 1) * 100 <= NEAR_AVERAGE;
    } }));

  // Moves over a period: "up 20% in a year", "6 month return above 15%", "fell in a week".
  const IN = '(?:in|over|for|during|since|within)?';
  const ARTICLE = '(?:the |a |an |one |last |past |this )*';
  const period = (n: string | undefined, unit: string, up: boolean, limit: number) => {
    const span = spanOf(n, unit);
    return span ? moveCheck(span, up, limit) : `a move over ${n} ${unit}s: prices here go back to ${niceDate(ctx.panel.dates[0])} only`;
  };
  const UP = 'up|rose|risen|gained|gainers?|rising|rallied|jumped|return(?:ed|s)?';
  const DOWN = 'down|fell|fallen|lost|losers?|falling|dropped|declined|crashed|corrected';
  take(`\\b(?:(\\d+)[\\s-]?)?(?:${SPANS}|([dwmy])) ?(?:returns?|change|gains?|performance|move) (?:is |of )?${SIDE} ?([-−]?)${NUMBER} ?%?`, ([n, unit, short, side, minus, limit]) => {
    const more = isMore(side);
    const span = spanOf(n, unit || short);
    if (!span) return period(n, unit || short, true, 0);
    const at = toNumber(limit) * (minus ? -1 : 1);
    return {
      label: `Return over ${span.label === 'on the day' ? 'the day' : span.label} ${more ? 'above' : 'below'} ${at < 0 ? '−' : ''}${Math.abs(at)}%`,
      passes: (s, closes, dates) => compare(span.change(s, closes, dates), more, at),
      shows: (s, closes, dates) => `${pct(span.change(s, closes, dates))} ${span.label === 'on the day' ? 'on the day' : `in ${span.label}`}`,
      order: orderOf(span, more),
    };
  });
  take(`\\b(?:(${UP})|(${DOWN})) (?:by |between )?${NUMBER} ?%? ?(?:to|and|-|–) ?${NUMBER} ?% ${IN} ?${ARTICLE}(?:(\\d+)[\\s-]?)?(?:${SPANS}|([dwmy])\\b)`, ([up, , a, b, n, unit, short]) => {
    const span = spanOf(n, unit || short);
    if (!span) return period(n, unit || short, true, 0);
    const [least, most] = [toNumber(a), toNumber(b)].sort((x, y) => x - y);
    const move = moveCheck(span, Boolean(up), least);
    return {
      ...move,
      label: move.label.replace(`${least}% or more`, `${least}% to ${most}%`),
      passes: (s, closes, dates) => {
        const v = span.change(s, closes, dates);
        return v == null ? null : Math.abs(v) >= least && Math.abs(v) <= most && v > 0 === Boolean(up);
      },
    };
  });
  take(`\\b(?:(${UP})|(${DOWN})) (?:by )?(?:${MORE} )?${NUMBER} ?%(?: or more)? ${IN} ?${ARTICLE}(?:(\\d+)[\\s-]?)?(?:${SPANS}|([dwmy])\\b)`, ([up, , limit, n, unit, short]) => period(n, unit || short, Boolean(up), toNumber(limit)));
  take(`(?:${MORE} )?${NUMBER} ?% (?:(returns?|gains?|rise|rally|jump)|falls?|drops?|loss|decline) ${IN} ?${ARTICLE}(?:(\\d+)[\\s-]?)?(?:${SPANS}|([dwmy])\\b)`, ([limit, up, n, unit, short]) => period(n, unit || short, Boolean(up), toNumber(limit)));
  take(`\\bdoubled(?: ${IN} ?${ARTICLE}(?:(\\d+)[\\s-]?)?${SPANS})?`, ([n, unit]) => period(n, unit || 'year', true, 100));
  take(`\\b(?:(${UP})|(${DOWN})) ${IN} ?${ARTICLE}(?:(\\d+)[\\s-]?)?${SPANS}`, ([up, , n, unit]) => period(n, unit, Boolean(up), 0));

  // Distance from the 52-week high and low.
  const YEARLY = `(?:the |its |their |a )?(?:52|fifty[\\s-]two)?[\\s-]?(?:weeks?|wk|w|yearly|one[\\s-]year|1[\\s-]?y(?:ear|r)?|year)?[\\s-]*(highs?|lows?)\\b${STEADY}`;
  const named = `(?:the |its |their |a |new )?(?:52[\\s-]?(?:weeks?|wk|w)|yearly|one[\\s-]year|1[\\s-]?(?:year|yr|y)|year)[\\s-]*(highs?|lows?)\\b${STEADY}`;
  const isHigh = (w: string) => w.startsWith('h');
  take('\\ball[\\s-]?time (?:highs?|lows?)\\b', () => `an all-time high or low: prices here go back to ${niceDate(ctx.panel.dates[0])} only`);
  take(`\\bwithin ${NUMBER}\\s?% (?:of|from) ${YEARLY}`, ([n, which]) => extremeCheck(isHigh(which), 'within', toNumber(n)));
  take(`\\b(?:fallen |down |at least |more than |over )*${NUMBER}\\s?%(?: or more)? (?:below|off|under|down from|away from|from|lower than) ${YEARLY}`, ([n, which]) => extremeCheck(isHigh(which), isHigh(which) ? 'away' : 'within', toNumber(n)));
  take(`\\b(?:up |at least |more than |over )*${NUMBER}\\s?%(?: or more)? (?:above|over|up from|off) ${YEARLY}`, ([n, which]) => (isHigh(which) ? null : extremeCheck(false, 'away', toNumber(n))));
  take(`\\b(?:down|fallen|off) (?:by )?(?:${MORE} )?${NUMBER}\\s?%(?: or more)? ${YEARLY}`, ([n, which]) => (isHigh(which) ? extremeCheck(true, 'away', toNumber(n)) : null));
  take(`\\b(?:near(?:ing)?|close to|around|almost at) ${YEARLY}`, ([which]) => extremeCheck(isHigh(which), 'within'));
  take(`\\b(?:far from|away from|well below) ${YEARLY}`, ([which]) => extremeCheck(isHigh(which), 'away', 20));
  take(`\\b(?:at|new|hit(?:ting)?|making|made|touch(?:ed|ing)?|fresh) ${named}`, ([which]) => extremeCheck(isHigh(which), 'at'));
  take(named, ([which]) => extremeCheck(isHigh(which), 'at'));
  take('\\bnew (highs?|lows?)\\b', ([which]) => extremeCheck(isHigh(which), 'at'));

  // RSI, volume, volatility, delivery, turnover.
  take('\\brsi(?:[\\s-]?\\(?14\\)?)? (?:is )?(?:between |from )?(\\d+) ?(?:and|to|-|–) ?(\\d+)', ([a, b]) => [rsiCheck(true, +a), rsiCheck(false, +b)]);
  take(`\\brsi(?:[\\s-]?\\(?14\\)?)? ?(?:is |of )?${SIDE} ?(\\d+)`, ([side, n]) => rsiCheck(isMore(side), +n));
  take('\\b(?:over[\\s-]?sold|low rsi|rsi low)\\b', () => rsiCheck(false, 30, ' (oversold)'));
  take('\\b(?:over[\\s-]?bought|high rsi|rsi high)\\b', () => rsiCheck(true, 70, ' (overbought)'));
  take(`\\bvolumes? (?:is )?(?:${SIDE} ?)?${NUMBER} ?(?:x|times)\\b(?: (?:the |its |their )?(?:20[\\s-]day )?(?:usual|normal|average|avg))?`, ([side, n]) => volumeCheck(toNumber(n), !side || isMore(side)));
  take(`(?:${MORE} )?\\b${NUMBER} ?(?:x|times) (?:the |its |their )?(?:20[\\s-]day )?(?:usual |normal |average |avg )?volumes?\\b`, ([n]) => volumeCheck(toNumber(n)));
  take('\\bvolumes? (?:spikes?|surges?|bursts?|breakouts?|shockers?|jumps?)\\b|\\b(?:high|heavy|huge|unusual|big|rising|above[\\s-]average) volumes?\\b', () => volumeCheck(2));
  take('\\b(?:low|light|thin|below[\\s-]average|dry) volumes?\\b', () => volumeCheck(0.5, false));
  take(`\\bvolatility (?:is )?${SIDE} ?${NUMBER} ?%?`, ([side, n]) => volatilityCheck(isMore(side), toNumber(n)));
  take('\\b(?:low(?:er|est)?|least|less)[\\s-]?(?:volatility|vol|volatile|beta|risk)\\b|\\b(?:calm|steady|stable|safe)\\b', () => volatilityCheck(false, volatilityQuarter(snaps, true), ' (the calmest quarter of these stocks)'));
  take('\\b(?:high(?:er|est)?|most)[\\s-]?(?:volatility|vol|volatile|beta|risk)\\b|\\b(?:volatile|risky)\\b', () => volatilityCheck(true, volatilityQuarter(snaps, false), ' (the quarter that swings most)'));
  take(`\\bdeliver(?:y|ies|ed) ?(?:%|percentage)? ?(?:is )?${SIDE} ?${NUMBER} ?%?`, ([side, n]) => deliveryCheck(isMore(side), toNumber(n)));
  take('\\bhigh deliver(?:y|ies)\\b', () => deliveryCheck(true, 60));
  take('\\blow deliver(?:y|ies)\\b', () => deliveryCheck(false, 25));
  take(`\\b(?:turnover|value traded|traded value) (?:is )?${SIDE} ?(?:₹|rs\\.? ?)?${NUMBER} ?(?:cr(?:ores?)?)\\b`, ([side, n]) => ({
    label: `Value traded ${isMore(side) ? 'at least' : 'at most'} ₹${n} Cr on the day`,
    passes: (s) => compare(s.turnoverCr, isMore(side), toNumber(n)),
    shows: (s) => `₹${num(s.turnoverCr)} Cr traded`,
  }));

  // Moves with no period are moves on the day. They come last, as "down 20% from its high" is not one.
  take(`\\breturns? ${SIDE} ?[-−]?${NUMBER} ?%`, () => 'a return with no period: add one, such as "in a year"');
  take(`\\b(?:(${UP})|(${DOWN})) (?:by )?(?:${MORE} )?${NUMBER} ?%(?: or more)?`, ([up, , limit]) => period(undefined, 'day', Boolean(up), toNumber(limit)));
  take('\\b(?:up|green|gainers?)\\b(?= (?:today|,|$)| *$)', () => moveCheck(spanOf(undefined, 'day')!, true, 0));
  take('\\b(?:down|red|losers?)\\b(?= (?:today|,|$)| *$)', () => moveCheck(spanOf(undefined, 'day')!, false, 0));
  take('\\bup[\\s-]?trend(?:ing)?s?\\b', () => averageCheck(200, true));
  take('\\bdown[\\s-]?trend(?:ing)?s?\\b', () => averageCheck(200, false));

  // What needs company accounts, before bare numbers are read as prices.
  const accounts: string[] = [];
  text = text.replace(ACCOUNTS, (whole) => {
    accounts.push(`"${whole.trim()}"`);
    return ' , ';
  });
  if (accounts.length) cannot.push(`${accounts.join(', ')}: this needs years of company accounts or owners’ filings, which are not on the website`);
  take(`\\b(?:price[ds]? |cost(?:s|ing)? )?(?:is )?between (?:₹|rs\\.? ?)?${NUMBER} (?:and|to) (?:₹|rs\\.? ?)?${NUMBER}(?![\\d.,]* ?%)`, ([a, b]) => [priceCheck(true, toNumber(a)), priceCheck(false, toNumber(b))]);
  take(`([a-z]+ )?${SIDE} ?(?:₹|rs\\.? ?|inr ?)?${NUMBER}(?![\\d.,]* ?(?:%|x\\b|times|cr|lakh|[\\s-]?(?:day|week|month|year)))(?: ?(?:rs|rupees|inr)\\b)?`, ([before, side, n]) => (!before || BEFORE_PRICE.test(before.trim()) ? priceCheck(isMore(side), toNumber(n)) : null));

  // A sector or an index, from the words still left.
  const rest = text.replace(new RegExp(`\\b${NOT}\\s+,`, 'g'), ' ').replace(FILLER, ' ').replace(/[,&.;:!?]/g, ' ').replace(/\s+/g, ' ').trim();
  const group = rest ? groupIn(rest, ctx) : null;
  if (group) checks.push(group.check);
  if (/\bor\b/.test(group?.rest ?? rest)) cannot.push('"or": a stock has to meet every condition typed');
  const unknown = [...new Set((group ? group.rest : rest).split(' ').filter((w) => w && w !== 'or'))];
  return { checks: checks.filter((c, i) => checks.findIndex((x) => x.label === c.label) === i), cannot, unknown };
}

const deliveryCheck = (more: boolean, limit: number): Check => ({
  label: `Delivery ${more ? 'at least' : 'at most'} ${limit}% of volume in the last session`,
  passes: (s) => compare(s.deliveryPct, more, limit),
  shows: (s) => `${level(s.deliveryPct)} delivered`,
  order: { by: (s) => s.deliveryPct! * (more ? 1 : -1), words: `${more ? 'highest' : 'lowest'} delivery first` },
});
const priceCheck = (more: boolean, limit: number): Check => ({
  label: `Price ${more ? 'above' : 'below'} ₹${num(limit, limit % 1 ? 2 : 0)}`,
  passes: (s) => (more ? s.last > limit : s.last < limit),
});

/** The sector or index named in these words, as a condition. */
function groupIn(rest: string, ctx: DataCtx): { check: Check; rest: string } | null {
  const group = groupNamed(rest, ctx);
  if (!group) return null;
  const set = new Set(group.members);
  const inIt: Check = { label: `In ${group.name}`, passes: (s) => set.has(s.sym), group: true };
  const not = new RegExp(`(?:^| )${NOT}$`);
  return { check: not.test(group.before) ? opposite([inIt]) : inIt, rest: `${group.before.replace(not, '')} ${group.after}`.trim() };
}

const EXAMPLES = [
  ['above 200 day near 52 week high', 'In a long rise and close to the top of the year'],
  ['rsi below 35 above 200 day', 'Weak lately, but still above the long-term average'],
  ['up 20% in a year low volatility', 'Steady risers'],
  ['bank stocks down 5% in a month', 'One sector, one period'],
  ['volume 3x up 3% today', 'Moved on unusual volume'],
  ['golden cross delivery above 60%', 'Averages turned up, and most shares traded were kept'],
  ['p/e below 15 dividend yield above 3%', 'A low price for the profit, and a good part of it paid out'],
];
const UNDERSTOOD = '20, 50, 100 or 200-day averages, golden or death cross, 52-week highs and lows, RSI, volume, moves over a day to 3 years, volatility, delivery, value traded, price, P/E, market value, dividend yield, and a sector or index';

export async function findCard(arg: string, ctx: RunContext): Promise<CardPayload> {
  const typed = arg.trim();
  const snaps = coreSnaps(ctx);
  if (!typed) {
    return {
      card: {
        kicker: 'Screener in plain words',
        accent: 'blue',
        headline: 'Say what the stock should be like',
        sub: `${snaps.length} leading NSE stocks are checked against every condition you type`,
        blocks: [
          { type: 'rows', title: 'Tap one to try it', rows: EXAMPLES.map(([words, what]) => ({ title: words, sub: what, action: `/find ${words}` })) },
          { type: 'note', text: `It understands ${UNDERSTOOD}.` },
        ],
      },
      summary: `Type conditions after /find, for example /find ${EXAMPLES[0][0]}. It understands ${UNDERSTOOD}.`,
      sources: ['NSE History'],
      pills: EXAMPLES.slice(0, 4).map(([words]) => `/find ${words}`),
    };
  }

  const { symbols: [stock], unknown: others } = stocksIn(typed, ctx);
  const ratio = await ratiosOf(ctx);
  const known = new Map(snaps.map((s) => [s.sym, ratio(s)]));
  const readAs = readConditions(typed, snaps, (s) => known.get(s.sym)!, ctx);
  const { cannot, unknown } = readAs;
  // "State Bank of India" is a stock, though "bank" alone is a sector.
  const checks = stock && !others.length && unknown.length ? [] : readAs.checks;
  const left = unknown.length ? `Not understood, so not used: ${unknown.map((w) => `"${w}"`).join(', ')}.` : '';
  const unable = cannot.length ? `Cannot be checked here: ${cannot.join('; ')}.` : '';
  if (!checks.length) {
    const named = strategyNamed(typed);
    const strategy = named && !named.rest.toLowerCase().replace(FILLER, '').trim() && named.entry;
    if (strategy && !unable) return { error: `${strategy.name} is a strategy, and /find reads conditions.`, fix: `Try /screen ${strategy.id}, or conditions such as /find ${EXAMPLES[0][0]}.` };
    if (stock && !others.length && !unable) return { error: `${stock} is one stock, and /find looks for stocks by conditions.`, fix: `Try /ta ${stock} or /anomalies ${stock}, or conditions such as /find ${EXAMPLES[0][0]}.` };
    return { error: [unable, left.replace(', so not used', '') || (unable ? '' : `"${typed}" holds no condition this screener knows.`)].filter(Boolean).join(' '), fix: `It understands ${UNDERSTOOD}. For example /find ${EXAMPLES[0][0]}.` };
  }

  const rows = snaps.map((s) => {
    const { close, dates } = seriesOf(ctx.panel, s.sym)!;
    return { s, close, dates, each: checks.map((c) => c.passes(s, close, dates)) };
  });
  const order = checks.find((c) => c.order)?.order || { by: (s: Snap) => s.r1m ?? -Infinity, words: 'largest rise over a month first' };
  const hits = rows
    .filter((r) => r.each.every(Boolean))
    .map((r) => ({ ...r, rank: order.by(r.s, r.close, r.dates) ?? -Infinity }))
    .sort((a, b) => b.rank - a.rank);
  const short = rows.filter((r) => r.each.some((v) => v === null)).length;
  const day = niceDate(ctx.panel.asOf);
  const conditions = checks.length === 1 ? 'the condition' : checks.length === 2 ? 'both conditions' : `all ${checks.length} conditions`;
  const headline = hits.length ? `${hits.length} of ${snaps.length} stocks meet ${conditions} on ${day}` : `No stock of ${snaps.length} meets ${conditions} on ${day}`;
  const figures = (r: (typeof rows)[number]) => [...new Set(checks.flatMap((c) => c.shows?.(r.s, r.close, r.dates) ?? []))].slice(0, 3).join(' · ');
  const placed = hits.filter((h) => h.s.sma200 != null && h.s.r1m != null).slice(0, 40);
  const also = alsoNote(hits.map((h) => h.s.sym));
  return {
    card: {
      kicker: `Screener · ${shortQuery(typed)}`,
      accent: 'blue',
      headline,
      sub: hits.length ? `Leading NSE stocks, ${order.words}` : 'The table shows which condition rules most of them out',
      blocks: [
        ...[left, unable].filter(Boolean).map((text) => ({ type: 'note' as const, text })),
        {
          type: 'table',
          title: 'How your words were read',
          headers: ['Condition', 'Stocks that meet it'],
          rows: checks.map((c, i) => ({ cells: [c.label, `${rows.filter((r) => r.each[i]).length} of ${snaps.length}`] })),
        },
        ...(hits.length ? [{ type: 'movers' as const, title: `${hits.length > LISTED ? `The first ${LISTED} of ${hits.length}` : 'The stocks'}, with the change over a month`, rows: hits.slice(0, LISTED).map((h) => monthRow(h.s, figures(h) || `${pct(h.s.r1y)} over a year`, ctx)) }] : []),
        ...(also ? [{ type: 'note' as const, text: also }] : []),
        ...(placed.length > 1
          ? [{
              type: 'viz' as const,
              viz: 'scatter',
              height: 240,
              data: {
                xLabel: 'Above its 200-day average (%)',
                yLabel: 'Move over a month (%)',
                xUnit: '%',
                yUnit: '%',
                xShort: 'vs 200-day',
                yShort: '1 month',
                xZero: false,
                points: placed.map((h) => ({ label: h.s.sym, x: r2((h.s.last / h.s.sma200! - 1) * 100), y: r2(h.s.r1m!), size: 1, color: h.s.r1m! >= 0 ? 'green' : 'red', note: figures(h) })),
              },
              caption: `Further right: further above the average of 200 days, so more stretched.${placed.length < hits.length ? ` The first ${placed.length} with enough history.` : ''}`,
            }]
          : []),
        ...(checks.some((c) => c.group) ? [] : sectorSpread(hits.map((h) => h.s.sym), ctx)),
        ...(short ? [{ type: 'note' as const, text: `${plural(short, 'stock')} could not be checked in full, as a figure is missing or the price history is too short.` }] : []),
      ],
    },
    summary: `${headline}: ${checks.map((c) => c.label.toLowerCase().replace(/rsi/, 'RSI').replace(/p\/e/, 'P/E').replace(/ cr\b/, ' Cr')).join('; ')}.${hits.length ? ` First: ${hits.slice(0, 5).map((h) => `${h.s.sym} (${figures(h)})`).join(', ')}.` : ''} ${[left, unable].filter(Boolean).join(' ')}`.trim(),
    sources: [`NSE closes and volume (${ctx.panel.asOf})`, ...(checks.some((c) => c.company) ? MONEY_SOURCES.slice(1) : [])],
    pills: [...(hits[0] ? [`/ta ${hits[0].s.sym}`] : []), ...EXAMPLES.slice(1, 4).map(([words]) => `/find ${words}`), '/strategies'],
    nothingToday: !hits.length,
  };
}

const shortQuery = (q: string) => (q.length > 44 ? `${q.slice(0, 43).trim()}…` : q);
