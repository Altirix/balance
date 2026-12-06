import { computeShares } from '@balance/core';
import { categoryById, ClientEvent, newId } from '@balance/schema';
import { afterEach, describe, expect, it } from 'vitest';
import { addExpense, deleteExpense, updateExpense } from '../src/features/expenses/actions';
import {
  buildExpensePayload,
  evaluateExpense,
  newExpenseDraft,
  type ExpenseDraft,
} from '../src/features/expenses/expense-draft';
import { defaultParticipantIds } from '../src/features/expenses/members';
import {
  draftFromSplit,
  evaluateSplit,
  newItemLine,
  selectMethod,
  toggleIncluded,
  type SplitDraft,
} from '../src/features/expenses/split-draft';
import { loadState } from '../src/group/local';
import { getSyncStatus } from '../src/state/sync-status';
import { resetAll } from './helpers';
import { outboxEvents, outboxRows, seedWithDan } from './expenses-support';

afterEach(resetAll);

const CTX = (ids: string[]) => ({ currency: 'GBP', groupMemberIds: ids });

function base(ids: string[], payer: string, patch: Partial<ExpenseDraft> = {}): ExpenseDraft {
  return {
    ...newExpenseDraft({ date: '2025-11-01', payerId: payer, participantIds: ids }),
    title: 'Groceries',
    amount: '48.00',
    ...patch,
  };
}

describe('default participants (D15)', () => {
  it('lists only members active on the expense date', async () => {
    const g = await seedWithDan();
    const state = await loadState(g.groupId);
    const names = (date: string) =>
      defaultParticipantIds(state, date).map((id) => state.members[id]?.data.name);
    expect(names('2025-10-14')).toEqual(['Ana', 'Ben', 'Chloe']);
    expect(names('2025-10-15')).toEqual(['Ana', 'Ben', 'Chloe', 'Dan']);
  });
});

describe('each split method makes shares that equal core computeShares', () => {
  const methods: Record<string, (ids: string[]) => SplitDraft> = {
    equal: (ids) => ({ ...base(ids, ids[0] as string).split }),
    exact: (ids) => ({
      ...base(ids, ids[0] as string).split,
      method: 'exact',
      exact: {
        [ids[0] as string]: '30.00',
        [ids[1] as string]: '10.00',
        [ids[2] as string]: '8.00',
      },
    }),
    percent: (ids) => ({
      ...base(ids, ids[0] as string).split,
      method: 'percent',
      percent: { [ids[0] as string]: '50', [ids[1] as string]: '30.5', [ids[2] as string]: '19.5' },
    }),
    weight: (ids) => ({
      ...base(ids, ids[0] as string).split,
      method: 'weight',
      weight: { [ids[0] as string]: '2', [ids[1] as string]: '1.5', [ids[2] as string]: '1' },
    }),
  };

  for (const [name, make] of Object.entries(methods)) {
    it(`${name}: event shares equal computeShares and the event validates`, async () => {
      const g = await seedWithDan();
      const ids = [g.ana, g.ben, g.chloe];
      const draft = base(ids, g.ana, { split: make(ids) });
      const ev = evaluateExpense(draft, CTX([...ids, g.dan]));
      expect(ev.valid).toBe(true);
      const payload = buildExpensePayload(draft, CTX([...ids, g.dan]));
      const who = { groupId: g.groupId, memberId: g.ana };
      const saved = await addExpense(who, payload);

      const [event] = await outboxEvents();
      expect(event).toBeDefined();
      expect(ClientEvent.safeParse(event).success).toBe(true);
      expect(saved.id).toBe(event?.id);
      if (event?.type !== 'expense.created') throw new Error('wrong type');
      const expected = computeShares(4800, event.payload.split, { memberIds: [...ids, g.dan] });
      expect(event.payload.shares.map(({ member_id, amount }) => ({ member_id, amount }))).toEqual(
        expected,
      );
      expect(event.payload.shares.reduce((a, s) => a + s.amount, 0)).toBe(4800);
      expect(event.payload.split.method).toBe(name);
      expect(event.base_version).toBe(0);
      expect(event.author_member_id).toBe(g.ana);
      expect(event.payload.payers).toEqual([{ member_id: g.ana, amount: 4800, base_amount: 4800 }]);
      expect(event.payload.rate).toBe('1');
    });
  }

  it('shares of 100.00 split three ways add up with the largest remainder rule', async () => {
    const g = await seedWithDan();
    const ids = [g.ana, g.ben, g.chloe];
    const ev = evaluateExpense(base(ids, g.ana, { amount: '100' }), CTX(ids));
    expect(ev.split.shares?.map((s) => s.amount).sort()).toEqual([3333, 3333, 3334]);
  });
});

describe('item split: wireframe case', () => {
  it('Ana 14.58, Ben 16.50, Chloe 5.22 and it saves', async () => {
    const g = await seedWithDan();
    const ids = [g.ana, g.ben, g.chloe];
    const line = (name: string, price: string, assignees: string[]) => ({
      ...newItemLine(name),
      price,
      assignees,
    });
    const split: SplitDraft = {
      ...base(ids, g.ana).split,
      method: 'item',
      items: {
        lines: [
          line('Margherita', '11.00', [g.ana]),
          line('Pepperoni', '12.50', [g.ben]),
          line('Garlic bread', '4.50', [g.ana, g.chloe]),
          line('Cola', '5.00', [g.ben, g.chloe]),
        ],
        discount: '',
        tax: '',
        taxIncluded: false,
        tip: '3.30',
      },
    };
    const evaluation = evaluateSplit(split, {
      total: null,
      refund: false,
      currency: 'GBP',
      groupMemberIds: ids,
    });
    expect(evaluation.receiptTotal).toBe(3630);
    expect(evaluation.preview?.members.map((m) => [m.member_id, m.total])).toEqual(
      [
        [g.ana, 1458],
        [g.ben, 1650],
        [g.chloe, 522],
      ].sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1)),
    );
    const draft = base(ids, g.ana, { amount: '36.30', split });
    const payload = buildExpensePayload(draft, CTX(ids));
    await addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    const byMember = Object.fromEntries(event.payload.shares.map((s) => [s.member_id, s.amount]));
    expect(byMember).toEqual({ [g.ana]: 1458, [g.ben]: 1650, [g.chloe]: 522 });
    expect(event.payload.items.filter((i) => i.kind === 'item').map((i) => i.label)).toEqual([
      'Margherita',
      'Pepperoni',
      'Garlic bread',
      'Cola',
    ]);
    expect(event.payload.items.find((i) => i.kind === 'tip')?.amount).toBe(330);
  });

  it('blocks save while a line is unassigned and the amount differs from the receipt', () => {
    const ids = [newId(), newId()];
    const split: SplitDraft = {
      ...base(ids, ids[0] as string).split,
      method: 'item',
      items: {
        lines: [{ ...newItemLine('Soup'), price: '10.00', assignees: [] }],
        discount: '',
        tax: '',
        taxIncluded: false,
        tip: '',
      },
    };
    const ev = evaluateSplit(split, {
      total: null,
      refund: false,
      currency: 'GBP',
      groupMemberIds: ids,
    });
    expect(ev.valid).toBe(false);
    expect(ev.error).toBe('ITEM_UNASSIGNED');
    expect(ev.preview?.unassignedItemIds).toHaveLength(1);

    const assigned = {
      ...split,
      items: {
        ...split.items,
        lines: [
          {
            ...(split.items.lines[0] as (typeof split.items.lines)[0]),
            assignees: [ids[0] as string],
          },
        ],
      },
    };
    const mismatch = evaluateExpense(
      base(ids, ids[0] as string, { amount: '12.00', split: assigned }),
      CTX(ids),
    );
    expect(mismatch.valid).toBe(false);
    expect(mismatch.split.error).toBe('RECEIPT_TOTAL_MISMATCH');
  });

  it('refuses an empty receipt and a line with no name', () => {
    const ids = [newId(), newId()];
    const ctx = { total: null, refund: false, currency: 'GBP', groupMemberIds: ids };
    const empty: SplitDraft = { ...base(ids, ids[0] as string).split, method: 'item' };
    const none = evaluateSplit(empty, ctx);
    expect(none.error).toBe('NO_ASSIGNED_ITEMS');
    expect(none.valid).toBe(false);

    const line = { ...newItemLine('  '), price: '10.00', assignees: [ids[0] as string] };
    const unnamed = evaluateSplit({ ...empty, items: { ...empty.items, lines: [line] } }, ctx);
    expect(unnamed.itemErrors.lines[line.id]?.name).not.toBeNull();
    expect(unnamed.error).toBeNull();
    expect(unnamed.valid).toBe(false);
    const named = { ...line, name: 'Soup' };
    expect(evaluateSplit({ ...empty, items: { ...empty.items, lines: [named] } }, ctx).valid).toBe(
      true,
    );
  });
});

describe('split draft editing', () => {
  it('a member who joins a weight split starts at weight 1; one who leaves keeps the text', () => {
    const [a, b, c] = [newId(), newId(), newId()];
    const draft: SplitDraft = {
      ...base([a, b], a).split,
      method: 'weight',
      weight: { [a]: '2', [b]: '' },
    };
    const added = toggleIncluded(draft, c, [a, b, c]);
    expect(added.included).toEqual([a, b, c]);
    expect(added.weight).toEqual({ [a]: '2', [b]: '', [c]: '1' });
    const removed = toggleIncluded(added, a, [a, b, c]);
    expect(removed.included).toEqual([b, c]);
    expect(removed.weight[a]).toBe('2');
  });

  it('reopens a saved item split with empty fields for a zero discount, tax, and tip', () => {
    const ids = [newId()];
    const line = { ...newItemLine('Soup'), price: '10.00', assignees: [ids[0] as string] };
    const split: SplitDraft = {
      ...base(ids, ids[0] as string).split,
      method: 'item',
      items: { lines: [line], discount: '', tax: '', taxIncluded: false, tip: '1.50' },
    };
    const saved = evaluateSplit(split, {
      total: null,
      refund: false,
      currency: 'GBP',
      groupMemberIds: ids,
    }).split;
    if (saved === null) throw new Error('split not valid');
    const again = draftFromSplit(saved, 'GBP', { [line.id]: 'Soup' });
    expect(again.items).toMatchObject({ discount: '', tax: '', tip: '1.50', service: '' });
    expect(again.items.lines).toMatchObject([{ id: line.id, name: 'Soup', price: '10.00' }]);
  });
});

describe('selectMethod and validation', () => {
  it('starts exact, percent, and weight from an even split', () => {
    const ids = [newId(), newId(), newId()];
    const draft = base(ids, ids[0] as string).split;
    const ctx = { total: 1000, currency: 'GBP' };
    const exact = selectMethod(draft, 'exact', ctx);
    expect(Object.values(exact.exact)).toEqual(['3.34', '3.33', '3.33']);
    const percent = selectMethod(draft, 'percent', ctx);
    expect(Object.values(percent.percent)).toEqual(['33.34', '33.33', '33.33']);
    expect(selectMethod(draft, 'weight', ctx).weight).toEqual(
      Object.fromEntries(ids.map((id) => [id, '1'])),
    );
  });

  it('reports the remaining difference for exact and percent', () => {
    const ids = [newId(), newId()];
    const exact: SplitDraft = {
      ...base(ids, ids[0] as string).split,
      method: 'exact',
      exact: { [ids[0] as string]: '20', [ids[1] as string]: '18' },
    };
    const ctx = { total: 4800, refund: false, currency: 'GBP', groupMemberIds: ids };
    const e = evaluateSplit(exact, ctx);
    expect(e.balance).toEqual({ kind: 'short', unit: 'money', gap: 1000 });
    expect(e.error).toBe('SHARES_SUM_MISMATCH');
    // A refund is typed positive: the gap is the same, not the sum of both sizes.
    const refund = evaluateSplit(exact, { ...ctx, total: -4800, refund: true });
    expect(refund.balance).toEqual({ kind: 'short', unit: 'money', gap: 1000 });
    const percent: SplitDraft = {
      ...exact,
      method: 'percent',
      percent: { [ids[0] as string]: '60', [ids[1] as string]: '50' },
    };
    const p = evaluateSplit(percent, ctx);
    expect(p.balance).toEqual({ kind: 'over', unit: 'percent', gap: 1000 });
    expect(p.error).toBe('PERCENT_SUM_MISMATCH');
  });

  it('flags a field that is not a number and a split with nobody in it', () => {
    const ids = [newId(), newId()];
    const bad: SplitDraft = {
      ...base(ids, ids[0] as string).split,
      method: 'percent',
      percent: { [ids[0] as string]: '12.345', [ids[1] as string]: '50' },
    };
    const ctx = { total: 4800, refund: false, currency: 'GBP', groupMemberIds: ids };
    expect(evaluateSplit(bad, ctx).fieldErrors).toEqual({ [ids[0] as string]: 'percent' });
    const none = evaluateSplit({ ...base(ids, ids[0] as string).split, included: [] }, ctx);
    expect(none.error).toBe('NO_PARTICIPANTS');
  });

  it('validates the form fields', () => {
    const ids = [newId()];
    const empty = evaluateExpense(
      { ...base(ids, ids[0] as string), amount: '', title: '  ' },
      CTX(ids),
    );
    expect(empty.valid).toBe(false);
    expect(empty.amountError?.error).toBe('empty');
    expect(empty.titleError).toBe('title');
    expect(
      evaluateExpense({ ...base(ids, ids[0] as string), amount: '5.001' }, CTX(ids)).amountError
        ?.error,
    ).toBe('precision');
    expect(
      evaluateExpense({ ...base(ids, ids[0] as string), payerId: 'nobody' }, CTX(ids)).payerError,
    ).toBe(true);
    expect(
      evaluateExpense({ ...base(ids, ids[0] as string), date: '2025-13-40' }, CTX(ids)).dateError,
    ).toBe(true);
  });

  it('a refund is negative with negative shares (D31) and cannot use the item method', async () => {
    const g = await seedWithDan();
    const ids = [g.ana, g.ben];
    const draft = base(ids, g.ana, { amount: '10.00', refund: true });
    const payload = buildExpensePayload(draft, CTX([...ids]));
    expect(payload.amount).toBe(-1000);
    expect(payload.shares.map((s) => s.amount)).toEqual([-500, -500]);
    const exact = selectMethod(draft.split, 'exact', { total: -1000, currency: 'GBP' });
    const e = evaluateExpense({ ...draft, split: exact }, CTX(ids));
    expect(e.valid).toBe(true);
    expect(e.split.shares?.map((s) => s.amount)).toEqual([-500, -500]);
    const item = evaluateSplit(
      { ...draft.split, method: 'item' },
      {
        total: -1000,
        refund: true,
        currency: 'GBP',
        groupMemberIds: ids,
      },
    );
    expect(item.error).toBe('ITEM_REFUND_UNSUPPORTED');
  });
});

describe('save, edit, delete write events to the outbox', () => {
  it('edit writes expense.updated with the right base_version; delete writes expense.deleted', async () => {
    const g = await seedWithDan();
    const ids = [g.ana, g.ben, g.chloe];
    const who = { groupId: g.groupId, memberId: g.ana };
    const created = await addExpense(who, buildExpensePayload(base(ids, g.ana), CTX(ids)));
    expect(getSyncStatus()).toEqual({ kind: 'pending', count: 1 });

    let state = await loadState(g.groupId);
    const record = state.expenses[created.entity_id];
    expect(record?.version).toBe(1);

    const edited = buildExpensePayload(
      base(ids, g.ben, {
        title: 'Weekly shop',
        amount: '60.00',
        categoryId: categoryById('food').entityId,
      }),
      CTX(ids),
      record?.data,
    );
    const updated = await updateExpense(who, created.entity_id, record?.version ?? 0, edited);
    expect(updated.type).toBe('expense.updated');
    expect(updated.entity_id).toBe(created.entity_id);
    expect(updated.base_version).toBe(1);

    state = await loadState(g.groupId);
    expect(state.expenses[created.entity_id]?.data.title).toBe('Weekly shop');
    expect(state.expenses[created.entity_id]?.version).toBe(2);

    const deleted = await deleteExpense(who, created.entity_id, 2);
    expect(deleted.type).toBe('expense.deleted');
    expect(deleted.base_version).toBe(2);
    state = await loadState(g.groupId);
    expect(state.expenses[created.entity_id]?.deleted).toBe(true);
    expect(getSyncStatus()).toEqual({ kind: 'pending', count: 3 });

    const rows = await outboxRows();
    expect(rows.map((r) => [r.event.type, r.state, r.local_order])).toEqual([
      ['expense.created', 'pending', 1],
      ['expense.updated', 'pending', 2],
      ['expense.deleted', 'pending', 3],
    ]);
  });

  it('refuses an event the group cannot take (unknown member)', async () => {
    const g = await seedWithDan();
    const ids = [g.ana, g.ben];
    const payload = buildExpensePayload(base(ids, g.ana), CTX(ids));
    await expect(
      addExpense(
        { groupId: g.groupId, memberId: g.ana },
        {
          ...payload,
          payers: [{ member_id: newId() as never, amount: 4800, base_amount: 4800 }],
        },
      ),
    ).rejects.toThrow();
    expect(await outboxEvents()).toHaveLength(0);
  });
});
