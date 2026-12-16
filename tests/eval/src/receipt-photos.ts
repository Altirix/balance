/**
 * Accuracy of the on-device receipt reader on real photos (D33). A script for a developer, not
 * part of the normal test run. It reads every photo of a folder with the same engine and files
 * as the app (tesseract.js and the English data in node_modules), parses each photo with the
 * coded layout reader of core, merges the photos, and compares with a ground truth file.
 *
 *   pnpm --filter @balance/eval receipt-photos -- \
 *     --dir tests/eval/local-receipts/costco-uk \
 *     --truth packages/core/test/receipt/fixtures/uk-warehouse.truth.json \
 *     [--mode straight|legacy|grey|all] [--readings 1|2|3] [--psm 6] [--width 900]
 *     [--contrast off] [--crop off] [--dump out-folder]
 *
 * Modes: `straight` (default) is `prepareReceiptReadings` of core (the paper made straight,
 * black print on white), with `--readings` preparations per photo fused by `fuseReadings`;
 * `legacy` is `prepareReceiptImage` with `straighten: false` (crop, scale, contrast; `--width`,
 * `--contrast`, `--crop` apply); `grey` is the photo in grey only.
 *
 * The photos hold personal data and stay in the git-ignored tests/eval/local-receipts folder.
 * With no such folder the script prints a note and ends with code 0, so CI is not affected.
 *
 * The photo is decoded in one headless Chromium page (the browser applies the EXIF rotation as
 * the app's canvas does), then prepared by core, then read by tesseract.js in Node, one worker,
 * one photo at a time (the time per photo is the preparation, the OCR runs and the parse). Set
 * PLAYWRIGHT_BROWSERS_PATH to the installed browsers.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import {
  RECEIPT_READINGS,
  fuseReadings,
  greyFromRgba,
  layoutScanDraft,
  mergeReceiptPages,
  prepareReceiptImage,
  prepareReceiptReadings,
  readReceiptLayout,
  type GreyImage,
  type OcrLine,
  type OcrPage,
  type ReceiptLayoutPage,
} from '@balance/core';
import {
  formatChecks,
  formatRow,
  formatScore,
  scoreLines,
  scoreTotals,
  type ReceiptTruth,
} from './receipt-truth';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

function option(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

/** CRC-32 of the PNG chunks. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const body = Buffer.concat([head.subarray(4), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head.subarray(0, 4), body, crc]);
}

/** A grey picture as an 8 bit grey PNG. */
export function encodeGreyPng(image: GreyImage): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(image.width, 0);
  ihdr.writeUInt32BE(image.height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grey
  const raw = Buffer.alloc((image.width + 1) * image.height);
  for (let y = 0; y < image.height; y += 1) {
    raw[y * (image.width + 1)] = 0; // filter: none
    raw.set(image.data.subarray(y * image.width, (y + 1) * image.width), y * (image.width + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array()),
  ]);
}

export interface Tesseract {
  createWorker(
    lang: string,
    oem: number,
    options: Record<string, unknown>,
  ): Promise<{
    setParameters(p: Record<string, string>): Promise<unknown>;
    recognize(
      image: Buffer,
      options: Record<string, unknown>,
      output: Record<string, boolean>,
    ): Promise<{
      data: {
        blocks:
          | {
              paragraphs: {
                lines: {
                  text: string;
                  confidence: number;
                  bbox: { x0: number; y0: number; x1: number; y1: number };
                }[];
              }[];
            }[]
          | null;
      };
    }>;
    terminate(): Promise<unknown>;
  }>;
}

/** The OCR lines of a tesseract.js result (blocks output). */
export function tesseractLines(
  result: Awaited<ReturnType<Awaited<ReturnType<Tesseract['createWorker']>>['recognize']>>,
): OcrLine[] {
  const lines: OcrLine[] = [];
  for (const block of result.data.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) {
        const text = line.text.replace(/\s+$/, '');
        if (text !== '') lines.push({ text, confidence: line.confidence, bbox: { ...line.bbox } });
      }
    }
  }
  return lines;
}

export interface Browser {
  newPage(): Promise<{
    evaluate<T, A>(fn: (arg: A) => Promise<T>, arg: A): Promise<T>;
  }>;
  close(): Promise<void>;
}

/** Loads a package that another workspace package has (the app's reader, the e2e browser). */
export function load<T>(from: string, name: string): T | null {
  try {
    return createRequire(join(ROOT, from, 'package.json'))(name) as T;
  } catch {
    return null;
  }
}

/** Decodes a photo in the browser: upright RGBA pixels. */
export async function decode(
  browser: Browser,
  bytes: Buffer,
): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const page = await browser.newPage();
  const out = await page.evaluate(async (data: string) => {
    // Runs in the browser page; the eval package has no DOM types, so the two browser APIs are
    // typed here.
    const web = globalThis as unknown as {
      createImageBitmap(blob: Blob): Promise<{ width: number; height: number }>;
      OffscreenCanvas: new (
        w: number,
        h: number,
      ) => {
        getContext(kind: '2d'): {
          drawImage(image: unknown, x: number, y: number): void;
          getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
        } | null;
      };
    };
    const raw = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const bitmap = await web.createImageBitmap(new Blob([raw]));
    const canvas = new web.OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no canvas');
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let text = '';
    const step = 0x8000;
    for (let k = 0; k < pixels.length; k += step) {
      text += String.fromCharCode(...pixels.subarray(k, k + step));
    }
    return { width: bitmap.width, height: bitmap.height, b64: btoa(text) };
  }, bytes.toString('base64'));
  return {
    width: out.width,
    height: out.height,
    rgba: new Uint8Array(Buffer.from(out.b64, 'base64')),
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dir = resolve(option(args, '--dir') ?? join(ROOT, 'tests/eval/local-receipts/costco-uk'));
  const truthFile = resolve(
    option(args, '--truth') ??
      join(ROOT, 'packages/core/test/receipt/fixtures/uk-warehouse.truth.json'),
  );
  const mode = option(args, '--mode') ?? 'straight';
  const readings = Math.max(
    1,
    Math.min(RECEIPT_READINGS.length, Number(option(args, '--readings') ?? 1)),
  );
  const psm = option(args, '--psm') ?? '6';
  const dump = option(args, '--dump');
  const width = option(args, '--width');
  const contrast = option(args, '--contrast') !== 'off';
  const crop = option(args, '--crop') !== 'off';
  if (!existsSync(dir)) {
    console.log(`skipped: no photo folder at ${dir} (local photos are not in the repository)`);
    return;
  }
  const files = readdirSync(dir)
    .filter((f) => ['.jpg', '.jpeg', '.png', '.webp'].includes(extname(f).toLowerCase()))
    .sort();
  if (files.length === 0) {
    console.log(`skipped: no photos in ${dir}`);
    return;
  }
  const tesseract = load<Tesseract>('apps/web', 'tesseract.js');
  const playwright = load<{ chromium: { launch(): Promise<Browser> } }>(
    'tests/e2e',
    '@playwright/test',
  );
  if (tesseract === null || playwright === null) {
    console.log('skipped: tesseract.js (apps/web) or Playwright (tests/e2e) is not installed');
    return;
  }
  const truth = JSON.parse(readFileSync(truthFile, 'utf8')) as ReceiptTruth;
  const langPath = join(
    dirname(createRequire(join(ROOT, 'apps/web/package.json')).resolve('@tesseract.js-data/eng')),
    '4.0.0_best_int',
  );
  const worker = await tesseract.createWorker('eng', 1, {
    langPath,
    cacheMethod: 'none',
    gzip: true,
  });
  // The app's settings (apps/web/src/features/scan/ocr/constants.ts).
  await worker.setParameters({
    tessedit_pageseg_mode: psm,
    preserve_interword_spaces: '1',
    user_defined_dpi: '300',
  });
  const browser = await playwright.chromium.launch();
  const options = { currency: truth.currency, locale: 'en' as const };
  const modes = mode === 'all' ? ['grey', 'legacy', 'straight'] : [mode];
  const titles: Record<string, string> = {
    grey: 'grey only',
    legacy: 'legacy (crop, scale, contrast)',
    straight: `straightened, ${readings} reading${readings === 1 ? '' : 's'} a photo`,
  };
  try {
    const decoded = [];
    for (const file of files) decoded.push(await decode(browser, readFileSync(join(dir, file))));
    const recognize = async (image: GreyImage, tag: string): Promise<OcrPage> => {
      const png = encodeGreyPng(image);
      const lines = tesseractLines(await worker.recognize(png, {}, { blocks: true, text: false }));
      if (dump !== undefined) {
        mkdirSync(dump, { recursive: true });
        writeFileSync(join(dump, `${tag}.png`), png);
        writeFileSync(join(dump, `${tag}.txt`), lines.map((l) => l.text).join('\n'));
      }
      return { lines };
    };
    for (const m of modes) {
      console.log(`\n== ${titles[m] ?? m}, psm ${psm}`);
      const pages: ReceiptLayoutPage[] = [];
      const times: number[] = [];
      for (let i = 0; i < files.length; i += 1) {
        const photo = decoded[i] as (typeof decoded)[number];
        const started = Date.now();
        let images: readonly GreyImage[];
        if (m === 'grey') images = [greyFromRgba(photo.rgba, photo.width, photo.height)];
        else if (m === 'legacy') {
          images = [
            prepareReceiptImage(photo.rgba, photo.width, photo.height, {
              straighten: false,
              contrast,
              crop,
              ...(width === undefined ? {} : { paperWidth: Number(width) }),
            }).image,
          ];
        } else {
          images = prepareReceiptReadings(
            photo.rgba,
            photo.width,
            photo.height,
            RECEIPT_READINGS.slice(0, readings).map((r) =>
              width === undefined ? r : { ...r, paperWidth: Number(width) },
            ),
          ).images;
        }
        const read: ReceiptLayoutPage[] = [];
        for (let k = 0; k < images.length; k += 1) {
          const ocr = await recognize(images[k] as GreyImage, `${m}-${i + 1}-${k + 1}`);
          read.push(readReceiptLayout(ocr, options, i));
        }
        const page = fuseReadings(read);
        pages.push(page);
        const ms = Date.now() - started;
        times.push(ms);
        console.log(
          `${formatScore(files[i] ?? '', scoreLines(page.lines, truth.lines, true))}  ${ms} ms`,
        );
      }
      const merged = mergeReceiptPages(pages, { currency: truth.currency });
      const score = scoreLines(merged.lines, truth.lines);
      console.log(formatScore('merged', score));
      console.log(
        `order ${merged.order.map((k) => k + 1).join(' ')}; seams ${merged.seams.map((s) => s.matched).join(' ')}`,
      );
      const totals = scoreTotals(merged.totals, truth.totals);
      console.log(
        `totals: ${Object.entries(totals)
          .map(([k, v]) => `${k} ${v ? 'ok' : 'wrong'}`)
          .join(', ')}`,
      );
      console.log(
        `prices include tax: ${String(merged.pricesIncludeTax)} (truth ${String(truth.totals.pricesIncludeTax)})`,
      );
      console.log(`checks: ${formatChecks(merged.checks)}`);
      for (const w of merged.warnings) console.log(`  ${w.code}: ${w.message}`);
      const scan = layoutScanDraft(merged, { currency: truth.currency });
      console.log(
        `draft: ${scan.draft.items.length} items, total ${String(scan.draft.total_minor)}, tax included ${String(scan.draft.tax_included)}; warnings ${scan.warnings.map((w) => w.code).join(' ') || 'none'}`,
      );
      const seconds = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length) / 1000;
      console.log(
        `| ${m}${m === 'straight' ? ` x${readings}` : ''} | ${formatRow(score)} | ${merged.seams.filter((x) => x.matched > 0).length}/${Math.max(0, merged.order.length - 1)} | ${merged.checks.filter((c) => c.ok).length}/${merged.checks.length} | ${seconds.toFixed(1)} |`,
      );
    }
  } finally {
    await browser.close();
    await worker.terminate();
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
