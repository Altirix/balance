import { fileURLToPath } from 'node:url';
import type { Page, Request } from '@playwright/test';
import { openTab, startFlat } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/*
 * The server scan with several photos (F14). The fake runtime of the harness reads the photos and
 * says how many it got, with their types and sizes. The test checks what the browser sends (one
 * multipart request, one `photo` part each, in order), the words for the hosted provider before
 * anything is sent, the limits, and the second send after "Add another photo".
 *
 * What this proves: the web wiring and the real route with a fake model. It does not prove that
 * a real model reads several photos well.
 */

const image = (name: string) =>
  fileURLToPath(new URL(`../../fixtures/receipts/images/${name}`, import.meta.url));
const SHOP = image('shop-eur.jpg');
const DINER = image('diner-usd.png');
const CAFE = image('cafe-eur.webp');

const MODEL_ANSWER = JSON.stringify({
  currency: 'GBP',
  items: [
    { name: 'Margherita', quantity: 1, unit_price: '12.00', line_price: '12.00' },
    { name: 'Carbonara', quantity: 1, unit_price: '14.50', line_price: '14.50' },
    { name: 'Red wine', quantity: 1, unit_price: '18.00', line_price: '18.00' },
  ],
  tax: null,
  tip: null,
  discount: null,
  total: '44.50',
  tax_included: null,
});

// The fake scan of the harness is one switch for all phones, so these tests run one after the other.
test.describe.configure({ mode: 'serial' });

async function openScan(page: Page): Promise<void> {
  await openTab(page, 'Expenses');
  await page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await page.getByRole('link', { name: 'Scan receipt' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Scan receipt' })).toBeVisible();
}

const isScanPost = (r: Request) =>
  r.method() === 'POST' && /\/v1\/groups\/[^/]+\/scan$/.test(r.url());

test('several photos go to the server in one multipart request, with the hosted words first', async ({
  newDevice,
  watch,
  setScan,
  scanCalls,
}) => {
  await setScan({ on: true, answer: MODEL_ANSWER, provider: 'anthropic', maxPhotos: 4 });
  const { a } = await startFlat(newDevice, watch);
  const posts: { type: string; body: string }[] = [];
  await a.page.route('**/v1/groups/*/scan', async (route) => {
    const r = route.request();
    if (isScanPost(r)) {
      posts.push({
        type: r.headers()['content-type'] ?? '',
        body: (r.postDataBuffer() ?? Buffer.alloc(0)).toString('latin1'),
      });
    }
    await route.fallback();
  });
  await openScan(a.page);

  // The device reader is the default. Choosing the server shows where the photos go, before any send.
  await expect(a.page.getByRole('button', { name: 'On-device OCR' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // External LLM only: turn it on, then turn on-device OCR off.
  await a.page.getByRole('button', { name: 'External LLM' }).click();
  await a.page.getByRole('button', { name: 'On-device OCR' }).click();
  const privacy = a.page.getByTestId('scan-privacy');
  await expect(privacy).toContainText("Anthropic's Claude API");
  await expect(privacy).toContainText('Uploaded to this server');
  await expect(privacy).not.toContainText('card number');
  await expect(a.page.getByTestId('scan-stitch-tip')).toContainText('up to 4 photos');
  await expect(a.page.getByTestId('scan-file-input')).toHaveAttribute('multiple', '');
  expect(posts).toEqual([]);

  // Three photos in one scan.
  await a.page.getByTestId('scan-file-input').setInputFiles([SHOP, DINER, CAFE]);
  await expect(a.page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible();
  await expect(a.page.getByTestId('scan-server-photos')).toHaveText('3 photos');
  await expect(a.page.getByTestId('scan-path')).toContainText("Anthropic's Claude API");
  await expect(a.page.getByTestId('scan-photos').getByRole('listitem')).toHaveCount(3);
  await expect(a.page.getByLabel('Item name', { exact: true })).toHaveCount(3);

  expect(posts).toHaveLength(1);
  expect(posts[0]?.type).toMatch(/^multipart\/form-data; boundary=/);
  const body = posts[0]?.body ?? '';
  const names = [...body.matchAll(/name="photo"; filename="(photo-\d)"/g)].map((m) => m[1]);
  expect(names).toEqual(['photo-1', 'photo-2', 'photo-3']);
  const calls = await scanCalls();
  expect(calls).toHaveLength(1);
  expect(calls[0]?.sizes).toHaveLength(3);
  expect(calls[0]?.sizes.every((n) => n > 0)).toBe(true);
  expect(calls[0]?.mimes.every((m) => /^image\/(jpeg|png|webp)$/.test(m))).toBe(true);

  // Add a fourth photo after an edit: the app asks first, then sends all four again.
  const first = a.page.getByLabel('Item name', { exact: true }).first();
  await first.fill('My own name');
  await a.page.getByTestId('scan-add-gallery-input').setInputFiles(SHOP);
  await expect(a.page.getByTestId('scan-photos-confirm')).toContainText(
    'your edits to the lines are lost',
  );
  expect(await scanCalls()).toHaveLength(1);
  await a.page.getByRole('button', { name: 'Keep my edits' }).click();
  await expect(first).toHaveValue('My own name');
  await a.page.getByTestId('scan-add-gallery-input').setInputFiles(SHOP);
  await a.page.getByRole('button', { name: 'Read again' }).click();
  await expect(a.page.getByTestId('scan-server-photos')).toHaveText('4 photos');
  await expect(a.page.getByLabel('Item name', { exact: true }).first()).toHaveValue('Margherita');
  const again = await scanCalls();
  expect(again).toHaveLength(2);
  expect(again[1]?.sizes).toHaveLength(4);
  expect(posts).toHaveLength(2);
  await expect(a.page.getByText('A receipt can have up to 4 photos.')).toBeVisible();
});

test('photos over the limit of the server are named, never dropped in silence', async ({
  newDevice,
  watch,
  setScan,
  scanCalls,
}) => {
  await setScan({ on: true, answer: MODEL_ANSWER, provider: 'example', maxPhotos: 2 });
  const { a } = await startFlat(newDevice, watch);
  await openScan(a.page);
  // External LLM only: turn it on, then turn on-device OCR off.
  await a.page.getByRole('button', { name: 'External LLM' }).click();
  await a.page.getByRole('button', { name: 'On-device OCR' }).click();
  // Another provider keeps the generic words: no third party is named.
  await expect(a.page.getByTestId('scan-privacy')).not.toContainText('Anthropic');
  await a.page.getByTestId('scan-file-input').setInputFiles([SHOP, DINER, CAFE]);
  await expect(a.page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible();
  await expect(a.page.getByRole('alert')).toContainText(
    'Only 2 of the photos were added. A receipt can have up to 2 photos.',
  );
  await expect(a.page.getByTestId('scan-server-photos')).toHaveText('2 photos');
  expect((await scanCalls())[0]?.sizes).toHaveLength(2);
});

test('a server that reads one photo keeps the one photo path and its message', async ({
  newDevice,
  watch,
  setScan,
  scanCalls,
}) => {
  await setScan({ on: true, answer: MODEL_ANSWER });
  const { a } = await startFlat(newDevice, watch);
  const types: string[] = [];
  await a.page.route('**/v1/groups/*/scan', async (route) => {
    const r = route.request();
    if (isScanPost(r)) types.push(r.headers()['content-type'] ?? '');
    await route.fallback();
  });
  await openScan(a.page);
  // External LLM only: turn it on, then turn on-device OCR off.
  await a.page.getByRole('button', { name: 'External LLM' }).click();
  await a.page.getByRole('button', { name: 'On-device OCR' }).click();
  await expect(a.page.getByTestId('scan-stitch-tip')).toContainText(
    'The external LLM on this server reads one photo.',
  );
  await expect(a.page.getByTestId('scan-file-input')).not.toHaveAttribute('multiple', '');
  await a.page.getByTestId('scan-file-input').setInputFiles(CAFE);
  await expect(a.page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible();
  await expect(a.page.getByTestId('scan-server-photos')).toHaveCount(0);
  await expect(a.page.getByTestId('scan-photos')).toHaveCount(0);
  expect(types).toHaveLength(1);
  expect(types[0]).toMatch(/^image\/(webp|jpeg|png)$/);
  expect((await scanCalls())[0]?.sizes).toHaveLength(1);
});
