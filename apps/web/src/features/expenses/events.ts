import { ClientEvent, newId, type ExpenseCreatedPayload } from '@balance/schema';
import { EVENT_SCHEMA_VERSION } from '../../group/events';

/** Who writes the event, and when. */
export interface EventAuthor {
  groupId: string;
  deviceId: string;
  /** The member this device is. */
  memberId: string;
  now?: Date;
}

function envelope(author: EventAuthor, entityId: string, baseVersion: number) {
  return {
    id: newId(),
    group_id: author.groupId,
    entity_id: entityId,
    base_version: baseVersion,
    author_kind: 'member' as const,
    author_member_id: author.memberId,
    device_id: author.deviceId,
    batch_id: null,
    client_ts: (author.now ?? new Date()).toISOString(),
    schema_version: EVENT_SCHEMA_VERSION,
  };
}

/** `expense.created`: a new expense with a new entity ID. Base version is 0. */
export function buildExpenseCreated(
  author: EventAuthor,
  payload: ExpenseCreatedPayload,
  expenseId: string = newId(),
): ClientEvent {
  return ClientEvent.parse({
    ...envelope(author, expenseId, 0),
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
    ...envelope(author, expenseId, baseVersion),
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
    ...envelope(author, expenseId, baseVersion),
    type: 'expense.deleted',
    entity_type: 'expense',
    payload: {},
  });
}
