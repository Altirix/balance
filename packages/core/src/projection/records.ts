import { keysOf, ownEntry } from '../lookup';
import type { EntityType } from '@balance/schema';
import type { AppliedEvent, ProjectionState, RecordByType, RecordMeta } from './state';

/**
 * True for `__proto__`: as a key of a plain object it would set the object's prototype, not
 * add an entry. No event may make a record, a history, or a staged batch under it.
 */
export function isPrototypeKey(id: string): boolean {
  return id === '__proto__';
}

/** Reads the record of one entity, for each entity type. */
const RECORD_OF: {
  readonly [K in EntityType]: (state: ProjectionState, id: string) => RecordByType[K] | undefined;
} = {
  group: (state, id) => (state.group !== null && state.group.id === id ? state.group : undefined),
  member: (state, id) => ownEntry(state.members, id),
  expense: (state, id) => ownEntry(state.expenses, id),
  settlement: (state, id) => ownEntry(state.settlements, id),
  preset: (state, id) => ownEntry(state.presets, id),
  recurring: (state, id) => ownEntry(state.recurring, id),
  category: (state, id) => ownEntry(state.categories, id),
  attachment: (state, id) => ownEntry(state.attachments, id),
  batch: (state, id) => ownEntry(state.batches, id),
  budget: (state, id) => ownEntry(state.budgets, id),
};

/** Every entity type, the group first: the order `findEntityType` looks in. */
const ENTITY_TYPES_IN_STATE = keysOf(RECORD_OF);

/** Returns the record of one entity, or undefined. */
export function getRecord<K extends EntityType>(
  state: ProjectionState,
  type: K,
  id: string,
): RecordByType[K] | undefined {
  return RECORD_OF[type](state, id);
}

/** Returns the entity type that holds `id`, or undefined when no entity has it. */
export function findEntityType(state: ProjectionState, id: string): EntityType | undefined {
  return ENTITY_TYPES_IN_STATE.find((type) => getRecord(state, type, id) !== undefined);
}

/** Meta fields for a record that `event` creates. */
export function createdMeta(event: AppliedEvent): RecordMeta {
  return {
    id: event.entity_id,
    version: event.entity_version,
    lastSeq: event.seq,
    lastEventId: event.id,
    conflict: event.conflict,
    batchId: event.batch_id,
  };
}

/** Meta fields that `event` changes on an existing record. */
export function touchedMeta(
  event: AppliedEvent,
): Pick<RecordMeta, 'version' | 'lastSeq' | 'lastEventId' | 'conflict'> {
  return {
    version: event.entity_version,
    lastSeq: event.seq,
    lastEventId: event.id,
    conflict: event.conflict,
  };
}
