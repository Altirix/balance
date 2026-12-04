import { ClientEvent, newId, type ExpenseCreatedPayload } from '@balance/schema';
import { buildEnvelope, type EventAuthor } from '../../group/envelope';

/** `expense.created`: a new expense with a new entity ID. Base version is 0. */
export function buildExpenseCreated(
  author: EventAuthor,
  payload: ExpenseCreatedPayload,
  expenseId: string = newId(),
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, expenseId, 0),
    type: 'expense.created',
    entity_type: 'expense',
    payload,
  });
}

/** `expense.updated`: full new state. `baseVersion` is the version the edit started from (D07). */
export function buildExpenseUpdated(
  author: EventAuthor,
  expenseId: string,
  baseVersion: number,
  payload: ExpenseCreatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, expenseId, baseVersion),
    type: 'expense.updated',
    entity_type: 'expense',
    payload,
  });
}

/** `expense.deleted`: the tombstone. Rollback can restore it (D05). */
export function buildExpenseDeleted(
  author: EventAuthor,
  expenseId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, expenseId, baseVersion),
    type: 'expense.deleted',
    entity_type: 'expense',
    payload: {},
  });
}
