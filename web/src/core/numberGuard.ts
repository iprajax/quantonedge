/**
 * 1:1 port of Android's NumberGuard.kt:
 * Ensures on-device LLM prose never fabricates ₹ prices or ungrounded figures absent from tool results.
 */
const RUPEE_RE = /₹\s?([\d,]+(?:\.\d+)?)/g;

export function guardNumbers(text: string, toolContext: string): { text: string; droppedCount: number } {
  if (!text || !toolContext) return { text, droppedCount: 0 };
  const allowed = new Set<string>();
  for (const m of toolContext.matchAll(/[\d,]+(?:\.\d+)?/g)) {
    const clean = m[0].replace(/,/g, '');
    allowed.add(clean);
    const num = Number(clean);
    if (Number.isFinite(num)) {
      allowed.add(String(Math.round(num)));
      allowed.add(num.toFixed(1));
      allowed.add(num.toFixed(2));
    }
  }
  let droppedCount = 0;
  const lines = text.split('\n').filter((line) => {
    const rupees = Array.from(line.matchAll(RUPEE_RE));
    if (!rupees.length) return true;
    for (const r of rupees) {
      const clean = r[1].replace(/,/g, '');
      const num = Number(clean);
      const ok =
        allowed.has(clean) ||
        (Number.isFinite(num) && (allowed.has(String(Math.round(num))) || allowed.has(num.toFixed(1))));
      if (!ok) {
        droppedCount++;
        return false;
      }
    }
    return true;
  });
  return { text: lines.join('\n').trim(), droppedCount };
}
