/**
 * Rounding modes for exact integer division.
 * - floor: toward negative infinity (allocator, section 2.1).
 * - ceil: toward positive infinity.
 * - trunc: toward zero.
 * - halfAwayFromZero: money rounding (section 4.3).
 * - halfEven: rate rounding (section 4.2).
 */
export type RoundingMode = 'floor' | 'ceil' | 'trunc' | 'halfAwayFromZero' | 'halfEven';

/**
 * Divides `numerator` by `denominator` exactly and rounds with `mode`.
 * Throws RangeError if `denominator` is 0.
 */
export function divRound(numerator: bigint, denominator: bigint, mode: RoundingMode): bigint {
  if (denominator === 0n) {
    throw new RangeError('divRound: denominator is 0');
  }
  let n = numerator;
  let d = denominator;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const negative = n < 0n;
  const absN = negative ? -n : n;
  const q = absN / d;
  const r = absN % d;
  if (r === 0n) {
    return negative ? -q : q;
  }
  let magnitude: bigint;
  switch (mode) {
    case 'trunc':
      magnitude = q;
      break;
    case 'floor':
      magnitude = negative ? q + 1n : q;
      break;
    case 'ceil':
      magnitude = negative ? q : q + 1n;
      break;
    case 'halfAwayFromZero':
      magnitude = 2n * r >= d ? q + 1n : q;
      break;
    case 'halfEven': {
      const twice = 2n * r;
      magnitude = twice > d || (twice === d && q % 2n === 1n) ? q + 1n : q;
      break;
    }
  }
  return negative ? -magnitude : magnitude;
}
