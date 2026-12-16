import { z } from 'zod/mini';
import { CategoryId } from '../ids';
import { MAX_CATEGORY_ICON_LENGTH, MAX_CATEGORY_NAME_LENGTH } from '../limits';
import { label } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/**
 * Full custom category state. Carried by `category.created` and `category.updated`. `icon` is a short icon key or emoji. `parent_id` (optional) makes
 * the category a sub-category of a top-level category, default or custom (D37, I27). Absent: a
 * top-level category, as before the field existed. Only one level; the rules are in core.
 */
export const CategoryCreatedPayload = z.strictObject({
  name: label(MAX_CATEGORY_NAME_LENGTH),
  icon: label(MAX_CATEGORY_ICON_LENGTH),
  parent_id: z.optional(CategoryId),
});
export type CategoryCreatedPayload = z.infer<typeof CategoryCreatedPayload>;

const entity = z.literal('category');

/** Event bodies for the category entity. */
export const categoryEventBodies = [
  eventBody('category.created', entity, CategoryCreatedPayload),
  eventBody('category.updated', entity, CategoryCreatedPayload),
  eventBody('category.archived', entity, EmptyPayload),
] as const;
