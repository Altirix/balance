import { resolveCategory, type ProjectionState } from '@balance/core';
import type { CategoryColor } from '@balance/schema';
import { LINE_ICONS, type LineIconKey } from './line-icons';

/**
 * How a category looks in a list (approved category icon spec, gap 53, project file
 * balance-design/build/category-icons.md): a round tile in the tone of its chart colour, with a
 * Lucide line icon, or the emoji that an older custom category stored.
 */
export interface CategoryVisual {
  /** Chart colour token: the category's own, or the parent's for a sub-category. */
  tone: CategoryColor;
  icon: { kind: 'line'; key: LineIconKey } | { kind: 'emoji'; text: string };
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
  'scissors',
  'smartphone',
  'wifi',
  'zap',
];

/** The icon for a category when none is stored. */
export const FALLBACK_ICON: LineIconKey = 'tag';

export function isLineIcon(value: string): value is LineIconKey {
  return Object.hasOwn(LINE_ICONS, value);
}

type Info = ReturnType<typeof resolveCategory>;

/** A category's own icon: a built-in's line icon, a stored line icon key, or a stored emoji. */
function ownIcon(info: Info): CategoryVisual['icon'] | null {
  if (!info.custom) {
    const key = BUILT_IN_ICONS[info.categoryId];
    return key === undefined ? null : { kind: 'line', key };
  }
  const stored = info.icon.trim();
  if (stored === '') return null;
  return isLineIcon(stored) ? { kind: 'line', key: stored } : { kind: 'emoji', text: stored };
}

/** The tile of a stored category ID. */
export function categoryVisual(
  state: Pick<ProjectionState, 'categories'>,
  id: string,
): CategoryVisual {
  const info = resolveCategory(state, id);
  const top = info.parent ?? info;
  const icon = ownIcon(info) ??
    (info.parent === null ? null : ownIcon(info.parent)) ?? { kind: 'line', key: FALLBACK_ICON };
  return { tone: top.color, icon };
}
