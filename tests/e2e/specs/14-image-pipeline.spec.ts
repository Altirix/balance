import type { Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';
import { installImageFixtures } from '../support/image-fixtures.ts';
import { bundleImagePipeline, PIPELINE_GLOBAL, PIPELINE_PATH } from '../support/image-bundle.ts';

type Pipeline = typeof import('../../../apps/web/src/features/attachments/image.ts') &
  Pick<
    typeof import('../../../packages/schema/src/image-file.ts'),
    'isCleanImage' | 'readImageFile'
  >;

declare global {
  interface Window {
    BalanceImage: Pipeline;
  }
}

/**
 * Test hook (the least invasive one): the production bundle exposes nothing. The spec compiles
 * the real module from source with esbuild, serves it from the app origin with `page.route`,
 * and loads it with a script tag. The page keeps its real CSP (`script-src 'self'`), so the
 * script is allowed only because it comes from the app origin, and any CSP violation fails the
 * test through the `watch` fixture. No file in apps/web or the harness changes.
 */
async function openPipelinePage(page: Page, appUrl: string): Promise<void> {
  const source = await bundleImagePipeline();
  await page.route(`**${PIPELINE_PATH}`, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: source }),
  );
  await page.addInitScript(installImageFixtures);
  await page.goto(appUrl);
  await page.addScriptTag({ url: PIPELINE_PATH });
  await page.waitForFunction((name) => name in window, PIPELINE_GLOBAL);
}

interface Summary {
  mime: string;
  width: number;
  height: number;
  bytes: number;
  blobSize: number;
  blobType: string;
  sha256: string;
  independentSha256: string;
  clean: boolean;
  found: string[];
  inputFound: string[];
  leaked: string[];
  top: number[];
  bottom: number[];
  left: number[];
  right: number[];
}

interface Case {
  kind: 'jpeg' | 'png';
  width: number;
  height: number;
  orientation?: number;
  secrets?: boolean;
}

/** Builds the input in the page, runs the pipeline, and reads facts about the output. */
function run(page: Page, input: Case): Promise<Summary> {
  return page.evaluate(async (c) => {
    const f = window.imageFixtures;
    const bytes =
      c.kind === 'jpeg'
        ? await f.jpeg({
            width: c.width,
            height: c.height,
            ...(c.orientation === undefined ? {} : { orientation: c.orientation }),
            ...(c.secrets === undefined ? {} : { secrets: c.secrets }),
          })
        : await f.pngWithAlpha(c.width, c.height);
    const file = new Blob([bytes], { type: c.kind === 'jpeg' ? 'image/jpeg' : 'image/png' });
    const out = await window.BalanceImage.prepareImage(file);
    const outBytes = new Uint8Array(await out.blob.arrayBuffer());
    const digest = await crypto.subtle.digest('SHA-256', outBytes);
    const { isCleanImage, readImageFile } = window.BalanceImage;
    const leaked = ['Exif', 'GPS', 'Secret Street', 'secret', 'xmpmeta', 'ICC_PROFILE'].filter(
      (text) => f.indexOfText(outBytes, text) !== -1,
    );
    return {
      mime: out.mime,
      width: out.width,
      height: out.height,
      bytes: out.bytes,
      blobSize: out.blob.size,
      blobType: out.blob.type,
      sha256: out.sha256,
      independentSha256: Array.from(new Uint8Array(digest), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join(''),
      clean: isCleanImage(outBytes),
      found: readImageFile(outBytes)?.metadata ?? [],
      inputFound: readImageFile(bytes)?.metadata ?? [],
      leaked,
      top: await f.pixel(out.blob, 0.5, 0.1),
      bottom: await f.pixel(out.blob, 0.5, 0.9),
      left: await f.pixel(out.blob, 0.1, 0.5),
      right: await f.pixel(out.blob, 0.9, 0.5),
    };
  }, input);
}

const isRed = (p: number[]): boolean =>
  (p[0] ?? 0) > 200 && (p[1] ?? 255) < 60 && (p[2] ?? 255) < 60;
const isBlue = (p: number[]): boolean =>
  (p[2] ?? 0) > 200 && (p[0] ?? 255) < 60 && (p[1] ?? 255) < 60;

test('a big photo with EXIF orientation, GPS, XMP, and a comment is upright, 1600 px, WebP, and clean', async ({
  newDevice,
  appUrl,
}) => {
  const { page } = await newDevice('A');
  await openPipelinePage(page, appUrl);

  // Stored 3200 x 2000, orientation 6 (rotate 90 degrees clockwise): shown 2000 x 3200.
  const result = await run(page, {
    kind: 'jpeg',
    width: 3200,
    height: 2000,
    orientation: 6,
    secrets: true,
  });

  // The input really carried the metadata, so the clean result means something.
  expect(result.inputFound).toEqual(
    expect.arrayContaining(['APP1 Exif', 'APP1 XMP', 'COM comment']),
  );

  expect(result.mime).toBe('image/webp');
  expect(result.blobType).toBe('image/webp');
  expect(result.width).toBe(1000);
  expect(result.height).toBe(1600);
  expect(result.bytes).toBe(result.blobSize);
  expect(result.bytes).toBeGreaterThan(0);
  expect(result.bytes).toBeLessThanOrEqual(2 * 1024 * 1024);

  // Orientation applied: the red left half of the stored picture is now the top half.
  expect(isRed(result.top), `top ${result.top}`).toBe(true);
  expect(isBlue(result.bottom), `bottom ${result.bottom}`).toBe(true);

  // No EXIF, GPS, XMP, comment, or ICC in the output.
  expect(result.clean).toBe(true);
  expect(result.found).toEqual([]);
  expect(result.leaked).toEqual([]);

  // The hash is the SHA-256 of the output bytes.
  expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(result.sha256).toBe(result.independentSha256);
});

test('a wide photo shrinks to 1600 on its long side and keeps its ratio', async ({
  newDevice,
  appUrl,
}) => {
  const { page } = await newDevice('A');
  await openPipelinePage(page, appUrl);
  const result = await run(page, { kind: 'jpeg', width: 4000, height: 1000 });
  expect([result.width, result.height]).toEqual([1600, 400]);
  expect(isRed(result.left)).toBe(true);
  expect(isBlue(result.right)).toBe(true);
  expect(result.clean).toBe(true);
});

test('a small photo is never scaled up, and orientation 8 swaps its sides', async ({
  newDevice,
  appUrl,
}) => {
  const { page } = await newDevice('A');
  await openPipelinePage(page, appUrl);
  const plain = await run(page, { kind: 'jpeg', width: 640, height: 480 });
  expect([plain.width, plain.height]).toEqual([640, 480]);
  // Orientation 8 rotates 90 degrees counter-clockwise: the red left half ends at the bottom.
  const turned = await run(page, {
    kind: 'jpeg',
    width: 640,
    height: 480,
    orientation: 8,
    secrets: true,
  });
  expect([turned.width, turned.height]).toEqual([480, 640]);
  expect(isBlue(turned.top), `top ${turned.top}`).toBe(true);
  expect(isRed(turned.bottom), `bottom ${turned.bottom}`).toBe(true);
  expect(turned.clean).toBe(true);
  expect(turned.leaked).toEqual([]);
});

test('a PNG with transparency keeps its alpha in the WebP output', async ({
  newDevice,
  appUrl,
}) => {
  const { page } = await newDevice('A');
  await openPipelinePage(page, appUrl);
  const result = await run(page, { kind: 'png', width: 400, height: 300 });
  expect(result.mime).toBe('image/webp');
  expect([result.width, result.height]).toEqual([400, 300]);
  expect(result.left[3]).toBe(0);
  expect(result.right[3]).toBe(255);
  expect(result.clean).toBe(true);
});

test('the pipeline refuses bad input with typed errors', async ({ newDevice, appUrl }) => {
  const { page } = await newDevice('A');
  await openPipelinePage(page, appUrl);
  const codes = await page.evaluate(async () => {
    const { prepareImage, ImageError } = window.BalanceImage;
    const codeOf = async (file: Blob, options?: { maxInputBytes?: number }): Promise<string> => {
      try {
        await prepareImage(file, options);
        return 'accepted';
      } catch (error) {
        return error instanceof ImageError ? error.code : `other: ${String(error)}`;
      }
    };
    const f = window.imageFixtures;
    const good = await f.jpeg({ width: 200, height: 100 });
    // A PNG header that declares 60000 x 60000 pixels with no pixel data behind it.
    const bomb = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0,
      0xea, 0x60, 0, 0, 0xea, 0x60, 8, 6, 0, 0, 0,
    ]);
    return {
      text: await codeOf(new Blob(['not an image at all'], { type: 'image/jpeg' })),
      empty: await codeOf(new Blob([])),
      big: await codeOf(new Blob([good]), { maxInputBytes: 100 }),
      bomb: await codeOf(new Blob([bomb], { type: 'image/png' })),
      truncated: await codeOf(new Blob([good.subarray(0, 300)], { type: 'image/jpeg' })),
      garbage: await codeOf(
        new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 3, 4, 5, 6, 7, 8])]),
      ),
      ok: await codeOf(new Blob([good])),
    };
  });
  expect(codes).toEqual({
    text: 'not-image',
    empty: 'not-image',
    big: 'too-large',
    bomb: 'dimensions',
    truncated: 'decode-failed',
    garbage: 'decode-failed',
    ok: 'accepted',
  });
});

test('the fallbacks work: canvas without OffscreenCanvas, Image without createImageBitmap, JPEG without WebP', async ({
  newDevice,
  appUrl,
}) => {
  const { page } = await newDevice('A');
  await openPipelinePage(page, appUrl);

  // Regular canvas and HTMLImageElement path (older browsers).
  await page.evaluate(() => {
    Object.assign(window, { OffscreenCanvas: undefined, createImageBitmap: undefined });
  });
  const viaImage = await page.evaluate(async () => {
    const f = window.imageFixtures;
    const bytes = await f.jpeg({ width: 2400, height: 1200, orientation: 6, secrets: true });
    const out = await window.BalanceImage.prepareImage(new Blob([bytes], { type: 'image/jpeg' }));
    return {
      mime: out.mime,
      width: out.width,
      height: out.height,
      clean: window.BalanceImage.isCleanImage(new Uint8Array(await out.blob.arrayBuffer())),
    };
  });
  expect(viaImage).toEqual({ mime: 'image/webp', width: 800, height: 1600, clean: true });

  // A browser that cannot encode WebP returns PNG for that type (Safari). Transparent pixels
  // become white, because JPEG has no alpha.
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      original.call(this, callback, type === 'image/webp' ? 'image/png' : type, quality);
    };
  });
  const viaJpeg = await page.evaluate(async () => {
    const f = window.imageFixtures;
    const bytes = await f.pngWithAlpha(300, 200);
    const out = await window.BalanceImage.prepareImage(new Blob([bytes], { type: 'image/png' }));
    const outBytes = new Uint8Array(await out.blob.arrayBuffer());
    return {
      mime: out.mime,
      type: out.blob.type,
      left: await f.pixel(out.blob, 0.1, 0.5),
      clean: window.BalanceImage.isCleanImage(outBytes),
      container: window.BalanceImage.readImageFile(outBytes)?.format,
    };
  });
  expect(viaJpeg.mime).toBe('image/jpeg');
  expect(viaJpeg.type).toBe('image/jpeg');
  expect(viaJpeg.container).toBe('jpeg');
  expect(viaJpeg.clean).toBe(true);
  expect(viaJpeg.left.slice(0, 3).every((v) => v > 240)).toBe(true);
});
