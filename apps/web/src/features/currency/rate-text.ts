import {
  convertMinor,
  formatRate,
  FxError,
  invertRate,
  MoneyError,
  parseRate,
} from '@balance/core';
import { t } from '../../i18n';
import { formatShortDate } from '../../group/format';
import { cleanAmountText } from '../expenses/money-input';
import type { ReadyRate } from '../expenses/rate-draft';
import type { RateDirection } from './rate-direction';

const r = t.currency.rate;

/** Digits and one decimal mark ("." or ",", the last one wins); no sign. */
export function cleanRateText(raw: string): string {
  return cleanAmountText(raw).replace(/^-/, '');
}

/** The cleaned text in the form core `parseRate` reads: ".86" → "0.86", "5." → "5". */
export function rateTextForCore(raw: string): string {
  let text = cleanRateText(raw.trim());
  if (text.startsWith('.')) text = `0${text}`;
  if (text.endsWith('.')) text = text.slice(0, -1);
  return text;
}

/** Message for a bad typed rate. `code` is a core `FxError` code. */
export function rateErrorMessage(code: string): string {
  return r.errors[code] ?? r.errors.other ?? '';
}

/** `1 / rate`, rounded once by core; null for text that is not a rate. */
export function invertedRateText(text: string): string | null {
  try {
    return formatRate(invertRate(parseRate(rateTextForCore(text))));
  } catch (error) {
    if (error instanceof FxError) return null;
    throw error;
  }
}

const RATE = new Intl.NumberFormat('en', { maximumFractionDigits: 4, useGrouping: false });
const TINY_RATE = new Intl.NumberFormat('en', { maximumSignificantDigits: 4, useGrouping: false });

/** At most 4 decimals, or 4 significant digits below 0.01: "1.08495172" reads "1.085". */
export function shortRate(text: string): string {
  const value = Number(text);
  if (!Number.isFinite(value)) return text;
  return (value < 0.01 ? TINY_RATE : RATE).format(value);
}

/** "1 GBP = 1.085 USD" (group currency pinned to 1), or "1 USD = 0.9217 GBP" foreign first. */
export function ratePair(
  rate: ReadyRate,
  from: string,
  to: string,
  direction: RateDirection = 'group-first',
): string {
  if (direction === 'foreign-first') return r.pair(from, shortRate(rate.rate), to);
  const inverted = invertedRateText(rate.rate);
  return inverted === null ? r.pair(from, rate.rate, to) : r.pair(to, shortRate(inverted), from);
}

/**
 * The line of the rate card (docs/05 flow d): the pair with its date or source. An own rate shows
 * in its field, so its line is the pair alone.
 */
export function rateLine(
  rate: ReadyRate,
  from: string,
  to: string,
  today: string,
  direction: RateDirection = 'group-first',
): string {
  const pair = ratePair(rate, from, to, direction);
  if (rate.source === 'manual') return pair;
  if (rate.source === 'provisional') return r.pairProvisional(pair);
  return rate.rateDate === null
    ? r.pairProvider(pair)
    : r.pairDated(pair, formatShortDate(rate.rateDate, today));
}

export function sourceText(source: string): string {
  if (source === 'manual') return r.sourceManual;
  return source === 'provisional' ? r.sourceProvisional : r.sourceProvider;
}

/** Converts a total once with core `convertMinor`; a bad rate or currency gives its error code. */
export function baseTotalOf(
  amount: number,
  rate: string,
  from: string,
  to: string,
): { ok: true; amount: number } | { ok: false; code: string } {
  try {
    return { ok: true, amount: convertMinor(amount, rate, from, to) };
  } catch (error) {
    if (error instanceof FxError) return { ok: false, code: error.code };
    if (error instanceof MoneyError) return { ok: false, code: 'CURRENCY_UNKNOWN' };
    throw error;
  }
}

/** A foreign amount waits for a rate that can convert its total; the group currency never waits. */
export function rateBlocks(
  currency: string,
  baseCurrency: string,
  rate: ReadyRate | null,
  total: number | null,
): boolean {
  if (currency === baseCurrency) return false;
  if (rate === null) return true;
  return total !== null && !baseTotalOf(total, rate.rate, currency, baseCurrency).ok;
}
