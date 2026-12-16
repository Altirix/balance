// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ocrSourceFiles, paddleSourceFiles } from '../ocr-assets';
import {
  downloadReader,
  isReaderCached,
  pruneReaderCaches,
  readerBytes,
  readerUrls,
  ReaderDownloadError,
} from '../src/features/scan/ocr/assets';
import {
  OCR_BASE_PATH,
  OCR_CACHE_NAME,
  OCR_CACHE_PREFIX,
  OCR_FILES,
  OCR_VERSION,
} from '../src/features/scan/ocr/constants';
import {
  PADDLE_BASE_PATH,
  PADDLE_CACHE_NAME,
  PADDLE_FILES,
  PADDLE_VERSION,
} from '../src/features/scan/ocr/paddle-constants';
import { fileSetBytes, paddleFileSet, paddleUrls } from '../src/features/scan/ocr/assets';
import { ocrScale, toGrey } from '../src/features/scan/ocr/prepare';

const ORIGIN = 'https://balance.example';

describe('the reader files', () => {
  it('exist in node_modules with the sizes of the constants (a package update must update them)', () => {
    const sources = ocrSourceFiles();
    for (const { file, bytes } of Object.values(OCR_FILES)) {
      const source = sources[file];
      expect(source, file).toBeDefined();
      expect(statSync(source as string).size, file).toBe(bytes);
    }
  });

  it('match the pinned SHA-256 of OCR_FILES', () => {
    const sources = ocrSourceFiles();
    for (const { file, sha256 } of Object.values(OCR_FILES)) {
      const actual = createHash('sha256')
        .update(readFileSync(sources[file] as string))
        .digest('hex');
      expect(actual, file).toBe(sha256);
    }
  });

  it('the data file is the gzip of the integer English model, and the loader has no import', () => {
    const data = readFileSync(ocrSourceFiles()[OCR_FILES.data.file] as string);
    expect([data[0], data[1]]).toEqual([0x1f, 0x8b]);
    const loader = readFileSync(ocrSourceFiles()[OCR_FILES.loader.file] as string, 'utf8');
    expect(loader).not.toMatch(/^import /m);
  });

  it('the version folder is the version of the package', () => {
    expect(OCR_BASE_PATH).toBe(`/ocr/${OCR_VERSION}`);
    expect(OCR_CACHE_NAME.startsWith(OCR_CACHE_PREFIX)).toBe(true);
  });

  it('every URL is on the page origin, under the versioned folder', () => {
    for (const simd of [true, false]) {
      const urls = readerUrls(ORIGIN, simd);
      for (const url of [...urls.all, urls.langPath]) {
        expect(new URL(url).origin).toBe(ORIGIN);
        expect(new URL(url).pathname.startsWith(`${OCR_BASE_PATH}`)).toBe(true);
      }
      expect(urls.core.endsWith(OCR_FILES[simd ? 'coreSimd' : 'corePlain'].file)).toBe(true);
    }
  });

  it('the first download is about 7 MB', () => {
    expect(readerBytes('coreSimd')).toBeGreaterThan(6_500_000);
    expect(readerBytes('coreSimd')).toBeLessThan(7_500_000);
  });
});

describe('the PaddleOCR reader files', () => {
  it('exist with the pinned sizes and SHA-256 (a package or model update must update them)', () => {
    const sources = paddleSourceFiles();
    for (const { file, bytes, sha256 } of Object.values(PADDLE_FILES)) {
      const source = sources[file] as string;
      expect(statSync(source).size, file).toBe(bytes);
      expect(createHash('sha256').update(readFileSync(source)).digest('hex'), file).toBe(sha256);
    }
  });

  it('the runtime imports nothing and the WebAssembly and models are what they say', () => {
    const sources = paddleSourceFiles();
    const runtime = readFileSync(sources[PADDLE_FILES.runtime.file] as string, 'utf8');
    expect(runtime).not.toMatch(/^import /m);
    expect(runtime).not.toMatch(/jsdelivr|unpkg|cdn\./);
    const wasm = readFileSync(sources[PADDLE_FILES.wasm.file] as string);
    expect([...wasm.subarray(0, 4)]).toEqual([0, 97, 115, 109]);
    // The model files are the float16 copies of this app (ocr-models/), not the npm originals.
    expect(sources[PADDLE_FILES.detector.file]).toContain('ocr-models');
  });

  it('sit on the page origin in their own versioned folder and cache', () => {
    expect(PADDLE_BASE_PATH).toBe(`/ocr/${PADDLE_VERSION}`);
    expect(PADDLE_CACHE_NAME.startsWith(OCR_CACHE_PREFIX)).toBe(true);
    for (const url of Object.values(paddleUrls(ORIGIN))) {
      expect(new URL(url).origin).toBe(ORIGIN);
      expect(new URL(url).pathname.startsWith(`${PADDLE_BASE_PATH}/`)).toBe(true);
    }
  });

  it('the first download is about 21 MB', () => {
    const bytes = fileSetBytes(paddleFileSet(ORIGIN));
    expect(bytes).toBeGreaterThan(20_500_000);
    expect(bytes).toBeLessThan(21_500_000);
  });
});

/** An in-memory Cache Storage. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const storage = {
    open: (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return Promise.resolve({
        match: (url: string) => Promise.resolve(store.get(url)?.clone()),
        put: (url: string, response: Response) => {
          store.set(url, response);
          return Promise.resolve();
        },
      });
    },
    keys: () => Promise.resolve([...stores.keys()]),
    delete: (name: string) => Promise.resolve(stores.delete(name)),
  };
  return { stores, storage: storage as unknown as CacheStorage };
}

/** A fetch that answers every reader file with its real bytes, in two chunks. */
function fakeFetch(tamper?: string) {
  const sources = ocrSourceFiles();
  return vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    const entry = Object.values(OCR_FILES).find((f) => url.endsWith(f.file));
    if (entry === undefined) return Promise.resolve(new Response('no', { status: 404 }));
    const bytes = new Uint8Array(readFileSync(sources[entry.file] as string));
    if (tamper !== undefined && entry.file === tamper) bytes[0] = (bytes[0] ?? 0) ^ 1;
    const half = Math.floor(bytes.length / 2);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, half));
        controller.enqueue(bytes.slice(half));
        controller.close();
      },
    });
    return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'text/javascript' } }));
  });
}

describe('the first download', () => {
  it('gets the files once, with growing progress up to 1, and keeps them in the cache', async () => {
    const { storage, stores } = fakeCaches();
    const fetcher = fakeFetch();
    const shares: number[] = [];
    const deps = {
      caches: storage,
      fetch: fetcher as unknown as typeof fetch,
      origin: ORIGIN,
      simd: true,
    };
    expect(await isReaderCached(deps)).toBe(false);
    await downloadReader({ onProgress: (s) => shares.push(s) }, deps);
    expect(fetcher).toHaveBeenCalledTimes(4);
    for (const call of fetcher.mock.calls) expect(String(call[0]).startsWith(ORIGIN)).toBe(true);
    expect(shares[0]).toBe(0);
    expect(shares.at(-1)).toBe(1);
    expect([...shares].sort((a, b) => a - b)).toEqual(shares);
    expect(await isReaderCached(deps)).toBe(true);
    expect(stores.get(OCR_CACHE_NAME)?.size).toBe(4);

    // A second download needs no request: it works offline.
    fetcher.mockClear();
    await downloadReader({}, deps);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('a file with another hash is refused and never put in the cache', async () => {
    const { storage, stores } = fakeCaches();
    const fetcher = fakeFetch(OCR_FILES.worker.file);
    const deps = {
      caches: storage,
      fetch: fetcher as unknown as typeof fetch,
      origin: ORIGIN,
      simd: true,
    };
    await expect(downloadReader({}, deps)).rejects.toMatchObject({ reason: 'integrity' });
    // The loader came first and is sound. The bad worker file is not in the cache.
    const kept = [...(stores.get(OCR_CACHE_NAME)?.keys() ?? [])];
    expect(kept.some((u) => u.endsWith(OCR_FILES.worker.file))).toBe(false);
    expect(await isReaderCached(deps)).toBe(false);
  });

  it('a network failure and a bad status are download errors', async () => {
    const { storage } = fakeCaches();
    const base = { caches: storage, origin: ORIGIN, simd: true };
    await expect(
      downloadReader(
        {},
        { ...base, fetch: (() => Promise.reject(new TypeError('x'))) as unknown as typeof fetch },
      ),
    ).rejects.toMatchObject({ reason: 'network' });
    await expect(
      downloadReader(
        {},
        {
          ...base,
          fetch: (() =>
            Promise.resolve(new Response('', { status: 500 }))) as unknown as typeof fetch,
        },
      ),
    ).rejects.toBeInstanceOf(ReaderDownloadError);
  });

  it('removes the caches of other reader versions only, and keeps both readers', async () => {
    const { storage, stores } = fakeCaches();
    stores.set(`${OCR_CACHE_PREFIX}6.0.0`, new Map());
    stores.set(OCR_CACHE_NAME, new Map());
    stores.set(PADDLE_CACHE_NAME, new Map());
    stores.set('other-cache', new Map());
    await pruneReaderCaches({ caches: storage });
    expect([...stores.keys()].sort()).toEqual(
      [OCR_CACHE_NAME, PADDLE_CACHE_NAME, 'other-cache'].sort(),
    );
  });

  it('with no Cache Storage the reader counts as not cached', async () => {
    expect(await isReaderCached({ caches: undefined, origin: ORIGIN })).toBe(false);
  });
});

describe('picture preparation', () => {
  it('grows small pictures up to the minimum side, never past the cap, and leaves big ones', () => {
    expect(ocrScale(2000, 1000)).toBe(1);
    expect(ocrScale(800, 400)).toBe(2);
    expect(ocrScale(100, 50)).toBe(3);
  });

  it('turns pixels grey and keeps alpha', () => {
    const data = new Uint8ClampedArray([255, 0, 0, 200, 0, 0, 255, 100]);
    toGrey(data);
    expect([...data]).toEqual([76, 76, 76, 200, 29, 29, 29, 100]);
  });
});

describe('the service worker settings', () => {
  it('keeps the reader out of the precache and caches it at runtime under the versioned name', async () => {
    const { pwaOptions } = await import('../pwa.config');
    expect(pwaOptions.workbox?.globIgnores).toContain('ocr/**');
    const route = pwaOptions.workbox?.runtimeCaching?.[0];
    expect(route?.handler).toBe('CacheFirst');
    expect(route?.options?.cacheName).toBe(OCR_CACHE_NAME);
    const match = route?.urlPattern as (o: { url: URL; sameOrigin: boolean }) => boolean;
    const at = (href: string, sameOrigin = true) => match({ url: new URL(href), sameOrigin });
    expect(at(`${ORIGIN}${OCR_BASE_PATH}/worker.min.js`)).toBe(true);
    expect(at(`${ORIGIN}/v1/scan/status`)).toBe(false);
    // Another origin, another version folder, and a path that only contains the folder do not match.
    expect(at(`https://other.example${OCR_BASE_PATH}/worker.min.js`, false)).toBe(false);
    expect(at(`${ORIGIN}/ocr/6.0.0/worker.min.js`)).toBe(false);
    expect(at(`${ORIGIN}/x${OCR_BASE_PATH}/worker.min.js`)).toBe(false);
    expect(at(`${ORIGIN}/v1/ocr/${OCR_VERSION}/x`)).toBe(false);

    // The PaddleOCR folder has its own route and cache, with the same rule.
    const paddle = pwaOptions.workbox?.runtimeCaching?.[1];
    expect(paddle?.handler).toBe('CacheFirst');
    expect(paddle?.options?.cacheName).toBe(PADDLE_CACHE_NAME);
    const matchPaddle = paddle?.urlPattern as (o: { url: URL; sameOrigin: boolean }) => boolean;
    const atPaddle = (href: string, sameOrigin = true) =>
      matchPaddle({ url: new URL(href), sameOrigin });
    expect(atPaddle(`${ORIGIN}${PADDLE_BASE_PATH}/${PADDLE_FILES.wasm.file}`)).toBe(true);
    expect(atPaddle(`https://other.example${PADDLE_BASE_PATH}/x`, false)).toBe(false);
    expect(atPaddle(`${ORIGIN}${OCR_BASE_PATH}/worker.min.js`)).toBe(false);
  });
});
