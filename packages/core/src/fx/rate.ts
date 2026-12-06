import { divRound } from '../money/rounding';
import { FxError } from './errors';
import { pow10 } from './pow10';
import {
  FX_RATE_MAX_LENGTH,
  FX_RATE_MAX_POWER_OF_TEN,
  FX_RATE_MIN_POWER_OF_TEN,
  FX_RATE_SIGNIFICANT_DIGITS,
} from './limits';

/**
 * An exact positive decimal rate: `mantissa / 10^scale` (04 Algorithms section 4.2, G2, G3).
 * Canonical form: `mantissa > 0`, `scale >= 0`, and no trailing zero in the mantissa while
 * `scale > 0`. So two equal rates have equal fields.
 */
export interface DecimalRate {
  readonly mantissa: bigint;
  readonly scale: number;
}

/** Same pattern as the schema `Rate`: plain digits, an optional fraction, no sign or exponent. */
const RATE_PATTERN = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;


function digitCount(value: bigint): number {
  return value.toString().length;
}

/** Drops trailing zeros of the mantissa while the scale allows it. */
function canonical(mantissa: bigint, scale: number): DecimalRate {
  let m = mantissa;
  let s = scale;
  while (s > 0 && m % 10n === 0n) {
    m /= 10n;
    s -= 1;
  }
  return { mantissa: m, scale: s };
}

/**
 * Throws `RATE_OUT_OF_RANGE` unless `10^MIN <= rate < 10^MAX` (schema limits
 * `MIN_RATE_POWER_OF_TEN`, `MAX_RATE_POWER_OF_TEN`).
 */
function assertRateRange(rate: DecimalRate, what: string): void {
  const { mantissa: m, scale: s } = rate;
  // rate >= 10^MIN  <=>  m * 10^-MIN >= 10^s (MIN is negative).
  const tooSmall = m * pow10(-FX_RATE_MIN_POWER_OF_TEN) < pow10(s);
  // rate < 10^MAX  <=>  m < 10^(MAX + s).
  const tooLarge = m >= pow10(FX_RATE_MAX_POWER_OF_TEN + s);
  if (tooSmall || tooLarge) {
    throw new FxError(
      'RATE_OUT_OF_RANGE',
      `${what} is not from 1e${FX_RATE_MIN_POWER_OF_TEN} to below 1e${FX_RATE_MAX_POWER_OF_TEN}`,
    );
  }
}

/** Number of significant digits of a canonical rate. Integer trailing zeros count, as in the schema. */
function significantDigits(rate: DecimalRate): number {
  return digitCount(rate.mantissa);
}

/**
 * Parses a rate decimal string exactly, digit by digit (no floating point).
 * Throws `RATE_INVALID` for a non-string, a string over the schema length, another shape than
 * the schema `Rate` pattern, zero, or more than 10 significant digits; throws
 * `RATE_OUT_OF_RANGE` for an absurd rate (see the schema rate limits).
 */
export function parseRate(text: string): DecimalRate {
  if (typeof text !== 'string' || text.length > FX_RATE_MAX_LENGTH) {
    throw new FxError('RATE_INVALID', `rate is not a string of at most ${FX_RATE_MAX_LENGTH}`);
  }
  if (!RATE_PATTERN.test(text)) {
    throw new FxError('RATE_INVALID', 'rate is not a plain decimal string');
  }
  const dot = text.indexOf('.');
  const whole = dot === -1 ? text : text.slice(0, dot);
  const fraction = dot === -1 ? '' : text.slice(dot + 1);
  const rate = canonical(BigInt(whole + fraction), fraction.length);
  if (rate.mantissa === 0n) {
    throw new FxError('RATE_INVALID', 'rate must be greater than 0');
  }
  if (significantDigits(rate) > FX_RATE_SIGNIFICANT_DIGITS) {
    throw new FxError(
      'RATE_INVALID',
      `rate has more than ${FX_RATE_SIGNIFICANT_DIGITS} significant digits`,
    );
  }
  assertRateRange(rate, 'rate');
  return rate;
}

/**
 * Formats a rate as a canonical plain decimal string: no exponent, no trailing fraction zeros,
 * no trailing dot. Examples: 1 gives "1", 0.8571 gives "0.8571", 1500 gives "1500".
 */
export function formatRate(rate: DecimalRate): string {
  const { mantissa, scale } = canonical(rate.mantissa, rate.scale);
  if (mantissa <= 0n) throw new FxError('RATE_INVALID', 'rate must be greater than 0');
  if (scale === 0) return mantissa.toString();
  const digits = mantissa.toString().padStart(scale + 1, '0');
  const cut = digits.length - scale;
  return `${digits.slice(0, cut)}.${digits.slice(cut)}`;
}

/** Parses and formats a rate, so equal rates give equal strings ("0.8600" gives "0.86"). */
export function normalizeRate(text: string): string {
  return formatRate(parseRate(text));
}

/** True when two rate strings have the same value ("0.86" and "0.8600"). Both must parse. */
export function ratesEqual(a: string, b: string): boolean {
  const x = parseRate(a);
  const y = parseRate(b);
  return x.mantissa === y.mantissa && x.scale === y.scale;
}

/**
 * Rounds the exact positive rational `numerator / denominator` once to 10 significant digits,
 * half to even (04 Algorithms sections 4.2 and 4.6). Throws `RATE_INVALID` unless both are
 * positive, and `RATE_OUT_OF_RANGE` when the rounded rate is absurd.
 */
export function roundRate(numerator: bigint, denominator: bigint): DecimalRate {
  if (numerator <= 0n || denominator <= 0n) {
    throw new FxError(
      'RATE_INVALID',
      'a rate ratio must have a positive numerator and denominator',
    );
  }
  const digits = FX_RATE_SIGNIFICANT_DIGITS;
  const low = pow10(digits - 1);
  const high = pow10(digits);
  // Shift k so that floor(n * 10^k / d) has exactly `digits` digits. The first guess is off by
  // at most one; the loop corrects it.
  let k = digits - (digitCount(numerator) - digitCount(denominator));
  const scaledFloor = (shift: number): bigint =>
    shift >= 0
      ? (numerator * pow10(shift)) / denominator
      : numerator / (denominator * pow10(-shift));
  for (;;) {
    const q = scaledFloor(k);
    if (q >= high) k -= 1;
    else if (q < low) k += 1;
    else break;
  }
  // A round up can give 10^digits (one digit more). No carry step is needed: `canonical` drops
  // its trailing zeros, and a negative k multiplies them back, so the value and its canonical
  // form are the same either way.
  const mantissa =
    k >= 0
      ? divRound(numerator * pow10(k), denominator, 'halfEven')
      : divRound(numerator, denominator * pow10(-k), 'halfEven');
  const rate = k >= 0 ? canonical(mantissa, k) : { mantissa: mantissa * pow10(-k), scale: 0 };
  assertRateRange(rate, 'computed rate');
  return rate;
}

/** The rate for the opposite direction, `1 / rate`, rounded once (section 4.6). */
export function invertRate(rate: DecimalRate): DecimalRate {
  return roundRate(pow10(rate.scale), rate.mantissa);
}

/**
 * Cross rate X to Y through a pivot P (section 4.6): `r(Y) / r(X)`, where `r(C)` is C units for
 * 1 P. Computed exactly, then rounded once.
 */
export function crossRate(pivotToFrom: DecimalRate, pivotToTo: DecimalRate): DecimalRate {
  return roundRate(
    pivotToTo.mantissa * pow10(pivotToFrom.scale),
    pivotToFrom.mantissa * pow10(pivotToTo.scale),
  );
}
