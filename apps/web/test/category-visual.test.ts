import type { ProjectionState } from '@balance/core';
import { categoryById } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { LINE_ICONS } from '../src/features/categories/line-icons';
import { BUILT_IN_ICONS, categoryVisual, PICKER_ICONS } from '../src/features/categories/visual';

/* Category tiles (category icon spec, gap 53): tone from the chart colour, Lucide line icons. */

type Categories = Pick<ProjectionState, 'categories'>;

function stateWith(
  entries: Record<string, { name: string; icon: string; parent_id?: string | null }>,
): Categories {
  const categories = Object.fromEntries(
    Object.entries(entries).map(([id, data]) => [id, { data: { parent_id: null, ...data } }]),
  );
  return { categories } as unknown as Categories;
}

const EMPTY = stateWith({});

describe('categoryVisual', () => {
  it('gives a built-in category its line icon and chart colour', () => {
    expect(categoryVisual(EMPTY, 'food')).toEqual({
      tone: categoryById('food').color,
      icon: { kind: 'line', key: 'shopping-cart' },
    });
  });

  it('puts a built-in sub-category on its parent tone with its own icon', () => {
    const water = categoryVisual(EMPTY, categoryById('water').entityId);
    expect(water.tone).toBe(categoryById('utilities').color);
    expect(water.icon).toEqual({ kind: 'line', key: 'droplet' });
  });

  it('shows a custom line icon, or the emoji an older group stored', () => {
    const state = stateWith({
      c1: { name: 'Climbing', icon: 'dumbbell' },
      c2: { name: 'Pets', icon: '🐶' },
    });
    expect(categoryVisual(state, 'c1').icon).toEqual({ kind: 'line', key: 'dumbbell' });
    expect(categoryVisual(state, 'c2').icon).toEqual({ kind: 'emoji', text: '🐶' });
  });

  it('falls back to the parent icon, then to tag', () => {
    const state = stateWith({
      top: { name: 'Hobbies', icon: '' },
      sub: { name: 'Paint', icon: '', parent_id: 'top' },
      sub2: { name: 'Yarn', icon: '', parent_id: categoryById('household').entityId },
    });
    expect(categoryVisual(state, 'top').icon).toEqual({ kind: 'line', key: 'tag' });
    expect(categoryVisual(state, 'sub').icon).toEqual({ kind: 'line', key: 'tag' });
    expect(categoryVisual(state, 'sub').tone).toBe(categoryVisual(state, 'top').tone);
    expect(categoryVisual(state, 'sub2')).toEqual({
      tone: categoryById('household').color,
      icon: { kind: 'line', key: 'spray-can' },
    });
  });

  it('has every listed icon in the generated set', () => {
    for (const key of [...PICKER_ICONS, ...Object.values(BUILT_IN_ICONS)]) {
      expect(LINE_ICONS[key]).toBeDefined();
    }
    expect(PICKER_ICONS).toHaveLength(32);
  });
});
