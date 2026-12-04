import { describe, expect, it } from 'vitest';
import { formatOfMime, inspectImage, sniffImage } from '../../src/attachments/image';
import * as f from './fixtures';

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

describe('inspectImage: WebP', () => {
  it('reads the size of a lossy file', () => {
    expect(inspectImage(f.webp(1200, 900), 'webp')).toEqual({
      format: 'webp',
      width: 1200,
      height: 900,
      metadata: [],
      malformed: false,
    });
  });

  it('reads the size of a lossless file', () => {
    const r = inspectImage(f.webpLossless(1600, 1), 'webp');
    expect([r.width, r.height, r.malformed]).toEqual([1600, 1, false]);
  });

  it('accepts an extended header with only the alpha flag', () => {
    const r = inspectImage(f.webpExtended(500, 400, 0x10), 'webp');
    expect(r.metadata).toEqual([]);
    expect(r.malformed).toBe(false);
  });

  it('reports EXIF, XMP and ICC', () => {
    expect(inspectImage(f.webpWithExif(), 'webp').metadata).toEqual(
      expect.arrayContaining(['EXIF flag', 'chunk EXIF']),
    );
    expect(inspectImage(f.webpWithXmp(), 'webp').metadata).toEqual(
      expect.arrayContaining(['XMP flag', 'chunk XMP']),
    );
    expect(inspectImage(f.webpWithIcc(), 'webp').metadata).toEqual(
      expect.arrayContaining(['ICCP flag', 'chunk ICCP']),
    );
  });

  it('reports bytes after the RIFF end', () => {
    const file = f.webp();
    const longer = new Uint8Array(file.length + 4);
    longer.set(file);
    expect(inspectImage(longer, 'webp').metadata).toContain('data after the RIFF end');
  });

  it('marks a cut off file and a canvas that does not match the picture', () => {
    const file = f.webp();
    expect(inspectImage(file.subarray(0, file.length - 6), 'webp').malformed).toBe(true);
    expect(inspectImage(f.webpExtended(500, 400, 0), 'webp').malformed).toBe(false);
    const wrong = f.webpExtended(500, 400, 0);
    // The canvas width field is at byte 24 (little endian, minus one).
    wrong[24] = 0x10;
    expect(inspectImage(wrong, 'webp').malformed).toBe(true);
  });

  it('marks a file with no picture chunk', () => {
    const empty = new TextEncoder().encode('RIFF\x04\0\0\0WEBP');
    expect(inspectImage(empty, 'webp').malformed).toBe(true);
  });
});

describe('inspectImage: JPEG', () => {
  it('reads the size and allows a plain JFIF header', () => {
    expect(inspectImage(f.jpeg(1024, 768), 'jpeg')).toEqual({
      format: 'jpeg',
      width: 1024,
      height: 768,
      metadata: [],
      malformed: false,
    });
  });

  it('reports EXIF, XMP, ICC and comments', () => {
    expect(inspectImage(f.jpegWithExif(), 'jpeg').metadata).toEqual(['APP1 Exif']);
    expect(inspectImage(f.jpegWithXmp(), 'jpeg').metadata).toEqual(['APP1 XMP']);
    expect(inspectImage(f.jpegWithIcc(), 'jpeg').metadata).toEqual(['APP2 ICC']);
    expect(inspectImage(f.jpegWithComment(), 'jpeg').metadata).toEqual(['COM comment']);
  });

  it('reports bytes after the end marker', () => {
    const r = inspectImage(f.jpeg(100, 100, { trailing: new Uint8Array([1, 2, 3]) }), 'jpeg');
    expect(r.metadata).toContain('data after the end marker');
  });

  it('marks a cut off file', () => {
    const file = f.jpeg();
    expect(inspectImage(file.subarray(0, file.length - 2), 'jpeg').malformed).toBe(true);
    expect(inspectImage(file.subarray(0, 30), 'jpeg').malformed).toBe(true);
  });

  it('does not stop at a 0xFF 0x00 byte pair inside the scan', () => {
    expect(inspectImage(f.jpeg(), 'jpeg').malformed).toBe(false);
  });
});
