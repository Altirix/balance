import type { Page } from '@playwright/test';
import {
  becomeOfflineReady,
  expenseRow,
  leaveSheet,
  openCategorySheet,
  openTab,
  pickCategory,
  pill,
  startFlat,
  syncByReload,
  goOffline,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** Opens More, then Categories. */
async function openCategories(page: Page): Promise<void> {
  await openTab(page, 'More');
  await page.getByRole('link', { name: 'Categories' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Categories' })).toBeVisible();
}

/** The budget section of the Summaries tab. It is closed while budgets exist. */
function budget(page: Page) {
  return page.locator('details.budget');
}

/** Opens the budget section when it is closed. */
async function openBudget(page: Page): Promise<void> {
  const section = budget(page);
  await expect(section).toBeVisible();
  if (!(await section.evaluate((el: HTMLDetailsElement) => el.open))) {
    await section.locator('summary').click();
  }
  await expect(section).toHaveAttribute('open', '');
}

/** Sets a monthly budget on the Summaries tab. `scope` is the label of the select option. */
async function setBudget(page: Page, scope: string, amount: string): Promise<void> {
  await budget(page).getByRole('button', { name: 'Set a budget' }).click();
  await page.getByLabel('Budget for', { exact: true }).selectOption({ label: scope });
  await page.getByLabel('Amount per month').fill(amount);
  await page.getByRole('button', { name: 'Save budget' }).click();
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
  await b.page.getByRole('button', { name: 'Add category' }).click();
  await b.page.getByLabel('Name', { exact: true }).fill('Pets');
  await b.page.getByLabel('Icon', { exact: true }).fill('🐶');
  await b.page.getByRole('button', { name: 'Save category' }).click();
  await expect(b.page.getByText('The category Pets was added.')).toBeVisible();
  await expect(b.page.getByRole('list', { name: 'Custom categories of this group' })).toContainText(
    'Pets',
  );

  await openTab(b.page, 'Expenses');
  await b.page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await b.page.getByLabel('Amount', { exact: true }).fill('30.00');
  await b.page.getByLabel('Description').fill('Vet');
  await pickCategory(b.page, 'Pets');
  await b.page.getByRole('button', { name: 'Save expense' }).click();
  await expect(expenseRow(b.page, 'Vet')).toBeVisible();

  await openTab(b.page, 'Summaries');
  await expect(b.page.getByRole('table', { name: 'Spending by category' })).toContainText('Pets');
  await openBudget(b.page);
  await expect(budget(b.page).getByText('No budget set.')).toBeVisible();
  await setBudget(b.page, 'Whole group', '20.00');
  await expect(budget(b.page).getByText('£30.00 spent of £20.00')).toBeVisible();
  await expect(budget(b.page).getByText(/Over budget by £10\.00/)).toBeVisible();
  await expect(
    budget(b.page).getByRole('img', { name: 'Whole group: £30.00 spent of a £20.00 budget' }),
  ).toBeVisible();
  await setBudget(b.page, '🐶 Pets', '50.00');
  await expect(budget(b.page).getByText('£30.00 spent of £50.00')).toBeVisible();
  await expect(budget(b.page).getByText(/£20\.00 left/)).toBeVisible();
  await expect(pill(b.page)).toContainText('waiting');

  // The signal returns. Ana sees the same summary and budgets after a sync.
  await b.context.setOffline(false);
  await expect(pill(b.page)).toHaveText('Synced');
  await syncByReload(a.page);
  await openTab(a.page, 'Summaries');
  await openBudget(a.page);
  await expect(budget(a.page).getByText('£30.00 spent of £20.00')).toBeVisible();
  await expect(budget(a.page).getByText(/Over budget by £10\.00/)).toBeVisible();
  await expect(budget(a.page).getByText('£30.00 spent of £50.00')).toBeVisible();

  // Ana changes the group budget, then removes the Pets budget.
  await budget(a.page).getByRole('button', { name: 'Change the budget for Whole group' }).click();
  await a.page.getByLabel('Amount per month').fill('40.00');
  await a.page.getByRole('button', { name: 'Save budget' }).click();
  await expect(budget(a.page).getByText('£30.00 spent of £40.00')).toBeVisible();
  await expect(budget(a.page).getByText(/£10\.00 left/)).toBeVisible();
  await budget(a.page).getByRole('button', { name: 'Remove the budget for Pets' }).click();
  await expect(budget(a.page).getByText('The budget for Pets was removed.')).toBeVisible();
  await expect(budget(a.page).getByText('£30.00 spent of £50.00')).toHaveCount(0);

  // Ana archives Pets. Vet keeps it; the expense form no longer offers it.
  await openCategories(a.page);
  await a.page.getByRole('button', { name: 'Edit Pets' }).click();
  await a.page.getByRole('button', { name: 'Archive Pets' }).click();
  await a.page.getByRole('button', { name: 'Archive category' }).click();
  await expect(a.page.getByText('The category Pets was archived.')).toBeVisible();
  await expect(
    a.page.getByRole('list', { name: 'Archived categories of this group' }),
  ).toContainText('Pets');

  await openTab(a.page, 'Expenses');
  await expenseRow(a.page, 'Vet').click();
  await expect(a.page.getByRole('definition').filter({ hasText: 'Pets' })).toHaveText('🐶 Pets');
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
  const feed = a.page.getByRole('list', { name: 'Activity, newest first' });
  await expect(feed.getByText('Ben added the category Pets')).toBeVisible();
  await expect(feed.getByText('Ben set the budget for Whole group')).toBeVisible();
  await expect(feed.getByText('Ana removed the budget for Pets')).toBeVisible();
  await expect(feed.getByText('Ana archived the category Pets')).toBeVisible();

  // Ben syncs and sees the same state.
  await syncByReload(b.page);
  await openTab(b.page, 'Summaries');
  await openBudget(b.page);
  await expect(budget(b.page).getByText('£30.00 spent of £40.00')).toBeVisible();
});
