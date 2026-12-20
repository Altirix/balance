import { currencyExponent, readDecimal } from '../money/index';

/** Why an amount field is not valid. */
export type AmountError = 'empty' | 'invalid' | 'negative' | 'zero' | 'range' | 'precision';

export type AmountResult =
  { ok: true; amount: number } | { ok: false; error: AmountError; digits: number };

const AMOUNT_ERRORS = { invalid: 'invalid', precision: 'precision', range: 'range' } as const;

/** A money field as typed ("12." and ".5" too) into minor units, with `readDecimal`. */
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
  if (text.startsWith('-') && options.allowNegative !== true) {
    return { ok: false, error: 'negative', digits };
  }
  const read = readDecimal(text, digits, { loose: true });
  if (!read.ok) return { ok: false, error: AMOUNT_ERRORS[read.problem], digits };
  if (read.value === 0 && options.allowZero !== true) return { ok: false, error: 'zero', digits };
  return { ok: true, amount: read.value };
}

/** An optional amount field: empty is 0, null while it does not read. */
export function optionalMinor(text: string, currency: string): number | null {
  const parsed = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  return parsed.ok ? parsed.amount : null;
}
