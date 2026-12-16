import { ImageError } from './errors';

/** Result of a metadata scan. `found` is empty for a clean file. */
export interface MetadataReport {
  container: 'webp' | 'jpeg' | 'unknown';
  /** Names of the parts that may carry metadata, or of anything unexpected. */
  found: string[];
  clean: boolean;
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let text = '';
  for (let i = start; i < start + length && i < bytes.length; i += 1) {
    text += String.fromCharCode(bytes[i] ?? 0);
  }
  return text;
}

function report(container: MetadataReport['container'], found: string[]): MetadataReport {
  return { container, found, clean: container !== 'unknown' && found.length === 0 };
}

/** WebP chunks that hold picture data. Every other chunk is reported. */
const WEBP_PICTURE_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH']);

/** VP8X flag bits: ICC profile, alpha, EXIF, XMP, animation. */
const VP8X_FLAGS: ReadonlyArray<readonly [number, string]> = [
  [0x20, 'ICCP flag'],
  [0x08, 'EXIF flag'],
  [0x04, 'XMP flag'],
  [0x02, 'animation flag'],
];

/** Chunks with the picture itself: a WebP holds exactly one. */
function isPictureData(name: string): boolean {
  return name === 'VP8 ' || name === 'VP8L';
}

/** What a WebP chunk at `at` adds to the report. */
function webpChunkNotes(bytes: Uint8Array, at: number, name: string): string[] {
  if (!WEBP_PICTURE_CHUNKS.has(name)) return [`chunk ${name.trim() || 'unnamed'}`];
  if (name !== 'VP8X') return [];
  const flags = bytes[at + 8] ?? 0;
  return VP8X_FLAGS.filter(([bit]) => (flags & bit) !== 0).map(([, label]) => label);
}

function scanWebp(bytes: Uint8Array): MetadataReport {
  const found: string[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffEnd = 8 + view.getUint32(4, true);
  if (riffEnd > bytes.length || riffEnd < 12) found.push('bad RIFF size');
  const end = Math.min(riffEnd, bytes.length);
  let at = 12;
  let pictureChunks = 0;
  let pastEnd = false;
  while (at + 8 <= end) {
    const name = ascii(bytes, at, 4);
    const size = view.getUint32(at + 4, true);
    found.push(...webpChunkNotes(bytes, at, name));
    if (isPictureData(name)) pictureChunks += 1;
    if (at + 8 + size > end) {
      found.push('chunk past the end');
      pastEnd = true;
      break;
    }
    at += 8 + size + (size % 2);
  }
  if (at < end && !pastEnd) found.push('cut off chunk');
  if (riffEnd < bytes.length) found.push('data after the RIFF end');
  if (pictureChunks !== 1) found.push('not one picture chunk');
  return report('webp', found);
}

const JPEG_PICTURE_MARKERS = new Set([
  0xc0,
  0xc1,
  0xc2,
  0xc3,
  0xc5,
  0xc6,
  0xc7,
  0xc9,
  0xca,
  0xcb,
  0xcd,
  0xce,
  0xcf, // frame
  0xc4,
  0xdb,
  0xdd,
  0xda, // tables, restart interval, scan
]);

/** Markers with no length field: TEM, the restart markers RST0 to RST7, and SOI. */
function isStandalone(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);
}

/** True when the APP0 payload at `payload` is a JFIF header. */
function isJfif(bytes: Uint8Array, payload: number): boolean {
  return ascii(bytes, payload, 5) === 'JFIF\0';
}

/** True for a JFIF header with no thumbnail (its thumbnail width and height are 0). */
function isPlainJfif(bytes: Uint8Array, payload: number): boolean {
  return (
    isJfif(bytes, payload) && (bytes[payload + 12] ?? 0) === 0 && (bytes[payload + 13] ?? 0) === 0
  );
}

/**
 * The index of the next real marker after the entropy-coded data of a scan that starts at `at`.
 * A stuffed 0xFF 0x00, a fill byte, and a restart marker are part of the data.
 */
function afterScanData(bytes: Uint8Array, at: number): number {
  let i = at;
  while (i + 1 < bytes.length) {
    const next = bytes[i + 1] ?? 0;
    if (bytes[i] === 0xff && next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) {
      break;
    }
    i += 1;
  }
  return i;
}

function appMarkerName(marker: number, bytes: Uint8Array, payload: number): string {
  if (marker === 0xe1) {
    const head = ascii(bytes, payload, 29);
    if (head.startsWith('Exif')) return 'APP1 Exif';
    if (head.startsWith('http://ns.adobe.com/xap')) return 'APP1 XMP';
    return 'APP1';
  }
  if (marker === 0xe2 && ascii(bytes, payload, 11) === 'ICC_PROFILE') return 'APP2 ICC';
  return `APP${marker - 0xe0}`;
}

function jpegMarkerName(marker: number, bytes: Uint8Array, payload: number): string {
  if (marker === 0xfe) return 'COM comment';
  if (marker >= 0xe0 && marker <= 0xef) return appMarkerName(marker, bytes, payload);
  return `marker ${marker.toString(16)}`;
}

/** One step of a walk over JPEG markers, from a 0xFF byte. */
type JpegStep =
  | { kind: 'fill' }
  | { kind: 'end' }
  | { kind: 'standalone' }
  | { kind: 'segment'; marker: number; length: number; payload: number }
  | { kind: 'bad'; reason: 'bad marker' | 'cut off segment' };

function jpegStep(bytes: Uint8Array, at: number): JpegStep {
  if (bytes[at] !== 0xff) return { kind: 'bad', reason: 'bad marker' };
  const marker = bytes[at + 1] ?? 0;
  if (marker === 0xff) return { kind: 'fill' };
  if (marker === 0xd9) return { kind: 'end' };
  if (isStandalone(marker)) return { kind: 'standalone' };
  if (at + 4 > bytes.length) return { kind: 'bad', reason: 'cut off segment' };
  const length = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0);
  if (length < 2 || at + 2 + length > bytes.length) {
    return { kind: 'bad', reason: 'cut off segment' };
  }
  return { kind: 'segment', marker, length, payload: at + 4 };
}

/** Where the step at `at` ends. A scan segment takes its entropy-coded data with it. */
function stepEnd(bytes: Uint8Array, at: number, step: JpegStep): number {
  if (step.kind === 'fill') return at + 1;
  if (step.kind !== 'segment') return at + 2;
  const after = at + 2 + step.length;
  // Skip the entropy-coded data of a scan up to the next real marker.
  return step.marker === 0xda ? afterScanData(bytes, after) : after;
}

/** What a JPEG segment adds to the report: nothing for picture data and a plain JFIF header. */
function jpegSegmentNote(bytes: Uint8Array, marker: number, payload: number): string | null {
  if (marker === 0xe0) {
    // JFIF header is allowed when it has no thumbnail. JFXX holds a thumbnail.
    if (!isJfif(bytes, payload)) return 'APP0 not JFIF';
    return isPlainJfif(bytes, payload) ? null : 'JFIF thumbnail';
  }
  return JPEG_PICTURE_MARKERS.has(marker) ? null : jpegMarkerName(marker, bytes, payload);
}

function scanJpeg(bytes: Uint8Array): MetadataReport {
  const found: string[] = [];
  let at = 2;
  let ended = false;
  while (at + 2 <= bytes.length) {
    const step = jpegStep(bytes, at);
    if (step.kind === 'bad') {
      found.push(step.reason);
      break;
    }
    if (step.kind === 'end') {
      ended = true;
      at += 2;
      break;
    }
    if (step.kind === 'segment') {
      const note = jpegSegmentNote(bytes, step.marker, step.payload);
      if (note !== null) found.push(note);
    }
    at = stepEnd(bytes, at, step);
  }
  if (!ended) found.push('no end marker');
  else if (at < bytes.length) found.push('data after the end marker');
  return report('jpeg', found);
}

/**
 * Scans a WebP or JPEG file for anything but picture data: EXIF, XMP, ICC profiles, comments,
 * thumbnails, other application segments, and bytes after the end. The result is "clean" only
 * when every part of the file is picture data. Used in tests and as the check before upload.
 */
export function scanImageMetadata(bytes: Uint8Array): MetadataReport {
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return scanWebp(bytes);
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return scanJpeg(bytes);
  return report('unknown', ['unknown format']);
}

/** Throws `metadata-left` unless the scan is clean. */
export function assertNoMetadata(bytes: Uint8Array): void {
  if (!scanImageMetadata(bytes).clean) throw new ImageError('metadata-left');
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function scrubWebp(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = Math.min(8 + view.getUint32(4, true), bytes.length);
  const kept: Uint8Array[] = [];
  let at = 12;
  while (at + 8 <= end) {
    const name = ascii(bytes, at, 4);
    const size = view.getUint32(at + 4, true);
    const total = 8 + size + (size % 2);
    if (at + 8 + size > end) return bytes;
    if (WEBP_PICTURE_CHUNKS.has(name)) {
      const chunk = bytes.slice(at, at + total);
      // Keep only the alpha flag of VP8X. ICC, EXIF, XMP, and animation flags go.
      if (name === 'VP8X') chunk[8] = (chunk[8] ?? 0) & 0x10;
      kept.push(chunk);
    }
    at += total;
  }
  const body = concat([bytes.slice(8, 12), ...kept]);
  const head = new Uint8Array(8);
  head.set(bytes.subarray(0, 4), 0);
  new DataView(head.buffer).setUint32(4, body.length, true);
  return concat([head, body]);
}

/** Whether a scrubbed JPEG keeps the bytes of this step. */
function keepsStep(bytes: Uint8Array, step: JpegStep): boolean {
  if (step.kind === 'standalone') return true;
  if (step.kind !== 'segment') return false;
  const plainJfif = step.marker === 0xe0 && isPlainJfif(bytes, step.payload);
  return plainJfif || JPEG_PICTURE_MARKERS.has(step.marker);
}

function scrubJpeg(bytes: Uint8Array): Uint8Array {
  const kept: Uint8Array[] = [bytes.slice(0, 2)];
  let at = 2;
  while (at + 2 <= bytes.length) {
    const step = jpegStep(bytes, at);
    if (step.kind === 'bad') return bytes;
    if (step.kind === 'end') {
      kept.push(bytes.slice(at, at + 2));
      return concat(kept);
    }
    const next = stepEnd(bytes, at, step);
    if (keepsStep(bytes, step)) kept.push(bytes.slice(at, next));
    at = next;
  }
  return bytes;
}

/**
 * Returns a copy of a WebP or JPEG file that holds picture data only. It drops every other chunk
 * or segment (ICC profile, EXIF, XMP, comments, thumbnails) and any bytes after the end. A canvas
 * already writes none of these except a small sRGB profile, so this is a second layer: the
 * result is still checked with `assertNoMetadata`. A file it cannot parse comes back unchanged,
 * and the check then rejects it.
 */
export function scrubImageMetadata(bytes: Uint8Array): Uint8Array {
  const { container } = scanImageMetadata(bytes);
  if (container === 'webp') return scrubWebp(bytes);
  if (container === 'jpeg') return scrubJpeg(bytes);
  return bytes;
}
