import { currencyExponent } from './currency';
import { MoneyError } from './errors';
import { MONEY_MAX_ABS } from './limits';
import { moneyFromBigInt, assertMoney, type Money } from './money';

const DECIMAL_PATTERN = /^(-?)(\d+)(?:\.(\d+))?$/;
const MAX_DIGITS = String(MONEY_MAX_ABS).length;

/**
 * Parses a canonical decimal string into Money, digit by digit (no floating point).
 * Accepted: optional leading "-", digits, optional "." followed by digits.
 * Rejected with `MONEY_PARSE_INVALID`: grouping separators, "+", spaces, exponents, "1.", ".5".
 * More fraction digits than the currency exponent gives `MONEY_TOO_PRECISE`, even if they are zeros.
 */
export function parseMoney(text: string, currency: string): Money {
  const exponent = currencyExponent(currency);
  const match = DECIMAL_PATTERN.exec(text);
  if (match === null) {
    throw new MoneyError('MONEY_PARSE_INVALID', `${JSON.stringify(text)} is not a decimal number`);
  }
  const sign = match[1] ?? '';
  const whole = match[2] ?? '';
  const fraction = match[3] ?? '';
  if (fraction.length > exponent) {
    throw new MoneyError(
      'MONEY_TOO_PRECISE',
      `${JSON.stringify(text)} has more than ${exponent} decimals for ${currency}`,
    );
  }
  const digits = (whole + fraction.padEnd(exponent, '0')).replace(/^0+(?=\d)/, '');
  // More digits than the largest amount has is out of range: no BigInt of a pasted megabyte.
  if (digits.length > MAX_DIGITS) {
    throw new MoneyError('MONEY_OUT_OF_RANGE', `${digits.length} digits exceed ${MONEY_MAX_ABS}`);
  }
  const magnitude = BigInt(digits);
  return moneyFromBigInt(sign === '-' ? -magnitude : magnitude, currency);
}

/**
 * Formats Money as a canonical decimal string: optional "-", digits, and exactly
 * `exponent` fraction digits. No grouping separators, no locale. Example: 125000 GBP gives "1250.00".
 * Display grouping with Intl.NumberFormat is a UI concern.
 */
export function formatMoney(value: Money): string {
  assertMoney(value);
  const exponent = currencyExponent(value.currency);
  const negative = value.amount < 0;
  const digits = String(Math.abs(value.amount)).padStart(exponent + 1, '0');
  const cut = digits.length - exponent;
  const body = exponent === 0 ? digits : `${digits.slice(0, cut)}.${digits.slice(cut)}`;
  return negative ? `-${body}` : body;
}
