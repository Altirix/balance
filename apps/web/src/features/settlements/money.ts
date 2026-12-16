import { currencyExponent, MoneyError, parseMoney } from '@balance/core';
import { formatAmount } from '../currency/format';
import { canonicalAmountText, cleanAmountText } from '../expenses/money-input';

export { cleanAmountText } from '../expenses/money-input';
export {
  amountToInputText as amountFieldText,
  currencyPrefix as currencySymbol,
  formatAmount,
} from '../currency/format';

/** "+£45.00" or "−£30.00" for a balance, with a real minus sign (U+2212), as the boards draw it.
 * Zero has no sign. */
export function formatSigned(minor: number, currency: string): string {
  const body = formatAmount(Math.abs(minor), currency);
  if (minor > 0) return `+${body}`;
  if (minor < 0) return `\u2212${body}`;
  return body;
}

export type AmountResult =
  | { ok: true; minor: number }
  | { ok: false; reason: 'empty' | 'invalid' | 'precision' | 'not-positive' | 'too-large' };

/**
 * Parse an amount field in a currency to minor units with core `parseMoney`. Must be above 0. The
 * text is cleaned with the shared `cleanAmountText`, so a typed minus is `not-positive`, never a
 * positive amount.
 */
export function parseAmountField(raw: string, currency: string): AmountResult {
  if (raw.trim() === '') return { ok: false, reason: 'empty' };
  const text = cleanAmountText(raw);
  const negative = text.startsWith('-');
  const body = canonicalAmountText(negative ? text.slice(1) : text);
  if (body === '') return { ok: false, reason: 'invalid' };
  try {
    const value = parseMoney(body, currency);
    if (negative || value.amount <= 0) return { ok: false, reason: 'not-positive' };
    return { ok: true, minor: value.amount };
  } catch (error) {
    if (error instanceof MoneyError) {
      if (error.code === 'MONEY_TOO_PRECISE') return { ok: false, reason: 'precision' };
      if (error.code === 'MONEY_OUT_OF_RANGE') return { ok: false, reason: 'too-large' };
      return { ok: false, reason: 'invalid' };
    }
    throw error;
  }
}

/** Number of decimals the currency uses (ISO 4217 minor units). */
export function decimalsOf(currency: string): number {
  return currencyExponent(currency);
}
