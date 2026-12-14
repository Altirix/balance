/** Range presets of the Summaries screen, in display order. */
export const RANGE_KEYS = ['thisMonth', 'lastMonth', 'thisYear', 'all', 'custom'] as const;

/** Key of one range preset. */
export type RangeKey = (typeof RANGE_KEYS)[number];

