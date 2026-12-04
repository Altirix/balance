import { z } from 'zod';
import { BatchId, DeviceId, EntityId, EventId, GroupId, MemberId, SYSTEM_DEVICE_ID } from './ids';
import { Timestamp } from './primitives';
import { eventBodies } from './events/index';

/** Who wrote an event (D29). */
export const AuthorKind = z.enum(['member', 'system']);
/** Author kind type. */
export type AuthorKind = z.infer<typeof AuthorKind>;

/** Type-specific part of an event, discriminated on `type`. */
export const EventBody = z.discriminatedUnion('type', [...eventBodies]);
/** Event body type. */
export type EventBody = z.infer<typeof EventBody>;

/** Event type names. */
export type EventType = EventBody['type'];

/** Every event type in the catalogue, in catalogue order. */
export const EVENT_TYPES = eventBodies.map((b) => b.shape.type.value) as readonly EventType[];

/** Payload type for one event type. */
export type EventPayload<T extends EventType> = Extract<EventBody, { type: T }>['payload'];

/** Field present only on a stored event; a client event must not carry it. */
const serverOnly = z.never().optional();

/** Client-set envelope fields (data model section 3). Server fields are absent. */
export const ClientEnvelope = z.object({
  id: EventId,
  group_id: GroupId,
  entity_id: EntityId,
  base_version: z.int().min(0),
  author_kind: AuthorKind,
  author_member_id: MemberId.nullable(),
  device_id: DeviceId,
  batch_id: BatchId.nullable(),
  client_ts: Timestamp,
  schema_version: z.int().min(1),
  seq: serverOnly,
  entity_version: serverOnly,
  conflict: serverOnly,
  server_ts: serverOnly,
});

/** Envelope of an event in the server log, with the server-set fields. */
export const StoredEnvelope = ClientEnvelope.extend({
  seq: z.int().min(1),
  entity_version: z.int().min(1),
  conflict: z.boolean(),
  server_ts: Timestamp,
});

/**
 * Checks (trivial cross-field) shared by client and stored events:
 * a member author has a member ID and does not use the reserved device `system` (F7);
 * a system author has none and uses device `system` (D29); a `*.created` event has base
 * version 0. Author and device are claims by the sender, not proof: any link holder can write
 * as any member and any non-reserved device. The API refuses `author_kind: system` on push.
 */
export function checkEnvelope(
  e: {
    type: string;
    author_kind: AuthorKind;
    author_member_id: unknown;
    device_id: string;
    base_version: number;
  },
  ctx: z.core.$RefinementCtx,
): void {
  if (e.author_kind === 'member' && e.author_member_id === null) {
    ctx.addIssue({
      code: 'custom',
      message: 'Member author needs author_member_id',
      path: ['author_member_id'],
    });
  }
  if (e.author_kind === 'member' && e.device_id === SYSTEM_DEVICE_ID) {
    ctx.addIssue({
      code: 'custom',
      message: 'Device "system" is reserved for system authors',
      path: ['device_id'],
    });
  }
  if (e.author_kind === 'system') {
    if (e.author_member_id !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'System author has no member',
        path: ['author_member_id'],
      });
    }
    if (e.device_id !== SYSTEM_DEVICE_ID) {
      ctx.addIssue({
        code: 'custom',
        message: 'System author uses device "system"',
        path: ['device_id'],
      });
    }
  }
  if (e.type.endsWith('.created') && e.base_version !== 0) {
    ctx.addIssue({
      code: 'custom',
      message: 'Create events have base_version 0',
      path: ['base_version'],
    });
  }
}

/** Event as a client makes it: no `seq`, `entity_version`, `conflict`, or `server_ts`. */
export const ClientEvent = z.intersection(ClientEnvelope, EventBody).superRefine(checkEnvelope);
/** Client event type. */
export type ClientEvent = z.infer<typeof ClientEvent>;

/** Event as the server stores and serves it. */
export const StoredEvent = z.intersection(StoredEnvelope, EventBody).superRefine(checkEnvelope);
/** Stored event type. */
export type StoredEvent = z.infer<typeof StoredEvent>;
