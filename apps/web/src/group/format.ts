/*
 * Every date and time the app shows, in British English like the rest of its text. Calendar dates
 * (`YYYY-MM-DD`, or `YYYY-MM` for a month) have no time zone, so they are read and formatted as
 * UTC to avoid a day shift. Instants are shown in the zone a caller gives, or this device's.
 */

const LOCALE = 'en-GB';

/** UTC midnight of a `YYYY-MM-DD` date, or of the first day of a `YYYY-MM` month; NaN if neither. */
const calendarTime = (date: string) =>
  Date.parse(`${date.length === 7 ? `${date}-01` : date}T00:00:00Z`);

const DAY_MS = 86_400_000;

/** '' for a time that does not read, as for a date while the group still loads. */
const isoOf = (time: number) =>
  Number.isNaN(time) ? '' : new Date(time).toISOString().slice(0, 10);

/** `date` moved by `days` calendar days. */
export const addDays = (date: string, days: number) => isoOf(calendarTime(date) + days * DAY_MS);

/** A `YYYY-MM` month moved by `by` months. */
export function shiftMonth(month: string, by: number): string {
  const date = new Date(calendarTime(month));
  return isoOf(date.setUTCMonth(date.getUTCMonth() + by)).slice(0, 7);
}

/** Whole days from `older` to `newer`: negative when `older` is the later one. */
export function daysBetween(older: string, newer: string): number {
  return Math.round((calendarTime(newer) - calendarTime(older)) / DAY_MS);
}

const RELATIVE = new Intl.RelativeTimeFormat(LOCALE);

/** How far off a later date is, in its largest whole unit: "in 5 days", "in 2 weeks", "in 1 month". */
export function formatUntil(today: string, date: string): string {
  const [from, to] = [new Date(calendarTime(today)), new Date(calendarTime(date))];
  const months =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 +
    (to.getUTCMonth() - from.getUTCMonth()) -
    (to.getUTCDate() < from.getUTCDate() ? 1 : 0);
  if (months >= 12) return RELATIVE.format(Math.floor(months / 12), 'year');
  if (months >= 1) return RELATIVE.format(months, 'month');
  const days = daysBetween(today, date);
  return days >= 14 ? RELATIVE.format(Math.floor(days / 7), 'week') : RELATIVE.format(days, 'day');
}

/** A formatter of calendar dates; '' for a date that does not read. */
function calendarFormat(options: Intl.DateTimeFormatOptions): (date: string) => string {
  const format = new Intl.DateTimeFormat(LOCALE, { ...options, timeZone: 'UTC' });
  return (date) => {
    const time = calendarTime(date);
    return Number.isNaN(time) ? '' : format.format(time);
  };
}

/** "Sep 2026". */
export const formatMonth = calendarFormat({ month: 'short', year: 'numeric' });
/** "September 2026". */
export const formatMonthLong = calendarFormat({ month: 'long', year: 'numeric' });
/** "May", as in "€20.80 left in May". */
export const formatMonthName = calendarFormat({ month: 'long' });
export const formatMonthShort = calendarFormat({ month: 'short' });
/** "Mon 8 June". */
export const formatDayLong = calendarFormat({ weekday: 'short', day: 'numeric', month: 'long' });
/** "Mon 8 Jun". */
export const formatDayShort = calendarFormat({ weekday: 'short', day: 'numeric', month: 'short' });
/** "Mon 8". */
export const formatDayBrief = calendarFormat({ weekday: 'short', day: 'numeric' });
/** "8 Jun". */
export const formatDayMonth = calendarFormat({ day: 'numeric', month: 'short' });
/** "8 Jun 2026". */
export const formatDate = calendarFormat({ day: 'numeric', month: 'short', year: 'numeric' });
/** "8 June 2026". */
export const formatDateLong = calendarFormat({ dateStyle: 'long' });
/** "Mon". */
export const formatWeekday = calendarFormat({ weekday: 'short' });
/** "Monday". */
export const formatWeekdayName = calendarFormat({ weekday: 'long' });

/** "8". */
export const dayOfMonth = (date: string) => String(Number(date.slice(8, 10)));

/** "1 Sep", or "1 Sep 2025" in another year than `today`. A date that does not read stays as it is. */
export function formatShortDate(isoDate: string, today: string): string {
  return shortDate(isoDate, isoDate.slice(0, 4) !== today.slice(0, 4));
}

/** Dates of one list: when any is in another year than `today`, every one shows its year. */
export function shortDatesFor(
  isoDates: readonly string[],
  today: string,
): (isoDate: string) => string {
  const year = today.slice(0, 4);
  const withYear = isoDates.some((d) => d !== '' && d.slice(0, 4) !== year);
  return (isoDate) => shortDate(isoDate, withYear || isoDate.slice(0, 4) !== year);
}

function shortDate(isoDate: string, withYear: boolean): string {
  return (withYear ? formatDate : formatDayMonth)(isoDate) || isoDate;
}

/** "Tue 8 Dec", or "Tue 8 Dec 2025" in another year than `today` (never without it). */
export function formatDayHeading(isoDate: string, today?: string): string {
  const weekday = formatWeekday(isoDate);
  return weekday === '' ? isoDate : `${weekday} ${formatShortDate(isoDate, today ?? isoDate)}`;
}

// One formatter per time zone: making an `Intl.DateTimeFormat` costs far more than using one.
const CLOCK = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;
const DAY_PARTS = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
const zoned = new Map<string, Intl.DateTimeFormat>();

/** Throws for a time zone Intl does not know. */
function inZone(kind: 'clock' | 'day', timeZone: string): Intl.DateTimeFormat {
  const key = `${kind} ${timeZone}`;
  let format = zoned.get(key);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(LOCALE, {
      ...(kind === 'clock' ? CLOCK : DAY_PARTS),
      timeZone,
    });
    zoned.set(key, format);
  }
  return format;
}

/** "10:42" in `timeZone`; '' for an invalid timestamp. */
export function clockOf(iso: string, timeZone: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : inZone('clock', timeZone).format(at);
}

/** Calendar date `YYYY-MM-DD` of an instant in `timeZone`. Throws for an unknown zone. */
export function isoDateIn(timeZone: string, at: Date): string {
  const parts = inZone('day', timeZone).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** "7 Dec 2026, 18:00" in this device's zone (read at each call); '' for an invalid timestamp. */
export function formatDateTime(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  return at.toLocaleString(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
}

const NAME_LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/** "Ana", "Ana and Ben", "Ana, Ben and Chloe". */
export function joinNames(names: readonly string[]): string {
  return NAME_LIST.format(names);
}
