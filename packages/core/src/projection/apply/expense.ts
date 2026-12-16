import type { Draft } from '../draft';
import type { ExpenseCreatedPayload, ExpenseRateConfirmedPayload } from '@balance/schema';
import { CONFIRMED_RATE_SOURCE } from '../constants';
import { ProjectionError, throwIfViolations } from '../errors';
import { expenseMemberIds, validateExpenseInvariants } from '../invariants';
import { createdMeta, putRecord, touchedMeta } from '../records';
import {
  occurrenceKey,
  type AppliedEvent,
  type AppliedEventOf,
  type ExpenseRecord,
  type ProjectionState,
} from '../state';
import { baseCurrency, current, requireMembers } from './common';
import { checkConfirmationRateDate, confirmationApplies } from './rate';

/** Expense event types. */
export type ExpenseEvent = AppliedEventOf<
  | 'expense.created'
  | 'expense.updated'
  | 'expense.rate_confirmed'
  | 'expense.deleted'
  | 'expense.restored'
>;

/** Checks member references (I06) and money invariants of a full expense state. */
export function checkExpense(
  state: ProjectionState,
  data: ExpenseCreatedPayload,
  event: AppliedEvent,
): void {
  requireMembers(state, expenseMemberIds(data), event);
  const currency = baseCurrency(state);
  const options = currency === undefined ? {} : { baseCurrency: currency };
  throwIfViolations(validateExpenseInvariants(data, options), event.id);
}

function sameMembers(a: readonly { member_id: string }[], b: readonly { member_id: string }[]) {
  const ids = new Set(a.map((l) => l.member_id));
  return a.length === b.length && b.every((l) => ids.has(l.member_id));
}

/**
 * The occurrence key that an `expense.created` claims, or null when it names no recurring run.
 * Throws `INVARIANT_VIOLATION` (I13) when another expense already claimed it, as the server's
 * unique index does (data model section 2).
 */
function occurrenceClaim(state: ProjectionState, event: AppliedEventOf<'expense.created'>) {
  const { recurring_bill_id: billId, occurrence_date: date } = event.payload;
  if (billId === null || date === null) return null;
  const key = occurrenceKey(billId, date);
  const holder = Object.hasOwn(state.occurrences, key) ? state.occurrences[key] : undefined;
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
  return key;
}

/** Copy of `data` whose `rate_date` is `rateDate`, or without one when it is undefined. */
export function withRateDate<T extends { rate_date?: string | undefined }>(
  data: T,
  rateDate: string | undefined,
): T {
  const next = { ...data };
  delete next.rate_date;
  if (rateDate !== undefined) next.rate_date = rateDate;
  return next;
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
function confirmRate(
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
 * Applies expense events. `expense.updated` on a deleted expense changes the fields and keeps
 * `deleted` true (data model section 4). Delete and restore are idempotent.
 */
export function applyExpenseEvent(state: Draft, event: ExpenseEvent): void {
  if (event.type === 'expense.created') {
    const claim = occurrenceClaim(state, event);
    checkExpense(state, event.payload, event);
    const record: ExpenseRecord = { ...createdMeta(event), data: event.payload, deleted: false };
    if (claim !== null) state.claimOccurrence(claim, event.entity_id);
    return putRecord(state, 'expense', record, event.type);
  }
  const prev = current(state, 'expense', event);
  const meta = touchedMeta(event);
  let record: ExpenseRecord;
  switch (event.type) {
    case 'expense.updated':
      checkExpense(state, event.payload, event);
      record = { ...prev, ...meta, data: event.payload };
      break;
    case 'expense.rate_confirmed':
      record = { ...prev, ...meta, data: confirmRate(state, prev, event) };
      break;
    case 'expense.deleted':
      record = { ...prev, ...meta, deleted: true };
      break;
    case 'expense.restored':
      record = { ...prev, ...meta, deleted: false };
      break;
  }
  return putRecord(state, 'expense', record, event.type);
}
