import {
  buildEnvelope as envelopeAt,
  firstGroupEvents,
  type EventAuthor as AuthorAt,
  type ProjectionState,
} from '@balance/core';
import { ClientEvent, isKnownTimeZone } from '@balance/schema';

const FALLBACK_TIME_ZONE = 'UTC';

/** Calendar date `YYYY-MM-DD` of an instant in an IANA time zone (D28). */
export function dateInZone(timeZone: string, at: Date = new Date()): string {
  try {
    return formatDate(timeZone, at);
  } catch {
    // An unknown zone makes Intl throw: a screen never fails on a date.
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

/** UTC when the browser does not tell or the name is not known. */
export function deviceTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone && isKnownTimeZone(zone) ? zone : FALLBACK_TIME_ZONE;
  } catch {
    return FALLBACK_TIME_ZONE;
  }
}

/** D28 */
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

/** `group.created`, the creator's `member.added`, then one for each other member. */
export interface CreateGroupEvents {
  groupId: string;
  creatorId: string;
  events: ClientEvent[];
}

/** The first events of a group (D06). Throws when a value is not valid. */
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

export type EventAuthor = Omit<AuthorAt, 'now'> & { now?: Date };

/** Core's envelope, now unless given. The caller adds the rest and checks with `ClientEvent`. */
export function buildEnvelope(author: EventAuthor, entityId: string, baseVersion = 0) {
  return envelopeAt({ ...author, now: author.now ?? new Date() }, entityId, baseVersion);
}

/** One event of an entity, against the version the change started from (0 for a new one). */
export interface EntityChange {
  entity_type: string;
  type: string;
  id: string;
  version: number;
  payload: unknown;
  /** The import batch the event belongs to. */
  batch_id?: string;
}

/** A change of `entity_type`; `type` is the short name (`created` for `category.created`). */
export const changeOf = (
  entity_type: string,
  type: string,
  { id, version }: { id: string; version: number },
  payload: unknown = {},
): EntityChange => ({ entity_type, type: `${entity_type}.${type}`, id, version, payload });

/** A change as a checked client event of `author`. */
export function eventOf(author: EventAuthor, { id, version, ...body }: EntityChange): ClientEvent {
  return ClientEvent.parse({ ...buildEnvelope(author, id, version), ...body });
}
