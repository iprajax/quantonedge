import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { govFacts, type GovSeries } from './govSeries';

/** The file the data build wrote from data.gov.in on 18 Dec 2026 — the same one the app ships. */
const gov = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/data/gov_series.json'), 'utf8')) as GovSeries;
const n = (s: string) => Number(s.replace(/,/g, ''));

describe('government series beside an impact brief', () => {
  it('the shipped file is real and current: monthly petroleum data, FDI by sector, vehicles by maker', () => {
    expect(gov.source).toBe('data.gov.in');
    expect(gov.petroleumConsumption!.length).toBeGreaterThanOrEqual(13);
    expect(gov.petroleumConsumption![gov.petroleumConsumption!.length - 1].period >= '2026-10').toBe(true);
    expect(gov.fdiBySector!.length).toBeGreaterThan(50);
    expect(gov.vehiclesByMaker!.top.length).toBeGreaterThan(20);
    expect(JSON.stringify(gov)).not.toMatch(/api-key|api_key/i);
  });

  it('oil and gas: the month total is the sum of the reported products, and the change is against the same month a year earlier', () => {
    const facts = govFacts(['oilgas'], gov);
    const series = gov.petroleumConsumption!;
    const last = series[series.length - 1];
    const total = Object.values(last.values).reduce((a, b) => a + b, 0);
    const use = facts.find((f) => /^Petroleum products consumed/.test(f.title))!;
    expect(n(use.title.match(/: ([\d,]+) thousand tonnes/)![1])).toBe(Math.round(total));
    const prior = series.find((p) => p.period === `${Number(last.period.slice(0, 4)) - 1}${last.period.slice(4)}`)!;
    const priorTotal = Object.values(prior.values).reduce((a, b) => a + b, 0);
    expect(use.badge).toBe(`YoY ${total >= priorTotal ? '+' : ''}${(((total - priorTotal) / priorTotal) * 100).toFixed(1)}%`);
    const run = facts.find((f) => /^Crude oil processed/.test(f.title))!;
    const grand = gov.crudeProcessed![gov.crudeProcessed!.length - 1].values['GRAND TOTAL'];
    expect(n(run.title.match(/: ([\d,]+) thousand tonnes/)![1])).toBe(Math.round(grand));
    expect(run.sub).toMatch(/IOCL [\d,]+ · RIL [\d,]+/);
  });

  it('FDI: the inflow is the difference of two published running totals, and says so', () => {
    const fact = govFacts(['textiles'], gov).find((f) => /^FDI equity inflow — Textiles/.test(f.title))!;
    const row = gov.fdiBySector!.find((r) => /^TEXTILES/.test(r.sector))!;
    const dates = Object.keys(row.cumulativeUsdMn).sort();
    const inflow = row.cumulativeUsdMn[dates[dates.length - 1]] - row.cumulativeUsdMn[dates[0]];
    expect(n(fact.title.match(/\$([\d,.]+) million/)![1])).toBeCloseTo(inflow, 1);
    expect(fact.sub).toContain("difference of DPIIT's running totals");
    expect(fact.badge).toBeUndefined();
  });

  it('autos: makers and counts come straight from the registration records', () => {
    const fact = govFacts(['auto'], gov).find((f) => /^Registered vehicles by maker/.test(f.title))!;
    const top = gov.vehiclesByMaker!.top[0];
    expect(fact.sub.startsWith(`${top.maker.replace(/\s+/g, ' ')} ${(top.count / 1e6).toFixed(1)}M`)).toBe(true);
    expect(fact.badge).toBe('all years');
  });

  it('a sector with no government series gets no row, and no file means no rows', () => {
    expect(govFacts(['railways', 'toys'], gov).filter((f) => !/^FDI/.test(f.title))).toEqual([]);
    expect(govFacts(['oilgas'], null)).toEqual([]);
  });
});
