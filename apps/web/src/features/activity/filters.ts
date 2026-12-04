import type { ActivityEntry, FilterKey } from './types';

/** Entries that match a filter chip, in the same order. */
export function applyFilter(
  entries: readonly ActivityEntry[],
  filter: FilterKey,
): readonly ActivityEntry[] {
  return filter === 'all' ? entries : entries.filter((e) => e.filters.includes(filter));
}

/** Entries shown for a page size: the newest `limit` of the filtered feed. */
export function pageOf(entries: readonly ActivityEntry[], limit: number): readonly ActivityEntry[] {
  return entries.slice(0, limit);
}

/** Entries that the feed renders first, and how many more each "load more" adds. */
export const PAGE_SIZE = 50;
