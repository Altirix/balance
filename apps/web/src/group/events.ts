import { ClientEvent, newId } from '@balance/schema';

/** Event schema version written by this client. */
export const EVENT_SCHEMA_VERSION = 1;

/** Calendar date `YYYY-MM-DD` of an instant in an IANA time zone (D28). */
export function dateInZone(timeZone: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The device time zone, or UTC when the browser does not tell. */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

interface Envelope {
  groupId: string;
  deviceId: string;
  authorMemberId: string;
  now: Date;
}

function envelope(e: Envelope, entityId: string) {
  return {
    id: newId(),
    group_id: e.groupId,
    entity_id: entityId,
    base_version: 0,
    author_kind: 'member' as const,
    author_member_id: e.authorMemberId,
    device_id: e.deviceId,
    batch_id: null,
    client_ts: e.now.toISOString(),
    schema_version: EVENT_SCHEMA_VERSION,
  };
}

/** `member.added` for a new member who joins today in the group time zone. */
export function buildMemberAdded(
  e: Envelope & { memberId: string; name: string; joinDate: string },
): ClientEvent {
  return ClientEvent.parse({
    ...envelope(e, e.memberId),
    type: 'member.added',
    entity_type: 'member',
    payload: {
      name: e.name,
      periods: [{ join_date: e.joinDate, leave_date: null }],
      payment_handles: [],
    },
  });
}

export interface CreateGroupInput {
  name: string;
  baseCurrency: string;
  timeZone: string;
  creatorName: string;
  otherNames: readonly string[];
  deviceId: string;
  now?: Date;
}

export interface CreateGroupEvents {
  groupId: string;
  creatorId: string;
  /** `group.created`, the creator's `member.added`, then one `member.added` for each other member. */
  events: ClientEvent[];
}

/**
 * Build the first events of a group on the client (D06). The creator authors every event
 * from this device, all with base version 0 and no batch. Throws when a value is not valid.
 */
export function buildCreateGroupEvents(input: CreateGroupInput): CreateGroupEvents {
  const now = input.now ?? new Date();
  const groupId = newId();
  const creatorId = newId();
  const joinDate = dateInZone(input.timeZone, now);
  const base = { groupId, deviceId: input.deviceId, authorMemberId: creatorId, now };

  const created = ClientEvent.parse({
    ...envelope(base, groupId),
    type: 'group.created',
    entity_type: 'group',
    payload: {
      name: input.name,
      base_currency: input.baseCurrency,
      time_zone: input.timeZone,
    },
  });

  const members = [
    buildMemberAdded({ ...base, memberId: creatorId, name: input.creatorName, joinDate }),
    ...input.otherNames.map((name) =>
      buildMemberAdded({ ...base, memberId: newId(), name, joinDate }),
    ),
  ];
  return { groupId, creatorId, events: [created, ...members] };
}
