import { expect } from 'vitest';

/** Sums integers exactly with bigint, so large values never lose precision. */
export function sumOf(values: readonly number[]): bigint {
  let total = 0n;
  for (const value of values) total += BigInt(value);
  return total;
}

/** Asserts that the exact sum of `values` equals `total`. */
export function expectSumsTo(values: readonly number[], total: number | bigint): void {
  expect(sumOf(values)).toBe(BigInt(total));
}

/** Asserts that the exact sum of `values` is 0 (balance invariant, P12). */
export function expectZeroSum(values: readonly number[]): void {
  expectSumsTo(values, 0);
}

/** Returns a copy of `items` sorted by canonical member order (code point order, G5). */
export function sortedUnique<T>(items: readonly T[]): T[] {
  return [...new Set(items)].sort();
}
