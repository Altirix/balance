import { CURRENCY_EXPONENTS } from './currencies';
import { MoneyError } from './errors';

/** ISO 4217 currency code: three upper-case letters. */
export type CurrencyCode = string;

/** Returns true if `code` is in the core exponent table. */
export function isCurrencyCode(code: string): code is CurrencyCode {
  return Object.hasOwn(CURRENCY_EXPONENTS, code);
}

/** Throws `CURRENCY_UNKNOWN` if `code` is not in the core exponent table. */
export function assertCurrencyCode(code: string): asserts code is CurrencyCode {
  if (!isCurrencyCode(code)) {
    throw new MoneyError('CURRENCY_UNKNOWN', `unknown currency code ${JSON.stringify(code)}`);
  }
}

/** Returns the number of minor-unit digits for `code`. Throws `CURRENCY_UNKNOWN` for an unknown code. */
export function currencyExponent(code: string): number {
  assertCurrencyCode(code);
  return CURRENCY_EXPONENTS[code] as number;
}

/** Returns all known currency codes, sorted ascending. */
export function currencyCodes(): CurrencyCode[] {
  return Object.keys(CURRENCY_EXPONENTS).sort();
}
