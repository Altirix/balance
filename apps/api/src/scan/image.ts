import {
  SCAN_IMAGE_MIME_TYPES,
  mimeOf,
  readImageFile,
  sniffImage,
  type ScanImageMime,
} from '@balance/schema';

// The type by magic bytes, the declared size, and parts that are not picture data, with no pixel
// decode. JPEG and WebP follow the attachment rules of the schema package; PNG has its allowlist.

export interface ScanImageReport {
  mime: ScanImageMime;
  /** 0 when the file has none that can be read. */
  width: number;
  height: number;
  metadata: string[];
  malformed: boolean;
}

export function scanMimeOfHeader(header: string | undefined): ScanImageMime | null {
  const type = (header ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return SCAN_IMAGE_MIME_TYPES.find((m) => m === type) ?? null;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

/** The `Content-Type` header is not trusted. */
export function sniffScanImage(bytes: Uint8Array): ScanImageMime | null {
  if (isPng(bytes)) return 'image/png';
  const format = sniffImage(bytes);
  return format === null ? null : mimeOf(format);
}

/** Picture data or plain colour information. Every other chunk is reported. */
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

interface PngWalk {
  metadata: string[];
  malformed: boolean;
  width: number;
  height: number;
  idat: number;
  first: boolean;
}

/** False when the walk must stop: a wrong first chunk. */
function readPngChunk(
  walk: PngWalk,
  bytes: Uint8Array,
  name: string,
  data: number,
  length: number,
): boolean {
  if (walk.first) {
    if (name !== 'IHDR' || length !== 13) {
      walk.malformed = true;
      return false;
    }
    walk.width = u32be(bytes, data);
    walk.height = u32be(bytes, data + 4);
    walk.first = false;
  } else if (name === 'IHDR') {
    walk.malformed = true;
  }
  if (!PNG_ALLOWED_CHUNKS.has(name)) walk.metadata.push(`chunk ${name}`);
  if (name === 'IDAT') walk.idat += 1;
  return true;
}

function inspectPng(bytes: Uint8Array): ScanImageReport {
  const walk: PngWalk = {
    metadata: [],
    malformed: false,
    width: 0,
    height: 0,
    idat: 0,
    first: true,
  };
  let ended = false;
  let at = 8;
  while (at + 12 <= bytes.length) {
    const length = u32be(bytes, at);
    const name = chunkName(bytes, at + 4);
    const data = at + 8;
    if (length > 0x7fffffff || data + length + 4 > bytes.length) {
      walk.malformed = true;
      break;
    }
    if (!readPngChunk(walk, bytes, name, data, length)) break;
    at = data + length + 4;
    if (name === 'IEND') {
      ended = true;
      break;
    }
  }
  if (walk.first || !ended || walk.idat === 0) walk.malformed = true;
  else if (at < bytes.length) walk.metadata.push('data after the IEND chunk');
  const { width, height, metadata, malformed } = walk;
  return { mime: 'image/png', width, height, metadata, malformed };
}

/** Null when the first bytes are none of the accepted types. */
export function inspectScanImage(bytes: Uint8Array): ScanImageReport | null {
  if (isPng(bytes)) return inspectPng(bytes);
  const report = readImageFile(bytes);
  if (report === null) return null;
  return {
    mime: mimeOf(report.format),
    width: report.width,
    height: report.height,
    metadata: report.metadata,
    malformed: report.malformed,
  };
}
