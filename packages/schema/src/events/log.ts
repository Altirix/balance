import { z } from 'zod';
import { BatchId, EventId } from '../ids';
import { Sha256Hex } from '../primitives';
import { ENTITY_TYPES, eventBody } from './common';

/** Files that the importer reads (F13): a Splitwise or a Settle Up CSV export. */
export const IMPORT_SOURCES = ['splitwise', 'settleup'] as const;

/** Payload of `import.committed`. The event's `entity_id` is the batch ID. */
export const ImportCommittedPayload = z.strictObject({
  source: z.enum(IMPORT_SOURCES),
  file_sha256: Sha256Hex,
  event_count: z.int().min(1),
});
/** `import.committed` payload type. */
export type ImportCommittedPayload = z.infer<typeof ImportCommittedPayload>;

/** Payload of `entity.rolled_back` (D05). */
export const EntityRolledBackPayload = z.strictObject({ target_event_id: EventId });
/** `entity.rolled_back` payload type. */
export type EntityRolledBackPayload = z.infer<typeof EntityRolledBackPayload>;

/** Payload of `batch.rolled_back` (D30). */
export const BatchRolledBackPayload = z.strictObject({ target_batch_id: BatchId });
/** `batch.rolled_back` payload type. */
export type BatchRolledBackPayload = z.infer<typeof BatchRolledBackPayload>;

/**
 * Entity types that `entity.rolled_back` cannot target (D05, D30). A batch has its own undo,
 * `batch.rolled_back`, which archives members and deletes the other entities of the batch.
 */
export const NON_ROLLBACK_ENTITY_TYPES = ['batch'] as const;

/** Entity types that `entity.rolled_back` can target: all except `NON_ROLLBACK_ENTITY_TYPES`. */
export const RollbackEntityType = z.enum(ENTITY_TYPES).exclude(NON_ROLLBACK_ENTITY_TYPES);
/** Rollback entity type. */
export type RollbackEntityType = z.infer<typeof RollbackEntityType>;

/** Event bodies for import and rollback events. */
export const logEventBodies = [
  eventBody('import.committed', z.literal('batch'), ImportCommittedPayload),
  eventBody('entity.rolled_back', RollbackEntityType, EntityRolledBackPayload),
  eventBody('batch.rolled_back', z.literal('batch'), BatchRolledBackPayload),
] as const;
