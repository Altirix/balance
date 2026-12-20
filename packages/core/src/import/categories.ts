import { categoryById, type SeedCategoryId } from '@balance/schema';

/** A lookup table from names grouped by seed category; a string is a list of code points. */
function byName(groups: Partial<Record<SeedCategoryId, readonly string[] | string>>) {
  const map = new Map<string, string>();
  for (const [id, names] of Object.entries(groups)) {
    for (const name of Array.from(names ?? '')) map.set(name, id);
  }
  return map;
}

/** Splitwise category names (English export), lower case. Any other name maps to `other`. */
const SPLITWISE_CATEGORIES = byName({
  other: ['general'],
  'eating-out': ['dining out'],
  food: ['groceries', 'liquor', 'food and drink - other'],
  rent: ['rent', 'mortgage'],
  household: [
    'household supplies',
    'furniture',
    'maintenance',
    'cleaning',
    'pets',
    'services',
    'home - other',
  ],
  utilities: ['electricity', 'heat/gas', 'water', 'trash', 'utilities - other'],
  internet: ['tv/phone/internet'],
  transport: ['parking', 'car', 'bus/train', 'taxi', 'bicycle', 'transportation - other'],
  fuel: ['gas/fuel'],
  travel: ['plane'],
  accommodation: ['hotel'],
  entertainment: ['games', 'movies', 'music', 'sports', 'entertainment - other'],
  health: ['medical expenses'],
  gifts: ['gifts'],
  clothing: ['clothing'],
});

/** Seed category id for a Splitwise category name; `other` when the name is not known. */
function splitwiseCategoryId(name: string): string {
  return SPLITWISE_CATEGORIES.get(name.trim().toLowerCase()) ?? 'other';
}

/** Category entity ID (the `category_id` of an expense) for a Splitwise category name. */
export function splitwiseCategoryEntityId(name: string): string {
  return categoryById(splitwiseCategoryId(name)).entityId;
}

/**
 * Settle Up often writes the category as one emoji (04 Algorithms section 11.8). Each string
 * holds single code point emoji; variation selectors and skin tones are removed before lookup.
 */
const SETTLEUP_EMOJI = byName({
  'eating-out': '🍔🍕🍽🍴🍝🍜🍣🌮🍟🍺🍻🍷🍸🍹☕',
  food: '🛒🥦🍎🥖🧀',
  rent: '🏠🏡',
  household: '🛋🧹🧺🧻🔧🐶🐱',
  utilities: '💡⚡🔥💧',
  internet: '📱📶🌐💻📺',
  transport: '🚗🚕🚖🚌🚆🚇🚊🚋🚲🛴⛴🅿',
  fuel: '⛽',
  travel: '✈🛫🧳',
  accommodation: '🏨🛏⛺🏕',
  entertainment: '🎉🎬🎮🎵🎤🎳🎟🎫🎭⚽⛷🏊',
  health: '💊🏥🩺⚕',
  gifts: '🎁',
  clothing: '👕👗👟👖',
});

/** Words Settle Up users often type, beside the Splitwise names; sub-category words map to it. */
const SETTLEUP_WORDS = byName({
  food: ['food', 'food and drink'],
  'eating-out': ['restaurant', 'restaurants', 'drinks', 'bar'],
  transport: ['transport', 'transportation'],
  fuel: ['fuel', 'petrol'],
  travel: ['flights', 'travel'],
  accommodation: ['accommodation'],
  entertainment: ['entertainment', 'tickets'],
  utilities: ['utilities', 'bills', 'energy'],
  electricity: ['electricity', 'electric'],
  water: ['water'],
  'council-tax': ['council tax'],
  phone: ['phone'],
  internet: ['internet'],
  parking: ['parking'],
  'public-transport': ['public transport'],
  household: ['household'],
  health: ['health'],
  subscriptions: ['subscriptions'],
});

/** Variation selectors, zero width joiner, and skin tone modifiers. */
const EMOJI_EXTRAS = /\uFE0E|\uFE0F|\u200D|\uD83C[\uDFFB-\uDFFF]/g;

/** Seed category id for a Settle Up category cell; `other` when the cell is not known. */
export function settleUpCategoryId(cell: string): string {
  const text = cell.normalize('NFC').trim();
  if (text === '') return 'other';
  const bare = text.replace(EMOJI_EXTRAS, '');
  // "🍔 Food": the first code point decides when it is a known emoji.
  const emoji = SETTLEUP_EMOJI.get(bare) ?? SETTLEUP_EMOJI.get(Array.from(bare)[0] ?? '');
  if (emoji !== undefined) return emoji;
  const word = bare
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .trim()
    .toLowerCase();
  return SETTLEUP_WORDS.get(word) ?? splitwiseCategoryId(word);
}

/** Category entity ID (the `category_id` of an expense) for a Settle Up category cell. */
export function settleUpCategoryEntityId(cell: string): string {
  return categoryById(settleUpCategoryId(cell)).entityId;
}
