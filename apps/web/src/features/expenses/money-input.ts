import { MoneyError, currencyExponent, parseMoney } from '@balance/core';

/** Why an amount field is not valid. */
export type AmountError = 'empty' | 'invalid' | 'negative' | 'zero' | 'range' | 'precision';

export type AmountResult =
  { ok: true; amount: number } | { ok: false; error: AmountError; digits: number };

/**
 * Clean text that a person typed or pasted into a money field (docs/05 "Money input"). The one
 * cleaner of every money field: expenses, payments, budgets, and rates.
 *
 * - Symbols, letters, and spaces go away. "." and "," are both decimal marks; with several, the
 *   last one is the decimal mark and the others are grouping.
 * - A minus before the number is its sign, wherever the symbol is: "-5", "£-5", and "-£5" all
 *   give "-5". The sign is never dropped, so a field that takes only positive amounts can say so
 *   instead of turning a typed minus into a positive number.
 * - A minus inside or after the number is not a sign. It stays where it is, so the field says the
 *   text is not a valid amount ("5-" stays "5-").
 * - "5." and ".5" stay as typed, so a field cleaned on each key press can be typed into.
 *   `canonicalAmountText` makes them readable by core.
 */
export function cleanAmountText(raw: string): string {
  const kept = raw.replace(/[^0-9.,-]/g, '');
  const start = kept.search(/[^-]/);
  const negative = start !== 0 && kept.startsWith('-');
  const body = start < 0 ? '' : kept.slice(start);
  // A stray minus makes the text invalid: it is kept as it is, marks included.
  if (body.includes('-')) return negative ? `-${body}` : body;
  const lastSeparator = Math.max(body.lastIndexOf('.'), body.lastIndexOf(','));
  let text = body;
  if (lastSeparator >= 0) {
    const whole = body.slice(0, lastSeparator).replace(/[.,]/g, '');
    text = `${whole}.${body.slice(lastSeparator + 1)}`;
  }
  return negative ? `-${text}` : text;
}

/** Make "5." and ".5" readable by core, which accepts only "5" and "0.5". */
export function canonicalAmountText(text: string): string {
  let out = text;
  if (out.startsWith('.')) out = `0${out}`;
  if (out.endsWith('.')) out = out.slice(0, -1);
  return out;
}

/** Money errors a field explains; any other failure is `invalid`. */
const MONEY_ERRORS: Partial<Record<string, AmountError>> = {
  MONEY_TOO_PRECISE: 'precision',
  MONEY_OUT_OF_RANGE: 'range',
};

/** Parses text without its sign. Throws what `parseMoney` throws. */
function parseUnsigned(
  text: string,
  negative: boolean,
  currency: string,
  allowZero: boolean,
  digits: number,
): AmountResult {
  const parsed = parseMoney(canonicalAmountText(text), currency);
  if (parsed.amount === 0 && !allowZero) return { ok: false, error: 'zero', digits };
  return { ok: true, amount: negative && parsed.amount !== 0 ? -parsed.amount : parsed.amount };
}

/**
 * Parse a money field with core `parseMoney` (never a float). Result is positive minor units, or negative with `allowNegative`.
 * `allowZero` is for split fields, where 0 is a valid share. `allowNegative` is for a receipt line,
 * where a negative price is a discount line. Empty text is `empty` unless
 * `emptyIsZero` is set.
 */
export function parseAmountText(
  raw: string,
  currency: string,
  options: { allowZero?: boolean; emptyIsZero?: boolean; allowNegative?: boolean } = {},
): AmountResult {
  const digits = currencyExponent(currency);
  const text = raw.trim();
  if (text === '') {
    return options.emptyIsZero ? { ok: true, amount: 0 } : { ok: false, error: 'empty', digits };
  }
  const negative = text.startsWith('-');
  if (negative && options.allowNegative !== true) return { ok: false, error: 'negative', digits };
  const unsigned = negative ? text.slice(1) : text;
  try {
    return parseUnsigned(unsigned, negative, currency, options.allowZero === true, digits);
  } catch (error) {
    const known = error instanceof MoneyError ? MONEY_ERRORS[error.code] : undefined;
    return { ok: false, error: known ?? 'invalid', digits };
  }
}

/**
 * Parse a plain decimal text into an integer with `decimals` fraction digits, without floats.
 * "12.5" with 2 decimals gives 1250. Returns null when the text is not valid.
 * Used for percent (2 decimals, basis points) and weight (3 decimals, thousandths).
 */
export function parseScaled(raw: string, decimals: number, max: number): number | null {
  const text = canonicalAmountText(cleanAmountText(raw));
  const match = /^(\d{1,9})(?:\.(\d+))?$/.exec(text);
  if (match === null) return null;
  const fraction = match[2] ?? '';
  if (fraction.length > decimals) return null;
  const value = Number(`${match[1] ?? '0'}${fraction.padEnd(decimals, '0')}`);
  return Number.isSafeInteger(value) && value <= max ? value : null;
}

/** Format an integer with `decimals` fraction digits as plain text: 1250 gives "12.5". */
export function formatScaled(value: number, decimals: number): string {
  const digits = String(Math.abs(value)).padStart(decimals + 1, '0');
  const cut = digits.length - decimals;
  const fraction = digits.slice(cut).replace(/0+$/, '');
  const text = fraction === '' ? digits.slice(0, cut) : `${digits.slice(0, cut)}.${fraction}`;
  return value < 0 ? `-${text}` : text;
}
