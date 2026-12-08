import type { EntityType } from '@balance/schema';
import { ProjectionError } from '../errors';
import { putRecord, touchedMeta } from '../records';
import type {
  AppliedEventOf,
  CategoryRecord,
  EntityRecord,
  ExpenseRecord,
  ProjectionState,
} from '../state';
import { checkParent } from './category';
import { current } from './common';
import { checkExpense, checkRefundRules } from './expense';

/** The `entity.rolled_back` event. */
export type EntityRollbackEvent = AppliedEventOf<'entity.rolled_back'>;

/**
 * Applies `entity.rolled_back` (D05). The payload holds only the target event ID, so the
 * content comes from the entity history in the state: the record after the target event.
 * The target must be an event of the same entity (I16). Any earlier version is allowed,
 * including the create version and the version a rollback made. The version increments.
 */
export function applyEntityRollback(
  state: ProjectionState,
  event: EntityRollbackEvent,
): ProjectionState {
  current(state, event.entity_type, event);
  const target = (state.history[event.entity_id] ?? []).find(
    (r) => r.direct && r.record.lastEventId === event.payload.target_event_id,
  );
  if (target === undefined) {
    throw new ProjectionError(
      'ROLLBACK_TARGET_INVALID',
      `event ${event.payload.target_event_id} is not an applied event of ${event.entity_id}`,
      event.id,
    );
  }
  const restored = { ...target.record, ...touchedMeta(event) } as EntityRecord;
  if (event.entity_type === 'expense') {
    // History is keyed by entity ID, so the target record is an expense record here.
    checkExpense(state, (restored as ExpenseRecord).data, event);
    const prev = current(state, 'expense', event);
    checkRefundRules(state, restored as ExpenseRecord, prev, event);
  }
  if (event.entity_type === 'category') {
    checkParent(state, event.entity_id, (restored as CategoryRecord).data, event);
  }
  return putRecord<EntityType>(state, event.entity_type, restored, event.type);
}
