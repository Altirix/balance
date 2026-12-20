import { at } from '../lookup';
import { SCAN_OUTLIER_FACTOR } from '@balance/schema';

/**
 * Outlier lines of a scan draft (M5 security review, U11). After every check a reader can still
 * give one line of 99,999,999,999.99 with a total that matches it, and the sum check is then quiet.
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
