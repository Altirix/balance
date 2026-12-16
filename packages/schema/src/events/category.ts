import { z } from 'zod';
import { CategoryId } from '../ids';
import { MAX_CATEGORY_ICON_LENGTH, MAX_CATEGORY_NAME_LENGTH } from '../limits';
import { label } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/**
 * Full custom category state. `icon` is a short icon key or emoji. `parent_id` (optional) makes
 * the category a sub-category of a top-level category, default or custom (D37, I27). Absent: a
 * top-level category, as before the field existed. Only one level; the rules are in core.
 */
export const CategoryStatePayload = z.strictObject({
  name: label(MAX_CATEGORY_NAME_LENGTH),
  icon: label(MAX_CATEGORY_ICON_LENGTH),
  parent_id: CategoryId.optional(),
});

/** Payload of `category.created`. */
export const CategoryCreatedPayload = CategoryStatePayload;
/** `category.created` payload type. */
export type CategoryCreatedPayload = z.infer<typeof CategoryCreatedPayload>;

/** Payload of `category.updated`. */
export const CategoryUpdatedPayload = CategoryStatePayload;
/** `category.updated` payload type. */
export type CategoryUpdatedPayload = z.infer<typeof CategoryUpdatedPayload>;

const entity = z.literal('category');

/** Event bodies for the category entity. */
export const categoryEventBodies = [
  eventBody('category.created', entity, CategoryCreatedPayload),
  eventBody('category.updated', entity, CategoryUpdatedPayload),
  eventBody('category.archived', entity, EmptyPayload),
] as const;
