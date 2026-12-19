import { isRecord, ownEntry } from '../../lookup';
import { MAX_IMPORT_BATCH_EVENTS, type EntityType, type EventType } from '@balance/schema';
import { IMPORT_ROLLBACK_REASON } from '../constants';
import { ProjectionError } from '../errors';
import { createdMeta, getRecord, isPrototypeKey, touchedMeta } from '../records';
import type { Draft } from '../draft';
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
export type ApplyDirect = (draft: Draft, event: AppliedEvent) => void;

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

/** Event types that a batch may hold: create events, except the group and the commit (D30). */
const BATCH_EVENT_TYPES: ReadonlySet<EventType> = new Set<EventType>(
  [...CREATE_EVENT_TYPES].filter((t) => t !== 'group.created' && t !== 'import.committed'),
);

/** Author and device fields of an event. */
type Sender = Pick<AppliedEvent, 'device_id' | 'author_kind' | 'author_member_id'>;

/** True when two events have the same author and device (one batch, one sender). */
function sameSender(a: Sender, b: Sender): boolean {
  return (
    a.device_id === b.device_id &&
    a.author_kind === b.author_kind &&
    a.author_member_id === b.author_member_id
  );
}

/**
 * Stages a batch event. The projection ignores a batch without `import.committed`
 * (data model section 4), so the event applies only when the commit arrives. The events of a
 * batch may come in several pushes, mixed with other events. Rules:
 * - a batch that has a record (committed, or closed by `batch.rolled_back`) takes no event;
 * - a batch holds create events only (D30), never the group, a rollback, an update, or a rate
 *   confirmation;
 * - all events of a batch have the author and device of its first event;
 * - a batch holds at most `MAX_IMPORT_BATCH_EVENTS` events (`BATCH_SIZE_LIMIT`).
 */
export function stageBatchEvent(state: Draft, event: AppliedEvent): void {
  const batchId = event.batch_id;
  if (batchId === null) return;
  if (isPrototypeKey(batchId) || ownEntry(state.batches, batchId) !== undefined) {
    throw new ProjectionError('BATCH_INVALID', `batch ${batchId} is closed`, event.id);
  }
  if (!BATCH_EVENT_TYPES.has(event.type)) {
    // A batch only creates entities (D30). A rollback stands alone, so it can be undone alone.
    throw new ProjectionError('BATCH_INVALID', `a batch cannot hold ${event.type}`, event.id);
  }
  const staged = ownEntry(state.stagedBatches, batchId);
  const first = staged?.[0];
  if (first !== undefined && !sameSender(first, event)) {
    throw new ProjectionError(
      'BATCH_INVALID',
      'all events of a batch need the author and device of its first event',
      event.id,
    );
  }
  if ((staged?.length ?? 0) >= MAX_IMPORT_BATCH_EVENTS) {
    throw new ProjectionError(
      'BATCH_SIZE_LIMIT',
      `a batch holds at most ${MAX_IMPORT_BATCH_EVENTS} events`,
      event.id,
    );
  }
  state.stage(batchId, event);
}

/**
 * The cheap checks of `import.committed`, before any staged event applies: the batch ID, the
 * count, and the sender. Throws `BATCH_INVALID`. `commitBatch` runs it first, and the server runs
 * it through `checkCommitBeforeWork` before it charges the work of a commit (M4 review, T1).
 */
export function checkBatchCommit(
  state: ProjectionState,
  event: Sender &
    Pick<AppliedEvent, 'id' | 'entity_id' | 'batch_id'> & {
      readonly payload: { readonly event_count: number };
    },
): void {
  const batchId = event.entity_id;
  if (event.batch_id !== null && event.batch_id !== batchId) {
    throw new ProjectionError('BATCH_INVALID', 'batch_id differs from the batch entity', event.id);
  }
  const staged = ownEntry(state.stagedBatches, batchId) ?? [];
  if (staged.length !== event.payload.event_count) {
    throw new ProjectionError(
      'BATCH_INVALID',
      `event_count ${event.payload.event_count} but ${staged.length} batch events`,
      event.id,
    );
  }
  const first = staged[0];
  if (first !== undefined && !sameSender(first, event)) {
    throw new ProjectionError(
      'BATCH_INVALID',
      'the commit needs the author and device of the batch events',
      event.id,
    );
  }
}

/**
 * Applies `import.committed`: applies the staged batch events in order, then adds the batch.
 * The commit must come last, from the author and device of the batch, and `event_count` must
 * equal the staged events, so a part of a batch never becomes visible.
 */
export function commitBatch(
  state: Draft,
  event: AppliedEventOf<'import.committed'>,
  applyDirect: ApplyDirect,
): void {
  checkBatchCommit(state, event);
  const batchId = event.entity_id;
  const staged = ownEntry(state.stagedBatches, batchId) ?? [];
  state.unstage(batchId);
  const entities: EntityRef[] = [];
  for (const e of staged) {
    applyDirect(state, e);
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
  state.put('batch', record, event.type);
}

/**
 * True for a `batch.rolled_back` of an open batch: one with staged events and no record. It
 * closes the batch for good (an abandoned import) and makes the batch record, version 1.
 */
export function closesOpenBatch(
  state: ProjectionState,
  event: { readonly type: EventType; readonly entity_id: string },
): boolean {
  return (
    event.type === 'batch.rolled_back' &&
    ownEntry(state.batches, event.entity_id) === undefined &&
    ownEntry(state.stagedBatches, event.entity_id) !== undefined
  );
}

/** Flags that a `batch.rolled_back` sets on each kind of entity the batch created. */
const RETIRED_FLAGS = {
  member: { archived: true, archiveReason: IMPORT_ROLLBACK_REASON },
  category: { archived: true },
  attachment: { removed: true },
  expense: { deleted: true },
  settlement: { deleted: true },
  preset: { deleted: true },
  recurring: { deleted: true },
} as const satisfies { readonly [K in EntityType]?: Partial<RecordByType[K]> };

function retireEntity(state: Draft, ref: EntityRef, event: AppliedEvent): void {
  const flags = ownEntry(RETIRED_FLAGS, ref.type);
  if (flags === undefined) {
    throw new ProjectionError('BATCH_INVALID', `batch cannot hold a ${ref.type}`, event.id);
  }
  const record = getRecord(state, ref.type, ref.id);
  if (record === undefined) return;
  const meta = { version: record.version + 1, lastSeq: event.seq, lastEventId: event.id };
  state.put(ref.type, { ...record, ...flags, ...meta, conflict: false }, event.type, false);
}

/** True when the record of `ref` already carries every flag that a rollback would set. */
function isRetired(state: ProjectionState, ref: EntityRef): boolean {
  const flags = ownEntry(RETIRED_FLAGS, ref.type);
  const record = getRecord(state, ref.type, ref.id);
  if (flags === undefined || !isRecord(record)) return true;
  return Object.entries(flags).every(([key, value]) => record[key] === value);
}

/**
 * True for a `batch.rolled_back` of a committed batch that would change nothing but versions:
 * the batch is rolled back already and every entity it created is still retired. Each repeat
 * rewrites every entity of the batch, so the server refuses it (Fable review S1). The fold still
 * applies one, so a stored log that holds a repeat folds as before.
 */
export function repeatsRollback(
  state: ProjectionState,
  event: { readonly type: EventType; readonly entity_id: string },
): boolean {
  if (event.type !== 'batch.rolled_back') return false;
  const batch = ownEntry(state.batches, event.entity_id);
  if (batch === undefined || !batch.rolledBack) return false;
  return batch.entities.every((ref) => isRetired(state, ref));
}

/**
 * Applies `batch.rolled_back` (D30). Entities that the batch created become deleted, also when
 * edited after the batch. Members become archived, never deleted (D14). Each one gets a new
 * version. A second rollback of the same batch applies again. On an open batch (no commit yet)
 * it closes the batch instead: the staged events are dropped and the batch can never commit.
 */
export function rollbackBatch(state: Draft, event: AppliedEventOf<'batch.rolled_back'>): void {
  if (event.payload.target_batch_id !== event.entity_id) {
    throw new ProjectionError('BATCH_INVALID', 'target_batch_id differs from entity_id', event.id);
  }
  if (closesOpenBatch(state, event)) {
    // An open batch: its staged events are dropped and never apply. They stay in the log.
    state.unstage(event.entity_id);
    const closed: BatchRecord = {
      ...createdMeta(event),
      batchId: event.entity_id,
      data: null,
      committedSeq: null,
      entities: [],
      rolledBack: true,
    };
    state.put('batch', closed, event.type);
    return;
  }
  const batch = current(state, 'batch', event);
  for (const ref of batch.entities) retireEntity(state, ref, event);
  state.put('batch', { ...batch, ...touchedMeta(event), rolledBack: true }, event.type);
}
