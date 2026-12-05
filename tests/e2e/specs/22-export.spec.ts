import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { addExpense, expectBalances, openTab, readBalances, startFlat } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** Opens Settings, then the export screen. */
async function openExport(page: Page): Promise<void> {
  await openTab(page, 'More');
  await page.getByRole('link', { name: 'Settings and privacy' }).click();
  await page.getByRole('link', { name: 'Export and import' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Export and import' })).toBeVisible();
}

/** Clicks a download button and returns the file name and text. */
async function download(page: Page, button: string): Promise<{ name: string; text: string }> {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button }).click(),
  ]);
  const path = await file.path();
  return { name: file.suggestedFilename(), text: await readFile(path, 'utf8') };
}

test('CSV download, then a JSON copy restores into a new group with the same balances', async ({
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
  await expect(a.page.getByText(/^Photos are not in the file\./)).toBeVisible();
  const json = await download(a.page, 'Download full copy');
  expect(json.name).toMatch(/^flat-12-copy-\d{4}-\d{2}-\d{2}\.json$/);
  expect(json.text).not.toContain(link.token);
  const parsed = JSON.parse(json.text) as { format: string; events: unknown[] };
  expect(parsed.format).toBe('balance-export');
  expect(parsed.events.length).toBeGreaterThanOrEqual(6);

  // Restore on the same phone: a new group with a new link.
  await a.page.getByRole('link', { name: 'Restore a group' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Restore a group' })).toBeVisible();
  await a.page.getByLabel('File to restore').setInputFiles({
    name: json.name,
    mimeType: 'application/json',
    buffer: Buffer.from(json.text, 'utf8'),
  });
  await expect(a.page.getByRole('heading', { name: 'What the file holds' })).toBeVisible();
  await a.page.getByRole('button', { name: 'Make a new group' }).click();
  await expect(a.page.getByRole('heading', { name: 'Group created' })).toBeVisible();

  const shown = await a.page.getByLabel('Group link').inputValue();
  watch.secrets.add(new URLSearchParams(new URL(shown).hash.slice(1)).get('t') ?? shown);
  expect(shown).not.toBe(link.url);
  expect(shown).not.toContain(link.groupId);

  await a.page.getByRole('button', { name: 'Continue to group' }).click();
  await expect(a.page.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
  await a.page.getByRole('button', { name: /^Ana, member since/ }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Balances' })).toBeVisible();
  await expectBalances(a.page, before);
});
