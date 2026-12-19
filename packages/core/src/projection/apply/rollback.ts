import { ownEntry } from '../../lookup';
import { at } from '../../lookup';
import type { Draft } from '../draft';
import type { EntityType } from '@balance/schema';
import { ProjectionError } from '../errors';
import { touchedMeta } from '../records';
import type {
  AppliedEventOf,
  CategoryRecord,
  EntityRecord,
  ExpenseRecord,
  Revision,
} from '../state';
import { checkCategoryParent } from './entities';
import { current } from './common';
import { checkExpense, checkRefundLinks } from './expense';

/** The `entity.rolled_back` event. */
export type EntityRollbackEvent = AppliedEventOf<'entity.rolled_back'>;

interface TargetIndex {
  length: number;
  last: Revision | undefined;
  readonly byEvent: Map<string, Revision>;
}

/**
 * Direct revisions of one entity by event ID, keyed by the revision list object. Revision lists
 * only grow (a draft may also undo its own appends; the last element is checked), so a cached
 * index is extended with the new tail instead of being rebuilt: a fold with many rollbacks of a
 * long-lived entity stays linear. Same pattern as the staged counts in `stamp.ts`.
 */
const targetIndexes = new WeakMap<readonly Revision[], TargetIndex>();

/**
 * The revision that `eventId` made on the entity with these revisions, when it is a valid
 * rollback target: a direct revision (not one that a `batch.rolled_back` made). Amortised O(1).
 */
export function findRollbackTarget(
  revisions: readonly Revision[],
  eventId: string,
): Revision | undefined {
  let entry = targetIndexes.get(revisions);
  if (
    entry === undefined ||
    entry.length > revisions.length ||
    revisions[entry.length - 1] !== entry.last
  ) {
    entry = { length: 0, last: undefined, byEvent: new Map() };
    targetIndexes.set(revisions, entry);
  }
  for (let i = entry.length; i < revisions.length; i++) {
    const revision = at(revisions, i);
    if (revision.direct && !entry.byEvent.has(revision.record.lastEventId)) {
      entry.byEvent.set(revision.record.lastEventId, revision);
    }
  }
  entry.length = revisions.length;
  entry.last = revisions[revisions.length - 1];
  return entry.byEvent.get(eventId);
}

/**
 * Applies `entity.rolled_back` (D05). The payload holds only the target event ID, so the
 * content comes from the entity history in the state: the record after the target event.
 * The target must be an event of the same entity (I16). Any earlier version is allowed,
 * including the create version and the version a rollback made. The version increments.
 */
export function applyEntityRollback(state: Draft, event: EntityRollbackEvent): void {
  current(state, event.entity_type, event);
  const target = findRollbackTarget(
    ownEntry(state.history, event.entity_id) ?? [],
    event.payload.target_event_id,
  );
  if (target === undefined) {
    throw new ProjectionError(
      'ROLLBACK_TARGET_INVALID',
      `event ${event.payload.target_event_id} is not an applied event of ${event.entity_id}`,
      event.id,
    );
  }
  const restored: EntityRecord = { ...target.record, ...touchedMeta(event) };
  if (event.entity_type === 'expense') {
    // History is keyed by entity ID, so the target record is an expense record here.
    checkExpense(state, (restored as ExpenseRecord).data, event);
    checkRefundLinks(state, restored as ExpenseRecord, current(state, 'expense', event), event);
  }
  if (event.entity_type === 'category') {
    // An old state may name a parent that has become a sub-category, or this category may have
    // sub-categories now (I27).
    checkCategoryParent(state, event.entity_id, (restored as CategoryRecord).data, event);
  }
  return state.put<EntityType>(event.entity_type, restored, event.type);
}
