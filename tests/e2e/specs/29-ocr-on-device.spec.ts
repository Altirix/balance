import type { Page } from '@playwright/test';
import { openTab, startFlat } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/*
 * On-device receipt scan (D33) with the REAL OCR engines in the test browser: PaddleOCR (PP-OCRv4
 * in ONNX Runtime Web, WebAssembly, in a module worker) by default, and Tesseract as the fallback
 * when PaddleOCR cannot be had. The server scan is OFF in this spec, so the only way to read the
 * photo is the reader on the device.
 *
 * What this proves: the wiring. The reader files come from the app origin under the production
 * security policy (no eval, no blob worker), the worker starts, reads a picture, the core text
 * parser makes a draft, and the review screen shows it; with the PaddleOCR files refused, the
 * Tesseract files are fetched instead and read the same receipt. What it does NOT prove: accuracy
 * or speed on phone photos. The receipt below is a clean, large, black on white picture that the
 * test draws itself. Real photos (shadows, folds, angles) will read worse.
 */

/** Folders of the reader files (`PADDLE_BASE_PATH` and `OCR_BASE_PATH` of the app). */
const PADDLE_FOLDER = '/ocr/ppocrv4-en-1-ort1.31.1/';
const TESSERACT_FOLDER = '/ocr/7.0.0/';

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

/** Scans the drawn receipt on the device and checks the review screen. Returns the seconds. */
async function scanAndCheck(page: Page): Promise<number> {
  await openScan(page);
  // The server scan is off: no choice is offered, and the first download is announced.
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByTestId('scan-reader-state')).toHaveText(
    /^Getting the reader ready, about \d+ MB, once\.$/,
  );

  const png = await drawReceipt(page);
  const started = Date.now();
  await page
    .getByTestId('scan-file-input')
    .setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: png });

  await expect(page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible({
    timeout: 200_000,
  });
  const seconds = (Date.now() - started) / 1000;

  // Which path made the draft.
  await expect(page.getByTestId('scan-path')).toHaveText('Read on this device');

  const names = page.getByLabel('Item name', { exact: true });
  const prices = page.getByLabel('Price', { exact: true });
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
  await expect(page.getByLabel('Total on the receipt')).toHaveValue(TOTAL);
  await expect(page.locator('#scan-total-check')).toContainText('matches the lines');
  return seconds;
}

test('the real reader reads a drawn receipt on the device and fills the review screen', async ({
  newDevice,
  watch,
  appUrl,
}) => {
  test.setTimeout(240_000);
  const { a } = await startFlat(newDevice, watch);

  // The reader files are served from the app origin with the production policy.
  for (const [file, type] of [
    ['ort.wasm.bundle.min.mjs', 'javascript'],
    ['ort-wasm-simd-threaded.wasm', 'application/wasm'],
  ] as const) {
    const response = await a.page.request.get(new URL(`${PADDLE_FOLDER}${file}`, appUrl).href);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain(type);
    expect(response.headers()['cache-control']).toContain('immutable');
    const csp = response.headers()['content-security-policy'] ?? '';
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp.replace(/'wasm-unsafe-eval'/g, '')).not.toContain('unsafe-eval');
  }

  await scanAndCheck(a.page);

  // Nothing left the device: no request to the scan routes of the group, and the reader files
  // came from the app origin only. PaddleOCR read it: its files were fetched, Tesseract's not.
  expect(watch.requests.filter((u) => /\/v1\/groups\/[^/]+\/scan/.test(u))).toEqual([]);
  const reader = watch.requests.filter((u) => u.includes('/ocr/'));
  expect(reader.some((u) => u.includes(PADDLE_FOLDER))).toBe(true);
  expect(reader.some((u) => u.includes(TESSERACT_FOLDER))).toBe(false);
  expect(reader.every((u) => u.startsWith(appUrl))).toBe(true);
  expect(watch.requests.filter((u) => /cdn|jsdelivr|unpkg/.test(u))).toEqual([]);
});

test('with the PaddleOCR files refused, the Tesseract reader reads the receipt instead', async ({
  newDevice,
  watch,
  appUrl,
}) => {
  test.setTimeout(240_000);
  // The Tesseract engine writes its own notes to the console (stderr of the WebAssembly build),
  // and the browser reports each refused file.
  watch.allowConsole.push(/Estimating resolution as/, /Failed to load resource/);
  const { a } = await startFlat(newDevice, watch);
  // PaddleOCR cannot be had: every file of its folder fails as on a broken network.
  await a.context.route(`**${PADDLE_FOLDER}**`, (route) => route.abort('failed'));

  await scanAndCheck(a.page);

  const reader = watch.requests.filter((u) => u.includes('/ocr/'));
  expect(reader.some((u) => u.includes(TESSERACT_FOLDER))).toBe(true);
  expect(reader.every((u) => u.startsWith(appUrl))).toBe(true);
  expect(watch.requests.filter((u) => /\/v1\/groups\/[^/]+\/scan/.test(u))).toEqual([]);
  expect(watch.requests.filter((u) => /cdn|jsdelivr|unpkg/.test(u))).toEqual([]);
});
