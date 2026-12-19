import type { SummaryRange } from '@balance/core';

// Dates of the Summary, the budgets and the export: `YYYY-MM-DD` ranges in the group time zone,
// `YYYY-MM` months, and their English labels. All maths is on UTC midnights.

export const RANGE_KEYS = ['thisMonth', 'lastMonth', 'thisYear', 'all', 'custom'] as const;
export type RangeKey = (typeof RANGE_KEYS)[number];

/** The two date fields of a custom range. An empty field is an open end. */
export interface CustomRange {
  readonly from: string;
  readonly to: string;
}

const DAY_MS = 86_400_000;

const timeOf = (date: string) => Date.parse(`${date.length === 7 ? `${date}-01` : date}T00:00:00Z`);

/** '' for no time, as while the group still loads. */
const isoOf = (time: number) =>
  Number.isNaN(time) ? '' : new Date(time).toISOString().slice(0, 10);

export function shiftMonth(month: string, by: number): string {
  const date = new Date(timeOf(month));
  return isoOf(date.setUTCMonth(date.getUTCMonth() + by)).slice(0, 7);
}

export function monthRange(month: string): SummaryRange {
  return { from: `${month}-01`, to: isoOf(timeOf(shiftMonth(month, 1)) - DAY_MS) };
}

/** The month a range covers exactly, first day to last; else null (a budget is monthly). */
export function wholeMonthOf({ from, to }: SummaryRange): string | null {
  if (from === null || to === null || !/^\d{4}-\d{2}-01$/.test(from)) return null;
  const month = from.slice(0, 7);
  return monthRange(month).to === to ? month : null;
}

/** `today` is in the group time zone, so "this month" is the group's. */
export function rangeFor(
  key: RangeKey,
  today: string,
  custom: CustomRange = { from: '', to: '' },
): SummaryRange {
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  switch (key) {
    case 'thisMonth':
      return monthRange(month);
    case 'lastMonth':
      return monthRange(shiftMonth(month, -1));
    case 'thisYear':
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    case 'all':
      return { from: null, to: null };
    case 'custom':
      return { from: custom.from || null, to: custom.to || null };
  }
}

export function isBackwards(range: SummaryRange): boolean {
  return range.from !== null && range.to !== null && range.from > range.to;
}

/** Days from `from` to `to`, both counted. */
export function daysIn(from: string, to: string): number {
  return Math.round((timeOf(to) - timeOf(from)) / DAY_MS) + 1;
}

export function addDays(date: string, days: number): string {
  return isoOf(timeOf(date) + days * DAY_MS);
}

/** "45.67%" for hundredths of a percent, with integer maths only. */
export function formatPercent(hundredths: number): string {
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}%`;
}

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
export const formatWeekday = dateFormat({ weekday: 'short' });

/** "8". */
export const dayOfMonth = (date: string) => String(Number(date.slice(8, 10)));
