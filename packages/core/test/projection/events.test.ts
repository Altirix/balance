import { EVENT_TYPES } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  budgetIdFor,
  itemNameIdFor,
  computeBalances,
  defaultParticipants,
  isMemberActiveOn,
  type MemberRecord,
} from '../../src/index';
import { validateStateInvariants } from '../support/state-invariants';
import {
  body,
  expensePayload,
  KIND,
  memberPayload,
  rollbackBody,
  settlementPayload,
  uid,
} from './builders';
import {
  attachmentPayload,
  commentPayload,
  IDS,
  presetPayload,
  recurringPayload,
  richGroup,
} from './fixture';

const covered = new Set<string>();
function eventTest(type: string, fn: () => void) {
  covered.add(type);
  it(type, () => {
    // Each body checks the event: a body with no assertion fails.
    expect.hasAssertions();
    fn();
  });
}

describe('one test for each event type', () => {
  eventTest('group.created', () => {
    const { log } = richGroup();
    expect(log.state.group?.version).toBe(1);
    expect(log.state.group?.data.base_currency).toBe('EUR');
    expect(log.state.groupId).toBe(log.events[0]?.group_id);
  });

  eventTest('group.updated', () => {
    const { log } = richGroup();
    const groupId = log.state.group?.id ?? '';
    log.add(groupId, body('group.updated', { name: 'Flat 4', time_zone: 'Europe/London' }));
    expect(log.state.group?.data).toEqual({
      name: 'Flat 4',
      base_currency: 'EUR',
      time_zone: 'Europe/London',
    });
    expect(log.state.group?.version).toBe(2);
  });

  it('keeps the reminders choice through a change that does not name it', () => {
    const { log } = richGroup();
    const groupId = log.state.group?.id ?? '';
    const named = { name: 'Flat 4', time_zone: 'Europe/London' };
    log.add(groupId, body('group.updated', { ...named, pay_reminders: true }));
    log.add(groupId, body('group.updated', { ...named, name: 'Flat 5' }));
    expect(log.state.group?.data).toMatchObject({ name: 'Flat 5', pay_reminders: true });
  });

  eventTest('member.added', () => {
    const { log } = richGroup();
    const cy = uid(KIND.member, 3);
    log.add(cy, body('member.added', memberPayload('Cy', '2026-02-01')));
    expect(log.state.members[cy]).toMatchObject({
      version: 1,
      archived: false,
      data: { name: 'Cy' },
    });
  });

  eventTest('member.updated', () => {
    const { log, ben } = richGroup();
    const handles = [{ provider: 'paypal', value: 'ben' }];
    log.add(ben, body('member.updated', { name: 'Benjamin', payment_handles: handles }));
    expect(log.state.members[ben]?.data).toMatchObject({
      name: 'Benjamin',
      payment_handles: handles,
    });
    expect(log.state.members[ben]?.data.periods).toHaveLength(1);
  });

  eventTest('member.period_changed', () => {
    const { log, ben } = richGroup();
    const periods = [
      { join_date: '2026-01-01', leave_date: '2026-03-31' },
      { join_date: '2026-06-01', leave_date: null },
    ];
    log.add(ben, body('member.period_changed', { periods }));
    expect(log.state.members[ben]?.data.periods).toEqual(periods);
  });

  eventTest('member.archived', () => {
    const { log, ben } = richGroup();
    log.add(ben, body('member.archived', { reason: 'manual' }));
    expect(log.state.members[ben]).toMatchObject({ archived: true, archiveReason: 'manual' });
  });

  eventTest('member.restored', () => {
    const { log, ben } = richGroup();
    log.add(ben, body('member.archived', { reason: 'manual' }));
    log.add(ben, body('member.restored'));
    expect(log.state.members[ben]).toMatchObject({ archived: false, archiveReason: null });
    expect(log.state.members[ben]?.version).toBe(3);
    expect(log.state.members[ben]?.data.periods).toHaveLength(1);
  });

  it('an archived member is not active and a restored one is, with balances kept', () => {
    const { log, ben } = richGroup();
    const day = log.state.members[ben]?.data.periods[0]?.join_date ?? '2026-01-01';
    const before = computeBalances(everyExpense(log.state));
    log.add(ben, body('member.archived', { reason: 'import_rollback' }));
    expect(isMemberActiveOn(log.state.members[ben] as MemberRecord, day)).toBe(false);
    expect(defaultParticipants(log.state, day).memberIds).not.toContain(ben);
    expect(computeBalances(everyExpense(log.state))).toEqual(before);
    log.add(ben, body('member.restored'));
    expect(isMemberActiveOn(log.state.members[ben] as MemberRecord, day)).toBe(true);
    expect(defaultParticipants(log.state, day).memberIds).toContain(ben);
    expect(computeBalances(everyExpense(log.state))).toEqual(before);
  });

  eventTest('expense.created', () => {
    const { log } = richGroup();
    expect(log.state.expenses[IDS.expense]).toMatchObject({ version: 1, deleted: false });
  });

  eventTest('expense.updated', () => {
    const { log, ana, ben } = richGroup();
    log.add(IDS.expense, body('expense.updated', expensePayload(-300, ben, [[ana, -300]])));
    expect(log.state.expenses[IDS.expense]?.data.amount).toBe(-300);
    expect(log.state.expenses[IDS.expense]?.version).toBe(2);
  });

  eventTest('expense.rate_confirmed', () => {
    const { log, ana, ben } = richGroup();
    const id = uid(KIND.entity, 200);
    const payload = {
      ...expensePayload(10000, ana, [
        [ana, 5000],
        [ben, 5000],
      ]),
      currency: 'USD',
      rate: '0.86',
      rate_source: 'provisional',
      base_amount: 8600,
      payers: [{ member_id: ana, amount: 10000, base_amount: 8600 }],
      shares: [
        { member_id: ana, amount: 5000, base_amount: 4300 },
        { member_id: ben, amount: 5000, base_amount: 4300 },
      ],
    };
    log.add(id, body('expense.created', payload));
    const confirm = {
      rate: '0.8571',
      base_amount: 8571,
      payers: [{ member_id: ana, base_amount: 8571 }],
      shares: [
        { member_id: ana, base_amount: 4286 },
        { member_id: ben, base_amount: 4285 },
      ],
    };
    // Planned before another change: stale, so no change and no conflict (D13).
    const stale = log.add(id, body('expense.rate_confirmed', confirm), { baseVersion: 0 });
    expect(stale.conflict).toBe(false);
    expect(log.state.expenses[id]?.data).toMatchObject({ rate: '0.86', base_amount: 8600 });
    expect(log.state.expenses[id]?.version).toBe(2);
    const stored = log.add(id, body('expense.rate_confirmed', confirm));
    expect(stored.conflict).toBe(false);
    const data = log.state.expenses[id]?.data;
    expect(data).toMatchObject({ rate: '0.8571', rate_source: 'provider', base_amount: 8571 });
    expect(data?.shares.map((s) => s.base_amount)).toEqual([4286, 4285]);
    // A second confirmation finds a provider rate: no change, version still moves.
    log.add(id, body('expense.rate_confirmed', { ...confirm, rate: '0.9' }));
    expect(log.state.expenses[id]?.data.rate).toBe('0.8571');
    expect(log.state.expenses[id]?.version).toBe(4);
  });

  eventTest('expense.deleted', () => {
    const { log } = richGroup();
    log.add(IDS.expense, body('expense.deleted'));
    expect(log.state.expenses[IDS.expense]).toMatchObject({ deleted: true, version: 2 });
  });

  eventTest('expense.restored', () => {
    const { log } = richGroup();
    log.add(IDS.expense, body('expense.deleted'));
    log.add(IDS.expense, body('expense.restored'));
    expect(log.state.expenses[IDS.expense]).toMatchObject({ deleted: false, version: 3 });
  });

  eventTest('expense.items_assigned', () => {
    const { log, ana, ben } = richGroup();
    const id = uid(KIND.entity, 300);
    const pizza = uid(KIND.item, 1);
    const wine = uid(KIND.item, 2);
    const line = (item_id: string, price: number) => ({ item_id, price, assignees: [] });
    const open = {
      ...expensePayload(3000, ana, [[ana, 3000]]),
      split: {
        method: 'item',
        inputs: {
          items: [line(pizza, 1800), line(wine, 1200)],
          discount: 0,
          tax: 0,
          tax_included: false,
          tip: 0,
        },
      },
    };
    log.add(id, body('expense.created', open));
    // Open receipt: shares are the payer line, so it adds 0 to every balance.
    expect(log.state.expenses[id]?.data.shares).toEqual([
      { member_id: ana, amount: 3000, base_amount: 3000 },
    ]);
    log.add(
      id,
      body('expense.items_assigned', {
        assignments: [{ item_id: pizza, member_id: ana, weight: 1 }],
      }),
    );
    const stored = log.add(
      id,
      body('expense.items_assigned', {
        assignments: [
          { item_id: wine, member_id: ben, weight: 1 },
          { item_id: pizza, member_id: ben, weight: 1 },
        ],
      }),
      { baseVersion: 1 },
    );
    expect(stored.conflict).toBe(false);
    expect(log.state.expenses[id]?.version).toBe(3);
    expect(log.state.expenses[id]?.data.shares).toEqual([
      { member_id: ana, amount: 900, base_amount: 900 },
      { member_id: ben, amount: 2100, base_amount: 2100 },
    ]);
  });

  eventTest('settlement.created', () => {
    const { log } = richGroup();
    expect(log.state.settlements[IDS.settlement]).toMatchObject({ version: 1, deleted: false });
  });

  eventTest('settlement.updated', () => {
    const { log, ana, ben } = richGroup();
    log.add(IDS.settlement, body('settlement.updated', settlementPayload(ben, ana, 150)));
    expect(log.state.settlements[IDS.settlement]?.data.amount).toBe(150);
  });

  eventTest('settlement.rate_confirmed', () => {
    const { log, ana, ben } = richGroup();
    const id = uid(KIND.entity, 201);
    const provisional = {
      ...settlementPayload(ben, ana, 10000),
      currency: 'USD',
      rate: '0.86',
      rate_source: 'provisional',
      rate_date: '2026-01-16',
      base_amount: 8600,
    };
    log.add(id, body('settlement.created', provisional));
    const confirm = { rate: '0.8571', rate_date: '2026-01-20', base_amount: 8571 };
    const stale = log.add(id, body('settlement.rate_confirmed', confirm), { baseVersion: 0 });
    expect(stale.conflict).toBe(false);
    expect(log.state.settlements[id]?.data.rate_source).toBe('provisional');
    const stored = log.add(id, body('settlement.rate_confirmed', confirm));
    expect(stored.conflict).toBe(false);
    expect(log.state.settlements[id]?.data).toMatchObject({
      amount: 10000,
      currency: 'USD',
      rate: '0.8571',
      rate_source: 'provider',
      rate_date: '2026-01-20',
      base_amount: 8571,
    });
    // A provider rate is final: a second confirmation changes nothing but the version.
    log.add(id, body('settlement.rate_confirmed', { ...confirm, rate: '0.9', base_amount: 9000 }));
    expect(log.state.settlements[id]?.data.rate).toBe('0.8571');
    expect(log.state.settlements[id]?.version).toBe(4);
  });

  eventTest('settlement.deleted', () => {
    const { log } = richGroup();
    log.add(IDS.settlement, body('settlement.deleted'));
    expect(log.state.settlements[IDS.settlement]?.deleted).toBe(true);
  });

  eventTest('settlement.restored', () => {
    const { log } = richGroup();
    log.add(IDS.settlement, body('settlement.deleted'));
    log.add(IDS.settlement, body('settlement.restored'));
    expect(log.state.settlements[IDS.settlement]).toMatchObject({ deleted: false, version: 3 });
  });

  eventTest('preset.created', () => {
    const { log } = richGroup();
    expect(log.state.presets[IDS.preset]?.data.split.method).toBe('percent');
  });

  eventTest('preset.updated', () => {
    const { log, ana, ben } = richGroup();
    log.add(IDS.preset, body('preset.updated', presetPayload(ben, ana, 'Rent 2')));
    expect(log.state.presets[IDS.preset]?.data.name).toBe('Rent 2');
  });

  eventTest('preset.deleted', () => {
    const { log } = richGroup();
    log.add(IDS.preset, body('preset.deleted'));
    expect(log.state.presets[IDS.preset]?.deleted).toBe(true);
  });

  eventTest('recurring.created', () => {
    const { log } = richGroup();
    expect(log.state.recurring[IDS.recurring]).toMatchObject({ paused: false, deleted: false });
  });

  eventTest('recurring.updated', () => {
    const { log, ana, ben } = richGroup();
    log.add(IDS.recurring, body('recurring.updated', recurringPayload(ben, ana, 6000)));
    expect(log.state.recurring[IDS.recurring]?.data.amount).toBe(6000);
  });

  it('recurring.updated with amount steps checks the members of every step', () => {
    const { log, ana, ben } = richGroup();
    const base = recurringPayload(ben, ana, 6000);
    const step = { from: '2099-01-01', amount: 7000, payer_member_id: ana, preset_id: null };
    const withSteps = { ...base, steps: [{ ...step, split: base.split }] };
    log.add(IDS.recurring, body('recurring.updated', withSteps));
    expect(log.state.recurring[IDS.recurring]?.data.steps).toHaveLength(1);
    const stranger = { ...step, payer_member_id: '0190b000-0000-7000-8000-00000000dead' };
    expect(() =>
      log.add(
        IDS.recurring,
        body('recurring.updated', { ...base, steps: [{ ...stranger, split: base.split }] }),
      ),
    ).toThrow();
  });

  eventTest('recurring.paused', () => {
    const { log } = richGroup();
    log.add(IDS.recurring, body('recurring.paused'));
    expect(log.state.recurring[IDS.recurring]?.paused).toBe(true);
  });

  eventTest('recurring.resumed', () => {
    const { log } = richGroup();
    log.add(IDS.recurring, body('recurring.paused'));
    log.add(IDS.recurring, body('recurring.resumed', { resume_from: '2026-05-01' }));
    expect(log.state.recurring[IDS.recurring]).toMatchObject({
      paused: false,
      resumeFrom: '2026-05-01',
    });
  });

  eventTest('recurring.deleted', () => {
    const { log } = richGroup();
    log.add(IDS.recurring, body('recurring.deleted'));
    expect(log.state.recurring[IDS.recurring]?.deleted).toBe(true);
  });

  eventTest('category.created', () => {
    const { log } = richGroup();
    expect(log.state.categories[IDS.category]?.data).toEqual({ name: 'Pets', icon: 'paw' });
  });

  eventTest('category.updated', () => {
    const { log } = richGroup();
    log.add(IDS.category, body('category.updated', { name: 'Animals', icon: 'paw' }));
    expect(log.state.categories[IDS.category]?.data.name).toBe('Animals');
  });

  eventTest('category.archived', () => {
    const { log } = richGroup();
    log.add(IDS.category, body('category.archived'));
    expect(log.state.categories[IDS.category]?.archived).toBe(true);
  });

  eventTest('attachment.added', () => {
    const { log } = richGroup();
    log.add(
      uid(KIND.entity, 300),
      body('attachment.added', attachmentPayload('settlement', IDS.settlement)),
    );
    expect(log.state.attachments[IDS.attachment]?.data.owner_id).toBe(IDS.expense);
    expect(log.state.attachments[uid(KIND.entity, 300)]?.removed).toBe(false);
  });

  eventTest('attachment.removed', () => {
    const { log } = richGroup();
    log.add(IDS.attachment, body('attachment.removed'));
    expect(log.state.attachments[IDS.attachment]?.removed).toBe(true);
  });

  eventTest('comment.added', () => {
    const { log, ben } = richGroup();
    const id = uid(KIND.entity, 301);
    const payload = commentPayload(IDS.expense, ben);
    log.add(id, body('comment.added', payload), { author: ben });
    expect(log.state.comments[id]).toMatchObject({ version: 1, data: payload, removed: false });
  });

  eventTest('comment.removed', () => {
    const { log, ben } = richGroup();
    const id = uid(KIND.entity, 301);
    log.add(id, body('comment.added', commentPayload(IDS.expense, ben)), { author: ben });
    log.add(id, body('comment.removed'), { author: ben });
    expect(log.state.comments[id]).toMatchObject({ version: 2, removed: true });
  });

  eventTest('budget.set', () => {
    const { log } = richGroup();
    const id = budgetIdFor(log.state, null);
    log.add(id, body('budget.set', { category_id: null, amount: 80_000 }));
    expect(log.state.budgets[id]).toMatchObject({ version: 1, cleared: false });
    log.add(id, body('budget.set', { category_id: null, amount: 90_000 }));
    expect(log.state.budgets[id]).toMatchObject({ version: 2, data: { amount: 90_000 } });
  });

  eventTest('budget.cleared', () => {
    const { log } = richGroup();
    const id = budgetIdFor(log.state, IDS.category);
    log.add(id, body('budget.set', { category_id: IDS.category, amount: 5_000 }));
    log.add(id, body('budget.cleared'));
    expect(log.state.budgets[id]).toMatchObject({ version: 2, cleared: true });
  });

  eventTest('item_name.set', () => {
    const { log } = richGroup();
    const id = itemNameIdFor(log.state, 'KS TWL 12PK');
    log.add(id, body('item_name.set', { printed_name: 'KS TWL 12PK', name: 'Towels' }));
    log.add(id, body('item_name.set', { printed_name: 'KS TWL 12PK', name: 'Paper towels' }));
    expect(log.state.itemNames[id]).toMatchObject({
      version: 2,
      cleared: false,
      data: { name: 'Paper towels' },
    });
  });

  eventTest('item_name.cleared', () => {
    const { log } = richGroup();
    const id = itemNameIdFor(log.state, 'KS TWL 12PK');
    log.add(id, body('item_name.set', { printed_name: 'KS TWL 12PK', name: 'Towels' }));
    log.add(id, body('item_name.cleared'));
    expect(log.state.itemNames[id]).toMatchObject({ version: 2, cleared: true });
  });

  eventTest('import.committed', () => {
    const { log, ana } = richGroup();
    const m = uid(KIND.member, 50);
    const x = uid(KIND.entity, 500);
    log.add(m, body('member.added', memberPayload('Imported')), { batchId: IDS.batch });
    log.add(
      x,
      body(
        'expense.created',
        expensePayload(900, m, [
          [m, 450],
          [ana, 450],
        ]),
      ),
      {
        batchId: IDS.batch,
      },
    );
    expect(log.state.members[m]).toBeUndefined();
    expect(Object.keys(log.state.stagedBatches)).toEqual([IDS.batch]);
    log.add(
      IDS.batch,
      body('import.committed', {
        source: 'splitwise',
        file_sha256: 'b'.repeat(64),
        event_count: 2,
      }),
      { batchId: IDS.batch },
    );
    expect(log.state.members[m]?.batchId).toBe(IDS.batch);
    expect(log.state.expenses[x]?.lastSeq).toBe(log.nextSeq - 2);
    expect(log.state.batches[IDS.batch]?.entities).toEqual([
      { type: 'member', id: m },
      { type: 'expense', id: x },
    ]);
    expect(log.state.stagedBatches).toEqual({});
  });

  eventTest('entity.rolled_back', () => {
    const { log } = richGroup();
    const target = log.events.find((e) => e.entity_id === IDS.category);
    log.add(IDS.category, body('category.updated', { name: 'Animals', icon: 'paw' }));
    log.add(IDS.category, rollbackBody('category', target?.id ?? ''));
    expect(log.state.categories[IDS.category]).toMatchObject({
      version: 3,
      data: { name: 'Pets' },
    });
  });

  eventTest('batch.rolled_back', () => {
    const { log } = richGroup();
    const m = uid(KIND.member, 50);
    log.add(m, body('member.added', memberPayload('Imported')), { batchId: IDS.batch });
    log.add(
      IDS.batch,
      body('import.committed', {
        source: 'splitwise',
        file_sha256: 'b'.repeat(64),
        event_count: 1,
      }),
    );
    log.add(IDS.batch, body('batch.rolled_back', { target_batch_id: IDS.batch }));
    expect(log.state.members[m]).toMatchObject({
      archived: true,
      archiveReason: 'import_rollback',
    });
    expect(log.state.batches[IDS.batch]?.rolledBack).toBe(true);
  });

  it('covers every event type in the catalogue, and every state is valid', () => {
    expect([...covered].sort()).toEqual([...EVENT_TYPES].sort());
    expect(validateStateInvariants(richGroup().log.state)).toEqual([]);
  });
});
