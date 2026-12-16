import { describe, expect, it } from 'vitest';
import {
  CATEGORY_PALETTE,
  CategoryCreatedPayload,
  CategoryId,
  CategoryUpdatedPayload,
  ClientEvent,
  DEFAULT_CATEGORIES,
  DEFAULT_SUBCATEGORIES,
  MAX_CATEGORY_ICON_LENGTH,
  SEED_CATEGORIES,
  categoryById,
  isSeedCategory,
  seedSubcategories,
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

describe('default sub-categories (D37, I27)', () => {
  const topIds = new Set<string>(DEFAULT_CATEGORIES.map((category) => category.id));

  it('names a top-level default category as the parent of each, never a sub-category', () => {
    for (const category of DEFAULT_SUBCATEGORIES) {
      expect(topIds.has(category.parent)).toBe(true);
      expect(categoryById(category.parent).parent).toBeUndefined();
    }
    for (const category of DEFAULT_CATEGORIES) expect('parent' in category).toBe(false);
  });

  it('keeps ids and entity IDs unique across both lists, kebab-case, with palette colours', () => {
    const ids = SEED_CATEGORIES.map((category) => category.id);
    const entityIds = SEED_CATEGORIES.map((category) => category.entityId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(entityIds).size).toBe(entityIds.length);
    for (const category of DEFAULT_SUBCATEGORIES) {
      expect(category.id).toMatch(KEBAB_CASE);
      expect(CategoryId.safeParse(category.entityId).success).toBe(true);
      expect(Object.keys(CATEGORY_PALETTE)).toContain(category.color);
      expect(category.icon.length).toBeGreaterThan(0);
      expect(category.icon.length).toBeLessThanOrEqual(MAX_CATEGORY_ICON_LENGTH);
      expect(categoryById(category.entityId)).toBe(category);
      expect(isSeedCategory(category.id)).toBe(true);
    }
  });

  it('keeps the released ids of Internet and Fuel, now filed under Utilities and Transport', () => {
    expect(categoryById('internet')).toMatchObject({
      entityId: '00000000-0000-7000-8000-000000000009',
      parent: 'utilities',
    });
    expect(categoryById('fuel')).toMatchObject({
      entityId: '00000000-0000-7000-8000-00000000000b',
      parent: 'transport',
    });
  });

  it('lists the sub-categories of a parent in display order', () => {
    expect(seedSubcategories('utilities').map((category) => category.label)).toEqual([
      'Water',
      'Electricity',
      'Gas',
      'Internet',
      'Council tax',
      'Phone',
    ]);
    expect(seedSubcategories('transport').map((category) => category.id)).toEqual([
      'fuel',
      'public-transport',
      'parking',
    ]);
    expect(seedSubcategories('food')).toEqual([]);
    expect(seedSubcategories('water')).toEqual([]);
  });

  it('is frozen, with every entry frozen', () => {
    expect(Object.isFrozen(DEFAULT_SUBCATEGORIES)).toBe(true);
    expect(Object.isFrozen(SEED_CATEGORIES)).toBe(true);
    for (const category of DEFAULT_SUBCATEGORIES) expect(Object.isFrozen(category)).toBe(true);
  });
});

describe('custom category payloads with a parent (D37, I27)', () => {
  const parent = '01900000-0000-7000-8000-000000000301';

  it('keeps payloads without a parent valid, as before the field existed', () => {
    for (const schema of [CategoryCreatedPayload, CategoryUpdatedPayload]) {
      const parsed = schema.safeParse({ name: 'Pets', icon: 'paw' });
      expect(parsed.success).toBe(true);
      expect(parsed.data && 'parent_id' in parsed.data).toBe(false);
    }
  });

  it('takes a custom or a default category ID as the parent', () => {
    for (const id of [parent, categoryById('utilities').entityId]) {
      expect(CategoryCreatedPayload.parse({ name: 'Water', icon: 'tap', parent_id: id })).toEqual({
        name: 'Water',
        icon: 'tap',
        parent_id: id,
      });
      expect(
        CategoryUpdatedPayload.safeParse({ name: 'W', icon: 't', parent_id: id }).success,
      ).toBe(true);
    }
  });

  it('refuses a seed id, a bad ID, null, and extra keys', () => {
    for (const bad of [
      { name: 'Water', icon: 'tap', parent_id: 'utilities' },
      { name: 'Water', icon: 'tap', parent_id: 'not-an-id' },
      { name: 'Water', icon: 'tap', parent_id: null },
      { name: 'Water', icon: 'tap', parent: parent },
    ]) {
      expect(CategoryCreatedPayload.safeParse(bad).success).toBe(false);
      expect(CategoryUpdatedPayload.safeParse(bad).success).toBe(false);
    }
  });

  it('reads an old category event, schema version 1, with no parent', () => {
    const old = {
      id: '01900000-0000-7000-8000-000000000401',
      group_id: '01900000-0000-7000-8000-000000000402',
      entity_id: '01900000-0000-7000-8000-000000000403',
      base_version: 0,
      author_kind: 'member',
      author_member_id: '01900000-0000-7000-8000-000000000404',
      device_id: '01900000-0000-7000-8000-000000000405',
      batch_id: null,
      client_ts: '2026-01-01T10:00:00.000Z',
      schema_version: 1,
      type: 'category.created',
      entity_type: 'category',
      payload: { name: 'Pets', icon: 'paw' },
    };
    const parsed = ClientEvent.parse(old);
    expect(parsed.payload).toEqual({ name: 'Pets', icon: 'paw' });
    expect(
      ClientEvent.parse({ ...old, payload: { ...old.payload, parent_id: parent } }).payload,
    ).toMatchObject({ parent_id: parent });
  });
});
