import type { Page } from '@playwright/test';
import {
  expenseRow,
  openTab,
  pill,
  serverLog,
  startFlat,
  syncByReload,
  openScan,
} from '../support/app.ts';
import {
  clearAll,
  expectScanned,
  openScannedItem,
  saveScanned,
  scannedFooter,
  scannedLines,
  scannedRows,
} from '../support/scanned.ts';
import { expect, test } from '../support/fixtures.ts';
import {
  TILL_ROW,
  TILL_TOP,
  htmlPdf,
  htmlScreenshot,
  pdfPart,
  scannedPdf,
  tableHtml,
  tillHtml,
  type TillRow,
} from '../support/receipt-pdf.ts';

/*
 * Receipt PDFs and long screenshots (02 Architecture 13.6). Every file is made in the test run
 * by the test's Chromium (`page.pdf()`, `page.screenshot()`), with invented shops and items.
 * - A till-style PDF is read from its own text, with no OCR: exact lines, the printed total,
 *   a peek inside the right rows, a kept picture, and the second phone syncs and peeks.
 * - A wide table with quantity, unit price and two VAT rates; two pages; a very tall page.
 * - A damaged PDF and a PDF picked with a photo say why they cannot be read.
 * - A scanned PDF and a long app screenshot are read by the device reader (real OCR).
 * Nothing goes to the server scan: a PDF stays on the device.
 */

const TILL: TillRow[] = [
  ['GREEN LEAF GROCER', ''],
  ['12 Sample Road', ''],
  ['', ''],
  ['Oat drink 1L', '£1.45'],
  ['Sourdough loaf', '£2.60'],
  ['Cherry tomatoes', '£1.80'],
  ['Free range eggs 6', '£2.35'],
  ['', ''],
  ['TOTAL', '£8.20'],
  ['CARD', '£8.20'],
  ['Thank you', ''],
];
const TILL_ITEMS = [
  ['Oat drink 1L', '1.45'],
  ['Sourdough loaf', '2.60'],
  ['Cherry tomatoes', '1.80'],
  ['Free range eggs 6', '2.35'],
] as const;
/** The first item is on row 3 of the till receipt. */
const FIRST_ITEM_ROW = 3;
const TILL_HEIGHT = TILL_TOP * 2 + TILL_ROW * TILL.length;

async function pick(page: Page, files: Parameters<Page['setInputFiles']>[1]): Promise<void> {
  await page.getByTestId('scan-file-input').setInputFiles(files);
}

async function reviewOpen(page: Page, timeout = 120_000): Promise<void> {
  await expectScanned(page, timeout);
}

/** The item rows as [name, price]. */
async function lines(page: Page): Promise<string[][]> {
  return (await scannedLines(page)).map((l) => [l.name, l.price]);
}

/** The printed total the footer names: "receipt total £ 8.20". */
async function expectPrinted(page: Page, total: string): Promise<void> {
  await expect(scannedFooter(page)).toContainText(`receipt total £\u202f${total}`);
}

const scanRequests = (requests: readonly string[]) =>
  requests.filter((url) => /\/v1\/groups\/[^/]+\/scan/.test(url));

test('a till PDF is read from its own text, peeks, is kept as a picture, and syncs', async ({
  newDevice,
  watch,
  apiUrl,
  browser,
}) => {
  test.setTimeout(300_000);
  const { a, b, link } = await startFlat(newDevice, watch);
  await openScan(a.page);
  await expect(a.page.getByRole('button', { name: 'Photo or PDF' })).toBeVisible();
  await expect(a.page.getByTestId('scan-file-input')).toHaveAttribute(
    'accept',
    'image/*,application/pdf',
  );
  const pdf = await htmlPdf(browser, tillHtml(TILL), {
    width: '302px',
    height: `${TILL_HEIGHT}px`,
  });
  await pick(a.page, [pdfPart('grocer.pdf', pdf)]);
  await reviewOpen(a.page);
  await expect(a.page.getByTestId('scan-merge-summary')).toHaveText('PDF, 1 page, 4 items');
  await expect(a.page.getByTestId('scan-pdf-text')).toContainText("Read from the PDF's own text");
  expect(await lines(a.page)).toEqual(TILL_ITEMS.map(([n, p]) => [n, p]));
  await expectPrinted(a.page, '8.20');
  // No second reading is offered: the text is exact.
  await expect(a.page.getByTestId('scan-server-offer')).toHaveCount(0);

  // The item sheet of the first line: the rendered page, with the box on the item's row.
  await scannedRows(a.page).first().click();
  const canvas = a.page.getByRole('dialog', { name: 'Item' }).getByTestId('line-peek-canvas');
  await expect(canvas).toHaveAttribute('data-state', 'ready');
  await expect(canvas).toHaveAttribute('data-picture', '0');
  const [x0, y0, x1, y1] = ((await canvas.getAttribute('data-box')) ?? '').split(',').map(Number);
  const rowTop = (TILL_TOP + FIRST_ITEM_ROW * TILL_ROW) / TILL_HEIGHT;
  const rowBottom = (TILL_TOP + (FIRST_ITEM_ROW + 1) * TILL_ROW) / TILL_HEIGHT;
  expect(x0 ?? 1).toBeLessThan(0.15);
  expect(x1 ?? 0).toBeGreaterThan(0.8);
  expect(y0 ?? 0).toBeGreaterThan(rowTop - 0.03);
  expect(y1 ?? 1).toBeLessThan(rowBottom + 0.03);
  await a.page.keyboard.press('Escape');
  await expect(canvas).toBeHidden();

  // Saved with the rendered page as the kept picture (the default crop).
  await expect(a.page.getByRole('switch', { name: 'Keep the scanned lines' })).toBeChecked();
  await saveScanned(a.page, 'Grocer PDF');
  await expect
    .poll(
      async () =>
        (await serverLog(apiUrl, link)).filter((e) => e.type === 'attachment.added').length,
      { timeout: 60_000 },
    )
    .toBe(1);
  const log = await serverLog(apiUrl, link);
  const created = log.find((e) => e.type === 'expense.created');
  const inputs = (created?.payload['split'] as { inputs: Record<string, unknown> }).inputs;
  const items = inputs['items'] as { position?: { picture: number } }[];
  expect(items.every((i) => i.position !== undefined)).toBe(true);
  const added = log.find((e) => e.type === 'attachment.added')?.payload;
  expect(added?.['mime']).toMatch(/^image\/(webp|jpeg)$/);
  await expect(pill(a.page)).toHaveText('Synced');
  // The PDF never went to the server: no scan request, only the kept picture.
  expect(scanRequests(watch.requests)).toEqual([]);

  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await expenseRow(b.page, 'Grocer PDF').click();
  const row = b.page.getByTestId('receipt-item-peek-row').filter({ hasText: /oat drink/i });
  await row.getByRole('button', { name: 'Show where this line was read' }).click();
  const stored = b.page.getByTestId('line-peek-canvas');
  await expect(stored).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  await expect(stored).toHaveAttribute('data-picture', '0');
});

test('a wide table, two pages and a very tall page read exactly; a bad file says why', async ({
  newDevice,
  watch,
  browser,
}) => {
  test.setTimeout(300_000);
  const { a } = await startFlat(newDevice, watch);
  await openScan(a.page);

  // A4 table: description, quantity, unit price, VAT rate, total; header and footer blocks.
  const table = await htmlPdf(
    browser,
    tableHtml(
      [
        ['Wood screws 40mm', '2', '£3.45', '20%', '£6.90'],
        ['Masking tape', '3', '£1.20', '20%', '£3.60'],
        ['Seed potatoes 2kg', '1', '£4.50', '0%', '£4.50'],
        ['Garden twine', '2', '£0.95', '20%', '£1.90'],
      ],
      [
        ['Subtotal', '£16.90'],
        ['VAT 20%', '£2.07'],
        ['VAT 0%', '£0.00'],
        ['Total', '£16.90'],
      ],
    ),
    { width: '210mm', height: '297mm' },
  );
  await pick(a.page, [pdfPart('invoice.pdf', table)]);
  await reviewOpen(a.page);
  expect(await lines(a.page)).toEqual([
    ['Wood screws 40mm', '6.90'],
    ['Masking tape', '3.60'],
    ['Seed potatoes 2kg', '4.50'],
    ['Garden twine', '1.90'],
  ]);
  const quantities = (await scannedLines(a.page)).map((l) => l.quantity);
  // A count of 1 shows no "×1".
  expect(quantities).toEqual(['2', '3', '', '2']);
  await expectPrinted(a.page, '16.90');

  // Two pages: the page break cuts no row, and two equal lines one after the other are one item
  // of two (auto-combine).
  await clearAll(a.page);
  const two: TillRow[] = [['RIVERSIDE MARKET', '']];
  for (let i = 0; i < 26; i += 1) two.push([`Apple pack ${String.fromCharCode(65 + i)}`, '£1.00']);
  two.push(['Milk 1L', '£1.10'], ['Milk 1L', '£1.10'], ['TOTAL', '£28.20']);
  await pick(a.page, [
    pdfPart('two.pdf', await htmlPdf(browser, tillHtml(two), { width: '302px', height: '420px' })),
  ]);
  await reviewOpen(a.page);
  await expect(a.page.getByTestId('scan-merge-summary')).toHaveText('PDF, 2 pages, 28 items');
  const twoLines = await lines(a.page);
  expect(twoLines.slice(-1)).toEqual([['Milk 1L', '2.20']]);
  expect((await scannedLines(a.page)).at(-1)?.quantity).toBe('2');
  await expectPrinted(a.page, '28.20');

  // A very tall page: rendered in strips, every row read once.
  await clearAll(a.page);
  const tall: TillRow[] = [['LONG LIST STORES', '']];
  for (let i = 0; i < 160; i += 1) tall.push([`Bolt pack ${i + 1}`, '£0.50']);
  tall.push(['TOTAL', '£80.00']);
  const tallPdf = await htmlPdf(browser, tillHtml(tall), {
    width: '302px',
    height: `${TILL_TOP * 2 + TILL_ROW * tall.length}px`,
  });
  await pick(a.page, [pdfPart('tall.pdf', tallPdf)]);
  await reviewOpen(a.page);
  await expect(a.page.getByTestId('scan-merge-summary')).toHaveText('PDF, 1 page, 160 items');
  await expectPrinted(a.page, '80.00');

  // A damaged file, and a PDF with a photo.
  await clearAll(a.page);
  await pick(a.page, [pdfPart('broken.pdf', tallPdf.subarray(0, 400))]);
  await expect(
    a.page.getByRole('heading', { level: 1, name: 'We cannot open this PDF' }),
  ).toBeVisible({
    timeout: 60_000,
  });
  await a.page.getByRole('button', { name: 'Try again' }).click();
  const photo = { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('not used') };
  await pick(a.page, [pdfPart('invoice.pdf', table), photo]);
  await expect(
    a.page.getByRole('heading', { level: 1, name: 'Pick a PDF or photos' }),
  ).toBeVisible();
  expect(scanRequests(watch.requests)).toEqual([]);
});

test('a scanned PDF and a long app screenshot are read by the device reader', async ({
  newDevice,
  watch,
  browser,
}) => {
  test.setTimeout(600_000);
  const { a } = await startFlat(newDevice, watch);
  await openScan(a.page);

  // A scanned page: a picture only. It is rendered and read like a photo.
  const rows: TillRow[] = [
    ['CORNER BAKERY', ''],
    ['Rye bread', '2.40'],
    ['Cinnamon bun', '1.90'],
    ['Apple pie', '3.10'],
    ['TOTAL', '7.40'],
  ];
  await pick(a.page, [pdfPart('scan.pdf', await scannedPdf(browser, rows))]);
  await reviewOpen(a.page, 500_000);
  await expect(a.page.getByTestId('scan-merge-warnings')).toContainText(
    'This page was a picture, so it was read like a photo (page 1).',
  );
  await expectPrinted(a.page, '7.40');
  const scanned = await lines(a.page);
  console.log(`pdf e2e: scanned ${JSON.stringify(scanned)}`);
  expect(scanned.map(([, p]) => p)).toEqual(['2.40', '1.90', '3.10']);

  // A long screenshot of a shop app: a header, items with discounts under them, a weight row, a
  // VAT table, then app buttons under the receipt. A frame line runs down both sides of the
  // receipt. It is cut into strips at blank rows all the same.
  await clearAll(a.page);
  const shot = await htmlScreenshot(browser, appReceiptHtml(), 402, 3);
  await pick(a.page, [{ name: 'receipt.png', mimeType: 'image/png', buffer: shot }]);
  await reviewOpen(a.page, 500_000);
  await expect(a.page.getByTestId('scan-merge-summary')).toContainText('Screenshot,');
  await expectPrinted(a.page, '8.37');
  const read = await lines(a.page);
  console.log(`pdf e2e: screenshot ${JSON.stringify(read)}`);
  expect(read.map(([n]) => n)).toEqual(['Granola', 'Orange juice', 'Cheddar', 'Bananas']);
  expect(scanRequests(watch.requests)).toEqual([]);
});

/**
 * A shop app's receipt screen, about 3 phone screens tall, in a frame: a header, items in a column with a
 * currency sign on every price, a multibuy row, discount rows under their items, a weight row,
 * the total, the card line, a VAT table, then the app's own buttons.
 */
function appReceiptHtml(): string {
  const row = (l: string, r: string, cls = '') =>
    `<div class="r ${cls}"><span>${l}</span><span>${r}</span></div>`;
  return `<!doctype html><html><head><style>
    body { margin: 0; font: 15px Arial, sans-serif; color: #111; background: #fff; }
    .bar { height: 56px; background: #0b3d91; color: #fff; display: flex; align-items: center; padding: 0 16px; }
    .receipt { padding: 24px 20px 40px; border-left: 3px solid #555; border-right: 3px solid #555; }
    .r { display: flex; justify-content: space-between; line-height: 30px; }
    .in { padding-left: 24px; }
    .gap { height: 30px; }
    .apps { padding: 24px 20px; }
    .apps div { height: 64px; margin: 14px 0; border-radius: 10px; background: #e8eef9; display: flex; align-items: center; padding: 0 16px; }
  </style></head><body>
    <div class="bar">My receipts</div>
    <div class="receipt">
      ${row('MAPLE FOODS', '')}
      ${row('1 Example Way', '')}
      <div class="gap"></div>
      ${row('', '£')}
      ${row('Granola', '1.99 A')}
      ${row('Orange juice 2 x £1.25', '2.50 A')}
      ${row('DISCOUNT 20%', '-0.50', 'in')}
      ${row('Cheddar', '3.20 B')}
      ${row('Price Cut', '-0.40', 'in')}
      ${row('Bananas', '1.58 A')}
      ${row('0.790 kg @ £2.00/kg', '', 'in')}
      <div class="gap"></div>
      ${row('TOTAL', '8.37')}
      ${row('CARD', '8.37')}
      <div class="gap"></div>
      ${row('VAT', 'Sales VAT')}
      ${row('A 0 %', '5.57 0.00')}
      ${row('B 20 %', '2.80 0.47')}
      <div class="gap"></div>
      ${row('TOTAL DISCOUNT', '0.90')}
    </div>
    <div class="apps"><div>Share receipt</div><div>Report a problem</div><div>Back to home</div><div>Offers for you £5.00</div></div>
    <div class="gap"></div><div class="gap"></div><div class="gap"></div><div class="gap"></div>
    <div class="gap"></div><div class="gap"></div><div class="gap"></div><div class="gap"></div>
  </body></html>`;
}

test('on a wide window the charge menu of a scanned PDF opens and adds a tip', async ({
  newDevice,
  watch,
  browser,
}) => {
  test.setTimeout(180_000);
  const { a } = await startFlat(newDevice, watch);
  await openScan(a.page);
  await a.page.setViewportSize({ width: 1440, height: 900 });
  const pdf = await htmlPdf(browser, tillHtml(TILL), {
    width: '302px',
    height: `${TILL_HEIGHT}px`,
  });
  await pick(a.page, [pdfPart('grocer.pdf', pdf)]);
  await reviewOpen(a.page);
  // The menu opens above its row, outside the Charges card: a click reaches its entries.
  await a.page.getByRole('button', { name: 'Add tax, tip or charge' }).click();
  await a.page.getByRole('button', { name: 'Tip', exact: true }).click();
  await a.page.getByLabel('Tip amount').fill('1.00');
  await expect(scannedFooter(a.page)).toContainText('£\u202f9.20');
});

test('on a wide window a magnifying glass follows the mouse and shows a whole read line', async ({
  newDevice,
  watch,
  browser,
}) => {
  test.setTimeout(180_000);
  const { a } = await startFlat(newDevice, watch);
  await openScan(a.page);
  await a.page.setViewportSize({ width: 1440, height: 900 });
  const pdf = await htmlPdf(browser, tillHtml(TILL), {
    width: '302px',
    height: `${TILL_HEIGHT}px`,
  });
  await pick(a.page, [pdfPart('grocer.pdf', pdf)]);
  await reviewOpen(a.page);
  const receipt = a.page.getByRole('group', {
    name: 'All processed pictures joined in receipt order',
  });
  const lens = receipt.getByTestId('magnifier-lens');
  const line = await receipt
    .getByRole('button', { name: /^Go to / })
    .first()
    .boundingBox();
  const pane = await receipt.boundingBox();
  if (line === null || pane === null) throw new Error('no receipt');
  await expect(lens).toBeHidden();
  // Over a read line: the lens holds the whole line, larger than it is, inside the receipt.
  await a.page.mouse.move(line.x + 4, line.y + line.height / 2);
  await expect(lens).toBeVisible();
  const onLine = await lens.locator('.magnifier__rim').boundingBox();
  expect(onLine!.width).toBeGreaterThan(line.width);
  // At most the receipt's width and the rim; boxes come in sub-pixels, so a hair over counts.
  expect(onLine!.width).toBeLessThanOrEqual(pane.width + 2 + 0.01);
  expect(onLine!.y).toBeLessThan(line.y + line.height / 2);
  expect(onLine!.y + onLine!.height).toBeGreaterThan(line.y + line.height / 2);
  // The line under it can still be clicked through the lens.
  await a.page.mouse.click(line.x + 4, line.y + line.height / 2);
  await expect(a.page.getByLabel('Item name')).toBeVisible();
  // Leaving the receipt puts the lens away.
  await a.page.mouse.move(pane.x + pane.width + 300, pane.y);
  await expect(lens).toBeHidden();

  // A click on the receipt away from its lines opens what the reader sees, with the same glass.
  await a.page.mouse.click(pane.x + 6, pane.y + 6);
  const viewer = a.page.getByRole('dialog', { name: 'What the reader sees' });
  await expect(viewer).toBeVisible();
  const picture = await viewer.getByTestId('receipt-viewer-svg').boundingBox();
  if (picture === null) throw new Error('no viewer picture');
  await a.page.mouse.move(picture.x + picture.width / 2, picture.y + picture.height / 2);
  await expect(viewer.getByTestId('magnifier-lens')).toBeVisible();
  await a.page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
});

test('a mouse drag on the cut-out of an item read in several places shows the next place', async ({
  newDevice,
  watch,
  browser,
}) => {
  test.setTimeout(180_000);
  const { a } = await startFlat(newDevice, watch);
  await openScan(a.page);
  const rows: TillRow[] = [
    ['CORNER SHOP', ''],
    ['', ''],
    ['Sourdough loaf', '£2.60'],
    ['Oat drink 1L', '£1.45'],
    ['Sourdough loaf', '£2.60'],
    ['', ''],
    ['TOTAL', '£6.65'],
  ];
  const height = TILL_TOP * 2 + TILL_ROW * rows.length;
  const pdf = await htmlPdf(browser, tillHtml(rows), { width: '302px', height: `${height}px` });
  await pick(a.page, [pdfPart('shop.pdf', pdf)]);
  await reviewOpen(a.page);
  const sheet = await openScannedItem(a.page, 'Sourdough loaf ×2');
  await expect(sheet.getByText('1 of 2 on the receipt · swipe')).toBeVisible();
  const peek = (await sheet.getByRole('figure').boundingBox())!;
  const y = peek.y + peek.height / 2;
  await a.page.mouse.move(peek.x + peek.width * 0.8, y);
  await a.page.mouse.down();
  await a.page.mouse.move(peek.x + peek.width * 0.5, y, { steps: 5 });
  await a.page.mouse.move(peek.x + peek.width * 0.2, y, { steps: 5 });
  await a.page.mouse.up();
  await expect(sheet.getByText('2 of 2 on the receipt · swipe')).toBeVisible();
});

test('on a wide window the scan starts in the New expense panel and takes the window once read', async ({
  newDevice,
  watch,
  browser,
}) => {
  test.setTimeout(180_000);
  const { a } = await startFlat(newDevice, watch);
  await a.page.setViewportSize({ width: 1440, height: 900 });
  await a.page.getByRole('link', { name: 'Balances' }).first().click();
  const greeting = a.page.getByRole('heading', { name: /^Hi, / });
  await expect(greeting).toBeVisible();
  // Scan receipt on Balances: Read a receipt opens beside Balances, in the panel.
  await a.page.getByRole('link', { name: 'Scan receipt' }).first().click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Read a receipt' })).toBeVisible();
  await expect(greeting).toBeVisible();
  const pdf = await htmlPdf(browser, tillHtml(TILL), {
    width: '302px',
    height: `${TILL_HEIGHT}px`,
  });
  await pick(a.page, [pdfPart('grocer.pdf', pdf)]);
  await reviewOpen(a.page);
  // Read: the scan has the whole window, with the receipt beside the list.
  await expect(greeting).toBeHidden();
  await expect(a.page.locator('.receipt-pane')).toBeVisible();
  expect(await lines(a.page)).toEqual(TILL_ITEMS.map(([n, p]) => [n, p]));
  // Its New expense keeps the receipt beside it.
  await a.page.getByRole('button', { name: 'Use these items' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'New expense' })).toBeVisible();
  await expect(a.page.locator('.receipt-pane')).toBeVisible();
  await expect(greeting).toBeHidden();
});
