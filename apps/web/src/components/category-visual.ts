import { customColor, resolveCategory, type ProjectionState } from '@balance/core';
import type { CategoryColor } from '@balance/schema';
import { LINE_ICONS, type LineIconKey } from './category-icons';

/**
 * How a category looks in a list (approved category icon spec, gap 53, project file
 * balance-design/build/category-icons.md): a round tile in the tone of its chart colour, with a
 * Lucide line icon. Line art only (user, gap 96): an emoji that an older group stored is not shown.
 */
export interface CategoryVisual {
  /** Chart colour token: the category's own, or the parent's for a sub-category; `group` is the accent. */
  tone: CategoryColor | 'group';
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

/** The editor's tile before a category is chosen (card-reuse sheet 17). */
export const UNCHOSEN_VISUAL: CategoryVisual = { tone: 'group', icon: 'tag' };

/** The icon for a category when none is stored. */
const FALLBACK_ICON: LineIconKey = 'tag';

/** A stored icon when it is a line icon key; an older emoji or nothing is not shown (gap 96). */
function lineIcon(stored: string): LineIconKey | null {
  const key = stored.trim();
  return isLineIconKey(key) ? key : null;
}

function isLineIconKey(key: string): key is LineIconKey {
  return Object.hasOwn(LINE_ICONS, key);
}

/** A category's own icon: a built-in's line icon, or a stored line icon key. */
function ownIcon(info: ReturnType<typeof resolveCategory>): LineIconKey | null {
  return info.custom ? lineIcon(info.icon) : (BUILT_IN_ICONS[info.categoryId] ?? null);
}

/** The tile of a stored category ID: the top-level tone; its own icon, the parent's, or the tag. */
export function categoryVisual(
  state: Pick<ProjectionState, 'categories'>,
  id: string,
): CategoryVisual {
  const info = resolveCategory(state, id);
  const parentIcon = info.parent === null ? null : ownIcon(info.parent);
  return { tone: (info.parent ?? info).color, icon: ownIcon(info) ?? parentIcon ?? FALLBACK_ICON };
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
  return {
    tone: parent?.tone ?? customColor(id),
    icon: lineIcon(icon) ?? parent?.icon ?? FALLBACK_ICON,
  };
}
