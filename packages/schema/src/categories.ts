/**
 * Chart colour tokens and their hex values (D23). The repo has no shared palette yet, so the
 * palette lives here. Each value is a mid-tone, so it reads on both light and dark backgrounds.
 * Charts also print the category name and amount, so colour is never the only signal (05 User
 * flows).
 */
export const CATEGORY_PALETTE = {
  red: '#dc2626',
  orange: '#ea580c',
  amber: '#ca8a04',
  lime: '#65a30d',
  green: '#16a34a',
  teal: '#0d9488',
  cyan: '#0891b2',
  sky: '#0284c7',
  blue: '#2563eb',
  indigo: '#4f46e5',
  violet: '#7c3aed',
  purple: '#9333ea',
  fuchsia: '#c026d3',
  pink: '#db2777',
  brown: '#92400e',
  slate: '#475569',
} as const;

/** Chart colour token name, a key of `CATEGORY_PALETTE`. */
export type CategoryColor = keyof typeof CATEGORY_PALETTE;

/**
 * Default categories for shared expenses (F15-A1, D23). The list is fixed in this file, and every
 * group can add custom categories on top (F15-A2). Ids are stable kebab-case strings and never
 * change once released. Icons are single emoji characters, so no icon library or network asset is
 * needed. Default sub-categories (D37) are a second fixed list, each naming its top-level parent.
 */

/** One default category. */
export interface CategorySeed {
  /** Stable kebab-case id. Never changes. */
  readonly id: string;
  /**
   * The `category_id` that an expense stores for this category. A valid UUIDv7 string with a
   * zero timestamp, so it never clashes with an ID that a device makes. Never changes.
   */
  readonly entityId: string;
  /** English name shown in the UI and in charts. */
  readonly label: string;
  /** One emoji character. */
  readonly icon: string;
  /** Chart colour token, a key of `CATEGORY_PALETTE`. */
  readonly color: CategoryColor;
  /**
   * Seed id of the top-level default category that this one is a sub-category of (I27). Absent
   * for a top-level category. Only one level: a parent never has a parent itself.
   */
  readonly parent?: string;
}

/** Freezes one seed entry, so no caller can change it. */
function seed<const T extends CategorySeed>(entry: T): Readonly<T> {
  return Object.freeze(entry);
}

/** Fallback for any id that is not in the default list, and the custom "other" bucket. */
const OTHER_CATEGORY = seed({
  id: 'other',
  entityId: '00000000-0000-7000-8000-000000000005',
  label: 'Other',
  icon: '📦',
  color: 'slate',
});

/** Top-level default categories in display order. Frozen, with every entry frozen. */
export const DEFAULT_CATEGORIES = Object.freeze([
  seed({
    id: 'food',
    entityId: '00000000-0000-7000-8000-000000000001',
    label: 'Food',
    icon: '🛒',
    color: 'lime',
  }),
  seed({
    id: 'eating-out',
    entityId: '00000000-0000-7000-8000-000000000006',
    label: 'Eating out',
    icon: '🍕',
    color: 'orange',
  }),
  seed({
    id: 'rent',
    entityId: '00000000-0000-7000-8000-000000000007',
    label: 'Rent',
    icon: '🏠',
    color: 'indigo',
  }),
  seed({
    id: 'accommodation',
    entityId: '00000000-0000-7000-8000-000000000008',
    label: 'Accommodation',
    icon: '🏨',
    color: 'violet',
  }),
  seed({
    id: 'utilities',
    entityId: '00000000-0000-7000-8000-000000000002',
    label: 'Utilities',
    icon: '💡',
    color: 'amber',
  }),
  seed({
    id: 'transport',
    entityId: '00000000-0000-7000-8000-00000000000a',
    label: 'Transport',
    icon: '🚆',
    color: 'blue',
  }),
  seed({
    id: 'travel',
    entityId: '00000000-0000-7000-8000-000000000004',
    label: 'Travel',
    icon: '🧳',
    color: 'teal',
  }),
  seed({
    id: 'clothing',
    entityId: '00000000-0000-7000-8000-00000000000c',
    label: 'Clothing',
    icon: '👕',
    color: 'pink',
  }),
  seed({
    id: 'entertainment',
    entityId: '00000000-0000-7000-8000-000000000003',
    label: 'Entertainment',
    icon: '🎬',
    color: 'purple',
  }),
  seed({
    id: 'household',
    entityId: '00000000-0000-7000-8000-00000000000d',
    label: 'Household',
    icon: '🧹',
    color: 'cyan',
  }),
  seed({
    id: 'health',
    entityId: '00000000-0000-7000-8000-00000000000e',
    label: 'Health',
    icon: '💊',
    color: 'green',
  }),
  seed({
    id: 'gifts',
    entityId: '00000000-0000-7000-8000-00000000000f',
    label: 'Gifts',
    icon: '🎁',
    color: 'fuchsia',
  }),
  seed({
    id: 'subscriptions',
    entityId: '00000000-0000-7000-8000-000000000010',
    label: 'Subscriptions',
    icon: '🔁',
    color: 'brown',
  }),
  OTHER_CATEGORY,
] as const);

/**
 * Default sub-categories (D37, I27), grouped by parent in display order. Internet and Fuel were
 * top-level defaults before sub-categories existed; they keep their ids and entity IDs and are
 * now filed under Utilities and Transport. Frozen, with every entry frozen.
 */
export const DEFAULT_SUBCATEGORIES = Object.freeze([
  seed({
    id: 'water',
    entityId: '00000000-0000-7000-8000-000000000011',
    label: 'Water',
    icon: '💧',
    color: 'cyan',
    parent: 'utilities',
  }),
  seed({
    id: 'electricity',
    entityId: '00000000-0000-7000-8000-000000000012',
    label: 'Electricity',
    icon: '⚡',
    color: 'amber',
    parent: 'utilities',
  }),
  seed({
    id: 'gas',
    entityId: '00000000-0000-7000-8000-000000000013',
    label: 'Gas',
    icon: '🔥',
    color: 'orange',
    parent: 'utilities',
  }),
  seed({
    id: 'internet',
    entityId: '00000000-0000-7000-8000-000000000009',
    label: 'Internet',
    icon: '📶',
    color: 'sky',
    parent: 'utilities',
  }),
  seed({
    id: 'council-tax',
    entityId: '00000000-0000-7000-8000-000000000014',
    label: 'Council tax',
    icon: '🏛️',
    color: 'slate',
    parent: 'utilities',
  }),
  seed({
    id: 'phone',
    entityId: '00000000-0000-7000-8000-000000000015',
    label: 'Phone',
    icon: '📱',
    color: 'violet',
    parent: 'utilities',
  }),
  seed({
    id: 'fuel',
    entityId: '00000000-0000-7000-8000-00000000000b',
    label: 'Fuel',
    icon: '⛽',
    color: 'red',
    parent: 'transport',
  }),
  seed({
    id: 'public-transport',
    entityId: '00000000-0000-7000-8000-000000000016',
    label: 'Public transport',
    icon: '🚌',
    color: 'teal',
    parent: 'transport',
  }),
  seed({
    id: 'parking',
    entityId: '00000000-0000-7000-8000-000000000017',
    label: 'Parking',
    icon: '🅿️',
    color: 'indigo',
    parent: 'transport',
  }),
] as const);

/** Every default category: the top-level ones, then the sub-categories. */
export const SEED_CATEGORIES: readonly CategorySeed[] = Object.freeze([
  ...DEFAULT_CATEGORIES,
  ...DEFAULT_SUBCATEGORIES,
]);

/** Id of one default category, top-level or sub-category. */
export type SeedCategoryId =
  (typeof DEFAULT_CATEGORIES)[number]['id'] | (typeof DEFAULT_SUBCATEGORIES)[number]['id'];

/**
 * Lookup table from id or entity ID to default category. A Map, so ids such as `__proto__`
 * never match.
 */
const CATEGORY_BY_ID: ReadonlyMap<string, CategorySeed> = new Map(
  SEED_CATEGORIES.flatMap((category): [string, CategorySeed][] => [
    [category.id, category],
    [category.entityId, category],
  ]),
);

/** True when the id or entity ID belongs to a default category. */
export function isSeedCategory(id: string): boolean {
  return CATEGORY_BY_ID.has(id);
}

/**
 * Returns the default category with this id or entity ID, or the "other" category when it is
 * unknown.
 */
export function categoryById(id: string): CategorySeed {
  return CATEGORY_BY_ID.get(id) ?? OTHER_CATEGORY;
}

/** The default sub-categories of a top-level default category (seed id), in display order. */
export function seedSubcategories(parentId: string): readonly CategorySeed[] {
  return DEFAULT_SUBCATEGORIES.filter((category) => category.parent === parentId);
}
