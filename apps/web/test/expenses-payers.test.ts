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
  enterSeveral,
  evaluatePayers,
  leadPayer,
  newPayersDraft,
  payerIdsOf,
  removePayer,
  replacePayer,
  selectEntry,
  shareRest,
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

const exact = (g: Seeded, ana: string, ben: string): Partial<PayersDraft> => ({
  entry: 'exact',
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
    const draft = draftOf(g, { amount: '100.00' }, { entry: 'equal', included: ids });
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

  it('switching from exact to equal keeps the people who paid', async () => {
    const g = await seedWithDan();
    const payers = draftOf(g, {}, exact(g, '40.00', '20.00')).payers;
    const ctx = { total: 6000, currency: 'GBP', groupMemberIds: ctxOf(g).groupMemberIds };
    const equal = selectEntry(payers, 'equal', ctx);
    expect(equal.included.sort()).toEqual([g.ana, g.ben].sort());
    expect(Object.values(evaluatePayers(equal, ctx).amounts)).toEqual([3000, 3000]);
    const back = selectEntry(equal, 'exact', ctx);
    expect(back.amounts).toEqual({ [g.ana]: '30.00', [g.ben]: '30.00' });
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

    const none = evaluateExpense(draftOf(g, {}, { entry: 'equal', included: [] }), ctxOf(g));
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

  it('"Share the rest equally" adds the rest to the people who paid, using core rounding', async () => {
    const g = await seedWithDan();
    const draft = draftOf(g, { amount: '90.01' }, exact(g, '40.00', '20.00'));
    const ctx = { total: 9001, currency: 'GBP', groupMemberIds: ctxOf(g).groupMemberIds };
    const next = shareRest(draft.payers, ctx);
    const rest = splitAmongPayers(3001, [MemberId.parse(g.ana), MemberId.parse(g.ben)], {
      memberIds: ctx.groupMemberIds,
    });
    const part = (id: string) => rest.find((l) => l.member_id === id)?.amount ?? 0;
    expect(evaluatePayers(next, ctx).valid).toBe(true);
    expect(evaluatePayers(next, ctx).amounts).toEqual({
      [g.ana]: 4000 + part(g.ana),
      [g.ben]: 2000 + part(g.ben),
    });
    // Nothing to share when the lines already add up.
    expect(shareRest(next, ctx)).toBe(next);
  });
});

describe('several payers: editing and switching back', () => {
  it('opens a saved expense with all payer lines intact', async () => {
    const g = await seedWithDan();
    const saved = buildExpensePayload(draftOf(g, {}, exact(g, '40.00', '20.00')), ctxOf(g));
    const draft = draftFromExpense(saved, 'GBP');
    expect(draft.payers.several).toBe(true);
    expect(draft.payers.amounts).toEqual({ [g.ana]: '40.00', [g.ben]: '20.00' });
    expect(buildExpensePayload(draft, ctxOf(g), saved).payers).toEqual(saved.payers);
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
    const lead = leadPayer(several.payers, 'GBP');
    expect(lead).toBe(g.ben);
    const single: ExpenseDraft = {
      ...several,
      payerId: lead ?? '',
      payers: { ...several.payers, several: false },
    };
    expect(buildExpensePayload(single, ctxOf(g)).payers).toEqual([
      { member_id: g.ben, amount: 6000, base_amount: 6000 },
    ]);
    expect(enterSeveral(g.ben, 6000, 'GBP').amounts).toEqual({ [g.ben]: '60.00' });
    // On a tie the first member in ID order stays.
    const tie = draftOf(g, {}, exact(g, '30.00', '30.00')).payers;
    expect(leadPayer(tie, 'GBP')).toBe([g.ana, g.ben].sort()[0]);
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
    const draft = draftOf(g, { refund: true, amount: '100.00' }, { entry: 'equal', included: ids });
    const lines = evaluateExpense(draft, ctxOf(g)).payers?.lines ?? [];
    expect(lines.every((l) => l.amount < 0)).toBe(true);
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBe(-10000);
  });
});

describe('"Paid by" payer fields: add, swap in place, remove', () => {
  const order = ['a', 'b', 'c', 'd'];
  const one = { payerId: 'a', payers: newPayersDraft() };
  const ctx = { total: 6000, currency: 'GBP' };

  it('adds through the empty field: the first payer keeps the whole amount', () => {
    const two = addPayer(one, 'c', ctx, order);
    expect(payerIdsOf(two, order)).toEqual(['a', 'c']);
    expect(two.payers).toMatchObject({ several: true, entry: 'exact', amounts: { a: '60.00' } });
    expect(two.payers.amounts.c).toBeUndefined();
    // A member who already pays is not added twice.
    expect(addPayer(two, 'a', ctx, order)).toBe(two);
  });

  it('swaps the one payer in place, and a payer in the list keeps the amount of the row', () => {
    expect(replacePayer(one, 'a', 'b', order)).toEqual({ payerId: 'b', payers: newPayersDraft() });
    const two = addPayer(one, 'c', ctx, order);
    const swapped = replacePayer(two, 'a', 'd', order);
    expect(payerIdsOf(swapped, order)).toEqual(['c', 'd']);
    expect(swapped.payers.amounts).toEqual({ d: '60.00' });
    // Never onto a member who pays in another field.
    expect(replacePayer(two, 'a', 'c', order)).toBe(two);
  });

  it('removes down to one: the plain single payer, who pays the whole amount', () => {
    const three = addPayer(addPayer(one, 'b', ctx, order), 'c', ctx, order);
    const two = removePayer(three, 'b', order);
    expect(payerIdsOf(two, order)).toEqual(['a', 'c']);
    expect(two.payers.several).toBe(true);
    const back = removePayer(two, 'a', order);
    expect(back).toEqual({ payerId: 'c', payers: newPayersDraft() });
    // The only payer has no x and cannot be removed.
    expect(removePayer(back, 'c', order)).toBe(back);
  });

  it('paid equally keeps a payer who has no amount yet', () => {
    const two = addPayer(one, 'b', ctx, order);
    const equal = selectEntry(two.payers, 'equal', { ...ctx, groupMemberIds: order });
    expect(equal.included).toEqual(['a', 'b']);
  });
});
