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

/**
 * Clean the text of a rate field: digits and one decimal mark, "." or ",". The last mark is the
 * decimal mark. ".86" becomes "0.86" and "5." becomes "5", so core `parseRate` can read it.
 */
export function cleanRateText(raw: string): string {
  return cleanAmountText(raw).replace(/^-/, '');
}

/** The text that goes to core: the cleaned text in the form core reads. */
export function rateTextForCore(raw: string): string {
  let text = cleanRateText(raw.trim());
  if (text.startsWith('.')) text = `0${text}`;
  if (text.endsWith('.')) text = text.slice(0, -1);
  return text;
}

/** Message for a bad typed rate. `code` is a core `FxError` code. */
export function rateErrorMessage(code: string): string {
  const messages = t.currency.rate.errors;
  return messages[code] ?? messages.other ?? '';
}

/** The other way round, `1 / rate`, rounded once by core; null for text that is not a rate. */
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

/**
 * A rate as people read it: at most 4 decimals, or 4 significant digits below 0.01, so a
 * 10-digit stored or inverted rate stays short ("1.08495172" reads "1.085").
 */
export function shortRate(text: string): string {
  const value = Number(text);
  if (!Number.isFinite(value)) return text;
  return (value < 0.01 ? TINY_RATE : RATE).format(value);
}

/**
 * The pair of a stored rate (foreign → group): "1 GBP = 1.085 USD" with the group currency
 * pinned to 1 (`group-first`, the default), or "1 USD = 0.9217 GBP" the other way round.
 */
export function ratePair(
  rate: ReadyRate,
  from: string,
  to: string,
  direction: RateDirection = 'group-first',
): string {
  const pair = t.currency.rate.pair;
  if (direction === 'foreign-first') return pair(from, shortRate(rate.rate), to);
  const inverted = invertedRateText(rate.rate);
  return inverted === null ? pair(from, rate.rate, to) : pair(to, shortRate(inverted), from);
}

/**
 * The line of the rate card (boards AddExpenseRate, AddExpenseRateProvisional): the pair with its
 * date or source, per docs/05 flow d. An own rate shows in its field, so its line is the pair.
 */
export function rateLine(
  rate: ReadyRate,
  from: string,
  to: string,
  today: string,
  direction: RateDirection = 'group-first',
): string {
  const r = t.currency.rate;
  const pair = ratePair(rate, from, to, direction);
  if (rate.source === 'manual') return pair;
  if (rate.source === 'provisional') return r.pairProvisional(pair);
  return rate.rateDate === null
    ? r.pairProvider(pair)
    : r.pairDated(pair, formatShortDate(rate.rateDate, today));
}

/** Source text for the detail screen. */
export function sourceText(source: string): string {
  const r = t.currency.rate;
  if (source === 'manual') return r.sourceManual;
  if (source === 'provisional') return r.sourceProvisional;
  return r.sourceProvider;
}

/** Result of converting a total with a rate: the base amount, or a core error code. */
export type BaseTotal = { ok: true; amount: number } | { ok: false; code: string };

/** Convert an expense or payment total once, with core `convertMinor`. Never throws for a bad rate. */
export function baseTotalOf(amount: number, rate: string, from: string, to: string): BaseTotal {
  try {
    return { ok: true, amount: convertMinor(amount, rate, from, to) };
  } catch (error) {
    if (error instanceof FxError) return { ok: false, code: error.code };
    // An unknown currency code: nothing to convert with.
    if (error instanceof MoneyError) return { ok: false, code: 'CURRENCY_UNKNOWN' };
    throw error;
  }
}

/**
 * True when a foreign amount cannot be saved yet: there is no rate, or the rate cannot convert
 * the total. An amount in the group currency never waits for a rate.
 */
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
