import { z } from 'zod';
import { ClientEnvelope, checkEnvelope } from './envelope';
import { groupEventBodies } from './events/group';
import { memberEventBodies } from './events/member';
import { GroupId, SYSTEM_DEVICE_ID } from './ids';
import { MAX_GROUP_NAME_LENGTH, MAX_INITIAL_MEMBERS } from './limits';
import { CurrencyCode, TimeZone } from './primitives';
import { PushResult } from './sync';

/** Bytes of entropy in a group token (D01: 128 bits). */
export const GROUP_TOKEN_BYTES = 16;

/** Characters in an encoded group token: base64url without padding of `GROUP_TOKEN_BYTES`. */
export const GROUP_TOKEN_LENGTH = Math.ceil((GROUP_TOKEN_BYTES * 8) / 6);

/**
 * Canonical group token: 21 base64url characters, then one character whose 4 unused low bits are
 * zero (16 bytes give 128 bits; 22 characters hold 132). Only one string encodes each token.
 */
const GROUP_TOKEN_PATTERN = new RegExp(`^[A-Za-z0-9_-]{${GROUP_TOKEN_LENGTH - 1}}[AQgw]$`);

/**
 * Group token as sent in `Authorization: Bearer <token>`: 128 random bits from
 * `crypto.getRandomValues`, base64url without padding (D01). The client makes it.
 */
export const GroupToken = z
  .string()
  .length(GROUP_TOKEN_LENGTH)
  .regex(GROUP_TOKEN_PATTERN, 'Expected a canonical base64url group token');
/** Group token type. */
export type GroupToken = z.infer<typeof GroupToken>;

/** True when the value is a canonical encoded group token. Never throws. */
export function isGroupTokenFormat(value: unknown): value is string {
  return GroupToken.safeParse(value).success;
}

/**
 * Event of a create request: only `group.created` and `member.added` bodies are parsed, so no
 * other event schema runs on the unauthenticated create route (F1 defence in depth).
 */
const CreateGroupEvent = z
  .intersection(
    ClientEnvelope,
    z.discriminatedUnion('type', [groupEventBodies[0], memberEventBodies[0]]),
  )
  .superRefine(checkEnvelope);

type Path = (string | number)[];

/**
 * Body of `POST /v1/groups`. The token goes in `Authorization: Bearer <token>`, not here.
 * The client makes all IDs and events (D06, data model section 3):
 * `events[0]` is `group.created` for entity `group_id`; `events[1]` is the creator's
 * `member.added`; any further events are `member.added` for members typed on the create form.
 * The creator member authors every event from one device, with base version 0 and no batch.
 */
export const CreateGroupRequest = z
  .strictObject({
    events: z
      .array(CreateGroupEvent)
      .max(1 + MAX_INITIAL_MEMBERS, { abort: true })
      .min(2),
  })
  .superRefine(({ events }, ctx) => {
    const add = (path: Path, message: string): void => {
      ctx.addIssue({ code: 'custom', path: ['events', ...path], message });
    };
    const [first, creator] = events;
    if (first === undefined || creator === undefined) return;
    if (first.type !== 'group.created') {
      add([0, 'type'], 'First event must be group.created');
    } else {
      if (String(first.entity_id) !== first.group_id)
        add([0, 'entity_id'], 'Entity must be the group');
    }
    const eventIds = new Set<string>();
    const entityIds = new Set<string>();
    events.forEach((e, i) => {
      if (i > 0 && e.type !== 'member.added') add([i, 'type'], 'Expected member.added');
      if (e.group_id !== first.group_id) add([i, 'group_id'], 'All events need one group_id');
      if (e.author_kind !== 'member' || e.author_member_id !== String(creator.entity_id)) {
        add([i, 'author_member_id'], 'The creator member authors every event');
      }
      if (e.device_id === SYSTEM_DEVICE_ID) add([i, 'device_id'], 'Device "system" is reserved');
      if (e.device_id !== first.device_id) add([i, 'device_id'], 'All events need one device_id');
      if (e.batch_id !== null) add([i, 'batch_id'], 'Expected null');
      if (e.base_version !== 0) add([i, 'base_version'], 'Expected 0');
      if (eventIds.has(e.id)) add([i, 'id'], 'Duplicate event ID');
      if (entityIds.has(e.entity_id)) add([i, 'entity_id'], 'Duplicate entity ID');
      eventIds.add(e.id);
      entityIds.add(e.entity_id);
    });
  });
/** Create group request type. */
export type CreateGroupRequest = z.infer<typeof CreateGroupRequest>;

/**
 * Response body of `POST /v1/groups` (201). `results` has one `inserted` result for each request
 * event, in order, and `head_seq` is the number of request events. A retry with the same group
 * ID, token, and events gets the same body again.
 */
export const CreateGroupResponse = z.strictObject({
  group_id: GroupId,
  head_seq: z.int().min(1),
  results: z.array(PushResult).max(1 + MAX_INITIAL_MEMBERS, { abort: true }),
});
/** Create group response type. */
export type CreateGroupResponse = z.infer<typeof CreateGroupResponse>;

/** Response body of `GET /v1/groups/{id}`: group metadata. */
export const GroupResponse = z.strictObject({
  id: GroupId,
  name: z.string().max(MAX_GROUP_NAME_LENGTH, { abort: true }),
  base_currency: CurrencyCode,
  time_zone: TimeZone,
  head_seq: z.int().min(0),
});
/** Group metadata response type. */
export type GroupResponse = z.infer<typeof GroupResponse>;
