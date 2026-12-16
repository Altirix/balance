import {
  categorySheetOpener,
  chosenCategory,
  expenseRow,
  openCategorySheet,
  openTab,
  pickCategory,
  pickSubcategory,
  pill,
  startFlat,
  syncByReload,
  startExpense,
  saveExpense,
  openCategories,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/*
 * Sub-categories (D37): a custom sub-category under a default parent, an expense filed under it,
 * and the roll-up in Summaries on the other phone after a sync.
 */
test('a custom sub-category rolls up into its parent in Summaries', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);

  // Ana adds "Council bins" under the default Utilities category.
  await openCategories(a.page);
  await a.page.getByRole('link', { name: /^Utilities/ }).click();
  await a.page.getByRole('link', { name: 'Add a sub-category to Utilities' }).click();
  await expect(a.page.getByText('Utilities’s colour')).toBeVisible();
  await a.page.getByLabel('Sub-category', { exact: true }).fill('Council bins');
  await a.page.getByRole('radio', { name: 'house' }).click();
  await a.page.getByRole('button', { name: 'Create sub-category' }).click();
  await expect(a.page.getByText('The category Council bins was added.')).toBeVisible();
  await expect(a.page.getByRole('link', { name: /^Council bins/ })).toBeVisible();

  // Three expenses: one in the new sub-category, one in a default one, one under Utilities itself.
  // The first is found by a search: the sub-category shows under its parent.
  await startExpense(a.page, 'Bin collection', '20.00');
  let sheet = await openCategorySheet(a.page);
  await sheet.getByRole('searchbox', { name: 'Search categories' }).fill('bins');
  await expect(sheet.getByRole('option')).toHaveText(['Utilities', 'Council bins']);
  await sheet.getByRole('option', { name: 'Council bins' }).click();
  await expect(sheet).toBeHidden();
  await expect(chosenCategory(a.page, 'Utilities › Council bins')).toBeVisible();
  await expect(categorySheetOpener(a.page)).toBeFocused();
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
  await expect(chosenCategory(a.page, 'Utilities › Council bins')).toBeVisible();
  await expect(categorySheetOpener(a.page)).toBeFocused();
  await expect(pill(a.page)).toHaveText('Synced');

  // Ben sees the roll-up. Sub-category rows wait for board SummaryBudgets.
  await syncByReload(b.page);
  await openTab(b.page, 'Summary');
  const byCategory = b.page.getByRole('region', { name: 'By category' });
  await expect(byCategory.getByRole('listitem')).toHaveCount(1);
  await expect(byCategory.getByRole('listitem').first()).toContainText('Utilities£ 60.00');
});
