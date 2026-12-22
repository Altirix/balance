import { currencyByCode } from '@balance/schema';
import { MoneyError } from './errors';
import { formatMoney } from './parse-format';

// Minor units as text for a person: in the app, and in the notifications the worker sends.

/** A code missing from the currency list shows as itself. */
export function currencySymbol(code: string): string {
  return currencyByCode(code)?.symbol ?? code;
}

/** A narrow no-break space between symbol and digits (sweep sheet 02e): never breaks a line. */
export const MONEY_GAP = '\u202f';

export const currencyPrefix = (code: string) => `${currencySymbol(code)}${MONEY_GAP}`;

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
