// @vitest-environment node
import type { OcrPage } from '@balance/receipt-reader';
import { describe, expect, it, vi } from 'vitest';
import type { PreparedImage } from '../src/features/attachments/image';
import { type OcrEngine } from '../src/features/scan/ocr/device';
import { OcrError } from '../src/features/scan/failure';
import { runOnePhoto } from '../src/features/scan/stitch/run';
import type { DeviceStage } from '../src/features/scan/stitch/read-page';
import { WAREHOUSE_PAGES } from './stitch-support';

const LINES = [
  { text: 'Latte 3.50', confidence: 96 },
  { text: 'Croissant 2.75', confidence: 95 },
  { text: 'Club Sandwich 8.95', confidence: 94 },
  { text: 'TOTAL 15.20', confidence: 97 },
];

const engineOf = (recognize: OcrEngine['recognize']): OcrEngine => ({
  id: 'fake',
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

const deps = (overrides: Parameters<typeof runOnePhoto>[1] = {}) => ({
  prepare: () => Promise.resolve(prepared()),
  isCached: () => Promise.resolve(true),
  online: () => true,
  yieldToUi: () => Promise.resolve(),
  ...overrides,
});

const input = () => ({
  file: new File(['x'], 'photo.jpg'),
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

  it('reads the straightened photo once and drafts from the coded layout', async () => {
    const recognize = vi.fn(() => Promise.resolve(WAREHOUSE_PAGES[0] as OcrPage));
    const out = await runOnePhoto(input(), deps({ engine: engineOf(recognize), decode, encode }));
    expect(out.kind).toBe('done');
    if (out.kind !== 'done') return;
    expect(recognize).toHaveBeenCalledTimes(1);
    expect(out.draft.items.length).toBeGreaterThan(5);
    // The top photo of a long receipt prints no total, so nothing checks its items: the reader
    // asks for help.
    expect(out.draft.total_minor).toBeNull();
    expect(out.info.suggestServer).toBe(true);
  });

  it('a reader that runs out of memory gives no reading at all', async () => {
    const recognize = vi.fn(() => Promise.reject(new OcrError('memory')));
    const out = await runOnePhoto(input(), deps({ engine: engineOf(recognize), decode, encode }));
    expect(out).toEqual({ kind: 'failed', failure: { kind: 'reader_unavailable' } });
    expect(recognize).toHaveBeenCalledTimes(1);
  });

  it('reads a page with no codes once too', async () => {
    const recognize = vi.fn(() => Promise.resolve({ lines: LINES }));
    await runOnePhoto(input(), deps({ engine: engineOf(recognize), decode, encode }));
    expect(recognize).toHaveBeenCalledTimes(1);
  });
});
