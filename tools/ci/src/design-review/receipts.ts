import { mkdirSync, writeFileSync } from 'node:fs';
import type { Page } from 'playwright';
import {
  RECEIPTS_DIR,
  RECEIPTS_INDEX,
  fixtureReceipts,
  loadDesignFixture,
  receiptPictures,
  receiptRowsHash,
  type ReceiptRow,
} from './map.js';
import { withBrowser } from './pictures.js';

/**
 * `pnpm design:receipts`: draws each photo of the fixture's receipts as a PNG in
 * docs/design/receipts, like a till receipt. Spec 49 scans these files and the scan boards show
 * them, so the app reads exactly the receipt the boards draw. receipts.json keeps a hash of the
 * rows each picture was drawn from, so a test fails when the rows change and the pictures do not.
 */
export async function designReceipts(): Promise<string[]> {
  const index: Record<string, string> = {};
  // DejaVu Sans Mono with no hinting, as the e2e browser draws: the reader reads these as it
  // reads theirs (the boards' pinned subset made it read "club Sandwich").
  await withBrowser(
    async (browser) => {
      const page = await browser.newPage();
      mkdirSync(RECEIPTS_DIR, { recursive: true });
      for (const [name, receipt] of fixtureReceipts(loadDesignFixture())) {
        const paths = receiptPictures(name, receipt.photos.length);
        for (const [i, rows] of receipt.photos.entries()) {
          writeFileSync(paths[i] ?? '', await drawReceipt(page, rows));
          index[`${name}-${i + 1}.png`] = receiptRowsHash(rows);
        }
      }
    },
    { args: ['--font-render-hinting=none'] },
  );
  writeFileSync(RECEIPTS_INDEX, `${JSON.stringify(index, null, 2)}\n`);
  return Object.keys(index);
}

async function drawReceipt(page: Page, rows: readonly ReceiptRow[]): Promise<Buffer> {
  const url = await page.evaluate(async (lines) => {
    const font = '52px "DejaVu Sans Mono"';
    await document.fonts.load(font);
    const [width, row, top] = [1000, 90, 50];
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = row * lines.length + 2 * top;
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no canvas');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    ctx.font = `${font}, monospace`;
    ctx.textBaseline = 'top';
    lines.forEach(([left, right], i) => {
      ctx.textAlign = 'left';
      ctx.fillText(left, 40, top + i * row);
      ctx.textAlign = 'right';
      ctx.fillText(right, width - 40, top + i * row);
    });
    return canvas.toDataURL('image/png');
  }, rows);
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
}
