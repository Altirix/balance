import { CategoryId } from '@balance/schema';

/**
 * Fixed expense categories (D23). Fixed categories are not entities in the log, so each one has
 * a constant ID. The IDs are valid UUIDv7 strings with a zero timestamp, so they never clash
 * with an ID that a device makes. The seed list with icons (M2-10) replaces this file.
 */
export const FIXED_CATEGORIES = [
  { key: 'food', id: '00000000-0000-7000-8000-000000000001' },
  { key: 'bills', id: '00000000-0000-7000-8000-000000000002' },
  { key: 'fun', id: '00000000-0000-7000-8000-000000000003' },
  { key: 'travel', id: '00000000-0000-7000-8000-000000000004' },
  { key: 'other', id: '00000000-0000-7000-8000-000000000005' },
] as const;

export type CategoryKey = (typeof FIXED_CATEGORIES)[number]['key'];

/** Category that a new expense starts with. */
export const DEFAULT_CATEGORY_KEY: CategoryKey = 'other';

export function categoryIdOf(key: CategoryKey): string {
  return FIXED_CATEGORIES.find((c) => c.key === key)?.id ?? FIXED_CATEGORIES[4].id;
}

/** Key of a stored category ID, or null for a custom category. */
export function categoryKeyOf(id: string): CategoryKey | null {
  return FIXED_CATEGORIES.find((c) => c.id === id)?.key ?? null;
}

/** Fails at load time when a constant is not a valid category ID. */
FIXED_CATEGORIES.forEach((c) => CategoryId.parse(c.id));
