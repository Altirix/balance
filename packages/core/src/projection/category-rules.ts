import { ownEntry } from '../lookup';
import { categoryById, isSeedCategory } from '@balance/schema';
import type { ProjectionState } from './state';

/**
 * Why a custom category may not have this parent (D37, I27):
 * - `self`: the category names itself;
 * - `unknown`: the parent is neither a default category nor a custom category of the group;
 * - `parent-is-sub`: the parent is a sub-category itself (no grandchildren);
 * - `has-children`: the category has sub-categories, archived ones too, so it cannot become one.
 */
export type CategoryParentProblem = 'self' | 'unknown' | 'parent-is-sub' | 'has-children';

/**
 * True when a custom category of the group, archived or not, names `id` as its parent. Scans every
 * category: a fold reads the count that its working state keeps instead (`IndexedState`).
 */
export function hasSubcategories(state: Pick<ProjectionState, 'categories'>, id: string): boolean {
  return Object.values(state.categories).some((c) => c.data.parent_id === id);
}

/**
 * Checks the parent of the custom category `id` (I27). Null when `parentId` is absent (a
 * top-level category) or allowed. An archived parent is allowed: two devices may archive a parent
 * and add a sub-category to it offline, and the log must still fold. The screens offer only live
 * parents. The checks run in the order of the type above, so both folds give the same reason.
 * `hasChildren` answers the last check; a fold passes the O(1) lookup of its working state.
 */
export function categoryParentProblem(
  state: Pick<ProjectionState, 'categories'>,
  id: string,
  parentId: string | undefined,
  hasChildren: (id: string) => boolean = (c) => hasSubcategories(state, c),
): CategoryParentProblem | null {
  if (parentId === undefined) return null;
  if (parentId === id) return 'self';
  if (isSeedCategory(parentId)) {
    if (categoryById(parentId).parent !== undefined) return 'parent-is-sub';
  } else {
    const parent = ownEntry(state.categories, parentId);
    if (parent === undefined) return 'unknown';
    if (parent.data.parent_id !== undefined) return 'parent-is-sub';
  }
  return hasChildren(id) ? 'has-children' : null;
}
