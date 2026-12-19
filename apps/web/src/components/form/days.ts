import type { ProjectionState } from '@balance/core';
import { MIN_YEAR } from '@balance/schema';

// Day arithmetic of the date sheets, on `YYYY-MM-DD` text read as UTC days.

const pad2 = (n: number) => String(n).padStart(2, '0');

export function addDays(day: string, days: number): string {
  const [y = 1970, m = 1, d = 1] = day.split('-').map(Number);
  const at = new Date(Date.UTC(y, m - 1, d + days));
  return `${String(at.getUTCFullYear()).padStart(4, '0')}-${pad2(at.getUTCMonth() + 1)}-${pad2(at.getUTCDate())}`;
}

/** The month shown, as "2026-06", moved by some months. */
export function movedMonth(month: string, by: number): string {
  const at = new Date(`${month}-01T00:00:00Z`);
  at.setUTCMonth(at.getUTCMonth() + by);
  return at.toISOString().slice(0, 7);
}

/** The weeks of a month ("2026-06"), Monday first; the first and last run into the months around. */
export function monthWeeks(month: string): string[][] {
  const first = `${month}-01`;
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const days: string[] = [];
  let day = addDays(first, -lead);
  while (day < first || day.startsWith(month) || days.length % 7 !== 0) {
    days.push(day);
    day = addDays(day, 1);
  }
  return Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
}

/** The newest of `dates` before yesterday: the Date sheet's "last date used" chip. */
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

export function expenseDates(state: Pick<ProjectionState, 'expenses'>): string[] {
  return Object.values(state.expenses)
    .filter((e) => !e.deleted)
    .map((e) => e.data.expense_date);
}

/** Not before the schema's first year, not after today. */
export function isPickableDay(day: string, today: string): boolean {
  return day >= `${MIN_YEAR}-01-01` && day <= today;
}
