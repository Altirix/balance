import type { CategoryId, ItemId, MemberId } from '@balance/schema';
import { MAX_ITEM_ASSIGNMENTS_PER_EVENT } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  ReceiptError,
  applyItemAssignments,
  assignmentSessions,
  buildReceiptExpense,
  diffItemAssignments,
  itemsAssignedBodies,
  receiptAssignView,
  receiptDraftFromScan,
  setItemMembers,
  splitUnassignedAmong,
  toggleItemMember,
  unassignedReceiptLines,
  type ItemSplitInputs,
} from '../../src/index';
import { KIND, uid } from '../projection/builders';

const A = uid(KIND.member, 1) as MemberId;
const B = uid(KIND.member, 2) as MemberId;
const C = uid(KIND.member, 3) as MemberId;
const labels = { unnamedItem: 'Item', discount: 'D', tax: 'T', service: 'S', tip: 'Tip' };

function ids() {
  let n = 0;
  return () => uid(KIND.item, ++n);
}

function openReceipt() {
  const newItemId = ids();
  const draft = receiptDraftFromScan(
    {
      currency: 'EUR',
      items: [
        { name: 'Pizza', line_minor: 1800 },
        { name: 'Pasta', line_minor: 1450 },
        { name: 'Wine', line_minor: 2400 },
      ],
      tip_minor: 565,
    },
    { newItemId },
  );
  return buildReceiptExpense(draft, {
    title: 'Dinner',
    expenseDate: '2026-01-10',
    categoryId: uid(KIND.entity, 9999) as CategoryId,
    payers: A,
    baseCurrency: 'EUR',
    labels,
    newItemId,
  });
}

function inputsOf(data: ReturnType<typeof openReceipt>): ItemSplitInputs {
  if (data.split.method !== 'item') throw new Error('not an item split');
  return data.split.inputs;
}

describe('applyItemAssignments', () => {
  const data = openReceipt();
  const [pizza, pasta, wine] = inputsOf(data).items.map((l) => l.item_id) as [
    ItemId,
    ItemId,
    ItemId,
  ];

  it('changes single lines, keeps amount and payers, and derives the shares', () => {
    const step1 = applyItemAssignments(data, [
      { item_id: pizza, member_id: A, weight: 1 },
      { item_id: pizza, member_id: B, weight: 1 },
      { item_id: pasta, member_id: A, weight: 1 },
    ]).data;
    // Wine has no member: still open, shares are the payer line.
    expect(step1.shares).toEqual(step1.payers);
    const step2 = applyItemAssignments(step1, [{ item_id: wine, member_id: C, weight: 1 }]);
    expect(step2.applied).toHaveLength(1);
    expect(step2.data.amount).toBe(data.amount);
    expect(step2.data.payers).toEqual(data.payers);
    expect(step2.data.shares.map((s) => s.amount)).toEqual([2585, 990, 2640]);
    expect(step2.data.shares.reduce((a, s) => a + s.amount, 0)).toBe(data.amount);
    expect(step2.data.items.find((r) => r.id === wine)?.assignee_ids).toEqual([C]);
  });

  it('skips stale rows and returns the same object when nothing changes', () => {
    const gone = uid(KIND.item, 999) as ItemId;
    const r = applyItemAssignments(data, [
      { item_id: gone, member_id: A, weight: 1 },
      { item_id: pizza, member_id: A, weight: 0 },
    ]);
    expect(r.data).toBe(data);
    expect(r.stale).toEqual([{ item_id: gone, member_id: A, weight: 1 }]);
    expect(r.applied).toEqual([]);
  });

  it('changes a weight in place and appends a new member at the end', () => {
    const r = applyItemAssignments(data, [
      { item_id: pizza, member_id: B, weight: 1 },
      { item_id: pizza, member_id: A, weight: 1 },
      { item_id: pizza, member_id: B, weight: 3 },
    ]).data;
    expect(inputsOf(r).items[0]?.assignees).toEqual([
      { member_id: B, weight: 3 },
      { member_id: A, weight: 1 },
    ]);
  });
});

describe('row builders', () => {
  const inputs = inputsOf(openReceipt());
  const [pizza, pasta] = inputs.items.map((l) => l.item_id) as [ItemId, ItemId];

  it('toggle adds then removes', () => {
    expect(toggleItemMember(inputs, pizza, A)).toEqual({ item_id: pizza, member_id: A, weight: 1 });
    const on = {
      ...inputs,
      items: inputs.items.map((l) =>
        l.item_id === pizza ? { ...l, assignees: [{ member_id: A, weight: 1 }] } : l,
      ),
    };
    expect(toggleItemMember(on, pizza, A).weight).toBe(0);
    expect(() => toggleItemMember(inputs, uid(KIND.item, 999) as ItemId, A)).toThrow(ReceiptError);
  });

  it('setItemMembers gives the difference only', () => {
    const on = {
      ...inputs,
      items: inputs.items.map((l) =>
        l.item_id === pasta ? { ...l, assignees: [{ member_id: A, weight: 2 }] } : l,
      ),
    };
    expect(setItemMembers(on, pasta, [A, B])).toEqual([
      { item_id: pasta, member_id: B, weight: 1 },
    ]);
    expect(setItemMembers(on, pasta, [C])).toEqual([
      { item_id: pasta, member_id: A, weight: 0 },
      { item_id: pasta, member_id: C, weight: 1 },
    ]);
  });

  it('splitUnassignedAmong covers every open line and nothing else', () => {
    const rows = splitUnassignedAmong(inputs, [A, B, A]);
    expect(rows).toHaveLength(6);
    const done = applyItemAssignments(openReceipt(), rows).data;
    expect(splitUnassignedAmong(inputsOf(done), [A, B])).toEqual([]);
    expect(unassignedReceiptLines(inputsOf(done))).toEqual([]);
  });

  it('itemsAssignedBodies keeps the last row of a pair and cuts big lists', () => {
    const one = itemsAssignedBodies({ id: 'e', version: 4 }, [
      { item_id: pizza, member_id: A, weight: 1 },
      { item_id: pizza, member_id: A, weight: 0 },
    ]);
    expect(one).toEqual([
      {
        type: 'expense.items_assigned',
        entity_type: 'expense',
        entity_id: 'e',
        base_version: 4,
        payload: { assignments: [{ item_id: pizza, member_id: A, weight: 0 }] },
      },
    ]);
    const many = Array.from({ length: MAX_ITEM_ASSIGNMENTS_PER_EVENT + 5 }, (_, i) => ({
      item_id: uid(KIND.item, 1000 + i) as ItemId,
      member_id: A,
      weight: 1,
    }));
    const bodies = itemsAssignedBodies({ id: 'e', version: 1 }, many);
    expect(bodies.map((b) => b.payload.assignments.length)).toEqual([
      MAX_ITEM_ASSIGNMENTS_PER_EVENT,
      5,
    ]);
    expect(itemsAssignedBodies({ id: 'e', version: 1 }, [])).toEqual([]);
  });
});

describe('receiptAssignView', () => {
  it('lists every member, the open lines, and keeps the exact sum', () => {
    const data = openReceipt();
    const inputs = inputsOf(data);
    const pizza = inputs.items[0]?.item_id as ItemId;
    const partial = applyItemAssignments(data, [{ item_id: pizza, member_id: B, weight: 1 }]).data;
    const view = receiptAssignView(inputsOf(partial), [A, B, C]);
    expect(view.members.map((m) => [m.member_id, m.items, m.total])).toEqual([
      [A, 0, 0],
      [B, 1800, 1980],
      [C, 0, 0],
    ]);
    expect(view.unassigned.map((l) => l.index)).toEqual([1, 2]);
    expect(view.counts).toBe(false);
    expect(view.assignmentIssue).toBe('ITEM_UNASSIGNED');
    const sum = view.members.reduce((a, m) => a + m.total, 0) + view.unassignedAmounts.total;
    expect(sum).toBe(view.receipt.total);
  });
});

describe('activity helpers', () => {
  it('diffItemAssignments reports added, removed, and reweighted lines by member', () => {
    const before = openReceipt();
    const [pizza, pasta] = inputsOf(before).items.map((l) => l.item_id) as [ItemId, ItemId];
    const mid = applyItemAssignments(before, [
      { item_id: pizza, member_id: A, weight: 1 },
      { item_id: pasta, member_id: B, weight: 1 },
    ]).data;
    const after = applyItemAssignments(mid, [
      { item_id: pizza, member_id: A, weight: 2 },
      { item_id: pasta, member_id: B, weight: 0 },
      { item_id: pasta, member_id: C, weight: 1 },
    ]).data;
    expect(diffItemAssignments(mid, after)).toEqual([
      { member_id: A, added: [], removed: [], reweighted: [pizza] },
      { member_id: B, added: [], removed: [pasta], reweighted: [] },
      { member_id: C, added: [pasta], removed: [], reweighted: [] },
    ]);
    expect(diffItemAssignments(before, before)).toEqual([]);
  });

  it('assignmentSessions groups taps by author and expense, with a time gap', () => {
    const ev = (type: string, entity: string, author: string, minute: number) => ({
      type,
      entity_id: entity,
      author_member_id: author,
      client_ts: `2026-01-10T12:${String(minute).padStart(2, '0')}:00.000Z`,
    });
    const t = 'expense.items_assigned';
    const list = [
      ev(t, 'e1', A, 0),
      ev(t, 'e1', B, 1),
      ev(t, 'e1', A, 2),
      ev('expense.created', 'e2', A, 3),
      ev(t, 'e1', B, 4),
      ev(t, 'e1', A, 30),
      ev('expense.updated', 'e1', C, 31),
      ev(t, 'e1', A, 32),
    ];
    const groups = assignmentSessions(list).map((g) => g.map((e) => list.indexOf(e)));
    expect(groups).toEqual([[0, 2], [1, 4], [3], [5], [6], [7]]);
  });
});
