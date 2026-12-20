/// <reference lib="dom" />
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { chromium, type Browser, type LaunchOptions, type Page } from 'playwright';
import { chromiumLaunchOptions } from '../chromium.js';
import { REPO_ROOT } from '../config.js';
import type { ReviewConfig } from './config.js';
import { PICTURE_FOLDERS } from './map.js';

/** The steps every picture command shares: a browser, the WebP store and the size budget. */

/** tsx names functions with a `__name` helper, which a page does not have. */
export const NAME_SHIM = 'globalThis.__name = (f) => f';

/** The file's bytes, or undefined when there is none (one read, no check-then-read race). */
export function readIfThere(path: string): Buffer | undefined {
  try {
    return readFileSync(path);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

export async function withBrowser<T>(
  run: (browser: Browser) => Promise<T>,
  options: LaunchOptions = {},
): Promise<T> {
  const browser = await chromium.launch({ ...chromiumLaunchOptions(), ...options });
  try {
    return await run(browser);
  } finally {
    await browser.close();
  }
}

/** A page that turns PNGs into WebP (`store`). */
export async function encoderPage(browser: Browser): Promise<Page> {
  const page = await browser.newPage();
  await page.evaluate(NAME_SHIM);
  return page;
}

/**
 * Writes the PNG as WebP at `out`, unless the picture there differs in fewer than `keepBelow` of
 * its pixels, so clock times and random codes do not grow the repository. True when written.
 */
export async function store(
  page: Page,
  png: Buffer,
  out: string,
  config: ReviewConfig,
): Promise<boolean> {
  const old = readIfThere(out);
  const url = await page.evaluate(
    async ({ png, old, threshold, keepBelow, quality }) => {
      const load = async (src: string) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (ctx === null) throw new Error('no 2d canvas');
        ctx.drawImage(img, 0, 0);
        return { canvas, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
      };
      const next = await load(`data:image/png;base64,${png}`);
      const prev = old === null ? null : await load(`data:image/webp;base64,${old}`);
      if (prev?.canvas.width === next.canvas.width && prev.canvas.height === next.canvas.height) {
        const [a, z] = [next.data, prev.data];
        const off = (i: number) => Math.abs((a[i] ?? 0) - (z[i] ?? 0)) > threshold;
        let differ = 0;
        for (let i = 0; i < a.length; i += 4) if (off(i) || off(i + 1) || off(i + 2)) differ++;
        if (differ / (a.length / 4) < keepBelow) return null;
      }
      return next.canvas.toDataURL('image/webp', quality);
    },
    {
      png: png.toString('base64'),
      old: old === undefined ? null : old.toString('base64'),
      threshold: config.diff.threshold,
      keepBelow: config.docs.keepBelow,
      quality: config.docs.quality,
    },
  );
  if (url === null) return false;
  if (!url.startsWith('data:image/webp;base64,'))
    throw new Error('this Chromium cannot write WebP');
  writeFileSync(out, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  return true;
}

/** `<folder>/<file>` of the pictures in the sorted folders of `root` (PICTURE_FOLDERS). */
export const picturesIn = (root: string, ext: string) =>
  PICTURE_FOLDERS.flatMap((folder) =>
    existsSync(join(root, folder))
      ? readdirSync(join(root, folder))
          .filter((f) => f.endsWith(`.${ext}`))
          .map((f) => `${folder}/${f}`)
      : [],
  );

/** Prints the summary line of a picture folder, then fails when it is over its budget. */
export function reportPictures(
  page: string,
  dir: string,
  files: string[],
  counts: string,
  budget: { max: number; key: string; digits: number; what: string },
): void {
  const bytes = files.reduce((sum, f) => sum + statSync(join(dir, f)).size, 0);
  console.log(
    `${relative(REPO_ROOT, page)}: ${counts}, ${(bytes / 1e6).toFixed(budget.digits)} MB`,
  );
  if (bytes > budget.max)
    throw new Error(
      `${budget.what} are ${bytes} bytes, over ${budget.key} (${budget.max}) in docs/design/review.config.json`,
    );
}
