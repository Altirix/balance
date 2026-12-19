import { ownEntry } from '../../lookup';
import type { ExpenseCreatedPayload, ExpenseRateConfirmedPayload } from '@balance/schema';
import { applyItemAssignments } from '../../receipt/assign';
import { refundLinkViolations } from '../../refund/rules';
import type { Draft } from '../draft';
import { SplitError } from '../../split/errors';
import { CONFIRMED_RATE_SOURCE } from '../constants';
import { ProjectionError, throwIfViolations } from '../errors';
import {
  expenseMemberIds,
  validateExpenseInvariants,
  type ExpenseInvariantOptions,
  type KnownItemShareOutcome,
} from '../invariants';
import {
  occurrenceKey,
  type AppliedEvent,
  type AppliedEventOf,
  type ExpenseRecord,
  type ProjectionState,
} from '../state';

import { baseCurrency, requireMembers } from './common';
import { checkConfirmationRateDate, confirmationApplies, withRateDate } from './rate';

/** Checks member references (I06) and money invariants of a full expense state. */
export function checkExpense(
  state: ProjectionState,
  data: ExpenseCreatedPayload,
  event: AppliedEvent,
  itemOutcome?: KnownItemShareOutcome,
): void {
  requireMembers(state, expenseMemberIds(data), event);
  const currency = baseCurrency(state);
  const options: ExpenseInvariantOptions = {
    ...(currency === undefined ? {} : { baseCurrency: currency }),
    ...(itemOutcome === undefined ? {} : { itemOutcome }),
  };
  throwIfViolations(validateExpenseInvariants(data, options), event.id);
}

function sameMembers(a: readonly { member_id: string }[], b: readonly { member_id: string }[]) {
  const ids = new Set(a.map((l) => l.member_id));
  return a.length === b.length && b.every((l) => ids.has(l.member_id));
}

/**
 * Throws `INVARIANT_VIOLATION` (I13) when another expense already claimed the recurring run that
 * an `expense.created` names, as the server's unique index does (data model section 2).
 */
export function checkOccurrenceFree(
  state: ProjectionState,
  event: AppliedEventOf<'expense.created'>,
): void {
  const { recurring_bill_id: billId, occurrence_date: date } = event.payload;
  if (billId === null || date === null) return;
  const key = occurrenceKey(billId, date);
  const holder = ownEntry(state.occurrences, key);
  if (holder !== undefined) {
    throwIfViolations(
      [
        {
          invariant: 'I13',
          message: `recurring bill ${billId} already has expense ${holder} for ${date}`,
        },
      ],
      event.id,
    );
  }
}

function withBase<T extends { member_id: string; base_amount: number }>(
  lines: readonly T[],
  bases: ExpenseRateConfirmedPayload['payers'],
): T[] {
  const byMember = new Map<string, number>(bases.map((b) => [b.member_id, b.base_amount]));
  return lines.map((line) => {
    const base = byMember.get(line.member_id);
    return base === undefined ? line : { ...line, base_amount: base };
  });
}

/**
 * Applies `expense.rate_confirmed` (D13): only a provisional rate changes, and only from a
 * confirmation planned on the current version (`confirmationApplies`); a stale one changes
 * nothing. A current one must name a rate date in the window of the expense date and the same
 * lines as the expense.
 */
export function confirmExpenseRate(
  state: ProjectionState,
  prev: ExpenseRecord,
  event: AppliedEventOf<'expense.rate_confirmed'>,
): ExpenseCreatedPayload {
  if (!confirmationApplies(prev, event)) return prev.data;
  const { payload } = event;
  checkConfirmationRateDate(payload.rate_date, prev.data.expense_date, event);
  if (
    !sameMembers(prev.data.payers, payload.payers) ||
    !sameMembers(prev.data.shares, payload.shares)
  ) {
    throw new ProjectionError(
      'INVARIANT_VIOLATION',
      'rate confirmation lines do not match the expense lines',
      event.id,
    );
  }
  const data: ExpenseCreatedPayload = {
    ...withRateDate(prev.data, payload.rate_date),
    rate: payload.rate,
    rate_source: CONFIRMED_RATE_SOURCE,
    base_amount: payload.base_amount,
    payers: withBase(prev.data.payers, payload.payers),
    shares: withBase(prev.data.shares, payload.shares),
  };
  checkExpense(state, data, event);
  return data;
}

/**
 * Applies `expense.items_assigned`. Every member named must be a group member (I06).
 * Rows change single lines (`applyItemAssignments`), so taps on different lines or by different
 * members merge, and the last row by seq wins for one line and member. Shares are derived, never
 * read from the client, and the result passes the same checks as a full state. Rows for a line
 * that no longer exists, or on an expense that no longer uses the item split, change nothing.
 * On a deleted expense the lines change and the expense stays deleted, like `expense.updated`.
 * A split over `MAX_RECEIPT_ASSIGNEE_ENTRIES` is refused (RECEIPT_TOO_LARGE, M5 review, U1). The
 * receipt is broken down once for each event: the check reuses the outcome of the derive.
 */
export function assignItems(
  state: ProjectionState,
  prev: ExpenseRecord,
  event: AppliedEventOf<'expense.items_assigned'>,
): ExpenseCreatedPayload {
  const rows = event.payload.assignments;
  requireMembers(
    state,
    rows.map((r) => r.member_id),
    event,
  );
  let result;
  try {
    result = applyItemAssignments(prev.data, rows);
  } catch (error) {
    if (!(error instanceof SplitError)) throw error;
    throwIfViolations([{ invariant: 'SHARES_MATCH_SPLIT', message: error.message }], event.id);
    return prev.data;
  }
  if (result.data !== prev.data) {
    // The shares came from one breakdown of the new split; the check reuses it (M5 review, U1).
    const { split, amount } = result.data;
    const known = result.outcome === null ? undefined : { split, amount, outcome: result.outcome };
    checkExpense(state, result.data, event, known);
  }
  return result.data;
}

/** Throws `INVARIANT_VIOLATION` when the record breaks the refund link rules (I29). */
export function checkRefundLinks(
  state: Draft,
  next: ExpenseRecord,
  prev: ExpenseRecord | undefined,
  event: AppliedEvent,
): void {
  const violations = refundLinkViolations(state, next, prev, (id) => state.refundTally(id));
  throwIfViolations(violations, event.id);
}
