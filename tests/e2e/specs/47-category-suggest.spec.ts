import type { Page } from '@playwright/test';
import {
  createGroup,
  expenseRow,
  openCategorySheet,
  openTab,
  pickCategory,
  saveExpense,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** The category trigger that names `name`. */
function trigger(page: Page, name: string) {
  return page.getByRole('button', { name: `Category: ${name}, change` });
}

/** The "Suggested" mark by the label of the Category field. */
function mark(page: Page) {
  return page.locator('[data-field="expense-category"]').getByText('Suggested', { exact: true });
}

/** Opens Add expense and types the amount and the description. */
async function startExpense(page: Page, amount: string, title: string): Promise<void> {
  await openTab(page, 'Expenses');
  await page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Add expense' })).toBeVisible();
  await page.getByLabel('Amount', { exact: true }).fill(amount);
  await page.getByLabel('Description').fill(title);
}

/*
 * Category suggestion (D41): the description picks the category and sub-category, marked
 * "Suggested"; a pick by hand stops it; the group's own earlier choice beats the built-in words;
 * an edit keeps the stored category.
 */
test('the description picks the category until one is chosen by hand', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, watch, { group: 'Flat 12', you: 'Ana', others: ['Ben'] });
  const { page } = a;

  // Built-in words: a water company is Utilities › Water.
  await startExpense(page, '30.00', 'Thames Water');
  await expect(trigger(page, 'Utilities › Water')).toBeVisible();
  await expect(mark(page)).toBeVisible();
  // A screen reader hears the mark with the field.
  await expect(trigger(page, 'Utilities › Water')).toHaveAccessibleDescription('Suggested');
  // The sheet ticks the suggested sub-category; closing it without a pick keeps the suggestion.
  const sheet = await openCategorySheet(page);
  await expect(
    sheet
      .getByRole('group', { name: 'Utilities', exact: true })
      .getByRole('option', { name: 'Water', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();
  await expect(mark(page)).toBeVisible();
  await saveExpense(page, 'Thames Water');
  // The row shows the category as its tile: Water's droplet on the Utilities tone (gap 53).
  await expect(expenseRow(page, 'Thames Water').locator('.cat-tile')).toHaveAttribute(
    'data-tone',
    'amber',
  );

  // A pick by hand ends the suggestion for this form.
  await startExpense(page, '12.00', 'Tesco');
  await expect(trigger(page, 'Food')).toBeVisible();
  await expect(mark(page)).toBeVisible();
  await pickCategory(page, 'Household');
  await expect(mark(page)).toBeHidden();
  await page.getByLabel('Description').fill('Petrol');
  await page.getByLabel('Description').fill('Tesco');
  await expect(trigger(page, 'Household')).toBeVisible();
  await saveExpense(page, 'Tesco');
  // Household, by the tone of the row's tile.
  await expect(expenseRow(page, 'Tesco').locator('.cat-tile')).toHaveAttribute('data-tone', 'cyan');

  // The group's own choice beats the built-in words next time.
  await startExpense(page, '8.00', 'TESCO');
  await expect(trigger(page, 'Household')).toBeVisible();
  await expect(mark(page)).toBeVisible();
  await saveExpense(page, 'TESCO');

  // A pick of the suggested category itself also counts as by hand.
  await startExpense(page, '9.00', 'Uber');
  await expect(trigger(page, 'Transport')).toBeVisible();
  await expect(mark(page)).toBeVisible();
  await pickCategory(page, 'Transport');
  await expect(mark(page)).toBeHidden();
  await page.getByLabel('Description').fill('Netflix');
  await expect(trigger(page, 'Transport')).toBeVisible();
  await expect(mark(page)).toBeHidden();
  await saveExpense(page, 'Netflix');
  // Transport, by the tone of the row's tile.
  await expect(expenseRow(page, 'Netflix').locator('.cat-tile')).toHaveAttribute(
    'data-tone',
    'blue',
  );

  // An edit keeps the stored category, whatever the new description.
  await expenseRow(page, 'Thames Water').click();
  await page.getByRole('link', { name: 'Edit expense' }).click();
  await expect(trigger(page, 'Utilities › Water')).toBeVisible();
  await page.getByLabel('Description').fill('Petrol');
  await expect(trigger(page, 'Utilities › Water')).toBeVisible();
  await expect(mark(page)).toBeHidden();
  await page.getByRole('button', { name: 'Save expense' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Petrol' })).toBeVisible();
  await expect(page.getByRole('definition').filter({ hasText: 'Utilities › Water' })).toBeVisible();
});
