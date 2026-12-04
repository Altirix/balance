import type { StoredEvent } from '@balance/schema';
import type { EventRow } from './schema/index';

/** Stored event in the wire shape of `StoredEvent` (snake_case, ISO timestamps). */
export interface StoredEventJson {
  id: string;
  group_id: string;
  seq: number;
  type: string;
  entity_type: string;
  entity_id: string;
  base_version: number;
  entity_version: number;
  conflict: boolean;
  author_kind: string;
  author_member_id: string | null;
  device_id: string;
  batch_id: string | null;
  client_ts: string;
  server_ts: string;
  schema_version: number;
  payload: Record<string, unknown>;
}

/** Maps an `events` row to the wire shape that `StoredEvent` in packages/schema parses. */
export function toStoredEventJson(row: EventRow): StoredEventJson {
  return {
    id: row.id,
    group_id: row.groupId,
    seq: row.seq,
    type: row.type,
    entity_type: row.entityType,
    entity_id: row.entityId,
    base_version: row.baseVersion,
    entity_version: row.entityVersion,
    conflict: row.conflict,
    author_kind: row.authorKind,
    author_member_id: row.authorMemberId,
    device_id: row.deviceId,
    batch_id: row.batchId,
    client_ts: row.clientTs.toISOString(),
    server_ts: row.serverTs.toISOString(),
    schema_version: row.schemaVersion,
    payload: row.payload,
  };
}

/**
 * Maps an `events` row to a typed `StoredEvent` without a Zod parse. Safe because the append
 * path stores only events that passed `ClientEvent` and the core projection; a parse of every
 * row on each fold would cost more than the fold.
 */
export function rowToStoredEvent(row: EventRow): StoredEvent {
  return toStoredEventJson(row) as unknown as StoredEvent;
}
