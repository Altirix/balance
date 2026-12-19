import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  convertExpenseLines,
  convertMinor,
  convertMinorExact,
  currencyExponent,
  formatRate,
  FxError,
  parseRate,
  roundRate,
  type DecimalRate,
} from '../../src/index';
import { amountMinor, currencyCode, expenseLike, type Line } from '../support/arbitraries';
import { fcParams } from '../support/fc-config';

/** A usable rate: at most 10 significant digits, inside the schema rate limits. */
const rateArb: fc.Arbitrary<DecimalRate> = fc
  .tuple(fc.bigInt({ min: 1n, max: 9_999_999_999n }), fc.integer({ min: 0, max: 19 }))
  .map(([mantissa, scale]) => formatRate({ mantissa, scale }))
  .filter((text) => {
    try {
      parseRate(text);
      return true;
    } catch {
      return false;
    }
  })
  .map(parseRate);

/** Runs `fn` and returns undefined when the result is over the money range. */
function inRange<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch (error) {
    if (error instanceof FxError && error.code === 'CONVERSION_OUT_OF_RANGE') return undefined;
    throw error;
  }
}

function sum(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

function toLines(lines: readonly Line[]) {
  return lines.map((l) => ({ member_id: l.id, amount: l.amount }));
}

describe('fx properties (section 9)', () => {
  it('P10: base payer lines and base share lines each sum to base_amount', () => {
    fc.assert(
      fc.property(expenseLike, currencyCode, rateArb, (e, baseCurrency, rate) => {
        const same = e.total.currency === baseCurrency;
        const out = inRange(() =>
          convertExpenseLines({
            amount: e.total.amount,
            currency: e.total.currency,
            baseCurrency,
            rate: same ? '1' : rate,
            payers: toLines(e.payers),
            shares: toLines(e.shares),
          }),
        );
        if (out === undefined) return;
        expect(sum(out.payers.map((l) => l.base_amount))).toBe(out.base_amount);
        expect(sum(out.shares.map((l) => l.base_amount))).toBe(out.base_amount);
        const lines = [...out.payers, ...out.shares];
        for (const line of lines.filter((l) => l.amount === 0)) expect(line.base_amount).toBe(0);
        for (const line of lines.filter((l) => l.base_amount !== 0)) {
          expect(line.base_amount > 0).toBe(e.total.amount > 0);
        }
      }),
      fcParams(),
    );
  });

  it('P11: same currency at rate 1 keeps every value', () => {
    fc.assert(
      fc.property(expenseLike, (e) => {
        const out = convertExpenseLines({
          amount: e.total.amount,
          currency: e.total.currency,
          baseCurrency: e.total.currency,
          rate: '1',
          payers: toLines(e.payers),
          shares: toLines(e.shares),
        });
        expect(out.base_amount).toBe(e.total.amount);
        for (const line of [...out.payers, ...out.shares]) {
          expect(line.base_amount).toBe(line.amount);
        }
      }),
      fcParams(),
    );
  });

  it('converting 0 gives 0', () => {
    fc.assert(
      fc.property(currencyCode, currencyCode, rateArb, (from, to, rate) => {
        expect(convertMinor(0, rate, from, to)).toBe(0);
      }),
      fcParams(),
    );
  });

  it('sign symmetry: convert(-a) == -convert(a)', () => {
    fc.assert(
      fc.property(amountMinor, currencyCode, currencyCode, rateArb, (a, from, to, rate) => {
        const pos = inRange(() => convertMinor(a, rate, from, to));
        if (pos === undefined) return;
        expect(convertMinor(-a, rate, from, to)).toBe(pos === 0 ? 0 : -pos);
      }),
      fcParams(),
    );
  });

  it('monotone in the amount', () => {
    fc.assert(
      fc.property(
        amountMinor,
        amountMinor,
        currencyCode,
        currencyCode,
        rateArb,
        (x, y, from, to, rate) => {
          const [a, b] = x <= y ? [x, y] : [y, x];
          const ca = inRange(() => convertMinor(a, rate, from, to));
          const cb = inRange(() => convertMinor(b, rate, from, to));
          if (ca === undefined || cb === undefined) return;
          expect(ca).toBeLessThanOrEqual(cb);
        },
      ),
      fcParams(),
    );
  });

  it('round trip A to B to A with the exact inverse stays within 1/2 + 1/(2 r 10^(eB-eA))', () => {
    fc.assert(
      fc.property(amountMinor, currencyCode, currencyCode, rateArb, (a, from, to, rate) => {
        const b = inRange(() => convertMinor(a, rate, from, to));
        if (b === undefined) return;
        const back = inRange(() =>
          convertMinorExact(b, 10n ** BigInt(rate.scale), rate.mantissa, to, from),
        );
        // Only at the edge of the money range: rounding up can leave the range on the way back.
        if (back === undefined) return;
        // r x 10^(eB - eA) = num / den. Bound: 2 |back - a| num <= num + den.
        const shift = currencyExponent(to) - currencyExponent(from);
        const num = rate.mantissa * 10n ** BigInt(Math.max(shift, 0));
        const den = 10n ** BigInt(rate.scale) * 10n ** BigInt(Math.max(-shift, 0));
        const diff = BigInt(Math.abs(back - a));
        expect(2n * diff * num <= num + den).toBe(true);
        // When B has at least as many minor units per A unit, the round trip is exact.
        expect(num < den || back === a).toBe(true);
      }),
      fcParams(),
    );
  });

  it('roundRate gives a canonical rate within half a unit of the 10th digit', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 15n }),
        fc.bigInt({ min: 1n, max: 10n ** 15n }),
        (n, d) => {
          let rate: DecimalRate;
          try {
            rate = roundRate(n, d);
          } catch (error) {
            if (error instanceof FxError && error.code === 'RATE_OUT_OF_RANGE') return;
            throw error;
          }
          expect(parseRate(formatRate(rate))).toEqual(rate);
          // |m / 10^s - n / d| <= 1/2 ulp, ulp = 10^(digits(m') - 10) / 10^s for 10 digits.
          const exact = n * 10n ** BigInt(rate.scale);
          const err = rate.mantissa * d - exact;
          const abs = err < 0n ? -err : err;
          // The ulp of a 10 significant digit value is at least value / 10^10 and at most
          // value / 10^9; so the error is at most value / (2 x 10^9).
          expect(abs * 2n * 10n ** 9n <= exact).toBe(true);
        },
      ),
      fcParams(),
    );
  });
});
