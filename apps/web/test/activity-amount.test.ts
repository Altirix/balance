import { describe, expect, it } from 'vitest';
import { buildActivity, type LooseEvent } from '../src/features/activity/build';
import { LogBuilder } from './activity-seed';

function amounts(log: LogBuilder): Record<string, string | null> {
  const model = buildActivity({
    groupId: log.groupId,
    events: log.events as unknown as LooseEvent[],
    outbox: [],
  });
  return Object.fromEntries(model.entries.map((e) => [e.sentence, e.amount]));
}

describe('activity entry amount', () => {
  it('holds the amount of an expense for created, edited, deleted and restored', () => {
    const log = new LogBuilder();
    log.createGroup(['Ana', 'Ben']);
    const created = log.expense('Groceries', 4800, 'Ana', ['Ana', 'Ben']);
    const id = created.entity_id;
    log.add({
      type: 'expense.updated',
      entity_type: 'expense',
      entity_id: id,
      payload: log.expensePayload('Groceries', 5000, 'Ana', ['Ana', 'Ben'], 2500),
    });
    log.add({ type: 'expense.deleted', entity_type: 'expense', entity_id: id, payload: {} });
    log.add({ type: 'expense.restored', entity_type: 'expense', entity_id: id, payload: {} });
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
    const log = new LogBuilder();
    log.createGroup(['Ana', 'Ben']);
    log.settlement('Ben', 'Ana', 2000);
    const found = amounts(log);
    expect(found['Ana recorded a payment']).toBe('£\u202f20.00');
    expect(found['Ana created the group Flat 12']).toBeNull();
  });
});
