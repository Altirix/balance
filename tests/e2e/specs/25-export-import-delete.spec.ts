import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  activityEntry,
  addDays,
  addExpense,
  downloadFile,
  expectBalances,
  fillForeignExpense,
  londonToday,
  openExport,
  openTab,
  pill,
  readBalances,
  saveExpense,
  shownLink,
  startFlat,
  syncByReload,
  chooseOption,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

const SPLITWISE = resolve(import.meta.dirname, '../../fixtures/splitwise/payments.csv');

const sum = (balances: Record<string, number>) =>
  Object.values(balances).reduce((n, v) => n + v, 0);

test('export CSV and JSON, import and undo a Splitwise file, restore into a new group, delete the source', async ({
  newDevice,
  watch,
  apiUrl,
  seedRates,
}) => {
  // The server holds the rates of today, so a EUR expense gets a final provider rate, and a
  // restore on the same server passes the server check of provider rates.
  const today = londonToday();
  await seedRates({
    [addDays(today, -1)]: { GBP: '0.8571', USD: '1.0850' },
    [today]: { GBP: '0.8600', USD: '1.0900' },
  });
  const { a, b, link } = await startFlat(newDevice, watch);
  // Expected here: the 410 answers after the delete.
  watch.allowConsole.push(/Failed to load resource: the server responded with a status of 410/);
  await syncByReload(a.page);
  await syncByReload(b.page);

  // A group with expenses, a payment, and a foreign currency expense.
  await openTab(a.page, 'Expenses');
  await addExpense(a.page, { title: 'Groceries', amount: '48.00', paidBy: 'Ana' });
  await addExpense(a.page, { title: '=Pizza night', amount: '30.00', paidBy: 'Ben' });
  await fillForeignExpense(a.page, { title: 'Hotel', amount: '40.00', currency: 'EUR' });
  await expect(a.page.getByText(/^1 GBP = 1\.1628 EUR · .* rate$/)).toBeVisible();
  await saveExpense(a.page, 'Hotel');
  await expect(pill(a.page)).toHaveText('Synced');

  // Ben pays part of what he owes Ana.
  await syncByReload(b.page);
  await openTab(b.page, 'Balances');
  await b.page.getByRole('link', { name: /^Pay Ana / }).click();
  await expect(b.page.getByRole('heading', { level: 1, name: 'Settle up' })).toBeVisible();
  await b.page.getByLabel('Amount to pay').fill('5.00');
  await b.page.getByRole('button', { name: 'Mark as paid' }).click();
  await expect(b.page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
  await expect(pill(b.page)).toHaveText('Synced');

  await syncByReload(a.page);
  await openTab(a.page, 'Balances');
  await expect.poll(async () => Object.keys(await readBalances(a.page)).length).toBe(3);
  const source = await readBalances(a.page);
  expect(sum(source)).toBe(0);

  // Export: CSV holds the foreign expense and the payment, JSON holds the full log.
  await openExport(a.page);
  const csv = await downloadFile(a.page, 'Download expenses and payments');
  expect(csv.text).toContain("'=Pizza night");
  expect(csv.text).toContain('Hotel');
  expect(csv.text).toContain('EUR');
  expect(csv.text).toContain('5.00');
  expect(csv.text).not.toContain(link.token);
  const json = await downloadFile(a.page, 'Download without photos');
  expect(json.text).not.toContain(link.token);
  const copy = JSON.parse(json.text) as {
    events: { type: string; payload: { currency?: string } }[];
  };
  expect(copy.events.some((e) => e.type === 'settlement.created')).toBe(true);
  expect(
    copy.events.some((e) => e.type === 'expense.created' && e.payload.currency === 'EUR'),
  ).toBe(true);

  // Import a Splitwise file and undo it: the balances come back to the source balances.
  await a.page.getByRole('link', { name: 'Import from another app' }).click();
  await a.page.getByLabel('File', { exact: true }).setInputFiles({
    name: 'payments.csv',
    mimeType: 'text/csv',
    buffer: await readFile(SPLITWISE),
  });
  await expect(a.page.getByRole('heading', { name: 'Match the members' })).toBeVisible();
  await chooseOption(a.page.getByLabel('Match for Cleo'), 'Chloe');
  await a.page.getByRole('button', { name: 'Next' }).click();
  // The repeat bills step: nothing in this file comes back each month.
  await expect(a.page.getByRole('heading', { name: 'Repeat bills' })).toBeVisible();
  await expect(a.page.getByRole('button', { name: 'Next' })).toBeEnabled();
  await a.page.getByRole('button', { name: 'Next' }).click();
  await expect(a.page.getByText('The check passed. The balances match the file.')).toBeVisible();
  await a.page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(a.page.getByRole('heading', { name: 'Import finished' })).toBeVisible();
  await openTab(a.page, 'Balances');
  await expectBalances(a.page, {
    Ana: (source.Ana ?? 0) + 13000,
    Ben: (source.Ben ?? 0) + 5000,
    Chloe: (source.Chloe ?? 0) - 18000,
  });
  await openTab(a.page, 'Activity');
  await activityEntry(a.page, /^You imported .+ from Splitwise$/).click();
  await a.page.getByRole('button', { name: /^Undo import/ }).click();
  const dialog = a.page.getByRole('dialog', { name: 'Undo this import?' });
  await dialog.getByRole('button', { name: 'Undo import' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(pill(a.page)).toHaveText('Synced');
  await openTab(a.page, 'Balances');
  await expectBalances(a.page, source);

  // Restore the JSON copy into a new group on a third phone.
  const c = await newDevice('C');
  await c.page.goto('/');
  await c.page.getByRole('link', { name: 'Restore from a file' }).click();
  await c.page.getByLabel('File', { exact: true }).setInputFiles({
    name: json.name,
    mimeType: 'application/json',
    buffer: Buffer.from(json.text, 'utf8'),
  });
  await expect(c.page.getByRole('heading', { name: 'In the file' })).toBeVisible();
  await c.page.getByRole('button', { name: 'Make a new group' }).click();
  await expect(c.page.getByRole('heading', { name: 'Group created' })).toBeVisible();
  const restoredLink = await shownLink(c.page);
  watch.secrets.add(
    new URLSearchParams(new URL(restoredLink).hash.slice(1)).get('t') ?? restoredLink,
  );
  expect(restoredLink).not.toBe(link.url);
  await c.page.getByRole('button', { name: 'Continue to group' }).click();
  await c.page.getByRole('button', { name: /^Ana, member since/ }).click();
  await expect(c.page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
  // The restored group has the balances of the source group.
  await expectBalances(c.page, source);

  // A deletes the source group. B, online in it, lands on the deleted screen.
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Settings and privacy' }).click();
  await a.page.getByRole('button', { name: /^Delete group/ }).click();
  const confirm = a.page.getByRole('alertdialog');
  await confirm.getByLabel('Group name').fill('Flat 12');
  await confirm.getByRole('button', { name: 'Delete for everyone' }).click();
  await expect(a.page.getByRole('heading', { name: 'This group was deleted' })).toBeVisible();
  const gone = await fetch(`${apiUrl}/v1/groups/${link.groupId}/events?after=0`, {
    headers: { Authorization: `Bearer ${link.token}` },
  });
  expect(gone.status).toBe(410);
  await expect(b.page.getByRole('heading', { name: 'This group was deleted' })).toBeVisible();

  // The restored group is a separate group: it still works after the source is gone.
  await openTab(c.page, 'Expenses');
  await addExpense(c.page, { title: 'After the delete', amount: '9.00', paidBy: 'Ana' });
  await expect(pill(c.page)).toHaveText('Synced');
  await syncByReload(c.page);
  await openTab(c.page, 'Balances');
  // The restored balances load after the tab opens, so wait for them.
  await expect.poll(async () => (await readBalances(c.page)).Ana).toBe((source.Ana ?? 0) + 600);
  expect(sum(await readBalances(c.page))).toBe(0);
});
