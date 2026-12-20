import {
  addExpense,
  expectBalances,
  openTab,
  pill,
  readTransfers,
  startFlat,
  syncByReload,
  transferCount,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

test('a partial settlement lowers the balance on both devices', async ({ newDevice, watch }) => {
  const { a, b } = await startFlat(newDevice, watch);

  await openTab(a.page, 'Expenses');
  await addExpense(a.page, { title: 'Groceries', amount: '48.00', paidBy: 'Ana' });
  await expect(pill(a.page)).toHaveText('Synced');
  await syncByReload(b.page);

  // Ben pays part of the 16.00 he owes Ana.
  await openTab(b.page, 'Balances');
  await expectBalances(b.page, { Ana: 3200, Ben: -1600, Chloe: -1600 });
  await b.page.getByRole('link', { name: /^Pay Ana / }).click();
  await expect(b.page.getByRole('heading', { level: 1, name: 'Settle up' })).toBeVisible();
  await expect(b.page.getByLabel('Amount to pay')).toHaveValue('16.00');
  await b.page.getByLabel('Amount to pay').fill('10.00');
  await expect(b.page.getByText('2 transfers left')).toBeVisible();
  await b.page.getByRole('button', { name: 'Mark as paid' }).click();
  await expect(b.page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
  await expect(pill(b.page)).toHaveText('Synced');

  const expected = { Ana: 2200, Ben: -600, Chloe: -1600 };
  await expectBalances(b.page, expected);
  await syncByReload(a.page);
  await openTab(a.page, 'Balances');
  await expectBalances(a.page, expected);

  for (const device of [a, b]) {
    expect(await transferCount(device.page)).toBe(2);
    await expect
      .poll(async () => (await readTransfers(device.page)).sort())
      .toEqual(['Ben pays Ana £ 6.00', 'Chloe pays Ana £ 16.00']);
    await expect(device.page.getByRole('link', { name: /^Ben paid Ana £.10\.00, / })).toBeVisible();
  }
});
