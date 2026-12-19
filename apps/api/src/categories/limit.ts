import { MAX_CUSTOM_CATEGORIES, type ClientEvent } from '@balance/schema';
import { revisionsOf, type IndexedState, type ProjectionState } from '@balance/core';

/**
 * Fixed reason of a push result for a custom category over the limit of the group. Custom
 * sub-categories count too (D37); the default ones are not entities and never count.
 */
export const CATEGORY_LIMIT_REASON = `A group has at most ${MAX_CUSTOM_CATEGORIES} custom categories that are not archived. Archive one first.`;

/** `category.created` events staged in the import batch `batchId`. */
function stagedCategories(state: ProjectionState, batchId: string): number {
  const staged = Object.hasOwn(state.stagedBatches, batchId) ? state.stagedBatches[batchId] : [];
  return (staged ?? []).filter((e) => e.type === 'category.created').length;
}

/**
 * True when `e` would make the group hold more than `MAX_CUSTOM_CATEGORIES` custom categories
 * that are not archived:
 * - a `category.created` outside an import batch;
 * - an `import.committed` whose staged events create categories, counted all together: the
 *   commit is where they apply (Fable review S5). A batch that creates none is never refused, so
 *   a group that older servers let pass the limit can still import;
 * - an `entity.rolled_back` of an archived category to a version where it was not archived,
 *   which brings the category back.
 * `state` is the working state of the push, so categories added earlier in the same push count.
 * This is an API rule, not a projection rule: a fold must still read a log that an older server
 * accepted. A staged batch event is not refused on its own: it changes nothing until its commit.
 */
export function customCategoryLimitReached(state: IndexedState, e: ClientEvent): boolean {
  if (e.type === 'category.created') {
    return e.batch_id === null && state.liveCategoryCount() >= MAX_CUSTOM_CATEGORIES;
  }
  if (e.type === 'import.committed') {
    const added = stagedCategories(state, e.entity_id);
    return added > 0 && state.liveCategoryCount() + added > MAX_CUSTOM_CATEGORIES;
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
  return state.liveCategoryCount() >= MAX_CUSTOM_CATEGORIES;
}
