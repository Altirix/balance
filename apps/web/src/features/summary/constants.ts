import { FIXED_CATEGORIES } from '../expenses/categories';

/**
 * Expenses still store the fixed category UUIDs of `features/expenses/categories`. This maps each
 * one to the seed category it stands for, so summaries show the right icon and colour. Remove it
 * when expenses store seed ids.
 */
const LEGACY_SEED_ID = {
  food: 'food',
  bills: 'utilities',
  fun: 'entertainment',
  travel: 'travel',
  other: 'other',
} as const;

/** Legacy fixed category ID to seed category ID, for core `summarize`. */
export const CATEGORY_ALIASES: ReadonlyMap<string, string> = new Map(
  FIXED_CATEGORIES.map((c): [string, string] => [c.id, LEGACY_SEED_ID[c.key]]),
);

/** Range presets of the Summaries screen, in display order. */
export const RANGE_KEYS = ['thisMonth', 'lastMonth', 'thisYear', 'all', 'custom'] as const;

/** Key of one range preset. */
export type RangeKey = (typeof RANGE_KEYS)[number];

/** Range shown when the screen opens. */
export const DEFAULT_RANGE_KEY: RangeKey = 'thisMonth';

/** The month chart shows at most this many of the newest months. */
export const MAX_MONTH_BARS = 12;
