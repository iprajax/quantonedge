import type { CardBlock, CardPayload } from '../types';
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
  return null;
}

const subjectKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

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
    const date = recordedOn(pack);
    const charts = !date
      ? []
      : (pack.card?.blocks || []).flatMap((b) =>
          b.type === 'viz' ? [{ ...b, caption: `${RECORDED} (${arg ? `${arg.toUpperCase()} · ` : ''}${date}) · ${b.caption || ''}` }] : [],
        );
    cache.set(file, charts);
    return charts;
  } catch {
    return [];
  }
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
  const month = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (20\d{2})\b/.exec(text);
  return month && `${month[2]}-${MONTH_MAP[month[1].toLowerCase()]}-${MONTH_DAYS[Number(MONTH_MAP[month[1].toLowerCase()]) - 1]}`;
}

/** The whole recorded card of a command for exactly this argument, with the last day its figures are about. Its charts are captioned with that day. Null when there is none. */
export async function recordedCard(id: string, arg: string, ctx: Pick<RunContext, 'packIndex'>): Promise<{ pack: CardPayload; upTo: string } | null> {
  const file = recordedFile(id, arg, ctx);
  const res = file ? await fetch(`./data/packs/${file}`).catch(() => null) : null;
  const pack = res?.ok ? ((await res.json()) as CardPayload) : null;
  const upTo = pack && (figuresUpTo(pack) ?? recordedOn(pack));
  if (!pack?.card || !upTo) return null;
  const blocks = pack.card.blocks.map((b) => (b.type === 'viz' ? { ...b, caption: `${RECORDED} (${arg.toUpperCase()} · ${upTo}) · ${b.caption || ''}` } : b));
  return { pack: { ...pack, card: { ...pack.card, blocks } }, upTo };
}
