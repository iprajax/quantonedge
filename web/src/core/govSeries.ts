/**
 * Government series from data.gov.in, built into `public/data/gov_series.json` by the data build (the key never
 * reaches the page). Used beside an impact brief: for a sector the coverage names, the official numbers that exist
 * for it. Every figure is the dataset's own, or simple arithmetic on it that the row spells out.
 */
import { SECTOR_LEXICON } from './eventImpact';

interface MonthPoint {
  period: string;
  values: Record<string, number>;
}

export interface GovSeries {
  generatedAt: string;
  source: string;
  petroleumConsumption?: MonthPoint[];
  crudeProcessed?: MonthPoint[];
  fdiBySector?: { sector: string; cumulativeUsdMn: Record<string, number> }[];
  vehiclesByMaker?: { makersCounted: number; totalVehicles: number; top: { maker: string; count: number }[] };
}

export interface GovFact {
  sectorId: string;
  title: string;
  sub: string;
  badge?: string;
  badgeTone?: 'up' | 'down';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;
const num = (n: number, digits = 0) => n.toLocaleString('en-IN', { maximumFractionDigits: digits });
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;

/** The newest month and the same month a year earlier, when the series has both. */
function yearOnYear(series: MonthPoint[] | undefined, pick: (v: Record<string, number>) => number | undefined) {
  if (!series?.length) return null;
  const last = series[series.length - 1];
  const now = pick(last.values);
  if (now == null) return null;
  const priorPeriod = `${Number(last.period.slice(0, 4)) - 1}${last.period.slice(4)}`;
  const prior = series.find((p) => p.period === priorPeriod);
  const before = prior ? pick(prior.values) : undefined;
  return { period: last.period, now, priorPeriod, before, change: before ? ((now - before) / before) * 100 : undefined };
}

const sum = (v: Record<string, number>) => Object.values(v).reduce((a, b) => a + b, 0);

export function govFacts(sectorIds: string[], gov: GovSeries | null | undefined, limit = 6): GovFact[] {
  if (!gov) return [];
  const out: GovFact[] = [];
  const tone = (c: number | undefined) => (c == null ? undefined : c >= 0 ? ('up' as const) : ('down' as const));

  if (sectorIds.includes('oilgas')) {
    const use = yearOnYear(gov.petroleumConsumption, (v) => (Object.keys(v).length ? sum(v) : undefined));
    if (use) {
      const products = Object.keys(gov.petroleumConsumption![gov.petroleumConsumption!.length - 1].values).length;
      out.push({
        sectorId: 'oilgas',
        title: `Petroleum products consumed, ${monthLabel(use.period)}: ${num(use.now)} thousand tonnes`,
        sub: `Sum of the ${products} products the Petroleum Ministry reports${use.before ? ` · ${monthLabel(use.priorPeriod)}: ${num(use.before)}` : ''}`,
        badge: use.change != null ? `YoY ${pct(use.change)}` : undefined,
        badgeTone: tone(use.change),
      });
    }
    const run = yearOnYear(gov.crudeProcessed, (v) => v['GRAND TOTAL']);
    if (run) {
      const last = gov.crudeProcessed![gov.crudeProcessed!.length - 1].values;
      const companies = Object.entries(last)
        .filter(([k]) => k !== 'GRAND TOTAL' && !/&/.test(k))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([k, v]) => `${k.replace(/[- ]*TOTAL$/i, '').trim()} ${num(v)}`);
      out.push({
        sectorId: 'oilgas',
        title: `Crude oil processed by refineries, ${monthLabel(run.period)}: ${num(run.now)} thousand tonnes`,
        sub: `${companies.join(' · ')}${run.before ? ` · all refineries in ${monthLabel(run.priorPeriod)}: ${num(run.before)}` : ''}`,
        badge: run.change != null ? `YoY ${pct(run.change)}` : undefined,
        badgeTone: tone(run.change),
      });
    }
  }

  if (sectorIds.includes('auto') && gov.vehiclesByMaker?.top?.length) {
    const v = gov.vehiclesByMaker;
    out.push({
      sectorId: 'auto',
      title: `Registered vehicles by maker: ${(v.totalVehicles / 1e6).toFixed(1)} million on record across ${num(v.makersCounted)} makers`,
      sub: v.top
        .filter((m) => m.maker !== 'OTHERS')
        .slice(0, 5)
        .map((m) => `${m.maker.replace(/\s+/g, ' ')} ${(m.count / 1e6).toFixed(1)}M`)
        .join(' · '),
      badge: 'all years',
    });
  }

  // FDI equity inflows are published as running totals since April 2000; the inflow between two cut-offs is their difference.
  for (const id of sectorIds) {
    if (out.length >= limit) break;
    const def = SECTOR_LEXICON.find((d) => d.id === id);
    if (!def) continue;
    for (const row of gov.fdiBySector || []) {
      if (out.length >= limit) break;
      const name = row.sector.toLowerCase();
      if (!def.re.test(name) && !def.re.test(row.sector)) continue;
      const dates = Object.keys(row.cumulativeUsdMn).sort();
      if (dates.length < 2) continue;
      const first = dates[0];
      const last = dates[dates.length - 1];
      const inflow = row.cumulativeUsdMn[last] - row.cumulativeUsdMn[first];
      const day = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
      out.push({
        sectorId: id,
        title: `FDI equity inflow — ${row.sector.toLowerCase().replace(/\s+/g, ' ').replace(/^./, (c) => c.toUpperCase())}: $${num(inflow, 1)} million`,
        sub: `Between ${day(first)} and ${day(last)} (difference of DPIIT's running totals) · since April 2000: $${num(row.cumulativeUsdMn[last])} million`,
      });
    }
  }
  return out.slice(0, limit);
}
