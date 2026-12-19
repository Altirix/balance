import { applyPending, liveRefunds, planRefund, type RefundRequest } from '@balance/core';
import { type ClientEvent, type ExpenseCreatedPayload } from '@balance/schema';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb } from '../../db/schema';
import { loadState } from '../../group/local';
import { buildExpenseCreated, buildExpenseDeleted, buildExpenseUpdated } from './events';
import { saveEvent } from './save';

class ExpenseSaveError extends Error {}

interface Who {
  groupId: string;
  memberId: string;
}

type GroupState = Awaited<ReturnType<typeof loadState>>;

/** The events of one change: `event` is the last one, the change itself. */
interface Change {
  before?: readonly ClientEvent[];
  event: ClientEvent;
}

/**
 * Check that the projection accepts the events, in order, on top of the current state, then
 * queue them in that order. Nothing is queued when one does not fit. Returns the last event.
 */
async function queueAll(
  who: Who,
  build: (deviceId: string, state: GroupState) => Change,
  db: BalanceDb,
): Promise<ClientEvent> {
  const [state, deviceId] = await Promise.all([loadState(who.groupId, db), getDeviceId(db)]);
  const { before = [], event } = build(deviceId, state);
  if (applyPending(state, [...before, event]).failed.length > 0) {
    throw new ExpenseSaveError('The change does not fit the group state');
  }
  for (const earlier of before) await saveEvent(earlier, db);
  return saveEvent(event, db);
}

/** Save a new expense as `expense.created`. */
export function addExpense(
  who: Who,
  payload: ExpenseCreatedPayload,
  db: BalanceDb = getDb(),
  /** A fixed expense ID, for a form that already holds photos of the new expense. */
  expenseId?: string,
): Promise<ClientEvent> {
  return queueAll(
    who,
    (deviceId) => ({
      event: buildExpenseCreated(
        { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
        payload,
        expenseId,
      ),
    }),
    db,
  );
}

/** Save an edit as `expense.updated`. `baseVersion` is the version the form opened with. */
export function updateExpense(
  who: Who,
  expenseId: string,
  baseVersion: number,
  payload: ExpenseCreatedPayload,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  return queueAll(
    who,
    (deviceId) => ({
      event: buildExpenseUpdated(
        { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
        expenseId,
        baseVersion,
        payload,
      ),
    }),
    db,
  );
}

/**
 * Delete an expense with `expense.deleted`. Its live refunds (D39) are deleted first, in the same
 * step: an expense with live refunds cannot be deleted on its own (I29).
 */
export function deleteExpense(
  who: Who,
  expenseId: string,
  baseVersion: number,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  return queueAll(
    who,
    (deviceId, state) => {
      const author = { groupId: who.groupId, deviceId, authorMemberId: who.memberId };
      return {
        before: liveRefunds(state, expenseId).map((r) =>
          buildExpenseDeleted(author, r.id, r.version),
        ),
        event: buildExpenseDeleted(author, expenseId, baseVersion),
      };
    },
    db,
  );
}

/**
 * Save a refund of `expenseId` as a new `expense.created` linked to it (D39, I29). Core plans the
 * amounts from the state on the device, so the original is never changed.
 */
export function refundExpense(
  who: Who,
  expenseId: string,
  request: RefundRequest,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  return queueAll(
    who,
    (deviceId, state) => ({
      event: buildExpenseCreated(
        { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
        planRefund(state, expenseId, request),
      ),
    }),
    db,
  );
}
