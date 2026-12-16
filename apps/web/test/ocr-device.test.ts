// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { PADDLE_READING, type OcrPage } from '@balance/core';
import type { PreparedImage } from '../src/features/attachments/image';
import { SCAN_DEVICE_READER } from '../src/features/scan/constants';
import { fileSetBytes, type ReaderFileSet } from '../src/features/scan/ocr/assets';
import { createDeviceReader } from '../src/features/scan/ocr/device';
import type { DeviceFacts, OcrEngine, OcrReader } from '../src/features/scan/ocr/engine';
import {
  PADDLE_CACHE_NAME,
  PADDLE_DET_LIMIT,
  PADDLE_DET_LIMIT_LOW_MEMORY,
} from '../src/features/scan/ocr/paddle-constants';
import { paddleFileSet } from '../src/features/scan/ocr/paddle-engine';
import { paddleDetLimit } from '../src/features/scan/ocr/paddle-reader';
import { OCR_READERS } from '../src/features/scan/ocr/readers';
import { runOnDevice } from '../src/features/scan/ocr/run';

const ORIGIN = 'https://balance.example';
const STRONG: DeviceFacts = { simd: true, hardwareConcurrency: 8, deviceMemory: 8 };

/** Cache Storage with the given caches already full. */
function cachesWith(full: string[]): CacheStorage {
  return {
    open: (name: string) =>
      Promise.resolve({
        match: () => Promise.resolve(full.includes(name) ? new Response('x') : undefined),
        put: () => Promise.resolve(),
      }),
    keys: () => Promise.resolve(full),
    delete: () => Promise.resolve(true),
  } as unknown as CacheStorage;
}

describe('the registry of device readers', () => {
  it('has PaddleOCR as its only reader, and the device uses it by default', () => {
    expect(Object.keys(OCR_READERS)).toEqual(['paddle']);
    expect(SCAN_DEVICE_READER).toBe('paddle');
  });

  it('loads PaddleOCR through the registry like any other reader', async () => {
    const reader = createDeviceReader({ origin: ORIGIN, facts: () => STRONG });
    expect(reader.bytes()).toBe(0);
    const { reader: module, engine } = await reader.load();
    expect(module.id).toBe('paddle');
    expect(engine?.id).toBe('paddle');
    expect(engine?.reading).toEqual(PADDLE_READING);
    expect(reader.bytes()).toBe(fileSetBytes(paddleFileSet(ORIGIN)));
    expect(paddleFileSet(ORIGIN).cacheName).toBe(PADDLE_CACHE_NAME);
  });

  it('refuses a reader id that is not in the registry', async () => {
    const reader = createDeviceReader({ id: 'missing', origin: ORIGIN });
    await expect(reader.load()).rejects.toThrow(/missing/);
  });
});

describe('the PaddleOCR plan of a device', () => {
  it('reads at 1600 px, or at 1280 px with 4 GB of memory or less, and never smaller', () => {
    expect(paddleDetLimit(STRONG)).toBe(PADDLE_DET_LIMIT);
    expect(paddleDetLimit({ simd: true })).toBe(PADDLE_DET_LIMIT);
    expect(paddleDetLimit({ simd: true, hardwareConcurrency: 2, deviceMemory: 8 })).toBe(
      PADDLE_DET_LIMIT,
    );
    for (const memory of [4, 2, 1, 0.5]) {
      expect(paddleDetLimit({ simd: true, deviceMemory: memory })).toBe(1_280);
    }
    expect(PADDLE_DET_LIMIT_LOW_MEMORY).toBe(1_280);
  });

  it('cannot run without WebAssembly SIMD: no engine, and nothing counts as on the device', async () => {
    expect(paddleDetLimit({ ...STRONG, simd: false })).toBeNull();
    const reader = createDeviceReader({
      origin: ORIGIN,
      facts: () => ({ ...STRONG, simd: false }),
      caches: cachesWith([PADDLE_CACHE_NAME]),
    });
    expect(await reader.engine()).toBeNull();
    expect(await reader.isCached()).toBe(false);
  });

  it('a download cancelled midway is an aborted download', async () => {
    const stop = new AbortController();
    const reader = createDeviceReader({
      origin: ORIGIN,
      facts: () => STRONG,
      caches: cachesWith([]),
      fetch: (() => {
        stop.abort();
        return Promise.reject(new DOMException('Aborted', 'AbortError'));
      }) as unknown as typeof fetch,
    });
    await expect(reader.download({ signal: stop.signal })).rejects.toMatchObject({
      reason: 'aborted',
    });
  });
});

/** The canvas steps of the page reader, with no browser: plain white pixels. */
const pageDeps = {
  prepare: (): Promise<PreparedImage> =>
    Promise.resolve({
      blob: new Blob(['x'], { type: 'image/webp' }),
      width: 4,
      height: 4,
      bytes: 1,
      mime: 'image/webp',
      sha256: '0'.repeat(64),
    }),
  decode: () =>
    Promise.resolve({
      rgba: new Uint8ClampedArray(4 * 4 * 4).fill(255),
      width: 4,
      height: 4,
      release: () => undefined,
    }),
  encode: () => Promise.resolve(new Blob(['x'])),
  yieldToUi: () => Promise.resolve(),
  online: () => true,
};

const scanInput = () => ({
  file: new Blob(['x']),
  currency: 'GBP',
  signal: new AbortController().signal,
  onStage: () => undefined,
});

/** A reader module as someone else would write it: its files, its engine, its page. */
function fakeReaderModule(page: OcrPage, runs: boolean): OcrReader & { recognize: unknown } {
  const recognize = vi.fn(() => Promise.resolve(page));
  const engine: OcrEngine = {
    id: 'fake',
    reading: { ...PADDLE_READING, paperWidth: 1000 },
    alive: false,
    recognize,
    terminate: () => Promise.resolve(),
  };
  const files = (): ReaderFileSet => ({ cacheName: 'balance-ocr-fake-1', files: [] });
  return { id: 'fake', files, createEngine: () => (runs ? engine : null), recognize };
}

describe('a reader added through the registry', () => {
  const PAGE: OcrPage = {
    lines: [
      { text: 'Latte 3.50', confidence: 96 },
      { text: 'Croissant 2.75', confidence: 95 },
      { text: 'TOTAL 6.25', confidence: 97 },
    ],
  };

  it('reads a scan, with no change to any other code', async () => {
    const module = fakeReaderModule(PAGE, true);
    const readers = { ...OCR_READERS, fake: () => Promise.resolve(module) };
    const reader = createDeviceReader({
      readers,
      id: 'fake',
      origin: ORIGIN,
      facts: () => STRONG,
      caches: cachesWith(['balance-ocr-fake-1']),
    });
    const out = await runOnDevice(scanInput(), { ...pageDeps, reader });
    expect(module.recognize).toHaveBeenCalledTimes(1);
    expect(out.kind).toBe('done');
    if (out.kind !== 'done') return;
    expect(out.draft.items.map((i) => i.line_minor)).toEqual([350, 275]);
    expect(out.draft.total_minor).toBe(625);
  });

  it('that cannot run on this device gives the message, and no other reader is tried', async () => {
    const module = fakeReaderModule(PAGE, false);
    const paddle = vi.fn(OCR_READERS.paddle);
    const reader = createDeviceReader({
      readers: { paddle, fake: () => Promise.resolve(module) },
      id: 'fake',
      origin: ORIGIN,
      facts: () => STRONG,
    });
    const out = await runOnDevice(scanInput(), { ...pageDeps, reader });
    expect(out).toEqual({ kind: 'failed', failure: { kind: 'reader_unavailable' } });
    expect(module.recognize).not.toHaveBeenCalled();
    expect(paddle).not.toHaveBeenCalled();
  });
});
