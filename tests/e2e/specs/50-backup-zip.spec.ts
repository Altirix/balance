import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import {
  expenseRow,
  openExport,
  openTab,
  parseLink,
  pill,
  readBalances,
  serverLog,
  shownLink,
  startExpense,
  startFlat,
  expectBalances,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { installImageFixtures } from '../support/image-fixtures.ts';

/** A made-up photo, drawn inside the page. */
async function makePhoto(page: Page): Promise<Buffer> {
  await page.evaluate(installImageFixtures);
  const bytes = await page.evaluate(async () => {
    const data = await window.imageFixtures.jpeg({ width: 800, height: 600, orientation: 1 });
    return Array.from(data);
  });
  return Buffer.from(bytes);
}

async function downloadZip(page: Page): Promise<{ name: string; bytes: Buffer }> {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download with photos' }).click(),
  ]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

test('a backup ZIP holds the photo, and a restore from it brings the photo back', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, link } = await startFlat(newDevice, watch);
  await openTab(a.page, 'Expenses');
  await startExpense(a.page, 'Dinner', '45.00');
  await a.page.getByTestId('photo-file-input').setInputFiles({
    name: 'receipt.jpg',
    mimeType: 'image/jpeg',
    buffer: await makePhoto(a.page),
  });
  await expect(a.page.getByRole('button', { name: 'Open photo 1 of 1' })).toBeVisible();
  await a.page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  await expect(pill(a.page)).toHaveText('Synced');
  await expect
    .poll(async () => (await serverLog(apiUrl, link)).some((e) => e.type === 'attachment.added'))
    .toBe(true);
  await openTab(a.page, 'Balances');
  const before = await readBalances(a.page);

  // The ZIP: the JSON copy and the photo file, whose hash is the one of its event.
  await openExport(a.page);
  const zip = await downloadZip(a.page);
  expect(zip.name).toMatch(/^flat-12-backup-\d{4}-\d{2}-\d{2}\.zip$/);
  const entries = unzipSync(new Uint8Array(zip.bytes));
  const json = JSON.parse(strFromU8(entries['balance.json'] as Uint8Array)) as {
    attachments: { mode: string };
    events: { type: string; entity_id: string; payload: { sha256?: string } }[];
  };
  expect(json.attachments.mode).toBe('files');
  const added = json.events.find((e) => e.type === 'attachment.added');
  const photo = entries[`files/${added?.entity_id}.webp`] as Uint8Array;
  expect(createHash('sha256').update(photo).digest('hex')).toBe(added?.payload.sha256);
  expect(strFromU8(entries['balance.json'] as Uint8Array)).not.toContain(link.token);

  // Restore the ZIP into a new group.
  await a.page.getByRole('link', { name: 'Restore a backup' }).click();
  await a.page.getByLabel('File', { exact: true }).setInputFiles({
    name: zip.name,
    mimeType: 'application/zip',
    buffer: zip.bytes,
  });
  await expect(a.page.getByText('1 photo will be restored.')).toBeVisible();
  await a.page.getByRole('button', { name: 'Make a new group' }).click();
  await expect(a.page.getByRole('heading', { name: 'Group created' })).toBeVisible();
  const shown = await shownLink(a.page);
  watch.secrets.add(new URLSearchParams(new URL(shown).hash.slice(1)).get('t') ?? shown);

  // The new group holds the photo on the server, under a new ID.
  const restored = parseLink(shown);
  const log = await serverLog(apiUrl, restored);
  const back = log.filter((e) => e.type === 'attachment.added');
  expect(back).toHaveLength(1);
  expect(back[0]?.entity_id).not.toBe(added?.entity_id);
  expect(back[0]?.payload['sha256']).toBe(added?.payload.sha256);

  await a.page.getByRole('button', { name: 'Continue to group' }).click();
  await a.page.getByRole('button', { name: /^Ana, member since/ }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
  await expectBalances(a.page, before);
  await openTab(a.page, 'Expenses');
  await expenseRow(a.page, 'Dinner').click();
  const img = a.page.getByRole('button', { name: 'Open photo 1 of 1' }).locator('img');
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
    .toBe(true);
});
