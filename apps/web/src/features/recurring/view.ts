import {
  RecurrenceError,
  compareMemberIds,
  dueOccurrencesOn,
  nextOccurrences,
  type ExpenseRecord,
  type ProjectionState,
  type RecurringRecord,
} from '@balance/core';
import { MAX_RECURRING_CATCH_UP } from '@balance/schema';

/** Bills that are not deleted, by title (then ID, so the order is stable). */
export function liveBills(state: ProjectionState): RecurringRecord[] {
  return Object.values(state.recurring)
    .filter((b) => !b.deleted)
    .sort((a, b) => a.data.title.localeCompare(b.data.title) || compareMemberIds(a.id, b.id));
}

/**
 * The last run this device knows was posted: the latest `occurrence_date` among the local
 * expenses of the bill. Deleted expenses count, like the server: a run that was deleted does not
 * post again.
 */
export function lastPostedRun(state: ProjectionState, billId: string): string | null {
  let last: string | null = null;
  for (const expense of Object.values(state.expenses) as ExpenseRecord[]) {
    const { recurring_bill_id: bill, occurrence_date: date } = expense.data;
    if (bill === billId && date !== null && (last === null || date > last)) last = date;
  }
  return last;
}

export type BillStatus = 'active' | 'paused' | 'ended';

/** What the list shows about the schedule of one bill. */
export interface BillSchedule {
  status: BillStatus;
  /** Next run: a due run that waits for the worker, or the next future run. Null when none. */
  next: string | null;
  /** The next run and the two after it. Empty when paused or ended. */
  upcoming: string[];
  /** True when `next` is today or earlier: the worker adds it on its next tick. */
  due: boolean;
  /** Set when core cannot read the rule. The list shows no dates then. */
  broken: boolean;
}

/**
 * Status and next dates of a bill, computed on this device with no network. Same rules as the
 * worker (core `dueOccurrencesOn`): the first run after the last posted one and on or after
 * `resume_from`. Next is `due[0]` or else `nextDue`.
 */
export function billSchedule(
  state: ProjectionState,
  bill: RecurringRecord,
  today: string,
): BillSchedule {
  const lastPosted = lastPostedRun(state, bill.id);
  try {
    const result = dueOccurrencesOn({
      rule: bill.data,
      status: { paused: bill.paused, resumeFrom: bill.resumeFrom },
      lastPosted,
      today,
      limit: 1,
    });
    if (bill.paused) {
      return { status: 'paused', next: null, upcoming: [], due: false, broken: false };
    }
    const next = result.due[0] ?? result.nextDue;
    if (next === null)
      return { status: 'ended', next: null, upcoming: [], due: false, broken: false };
    const upcoming = [next, ...nextOccurrences(bill.data, next, 2)];
    return { status: 'active', next, upcoming, due: next <= today, broken: false };
  } catch (error) {
    if (!(error instanceof RecurrenceError)) throw error;
    return {
      status: bill.paused ? 'paused' : 'active',
      next: null,
      upcoming: [],
      due: false,
      broken: true,
    };
  }
}

/** How many runs the worker adds once the bill is saved, and whether the catch-up cap cuts it. */
export interface PastRuns {
  count: number;
  /** True when more than `MAX_RECURRING_CATCH_UP` runs are due. The rest follow later. */
  capped: boolean;
}

/**
 * Runs that are due today and not posted yet, counted with core. For a new bill with a first
 * date in the past this is the number of expenses that appear. The cap is the worker's cap.
 */
export function pastRuns(
  rule: Parameters<typeof dueOccurrencesOn>[0]['rule'],
  status: { paused: boolean; resumeFrom: string | null },
  lastPosted: string | null,
  today: string,
): PastRuns {
  const result = dueOccurrencesOn({
    rule,
    status,
    lastPosted,
    today,
    limit: MAX_RECURRING_CATCH_UP,
  });
  return { count: result.due.length, capped: result.truncated };
}

/**
 * The next three dates for the form preview: runs on or after `today`, after the last posted
 * run. Runs before today are in the past runs note, not here.
 */
export function previewDates(
  rule: Parameters<typeof dueOccurrencesOn>[0]['rule'],
  lastPosted: string | null,
  today: string,
): string[] {
  const all = nextOccurrences(rule, lastPosted, MAX_RECURRING_CATCH_UP);
  return all.filter((d) => d >= today).slice(0, 3);
}

/** The bill that made an expense, when it is a live bill. Null for a manual expense. */
export function billOfExpense(
  state: ProjectionState,
  expense: ExpenseRecord,
): { id: string; title: string | null } | null {
  const id = expense.data.recurring_bill_id;
  if (id === null) return null;
  const bill = state.recurring[id];
  return { id, title: bill !== undefined && !bill.deleted ? bill.data.title : null };
}
