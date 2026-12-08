import type { ExpenseCreatedPayload, ExpenseRateConfirmedPayload } from '@balance/schema';
import { allocateBaseLines } from '../../../../src/fx/lines';
import { computeShares } from '../../../../src/split/compute';
import { SplitError } from '../../../../src/split/errors';
import { CONFIRMED_RATE_SOURCE } from '../constants';
import { ProjectionError, throwIfViolations } from '../errors';
import {
  expenseMemberIds,
  isOpenReceipt,
  splitMemberIds,
  validateExpenseInvariants,
} from '../invariants';
import { referenceReceipt } from '../item-split';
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
  | 'expense.items_assigned'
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
 * Applies `expense.items_assigned`, written out plainly: each row sets one member weight
 * on one line (0 removes, a new member goes last), rows for missing lines are skipped, display
 * rows get the new member list, and shares are payer lines for an open receipt, else
 * `computeShares` with base amounts allocated from the stored base amount.
 */
function assignItems(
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
  const data = prev.data;
  if (data.split.method !== 'item') return data;
  let items = data.split.inputs.items;
  const touched = new Set<string>();
  for (const row of rows) {
    const line = items.find((l) => l.item_id === row.item_id);
    if (line === undefined) continue;
    const has = line.assignees.find((a) => a.member_id === row.member_id);
    let assignees = line.assignees;
    if (row.weight === 0 && has !== undefined) {
      assignees = line.assignees.filter((a) => a.member_id !== row.member_id);
    } else if (row.weight > 0 && has === undefined) {
      assignees = [...line.assignees, { member_id: row.member_id, weight: row.weight }];
    } else if (row.weight > 0 && has !== undefined && has.weight !== row.weight) {
      assignees = line.assignees.map((a) =>
        a.member_id === row.member_id ? { ...a, weight: row.weight } : a,
      );
    } else {
      continue;
    }
    touched.add(row.item_id);
    items = items.map((l) => (l.item_id === row.item_id ? { ...l, assignees } : l));
  }
  if (touched.size === 0) return data;
  const split = { method: 'item' as const, inputs: { ...data.split.inputs, items } };
  let shares: ExpenseCreatedPayload['shares'];
  if (isOpenReceipt(split)) {
    shares = data.payers.map((p) => ({ ...p }));
  } else {
    try {
      // `computeShares` only tells whether the split is valid; the amounts are the reference's.
      computeShares(data.amount, split, { memberIds: splitMemberIds(split) });
      const lines = referenceReceipt(split.inputs).shares;
      shares = allocateBaseLines(data.amount, data.base_amount, lines) as typeof data.shares;
    } catch (error) {
      if (!(error instanceof SplitError)) throw error;
      throwIfViolations([{ invariant: 'SHARES_MATCH_SPLIT', message: error.message }], event.id);
      return data;
    }
  }
  const display = data.items.map((row) => {
    const line = items.find((l) => l.item_id === row.id);
    if (row.kind !== 'item' || line === undefined || !touched.has(row.id)) return row;
    return { ...row, assignee_ids: line.assignees.map((a) => a.member_id) };
  });
  const next: ExpenseCreatedPayload = { ...data, split, shares, items: display };
  checkExpense(state, next, event);
  return next;
}

/**
 * I29 written out plainly: every rule scans all expenses of the state instead of reading the
 * refund index. `next` is the record the event stores, `prev` the one it replaces.
 */
export function checkRefundRules(
  state: ProjectionState,
  next: ExpenseRecord,
  prev: ExpenseRecord | undefined,
  event: AppliedEvent,
): void {
  const fail = (message: string) => throwIfViolations([{ invariant: 'I29', message }], event.id);
  if (prev !== undefined && prev.data.refund_of !== next.data.refund_of) {
    return fail('a refund link never changes');
  }
  const liveOf = (id: string) => {
    const others = Object.values(state.expenses).filter(
      (e) => e.id !== next.id && e.data.refund_of === id && !e.deleted,
    );
    return next.data.refund_of === id && !next.deleted ? [...others, next] : others;
  };
  const caps = (original: ExpenseRecord, refunds: ExpenseRecord[]) => {
    if (refunds.some((r) => r.data.currency !== original.data.currency)) {
      return fail('a refund in another currency');
    }
    let total = 0;
    for (const r of refunds) total -= r.data.amount;
    if (total > original.data.amount) return fail('refunds above the amount');
    for (const member of new Set(refunds.flatMap((r) => r.data.shares.map((s) => s.member_id)))) {
      let back = 0;
      for (const r of refunds) {
        for (const s of r.data.shares) if (s.member_id === member) back -= s.amount;
      }
      const share = original.data.shares.find((s) => s.member_id === member)?.amount ?? 0;
      if (back > share) return fail('a member gets back more than the share');
    }
  };
  const link = next.data.refund_of;
  if (link !== undefined) {
    if (next.deleted) return;
    const original = link === next.id ? undefined : state.expenses[link];
    if (original === undefined || original.deleted) return fail('the refunded expense is gone');
    if (original.data.refund_of !== undefined || original.data.amount < 1) {
      return fail('a refund of a refund');
    }
    return caps(original, liveOf(link));
  }
  const refunds = liveOf(next.id);
  if (refunds.length === 0) return;
  if (next.deleted || next.data.amount < 1) return fail('an expense with refunds must stay');
  caps(next, refunds);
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
    checkRefundRules(state, record, undefined, event);
    let next = putRecord(state, 'expense', record, event.type);
    const link = event.payload.refund_of;
    if (link !== undefined) {
      const refunds = { ...next.refunds, [link]: [...(next.refunds[link] ?? []), event.entity_id] };
      next = { ...next, refunds };
    }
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
    case 'expense.items_assigned':
      record = { ...prev, ...meta, data: assignItems(state, prev, event) };
      break;
  }
  checkRefundRules(state, record, prev, event);
  return putRecord(state, 'expense', record, event.type);
}
