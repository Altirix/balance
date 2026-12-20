import { newId } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { buildActivity, entriesIn, type LooseEvent } from '../src/features/activity/build';
import type { FilterKey } from '../src/features/activity/types';
import { world, type World } from './world';

/** A group, then a committed Settle Up import of one expense and one payment, then a payment. */
function importedGroup() {
  const log = world({ on: '2025-11-20' });
  const batch = newId();
  log.expense({
    title: 'Old rent',
    amount: 80000,
    paidBy: 'Ana',
    split: ['Ana', 'Ben'],
    batchId: batch,
  });
  log.settlement({ from: 'Ben', to: 'Ana', amount: 40000, date: '2025-11-30', batchId: batch });
  log.add(
    batch,
    'import.committed',
    'batch',
    { source: 'settleup', file_sha256: 'c'.repeat(64), event_count: 2 },
    { base: 0 },
  );
  log.settlement({ from: 'Chloe', to: 'Ana', amount: 1500 });
  return log;
}

function sentencesIn(log: World<string>, filter: FilterKey): string[] {
  const model = buildActivity({
    groupId: log.groupId,
    events: log.events as unknown as LooseEvent[],
    outbox: [],
  });
  return entriesIn(model, filter).map((e) => e.sentence);
}

describe('activity filters and imports', () => {
  it('shows an import as one row under All', () => {
    const log = importedGroup();

    const all = sentencesIn(log, 'all');

    expect(all).toEqual([
      'Ana recorded a payment',
      'Ana imported 1 expense from Settle Up',
      'Ana created the group Flat 12',
    ]);
  });

  it('lists each imported payment under Payments, not the import row', () => {
    const log = importedGroup();

    const payments = sentencesIn(log, 'settlements');

    expect(payments).toEqual(['Ana recorded a payment', 'Ana imported a payment']);
  });

  it('lists each imported expense under Expenses, not the import row', () => {
    const log = importedGroup();

    const expenses = sentencesIn(log, 'expenses');

    expect(expenses).toEqual(['Ana imported Old rent']);
  });

  it('gives an imported payment its own date and who paid whom', () => {
    const log = importedGroup();
    const model = buildActivity({
      groupId: log.groupId,
      events: log.events as unknown as LooseEvent[],
      outbox: [],
    });

    const imported = entriesIn(model, 'settlements').find((e) => e.sentence.includes('imported'));

    expect(imported?.meta).toEqual(['Ben to Ana', 'dated 30 Nov 2025']);
    expect(imported?.amount).toMatch(/400\.00$/);
  });
});
