import { daysBetween, formatDayHeading } from '../../group/format';
import type { ExpenseRow } from '../../features/expenses/view';

/** Rows drawn first, and added by each "Show more". */
export const PAGE_SIZE = 50;
/** Wait after the last key press before the search runs, in milliseconds. */
export const SEARCH_DELAY_MS = 150;

export interface ListFilters {
  /** What was typed in the search; every filter is an operator in it (features/expenses/query). */
  query: string;
}

export const NO_FILTERS: ListFilters = { query: '' };

export function filtersActive(f: ListFilters): boolean {
  return f.query.trim() !== '';
}

/** Rows that the search keeps. `matches` reads the query (`features/expenses/query`). */
export function filterRows(
  rows: readonly ExpenseRow[],
  matches: (row: ExpenseRow) => boolean = () => true,
): ExpenseRow[] {
  return rows.filter(matches);
}

/** Sum of the group-currency amounts of the rows: refunds count as negative. Integer minor units. */
export function rowsTotal(rows: readonly ExpenseRow[]): number {
  let total = 0;
  for (const r of rows) total += r.baseAmount;
  return total;
}

/** One day of the list: a head with the day's total, then its rows (board Expenses, gap 61). */
export interface DayGroup {
  /** "2026-12-07". */
  date: string;
  rows: ExpenseRow[];
  /** Sum of the group-currency amounts of every row of the day in the source list. */
  total: number;
  /** True when one or more days with no expenses lie between this day and the newer one above. */
  gapBefore: boolean;
}

/**
 * Splits `shown` (already newest first) into days. A day's total covers every row of that day in
 * `all`, so a day cut by "Show more" still shows its full total. Integer sums. No month heads
 * (gap 61): a day of another year says its year.
 */
export function groupExpenseDays(
  shown: readonly ExpenseRow[],
  all: readonly ExpenseRow[],
): DayGroup[] {
  const dayTotals = new Map<string, number>();
  for (const r of all) dayTotals.set(r.date, (dayTotals.get(r.date) ?? 0) + r.baseAmount);
  const days: DayGroup[] = [];
  for (const r of shown) {
    let d = days[days.length - 1];
    if (d?.date !== r.date) {
      const gapBefore = d !== undefined && daysBetween(r.date, d.date) > 1;
      d = { date: r.date, rows: [], total: dayTotals.get(r.date) ?? 0, gapBefore };
      days.push(d);
    }
    d.rows.push(r);
  }
  return days;
}

/** "Tue 8 Dec" for "2026-12-08"; "Wed 5 Jun 2025" for a day of another year than `today`. */
export function dayLabel(date: string, today: string): string {
  return formatDayHeading(date, today);
}

/** What the list remembers while another screen is open, so Back finds it as it was. */
export interface ListMemory {
  groupId: string;
  y: number;
  limit: number;
  filters: ListFilters;
}

let memory: ListMemory | null = null;

export function rememberList(m: ListMemory | null): void {
  memory = m;
}

export function recalledList(groupId: string): ListMemory | null {
  return memory !== null && memory.groupId === groupId ? memory : null;
}

/** Router state that a screen sets on its link back to the list, so the list restores its place. */
export const RESTORE_LIST = { restoreList: true } as const;
