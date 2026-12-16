import {
  addExpense,
  expectBalances,
  openTab,
  serverLog,
  startFlat,
  syncByReload,
  transferCount,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

test('an online expense reaches the other device and balances match', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);

  await a.page.getByRole('link', { name: 'Expenses' }).click();
  await addExpense(a.page, { title: 'Groceries', amount: '48.00', paidBy: 'Ana' });
  // The equal split is the default among the three members.
  await a.page.getByRole('link', { name: /^Groceries, / }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible();
  await expect(a.page.getByRole('list').filter({ hasText: 'Chloe' })).toContainText('£ 16.00');
  await openTab(a.page, 'Balances');
  await expect(a.page.getByRole('status', { name: 'Sync status' })).toHaveText('Synced');

  // B pulls on start (reload) and sees the expense.
  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await expect(b.page.getByRole('link', { name: /^Groceries, £\s48\.00, / })).toBeVisible();

  const expected = { Ana: 3200, Ben: -1600, Chloe: -1600 };
  await openTab(b.page, 'Balances');
  await expectBalances(b.page, expected);
  await openTab(a.page, 'Balances');
  await expectBalances(a.page, expected);
  expect(await transferCount(a.page)).toBe(2);
  expect(await transferCount(b.page)).toBe(2);

  const events = await serverLog(apiUrl, link);
  expect(events.filter((e) => e.type === 'expense.created')).toHaveLength(1);
});
