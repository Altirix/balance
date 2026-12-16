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
async function seedPayers(g: Seeded, lines: Record<string, string>, extraIds: string[] = []) {
  const ids = [g.ana, g.ben, g.chloe];
  const base = newExpenseDraft({ date: '2025-11-01', payerId: g.ana, participantIds: ids });
  const draft = {
    ...base,
    title: 'Dinner',
    amount: '60.00',
    payers: { ...base.payers, several: true, amounts: lines },
  };
  const payload = buildExpensePayload(draft, {
    currency: 'GBP',
    groupMemberIds: [...ids, g.dan, ...extraIds],
  });
  return addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
}

/** The live "paid so far" line. */
const status = () => document.getElementById('expense-payers-status') as HTMLElement;

/** Opens the "More options" row when it is closed. */
async function openMoreOptions() {
  const toggle = await screen.findByRole('button', { name: /More options/ });
  if (toggle.getAttribute('aria-expanded') === 'false') await userEvent.click(toggle);
}

async function openSeveral() {
  await openMoreOptions();
  await userEvent.click(await screen.findByRole('switch', { name: p.several }));
}

describe('add expense with several payers', () => {
  it('keeps one payer as the default and offers the several option', async () => {
    await seedWithDan();
    renderAt('/group/add');
    expect(await screen.findByLabelText(e.form.paidBy)).toBeVisible();
    // The option sits behind a closed "More options" row, with nothing on.
    const toggle = screen.getByRole('button', { name: /More options/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('switch', { name: p.several })).toBeNull();
    await openMoreOptions();
    expect(screen.getByRole('switch', { name: p.several })).not.toBeChecked();
    expect(screen.queryByRole('group', { name: p.legend })).toBeNull();
  });

  it('blocks Save with a reason until the lines add up, then saves both lines', async () => {
    const g = await seedWithDan();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(e.form.amount), '60.00');
    await userEvent.type(screen.getByLabelText(e.form.description), 'Dinner');
    await openSeveral();

    const save = screen.getByRole('button', { name: e.form.save });
    // The one payer so far (this device's member) paid everything: balanced.
    expect(save).toBeEnabled();
    const ana = screen.getByLabelText(p.amountLabel('Ana'));
    expect(ana).toHaveValue('60.00');

    await userEvent.clear(ana);
    await userEvent.type(ana, '40.00');
    expect(save).toBeDisabled();
    const reason = screen.getByText(p.saveBlocked(p.short('£20.00')));
    expect(save.getAttribute('aria-describedby')).toBe(reason.id);
    expect(status()).toHaveTextContent('Paid so far £40.00 of £60.00. £20.00 left to assign');

    await userEvent.click(screen.getByRole('checkbox', { name: p.include('Ben') }));
    await userEvent.type(screen.getByLabelText(p.amountLabel('Ben')), '20.00');
    expect(save).toBeEnabled();
    expect(status()).toHaveTextContent(p.allAssigned);
    await userEvent.click(save);

    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(event.payload.payers).toEqual([
      { member_id: g.ana, amount: 4000, base_amount: 4000 },
      { member_id: g.ben, amount: 2000, base_amount: 2000 },
    ]);
  });

  it('keeps entered amounts when the total changes and shares the rest equally', async () => {
    const g = await seedWithDan();
    renderAt('/group/add');
    const amount = await screen.findByLabelText(e.form.amount);
    await userEvent.type(amount, '60.00');
    await openSeveral();
    const ana = screen.getByLabelText(p.amountLabel('Ana'));
    await userEvent.clear(ana);
    await userEvent.type(ana, '40.00');
    await userEvent.click(screen.getByRole('checkbox', { name: p.include('Ben') }));
    await userEvent.type(screen.getByLabelText(p.amountLabel('Ben')), '20.00');

    await userEvent.clear(amount);
    await userEvent.type(amount, '90.01');
    // Nothing was rescaled. The difference shows.
    expect(ana).toHaveValue('40.00');
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue('20.00');
    expect(status()).toHaveTextContent('£30.01 left to assign');

    await userEvent.click(screen.getByRole('button', { name: p.shareRest }));
    expect(status()).toHaveTextContent(p.allAssigned);
    const values = [p.amountLabel('Ana'), p.amountLabel('Ben')].map(
      (l) => (screen.getByLabelText(l) as HTMLInputElement).value,
    );
    // The 30.01 left is split by core among the two payers and added to their amounts.
    const rest = splitAmongPayers(3001, [MemberId.parse(g.ana), MemberId.parse(g.ben)], {
      memberIds: [g.ana, g.ben, g.chloe, g.dan],
    });
    const cents = (id: string) => rest.find((l) => l.member_id === id)?.amount ?? 0;
    expect(values).toEqual([
      amountToInputText(4000 + cents(g.ana), 'GBP'),
      amountToInputText(2000 + cents(g.ben), 'GBP'),
    ]);
  });

  it('paid equally lists the ticked members with their core amounts', async () => {
    await seedWithDan();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(e.form.amount), '100.00');
    await openSeveral();
    await userEvent.click(screen.getByRole('radio', { name: p.equal }));
    await userEvent.click(screen.getByRole('checkbox', { name: p.include('Ben') }));
    await userEvent.click(screen.getByRole('checkbox', { name: p.include('Chloe') }));
    const list = screen.getByRole('list', { name: p.list });
    const shown = within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent ?? '')
      .filter((t) => t.includes('£'));
    expect(shown.map((t) => t.slice(1)).sort()).toEqual(['Ana£33.34', 'Ben£33.33', 'Chloe£33.33']);
  });

  it('a refund takes positive payer amounts', async () => {
    await seedWithDan();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(e.form.amount), '60.00');
    await userEvent.type(screen.getByLabelText(e.form.description), 'Return');
    await openMoreOptions();
    await userEvent.click(screen.getByRole('switch', { name: e.form.refund }));
    await openSeveral();
    const ana = screen.getByLabelText(p.amountLabel('Ana'));
    await userEvent.clear(ana);
    await userEvent.type(ana, '40.00');
    await userEvent.click(screen.getByRole('checkbox', { name: p.include('Ben') }));
    await userEvent.type(screen.getByLabelText(p.amountLabel('Ben')), '20.00');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(event.payload.amount).toBe(-6000);
    expect(event.payload.payers.map((x) => x.amount)).toEqual([-4000, -2000]);
  });
});

describe('edit, list, detail and activity with several payers', () => {
  it('opens all payer lines, has no notice, and switching back gives one payer the total', async () => {
    const g = await seedWithDan();
    const created = await seedPayers(g, { [g.ana]: '15.00', [g.ben]: '45.00' });
    renderAt(`/expenses/${created.entity_id}/edit`);

    expect(await screen.findByLabelText(p.amountLabel('Ana'))).toHaveValue('15.00');
    expect(screen.getByLabelText(p.amountLabel('Ben'))).toHaveValue('45.00');
    // Opened by itself: an option is on. The closed row would name it.
    expect(screen.getByRole('button', { name: /More options/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('switch', { name: p.several })).toBeChecked();
    expect(screen.queryByText(/Saving keeps one payer/)).toBeNull();

    await userEvent.click(screen.getByRole('switch', { name: p.several }));
    expect(await screen.findByLabelText(e.form.paidBy)).toHaveValue(g.ben);
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(2));
    const events = await outboxEvents();
    const last = events[1];
    if (last?.type !== 'expense.updated') throw new Error('wrong type');
    expect(last.payload.payers).toEqual([{ member_id: g.ben, amount: 6000, base_amount: 6000 }]);
  });

  it('shows "Ana and Ben paid" in the list and each payer on the detail', async () => {
    const g = await seedWithDan();
    const created = await seedPayers(g, { [g.ana]: '40.00', [g.ben]: '20.00' });
    renderAt('/expenses');
    const row = await screen.findByRole('link', { name: /^Dinner, £60.00/ });
    expect(row).toHaveTextContent('Ana and Ben paid');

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
