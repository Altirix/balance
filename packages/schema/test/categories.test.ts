import { describe, expect, it } from 'vitest';
import {
  CATEGORY_PALETTE,
  CategoryId,
  DEFAULT_CATEGORIES,
  MAX_CATEGORY_ICON_LENGTH,
  categoryById,
  isSeedCategory,
} from '../src/index';

const KEBAB_CASE = /^[a-z]+(-[a-z]+)*$/;

describe('default categories', () => {
  it('has about 14 to 18 entries', () => {
    expect(DEFAULT_CATEGORIES.length).toBeGreaterThanOrEqual(14);
    expect(DEFAULT_CATEGORIES.length).toBeLessThanOrEqual(18);
  });

  it('has unique ids', () => {
    const ids = DEFAULT_CATEGORIES.map((category) => category.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has kebab-case ids', () => {
    for (const category of DEFAULT_CATEGORIES) {
      expect(category.id).toMatch(KEBAB_CASE);
    }
  });

  it('has non-empty icons within the icon length limit', () => {
    for (const category of DEFAULT_CATEGORIES) {
      expect(category.icon.length).toBeGreaterThan(0);
      expect(category.icon.length).toBeLessThanOrEqual(MAX_CATEGORY_ICON_LENGTH);
    }
  });

  it('uses only colour tokens that exist in the palette', () => {
    for (const category of DEFAULT_CATEGORIES) {
      expect(Object.keys(CATEGORY_PALETTE)).toContain(category.color);
    }
  });

  it('includes the other fallback', () => {
    expect(DEFAULT_CATEGORIES.map((category) => category.id)).toContain('other');
  });

  it('is frozen, with every entry frozen', () => {
    expect(Object.isFrozen(DEFAULT_CATEGORIES)).toBe(true);
    for (const category of DEFAULT_CATEGORIES) {
      expect(Object.isFrozen(category)).toBe(true);
    }
    expect(() => (DEFAULT_CATEGORIES as unknown as unknown[]).push({})).toThrow(TypeError);
  });
});

describe('categoryById', () => {
  it('returns the matching default category', () => {
    expect(categoryById('food').label).toBe('Food');
    expect(categoryById('rent').id).toBe('rent');
  });

  it('returns the other fallback for unknown ids', () => {
    expect(categoryById('no-such-category').id).toBe('other');
    expect(categoryById('').id).toBe('other');
    expect(categoryById('__proto__').id).toBe('other');
    expect(categoryById('Food').id).toBe('other');
  });

  it('gives every category a unique entity ID that is a valid category ID', () => {
    const entityIds = DEFAULT_CATEGORIES.map((category) => category.entityId);
    expect(new Set(entityIds).size).toBe(entityIds.length);
    for (const entityId of entityIds) expect(CategoryId.safeParse(entityId).success).toBe(true);
  });

  it('finds a category by its entity ID', () => {
    for (const category of DEFAULT_CATEGORIES) {
      expect(categoryById(category.entityId)).toBe(category);
      expect(isSeedCategory(category.entityId)).toBe(true);
    }
    expect(isSeedCategory('unknown')).toBe(false);
  });
});
