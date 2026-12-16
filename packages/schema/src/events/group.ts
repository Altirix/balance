import { z } from 'zod';
import { MAX_GROUP_NAME_LENGTH } from '../limits';
import { CurrencyCode, TimeZone, label } from '../primitives';
import { eventBody } from './common';

/** Payload of `group.created`. */
export const GroupCreatedPayload = z.strictObject({
  name: label(MAX_GROUP_NAME_LENGTH),
  base_currency: CurrencyCode,
  time_zone: TimeZone,
});
/** `group.created` payload type. */
export type GroupCreatedPayload = z.infer<typeof GroupCreatedPayload>;

/** Payload of `group.updated`. Base currency cannot change (O7). */
export const GroupUpdatedPayload = z.strictObject({
  name: label(MAX_GROUP_NAME_LENGTH),
  time_zone: TimeZone,
});
/** `group.updated` payload type. */
export type GroupUpdatedPayload = z.infer<typeof GroupUpdatedPayload>;

const entity = z.literal('group');

/** Event bodies for the group entity. */
export const groupEventBodies = [
  eventBody('group.created', entity, GroupCreatedPayload),
  eventBody('group.updated', entity, GroupUpdatedPayload),
] as const;
