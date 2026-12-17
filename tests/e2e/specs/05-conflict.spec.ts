import type { Page } from '@playwright/test';
import {
  expenseRows,
  addExpense,
  expenseRow,
  openTab,
  pill,
  readBalances,
  serverLog,
  startFlat,
  syncByReload,
  type Flat,
  goOffline,
} from '../support/app.ts';
import type { Device } from '../support/fixtures.ts';
import { expect, test } from '../support/fixtures.ts';

/** Opens "Lunch" from the Expenses tab, changes the given fields, and saves. */
async function editLunch(page: Page, change: { amount?: string; title?: string }): Promise<void> {
  await openTab(page, 'Expenses');
  await expenseRow(page, 'Lunch').click();
  await page.getByRole('link', { name: 'Edit expense' }).click();
  if (change.amount !== undefined) {
    await page.getByLabel('Amount', { exact: true }).fill(change.amount);
  }
  if (change.title !== undefined) await page.getByLabel('Description').fill(change.title);
  await page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: change.title ?? 'Lunch' }),
  ).toBeVisible();
}

/** "See both versions" on the conflict notice: the Both versions sheet (board ExpenseDetailConflictBoth). */
async function bothVersions(page: Page) {
  await notices(page).getByRole('button', { name: 'See both versions' }).first().click();
  return page.getByRole('dialog', { name: 'Both versions' });
}

/** Opens "Lunch" and deletes it with the confirm step. */
async function deleteLunch(page: Page): Promise<void> {
  await openTab(page, 'Expenses');
  await expenseRow(page, 'Lunch').click();
  await page.getByRole('button', { name: 'Delete expense' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
}

/** Labels of every row of the Expenses list: "Title, amount, date". */
async function expenseList(page: Page): Promise<string[]> {
  await openTab(page, 'Expenses');
  return expenseRows(page).evaluateAll((rows) =>
    rows.map((r) => r.getAttribute('aria-label') ?? ''),
  );
}

/** Both phones sync, then show the same list and the same balances, which sum to 0. */
async function expectConverged(flat: Flat): Promise<void> {
  for (const device of [flat.a, flat.b]) await syncByReload(device.page);
  // Wait for A to render before reading it, so an empty list or table cannot match an empty one.
  await expect.poll(() => expenseList(flat.a.page)).not.toEqual([]);
  const listA = await expenseList(flat.a.page);
  await expect.poll(() => expenseList(flat.b.page)).toEqual(listA);
  await openTab(flat.a.page, 'Balances');
  await openTab(flat.b.page, 'Balances');
  await expect.poll(() => readBalances(flat.a.page)).not.toEqual({});
  const balances = await readBalances(flat.a.page);
  await expect.poll(() => readBalances(flat.b.page)).toEqual(balances);
  expect(Object.values(balances).reduce((x, y) => x + y, 0)).toBe(0);
}

/** A shared "Lunch" of £ 30.00 paid by Ana, seen by both phones, then both phones offline. */
async function lunchThenOffline(flat: Flat): Promise<void> {
  await openTab(flat.a.page, 'Expenses');
  await addExpense(flat.a.page, { title: 'Lunch', amount: '30.00', paidBy: 'Ana' });
  await expect(pill(flat.a.page)).toHaveText('Synced');
  await syncByReload(flat.b.page);
  await openTab(flat.b.page, 'Expenses');
  await expect(expenseRow(flat.b.page, 'Lunch')).toContainText('£ 30.00');
  await goOffline(flat.a.page);
  await goOffline(flat.b.page);
}

/** Brings one phone online and waits until its changes are on the server. */
async function reconnect(device: Device): Promise<void> {
  await device.context.setOffline(false);
  await expect(pill(device.page)).toHaveText('Synced');
}

function notices(page: Page) {
  return page.getByRole('region', { name: 'Sync notices' });
}

test('same field: the later change wins; the replaced phone sees both versions and restores its own', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const flat = await startFlat(newDevice, watch);
  const { a, b, link } = flat;
  await lunchThenOffline(flat);
  await editLunch(a.page, { amount: '40.00' });
  await editLunch(b.page, { amount: '50.00' });

  // A reaches the server first, then B. The later server sequence wins.
  await reconnect(a);
  await expect
    .poll(async () => (await serverLog(apiUrl, link)).filter((e) => e.type === 'expense.updated'))
    .toHaveLength(1);
  await reconnect(b);
  expect((await serverLog(apiUrl, link)).filter((e) => e.type === 'expense.updated')).toHaveLength(
    2,
  );

  // B's change won: a short notice, both versions on request.
  const onB = notices(b.page);
  // On the expense's own page the notice says "this" (board ExpenseDetailConflict).
  await expect(onB).toContainText('Ana also changed this');
  await expect(onB).toContainText('Your version is now shown.');
  const both = await bothVersions(b.page);
  await expect(both.getByRole('row', { name: /^Amount / })).toContainText('£ 40.00');
  await both.getByRole('button', { name: 'Close' }).click();
  await onB.getByRole('button', { name: /^OK/ }).click();
  await expect(onB).toHaveCount(0);

  // A's change was replaced: the notice shows exactly what was lost, with both versions.
  await syncByReload(a.page);
  const onA = notices(a.page);
  await expect(onA).toContainText('Ben changed this after you');
  await expect(onA).toContainText('Their version is now shown.');
  await expectBothPhones(flat, '£ 50.00');
  const bothOnA = await bothVersions(a.page);
  const row = bothOnA.getByRole('row', { name: /^Amount / });
  await expect(row).toContainText('£ 50.00');
  await expect(row).toContainText('£ 40.00');

  // A restores its version ("Use mine"). It syncs to B, and it is not a new conflict.
  await bothOnA.getByRole('button', { name: 'Use my version of Lunch' }).click();
  const dialog = a.page.getByRole('dialog', { name: 'Restore the earlier version?' });
  await dialog.getByRole('button', { name: 'Restore other version' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(onA).toHaveCount(0);
  await expect(pill(a.page)).toHaveText('Synced');
  await expectBothPhones(flat, '£ 40.00');
  await expectConverged(flat);
  await expect(notices(b.page)).toHaveCount(0);

  // Nothing was duplicated: one expense, two edits, one rollback.
  const log = await serverLog(apiUrl, link);
  expect(log.filter((e) => e.type === 'expense.created')).toHaveLength(1);
  expect(log.filter((e) => e.type === 'entity.rolled_back')).toHaveLength(1);
  expect(new Set(log.map((e) => e.seq)).size).toBe(log.length);
  // The activity log keeps both versions.
  await openTab(a.page, 'Activity');
  await expect(
    a.page.getByText('Edited on two phones at once. Both versions are kept.').first(),
  ).toBeVisible();
});

/** Waits until both phones list Lunch with this amount. */
async function expectBothPhones(flat: Flat, amount: string): Promise<void> {
  for (const device of [flat.a, flat.b]) {
    await openTab(device.page, 'Expenses');
    await expect(expenseRow(device.page, 'Lunch')).toContainText(amount);
  }
}

test('different fields, other order: the whole entry wins; the lost field is shown and kept on request', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const flat = await startFlat(newDevice, watch);
  const { a, b, link } = flat;
  await lunchThenOffline(flat);
  // A renames, B changes the amount. B reaches the server first, A second: A's whole entry wins.
  await editLunch(a.page, { title: 'Brunch' });
  await editLunch(b.page, { amount: '50.00' });
  await reconnect(b);
  await reconnect(a);

  const onA = notices(a.page);
  await expect(onA).toContainText('Ben also changed this');
  await syncByReload(b.page);
  const onB = notices(b.page);
  await expect(onB).toContainText('Ana changed this after you');
  // Only what B changed is lost: the amount and its lines, not the title. Both versions show.
  const both = await bothVersions(b.page);
  await expect(both.getByRole('row', { name: /^Title / })).toHaveCount(0);
  await expect(both.getByRole('row', { name: /^Amount / })).toContainText('£ 30.00');
  await expect(both.getByRole('row', { name: /^Amount / })).toContainText('£ 50.00');
  await both.getByRole('button', { name: 'Keep shown' }).click();
  await expect(onB).toHaveCount(0);
  // The choice stays after a reload, and nothing was sent for it.
  await syncByReload(b.page);
  await expect(notices(b.page)).toHaveCount(0);

  await expectConverged(flat);
  for (const device of [a, b]) {
    await openTab(device.page, 'Expenses');
    await expect(expenseRow(device.page, 'Brunch')).toContainText('£ 30.00');
  }
  const log = await serverLog(apiUrl, link);
  expect(log.filter((e) => e.type === 'expense.updated')).toHaveLength(2);
  expect(log.filter((e) => e.type === 'entity.rolled_back')).toHaveLength(0);
});

test('delete, then an edit arrives: the editor restores the expense with its change', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const flat = await startFlat(newDevice, watch);
  const { a, b, link } = flat;
  await lunchThenOffline(flat);
  await deleteLunch(a.page);
  await editLunch(b.page, { amount: '50.00' });
  await reconnect(a);
  await reconnect(b);

  const onB = notices(b.page);
  await expect(onB).toContainText(
    'Ana deleted Lunch before your change arrived. Your change is saved, but Lunch stays deleted.',
  );
  await syncByReload(a.page);
  await expect(notices(a.page)).toHaveCount(0);
  await onB.getByRole('button', { name: 'Restore Lunch with my change' }).click();
  await expect(onB).toHaveCount(0);
  await expect(pill(b.page)).toHaveText('Synced');
  await expectBothPhones(flat, '£ 50.00');
  await expectConverged(flat);
  const log = await serverLog(apiUrl, link);
  expect(log.filter((e) => e.type === 'expense.restored')).toHaveLength(1);
});

test('an edit, then a delete arrives: the editor lost and restores its version', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const flat = await startFlat(newDevice, watch);
  const { a, b, link } = flat;
  await lunchThenOffline(flat);
  await deleteLunch(a.page);
  await editLunch(b.page, { amount: '50.00' });
  await reconnect(b);
  await reconnect(a);

  await expect(notices(a.page)).toContainText('Ben also changed Lunch');
  await syncByReload(b.page);
  const onB = notices(b.page);
  await expect(onB).toContainText('Ana changed this after you');
  const both = await bothVersions(b.page);
  await expect(both.getByRole('row', { name: /^Status / })).toContainText('Deleted');
  await expect(both.getByRole('row', { name: /^Status / })).toContainText('Active');
  await both.getByRole('button', { name: 'Close' }).click();
  for (const device of [a, b]) {
    await openTab(device.page, 'Expenses');
    await expect(expenseRow(device.page, 'Lunch')).toHaveCount(0);
  }

  await (
    await bothVersions(b.page)
  )
    .getByRole('button', { name: 'Use my version of Lunch' })
    .click();
  const dialog = b.page.getByRole('dialog', { name: 'Restore the earlier version?' });
  await dialog.getByRole('button', { name: 'Restore other version' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(pill(b.page)).toHaveText('Synced');
  await expectBothPhones(flat, '£ 50.00');
  await expectConverged(flat);
  const log = await serverLog(apiUrl, link);
  expect(log.filter((e) => e.type === 'expense.created')).toHaveLength(1);
});
