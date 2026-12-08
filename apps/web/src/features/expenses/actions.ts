import {
  applyPending,
  liveRefunds,
  planRefund,
  type ExpenseRecord,
  type RefundRequest,
} from '@balance/core';
import { type ClientEvent, type ExpenseCreatedPayload } from '@balance/schema';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb } from '../../db/schema';
import { loadState } from '../../group/local';
import { buildExpenseCreated, buildExpenseDeleted, buildExpenseUpdated } from './events';
import { saveEvent } from './save';

export class ExpenseSaveError extends Error {}

interface Who {
  groupId: string;
  memberId: string;
}

type GroupState = Awaited<ReturnType<typeof loadState>>;

/**
 * Check that the projection accepts the events, in order, on top of the current state, then
 * queue them in that order. Nothing is queued when one does not fit.
 */
async function queueAll(
  who: Who,
  build: (deviceId: string, state: GroupState) => ClientEvent[],
  db: BalanceDb,
): Promise<ClientEvent[]> {
  const [state, deviceId] = await Promise.all([loadState(who.groupId, db), getDeviceId(db)]);
  const events = build(deviceId, state);
  if (applyPending(state, events).failed.length > 0) {
    throw new ExpenseSaveError('The change does not fit the group state');
  }
  const saved: ClientEvent[] = [];
  for (const event of events) saved.push(await saveEvent(event, db));
  return saved;
}

/** Check that the projection accepts the event on top of the current state, then queue it. */
async function queue(
  who: Who,
  build: (deviceId: string, current: ExpenseRecord | undefined) => ClientEvent,
  expenseId: string | undefined,
  db: BalanceDb,
): Promise<ClientEvent> {
  const [event] = await queueAll(
    who,
    (deviceId, state) => [
      build(deviceId, expenseId === undefined ? undefined : state.expenses[expenseId]),
    ],
    db,
  );
  return event as ClientEvent;
}

/** Save a new expense as `expense.created`. */
export function addExpense(
  who: Who,
  payload: ExpenseCreatedPayload,
  db: BalanceDb = getDb(),
  /** A fixed expense ID, for a form that already holds photos of the new expense. */
  expenseId?: string,
): Promise<ClientEvent> {
  return queue(
    who,
    (deviceId) =>
      buildExpenseCreated(
        { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
        payload,
        expenseId,
      ),
    undefined,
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
  return queue(
    who,
    (deviceId) =>
      buildExpenseUpdated(
        { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
        expenseId,
        baseVersion,
        payload,
      ),
    expenseId,
    db,
  );
}

/**
 * Delete an expense with `expense.deleted`. Its live refunds (D39) are deleted first, in the same
 * step: an expense with live refunds cannot be deleted on its own (I29).
 */
export async function deleteExpense(
  who: Who,
  expenseId: string,
  baseVersion: number,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  const events = await queueAll(
    who,
    (deviceId, state) => {
      const author = { groupId: who.groupId, deviceId, authorMemberId: who.memberId };
      return [
        ...liveRefunds(state, expenseId).map((r) => buildExpenseDeleted(author, r.id, r.version)),
        buildExpenseDeleted(author, expenseId, baseVersion),
      ];
    },
    db,
  );
  return events[events.length - 1] as ClientEvent;
}

/**
 * Save a refund of `expenseId` as a new `expense.created` linked to it (D39, I29). Core plans the
 * amounts from the state on the device, so the original is never changed.
 */
export async function refundExpense(
  who: Who,
  expenseId: string,
  request: RefundRequest,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  const [event] = await queueAll(
    who,
    (deviceId, state) => [
      buildExpenseCreated(
        { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
        planRefund(state, expenseId, request),
      ),
    ],
    db,
  );
  return event as ClientEvent;
}
