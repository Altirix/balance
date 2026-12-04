import type { EntityType, EventType } from '@balance/schema';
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

/**
 * Stages a batch event. The projection ignores a batch without `import.committed`
 * (data model section 4), so the event applies only when the commit arrives. A batch cannot
 * create the group or hold an `entity.rolled_back`.
 */
export function stageBatchEvent(state: ProjectionState, event: AppliedEvent): ProjectionState {
  const batchId = event.batch_id;
  if (batchId === null) return state;
  if (state.batches[batchId] !== undefined) {
    throw new ProjectionError('BATCH_INVALID', `batch ${batchId} is already committed`, event.id);
  }
  if (event.type === 'group.created') {
    throw new ProjectionError('BATCH_INVALID', 'a batch cannot create the group', event.id);
  }
  if (event.type === 'entity.rolled_back') {
    // A batch only creates entities (D30). A rollback stands alone, so it can be undone alone.
    throw new ProjectionError('BATCH_INVALID', 'a batch cannot hold a rollback', event.id);
  }
  const staged = state.stagedBatches[batchId] ?? [];
  return { ...state, stagedBatches: { ...state.stagedBatches, [batchId]: [...staged, event] } };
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
  const stagedBatches = Object.fromEntries(
    Object.entries(state.stagedBatches).filter(([id]) => id !== batchId),
  );
  let next: ProjectionState = { ...state, stagedBatches };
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
      return retire(state, 'attachment', ref.id, event, () => ({ removed: true }));
    case 'expense':
    case 'settlement':
    case 'preset':
    case 'recurring':
      return retire(state, ref.type, ref.id, event, () => ({ deleted: true }));
    case 'group':
    case 'batch':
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
