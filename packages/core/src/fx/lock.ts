import type { RateSource } from '@balance/schema';
import { assertCurrencyCode } from '../money/currency';
import {
  dayNumber,
  formatCalendarDate,
  fromDayNumber,
  parseCalendarDate,
} from '../recurrence/calendar';
import { RecurrenceError } from '../recurrence/errors';
import { FxError } from './errors';
import { FX_LOOKBACK_DAYS, SAME_CURRENCY_RATE } from './limits';
import { crossRate, formatRate, parseRate, type DecimalRate } from './rate';

/**
 * Published provider rates (D12). The provider quotes every currency against one pivot (EUR for
 * Frankfurter): `days[date][C]` is C units for 1 pivot unit, published for `date`. The pivot
 * itself needs no entry. Dates are `YYYY-MM-DD`; a day without publication has no key.
 */
export interface RateTable {
  readonly pivot: string;
  readonly days: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/** Inputs of `lockRate`. */
export interface LockRateInput {
  readonly table: RateTable;
  /** Expense date in the group time zone (D11, G6). */
  readonly expenseDate: string;
  /** Original currency of the expense. */
  readonly from: string;
  /** Base currency of the group. */
  readonly to: string;
  /** Days to look back, 0 to `FX_LOOKBACK_DAYS` (default). 0 means the expense date only. */
  readonly lookBackDays?: number;
}

/** A usable rate, its source, and the date of the published rate (null for a manual rate). */
export interface LockedRate {
  readonly status: 'locked';
  /** Canonical decimal string (`formatRate`), base units for 1 original unit. */
  readonly rate: string;
  readonly source: RateSource;
  readonly rateDate: string | null;
}

/**
 * Why no rate could be locked. The caller falls back to a manual or a provisional rate.
 * - `NO_RATE_IN_WINDOW`: no day in the look-back window has both currencies.
 * - `RATE_OUT_OF_RANGE`: the cross rate of the nearest such day is absurd (schema rate limits).
 */
export interface MissingRate {
  readonly status: 'missing';
  readonly reason: 'NO_RATE_IN_WINDOW' | 'RATE_OUT_OF_RANGE';
}

/** Result of a rate lock. */
export type RateLock = LockedRate | MissingRate;

const ONE: DecimalRate = { mantissa: 1n, scale: 0 };

function dayOf(text: string, what: string): number {
  try {
    return dayNumber(parseCalendarDate(text, what));
  } catch (error) {
    if (error instanceof RecurrenceError) throw new FxError('RATE_DATE_INVALID', error.message);
    throw error;
  }
}

function assertCurrencies(table: RateTable, from: string, to: string): void {
  assertCurrencyCode(from);
  assertCurrencyCode(to);
  assertCurrencyCode(table.pivot);
}

/** Rate of `currency` against the pivot on `date`, or undefined when it was not published. */
function pivotRate(table: RateTable, date: string, currency: string): DecimalRate | undefined {
  if (currency === table.pivot) return ONE;
  if (!Object.hasOwn(table.days, date)) return undefined;
  const day = table.days[date] as Readonly<Record<string, string>>;
  if (!Object.hasOwn(day, currency)) return undefined;
  try {
    return parseRate(day[currency] as string);
  } catch (error) {
    if (error instanceof FxError) {
      throw new FxError('RATE_TABLE_INVALID', `${currency} on ${date}: ${error.message}`);
    }
    throw error;
  }
}

/** The canonical cross rate, or null when it is out of the schema rate range. */
function crossRateOrNull(fromRate: DecimalRate, toRate: DecimalRate): string | null {
  try {
    return formatRate(crossRate(fromRate, toRate));
  } catch (error) {
    if (error instanceof FxError && error.code === 'RATE_OUT_OF_RANGE') return null;
    throw error;
  }
}

/**
 * Locks the rate of an expense on its date (D11, D12, sections 4.2 and 4.6).
 * - Same currency: rate "1" on the expense date, without the table.
 * - Else the rate of the expense date; on a day without publication (weekend, holiday) the
 *   latest earlier day within the look-back window that has both currencies.
 * - Cross rates through the pivot are exact rationals, rounded once to 10 significant digits,
 *   half to even. Published days after the expense date are never used.
 * Returns `missing` when there is no usable rate; the caller then asks for a manual rate or uses
 * a provisional one (D13). Throws `MoneyError` `CURRENCY_UNKNOWN`, `RATE_DATE_INVALID` for a bad
 * date or window, and `RATE_TABLE_INVALID` for a published value that is not a valid rate.
 */
export function lockRate(input: LockRateInput): RateLock {
  const { table, from, to } = input;
  assertCurrencies(table, from, to);
  const lookBack = input.lookBackDays ?? FX_LOOKBACK_DAYS;
  if (!Number.isSafeInteger(lookBack) || lookBack < 0 || lookBack > FX_LOOKBACK_DAYS) {
    throw new FxError('RATE_DATE_INVALID', `look-back is not 0 to ${FX_LOOKBACK_DAYS} days`);
  }
  const expenseDay = dayOf(input.expenseDate, 'expense date');
  if (from === to) {
    return {
      status: 'locked',
      rate: SAME_CURRENCY_RATE,
      source: 'provider',
      rateDate: input.expenseDate,
    };
  }
  for (let back = 0; back <= lookBack; back++) {
    const date = formatCalendarDate(fromDayNumber(expenseDay - back));
    const fromRate = pivotRate(table, date, from);
    const toRate = pivotRate(table, date, to);
    if (fromRate === undefined || toRate === undefined) continue;
    const rate = crossRateOrNull(fromRate, toRate);
    if (rate === null) return { status: 'missing', reason: 'RATE_OUT_OF_RANGE' };
    return { status: 'locked', rate, source: 'provider', rateDate: date };
  }
  return { status: 'missing', reason: 'NO_RATE_IN_WINDOW' };
}

/**
 * True when `rateDate` is a date that `lockRate` can give for `expenseDate` (D12): on or before
 * the expense date and at most `FX_LOOKBACK_DAYS` days before it (weekends, holidays). False for
 * a date that is not a calendar date. A provider rate (a recurring run, a rate confirmation)
 * must pass it; a provisional rate need not (`nearestCachedRate` has no window).
 */
export function rateDateInWindow(rateDate: string, expenseDate: string): boolean {
  let rateDay: number;
  let expenseDay: number;
  try {
    rateDay = dayOf(rateDate, 'rate date');
    expenseDay = dayOf(expenseDate, 'expense date');
  } catch (error) {
    if (error instanceof FxError) return false;
    throw error;
  }
  return rateDay <= expenseDay && expenseDay - rateDay <= FX_LOOKBACK_DAYS;
}

/** Inputs of `chooseRate`. */
export interface ChooseRateInput {
  /** A rate the user typed. It always wins (D11, section 4.2). */
  readonly manual?: string | null;
  /** Result of `lockRate`. */
  readonly lock: RateLock;
  /**
   * Last cached rate of an offline device (D13, `nearestCachedRate`), used only when the lock is
   * missing or not final yet (`rateIsFinal`). The caller passes the lock as missing then.
   */
  readonly provisional?: { readonly rate: string; readonly rateDate: string | null } | null;
}

/**
 * Picks the rate an expense stores: manual, else the provider lock, else provisional, else
 * missing (the UI must ask for a manual rate). Every rate is checked with `parseRate` and
 * returned in canonical form. Throws `RATE_INVALID` or `RATE_OUT_OF_RANGE` for a bad manual or
 * provisional rate.
 */
export function chooseRate(input: ChooseRateInput): RateLock {
  if (input.manual !== undefined && input.manual !== null) {
    return {
      status: 'locked',
      rate: formatRate(parseRate(input.manual)),
      source: 'manual',
      rateDate: null,
    };
  }
  if (input.lock.status === 'locked') return input.lock;
  const provisional = input.provisional;
  if (provisional !== undefined && provisional !== null) {
    return {
      status: 'locked',
      rate: formatRate(parseRate(provisional.rate)),
      source: 'provisional',
      rateDate: provisional.rateDate,
    };
  }
  return input.lock;
}

/** True when `day` publishes both currencies (the pivot needs no entry, only the day). */
function publishesPair(table: RateTable, date: string, from: string, to: string): boolean {
  return pivotRate(table, date, from) !== undefined && pivotRate(table, date, to) !== undefined;
}

/**
 * True when the provider lock of `expenseDate` can no longer change (D11, D12, D13): the table
 * has a day on or after the expense date that publishes both currencies. Before that, the
 * expense date may still get its own rate (today before publication), so a lock from an earlier
 * day is only provisional. A weekend or holiday becomes final with the next published day, and
 * its lock is then the latest earlier rate, as section 4.2 says. Same currency is always final.
 * Throws `RATE_DATE_INVALID` for a bad date and `RATE_TABLE_INVALID` for a bad table value.
 */
export function rateIsFinal(
  table: RateTable,
  expenseDate: string,
  from: string,
  to: string,
): boolean {
  dayOf(expenseDate, 'expense date');
  if (from === to) return true;
  for (const date of Object.keys(table.days)) {
    if (date >= expenseDate && publishesPair(table, date, from, to)) return true;
  }
  return false;
}

/** A rate from a device cache, with the published date it comes from. */
export interface CachedRate {
  readonly rate: string;
  readonly rateDate: string;
}

/**
 * The last cached rate for an offline or early expense (D13): the cross rate of the latest day
 * on or before `expenseDate` that publishes both currencies, with no look-back limit; when the
 * cache holds only later days, the earliest of them. Null when no day has both currencies or the
 * nearest one gives an absurd rate. The caller marks the result `provisional`.
 * Throws `MoneyError` `CURRENCY_UNKNOWN`, `RATE_DATE_INVALID`, and `RATE_TABLE_INVALID`.
 */
export function nearestCachedRate(
  table: RateTable,
  expenseDate: string,
  from: string,
  to: string,
): CachedRate | null {
  assertCurrencies(table, from, to);
  dayOf(expenseDate, 'expense date');
  if (from === to) return { rate: SAME_CURRENCY_RATE, rateDate: expenseDate };
  let before: string | null = null;
  let after: string | null = null;
  for (const date of Object.keys(table.days)) {
    if (!publishesPair(table, date, from, to)) continue;
    if (date <= expenseDate) {
      if (before === null || date > before) before = date;
    } else if (after === null || date < after) {
      after = date;
    }
  }
  const date = before ?? after;
  if (date === null) return null;
  const rate = crossRateOrNull(
    pivotRate(table, date, from) as DecimalRate,
    pivotRate(table, date, to) as DecimalRate,
  );
  return rate === null ? null : { rate, rateDate: date };
}
