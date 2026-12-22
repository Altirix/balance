// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { paddleSourceFiles } from '../ocr-assets';
import {
  downloadFileSet,
  fileSetBytes,
  isFileSetCached,
  pruneReaderCaches,
  ReaderDownloadError,
} from '../src/features/scan/ocr/assets';
import {
  OCR_CACHE_PREFIX,
  PADDLE_BASE_PATH,
  PADDLE_CACHE_NAME,
  PADDLE_FILES,
  PADDLE_VERSION,
} from '../src/features/scan/ocr/paddle-constants';
import { paddleFileSet } from '../src/features/scan/ocr/paddle-engine';
import { paddleUrls } from '../src/features/scan/ocr/paddle-messages';

const ORIGIN = 'https://balance.example';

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
  const sources = paddleSourceFiles();
  return vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    const entry = Object.values(PADDLE_FILES).find((f) => url.endsWith(f.file));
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
    const deps = { caches: storage, fetch: fetcher as unknown as typeof fetch };
    const set = paddleFileSet(ORIGIN);
    expect(await isFileSetCached(set, deps)).toBe(false);
    await downloadFileSet(set, { onProgress: (s) => shares.push(s) }, deps);
    expect(fetcher).toHaveBeenCalledTimes(4);
    for (const call of fetcher.mock.calls) expect(String(call[0]).startsWith(ORIGIN)).toBe(true);
    expect(shares[0]).toBe(0);
    expect(shares.at(-1)).toBe(1);
    expect([...shares].sort((a, b) => a - b)).toEqual(shares);
    expect(await isFileSetCached(set, deps)).toBe(true);
    expect(stores.get(PADDLE_CACHE_NAME)?.size).toBe(4);

    // A second download needs no request: it works offline.
    fetcher.mockClear();
    await downloadFileSet(set, {}, deps);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps each file with the embedder policy, also a copy kept before it was sent', async () => {
    const { storage, stores } = fakeCaches();
    const deps = { caches: storage, fetch: fakeFetch() as unknown as typeof fetch };
    const set = paddleFileSet(ORIGIN);
    await downloadFileSet(set, {}, deps);
    const store = stores.get(PADDLE_CACHE_NAME);
    const runtime = set.files[0]!.url;
    expect(store?.get(runtime)?.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');

    // An older copy without the header gets it on the next download, with no request.
    const old = store?.get(runtime);
    store?.set(
      runtime,
      new Response(await old!.blob(), { headers: { 'Content-Type': 'text/javascript' } }),
    );
    const fetcher = fakeFetch();
    await downloadFileSet(set, {}, { ...deps, fetch: fetcher as unknown as typeof fetch });
    expect(fetcher).not.toHaveBeenCalled();
    expect(store?.get(runtime)?.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
    expect(store?.get(runtime)?.headers.get('Content-Type')).toBe('text/javascript');
  });

  it('a file with another hash is refused and never put in the cache', async () => {
    const { storage, stores } = fakeCaches();
    const fetcher = fakeFetch(PADDLE_FILES.detector.file);
    const deps = { caches: storage, fetch: fetcher as unknown as typeof fetch };
    const set = paddleFileSet(ORIGIN);
    await expect(downloadFileSet(set, {}, deps)).rejects.toMatchObject({ reason: 'integrity' });
    // The runtime came first and is sound. The bad detector file is not in the cache.
    const kept = [...(stores.get(PADDLE_CACHE_NAME)?.keys() ?? [])];
    expect(kept.some((u) => u.endsWith(PADDLE_FILES.runtime.file))).toBe(true);
    expect(kept.some((u) => u.endsWith(PADDLE_FILES.detector.file))).toBe(false);
    expect(await isFileSetCached(set, deps)).toBe(false);
  });

  it('a network failure and a bad status are download errors', async () => {
    const { storage } = fakeCaches();
    const base = { caches: storage };
    const set = paddleFileSet(ORIGIN);
    await expect(
      downloadFileSet(
        set,
        {},
        { ...base, fetch: (() => Promise.reject(new TypeError('x'))) as unknown as typeof fetch },
      ),
    ).rejects.toMatchObject({ reason: 'network' });
    await expect(
      downloadFileSet(
        set,
        {},
        {
          ...base,
          fetch: (() =>
            Promise.resolve(new Response('', { status: 500 }))) as unknown as typeof fetch,
        },
      ),
    ).rejects.toBeInstanceOf(ReaderDownloadError);
  });

  it('removes the other reader caches (old versions, readers no longer used) only', async () => {
    const { storage, stores } = fakeCaches();
    stores.set(`${OCR_CACHE_PREFIX}7.0.0`, new Map());
    stores.set(`${OCR_CACHE_PREFIX}ppocrv4-en-0-ort1.30.0`, new Map());
    stores.set(PADDLE_CACHE_NAME, new Map());
    stores.set('other-cache', new Map());
    await pruneReaderCaches(PADDLE_CACHE_NAME, { caches: storage });
    expect([...stores.keys()].sort()).toEqual([PADDLE_CACHE_NAME, 'other-cache'].sort());
  });

  it('with no Cache Storage the reader counts as not cached', async () => {
    expect(await isFileSetCached(paddleFileSet(ORIGIN), { caches: undefined })).toBe(false);
  });
});

describe('the service worker settings', () => {
  it('keeps the reader out of the precache and caches it at runtime under the versioned name', async () => {
    const { pwaOptions } = await import('../pwa.config');
    expect(pwaOptions.workbox?.globIgnores).toContain('ocr/**');
    const route = pwaOptions.workbox?.runtimeCaching?.[0];
    expect(route?.handler).toBe('CacheFirst');
    expect(route?.options?.cacheName).toBe(PADDLE_CACHE_NAME);
    const match = route?.urlPattern as (o: { url: URL; sameOrigin: boolean }) => boolean;
    const at = (href: string, sameOrigin = true) => match({ url: new URL(href), sameOrigin });
    expect(at(`${ORIGIN}${PADDLE_BASE_PATH}/${PADDLE_FILES.wasm.file}`)).toBe(true);
    expect(at(`${ORIGIN}/v1/scan/status`)).toBe(false);
    // Another origin, another version folder, and a path that only contains the folder do not match.
    expect(at(`https://other.example${PADDLE_BASE_PATH}/x`, false)).toBe(false);
    expect(at(`${ORIGIN}/ocr/7.0.0/worker.min.js`)).toBe(false);
    expect(at(`${ORIGIN}/x${PADDLE_BASE_PATH}/x`)).toBe(false);
    expect(at(`${ORIGIN}/v1/ocr/${PADDLE_VERSION}/x`)).toBe(false);
    // The pdf.js route is the only other runtime cache.
    expect(pwaOptions.workbox?.runtimeCaching).toHaveLength(2);
  });
});
