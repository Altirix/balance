import { AttachmentAddedPayload, MAX_ATTACHMENT_BYTES } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { MAX_IMAGE_SIDE, MAX_OUTPUT_BYTES } from '../src/features/attachments/image/constants';
import { fitWithin, sizeIsSane } from '../src/features/attachments/image/dimensions';
import { ImageError, imageErrorMessage } from '../src/features/attachments/image/errors';
import { readDeclaredSize, sniffFormat } from '../src/features/attachments/image/header';
import {
  assertNoMetadata,
  scanImageMetadata,
  scrubImageMetadata,
} from '../src/features/attachments/image/metadata';
import { sha256Hex } from '../src/features/attachments/image/sha256';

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
  it('uses the schema side limit and byte limit', () => {
    expect(
      AttachmentAddedPayload.safeParse({ ...base, width: MAX_IMAGE_SIDE, height: 1 }).success,
    ).toBe(true);
    expect(
      AttachmentAddedPayload.safeParse({ ...base, width: MAX_IMAGE_SIDE + 1, height: 1 }).success,
    ).toBe(false);
    expect(MAX_OUTPUT_BYTES).toBe(MAX_ATTACHMENT_BYTES);
  });
});

describe('sniffFormat and readDeclaredSize', () => {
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
    expect(sniffFormat(png)).toBe('png');
    expect(readDeclaredSize(png, 'png')).toEqual({ width: 3200, height: 2400 });

    const gif = new Uint8Array([...ascii('GIF89a'), 0x0a, 0, 0x14, 0]);
    expect(sniffFormat(gif)).toBe('gif');
    expect(readDeclaredSize(gif, 'gif')).toEqual({ width: 10, height: 20 });

    const jpg = jpeg([JFIF, SOF]);
    expect(sniffFormat(jpg)).toBe('jpeg');
    expect(readDeclaredSize(jpg, 'jpeg')).toEqual({ width: 40, height: 30 });

    const extended = riff([vp8x(0, 5000, 70)]);
    expect(readDeclaredSize(extended, 'webp')).toEqual({ width: 5000, height: 70 });
    const lossy = riff([PICTURE]);
    expect(readDeclaredSize(lossy, 'webp')).toEqual({ width: 4, height: 4 });
    const bits = 99 | (49 << 14);
    const lossless = riff([
      chunk('VP8L', [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 255]),
    ]);
    expect(readDeclaredSize(lossless, 'webp')).toEqual({ width: 100, height: 50 });
  });

  it('refuses text, empty input, and a PNG with a wrong first chunk', () => {
    expect(sniffFormat(new Uint8Array(ascii('hello world, not an image')))).toBeNull();
    expect(sniffFormat(new Uint8Array())).toBeNull();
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
    expect(readDeclaredSize(png, 'png')).toBeNull();
  });

  it('reports a declared bomb size (so the pipeline can refuse it before decoding)', () => {
    const bomb = riff([vp8x(0, 16384, 16384)]);
    const size = readDeclaredSize(bomb, 'webp');
    expect(size).toEqual({ width: 16384, height: 16384 });
    expect(
      sizeIsSane(size ?? { width: 0, height: 0 }, { maxSide: 16384, maxPixels: 100_000_000 }),
    ).toBe(false);
  });
});

describe('scanImageMetadata on WebP', () => {
  it('accepts a plain picture and a picture with alpha', () => {
    expect(scanImageMetadata(riff([PICTURE])).clean).toBe(true);
    const alpha = riff([vp8x(0x10, 4, 4), chunk('ALPH', [0, 1, 2]), PICTURE]);
    expect(scanImageMetadata(alpha)).toEqual({ container: 'webp', found: [], clean: true });
  });

  it('finds EXIF, XMP, and ICC chunks and their flags', () => {
    const dirty = riff([
      vp8x(0x2c, 4, 4),
      chunk('ICCP', [1, 2]),
      PICTURE,
      chunk('EXIF', ascii('Exif')),
      chunk('XMP ', ascii('<x:xmpmeta/>')),
    ]);
    const { found, clean } = scanImageMetadata(dirty);
    expect(clean).toBe(false);
    expect(scanImageMetadata(riff([vp8x(0x02, 4, 4), PICTURE])).found).toEqual(['animation flag']);
    expect(found).toEqual(
      expect.arrayContaining([
        'ICCP flag',
        'EXIF flag',
        'XMP flag',
        'chunk ICCP',
        'chunk EXIF',
        'chunk XMP',
      ]),
    );
  });

  it('finds data after the RIFF end, a cut off file, and no picture', () => {
    const tail = new Uint8Array([...riff([PICTURE]), 1, 2, 3]);
    expect(scanImageMetadata(tail).found).toContain('data after the RIFF end');
    const whole = riff([PICTURE]);
    expect(scanImageMetadata(whole.slice(0, whole.length - 4)).clean).toBe(false);
    expect(scanImageMetadata(riff([])).found).toContain('not one picture chunk');
  });
});

describe('scanImageMetadata on JPEG', () => {
  it('accepts JFIF with picture segments only, and a stuffed 0xFF 0x00 in the picture data', () => {
    expect(scanImageMetadata(jpeg([JFIF, SOF]))).toEqual({
      container: 'jpeg',
      found: [],
      clean: true,
    });
  });

  it('finds Exif, XMP, ICC, comment, other APP segments, and a thumbnail', () => {
    const exif = segment(0xe1, [...ascii('Exif'), 0, 0, ...ascii('II*'), 0]);
    const xmp = segment(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<x/>'));
    const icc = segment(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1]);
    const comment = segment(0xfe, ascii('hello'));
    const photoshop = segment(0xed, ascii('Photoshop 3.0'));
    const thumb = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 2, 2, 9, 9, 9, 9]);
    const { found } = scanImageMetadata(jpeg([JFIF, exif, xmp, icc, comment, photoshop, SOF]));
    expect(found).toEqual(['APP1 Exif', 'APP1 XMP', 'APP2 ICC', 'COM comment', 'APP13']);
    expect(scanImageMetadata(jpeg([thumb, SOF])).found).toEqual(['JFIF thumbnail']);
  });

  it('finds bytes after the end marker and a missing end marker', () => {
    expect(scanImageMetadata(jpeg([JFIF, SOF], [0xff, 0xd8, 0xff, 0xe1])).found).toContain(
      'data after the end marker',
    );
    const cut = jpeg([JFIF, SOF]);
    expect(scanImageMetadata(cut.slice(0, cut.length - 2)).found).toContain('no end marker');
  });
});

describe('assertNoMetadata', () => {
  it('throws metadata-left for dirty or unknown files and passes clean ones', () => {
    expect(() => assertNoMetadata(riff([PICTURE]))).not.toThrow();
    expect(() => assertNoMetadata(riff([PICTURE, chunk('EXIF', [1, 2])]))).toThrow(ImageError);
    expect(() => assertNoMetadata(new Uint8Array([1, 2, 3, 4]))).toThrow(/metadata-left/);
  });
});

describe('scrubImageMetadata', () => {
  it('drops ICC, EXIF, XMP chunks and flags from a WebP and keeps the picture and alpha', () => {
    const dirty = riff([
      vp8x(0x3c, 4, 4),
      chunk('ICCP', [1, 2, 3]),
      chunk('ALPH', [0, 1, 2]),
      PICTURE,
      chunk('EXIF', ascii('Exif')),
      chunk('XMP ', ascii('<x/>')),
    ]);
    const clean = scrubImageMetadata(dirty);
    expect(scanImageMetadata(clean)).toEqual({ container: 'webp', found: [], clean: true });
    expect(clean[20]).toBe(0x10);
    expect(readDeclaredSize(clean, 'webp')).toEqual({ width: 4, height: 4 });
    expect(clean.length).toBeLessThan(dirty.length);
  });

  it('drops application segments, comments, and trailing bytes from a JPEG', () => {
    const exif = segment(0xe1, [...ascii('Exif'), 0, 0, 1, 2, 3]);
    const icc = segment(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1]);
    const comment = segment(0xfe, ascii('hi'));
    const dirty = jpeg([JFIF, exif, icc, comment, SOF], [1, 2, 3]);
    const clean = scrubImageMetadata(dirty);
    expect(scanImageMetadata(clean).clean).toBe(true);
    expect(readDeclaredSize(clean, 'jpeg')).toEqual({ width: 40, height: 30 });
    expect(clean).toEqual(jpeg([JFIF, SOF]));
    const thumb = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 2, 2, 9, 9, 9, 9]);
    expect(scrubImageMetadata(jpeg([thumb, SOF]))).toEqual(jpeg([SOF]));
  });

  it('leaves a clean file as it is and an unknown file untouched', () => {
    const plain = riff([PICTURE]);
    expect(scrubImageMetadata(plain)).toEqual(plain);
    const junk = new Uint8Array([1, 2, 3]);
    expect(scrubImageMetadata(junk)).toBe(junk);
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
