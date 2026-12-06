// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { OcrPage } from '@balance/core';
import { createDeviceReader } from '../src/features/scan/ocr/device';
import { OcrError, type OcrEngine } from '../src/features/scan/ocr/engine';
import { OCR_CACHE_NAME, OCR_FILES } from '../src/features/scan/ocr/constants';
import { PADDLE_CACHE_NAME, PADDLE_FILES } from '../src/features/scan/ocr/paddle-constants';
import { fileSetBytes, paddleFileSet, tesseractFileSet } from '../src/features/scan/ocr/assets';
import type { ReaderPlan } from '../src/features/scan/readings';

const ORIGIN = 'https://balance.example';
const image = new Blob(['x'], { type: 'image/png' });
const PAGE: OcrPage = { lines: [{ text: 'TEA 2.50', confidence: 90, bbox: null }] };

function engine(kind: 'paddle' | 'tesseract', result: () => Promise<OcrPage>): OcrEngine {
  return {
    kind,
    alive: false,
    recognize: vi.fn(result),
    terminate: vi.fn(() => Promise.resolve()),
  };
}

const paddlePlan = (): ReaderPlan => ({ engine: 'paddle', readings: 1, detLimit: 1600 });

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

describe('the reader of the device', () => {
  it('reads with PaddleOCR when the plan says so', async () => {
    const paddle = engine('paddle', () => Promise.resolve(PAGE));
    const tesseract = engine('tesseract', () => Promise.resolve(PAGE));
    const reader = createDeviceReader({ plan: paddlePlan, paddle, tesseract, origin: ORIGIN });
    expect(reader.engine.kind).toBe('paddle');
    await reader.engine.recognize(image, { signal: new AbortController().signal });
    expect(paddle.recognize).toHaveBeenCalled();
    expect(tesseract.recognize).not.toHaveBeenCalled();
    expect(reader.bytes()).toBe(fileSetBytes(paddleFileSet(ORIGIN)));
  });

  it.each(['load', 'memory'] as const)(
    'falls back to Tesseract for the same photo and the rest of the page when PaddleOCR fails to %s',
    async (code) => {
      const paddle = engine('paddle', () => Promise.reject(new OcrError(code)));
      const tesseract = engine('tesseract', () => Promise.resolve(PAGE));
      const reader = createDeviceReader({ plan: paddlePlan, paddle, tesseract, origin: ORIGIN });
      const page = await reader.engine.recognize(image, { signal: new AbortController().signal });
      expect(page).toBe(PAGE);
      expect(reader.kind()).toBe('tesseract');
      expect(reader.engine.kind).toBe('tesseract');
      await reader.engine.recognize(image, { signal: new AbortController().signal });
      expect(paddle.recognize).toHaveBeenCalledTimes(1);
      expect(tesseract.recognize).toHaveBeenCalledTimes(2);
      expect(paddle.terminate).toHaveBeenCalled();
    },
  );

  it('does not fall back on a timeout, a cancel, or a bad picture', async () => {
    for (const code of ['timeout', 'aborted', 'failed'] as const) {
      const paddle = engine('paddle', () => Promise.reject(new OcrError(code)));
      const tesseract = engine('tesseract', () => Promise.resolve(PAGE));
      const reader = createDeviceReader({ plan: paddlePlan, paddle, tesseract, origin: ORIGIN });
      await expect(
        reader.engine.recognize(image, { signal: new AbortController().signal }),
      ).rejects.toMatchObject({ code });
      expect(reader.kind()).toBe('paddle');
      expect(tesseract.recognize).not.toHaveBeenCalled();
    }
  });

  it('does not fall back when the scan was cancelled while PaddleOCR started', async () => {
    const controller = new AbortController();
    const paddle = engine('paddle', () => {
      controller.abort();
      return Promise.reject(new OcrError('load'));
    });
    const tesseract = engine('tesseract', () => Promise.resolve(PAGE));
    const reader = createDeviceReader({ plan: paddlePlan, paddle, tesseract, origin: ORIGIN });
    await expect(
      reader.engine.recognize(image, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'load' });
    expect(reader.kind()).toBe('paddle');
    expect(tesseract.recognize).not.toHaveBeenCalled();

    // A download cancelled midway is not a failed download either.
    const stop = new AbortController();
    const downloading = createDeviceReader({
      plan: paddlePlan,
      origin: ORIGIN,
      simd: true,
      caches: cachesWith([]),
      fetch: (() => {
        stop.abort();
        return Promise.reject(new DOMException('Aborted', 'AbortError'));
      }) as unknown as typeof fetch,
    });
    await expect(downloading.download({ signal: stop.signal })).rejects.toMatchObject({
      reason: 'aborted',
    });
    expect(downloading.kind()).toBe('paddle');
  });

  it('offline before PaddleOCR was had, uses the Tesseract files that are on the device', async () => {
    const reader = createDeviceReader({
      plan: paddlePlan,
      origin: ORIGIN,
      simd: true,
      online: () => false,
      caches: cachesWith([OCR_CACHE_NAME]),
    });
    expect(await reader.isCached()).toBe(true);
    expect(reader.kind()).toBe('tesseract');
    // Online, the missing PaddleOCR files count as missing: they are downloaded.
    const online = createDeviceReader({
      plan: paddlePlan,
      origin: ORIGIN,
      online: () => true,
      caches: cachesWith([OCR_CACHE_NAME]),
    });
    expect(await online.isCached()).toBe(false);
    expect(online.kind()).toBe('paddle');
  });

  it('when the PaddleOCR files fail to download, gets the Tesseract files instead', async () => {
    const fetched: string[] = [];
    const fetcher = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      fetched.push(url);
      return Promise.reject(new TypeError('offline'));
    });
    const reader = createDeviceReader({
      plan: paddlePlan,
      origin: ORIGIN,
      simd: true,
      caches: cachesWith([]),
      fetch: fetcher as unknown as typeof fetch,
    });
    await expect(reader.download({})).rejects.toMatchObject({ reason: 'network' });
    expect(reader.kind()).toBe('tesseract');
    expect(fetched[0]).toContain(PADDLE_FILES.runtime.file);
    expect(fetched.at(-1)).toContain(OCR_FILES.loader.file);
    expect(reader.bytes()).toBe(fileSetBytes(tesseractFileSet(ORIGIN, true)));

    // With the Tesseract files on the device already, the fallback needs no download.
    const cached = createDeviceReader({
      plan: paddlePlan,
      origin: ORIGIN,
      simd: true,
      caches: cachesWith([OCR_CACHE_NAME]),
      fetch: (() => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch,
    });
    await cached.download({});
    expect(cached.kind()).toBe('tesseract');
  });

  it('keeps each reader in its own cache', () => {
    expect(paddleFileSet(ORIGIN).cacheName).toBe(PADDLE_CACHE_NAME);
    expect(tesseractFileSet(ORIGIN, true).cacheName).toBe(OCR_CACHE_NAME);
    expect(PADDLE_CACHE_NAME).not.toBe(OCR_CACHE_NAME);
  });
});
