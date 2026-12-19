import { ownEntry } from '../lookup';
import { CURRENCY_EXPONENTS } from './currencies';
import { MoneyError } from './errors';

/** ISO 4217 currency code: three upper-case letters. */
export type CurrencyCode = string;

export function isCurrencyCode(code: string): code is CurrencyCode {
  return Object.hasOwn(CURRENCY_EXPONENTS, code);
}

/** Throws `CURRENCY_UNKNOWN` if `code` is not in the core exponent table. */
export function assertCurrencyCode(code: string): asserts code is CurrencyCode {
  if (!isCurrencyCode(code)) throw unknownCurrency(code);
}

function unknownCurrency(code: string): MoneyError {
  return new MoneyError('CURRENCY_UNKNOWN', `unknown currency code ${JSON.stringify(code)}`);
}

/** Returns the number of minor-unit digits for `code`. Throws `CURRENCY_UNKNOWN` for an unknown code. */
export function currencyExponent(code: string): number {
  const exponent = ownEntry(CURRENCY_EXPONENTS, code);
  if (exponent === undefined) throw unknownCurrency(code);
  return exponent;
}

export function currencyCodes(): CurrencyCode[] {
  return Object.keys(CURRENCY_EXPONENTS).sort();
}
