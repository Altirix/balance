/**
 * Browser-side helpers for the image pipeline spec. `installImageFixtures` runs inside the page
 * (through `page.addInitScript`), so it must not use anything from this module. It builds test
 * images in memory, so the repository holds no binary fixtures.
 */

export interface FixtureOptions {
  width: number;
  height: number;
  /** EXIF orientation 1 to 8. Leave out for a file without EXIF. */
  orientation?: number;
  /** Add GPS, a text description, an XMP packet, and a comment. */
  secrets?: boolean;
}

export interface ImageFixtures {
  /** A JPEG: the left half red, the right half blue. */
  jpeg(options: FixtureOptions): Promise<Uint8Array<ArrayBuffer>>;
  /** A PNG: the left half fully transparent, the right half opaque green. */
  pngWithAlpha(width: number, height: number): Promise<Uint8Array<ArrayBuffer>>;
  /** Decodes a blob and reads the pixel at a fraction of its width and height. */
  pixel(blob: Blob, fx: number, fy: number): Promise<[number, number, number, number]>;
  /** Index of the first byte of `text` in `bytes`, or -1. */
  indexOfText(bytes: Uint8Array, text: string): number;
}

declare global {
  interface Window {
    imageFixtures: ImageFixtures;
  }
}

export function installImageFixtures(): void {
  const encoder = new TextEncoder();
  // Taken now, because a test may remove the global to test the fallback path.
  const decodeBitmap = createImageBitmap.bind(window);

  function u16(n: number): number[] {
    return [n & 255, (n >> 8) & 255];
  }
  function u32(n: number): number[] {
    return [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  }
  function entry(tag: number, type: number, count: number, value: number[]): number[] {
    return [
      ...u16(tag),
      ...u16(type),
      ...u32(count),
      ...value,
      ...[0, 0, 0, 0].slice(value.length),
    ];
  }
  function rationals(parts: number[][]): number[] {
    return parts.flatMap(([n, d]) => [...u32(n ?? 0), ...u32(d ?? 1)]);
  }

  /** A little endian TIFF block: orientation, a description, and a GPS position. */
  function tiff(orientation: number, secrets: boolean): number[] {
    const description = [...encoder.encode('Receipt from 12 Secret Street'), 0];
    if (description.length % 2 === 1) description.push(0);
    const entries = secrets ? 3 : 1;
    const ifd0Size = 2 + entries * 12 + 4;
    const descriptionAt = 8 + ifd0Size;
    const gpsAt = descriptionAt + (secrets ? description.length : 0);
    const ifd0 = [
      ...u16(entries),
      ...(secrets ? entry(0x010e, 2, description.length, u32(descriptionAt)) : []),
      ...entry(0x0112, 3, 1, u16(orientation)),
      ...(secrets ? entry(0x8825, 4, 1, u32(gpsAt)) : []),
      ...u32(0),
    ];
    const head = [0x49, 0x49, 0x2a, 0, ...u32(8)];
    if (!secrets) return [...head, ...ifd0];
    const gpsSize = 2 + 4 * 12 + 4;
    const latAt = gpsAt + gpsSize;
    const lonAt = latAt + 24;
    const gps = [
      ...u16(4),
      ...entry(0x0001, 2, 2, [0x4e, 0]),
      ...entry(0x0002, 5, 3, u32(latAt)),
      ...entry(0x0003, 2, 2, [0x57, 0]),
      ...entry(0x0004, 5, 3, u32(lonAt)),
      ...u32(0),
    ];
    return [
      ...head,
      ...ifd0,
      ...description,
      ...gps,
      ...rationals([
        [51, 1],
        [30, 1],
        [26, 1],
      ]),
      ...rationals([
        [0, 1],
        [7, 1],
        [39, 1],
      ]),
    ];
  }

  function segment(marker: number, payload: number[]): number[] {
    const length = payload.length + 2;
    return [0xff, marker, (length >> 8) & 255, length & 255, ...payload];
  }

  async function toBytes(canvas: HTMLCanvasElement, type: string, quality?: number) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    if (blob === null) throw new Error('could not make a fixture');
    return new Uint8Array(await blob.arrayBuffer());
  }

  function canvasOf(width: number, height: number) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no 2d context');
    return { canvas, ctx };
  }

  window.imageFixtures = {
    async jpeg({ width, height, orientation, secrets = false }) {
      const { canvas, ctx } = canvasOf(width, height);
      ctx.fillStyle = '#ff0000';
      ctx.fillRect(0, 0, width / 2, height);
      ctx.fillStyle = '#0000ff';
      ctx.fillRect(width / 2, 0, width / 2, height);
      const plain = await toBytes(canvas, 'image/jpeg', 0.9);
      if (orientation === undefined) return plain;
      const extra: number[] = [];
      if (secrets) {
        extra.push(
          ...segment(0xe1, [
            ...encoder.encode('http://ns.adobe.com/xap/1.0/'),
            0,
            ...encoder.encode('<x:xmpmeta>secret</x:xmpmeta>'),
          ]),
          ...segment(0xfe, [...encoder.encode('secret comment')]),
        );
      }
      const exif = segment(0xe1, [...encoder.encode('Exif'), 0, 0, ...tiff(orientation, secrets)]);
      const out = new Uint8Array(plain.length + exif.length + extra.length);
      out.set(plain.subarray(0, 2), 0);
      out.set(exif, 2);
      out.set(extra, 2 + exif.length);
      out.set(plain.subarray(2), 2 + exif.length + extra.length);
      return out;
    },

    async pngWithAlpha(width, height) {
      const { canvas, ctx } = canvasOf(width, height);
      ctx.fillStyle = '#00c000';
      ctx.fillRect(width / 2, 0, width / 2, height);
      return toBytes(canvas, 'image/png');
    },

    async pixel(blob, fx, fy) {
      const bitmap = await decodeBitmap(blob);
      const { canvas, ctx } = canvasOf(bitmap.width, bitmap.height);
      ctx.drawImage(bitmap, 0, 0);
      const x = Math.min(bitmap.width - 1, Math.floor(bitmap.width * fx));
      const y = Math.min(bitmap.height - 1, Math.floor(bitmap.height * fy));
      const data = ctx.getImageData(x, y, 1, 1).data;
      canvas.remove();
      bitmap.close();
      return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, data[3] ?? 0];
    },

    indexOfText(bytes, text) {
      const needle = encoder.encode(text);
      outer: for (let i = 0; i + needle.length <= bytes.length; i += 1) {
        for (let j = 0; j < needle.length; j += 1) if (bytes[i + j] !== needle[j]) continue outer;
        return i;
      }
      return -1;
    },
  };
}
