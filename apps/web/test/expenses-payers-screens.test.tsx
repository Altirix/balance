import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { splitAmongPayers, type ExpenseRecord } from '@balance/core';
import { MemberId } from '@balance/schema';
import { addExpense } from '../src/features/expenses/data';
import { amountToInputText } from '../src/components/money';
import { buildExpensePayload, newExpenseDraft } from '../src/features/expenses/form';
import { diffChanges, lineText } from '../src/features/activity/lines';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { addEveryoneToSplit, chooseOption, resetAll } from './helpers';
import { pickFormDate } from './date-sheet-support';
import { outboxEvents } from './expenses-support';
import { renderAt } from './render-at';
import { type WithDan, world } from './world';

afterEach(resetAll);

const e = en.expenses;
const p = e.form.payers;

/** Save a 60.00 dinner with the given payer lines (minor units), equal among Ana, Ben, Chloe. */
async function seedPayers(
  g: WithDan,
  lines: Record<string, string>,
  extraIds: string[] = [],
  equal = false,
) {
  const payerIds = [g.ana, g.ben, g.chloe, g.dan].filter((id) => id in lines);
  const ids = [g.ana, g.ben, g.chloe];
  const base = newExpenseDraft({ date: '2025-11-01', payerId: g.ana, participantIds: ids });
  const draft = {
    ...base,
    title: 'Dinner',
    amount: '60.00',
    // Every payer with an amount is pinned (saved as exact amounts); `equal` leaves them unpinned.
    payers: { ...base.payers, several: true, included: [...payerIds], amounts: equal ? {} : lines },
  };
  const payload = buildExpensePayload(draft, {
    currency: 'GBP',
    groupMemberIds: [...ids, g.dan, ...extraIds],
  });
  return addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
}

/** The live "paid so far" line. */
const status = () => document.getElementById('expense-payers-status') as HTMLElement;
const problemRow = () => document.getElementById('payers-problem') as HTMLElement;

/** The member's "Add a payer:" chip in the Paid by card. */
async function addPayer(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: p.addAsPayer(name) }));
}

/** The words a chip shows, without its decorative avatar. */
function chipWords(chip: HTMLElement): string {
  const copy = chip.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent ?? '';
}

/** The members the card's "Add a payer:" chips offer. */
function offeredChips(): string[] {
  const group = screen.queryByRole('group', { name: en.common.addAPayer });
  if (group === null) return [];
  return within(group).getAllByRole('button').map(chipWords);
}

/** The names a payer dropdown offers: opens it, reads them, and closes it again. */
async function offered(trigger: HTMLElement): Promise<string[]> {
  await userEvent.click(trigger);
  const names = within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((o) => o.textContent?.replace('✓', '') ?? '');
  await userEvent.keyboard('{Escape}');
  return names;
}

describe('add expense with several payers', () => {
  it('keeps one payer as the default, in the Paid by card with chips to add more', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    const paidBy = await screen.findByLabelText(en.common.paidBy);
    expect(paidBy).toHaveTextContent('Ana');
    expect(await offered(paidBy)).toEqual(['Ana', 'Ben', 'Chloe', 'Dan']);
    // One payer (G122): "Paid by · 1 person", no total, no amount field, no x.
    const card = screen.getByRole('heading', { name: /^Paid by/ });
    expect(card).toHaveTextContent('1 person');
    expect(status()).toBeNull();
    expect(screen.queryAllByLabelText(/amount paid$/)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^Remove .* as payer$/ })).toBeNull();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(offeredChips()).toEqual(['Ben', 'Chloe', 'Dan']);
  });

  it('changes who paid in place in the same dropdown', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await addEveryoneToSplit();
    await userEvent.type(await screen.findByLabelText(en.common.amount), '60.00');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Dinner');
    const paidBy = screen.getByLabelText(en.common.paidBy);
    await chooseOption(paidBy, 'Ben');
    expect(paidBy).toHaveTextContent('Ben');
    expect(paidBy).toHaveFocus();
    // Still one payer.
    expect(screen.getByRole('heading', { name: /^Paid by/ })).toHaveTextContent('1 person');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(event.payload.payers).toEqual([{ member_id: g.ben, amount: 6000, base_amount: 6000 }]);
  });

  it('adds payers with the chips of the Paid by card', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.amount), '60.00');
    await addPayer('Ben');

    expect(screen.getByRole('heading', { name: /^Paid by/ })).toHaveTextContent('2 people');
    expect(offeredChips()).toEqual(['Chloe', 'Dan']);
    // The two payers share the total equally; there is no choice of how they paid.
    expect(screen.getByLabelText(p.amountLabel('Ana'))).toHaveValue('30.00');
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue('30.00');
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(status()).toHaveTextContent(/^£ 60\.00 of £ 60\.00$/);
    expect(screen.getByRole('button', { name: p.remove('Ana') })).toBeVisible();
    expect(screen.getByRole('button', { name: p.remove('Ben') })).toBeVisible();

    // Every member pays: the chips go away.
    await addPayer('Chloe');
    await addPayer('Dan');
    expect(screen.getByLabelText(p.amountLabel('Dan'))).toHaveValue('15.00');
    expect(screen.queryByRole('group', { name: en.common.addAPayer })).toBeNull();
  });

  it('removing payers down to one gives the plain single payer back', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await addEveryoneToSplit();
    await userEvent.type(await screen.findByLabelText(en.common.amount), '60.00');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Dinner');
    await addPayer('Ben');
    await userEvent.clear(screen.getByLabelText(p.amountLabel('Ben')));
    await userEvent.type(screen.getByLabelText(p.amountLabel('Ben')), '20.00');

    await userEvent.click(screen.getByRole('button', { name: p.remove('Ana') }));
    const paidBy = screen.getByLabelText(en.common.paidBy);
    expect(paidBy).toHaveTextContent('Ben');
    expect(screen.queryByRole('button', { name: /as payer$/ })).toBeNull();
    expect(screen.queryByLabelText(p.amountLabel('Ben'))).toBeNull();
    expect(document.getElementById('expense-payers-status')).toBeNull();
    expect(screen.getByRole('heading', { name: /^Paid by/ })).toHaveTextContent('1 person');

    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(event.payload.payers).toEqual([{ member_id: g.ben, amount: 6000, base_amount: 6000 }]);
  });

  it('shares equally by default with core rounding, and saves as paid equally', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await addEveryoneToSplit();
    await userEvent.type(await screen.findByLabelText(en.common.amount), '100.00');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Dinner');
    await addPayer('Ben');
    await addPayer('Chloe');
    const core = splitAmongPayers(
      10000,
      [g.ana, g.ben, g.chloe].map((id) => MemberId.parse(id)),
      {
        memberIds: [g.ana, g.ben, g.chloe, g.dan],
      },
    );
    const part = (id: string) =>
      amountToInputText(core.find((l) => l.member_id === id)?.amount ?? 0, 'GBP');
    expect(screen.getByLabelText(p.amountLabel('Ana'))).toHaveValue(part(g.ana));
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue(part(g.ben));
    expect(screen.getByLabelText(p.amountLabel('Chloe'))).toHaveValue(part(g.chloe));
    expect(status()).toHaveTextContent(/^£ 100\.00 of £ 100\.00$/);
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(event.payload.payers.map(({ member_id, amount }) => ({ member_id, amount }))).toEqual(
      core,
    );
  });

  it('typing an amount pins that payer, the others share the rest live, and clearing unpins', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await addEveryoneToSplit();
    const amount = await screen.findByLabelText(en.common.amount);
    await userEvent.type(amount, '100.00');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Dinner');
    await addPayer('Ben');
    await addPayer('Chloe');
    const ana = screen.getByLabelText(p.amountLabel('Ana'));
    await userEvent.clear(ana);
    await userEvent.type(ana, '40');
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue('30.00');
    expect(screen.getByLabelText(p.amountLabel('Chloe'))).toHaveValue('30.00');
    expect(status()).toHaveTextContent(/^£ 100\.00 of £ 100\.00$/);
    await userEvent.tab();
    // A new total moves only the payers who are not pinned.
    await userEvent.clear(amount);
    await userEvent.type(amount, '90.00');
    expect(ana).toHaveValue('40');
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue('25.00');
    expect(screen.getByLabelText(p.amountLabel('Chloe'))).toHaveValue('25.00');

    // Saved with a pinned payer: exact amounts.
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(Object.fromEntries(event.payload.payers.map((l) => [l.member_id, l.amount]))).toEqual({
      [g.ana]: 4000,
      [g.ben]: 2500,
      [g.chloe]: 2500,
    });
  });

  it('clearing a typed amount gives that payer an equal part again', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.amount), '60.00');
    await addPayer('Ben');
    const ben = screen.getByLabelText(p.amountLabel('Ben'));
    await userEvent.clear(ben);
    await userEvent.type(ben, '10');
    expect(screen.getByLabelText(p.amountLabel('Ana'))).toHaveValue('50.00');
    await userEvent.clear(ben);
    // While the field is empty and focused it stays empty; the other payer takes the whole rest.
    expect(ben).toHaveValue('');
    expect(screen.getByLabelText(p.amountLabel('Ana'))).toHaveValue('30.00');
    await userEvent.tab();
    expect(ben).toHaveValue('30.00');
    expect(status()).toHaveTextContent(/^£ 60\.00 of £ 60\.00$/);
  });

  it('with every payer pinned, says what is to go or too much and blocks Save until it adds up', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await addEveryoneToSplit();
    await userEvent.type(await screen.findByLabelText(en.common.amount), '60.00');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Dinner');
    await addPayer('Ben');
    const save = screen.getByRole('button', { name: e.form.save });
    const ana = screen.getByLabelText(p.amountLabel('Ana'));
    const ben = screen.getByLabelText(p.amountLabel('Ben'));
    await userEvent.clear(ana);
    await userEvent.type(ana, '40.00');
    await userEvent.clear(ben);
    await userEvent.type(ben, '10.00');
    expect(status()).toHaveTextContent(/^£ 50\.00 of £ 60\.00$/);
    expect(problemRow()).toHaveTextContent(`${p.stillToPay}: £ 10.00`);
    expect(save).toBeDisabled();
    const reason = screen.getByText(p.saveBlocked(p.short('£ 10.00')));
    expect(save.getAttribute('aria-describedby')).toBe(reason.id);

    await userEvent.clear(ben);
    await userEvent.type(ben, '30.00');
    expect(status()).toHaveTextContent(/^£ 70\.00 of £ 60\.00$/);
    expect(problemRow()).toHaveTextContent(`${p.paidTooMuch}: £ 10.00`);
    expect(save).toBeDisabled();

    await userEvent.clear(ben);
    await userEvent.type(ben, '20.00');
    expect(status()).toHaveTextContent(/^£ 60\.00 of £ 60\.00$/);
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(event.payload.payers).toEqual([
      { member_id: g.ana, amount: 4000, base_amount: 4000 },
      { member_id: g.ben, amount: 2000, base_amount: 2000 },
    ]);
  });

  it('a stored refund keeps its sign and takes positive payer amounts', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const ids = [g.ana, g.ben, g.chloe];
    const draft = {
      ...newExpenseDraft({ date: '2025-11-01', payerId: g.ana, participantIds: ids }),
      title: 'Return',
      amount: '60.00',
      refund: true,
    };
    const payload = buildExpensePayload(draft, {
      currency: 'GBP',
      groupMemberIds: [...ids, g.dan],
    });
    const created = await addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
    renderAt(`/expenses/${created.entity_id}/edit`);
    expect(await screen.findByText(en.refunds.formNote)).toBeVisible();
    await addPayer('Ben');
    const ana = screen.getByLabelText(p.amountLabel('Ana'));
    await userEvent.clear(ana);
    await userEvent.type(ana, '40.00');
    // Ben takes the rest by himself.
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue('20.00');
    await userEvent.click(screen.getByRole('button', { name: e.form.saveChanges }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(2));
    const [, event] = await outboxEvents();
    if (event?.type !== 'expense.updated') throw new Error('wrong type');
    expect(event.payload.amount).toBe(-6000);
    expect(event.payload.payers.map((x) => x.amount)).toEqual([-4000, -2000]);
  });
});

describe('edit, list, detail and activity with several payers', () => {
  it('opens a saved equal expense unpinned: the parts follow a new total', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const created = await seedPayers(g, { [g.ana]: '', [g.ben]: '', [g.chloe]: '' }, [], true);
    renderAt(`/expenses/${created.entity_id}/edit`);
    expect(await screen.findByLabelText(p.amountLabel('Ana'))).toHaveValue('20.00');
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue('20.00');
    expect(screen.getByLabelText(p.amountLabel('Chloe'))).toHaveValue('20.00');
    const amount = screen.getByLabelText(en.common.amount);
    await userEvent.clear(amount);
    await userEvent.type(amount, '90.00');
    expect(screen.getByLabelText(p.amountLabel('Ana'))).toHaveValue('30.00');
    expect(screen.getByLabelText(p.amountLabel('Chloe'))).toHaveValue('30.00');
  });

  it('opens all payer lines, has no notice, and removing back to one gives that payer the total', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const created = await seedPayers(g, { [g.ana]: '15.00', [g.ben]: '45.00' });
    renderAt(`/expenses/${created.entity_id}/edit`);

    expect(await screen.findByLabelText(p.amountLabel('Ana'))).toHaveValue('15.00');
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue('45.00');
    expect(status()).toHaveTextContent(/^£ 60\.00 of £ 60\.00$/);
    // A saved exact expense opens pinned: a new total leaves the amounts as they are.
    const amount = screen.getByLabelText(en.common.amount);
    await userEvent.clear(amount);
    await userEvent.type(amount, '70.00');
    expect(screen.getByLabelText(p.amountLabel('Ana'))).toHaveValue('15.00');
    expect(status()).toHaveTextContent(/^£ 60\.00 of £ 70\.00$/);
    await userEvent.clear(amount);
    await userEvent.type(amount, '60.00');
    expect(screen.queryByText(/Saving keeps one payer/)).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: p.remove('Ana') }));
    expect(screen.getByLabelText(en.common.paidBy)).toHaveTextContent('Ben');
    await userEvent.click(screen.getByRole('button', { name: e.form.saveChanges }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(2));
    const events = await outboxEvents();
    const last = events[1];
    if (last?.type !== 'expense.updated') throw new Error('wrong type');
    expect(last.payload.payers).toEqual([{ member_id: g.ben, amount: 6000, base_amount: 6000 }]);
  });

  it('shows "Ana and Ben paid" in the list and each payer on the detail', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const created = await seedPayers(g, { [g.ana]: '40.00', [g.ben]: '20.00' });
    renderAt('/expenses');
    const row = await screen.findByRole('link', { name: /^Dinner, £\u202f60.00/ });
    // The row says the first payer and how many more (gap 66).
    expect(row).toHaveTextContent('Ana +1 paid');

    renderAt(`/expenses/${created.entity_id}`);
    const heading = await screen.findByRole('heading', { name: e.detail.payers });
    const items = within(heading.nextElementSibling as HTMLElement).getAllByRole('listitem');
    expect(items.map((li) => (li.textContent ?? '').slice(1))).toEqual([
      'Ana (you)£\u202f40.00',
      'Ben£\u202f20.00',
    ]);
    expect(screen.getAllByText('Ana and Ben paid').length).toBeGreaterThan(0);
  });

  it('says "Ana and 2 others paid" for three payers', () => {
    expect(e.list.severalPaid(['Ana', 'Ben', 'Chloe'])).toBe('Ana and 2 others paid');
    expect(e.list.severalPaid(['Ana', 'Ben'])).toBe('Ana and Ben paid');
  });

  it('the activity log words a payer change sensibly', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const created = await seedPayers(g, { [g.ana]: '60.00' });
    const state = await loadState(g.groupId);
    const before = state.expenses[created.entity_id] as ExpenseRecord;
    const after: ExpenseRecord = {
      ...before,
      data: {
        ...before.data,
        payers: [
          { member_id: MemberId.parse(g.ana), amount: 4000, base_amount: 4000 },
          { member_id: MemberId.parse(g.ben), amount: 2000, base_amount: 2000 },
        ],
      },
    };
    const lines = diffChanges('expense', before, after, { state, today: '2025-11-02' }).map(
      lineText,
    );
    expect(lines).toEqual([
      en.activity.diff.change('Paid by', 'Ana', 'Ana £\u202f40.00, Ben £\u202f20.00'),
    ]);
  });

  it('marks a payer who is not in the group on the date with the red line of the split', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.amount), '60.00');
    await addPayer('Dan');
    // Dan joined on 15 Oct 2025.
    await pickFormDate('2025-10-01');
    const row = screen.getByLabelText(p.amountLabel('Dan')).closest('li') as HTMLElement;
    expect(row).toHaveTextContent(en.sheets.split.notInGroup);
  });

  it('outlines a bad payer amount and names its payer in the one line under the rows', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.amount), '60.00');
    await addPayer('Ben');
    const ben = screen.getByLabelText(p.amountLabel('Ben'));
    await userEvent.clear(ben);
    await userEvent.type(ben, '1-2');
    expect(ben).toBeInvalid();
    expect(ben).toHaveAccessibleDescription(new RegExp(`^${p.invalidAmount}: ?Ben$`));
    const ana = screen.getByLabelText(p.amountLabel('Ana'));
    await userEvent.clear(ana);
    await userEvent.type(ana, '3/0');
    expect(ana).toHaveAccessibleDescription(new RegExp(`^${p.invalidAmount}: ?Ana and Ben$`));
    expect(ben).toHaveAccessibleDescription(new RegExp(`^${p.invalidAmount}: ?Ana and Ben$`));
    expect(screen.getAllByText(p.invalidAmount)).toHaveLength(1);
  });

  it('in a big group, offers three payer chips and "All N members…" with an Add a payer sheet', async () => {
    await world()
      .member('Dan', { joined: '2025-10-15' })
      .member('Eve', { joined: '2025-10-15' })
      .save();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.amount), '60.00');
    expect(offeredChips()).toEqual(['Ben', 'Chloe', 'Dan', en.sheets.split.allMembers(5)]);
    const payerChips = within(screen.getByRole('group', { name: en.common.addAPayer }));
    await userEvent.click(payerChips.getByRole('button', { name: en.sheets.split.allMembers(5) }));
    const sheet = await screen.findByRole('dialog', { name: en.common.addAPayer });
    await userEvent.click(within(sheet).getByRole('checkbox', { name: /Eve/ }));
    await userEvent.click(within(sheet).getByRole('checkbox', { name: /Ben/ }));
    await userEvent.click(
      within(sheet).getByRole('button', { name: en.sheets.split.addPeople(2) }),
    );
    expect(screen.getByRole('heading', { name: /^Paid by/ })).toHaveTextContent('3 people');
    expect(screen.getByLabelText(p.amountLabel('Eve'))).toHaveValue('20.00');
  });
});
