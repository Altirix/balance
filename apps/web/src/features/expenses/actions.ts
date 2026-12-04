import { applyPending, type ExpenseRecord } from '@balance/core';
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

/** Check that the projection accepts the event on top of the current state, then queue it. */
async function queue(
  who: Who,
  build: (deviceId: string, current: ExpenseRecord | undefined) => ClientEvent,
  expenseId: string | undefined,
  db: BalanceDb,
): Promise<ClientEvent> {
  const [state, deviceId] = await Promise.all([loadState(who.groupId, db), getDeviceId(db)]);
  const current = expenseId === undefined ? undefined : state.expenses[expenseId];
  const event = build(deviceId, current);
  if (applyPending(state, [event]).failed.length > 0) {
    throw new ExpenseSaveError('The change does not fit the group state');
  }
  return saveEvent(event, db);
}

/** Save a new expense as `expense.created`. */
export function addExpense(
  who: Who,
  payload: ExpenseCreatedPayload,
  db: BalanceDb = getDb(),
  /** A fixed expense ID, for a form that already holds photos of the new expense (M3-10). */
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

/** Delete an expense with `expense.deleted`. */
export function deleteExpense(
  who: Who,
  expenseId: string,
  baseVersion: number,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  return queue(
    who,
    (deviceId) =>
      buildExpenseDeleted(
        { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
        expenseId,
        baseVersion,
      ),
    expenseId,
    db,
  );
}
