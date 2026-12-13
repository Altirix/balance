import {
  categoryById,
  CATEGORY_PALETTE,
  isSeedCategory,
  type CategoryColor,
} from '@balance/schema';
import type { ProjectionState } from '../projection/state';

/** A stored category ID as every screen shows it: summaries, budgets, lists, and exports. */
export interface CategoryInfo {
  /**
   * The key that groups expenses: the seed id ("food") for a default category, the entity ID for
   * a custom one, "other" for an unknown ID.
   */
  readonly categoryId: string;
  readonly name: string;
  readonly icon: string;
  readonly color: CategoryColor;
  /** True for a custom category of the group. */
  readonly custom: boolean;
  /**
   * The top-level category that this one is a sub-category of (D37, I27), or null for a
   * top-level category. A parent never has a parent itself, so its own `parent` is null.
   */
  readonly parent: CategoryInfo | null;
}

const COLOR_TOKENS = Object.keys(CATEGORY_PALETTE) as CategoryColor[];

/**
 * Stable colour for a custom category, from its id: FNV-1a (32 bit) mod 16, in palette order
 * (category icon spec, gap 53). Integer maths, so every device agrees.
 */
export function customColor(id: string): CategoryColor {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return COLOR_TOKENS[hash % COLOR_TOKENS.length] as CategoryColor;
}

/**
 * The stored ID of the parent of a category (D37, I27): the entity ID of a default parent, or
 * the `parent_id` of a custom category. Null for a top-level category and for an unknown ID. The
 * same rule as `resolveCategory`: a default ID always means the default category.
 */
export function categoryParentId(
  state: Pick<ProjectionState, 'categories'>,
  id: string,
): string | null {
  if (isSeedCategory(id)) {
    const parent = categoryById(id).parent;
    return parent === undefined ? null : categoryById(parent).entityId;
  }
  const custom = Object.hasOwn(state.categories, id) ? state.categories[id] : undefined;
  return custom?.data.parent_id ?? null;
}

/** A stored category ID as one category, without its parent. */
function resolveOwn(state: Pick<ProjectionState, 'categories'>, id: string): CategoryInfo {
  if (!isSeedCategory(id)) {
    const custom = Object.hasOwn(state.categories, id) ? state.categories[id] : undefined;
    if (custom !== undefined) {
      return {
        categoryId: id,
        name: custom.data.name,
        icon: custom.data.icon,
        color: customColor(id),
        custom: true,
        parent: null,
      };
    }
  }
  const seed = categoryById(id);
  return {
    categoryId: seed.id,
    name: seed.label,
    icon: seed.icon,
    color: seed.color,
    custom: false,
    parent: null,
  };
}

/**
 * Resolves a stored category ID, the one rule for every reader. A default category wins: its
 * seed id or entity ID always means the default category (the fold refuses a custom category with
 * such an ID, I25). Then a custom category of the group, archived or not. Anything else is
 * "other". The ID is any string: expenses may carry a UUID or a seed id. A sub-category carries
 * its parent, resolved by the same rule (D37, I27).
 */
export function resolveCategory(
  state: Pick<ProjectionState, 'categories'>,
  id: string,
): CategoryInfo {
  const own = resolveOwn(state, id);
  const parentId = categoryParentId(state, id);
  return parentId === null ? own : { ...own, parent: resolveOwn(state, parentId) };
}
