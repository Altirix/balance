import { at } from '../lookup';
import { SCAN_OUTLIER_FACTOR } from '@balance/schema';

/**
 * Outlier lines of a scan draft (M5 security review, U11). After every check a reader can
 * still give one line of 99,999,999,999.99 with a total that matches it, and the sum check is
 * then quiet. This finds such a line, so both readers (the server scan and the on-device reader)
 * can add the warning `item_amount_outlier` to it.
 *
 * | Rule | Why |
 * |---|---|
 * | Only lines above 0 count | A line of 0 is an unread price, which has its own warning. |
 * | At least one other line above 0 | One line alone has nothing to compare with. |
 * | Line at least `factor` times the median of the other lines | A median is not moved by the outlier itself, nor by one other large line. |
 *
 * Integer maths only: a line is at most `MAX_MINOR_AMOUNT` (below 10^13) and the factor is 100,
 * so every product stays exact in a double. At most `SCAN_MAX_ITEMS` lines: the work is small.
 */
export function outlierItemIndexes(
  lines: readonly number[],
  factor: number = SCAN_OUTLIER_FACTOR,
): number[] {
  const positive = lines.flatMap((minor, index) => (minor > 0 ? [{ minor, index }] : []));
  if (positive.length < 2) return [];
  const sorted = positive.map((p) => p.minor).sort((a, b) => a - b);
  const out: number[] = [];
  for (const p of positive) {
    // The median of the other lines: the sorted list without one copy of this amount.
    const self = sorted.indexOf(p.minor);
    const others = [...sorted.slice(0, self), ...sorted.slice(self + 1)];
    const mid = Math.floor(others.length / 2);
    const median =
      others.length % 2 === 1
        ? at(others, mid)
        : Math.floor((at(others, mid - 1) + at(others, mid)) / 2);
    if (median > 0 && p.minor >= median * factor) out.push(p.index);
  }
  return out;
}
