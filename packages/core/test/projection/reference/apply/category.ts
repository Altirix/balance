import { DEFAULT_CATEGORIES, SEED_CATEGORIES, isSeedCategory } from '@balance/schema';
import { ProjectionError } from '../errors';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEvent, AppliedEventOf, CategoryRecord, ProjectionState } from '../state';
import { current } from './common';

/** Custom category event types. */
export type CategoryEvent = AppliedEventOf<
  'category.created' | 'category.updated' | 'category.archived'
>;

function i27(event: AppliedEvent, message: string): ProjectionError {
  return new ProjectionError('INVARIANT_VIOLATION', `I27 ${message}`, event.id, [
    { invariant: 'I27', message },
  ]);
}

/**
 * I27, written out plainly: a custom category's parent is not itself, is a top-level default
 * category or a custom category of the group (else an unknown reference) that has no parent, and
 * a category that is the parent of another (archived ones too) has no parent.
 */
export function checkParent(
  state: ProjectionState,
  id: string,
  data: CategoryRecord['data'],
  event: AppliedEvent,
): void {
  const parent = data.parent_id;
  if (parent === undefined) return;
  if (parent === id) throw i27(event, 'self');
  const seed = SEED_CATEGORIES.find((c) => c.entityId === parent || c.id === parent);
  if (seed !== undefined) {
    if (!DEFAULT_CATEGORIES.some((c) => c.id === seed.id)) throw i27(event, 'parent is a sub');
  } else {
    const custom = Object.entries(state.categories).find(([key]) => key === parent)?.[1];
    if (custom === undefined) {
      throw new ProjectionError('UNKNOWN_REFERENCE', `unknown category ${parent}`, event.id);
    }
    if (custom.data.parent_id !== undefined) throw i27(event, 'parent is a sub');
  }
  for (const other of Object.values(state.categories)) {
    if (other.data.parent_id === id) throw i27(event, 'has sub-categories');
  }
}

/** Applies custom category events. Fixed-list categories are not entities in the log. */
export function applyCategoryEvent(state: ProjectionState, event: CategoryEvent): ProjectionState {
  if (event.type === 'category.created') {
    // I25: a default category's ID is never a custom category.
    if (isSeedCategory(event.entity_id)) {
      throw new ProjectionError('INVARIANT_VIOLATION', 'I25 seed category id', event.id, [
        { invariant: 'I25', message: 'seed category id' },
      ]);
    }
    checkParent(state, event.entity_id, event.payload, event);
    const record: CategoryRecord = { ...createdMeta(event), data: event.payload, archived: false };
    return putRecord(state, 'category', record, event.type);
  }
  const prev = current(state, 'category', event);
  if (event.type === 'category.updated') checkParent(state, prev.id, event.payload, event);
  const meta = touchedMeta(event);
  const record: CategoryRecord =
    event.type === 'category.updated'
      ? { ...prev, ...meta, data: event.payload }
      : { ...prev, ...meta, archived: true };
  return putRecord(state, 'category', record, event.type);
}
