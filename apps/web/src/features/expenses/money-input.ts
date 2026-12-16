import { MoneyError, currencyExponent, parseMoney } from '@balance/core';

/** Why an amount field is not valid. */
export type AmountError = 'empty' | 'invalid' | 'negative' | 'zero' | 'range' | 'precision';

export type AmountResult =
  { ok: true; amount: number } | { ok: false; error: AmountError; digits: number };

/**
 * Clean text that a person typed or pasted into a money field (docs/05 "Money input").
 * Keeps digits, one decimal separator, and a leading minus (so the field can name the sign error).
 * Accepts "." and ",". When there are several separators, the last one is the decimal separator.
 * Symbols, letters, and spaces go away.
 */
export function cleanAmountText(raw: string): string {
  const negative = raw.trim().startsWith('-');
  const kept = raw.replace(/[^0-9.,]/g, '');
  const lastSeparator = Math.max(kept.lastIndexOf('.'), kept.lastIndexOf(','));
  let text = kept;
  if (lastSeparator >= 0) {
    const whole = kept.slice(0, lastSeparator).replace(/[.,]/g, '');
    text = `${whole}.${kept.slice(lastSeparator + 1)}`;
  }
  return negative ? `-${text}` : text;
}

/** Make "5." and ".5" readable by core, which accepts only "5" and "0.5". */
function toCanonical(text: string): string {
  let out = text;
  if (out.startsWith('.')) out = `0${out}`;
  if (out.endsWith('.')) out = out.slice(0, -1);
  return out;
}

/**
 * Parse a money field with core `parseMoney` (never a float). Result is positive minor units, or negative with `allowNegative`.
 * `allowZero` is for split fields, where 0 is a valid share. `allowNegative` is for a receipt line,
 * where a negative price is a discount line (M5-04). Empty text is `empty` unless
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
  try {
    const parsed = parseMoney(toCanonical(negative ? text.slice(1) : text), currency);
    if (parsed.amount === 0 && options.allowZero !== true) {
      return { ok: false, error: 'zero', digits };
    }
    return { ok: true, amount: negative && parsed.amount !== 0 ? -parsed.amount : parsed.amount };
  } catch (error) {
    if (error instanceof MoneyError) {
      if (error.code === 'MONEY_TOO_PRECISE') return { ok: false, error: 'precision', digits };
      if (error.code === 'MONEY_OUT_OF_RANGE') return { ok: false, error: 'range', digits };
    }
    return { ok: false, error: 'invalid', digits };
  }
}

/**
 * Parse a plain decimal text into an integer with `decimals` fraction digits, without floats.
 * "12.5" with 2 decimals gives 1250. Returns null when the text is not valid.
 * Used for percent (2 decimals, basis points) and weight (3 decimals, thousandths).
 */
export function parseScaled(raw: string, decimals: number, max: number): number | null {
  const text = toCanonical(cleanAmountText(raw));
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
