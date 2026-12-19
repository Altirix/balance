import { ownEntry } from '../../lookup';
import type { EntityType } from '@balance/schema';
import { ProjectionError } from '../errors';
import { getRecord } from '../records';
import type { AppliedEvent, ProjectionState, RecordByType } from '../state';

/** Returns the existing record of the event's entity. The dispatcher has checked that it exists. */
export function current<K extends EntityType>(
  state: ProjectionState,
  type: K,
  event: AppliedEvent,
): RecordByType[K] {
  const record = getRecord(state, type, event.entity_id);
  if (record === undefined) {
    throw new ProjectionError('UNKNOWN_ENTITY', `${type} ${event.entity_id} not found`, event.id);
  }
  return record;
}

/** Throws `UNKNOWN_REFERENCE` when a member ID is not a member of the group (I06). */
export function requireMembers(
  state: ProjectionState,
  ids: readonly string[],
  event: AppliedEvent,
): void {
  const missing = [...new Set(ids)].filter((id) => ownEntry(state.members, id) === undefined);
  if (missing.length > 0) {
    throw new ProjectionError(
      'UNKNOWN_REFERENCE',
      `unknown member ${missing.join(', ')}`,
      event.id,
    );
  }
}

/** Throws `UNKNOWN_REFERENCE` when an entity of `type` with `id` does not exist. */
export function requireEntity(
  state: ProjectionState,
  type: EntityType,
  id: string,
  event: AppliedEvent,
): void {
  if (getRecord(state, type, id) === undefined) {
    throw new ProjectionError('UNKNOWN_REFERENCE', `unknown ${type} ${id}`, event.id);
  }
}

/** Throws `ENTITY_DELETED` for a change that the docs do not allow on a deleted entity. */
export function rejectDeleted(deleted: boolean, event: AppliedEvent): void {
  if (deleted) {
    throw new ProjectionError(
      'ENTITY_DELETED',
      `${event.type} on deleted ${event.entity_id}`,
      event.id,
    );
  }
}

/** Base currency of the group, or undefined before `group.created`. */
export function baseCurrency(state: ProjectionState): string | undefined {
  return state.group?.data.base_currency;
}
