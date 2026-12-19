/**
 * Each item of a list with a React key: the key `keyOf` gives it, and a count after it for the
 * second and later items with the same key. For lists of text (the reader's notes, the checks)
 * that have no ID: the same text twice still gets two keys.
 */
export function keyed<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
): { key: string; item: T }[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = keyOf(item);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: n === 1 ? base : `${base}#${n}`, item };
  });
}

/** The text itself as its key. */
export const textKey = (text: string): string => text;
