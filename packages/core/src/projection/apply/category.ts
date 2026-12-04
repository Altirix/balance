import type { Draft } from '../draft';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEventOf, CategoryRecord } from '../state';
import { current } from './common';

/** Custom category event types. */
export type CategoryEvent = AppliedEventOf<
  'category.created' | 'category.updated' | 'category.archived'
>;

/** Applies custom category events. Fixed-list categories are not entities in the log. */
export function applyCategoryEvent(state: Draft, event: CategoryEvent): void {
  if (event.type === 'category.created') {
    const record: CategoryRecord = { ...createdMeta(event), data: event.payload, archived: false };
    return putRecord(state, 'category', record, event.type);
  }
  const prev = current(state, 'category', event);
  const meta = touchedMeta(event);
  const record: CategoryRecord =
    event.type === 'category.updated'
      ? { ...prev, ...meta, data: event.payload }
      : { ...prev, ...meta, archived: true };
  return putRecord(state, 'category', record, event.type);
}
