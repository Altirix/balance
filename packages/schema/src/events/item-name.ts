import { z } from 'zod/mini';
import { ItemLabel } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/**
 * A readable name a group gave to what its receipts print: "Paper towels" for KS TWL 12PK. The
 * printed name never changes but for case and spaces: another one is another entity (I31).
 */
export const ItemNameSetPayload = z.strictObject({
  printed_name: ItemLabel,
  name: ItemLabel,
});
export type ItemNameSetPayload = z.infer<typeof ItemNameSetPayload>;

const entity = z.literal('item_name');

/**
 * Event bodies for the item name entity. `item_name.set` creates the name or replaces it, so two
 * devices that name the same item offline both apply and the later one wins (D07).
 * `item_name.cleared` removes it until the next `item_name.set`.
 */
export const itemNameEventBodies = [
  eventBody('item_name.set', entity, ItemNameSetPayload),
  eventBody('item_name.cleared', entity, EmptyPayload),
] as const;
