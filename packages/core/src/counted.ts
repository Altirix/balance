import type { ExpenseRecord, ProjectionState } from './projection/state';
import { refundOriginal } from './refund/status';

/*
 * When an expense counts (claude/04-algorithms.md section 5.4). An expense dated after today is
 * upcoming: it is saved and listed, but balances, transfers, summaries and budgets leave it out
 * until its date. A linked refund never counts before the expense it gives money back for.
 */

declare const COUNTED: unique symbol;

/** The mark of a state that was asked which expenses count. It exists in the types only. */
export interface CountedMark {
  readonly [COUNTED]: true;
}

/**
 * The only state that balances, summaries and budgets can be worked out from. A plain
 * `ProjectionState` does not fit, so no screen, export or worker job can add up expenses without
 * saying which day it is: get one from `countedState`.
 */
export type CountedState = ProjectionState & CountedMark;

/** Gives the state its mark. Kept in this file: the two functions below are the ways to get one. */
function markCounted(state: ProjectionState): asserts state is CountedState {
  void state;
}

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
export function countedState(state: ProjectionState, today: string): CountedState {
  const all = Object.entries(state.expenses);
  const counted = all.filter(([, record]) => !isUpcoming(state, record, today));
  const result =
    counted.length === all.length ? state : { ...state, expenses: Object.fromEntries(counted) };
  markCounted(result);
  return result;
}

/**
 * The state with every expense counting, upcoming ones too. Only for checking a log against
 * itself (the balances written in a backup file). Never for an amount that a person reads.
 */
export function everyExpense(state: ProjectionState): CountedState {
  markCounted(state);
  return state;
}
