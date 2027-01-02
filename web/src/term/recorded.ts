import type { CardBlock, CardPayload } from '../types';
import { niceDate } from './kit';
import type { RunContext } from './terminalEngine';

/**
 * Charts recorded by the Android app in late 2026. One is shown only when it is about exactly what was asked, and always
 * with the day it was recorded: a recording of another stock, fund or amount is not an answer.
 */

const MONTH_MAP: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};
/** How every recorded chart's caption starts. VizFrame turns it into a badge with the date. */
export const RECORDED = 'Archived reference';
const FIRST_RECORDING = '2026-09-01';
const LAST_RECORDING = '2026-12-12';

/** Dates in a text on which the recordings can have been made, leaving out chart start dates and coming events. */
function recordingDates(txt: string): string[] {
  const out = [...txt.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)].map((m) => m[1]);
  for (const m of txt.matchAll(/\b(\d{1,2})[-\s](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[-\s](20\d{2})\b/gi)) {
    out.push(`${m[3]}-${MONTH_MAP[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`);
  }
  return out.filter((d) => d >= FIRST_RECORDING && d <= LAST_RECORDING).sort();
}

/** The day a recording was made, or failing that the last day in its charts. Null when it says neither. */
function recordedOn(pack: CardPayload): string | null {
  const texts = [pack.card?.kicker, [pack.card?.sub, pack.summary].join(' '), JSON.stringify(pack.card?.blocks || [])];
  for (const t of texts) {
    const last = recordingDates(t || '').pop();
    if (last) return last;
  }
  // "… · to 12 Dec" over "2026: 200 IPOs so far" gives the year in the headline.
  const day = /\bto (\d{1,2} [A-Z][a-z]{2})$/.exec(pack.card?.kicker || '')?.[1];
  const year = /^(20\d\d): .* so far$/.exec(pack.card?.headline || '')?.[1];
  return (day && year && recordingDates(`${day} ${year}`)[0]) || null;
}

/** World Bank recordings hold whole years and no day, so they are named by the last year in them. */
const yearsTo = (pack: CardPayload): string | null => {
  const year = /world bank/i.test(pack.card?.kicker || '') && Math.max(...[...(pack.card?.kicker || '').matchAll(/\b(20\d\d)\b/g)].map((m) => Number(m[1])));
  return year && Number.isFinite(year) ? `yearly figures to ${year}` : null;
};

const subjectKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/** The recordings name colours of the Android app that this site does not draw; say what can be seen instead. */
const WITHOUT_COLOURS: [string | RegExp, string][] = [
  ['saffron = closed above the value of what it holds, blue = below', 'right of zero = closed above the value of what it holds, left = below'],
  ['saffron when the ETF closed above its NAV, blue below', 'above zero when the ETF closed above its NAV, below zero when it closed under it'],
  ['; India in blue', ''],
  ['darker = more material filings', 'a stronger colour = more filings'],
  [' Saffron = above its median, on the stress side.', ''],
  ['Cost lines are blue: a rising cost is not good news.', 'Cost lines are neither green nor red: a rising cost is not good news.'],
  ['When the blue line is above the saffron one', 'When revenue grows faster than costs'],
  [/Blue dot: ([^;]+); saffron dot: ([^;]+); right column/, 'One dot for $1 and one for $2; right column'],
  [/ \S+ in violet\./, ''],
  [/\bblue above zero\b/, 'above zero'],
  [/\bsaffron below\b/, 'below'],
];
const ABSENT = /\((?:blue|saffron|violet|orange)\)/i;
const IN_BRACKETS = / \((?:blue|saffron|violet|orange|green|red|grey|white)\)/gi;
const plainCaption = (caption: string) => WITHOUT_COLOURS.reduce((t, [from, to]) => t.replace(from, to), ABSENT.test(caption) ? caption.replace(IN_BRACKETS, '') : caption);

const cache = new Map<string, CardBlock[]>();

export function clearRecordedCache(): void {
  cache.clear();
}

/** The recording of this command for exactly this argument, if one is on the website. */
export const recordedFile = (id: string, arg: string, ctx: Pick<RunContext, 'packIndex'>) => ctx.packIndex[id]?.find((f) => subjectKey(f.replace(/\.json$/, '').slice(id.length)) === subjectKey(arg));

/** The recorded charts of this command for exactly this argument, each captioned with its subject and date. Usually none. */
export async function recordedCharts(id: string, arg: string, ctx: Pick<RunContext, 'packIndex'>): Promise<CardBlock[]> {
  const file = recordedFile(id, arg, ctx);
  if (!file) return [];
  const known = cache.get(file);
  if (known) return known;
  try {
    const res = await fetch(`./data/packs/${file}`);
    if (!res.ok) return [];
    const pack = (await res.json()) as CardPayload;
    const date = recordedOn(pack) ?? yearsTo(pack);
    const then = (b: CardBlock) => (date && /^\d{4}-/.test(date) ? asOfThen(b, niceDate(date).replace(/ \d{4}$/, '')) : b);
    const charts = !date
      ? []
      : (pack.card?.blocks || []).map(then).flatMap((b) =>
          b.type === 'viz' ? [{ ...b, caption: `${RECORDED} (${arg ? `${arg.toUpperCase()} · ` : ''}${date}) · ${plainCaption(b.caption || '')}` }] : [],
        );
    cache.set(file, charts);
    return charts;
  } catch {
    return [];
  }
}

/** A recorded chart said "now" and "today" of its own day. Here those words become that day. */
function asOfThen<T>(part: T, when: string): T {
  if (typeof part === 'string') {
    return part
      .replace(/\b(open) now\b/gi, '$1 then')
      .replace(/\b[Tt]oday['’]s\b/g, `${when}'s`)
      .replace(/\b([Nn]ow|[Tt]oday)\b/g, when)
      // the website draws in other colours, and the scale under the chart says the same
      .replace(/ Saffron = [^.]*\./, '') as T;
  }
  if (Array.isArray(part)) return part.map((x) => asOfThen(x, when)) as T;
  if (part && typeof part === 'object') return Object.fromEntries(Object.entries(part).map(([k, v]) => [k, asOfThen(v, when)])) as T;
  return part;
}

/** The recorded charts of a command under a heading with the day they were recorded. Empty when there are none for exactly this subject. */
export async function recordedSection(id: string, arg: string, title: string, ctx: Pick<RunContext, 'packIndex'>, keep: (viz: string) => boolean = () => true): Promise<CardBlock[]> {
  const charts = (await recordedCharts(id, arg, ctx)).filter((b) => b.type === 'viz' && keep(b.viz));
  const date = charts[0]?.type === 'viz' ? new RegExp(`^${RECORDED} \\((?:.* · )?(\\d{4}-\\d\\d-\\d\\d)\\)`).exec(charts[0].caption || '')?.[1] : undefined;
  return date ? [{ type: 'section', title: `${title}, recorded on ${niceDate(date)}` }, ...charts] : [];
}

const QUARTER_END = ['06-30', '09-30', '12-31', '03-31'];
const MONTH_DAYS = ['31', '28', '31', '30', '31', '30', '31', '31', '30', '31', '30', '31'];

/** The last day the figures of a recording are about, for one that does not say when it was made: "Q2 FY27", "as of Sep 2026", "to 13 Feb 2026". */
function figuresUpTo(pack: CardPayload): string | null {
  const text = [pack.quarter, pack.card?.kicker, pack.card?.headline, pack.card?.sub].join(' ');
  const quarter = /\bQ([1-4]) FY(\d\d)\b/.exec(text);
  if (quarter) return `20${Number(quarter[2]) - (quarter[1] === '4' ? 0 : 1)}-${QUARTER_END[Number(quarter[1]) - 1]}`;
  const days = [...text.matchAll(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (20\d{2})\b/g)].map((m) => `${m[3]}-${MONTH_MAP[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`);
  if (days.length) return days.sort()[days.length - 1];
  // "Sep 2025 → Sep 2026" runs up to the later month.
  const months = [...text.matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (20\d{2})\b/g)].map((m) => `${m[2]}-${MONTH_MAP[m[1].toLowerCase()]}`).sort();
  const last = months[months.length - 1];
  return last ? `${last}-${MONTH_DAYS[Number(last.slice(5)) - 1]}` : null;
}

/** The whole recorded card of a command for exactly this argument, with the last day its figures are about. Its charts are captioned with that day. Null when there is none. */
export async function recordedCard(id: string, arg: string, ctx: Pick<RunContext, 'packIndex'>): Promise<{ pack: CardPayload; upTo: string } | null> {
  const file = recordedFile(id, arg, ctx);
  const res = file ? await fetch(`./data/packs/${file}`).catch(() => null) : null;
  const pack = res?.ok ? ((await res.json()) as CardPayload) : null;
  const upTo = pack && (figuresUpTo(pack) ?? recordedOn(pack));
  if (!pack?.card || !upTo) return null;
  const blocks = pack.card.blocks.map((b) => (b.type === 'viz' ? { ...b, caption: `${RECORDED} (${arg.toUpperCase()} · ${upTo}) · ${plainCaption(b.caption || '')}` } : b));
  return { pack: { ...pack, card: { ...pack.card, blocks } }, upTo };
}
