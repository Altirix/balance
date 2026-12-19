/**
 * Checked index access. With `noUncheckedIndexedAccess`, `list[i]` is `T | undefined` even when
 * the index is in range by construction. `at` returns the item, or throws when there is none: a
 * broken invariant fails loudly instead of flowing on as `undefined` or `NaN`.
 */
export function at<T>(list: ArrayLike<T>, index: number): T {
  const value = list[index];
  if (value === undefined) throw new RangeError(`No item at index ${index}`);
  return value;
}

/** The value, or a thrown error naming what is missing. For lookups that cannot miss. */
export function defined<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new RangeError(`Missing ${what}`);
  return value;
}

/**
 * `map[key]` when the map holds `key` as its own key, else undefined. Record maps are plain
 * objects keyed by IDs from events, so an ID such as `constructor` or `__proto__` must never
 * read the object prototype as a record.
 */
export function ownEntry<T>(map: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}

/** The keys of a record with known keys, in insertion order, typed as those keys. */
export function keysOf<K extends string>(record: Readonly<Partial<Record<K, unknown>>>): K[] {
  return Object.keys(record).filter((key): key is K => Object.hasOwn(record, key));
}

/** True for an object (not null, not an array): its keys can be read as unknown values. */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
