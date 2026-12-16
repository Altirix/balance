import { describe, expect, it } from 'vitest';
import { isCleanImage, readImageFile, stripImageMetadata } from '../src/image-file';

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

/** What the reader finds, as the old scanner named it. */
function scan(bytes: Uint8Array) {
  const file = readImageFile(bytes);
  return { found: file?.metadata ?? [], clean: isCleanImage(bytes) };
}

describe('scan on WebP', () => {
  it('accepts a plain picture and a picture with alpha', () => {
    expect(scan(riff([PICTURE])).clean).toBe(true);
    const alpha = riff([vp8x(0x10, 4, 4), chunk('ALPH', [0, 1, 2]), PICTURE]);
    expect(scan(alpha)).toEqual({ found: [], clean: true });
  });

  it('finds EXIF, XMP, and ICC chunks and their flags', () => {
    const dirty = riff([
      vp8x(0x2c, 4, 4),
      chunk('ICCP', [1, 2]),
      PICTURE,
      chunk('EXIF', ascii('Exif')),
      chunk('XMP ', ascii('<x:xmpmeta/>')),
    ]);
    const { found, clean } = scan(dirty);
    expect(clean).toBe(false);
    expect(scan(riff([vp8x(0x02, 4, 4), PICTURE])).found).toEqual(['animation flag']);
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
    expect(scan(tail).found).toContain('data after the RIFF end');
    const whole = riff([PICTURE]);
    expect(scan(whole.slice(0, whole.length - 4)).clean).toBe(false);
    expect(readImageFile(riff([]))?.malformed).toBe(true);
  });
});

describe('scan on JPEG', () => {
  it('accepts JFIF with picture segments only, and a stuffed 0xFF 0x00 in the picture data', () => {
    expect(scan(jpeg([JFIF, SOF]))).toEqual({ found: [], clean: true });
  });

  it('finds Exif, XMP, ICC, comment, other APP segments, and a thumbnail', () => {
    const exif = segment(0xe1, [...ascii('Exif'), 0, 0, ...ascii('II*'), 0]);
    const xmp = segment(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<x/>'));
    const icc = segment(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1]);
    const comment = segment(0xfe, ascii('hello'));
    const photoshop = segment(0xed, ascii('Photoshop 3.0'));
    const thumb = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 2, 2, 9, 9, 9, 9]);
    const { found } = scan(jpeg([JFIF, exif, xmp, icc, comment, photoshop, SOF]));
    expect(found).toEqual(['APP1 Exif', 'APP1 XMP', 'APP2 ICC', 'COM comment', 'APP13']);
    expect(scan(jpeg([thumb, SOF])).found).toEqual(['JFIF thumbnail']);
  });

  it('finds bytes after the end marker and a missing end marker', () => {
    expect(scan(jpeg([JFIF, SOF], [0xff, 0xd8, 0xff, 0xe1])).found).toContain(
      'data after the end marker',
    );
    const cut = jpeg([JFIF, SOF]);
    expect(readImageFile(cut.slice(0, cut.length - 2))?.malformed).toBe(true);
  });
});

describe('isCleanImage', () => {
  it('passes picture data only, and refuses metadata and unknown files', () => {
    expect(isCleanImage(riff([PICTURE]))).toBe(true);
    expect(isCleanImage(riff([PICTURE, chunk('EXIF', [1, 2])]))).toBe(false);
    expect(isCleanImage(new Uint8Array([1, 2, 3, 4]))).toBe(false);
  });
});

describe('stripImageMetadata', () => {
  it('drops ICC, EXIF, XMP chunks and flags from a WebP and keeps the picture and alpha', () => {
    const dirty = riff([
      vp8x(0x3c, 4, 4),
      chunk('ICCP', [1, 2, 3]),
      chunk('ALPH', [0, 1, 2]),
      PICTURE,
      chunk('EXIF', ascii('Exif')),
      chunk('XMP ', ascii('<x/>')),
    ]);
    const clean = stripImageMetadata(dirty);
    expect(scan(clean)).toEqual({ found: [], clean: true });
    expect(clean[20]).toBe(0x10);
    expect(readImageFile(clean)).toMatchObject({ width: 4, height: 4 });
    expect(clean.length).toBeLessThan(dirty.length);
  });

  it('drops application segments, comments, and trailing bytes from a JPEG', () => {
    const exif = segment(0xe1, [...ascii('Exif'), 0, 0, 1, 2, 3]);
    const icc = segment(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1]);
    const comment = segment(0xfe, ascii('hi'));
    const dirty = jpeg([JFIF, exif, icc, comment, SOF], [1, 2, 3]);
    const clean = stripImageMetadata(dirty);
    expect(scan(clean).clean).toBe(true);
    expect(readImageFile(clean)).toMatchObject({ width: 40, height: 30 });
    expect(clean).toEqual(jpeg([JFIF, SOF]));
    const thumb = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 2, 2, 9, 9, 9, 9]);
    expect(stripImageMetadata(jpeg([thumb, SOF]))).toEqual(jpeg([SOF]));
  });

  it('leaves a clean file as it is and an unknown file untouched', () => {
    const plain = riff([PICTURE]);
    expect(stripImageMetadata(plain)).toEqual(plain);
    const junk = new Uint8Array([1, 2, 3]);
    expect(stripImageMetadata(junk)).toBe(junk);
  });
});
