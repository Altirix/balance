import { buildEnvelope as envelopeAt, type EventAuthor as AuthorAt } from '@balance/core';

/** Who writes an event, from which device, and when (now when left out). */
export type EventAuthor = Omit<AuthorAt, 'now'> & { now?: Date };

/**
 * The fields every client event has, with a new event ID: core's envelope, stamped with this
 * device's clock unless the caller gives the time. The caller adds `type`, `entity_type` and
 * `payload` and checks the result with `ClientEvent.parse`.
 */
export function buildEnvelope(author: EventAuthor, entityId: string, baseVersion = 0) {
  return envelopeAt({ ...author, now: author.now ?? new Date() }, entityId, baseVersion);
}
