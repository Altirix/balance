import { computeBalances, splitAmongPayers, validateExpenseInvariants } from '@balance/core';
import { ClientEvent, MemberId } from '@balance/schema';
import { afterEach, describe, expect, it } from 'vitest';
import { addExpense } from '../src/features/expenses/actions';
import {
  ExpenseDraftError,
  buildExpensePayload,
  draftFromExpense,
  evaluateExpense,
  newExpenseDraft,
  type ExpenseDraft,
} from '../src/features/expenses/expense-draft';
import {
  addPayer,
  evaluatePayers,
  leadPayer,
  newPayersDraft,
  payerIdsOf,
  pinnedOf,
  removePayer,
  replacePayer,
  setPayerAmount,
  startSeveral,
  type PayersDraft,
} from '../src/features/expenses/payers-draft';
import { loadState } from '../src/group/local';
import { resetAll } from './helpers';
import { outboxEvents, seedWithDan } from './expenses-support';

afterEach(resetAll);

type Seeded = Awaited<ReturnType<typeof seedWithDan>>;

const ctxOf = (g: Seeded) => ({
  currency: 'GBP',
  groupMemberIds: [g.ana, g.ben, g.chloe, g.dan],
});

function draftOf(g: Seeded, patch: Partial<ExpenseDraft>, payers: Partial<PayersDraft>) {
  const base = newExpenseDraft({
    date: '2025-11-01',
    payerId: g.ana,
    participantIds: [g.ana, g.ben, g.chloe],
  });
  return {
    ...base,
    title: 'Dinner',
    amount: '60.00',
    ...patch,
    payers: { ...base.payers, several: true, ...payers },
  };
}

/** Ana and Ben pay, both pinned to a typed amount. */
const exact = (g: Seeded, ana: string, ben: string): Partial<PayersDraft> => ({
  included: [g.ana, g.ben],
  amounts: { [g.ana]: ana, [g.ben]: ben },
});

describe('several payers: the saved event', () => {
  it('validates against the schema and the core invariants, and keeps both lines', async () => {
    const g = await seedWithDan();
    const draft = draftOf(g, {}, exact(g, '40.00', '20.00'));
    const payload = buildExpensePayload(draft, ctxOf(g));
    await addExpense({ groupId: g.groupId, memberId: g.ana }, payload);

    const [event] = await outboxEvents();
    const parsed = ClientEvent.parse(event);
    if (parsed.type !== 'expense.created') throw new Error('wrong type');
    expect(parsed.payload.payers).toEqual([
      { member_id: g.ana, amount: 4000, base_amount: 4000 },
      { member_id: g.ben, amount: 2000, base_amount: 2000 },
    ]);
    expect(validateExpenseInvariants(parsed.payload, { baseCurrency: 'GBP' })).toEqual([]);
  });

  it('gives Ana +20.00, Ben 0.00, Chloe -20.00 in core balances', async () => {
    const g = await seedWithDan();
    const payload = buildExpensePayload(draftOf(g, {}, exact(g, '40.00', '20.00')), ctxOf(g));
    await addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
    const balances = computeBalances(await loadState(g.groupId));
    expect(balances.get(g.ana)).toBe(2000);
    expect(balances.get(g.ben)).toBe(0);
    expect(balances.get(g.chloe)).toBe(-2000);
    expect(balances.get(g.dan)).toBe(0);
  });
});

describe('several payers: paid equally uses core rounding', () => {
  it('100.00 among three payers equals core splitAmongPayers', async () => {
    const g = await seedWithDan();
    const ids = [g.ana, g.ben, g.chloe];
    const draft = draftOf(g, { amount: '100.00' }, { included: ids });
    const evaluation = evaluateExpense(draft, ctxOf(g));
    const core = splitAmongPayers(
      10000,
      ids.map((id) => MemberId.parse(id)),
      { memberIds: ctxOf(g).groupMemberIds },
    );
    expect(evaluation.payers?.lines).toEqual(core);
    expect(core.map((l) => l.amount).sort()).toEqual([3333, 3333, 3334]);
    expect(evaluation.valid).toBe(true);
    expect(buildExpensePayload(draft, ctxOf(g)).payers.map((p) => p.amount)).toEqual(
      core.map((l) => l.amount),
    );
  });

  it('one pinned payer keeps the typed amount, the others share the rest with core rounding', async () => {
    const g = await seedWithDan();
    const ctx = { total: 10001, currency: 'GBP', groupMemberIds: ctxOf(g).groupMemberIds };
    const payers: PayersDraft = {
      several: true,
      included: [g.ana, g.ben, g.chloe],
      amounts: { [g.ana]: '40.00' },
    };
    const evaluation = evaluatePayers(payers, ctx);
    const rest = splitAmongPayers(6001, [MemberId.parse(g.ben), MemberId.parse(g.chloe)], {
      memberIds: ctx.groupMemberIds,
    });
    const part = (id: string) => rest.find((l) => l.member_id === id)?.amount ?? 0;
    expect(evaluation.amounts).toEqual({
      [g.ana]: 4000,
      [g.ben]: part(g.ben),
      [g.chloe]: part(g.chloe),
    });
    expect(evaluation.balance).toEqual({ kind: 'balanced', gap: 0 });
    expect(evaluation.valid).toBe(true);
    // Clearing the typed amount unpins it: all three share equally again.
    const cleared = setPayerAmount(payers, g.ana, '');
    expect(pinnedOf(cleared)).toEqual([]);
    expect(evaluatePayers(cleared, ctx).lines).toEqual(
      splitAmongPayers(
        10001,
        [g.ana, g.ben, g.chloe].map((id) => MemberId.parse(id)),
        {
          memberIds: ctx.groupMemberIds,
        },
      ),
    );
  });

  it('a pinned amount over the total leaves the others at 0 and says how much too much', async () => {
    const g = await seedWithDan();
    const ctx = { total: 6000, currency: 'GBP', groupMemberIds: ctxOf(g).groupMemberIds };
    const evaluation = evaluatePayers(
      { several: true, included: [g.ana, g.ben], amounts: { [g.ana]: '70.00' } },
      ctx,
    );
    expect(evaluation.amounts).toEqual({ [g.ana]: 7000, [g.ben]: 0 });
    expect(evaluation.balance).toEqual({ kind: 'over', gap: 1000 });
    expect(evaluation.valid).toBe(false);
  });
});

describe('several payers: save is blocked until the lines add up', () => {
  it('reports the gap, and the build refuses', async () => {
    const g = await seedWithDan();
    const draft = draftOf(g, {}, exact(g, '40.00', '10.00'));
    const evaluation = evaluateExpense(draft, ctxOf(g));
    expect(evaluation.valid).toBe(false);
    expect(evaluation.payers?.balance).toEqual({ kind: 'short', gap: 1000 });
    expect(evaluation.payers?.error).toBe('PAYERS_SUM_MISMATCH');
    expect(() => buildExpensePayload(draft, ctxOf(g))).toThrow(ExpenseDraftError);

    const over = evaluateExpense(draftOf(g, {}, exact(g, '40.00', '30.00')), ctxOf(g));
    expect(over.payers?.balance).toEqual({ kind: 'over', gap: 1000 });
    expect(over.valid).toBe(false);
  });

  it('flags a bad field and an empty list', async () => {
    const g = await seedWithDan();
    const bad = evaluateExpense(draftOf(g, {}, exact(g, 'abc', '20.00')), ctxOf(g));
    expect(bad.payers?.fieldErrors[g.ana]).toBe(true);
    expect(bad.valid).toBe(false);

    const none = evaluateExpense(draftOf(g, {}, { included: [] }), ctxOf(g));
    expect(none.payers?.error).toBe('NO_PAYERS');
  });

  it('a payer field with 0 is not a payer line', async () => {
    const g = await seedWithDan();
    const evaluation = evaluateExpense(draftOf(g, {}, exact(g, '60.00', '0')), ctxOf(g));
    expect(evaluation.valid).toBe(true);
    expect(evaluation.payers?.lines?.map((l) => l.member_id)).toEqual([g.ana]);
  });

  it('keeps entered amounts when the total changes and shows the difference', async () => {
    const g = await seedWithDan();
    const draft = draftOf(g, { amount: '90.00' }, exact(g, '40.00', '20.00'));
    const evaluation = evaluateExpense(draft, ctxOf(g));
    expect(draft.payers.amounts).toEqual({ [g.ana]: '40.00', [g.ben]: '20.00' });
    expect(evaluation.payers?.balance).toEqual({ kind: 'short', gap: 3000 });
  });
});

describe('several payers: editing and switching back', () => {
  it('opens a saved exact expense with every amount pinned and all payer lines intact', async () => {
    const g = await seedWithDan();
    const saved = buildExpensePayload(draftOf(g, {}, exact(g, '40.00', '20.00')), ctxOf(g));
    const draft = draftFromExpense(saved, 'GBP');
    expect(draft.payers.several).toBe(true);
    expect(draft.payers.amounts).toEqual({ [g.ana]: '40.00', [g.ben]: '20.00' });
    expect(pinnedOf(draft.payers)).toEqual([g.ana, g.ben]);
    expect(buildExpensePayload(draft, ctxOf(g), saved).payers).toEqual(saved.payers);
  });

  it('opens a saved equal expense unpinned, and it shares again when the total changes', async () => {
    const g = await seedWithDan();
    const ids = [g.ana, g.ben, g.chloe];
    const saved = buildExpensePayload(
      draftOf(g, { amount: '100.00' }, { included: ids }),
      ctxOf(g),
    );
    const draft = draftFromExpense(saved, 'GBP');
    expect(draft.payers.several).toBe(true);
    expect(pinnedOf(draft.payers)).toEqual([]);
    expect(buildExpensePayload(draft, ctxOf(g), saved).payers).toEqual(saved.payers);
    const more = buildExpensePayload({ ...draft, amount: '90.00' }, ctxOf(g), saved);
    expect(more.payers.map((p) => p.amount)).toEqual([3000, 3000, 3000]);
  });

  it('opens a one-payer expense in the single control', async () => {
    const g = await seedWithDan();
    const saved = buildExpensePayload(
      {
        ...draftOf(g, {}, {}),
        payers: newExpenseDraft({ date: '', payerId: '', participantIds: [] }).payers,
        payerId: g.ben,
      },
      ctxOf(g),
    );
    const draft = draftFromExpense(saved, 'GBP');
    expect(draft.payers.several).toBe(false);
    expect(draft.payerId).toBe(g.ben);
    expect(saved.payers).toEqual([{ member_id: g.ben, amount: 6000, base_amount: 6000 }]);
  });

  it('going back to one payer gives that payer the whole amount', async () => {
    const g = await seedWithDan();
    const several = draftOf(g, {}, exact(g, '15.00', '45.00'));
    const lead = leadPayer(buildExpensePayload(several, ctxOf(g)).payers);
    expect(lead).toBe(g.ben);
    const single: ExpenseDraft = {
      ...several,
      payerId: lead ?? '',
      payers: { ...several.payers, several: false },
    };
    expect(buildExpensePayload(single, ctxOf(g)).payers).toEqual([
      { member_id: g.ben, amount: 6000, base_amount: 6000 },
    ]);
    expect(startSeveral(g.ben)).toEqual({ several: true, included: [g.ben], amounts: {} });
    // On a tie the first member in ID order stays.
    const tie = buildExpensePayload(draftOf(g, {}, exact(g, '30.00', '30.00')), ctxOf(g)).payers;
    expect(leadPayer(tie)).toBe([g.ana, g.ben].sort()[0]);
  });
});

describe('several payers: refunds', () => {
  it('payer amounts are typed positive and stored negative', async () => {
    const g = await seedWithDan();
    const draft = draftOf(g, { refund: true, amount: '60.00' }, exact(g, '40.00', '20.00'));
    const payload = buildExpensePayload(draft, ctxOf(g));
    expect(payload.amount).toBe(-6000);
    expect(payload.payers.map((p) => p.amount)).toEqual([-4000, -2000]);
    expect(validateExpenseInvariants(payload, { baseCurrency: 'GBP' })).toEqual([]);
    // Editing shows positive numbers again.
    expect(draftFromExpense(payload, 'GBP').payers.amounts).toEqual({
      [g.ana]: '40.00',
      [g.ben]: '20.00',
    });
  });

  it('paid equally on a refund mirrors the sign with core rounding', async () => {
    const g = await seedWithDan();
    const ids = [g.ana, g.ben, g.chloe];
    const draft = draftOf(g, { refund: true, amount: '100.00' }, { included: ids });
    const lines = evaluateExpense(draft, ctxOf(g)).payers?.lines ?? [];
    expect(lines.every((l) => l.amount < 0)).toBe(true);
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBe(-10000);
  });
});

describe('"Paid by" payer fields: add, swap in place, remove', () => {
  const order = ['a', 'b', 'c', 'd'];
  const one = { payerId: 'a', payers: newPayersDraft() };

  it('adds through the empty field: nobody is pinned, so they share equally', () => {
    const two = addPayer(one, 'c', order);
    expect(payerIdsOf(two, order)).toEqual(['a', 'c']);
    expect(two.payers).toEqual({ several: true, included: ['a', 'c'], amounts: {} });
    // A member who already pays is not added twice.
    expect(addPayer(two, 'a', order)).toBe(two);
  });

  it('swaps the one payer in place, and a pinned payer in the list keeps the typed amount', () => {
    expect(replacePayer(one, 'a', 'b', order)).toEqual({ payerId: 'b', payers: newPayersDraft() });
    const two = addPayer(one, 'c', order);
    const pinned = { ...two, payers: setPayerAmount(two.payers, 'a', '40.00') };
    const swapped = replacePayer(pinned, 'a', 'd', order);
    expect(payerIdsOf(swapped, order)).toEqual(['c', 'd']);
    expect(swapped.payers.amounts).toEqual({ d: '40.00' });
    // Never onto a member who pays in another field.
    expect(replacePayer(two, 'a', 'c', order)).toBe(two);
  });

  it('removes down to one: the plain single payer, who pays the whole amount', () => {
    const three = addPayer(addPayer(one, 'b', order), 'c', order);
    const two = removePayer(three, 'b', order);
    expect(payerIdsOf(two, order)).toEqual(['a', 'c']);
    expect(two.payers.several).toBe(true);
    const back = removePayer(two, 'a', order);
    expect(back).toEqual({ payerId: 'c', payers: newPayersDraft() });
    // The only payer has no x and cannot be removed.
    expect(removePayer(back, 'c', order)).toBe(back);
  });

  it('typing pins a payer, and clearing the field unpins them', () => {
    const draft = addPayer(one, 'b', order).payers;
    const pinned = setPayerAmount(draft, 'b', '12');
    expect(pinnedOf(pinned)).toEqual(['b']);
    expect(pinnedOf(setPayerAmount(pinned, 'b', ' '))).toEqual([]);
  });
});
