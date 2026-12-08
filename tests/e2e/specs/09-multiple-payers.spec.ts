import {
  expectBalances,
  expenseRow,
  openTab,
  pill,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

test('a dinner with two payers syncs and both phones show the same balances', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);

  await openTab(a.page, 'Expenses');
  await a.page.getByRole('link', { name: 'Add the first expense' }).click();
  await a.page.getByLabel('Amount', { exact: true }).fill('60.00');
  await a.page.getByLabel('Description').fill('Dinner');
  // One payer to start, then Ben is picked in the empty, greyed "Add a payer" field.
  await expect(a.page.getByLabel('Paid by')).toHaveValue(/.+/);
  await expect(a.page.getByRole('button', { name: /as payer$/ })).toHaveCount(0);
  await a.page.getByLabel('Add a payer').selectOption({ label: 'Ben' });
  await expect(a.page.getByLabel('Payer 2')).toBeFocused();
  await expect(a.page.getByLabel('Payer 2').locator('option:checked')).toHaveText('Ben');
  await a.page.getByLabel('Ana: amount paid').fill('40.00');
  // Save stays off until the payers add up to the amount.
  await expect(a.page.getByRole('button', { name: 'Save expense' })).toBeDisabled();
  await expect(a.page.getByText('£20.00 left to assign').first()).toBeVisible();
  await a.page.getByLabel('Ben: amount paid').fill('20.00');
  await expect(
    a.page.getByRole('status').filter({ hasText: 'Paid so far £60.00 of £60.00' }),
  ).toBeVisible();
  await a.page.getByRole('button', { name: 'Save expense' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  await expect(a.page.getByText('Ana and Ben paid')).toBeVisible();
  await expect(pill(a.page)).toHaveText('Synced');

  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await expect(b.page.getByText('Ana and Ben paid')).toBeVisible();

  const expected = { Ana: 2000, Ben: 0, Chloe: -2000 };
  for (const device of [a, b]) {
    await openTab(device.page, 'Expenses');
    await expenseRow(device.page, 'Dinner').click();
    const payers = device.page.getByRole('heading', { name: 'Who paid' }).locator('+ ul');
    await expect(payers.getByRole('listitem').filter({ hasText: 'Ana' })).toContainText('£40.00');
    await expect(payers.getByRole('listitem').filter({ hasText: 'Ben' })).toContainText('£20.00');
    await openTab(device.page, 'Balances');
    await expectBalances(device.page, expected);
  }
});
