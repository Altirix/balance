import type { Draft } from '../draft';
import { createdMeta, touchedMeta } from '../records';
import type { AppliedEventOf, AttachmentRecord } from '../state';
import { current, requireEntity } from './common';

/** Attachment event types. */
export type AttachmentEvent = AppliedEventOf<'attachment.added' | 'attachment.removed'>;

/** Applies attachment events. The owner expense or settlement must exist. */
export function applyAttachmentEvent(state: Draft, event: AttachmentEvent): void {
  if (event.type === 'attachment.added') {
    requireEntity(state, event.payload.owner_type, event.payload.owner_id, event);
    const record: AttachmentRecord = { ...createdMeta(event), data: event.payload, removed: false };
    return state.put('attachment', record, event.type);
  }
  const prev = current(state, 'attachment', event);
  return state.put('attachment', { ...prev, ...touchedMeta(event), removed: true }, event.type);
}
