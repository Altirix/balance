import { newId } from '@balance/schema';

/** Event schema version written by this client. */
export const EVENT_SCHEMA_VERSION = 1;

/** Who writes an event, from which device, and when. */
export interface EventAuthor {
  groupId: string;
  deviceId: string;
  /** The member this device is, or the member who joins when this is their own `member.added`. */
  authorMemberId: string;
  now?: Date;
}

/**
 * The fields every client event has, with a new event ID. Every event builder in the app uses
 * this one function, so a change to the envelope happens in one place. The caller adds `type`,
 * `entity_type`, and `payload` and checks the result with `ClientEvent.parse`.
 */
export function buildEnvelope(author: EventAuthor, entityId: string, baseVersion = 0) {
  return {
    id: newId(),
    group_id: author.groupId,
    entity_id: entityId,
    base_version: baseVersion,
    author_kind: 'member' as const,
    author_member_id: author.authorMemberId,
    device_id: author.deviceId,
    batch_id: null,
    client_ts: (author.now ?? new Date()).toISOString(),
    schema_version: EVENT_SCHEMA_VERSION,
  };
}
