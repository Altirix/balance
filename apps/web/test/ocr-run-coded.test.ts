// @vitest-environment node
import type { OcrPage } from '@balance/core';
import { describe, expect, it, vi } from 'vitest';
import type { PreparedImage } from '../src/features/attachments/image';
import { OcrError, type OcrEngine } from '../src/features/scan/ocr/engine';
import { runOnDevice, type DeviceStage } from '../src/features/scan/ocr/run';
import { WAREHOUSE_PAGES } from './stitch-support';

const LINES = [
  { text: 'Latte 3.50', confidence: 96 },
  { text: 'Croissant 2.75', confidence: 95 },
  { text: 'Club Sandwich 8.95', confidence: 94 },
  { text: 'TOTAL 15.20', confidence: 97 },
];

const engineOf = (recognize: OcrEngine['recognize']): OcrEngine => ({
  recognize,
  terminate: vi.fn(() => Promise.resolve()),
  alive: false,
});

const prepared = (): PreparedImage => ({
  blob: new Blob(['x'], { type: 'image/webp' }),
  width: 10,
  height: 10,
  bytes: 1,
  mime: 'image/webp',
  sha256: '0'.repeat(64),
});

const deps = (overrides: Parameters<typeof runOnDevice>[1] = {}) => ({
  prepare: () => Promise.resolve(prepared()),
  prepareForOcr: (b: Blob) => Promise.resolve(b),
  isCached: () => Promise.resolve(true),
  online: () => true,
  yieldToUi: () => Promise.resolve(),
  ...overrides,
});

const input = () => ({
  file: new Blob(['x']),
  currency: 'GBP',
  signal: new AbortController().signal,
  onStage: (stage: DeviceStage): void => void stage,
});

describe('an on-device scan of a page with item codes', () => {
  const decode = () =>
    Promise.resolve({
      rgba: new Uint8ClampedArray(4 * 4 * 4).fill(255),
      width: 4,
      height: 4,
      release: () => undefined,
    });
  const encode = () => Promise.resolve(new Blob(['x']));

  it('reads again the better way, with the readings voting, and keeps one reader', async () => {
    const recognize = vi.fn(() => Promise.resolve(WAREHOUSE_PAGES[0] as OcrPage));
    const out = await runOnDevice(
      input(),
      deps({ engine: engineOf(recognize), decode, encode, readings: 2 }),
    );
    expect(out.kind).toBe('done');
    if (out.kind !== 'done') return;
    // The plain reading, then two readings of the straightened photo.
    expect(recognize).toHaveBeenCalledTimes(3);
    expect(out.draft.items.length).toBeGreaterThan(5);
    expect(out.info.suggestServer).toBe(false);
  });

  it('keeps the plain draft when the second way fails', async () => {
    let n = 0;
    const recognize = vi.fn(() => {
      n += 1;
      return n === 1
        ? Promise.resolve(WAREHOUSE_PAGES[0] as OcrPage)
        : Promise.reject(new OcrError('memory'));
    });
    const out = await runOnDevice(input(), deps({ engine: engineOf(recognize), decode, encode }));
    expect(out.kind).toBe('done');
  });

  it('does not read a page with no codes a second time', async () => {
    const recognize = vi.fn(() => Promise.resolve({ lines: LINES }));
    await runOnDevice(input(), deps({ engine: engineOf(recognize), decode, encode }));
    expect(recognize).toHaveBeenCalledTimes(1);
  });
});
