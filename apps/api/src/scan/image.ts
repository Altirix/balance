import { SCAN_IMAGE_MIME_TYPES, type ScanImageMime } from '@balance/schema';
import { inspectImage, mimeOf, sniffImage } from '../attachments/image';

/**
 * Checks of a scan image (M5-03): the type by magic bytes, the declared size, and a scan for
 * parts that are not picture data. Pure functions on bytes, no decoding of pixels. The WebP and
 * JPEG rules are the ones of the attachment upload (`attachments/image.ts`); PNG has its own
 * allowlist here. A file that carries EXIF, XMP, an ICC profile, text chunks, or bytes after its
 * end is refused, like an attachment: the web app strips them before it uploads.
 */

/** Result of `inspectScanImage`. */
export interface ScanImageReport {
  mime: ScanImageMime;
  /** Declared size in pixels. 0 when the file has none that can be read. */
  width: number;
  height: number;
  /** Names of parts that are not picture data. */
  metadata: string[];
  /** True when the file is cut off, has no size, or is otherwise not well formed. */
  malformed: boolean;
}

/** The MIME type that a `Content-Type` header names, or null. Only the exact accepted types. */
export function scanMimeOfHeader(header: string | undefined): ScanImageMime | null {
  const type = (header ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return SCAN_IMAGE_MIME_TYPES.find((m) => m === type) ?? null;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** True when the bytes start with the PNG signature. */
export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

/** The type that the first bytes show, or null. The `Content-Type` header is not trusted. */
export function sniffScanImage(bytes: Uint8Array): ScanImageMime | null {
  if (isPng(bytes)) return 'image/png';
  const format = sniffImage(bytes);
  return format === null ? null : mimeOf(format);
}

/** PNG chunks that hold picture data or plain colour information. Every other chunk is reported. */
const PNG_ALLOWED_CHUNKS = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'sBIT',
  'bKGD',
  'pHYs',
]);

const u32be = (b: Uint8Array, at: number): number =>
  (((b[at] ?? 0) << 24) | ((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0)) >>>
  0;

function chunkName(bytes: Uint8Array, at: number): string {
  let name = '';
  for (let i = 0; i < 4; i += 1) name += String.fromCharCode(bytes[at + i] ?? 0);
  return name;
}

function inspectPng(bytes: Uint8Array): ScanImageReport {
  const metadata: string[] = [];
  let malformed = false;
  let width = 0;
  let height = 0;
  let idat = 0;
  let ended = false;
  let at = 8;
  let first = true;
  while (at + 12 <= bytes.length) {
    const length = u32be(bytes, at);
    const name = chunkName(bytes, at + 4);
    const data = at + 8;
    if (length > 0x7fffffff || data + length + 4 > bytes.length) {
      malformed = true;
      break;
    }
    if (first) {
      if (name !== 'IHDR' || length !== 13) {
        malformed = true;
        break;
      }
      width = u32be(bytes, data);
      height = u32be(bytes, data + 4);
      first = false;
    } else if (name === 'IHDR') {
      malformed = true;
    }
    if (!PNG_ALLOWED_CHUNKS.has(name)) metadata.push(`chunk ${name}`);
    if (name === 'IDAT') idat += 1;
    at = data + length + 4;
    if (name === 'IEND') {
      ended = true;
      break;
    }
  }
  if (first || !ended || idat === 0) malformed = true;
  else if (at < bytes.length) metadata.push('data after the IEND chunk');
  return { mime: 'image/png', width, height, metadata, malformed };
}

/**
 * Reads the structure of a scan image once. The type must come from `sniffScanImage` and must
 * equal the declared type. Returns null when the first bytes are none of the accepted types.
 */
export function inspectScanImage(bytes: Uint8Array): ScanImageReport | null {
  if (isPng(bytes)) return inspectPng(bytes);
  const format = sniffImage(bytes);
  if (format === null) return null;
  const report = inspectImage(bytes, format);
  return {
    mime: mimeOf(report.format),
    width: report.width,
    height: report.height,
    metadata: report.metadata,
    malformed: report.malformed,
  };
}
