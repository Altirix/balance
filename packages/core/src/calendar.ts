import { CodedError } from './money/errors';
import { isKnownTimeZone, MAX_YEAR, MIN_YEAR } from '@balance/schema';

/**
 * Error codes for recurrence functions (04 Algorithms section 8).
 * The spec gives no codes for section 8, so this unit names them.
 * `NO_ACTIVE_MEMBERS` matches the section 6.2 fallback case without any active member.
 */
export type RecurrenceErrorCode =
  | 'DATE_INVALID'
  | 'RULE_INVALID'
  | 'TIME_ZONE_UNKNOWN'
  | 'LIMIT_INVALID'
  | 'NOT_AN_OCCURRENCE'
  | 'PRESET_MISSING'
  | 'ROSTER_INVALID'
  | 'NO_ACTIVE_MEMBERS'
  | 'SPLIT_UNSUPPORTED'
  | 'CURRENCY_CONVERSION_UNSUPPORTED'
  | 'EXPENSE_INVALID';

/** Error thrown by recurrence functions. Read `code` for a stable machine-readable reason. */
export class RecurrenceError extends CodedError<RecurrenceErrorCode> {
  override name = 'RecurrenceError';
}

/**
 * Calendar date maths on `YYYY-MM-DD` dates (G6). No time of day and no time zone takes part,
 * so clock changes (DST) and zone offsets cannot move a date (section 8.1).
 * Day numbers count days since 1970-01-01 in the proleptic Gregorian calendar. `Date.UTC` only
 * maps a date to its day number: UTC has no clock changes, so the result is an exact integer.
 */

/** One calendar date as numbers. `month` is 1 to 12. */
export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export const MS_PER_DAY = 86_400_000;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a leap year of the Gregorian calendar. */
function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Number of days in a month. `month` is 1 to 12. */
export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

export function formatCalendarDate(date: CalendarDate): string {
  return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;
}

/**
 * Parses a `YYYY-MM-DD` date in the schema year range (F6). Throws `DATE_INVALID` for another
 * shape, a day that the month does not have (2027-02-29), or a year out of range.
 */
export function parseCalendarDate(text: string, what = 'date'): CalendarDate {
  const match = typeof text === 'string' ? DATE_PATTERN.exec(text) : null;
  if (match === null) {
    throw new RecurrenceError('DATE_INVALID', `${what} is not a date YYYY-MM-DD`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < MIN_YEAR || year > MAX_YEAR) {
    throw new RecurrenceError(
      'DATE_INVALID',
      `${what} ${text} is not in the years ${MIN_YEAR} to ${MAX_YEAR}`,
    );
  }
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new RecurrenceError('DATE_INVALID', `${what} ${text} is not a calendar date`);
  }
  return { year, month, day };
}

/** Day number of a calendar date: days since 1970-01-01. */
export function dayNumber(date: CalendarDate): number {
  return Date.UTC(date.year, date.month - 1, date.day) / MS_PER_DAY;
}

/** Calendar date of a day number. */
export function fromDayNumber(days: number): CalendarDate {
  const d = new Date(days * MS_PER_DAY);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** Adds a number of days (may be negative) to a `YYYY-MM-DD` date. */
export function addDays(date: string, days: number): string {
  return formatCalendarDate(fromDayNumber(dayNumber(parseCalendarDate(date)) + days));
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    if (typeof timeZone !== 'string' || !isKnownTimeZone(timeZone)) {
      throw new RecurrenceError('TIME_ZONE_UNKNOWN', `unknown time zone ${String(timeZone)}`);
    }
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * Local calendar date `YYYY-MM-DD` of an instant in an IANA time zone (D28, section 8.1).
 * `now` is a `Date` or epoch milliseconds; the caller passes the clock, so this stays pure.
 * Throws `TIME_ZONE_UNKNOWN` for a zone that `Intl` rejects and `DATE_INVALID` for an invalid
 * instant.
 */
export function localDate(timeZone: string, now: Date | number): string {
  const ms = typeof now === 'number' ? now : now instanceof Date ? now.getTime() : Number.NaN;
  if (!Number.isFinite(ms)) {
    throw new RecurrenceError('DATE_INVALID', 'now is not a valid instant');
  }
  const parts = formatterFor(timeZone).formatToParts(ms);
  const part = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  return formatCalendarDate({ year: part('year'), month: part('month'), day: part('day') });
}

/** Calendar date in UTC of an instant: rate providers' dates have no time zone. */
export function utcDate(now: Date | number): string {
  return new Date(now).toISOString().slice(0, 10);
}
