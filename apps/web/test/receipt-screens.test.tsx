import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { addExpense } from '../src/features/expenses/actions';
import { en } from '../src/i18n/en';
import { resetAll, expectHeading } from './helpers';
import { receiptPayload, seedReceipt } from './receipt-support';

afterEach(resetAll);

const r = en.receipt;

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

const everyone = (g: { ana: string; ben: string; chloe: string; dan: string }) => {
  const all = [g.ana, g.ben, g.chloe, g.dan].map((id) => [id, 1] as const);
  return { Pizza: all, Beer: all, Salad: all, Water: all };
};

describe('expense list', () => {
  it('marks an open receipt with a badge, in the row name too, and opens the assign screen', async () => {
    const g = await seedReceipt();
    const router = renderAt('/expenses');
    const row = await screen.findByRole('link', { name: /^Dinner, / });
    expect(row).toHaveAccessibleName(expect.stringContaining(r.openBadge));
    // The row's line says how many lines wait for a person, in the accent (gap 65).
    expect(row.querySelector('.expense-row__meta[data-assign="true"]')).toHaveTextContent(
      /items? to assign$/,
    );
    expect(row).toHaveAttribute('href', `/expenses/${g.expenseId}/assign`);
    await userEvent.click(row);
    expect(router.state.location.pathname).toBe(`/expenses/${g.expenseId}/assign`);
    expect(await screen.findByRole('button', { name: /^Pizza, / })).toBeVisible();
  });

  it('keeps the Expenses tab lit on the assign screen, wherever it was opened from', async () => {
    const g = await seedReceipt();
    renderAt(`/expenses/${g.expenseId}/assign`);
    await screen.findByRole('button', { name: /^Pizza, / });
    const tabs = screen.getByRole('navigation', { name: en.common.group });
    expect(within(tabs).getByRole('link', { current: 'page' })).toHaveAccessibleName(
      en.common.expenses,
    );
  });

  it('a receipt with every line assigned has no badge and opens the detail', async () => {
    const g = await seedReceipt({ assigned: everyone });
    renderAt('/expenses');
    const row = await screen.findByRole('link', { name: /^Dinner, / });
    expect(within(row).queryByText(r.openBadge)).toBeNull();
    expect(row).not.toHaveAccessibleName(expect.stringContaining(r.openBadge));
    expect(row).toHaveAttribute('href', `/expenses/${g.expenseId}`);
  });
});

describe('expense detail', () => {
  it('open receipt: lines, who had what, extras, totals so far, and Assign items', async () => {
    const g = await seedReceipt({
      assigned: (m) => ({
        Pizza: [[m.ana, 1]],
        Beer: [
          [m.ana, 2],
          [m.ben, 1],
        ],
      }),
    });
    renderAt(`/expenses/${g.expenseId}`);
    expect(await screen.findByText(r.detail.openNotice(2))).toBeVisible();
    const list = screen.getByRole('list', { name: r.detail.itemsHeading });
    expect(within(list).getByText('Pizza')).toBeVisible();
    expect(within(list).getByText('Ana 2 of 3 and Ben 1 of 3')).toBeVisible();
    expect(within(list).getAllByText(r.detail.noOne)).toHaveLength(2);
    // The extras and their names.
    expect(within(list).getByText(r.detail.tax)).toBeVisible();
    expect(within(list).getByText(r.detail.service)).toBeVisible();
    expect(within(list).getByText(r.detail.tip)).toBeVisible();
    // Totals so far, not the payer lines of an open receipt.
    expect(screen.getByRole('heading', { name: r.detail.totalsOpenHeading })).toBeVisible();
    expect(screen.queryByRole('heading', { name: en.common.shares })).toBeNull();
    expect(screen.getByText(r.detail.notAssigned)).toBeVisible();
    const link = screen.getByRole('link', { name: r.detail.assignButton });
    expect(link).toHaveAttribute('href', `/expenses/${g.expenseId}/assign`);
  });

  it('counted receipt: the shares of each member, All assigned by the heading, and Assign items', async () => {
    const g = await seedReceipt({ assigned: everyone });
    renderAt(`/expenses/${g.expenseId}`);
    expect(await screen.findByText(r.detail.allAssigned)).toBeVisible();
    expect(screen.queryByText(/does not count in balances yet/)).toBeNull();
    expect(screen.getByRole('heading', { name: en.common.shares })).toBeVisible();
    expect(screen.queryByRole('heading', { name: r.detail.totalsOpenHeading })).toBeNull();
    expect(screen.getByRole('link', { name: r.detail.assignButton })).toBeVisible();
  });

  it('an expense with another split method has no receipt part', async () => {
    const g = await seedReceipt();
    const { payload } = receiptPayload({ payer: g.ana });
    await addExpense(
      { groupId: g.groupId, memberId: g.ana },
      {
        ...payload,
        title: 'Taxi',
        split: { method: 'equal', inputs: { participants: [{ member_id: g.ana as never }] } },
        shares: payload.payers,
        items: [],
      },
    );
    renderAt('/expenses');
    const row = await screen.findByRole('link', { name: /^Taxi, / });
    await userEvent.click(row);
    await expectHeading({ name: 'Taxi' });
    expect(screen.queryByRole('link', { name: r.detail.assignButton })).toBeNull();
  });
});

describe('group home', () => {
  it('shows a notice that links to the one open receipt', async () => {
    const g = await seedReceipt();
    renderAt('/group');
    const notice = await screen.findByRole('link', { name: r.homeNotice(1) });
    expect(notice).toHaveAttribute('href', `/expenses/${g.expenseId}/assign`);
  });

  it('with several open receipts the notice counts them and opens the list', async () => {
    const g = await seedReceipt();
    await addExpense(
      { groupId: g.groupId, memberId: g.ana },
      receiptPayload({ payer: g.ana, title: 'Lunch' }).payload,
    );
    renderAt('/group');
    const notice = await screen.findByRole('link', { name: r.homeNotice(2) });
    expect(notice).toHaveAttribute('href', '/expenses');
  });

  it('shows no notice when every receipt counts', async () => {
    await seedReceipt({ assigned: everyone });
    renderAt('/group');
    await screen.findByRole('heading', { name: en.common.balances });
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: /receipts? has|have items/ })).toBeNull(),
    );
  });
});
