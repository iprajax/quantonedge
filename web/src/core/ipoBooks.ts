import type { IpoBook, IpoFeed, IpoListing, LiveFeedsData } from '../types';
import { QUESTION_WORDS, THING_WORDS } from './everydayWords';
import { formatIsoDate, toIstParts } from './marketRefresher';

export interface IpoPipeline {
  open: IpoBook[];
  upcoming: IpoBook[];
  awaiting: IpoBook[];
}

/** Sorts NSE's IPO list by what is true today in India, so a closed issue is never shown as open even if the list is old. */
export function ipoPipeline(feeds: LiveFeedsData | null | undefined, nowMs: number = Date.now()): IpoPipeline {
  const p = toIstParts(nowMs);
  const today = formatIsoDate(p.year, p.month, p.day);
  const listed = new Set((feeds?.ipo?.listed || []).map((x) => x.symbol));
  const out: IpoPipeline = { open: [], upcoming: [], awaiting: [] };
  for (const b of feeds?.ipo?.books || []) {
    if (listed.has(b.symbol)) continue;
    if (b.start > today) out.upcoming.push(b);
    else if (b.end >= today) out.open.push(b);
    else out.awaiting.push(b);
  }
  return out;
}

// ─── Finding an IPO by name ─────────────────────────────────────────────────

const set = (s: string) => new Set(s.split(' '));
/** Words many company names share: none of them tells one IPO from another. */
const NAME_WORDS = set('limited ltd private pvt industries industry solutions solution holdings services service enterprises products systems system works manufacturing group management agro food foods projects labs international global shree shri sri retail');
/** Words people use around an IPO's name. */
const ASKING_WORDS = set('mainboard main board sme emerge allotment allotted allot apply applying applied application subscribe subscribed subscription demand bid bids bidding odds judge chance chances qib nii hni grey gray market band status size sizes worth detail details calendar pipeline oversubscribed undersubscribed subscribing schedule timeline quota upi asba demat registrar refund live issue issued price prices listing listed listings below above under loss losses lost lose money gain gains gained perform performed performing performance performer performers recent recently debut doubled flop successful');
const PERIOD_WORD = /^(?:\d+(?:st|nd|rd|th)?[a-z]?|\d*(?:days?|weeks?|months?|quarters?|years?|yrs?))$/i;
const wordsOf = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const asking = (w: string) => QUESTION_WORDS.has(w) || ASKING_WORDS.has(w);
const telling = (w: string) => w.length > 2 && !asking(w) && !NAME_WORDS.has(w) && !THING_WORDS.has(w);

interface Found {
  book?: IpoBook;
  listing?: IpoListing;
  /** Two or more that fit equally well. */
  several?: (IpoBook | IpoListing)[];
  /** The words that look like a name, when no IPO has it. */
  unknown?: string;
  /** Words too common to name one IPO. */
  vague?: string;
  /** A year or a length of time. */
  period?: string;
}

/**
 * The IPO named in a text, among the issues in play and the listings of the last 180 days. Only a whole code or whole words of the
 * name count, and one of them must be the word that sets the name apart: "food industry" alone names nobody. A name made only of
 * everyday words, such as Alpha Food, needs its first word and one more.
 */
export function findIpo(text: string, ipo: IpoFeed | undefined): Found {
  const typed = text.replace(/[^\p{L}\p{N}&.\- ]+/gu, ' ').split(/\s+/).filter(Boolean);
  const all: (IpoBook | IpoListing)[] = [...(ipo?.books || []), ...(ipo?.listed || [])];
  const give = (x: IpoBook | IpoListing): Found => ('listed' in x ? { listing: x } : { book: x });
  const byCode = all.find((x) => typed.length === 1 && x.symbol === typed[0].toUpperCase()) || all.find((x) => typed.some((w) => telling(w.toLowerCase()) && x.symbol === w.toUpperCase()));
  if (byCode) return give(byCode);

  const words = [...new Set(wordsOf(text))].filter((w) => !asking(w));
  const joined = words.slice(1).map((w, i) => words[i] + w);
  const scored = all
    .map((x) => {
      const name = wordsOf(x.name);
      const key = name.find(telling);
      const hits = name.filter((w) => words.includes(w) || joined.includes(w));
      return { x, hits: hits.length, fits: key ? hits.includes(key) || hits.filter(telling).length > 1 : hits.length > 1 && hits.includes(name[0]) };
    })
    .filter((s) => s.fits)
    .sort((a, b) => b.hits - a.hits);
  if (scored.length) {
    const best = scored.filter((s) => s.hits === scored[0].hits).map((s) => s.x);
    return best.length > 1 ? { several: best } : give(best[0]);
  }
  const left = typed.filter((w) => wordsOf(w).some((p) => !asking(p)));
  if (left.length && left.every((w) => PERIOD_WORD.test(w))) return { period: typed.filter((w) => PERIOD_WORD.test(w)).join(' ') };
  return left.some((w) => wordsOf(w).some(telling)) ? { unknown: left.join(' ') } : left.length ? { vague: left.join(' ') } : {};
}

/**
 * The company named in a question, "Oswal Cables" in "should I apply for Oswal Cables IPO". Only words right before "IPO" and the like,
 * or after "of" or "for", count as a name. Empty when the question is about IPOs in general.
 */
export function ipoNameIn(text: string): string {
  const typed = text.replace(/[^\p{L}\p{N}&.\- ]+/gu, ' ').split(/\s+/).filter(Boolean);
  const low = typed.map((w) => w.toLowerCase());
  const at = low.findIndex(telling);
  if (at < 0) return '';
  let end = at + 1;
  while (end < low.length && !asking(low[end])) end++;
  const named = /^(?:ipos?|gmp|listing|listed|issue|allotment|(?:over)?subscri\w*|demand|price|shares?)$/.test(low[end] || '') || /^(?:of|for|in|is|about|by|on|apply|did|has|was|the|called)$/.test(low[at - 1] || '');
  const name = typed.slice(at, end).join(' ');
  return named && /[a-z]/i.test(name) ? name : '';
}
