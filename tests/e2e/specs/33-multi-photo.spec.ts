import type { Page } from '@playwright/test';
import { openTab, startFlat } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/*
 * Several photos of one long receipt (F14), with the REAL OCR engine (PaddleOCR in ONNX Runtime
 * Web) in the test browser. The test draws three overlapping pictures of one coded receipt (item
 * number, quantity, price, tax code), reads them on the device, and checks that the photos join
 * into one list: the item count and the total of the whole receipt. The photos are given out of
 * order on purpose.
 *
 * What this proves: the wiring of the stitch (one photo at a time, text merge, review summary,
 * add and remove a photo), and that nothing leaves the device. It does not prove accuracy on
 * phone photos: the pictures are clean, large, black on white.
 */

/** One item: name, item number, price. The tax code is Z (no tax) for all of them. */
const ITEMS = [
  ['ARTICHOKES', '100201', '2.50'],
  ['BANANAS LARGE', '100302', '3.75'],
  ['CHEDDAR 500G', '100403', '6.20'],
  ['DIGESTIVES', '100504', '1.80'],
  ['EGGS FREE RANGE', '100605', '4.40'],
  ['FUSILLI 1KG', '100706', '2.15'],
  ['GRANOLA', '100807', '5.30'],
  ['HONEY 340G', '100908', '3.90'],
] as const;
const TOTAL = '30.00';

/** Rows of each photo: which items it shows. The photos share two items with their neighbour. */
const PHOTOS = [
  { items: [0, 1, 2, 3], head: true, foot: false },
  { items: [2, 3, 4, 5], head: false, foot: false },
  { items: [4, 5, 6, 7], head: false, foot: true },
] as const;

type Photo = (typeof PHOTOS)[number];

/** Draws one photo of the receipt on a canvas inside the page and returns PNG bytes. */
async function drawPhoto(page: Page, photo: Photo): Promise<Buffer> {
  const rows = [
    ...(photo.head ? [['WAREHOUSE CLUB', '']] : []),
    ...photo.items.flatMap((i) => {
      const [name, number, price] = ITEMS[i] ?? ['', '', ''];
      return [
        [name, ''],
        [`${number}   1x   ${price}`, `${price} Z`],
      ];
    }),
    ...(photo.foot
      ? [
          ['**** END OF RETRIEVAL ****', ''],
          ['**** TOTAL(INCL. VAT)', TOTAL],
          [`TOTAL NUMBER OF ITEMS SOLD = ${ITEMS.length}`, ''],
        ]
      : []),
  ];
  const dataUrl = await page.evaluate((lines) => {
    const width = 1000;
    const height = 90 * lines.length + 100;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no canvas');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#000000';
    ctx.font = '52px "DejaVu Sans Mono", "Courier New", monospace';
    ctx.textBaseline = 'top';
    let y = 50;
    for (const [left, right] of lines) {
      ctx.textAlign = 'left';
      ctx.fillText(left ?? '', 40, y);
      ctx.textAlign = 'right';
      ctx.fillText(right ?? '', width - 40, y);
      y += 90;
    }
    return canvas.toDataURL('image/png');
  }, rows);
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

const file = (n: number, buffer: Buffer) => ({
  name: `photo-${n}.png`,
  mimeType: 'image/png',
  buffer,
});

test('three overlapping photos of one receipt join into one list with the right total', async ({
  newDevice,
  watch,
  appUrl,
}) => {
  test.setTimeout(420_000);
  const { a } = await startFlat(newDevice, watch);
  await openScan(a.page);
  await expect(a.page.getByTestId('scan-stitch-tip')).toContainText(
    'Overlap each photo with the last by a few lines. Any order works.',
  );

  const png = await Promise.all(PHOTOS.map((photo) => drawPhoto(a.page, photo)));
  const [p1, p2, p3] = png as [Buffer, Buffer, Buffer];

  // The gallery takes all three at once, and not in the order of the receipt.
  await a.page
    .getByTestId('scan-file-input')
    .setInputFiles([file(2, p2), file(3, p3), file(1, p1)]);
  await expect(a.page.getByTestId('scan-photo-progress')).toContainText(/Reading photo \d of 3/, {
    timeout: 60_000,
  });
  await expect(a.page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible({
    timeout: 400_000,
  });

  const summary = a.page.getByTestId('scan-merge-summary');
  await expect(summary).toHaveText(`3 photos, ${ITEMS.length} items`);
  const prices = a.page.getByLabel('Price', { exact: true });
  const readPrices = await prices.evaluateAll((els) =>
    els.map((e) => (e as HTMLInputElement).value),
  );
  console.log(`multi photo e2e: prices ${JSON.stringify(readPrices)}`);
  // Joined once: each shared item shows one time, and the receipt order is back.
  expect(readPrices).toEqual(ITEMS.map(([, , price]) => price));
  await expect(a.page.getByLabel('Total on the receipt')).toHaveValue(TOTAL);
  await expect(a.page.locator('#scan-total-check')).toContainText('matches the lines');

  // Photo 3 of the list is the top of the receipt. Take it out: the list joins again from the text
  // already read. Add it back: only that photo is read.
  await a.page.getByRole('button', { name: 'Remove photo 3' }).click();
  await expect(summary).toContainText('2 photos', { timeout: 60_000 });
  await a.page.getByTestId('scan-add-gallery-input').setInputFiles([file(1, p1)]);
  await expect(summary).toHaveText(`3 photos, ${ITEMS.length} items`, { timeout: 200_000 });
  await expect(a.page.getByLabel('Total on the receipt')).toHaveValue(TOTAL);

  // Nothing left the device, and no photo is in the session storage.
  expect(watch.requests.filter((u) => /\/v1\/groups\/[^/]+\/scan/.test(u))).toEqual([]);
  const reader = watch.requests.filter((u) => u.includes('/ocr/'));
  // PaddleOCR read the photos (its files, not Tesseract's), from the app origin only.
  expect(reader.some((u) => u.includes('/ocr/ppocrv4-en-1-ort1.31.1/'))).toBe(true);
  expect(reader.some((u) => u.includes('/ocr/7.0.0/'))).toBe(false);
  expect(reader.every((u) => u.startsWith(appUrl))).toBe(true);
  const stored = await a.page.evaluate(() => JSON.stringify({ ...window.sessionStorage }));
  expect(stored).not.toContain('photo-');
  expect(stored).not.toContain('data:image');
});
