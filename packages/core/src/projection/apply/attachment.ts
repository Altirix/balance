import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEventOf, AttachmentRecord, ProjectionState } from '../state';
import { current, requireEntity } from './common';

/** Attachment event types. */
export type AttachmentEvent = AppliedEventOf<'attachment.added' | 'attachment.removed'>;

/** Applies attachment events. The owner expense or settlement must exist. */
export function applyAttachmentEvent(
  state: ProjectionState,
  event: AttachmentEvent,
): ProjectionState {
  if (event.type === 'attachment.added') {
    requireEntity(state, event.payload.owner_type, event.payload.owner_id, event);
    const record: AttachmentRecord = { ...createdMeta(event), data: event.payload, removed: false };
    return putRecord(state, 'attachment', record, event.type);
  }
  const prev = current(state, 'attachment', event);
  return putRecord(
    state,
    'attachment',
    { ...prev, ...touchedMeta(event), removed: true },
    event.type,
  );
}
