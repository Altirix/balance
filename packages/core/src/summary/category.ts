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
}

const COLOR_TOKENS = Object.keys(CATEGORY_PALETTE) as CategoryColor[];

/** Stable colour for a custom category, from its id. Integer hash, so every device agrees. */
function customColor(id: string): CategoryColor {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) % 1_000_003;
  }
  return COLOR_TOKENS[hash % COLOR_TOKENS.length] as CategoryColor;
}

/**
 * Resolves a stored category ID, the one rule for every reader. A default category wins: its
 * seed id or entity ID always means the default category (the fold refuses a custom category with
 * such an ID, I25). Then a custom category of the group, archived or not. Anything else is
 * "other". The ID is any string: expenses may carry a UUID or a seed id.
 */
export function resolveCategory(
  state: Pick<ProjectionState, 'categories'>,
  id: string,
): CategoryInfo {
  if (!isSeedCategory(id)) {
    const custom = Object.hasOwn(state.categories, id) ? state.categories[id] : undefined;
    if (custom !== undefined) {
      return {
        categoryId: id,
        name: custom.data.name,
        icon: custom.data.icon,
        color: customColor(id),
        custom: true,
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
  };
}
