import {
  HEADER_BYTES,
  JPEG_QUALITY,
  MAX_INPUT_BYTES,
  MAX_INPUT_PIXELS,
  MAX_INPUT_SIDE,
  MAX_IMAGE_SIDE,
  MAX_OUTPUT_BYTES,
  QUALITY_RETRY_FACTORS,
  WEBP_QUALITY,
} from './constants';
import { fitWithin, sizeIsSane, type Size } from './dimensions';
import { ImageError } from './errors';
import { readDeclaredSize, sniffFormat } from './header';
import { assertNoMetadata, scrubImageMetadata } from './metadata';
import { sha256Hex } from './sha256';

/** Output types. They match `AttachmentMime` in the schema. */
export type PreparedMime = 'image/webp' | 'image/jpeg';

/** A photo ready to store and upload. */
export interface PreparedImage {
  blob: Blob;
  width: number;
  height: number;
  bytes: number;
  mime: PreparedMime;
  sha256: string;
}

/** Settings. Every field has a default from `constants.ts`. */
export interface PrepareImageOptions {
  maxSide?: number;
  maxInputBytes?: number;
  webpQuality?: number;
  jpegQuality?: number;
}

/** A decoded picture, already turned upright. */
interface Decoded extends Size {
  draw: (ctx: DrawContext, width: number, height: number) => void;
  close: () => void;
}

type DrawContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Lets the browser paint and handle input between the heavy steps. */
function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function decodeWithBitmap(file: Blob): Promise<Decoded> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Some browsers reject the option. Their default turns the picture upright already.
    bitmap = await createImageBitmap(file);
  }
  return {
    width: bitmap.width,
    height: bitmap.height,
    draw: (ctx, width, height) => ctx.drawImage(bitmap, 0, 0, width, height),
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
      draw: (ctx, width, height) => ctx.drawImage(image, 0, 0, width, height),
      close: () => undefined,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function decode(file: Blob): Promise<Decoded> {
  const hasBitmap = typeof createImageBitmap === 'function';
  const hasImage = typeof Image === 'function' && typeof URL.createObjectURL === 'function';
  if (!hasBitmap && !hasImage) throw new ImageError('unsupported');
  try {
    return hasBitmap ? await decodeWithBitmap(file) : await decodeWithImageElement(file);
  } catch (error) {
    if (hasBitmap && hasImage) {
      try {
        return await decodeWithImageElement(file);
      } catch {
        // Fall through to the typed error below.
      }
    }
    throw new ImageError('decode-failed', { cause: error });
  }
}

interface Surface {
  ctx: DrawContext;
  encode: (type: string, quality: number) => Promise<Blob | null>;
}

function createSurface(width: number, height: number): Surface {
  if (typeof OffscreenCanvas === 'function') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (ctx !== null) {
      return {
        ctx,
        encode: (type, quality) =>
          canvas.convertToBlob({ type, quality }).catch((): Blob | null => null),
      };
    }
  }
  if (typeof document === 'undefined') throw new ImageError('unsupported');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new ImageError('unsupported');
  return {
    ctx,
    encode: (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality)),
  };
}

function paint(
  surface: Surface,
  decoded: Decoded,
  size: Size,
  background: 'transparent' | 'white',
): void {
  const { ctx } = surface;
  if (background === 'white') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size.width, size.height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  decoded.draw(ctx, size.width, size.height);
}

/**
 * Encodes to WebP. A browser that cannot encode WebP gives another type (Safari gives PNG), so the
 * type of the produced blob decides. Then the picture is painted on white and encoded as JPEG,
 * because JPEG has no alpha. Quality drops step by step until the file fits the upload limit.
 */
async function encode(
  decoded: Decoded,
  size: Size,
  options: Required<Pick<PrepareImageOptions, 'webpQuality' | 'jpegQuality'>>,
): Promise<{ blob: Blob; mime: PreparedMime }> {
  const surface = createSurface(size.width, size.height);
  paint(surface, decoded, size, 'transparent');
  let mime: PreparedMime = 'image/webp';
  const first = await surface.encode(mime, options.webpQuality);
  if (first === null || first.type !== mime) {
    mime = 'image/jpeg';
    const flat = createSurface(size.width, size.height);
    paint(flat, decoded, size, 'white');
    return encodeSteps(flat, mime, options.jpegQuality);
  }
  if (first.size <= MAX_OUTPUT_BYTES) return { blob: first, mime };
  return encodeSteps(surface, mime, options.webpQuality);
}

async function encodeSteps(
  surface: Surface,
  mime: PreparedMime,
  quality: number,
): Promise<{ blob: Blob; mime: PreparedMime }> {
  for (const factor of QUALITY_RETRY_FACTORS) {
    await yieldToMain();
    const last = await surface.encode(mime, quality * factor);
    if (last === null || last.type !== mime) throw new ImageError('encode-failed');
    if (last.size <= MAX_OUTPUT_BYTES) return { blob: last, mime };
  }
  throw new ImageError('output-too-large');
}

/**
 * Makes a stored photo from a picked file (D19, F09).
 *
 * 1. Checks the file size, the real type (first bytes), and the size in the header.
 * 2. Decodes it and turns it upright by its EXIF orientation.
 * 3. Scales it down so the longest side is at most 1600 px. It never scales up.
 * 4. Draws it on a canvas and encodes it as WebP (JPEG where WebP is not available). A canvas
 *    carries no EXIF, GPS, XMP, ICC profile, comment, or thumbnail into the new file.
 * 5. Scans the output for metadata and throws if any is left.
 * 6. Hashes the bytes with SHA-256.
 *
 * Throws `ImageError` for every refusal.
 */
export async function prepareImage(
  file: Blob,
  options: PrepareImageOptions = {},
): Promise<PreparedImage> {
  const maxSide = options.maxSide ?? MAX_IMAGE_SIDE;
  const maxInputBytes = options.maxInputBytes ?? MAX_INPUT_BYTES;
  if (file.size === 0) throw new ImageError('not-image');
  if (file.size > maxInputBytes) throw new ImageError('too-large');

  const head = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
  const format = sniffFormat(head);
  if (format === null) throw new ImageError('not-image');
  const limits = { maxSide: MAX_INPUT_SIDE, maxPixels: MAX_INPUT_PIXELS };
  const declared = readDeclaredSize(head, format);
  if (declared !== null && !sizeIsSane(declared, limits)) throw new ImageError('dimensions');

  await yieldToMain();
  const decoded = await decode(file);
  try {
    const decodedSize = { width: decoded.width, height: decoded.height };
    if (!sizeIsSane(decodedSize, limits)) throw new ImageError('dimensions');
    const size = fitWithin(decodedSize, maxSide);
    await yieldToMain();
    const { blob, mime } = await encode(decoded, size, {
      webpQuality: options.webpQuality ?? WEBP_QUALITY,
      jpegQuality: options.jpegQuality ?? JPEG_QUALITY,
    });
    const raw = new Uint8Array(await blob.arrayBuffer());
    // Chrome writes a small sRGB profile into canvas output. Remove it, then prove nothing is left.
    const bytes = scrubImageMetadata(raw);
    assertNoMetadata(bytes);
    return {
      blob: bytes === raw ? blob : new Blob([bytes as BlobPart], { type: mime }),
      width: size.width,
      height: size.height,
      bytes: bytes.length,
      mime,
      sha256: await sha256Hex(bytes),
    };
  } finally {
    decoded.close();
  }
}
