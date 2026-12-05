import { z } from 'zod';

/** Entity types that an event can change (data model section 3). */
export const ENTITY_TYPES = [
  'group',
  'member',
  'expense',
  'settlement',
  'preset',
  'recurring',
  'category',
  'attachment',
  'batch',
  'budget',
] as const;
/** Entity type enum schema. */
export const EntityType = z.enum(ENTITY_TYPES);
/** Entity type. */
export type EntityType = z.infer<typeof EntityType>;

/** Payload for events that carry no fields (`none` in the catalogue). */
export const EmptyPayload = z.strictObject({});
/** Empty payload type. */
export type EmptyPayload = z.infer<typeof EmptyPayload>;

/**
 * Builds the type-specific part of an event: `type`, `entity_type`, and `payload`.
 * The envelope adds the common fields.
 */
export function eventBody<
  T extends string,
  E extends z.ZodType<EntityType>,
  P extends z.ZodType<Record<string, unknown>>,
>(type: T, entityType: E, payload: P) {
  return z.object({ type: z.literal(type), entity_type: entityType, payload });
}
