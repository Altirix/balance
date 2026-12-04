/** Range presets of the Summaries screen, in display order. */
export const RANGE_KEYS = ['thisMonth', 'lastMonth', 'thisYear', 'all', 'custom'] as const;

/** Key of one range preset. */
export type RangeKey = (typeof RANGE_KEYS)[number];

/** Range shown when the screen opens. */
export const DEFAULT_RANGE_KEY: RangeKey = 'thisMonth';

/** The month chart shows at most this many of the newest months. */
export const MAX_MONTH_BARS = 12;
