import type { Page } from '@playwright/test';
import { startFlat, openScan, escapeRegExp } from '../support/app.ts';
import {
  expectScanned,
  openScannedItem,
  scannedFooter,
  scannedLines,
  scannedRows,
} from '../support/scanned.ts';
import { expect, test } from '../support/fixtures.ts';

/*
 * Compare of the two readers. The reader on the device is the REAL engine on a receipt that the
 * test draws itself. The reader on the server is the fake runtime of the harness, set to a draft
 * that differs in one price (the croissant) and has one extra line (a bagel). The test checks
 * the words before the photos go to the server, the differences in the compare view, a pick of
 * sides, the flags on the Scanned receipt, a reading taken for one line in its item sheet, the
 * line only one reader found left out, and the total that the screen ends with.
 *
 * What this proves: the wiring of both readers into one compare, with the real device engine and
 * the real server route. It does not prove how well a real model reads.
 */

const ITEMS = [
  ['Latte', '3.50'],
  ['Croissant', '2.75'],
  ['Club Sandwich', '8.95'],
] as const;
const TAX = '1.52';
const TOTAL = '16.72';

// The server reads the croissant as 2.57 and finds a bagel that the receipt does not have.
// The names are the ones the device read, so the readers differ only where this test means them to: the look of
// the drawn letters depends on the fonts of the machine, and a misread name must not add a difference.
function serverAnswer(names: readonly string[]): string {
  const item = (name: string, price: string) => ({
    name,
    quantity: 1,
    unit_price: price,
    line_price: price,
  });
  return JSON.stringify({
    currency: 'GBP',
    items: [
      item(names[0] ?? '', '3.50'),
      item(names[1] ?? '', '2.57'),
      item(names[2] ?? '', '8.95'),
      item('Bagel', '1.50'),
    ],
    tax: TAX,
    tip: null,
    discount: null,
    total: TOTAL,
    tax_included: false,
  });
}

// One switch for all phones in the harness.
test.describe.configure({ mode: 'serial' });

async function drawReceipt(page: Page): Promise<Buffer> {
  const dataUrl = await page.evaluate(
    ({ items, tax, total }) => {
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
      row('Subtotal', '15.20');
      row('Tax', tax);
      row('TOTAL', total);
      return canvas.toDataURL('image/png');
    },
    { items: ITEMS, tax: TAX, total: TOTAL },
  );
  return Buffer.from(dataUrl.split(',')[1] ?? '', 'base64');
}

test('the two readers are compared: differences shown, sides picked, marks resolved, total right', async ({
  newDevice,
  watch,
  setScan,
  scanCalls,
}) => {
  test.setTimeout(300_000);
  watch.allowConsole.push(/Estimating resolution as/);
  await setScan({ on: true, answer: serverAnswer([]), provider: 'anthropic', maxPhotos: 2 });
  const { a } = await startFlat(newDevice, watch);
  const page = a.page;
  await openScan(page);

  // Comparing is both readers on at the capture screen. Only on-device OCR is on by default.
  await expect(page.getByRole('button', { name: 'On-device OCR' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('button', { name: 'External LLM' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );

  // 1. The device reads the drawn receipt with the real engine.
  const png = await drawReceipt(page);
  await page
    .getByTestId('scan-file-input')
    .setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: png });
  await expectScanned(page, 240_000);
  await expect(scannedFooter(page)).toContainText(`receipt total £\u202f${TOTAL}`);
  expect(await scanCalls()).toHaveLength(0);
  const names = (await scannedLines(page)).map((l) => l.name);
  expect(names).toHaveLength(ITEMS.length);
  for (const name of names) expect(name.trim()).not.toBe('');
  const second = escapeRegExp(names[1] ?? '');
  await setScan({ on: true, answer: serverAnswer(names), provider: 'anthropic', maxPhotos: 2 });

  // 2. The photos go to the server only after the words and a tap.
  await page.getByRole('button', { name: /^Compare with the LLM/ }).click();
  const consent = page.getByTestId('compare-consent');
  await expect(consent).toBeVisible();
  await expect(consent.getByTestId('compare-privacy')).toContainText("Anthropic's Claude API");
  await expect(consent.getByTestId('compare-privacy')).not.toContainText('card number');
  expect(await scanCalls()).toHaveLength(0);
  await consent.getByRole('button', { name: 'Send the photos and compare' }).click();

  // 3. The compare view shows what differs.
  const view = page.getByTestId('compare-view');
  await expect(view).toBeVisible({ timeout: 60_000 });
  expect(await scanCalls()).toHaveLength(1);
  await expect(view.getByTestId('compare-head-device-state')).toContainText(
    'Adds up to the printed total',
  );
  await expect(view.getByTestId('compare-head-server-state')).toContainText('Does not add up');
  const rows = view.getByTestId('compare-row');
  // Polled as text, so a wrong count shows which lines the readers differ on.
  await expect
    .poll(async () => (await rows.allInnerTexts()).map((text) => text.replace(/\s+/g, ' ')), {
      timeout: 15_000,
    })
    .toHaveLength(2);
  await expect(rows.first()).toContainText('Readers differ');
  await expect(rows.first().locator('[data-field="price"]')).toHaveCount(2);
  await expect(rows.first()).toContainText('≠');
  await expect(rows.nth(1)).toContainText('Only in the external LLM');
  // The side that balances is chosen to start with.
  await expect(view.getByTestId('compare-footer')).toContainText('They match.');

  // 4. Pick the server for the croissant: the footer follows.
  await view
    .getByRole('radio', { name: new RegExp(`^${second}.*use the external LLM reading$`) })
    .check();
  await expect(view.getByTestId('compare-footer')).toContainText('The difference is');
  await view.getByRole('button', { name: 'Use this result' }).click();

  // 5. The Scanned receipt keeps the result and flags what is still open (board ScanItemsFlags).
  await expectScanned(page);
  const croissant = scannedRows(page).nth(1);
  await expect(croissant).toContainText('OCR and LLM differ');
  const bagel = page.locator('.ghost-line').filter({ hasText: 'Bagel' });
  await expect(bagel).toContainText('Only the LLM found this');
  await expect(page.getByRole('button', { name: 'Add an adjustment line' })).toBeVisible();

  // 6. Take the on-device OCR reading for the croissant, in its item sheet.
  const sheet = await openScannedItem(page, names[1] ?? '');
  const reads = sheet.getByRole('region', { name: 'What each reader found' });
  await reads.getByRole('button', { name: 'Use what On-device OCR read' }).click();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(croissant).toContainText('2.75');

  // 7. The bagel stays out: it is not added unless Add is tapped.
  await expect(bagel).toBeVisible();

  // 8. The screen ends with the right total.
  await expect(scannedFooter(page)).toHaveText(
    `Items £\u202f${TOTAL} · receipt total £\u202f${TOTAL}`,
  );
  await expect(page.getByRole('button', { name: 'Add an adjustment line' })).toHaveCount(0);
  const prices = (await scannedLines(page)).map((l) => l.price);
  expect(prices).toEqual(ITEMS.map(([, price]) => price));
});
