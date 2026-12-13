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
 * Whether a division with quotient `q` and remainder `r` above 0 (of divisor `d`, both by
 * magnitude) rounds away from zero under `mode`.
 */
function awayFromZero(
  mode: RoundingMode,
  negative: boolean,
  q: bigint,
  r: bigint,
  d: bigint,
): boolean {
  switch (mode) {
    case 'trunc':
      return false;
    case 'floor':
      return negative;
    case 'ceil':
      return !negative;
    case 'halfAwayFromZero':
      return 2n * r >= d;
    case 'halfEven': {
      const twice = 2n * r;
      return twice > d || (twice === d && q % 2n === 1n);
    }
  }
}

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
  const magnitude = awayFromZero(mode, negative, q, r, d) ? q + 1n : q;
  return negative ? -magnitude : magnitude;
}
