import type { SummaryRange } from '@balance/core';
import type { RangeKey } from './constants';

/** Custom range text from the two date fields. An empty field is an open end. */
export interface CustomRange {
  readonly from: string;
  readonly to: string;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Last day of a month, as `YYYY-MM-DD`. Month is 1 to 12. */
function lastDayOf(year: number, month: number): string {
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;
}

function monthRange(year: number, month: number): SummaryRange {
  return { from: `${String(year).padStart(4, '0')}-${pad(month)}-01`, to: lastDayOf(year, month) };
}

/** The whole of one month, `YYYY-MM`: a month opened from By month (gap 86). */
export function rangeOfMonth(month: string): SummaryRange {
  return monthRange(Number(month.slice(0, 4)), Number(month.slice(5, 7)));
}

/**
 * Date range for a preset. `today` is a `YYYY-MM-DD` date in the group time zone, so "this month"
 * means the month of the group, not of the device.
 */
export function rangeFor(key: RangeKey, today: string, custom: CustomRange): SummaryRange {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  switch (key) {
    case 'thisMonth':
      return monthRange(year, month);
    case 'lastMonth':
      return month === 1 ? monthRange(year - 1, 12) : monthRange(year, month - 1);
    case 'thisYear':
      return { from: `${String(year).padStart(4, '0')}-01-01`, to: lastDayOf(year, 12) };
    case 'all':
      return { from: null, to: null };
    case 'custom':
      return {
        from: custom.from === '' ? null : custom.from,
        to: custom.to === '' ? null : custom.to,
      };
  }
}

/** True when both ends are set and the start is after the end. */
export function isBackwards(range: SummaryRange): boolean {
  return range.from !== null && range.to !== null && range.from > range.to;
}

/** "45.67%" for hundredths of a percent, using integer math only. */
export function formatPercent(hundredths: number): string {
  const whole = Math.floor(hundredths / 100);
  const rest = hundredths - whole * 100;
  return `${whole}.${pad(rest)}%`;
}

/** "Sep 2026" for a `YYYY-MM` month key. */
export function formatMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (y === undefined || m === undefined) return month;
  return new Intl.DateTimeFormat('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** "May" for a `YYYY-MM` month key: the month's full name, as in "€20.80 left in May". */
export function formatMonthName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (y === undefined || m === undefined) return month;
  return new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/** "Sep" for a `YYYY-MM` month key. */
export function formatMonthShort(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (y === undefined || m === undefined) return month;
  return new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}
