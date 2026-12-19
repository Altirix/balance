import { MAX_CUSTOM_CATEGORIES, type ClientEvent } from '@balance/schema';
import { revisionsOf, type IndexedState, type ProjectionState } from '@balance/core';

/** Custom sub-categories count too (D37); default ones are not entities. */
export const CATEGORY_LIMIT_REASON = `A group has at most ${MAX_CUSTOM_CATEGORIES} custom categories that are not archived. Archive one first.`;

function stagedCategories(state: ProjectionState, batchId: string): number {
  const staged = Object.hasOwn(state.stagedBatches, batchId) ? state.stagedBatches[batchId] : [];
  return (staged ?? []).filter((e) => e.type === 'category.created').length;
}

/**
 * A create, a commit of staged creates (S5; a batch with none is never refused), or a rollback that
 * unarchives. An API rule only.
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
  if (restored === undefined || ('archived' in restored.record && restored.record.archived)) {
    return false;
  }
  return state.liveCategoryCount() >= MAX_CUSTOM_CATEGORIES;
}
