import { describe, expect, it } from 'vitest';
import { buildActivity, type LooseEvent } from '../src/features/activity/build';
import { activityQueryContext, searchActivity } from '../src/features/activity/search';
import type { FilterKey } from '../src/features/activity/types';

/** The query that asks for what an old Activity filter showed. */
const ASKS: Record<FilterKey, string> = {
  all: '',
  expenses: 'is:expense',
  settlements: 'is:payment',
  edits: 'is:edit',
  mine: '@me',
};
import { world } from './world';

/** A group with two expenses and a payment. */
function group() {
  const log = world({ on: '2025-11-20' });
  log.expense({ title: 'Council tax', amount: 16200, paidBy: 'Ana', split: ['Ana', 'Ben'] });
  log.expense({ title: 'Portsmouth Water', amount: 950, paidBy: 'Ben', split: ['Ana', 'Ben'] });
  log.settlement({ from: 'Ben', to: 'Ana', amount: 5000 });
  return buildActivity({
    groupId: log.groupId,
    events: log.events as unknown as LooseEvent[],
    outbox: [],
  });
}

function found(search: string, filter: FilterKey = 'all'): string[] {
  const model = group();
  const ctx = activityQueryContext(model, '');
  return searchActivity(model, `${ASKS[filter]} ${search}`, ctx).map((e) => e.sentence);
}

describe('activity search', () => {
  it('finds entries by a word of what they say, in any case', () => {
    const sentences = found('WATER');

    expect(sentences).toEqual(['Ana added Portsmouth Water']);
  });

  it('needs every word, in any order', () => {
    expect(found('tax council')).toEqual(['Ana added Council tax']);
    expect(found('council water')).toEqual([]);
  });

  it('finds entries by their amount', () => {
    const sentences = found('162.00');

    expect(sentences).toEqual(['Ana added Council tax']);
  });

  it('searches only the entries under the filter', () => {
    const sentences = found('Ben', 'settlements');

    expect(sentences).toEqual(['Ana recorded a payment']);
  });

  it('finds entries by who made them, and by kind', () => {
    const byAna = found('by:ana');

    expect(byAna.length).toBeGreaterThan(0);
    expect(byAna.every((sentence) => sentence.startsWith('Ana '))).toBe(true);
    expect(found('is:payment')).toEqual(['Ana recorded a payment']);
  });

  it('shows every entry under the filter for an empty search', () => {
    expect(found('  ')).toEqual(found(''));
    expect(found('').length).toBeGreaterThan(3);
  });
});
