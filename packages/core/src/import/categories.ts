import { categoryById, type SeedCategoryId } from '@balance/schema';

/**
 * Splitwise category names (English export) mapped to the seed categories of
 * `packages/schema/src/categories.ts`. Names are compared lower-case with spaces trimmed. Any
 * other name, an empty cell, and a name in another language map to `other`.
 */
const SPLITWISE_CATEGORIES: ReadonlyMap<string, SeedCategoryId> = new Map<string, SeedCategoryId>([
  ['general', 'other'],
  ['dining out', 'eating-out'],
  ['groceries', 'food'],
  ['liquor', 'food'],
  ['food and drink - other', 'food'],
  ['rent', 'rent'],
  ['mortgage', 'rent'],
  ['household supplies', 'household'],
  ['furniture', 'household'],
  ['maintenance', 'household'],
  ['cleaning', 'household'],
  ['pets', 'household'],
  ['services', 'household'],
  ['home - other', 'household'],
  ['electricity', 'utilities'],
  ['heat/gas', 'utilities'],
  ['water', 'utilities'],
  ['trash', 'utilities'],
  ['utilities - other', 'utilities'],
  ['tv/phone/internet', 'internet'],
  ['parking', 'transport'],
  ['car', 'transport'],
  ['bus/train', 'transport'],
  ['taxi', 'transport'],
  ['bicycle', 'transport'],
  ['transportation - other', 'transport'],
  ['gas/fuel', 'fuel'],
  ['plane', 'travel'],
  ['hotel', 'accommodation'],
  ['games', 'entertainment'],
  ['movies', 'entertainment'],
  ['music', 'entertainment'],
  ['sports', 'entertainment'],
  ['entertainment - other', 'entertainment'],
  ['medical expenses', 'health'],
  ['gifts', 'gifts'],
  ['clothing', 'clothing'],
]);

/** Seed category id for a Splitwise category name; `other` when the name is not known. */
export function splitwiseCategoryId(name: string): SeedCategoryId {
  return SPLITWISE_CATEGORIES.get(name.trim().toLowerCase()) ?? 'other';
}

/** Category entity ID (the `category_id` of an expense) for a Splitwise category name. */
export function splitwiseCategoryEntityId(name: string): string {
  return categoryById(splitwiseCategoryId(name)).entityId;
}
