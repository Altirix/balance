import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { chromiumLaunchOptions } from '../src/chromium.js';
import { driftScore } from '../src/design-review/drift.js';

const cells = { cell: 10, threshold: 16, shift: 1 };

let browser: Browser;
let page: Page;

// A browser start can take over ten seconds on a busy CI runner.
const LAUNCH_TIMEOUT_MS = 60_000;

beforeAll(async () => {
  browser = await chromium.launch(chromiumLaunchOptions());
  page = await browser.newPage();
}, LAUNCH_TIMEOUT_MS);
afterAll(async () => {
  await browser.close();
});

/** A 100 by 100 white PNG with a black square at `x`, `y` (20 by 20). */
async function picture(x: number, y: number): Promise<Buffer> {
  const url = await page.evaluate(
    ({ x, y }) => {
      const canvas = document.createElement('canvas');
      canvas.width = 100;
      canvas.height = 100;
      const ctx = canvas.getContext('2d');
      if (ctx === null) throw new Error('no 2d canvas');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 100, 100);
      ctx.fillStyle = '#000000';
      ctx.fillRect(x, y, 20, 20);
      return canvas.toDataURL('image/png');
    },
    { x, y },
  );
  return Buffer.from(url.split(',')[1] ?? '', 'base64');
}

describe('drift score', () => {
  it('counts a part that moved', async () => {
    const score = await driftScore(page, await picture(10, 10), await picture(60, 60), cells);

    expect(score).toBeGreaterThan(0);
  });

  it('leaves out the hidden boxes on both sides, such as a time the server stamps', async () => {
    const hidden = [{ x: 0, y: 0, width: 50, height: 50 }];

    const score = await driftScore(
      page,
      await picture(10, 10),
      await picture(25, 20),
      cells,
      hidden,
    );

    expect(score).toBe(0);
  });
});
