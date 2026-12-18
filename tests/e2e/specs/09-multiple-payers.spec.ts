import {
  addEveryoneToSplit,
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
  await addEveryoneToSplit(a.page);
  // One payer to start, in the Paid by card; Ben's chip adds him.
  await expect(a.page.getByLabel('Paid by', { exact: true })).toHaveText(/^Ana/);
  await expect(a.page.getByRole('button', { name: /as payer$/ })).toHaveCount(0);
  await a.page.getByRole('button', { name: 'Add Ben as a payer' }).click();
  await expect(a.page.getByRole('heading', { name: /^Paid by · 2 people/ })).toBeVisible();
  // The two payers share the total equally until an amount is typed.
  await expect(a.page.getByLabel('Ana: amount paid')).toHaveValue('30.00');
  await expect(a.page.getByLabel('Ben: amount paid')).toHaveValue('30.00');
  await expect(a.page.getByRole('status').filter({ hasText: '£ 60.00 of £ 60.00' })).toBeVisible();
  // Ana paid 40.00: Ben takes the rest by himself.
  await a.page.getByLabel('Ana: amount paid').fill('40.00');
  await expect(a.page.getByLabel('Ben: amount paid')).toHaveValue('20.00');
  // Both pinned and short: Save stays off and the problem row says what is still to pay.
  await a.page.getByLabel('Ben: amount paid').fill('10.00');
  await expect(a.page.getByRole('button', { name: /^Save (expense|changes)$/ })).toBeDisabled();
  await expect(a.page.getByRole('status').filter({ hasText: '£ 50.00 of £ 60.00' })).toBeVisible();
  await expect(a.page.locator('#payers-problem')).toHaveText(/^Still to pay.*£\s10\.00$/);
  await a.page.getByLabel('Ben: amount paid').fill('20.00');
  await expect(a.page.getByRole('status').filter({ hasText: '£ 60.00 of £ 60.00' })).toBeVisible();
  await a.page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  await expect(a.page.getByText('Ana +1 paid')).toBeVisible();
  await expect(pill(a.page)).toHaveText('Synced');

  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await expect(b.page.getByText('Ana +1 paid')).toBeVisible();

  const expected = { Ana: 2000, Ben: 0, Chloe: -2000 };
  for (const device of [a, b]) {
    await openTab(device.page, 'Expenses');
    await expenseRow(device.page, 'Dinner').click();
    const payers = device.page.getByRole('heading', { name: 'Who paid' }).locator('+ ul');
    await expect(payers.getByRole('listitem').filter({ hasText: 'Ana' })).toContainText('£ 40.00');
    await expect(payers.getByRole('listitem').filter({ hasText: 'Ben' })).toContainText('£ 20.00');
    await openTab(device.page, 'Balances');
    await expectBalances(device.page, expected);
  }
});
