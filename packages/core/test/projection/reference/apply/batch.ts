import { MAX_IMPORT_BATCH_EVENTS, type EntityType, type EventType } from '@balance/schema';
import { IMPORT_ROLLBACK_REASON } from '../constants';
import { ProjectionError } from '../errors';
import { createdMeta, getRecord, putRecord, touchedMeta } from '../records';
import type {
  AppliedEvent,
  AppliedEventOf,
  BatchRecord,
  EntityRef,
  ProjectionState,
  RecordByType,
} from '../state';
import { current } from './common';

/** Applies one event without staging. Passed in to avoid an import cycle with the dispatcher. */
export type ApplyDirect = (state: ProjectionState, event: AppliedEvent) => ProjectionState;

/** Event types that create an entity. */
export const CREATE_EVENT_TYPES: ReadonlySet<EventType> = new Set<EventType>([
  'group.created',
  'member.added',
  'expense.created',
  'settlement.created',
  'preset.created',
  'recurring.created',
  'category.created',
  'attachment.added',
  'comment.added',
  'import.committed',
]);

/** True for an event that belongs to an import batch and waits for `import.committed`. */
export function isBatchMemberEvent(event: {
  readonly type: EventType;
  readonly batch_id: string | null;
}): event is { type: EventType; batch_id: string } {
  return (
    event.batch_id !== null &&
    event.type !== 'import.committed' &&
    event.type !== 'batch.rolled_back'
  );
}

/** Event types that a batch may hold: create events, except the group and the commit (D30). */
const BATCH_EVENT_TYPES: ReadonlySet<EventType> = new Set<EventType>(
  [...CREATE_EVENT_TYPES].filter((t) => t !== 'group.created' && t !== 'import.committed'),
);

function sameSender(a: AppliedEvent, b: AppliedEvent): boolean {
  return (
    a.device_id === b.device_id &&
    a.author_kind === b.author_kind &&
    a.author_member_id === b.author_member_id
  );
}

/**
 * Stages a batch event. The projection ignores a batch without `import.committed`
 * (data model section 4). A closed batch takes no event; a batch holds create events only, from
 * one author and device, and at most `MAX_IMPORT_BATCH_EVENTS` of them.
 */
export function stageBatchEvent(state: ProjectionState, event: AppliedEvent): ProjectionState {
  const batchId = event.batch_id;
  if (batchId === null) return state;
  if (state.batches[batchId] !== undefined) {
    throw new ProjectionError('BATCH_INVALID', `batch ${batchId} is closed`, event.id);
  }
  if (!BATCH_EVENT_TYPES.has(event.type)) {
    throw new ProjectionError('BATCH_INVALID', `a batch cannot hold ${event.type}`, event.id);
  }
  const staged = state.stagedBatches[batchId] ?? [];
  const first = staged[0];
  if (first !== undefined && !sameSender(first, event)) {
    throw new ProjectionError('BATCH_INVALID', 'mixed author or device in a batch', event.id);
  }
  if (staged.length >= MAX_IMPORT_BATCH_EVENTS) {
    throw new ProjectionError('BATCH_SIZE_LIMIT', 'batch too large', event.id);
  }
  return { ...state, stagedBatches: { ...state.stagedBatches, [batchId]: [...staged, event] } };
}

function withoutStaged(state: ProjectionState, batchId: string): ProjectionState {
  const stagedBatches = Object.fromEntries(
    Object.entries(state.stagedBatches).filter(([id]) => id !== batchId),
  );
  return { ...state, stagedBatches };
}

/** Applies `import.committed`: applies the staged batch events in order, then adds the batch. */
export function commitBatch(
  state: ProjectionState,
  event: AppliedEventOf<'import.committed'>,
  applyDirect: ApplyDirect,
): ProjectionState {
  const batchId = event.entity_id;
  if (event.batch_id !== null && event.batch_id !== batchId) {
    throw new ProjectionError('BATCH_INVALID', 'batch_id differs from the batch entity', event.id);
  }
  const staged = state.stagedBatches[batchId] ?? [];
  if (staged.length !== event.payload.event_count) {
    throw new ProjectionError(
      'BATCH_INVALID',
      `event_count ${event.payload.event_count} but ${staged.length} batch events`,
      event.id,
    );
  }
  const first = staged[0];
  if (first !== undefined && !sameSender(first, event)) {
    throw new ProjectionError('BATCH_INVALID', 'commit from another author or device', event.id);
  }
  let next: ProjectionState = withoutStaged(state, batchId);
  const entities: EntityRef[] = [];
  for (const e of staged) {
    next = applyDirect(next, e);
    if (CREATE_EVENT_TYPES.has(e.type)) entities.push({ type: e.entity_type, id: e.entity_id });
  }
  const record: BatchRecord = {
    ...createdMeta(event),
    batchId,
    data: event.payload,
    committedSeq: event.seq,
    entities,
    rolledBack: false,
  };
  return putRecord(next, 'batch', record, event.type);
}

/** True for a `batch.rolled_back` of an open batch (staged events, no record). */
export function closesOpenBatch(
  state: ProjectionState,
  event: { readonly type: EventType; readonly entity_id: string },
): boolean {
  return (
    event.type === 'batch.rolled_back' &&
    state.batches[event.entity_id] === undefined &&
    state.stagedBatches[event.entity_id] !== undefined
  );
}

function retire<K extends EntityType>(
  state: ProjectionState,
  type: K,
  id: string,
  event: AppliedEvent,
  change: (record: RecordByType[K]) => Partial<RecordByType[K]>,
): ProjectionState {
  const record = getRecord(state, type, id);
  if (record === undefined) return state;
  const meta = { version: record.version + 1, lastSeq: event.seq, lastEventId: event.id };
  const next = { ...record, ...change(record), ...meta, conflict: false };
  return putRecord(state, type, next, event.type, false);
}

function retireEntity(state: ProjectionState, ref: EntityRef, event: AppliedEvent) {
  switch (ref.type) {
    case 'member':
      return retire(state, 'member', ref.id, event, () => ({
        archived: true,
        archiveReason: IMPORT_ROLLBACK_REASON,
      }));
    case 'category':
      return retire(state, 'category', ref.id, event, () => ({ archived: true }));
    case 'attachment':
    case 'comment':
      return retire(state, ref.type, ref.id, event, () => ({ removed: true }));
    case 'expense':
    case 'settlement':
    case 'preset':
    case 'recurring':
      return retire(state, ref.type, ref.id, event, () => ({ deleted: true }));
    case 'group':
    case 'batch':
    case 'budget':
      throw new ProjectionError('BATCH_INVALID', `batch cannot hold a ${ref.type}`, event.id);
  }
}

/**
 * Applies `batch.rolled_back` (D30). Entities that the batch created become deleted, also when
 * edited after the batch. Members become archived, never deleted (D14). Each one gets a new
 * version. A second rollback of the same batch applies again.
 */
export function rollbackBatch(
  state: ProjectionState,
  event: AppliedEventOf<'batch.rolled_back'>,
): ProjectionState {
  if (event.payload.target_batch_id !== event.entity_id) {
    throw new ProjectionError('BATCH_INVALID', 'target_batch_id differs from entity_id', event.id);
  }
  if (closesOpenBatch(state, event)) {
    const closed: BatchRecord = {
      ...createdMeta(event),
      batchId: event.entity_id,
      data: null,
      committedSeq: null,
      entities: [],
      rolledBack: true,
    };
    return putRecord(withoutStaged(state, event.entity_id), 'batch', closed, event.type);
  }
  const batch = current(state, 'batch', event);
  let next = state;
  for (const ref of batch.entities) next = retireEntity(next, ref, event);
  return putRecord(
    next,
    'batch',
    { ...batch, ...touchedMeta(event), rolledBack: true },
    event.type,
  );
}
