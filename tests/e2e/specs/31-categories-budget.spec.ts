import type { Page } from '@playwright/test';
import {
  activityEntry,
  addEveryoneToSplit,
  becomeOfflineReady,
  expenseRow,
  goOffline,
  leaveSheet,
  openCategorySheet,
  openTab,
  pickCategory,
  pill,
  startFlat,
  syncByReload,
  openCategories,
  openBudgetSheet,
  setBudget,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** By category on the Summary tab: budgets show in its rows (gaps 83, 85). */
function byCategory(page: Page) {
  return page.getByRole('region', { name: 'By category' });
}

test('a custom category and a monthly budget work offline, sync, and archive cleanly', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);
  await becomeOfflineReady(b.page);

  // Ben is offline: he adds a category, an expense in it, and two budgets.
  watch.allowConsole.push(/Failed to load resource: net::ERR_INTERNET_DISCONNECTED/);
  await goOffline(b.page);
  await expect(pill(b.page)).toContainText('Offline');

  await openCategories(b.page);
  await b.page.getByRole('link', { name: 'New category' }).click();
  await b.page.getByRole('button', { name: /^Choose a category/ }).click();
  await b.page.getByRole('button', { name: 'Add new category' }).click();
  await b.page.getByLabel('Name', { exact: true }).fill('Pets');
  await b.page.getByRole('button', { name: 'Add', exact: true }).click();
  await b.page.getByRole('radio', { name: 'paw print' }).click();
  await b.page.getByRole('button', { name: 'Create category' }).click();
  await expect(b.page.getByText('The category Pets was added.')).toBeVisible();
  await expect(b.page.getByRole('list', { name: 'Your categories' })).toContainText('Pets');

  await openTab(b.page, 'Expenses');
  await b.page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await b.page.getByLabel('Amount', { exact: true }).fill('30.00');
  await b.page.getByLabel('Description').fill('Vet');
  await pickCategory(b.page, 'Pets');
  await addEveryoneToSplit(b.page);
  await b.page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  await expect(expenseRow(b.page, 'Vet')).toBeVisible();

  await openTab(b.page, 'Summary');
  await expect(byCategory(b.page)).toContainText('Pets');
  await setBudget(b.page, 'Whole group', '20.00');
  await setBudget(b.page, 'Pets', '50.00');
  await openTab(b.page, 'Summary');
  await expect(byCategory(b.page)).toContainText('£ 30.00 of £ 20');
  await expect(byCategory(b.page)).toContainText('£ 10.00 over');
  await expect(byCategory(b.page)).toContainText('£ 30.00 of £ 50');
  await expect(byCategory(b.page)).toContainText('£ 20.00 left');
  await expect(pill(b.page)).toContainText('waiting');

  // The signal returns. Ana sees the same summary and budgets after a sync.
  await b.context.setOffline(false);
  await expect(pill(b.page)).toHaveText('Synced');
  await syncByReload(a.page);
  await openTab(a.page, 'Summary');
  await expect(byCategory(a.page)).toContainText('£ 30.00 of £ 20');
  await expect(byCategory(a.page)).toContainText('£ 10.00 over');
  await expect(byCategory(a.page)).toContainText('£ 30.00 of £ 50');

  // Ana changes the group budget, then removes the Pets budget.
  await setBudget(a.page, 'Whole group', '40.00');
  const petsBudget = await openBudgetSheet(a.page, 'Pets');
  await petsBudget.getByRole('button', { name: 'Remove' }).click();
  await expect(a.page.getByText('The budget for Pets was removed.')).toBeVisible();
  await openTab(a.page, 'Summary');
  await expect(byCategory(a.page)).toContainText('£ 30.00 of £ 40');
  await expect(byCategory(a.page)).toContainText('£ 10.00 left');
  await expect(byCategory(a.page)).not.toContainText('£ 30.00 of £ 50');

  // Ana deletes Pets. Vet keeps it; the expense form no longer offers it.
  await openCategories(a.page);
  await a.page.getByRole('link', { name: /^Pets/ }).click();
  await a.page.getByRole('link', { name: 'Edit Pets' }).click();
  await a.page.getByRole('button', { name: 'Delete Pets' }).click();
  await a.page.getByRole('button', { name: 'Delete category' }).click();
  await expect(a.page.getByText('The category Pets was deleted.')).toBeVisible();
  await expect(a.page.getByRole('list', { name: 'Deleted · 1' })).toContainText('Pets');

  await openTab(a.page, 'Expenses');
  await expenseRow(a.page, 'Vet').click();
  await expect(a.page.getByRole('definition').filter({ hasText: 'Pets' })).toHaveText('Pets');
  await openTab(a.page, 'Expenses');
  await a.page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  const sheet = await openCategorySheet(a.page);
  await expect(sheet.getByRole('option', { name: 'Food' })).toBeVisible();
  await expect(sheet.getByRole('option', { name: 'Pets' })).toHaveCount(0);
  await a.page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await leaveSheet(a.page);

  // The activity log names every change.
  await openTab(a.page, 'Activity');
  for (const sentence of [
    'Ben added the category Pets',
    'Ben set the budget for Whole group',
    'You removed the budget for Pets',
    'You archived the category Pets',
  ]) {
    await expect(activityEntry(a.page, sentence)).toBeVisible();
  }

  // Ben syncs and sees the same state.
  await syncByReload(b.page);
  await openTab(b.page, 'Summary');
  await expect(byCategory(b.page)).toContainText('£ 30.00 of £ 40');
});
