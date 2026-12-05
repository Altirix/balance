import { describe, expect, it } from 'vitest';
import { SCAN_OUTLIER_FACTOR } from '@balance/schema';
import { outlierItemIndexes } from '../../src/index';

describe('outlierItemIndexes (security review M5-13, U11)', () => {
  it('finds one huge line among normal lines', () => {
    expect(outlierItemIndexes([350, 275, 9_999_999_999_999, 895])).toEqual([2]);
  });

  it('uses the shipped factor of 100, at the edge', () => {
    expect(SCAN_OUTLIER_FACTOR).toBe(100);
    expect(outlierItemIndexes([100, 10_000])).toEqual([1]);
    expect(outlierItemIndexes([100, 9_999])).toEqual([]);
  });

  it('compares with the median of the other lines, so a second large line does not hide the first', () => {
    expect(outlierItemIndexes([200, 300, 250, 100_000, 5_000_000])).toEqual([3, 4]);
    // A mean would be pulled up by the largest line and miss the first one.
    expect(outlierItemIndexes([200, 300, 250, 30_000])).toEqual([3]);
  });

  it('gives nothing for one line, equal lines, or lines of 0 and below', () => {
    expect(outlierItemIndexes([9_999_999_999_999])).toEqual([]);
    expect(outlierItemIndexes([9_999_999_999_999, 9_999_999_999_999])).toEqual([]);
    expect(outlierItemIndexes([0, 0, 50_000])).toEqual([]);
    expect(outlierItemIndexes([-100, 1, 0])).toEqual([]);
    expect(outlierItemIndexes([])).toEqual([]);
  });

  it('keeps the indexes of the input, with lines of 0 in between', () => {
    expect(outlierItemIndexes([0, 120, 0, 130, 50_000])).toEqual([4]);
  });

  it('takes another factor', () => {
    expect(outlierItemIndexes([100, 500], 5)).toEqual([1]);
  });
});
