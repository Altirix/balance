import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { everyExpense, computeBalances, summarize } from '@balance/core';
import { categoryById, type ClientEvent } from '@balance/schema';
import { addExpense, refundExpense } from '../src/features/expenses/data';
import { buildExpensePayload, newExpenseDraft } from '../src/features/expenses/form';
import { buildExpensesCsv } from '../src/features/export';
import { idsOf } from '../src/features/import';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { resetAll, expectHeading } from './helpers';
import { outboxEvents } from './expenses-support';
import { renderAt } from './render-at';
import { type WithDan, world } from './world';

afterEach(resetAll);

/*
 * Refunds linked to a saved expense (D39): the Refund action in the expense actions, the Refund
 * step (full by default, lower for a partial refund), the state on the detail and the list, the
 * refund entry with its link back, and a delete that takes the refunds with it.
 */

const e = en.expenses;
const r = en.refunds;

/** Dinner of 60.00 paid by Ana (40.00) and Ben (20.00), equal among Ana, Ben, and Chloe. */
async function seedDinner(g: WithDan, categoryId?: string) {
  const ids = [g.ana, g.ben, g.chloe];
  const base = newExpenseDraft({ date: '2025-11-01', payerId: g.ana, participantIds: ids });
  const draft = {
    ...base,
    title: 'Dinner',
    amount: '60.00',
    ...(categoryId === undefined ? {} : { categoryId }),
    payers: {
      several: true,
      included: [g.ana, g.ben],
      amounts: { [g.ana]: '40.00', [g.ben]: '20.00' },
    },
  };
  const payload = buildExpensePayload(draft, {
    currency: 'GBP',
    groupMemberIds: [...ids, g.dan],
  });
  return addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
}

const who = (g: WithDan) => ({ groupId: g.groupId, memberId: g.ana });

async function created(): Promise<Extract<ClientEvent, { type: 'expense.created' }>[]> {
  return (await outboxEvents()).filter(
    (x): x is Extract<ClientEvent, { type: 'expense.created' }> => x.type === 'expense.created',
  );
}

describe('Refund action and step', () => {
  it('refunds all that is left by default, back to the payers in proportion', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const dinner = await seedDinner(g);
    const router = renderAt(`/expenses/${dinner.entity_id}`);
    const actions = await screen.findByRole('group', { name: e.detail.actions });
    await userEvent.click(within(actions).getByRole('link', { name: en.common.refund }));

    const amount = await screen.findByLabelText(r.step.amount);
    expect(amount).toHaveValue('60.00');
    expect(screen.getByText(r.step.context('Dinner', '£ 60.00', '£ 60.00'))).toBeVisible();
    // "Money back to · 2 people": one row per payer, name and amount (sheet 06).
    const backTo = screen.getByRole('region', { name: new RegExp(`^${r.step.backTo} · `) });
    expect(
      within(backTo)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Ana£\u202f40.00', 'Ben£\u202f20.00']);
    await userEvent.type(screen.getByLabelText(en.common.note), 'Restaurant closed');
    await userEvent.click(screen.getByRole('button', { name: r.step.save }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/expenses/${dinner.entity_id}`),
    );
    const [, refund] = await created();
    expect(refund?.payload.refund_of).toBe(dinner.entity_id);
    expect(refund?.payload.amount).toBe(-6000);
    expect(refund?.payload.note).toBe('Restaurant closed');
    expect(refund?.payload.payers.map((p) => p.amount)).toEqual([-4000, -2000]);
    expect(refund?.payload.shares.map((s) => s.amount)).toEqual([-2000, -2000, -2000]);
    // The expense itself is never changed.
    expect((await outboxEvents()).filter((x) => x.entity_id === dinner.entity_id)).toHaveLength(1);

    expect(
      await screen.findByText(en.common.refunded, { selector: '.detail-refund-state' }),
    ).toBeVisible();
    expect(screen.queryByRole('link', { name: en.common.refund })).toBeNull();
    const state = await loadState(g.groupId);
    expect([...computeBalances(everyExpense(state)).values()].every((v) => v === 0)).toBe(true);
  });

  it('takes a partial refund, shows the state on the detail and the list, and links back', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const dinner = await seedDinner(g);
    renderAt(`/expenses/${dinner.entity_id}/refund`);
    const amount = await screen.findByLabelText(r.step.amount);
    await userEvent.clear(amount);
    await userEvent.type(amount, '20');
    await userEvent.click(screen.getByRole('button', { name: r.step.save }));

    expect(await screen.findByText(r.partly('£ 20.00', '£ 60.00'))).toBeVisible();
    expect(screen.getByText(r.tagPartial, { selector: '.badge' })).toBeVisible();
    const list = screen.getByRole('heading', { name: r.listTitle })
      .nextElementSibling as HTMLElement;
    const link = within(list).getByRole('link');
    expect(link.textContent).toMatch(/, £\u202f20\.00$/);
    // Still refundable: 40.00 left.
    expect(screen.getByRole('link', { name: en.common.refund })).toBeVisible();

    // The refund entry: a Refund badge, a link back, and no Edit.
    await userEvent.click(link);
    expect(await screen.findByRole('link', { name: r.refundOf('Dinner') })).toHaveAttribute(
      'href',
      `/expenses/${dinner.entity_id}`,
    );
    const actions = screen.getByRole('group', { name: e.detail.actions });
    expect(within(actions).queryByRole('link', { name: en.common.editExpense })).toBeNull();
    expect(within(actions).queryByRole('link', { name: en.common.refund })).toBeNull();
    expect(within(actions).getByText(r.noEdit)).toBeVisible();
  });

  it('shows the tag on the expense list row, in words', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const dinner = await seedDinner(g);
    await refundExpense(who(g), dinner.entity_id, { amount: 2000, date: '2025-11-03', note: null });
    renderAt('/expenses');
    const row = await screen.findByRole('link', { name: /^Dinner, £\u202f60\.00/ });
    // "part refunded" under the amount (gap 62), and in words in the name.
    expect(within(row).getByText(e.list.rowPartRefunded)).toBeVisible();
    expect(row).toHaveAccessibleName(new RegExp(r.tagPartial));
    // The refund row: "Refund: Dinner", money back to the payer (row states board).
    const refundRow = screen.getByRole('link', { name: /^Refund: Dinner, -£\u202f20\.00/ });
    expect(refundRow).toHaveTextContent(/To \w+( \+\d+)? · your share \u2212£/);
    expect(refundRow).toHaveTextContent(/\u2212£ 20\.00$/);
    expect(within(refundRow).queryByText(e.list.rowPartRefunded)).toBeNull();
  });

  it('refuses more than is left and saves nothing', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const dinner = await seedDinner(g);
    await refundExpense(who(g), dinner.entity_id, { amount: 5000, date: '2025-11-03', note: null });
    renderAt(`/expenses/${dinner.entity_id}/refund`);
    const amount = await screen.findByLabelText(r.step.amount);
    expect(amount).toHaveValue('10.00');
    await userEvent.clear(amount);
    await userEvent.type(amount, '10.01');
    await userEvent.click(screen.getByRole('button', { name: r.step.save }));
    expect(screen.getByText(r.step.errors.amount('£ 10.00'))).toBeVisible();
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(await created()).toHaveLength(2);
  });

  it('can give the money back to someone else with the Paid by rules', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const dinner = await seedDinner(g);
    renderAt(`/expenses/${dinner.entity_id}/refund`);
    await userEvent.click(await screen.findByRole('button', { name: r.step.change }));
    // Two payers to start, shared equally until an amount is typed.
    await userEvent.click(screen.getByRole('button', { name: e.form.payers.remove('Ben') }));
    await userEvent.click(screen.getByRole('button', { name: e.form.payers.addAsPayer('Chloe') }));
    await userEvent.click(screen.getByRole('button', { name: e.form.payers.remove('Ana') }));
    await userEvent.click(screen.getByRole('button', { name: r.step.save }));
    await waitFor(async () => expect(await created()).toHaveLength(2));
    const [, refund] = await created();
    expect(refund?.payload.payers).toEqual([
      { member_id: g.chloe, amount: -6000, base_amount: -6000 },
    ]);
  });
});

describe('delete with refunds', () => {
  it('deletes the refunds with the expense in one confirm step', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const dinner = await seedDinner(g);
    await refundExpense(who(g), dinner.entity_id, { amount: 1000, date: '2025-11-03', note: null });
    await refundExpense(who(g), dinner.entity_id, { amount: 500, date: '2025-11-04', note: null });
    const router = renderAt(`/expenses/${dinner.entity_id}`);
    await userEvent.click(await screen.findByRole('button', { name: e.detail.delete }));
    const dialog = await screen.findByRole('alertdialog', { name: e.detail.confirmTitle });
    expect(dialog).toHaveAccessibleDescription(expect.stringContaining(e.detail.sheetRefunds(2)));
    await userEvent.click(within(dialog).getByRole('button', { name: e.detail.confirmYes }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const deleted = (await outboxEvents()).filter((x) => x.type === 'expense.deleted');
    expect(deleted.map((x) => x.entity_id).at(-1)).toBe(dinner.entity_id);
    expect(deleted).toHaveLength(3);
    const state = await loadState(g.groupId);
    expect(Object.values(state.expenses).every((x) => x.deleted)).toBe(true);
  });

  it('a deleted refund gives its amount back to refund', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const dinner = await seedDinner(g);
    const refund = await refundExpense(who(g), dinner.entity_id, {
      amount: 6000,
      date: '2025-11-03',
      note: null,
    });
    const router = renderAt(`/expenses/${refund.entity_id}`);
    await userEvent.click(await screen.findByRole('button', { name: e.detail.delete }));
    const dialog = await screen.findByRole('alertdialog', { name: e.detail.confirmTitle });
    expect(dialog).toHaveAccessibleDescription(expect.stringContaining(e.detail.sheetUndo));
    await userEvent.click(within(dialog).getByRole('button', { name: e.detail.confirmYes }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    await router.navigate(`/expenses/${dinner.entity_id}`);
    expect(await screen.findByRole('link', { name: en.common.refund })).toBeVisible();
    expect(screen.queryByText(en.common.refunded, { selector: '.detail-refund-state' })).toBeNull();
  });
  it('closes the delete step when the screen moves to another expense', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const dinner = await seedDinner(g);
    const refund = await refundExpense(who(g), dinner.entity_id, {
      amount: 6000,
      date: '2025-11-03',
      note: null,
    });
    renderAt(`/expenses/${refund.entity_id}`);
    await userEvent.click(await screen.findByRole('button', { name: e.detail.delete }));
    expect(await screen.findByRole('alertdialog', { name: e.detail.confirmTitle })).toBeVisible();
    // The link back to the original stays on screen while the delete step is open.
    await userEvent.click(screen.getByRole('link', { name: r.refundOf('Dinner') }));
    await expectHeading({ level: 1, name: 'Dinner' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('button', { name: e.detail.delete })).toBeVisible();
  });
});

describe('edit form, CSV, and restore of linked refunds', () => {
  it('sends the edit route of a refund to its detail, and warns on an original with refunds', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const dinner = await seedDinner(g);
    const refund = await refundExpense(who(g), dinner.entity_id, {
      amount: 2000,
      date: '2025-11-03',
      note: null,
    });
    const router = renderAt(`/expenses/${refund.entity_id}/edit`);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/expenses/${refund.entity_id}`),
    );
    await router.navigate(`/expenses/${dinner.entity_id}/edit`);
    // The amber note at the top (board EditExpenseRefunded).
    expect(
      await screen.findByText(/^£ 20\.00 of this expense was refunded \(1 refund, 3 Nov/),
    ).toBeVisible();
    expect(screen.queryByText(r.formNote)).toBeNull();
  });

  it('names the original in the last CSV column and keeps the other columns', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const dinner = await seedDinner(g);
    await refundExpense(who(g), dinner.entity_id, { amount: 2000, date: '2025-11-03', note: null });
    const state = await loadState(g.groupId);
    const rows = buildExpensesCsv(state, everyExpense(state))
      .text.split('\r\n')
      .filter((line) => line !== '')
      .map((line) => line.replace('﻿', '').split(','));
    expect(rows[0]?.slice(0, 9)).toEqual([
      'Date',
      'Type',
      'Description',
      'Category',
      'Sub-category',
      'Original amount',
      'Base amount (GBP)',
      'Paid by',
      'Note',
    ]);
    expect(rows[0]?.at(-1)).toBe('Refund of');
    const refund = rows.find((row) => row[1] === 'Refund');
    expect(refund?.at(-1)).toBe('2025-11-01 Dinner');
    expect(rows.find((row) => row[1] === 'Expense')?.at(-1)).toBe('');
  });

  it('files a refund under the sub-category of its original, in the app and the CSV', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const water = categoryById('water').entityId;
    const dinner = await seedDinner(g, water);
    const refund = await refundExpense(who(g), dinner.entity_id, {
      amount: 2000,
      date: '2025-11-03',
      note: null,
    });
    const state = await loadState(g.groupId);
    expect(state.expenses[refund.entity_id]?.data.category_id).toBe(water);
    const all = summarize(everyExpense(state), { from: null, to: null });
    expect(all.byCategory.map((c) => [c.categoryId, c.total])).toEqual([['utilities', 4000]]);
    expect(all.byCategory[0]?.subcategories.map((c) => [c.categoryId, c.total])).toEqual([
      ['water', 4000],
    ]);
    const rows = buildExpensesCsv(state, everyExpense(state))
      .text.split('\r\n')
      .filter((line) => line !== '')
      .map((line) => line.replace('\ufeff', '').split(','));
    const row = rows.find((cells) => cells[1] === 'Refund');
    expect(row?.slice(2, 5)).toEqual(['Dinner', 'Utilities', 'Water']);
    expect(row?.at(-1)).toBe('2025-11-01 Dinner');
    const original = rows.find((cells) => cells[1] === 'Expense');
    expect(original?.slice(2, 5)).toEqual(['Dinner', 'Utilities', 'Water']);
  });

  it('maps the link to the new ID in a JSON restore', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const dinner = await seedDinner(g);
    const refund = await refundExpense(who(g), dinner.entity_id, {
      amount: 2000,
      date: '2025-11-03',
      note: null,
    });
    expect(idsOf(refund)).toContain(dinner.entity_id);
  });
});
