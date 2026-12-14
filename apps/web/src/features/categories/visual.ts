import { customColor, resolveCategory, type ProjectionState } from '@balance/core';
import type { CategoryColor } from '@balance/schema';
import { LINE_ICONS, type LineIconKey } from './line-icons';

/**
 * How a category looks in a list (approved category icon spec, gap 53, project file
 * balance-design/build/category-icons.md): a round tile in the tone of its chart colour, with a
 * Lucide line icon. Line art only (user, gap 96): an emoji that an older group stored is not shown.
 */
export interface CategoryVisual {
  /** Chart colour token: the category's own, or the parent's for a sub-category. */
  tone: CategoryColor;
  icon: LineIconKey;
}

/** The line icon of each built-in category, by seed id. */
export const BUILT_IN_ICONS: Readonly<Record<string, LineIconKey>> = {
  food: 'shopping-cart',
  'eating-out': 'utensils',
  rent: 'house',
  accommodation: 'bed-double',
  utilities: 'lightbulb',
  transport: 'car',
  travel: 'plane',
  clothing: 'shirt',
  entertainment: 'ticket',
  household: 'spray-can',
  health: 'pill',
  gifts: 'gift',
  subscriptions: 'repeat',
  other: 'package',
  water: 'droplet',
  electricity: 'zap',
  gas: 'flame',
  internet: 'wifi',
  'council-tax': 'landmark',
  phone: 'smartphone',
  fuel: 'fuel',
  'public-transport': 'bus',
  parking: 'square-parking',
};

/** The icons New category offers, in order. */
export const PICKER_ICONS: readonly LineIconKey[] = [
  'tag',
  'utensils',
  'coffee',
  'wine',
  'beer',
  'shopping-cart',
  'shirt',
  'house',
  'bed-double',
  'car',
  'bus',
  'plane',
  'bike',
  'fuel',
  'ticket',
  'music',
  'gamepad-2',
  'book-open',
  'graduation-cap',
  'briefcase',
  'dumbbell',
  'heart',
  'pill',
  'baby',
  'paw-print',
  'gift',
  'sparkles',
  'wrench',
  'waves',
  'smartphone',
  'wifi',
  'zap',
];

/** The icon for a category when none is stored. */
const FALLBACK_ICON: LineIconKey = 'tag';

function isLineIcon(value: string): value is LineIconKey {
  return Object.hasOwn(LINE_ICONS, value);
}

type Info = ReturnType<typeof resolveCategory>;

/**
 * A category's own icon: a built-in's line icon or a stored line icon key. Anything else stored
 * (no icon, an older emoji) has none, so the parent's icon or the tag stands in (gap 96).
 */
function ownIcon(info: Info): LineIconKey | null {
  if (!info.custom) return BUILT_IN_ICONS[info.categoryId] ?? null;
  const stored = info.icon.trim();
  return isLineIcon(stored) ? stored : null;
}

/** The tile of a stored category ID. */
export function categoryVisual(
  state: Pick<ProjectionState, 'categories'>,
  id: string,
): CategoryVisual {
  const info = resolveCategory(state, id);
  const top = info.parent ?? info;
  const icon =
    ownIcon(info) ?? (info.parent === null ? null : ownIcon(info.parent)) ?? FALLBACK_ICON;
  return { tone: top.color, icon };
}

/**
 * The tile of a category being made or edited (boards CategoryNew, CategoryEdit): inside a parent
 * it takes the parent's tone, else the tone its ID picks; the icon picked, else the parent's, else
 * the tag.
 */
export function draftVisual(
  state: Pick<ProjectionState, 'categories'>,
  id: string,
  parentId: string,
  icon: string,
): CategoryVisual {
  const parent = parentId === '' ? null : categoryVisual(state, parentId);
  const own = icon.trim();
  return {
    tone: parent?.tone ?? customColor(id),
    icon: isLineIcon(own) ? own : (parent?.icon ?? FALLBACK_ICON),
  };
}
