/**
 * Live check of the hosted scan provider. Skipped unless both are set:
 *
 *   SCAN_LIVE_TEST=1 ANTHROPIC_API_KEY=... \
 *     pnpm vitest run --project @balance/api apps/api/test/scan/anthropic-live.test.ts
 *
 * It sends only the synthetic drawn receipt of tests/fixtures/receipts/images (no real receipt,
 * no personal data), once whole and once cut into two overlapping photos. Each run is billed.
 * SCAN_ANTHROPIC_MODEL picks another model.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createAnthropicRuntime, type AnthropicScanConfig } from '../../src/scan/anthropic';
import { parseScanConfig } from '../../src/scan/config';
import { buildDraft, parseModelOutput } from '../../src/scan/output';
import type { ScanImage } from '../../src/scan/provider';

const LIVE = process.env.SCAN_LIVE_TEST === '1' && (process.env.ANTHROPIC_API_KEY ?? '') !== '';

const RECEIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../tests/fixtures/receipts/images/diner-usd.png',
);

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface Rgb {
  width: number;
  height: number;
  /** Three bytes a pixel, rows top to bottom, no filter bytes. */
  pixels: Buffer;
}

/** Reads an 8 bit RGB PNG with no interlace (the drawn fixture). */
function decodeRgbPng(file: Buffer): Rgb {
  let at = SIGNATURE.length;
  let width = 0;
  let height = 0;
  const data: Buffer[] = [];
  while (at < file.length) {
    const length = file.readUInt32BE(at);
    const type = file.toString('ascii', at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[9] !== 2 || body[12] !== 0) throw new Error('not 8 bit RGB');
    } else if (type === 'IDAT') data.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * 3;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const v = raw[y * (stride + 1) + 1 + x] ?? 0;
      const a = x >= 3 ? (pixels[y * stride + x - 3] ?? 0) : 0;
      const b = y > 0 ? (pixels[(y - 1) * stride + x] ?? 0) : 0;
      const c = x >= 3 && y > 0 ? (pixels[(y - 1) * stride + x - 3] ?? 0) : 0;
      let p = 0;
      if (filter === 1) p = a;
      else if (filter === 2) p = b;
      else if (filter === 3) p = Math.floor((a + b) / 2);
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      pixels[y * stride + x] = (v + p) & 0xff;
    }
  }
  return { width, height, pixels };
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

/** Rows `from` to `to` (not included) of the picture as an RGB PNG. */
function cropRows(image: Rgb, from: number, to: number): Uint8Array {
  const stride = image.width * 3;
  const rows = to - from;
  const raw = Buffer.alloc((stride + 1) * rows);
  for (let y = 0; y < rows; y += 1) {
    image.pixels.copy(raw, y * (stride + 1) + 1, (from + y) * stride, (from + y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(image.width, 0);
  ihdr.writeUInt32BE(rows, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return new Uint8Array(
    Buffer.concat([
      SIGNATURE,
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

async function scan(images: readonly ScanImage[]) {
  const issues: string[] = [];
  const env: Record<string, string | undefined> = {
    SCAN_PROVIDER: 'anthropic',
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    SCAN_ANTHROPIC_MODEL: process.env.SCAN_ANTHROPIC_MODEL,
  };
  const config = parseScanConfig((key) => env[key], issues);
  expect(issues).toEqual([]);
  if (config === null) throw new Error('no scan config');
  const runtime = createAnthropicRuntime({ config: config as AnthropicScanConfig });
  const answer = await runtime.infer(images, AbortSignal.timeout(config.timeoutMs));
  const output = parseModelOutput(answer);
  expect(output).not.toBeNull();
  if (output === null) throw new Error('no output');
  return buildDraft(output, 'USD');
}

function expectDinerDraft(built: Awaited<ReturnType<typeof scan>>): void {
  expect(built).not.toBeNull();
  const draft = built?.draft;
  expect(draft?.currency).toBe('USD');
  expect(draft?.total_minor).toBe(2350);
  expect(draft?.tip_minor).toBe(300);
  expect(draft?.items.map((i) => i.line_minor)).toEqual([1200, 450, 400]);
}

describe.skipIf(!LIVE)('hosted scan provider, live', () => {
  const file = readFileSync(RECEIPT);

  it('reads the drawn receipt from one photo', { timeout: 120_000 }, async () => {
    expectDinerDraft(await scan([{ bytes: new Uint8Array(file), mime: 'image/png' }]));
  });

  it('reads it once from two overlapping photos', { timeout: 120_000 }, async () => {
    const image = decodeRgbPng(file);
    const top = cropRows(image, 0, Math.round(image.height * 0.65));
    const bottom = cropRows(image, Math.round(image.height * 0.35), image.height);
    expectDinerDraft(
      await scan([
        { bytes: top, mime: 'image/png' },
        { bytes: bottom, mime: 'image/png' },
      ]),
    );
  });
});

describe('the photo cut of the live check', () => {
  it('gives two valid PNGs with the overlap', () => {
    const image = decodeRgbPng(readFileSync(RECEIPT));
    const top = decodeRgbPng(Buffer.from(cropRows(image, 0, 150)));
    const bottom = decodeRgbPng(Buffer.from(cropRows(image, 100, image.height)));
    expect(top.height + bottom.height).toBe(image.height + 50);
    const stride = image.width * 3;
    expect(bottom.pixels.subarray(0, 50 * stride)).toEqual(
      image.pixels.subarray(100 * stride, 150 * stride),
    );
  });
});
