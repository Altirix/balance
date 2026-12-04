import { currencyExponent } from '../money/currency';
import { MONEY_MAX_ABS } from '../money/limits';
import { assertAmount } from '../money/money';
import { divRound } from '../money/rounding';
import { FxError } from './errors';
import { parseRate, type DecimalRate } from './rate';

function pow10(n: number): bigint {
  return 10n ** BigInt(n);
}

/**
 * Converts `amount` minor units of `from` into minor units of `to` with the exact rational rate
 * `numerator / denominator` (`to` major units for 1 `from` major unit). Section 4.3:
 * `round(amount x rate x 10^(eTo - eFrom))`, half away from zero, computed with `bigint` only.
 * Use it for a rate that is not a stored decimal, such as the exact inverse `1 / r`.
 * Throws `MoneyError` for an invalid amount or unknown currency, `RATE_INVALID` for a ratio
 * that is not positive, and `CONVERSION_OUT_OF_RANGE` when the result exceeds the money range.
 */
export function convertMinorExact(
  amount: number,
  numerator: bigint,
  denominator: bigint,
  from: string,
  to: string,
): number {
  assertAmount(amount);
  if (numerator <= 0n || denominator <= 0n) {
    throw new FxError(
      'RATE_INVALID',
      'a rate ratio must have a positive numerator and denominator',
    );
  }
  const shift = currencyExponent(to) - currencyExponent(from);
  const n = BigInt(amount) * numerator * (shift > 0 ? pow10(shift) : 1n);
  const d = denominator * (shift < 0 ? pow10(-shift) : 1n);
  const result = divRound(n, d, 'halfAwayFromZero');
  const max = BigInt(MONEY_MAX_ABS);
  if (result > max || result < -max) {
    throw new FxError('CONVERSION_OUT_OF_RANGE', `converted amount exceeds ${MONEY_MAX_ABS}`);
  }
  // `+ 0` turns a negative zero into 0.
  return Number(result) + 0;
}

/**
 * Converts `amount` minor units of `from` into minor units of `to` with a stored rate (section
 * 4.3): the total of an expense, converted once. A string rate goes through `parseRate`.
 * Converting 0 gives 0; `convert(-a) == -convert(a)`; the result never decreases as `amount` grows.
 */
export function convertMinor(
  amount: number,
  rate: string | DecimalRate,
  from: string,
  to: string,
): number {
  const r = typeof rate === 'string' ? parseRate(rate) : rate;
  return convertMinorExact(amount, r.mantissa, pow10(r.scale), from, to);
}
