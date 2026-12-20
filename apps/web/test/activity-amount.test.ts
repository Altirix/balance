import { describe, expect, it } from 'vitest';
import { buildActivity, type LooseEvent } from '../src/features/activity/build';
import { world, type World } from './world';

function amounts(log: World<string>): Record<string, string | null> {
  const model = buildActivity({
    groupId: log.groupId,
    events: log.events as unknown as LooseEvent[],
    outbox: [],
  });
  return Object.fromEntries(model.entries.map((e) => [e.sentence, e.amount]));
}

describe('activity entry amount', () => {
  it('holds the amount of an expense for created, edited, deleted and restored', () => {
    const log = world({ on: '2025-11-20', members: ['Ana', 'Ben'] });
    const created = log.expense({
      title: 'Groceries',
      amount: 4800,
      paidBy: 'Ana',
      split: ['Ana', 'Ben'],
    }).last;
    const id = created.entity_id;
    log.add(
      id,
      'expense.updated',
      'expense',
      log.expensePayload({
        title: 'Groceries',
        amount: 5000,
        paidBy: 'Ana',
        split: ['Ana', 'Ben'],
      }),
    );
    log.add(id, 'expense.deleted', 'expense', {});
    log.add(id, 'expense.restored', 'expense', {});
    const model = buildActivity({
      groupId: log.groupId,
      events: log.events as unknown as LooseEvent[],
      outbox: [],
    });
    const rows = model.entries.filter((e) => e.entityId === id).map((e) => [e.sentence, e.amount]);
    expect(rows).toEqual([
      ['Ana restored Groceries', '£\u202f50.00'],
      ['Ana deleted Groceries', '£\u202f50.00'],
      ['Ana edited Groceries', '£\u202f50.00'],
      ['Ana added Groceries', '£\u202f48.00'],
    ]);
  });

  it('holds the amount of a payment and none for other entries', () => {
    const log = world({ on: '2025-11-20', members: ['Ana', 'Ben'] });
    log.settlement({ from: 'Ben', to: 'Ana', amount: 2000 });
    const found = amounts(log);
    expect(found['Ana recorded a payment']).toBe('£\u202f20.00');
    expect(found['Ana created the group Flat 12']).toBeNull();
  });
});
