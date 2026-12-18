import {
  activityEntry,
  addExpense,
  downloadFile as download,
  expectBalances,
  expenseRow,
  openExport,
  openTab,
  pill,
  readBalances,
  startFlat,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

test('CSV download, then a JSON copy replaces the group data, and Activity undoes it', async ({
  newDevice,
  watch,
}) => {
  const { a, link } = await startFlat(newDevice, watch);

  await openTab(a.page, 'Expenses');
  await addExpense(a.page, { title: '=Pizza night', amount: '30.00', paidBy: 'Ana' });
  await addExpense(a.page, { title: 'Taxi', amount: '12.50', paidBy: 'Ben' });
  await openTab(a.page, 'Balances');
  await expect.poll(async () => Object.keys(await readBalances(a.page)).length).toBe(3);
  const before = await readBalances(a.page);
  expect(Object.keys(before).sort()).toEqual(['Ana', 'Ben', 'Chloe']);

  await openExport(a.page);

  // CSV: BOM, CRLF, an apostrophe before the formula, plain decimal amounts.
  const csv = await download(a.page, 'Download expenses and payments');
  expect(csv.name).toMatch(/^flat-12-expenses-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(csv.text.startsWith('﻿')).toBe(true);
  expect(csv.text).toContain('\r\n');
  expect(csv.text).toContain("'=Pizza night");
  expect(csv.text).toContain('30.00');
  expect(csv.text).toContain('12.50');
  expect(csv.text).not.toContain(link.token);

  const balancesCsv = await download(a.page, 'Download balances');
  expect(balancesCsv.text).toContain('Chloe');

  // The photos note is shown before the JSON download.
  await expect(a.page.getByText('JSON: photo details only')).toBeVisible();
  const json = await download(a.page, 'Download without photos');
  expect(json.name).toMatch(/^flat-12-copy-\d{4}-\d{2}-\d{2}\.json$/);
  expect(json.text).not.toContain(link.token);
  const parsed = JSON.parse(json.text) as { format: string; events: unknown[] };
  expect(parsed.format).toBe('balance-export');
  expect(parsed.events.length).toBeGreaterThanOrEqual(6);

  // A later expense, then the backup replaces the group's data on the same phone.
  await openTab(a.page, 'Expenses');
  await addExpense(a.page, { title: 'Late snack', amount: '9.00', paidBy: 'Chloe' });
  await openExport(a.page);
  // The row opens the file picker; the backup goes straight to matching the members.
  await a.page.getByLabel('Restore a backup', { exact: true }).setInputFiles({
    name: json.name,
    mimeType: 'application/json',
    buffer: Buffer.from(json.text, 'utf8'),
  });
  await expect(a.page.getByRole('heading', { level: 1, name: 'Restore a backup' })).toBeVisible();
  await expect(a.page.getByText('Step 1 of 2 · Balance backup')).toBeVisible();
  await expect(a.page.getByRole('heading', { name: 'Match the members' })).toBeVisible();
  await a.page.getByRole('button', { name: 'Next' }).click();
  await expect(a.page.getByRole('heading', { name: 'Replaced in Flat 12' })).toBeVisible();
  await a.page.getByRole('button', { name: 'Replace Flat 12’s data' }).click();
  const confirm = a.page.getByRole('alertdialog', { name: 'Replace Flat 12’s data?' });
  await confirm.getByRole('button', { name: 'Replace for everyone' }).click();
  await expect(a.page.getByRole('heading', { name: 'Backup restored' })).toBeVisible();
  await expect(pill(a.page)).toHaveText('Synced');
  await openTab(a.page, 'Balances');
  await expectBalances(a.page, before);

  // Undo in Activity brings the group's own data back, the later expense with it.
  await openTab(a.page, 'Activity');
  const row = activityEntry(a.page, /^You restored a backup/);
  await expect(row).toHaveCount(1);
  await row.click();
  await a.page.getByRole('button', { name: /^Undo restore/ }).click();
  const dialog = a.page.getByRole('dialog', { name: 'Undo this restore?' });
  await dialog.getByRole('button', { name: 'Undo restore' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(pill(a.page)).toHaveText('Synced');
  await openTab(a.page, 'Expenses');
  await expect(expenseRow(a.page, 'Late snack')).toBeVisible();
  await expect(expenseRow(a.page, 'Taxi')).toHaveCount(1);
});
