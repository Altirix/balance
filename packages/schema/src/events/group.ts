import { z } from 'zod/mini';
import { MAX_GROUP_NAME_LENGTH } from '../limits';
import { CurrencyCode, TimeZone, label } from '../primitives';
import { eventBody } from './common';

/** Payload of `group.created`. */
export const GroupCreatedPayload = z.strictObject({
  name: label(MAX_GROUP_NAME_LENGTH),
  base_currency: CurrencyCode,
  time_zone: TimeZone,
});
export type GroupCreatedPayload = z.infer<typeof GroupCreatedPayload>;

/** Payload of `group.updated`. Base currency cannot change (O7). */
export const GroupUpdatedPayload = z.strictObject({
  name: label(MAX_GROUP_NAME_LENGTH),
  time_zone: TimeZone,
  /** Members who owe get a reminder to pay without anyone asking (D63). Absent keeps the choice. */
  pay_reminders: z.optional(z.boolean()),
});
export type GroupUpdatedPayload = z.infer<typeof GroupUpdatedPayload>;

const entity = z.literal('group');

/** Event bodies for the group entity. */
export const groupEventBodies = [
  eventBody('group.created', entity, GroupCreatedPayload),
  eventBody('group.updated', entity, GroupUpdatedPayload),
] as const;
