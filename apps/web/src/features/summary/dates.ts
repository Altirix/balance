import type { SummaryRange } from '@balance/core';

/*
 * Dates of the Summary, the budgets and the export: periods as `YYYY-MM-DD` ranges in the group
 * time zone, months as `YYYY-MM`, and their English labels. All math is on UTC midnights.
 */

/** Range presets, in display order. */
export const RANGE_KEYS = ['thisMonth', 'lastMonth', 'thisYear', 'all', 'custom'] as const;
export type RangeKey = (typeof RANGE_KEYS)[number];

/** Custom range text from the two date fields. An empty field is an open end. */
export interface CustomRange {
  readonly from: string;
  readonly to: string;
}

const DAY_MS = 86_400_000;

const timeOf = (date: string) => Date.parse(`${date.length === 7 ? `${date}-01` : date}T00:00:00Z`);

/** `YYYY-MM-DD` of a time; '' for no time, as while the group still loads. */
const isoOf = (time: number) =>
  Number.isNaN(time) ? '' : new Date(time).toISOString().slice(0, 10);

/** The month `by` months after `month` (negative for before). */
export function shiftMonth(month: string, by: number): string {
  const date = new Date(timeOf(month));
  return isoOf(date.setUTCMonth(date.getUTCMonth() + by)).slice(0, 7);
}

/** The whole calendar month `YYYY-MM`, from its first to its last day. */
export function monthRange(month: string): SummaryRange {
  return { from: `${month}-01`, to: isoOf(timeOf(shiftMonth(month, 1)) - DAY_MS) };
}

/** The month a range covers exactly, first day to last; else null (a budget is monthly). */
export function wholeMonthOf({ from, to }: SummaryRange): string | null {
  if (from === null || to === null || !/^\d{4}-\d{2}-01$/.test(from)) return null;
  const month = from.slice(0, 7);
  return monthRange(month).to === to ? month : null;
}

/** The range of a preset. `today` is in the group time zone, so "this month" is the group's. */
export function rangeFor(
  key: RangeKey,
  today: string,
  custom: CustomRange = { from: '', to: '' },
): SummaryRange {
  const month = today.slice(0, 7);
  switch (key) {
    case 'thisMonth':
      return monthRange(month);
    case 'lastMonth':
      return monthRange(shiftMonth(month, -1));
    case 'thisYear':
      return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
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

/** Number of days from `from` to `to`, both counted. */
export function daysIn(from: string, to: string): number {
  return Math.round((timeOf(to) - timeOf(from)) / DAY_MS) + 1;
}

/** The date `days` days after `date`. */
export function addDays(date: string, days: number): string {
  return isoOf(timeOf(date) + days * DAY_MS);
}

/** "45.67%" for hundredths of a percent, using integer math only. */
export function formatPercent(hundredths: number): string {
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}%`;
}

/** A formatter of `YYYY-MM-DD` dates or `YYYY-MM` months, in British English; '' for no date. */
function dateFormat(options: Intl.DateTimeFormatOptions): (date: string) => string {
  const format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
  return (date) => {
    const time = timeOf(date);
    return Number.isNaN(time) ? '' : format.format(time);
  };
}

/** "Sep 2026". */
export const formatMonth = dateFormat({ month: 'short', year: 'numeric' });
/** "May", as in "€20.80 left in May". */
export const formatMonthName = dateFormat({ month: 'long' });
/** "Sep". */
export const formatMonthShort = dateFormat({ month: 'short' });
/** "Mon 8 June". */
export const formatDayLong = dateFormat({ weekday: 'short', day: 'numeric', month: 'long' });
/** "Mon 8 Jun". */
export const formatDayShort = dateFormat({ weekday: 'short', day: 'numeric', month: 'short' });
/** "Mon 8". */
export const formatDayBrief = dateFormat({ weekday: 'short', day: 'numeric' });
/** "8 Jun". */
export const formatDayMonth = dateFormat({ day: 'numeric', month: 'short' });
/** "8 Jun 2026". */
export const formatDate = dateFormat({ day: 'numeric', month: 'short', year: 'numeric' });
/** "Mon". */
export const formatWeekday = dateFormat({ weekday: 'short' });

/** The day of the month, "8". */
export function dayOfMonth(date: string): string {
  return String(Number(date.slice(8, 10)));
}
