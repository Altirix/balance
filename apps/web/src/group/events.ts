import type { ProjectionState } from '@balance/core';
import { ClientEvent, isKnownTimeZone, newId } from '@balance/schema';
import { buildEnvelope, EVENT_SCHEMA_VERSION, type EventAuthor } from './envelope';

export { EVENT_SCHEMA_VERSION };

/** Time zone used when the wanted one is not known. */
const FALLBACK_TIME_ZONE = 'UTC';

/** Calendar date `YYYY-MM-DD` of an instant in an IANA time zone (D28). */
export function dateInZone(timeZone: string, at: Date = new Date()): string {
  try {
    return formatDate(timeZone, at);
  } catch {
    // An unknown zone name makes Intl throw. Use UTC so a screen never fails on a date.
    return formatDate(FALLBACK_TIME_ZONE, at);
  }
}

function formatDate(timeZone: string, at: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The device time zone, or UTC when the browser does not tell or the name is not known. */
export function deviceTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone && isKnownTimeZone(zone) ? zone : FALLBACK_TIME_ZONE;
  } catch {
    return FALLBACK_TIME_ZONE;
  }
}

/** Today's date in the group time zone (D28). */
export function todayOf(state: Pick<ProjectionState, 'group'>, now: Date = new Date()): string {
  return dateInZone(state.group?.data.time_zone ?? deviceTimeZone(), now);
}

/** `member.added` for a new member who joins today in the group time zone. */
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
    ...buildEnvelope(base, groupId),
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
