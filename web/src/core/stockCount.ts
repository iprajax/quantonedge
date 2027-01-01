/** For fixed wording shown before the data has loaded. A test keeps this at or below the real directory size. */
export const STOCK_COUNT_FLOOR = 6400;

export function stockCountText(total?: number | null): string {
  return total ? total.toLocaleString('en-IN') : `${STOCK_COUNT_FLOOR.toLocaleString('en-IN')}+`;
}
