import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { splitAmongPayers, type ExpenseRecord } from '@balance/core';
import { MemberId } from '@balance/schema';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { addExpense } from '../src/features/expenses/actions';
import { amountToInputText } from '../src/features/expenses/format';
import { buildExpensePayload, newExpenseDraft } from '../src/features/expenses/expense-draft';
import { diffLines } from '../src/features/activity/lines';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';
import { outboxEvents, seedWithDan } from './expenses-support';

afterEach(resetAll);

const e = en.expenses;
const p = e.form.payers;

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

type Seeded = Awaited<ReturnType<typeof seedWithDan>>;

/** Save a 60.00 dinner with the given payer lines (minor units), equal among Ana, Ben, Chloe. */
async function seedPayers(
  g: Seeded,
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

/** Picks a member in the empty, greyed "Add a payer" field. */
async function addPayer(name: string) {
  await userEvent.selectOptions(await screen.findByLabelText(p.addPayer), name);
}

/** The names a payer dropdown offers. */
function offered(select: HTMLElement): string[] {
  return within(select)
    .getAllByRole('option')
    .map((o) => o.textContent ?? '');
}

describe('add expense with several payers', () => {
  it('keeps one payer as the default, with an empty greyed field to add one', async () => {
    const g = await seedWithDan();
    renderAt('/group/add');
    const paidBy = await screen.findByLabelText(e.form.paidBy);
    expect(paidBy).toBeVisible();
    expect(paidBy.tagName).toBe('SELECT');
    expect(paidBy).toHaveValue(g.ana);
    // One payer: no x, no rules of several payers, no switch or button to start them.
    expect(screen.queryByRole('button', { name: /as payer$/ })).toBeNull();
    // The only radios are the category chips.
    expect(screen.getByRole('radiogroup')).toHaveAccessibleName(e.form.category);
    expect(screen.queryByRole('switch', { name: /paid/i })).toBeNull();
    const empty = screen.getByLabelText(p.addPayer);
    expect(empty).toHaveClass('paid-by__add');
    expect(empty).toHaveValue('');
    expect(offered(empty)).toEqual([p.addPerson, 'Ben', 'Chloe', 'Dan']);
  });

  it('changes who paid in place in the same dropdown', async () => {
    const g = await seedWithDan();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(e.form.amount), '60.00');
    await userEvent.type(screen.getByLabelText(e.form.description), 'Dinner');
    const paidBy = screen.getByLabelText(e.form.paidBy);
    await userEvent.selectOptions(paidBy, 'Ben');
    expect(paidBy).toHaveValue(g.ben);
    expect(paidBy).toHaveFocus();
    // Still one payer; the empty field now offers Ana and not Ben.
    expect(screen.queryByLabelText(p.payerN(2))).toBeNull();
    expect(offered(screen.getByLabelText(p.addPayer))).toEqual([
      p.addPerson,
      'Ana',
      'Chloe',
      'Dan',
    ]);
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(event.payload.payers).toEqual([{ member_id: g.ben, amount: 6000, base_amount: 6000 }]);
  });

  it('adds a payer through the empty field, which moves on to the next empty field', async () => {
    const g = await seedWithDan();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(e.form.amount), '60.00');
    await addPayer('Ben');

    const second = screen.getByLabelText(p.payerN(2));
    expect(second).toHaveValue(g.ben);
    expect(second).not.toHaveClass('paid-by__add');
    expect(second).toHaveFocus();
    // No dropdown offers a member who pays in another field; its own member stays listed.
    expect(offered(screen.getByLabelText(e.form.paidBy))).toEqual(['Ana', 'Chloe', 'Dan']);
    expect(offered(second)).toEqual(['Ben', 'Chloe', 'Dan']);
    expect(offered(screen.getByLabelText(p.addPayer))).toEqual([p.addPerson, 'Chloe', 'Dan']);
    // The two payers share the total equally; there is no choice of how they paid.
    expect(screen.getByLabelText(p.amountLabel('Ana'))).toHaveValue('30.00');
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue('30.00');
    // The only radios are the category chips.
    expect(screen.getByRole('radiogroup')).toHaveAccessibleName(e.form.category);
    expect(status()).toHaveTextContent(/^[✓!]£60\.00 of £60\.00 paid$/);
    expect(screen.getByRole('button', { name: p.remove('Ana') })).toBeVisible();
    expect(screen.getByRole('button', { name: p.remove('Ben') })).toBeVisible();

    // Every member pays: the empty field goes away.
    await addPayer('Chloe');
    expect(screen.getByLabelText(p.payerN(3))).toHaveValue(g.chloe);
    await addPayer('Dan');
    expect(screen.getByLabelText(p.payerN(4))).toHaveValue(g.dan);
    expect(screen.queryByLabelText(p.addPayer)).toBeNull();
  });

  it('removing payers down to one gives the plain single payer back', async () => {
    const g = await seedWithDan();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(e.form.amount), '60.00');
    await userEvent.type(screen.getByLabelText(e.form.description), 'Dinner');
    await addPayer('Ben');
    await userEvent.clear(screen.getByLabelText(p.amountLabel('Ben')));
    await userEvent.type(screen.getByLabelText(p.amountLabel('Ben')), '20.00');

    await userEvent.click(screen.getByRole('button', { name: p.remove('Ana') }));
    const paidBy = screen.getByLabelText(e.form.paidBy);
    expect(paidBy).toHaveValue(g.ben);
    expect(paidBy).toHaveFocus();
    expect(screen.queryByLabelText(p.payerN(2))).toBeNull();
    expect(screen.queryByRole('button', { name: /as payer$/ })).toBeNull();
    expect(screen.queryByLabelText(p.amountLabel('Ben'))).toBeNull();
    expect(document.getElementById('expense-payers-status')).toBeNull();
    expect(screen.getByLabelText(p.addPayer)).toHaveValue('');

    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(event.payload.payers).toEqual([{ member_id: g.ben, amount: 6000, base_amount: 6000 }]);
  });

  it('shares equally by default with core rounding, and saves as paid equally', async () => {
    const g = await seedWithDan();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(e.form.amount), '100.00');
    await userEvent.type(screen.getByLabelText(e.form.description), 'Dinner');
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
    expect(status()).toHaveTextContent(/^[✓!]£100\.00 of £100\.00 paid$/);
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(event.payload.payers.map(({ member_id, amount }) => ({ member_id, amount }))).toEqual(
      core,
    );
  });

  it('typing an amount pins that payer, the others share the rest live, and clearing unpins', async () => {
    const g = await seedWithDan();
    renderAt('/group/add');
    const amount = await screen.findByLabelText(e.form.amount);
    await userEvent.type(amount, '100.00');
    await userEvent.type(screen.getByLabelText(e.form.description), 'Dinner');
    await addPayer('Ben');
    await addPayer('Chloe');
    const ana = screen.getByLabelText(p.amountLabel('Ana'));
    await userEvent.clear(ana);
    await userEvent.type(ana, '40');
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue('30.00');
    expect(screen.getByLabelText(p.amountLabel('Chloe'))).toHaveValue('30.00');
    expect(status()).toHaveTextContent(/^[✓!]£100\.00 of £100\.00 paid$/);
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
    await seedWithDan();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(e.form.amount), '60.00');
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
    expect(status()).toHaveTextContent(/^[✓!]£60\.00 of £60\.00 paid$/);
  });

  it('with every payer pinned, says what is to go or too much and blocks Save until it adds up', async () => {
    const g = await seedWithDan();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(e.form.amount), '60.00');
    await userEvent.type(screen.getByLabelText(e.form.description), 'Dinner');
    await addPayer('Ben');
    const save = screen.getByRole('button', { name: e.form.save });
    const ana = screen.getByLabelText(p.amountLabel('Ana'));
    const ben = screen.getByLabelText(p.amountLabel('Ben'));
    await userEvent.clear(ana);
    await userEvent.type(ana, '40.00');
    await userEvent.clear(ben);
    await userEvent.type(ben, '10.00');
    expect(status()).toHaveTextContent(/^[✓!]£50\.00 of £60\.00 paid\. £10\.00 to go\.$/);
    expect(save).toBeDisabled();
    const reason = screen.getByText(p.saveBlocked(p.short('£10.00')));
    expect(save.getAttribute('aria-describedby')).toBe(reason.id);

    await userEvent.clear(ben);
    await userEvent.type(ben, '30.00');
    expect(status()).toHaveTextContent(/^[✓!]£70\.00 of £60\.00 paid\. £10\.00 too much\.$/);
    expect(save).toBeDisabled();

    await userEvent.clear(ben);
    await userEvent.type(ben, '20.00');
    expect(status()).toHaveTextContent(/^[✓!]£60\.00 of £60\.00 paid$/);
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
    const g = await seedWithDan();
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
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(2));
    const [, event] = await outboxEvents();
    if (event?.type !== 'expense.updated') throw new Error('wrong type');
    expect(event.payload.amount).toBe(-6000);
    expect(event.payload.payers.map((x) => x.amount)).toEqual([-4000, -2000]);
  });
});

describe('edit, list, detail and activity with several payers', () => {
  it('opens a saved equal expense unpinned: the parts follow a new total', async () => {
    const g = await seedWithDan();
    const created = await seedPayers(g, { [g.ana]: '', [g.ben]: '', [g.chloe]: '' }, [], true);
    renderAt(`/expenses/${created.entity_id}/edit`);
    expect(await screen.findByLabelText(p.amountLabel('Ana'))).toHaveValue('20.00');
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue('20.00');
    expect(screen.getByLabelText(p.amountLabel('Chloe'))).toHaveValue('20.00');
    const amount = screen.getByLabelText(e.form.amount);
    await userEvent.clear(amount);
    await userEvent.type(amount, '90.00');
    expect(screen.getByLabelText(p.amountLabel('Ana'))).toHaveValue('30.00');
    expect(screen.getByLabelText(p.amountLabel('Chloe'))).toHaveValue('30.00');
  });

  it('opens all payer lines, has no notice, and removing back to one gives that payer the total', async () => {
    const g = await seedWithDan();
    const created = await seedPayers(g, { [g.ana]: '15.00', [g.ben]: '45.00' });
    renderAt(`/expenses/${created.entity_id}/edit`);

    expect(await screen.findByLabelText(p.amountLabel('Ana'))).toHaveValue('15.00');
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue('45.00');
    expect(screen.getByLabelText(e.form.paidBy)).toHaveValue(g.ana);
    expect(screen.getByLabelText(p.payerN(2))).toHaveValue(g.ben);
    expect(status()).toHaveTextContent(/^[✓!]£60\.00 of £60\.00 paid$/);
    // A saved exact expense opens pinned: a new total leaves the amounts as they are.
    const amount = screen.getByLabelText(e.form.amount);
    await userEvent.clear(amount);
    await userEvent.type(amount, '70.00');
    expect(screen.getByLabelText(p.amountLabel('Ana'))).toHaveValue('15.00');
    expect(status()).toHaveTextContent(/^[✓!]£60\.00 of £70\.00 paid\. £10\.00 to go\.$/);
    await userEvent.clear(amount);
    await userEvent.type(amount, '60.00');
    expect(screen.queryByText(/Saving keeps one payer/)).toBeNull();

    // Swap Ben for Chloe in place: the amount stays on the row.
    await userEvent.selectOptions(screen.getByLabelText(p.payerN(2)), 'Chloe');
    expect(screen.getByLabelText(p.amountLabel('Chloe'))).toHaveValue('45.00');
    expect(screen.queryByLabelText(p.amountLabel('Ben'))).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: p.remove('Ana') }));
    expect(screen.getByLabelText(e.form.paidBy)).toHaveValue(g.chloe);
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(2));
    const events = await outboxEvents();
    const last = events[1];
    if (last?.type !== 'expense.updated') throw new Error('wrong type');
    expect(last.payload.payers).toEqual([{ member_id: g.chloe, amount: 6000, base_amount: 6000 }]);
  });

  it('shows "Ana and Ben paid" in the list and each payer on the detail', async () => {
    const g = await seedWithDan();
    const created = await seedPayers(g, { [g.ana]: '40.00', [g.ben]: '20.00' });
    renderAt('/expenses');
    const row = await screen.findByRole('link', { name: /^Dinner, £60.00/ });
    // The row says the first payer and how many more (gap 66).
    expect(row).toHaveTextContent('Ana +1 paid');

    renderAt(`/expenses/${created.entity_id}`);
    const heading = await screen.findByRole('heading', { name: e.detail.payers });
    const items = within(heading.nextElementSibling as HTMLElement).getAllByRole('listitem');
    expect(items.map((li) => (li.textContent ?? '').slice(1))).toEqual(['Ana£40.00', 'Ben£20.00']);
    expect(screen.getAllByText('Ana and Ben paid').length).toBeGreaterThan(0);
  });

  it('says "Ana and 2 others paid" for three payers', () => {
    expect(e.list.severalPaid(['Ana', 'Ben', 'Chloe'])).toBe('Ana and 2 others paid');
    expect(e.list.severalPaid(['Ana', 'Ben'])).toBe('Ana and Ben paid');
  });

  it('the activity log words a payer change sensibly', async () => {
    const g = await seedWithDan();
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
    const lines = diffLines('expense', before, after, { state, today: '2025-11-02' });
    expect(lines).toEqual([en.activity.diff.change('Paid by', 'Ana', 'Ana £40.00, Ben £20.00')]);
  });
});
