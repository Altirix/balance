/** A name filter shows above the list when a group has more than this many members. */
export const FILTER_FROM = 12;

/** Members whose name contains the text, ignoring case and spaces around it. */
export function filterByName<T>(
  items: readonly T[],
  query: string,
  nameOf: (item: T) => string,
): T[] {
  const wanted = query.trim().toLocaleLowerCase();
  if (wanted === '') return [...items];
  return items.filter((item) => nameOf(item).toLocaleLowerCase().includes(wanted));
}
