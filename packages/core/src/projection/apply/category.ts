import { isSeedCategory } from '@balance/schema';
import type { Draft } from '../draft';
import { ProjectionError } from '../errors';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEventOf, CategoryRecord } from '../state';
import { current } from './common';

/** Custom category event types. */
export type CategoryEvent = AppliedEventOf<
  'category.created' | 'category.updated' | 'category.archived'
>;

/**
 * Applies custom category events. Fixed-list categories are not entities in the log, and a custom
 * category never takes the ID of one (I25): every reader would then have to choose between them.
 */
export function applyCategoryEvent(state: Draft, event: CategoryEvent): void {
  if (event.type === 'category.created') {
    if (isSeedCategory(event.entity_id)) {
      throw new ProjectionError(
        'INVARIANT_VIOLATION',
        'I25 a custom category cannot take the ID of a default category',
        event.id,
        [
          {
            invariant: 'I25',
            message: 'a custom category cannot take the ID of a default category',
          },
        ],
      );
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
