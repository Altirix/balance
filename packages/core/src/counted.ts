import type { ExpenseRecord, ProjectionState } from './projection/state';
import { refundOriginal } from './refund/status';

/*
 * When an expense counts (claude/04-algorithms.md section 5.4). An expense dated after today is
 * upcoming: it is saved and listed, but balances, transfers, summaries and budgets leave it out
 * until its date. A linked refund never counts before the expense it gives money back for.
 */

/** The date an expense starts to count: its own, or its original's when a refund's is later. */
export function countsFrom(state: ProjectionState, record: ExpenseRecord): string {
  const own = record.data.expense_date;
  const original = refundOriginal(state, record)?.data.expense_date ?? own;
  return original > own ? original : own;
}

/** True while an expense waits for its date. `today` is the local date in the group time zone. */
export function isUpcoming(state: ProjectionState, record: ExpenseRecord, today: string): boolean {
  return countsFrom(state, record) > today;
}

/** The state without its upcoming expenses, or the same object when it has none. */
export function countedState(state: ProjectionState, today: string): ProjectionState {
  const all = Object.entries(state.expenses);
  const counted = all.filter(([, record]) => !isUpcoming(state, record, today));
  return counted.length === all.length
    ? state
    : { ...state, expenses: Object.fromEntries(counted) };
}
