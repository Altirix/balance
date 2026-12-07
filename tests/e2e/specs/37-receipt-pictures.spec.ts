import type { Locator, Page } from '@playwright/test';
import { expenseRow, openTab, pill, serverLog, startFlat, syncByReload } from '../support/app.ts';
import { PHONE, expect, test } from '../support/fixtures.ts';

/*
 * The receipt pictures (02 Architecture 13.5), with the REAL OCR engine in the test browser. The
 * test draws two overlapping photos of one receipt with a payment slip under the totals (a card
 * number, a merchant number, a membership number), reads them on the device, and checks:
 * - a line's peek shows a crop of the processed picture around the place it was read;
 * - the viewer shows the joined strips with the read lines outlined;
 * - the expense is saved with the processed strips, cut at the totals, so the payment slip is not
 *   in the stored picture;
 * - the second phone syncs the expense and peeks at the same line.
 *
 * What this does not prove: touch holds on a real phone, or accuracy on camera photos.
 */

/** One item: name, item number, price. The tax code is Z for all of them. */
const ITEMS = [
  ['ARTICHOKES', '100201', '2.50'],
  ['BANANAS LARGE', '100302', '3.75'],
  ['CHEDDAR 500G', '100403', '6.20'],
  ['DIGESTIVES', '100504', '1.80'],
  ['EGGS FREE RANGE', '100605', '4.40'],
  ['FUSILLI 1KG', '100706', '2.15'],
] as const;
const TOTAL = '20.80';

const WIDTH = 1000;
const ROW = 90;
const TOP = 50;

type Row = readonly [string, string];

const itemRows = (list: readonly number[]): Row[] =>
  list.flatMap((i) => {
    const [name, number, price] = ITEMS[i] ?? ['', '', ''];
    return [
      [name, ''],
      [`${number}   1x   ${price}`, `${price} Z`],
    ] as Row[];
  });

/** Photo 1: the head and the first four items. */
const PHOTO_1: Row[] = [['WAREHOUSE CLUB', ''], ...itemRows([0, 1, 2, 3])];
/** Photo 2: two items shared with photo 1, the rest, the totals, then the payment slip. */
const SLIP_FROM = 12;
const PHOTO_2: Row[] = [
  ...itemRows([2, 3, 4, 5]),
  ['**** TOTAL(INCL. VAT)', TOTAL],
  [`TOTAL NUMBER OF ITEMS SOLD = ${ITEMS.length}`, ''],
  ['', ''],
  ['', ''],
  ['CARD PAYMENT', ''],
  ['VISA **** **** **** 4821', ''],
  ['MERCHANT NO 88812345', ''],
  ['MEMBERSHIP 7700 1234 5678', ''],
];

/** Draws one photo on a canvas inside the page and returns PNG bytes. */
async function drawPhoto(page: Page, rows: Row[]): Promise<Buffer> {
  const dataUrl = await page.evaluate(
    ({ lines, width, row, top }) => {
      const height = row * lines.length + 2 * top;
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
      let y = top;
      for (const [left, right] of lines) {
        ctx.textAlign = 'left';
        ctx.fillText(left ?? '', 40, y);
        ctx.textAlign = 'right';
        ctx.fillText(right ?? '', width - 40, y);
        y += row;
      }
      return canvas.toDataURL('image/png');
    },
    { lines: rows, width: WIDTH, row: ROW, top: TOP },
  );
  return Buffer.from(dataUrl.split(',')[1] ?? '', 'base64');
}

const file = (n: number, buffer: Buffer) => ({
  name: `photo-${n}.png`,
  mimeType: 'image/png',
  buffer,
});

async function openScan(page: Page): Promise<void> {
  await openTab(page, 'Expenses');
  await page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await page.getByRole('link', { name: 'Scan receipt' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Scan receipt' })).toBeVisible();
}

/** Dark and light pixels of a canvas: a drawn crop has both, a blank one does not. */
async function inkOf(canvas: Locator): Promise<{ dark: number; light: number }> {
  return canvas.evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext('2d');
    if (ctx === null || el.width === 0 || el.height === 0) return { dark: 0, light: 0 };
    const { data } = ctx.getImageData(0, 0, el.width, el.height);
    let dark = 0;
    let light = 0;
    for (let i = 0; i < data.length; i += 4) {
      const v = ((data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0)) / 3;
      if (v < 90) dark += 1;
      else if (v > 200) light += 1;
    }
    return { dark, light };
  });
}

const boxOf = async (canvas: Locator) =>
  ((await canvas.getAttribute('data-box')) ?? '').split(',').map(Number);

test('a scanned line peeks into the processed picture, which is kept cut at the totals and seen by the other phone', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  test.setTimeout(420_000);
  const { a, b, link } = await startFlat(newDevice, watch);
  await openScan(a.page);
  const p1 = await drawPhoto(a.page, PHOTO_1);
  const p2 = await drawPhoto(a.page, PHOTO_2);
  await a.page.getByTestId('scan-file-input').setInputFiles([file(1, p1), file(2, p2)]);
  await expect(a.page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible({
    timeout: 400_000,
  });
  await expect(a.page.getByTestId('scan-merge-summary')).toHaveText(
    `2 photos, ${ITEMS.length} items`,
  );
  await expect(a.page.getByLabel('Total on the receipt')).toHaveValue(TOTAL);

  // Every read line has a handle at the row start, and the narrow layout still fits.
  const handles = a.page.getByRole('button', { name: 'Show where this line was read' });
  await expect(handles).toHaveCount(ITEMS.length);
  const size = await handles.first().boundingBox();
  expect(size?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(size?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(await a.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    PHONE.width,
  );

  // The peek of the first line: a drawn crop, with the box where ARTICHOKES is on photo 1.
  await handles.first().click();
  const canvas = a.page.getByTestId('line-peek-canvas');
  await expect(canvas).toHaveAttribute('data-state', 'ready');
  await expect(canvas).toHaveAttribute('data-picture', '0');
  const ink = await inkOf(canvas);
  console.log(`receipt pictures e2e: review crop ink ${JSON.stringify(ink)}`);
  expect(ink.dark).toBeGreaterThan(50);
  expect(ink.light).toBeGreaterThan(50);
  const [x0, y0, x1, y1] = await boxOf(canvas);
  const height1 = ROW * PHOTO_1.length + 2 * TOP;
  // The two printed rows of the item: rows 1 and 2 of photo 1.
  const rowTop = (TOP + ROW) / height1;
  const rowBottom = (TOP + 3 * ROW) / height1;
  console.log(`receipt pictures e2e: box ${[x0, y0, x1, y1].join(',')}`);
  expect(x0 ?? 1).toBeLessThan(0.2);
  expect(x1 ?? 0).toBeGreaterThan(0.6);
  expect(Math.abs((y0 ?? 0) - rowTop)).toBeLessThan(0.06);
  expect(Math.abs((y1 ?? 0) - rowBottom)).toBeLessThan(0.08);
  await a.page.keyboard.press('Escape');
  await expect(canvas).toBeHidden();

  // The viewer: the joined strips with the read lines outlined. A tap on a line goes to it.
  await a.page.getByTestId('scan-viewer-open').click();
  const viewer = a.page.getByTestId('receipt-viewer');
  await viewer.getByRole('button', { name: 'Joined', exact: true }).click();
  await expect(viewer).toHaveAttribute('data-mode', 'joined');
  await expect(viewer.getByTestId('receipt-viewer-line')).toHaveCount(ITEMS.length);
  await viewer.getByTestId('receipt-viewer-line').nth(4).click();
  await expect(viewer).toBeHidden();
  await expect(a.page.getByLabel('Item name', { exact: true }).nth(4)).toBeFocused();

  // The defaults: keep the processed picture cut at the totals, not the originals.
  await expect(
    a.page.getByRole('switch', { name: 'Keep the photos with the expense' }),
  ).toBeChecked();
  await expect(a.page.getByRole('switch', { name: 'Keep the whole receipt' })).not.toBeChecked();
  await expect(
    a.page.getByRole('switch', { name: 'Keep the original photos too' }),
  ).not.toBeChecked();
  await expect(a.page.getByTestId('scan-keep')).toContainText(
    'uploaded and stored on the server with the expense',
  );
  await a.page.getByLabel('Description').fill('Warehouse');
  await a.page.getByRole('button', { name: 'Save and choose who had what' }).click();
  await expect(a.page).toHaveURL(/\/assign$/);
  await expect(a.page.getByRole('button', { name: 'Show where this line was read' })).toHaveCount(
    ITEMS.length,
  );

  // The server holds two processed strips, in order, and each line's position.
  await expect
    .poll(
      async () =>
        (await serverLog(apiUrl, link)).filter((e) => e.type === 'attachment.added').length,
      { timeout: 60_000 },
    )
    .toBe(2);
  const log = await serverLog(apiUrl, link);
  const created = log.find((e) => e.type === 'expense.created');
  const inputs = (created?.payload['split'] as { inputs: Record<string, unknown> }).inputs;
  const kept = inputs['receipt_pictures'] as { attachment_id: string; top: number }[];
  expect(kept).toHaveLength(2);
  const items = inputs['items'] as { position?: { picture: number } }[];
  expect(items.every((i) => i.position !== undefined)).toBe(true);
  const added = log.filter((e) => e.type === 'attachment.added');
  const second = added.find((e) => e.entity_id === kept[1]?.attachment_id)?.payload;
  const ratio = Number(second?.['height']) / Number(second?.['width']);
  // Photo 2 is drawn 1000 px wide: the totals end at row 10, the payment slip starts at row 12.
  const totalsEnd = (TOP + 10 * ROW) / WIDTH;
  const slipTop = (TOP + SLIP_FROM * ROW) / WIDTH;
  console.log(`receipt pictures e2e: kept strip 2 ratio ${ratio.toFixed(3)}`);
  expect(ratio).toBeGreaterThan(totalsEnd * 0.9);
  expect(ratio).toBeLessThan(slipTop);
  expect(second?.['mime']).toMatch(/^image\/(webp|jpeg)$/);
  await expect(pill(a.page)).toHaveText('Synced');

  // The other phone syncs, and peeks at the same line from the stored picture.
  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await expenseRow(b.page, 'Warehouse').click();
  // An open receipt opens on its assign screen: each placed row has a handle there.
  await expect(b.page.getByRole('heading', { level: 1, name: 'Assign items' })).toBeVisible();
  const first = b.page.getByRole('listitem').filter({ hasText: /artichokes/i });
  await first.getByRole('button', { name: 'Show where this line was read' }).click();
  const stored = b.page.getByTestId('line-peek-canvas');
  await expect(stored).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  await expect(stored).toHaveAttribute('data-picture', '0');
  const storedInk = await inkOf(stored);
  expect(storedInk.dark).toBeGreaterThan(50);
  expect(storedInk.light).toBeGreaterThan(50);
  await b.page.keyboard.press('Escape');
  await expect(stored).toBeHidden();
  // The expense itself: the rows peek too, and the joined pictures open from there.
  await b.page.getByRole('link', { name: 'Back to expense' }).click();
  await expect(b.page.getByTestId('receipt-item-peek-row')).toHaveCount(ITEMS.length);
  await expect(b.page.getByTestId('receipt-pictures-open')).toBeVisible();
});
