import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';
import {
  expenseRow,
  openTab,
  pill,
  serverLog,
  startFlat,
  syncByReload,
  goOffline,
  startExpense,
} from '../support/app.ts';
import { becomeOfflineReady } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { installImageFixtures } from '../support/image-fixtures.ts';

/** A real JPEG with GPS, a description, an XMP packet, and a comment, built inside the page. */
async function makePhoto(page: Page): Promise<Buffer> {
  await page.evaluate(installImageFixtures);
  const bytes = await page.evaluate(async () => {
    const data = await window.imageFixtures.jpeg({
      width: 1200,
      height: 900,
      orientation: 1,
      secrets: true,
    });
    return Array.from(data);
  });
  return Buffer.from(bytes);
}

async function addPhotoInput(page: Page, file: Buffer, name = 'receipt.jpg'): Promise<void> {
  await page
    .getByTestId('photo-file-input')
    .setInputFiles({ name, mimeType: 'image/jpeg', buffer: file });
}

async function openExpense(page: Page, title: string): Promise<void> {
  await openTab(page, 'Expenses');
  await expenseRow(page, title).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

const SECRETS = ['Exif', 'GPS', 'Secret Street', 'xmpmeta', 'ICC_PROFILE', 'secret'];

test('a photo added with an expense reaches the other phone, with no metadata and no open door', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  const photo = await makePhoto(a.page);
  expect(photo.includes(Buffer.from('Secret Street'))).toBe(true);

  await openTab(a.page, 'Expenses');
  await startExpense(a.page, 'Dinner', '45.00');
  await addPhotoInput(a.page, photo);
  const thumb = a.page.getByRole('button', { name: 'Open photo 1 of 1' });
  await expect(thumb).toBeVisible();
  const img = thumb.locator('img');
  await expect(img).toHaveAttribute('src', /^blob:/);
  await expect(img).toHaveJSProperty('complete', true);
  await expect(a.page.getByText('Saves with the expense')).toBeVisible();

  await a.page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  await expect(pill(a.page)).toHaveText('Synced');

  // The expense detail on A shows the photo as sent: no state dot, as for a photo from B.
  await openExpense(a.page, 'Dinner');
  await expect(a.page.getByRole('button', { name: 'Open photo 1 of 1' })).toBeVisible();
  await expect(a.page.locator('.photos__dot')).toHaveCount(0);

  // B reads the log, then loads the file on demand.
  await syncByReload(b.page);
  await openExpense(b.page, 'Dinner');
  const bThumb = b.page.getByRole('button', { name: 'Open photo 1 of 1' });
  await expect(bThumb).toBeVisible();
  const bImg = bThumb.locator('img');
  await expect(bImg).toHaveAttribute('src', /^blob:/);
  await expect
    .poll(() => bImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
    .toBe(true);

  await bThumb.click();
  const dialog = b.page.getByRole('dialog', { name: 'Photo' });
  await expect(dialog).toBeVisible();
  // The full photo is drawn in an SVG that zooms in place: its picture decodes.
  const picture = dialog.getByRole('img', { name: 'Photo of the receipt or expense' });
  const full = picture.locator('image');
  await expect
    .poll(() =>
      full.evaluate(async (el) => {
        const picture = Object.assign(new Image(), { src: el.getAttribute('href') ?? '' });
        return picture.decode().then(
          () => picture.naturalWidth > 0,
          () => false,
        );
      }),
    )
    .toBe(true);
  // The mouse wheel zooms in about the pointer, in the sheet itself.
  const fitted = await picture.getAttribute('viewBox');
  await picture.hover();
  await b.page.mouse.wheel(0, -300);
  await expect(picture).not.toHaveAttribute('viewBox', fitted ?? '');
  await b.page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(bThumb).toBeFocused();

  // The server holds the event and a clean file whose hash is the event's hash.
  const log = await serverLog(apiUrl, link);
  const added = log.filter((e) => e.type === 'attachment.added');
  expect(added).toHaveLength(1);
  const payload = added[0]?.payload ?? {};
  expect(payload).toMatchObject({ owner_type: 'expense', mime: 'image/webp' });
  const attachmentId = added[0]?.entity_id ?? '';
  const url = `${apiUrl}/v1/groups/${link.groupId}/attachments/${attachmentId}`;

  const file = await fetch(url, { headers: { Authorization: `Bearer ${link.token}` } });
  expect(file.status).toBe(200);
  expect(file.headers.get('content-type')).toBe('image/webp');
  const bytes = Buffer.from(await file.arrayBuffer());
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(payload['sha256']);
  expect(bytes.length).toBe(payload['bytes']);
  for (const text of SECRETS) expect(bytes.includes(Buffer.from(text)), text).toBe(false);

  // No token, or a wrong one, gets 401. The file is not public.
  expect((await fetch(url)).status).toBe(401);
  expect((await fetch(url, { headers: { Authorization: 'Bearer wrong' } })).status).toBe(401);
});

test('a photo added offline uploads after the signal returns, then the other phone sees it', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  await becomeOfflineReady(a.page);
  const photo = await makePhoto(a.page);
  await openTab(a.page, 'Expenses');
  await startExpense(a.page, 'Taxi', '20.00');
  await a.page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  await expect(expenseRow(a.page, 'Taxi')).toBeVisible();
  await expect(pill(a.page)).toHaveText('Synced');

  watch.allowConsole.push(/Failed to load resource: net::ERR_INTERNET_DISCONNECTED/);
  await goOffline(a.page);
  await expect(pill(a.page)).toContainText('Offline');
  await openExpense(a.page, 'Taxi');
  await addPhotoInput(a.page, photo);
  await expect(a.page.getByRole('button', { name: 'Open photo 1 of 1' })).toBeVisible();
  await expect(a.page.getByText('Waiting', { exact: true })).toBeVisible();

  // The photo waits on the device. The server has no file and no event.
  expect((await serverLog(apiUrl, link)).filter((e) => e.type === 'attachment.added')).toHaveLength(
    0,
  );
  // It survives a reload with no network.
  await a.page.reload();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Taxi' })).toBeVisible();
  await expect(a.page.getByText('Waiting', { exact: true })).toBeVisible();

  await a.context.setOffline(false);
  await expect(a.page.getByText('Waiting', { exact: true })).toBeHidden({ timeout: 30_000 });
  await expect(a.page.locator('.photos__dot')).toHaveCount(0);
  await expect(pill(a.page)).toHaveText('Synced');
  expect((await serverLog(apiUrl, link)).filter((e) => e.type === 'attachment.added')).toHaveLength(
    1,
  );

  await syncByReload(b.page);
  await openExpense(b.page, 'Taxi');
  const bImg = b.page.getByRole('button', { name: 'Open photo 1 of 1' }).locator('img');
  await expect
    .poll(() => bImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
    .toBe(true);
});
