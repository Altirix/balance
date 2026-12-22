import { currencyExponent, formatMoney, readDecimal } from '../money/index';

/** Why an amount field is not valid. */
export type AmountError = 'empty' | 'invalid' | 'negative' | 'zero' | 'range' | 'precision';

type AmountResult =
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

/** Plain decimal text for an input field: 1250 GBP gives "12.50". */
export function amountToInputText(amount: number, currency: string): string {
  return formatMoney({ amount: Math.abs(amount), currency });
}

/**
 * Clean text typed or pasted into any money field (docs/05 "Money input"). Symbols, letters and
 * spaces go; with several "." or ",", the last is the decimal mark. A leading minus is kept as the
 * sign wherever the symbol is ("£-5", "-£5"), so a positive-only field can say so; a minus inside
 * or after the number stays, so the text reads as invalid. "5." and ".5" stay, to be typed into.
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

/** "12.5" with 2 decimals gives 1250, without floats; null when not valid or above `max`. */
export function parseScaled(raw: string, decimals: number, max: number): number | null {
  const text = cleanAmountText(raw);
  const read = readDecimal(text, decimals, { loose: true });
  return read.ok && !text.startsWith('-') && read.value <= max ? read.value : null;
}
