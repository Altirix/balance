import { describe, expect, it } from 'vitest';
import { formatOfMime, readImageFile, sniffImage } from '@balance/schema';
import * as f from './fixtures';

/** The report of the shared reader, without its part list. */
function inspect(bytes: Uint8Array) {
  const file = readImageFile(bytes);
  if (file === null) throw new Error('not an image');
  const { format, width, height, metadata, malformed } = file;
  return { format, width, height, metadata, malformed };
}

describe('sniffImage', () => {
  it('finds the type by magic bytes', () => {
    expect(sniffImage(f.webp())).toBe('webp');
    expect(sniffImage(f.jpeg())).toBe('jpeg');
  });

  it('refuses everything else', () => {
    expect(sniffImage(new Uint8Array(0))).toBeNull();
    expect(sniffImage(new TextEncoder().encode('GIF89a......'))).toBeNull();
    expect(sniffImage(new TextEncoder().encode('\x89PNG\r\n\x1a\n....'))).toBeNull();
    expect(
      sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toBeNull();
    // RIFF but not WebP (a WAVE file)
    expect(sniffImage(new TextEncoder().encode('RIFF\0\0\0\0WAVEfmt '))).toBeNull();
  });

  it('maps only the two accepted MIME types', () => {
    expect(formatOfMime('image/webp')).toBe('webp');
    expect(formatOfMime('image/jpeg')).toBe('jpeg');
    for (const bad of ['image/png', 'image/svg+xml', 'IMAGE/WEBP', 'image/webp; q=1', '']) {
      expect(formatOfMime(bad)).toBeNull();
    }
  });
});

describe('readImageFile: WebP', () => {
  it('reads the size of a lossy file', () => {
    expect(inspect(f.webp(1200, 900))).toEqual({
      format: 'webp',
      width: 1200,
      height: 900,
      metadata: [],
      malformed: false,
    });
  });

  it('reads the size of a lossless file', () => {
    const r = inspect(f.webpLossless(1600, 1));
    expect([r.width, r.height, r.malformed]).toEqual([1600, 1, false]);
  });

  it('accepts an extended header with only the alpha flag', () => {
    const r = inspect(f.webpExtended(500, 400, 0x10));
    expect(r.metadata).toEqual([]);
    expect(r.malformed).toBe(false);
  });

  it('reports EXIF, XMP and ICC', () => {
    expect(inspect(f.webpWithExif()).metadata).toEqual(
      expect.arrayContaining(['EXIF flag', 'chunk EXIF']),
    );
    expect(inspect(f.webpWithXmp()).metadata).toEqual(
      expect.arrayContaining(['XMP flag', 'chunk XMP']),
    );
    expect(inspect(f.webpWithIcc()).metadata).toEqual(
      expect.arrayContaining(['ICCP flag', 'chunk ICCP']),
    );
  });

  it('reports bytes after the RIFF end', () => {
    const file = f.webp();
    const longer = new Uint8Array(file.length + 4);
    longer.set(file);
    expect(inspect(longer).metadata).toContain('data after the RIFF end');
  });

  it('marks a cut off file and a canvas that does not match the picture', () => {
    const file = f.webp();
    expect(inspect(file.subarray(0, file.length - 6)).malformed).toBe(true);
    expect(inspect(f.webpExtended(500, 400, 0)).malformed).toBe(false);
    const wrong = f.webpExtended(500, 400, 0);
    // The canvas width field is at byte 24 (little endian, minus one).
    wrong[24] = 0x10;
    expect(inspect(wrong).malformed).toBe(true);
  });

  it('marks a file with no picture chunk', () => {
    const empty = new TextEncoder().encode('RIFF\x04\0\0\0WEBP');
    expect(inspect(empty).malformed).toBe(true);
  });
});

describe('readImageFile: JPEG', () => {
  it('reads the size and allows a plain JFIF header', () => {
    expect(inspect(f.jpeg(1024, 768))).toEqual({
      format: 'jpeg',
      width: 1024,
      height: 768,
      metadata: [],
      malformed: false,
    });
  });

  it('reports EXIF, XMP, ICC and comments', () => {
    expect(inspect(f.jpegWithExif()).metadata).toEqual(['APP1 Exif']);
    expect(inspect(f.jpegWithXmp()).metadata).toEqual(['APP1 XMP']);
    expect(inspect(f.jpegWithIcc()).metadata).toEqual(['APP2 ICC']);
    expect(inspect(f.jpegWithComment()).metadata).toEqual(['COM comment']);
  });

  it('reports bytes after the end marker', () => {
    const r = inspect(f.jpeg(100, 100, { trailing: new Uint8Array([1, 2, 3]) }));
    expect(r.metadata).toContain('data after the end marker');
  });

  it('marks a cut off file', () => {
    const file = f.jpeg();
    expect(inspect(file.subarray(0, file.length - 2)).malformed).toBe(true);
    expect(inspect(file.subarray(0, 30)).malformed).toBe(true);
  });

  it('does not stop at a 0xFF 0x00 byte pair inside the scan', () => {
    expect(inspect(f.jpeg()).malformed).toBe(false);
  });
});
