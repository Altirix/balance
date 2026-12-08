import type { Page } from '@playwright/test';
import {
  expenseRow,
  openTab,
  pickSubcategory,
  pill,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** Opens More, then Categories. */
async function openCategories(page: Page): Promise<void> {
  await openTab(page, 'More');
  await page.getByRole('link', { name: 'Categories' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Categories' })).toBeVisible();
}

/** Adds an expense paid by the member of `page`, filed under `parent` › `sub`. */
async function addExpense(
  page: Page,
  title: string,
  amount: string,
  parent: string,
  sub: string | null,
): Promise<void> {
  await openTab(page, 'Expenses');
  await page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await page.getByLabel('Amount', { exact: true }).fill(amount);
  await page.getByLabel('Description').fill(title);
  await pickSubcategory(page, parent, sub ?? 'None');
  await page.getByRole('button', { name: 'Save expense' }).click();
  await expect(expenseRow(page, title)).toBeVisible();
}

/*
 * Sub-categories (D37): a custom sub-category under a default parent, an expense filed under it,
 * and the roll-up and breakdown in Summaries on the other phone after a sync.
 */
test('a custom sub-category rolls up into its parent and shows in the breakdown', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);

  // Ana adds "Council bins" under the default Utilities category.
  await openCategories(a.page);
  await a.page.getByRole('button', { name: 'Add a sub-category to Utilities' }).click();
  await expect(a.page.getByLabel('Parent category')).toHaveValue(/./);
  await a.page.getByLabel('Name', { exact: true }).fill('Council bins');
  await a.page.getByLabel('Icon', { exact: true }).fill('🗑️');
  await a.page.getByRole('button', { name: 'Save category' }).click();
  await expect(a.page.getByText('The category Council bins was added.')).toBeVisible();
  await expect(
    a.page
      .getByRole('list', { name: 'Default categories' })
      .getByRole('button', { name: 'Edit Council bins' }),
  ).toBeVisible();

  // Three expenses: one in the new sub-category, one in a default one, one under Utilities itself.
  await addExpense(a.page, 'Bin collection', '20.00', 'Utilities', 'Council bins');
  await addExpense(a.page, 'Water bill', '30.00', 'Utilities', 'Water');
  await addExpense(a.page, 'Meter fee', '10.00', 'Utilities', null);
  await expect(expenseRow(a.page, 'Bin collection')).toContainText('Utilities › Council bins');
  await expect(pill(a.page)).toHaveText('Synced');

  // Ben sees the roll-up and opens the breakdown.
  await syncByReload(b.page);
  await openTab(b.page, 'Summaries');
  const table = b.page.getByRole('table', { name: 'Spending by category' });
  const utilities = table.getByRole('row').filter({ hasText: 'Utilities' }).first();
  await expect(utilities).toContainText('£60.00');
  await expect(table.getByRole('row')).toHaveCount(2);
  await table.getByRole('button', { name: 'Show the sub-categories of Utilities' }).click();
  await expect(table.getByRole('row')).toHaveCount(5);
  await expect(table.getByRole('row').nth(2)).toContainText('Water£30.00');
  await expect(table.getByRole('row').nth(3)).toContainText('Council bins£20.00');
  await expect(table.getByRole('row').nth(4)).toContainText('Other Utilities£10.00');
  await table.getByRole('button', { name: 'Hide the sub-categories of Utilities' }).click();
  await expect(table.getByRole('row')).toHaveCount(2);
});
