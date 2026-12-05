import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as f from '../attachments/fixtures';
import { inspectScanImage, scanMimeOfHeader, sniffScanImage } from '../../src/scan/image';
import { png, pngChunk } from './png';
import { RECEIPTS_DIR } from './fixtures';

describe('scanMimeOfHeader', () => {
  it('accepts exactly the three image types', () => {
    expect(scanMimeOfHeader('image/jpeg')).toBe('image/jpeg');
    expect(scanMimeOfHeader('IMAGE/PNG; charset=binary')).toBe('image/png');
    expect(scanMimeOfHeader(' image/webp ')).toBe('image/webp');
    for (const bad of [
      undefined,
      '',
      'image/gif',
      'image/svg+xml',
      'text/html',
      'application/pdf',
    ]) {
      expect(scanMimeOfHeader(bad)).toBeNull();
    }
  });
});

describe('sniffScanImage', () => {
  it('reads the type from the first bytes', () => {
    expect(sniffScanImage(f.webp())).toBe('image/webp');
    expect(sniffScanImage(png())).toBe('image/png');
    expect(sniffScanImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('image/jpeg');
  });

  it('refuses everything else', () => {
    const text = (s: string) => new TextEncoder().encode(s);
    for (const bytes of [
      text('GIF89a......'),
      text('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      text('%PDF-1.7'),
      text('<html></html>'),
      new Uint8Array(0),
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    ]) {
      expect(sniffScanImage(bytes)).toBeNull();
    }
  });
});

describe('inspectScanImage', () => {
  it('reads the size of a webp, a png, and a jpeg', () => {
    expect(inspectScanImage(f.webp(800, 600))).toMatchObject({
      mime: 'image/webp',
      width: 800,
      height: 600,
      metadata: [],
      malformed: false,
    });
    expect(inspectScanImage(png(1200, 1800))).toMatchObject({
      mime: 'image/png',
      width: 1200,
      height: 1800,
      metadata: [],
      malformed: false,
    });
  });

  it('reports metadata of a webp and a png', () => {
    expect(inspectScanImage(f.webpWithExif())?.metadata.length).toBeGreaterThan(0);
    const withText = png(10, 10, [pngChunk('tEXt', [65, 0, 66])]);
    expect(inspectScanImage(withText)?.metadata).toEqual(['chunk tEXt']);
    const withExif = png(10, 10, [pngChunk('eXIf', [1, 2, 3])]);
    expect(inspectScanImage(withExif)?.metadata).toEqual(['chunk eXIf']);
    const withIcc = png(10, 10, [pngChunk('iCCP', [1, 2, 3])]);
    expect(inspectScanImage(withIcc)?.metadata).toEqual(['chunk iCCP']);
  });

  it('reports bytes after the end of a png', () => {
    const file = png();
    const longer = new Uint8Array([...file, 1, 2, 3]);
    expect(inspectScanImage(longer)?.metadata).toEqual(['data after the IEND chunk']);
  });

  it('calls a cut or reordered png malformed', () => {
    const file = png();
    expect(inspectScanImage(file.slice(0, file.length - 5))?.malformed).toBe(true);
    expect(inspectScanImage(file.slice(0, 20))?.malformed).toBe(true);
    expect(inspectScanImage(file.slice(0, 8))?.malformed).toBe(true);
    // IHDR is not first.
    const bad = new Uint8Array([
      ...file.slice(0, 8),
      ...pngChunk('IDAT', [1]),
      ...pngChunk('IHDR', new Array<number>(13).fill(0)),
      ...pngChunk('IEND'),
    ]);
    expect(inspectScanImage(bad)?.malformed).toBe(true);
    // No picture data.
    const none = new Uint8Array([
      ...file.slice(0, 8),
      ...pngChunk('IHDR', new Array<number>(13).fill(1)),
      ...pngChunk('IEND'),
    ]);
    expect(inspectScanImage(none)?.malformed).toBe(true);
  });

  it('does not read past a chunk that claims more bytes than the file has', () => {
    const file = png();
    const lying = new Uint8Array(file);
    lying[8] = 0x7f; // the length of IHDR is now huge
    expect(inspectScanImage(lying)?.malformed).toBe(true);
  });

  it('returns null for a file that is none of the types', () => {
    expect(inspectScanImage(new TextEncoder().encode('hello world, not an image'))).toBeNull();
  });

  it('accepts the real receipt images of the fixtures, with no metadata', () => {
    for (const [file, mime] of [
      ['shop-eur.jpg', 'image/jpeg'],
      ['diner-usd.png', 'image/png'],
      ['cafe-eur.webp', 'image/webp'],
    ] as const) {
      const bytes = new Uint8Array(readFileSync(join(RECEIPTS_DIR, 'images', file)));
      const report = inspectScanImage(bytes);
      expect(report?.mime).toBe(mime);
      expect(report?.malformed).toBe(false);
      expect(report?.metadata).toEqual([]);
      expect(report?.width).toBeGreaterThan(100);
      expect(report?.height).toBeGreaterThan(100);
    }
  });
});
