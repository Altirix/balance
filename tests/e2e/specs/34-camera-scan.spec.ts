import { writeFile } from 'node:fs/promises';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { openTab, startFlat } from '../support/app.ts';
import { expect, PHONE, test, type Device } from '../support/fixtures.ts';

/*
 * The guided receipt camera (F14, 02 Architecture 13.3) with Chromium's fake camera and the REAL
 * reader (PaddleOCR in ONNX Runtime Web). The test draws a long coded receipt, makes a video of it scrolling down (an MJPEG file:
 * hold at the top, move down, hold, move down, hold), and starts a second Chromium that plays the
 * file as its camera. The app guides, takes three photos by itself when about a third of the last
 * photo is still in view, shows the joined preview, and reads the photos one by one.
 *
 * What this proves: the camera wiring under the production headers (Permissions-Policy and CSP),
 * the guidance and auto capture on a moving picture, the hand over to the stitch, and that nothing
 * leaves the device. What it does NOT prove: the thresholds on a real phone. The fake camera is
 * clean, flat, sharp, and evenly lit.
 */

/** One item: name, item number, price. Tax code Z for all. */
const ITEMS = [
  ['APPLES BRAEBURN', '200101', '2.10'],
  ['BAGELS PLAIN', '200202', '1.65'],
  ['CARROTS 1KG', '200303', '0.95'],
  ['DATES MEDJOOL', '200404', '4.50'],
  ['ESPRESSO BEANS', '200505', '7.25'],
  ['FETA 200G', '200606', '2.40'],
  ['GINGER ROOT', '200707', '0.80'],
  ['HUMMUS', '200808', '1.95'],
  ['ICE CREAM', '200909', '3.60'],
  ['JAM STRAWBERRY', '201010', '2.20'],
  ['KALE 200G', '201111', '1.30'],
  ['LEMONS', '201212', '1.15'],
  ['MANGO', '201313', '1.75'],
  ['NOODLES', '201414', '2.05'],
  ['OATS 1KG', '201515', '1.85'],
] as const;
const TOTAL = '35.50';

/** Size of the fake camera picture (portrait), and the scene. */
const FRAME = { width: 720, height: 960 } as const;
/** Where each photo should be taken: about 32 percent overlap. */
const STOPS = [0, 650, 1300] as const;
const SCENE_HEIGHT = 1300 + FRAME.height;
const PAPER = { left: 60, right: 660, top: 150, bottom: SCENE_HEIGHT - 150 } as const;
const PITCH = 54;
const FPS = 30;

/** The rows of the receipt as [left text, right text]. */
function receiptRows(): [string, string][] {
  return [
    ['WAREHOUSE CLUB', ''],
    ...ITEMS.flatMap(([name, number, price]): [string, string][] => [
      [name, ''],
      [`${number}   1x   ${price}`, `${price} Z`],
    ]),
    ['**** END OF RETRIEVAL ****', ''],
    ['**** TOTAL(INCL. VAT)', TOTAL],
    [`TOTAL NUMBER OF ITEMS SOLD = ${ITEMS.length}`, ''],
  ];
}

/**
 * The scene rows of a sweep: a short wait at the top (to tap Start), then one steady move down
 * the receipt that never stops, with a hand's tremor of a few pixels all along, then a wait at the
 * bottom (where the sweep ends by itself).
 */
function sweepSchedule(): number[] {
  const frames: number[] = [];
  let k = 0;
  const tremor = () => Math.round(3 * Math.sin(k * 1.7) + 2 * Math.sin(k * 0.6));
  const at = (y: number) => {
    frames.push(Math.max(0, Math.min(STOPS[2], y + tremor())));
    k += 1;
  };
  for (let i = 0; i < 5 * FPS; i += 1) at(0);
  const n = 7 * FPS;
  for (let i = 1; i <= n; i += 1) at((STOPS[2] * i) / n);
  for (let i = 0; i < 40 * FPS; i += 1) at(STOPS[2]);
  return frames;
}

/** The scene row at the top of the picture for each frame of the video. */
function schedule(): number[] {
  const frames: number[] = [];
  const hold = (y: number, seconds: number) => {
    for (let i = 0; i < seconds * FPS; i += 1) frames.push(y);
  };
  const move = (from: number, to: number, seconds: number) => {
    const n = seconds * FPS;
    for (let i = 1; i <= n; i += 1) frames.push(Math.round(from + ((to - from) * i) / n));
  };
  hold(STOPS[0], 4);
  move(STOPS[0], STOPS[1], 1.5);
  hold(STOPS[1], 3);
  move(STOPS[1], STOPS[2], 1.5);
  // The last stop holds long: the video starts again from the top when it ends.
  hold(STOPS[2], 40);
  return frames;
}

/** Draws the scene in a page and returns a JPEG of the picture at each row asked. */
async function drawFrames(page: Page, tops: number[]): Promise<Map<number, Buffer>> {
  const rows = receiptRows();
  const jpegs = await page.evaluate(
    ({ rows, tops, frame, paper, pitch, height }) => {
      const scene = document.createElement('canvas');
      scene.width = frame.width;
      scene.height = height;
      const s = scene.getContext('2d');
      if (s === null) throw new Error('no canvas');
      s.fillStyle = '#4a3f36';
      s.fillRect(0, 0, frame.width, height);
      s.fillStyle = '#fbfaf7';
      s.fillRect(paper.left, paper.top, paper.right - paper.left, paper.bottom - paper.top);
      s.fillStyle = '#111111';
      s.font = '30px "DejaVu Sans Mono", "Courier New", monospace';
      s.textBaseline = 'top';
      let y = paper.top + 50;
      for (const [left, right] of rows) {
        s.textAlign = 'left';
        s.fillText(left, paper.left + 30, y);
        s.textAlign = 'right';
        s.fillText(right, paper.right - 30, y);
        y += pitch;
      }
      const view = document.createElement('canvas');
      view.width = frame.width;
      view.height = frame.height;
      const v = view.getContext('2d');
      if (v === null) throw new Error('no canvas');
      return tops.map((top) => {
        v.drawImage(scene, 0, top, frame.width, frame.height, 0, 0, frame.width, frame.height);
        return view.toDataURL('image/jpeg', 0.9).split(',')[1] ?? '';
      });
    },
    { rows, tops, frame: FRAME, paper: PAPER, pitch: PITCH, height: SCENE_HEIGHT },
  );
  return new Map(tops.map((top, i) => [top, Buffer.from(jpegs[i] ?? '', 'base64')]));
}

/** A new phone in the camera browser, watched like the phones of the fixtures. */
function cameraDevices(
  browser: Browser,
  appUrl: string,
  watch: { problems: string[]; requests: string[] },
): { newDevice: (name: string) => Promise<Device>; close: () => Promise<void> } {
  const contexts: BrowserContext[] = [];
  return {
    newDevice: async (name) => {
      const context = await browser.newContext({
        baseURL: appUrl,
        viewport: PHONE,
        locale: 'en-GB',
        timezoneId: 'Europe/London',
        permissions: ['clipboard-read', 'clipboard-write', 'camera'],
      });
      contexts.push(context);
      await context.addInitScript(`
        document.addEventListener('securitypolicyviolation', (e) => {
          console.error('securitypolicyviolation: ' + e.violatedDirective + ' ' + e.blockedURI);
        });
      `);
      context.on('request', (request) => watch.requests.push(request.url()));
      const page = await context.newPage();
      page.on('console', (message) => {
        if (message.type() === 'error') watch.problems.push(`[${name}] ${message.text()}`);
      });
      page.on('pageerror', (error) => watch.problems.push(`[${name}] pageerror: ${error.message}`));
      return { name, context, page };
    },
    close: async () => {
      await Promise.all(contexts.map((c) => c.close()));
    },
  };
}

test('the guided camera takes three overlapping photos of a long receipt and reads them', async ({
  newDevice,
  playwright,
  watch,
  appUrl,
}, testInfo) => {
  test.setTimeout(480_000);

  // The video of the receipt, made at test time with the canvas of a plain page.
  const painter = await newDevice('painter');
  const frames = schedule();
  const pictures = await drawFrames(painter.page, [...new Set(frames)]);
  const feed = testInfo.outputPath('receipt-feed.mjpeg');
  await writeFile(feed, Buffer.concat(frames.map((top) => pictures.get(top) as Buffer)));

  const browser = await playwright.chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${feed}`,
    ],
  });
  const devices = cameraDevices(browser, appUrl, watch);
  try {
    const { a } = await startFlat(devices.newDevice, watch);
    const page = a.page;
    await openTab(page, 'Expenses');
    await page
      .getByRole('link', { name: /^Add (the first )?expense$/ })
      .first()
      .click();
    await page.getByRole('link', { name: 'Scan receipt' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Scan receipt' })).toBeVisible();

    // The camera opens, finds the paper, and takes the first photo by itself.
    await page.getByRole('button', { name: 'Scan with camera' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Scan with camera' })).toBeVisible();
    // The camera opens on the sweep; this test is about single photos.
    await page.getByRole('radio', { name: 'Photos' }).check();
    await expect(page.getByTestId('camera-outline')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('camera-count')).toHaveText('1 of 12 photos', {
      timeout: 15_000,
    });
    const said = new Set<string>();
    const listen = setInterval(() => {
      void page
        .getByTestId('camera-guidance')
        .textContent()
        .then((text) => said.add(text ?? ''))
        .catch(() => undefined);
    }, 100);
    // The video moves down: the next two photos come by themselves at about a third overlap.
    await expect(page.getByTestId('camera-count')).toHaveText('3 of 12 photos', {
      timeout: 20_000,
    });
    clearInterval(listen);
    console.log(`camera e2e: guidance seen ${JSON.stringify([...said])}`);
    expect([...said].some((t) => t.startsWith('Move down the receipt'))).toBe(true);
    await expect(page.getByTestId('camera-strip').getByRole('listitem')).toHaveCount(3);

    // Done: the camera stops, and the joined preview shows before the reading.
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Check the photos' })).toBeVisible();
    const joined = page.getByTestId('camera-joined');
    await expect(joined).toBeVisible();
    const shape = await joined.evaluate((img) => [
      (img as HTMLImageElement).naturalWidth,
      (img as HTMLImageElement).naturalHeight,
    ]);
    // Three photos placed by the measured travel: about 1 + 0.68 + 0.68 picture heights.
    const expected = (360 * (SCENE_HEIGHT - 0)) / FRAME.width;
    console.log(`camera e2e: joined preview ${JSON.stringify(shape)}, expected height ${expected}`);
    expect(Math.abs((shape[1] ?? 0) - expected)).toBeLessThan(expected * 0.05);
    const tracks = await page.evaluate(() =>
      Array.from(document.querySelectorAll('video')).map((v) => v.srcObject !== null),
    );
    expect(tracks).toEqual([]);
    await expect(page.getByTestId('camera-pieces').getByRole('listitem')).toHaveCount(3);

    // The reader reads the three photos and joins them.
    await page.getByRole('button', { name: 'Read the receipt' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible({
      timeout: 420_000,
    });
    const prices = await page
      .getByLabel('Price', { exact: true })
      .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    console.log(`camera e2e: prices ${JSON.stringify(prices)}`);
    await expect(page.getByTestId('scan-merge-summary')).toHaveText(
      `3 photos, ${ITEMS.length} items`,
    );
    expect(prices).toEqual(ITEMS.map(([, , price]) => price));
    await expect(page.getByLabel('Total on the receipt')).toHaveValue(TOTAL);

    // Nothing left the device, and no photo is in the session storage.
    expect(watch.requests.filter((u) => /\/v1\/groups\/[^/]+\/scan/.test(u))).toEqual([]);
    // PaddleOCR read the photos (its files, not Tesseract's), from the app origin only.
    const reader = watch.requests.filter((u) => u.includes('/ocr/'));
    expect(reader.some((u) => u.includes('/ocr/ppocrv4-en-1-ort1.31.1/'))).toBe(true);
    expect(reader.some((u) => u.includes('/ocr/7.0.0/'))).toBe(false);
    expect(reader.every((u) => new URL(u).origin === new URL(appUrl).origin)).toBe(true);
    const stored = await page.evaluate(() => JSON.stringify({ ...window.sessionStorage }));
    expect(stored).not.toContain('receipt-camera');
    expect(stored).not.toContain('data:image');
  } finally {
    await devices.close();
    await browser.close();
  }
});

test('a sweep down a long receipt, never still, gives covering pieces that read in full', async ({
  newDevice,
  playwright,
  watch,
  appUrl,
}, testInfo) => {
  test.setTimeout(480_000);
  const painter = await newDevice('painter');
  const frames = sweepSchedule();
  const pictures = await drawFrames(painter.page, [...new Set(frames)]);
  const feed = testInfo.outputPath('receipt-sweep.mjpeg');
  await writeFile(feed, Buffer.concat(frames.map((top) => pictures.get(top) as Buffer)));

  const browser = await playwright.chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${feed}`,
    ],
  });
  const devices = cameraDevices(browser, appUrl, watch);
  try {
    const { a } = await startFlat(devices.newDevice, watch);
    const page = a.page;
    page.on('console', (m) => { if (m.text().startsWith('SWEEPDBG')) console.log(m.text()); });
    await openTab(page, 'Expenses');
    await page
      .getByRole('link', { name: /^Add (the first )?expense$/ })
      .first()
      .click();
    await page.getByRole('link', { name: 'Scan receipt' }).click();
    await page.getByRole('button', { name: 'Scan with camera' }).click();
    await expect(page.getByRole('radio', { name: 'Sweep' })).toBeChecked();
    await expect(page.getByTestId('camera-outline')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Start' }).click();
    // The sweep keeps pieces as the video moves, and ends by itself when it stays at the bottom.
    await expect(page.getByTestId('camera-sweep-kept')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Check the photos' })).toBeVisible({
      timeout: 30_000,
    });
    const count = await page.getByTestId('camera-pieces').getByRole('listitem').count();
    console.log(`camera e2e sweep: ${count} pieces chosen`);
    expect(count).toBeGreaterThanOrEqual(3);
    expect(count).toBeLessThanOrEqual(6);
    await page.getByRole('button', { name: 'Read the receipt' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible({
      timeout: 420_000,
    });
    const prices = await page
      .getByLabel('Price', { exact: true })
      .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    console.log(`camera e2e sweep: prices ${JSON.stringify(prices)}`);
    expect(prices).toEqual(ITEMS.map(([, , price]) => price));
    await expect(page.getByLabel('Total on the receipt')).toHaveValue(TOTAL);
    expect(watch.requests.filter((u) => /\/v1\/groups\/[^/]+\/scan/.test(u))).toEqual([]);
  } finally {
    await devices.close();
    await browser.close();
  }
});
