import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { pickFormDate } from './date-sheet-support';
import { addEveryoneToSplit, resetAll } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

const l = en.expenses.list;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  await resetAll();
});

/** Ana paid 48.00 for Groceries on 20 Dec and 90.00 for a Trip on 24 Dec, both split by three. */
const withTrip = () => {
  const split = ['Ana', 'Ben', 'Chloe'];
  return world()
    .expense({ title: 'Groceries', amount: 4800, paidBy: 'Ana', split, date: '2026-12-20' })
    .expense({ title: 'Trip', amount: 9000, paidBy: 'Ana', split, date: '2026-12-24' })
    .save();
};

describe('an expense dated after today', () => {
  it('can be added, and the form says when it counts', async () => {
    const g = await world().save();
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.amount), '90');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Trip');
    await addEveryoneToSplit();
    expect(screen.queryByText(en.expenses.form.countsThen)).toBeNull();

    await pickFormDate('2026-12-24');
    expect(screen.getByText(en.expenses.form.countsThen)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: en.expenses.form.save }));

    await vi.waitFor(async () => {
      const saved = Object.values((await loadState(g.groupId)).expenses);
      expect(saved.map((e) => e.data.expense_date)).toEqual(['2026-12-24']);
    });
  });

  it('is listed as upcoming and left out of the total', async () => {
    await withTrip();
    renderAt('/expenses');

    expect(await screen.findByText(l.upcomingDay('Thu 24 Dec'))).toBeVisible();
    expect(screen.getByText(l.resultLine(1, '£ 48.00', 0, 1))).toBeVisible();
  });

  it('keeps a refund of it out of the total until then too', async () => {
    const trip = newId();
    const split = ['Ana', 'Ben'];
    await world()
      .expense({ id: trip, title: 'Trip', amount: 9000, paidBy: 'Ana', split, date: '2026-12-20' })
      .expense({
        title: 'Trip',
        amount: -9000,
        paidBy: 'Ana',
        split,
        date: '2026-12-20',
        with: { refund_of: trip },
      })
      .editExpense(trip, { expense_date: '2026-12-24' })
      .save();
    renderAt('/expenses');

    expect(await screen.findByText(l.resultLine(0, '£ 0.00', 0, 2))).toBeVisible();
  });

  it('is not among the recent expenses on Balances yet', async () => {
    await withTrip();
    renderAt('/group');

    expect(await screen.findByRole('link', { name: /^Groceries/ })).toBeVisible();
    expect(screen.queryByRole('link', { name: /^Trip/ })).toBeNull();
  });

  it('joins the total when its day comes', async () => {
    await withTrip();
    vi.setSystemTime(new Date('2026-12-24T12:00:00.000Z'));
    renderAt('/expenses');

    expect(await screen.findByText(l.resultLine(2, '£ 138.00'))).toBeVisible();
    expect(screen.queryByText(/Upcoming/)).toBeNull();
  });

  it('says on its page when it counts, and offers no refund yet', async () => {
    const g = await withTrip();
    const trip = Object.values((await loadState(g.groupId)).expenses).find(
      (e) => e.data.title === 'Trip',
    );
    renderAt(`/expenses/${trip?.id ?? ''}`);

    expect(await screen.findByText(en.expenses.detail.upcoming('24 Dec'))).toBeVisible();
    expect(screen.queryByRole('link', { name: en.common.refund })).toBeNull();
  });
});
