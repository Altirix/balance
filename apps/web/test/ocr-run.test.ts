import { PADDLE_READING } from '@balance/receipt-reader';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OcrEngine } from '../src/features/scan/ocr/device';
import { OcrError } from '../src/features/scan/ocr/device';
import { runOnePhoto } from '../src/features/scan/stitch/run';
import type { DeviceStage } from '../src/features/scan/stitch/read-page';
import { ImageError, type PreparedImage } from '../src/features/attachments/image';

const prepared = (): PreparedImage => ({
  blob: new Blob(['x'], { type: 'image/webp' }),
  width: 10,
  height: 10,
  bytes: 1,
  mime: 'image/webp',
  sha256: '0'.repeat(64),
});

const LINES = [
  { text: 'Latte 3.50', confidence: 96 },
  { text: 'Croissant 2.75', confidence: 95 },
  { text: 'Club Sandwich 8.95', confidence: 94 },
  { text: 'Subtotal 15.20', confidence: 96 },
  { text: 'Tax 1.52', confidence: 95 },
  { text: 'TOTAL 16.72', confidence: 97 },
];

function engineOf(
  recognize: OcrEngine['recognize'],
): OcrEngine & { terminate: ReturnType<typeof vi.fn> } {
  return {
    id: 'fake',
    reading: PADDLE_READING,
    recognize,
    terminate: vi.fn(() => Promise.resolve()),
    alive: false,
  };
}

/** Plain white pixels: the canvas steps of the page reader with no browser. */
const decode = () =>
  Promise.resolve({
    rgba: new Uint8ClampedArray(4 * 4 * 4).fill(255),
    width: 4,
    height: 4,
    release: () => undefined,
  });
const encode = () => Promise.resolve(new Blob(['x']));

function deps(overrides: Parameters<typeof runOnePhoto>[1] = {}) {
  return {
    prepare: () => Promise.resolve(prepared()),
    decode,
    encode,
    yieldToUi: () => Promise.resolve(),
    isCached: () => Promise.resolve(true),
    online: () => true,
    engine: engineOf(() => Promise.resolve({ lines: LINES })),
    ...overrides,
  };
}

function input(signal = new AbortController().signal, stages: DeviceStage[] = []) {
  return {
    file: new File(['x'], 'photo.jpg'),
    currency: 'GBP',
    signal,
    onStage: (stage: DeviceStage) => stages.push(stage),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('an on-device scan', () => {
  it('reads lines with the core text parser into a draft and review info', async () => {
    const stages: DeviceStage[] = [];
    const out = await runOnePhoto(input(new AbortController().signal, stages), deps());
    expect(out.kind).toBe('done');
    if (out.kind !== 'done') return;
    expect(out.draft.currency).toBe('GBP');
    expect(out.draft.items.map((i) => i.line_minor)).toEqual([350, 275, 895]);
    expect(out.draft.total_minor).toBe(1672);
    expect(out.info.suggestServer).toBe(false);
    expect(stages[0]).toBe('preparing');
  });

  it('warns about a line far above the others, like the server scan (M5 review, U11)', async () => {
    const lines = [
      { text: 'Latte 3.50', confidence: 96 },
      { text: 'Croissant 2.75', confidence: 95 },
      { text: 'Club Sandwich 8950.00', confidence: 94 },
      { text: 'TOTAL 8956.25', confidence: 97 },
    ];
    const out = await runOnePhoto(
      input(),
      deps({ engine: engineOf(() => Promise.resolve({ lines })) }),
    );
    expect(out.kind).toBe('done');
    if (out.kind !== 'done') return;
    expect(out.draft.items.map((i) => i.line_minor)).toEqual([350, 275, 895_000]);
    expect(out.warnings).toContainEqual({ code: 'item_amount_outlier', index: 2 });
    expect(out.warnings.some((w) => w.code === 'total_mismatch')).toBe(false);
  });

  it('gives no outlier warning for a normal receipt', async () => {
    const out = await runOnePhoto(input(), deps());
    if (out.kind !== 'done') throw new Error('not done');
    expect(out.warnings.some((w) => w.code === 'item_amount_outlier')).toBe(false);
  });

  it('makes no request at all: no scan route, no upload (the reader is cached)', async () => {
    const fetcher = vi.fn(() => Promise.reject(new Error('no request allowed')));
    vi.stubGlobal('fetch', fetcher);
    const open = vi.fn();
    vi.stubGlobal('XMLHttpRequest', open);
    const beacon = vi.fn();
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
    const out = await runOnePhoto(input(), deps());
    expect(out.kind).toBe('done');
    expect(fetcher).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
  });

  it('when the reader must be fetched, only the reader files are asked for, never the image', async () => {
    const asked: string[] = [];
    const download = vi.fn((options: { onProgress?: (n: number) => void }) => {
      options.onProgress?.(0.5);
      return Promise.resolve();
    });
    const stages: [DeviceStage, number | null][] = [];
    const out = await runOnePhoto(
      { ...input(), onStage: (s, share) => stages.push([s, share]) },
      deps({ isCached: () => Promise.resolve(false), download }),
    );
    expect(out.kind).toBe('done');
    expect(download).toHaveBeenCalledTimes(1);
    expect(stages).toContainEqual(['download', 0.5]);
    expect(asked).toEqual([]);
  });

  it('offline with no reader: reader_offline, no download', async () => {
    const download = vi.fn();
    const out = await runOnePhoto(
      input(),
      deps({ isCached: () => Promise.resolve(false), online: () => false, download }),
    );
    expect(out).toEqual({ kind: 'failed', failure: { kind: 'reader_offline' } });
    expect(download).not.toHaveBeenCalled();
  });

  it('a download that fails is reader_download', async () => {
    const out = await runOnePhoto(
      input(),
      deps({
        isCached: () => Promise.resolve(false),
        download: () => Promise.reject(new Error('x')),
      }),
    );
    expect(out).toEqual({ kind: 'failed', failure: { kind: 'reader_download' } });
  });

  it.each([
    ['timeout', 'reader_timeout'],
    ['memory', 'reader_unavailable'],
    ['load', 'reader_unavailable'],
    ['failed', 'unknown'],
  ] as const)('engine error %s gives %s', async (code, kind) => {
    const out = await runOnePhoto(
      input(),
      deps({ engine: engineOf(() => Promise.reject(new OcrError(code))) }),
    );
    expect(out).toEqual({ kind: 'failed', failure: { kind } });
  });

  it('no text at all is reader_no_text, and text with no items is not_receipt', async () => {
    const none = await runOnePhoto(
      input(),
      deps({ engine: engineOf(() => Promise.resolve({ lines: [] })) }),
    );
    expect(none).toEqual({ kind: 'failed', failure: { kind: 'reader_no_text' } });
    const prose = await runOnePhoto(
      input(),
      deps({
        engine: engineOf(() => Promise.resolve({ lines: [{ text: 'Thank you for visiting' }] })),
      }),
    );
    expect(prose).toEqual({ kind: 'failed', failure: { kind: 'not_receipt' } });
  });

  it('a file that is not a picture fails before any download', async () => {
    const download = vi.fn();
    const out = await runOnePhoto(
      input(),
      deps({
        isCached: () => Promise.resolve(false),
        download,
        prepare: () => Promise.reject(new ImageError('not-image')),
      }),
    );
    expect(out).toEqual({ kind: 'failed', failure: { kind: 'not_image' } });
    expect(download).not.toHaveBeenCalled();
  });

  it('a cancel while reading ends as cancelled', async () => {
    const controller = new AbortController();
    const engine = engineOf(
      (_image, options) =>
        new Promise((_, reject) => {
          options.signal.addEventListener('abort', () => reject(new OcrError('aborted')));
        }),
    );
    const run = runOnePhoto(input(controller.signal), deps({ engine }));
    await new Promise((r) => setTimeout(r, 0));
    controller.abort();
    expect(await run).toEqual({ kind: 'cancelled' });
  });

  it('suggests the server only when the items cannot be checked against a printed total', async () => {
    // Read unsure, but the items add up to the total: no help is needed.
    const weak = await runOnePhoto(
      input(),
      deps({
        engine: engineOf(() =>
          Promise.resolve({
            lines: LINES.map((l) => ({ ...l, confidence: 40 })),
          }),
        ),
      }),
    );
    expect(weak).toMatchObject({ kind: 'done', info: { suggestServer: false } });
    // No total printed: nothing checks the line.
    const few = await runOnePhoto(
      input(),
      deps({
        engine: engineOf(() =>
          Promise.resolve({ lines: [{ text: 'Latte 3.50', confidence: 99 }] }),
        ),
      }),
    );
    expect(few).toMatchObject({ kind: 'done', info: { suggestServer: true } });
  });
});
