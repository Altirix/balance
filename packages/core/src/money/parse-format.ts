import { MAX_MINOR_AMOUNT } from '@balance/schema';
import { currencyExponent } from './currency';
import { MoneyError } from './errors';
import { money, assertMoney, type Money } from './money';

/*
 * The one reader of decimal text into minor units, digit by digit (D09, no floating point). Every
 * amount a member types, a file holds or a reader returns goes through `readDecimal`; callers
 * differ only in the options below, so a rule fixed here is fixed for all of them.
 */

export type DecimalProblem = 'invalid' | 'precision' | 'range';

export type DecimalRead =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly problem: DecimalProblem };

export interface DecimalOptions {
  /** Typed text: "12." and ".5" read as "12" and "0.5". */
  readonly loose?: boolean;
  /** Zeros past the exponent are fine ("1500.00" for JPY), as files and readers write them. */
  readonly extraZeros?: boolean;
}

const DECIMAL = /^(-?)(\d*)(?:\.(\d*))?$/;
/** More digits than the largest amount has is out of range: no number of a pasted megabyte. */
const MAX_DIGITS = String(MAX_MINOR_AMOUNT).length;

/** Accepted: optional "-", digits, optional "." and digits. Refused: "+", grouping, spaces, exponents. */
export function readDecimal(
  text: string,
  exponent: number,
  options: DecimalOptions = {},
): DecimalRead {
  const match = DECIMAL.exec(text);
  const whole = match?.[2] ?? '';
  const fraction = match?.[3];
  const strictShape = whole !== '' && fraction !== '';
  if (
    match === null ||
    (!strictShape && options.loose !== true) ||
    whole + (fraction ?? '') === ''
  ) {
    return { ok: false, problem: 'invalid' };
  }
  const kept = (fraction ?? '').slice(0, exponent);
  const dropped = (fraction ?? '').slice(exponent);
  if (dropped !== '' && (options.extraZeros !== true || /[^0]/.test(dropped))) {
    return { ok: false, problem: 'precision' };
  }
  const digits = (whole + kept.padEnd(exponent, '0')).replace(/^0+(?=\d)/, '');
  if (digits.length > MAX_DIGITS) return { ok: false, problem: 'range' };
  const value = Number(digits);
  if (value > MAX_MINOR_AMOUNT) return { ok: false, problem: 'range' };
  return { ok: true, value: match[1] === '-' && value !== 0 ? -value : value };
}

/** Minor units as plain decimal text with exactly `exponent` fraction digits: 125000, 2 → "1250.00". */
export function formatDecimal(value: number, exponent: number): string {
  const digits = String(Math.abs(value)).padStart(exponent + 1, '0');
  const cut = digits.length - exponent;
  const body = exponent === 0 ? digits : `${digits.slice(0, cut)}.${digits.slice(cut)}`;
  return value < 0 ? `-${body}` : body;
}

const MONEY_CODES = {
  invalid: 'MONEY_PARSE_INVALID',
  precision: 'MONEY_TOO_PRECISE',
  range: 'MONEY_OUT_OF_RANGE',
} as const;

/**
 * Parses a canonical decimal string into Money. Rejected: "1.", ".5", grouping, "+", spaces,
 * exponents (`MONEY_PARSE_INVALID`); more fraction digits than the currency has, even zeros
 * (`MONEY_TOO_PRECISE`); past the money limit (`MONEY_OUT_OF_RANGE`).
 */
export function parseMoney(text: string, currency: string): Money {
  const read = readDecimal(text, currencyExponent(currency));
  if (read.ok) return money(read.value, currency);
  const shown = text.length > 40 ? `${text.slice(0, 40)}…` : text;
  throw new MoneyError(MONEY_CODES[read.problem], `${JSON.stringify(shown)} for ${currency}`);
}

/** Money as canonical decimal text, no grouping, no locale (display grouping is a UI concern). */
export function formatMoney(value: Money): string {
  assertMoney(value);
  return formatDecimal(value.amount, currencyExponent(value.currency));
}

/** Longer text is never a valid amount, so a file's cell is refused before it is read. */
const MAX_CELL_LENGTH = 64;

const CELL_CODES = {
  invalid: 'AMOUNT_INVALID',
  precision: 'AMOUNT_TOO_PRECISE',
  range: 'AMOUNT_TOO_LARGE',
} as const;

/**
 * A decimal cell of a file or a reader's answer, such as ` -3.33 `: spaces around are fine, as are
 * zeros past the exponent. Never throws.
 */
export function parseDecimalMinor(
  cell: string,
  exponent: number,
):
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly problem: (typeof CELL_CODES)[DecimalProblem] } {
  const text = cell.trim();
  const read: DecimalRead =
    text.length > MAX_CELL_LENGTH
      ? { ok: false, problem: 'invalid' }
      : readDecimal(text, exponent, { extraZeros: true });
  return read.ok ? read : { ok: false, problem: CELL_CODES[read.problem] };
}
