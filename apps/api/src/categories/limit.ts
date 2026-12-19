import { MAX_CUSTOM_CATEGORIES, type ClientEvent } from '@balance/schema';
import { revisionsOf, type ProjectionState } from '@balance/core';

/**
 * Fixed reason of a push result for a custom category over the limit of the group. Custom
 * sub-categories count too (D37); the default ones are not entities and never count.
 */
export const CATEGORY_LIMIT_REASON = `A group has at most ${MAX_CUSTOM_CATEGORIES} custom categories that are not archived. Archive one first.`;

/** Custom categories that are not archived. Stops counting at `MAX_CUSTOM_CATEGORIES`. */
function liveCategories(state: ProjectionState): number {
  let count = 0;
  for (const record of Object.values(state.categories)) {
    if (record.archived) continue;
    count += 1;
    if (count >= MAX_CUSTOM_CATEGORIES) break;
  }
  return count;
}

/**
 * True when `e` would make the group hold more than `MAX_CUSTOM_CATEGORIES` custom categories
 * that are not archived:
 * - a `category.created` outside an import batch;
 * - an `entity.rolled_back` of an archived category to a version where it was not archived,
 *   which brings the category back.
 * `state` is the working state of the push, so categories added earlier in the same push count.
 * This is an API rule, not a projection rule: a fold must still read a log that an older server
 * accepted. Staged batch events are not counted, as for the photo limit: an import adds none.
 */
export function customCategoryLimitReached(state: ProjectionState, e: ClientEvent): boolean {
  if (e.type === 'category.created') {
    return e.batch_id === null && liveCategories(state) >= MAX_CUSTOM_CATEGORIES;
  }
  if (e.type !== 'entity.rolled_back' || e.entity_type !== 'category') return false;
  const now = state.categories[e.entity_id];
  if (now === undefined || !now.archived) return false;
  const target = e.payload.target_event_id;
  const restored = revisionsOf(state, e.entity_id).find(
    (r) => r.direct && r.record.lastEventId === target,
  );
  // An unknown target is the fold's to refuse (ROLLBACK_TARGET_INVALID).
  if (restored === undefined || ('archived' in restored.record && restored.record.archived)) {
    return false;
  }
  return liveCategories(state) >= MAX_CUSTOM_CATEGORIES;
}
