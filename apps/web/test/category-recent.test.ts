import { describe, expect, it } from 'vitest';
import type { CategoryHistory } from '@balance/core';
import { recentCategories } from '../src/features/categories/history';

const use = (categoryId: string, date: string, expenseId: string) => ({
  categoryId,
  date,
  expenseId,
});

describe('recentCategories', () => {
  it('lists the categories of the latest expenses, newest first, each once', () => {
    const history: CategoryHistory = new Map([
      ['taxi', [use('transport', '2026-12-10', 'e3'), use('transport', '2026-12-01', 'e1')]],
      ['bar', [use('drinks', '2026-12-10', 'e4')]],
      ['tesco', [use('food', '2026-12-05', 'e2')]],
      ['gift', [use('gifts', '2026-11-30', 'e0')]],
    ]);
    // Same day: the later ID first.
    expect(recentCategories(history, 3)).toEqual(['drinks', 'transport', 'food']);
    expect(recentCategories(history, 10)).toEqual(['drinks', 'transport', 'food', 'gifts']);
    expect(recentCategories(new Map(), 3)).toEqual([]);
  });
});
