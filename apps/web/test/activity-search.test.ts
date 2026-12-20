import { describe, expect, it } from 'vitest';
import { buildActivity, entriesIn, type LooseEvent } from '../src/features/activity/build';
import type { FilterKey } from '../src/features/activity/types';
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
  return entriesIn(group(), filter, search).map((e) => e.sentence);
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

  it('shows every entry under the filter for an empty search', () => {
    expect(found('  ')).toEqual(found(''));
    expect(found('').length).toBeGreaterThan(3);
  });
});
