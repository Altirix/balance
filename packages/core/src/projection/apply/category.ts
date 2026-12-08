import { isSeedCategory } from '@balance/schema';
import { categoryParentProblem } from '../category-rules';
import type { Draft } from '../draft';
import { ProjectionError } from '../errors';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEvent, AppliedEventOf, CategoryRecord, ProjectionState } from '../state';
import { current } from './common';

/** Custom category event types. */
export type CategoryEvent = AppliedEventOf<
  'category.created' | 'category.updated' | 'category.archived'
>;

/**
 * Checks the parent of a custom category state (D37, I27): `UNKNOWN_REFERENCE` for a parent that
 * is not a category of the group, `INVARIANT_VIOLATION` I27 for itself as the parent, a parent that
 * is a sub-category, or a category with sub-categories that would become one. Used for
 * `category.created`, `category.updated`, and a rollback of a category.
 */
export function checkCategoryParent(
  state: ProjectionState,
  id: string,
  data: CategoryRecord['data'],
  event: AppliedEvent,
): void {
  const problem = categoryParentProblem(state, id, data.parent_id);
  if (problem === null) return;
  if (problem === 'unknown') {
    throw new ProjectionError('UNKNOWN_REFERENCE', `unknown category ${data.parent_id}`, event.id);
  }
  const message = `a sub-category has one top-level parent (${problem})`;
  throw new ProjectionError('INVARIANT_VIOLATION', `I27 ${message}`, event.id, [
    { invariant: 'I27', message },
  ]);
}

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
    checkCategoryParent(state, event.entity_id, event.payload, event);
    const record: CategoryRecord = { ...createdMeta(event), data: event.payload, archived: false };
    return putRecord(state, 'category', record, event.type);
  }
  const prev = current(state, 'category', event);
  if (event.type === 'category.updated') checkCategoryParent(state, prev.id, event.payload, event);
  const meta = touchedMeta(event);
  const record: CategoryRecord =
    event.type === 'category.updated'
      ? { ...prev, ...meta, data: event.payload }
      : { ...prev, ...meta, archived: true };
  return putRecord(state, 'category', record, event.type);
}
