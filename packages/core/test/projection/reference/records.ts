import type { EntityType, EventType } from '@balance/schema';
import type {
  AppliedEvent,
  EntityRecord,
  ProjectionState,
  RecordByType,
  RecordMap,
  RecordMeta,
} from './state';

/** State key of the record map for each entity type except `group`. */
const COLLECTION_KEY = {
  member: 'members',
  expense: 'expenses',
  settlement: 'settlements',
  preset: 'presets',
  recurring: 'recurring',
  category: 'categories',
  attachment: 'attachments',
  batch: 'batches',
  budget: 'budgets',
  comment: 'comments',
} as const satisfies Record<Exclude<EntityType, 'group'>, keyof ProjectionState>;

const ENTITY_TYPES_IN_STATE = ['group', ...Object.keys(COLLECTION_KEY)] as readonly EntityType[];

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
  return map[id];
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

/** Stores a record and adds it to the entity history. Does not change `state`. */
export function putRecord<K extends EntityType>(
  state: ProjectionState,
  type: K,
  record: RecordByType[K],
  eventType: EventType,
  direct = true,
): ProjectionState {
  const history = state.history[record.id] ?? [];
  const next: ProjectionState = {
    ...state,
    history: {
      ...state.history,
      [record.id]: [...history, { eventType, direct, record: record as EntityRecord }],
    },
  };
  if (type === 'group') {
    return { ...next, group: record as RecordByType['group'] };
  }
  const key = COLLECTION_KEY[type as Exclude<EntityType, 'group'>];
  return { ...next, [key]: { ...state[key], [record.id]: record } };
}
