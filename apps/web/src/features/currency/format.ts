import { formatMoney, MoneyError } from '@balance/core';
import { currencyByCode } from '@balance/schema';

/**
 * The one place that turns minor units into text for a person (docs/05 "Money input"). Digits
 * come from core `formatMoney` (integer maths, the minor units of the currency). The symbol
 * comes from the currency list; a code that is not in the list shows as the plain code.
 */

/** Symbol of a currency ("£"), or the code itself when the list has none. */
export function currencySymbol(code: string): string {
  return currencyByCode(code)?.symbol ?? code;
}

/** True when the symbol is made of letters, so a space must follow ("CHF 5.00", "Kz 5.00"). */
function needsSpace(symbol: string): boolean {
  return /^[\p{L}.]+$/u.test(symbol);
}

/** What goes before the digits: "£", or "CHF " (with a space) when the symbol is letters. */
export function currencyPrefix(code: string): string {
  const symbol = currencySymbol(code);
  return needsSpace(symbol) ? `${symbol} ` : symbol;
}

/** Name of a currency ("Euro"), or the code when it is not in the list. */
export function currencyName(code: string): string {
  return currencyByCode(code)?.name ?? code;
}

/** Digits of `amount` in `currency` with thousands marks: "-1,234.50". No floating point. */
function digitsOf(amount: number, currency: string): string {
  let canonical: string;
  try {
    canonical = formatMoney({ amount, currency });
  } catch (error) {
    // A code that core does not know: show the integer as it is.
    if (error instanceof MoneyError) return String(amount);
    throw error;
  }
  const negative = canonical.startsWith('-');
  const body = negative ? canonical.slice(1) : canonical;
  const [whole = '0', fraction] = body.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}${fraction === undefined ? '' : `.${fraction}`}`;
}

/**
 * Money for a person: "£1,250.00", "¥4,800", "KD 12.500". A negative amount shows a leading
 * minus before the symbol. `withCode` shows the code instead of the symbol ("AUD 40.00"), for
 * the case where two currencies share a symbol.
 */
export function formatAmount(
  amount: number,
  currency: string,
  options: { withCode?: boolean } = {},
): string {
  const digits = digitsOf(amount, currency);
  const negative = digits.startsWith('-');
  const body = negative ? digits.slice(1) : digits;
  const prefix = options.withCode === true ? `${currency} ` : currencyPrefix(currency);
  return `${negative ? '-' : ''}${prefix}${body}`;
}

/** "+£45.00" or "−£30.00" for a balance, with a real minus sign (U+2212); zero has no sign. */
export function formatSigned(minor: number, currency: string): string {
  const body = formatAmount(Math.abs(minor), currency);
  return minor > 0 ? `+${body}` : minor < 0 ? `\u2212${body}` : body;
}

/** True when two different currencies would show the same symbol, such as AUD and USD ("$"). */
export function sharesSymbol(a: string, b: string): boolean {
  return a !== b && currencySymbol(a) === currencySymbol(b);
}

/**
 * Original amount, then the base amount in brackets where the currency differs:
 * "€40.00 (£34.45)". Same currency: only the amount. When both currencies share a symbol the
 * codes are shown, so "AUD 40.00 (USD 26.10)" cannot be misread.
 */
export function formatWithBase(
  amount: number,
  currency: string,
  baseAmount: number,
  baseCurrency: string,
): string {
  if (currency === baseCurrency) return formatAmount(amount, currency);
  const withCode = sharesSymbol(currency, baseCurrency);
  return `${formatAmount(amount, currency, { withCode })} (${formatAmount(baseAmount, baseCurrency, { withCode })})`;
}

/** Plain decimal text of minor units for an input field: 1250 GBP gives "12.50". */
export function amountToInputText(amount: number, currency: string): string {
  return formatMoney({ amount: Math.abs(amount), currency });
}
