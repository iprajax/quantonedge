/** What money put into a stock or an index really became, from the closing prices held. Prices only: no dividends, costs or tax. */

const DAY_MS = 86_400_000;
const YEAR_DAYS = 365.25;
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY_MS;

/** The same day some years earlier: 2027-01-01 less 3 years is 2024-01-01. Half years count as six months. */
export function yearsBefore(iso: string, years: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - Math.round(years * 12));
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.toISOString().slice(0, 10);
}

export interface PastResult {
  /** First and last payment day's closes used, and the day of the latest close. */
  from: string;
  to: string;
  paid: number;
  value: number;
  payments: number;
  /** % a year: growth of a lump sum, or the one rate at which every monthly payment reaches the value. Null under a year, where it would mislead. */
  yearly: number | null;
  /** True when the prices held start later than the period asked for. */
  cut: boolean;
  /** Date, paid so far, worth then. For charts. */
  points: [string, number, number][];
}

/** One amount put in `years` ago. Null without two closes. */
export function lumpSumSince(dates: readonly string[], close: readonly number[], amount: number, years: number): PastResult | null {
  const n = close.length;
  if (n < 2) return null;
  const wanted = yearsBefore(dates[n - 1], years);
  let at = 0;
  while (at + 1 < n && dates[at + 1] <= wanted) at++;
  if (at === n - 1) return null;
  const held = daysBetween(dates[at], dates[n - 1]) / YEAR_DAYS;
  const value = (amount * close[n - 1]) / close[at];
  return {
    from: dates[at],
    to: dates[n - 1],
    paid: amount,
    value,
    payments: 1,
    yearly: held >= 0.99 ? (Math.pow(value / amount, 1 / held) - 1) * 100 : null,
    cut: dates[0] > wanted,
    points: dates.slice(at).map((d, i) => [d, amount, (amount * close[at + i]) / close[at]]),
  };
}

/** The same amount on the first trading day of every month, for the last `years`, or for every whole month held. Null without two payments. */
export function monthlySince(dates: readonly string[], close: readonly number[], amount: number, years?: number): PastResult | null {
  const n = close.length;
  if (n < 2) return null;
  const last = dates[n - 1];
  // The month the prices begin in is skipped, because its first trading day may not be among them, and so is a payment made at the last close.
  let days = dates.flatMap((d, i) => (i > 0 && d.slice(0, 7) !== dates[i - 1].slice(0, 7) && i < n - 1 ? [i] : []));
  const wanted = years == null ? days.length : Math.max(1, Math.round(years * 12));
  const cut = days.length < wanted;
  days = days.slice(-wanted);
  if (days.length < 2) return null;
  const payAt = new Set(days);
  const points: PastResult['points'] = [];
  let units = 0;
  let paid = 0;
  for (let i = days[0]; i < n; i++) {
    if (payAt.has(i)) {
      units += amount / close[i];
      paid += amount;
    }
    points.push([dates[i], paid, units * close[i]]);
  }
  const value = units * close[n - 1];
  const flows = days.map((i) => daysBetween(dates[i], last) / YEAR_DAYS);
  return { from: dates[days[0]], to: last, paid, value, payments: days.length, yearly: flows[0] >= 0.99 ? yearlyRate(flows, amount, value) : null, cut, points };
}

/** The yearly % at which equal payments made `yearsAgo` add up to `value` today. */
function yearlyRate(yearsAgo: number[], amount: number, value: number): number {
  let lo = -0.9999;
  let hi = 100;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    const sum = yearsAgo.reduce((s, y) => s + amount * Math.pow(1 + mid, y), 0);
    if (sum > value) hi = mid;
    else lo = mid;
  }
  return lo * 100;
}
