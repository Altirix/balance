import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_LONG_SIDE,
  MAX_ATTACHMENT_PIXELS,
  MAX_ATTACHMENT_SIDE,
  isCleanImage,
  readImageFile,
  stripImageMetadata,
} from '@balance/schema';
import { en } from '../../i18n/en';

/*
 * Makes a stored photo from a picked file (D19, F09): checked, upright, at most 1600 px on a
 * side, WebP (JPEG where the browser cannot encode WebP), picture data only, hashed.
 */

/** Longest side of a stored photo in pixels (D19). Receipt pictures use `fitPicture` instead. */
export const MAX_IMAGE_SIDE = MAX_ATTACHMENT_SIDE;

/** Limits of a picked file. Phone photos are well below them. */
const INPUT = {
  maxBytes: 25 * 1024 * 1024,
  /** Bytes read from the start of a file to find its type and declared size. */
  headerBytes: 1024 * 1024,
  /** Largest declared width or height, and pixel count: a guard against decode bombs. */
  maxSide: 16_384,
  maxPixels: 100_000_000,
};

/** Encoder qualities from 0 to 1, and the factors tried in order while a file is too large. */
const QUALITY = { webp: 0.8, jpeg: 0.85, steps: [1, 0.8, 0.6] } as const;

/** Why an image was not accepted. The messages are `en.attachments.errors`. */
export type ImageErrorCode = keyof typeof en.attachments.errors;

/** Typed error of the image pipeline. The UI maps `code` to a message with `imageErrorMessage`. */
export class ImageError extends Error {
  readonly code: ImageErrorCode;

  constructor(code: ImageErrorCode, options?: { cause?: unknown }) {
    super(code, options);
    this.name = 'ImageError';
    this.code = code;
  }
}

/** Simple message for an error. Any other error gets the decode message. */
export function imageErrorMessage(error: unknown): string {
  return en.attachments.errors[error instanceof ImageError ? error.code : 'decode-failed'];
}

/**
 * The bytes on a plain `ArrayBuffer`, as `Blob` and WebCrypto take them: the same view when they
 * already are (always, for bytes read from a file), else a copy.
 */
export function plainBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length)
    : new Uint8Array(bytes);
}

/** Lower-case hex SHA-256 of the bytes, through WebCrypto. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) throw new ImageError('unsupported');
  const digest = await subtle.digest('SHA-256', plainBytes(bytes));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

interface Size {
  width: number;
  height: number;
}

/** Size after scaling so the longest side is at most `maxSide`, keeping the ratio. Never larger. */
export function fitWithin(size: Size, maxSide: number): Size {
  const longest = Math.max(size.width, size.height);
  if (longest <= maxSide) return { width: size.width, height: size.height };
  const scaled = (side: number) =>
    side === longest ? maxSide : Math.max(1, Math.round((side * maxSide) / longest));
  return { width: scaled(size.width), height: scaled(size.height) };
}

/**
 * The size scaled down, keeping its shape, to fit the stored picture limits of a receipt
 * picture: shorter side, longer side and pixel count (`attachmentSizeFits`). Never scaled up.
 */
export function fitPicture(size: Size): Size {
  const scale = Math.min(
    1,
    MAX_ATTACHMENT_SIDE / Math.min(size.width, size.height),
    MAX_ATTACHMENT_LONG_SIDE / Math.max(size.width, size.height),
    Math.sqrt(MAX_ATTACHMENT_PIXELS / (size.width * size.height)),
  );
  if (scale >= 1) return { width: size.width, height: size.height };
  const scaled = (side: number) => Math.max(1, Math.floor(side * scale));
  return { width: scaled(size.width), height: scaled(size.height) };
}

/** True when the size is a pair of whole positive numbers inside the given limits. */
export function sizeIsSane(
  { width, height }: Size,
  limits: { maxSide: number; maxPixels: number } = INPUT,
): boolean {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    return false;
  }
  return width <= limits.maxSide && height <= limits.maxSide && width * height <= limits.maxPixels;
}

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length));
const u32be = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at);
const u16le = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);

/**
 * What the first bytes of a picked file say: null when it is no image this app reads (the MIME
 * type of a file is not trusted), else the size its header declares, or null where it has none
 * at hand. The size lets the pipeline refuse a decompression bomb before any decode.
 */
export function readHeader(head: Uint8Array): { size: Size | null } | null {
  if (head[0] === 0x89 && ascii(head, 1, 3) === 'PNG') {
    const ihdr = head.length >= 24 && ascii(head, 12, 4) === 'IHDR';
    return { size: ihdr ? { width: u32be(head, 16), height: u32be(head, 20) } : null };
  }
  const gif = ascii(head, 0, 6);
  if (gif === 'GIF87a' || gif === 'GIF89a') {
    return { size: { width: u16le(head, 6), height: u16le(head, 8) } };
  }
  const file = readImageFile(head);
  if (file === null) return null;
  return {
    size: file.width > 0 && file.height > 0 ? { width: file.width, height: file.height } : null,
  };
}

/** A photo ready to store and upload. */
export interface PreparedImage {
  blob: Blob;
  width: number;
  height: number;
  bytes: number;
  mime: 'image/webp' | 'image/jpeg';
  sha256: string;
}

type DrawContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** A decoded picture, already upright. */
interface Decoded extends Size {
  draw: (ctx: DrawContext, size: Size) => void;
  close: () => void;
}

/** Lets the browser paint and handle input between the heavy steps. */
const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function decodeWithBitmap(file: Blob): Promise<Decoded> {
  // Some browsers reject the option. Their default turns the picture upright already.
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() =>
    createImageBitmap(file),
  );
  return {
    width: bitmap.width,
    height: bitmap.height,
    draw: (ctx, s) => ctx.drawImage(bitmap, 0, 0, s.width, s.height),
    close: () => bitmap.close(),
  };
}

async function decodeWithImageElement(file: Blob): Promise<Decoded> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    // The browser turns the picture upright by itself (CSS image-orientation: from-image).
    await image.decode();
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      draw: (ctx, s) => ctx.drawImage(image, 0, 0, s.width, s.height),
      close: () => undefined,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Decodes with `createImageBitmap`, then with an image element where that fails or is missing. */
async function decode(file: Blob): Promise<Decoded> {
  const decoders = [
    typeof createImageBitmap === 'function' ? decodeWithBitmap : null,
    typeof Image === 'function' && typeof URL.createObjectURL === 'function'
      ? decodeWithImageElement
      : null,
  ].filter((d) => d !== null);
  if (decoders.length === 0) throw new ImageError('unsupported');
  let failure: unknown;
  for (const decoder of decoders) {
    try {
      return await decoder(file);
    } catch (error) {
      failure ??= error;
    }
  }
  throw new ImageError('decode-failed', { cause: failure });
}

/** A 2D canvas and its encoder: an `OffscreenCanvas` where there is one. */
function surface(size: Size) {
  if (typeof OffscreenCanvas === 'function') {
    const canvas = new OffscreenCanvas(size.width, size.height);
    const ctx = canvas.getContext('2d');
    if (ctx !== null) {
      const encode = (type: string, quality: number) =>
        canvas.convertToBlob({ type, quality }).catch((): Blob | null => null);
      return { ctx, encode };
    }
  }
  if (typeof document === 'undefined') throw new ImageError('unsupported');
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new ImageError('unsupported');
  const encode = (type: string, quality: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  return { ctx, encode };
}

/** The picture drawn on `background`; returns the encoder. */
function paint(decoded: Decoded, size: Size, background: 'transparent' | 'white') {
  const { ctx, encode } = surface(size);
  if (background === 'white') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size.width, size.height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  decoded.draw(ctx, size);
  return encode;
}

/**
 * Encodes to WebP. A browser that cannot encode WebP gives another type (Safari gives PNG), so
 * the produced type decides: the picture is then painted on white and encoded as JPEG, which has
 * no alpha. Quality drops step by step until the file fits the upload limit.
 */
async function encode(decoded: Decoded, size: Size) {
  let encoder = paint(decoded, size, 'transparent');
  let mime: PreparedImage['mime'] = 'image/webp';
  let quality: number = QUALITY.webp;
  const first = await encoder(mime, quality);
  if (first?.type === mime && first.size <= MAX_ATTACHMENT_BYTES) return { blob: first, mime };
  if (first?.type !== mime) {
    encoder = paint(decoded, size, 'white');
    mime = 'image/jpeg';
    quality = QUALITY.jpeg;
  }
  for (const factor of QUALITY.steps) {
    await yieldToMain();
    const blob = await encoder(mime, quality * factor);
    if (blob === null || blob.type !== mime) throw new ImageError('encode-failed');
    if (blob.size <= MAX_ATTACHMENT_BYTES) return { blob, mime };
  }
  throw new ImageError('output-too-large');
}

/**
 * 1. Checks the file size, the real type (first bytes), and the size its header declares.
 * 2. Decodes it upright by its EXIF orientation, and scales it to at most `maxSide` px, or with
 *    `picture` (a joined receipt picture) into the stored picture limits (`fitPicture`).
 * 3. Encodes it from a canvas, which carries no EXIF, GPS, XMP, comment, or thumbnail; strips the
 *    small sRGB profile Chrome writes, and proves only picture data is left.
 * 4. Hashes the bytes with SHA-256.
 * Throws `ImageError` for every refusal.
 */
export async function prepareImage(
  file: Blob,
  options: { maxSide?: number; maxInputBytes?: number; picture?: boolean } = {},
): Promise<PreparedImage> {
  if (file.size === 0) throw new ImageError('not-image');
  if (file.size > (options.maxInputBytes ?? INPUT.maxBytes)) throw new ImageError('too-large');
  const header = readHeader(new Uint8Array(await file.slice(0, INPUT.headerBytes).arrayBuffer()));
  if (header === null) throw new ImageError('not-image');
  if (header.size !== null && !sizeIsSane(header.size)) throw new ImageError('dimensions');

  await yieldToMain();
  const decoded = await decode(file);
  try {
    if (!sizeIsSane(decoded)) throw new ImageError('dimensions');
    const size =
      options.picture === true
        ? fitPicture(decoded)
        : fitWithin(decoded, options.maxSide ?? MAX_IMAGE_SIDE);
    await yieldToMain();
    const { blob, mime } = await encode(decoded, size);
    const raw = new Uint8Array(await blob.arrayBuffer());
    const bytes = stripImageMetadata(raw);
    if (!isCleanImage(bytes)) throw new ImageError('metadata-left');
    return {
      blob: bytes === raw ? blob : new Blob([plainBytes(bytes)], { type: mime }),
      ...size,
      bytes: bytes.length,
      mime,
      sha256: await sha256Hex(bytes),
    };
  } finally {
    decoded.close();
  }
}
