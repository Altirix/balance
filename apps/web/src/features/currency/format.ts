import { formatMoney, MoneyError } from '@balance/core';
import { currencyByCode } from '@balance/schema';

// The one place that turns minor units into text for a person (docs/05 "Money input"). Digits come
// from core `formatMoney` (integer maths); a code missing from the currency list shows as itself.

export function currencySymbol(code: string): string {
  return currencyByCode(code)?.symbol ?? code;
}

/** A narrow no-break space between symbol and digits (sweep sheet 02e): never breaks a line. */
export const MONEY_GAP = '\u202f';

export const currencyPrefix = (code: string) => `${currencySymbol(code)}${MONEY_GAP}`;

export function currencyName(code: string): string {
  return currencyByCode(code)?.name ?? code;
}

/** Splits a leading minus off: `[sign, rest]`. */
const signed = (text: string): [string, string] =>
  text.startsWith('-') ? ['-', text.slice(1)] : ['', text];

/** Digits with thousands marks: "-1,234.50". A code core does not know shows the integer. */
function digitsOf(amount: number, currency: string): string {
  let canonical: string;
  try {
    canonical = formatMoney({ amount, currency });
  } catch (error) {
    if (error instanceof MoneyError) return String(amount);
    throw error;
  }
  const [sign, body] = signed(canonical);
  const [whole = '0', fraction] = body.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${grouped}${fraction === undefined ? '' : `.${fraction}`}`;
}

/**
 * "£ 1,250.00", "¥ 4,800", "-£ 5.00". `withCode` shows the code instead of the symbol
 * ("AUD 40.00"), for two currencies that share a symbol.
 */
export function formatAmount(
  amount: number,
  currency: string,
  options: { withCode?: boolean } = {},
): string {
  const [sign, body] = signed(digitsOf(amount, currency));
  const prefix = options.withCode === true ? `${currency}${MONEY_GAP}` : currencyPrefix(currency);
  return `${sign}${prefix}${body}`;
}

/** "+£ 45.00" or "−£ 30.00" for a balance, with a real minus sign (U+2212); zero has no sign. */
export function formatSigned(minor: number, currency: string): string {
  const body = formatAmount(Math.abs(minor), currency);
  return minor > 0 ? `+${body}` : minor < 0 ? `\u2212${body}` : body;
}

export function sharesSymbol(a: string, b: string): boolean {
  return a !== b && currencySymbol(a) === currencySymbol(b);
}

/** "€40.00 (£34.45)"; codes when both share a symbol, "AUD 40.00 (USD 26.10)". */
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

/** Plain decimal text for an input field: 1250 GBP gives "12.50". */
export function amountToInputText(amount: number, currency: string): string {
  return formatMoney({ amount: Math.abs(amount), currency });
}
