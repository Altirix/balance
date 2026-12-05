/** Builder of a small PNG with the structure of a real file. The pixel data is not real. */

const text = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const u32be = (n: number): number[] => [
  (n >>> 24) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 8) & 0xff,
  n & 0xff,
];

/** One chunk with a zero CRC. The scan reads the structure only. */
export function pngChunk(name: string, data: number[] = []): number[] {
  return [...u32be(data.length), ...text(name), ...data, 0, 0, 0, 0];
}

/** A PNG with an IHDR of the given size, one IDAT, and IEND. `extra` chunks go before IDAT. */
export function png(width = 640, height = 480, extra: number[][] = []): Uint8Array {
  const ihdr = [...u32be(width), ...u32be(height), 8, 2, 0, 0, 0];
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...pngChunk('IHDR', ihdr),
    ...extra.flat(),
    ...pngChunk('IDAT', [1, 2, 3, 4]),
    ...pngChunk('IEND'),
  ]);
}
