import { at } from './lookup';
import { ClientEvent, newId } from '@balance/schema';
import { localDate } from './calendar';

/** Event schema version written by the app, the operator tool and the demo seed. */
export const EVENT_SCHEMA_VERSION = 1;

/** Who writes an event, from which device, and when. */
export interface EventAuthor {
  groupId: string;
  deviceId: string;
  /** The member this device is, or the member who joins when this is their own `member.added`. */
  authorMemberId: string;
  /** The event's `client_ts`. Core never reads the clock: the caller passes it. */
  now: Date;
}

/**
 * The fields every client event has, with a new event ID. Every event builder uses this one
 * function, so a change to the envelope happens in one place. The caller adds `type`,
 * `entity_type` and `payload` and checks the result with `ClientEvent.parse`.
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
    client_ts: author.now.toISOString(),
    schema_version: EVENT_SCHEMA_VERSION,
  };
}

/** `member.added` for a member active from `joinDate` with no end. */
export function buildMemberAdded(
  e: EventAuthor & { memberId: string; name: string; joinDate: string },
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(e, e.memberId),
    type: 'member.added',
    entity_type: 'member',
    payload: {
      name: e.name,
      periods: [{ join_date: e.joinDate, leave_date: null }],
      payment_handles: [],
    },
  });
}

export interface FirstEventsInput {
  name: string;
  baseCurrency: string;
  timeZone: string;
  /** The member names, creator first. Each joins on the group's date of `now`. */
  members: readonly string[];
  deviceId: string;
  now: Date;
  /** IDs to use instead of new ones (the demo seed names its members before it builds). */
  groupId?: string;
  memberIds?: readonly string[];
}

export interface FirstEvents {
  groupId: string;
  /** In the order of `members`; the first is the creator, who authors every event. */
  memberIds: string[];
  /** `group.created`, then one `member.added` for each member. */
  events: ClientEvent[];
}

/**
 * The first events of a new group (D06), the same for the app, the operator tool and the demo
 * seed. Throws when a value is not valid for the event schema.
 */
export function firstGroupEvents(input: FirstEventsInput): FirstEvents {
  const { now } = input;
  const groupId = input.groupId ?? newId();
  const memberIds = input.members.map((_, i) => input.memberIds?.[i] ?? newId());
  const author: EventAuthor = {
    groupId,
    deviceId: input.deviceId,
    authorMemberId: memberIds[0] ?? newId(),
    now,
  };
  const joinDate = localDate(input.timeZone, now);
  const created = ClientEvent.parse({
    ...buildEnvelope(author, groupId),
    type: 'group.created',
    entity_type: 'group',
    payload: { name: input.name, base_currency: input.baseCurrency, time_zone: input.timeZone },
  });
  const members = input.members.map((name, i) =>
    buildMemberAdded({ ...author, memberId: at(memberIds, i), name, joinDate }),
  );
  return { groupId, memberIds, events: [created, ...members] };
}
