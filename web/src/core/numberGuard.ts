/**
 * Checks the rupee figures in what the on-device model wrote. A figure stands when it is in the facts the model was given or
 * in the question, or follows from the question's own amount ("₹50,000 falls 10%" gives ₹45,000 and ₹5,000). A line with any
 * other rupee figure is removed; the other lines stay.
 */
const UNIT = String.raw`\s*(k|thousand|lakhs?|lacs?|l|crores?|cr|million|mn|billion|bn)?\b`;
const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)`;
const MONEY_RE = new RegExp(String.raw`(?:₹|\b(?:rs\.?|inr))\s?${NUM}${UNIT}|\b${NUM}${UNIT}\s*rupees\b`, 'gi');
const NUMBER_RE = new RegExp(`${NUM}${UNIT}(\\s*(?:%|percent|per\\s?cent))?`, 'gi');

const SCALE: Record<string, number> = { k: 1e3, t: 1e3, l: 1e5, c: 1e7, m: 1e6, b: 1e9 };
const scaleOf = (unit?: string) => (unit ? SCALE[unit[0].toLowerCase()] : 1);
const valueOf = (digits: string) => Number(digits.replace(/,/g, ''));

function numbersIn(text: string): { amounts: number[]; percents: number[] } {
  const amounts: number[] = [];
  const percents: number[] = [];
  for (const m of text.matchAll(NUMBER_RE)) (m[3] ? percents : amounts).push(valueOf(m[1]) * scaleOf(m[2]));
  return { amounts, percents };
}

/** What the question's amounts come to after each percentage, and at each price. */
function workedOut(question: string, facts: string): number[] {
  const asked = numbersIn(question);
  const known = numbersIn(facts);
  const sums = asked.amounts.filter((a) => a >= 100 && !(a >= 1900 && a < 2100 && Number.isInteger(a)));
  return sums.flatMap((a) => [
    ...[...asked.percents, ...known.percents].flatMap((p) => [(a * p) / 100, a * (1 + p / 100), a * (1 - p / 100)]),
    ...known.amounts.filter((price) => price > 0 && price < a).flatMap((price) => [a / price, Math.floor(a / price) * price, a % price]),
  ]);
}

export function guardNumbers(text: string, facts: string, question = ''): { text: string; droppedCount: number } {
  if (!text || !facts) return { text, droppedCount: 0 };
  const known = [facts, question].flatMap((t) => {
    const { amounts, percents } = numbersIn(t);
    return [...amounts, ...percents];
  });
  const allowed = [...known, ...workedOut(question, facts)];
  const stands = (digits: string, unit?: string) => {
    const scale = scaleOf(unit);
    const half = 0.5 * 10 ** -(digits.split('.')[1]?.length || 0);
    const value = valueOf(digits);
    return allowed.some((a) => Math.abs(a / scale - value) <= half + 1e-9);
  };
  let droppedCount = 0;
  const lines = text.split('\n').filter((line) => {
    const ok = [...line.matchAll(MONEY_RE)].every((m) => stands(m[1] || m[3], m[1] ? m[2] : m[4]));
    if (!ok) droppedCount++;
    return ok;
  });
  return { text: lines.join('\n').trim(), droppedCount };
}
