import type { Page } from '@playwright/test';
import {
  addExpense,
  memberNames,
  openTab,
  pill,
  readBalances,
  serverLog,
  startFlat,
  syncByReload,
  goOffline,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

async function openMembers(page: Page): Promise<void> {
  await openTab(page, 'More');
  await page.getByRole('link', { name: 'Members' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Members' })).toBeVisible();
}

/** Names in the "Paid by" picker of a new expense. */
async function pickerNames(page: Page): Promise<string[]> {
  await openTab(page, 'Expenses');
  return memberNames(page);
}

test('A archives a member while offline, B sees it, pickers hide them, and restore works', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);

  // Chloe owes a share of one expense, so she has a balance to keep.
  await openTab(a.page, 'Expenses');
  await addExpense(a.page, { title: 'Groceries', amount: '30.00', paidBy: 'Ana' });
  await expect(pill(a.page)).toHaveText('Synced');
  await syncByReload(b.page);
  await openTab(b.page, 'Balances');
  const before = await readBalances(b.page);
  expect(before.Chloe).toBe(-1000);
  expect(await pickerNames(a.page)).toEqual(['Ana', 'Ben', 'Chloe']);

  // A archives Chloe with no network. The confirm sheet says what happens.
  await goOffline(a.page);
  await openMembers(a.page);
  await a.page.getByRole('button', { name: 'Manage Chloe' }).click();
  await a.page.getByRole('button', { name: 'Archive member' }).click();
  const sheet = a.page.getByRole('alertdialog', { name: 'Archive this member?' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText('They keep their balance and their history.')).toBeVisible();
  await expect(sheet.getByText('Chloe still owes £ 10.00. The balance stays.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Archive member' }).click();
  await expect(a.page.getByText('Chloe was archived.')).toBeVisible();
  const archivedA = a.page.getByRole('list', { name: 'Archived members' });
  await expect(archivedA).toContainText('Chloe');
  await expect(a.page.getByRole('list', { name: 'Members of this group' })).not.toContainText(
    'Chloe',
  );
  expect(await pickerNames(a.page)).toEqual(['Ana', 'Ben']);

  // Back online: the event reaches the server, then B.
  await a.context.setOffline(false);
  await expect(pill(a.page)).toHaveText('Synced');
  await expect
    .poll(async () => (await serverLog(apiUrl, link)).filter((e) => e.type === 'member.archived'))
    .toHaveLength(1);
  await syncByReload(b.page);
  expect(await pickerNames(b.page)).toEqual(['Ana', 'Ben']);
  await openMembers(b.page);
  await expect(b.page.getByRole('list', { name: 'Archived members' })).toContainText('Chloe');

  // The balance and the history stay.
  await openTab(b.page, 'Balances');
  await expect.poll(() => readBalances(b.page)).toEqual(before);
  await openTab(b.page, 'Activity');
  await expect(b.page.getByText('Ana archived Chloe')).toBeVisible();

  // B restores Chloe from the Archived list. A sees her again after a sync.
  await openMembers(b.page);
  await b.page.getByRole('button', { name: 'Restore Chloe' }).click();
  await expect(b.page.getByText('Chloe was restored.')).toBeVisible();
  await expect(b.page.getByRole('list', { name: 'Archived members' })).toHaveCount(0);
  expect(await pickerNames(b.page)).toEqual(['Ana', 'Ben', 'Chloe']);
  await expect(pill(b.page)).toHaveText('Synced');
  await syncByReload(a.page);
  expect(await pickerNames(a.page)).toEqual(['Ana', 'Ben', 'Chloe']);
  await openMembers(a.page);
  await expect(a.page.getByRole('list', { name: 'Archived members' })).toHaveCount(0);
  await openTab(a.page, 'Activity');
  await expect(a.page.getByText('Ben restored Chloe')).toBeVisible();
  expect((await serverLog(apiUrl, link)).filter((e) => e.type === 'member.restored')).toHaveLength(
    1,
  );
});
