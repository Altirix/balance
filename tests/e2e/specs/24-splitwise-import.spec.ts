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
} from '../support/app.ts';

const FIXTURE = resolve(import.meta.dirname, '../../fixtures/splitwise/payments.csv');

test('phone A imports a Splitwise file, phone B sees the balances of the file, and A undoes it', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  const buffer = await readFile(FIXTURE);

  // Step 1: the entry is in Settings. Choose the file.
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Settings and privacy' }).click();
  await a.page.getByRole('link', { name: 'Import from another app' }).click();
  await expect(
    a.page.getByRole('heading', { level: 1, name: 'Import from another app' }),
  ).toBeVisible();
  await a.page.getByLabel('File', { exact: true }).setInputFiles({
    name: 'payments.csv',
    mimeType: 'text/csv',
    buffer,
  });

  // Step 2: Ana and Ben match by name. Cleo is mapped to the existing member Chloe.
  await expect(a.page.getByRole('heading', { name: 'Match the members' })).toBeVisible();
  await expect(a.page.getByLabel('Match for Ana')).toHaveValue(/^member:/);
  await a.page.getByLabel('Match for Cleo').selectOption({ label: 'Chloe' });
  await a.page.getByRole('button', { name: 'Next' }).click();
  // The repeat bills step: nothing in this file comes back each month.
  await expect(a.page.getByRole('heading', { name: 'Repeat bills' })).toBeVisible();
  await expect(a.page.getByRole('button', { name: 'Next' })).toBeEnabled();
  await a.page.getByRole('button', { name: 'Next' }).click();

  // Step 4: the preview. The total row of the file matches, and the mark has words.
  await expect(a.page.getByText('The check passed. The balances match the file.')).toBeVisible();
  const balances = a.page.getByRole('list', { name: 'Balances in GBP', exact: true });
  await expect(balances.getByRole('listitem').filter({ hasText: 'Ana' })).toContainText(
    '+£ 130.00',
  );
  await expect(balances.getByRole('listitem').filter({ hasText: 'Cleo' })).toContainText(
    '−£ 180.00',
  );
  await expect(balances.getByText('Matches')).toHaveCount(3);

  // Step 5 and 6: import. The done screen shows after the commit event is accepted.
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

  const imported = { Ana: 13000, Ben: 5000, Chloe: -18000 };
  await openTab(a.page, 'Balances');
  await expectBalances(a.page, imported);

  // Phone B pulls the batch and shows the same balances.
  await syncByReload(b.page);
  await openTab(b.page, 'Balances');
  await expectBalances(b.page, imported);

  // Phone A undoes the whole import from the activity log, as one row.
  await openTab(a.page, 'Activity');
  const row = activityEntry(a.page, /^You imported .+ from Splitwise$/);
  await expect(row).toHaveCount(1);
  await row.click();
  await a.page.getByRole('button', { name: /^Undo import/ }).click();
  const dialog = a.page.getByRole('dialog', { name: 'Undo this import?' });
  await dialog.getByRole('button', { name: 'Undo import' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(pill(a.page)).toHaveText('Synced');

  await syncByReload(b.page);
  for (const device of [a, b]) {
    await openTab(device.page, 'Balances');
    await expect(device.page.getByText(/imported .+ from Splitwise/)).toHaveCount(0);
  }
  // With no expenses left, Balances lists everyone at £ 0.00 (board NewGroup).
  const zero = { Ana: 0, Ben: 0, Chloe: 0 };
  await expectBalances(a.page, zero);
  await expectBalances(b.page, zero);
});
