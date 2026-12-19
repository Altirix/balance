import type { ItemId, MemberId } from '@balance/schema';

/*
 * Core reads member and item IDs from projection state and from its callers as plain strings:
 * they are state keys, and tests use short names. Where core builds a schema value (a split, a
 * share line, a receipt line) from such an ID, it brands the ID here, so the trust point is in
 * one place. There is no UUID check: the event schema checks the form where events are written
 * (`ClientEvent`, `ExpenseCreatedPayload`).
 */

/** Brands a member ID that core read from state or took from a caller. */
export function asMemberId(id: string): MemberId {
  if (!isIdText<MemberId>(id)) throw new TypeError('A member ID must be a string');
  return id;
}

/** Brands an item ID from a caller's ID source (`newItemId`). */
export function asItemId(id: string): ItemId {
  if (!isIdText<ItemId>(id)) throw new TypeError('An item ID must be a string');
  return id;
}

/** True for a string. Plain JavaScript callers can pass anything. */
function isIdText<T extends string>(id: unknown): id is T {
  return typeof id === 'string';
}
