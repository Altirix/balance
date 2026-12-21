import { z } from 'zod/mini';
import { BatchId, EventId } from '../ids';
import { MAX_IMPORT_BATCH_EVENTS } from '../limits';
import { Sha256Hex } from '../primitives';
import { ENTITY_TYPES, eventBody } from './common';

/**
 * Files that an import batch comes from (F13): a Splitwise or a Settle Up CSV export, or a backup
 * that Balance exported, restored into the group in place of its data.
 */
export const IMPORT_SOURCES = ['splitwise', 'settleup', 'backup'] as const;

/** Payload of `import.committed`. The event's `entity_id` is the batch ID. */
export const ImportCommittedPayload = z.strictObject({
  source: z.enum(IMPORT_SOURCES),
  file_sha256: Sha256Hex,
  event_count: z.int().check(z.gte(1)),
  /**
   * A backup restore only: the events it sends outside the batch (deletes and archives of the
   * group's own data, member periods, budgets, archives of restored entries). Activity shows
   * them in the restore's entry; its "Undo" rolls back those on entities the batch did not create.
   */
  replaced: z.optional(z.array(EventId).check(z.maxLength(MAX_IMPORT_BATCH_EVENTS))),
});
export type ImportCommittedPayload = z.infer<typeof ImportCommittedPayload>;

/** Payload of `entity.rolled_back` (D05). */
export const EntityRolledBackPayload = z.strictObject({ target_event_id: EventId });
export type EntityRolledBackPayload = z.infer<typeof EntityRolledBackPayload>;

/** Payload of `batch.rolled_back` (D30). */
export const BatchRolledBackPayload = z.strictObject({ target_batch_id: BatchId });
export type BatchRolledBackPayload = z.infer<typeof BatchRolledBackPayload>;

/**
 * Entity types that `entity.rolled_back` cannot target (D05, D30). A batch has its own undo,
 * `batch.rolled_back`, which archives members and deletes the other entities of the batch. A
 * removed comment stays removed, so nobody else can bring it back (I30).
 */
export const NON_ROLLBACK_ENTITY_TYPES = ['batch', 'comment'] as const;

/** Entity types that `entity.rolled_back` can target: all except `NON_ROLLBACK_ENTITY_TYPES`. */
type NonRollbackEntityType = (typeof NON_ROLLBACK_ENTITY_TYPES)[number];
const ROLLBACK_ENTITY_TYPES = ENTITY_TYPES.filter(
  (type): type is Exclude<(typeof ENTITY_TYPES)[number], NonRollbackEntityType> =>
    !NON_ROLLBACK_ENTITY_TYPES.includes(type as NonRollbackEntityType),
);
export const RollbackEntityType = z.enum(ROLLBACK_ENTITY_TYPES);
export type RollbackEntityType = z.infer<typeof RollbackEntityType>;

/** Event bodies for import and rollback events. */
export const logEventBodies = [
  eventBody('import.committed', z.literal('batch'), ImportCommittedPayload),
  eventBody('entity.rolled_back', RollbackEntityType, EntityRolledBackPayload),
  eventBody('batch.rolled_back', z.literal('batch'), BatchRolledBackPayload),
] as const;
