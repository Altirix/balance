/*
 * The structure of a stored photo file (D19, 02 Architecture section 9): WebP or JPEG, picture
 * data only. One reader for the web app and the API. The app strips what the browser's encoder
 * leaves (a small sRGB profile) and checks the result before an upload; the API refuses any file
 * that holds more than picture data, is cut off, or does not hold exactly one picture. Pure
 * functions on bytes: no pixels are decoded.
 */

/** File formats of a stored photo. They match `AttachmentMime`. */
export type ImageFormat = 'webp' | 'jpeg';

const MIME: Record<ImageFormat, 'image/webp' | 'image/jpeg'> = {
  webp: 'image/webp',
  jpeg: 'image/jpeg',
};

export function mimeOf(format: ImageFormat): 'image/webp' | 'image/jpeg' {
  return MIME[format];
}

/** The format that a MIME type names, or null. Only the exact accepted types. */
export function formatOfMime(mime: string): ImageFormat | null {
  if (mime === MIME.webp) return 'webp';
  if (mime === MIME.jpeg) return 'jpeg';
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
/** The 16-bit number at `at`, low byte first. */
export const u16le = (b: Uint8Array, at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, at: number): number => u16le(b, at) | ((b[at + 2] ?? 0) << 16);
const u32le = (b: Uint8Array, at: number): number =>
  (u24le(b, at) | ((b[at + 3] ?? 0) << 24)) >>> 0;

/** The format that the first bytes show, or null. A `Content-Type` is never trusted. */
export function sniffImage(bytes: Uint8Array): ImageFormat | null {
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return 'webp';
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  return null;
}

/** A run of bytes of the file, and whether a stripped copy keeps it. */
interface Part {
  start: number;
  end: number;
  keep: boolean;
}

/** What a read of the file found. */
export interface ImageFile {
  format: ImageFormat;
  /** Size in pixels that the file declares, 0 when it has none that can be read. */
  width: number;
  height: number;
  /** Names of the parts that are not picture data: EXIF, XMP, ICC, comments, and the like. */
  metadata: string[];
  /** The file is cut off, does not hold exactly one picture, or is otherwise not well formed. */
  malformed: boolean;
  /** Every part in file order, or null when the walk could not finish (nothing can be stripped). */
  parts: Part[] | null;
}

type Size = { width: number; height: number };

/** WebP chunks that hold picture data. Every other chunk is metadata. */
const WEBP_PICTURE_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH']);

/** VP8X flag bits that announce metadata. Only the alpha bit (0x10) is picture data. */
const VP8X_FLAGS: readonly (readonly [number, string])[] = [
  [0x20, 'ICCP flag'],
  [0x08, 'EXIF flag'],
  [0x04, 'XMP flag'],
  [0x02, 'animation flag'],
];
const VP8X_ALPHA = 0x10;

/** The picture size a WebP chunk header gives (VP8X canvas, VP8 or VP8L frame), or null. */
function webpChunkSize(bytes: Uint8Array, name: string, data: number, size: number): Size | null {
  if (name === 'VP8X' && size >= 10) {
    return { width: u24le(bytes, data + 4) + 1, height: u24le(bytes, data + 7) + 1 };
  }
  if (name === 'VP8 ' && size >= 10) {
    const tag = bytes[data + 3] === 0x9d && bytes[data + 4] === 0x01 && bytes[data + 5] === 0x2a;
    if (!tag) return null;
    return { width: u16le(bytes, data + 6) & 0x3fff, height: u16le(bytes, data + 8) & 0x3fff };
  }
  if (name === 'VP8L' && size >= 5 && bytes[data] === 0x2f) {
    const bits = u32le(bytes, data + 1);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return null;
}

/** One WebP chunk; `cut` when it runs past the end of the file. */
interface Chunk {
  name: string;
  start: number;
  data: number;
  size: number;
  end: number;
  cut: boolean;
}

/** The chunks up to `end`, and the bytes left over that cannot hold a chunk header. */
function webpChunks(bytes: Uint8Array, end: number): { chunks: Chunk[]; rest: number } {
  const chunks: Chunk[] = [];
  let at = 12;
  while (at + 8 <= end) {
    const size = u32le(bytes, at + 4);
    const next = at + 8 + size + (size % 2);
    const cut = at + 8 + size > end;
    chunks.push({ name: ascii(bytes, at, 4), start: at, data: at + 8, size, end: next, cut });
    if (cut) return { chunks, rest: 0 };
    at = next;
  }
  return { chunks, rest: end - at };
}

/** The metadata a WebP chunk holds or announces. */
function webpNotes(bytes: Uint8Array, chunk: Chunk): string[] {
  if (!WEBP_PICTURE_CHUNKS.has(chunk.name)) return [`chunk ${chunk.name.trim() || 'unnamed'}`];
  if (chunk.name !== 'VP8X') return [];
  const flags = bytes[chunk.data] ?? 0;
  return VP8X_FLAGS.filter(([bit]) => (flags & bit) !== 0).map(([, label]) => label);
}

function readWebp(bytes: Uint8Array): ImageFile {
  const riffEnd = 8 + u32le(bytes, 4);
  const end = Math.min(riffEnd, bytes.length);
  const { chunks, rest } = webpChunks(bytes, end);
  // A size is read from the chunk header, so a file cut off inside the chunk still gives it.
  const sizeOf = (c: Chunk | undefined) =>
    c === undefined ? null : webpChunkSize(bytes, c.name, c.data, c.size);
  const header = chunks.find((c) => c.name === 'VP8X');
  const frames = chunks.filter((c) => c.name === 'VP8 ' || c.name === 'VP8L');
  const canvas = sizeOf(header);
  const picture = frames.length === 1 ? sizeOf(frames[0]) : null;
  const metadata = chunks.flatMap((c) => webpNotes(bytes, c));
  if (riffEnd < bytes.length) metadata.push('data after the RIFF end');
  const cut = chunks.some((c) => c.cut);
  // One picture, and with a canvas the picture fills it, or a decoder would refuse or pad it.
  const fits =
    header === undefined ||
    (canvas !== null && canvas.width === picture?.width && canvas.height === picture.height);
  const malformed = riffEnd > bytes.length || riffEnd < 12 || cut || rest > 0 || !fits;
  const size = picture ?? canvas ?? { width: 0, height: 0 };
  const parts = chunks.map((c) => ({
    start: c.start,
    end: c.end,
    keep: WEBP_PICTURE_CHUNKS.has(c.name),
  }));
  return {
    format: 'webp',
    ...size,
    metadata,
    malformed: malformed || picture === null,
    parts: cut ? null : parts,
  };
}

/** JPEG start-of-frame markers: they hold the picture size. */
const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

/** JPEG markers that hold picture data: frame, tables, restart interval, scan. */
const JPEG_PICTURE_MARKERS = new Set([...SOF_MARKERS, 0xc4, 0xdb, 0xdd, 0xda]);

/** Markers with no length: TEM, the restart markers, and SOI. */
const isStandalone = (marker: number): boolean =>
  marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);

/** The metadata a JPEG segment holds, or null for picture data and a JFIF header with no thumbnail. */
function jpegNote(bytes: Uint8Array, marker: number, payload: number): string | null {
  if (JPEG_PICTURE_MARKERS.has(marker)) return null;
  if (marker === 0xe0) {
    if (ascii(bytes, payload, 5) !== 'JFIF\0') return 'APP0 not JFIF';
    const thumbnail = (bytes[payload + 12] ?? 0) !== 0 || (bytes[payload + 13] ?? 0) !== 0;
    return thumbnail ? 'JFIF thumbnail' : null;
  }
  if (marker === 0xfe) return 'COM comment';
  if (marker === 0xe1) {
    const head = ascii(bytes, payload, 29);
    if (head.startsWith('Exif')) return 'APP1 Exif';
    if (head.startsWith('http://ns.adobe.com/xap')) return 'APP1 XMP';
  }
  if (marker === 0xe2 && ascii(bytes, payload, 11) === 'ICC_PROFILE') return 'APP2 ICC';
  if (marker >= 0xe0 && marker <= 0xef) return `APP${marker - 0xe0}`;
  return `marker ${marker.toString(16)}`;
}

/** The index of the next real marker after the entropy-coded data of a scan. */
function afterScanData(bytes: Uint8Array, at: number): number {
  let i = at;
  while (i + 1 < bytes.length) {
    const next = bytes[i + 1] ?? 0;
    const stuffed = next === 0x00 || next === 0xff || (next >= 0xd0 && next <= 0xd7);
    if (bytes[i] === 0xff && !stuffed) break;
    i += 1;
  }
  return i;
}

/** One JPEG marker and its bytes; `length` is 0 for a marker with no length field. */
interface Segment {
  marker: number;
  start: number;
  end: number;
  length: number;
}

/**
 * The markers after SOI, up to and with EOI. Fill bytes carry nothing and are left out. `ended`
 * is false when the walk found no EOI or a segment that does not fit.
 */
function jpegSegments(bytes: Uint8Array): { segments: Segment[]; ended: boolean } {
  const segments: Segment[] = [];
  let at = 2;
  while (at + 2 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd9 || isStandalone(marker)) {
      segments.push({ marker, start: at, end: at + 2, length: 0 });
      if (marker === 0xd9) return { segments, ended: true };
      at += 2;
      continue;
    }
    const length = u16be(bytes, at + 2);
    if (at + 4 > bytes.length || length < 2 || at + 2 + length > bytes.length) break;
    // A scan segment takes its entropy-coded data with it.
    const end = marker === 0xda ? afterScanData(bytes, at + 2 + length) : at + 2 + length;
    segments.push({ marker, start: at, end, length });
    at = end;
  }
  return { segments, ended: false };
}

function readJpeg(bytes: Uint8Array): ImageFile {
  const { segments, ended } = jpegSegments(bytes);
  const notes = segments.map((s) =>
    s.length === 0 ? null : jpegNote(bytes, s.marker, s.start + 4),
  );
  const metadata = notes.filter((n) => n !== null);
  const last = segments.at(-1)?.end ?? 2;
  if (ended && last < bytes.length) metadata.push('data after the end marker');
  const frames = segments.filter((s) => SOF_MARKERS.has(s.marker));
  const frame = frames.length === 1 && (frames[0]?.length ?? 0) >= 8 ? frames[0] : undefined;
  const size =
    frame === undefined
      ? { width: 0, height: 0 }
      : { height: u16be(bytes, frame.start + 5), width: u16be(bytes, frame.start + 7) };
  const parts = segments.map((s, i) => ({ start: s.start, end: s.end, keep: notes[i] === null }));
  return {
    format: 'jpeg',
    ...size,
    metadata,
    malformed: !ended || frame === undefined,
    parts: ended ? [{ start: 0, end: 2, keep: true }, ...parts] : null,
  };
}

/**
 * Reads the structure of a WebP or JPEG file once: its declared size, every part that is not
 * picture data (EXIF, XMP, ICC profile, comment, thumbnail, other application data, bytes after
 * the end), and whether it is well formed. Null when the first bytes are neither format.
 */
export function readImageFile(bytes: Uint8Array): ImageFile | null {
  const format = sniffImage(bytes);
  if (format === null) return null;
  return format === 'webp' ? readWebp(bytes) : readJpeg(bytes);
}

/** True when the file is a well formed WebP or JPEG with picture data only. */
export function isCleanImage(bytes: Uint8Array): boolean {
  const file = readImageFile(bytes);
  return file !== null && file.metadata.length === 0 && !file.malformed;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * A copy of a WebP or JPEG file with picture data only: every other chunk or segment and any
 * bytes after the end go, and a VP8X header keeps only its alpha flag. A file whose parts cannot
 * all be read comes back unchanged; `isCleanImage` then refuses it.
 */
export function stripImageMetadata(bytes: Uint8Array): Uint8Array {
  const file = readImageFile(bytes);
  if (file?.parts == null) return bytes;
  const kept = file.parts.filter((p) => p.keep).map((p) => bytes.slice(p.start, p.end));
  if (file.format === 'jpeg') return concat(kept);
  for (const chunk of kept) {
    if (ascii(chunk, 0, 4) === 'VP8X') chunk[8] = (chunk[8] ?? 0) & VP8X_ALPHA;
  }
  const body = concat([bytes.slice(8, 12), ...kept]);
  const head = bytes.slice(0, 8);
  new DataView(head.buffer).setUint32(4, body.length, true);
  return concat([head, body]);
}
