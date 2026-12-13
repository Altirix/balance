import type { Page } from '@playwright/test';
import { addExpense, createGroup, expenseRow, goOffline, openTab } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** Types into the search field of the Expenses list. */
async function search(page: Page, text: string): Promise<void> {
  await page.getByRole('searchbox', { name: 'Search expenses' }).fill(text);
}

/*
 * Search on the Expenses list: words, operators for amounts and dates, the count and total line,
 * Back from an expense, and no results while offline.
 */
test('searches the expense list by words, amounts and dates', async ({ newDevice, watch }) => {
  const a = await newDevice('A');
  await createGroup(a, watch, { group: 'Flat 12', you: 'Ana', others: ['Ben', 'Chloe'] });
  await addExpense(a.page, { title: 'Pizza night', amount: '36.00' });
  await addExpense(a.page, { title: 'Taxi home', amount: '12,50', paidBy: 'Ben' });
  await addExpense(a.page, { title: 'Groceries', amount: '42.10' });
  await openTab(a.page, 'Expenses');
  const rows = a.page.locator('.expense-row');
  await expect(rows).toHaveCount(3);
  const status = a.page.locator('.expense-list__count, .empty-state__title');

  await expect(status).toHaveText('3 expenses, £90.60');
  await search(a.page, 'TAXI');
  await expect(status).toHaveText('1 expense, £12.50');
  await expect(rows).toHaveCount(1);
  await expect(expenseRow(a.page, 'Taxi home')).toBeVisible();

  // A number is text only; amount: filters by the total.
  await search(a.page, 'amount:12.50');
  await expect(rows).toHaveCount(1);
  await expect(expenseRow(a.page, 'Taxi home')).toBeVisible();

  await search(a.page, 'date:today >30');
  await expect(status).toHaveText('2 expenses, £78.10');
  await expect(expenseRow(a.page, 'Taxi home')).toHaveCount(0);

  // Back from an expense keeps the search.
  await expenseRow(a.page, 'Pizza night').click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Pizza night' })).toBeVisible();
  await a.page.goBack();
  await expect(a.page.getByRole('searchbox', { name: 'Search expenses' })).toHaveValue(
    'date:today >30',
  );
  await expect(rows).toHaveCount(2);

  // The search reads the data on the phone, so it works offline.
  await goOffline(a.page);
  await search(a.page, 'zzz');
  await expect(a.page.getByText('No expenses match "zzz".')).toBeVisible();
  await expect(rows).toHaveCount(0);
  await a.page.locator('.empty-state').getByRole('button', { name: 'Clear search' }).click();
  await expect(rows).toHaveCount(3);
  await expect(a.page.getByRole('searchbox', { name: 'Search expenses' })).toHaveValue('');
  await a.page.context().setOffline(false);
});
