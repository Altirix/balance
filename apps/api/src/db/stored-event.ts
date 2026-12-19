import type { StoredEvent } from '@balance/schema';
import type { EventRow } from './schema/index';

export function toStoredEventJson(row: EventRow) {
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

/** No Zod parse: stored rows passed `ClientEvent` and the fold, and a parse costs more. */
export function rowToStoredEvent(row: EventRow): StoredEvent {
  return toStoredEventJson(row) as unknown as StoredEvent;
}
