import { MoneyError, currencyExponent, parseMoney } from '@balance/core';
import { cleanAmountText } from '../../components/money';

/** Why an amount field is not valid. */
export type AmountError = 'empty' | 'invalid' | 'negative' | 'zero' | 'range' | 'precision';

export type AmountResult =
  { ok: true; amount: number } | { ok: false; error: AmountError; digits: number };

function canonicalAmountText(text: string): string {
  let out = text;
  if (out.startsWith('.')) out = `0${out}`;
  if (out.endsWith('.')) out = out.slice(0, -1);
  return out;
}

/** Parse a money field with core `parseMoney` (never a float) into minor units. */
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
    const parsed = parseMoney(canonicalAmountText(negative ? text.slice(1) : text), currency);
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

/** "12.5" with 2 decimals gives 1250, without floats; null when not valid or above `max`. */
export function parseScaled(raw: string, decimals: number, max: number): number | null {
  const text = canonicalAmountText(cleanAmountText(raw));
  const match = /^(\d{1,9})(?:\.(\d+))?$/.exec(text);
  if (match === null) return null;
  const fraction = match[2] ?? '';
  if (fraction.length > decimals) return null;
  const value = Number(`${match[1] ?? '0'}${fraction.padEnd(decimals, '0')}`);
  return Number.isSafeInteger(value) && value <= max ? value : null;
}

/** An optional amount field: empty is 0, null while it does not read. */
export function optionalMinor(text: string, currency: string): number | null {
  const parsed = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  return parsed.ok ? parsed.amount : null;
}
