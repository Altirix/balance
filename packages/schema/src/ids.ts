import { uuidv7 } from 'uuidv7';
import { z } from 'zod/mini';
import { MAX_DEVICE_ID_LENGTH, UUID_LENGTH } from './limits';

/** Lower-case canonical UUIDv7: version nibble 7, RFC 9562 variant bits 10xx. */
const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Makes a new UUIDv7 string. IDs from one process sort in creation order (D06). */
export function newId(): string {
  return uuidv7();
}

/** True when the value is a lower-case canonical UUIDv7 string. */
export function isUuidV7(value: unknown): value is string {
  return typeof value === 'string' && UUID_V7_PATTERN.test(value);
}

/** Plain UUIDv7 string schema, without a brand. */
export const UuidV7 = z
  .string()
  .check(
    z.length(UUID_LENGTH, { abort: true }),
    z.regex(UUID_V7_PATTERN, 'Expected a lower-case UUIDv7'),
  );

/** Group ID (UUIDv7). */
export const GroupId = UuidV7.brand<'GroupId'>();
export type GroupId = z.infer<typeof GroupId>;

/** Member ID (UUIDv7). */
export const MemberId = UuidV7.brand<'MemberId'>();
export type MemberId = z.infer<typeof MemberId>;

/** Event ID (UUIDv7). Idempotency key for push. */
export const EventId = UuidV7.brand<'EventId'>();
export type EventId = z.infer<typeof EventId>;

/** Expense ID (UUIDv7). */
export const ExpenseId = UuidV7.brand<'ExpenseId'>();
export type ExpenseId = z.infer<typeof ExpenseId>;

/** Expense item ID (UUIDv7). */
export const ItemId = UuidV7.brand<'ItemId'>();
export type ItemId = z.infer<typeof ItemId>;

/** Settlement ID (UUIDv7). */
export const SettlementId = UuidV7.brand<'SettlementId'>();
export type SettlementId = z.infer<typeof SettlementId>;

/** Preset ID (UUIDv7). */
export const PresetId = UuidV7.brand<'PresetId'>();
export type PresetId = z.infer<typeof PresetId>;

/** Recurring bill ID (UUIDv7). */
export const RecurringBillId = UuidV7.brand<'RecurringBillId'>();
export type RecurringBillId = z.infer<typeof RecurringBillId>;

/** Category ID (UUIDv7). */
export const CategoryId = UuidV7.brand<'CategoryId'>();
export type CategoryId = z.infer<typeof CategoryId>;

/** Attachment ID (UUIDv7). */
export const AttachmentId = UuidV7.brand<'AttachmentId'>();
export type AttachmentId = z.infer<typeof AttachmentId>;

/** Import batch ID (UUIDv7). */
export const BatchId = UuidV7.brand<'BatchId'>();
export type BatchId = z.infer<typeof BatchId>;

/** Any entity ID that an event can change (UUIDv7). */
export const EntityId = UuidV7.brand<'EntityId'>();
export type EntityId = z.infer<typeof EntityId>;

/** Device ID that the recurring bill worker uses (data model section 3). */
export const SYSTEM_DEVICE_ID = 'system';

/**
 * Device ID: a random ID of 8 to 64 URL-safe characters, or the literal `system` for the worker.
 * The data model gives no format, so this is a structural guard only.
 * A device ID is an unauthenticated claim by the sender (F7): any link holder can send any value,
 * including a device ID copied from the log. Only `system` is reserved, and only for system
 * authors (see `checkEnvelope`). Never treat it as proof of which device wrote an event.
 */
export const DeviceId = z
  .string()
  .check(
    z.maxLength(MAX_DEVICE_ID_LENGTH, { abort: true }),
    z.regex(/^(?:system|[A-Za-z0-9_-]{8,64})$/, 'Expected a random device ID or "system"'),
  )
  .brand<'DeviceId'>();
export type DeviceId = z.infer<typeof DeviceId>;
