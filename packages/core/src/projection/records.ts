import type { EntityType } from '@balance/schema';
import type { AppliedEvent, ProjectionState, RecordByType, RecordMap, RecordMeta } from './state';

/** State key of the record map for each entity type except `group`. */
export const COLLECTION_KEY = {
  member: 'members',
  expense: 'expenses',
  settlement: 'settlements',
  preset: 'presets',
  recurring: 'recurring',
  category: 'categories',
  attachment: 'attachments',
  batch: 'batches',
  budget: 'budgets',
} as const satisfies Record<Exclude<EntityType, 'group'>, keyof ProjectionState>;

const ENTITY_TYPES_IN_STATE = ['group', ...Object.keys(COLLECTION_KEY)] as readonly EntityType[];

/**
 * `map[key]` when the map holds `key` as its own key, else undefined. Record maps are plain
 * objects keyed by IDs from events, so an ID such as `constructor` or `__proto__` must never
 * read the object prototype as a record.
 */
export function ownEntry<T>(map: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}

/**
 * True for `__proto__`: as a key of a plain object it would set the object's prototype, not
 * add an entry. No event may make a record, a history, or a staged batch under it.
 */
export function isPrototypeKey(id: string): boolean {
  return id === '__proto__';
}

/** Returns the record of one entity, or undefined. */
export function getRecord<K extends EntityType>(
  state: ProjectionState,
  type: K,
  id: string,
): RecordByType[K] | undefined {
  if (type === 'group') {
    const group = state.group;
    return (group !== null && group.id === id ? group : undefined) as RecordByType[K] | undefined;
  }
  const map = state[COLLECTION_KEY[type as Exclude<EntityType, 'group'>]] as RecordMap<
    RecordByType[K]
  >;
  return ownEntry(map, id);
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
