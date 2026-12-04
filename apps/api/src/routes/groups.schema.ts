// These API schemas belong in packages/schema (sync.ts) and should move there; this unit may not
// edit that package.
import { z } from 'zod';
import {
  ClientEvent,
  CurrencyCode,
  GroupId,
  PushResult,
  SYSTEM_DEVICE_ID,
  TimeZone,
} from '@balance/schema';
import { GROUP_TOKEN_LENGTH, MAX_INITIAL_MEMBERS } from '../constants';

/** True when the runtime knows the IANA time zone name (D28). */
export function isKnownTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

type Path = (string | number)[];

/**
 * Body of `POST /v1/groups`. The client makes all IDs and events (D06, data model section 3):
 * `events[0]` is `group.created` for entity `group_id`; `events[1]` is the creator's
 * `member.added`; any further events are `member.added` for members typed on the create form.
 * The creator member authors every event from one device, with base version 0 and no batch.
 */
export const CreateGroupRequest = z
  .strictObject({
    events: z
      .array(ClientEvent)
      .min(2)
      .max(1 + MAX_INITIAL_MEMBERS),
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
      if (!isKnownTimeZone(first.payload.time_zone)) {
        add([0, 'payload', 'time_zone'], 'Unknown time zone');
      }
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
 * Response body of `POST /v1/groups` (201). `token` is the raw group token, sent only here and
 * only once. `results` has one push result for each request event, in order.
 */
export const CreateGroupResponse = z.strictObject({
  group_id: GroupId,
  token: z.string().length(GROUP_TOKEN_LENGTH),
  head_seq: z.int().min(1),
  results: z.array(PushResult),
});
/** Create group response type. */
export type CreateGroupResponse = z.infer<typeof CreateGroupResponse>;

/** Response body of `GET /v1/groups/{id}`: group metadata. */
export const GroupResponse = z.strictObject({
  id: GroupId,
  name: z.string(),
  base_currency: CurrencyCode,
  time_zone: TimeZone,
  head_seq: z.int().min(0),
});
/** Group metadata response type. */
export type GroupResponse = z.infer<typeof GroupResponse>;
