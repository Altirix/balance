/**
 * Server-side look at an attachment file (D19, 02 Architecture section 8): the type by magic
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

function inspectWebp(bytes: Uint8Array): ImageReport {
  const metadata: string[] = [];
  let malformed = false;
  const riffEnd = 8 + u32le(bytes, 4);
  if (riffEnd > bytes.length || riffEnd < 12) malformed = true;
  const end = Math.min(riffEnd, bytes.length);
  let canvas: { width: number; height: number } | null = null;
  let picture: { width: number; height: number } | null = null;
  let pictureChunks = 0;
  let at = 12;
  while (at + 8 <= end) {
    const name = ascii(bytes, at, 4);
    const size = u32le(bytes, at + 4);
    const data = at + 8;
    if (data + size > end) {
      malformed = true;
      break;
    }
    if (!WEBP_PICTURE_CHUNKS.has(name)) {
      metadata.push(`chunk ${name.trim() || 'unnamed'}`);
    } else if (name === 'VP8X') {
      if (size < 10) malformed = true;
      else {
        const flags = bytes[data] ?? 0;
        for (const [bit, label] of VP8X_FLAGS) if ((flags & bit) !== 0) metadata.push(label);
        canvas = { width: u24le(bytes, data + 4) + 1, height: u24le(bytes, data + 7) + 1 };
      }
    } else if (name === 'VP8 ') {
      pictureChunks += 1;
      if (
        size >= 10 &&
        bytes[data + 3] === 0x9d &&
        bytes[data + 4] === 0x01 &&
        bytes[data + 5] === 0x2a
      ) {
        picture = {
          width: u16le(bytes, data + 6) & 0x3fff,
          height: u16le(bytes, data + 8) & 0x3fff,
        };
      } else malformed = true;
    } else if (name === 'VP8L') {
      pictureChunks += 1;
      if (size >= 5 && bytes[data] === 0x2f) {
        const bits = u32le(bytes, data + 1);
        picture = { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      } else malformed = true;
    }
    at = data + size + (size % 2);
  }
  if (at < end && !malformed) malformed = true; // a cut off chunk header
  if (riffEnd < bytes.length) metadata.push('data after the RIFF end');
  if (pictureChunks !== 1 || picture === null) malformed = true;
  // With a canvas the picture must fill it, or a decoder would refuse or pad the file.
  if (canvas !== null && picture !== null) {
    if (canvas.width !== picture.width || canvas.height !== picture.height) malformed = true;
  }
  const size = picture ?? { width: 0, height: 0 };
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

function inspectJpeg(bytes: Uint8Array): ImageReport {
  const metadata: string[] = [];
  let malformed = false;
  let width = 0;
  let height = 0;
  let frames = 0;
  let ended = false;
  let at = 2;
  while (at + 2 <= bytes.length) {
    if (bytes[at] !== 0xff) {
      malformed = true;
      break;
    }
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd9) {
      ended = true;
      at += 2;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    const length = u16be(bytes, at + 2);
    if (at + 4 > bytes.length || length < 2 || at + 2 + length > bytes.length) {
      malformed = true;
      break;
    }
    const payload = at + 4;
    if (SOF_MARKERS.has(marker)) {
      frames += 1;
      if (length >= 8) {
        height = u16be(bytes, payload + 1);
        width = u16be(bytes, payload + 3);
      } else malformed = true;
    }
    if (marker === 0xe0) {
      // A JFIF header is allowed when it has no thumbnail. JFXX holds a thumbnail.
      if (ascii(bytes, payload, 5) !== 'JFIF\0') metadata.push('APP0 not JFIF');
      else if ((bytes[payload + 12] ?? 0) !== 0 || (bytes[payload + 13] ?? 0) !== 0) {
        metadata.push('JFIF thumbnail');
      }
    } else if (!JPEG_PICTURE_MARKERS.has(marker)) {
      metadata.push(jpegPartName(marker, bytes, payload));
    }
    at += 2 + length;
    if (marker === 0xda) {
      // Skip the entropy-coded data up to the next real marker.
      while (at + 1 < bytes.length) {
        const next = bytes[at + 1] ?? 0;
        if (
          bytes[at] === 0xff &&
          next !== 0x00 &&
          next !== 0xff &&
          !(next >= 0xd0 && next <= 0xd7)
        ) {
          break;
        }
        at += 1;
      }
    }
  }
  if (!ended) malformed = true;
  else if (at < bytes.length) metadata.push('data after the end marker');
  if (frames !== 1) malformed = true;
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
