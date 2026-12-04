import { z } from 'zod';
import { MAX_CATEGORY_ICON_LENGTH, MAX_CATEGORY_NAME_LENGTH } from '../limits';
import { label } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/** Full custom category state. `icon` is a short icon key or emoji. */
export const CategoryStatePayload = z.strictObject({
  name: label(MAX_CATEGORY_NAME_LENGTH),
  icon: label(MAX_CATEGORY_ICON_LENGTH),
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
