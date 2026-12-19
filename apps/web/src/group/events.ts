import {
  buildEnvelope as envelopeAt,
  firstGroupEvents,
  type EventAuthor as AuthorAt,
  type ProjectionState,
} from '@balance/core';
import { isKnownTimeZone, type ClientEvent } from '@balance/schema';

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
 * Build the first events of a group on the client (D06): core's `firstGroupEvents`, with the
 * creator first. Throws when a value is not valid.
 */
export function buildCreateGroupEvents(input: CreateGroupInput): CreateGroupEvents {
  const { creatorName, otherNames, ...group } = input;
  const built = firstGroupEvents({
    ...group,
    members: [creatorName, ...otherNames],
    now: group.now ?? new Date(),
  });
  const [creatorId] = built.memberIds;
  if (creatorId === undefined) throw new Error('A group needs its creator');
  return { groupId: built.groupId, creatorId, events: built.events };
}

/** Who writes an event, from which device, and when (now when left out). */
export type EventAuthor = Omit<AuthorAt, 'now'> & { now?: Date };

/**
 * The fields every client event has, with a new event ID: core's envelope, stamped with this
 * device's clock unless the caller gives the time. The caller adds `type`, `entity_type` and
 * `payload` and checks the result with `ClientEvent.parse`.
 */
export function buildEnvelope(author: EventAuthor, entityId: string, baseVersion = 0) {
  return envelopeAt({ ...author, now: author.now ?? new Date() }, entityId, baseVersion);
}
