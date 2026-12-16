import type { SummaryRange } from '@balance/core';
import { t } from '../../i18n';
import type { RangeKey } from './constants';
import { formatMonth, formatMonthName, rangeFor, rangeOfMonth } from './range';

/**
 * What the Summary shows (gaps 86, 95): a period from the control, a custom range, or a month,
 * week or day opened from it. Opened views stack, so Back returns to the one before.
 */
/** A period of the control that is not Custom. */
export type PresetKey = Exclude<RangeKey, 'custom' | 'lastMonth'>;

export type SummaryView =
  | { kind: 'preset'; key: PresetKey }
  | { kind: 'custom'; from: string; to: string }
  | { kind: 'month'; month: string }
  | { kind: 'week'; from: string; to: string }
  | { kind: 'day'; date: string };

/**
 * The layout of a view: `days` is the day grid (a month, or a custom range up to two months),
 * `months` the month bars (a year, all time, a longer custom range), `week` seven day bars, `day`
 * the day's expenses.
 */
export type ViewShape = 'days' | 'months' | 'week' | 'day';

/** A custom range up to this many days shows the day grid; a longer one shows months. */
export const CUSTOM_DAYS_MAX = 62;

const DAY_MS = 86_400_000;

/** Number of days from `from` to `to`, both counted. */
export function daysIn(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
}

export function rangeOfView(view: SummaryView, today: string): SummaryRange {
  switch (view.kind) {
    case 'preset':
      return rangeFor(view.key, today, { from: '', to: '' });
    case 'month':
      return rangeOfMonth(view.month);
    case 'day':
      return { from: view.date, to: view.date };
    default:
      return { from: view.from, to: view.to };
  }
}

export function shapeOf(view: SummaryView): ViewShape {
  switch (view.kind) {
    case 'preset':
      return view.key === 'thisMonth' ? 'days' : 'months';
    case 'custom':
      return daysIn(view.from, view.to) <= CUSTOM_DAYS_MAX ? 'days' : 'months';
    case 'month':
      return 'days';
    case 'week':
      return 'week';
    case 'day':
      return 'day';
  }
}

const dateFormat = (options: Intl.DateTimeFormatOptions) => (date: string) =>
  new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );
const dayMonth = dateFormat({ day: 'numeric', month: 'short' });
const dayMonthYear = dateFormat({ day: 'numeric', month: 'short', year: 'numeric' });

/** "1 – 7 Jun 2026", "29 Jun – 5 Jul 2026", "29 Dec 2025 – 4 Jan 2026". */
export function formatSpan(from: string, to: string): string {
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${dayMonthYear(from)} – ${dayMonthYear(to)}`;
  if (from.slice(0, 7) !== to.slice(0, 7)) return `${dayMonth(from)} – ${dayMonthYear(to)}`;
  return `${Number(from.slice(8, 10))} – ${dayMonthYear(to)}`;
}

/** "Mon 8 Jun 2026". */
const weekday = dateFormat({ weekday: 'short' });
export const formatDayFull = (date: string): string => `${weekday(date)} ${dayMonthYear(date)}`;

/** The view in the header pill: "Jun 2026", "2026", "All time", "1 – 7 Jun 2026", "Mon 8 Jun 2026". */
export function headerOf(view: SummaryView, today: string): string {
  switch (view.kind) {
    case 'preset': {
      const range = rangeOfView(view, today);
      if (view.key === 'all' || range.from === null) return t.summary.ranges.allTime;
      if (view.key === 'thisYear') return range.from.slice(0, 4);
      return formatMonth(range.from.slice(0, 7));
    }
    case 'month':
      return formatMonth(view.month);
    case 'day':
      return formatDayFull(view.date);
    default:
      return formatSpan(view.from, view.to);
  }
}

const monthShort = dateFormat({ month: 'short' });
const dayNumber = (date: string) => Number(date.slice(8, 10));

/** A span without its year: "1 – 7 Jun", "29 Jun – 5 Jul". */
function spanShort(from: string, to: string): string {
  if (from.slice(0, 7) === to.slice(0, 7)) return `${dayNumber(from)} – ${dayMonth(to)}`;
  return `${dayMonth(from)} – ${dayMonth(to)}`;
}

/** A step of the breadcrumb on an opened view (gap 98, C2): "2026", "Jun", "8 – 14 Jun", "Mon 8". */
export function crumbOf(view: SummaryView, today: string): string {
  switch (view.kind) {
    case 'preset': {
      const range = rangeOfView(view, today);
      if (view.key === 'all' || range.from === null) return t.summary.ranges.allTime;
      if (view.key === 'thisYear') return range.from.slice(0, 4);
      return monthShort(range.from);
    }
    case 'month':
      return monthShort(`${view.month}-01`);
    case 'day':
      return `${weekday(view.date)} ${dayNumber(view.date)}`;
    default:
      return spanShort(view.from, view.to);
  }
}

/**
 * The budgets that apply to a view (budgets are monthly, user 13 Dec): `months` times the monthly
 * budget, and the words that end the note. A month or a range inside one month: that month
 * ("this month", "in May"). This year: 12 months ("a year"). All time, a week, a day, or a range
 * over several months: none.
 */
export interface BudgetScope {
  period: string;
  months: number;
}

export function budgetScopeOf(view: SummaryView, today: string): BudgetScope | null {
  const b = t.summary.budget;
  if (view.kind === 'preset' && view.key === 'thisYear') return { period: b.aYear, months: 12 };
  if (view.kind === 'week' || view.kind === 'day') return null;
  const range = rangeOfView(view, today);
  if (range.from === null || range.to === null) return null;
  const month = range.from.slice(0, 7);
  if (range.to.slice(0, 7) !== month) return null;
  if (month === today.slice(0, 7)) return { period: b.thisMonth, months: 1 };
  return { period: b.inMonth(formatMonthName(month)), months: 1 };
}

/** The custom range a tap on Custom starts with: the 1st of this month to today. */
export function defaultCustom(today: string): SummaryView {
  return { kind: 'custom', from: `${today.slice(0, 7)}-01`, to: today };
}
