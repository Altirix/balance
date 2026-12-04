import { currencyExponent, formatMoney, money, MoneyError, parseMoney } from '@balance/core';

/** Currency symbol for display, or the code with a space when the locale has no short symbol. */
export function currencySymbol(currency: string): string {
  try {
    const part = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
    })
      .formatToParts(0)
      .find((p) => p.type === 'currency');
    const symbol = part?.value ?? currency;
    return symbol.length > 1 ? `${symbol} ` : symbol;
  } catch {
    return `${currency} `;
  }
}

/** "£30.00" for minor units. The digits come from core `formatMoney`. */
export function formatAmount(minor: number, currency: string): string {
  const digits = formatMoney(money(Math.abs(minor), currency));
  return `${minor < 0 ? '-' : ''}${currencySymbol(currency)}${digits}`;
}

/** "+£45.00" or "-£30.00" for a balance. Zero has no sign. */
export function formatSigned(minor: number, currency: string): string {
  const body = formatAmount(Math.abs(minor), currency);
  if (minor > 0) return `+${body}`;
  if (minor < 0) return `-${body}`;
  return body;
}

/** Plain decimal text for an amount field, for example "30.00". */
export function amountFieldText(minor: number, currency: string): string {
  return formatMoney(money(minor, currency));
}

/**
 * Clean typed or pasted text for core `parseMoney`: remove symbols and spaces, accept "," or "."
 * as the decimal mark (the last one counts, earlier ones are grouping), fix ".5" and "5.".
 */
export function cleanAmountText(raw: string): string {
  const kept = raw.replace(/[^0-9.,-]/g, '');
  const negative = kept.startsWith('-');
  const body = kept.replace(/-/g, '');
  const lastMark = Math.max(body.lastIndexOf('.'), body.lastIndexOf(','));
  let text = body;
  if (lastMark >= 0) {
    const whole = body.slice(0, lastMark).replace(/[.,]/g, '');
    const fraction = body.slice(lastMark + 1);
    text = fraction === '' ? whole : `${whole === '' ? '0' : whole}.${fraction}`;
  }
  return negative ? `-${text}` : text;
}

export type AmountResult =
  | { ok: true; minor: number }
  | { ok: false; reason: 'empty' | 'invalid' | 'precision' | 'not-positive' | 'too-large' };

/** Parse an amount field in a currency to minor units with core `parseMoney`. Must be above 0. */
export function parseAmountField(raw: string, currency: string): AmountResult {
  const text = cleanAmountText(raw);
  if (text === '' || text === '-')
    return { ok: false, reason: raw.trim() === '' ? 'empty' : 'invalid' };
  try {
    const value = parseMoney(text, currency);
    if (value.amount <= 0) return { ok: false, reason: 'not-positive' };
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
