import type { ExpenseCreatedPayload, ExpenseRateConfirmedPayload } from '@balance/schema';
import { CONFIRMED_RATE_SOURCE } from '../constants';
import { ProjectionError, throwIfViolations } from '../errors';
import { expenseMemberIds, validateExpenseInvariants } from '../invariants';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEvent, AppliedEventOf, ExpenseRecord, ProjectionState } from '../state';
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

function withBase<T extends { member_id: string; base_amount: number }>(
  lines: readonly T[],
  bases: ExpenseRateConfirmedPayload['payers'],
): T[] {
  return lines.map((line) => {
    const base = bases.find((b) => b.member_id === line.member_id);
    return base === undefined ? line : { ...line, base_amount: base.base_amount };
  });
}

/** Applies `expense.rate_confirmed`: a current confirmation of a provisional rate (D13). */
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
  const rest = { ...prev.data };
  delete rest.rate_date;
  const data: ExpenseCreatedPayload = {
    ...rest,
    ...(payload.rate_date === undefined ? {} : { rate_date: payload.rate_date }),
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
export function applyExpenseEvent(state: ProjectionState, event: ExpenseEvent): ProjectionState {
  if (event.type === 'expense.created') {
    const { recurring_bill_id: billId, occurrence_date: date } = event.payload;
    const key = billId === null || date === null ? null : `${billId}:${date}`;
    const holder = key === null ? undefined : state.occurrences[key];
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
    checkExpense(state, event.payload, event);
    const record: ExpenseRecord = { ...createdMeta(event), data: event.payload, deleted: false };
    const next = putRecord(state, 'expense', record, event.type);
    if (key === null) return next;
    return { ...next, occurrences: { ...state.occurrences, [key]: event.entity_id } };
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
