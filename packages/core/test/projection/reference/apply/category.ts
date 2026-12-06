import { isSeedCategory } from '@balance/schema';
import { ProjectionError } from '../errors';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEventOf, CategoryRecord, ProjectionState } from '../state';
import { current } from './common';

/** Custom category event types. */
export type CategoryEvent = AppliedEventOf<
  'category.created' | 'category.updated' | 'category.archived'
>;

/** Applies custom category events. Fixed-list categories are not entities in the log. */
export function applyCategoryEvent(state: ProjectionState, event: CategoryEvent): ProjectionState {
  if (event.type === 'category.created') {
    // I25: a default category's ID is never a custom category.
    if (isSeedCategory(event.entity_id)) {
      throw new ProjectionError('INVARIANT_VIOLATION', 'I25 seed category id', event.id, [
        { invariant: 'I25', message: 'seed category id' },
      ]);
    }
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
