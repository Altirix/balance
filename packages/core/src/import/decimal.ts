import { MAX_MINOR_AMOUNT } from '@balance/schema';

/** Why a decimal cell could not be read. */
export type DecimalProblem = 'AMOUNT_INVALID' | 'AMOUNT_TOO_PRECISE' | 'AMOUNT_TOO_LARGE';

/** Result of `parseDecimalMinor`. */
export type DecimalResult =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly problem: DecimalProblem };

/** Most integer digits read. More than this is always above the money limit. */
const MAX_INTEGER_DIGITS = 16;
/** Most fraction digits read. Digits past the currency exponent must be zeros. */
const MAX_FRACTION_DIGITS = 10;

/** Longer text is never a valid amount, so it is refused before the pattern runs. */
const MAX_TEXT_LENGTH = 64;

const DECIMAL = /^(-?)([0-9]+)(?:\.([0-9]+))?$/;

/**
 * Reads a Splitwise decimal cell such as `12.50` or `-3.33` into integer minor units of a currency
 * with `exponent` fraction digits, digit by digit with `bigint` (D09, no floating point).
 * Spaces around the number are ignored. Accepted: optional `-`, digits, optional `.` and digits.
 * Refused: `+`, grouping separators, exponents, `.5`, `5.`, and formula text such as `=1+1`.
 * Fraction digits past the exponent are allowed only when they are zeros (`1000.00` for JPY).
 * `-0.00` is 0. Never throws.
 */
export function parseDecimalMinor(cell: string, exponent: number): DecimalResult {
  const text = cell.trim();
  if (text.length > MAX_TEXT_LENGTH) return { ok: false, problem: 'AMOUNT_INVALID' };
  const match = DECIMAL.exec(text);
  if (match === null) return { ok: false, problem: 'AMOUNT_INVALID' };
  const sign = match[1] ?? '';
  const whole = match[2] ?? '';
  const fraction = match[3] ?? '';
  if (whole.length > MAX_INTEGER_DIGITS) return { ok: false, problem: 'AMOUNT_TOO_LARGE' };
  if (fraction.length > MAX_FRACTION_DIGITS) return { ok: false, problem: 'AMOUNT_TOO_PRECISE' };
  const kept = fraction.slice(0, exponent);
  const dropped = fraction.slice(exponent);
  for (let k = 0; k < dropped.length; k++) {
    if (dropped.charCodeAt(k) !== 0x30) return { ok: false, problem: 'AMOUNT_TOO_PRECISE' };
  }
  const magnitude = BigInt(whole + kept.padEnd(exponent, '0'));
  if (magnitude > BigInt(MAX_MINOR_AMOUNT)) return { ok: false, problem: 'AMOUNT_TOO_LARGE' };
  const value = Number(magnitude);
  return { ok: true, value: sign === '-' && value !== 0 ? -value : value };
}

/**
 * Writes minor units as a plain decimal string with `exponent` fraction digits, the shape that
 * `parseDecimalMinor` reads. Used to render test files and previews.
 */
export function formatDecimalMinor(value: number, exponent: number): string {
  const negative = value < 0;
  const digits = String(Math.abs(value)).padStart(exponent + 1, '0');
  const cut = digits.length - exponent;
  const body = exponent === 0 ? digits : `${digits.slice(0, cut)}.${digits.slice(cut)}`;
  return negative ? `-${body}` : body;
}
