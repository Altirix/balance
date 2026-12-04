import type { Page } from '@playwright/test';
import {
  addExpense,
  expenseRow,
  openTab,
  pill,
  serverLog,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** Opens "Lunch" from the Expenses tab, changes the amount, and saves. */
async function editAmount(page: Page, amount: string): Promise<void> {
  await openTab(page, 'Expenses');
  await expenseRow(page, 'Lunch').click();
  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByLabel('Amount', { exact: true }).fill(amount);
  await page.getByRole('button', { name: 'Save expense' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Lunch' })).toBeVisible();
}

test('two offline edits of one amount end with the later change and a conflict notice', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  await openTab(a.page, 'Expenses');
  await addExpense(a.page, { title: 'Lunch', amount: '30.00', paidBy: 'Ana' });
  await expect(pill(a.page)).toHaveText('Synced');
  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await expect(expenseRow(b.page, 'Lunch')).toContainText('£30.00');

  // Both phones lose the signal and change the same amount from the same version.
  await a.context.setOffline(true);
  await b.context.setOffline(true);
  await editAmount(a.page, '40.00');
  await editAmount(b.page, '50.00');

  // A reaches the server first, then B. The later server sequence wins.
  await a.context.setOffline(false);
  await expect(pill(a.page)).toHaveText('Synced');
  await expect
    .poll(async () => (await serverLog(apiUrl, link)).filter((e) => e.type === 'expense.updated'))
    .toHaveLength(1);
  await b.context.setOffline(false);
  await expect(pill(b.page)).toHaveText('Synced');
  const updates = (await serverLog(apiUrl, link)).filter((e) => e.type === 'expense.updated');
  expect(updates).toHaveLength(2);

  // B made the later change: its version is shown, with a notice.
  const noticeB = b.page.getByRole('region', { name: 'Sync notices' });
  await expect(noticeB).toContainText('Lunch');
  await expect(noticeB).toContainText('Your version is now shown');
  await noticeB.getByRole('button', { name: 'OK' }).click();
  await expect(noticeB).toHaveCount(0);

  // A pulls B's change: it shows the later amount and a notice too.
  await syncByReload(a.page);
  const noticeA = a.page.getByRole('region', { name: 'Sync notices' });
  await expect(noticeA).toContainText('Their version is now shown');

  for (const device of [a, b]) {
    await openTab(device.page, 'Expenses');
    await expect(expenseRow(device.page, 'Lunch')).toContainText('£50.00');
  }
  // Nothing was lost: the activity log keeps both edits.
  await openTab(a.page, 'Activity');
  await expect(a.page.getByText('Changed on two devices. The later change won.')).toBeVisible();
});
