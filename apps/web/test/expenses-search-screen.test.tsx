import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { addExpense } from '../src/features/expenses/actions';
import { buildExpensePayload, newExpenseDraft } from '../src/features/expenses/expense-draft';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';
import { seedWithDan } from './expenses-support';

afterEach(async () => {
  vi.restoreAllMocks();
  await resetAll();
});

const l = en.expenses.list;

async function seedFew() {
  const g = await seedWithDan();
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

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

const rowCount = () => document.querySelectorAll('.expense-row').length;
const box = () => screen.getByRole('searchbox', { name: l.search });

describe('expenses list search', () => {
  it('searches notes, amounts, and dates, with a count and total line', async () => {
    await seedFew();
    renderAt('/expenses');
    await screen.findByRole('link', { name: /^Groceries/ });
    expect(rowCount()).toBe(4);
    expect(box()).toHaveAccessibleDescription(l.searchExamples);
    expect(screen.getByRole('search')).toBeInTheDocument();

    await userEvent.type(box(), 'market');
    expect(await screen.findByText(l.resultLine(1, '£42.10'))).toHaveAttribute('role', 'status');
    expect(screen.getByRole('link', { name: /^Groceries/ })).toBeVisible();

    await userEvent.clear(box());
    await userEvent.type(box(), '12,50');
    await screen.findByText(l.resultLine(1, '£12.50'));
    expect(screen.getByRole('link', { name: /^Taxi home/ })).toBeVisible();

    // A refund counts as negative in the total.
    await userEvent.clear(box());
    await userEvent.type(box(), 'oct 2025');
    expect(await screen.findByText(l.resultLine(2, '-£52.80'))).toBeVisible();

    await userEvent.clear(box());
    await userEvent.type(box(), 'cafe');
    await screen.findByText(l.resultLine(1, '£7.20'));
  });

  it('clears with the x button and keeps the focus in the field', async () => {
    await seedFew();
    renderAt('/expenses');
    await screen.findByRole('link', { name: /^Groceries/ });
    expect(screen.queryByRole('button', { name: l.clearSearch })).toBeNull();
    await userEvent.type(box(), 'zzz');
    const none = await screen.findByText(l.noSearchMatches('zzz'));
    expect(none).toHaveAttribute('role', 'status');
    expect(rowCount()).toBe(0);

    const field = screen.getByRole('search');
    await userEvent.click(within(field).getByRole('button', { name: l.clearSearch }));
    expect(box()).toHaveValue('');
    expect(box()).toHaveFocus();
    await waitFor(() => expect(rowCount()).toBe(4));
    // The same live region stays in the page, now empty, so the next change is announced.
    expect(none).toBeInTheDocument();
    expect(none).toBeEmptyDOMElement();
  });

  it('keeps the search after opening an expense and going back', async () => {
    await seedFew();
    const router = renderAt('/expenses');
    await screen.findByRole('link', { name: /^Groceries/ });
    await userEvent.type(box(), 'taxi');
    const taxi = await screen.findByText(l.resultLine(1, '£12.50'));
    expect(taxi).toBeVisible();
    await userEvent.click(screen.getByRole('link', { name: /^Taxi home/ }));
    await screen.findByRole('link', { name: en.expenses.common.back });
    expect(router.state.location.pathname).toMatch(/^\/expenses\/./);

    await userEvent.click(screen.getByRole('link', { name: en.expenses.common.back }));
    await screen.findByRole('link', { name: /^Taxi home/ });
    expect(box()).toHaveValue('taxi');
    expect(rowCount()).toBe(1);
  });
});
