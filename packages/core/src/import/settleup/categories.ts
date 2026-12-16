import { categoryById, type SeedCategoryId } from '@balance/schema';
import { splitwiseCategoryId } from '../categories';

/**
 * Settle Up category cells mapped to the seed categories of `packages/schema/src/categories.ts`
 * (04 Algorithms section 11.8). Settle Up often writes the category as one emoji. The emoji
 * table holds common ones; variation selectors and skin tones are removed before the lookup.
 */
const SETTLEUP_EMOJI: ReadonlyMap<string, SeedCategoryId> = new Map<string, SeedCategoryId>([
  ['🍔', 'eating-out'],
  ['🍕', 'eating-out'],
  ['🍽', 'eating-out'],
  ['🍴', 'eating-out'],
  ['🍝', 'eating-out'],
  ['🍜', 'eating-out'],
  ['🍣', 'eating-out'],
  ['🌮', 'eating-out'],
  ['🍟', 'eating-out'],
  ['🍺', 'eating-out'],
  ['🍻', 'eating-out'],
  ['🍷', 'eating-out'],
  ['🍸', 'eating-out'],
  ['🍹', 'eating-out'],
  ['☕', 'eating-out'],
  ['🛒', 'food'],
  ['🥦', 'food'],
  ['🍎', 'food'],
  ['🥖', 'food'],
  ['🧀', 'food'],
  ['🏠', 'rent'],
  ['🏡', 'rent'],
  ['🛋', 'household'],
  ['🧹', 'household'],
  ['🧺', 'household'],
  ['🧻', 'household'],
  ['🔧', 'household'],
  ['🐶', 'household'],
  ['🐱', 'household'],
  ['💡', 'utilities'],
  ['⚡', 'utilities'],
  ['🔥', 'utilities'],
  ['💧', 'utilities'],
  ['📱', 'internet'],
  ['📶', 'internet'],
  ['🌐', 'internet'],
  ['💻', 'internet'],
  ['📺', 'internet'],
  ['🚗', 'transport'],
  ['🚕', 'transport'],
  ['🚖', 'transport'],
  ['🚌', 'transport'],
  ['🚆', 'transport'],
  ['🚇', 'transport'],
  ['🚊', 'transport'],
  ['🚋', 'transport'],
  ['🚲', 'transport'],
  ['🛴', 'transport'],
  ['⛴', 'transport'],
  ['🅿', 'transport'],
  ['⛽', 'fuel'],
  ['✈', 'travel'],
  ['🛫', 'travel'],
  ['🧳', 'travel'],
  ['🏨', 'accommodation'],
  ['🛏', 'accommodation'],
  ['⛺', 'accommodation'],
  ['🏕', 'accommodation'],
  ['🎉', 'entertainment'],
  ['🎬', 'entertainment'],
  ['🎮', 'entertainment'],
  ['🎵', 'entertainment'],
  ['🎤', 'entertainment'],
  ['🎳', 'entertainment'],
  ['🎟', 'entertainment'],
  ['🎫', 'entertainment'],
  ['🎭', 'entertainment'],
  ['⚽', 'entertainment'],
  ['⛷', 'entertainment'],
  ['🏊', 'entertainment'],
  ['💊', 'health'],
  ['🏥', 'health'],
  ['🩺', 'health'],
  ['⚕', 'health'],
  ['🎁', 'gifts'],
  ['👕', 'clothing'],
  ['👗', 'clothing'],
  ['👟', 'clothing'],
  ['👖', 'clothing'],
]);

/**
 * English words that Settle Up users often type as a category, beside the Splitwise names. Words
 * that name a default sub-category (water, council tax) map to it, not only to its parent.
 */
const SETTLEUP_WORDS: ReadonlyMap<string, SeedCategoryId> = new Map<string, SeedCategoryId>([
  ['food', 'food'],
  ['food and drink', 'food'],
  ['restaurant', 'eating-out'],
  ['restaurants', 'eating-out'],
  ['drinks', 'eating-out'],
  ['bar', 'eating-out'],
  ['transport', 'transport'],
  ['transportation', 'transport'],
  ['fuel', 'fuel'],
  ['petrol', 'fuel'],
  ['flights', 'travel'],
  ['travel', 'travel'],
  ['accommodation', 'accommodation'],
  ['entertainment', 'entertainment'],
  ['tickets', 'entertainment'],
  ['utilities', 'utilities'],
  ['bills', 'utilities'],
  ['energy', 'utilities'],
  ['electricity', 'electricity'],
  ['electric', 'electricity'],
  ['water', 'water'],
  ['council tax', 'council-tax'],
  ['phone', 'phone'],
  ['internet', 'internet'],
  ['parking', 'parking'],
  ['public transport', 'public-transport'],
  ['household', 'household'],
  ['health', 'health'],
  ['subscriptions', 'subscriptions'],
]);

/** Variation selectors, zero width joiner, and skin tone modifiers. */
const EMOJI_EXTRAS = /\uFE0E|\uFE0F|\u200D|\uD83C[\uDFFB-\uDFFF]/g;

/** Seed category id for a Settle Up category cell; `other` when the cell is not known. */
export function settleUpCategoryId(cell: string): SeedCategoryId {
  const text = cell.normalize('NFC').trim();
  if (text === '') return 'other';
  const bare = text.replace(EMOJI_EXTRAS, '');
  const emoji = SETTLEUP_EMOJI.get(bare);
  if (emoji !== undefined) return emoji;
  // "🍔 Food": the first code point decides when it is a known emoji.
  const first = Array.from(bare)[0] ?? '';
  const lead = SETTLEUP_EMOJI.get(first);
  if (lead !== undefined) return lead;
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
