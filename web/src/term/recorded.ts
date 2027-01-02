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

/** World Bank recordings hold whole years and no day, so they are named by the last year in them. */
const yearsTo = (pack: CardPayload): string | null => {
  const year = /world bank/i.test(pack.card?.kicker || '') && Math.max(...[...(pack.card?.kicker || '').matchAll(/\b(20\d\d)\b/g)].map((m) => Number(m[1])));
  return year && Number.isFinite(year) ? `yearly figures to ${year}` : null;
};

const subjectKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/** The recordings name colours of the Android app that this site does not draw; say what can be seen instead. */
const WITHOUT_COLOURS: [string, string][] = [
  ['saffron = closed above the value of what it holds, blue = below', 'right of zero = closed above the value of what it holds, left = below'],
  ['; India in blue', ''],
  [' Saffron = above its median, on the stress side.', ''],
];

const cache = new Map<string, CardBlock[]>();

export function clearRecordedCache(): void {
  cache.clear();
}

/** The recorded charts of this command for exactly this argument, each captioned with its subject and date. Usually none. */
export async function recordedCharts(id: string, arg: string, ctx: Pick<RunContext, 'packIndex'>): Promise<CardBlock[]> {
  const file = ctx.packIndex[id]?.find((f) => subjectKey(f.replace(/\.json$/, '').slice(id.length)) === subjectKey(arg));
  if (!file) return [];
  const known = cache.get(file);
  if (known) return known;
  try {
    const res = await fetch(`./data/packs/${file}`);
    if (!res.ok) return [];
    const pack = (await res.json()) as CardPayload;
    const date = recordedOn(pack) ?? yearsTo(pack);
    const charts = !date
      ? []
      : (pack.card?.blocks || []).flatMap((b) =>
          b.type === 'viz' ? [{ ...b, caption: `${RECORDED} (${arg ? `${arg.toUpperCase()} · ` : ''}${date}) · ${WITHOUT_COLOURS.reduce((t, [from, to]) => t.replace(from, to), b.caption || '')}` }] : [],
        );
    cache.set(file, charts);
    return charts;
  } catch {
    return [];
  }
}
