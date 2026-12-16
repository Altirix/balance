import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { divRound, type RoundingMode } from '../../src/index';

describe('divRound examples', () => {
  it.each<[bigint, bigint, RoundingMode, bigint]>([
    // Section 4.3: 2532.5 gives 2533, -2532.5 gives -2533.
    [25325n, 10n, 'halfAwayFromZero', 2533n],
    [-25325n, 10n, 'halfAwayFromZero', -2533n],
    [25324n, 10n, 'halfAwayFromZero', 2532n],
    [5n, 2n, 'halfEven', 2n],
    [7n, 2n, 'halfEven', 4n],
    [-5n, 2n, 'halfEven', -2n],
    [-7n, 2n, 'halfEven', -4n],
    [11n, 4n, 'halfEven', 3n],
    [-7n, 2n, 'floor', -4n],
    [7n, 2n, 'floor', 3n],
    [-7n, 2n, 'ceil', -3n],
    [7n, 2n, 'ceil', 4n],
    [-7n, 2n, 'trunc', -3n],
    [7n, -2n, 'floor', -4n],
    [-7n, -2n, 'floor', 3n],
    [6n, 3n, 'halfEven', 2n],
    [0n, 5n, 'ceil', 0n],
  ])('divRound(%s, %s, %s) = %s', (n, d, mode, expected) => {
    expect(divRound(n, d, mode)).toBe(expected);
  });

  it('rejects a zero denominator', () => {
    expect(() => divRound(1n, 0n, 'floor')).toThrow(/divRound: denominator is 0/);
  });
});

describe('divRound properties', () => {
  const big = fc.bigInt({ min: -(10n ** 30n), max: 10n ** 30n });
  const nonZero = big.filter((d) => d !== 0n);

  it('floor and ceil bracket the exact value', () => {
    fc.assert(
      fc.property(big, nonZero, (n, d) => {
        const f = divRound(n, d, 'floor');
        const c = divRound(n, d, 'ceil');
        // f <= n/d < f + 1, compared as rationals with a positive denominator.
        const sign = d < 0n ? -1n : 1n;
        const nn = n * sign;
        const dd = d * sign;
        expect(f * dd <= nn).toBe(true);
        expect(nn < (f + 1n) * dd).toBe(true);
        expect(c - f).toBe(nn % dd === 0n ? 0n : 1n);
      }),
    );
  });

  it('half modes are within one half and are odd-symmetric', () => {
    fc.assert(
      fc.property(big, nonZero, (n, d) => {
        for (const mode of ['halfAwayFromZero', 'halfEven'] as const) {
          const q = divRound(n, d, mode);
          const diff = q * d - n;
          const absDiff = diff < 0n ? -diff : diff;
          const absD = d < 0n ? -d : d;
          expect(2n * absDiff <= absD).toBe(true);
          expect(divRound(-n, d, mode)).toBe(-q);
        }
      }),
    );
  });

  it('halfEven ties land on an even number', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 20n), max: 10n ** 20n }), (k) => {
        const q = divRound(2n * k + 1n, 2n, 'halfEven');
        expect(q % 2n).toBe(0n);
      }),
    );
  });
});
