import type { Page } from '@playwright/test';
import {
  expenseRow,
  openCategorySheet,
  openTab,
  pickCategory,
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

/** Opens the Add expense form and fills the amount and the description. */
async function startExpense(page: Page, title: string, amount: string): Promise<void> {
  await openTab(page, 'Expenses');
  await page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await page.getByLabel('Amount', { exact: true }).fill(amount);
  await page.getByLabel('Description').fill(title);
}

/** Saves the open expense form and waits for the row. */
async function saveExpense(page: Page, title: string): Promise<void> {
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
  await a.page.getByRole('radio', { name: 'house' }).click();
  await a.page.getByRole('button', { name: 'Save category' }).click();
  await expect(a.page.getByText('The category Council bins was added.')).toBeVisible();
  await expect(
    a.page
      .getByRole('list', { name: 'Default categories' })
      .getByRole('button', { name: 'Edit Council bins' }),
  ).toBeVisible();

  // Three expenses: one in the new sub-category, one in a default one, one under Utilities itself.
  // The first is found by a search: the sub-category shows under its parent.
  await startExpense(a.page, 'Bin collection', '20.00');
  let sheet = await openCategorySheet(a.page);
  await sheet.getByRole('searchbox', { name: 'Search categories' }).fill('bins');
  await expect(sheet.getByRole('option')).toHaveText(['💡Utilities', 'Council bins']);
  await sheet.getByRole('option', { name: 'Council bins' }).click();
  await expect(sheet).toBeHidden();
  await expect(
    a.page.getByRole('button', { name: 'Category: Utilities › Council bins, change' }),
  ).toBeFocused();
  await saveExpense(a.page, 'Bin collection');

  await startExpense(a.page, 'Water bill', '30.00');
  await pickSubcategory(a.page, 'Utilities', 'Water');
  await saveExpense(a.page, 'Water bill');

  // The parent itself is a choice in the same list.
  await startExpense(a.page, 'Meter fee', '10.00');
  await pickSubcategory(a.page, 'Utilities', 'Gas');
  await pickCategory(a.page, 'Utilities');
  await saveExpense(a.page, 'Meter fee');
  // The row shows the category as its tile: a sub-category takes its parent's tone (gap 53).
  await expect(expenseRow(a.page, 'Bin collection').locator('.cat-tile')).toHaveAttribute(
    'data-tone',
    'amber',
  );

  // Editing the expense opens the list with its sub-category ticked, and Escape keeps it.
  await expenseRow(a.page, 'Bin collection').click();
  await a.page.getByRole('link', { name: 'Edit expense' }).click();
  sheet = await openCategorySheet(a.page);
  const bins = sheet
    .getByRole('group', { name: 'Utilities' })
    .getByRole('option', { name: 'Council bins' });
  await expect(bins).toHaveAttribute('aria-selected', 'true');
  await expect(bins).toContainText('✓');
  await expect(sheet.getByRole('option', { name: 'Utilities', exact: true })).toHaveAttribute(
    'aria-selected',
    'false',
  );
  await a.page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(
    a.page.getByRole('button', { name: 'Category: Utilities › Council bins, change' }),
  ).toBeFocused();
  await expect(pill(a.page)).toHaveText('Synced');

  // Ben sees the roll-up and opens the breakdown.
  await syncByReload(b.page);
  await openTab(b.page, 'Summary');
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
