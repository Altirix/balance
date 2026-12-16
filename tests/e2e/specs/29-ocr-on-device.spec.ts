import type { Page } from '@playwright/test';
import { openTab, startFlat } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/*
 * On-device receipt scan (D33) with the REAL OCR engine (Tesseract in WebAssembly, in a worker)
 * in the test browser. The server scan is OFF in this spec, so the only way to read the photo is
 * the reader on the device.
 *
 * What this proves: the wiring. The reader files come from the app origin under the production
 * security policy (no eval, no blob worker), the worker starts, reads a picture, the core text
 * parser makes a draft, and the review screen shows it. What it does NOT prove: accuracy on
 * phone photos. The receipt below is a clean, large, black on white picture that the test draws
 * itself. Real photos (shadows, folds, angles) will read worse.
 */

/** The receipt as drawn: name, price. Prices are aligned by the text layout. */
const RECEIPT_ITEMS = [
  ['Latte', '3.50'],
  ['Croissant', '2.75'],
  ['Club Sandwich', '8.95'],
] as const;
const SUBTOTAL = '15.20';
const TAX = '1.52';
const TOTAL = '16.72';

/** Draws a plain receipt on a canvas inside the page and returns it as PNG bytes. */
async function drawReceipt(page: Page): Promise<Buffer> {
  const dataUrl = await page.evaluate(
    ({ items, subtotal, tax, total }) => {
      const width = 1000;
      const height = 120 * (items.length + 8);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx === null) throw new Error('no canvas');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#000000';
      ctx.font = '56px "DejaVu Sans Mono", "Courier New", monospace';
      ctx.textBaseline = 'top';
      let y = 50;
      const row = (left: string, right: string) => {
        ctx.fillText(left, 50, y);
        ctx.textAlign = 'right';
        ctx.fillText(right, width - 50, y);
        ctx.textAlign = 'left';
        y += 100;
      };
      ctx.fillText('CORNER CAFE', 50, y);
      y += 130;
      for (const [name, price] of items) row(name, price);
      y += 30;
      row('Subtotal', subtotal);
      row('Tax', tax);
      row('TOTAL', total);
      return canvas.toDataURL('image/png');
    },
    { items: RECEIPT_ITEMS, subtotal: SUBTOTAL, tax: TAX, total: TOTAL },
  );
  return Buffer.from(dataUrl.split(',')[1] ?? '', 'base64');
}

async function openScan(page: Page): Promise<void> {
  await openTab(page, 'Expenses');
  await page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await page.getByRole('link', { name: 'Scan receipt' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Scan receipt' })).toBeVisible();
}

test('the real reader reads a drawn receipt on the device and fills the review screen', async ({
  newDevice,
  watch,
  appUrl,
}) => {
  test.setTimeout(240_000);
  // The engine writes its own notes to the console (stderr of the WebAssembly build).
  watch.allowConsole.push(/Estimating resolution as/);
  const { a } = await startFlat(newDevice, watch);

  // The reader files are served from the app origin with the production policy.
  const worker = await a.page.request.get(new URL('/ocr/7.0.0/worker.min.js', appUrl).href);
  expect(worker.status()).toBe(200);
  expect(worker.headers()['content-type']).toContain('javascript');
  const csp = worker.headers()['content-security-policy'] ?? '';
  expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(csp).toContain("worker-src 'self'");
  expect(csp.replace(/'wasm-unsafe-eval'/g, '')).not.toContain('unsafe-eval');

  await openScan(a.page);
  // The server scan is off: no choice is offered, and the first download is announced.
  await expect(a.page.getByRole('radio')).toHaveCount(0);
  await expect(a.page.getByTestId('scan-reader-state')).toHaveText(
    /^Getting the reader ready, about \d+ MB, once\.$/,
  );

  const png = await drawReceipt(a.page);
  const started = Date.now();
  await a.page
    .getByTestId('scan-file-input')
    .setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: png });

  await expect(a.page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible({
    timeout: 200_000,
  });
  const seconds = (Date.now() - started) / 1000;

  // Which path made the draft.
  await expect(a.page.getByTestId('scan-path')).toHaveText('Read on this device');

  const names = a.page.getByLabel('Item name', { exact: true });
  const prices = a.page.getByLabel('Price', { exact: true });
  const readNames = await names.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  const readPrices = await prices.evaluateAll((els) =>
    els.map((e) => (e as HTMLInputElement).value),
  );
  console.log(
    `OCR e2e: ${seconds.toFixed(1)} s, items ${JSON.stringify(readNames)} prices ${JSON.stringify(readPrices)}`,
  );
  expect(readPrices).toEqual(RECEIPT_ITEMS.map(([, price]) => price));
  expect(readNames).toHaveLength(RECEIPT_ITEMS.length);
  // The shop name above the items ("CORNER CAFE") must not be merged into the first item.
  for (const [i, [name]] of RECEIPT_ITEMS.entries()) {
    const read = readNames[i] ?? '';
    expect(read.toLowerCase()).toContain(name.toLowerCase().slice(0, 4));
    expect(read.toLowerCase()).not.toContain('corner');
    expect(read.toLowerCase()).not.toContain('cafe');
  }
  await expect(a.page.getByLabel('Total on the receipt')).toHaveValue(TOTAL);
  await expect(a.page.locator('#scan-total-check')).toContainText('matches the lines');

  // Nothing left the device: no request to the scan routes of the group, and the reader files
  // came from the app origin only.
  expect(watch.requests.filter((u) => /\/v1\/groups\/[^/]+\/scan/.test(u))).toEqual([]);
  const reader = watch.requests.filter((u) => u.includes('/ocr/'));
  expect(reader.length).toBeGreaterThan(0);
  expect(reader.every((u) => u.startsWith(appUrl))).toBe(true);
  expect(watch.requests.filter((u) => /cdn|jsdelivr|unpkg/.test(u))).toEqual([]);
});
