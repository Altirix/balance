/**
 * Short date for a `YYYY-MM-DD` calendar date: "1 Sep", or "1 Sep 2025" in another year than
 * `today`. The date has no time zone, so it is formatted as UTC to avoid a day shift.
 */
export function formatShortDate(isoDate: string, today: string): string {
  return shortDate(isoDate, isoDate.slice(0, 4) !== today.slice(0, 4));
}

/**
 * Short dates shown together in one list (next dates, steps, payments, periods): when any of them
 * is in another year than `today`, every one shows its year, "19 Dec 2026, 19 Jan 2027", so a
 * date in this year does not look out of place next to the others.
 */
export function shortDatesFor(
  isoDates: readonly string[],
  today: string,
): (isoDate: string) => string {
  const year = today.slice(0, 4);
  const withYear = isoDates.some((d) => d !== '' && d.slice(0, 4) !== year);
  return (isoDate) => shortDate(isoDate, withYear || isoDate.slice(0, 4) !== year);
}

const SHORT_DATE = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const SHORT_DATE_YEAR = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const MONTH_YEAR = new Intl.DateTimeFormat('en-GB', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const NAME_LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

function shortDate(isoDate: string, withYear: boolean): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined) return isoDate;
  return (withYear ? SHORT_DATE_YEAR : SHORT_DATE).format(new Date(Date.UTC(y, m - 1, d)));
}

/** Month and year of a `YYYY-MM-DD` date: "Aug 2023". Formatted as UTC. */
export function formatMonthYear(isoDate: string): string {
  const at = Date.parse(isoDate);
  if (Number.isNaN(at)) return isoDate;
  return MONTH_YEAR.format(new Date(at));
}

/** Whole days from `older` to `newer`, both `YYYY-MM-DD`. */
export function daysBetween(older: string, newer: string): number {
  return Math.round((Date.parse(newer) - Date.parse(older)) / 86_400_000);
}

/**
 * Day heading for a `YYYY-MM-DD` date: "Tue 8 Dec", or "Tue 8 Dec 2025" in another year than
 * `today`. Without `today` the year never shows, as under a month heading. Formatted as UTC.
 */
export function formatDayHeading(isoDate: string, today?: string): string {
  const at = Date.parse(isoDate);
  if (Number.isNaN(at)) return isoDate;
  const weekday = WEEKDAY.format(new Date(at));
  return `${weekday} ${formatShortDate(isoDate, today ?? isoDate)}`;
}

/** "Ana", "Ana and Ben", "Ana, Ben and Chloe". */
export function joinNames(names: readonly string[]): string {
  return NAME_LIST.format(names);
}
