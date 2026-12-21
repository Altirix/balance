import type { Page } from '@playwright/test';
import {
  addExpense,
  expectBalances,
  expenseRow,
  openTab,
  pill,
  readBalances,
  serverLog,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** Entries of the Activity list that are about expenses, once `count` of them show. */
async function expenseEntries(page: Page, count: number): Promise<string[]> {
  await openTab(page, 'Activity');
  await page.getByRole('searchbox', { name: 'Search activity' }).fill('is:expense');
  const list = page.getByRole('list', { name: 'Activity, newest first' });
  const sentences = list.locator('.activity-row__sentence');
  await expect(sentences).toHaveCount(count);
  return (await sentences.allTextContents()).reverse();
}

test('device B undoes the amount edit of device A from the activity log', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  await openTab(a.page, 'Expenses');
  await addExpense(a.page, { title: 'Lunch', amount: '30.00', paidBy: 'Ana' });

  // A changes the amount from 30.00 to 40.00.
  await expenseRow(a.page, 'Lunch').click();
  await a.page.getByRole('link', { name: 'Edit expense' }).click();
  await a.page.getByLabel('Amount', { exact: true }).fill('40.00');
  await a.page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Lunch' })).toBeVisible();
  await expect(pill(a.page)).toHaveText('Synced');

  // B pulls both versions and sees the new amount.
  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await expect(expenseRow(b.page, 'Lunch')).toContainText('£ 40.00');

  // B opens the log, taps Undo, reads the confirm step, and confirms.
  await openTab(b.page, 'Activity');
  await b.page.getByRole('button', { name: 'Ana edited Lunch' }).click();
  await b.page.getByRole('button', { name: 'Undo this change: Ana edited Lunch' }).click();
  const dialog = b.page.getByRole('dialog', { name: 'Restore the earlier version?' });
  await expect(dialog).toBeVisible();
  const amountRow = dialog.getByRole('row', { name: /^Amount / });
  await expect(amountRow).toContainText('£ 40.00');
  await expect(amountRow).toContainText('£ 30.00');
  await expect(dialog).toContainText('Ana: −£ 6.66');
  await dialog.getByRole('button', { name: 'Undo this change' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(pill(b.page)).toHaveText('Synced');

  // A pulls the rollback.
  await syncByReload(a.page);

  // Both phones show the old amount and the same balances.
  for (const device of [a, b]) {
    await openTab(device.page, 'Expenses');
    await expect(expenseRow(device.page, 'Lunch')).toContainText('£ 30.00');
  }
  await openTab(a.page, 'Balances');
  const onA = await readBalances(a.page);
  await openTab(b.page, 'Balances');
  await expectBalances(b.page, onA);
  expect(onA).toEqual({ Ana: 2000, Ben: -1000, Chloe: -1000 });

  // The log keeps all three entries about Lunch, on both phones, and the server holds them.
  // Each phone says "You" for its own member's changes.
  const expected = new Map([
    [a, ['You added Lunch', 'You edited Lunch', 'Ben restored Lunch to the version from']],
    [b, ['Ana added Lunch', 'Ana edited Lunch', 'You restored Lunch to the version from']],
  ]);
  for (const [device, texts] of expected) {
    const entries = await expenseEntries(device.page, 3);
    texts.forEach((text, i) => expect(entries[i]).toContain(text));
  }
  const types = (await serverLog(apiUrl, link)).map((e) => e.type);
  expect(types.filter((t) => t.startsWith('expense.') || t === 'entity.rolled_back')).toEqual([
    'expense.created',
    'expense.updated',
    'entity.rolled_back',
  ]);
});
