import type { Page } from '@playwright/test';
import { openTab, startFlat } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/*
 * On-device receipt scan (D33) with the REAL reader in the test browser: PaddleOCR (PP-OCRv4 in
 * ONNX Runtime Web, WebAssembly, in a module worker). The server scan is OFF in the first test, so
 * the only way to read the photo is the reader on the device.
 *
 * What this proves: the wiring. The reader files come from the app origin under the production
 * security policy (no eval, no blob worker), the worker starts, reads a picture, the core text
 * parser makes a draft, and the review screen shows it. When the reader cannot run on the device
 * (no WebAssembly SIMD, or its worker does not start), there is no second reader: the scan says
 * so, and offers "by hand", and the server reader when the operator turned it on (D35). What it
 * does NOT prove: accuracy or speed on phone photos. The receipt below is a clean, large, black on
 * white picture that the test draws itself. Real photos (shadows, folds, angles) will read worse.
 */

/** Folder of the reader files (`PADDLE_BASE_PATH` of the app). */
const PADDLE_FOLDER = '/ocr/ppocrv4-en-1-ort1.31.1/';

/** What the scan says when the reader cannot run on this device. */
const CANNOT_READ = 'We could not read the receipt on this device';

/** A model answer for the server reader of the harness. */
const MODEL_ANSWER = JSON.stringify({
  currency: 'GBP',
  items: [
    { name: 'Latte', quantity: 1, unit_price: '3.50', line_price: '3.50' },
    { name: 'Croissant', quantity: 1, unit_price: '2.75', line_price: '2.75' },
  ],
  tax: null,
  tip: null,
  discount: null,
  total: '6.25',
  tax_included: null,
});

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
  await expect(page.getByTestId('scan-path')).toHaveText('Read with on-device OCR');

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
  // came from the app origin only. PaddleOCR read it: its files were fetched.
  expect(watch.requests.filter((u) => /\/v1\/groups\/[^/]+\/scan/.test(u))).toEqual([]);
  const reader = watch.requests.filter((u) => u.includes('/ocr/'));
  expect(reader.some((u) => u.includes(PADDLE_FOLDER))).toBe(true);
  expect(reader.every((u) => u.startsWith(appUrl))).toBe(true);
  expect(watch.requests.filter((u) => /cdn|jsdelivr|unpkg/.test(u))).toEqual([]);
});

test('a device with no WebAssembly SIMD gets no reading on the device, and says so', async ({
  newDevice,
  watch,
}) => {
  const { a } = await startFlat(newDevice, watch);
  // The SIMD probe of the app fails, as on an old browser.
  await a.context.addInitScript(() => {
    WebAssembly.validate = () => false;
  });
  await a.page.reload();
  await openScan(a.page);
  await expect(a.page.getByTestId('scan-reader-state')).toHaveText(
    'The reader does not run on this device. You can enter the items by hand.',
  );

  const png = await drawReceipt(a.page);
  await a.page
    .getByTestId('scan-file-input')
    .setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: png });
  await expect(a.page.getByRole('heading', { level: 1, name: CANNOT_READ })).toBeVisible();
  await expect(a.page.getByRole('alert')).toHaveText(
    'The reader does not run on this device. Enter the items by hand.',
  );
  // No second reader, no "try again", and no server button: the server scan is off.
  await expect(a.page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(a.page.getByRole('button', { name: 'Try the external LLM instead' })).toHaveCount(0);
  await a.page.getByRole('button', { name: 'Enter the items by hand' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible();
  await expect(a.page.getByLabel('Item name', { exact: true })).toHaveValue('');

  // Nothing was downloaded or read: no reader file, no request to the scan routes.
  expect(watch.requests.filter((u) => u.includes('/ocr/'))).toEqual([]);
  expect(watch.requests.filter((u) => /\/v1\/groups\/[^/]+\/scan/.test(u))).toEqual([]);
});

test('a reader that fails to start offers the server reader when it is on', async ({
  newDevice,
  watch,
  setScan,
  scanCalls,
}) => {
  test.setTimeout(240_000);
  await setScan({ on: true, answer: MODEL_ANSWER });
  try {
    const { a } = await startFlat(newDevice, watch);
    // The worker of the reader cannot start, as when the device is out of memory.
    await a.context.addInitScript(() => {
      const Real = window.Worker;
      window.Worker = class extends Real {
        constructor(url: string | URL, options?: WorkerOptions) {
          if (options?.name === 'paddle-ocr') throw new Error('Out of memory');
          super(url, options);
        }
      };
    });
    await a.page.reload();
    await openScan(a.page);
    await expect(a.page.getByRole('button', { name: 'On-device OCR' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    const png = await drawReceipt(a.page);
    await a.page
      .getByTestId('scan-file-input')
      .setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: png });
    await expect(a.page.getByRole('heading', { level: 1, name: CANNOT_READ })).toBeVisible({
      timeout: 200_000,
    });
    await expect(a.page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await expect(a.page.getByRole('button', { name: 'Enter the items by hand' })).toBeVisible();
    expect(await scanCalls()).toEqual([]);

    // The member chooses the server: the same photo goes there once.
    await a.page.getByRole('button', { name: 'Try the external LLM instead' }).click();
    await expect(
      a.page.getByRole('heading', { level: 1, name: 'Check the receipt' }),
    ).toBeVisible();
    await expect(a.page.getByTestId('scan-path')).toHaveText('Read by the external LLM');
    await expect(a.page.getByLabel('Total on the receipt')).toHaveValue('6.25');
    expect((await scanCalls()).map((c) => c.mimes.length)).toEqual([1]);
  } finally {
    await setScan({ on: false });
  }
});
