import { createHash } from 'node:crypto';

/** Builders of small test files. They have the structure of real files, with no real pixels. */

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const text = (s: string): Uint8Array => new Uint8Array([...s].map((c) => c.charCodeAt(0)));
const u16le = (n: number): number[] => [n & 0xff, (n >> 8) & 0xff];
const u32le = (n: number): number[] => [
  n & 0xff,
  (n >> 8) & 0xff,
  (n >> 16) & 0xff,
  (n >>> 24) & 0xff,
];
const u16be = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff];

/** One RIFF chunk with the padding byte for an odd size. */
function chunk(name: string, payload: Uint8Array): Uint8Array {
  const pad = payload.length % 2 === 1 ? new Uint8Array(1) : new Uint8Array(0);
  return concat(text(name), new Uint8Array(u32le(payload.length)), payload, pad);
}

function riff(...chunks: Uint8Array[]): Uint8Array {
  const body = concat(text('WEBP'), ...chunks);
  return concat(text('RIFF'), new Uint8Array(u32le(body.length)), body);
}

/** A lossy chunk (`VP8 `) with the frame header that carries the size. */
export function vp8Chunk(width: number, height: number, filler = 20): Uint8Array {
  const payload = new Uint8Array(10 + filler).fill(7);
  payload.set([0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, ...u16le(width), ...u16le(height)]);
  return chunk('VP8 ', payload);
}

/** A lossless chunk (`VP8L`) with the signature and the packed size. */
export function vp8lChunk(width: number, height: number): Uint8Array {
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  return chunk('VP8L', new Uint8Array([0x2f, ...u32le(bits >>> 0), 1, 2, 3, 4]));
}

/** A plain WebP file with one lossy picture chunk. `filler` pads the file. */
export function webp(width = 800, height = 600, filler = 20): Uint8Array {
  return riff(vp8Chunk(width, height, filler));
}

/** A plain lossless WebP file. */
export function webpLossless(width = 640, height = 480): Uint8Array {
  return riff(vp8lChunk(width, height));
}

/** A WebP with an extended header; `flags` is the VP8X flag byte (0x10 is alpha). */
export function webpExtended(
  width: number,
  height: number,
  flags: number,
  ...extra: Uint8Array[]
): Uint8Array {
  const vp8x = chunk(
    'VP8X',
    new Uint8Array([flags, 0, 0, 0, ...u16le(width - 1), 0, ...u16le(height - 1), 0]),
  );
  return riff(vp8x, vp8Chunk(width, height), ...extra);
}

/** A WebP with an EXIF chunk and the EXIF flag. */
export function webpWithExif(): Uint8Array {
  return webpExtended(800, 600, 0x08, chunk('EXIF', text('Exif\0\0GPS-DATA!')));
}

/** A WebP with an XMP chunk and the XMP flag. */
export function webpWithXmp(): Uint8Array {
  return webpExtended(800, 600, 0x04, chunk('XMP ', text('<x:xmpmeta/>')));
}

/** A WebP with an ICC profile chunk and the ICC flag. */
export function webpWithIcc(): Uint8Array {
  return riff(
    chunk('VP8X', new Uint8Array([0x20, 0, 0, 0, ...u16le(799), 0, ...u16le(599), 0])),
    chunk('ICCP', text('profile-bytes')),
    vp8Chunk(800, 600),
  );
}

function segment(marker: number, payload: Uint8Array): Uint8Array {
  return concat(new Uint8Array([0xff, marker, ...u16be(payload.length + 2)]), payload);
}

/** Segments of a plain JPEG. */
const JFIF = segment(0xe0, new Uint8Array([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]));

/** Options of `jpeg`: extra segments placed after the JFIF header, and bytes after the end. */
export interface JpegOptions {
  extra?: Uint8Array[];
  trailing?: Uint8Array;
}

/** A JPEG with one frame, one scan, and an end marker. */
export function jpeg(width = 800, height = 600, options: JpegOptions = {}): Uint8Array {
  const sof = segment(0xc0, new Uint8Array([8, ...u16be(height), ...u16be(width), 1, 1, 0x11, 0]));
  const dqt = segment(0xdb, new Uint8Array([0, ...new Array<number>(64).fill(16)]));
  const sos = segment(0xda, new Uint8Array([1, 1, 0, 0, 63, 0]));
  const scan = new Uint8Array([0x12, 0x34, 0xff, 0x00, 0x56]);
  return concat(
    new Uint8Array([0xff, 0xd8]),
    JFIF,
    ...(options.extra ?? []),
    dqt,
    sof,
    sos,
    scan,
    new Uint8Array([0xff, 0xd9]),
    options.trailing ?? new Uint8Array(0),
  );
}

/** A JPEG with an EXIF segment. */
export const jpegWithExif = (): Uint8Array =>
  jpeg(800, 600, { extra: [segment(0xe1, text('Exif\0\0MM\0*GPS'))] });

/** A JPEG with an XMP segment. */
export const jpegWithXmp = (): Uint8Array =>
  jpeg(800, 600, { extra: [segment(0xe1, text('http://ns.adobe.com/xap/1.0/\0<x/>'))] });

/** A JPEG with an ICC profile segment. */
export const jpegWithIcc = (): Uint8Array =>
  jpeg(800, 600, { extra: [segment(0xe2, text('ICC_PROFILE\0\x01\x01profile'))] });

/** A JPEG with a comment segment. */
export const jpegWithComment = (): Uint8Array =>
  jpeg(800, 600, { extra: [segment(0xfe, text('taken at home'))] });
