/**
 * Server-side look at an attachment file (D19, 02 Architecture section 9): the type by magic
 * bytes, the declared size, and a scan that allows picture data only. Pure functions on bytes, no
 * decoding of pixels, no I/O.
 *
 * Why not reuse the client scanner (apps/web/src/features/attachments/image/metadata.ts)? That
 * file is bound to the web package and its `ImageError`. The rule is the same (an allowlist: any
 * part that is not picture data is reported), so this is a small re-implementation of it that
 * also reads the size. A test feeds both kinds of file to it. The two files must stay in step.
 */

/** File formats the API accepts. They match `AttachmentMime`. */
export type ImageFormat = 'webp' | 'jpeg';

/** Result of `inspectImage`. */
export interface ImageReport {
  format: ImageFormat;
  /** Declared size in pixels, 0 when the file has none that can be read. */
  width: number;
  height: number;
  /** Names of parts that are not picture data: EXIF, XMP, ICC, comments, and the like. */
  metadata: string[];
  /** True when the file is cut off, has no size, or is otherwise not a well formed file. */
  malformed: boolean;
}

/** MIME type of a format. */
export function mimeOf(format: ImageFormat): 'image/webp' | 'image/jpeg' {
  return format === 'webp' ? 'image/webp' : 'image/jpeg';
}

/** Format that a MIME type names, or null. Only the exact accepted types. */
export function formatOfMime(mime: string): ImageFormat | null {
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/jpeg') return 'jpeg';
  return null;
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let text = '';
  for (let i = start; i < start + length && i < bytes.length; i += 1) {
    text += String.fromCharCode(bytes[i] ?? 0);
  }
  return text;
}

const u16be = (b: Uint8Array, at: number): number => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u16le = (b: Uint8Array, at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, at: number): number => u16le(b, at) | ((b[at + 2] ?? 0) << 16);
const u32le = (b: Uint8Array, at: number): number =>
  ((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16) | ((b[at + 3] ?? 0) << 24)) >>>
  0;

/** The format that the first bytes show, or null. The `Content-Type` header is not trusted. */
export function sniffImage(bytes: Uint8Array): ImageFormat | null {
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return 'webp';
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  return null;
}

/** WebP chunks that hold picture data. Every other chunk is reported. */
const WEBP_PICTURE_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH']);

/** VP8X flag bits that name metadata: ICC profile, EXIF, XMP, animation. */
const VP8X_FLAGS: ReadonlyArray<readonly [number, string]> = [
  [0x20, 'ICCP flag'],
  [0x08, 'EXIF flag'],
  [0x04, 'XMP flag'],
  [0x02, 'animation flag'],
];

type Size = { width: number; height: number };

/** What a walk over the WebP chunks found so far. */
interface WebpWalk {
  metadata: string[];
  malformed: boolean;
  canvas: Size | null;
  picture: Size | null;
  pictureChunks: number;
}

/** The size in a VP8 (lossy) chunk, or null when its frame header is wrong. */
function vp8Size(bytes: Uint8Array, data: number, size: number): Size | null {
  const tag = bytes[data + 3] === 0x9d && bytes[data + 4] === 0x01 && bytes[data + 5] === 0x2a;
  if (size < 10 || !tag) return null;
  return { width: u16le(bytes, data + 6) & 0x3fff, height: u16le(bytes, data + 8) & 0x3fff };
}

/** The size in a VP8L (lossless) chunk, or null when its signature is wrong. */
function vp8lSize(bytes: Uint8Array, data: number, size: number): Size | null {
  if (size < 5 || bytes[data] !== 0x2f) return null;
  const bits = u32le(bytes, data + 1);
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
}

/** Reads the VP8X header: its metadata flags and the canvas size. */
function readVp8x(walk: WebpWalk, bytes: Uint8Array, data: number, size: number): void {
  if (size < 10) {
    walk.malformed = true;
    return;
  }
  const flags = bytes[data] ?? 0;
  for (const [bit, label] of VP8X_FLAGS) if ((flags & bit) !== 0) walk.metadata.push(label);
  walk.canvas = { width: u24le(bytes, data + 4) + 1, height: u24le(bytes, data + 7) + 1 };
}

/** Reads one chunk that fits in the file. */
function readWebpChunk(
  walk: WebpWalk,
  bytes: Uint8Array,
  name: string,
  data: number,
  size: number,
): void {
  if (!WEBP_PICTURE_CHUNKS.has(name)) {
    walk.metadata.push(`chunk ${name.trim() || 'unnamed'}`);
    return;
  }
  if (name === 'VP8X') {
    readVp8x(walk, bytes, data, size);
    return;
  }
  if (name === 'ALPH') return;
  walk.pictureChunks += 1;
  const picture = name === 'VP8 ' ? vp8Size(bytes, data, size) : vp8lSize(bytes, data, size);
  if (picture === null) walk.malformed = true;
  else walk.picture = picture;
}

/** One picture chunk, and with a canvas the picture must fill it, or a decoder would refuse or pad the file. */
function pictureFits(walk: WebpWalk): boolean {
  const { canvas, picture } = walk;
  if (walk.pictureChunks !== 1 || picture === null) return false;
  return canvas === null || (canvas.width === picture.width && canvas.height === picture.height);
}

function inspectWebp(bytes: Uint8Array): ImageReport {
  const walk: WebpWalk = {
    metadata: [],
    malformed: false,
    canvas: null,
    picture: null,
    pictureChunks: 0,
  };
  const riffEnd = 8 + u32le(bytes, 4);
  if (riffEnd > bytes.length || riffEnd < 12) walk.malformed = true;
  const end = Math.min(riffEnd, bytes.length);
  let at = 12;
  while (at + 8 <= end) {
    const size = u32le(bytes, at + 4);
    const data = at + 8;
    if (data + size > end) {
      walk.malformed = true;
      break;
    }
    readWebpChunk(walk, bytes, ascii(bytes, at, 4), data, size);
    at = data + size + (size % 2);
  }
  if (at < end) walk.malformed = true; // a cut off chunk header
  if (riffEnd < bytes.length) walk.metadata.push('data after the RIFF end');
  if (!pictureFits(walk)) walk.malformed = true;
  const size = walk.picture ?? { width: 0, height: 0 };
  const { metadata, malformed } = walk;
  return { format: 'webp', width: size.width, height: size.height, metadata, malformed };
}

const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

/** JPEG markers that hold picture data: frame, tables, restart interval, scan. */
const JPEG_PICTURE_MARKERS = new Set([...SOF_MARKERS, 0xc4, 0xdb, 0xdd, 0xda]);

function jpegPartName(marker: number, bytes: Uint8Array, payload: number): string {
  if (marker === 0xfe) return 'COM comment';
  if (marker === 0xe1) {
    const head = ascii(bytes, payload, 29);
    if (head.startsWith('Exif')) return 'APP1 Exif';
    if (head.startsWith('http://ns.adobe.com/xap')) return 'APP1 XMP';
    return 'APP1';
  }
  if (marker === 0xe2 && ascii(bytes, payload, 11) === 'ICC_PROFILE') return 'APP2 ICC';
  if (marker >= 0xe0 && marker <= 0xef) return `APP${marker - 0xe0}`;
  return `marker ${marker.toString(16)}`;
}

/** One step of a walk over JPEG markers, from a 0xFF byte. */
type JpegStep =
  | { kind: 'fill' }
  | { kind: 'end' }
  | { kind: 'standalone' }
  | { kind: 'segment'; marker: number; length: number; payload: number }
  | { kind: 'bad' };

function jpegStep(bytes: Uint8Array, at: number): JpegStep {
  if (bytes[at] !== 0xff) return { kind: 'bad' };
  const marker = bytes[at + 1] ?? 0;
  if (marker === 0xff) return { kind: 'fill' };
  if (marker === 0xd9) return { kind: 'end' };
  if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) return { kind: 'standalone' };
  const length = u16be(bytes, at + 2);
  if (at + 4 > bytes.length || length < 2 || at + 2 + length > bytes.length) return { kind: 'bad' };
  return { kind: 'segment', marker, length, payload: at + 4 };
}

/** The index of the next real marker after the entropy-coded data of a scan that starts at `at`. */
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

/** The metadata a segment holds, or null for picture data and a plain JFIF header. */
function jpegSegmentNote(bytes: Uint8Array, marker: number, payload: number): string | null {
  if (marker === 0xe0) {
    // A JFIF header is allowed when it has no thumbnail. JFXX holds a thumbnail.
    if (ascii(bytes, payload, 5) !== 'JFIF\0') return 'APP0 not JFIF';
    const thumb = (bytes[payload + 12] ?? 0) !== 0 || (bytes[payload + 13] ?? 0) !== 0;
    return thumb ? 'JFIF thumbnail' : null;
  }
  return JPEG_PICTURE_MARKERS.has(marker) ? null : jpegPartName(marker, bytes, payload);
}

/** What a walk over the JPEG markers found so far. */
interface JpegWalk {
  metadata: string[];
  malformed: boolean;
  width: number;
  height: number;
  frames: number;
}

/** Reads one segment: its frame size, or the metadata it holds. */
function readJpegSegment(
  walk: JpegWalk,
  bytes: Uint8Array,
  step: Extract<JpegStep, { kind: 'segment' }>,
): void {
  const { marker, length, payload } = step;
  if (SOF_MARKERS.has(marker)) {
    walk.frames += 1;
    if (length >= 8) {
      walk.height = u16be(bytes, payload + 1);
      walk.width = u16be(bytes, payload + 3);
    } else walk.malformed = true;
  }
  const note = jpegSegmentNote(bytes, marker, payload);
  if (note !== null) walk.metadata.push(note);
}

/** Where the step at `at` ends. A scan segment takes its entropy-coded data with it. */
function stepEnd(bytes: Uint8Array, at: number, step: JpegStep): number {
  if (step.kind === 'fill') return at + 1;
  if (step.kind !== 'segment') return at + 2;
  const after = at + 2 + step.length;
  // Skip the entropy-coded data up to the next real marker.
  return step.marker === 0xda ? afterScanData(bytes, after) : after;
}

function inspectJpeg(bytes: Uint8Array): ImageReport {
  const walk: JpegWalk = { metadata: [], malformed: false, width: 0, height: 0, frames: 0 };
  let ended = false;
  let at = 2;
  while (at + 2 <= bytes.length) {
    const step = jpegStep(bytes, at);
    if (step.kind === 'bad') {
      walk.malformed = true;
      break;
    }
    if (step.kind === 'end') {
      ended = true;
      at += 2;
      break;
    }
    if (step.kind === 'segment') readJpegSegment(walk, bytes, step);
    at = stepEnd(bytes, at, step);
  }
  if (!ended) walk.malformed = true;
  else if (at < bytes.length) walk.metadata.push('data after the end marker');
  if (walk.frames !== 1) walk.malformed = true;
  const { width, height, metadata, malformed } = walk;
  return { format: 'jpeg', width, height, metadata, malformed };
}

/**
 * Reads the structure of a WebP or JPEG file once. It lists every part that is not picture data
 * (EXIF, XMP, ICC profile, comment, thumbnail, other application data, bytes after the end), and
 * reads the declared size. The caller decides: a non-empty `metadata` or `malformed` refuses the
 * file. The format must come from `sniffImage` and must equal the declared type.
 */
export function inspectImage(bytes: Uint8Array, format: ImageFormat): ImageReport {
  return format === 'webp' ? inspectWebp(bytes) : inspectJpeg(bytes);
}
