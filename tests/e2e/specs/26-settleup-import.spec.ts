import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '../support/fixtures.ts';
import {
  activityEntry,
  expectBalances,
  openTab,
  pill,
  serverLog,
  startFlat,
  syncByReload,
  chooseOption,
} from '../support/app.ts';

const FIXTURE = resolve(import.meta.dirname, '../../fixtures/settleup/transfers.csv');

test('phone A imports a Settle Up file, phone B sees the balances, and A undoes it', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  const buffer = await readFile(FIXTURE);

  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Settings and privacy' }).click();
  await a.page.getByRole('link', { name: 'Import from another app' }).click();
  await expect(
    a.page.getByRole('heading', { level: 1, name: 'Import from another app' }),
  ).toBeVisible();
  // The file step warns that the Settle Up format was not checked against a real export.
  await expect(a.page.getByText(/Settle Up format has not been checked/)).toBeVisible();
  await a.page.getByLabel('File', { exact: true }).setInputFiles({
    name: 'transfers.csv',
    mimeType: 'text/csv',
    buffer,
  });

  // The app is detected from the header. Cleo is mapped to the existing member Chloe.
  await expect(a.page.getByRole('heading', { name: 'Match the members' })).toBeVisible();
  await expect(a.page.getByText('Step 2 of 4 · Settle Up file')).toBeVisible();
  await chooseOption(a.page.getByLabel('Match for Cleo'), 'Chloe');
  await a.page.getByRole('button', { name: 'Next' }).click();
  // The repeat bills step: nothing in this file comes back each month.
  await expect(a.page.getByRole('heading', { name: 'Repeat bills' })).toBeVisible();
  await expect(a.page.getByRole('button', { name: 'Next' })).toBeEnabled();
  await a.page.getByRole('button', { name: 'Next' }).click();

  // The file has no total row: the check compares the sum of the file's rows.
  await expect(a.page.getByText('The check passed. The balances match the file.')).toBeVisible();
  const balances = a.page.getByRole('list', { name: 'Balances in GBP', exact: true });
  const ana = balances.getByRole('listitem').filter({ hasText: 'Ana' });
  await expect(ana).toContainText('File rows +£ 2.00');
  await expect(ana).toContainText('+£ 2.00');
  await expect(balances.getByText('Matches')).toHaveCount(3);

  await a.page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(a.page.getByRole('heading', { name: 'Import finished' })).toBeVisible();
  const log = await serverLog(apiUrl, link);
  // The file's rows predate the flat, so the commit is followed only by the members' join
  // dates moving back to their first imported row.
  const commitAt = log.findLastIndex((e) => e.type === 'import.committed');
  expect(commitAt).toBeGreaterThan(-1);
  expect(new Set(log.slice(commitAt + 1).map((e) => e.type))).toEqual(
    new Set(['member.period_changed']),
  );

  const imported = { Ana: 200, Ben: -100, Chloe: -100 };
  await openTab(a.page, 'Balances');
  await expectBalances(a.page, imported);

  await syncByReload(b.page);
  await openTab(b.page, 'Balances');
  await expectBalances(b.page, imported);

  // Undo from the activity log, as one row, and both phones are back to zero.
  await openTab(a.page, 'Activity');
  const row = activityEntry(a.page, /^You imported .+ from Settle Up$/);
  await expect(row).toHaveCount(1);
  await row.click();
  await a.page.getByRole('button', { name: /^Undo import/ }).click();
  const dialog = a.page.getByRole('dialog', { name: 'Undo this import?' });
  await dialog.getByRole('button', { name: 'Undo import' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(pill(a.page)).toHaveText('Synced');

  await syncByReload(b.page);
  // With no expenses left, Balances lists everyone at £ 0.00 (board NewGroup).
  await openTab(a.page, 'Balances');
  const zero = { Ana: 0, Ben: 0, Chloe: 0 };
  await expectBalances(a.page, zero);
  await expectBalances(b.page, zero);
});
