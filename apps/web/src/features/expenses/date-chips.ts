import type { ProjectionState } from '@balance/core';
import { MIN_YEAR } from '@balance/schema';
import { addDays } from './query/values';

/*
 * The quick picks of the form's Date sheet (board AddExpenseDate): Today, Yesterday, and the
 * last date used, which is the newest expense date before yesterday (for adding a few expenses
 * of the same past day one after the other).
 */

/** The newest of `dates` that is before yesterday, or null. */
export function lastUsedDay(dates: Iterable<string>, today: string): string | null {
  const yesterday = addDays(today, -1);
  let best: string | null = null;
  for (const day of dates) {
    if (day < yesterday && (best === null || day > best)) best = day;
  }
  return best;
}

/** Whole days from `day` to `today`: 0 today, 1 yesterday, negative for a future day. */
export function daysAgo(day: string, today: string): number {
  const ms = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

/** The dates of the group's expenses that are not deleted. */
export function expenseDates(state: ProjectionState): string[] {
  return Object.values(state.expenses)
    .filter((e) => !e.deleted)
    .map((e) => e.data.expense_date);
}

/** Can the form's sheet pick this day: not before the schema's first year, not after today. */
export function isPickableDay(day: string, today: string): boolean {
  return day >= `${MIN_YEAR}-01-01` && day <= today;
}
