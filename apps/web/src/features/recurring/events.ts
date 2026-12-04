import { ClientEvent, type RecurringCreatedPayload } from '@balance/schema';
import { buildEnvelope, type EventAuthor } from '../../group/envelope';

/** `recurring.created`: a new bill with a new entity ID. Base version is 0. */
export function buildRecurringCreated(
  author: EventAuthor,
  billId: string,
  payload: RecurringCreatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, billId, 0),
    type: 'recurring.created',
    entity_type: 'recurring',
    payload,
  });
}

/** `recurring.updated`: the full new state. `baseVersion` is the version the edit started from. */
export function buildRecurringUpdated(
  author: EventAuthor,
  billId: string,
  baseVersion: number,
  payload: RecurringCreatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, billId, baseVersion),
    type: 'recurring.updated',
    entity_type: 'recurring',
    payload,
  });
}

/** `recurring.paused`: no payload. The worker posts nothing while the bill is paused. */
export function buildRecurringPaused(
  author: EventAuthor,
  billId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, billId, baseVersion),
    type: 'recurring.paused',
    entity_type: 'recurring',
    payload: {},
  });
}

/** `recurring.resumed`: runs before `resumeFrom` never post. */
export function buildRecurringResumed(
  author: EventAuthor,
  billId: string,
  baseVersion: number,
  resumeFrom: string,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, billId, baseVersion),
    type: 'recurring.resumed',
    entity_type: 'recurring',
    payload: { resume_from: resumeFrom },
  });
}

/** `recurring.deleted`: the tombstone. Expenses that the bill posted stay. */
export function buildRecurringDeleted(
  author: EventAuthor,
  billId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, billId, baseVersion),
    type: 'recurring.deleted',
    entity_type: 'recurring',
    payload: {},
  });
}
