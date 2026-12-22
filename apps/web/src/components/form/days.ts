import type { ProjectionState } from '@balance/core';
import { MIN_YEAR } from '@balance/schema';
import { shiftDay } from '../../group/format';

// Days of the date sheets, as `YYYY-MM-DD` text.

/** The weeks of a month ("2026-06"), Monday first; the first and last run into the months around. */
export function monthWeeks(month: string): string[][] {
  const first = `${month}-01`;
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const days: string[] = [];
  let day = shiftDay(first, -lead);
  while (day < first || day.startsWith(month) || days.length % 7 !== 0) {
    days.push(day);
    day = shiftDay(day, 1);
  }
  return Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
}

/** The newest of `dates` before yesterday: the Date sheet's "last date used" chip. */
export function lastUsedDay(dates: Iterable<string>, today: string): string | null {
  const yesterday = shiftDay(today, -1);
  let best: string | null = null;
  for (const day of dates) {
    if (day < yesterday && (best === null || day > best)) best = day;
  }
  return best;
}

export function expenseDates(state: Pick<ProjectionState, 'expenses'>): string[] {
  return Object.values(state.expenses)
    .filter((e) => !e.deleted)
    .map((e) => e.data.expense_date);
}

/** Not before the schema's first year, not after today. */
export function isPickableDay(day: string, today: string): boolean {
  return day >= `${MIN_YEAR}-01-01` && day <= today;
}
