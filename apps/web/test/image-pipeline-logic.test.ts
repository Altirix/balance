import { AttachmentAddedPayload } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import {
  ImageError,
  MAX_IMAGE_SIDE,
  fitPicture,
  fitWithin,
  imageErrorMessage,
  readHeader,
  sha256Hex,
  sizeIsSane,
} from '../src/features/attachments/image';

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const u32le = (n: number): number[] => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const u16be = (n: number): number[] => [(n >> 8) & 255, n & 255];

function chunk(name: string, payload: number[]): number[] {
  const padded = payload.length % 2 === 1 ? [...payload, 0] : payload;
  return [...ascii(name), ...u32le(payload.length), ...padded];
}

function riff(chunks: number[][]): Uint8Array {
  const body = [...ascii('WEBP'), ...chunks.flat()];
  return new Uint8Array([...ascii('RIFF'), ...u32le(body.length), ...body]);
}

function vp8x(flags: number, w: number, h: number): number[] {
  const dim = (n: number): number[] => [(n - 1) & 255, ((n - 1) >> 8) & 255, ((n - 1) >> 16) & 255];
  return chunk('VP8X', [flags, 0, 0, 0, ...dim(w), ...dim(h)]);
}

const PICTURE = chunk('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 4, 0, 4, 0, 1, 2, 3]);

function segment(marker: number, payload: number[]): number[] {
  return [0xff, marker, ...u16be(payload.length + 2), ...payload];
}

const JFIF = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const SOF = segment(0xc0, [8, ...u16be(30), ...u16be(40), 1, 1, 0x11, 0]);
const SOS = segment(0xda, [1, 1, 0]);

function jpeg(segments: number[][], tail: number[] = []): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8,
    ...segments.flat(),
    ...SOS,
    0x12,
    0xff,
    0x00,
    0x34,
    0xff,
    0xd9,
    ...tail,
  ]);
}

describe('fitWithin', () => {
  it('shrinks the longest side to the limit and keeps the ratio', () => {
    expect(fitWithin({ width: 4000, height: 3000 }, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin({ width: 3000, height: 4000 }, 1600)).toEqual({ width: 1200, height: 1600 });
  });

  it('never scales up', () => {
    expect(fitWithin({ width: 800, height: 600 }, 1600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin({ width: 1600, height: 1600 }, 1600)).toEqual({ width: 1600, height: 1600 });
  });

  it('keeps a thin strip at least one pixel wide', () => {
    expect(fitWithin({ width: 16000, height: 2 }, 1600)).toEqual({ width: 1600, height: 1 });
  });
});

describe('sizeIsSane', () => {
  const limits = { maxSide: 1000, maxPixels: 500_000 };
  it('accepts a normal size and rejects zero, fractions, long sides, and many pixels', () => {
    expect(sizeIsSane({ width: 800, height: 600 }, limits)).toBe(true);
    expect(sizeIsSane({ width: 0, height: 600 }, limits)).toBe(false);
    expect(sizeIsSane({ width: 1.5, height: 600 }, limits)).toBe(false);
    expect(sizeIsSane({ width: 1001, height: 10 }, limits)).toBe(false);
    expect(sizeIsSane({ width: 900, height: 900 }, limits)).toBe(false);
  });
});

describe('limits agree with the schema', () => {
  const base = {
    owner_type: 'expense',
    owner_id: '01890a5d-ac96-774b-bcce-b302099a8057',
    mime: 'image/webp',
    bytes: 1000,
    sha256: 'a'.repeat(64),
  };
  it('stores every photo size the pipeline makes', () => {
    const photo = fitWithin({ width: 4000, height: 3000 }, MAX_IMAGE_SIDE);
    expect(AttachmentAddedPayload.safeParse({ ...base, ...photo }).success).toBe(true);
  });

  it('stores every receipt picture size the pipeline makes, however long the receipt', () => {
    for (const size of [
      { width: 1600, height: 1600 },
      { width: 1600, height: 9000 },
      { width: 1200, height: 30_000 },
      { width: 900, height: 2000 },
    ]) {
      const fitted = fitPicture(size);
      expect(AttachmentAddedPayload.safeParse({ ...base, ...fitted }).success).toBe(true);
      // The shape is kept, and a picture already inside the limits is not scaled.
      expect(fitted.height / fitted.width).toBeCloseTo(size.height / size.width, 1);
    }
    expect(fitPicture({ width: 900, height: 2000 })).toEqual({ width: 900, height: 2000 });
  });
});

describe('readHeader', () => {
  it('reads PNG, GIF, JPEG, and the three WebP forms', () => {
    const png = new Uint8Array([
      0x89,
      ...ascii('PNG'),
      13,
      10,
      26,
      10,
      0,
      0,
      0,
      13,
      ...ascii('IHDR'),
      0,
      0,
      0x0c,
      0x80,
      0,
      0,
      0x09,
      0x60,
    ]);
    expect(readHeader(png)?.size).toEqual({ width: 3200, height: 2400 });

    const gif = new Uint8Array([...ascii('GIF89a'), 0x0a, 0, 0x14, 0]);
    expect(readHeader(gif)?.size).toEqual({ width: 10, height: 20 });

    const jpg = jpeg([JFIF, SOF]);
    expect(readHeader(jpg)?.size).toEqual({ width: 40, height: 30 });

    const extended = riff([vp8x(0, 5000, 70)]);
    expect(readHeader(extended)?.size).toEqual({ width: 5000, height: 70 });
    const lossy = riff([PICTURE]);
    expect(readHeader(lossy)?.size).toEqual({ width: 4, height: 4 });
    const bits = 99 | (49 << 14);
    const lossless = riff([
      chunk('VP8L', [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 255]),
    ]);
    expect(readHeader(lossless)?.size).toEqual({ width: 100, height: 50 });
  });

  it('refuses text, empty input, and a PNG with a wrong first chunk', () => {
    expect(readHeader(new Uint8Array(ascii('hello world, not an image')))).toBeNull();
    expect(readHeader(new Uint8Array())).toBeNull();
    const png = new Uint8Array([
      0x89,
      ...ascii('PNG'),
      13,
      10,
      26,
      10,
      0,
      0,
      0,
      13,
      ...ascii('XXXX'),
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      1,
    ]);
    expect(readHeader(png)?.size).toBeNull();
  });

  it('reports a declared bomb size (so the pipeline can refuse it before decoding)', () => {
    const bomb = riff([vp8x(0, 16384, 16384)]);
    const size = readHeader(bomb)?.size;
    expect(size).toEqual({ width: 16384, height: 16384 });
    expect(
      sizeIsSane(size ?? { width: 0, height: 0 }, { maxSide: 16384, maxPixels: 100_000_000 }),
    ).toBe(false);
  });
});

describe('errors', () => {
  it('maps each code to a simple message and unknown errors to the decode message', () => {
    for (const code of Object.keys(
      en.attachments.errors,
    ) as (keyof typeof en.attachments.errors)[]) {
      expect(imageErrorMessage(new ImageError(code))).toBe(en.attachments.errors[code]);
    }
    expect(imageErrorMessage(new Error('boom'))).toBe(en.attachments.errors['decode-failed']);
    expect(new ImageError('too-large').name).toBe('ImageError');
  });

  it('uses no em dash in any message', () => {
    for (const message of Object.values(en.attachments.errors)) expect(message).not.toContain('—');
  });
});

describe('sha256Hex', () => {
  it('matches the known digest of "abc"', async () => {
    expect(await sha256Hex(new Uint8Array(ascii('abc')))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
