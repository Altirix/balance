import { z } from 'zod/mini';
import { ClientEnvelope, checkEnvelope } from './envelope';
import { groupEventBodies } from './events/group';
import { memberEventBodies } from './events/member';
import { DeviceId, GroupId, MemberId, SYSTEM_DEVICE_ID } from './ids';
import {
  MAX_GROUP_NAME_LENGTH,
  MAX_INITIAL_MEMBERS,
  MAX_MEMBERS_PER_GROUP,
  MAX_PIN_LENGTH,
  MIN_PIN_LENGTH,
} from './limits';
import { CurrencyCode, IsoDate, TimeZone } from './primitives';
import { DeletionPlannedOn } from './group-delete';
import { DemoInfo } from './demo';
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
  .check(
    z.length(GROUP_TOKEN_LENGTH),
    z.regex(GROUP_TOKEN_PATTERN, 'Expected a canonical base64url group token'),
  );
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
  .check(z.superRefine(checkEnvelope));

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
      .check(z.maxLength(1 + MAX_INITIAL_MEMBERS, { abort: true }), z.minLength(2)),
  })
  .check(
    z.superRefine(({ events }, ctx) => {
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
    }),
  );
export type CreateGroupRequest = z.infer<typeof CreateGroupRequest>;

/**
 * Response body of `POST /v1/groups` (201). `results` has one `inserted` result for each request
 * event, in order, and `head_seq` is the number of request events. A retry with the same group
 * ID, token, and events gets the same body again.
 */
export const CreateGroupResponse = z.strictObject({
  group_id: GroupId,
  head_seq: z.int().check(z.gte(1)),
  results: z.array(PushResult).check(z.maxLength(1 + MAX_INITIAL_MEMBERS, { abort: true })),
});
export type CreateGroupResponse = z.infer<typeof CreateGroupResponse>;

/** Hours a member reset waits after the votes it needs (D52). The owner can cancel meanwhile. */
export const MEMBER_RESET_VOTE_WAIT_HOURS = 48;

/** Days a member reset waits when the group has fewer than two other linked members (D52). */
export const MEMBER_RESET_TIMED_WAIT_DAYS = 7;

/**
 * A member reset in progress (D52). `vote`: `needed` votes of other linked members, then
 * `MEMBER_RESET_VOTE_WAIT_HOURS`. `timed`: `MEMBER_RESET_TIMED_WAIT_DAYS`, no votes. `due_at`
 * is null until the votes are in. When it is due, the member is unlinked and its payment details
 * are cleared.
 */
export const MemberResetInfo = z.strictObject({
  kind: z.enum(['vote', 'timed']),
  started_on: IsoDate,
  needed: z.int().check(z.gte(0), z.lte(MAX_MEMBERS_PER_GROUP)),
  voters: z.array(MemberId).check(z.maxLength(MAX_MEMBERS_PER_GROUP, { abort: true })),
  due_at: z.nullable(z.iso.datetime()),
});
export type MemberResetInfo = z.infer<typeof MemberResetInfo>;

/** One linked member, as every link holder sees it. No account ID. */
export const MemberLinkInfo = z.strictObject({
  member_id: MemberId,
  /** UTC date the member was linked to an account. */
  linked_on: IsoDate,
  /** The reset in progress, or null. Optional, so an older server still parses. */
  reset: z.optional(z.nullable(MemberResetInfo)),
});
export type MemberLinkInfo = z.infer<typeof MemberLinkInfo>;

/** Response body of `GET /v1/groups/{id}`: group metadata. */
export const GroupResponse = z.strictObject({
  id: GroupId,
  name: z.string().check(z.maxLength(MAX_GROUP_NAME_LENGTH, { abort: true })),
  base_currency: CurrencyCode,
  time_zone: TimeZone,
  head_seq: z.int().check(z.gte(0)),
  /** True when the group has a PIN (D03). Never the PIN or its hash. */
  pin_set: z.boolean(),
  /**
   * UTC date on which the worker deletes the inactive group (O3), when the group is in the
   * warning period. Null otherwise. Optional, so an older server still parses.
   */
  deletion_planned_on: z.optional(DeletionPlannedOn),
  /**
   * Set when the group is the public demo group of the server (D36), else null. Optional, so an
   * older server still parses.
   */
  demo: z.optional(z.nullable(DemoInfo)),
  /** Members linked to an account (D52). Optional, so an older server still parses. */
  member_links: z.optional(
    z.array(MemberLinkInfo).check(z.maxLength(MAX_MEMBERS_PER_GROUP, { abort: true })),
  ),
  /**
   * The member that the account of the request is linked to (D52), else null. Optional, so an
   * older server still parses.
   */
  acting_member_id: z.optional(z.nullable(MemberId)),
  /** Admins of the group: linked members who hand out claim links (D52). Optional. */
  admins: z.optional(z.array(MemberId).check(z.maxLength(MAX_MEMBERS_PER_GROUP, { abort: true }))),
});
export type GroupResponse = z.infer<typeof GroupResponse>;

/**
 * Group PIN (D03): only digits, `MIN_PIN_LENGTH` to `MAX_PIN_LENGTH` of them. Digits only, so a
 * phone shows the number pad and no letter case or Unicode form can make two PINs look alike.
 */
export const GroupPin = z
  .string()
  .check(
    z.maxLength(MAX_PIN_LENGTH, { abort: true }),
    z.regex(new RegExp(`^[0-9]{${MIN_PIN_LENGTH},${MAX_PIN_LENGTH}}$`), 'Expected a PIN of digits'),
  );
export type GroupPin = z.infer<typeof GroupPin>;

/** True when the value is a well-formed group PIN. Never throws. */
export function isGroupPinFormat(value: unknown): value is string {
  return GroupPin.safeParse(value).success;
}

/**
 * PIN grant: the unlock credential of one device in a group with a PIN. Same format and entropy
 * as a group token (128 random bits, base64url). The device makes it, so a lost response cannot
 * lose it; the server stores only its SHA-256 hash, bound to the group and the device.
 * Sent in the `PIN_GRANT_HEADER` header, never in a URL.
 */
export const PinGrant = GroupToken;
export type PinGrant = z.infer<typeof PinGrant>;

/** Request header that carries the PIN grant of this device. */
export const PIN_GRANT_HEADER = 'X-Pin-Grant';

/** Error code (403): the group has a PIN and the request has no valid grant for it. */
export const PIN_REQUIRED_CODE = 'pin_required';
/** Error code (403): the PIN in the request is not the group PIN. */
export const PIN_INCORRECT_CODE = 'pin_incorrect';
/** Error code (409): the PIN changed while the request ran. Ask again. */
export const PIN_CHANGED_CODE = 'pin_changed';
/** Error code (409): the new group token is already in use. Make another one. */
export const TOKEN_IN_USE_CODE = 'token_in_use';

/** A device ID that a person's device may use: not the reserved `system`. */
const MemberDeviceId = DeviceId.check(
  z.refine((id) => id !== SYSTEM_DEVICE_ID, 'Device "system" is reserved'),
);

/**
 * Body of `POST /v1/groups/{id}/unlock`: the PIN, and the grant this device made for itself.
 * Auth: the group token only (no grant yet).
 */
export const UnlockRequest = z.strictObject({
  pin: GroupPin,
  grant: PinGrant,
  device_id: MemberDeviceId,
});
export type UnlockRequest = z.infer<typeof UnlockRequest>;

/**
 * Body of `POST /v1/groups/{id}/pin`: set or change the PIN. `current_pin` is required when the
 * group has a PIN. Every grant is revoked; `grant` becomes the grant of this device.
 */
export const SetPinRequest = z.strictObject({
  current_pin: z.nullable(GroupPin),
  new_pin: GroupPin,
  grant: PinGrant,
  device_id: MemberDeviceId,
});
export type SetPinRequest = z.infer<typeof SetPinRequest>;

/** Body of `POST /v1/groups/{id}/pin/remove`. Every grant is revoked. */
export const RemovePinRequest = z.strictObject({
  current_pin: GroupPin,
});
export type RemovePinRequest = z.infer<typeof RemovePinRequest>;

/**
 * Body of `POST /v1/groups/{id}/link`: replace the group token (D26). The device makes the new
 * token like at group create, so a lost response cannot lose the key. Every grant is revoked;
 * when the group has a PIN, `grant` becomes the grant of this device. A retry with the new token
 * as the Bearer token and the same body is a no-op success.
 */
export const RotateLinkRequest = z.strictObject({
  token: GroupToken,
  grant: PinGrant,
  device_id: MemberDeviceId,
});
export type RotateLinkRequest = z.infer<typeof RotateLinkRequest>;

/** Response body of the PIN and link routes. It never holds a token, grant, or PIN. */
export const GroupSecurityResponse = z.strictObject({
  pin_set: z.boolean(),
});
export type GroupSecurityResponse = z.infer<typeof GroupSecurityResponse>;

/**
 * Who may create a group on this server. `open`: anyone, with `POST /v1/groups` (the default).
 * `operator`: only the person who runs the server, with `balance-admin groups create`.
 */
export const GROUP_CREATION_MODES = ['open', 'operator'] as const;
/** Group creation mode type. */
export type GroupCreationMode = (typeof GROUP_CREATION_MODES)[number];

/**
 * Body of `GET /v1/instance`: public settings of this server that the app reads at start. No
 * auth. Nothing sensitive: two settings.
 */
export const InstanceResponse = z.strictObject({
  group_creation: z.enum(GROUP_CREATION_MODES),
  /**
   * True when the server offers the public demo group (D36, `DEMO_GROUP=on`). Optional, so an
   * older server still parses; absent means no demo.
   */
  demo: z.optional(z.boolean()),
  /**
   * True when the server offers passkey accounts (D52, `PASSKEY_ORIGIN`). Optional, so an older
   * server still parses; absent means no accounts.
   */
  accounts: z.optional(z.boolean()),
  /** True when the server sends push notifications (D61). Absent: it does not. */
  push: z.optional(z.boolean()),
  /**
   * SSO sign-in (D57, `SSO_ISSUER`): the name on the button, and whether it is the only way in.
   * Absent: no SSO.
   */
  sso: z.optional(
    z.strictObject({
      name: z.string().check(z.minLength(1), z.maxLength(40)),
      only: z.boolean(),
    }),
  ),
});
export type InstanceResponse = z.infer<typeof InstanceResponse>;

/**
 * Body of `GET /v1/demo` (D36): the link of the current demo group. Public on purpose: the demo
 * group is open to anyone. The token opens this one group only, and the next reset replaces it.
 */
export const DemoResponse = z.strictObject({
  group_id: GroupId,
  token: GroupToken,
  ...DemoInfo.shape,
});
export type DemoResponse = z.infer<typeof DemoResponse>;
