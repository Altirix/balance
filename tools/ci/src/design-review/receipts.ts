import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { chromiumLaunchOptions } from '../chromium.js';
import {
  RECEIPTS_DIR,
  RECEIPTS_INDEX,
  fixtureReceipts,
  loadDesignFixture,
  receiptPictures,
  receiptRowsHash,
  type ReceiptRow,
} from '../design-map.js';

/**
 * `pnpm design:receipts`: draws each photo of the fixture's receipts (docs/design/fixture.json)
 * as a PNG in docs/design/receipts, like a till receipt: rows of left and right text in a mono
 * font on white. Spec 49 gives these files to the scan, and the scan boards show the same files,
 * so the app reads exactly the receipt the boards draw. receipts.json keeps a hash of the rows
 * each picture was drawn from; a test fails when the rows change and the pictures do not.
 */
export async function designReceipts(): Promise<string[]> {
  const receipts = fixtureReceipts(loadDesignFixture());
  // The system's DejaVu Sans Mono with no font hinting, as the e2e browser draws: the reader reads these
  // pictures as it reads theirs (the boards' pinned subset made it read "club Sandwich").
  const browser = await chromium.launch({
    ...chromiumLaunchOptions(),
    args: ['--font-render-hinting=none'],
  });
  const index: Record<string, string> = {};
  try {
    const page = await browser.newPage();
    mkdirSync(RECEIPTS_DIR, { recursive: true });
    for (const [name, receipt] of receipts) {
      const paths = receiptPictures(name, receipt.photos.length);
      for (const [i, rows] of receipt.photos.entries()) {
        const path = paths[i] ?? '';
        writeFileSync(path, await drawReceipt(page, rows));
        index[path.slice(RECEIPTS_DIR.length + 1)] = receiptRowsHash(rows);
      }
    }
  } finally {
    await browser.close();
  }
  writeFileSync(RECEIPTS_INDEX, `${JSON.stringify(index, null, 2)}\n`);
  return Object.keys(index);
}

/** One photo: rows of left and right text, like a till receipt, as a PNG. */
async function drawReceipt(
  page: import('playwright').Page,
  rows: readonly ReceiptRow[],
): Promise<Buffer> {
  const url = await page.evaluate(async (lines) => {
    const font = '52px "DejaVu Sans Mono"';
    await document.fonts.load(font);
    const width = 1000;
    const row = 90;
    const top = 50;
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
