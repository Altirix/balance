/// <reference lib="dom" />
// The app modules below name browser types; this script runs them in Node with a browser page.
/*
 * Reads a receipt PDF or a long screenshot on this computer with the app's own code path
 * (02 Architecture 13.6): `planPicked`'s steps (`readPdf` with pdf.js, `tallPictureStrips`),
 * `readPhoto` for parts that are pictures, and `assembleStitch`, then prints the parsed lines and
 * how they add up against the printed total. Nothing is sent anywhere and nothing is written.
 *
 *   pnpm --filter @balance/eval pdf-receipt <file.pdf|file.png> [--width 1200] [--aspect 1.2]
 *     [--before] [--quiet]
 *
 * - The reader is the app's PaddleOCR (`apps/web/ocr-models`, float16) run by onnxruntime-node.
 * - A PNG is decoded by the Playwright Chromium of `tests/e2e`.
 * - `--width` sets the width a digital picture is read at (the app's `DIGITAL_READ_WIDTH`).
 * - `--aspect` sets the most height over width of a strip of a tall picture (`TALL_STRIP_ASPECT`).
 * - `--before` reads a screenshot the way the app did before 13.6: whole, made to fit 2048
 *   pixels, with the paper preparation.
 * - A PDF page that is a scan needs a canvas to render; this script reports it and skips it.
 *
 * Files under `tests/eval/local-receipts/` are personal and git-ignored. Do not copy them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PADDLE_READING,
  greyFromRgba,
  pictureFromGrey,
  prepareReceiptReadings,
  readReceiptLayout,
  scaleGrey,
  toOcrPage,
  type GreyImage,
  type OcrPage,
} from '@balance/core';
import {
  assembleStitch,
  DIGITAL_READ_WIDTH,
  pdfjsDocument,
  readPdf,
  readPhoto,
  stripFiles,
  tallPictureStrips,
  type DecodedPixels,
  type OcrEngine,
  type PdfjsDocument,
  type PdfjsOps,
  type PdfPiece,
  type PhotoRead,
  type RgbaPicture,
  type StitchPieces,
} from '../../../apps/web/src/features/scan/pdf/eval-entry';
import { createReader, loadRuntime, MODELS, type PaddleReader } from './paddle-engine';
import { decode, load, ROOT, type Browser } from './receipt-photos';

declare global {
  // The app's settings read Vite's `import.meta.env`; `src/vite-env.mjs` gives them an empty one.
  interface ImportMeta {
    readonly env: Readonly<Record<string, string | boolean | undefined>>;
  }
}

const EVAL_ROOT = join(ROOT, 'tests/eval');

function option(args: readonly string[], name: string): string | null {
  const at = args.indexOf(name);
  return at >= 0 ? (args[at + 1] ?? null) : null;
}

/**
 * Pictures in memory: the app passes PNG files between its steps, this script passes a key in
 * the file and keeps the pixels here, so no PNG is written or decoded twice.
 */
const store = new Map<string, RgbaPicture | GreyImage>();
let nextKey = 0;
function keep(picture: RgbaPicture | GreyImage): Blob {
  const key = `px:${nextKey++}`;
  store.set(key, picture);
  return new Blob([key], { type: 'image/png' });
}
async function pixelsOf(blob: Blob): Promise<RgbaPicture | GreyImage> {
  const picture = store.get(await blob.text());
  if (picture === undefined) throw new Error('unknown picture');
  return picture;
}
function rgbaOf(picture: RgbaPicture | GreyImage): DecodedPixels {
  if ('rgba' in picture) return { ...picture, release: () => undefined };
  const rgba = new Uint8ClampedArray(picture.width * picture.height * 4);
  for (let i = 0; i < picture.data.length; i += 1) {
    const v = picture.data[i] ?? 0;
    rgba.set([v, v, v, 255], i * 4);
  }
  return { rgba, width: picture.width, height: picture.height, release: () => undefined };
}

function engineOf(reader: PaddleReader): OcrEngine {
  return {
    id: 'paddle',
    reading: PADDLE_READING,
    alive: true,
    terminate: () => Promise.resolve(),
    recognize: async (image: Blob): Promise<OcrPage> => {
      const p = await pixelsOf(image);
      const grey = 'data' in p ? p : greyFromRgba(p.rgba, p.width, p.height);
      return toOcrPage(await reader.read(pictureFromGrey(grey)));
    },
  } as OcrEngine;
}

const money = (minor: number | null | undefined): string =>
  minor === null || minor === undefined ? '-' : (minor / 100).toFixed(2);

/** Reads the parts in order (the stitch's loop) and prints the draft. */
async function readParts(
  label: string,
  parts: readonly { file: File; read: PhotoRead | null }[],
  pieces: StitchPieces | null,
  engine: OcrEngine,
  width: number,
  quiet: boolean,
): Promise<void> {
  const reads: { read: PhotoRead | null }[] = [];
  for (const [index, part] of parts.entries()) {
    if (part.read !== null) {
      reads.push({ read: part.read });
      continue;
    }
    const out = await readPhoto(
      {
        file: part.file,
        currency: 'GBP',
        index,
        signal: new AbortController().signal,
        onStage: () => undefined,
      },
      {
        engine,
        decode: async (b) => rgbaOf(await pixelsOf(b)),
        encode: (grey) => Promise.resolve(keep(grey)),
        yieldToUi: () => Promise.resolve(),
        digitalWidth: width,
      },
    );
    reads.push({ read: out.kind === 'cancelled' ? null : out });
  }
  report(label, reads, pieces, quiet);
}

function report(
  label: string,
  reads: readonly { read: PhotoRead | null }[],
  pieces: StitchPieces | null,
  quiet: boolean,
): void {
  const done = assembleStitch(reads, 'GBP', pieces);
  console.log(`\n== ${label}: ${reads.length} part(s)`);
  if (done.kind !== 'done') {
    console.log(`failed: ${done.failure.kind}`);
    return;
  }
  const { draft } = done;
  let lines = 0;
  for (const item of draft.items) {
    const net = item.line_minor - (item.coupon_minor ?? 0);
    lines += net;
    if (!quiet) {
      console.log(
        `  ${item.name.padEnd(28)} ${String(item.quantity).padStart(3)} ${money(item.line_minor).padStart(8)}${
          item.coupon_minor ? ` -${money(item.coupon_minor)}` : ''
        } ${item.tax_code ?? ''}`,
      );
    }
  }
  const service = draft.service_minor ?? 0;
  const tax = draft.tax_included === true ? 0 : draft.tax_minor;
  const sum = lines + service + tax + draft.tip_minor - draft.discount_minor;
  console.log(
    `items ${draft.items.length}, lines ${money(lines)}, service ${money(service)}, discount ${money(draft.discount_minor)}, tax ${money(draft.tax_minor)}${draft.tax_included === true ? ' (included)' : ''}, sum ${money(sum)}, printed total ${money(draft.total_minor)}${
      draft.total_minor === null
        ? ''
        : sum === draft.total_minor
          ? ' (matches)'
          : ` (off by ${money(sum - draft.total_minor)})`
    }`,
  );
  if ((draft.tax_groups ?? []).length > 0) {
    console.log(
      `tax groups ${(draft.tax_groups ?? []).map((g) => `${g.code} ${g.rate}% ${money(g.net_minor)}/${money(g.tax_minor)}`).join(', ')}`,
    );
  }
  if (draft.savings_minor !== null && draft.savings_minor !== undefined)
    console.log(`savings ${money(draft.savings_minor)}`);
  console.log(
    `warnings: ${done.warnings.map((w) => w.code).join(', ') || 'none'}; notes: ${done.merge.messages.length}`,
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const path = args.find((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));
  if (path === undefined || !existsSync(resolve(path))) {
    console.log('usage: pdf-receipt <file.pdf|file.png> [--width N] [--before] [--quiet]');
    return;
  }
  const width = Number(option(args, '--width') ?? DIGITAL_READ_WIDTH);
  const quiet = args.includes('--quiet');
  const aspectText = option(args, '--aspect');
  const aspect = aspectText === null ? undefined : Number(aspectText);
  const ort = loadRuntime('node', EVAL_ROOT);
  const spec = MODELS.find((m) => m.id === 'v4-en-fp16');
  const reader =
    ort === null || spec === undefined ? null : await createReader(ort, spec, EVAL_ROOT);
  if (reader === null) {
    console.log('skipped: onnxruntime-node or the reader models are not installed');
    return;
  }
  const engine = engineOf(reader);
  const bytes = readFileSync(resolve(path));

  if (extname(path).toLowerCase() === '.pdf') {
    const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as {
      getDocument(o: Record<string, unknown>): { promise: Promise<unknown> };
      OPS: PdfjsOps;
    };
    const out = await readPdf(
      {
        file: new File([bytes], 'receipt.pdf', { type: 'application/pdf' }),
        currency: 'GBP',
        signal: new AbortController().signal,
      },
      {
        open: async (data) =>
          pdfjsDocument(
            (await pdfjs.getDocument({
              data,
              disableFontFace: true,
              useSystemFonts: false,
              isOffscreenCanvasSupported: false,
              isImageDecoderSupported: false,
              verbosity: 0,
            }).promise) as PdfjsDocument,
            pdfjs.OPS,
            // No canvas here: a text page needs none to be read.
            () => Promise.resolve(new Blob([], { type: 'image/png' })),
          ),
        encode: (rgba, w, h) => Promise.resolve(keep({ rgba, width: w, height: h })),
        ...(aspect === undefined ? {} : { stripAspect: aspect }),
      },
    );
    if (out.kind !== 'ok') {
      console.log(`failed: ${out.kind === 'failed' ? out.failure.kind : out.kind}`);
      return;
    }
    console.log(`pdf: ${JSON.stringify(out.review)}, parts ${out.pieces.length}`);
    const unread = out.pieces.filter((p: PdfPiece) => p.read === null && p.file.size === 0).length;
    if (unread > 0) console.log(`skipped: ${unread} scanned part(s) need a canvas to render`);
    const parts = out.pieces.filter((p) => !(p.read === null && p.file.size === 0));
    await readParts(`PDF at width ${width}`, parts, { review: out.review }, engine, width, quiet);
    return;
  }

  const playwright = load<{ chromium: { launch(): Promise<Browser> } }>(
    'tests/e2e',
    '@playwright/test',
  );
  if (playwright === null) {
    console.log('skipped: Playwright (tests/e2e) is not installed');
    return;
  }
  const browser = await playwright.chromium.launch();
  try {
    const picture = await decode(browser, bytes);
    const rgba = new Uint8ClampedArray(
      picture.rgba.buffer,
      picture.rgba.byteOffset,
      picture.rgba.length,
    );
    const whole: RgbaPicture = { rgba, width: picture.width, height: picture.height };
    if (args.includes('--before')) {
      // The earlier path: the whole picture made to fit 2048 pixels, the paper preparation, one
      // reading.
      const grey = greyFromRgba(rgba, whole.width, whole.height);
      const fit = Math.min(1, 2048 / Math.max(whole.width, whole.height));
      const small = scaleGrey(grey, fit);
      const back = rgbaOf(small);
      const made = prepareReceiptReadings(back.rgba, back.width, back.height, [PADDLE_READING]);
      const image = made.images[0] as GreyImage;
      const page = await engine.recognize(keep(image), { signal: new AbortController().signal });
      const sized = { ...page, width: image.width, height: image.height };
      const layout = readReceiptLayout(sized, { currency: 'GBP', locale: 'en' }, 0);
      report(
        'before (whole, 2048, paper preparation)',
        [{ read: { kind: 'ok', ocr: sized, layout } }],
        null,
        quiet,
      );
      return;
    }
    const strips = tallPictureStrips(whole, false, aspect);
    const files =
      strips === null
        ? [new File([keep(whole)], 'photo.png', { type: 'image/png' })]
        : await stripFiles(
            whole,
            strips,
            { encode: (px, w, h) => Promise.resolve(keep({ rgba: px, width: w, height: h })) },
            'shot',
          );
    const pieces: StitchPieces | null =
      strips === null ? null : { review: { kind: 'screenshot', strips: strips.length } };
    console.log(
      `picture ${whole.width}x${whole.height}, strips ${strips === null ? 'none' : strips.map((s) => s.y1 - s.y0).join('/')}`,
    );
    await readParts(
      `after, read width ${width}`,
      (files ?? []).map((file) => ({ file, read: null })),
      pieces,
      engine,
      width,
      quiet,
    );
  } finally {
    await browser.close();
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
