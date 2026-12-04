import { ClientEvent, type AttachmentAddedPayload } from '@balance/schema';
import { buildEnvelope, type EventAuthor } from '../../group/envelope';

/**
 * `attachment.added`: the file is on the server. `eventId` is made when the photo is picked, so a
 * crash between the upload and the outbox write makes the same event on the next run, never two.
 */
export function buildAttachmentAdded(
  author: EventAuthor,
  attachmentId: string,
  eventId: string,
  payload: AttachmentAddedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, attachmentId, 0),
    id: eventId,
    type: 'attachment.added',
    entity_type: 'attachment',
    payload,
  });
}

/** `attachment.removed`: the tombstone. The file stays on the server for a rollback. */
export function buildAttachmentRemoved(
  author: EventAuthor,
  attachmentId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, attachmentId, baseVersion),
    type: 'attachment.removed',
    entity_type: 'attachment',
    payload: {},
  });
}
