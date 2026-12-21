import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addExpense } from '../src/features/expenses/data';
import { buildExpensePayload, newExpenseDraft } from '../src/features/expenses/form';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

afterEach(async () => {
  vi.restoreAllMocks();
  await resetAll();
});

const l = en.expenses.list;

async function seedFew() {
  const g = await world().member('Dan', { joined: '2025-10-15' }).save();
  const ids = [g.ana, g.ben, g.chloe];
  const add = async (
    title: string,
    amount: string,
    date: string,
    extra: { note?: string; refund?: boolean; payerId?: string } = {},
  ) => {
    const draft = {
      ...newExpenseDraft({ date, payerId: extra.payerId ?? g.ben, participantIds: ids }),
      title,
      amount,
      refund: extra.refund ?? false,
    };
    const payload = buildExpensePayload(draft, {
      currency: 'GBP',
      groupMemberIds: [...ids, g.dan],
    });
    await addExpense(
      { groupId: g.groupId, memberId: g.ana },
      { ...payload, note: extra.note ?? null },
    );
  };
  await add('Groceries', '42.10', '2025-11-03', { note: 'Weekly shop at the market' });
  await add('Taxi home', '12.50', '2025-11-20', { payerId: g.ana });
  await add('Café crème', '7.20', '2025-10-12');
  await add('Concert tickets', '60.00', '2025-10-12', { refund: true });
  return g;
}

const rowCount = () => document.querySelectorAll('.expense-row').length;
const box = () => screen.getByRole('searchbox', { name: en.search.lists.expenses.label });

describe('expenses list search', () => {
  it('searches notes, amounts, and dates, with a count and total line', async () => {
    await seedFew();
    renderAt('/expenses');
    await screen.findByRole('link', { name: /^Groceries/ });
    expect(rowCount()).toBe(4);
    // The count and total show for the whole list too (board Expenses).
    expect(screen.getByText(l.resultLine(4, '£ 1.80'))).toHaveAttribute('role', 'status');
    expect(screen.getByRole('search')).toBeInTheDocument();

    await userEvent.type(box(), 'market');
    expect(await screen.findByText(l.resultLine(1, '£ 42.10'))).toHaveAttribute('role', 'status');
    expect(screen.getByRole('link', { name: /^Groceries/ })).toBeVisible();

    await userEvent.clear(box());
    // A number is text only; amount: filters by the total.
    await userEvent.type(box(), 'amount:12,50');
    await screen.findByText(l.resultLine(1, '£ 12.50'));
    expect(screen.getByRole('link', { name: /^Taxi home/ })).toBeVisible();

    // A refund counts as negative in the total.
    await userEvent.clear(box());
    await userEvent.type(box(), 'date:oct2025');
    expect(await screen.findByText(l.resultLine(2, '-£ 52.80'))).toBeVisible();

    await userEvent.clear(box());
    await userEvent.type(box(), 'cafe');
    await screen.findByText(l.resultLine(1, '£ 7.20'));
  });

  it('clears from the empty state, and the count line comes back', async () => {
    await seedFew();
    renderAt('/expenses');
    await screen.findByRole('link', { name: /^Groceries/ });
    await userEvent.type(box(), 'zzz');
    expect(await screen.findByText(en.search.empty.title)).toBeVisible();
    expect(screen.getByText(en.search.empty.noText('zzz'))).toBeVisible();
    // The sentence is the live status; the board has no "0 expenses" line here.
    expect(screen.getByText(en.search.empty.noText('zzz'))).toHaveAttribute('role', 'status');
    expect(screen.queryByText(l.resultCount(0))).toBeNull();
    expect(rowCount()).toBe(0);

    await userEvent.click(screen.getByRole('button', { name: en.search.empty.clear }));
    expect(box()).toHaveValue('');
    await waitFor(() => expect(rowCount()).toBe(4));
    expect(screen.getByText(l.resultLine(4, '£ 1.80'))).toHaveAttribute('role', 'status');
  });

  it('keeps the search after opening an expense and going back', async () => {
    await seedFew();
    const router = renderAt('/expenses');
    await screen.findByRole('link', { name: /^Groceries/ });
    await userEvent.type(box(), 'taxi');
    const taxi = await screen.findByText(l.resultLine(1, '£ 12.50'));
    expect(taxi).toBeVisible();
    await userEvent.click(screen.getByRole('link', { name: /^Taxi home/ }));
    await screen.findByRole('link', { name: en.common.back });
    expect(router.state.location.pathname).toMatch(/^\/expenses\/./);

    await userEvent.click(screen.getByRole('link', { name: en.common.back }));
    await screen.findByRole('link', { name: /^Taxi home/ });
    expect(box()).toHaveValue('taxi');
    expect(rowCount()).toBe(1);
  });

  it('keeps the search after a visit to Activity and going back', async () => {
    await seedFew();
    const router = renderAt('/expenses');
    await screen.findByRole('link', { name: /^Groceries/ });
    await userEvent.type(box(), 'taxi');
    await screen.findByText(l.resultLine(1, '£ 12.50'));

    await router.navigate('/activity');
    await screen.findByRole('searchbox', { name: en.search.lists.activity.label });
    await router.navigate(-1);

    await screen.findByRole('link', { name: /^Taxi home/ });
    expect(box()).toHaveValue('taxi');
    expect(rowCount()).toBe(1);
  });
});
