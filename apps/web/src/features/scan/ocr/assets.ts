import {
  OCR_BASE_PATH,
  OCR_CACHE_NAME,
  OCR_CACHE_PREFIX,
  OCR_FILES,
  type OcrAssetFile,
  type OcrCoreKind,
} from './constants';

/*
 * The reader files (D33): where they are, whether this device has them, and the first download
 * with progress. They are fetched from the app's own origin, put in Cache Storage, and served
 * from there later (also by the service worker, which has a `CacheFirst` route for the same origin folder `/ocr/<version>/`).
 */

/** WebAssembly module that only validates when the device runs SIMD. */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
]);

/** True when this device runs WebAssembly SIMD (the faster core). */
export function supportsSimd(): boolean {
  try {
    return typeof WebAssembly === 'object' && WebAssembly.validate(SIMD_PROBE);
  } catch {
    return false;
  }
}

/** Absolute URLs of the files that this device needs. */
export interface ReaderUrls {
  loader: string;
  worker: string;
  core: string;
  /** The folder of the language data (no trailing slash). */
  langPath: string;
  data: string;
  /** Every file to cache. */
  all: string[];
  coreKind: OcrCoreKind;
}

export function readerUrls(origin: string, simd: boolean = supportsSimd()): ReaderUrls {
  const at = (file: string): string => new URL(`${OCR_BASE_PATH}/${file}`, origin).href;
  const coreKind: OcrCoreKind = simd ? 'coreSimd' : 'corePlain';
  const urls = {
    loader: at(OCR_FILES.loader.file),
    worker: at(OCR_FILES.worker.file),
    core: at(OCR_FILES[coreKind].file),
    langPath: new URL(OCR_BASE_PATH, origin).href,
    data: at(OCR_FILES.data.file),
  };
  return { ...urls, all: [urls.loader, urls.worker, urls.core, urls.data], coreKind };
}

/** Bytes of the first download for a device with this core. */
export function readerBytes(coreKind: OcrCoreKind): number {
  return (
    OCR_FILES.loader.bytes +
    OCR_FILES.worker.bytes +
    OCR_FILES[coreKind].bytes +
    OCR_FILES.data.bytes
  );
}

/** Seams for Cache Storage, `fetch`, and the page origin. Production defaults. */
export interface ReaderDeps {
  caches?: CacheStorage | undefined;
  fetch?: typeof fetch;
  origin?: string;
  simd?: boolean;
}

function cachesOf(deps: ReaderDeps): CacheStorage | undefined {
  if ('caches' in deps) return deps.caches;
  return typeof caches === 'undefined' ? undefined : caches;
}

/** True when every file is in the cache. False when it is not, or when there is no cache. */
export async function isReaderCached(deps: ReaderDeps = {}): Promise<boolean> {
  const storage = cachesOf(deps);
  if (storage === undefined) return false;
  try {
    const cache = await storage.open(OCR_CACHE_NAME);
    const urls = readerUrls(deps.origin ?? location.origin, deps.simd);
    const found = await Promise.all(urls.all.map((u) => cache.match(u)));
    return found.every((r) => r !== undefined);
  } catch {
    return false;
  }
}

/** Removes the caches of other reader versions. */
export async function pruneReaderCaches(deps: ReaderDeps = {}): Promise<void> {
  const storage = cachesOf(deps);
  if (storage === undefined) return;
  try {
    for (const name of await storage.keys()) {
      if (name.startsWith(OCR_CACHE_PREFIX) && name !== OCR_CACHE_NAME) await storage.delete(name);
    }
  } catch {
    // An old cache that stays is only wasted space.
  }
}

/** Why a download failed. */
export class ReaderDownloadError extends Error {
  constructor(
    readonly reason: 'network' | 'status' | 'aborted' | 'integrity',
    options?: ErrorOptions,
  ) {
    super(`reader download: ${reason}`, options);
    this.name = 'ReaderDownloadError';
  }
}

/** SHA-256 of the bytes as lower case hex. */
export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function readBody(
  response: Response,
  signal: AbortSignal | undefined,
  onBytes: (n: number) => void,
): Promise<Blob> {
  const body = response.body;
  if (body === null) {
    const blob = await response.blob();
    onBytes(blob.size);
    return blob;
  }
  const reader = body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  for (;;) {
    if (signal?.aborted) {
      await reader.cancel();
      throw new ReaderDownloadError('aborted');
    }
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value as Uint8Array<ArrayBuffer>);
    onBytes(value.byteLength);
  }
  return new Blob(chunks);
}

/**
 * Gets the files that are not in the cache yet, and calls `onProgress` with a share from 0 to 1.
 * A file that is cached counts as done. Throws `ReaderDownloadError`. The files are fetched with
 * the browser `fetch` from the same origin: no other request is made.
 */
export async function downloadReader(
  options: { signal?: AbortSignal; onProgress?: (share: number) => void },
  deps: ReaderDeps = {},
): Promise<void> {
  const doFetch = deps.fetch ?? fetch;
  const urls = readerUrls(deps.origin ?? location.origin, deps.simd);
  const files = new Map<string, OcrAssetFile>([
    [urls.loader, OCR_FILES.loader],
    [urls.worker, OCR_FILES.worker],
    [urls.core, OCR_FILES[urls.coreKind]],
    [urls.data, OCR_FILES.data],
  ]);
  const total = readerBytes(urls.coreKind);
  const storage = cachesOf(deps);
  let cache: Cache | undefined;
  try {
    cache = storage === undefined ? undefined : await storage.open(OCR_CACHE_NAME);
  } catch {
    cache = undefined;
  }
  let done = 0;
  const report = () => options.onProgress?.(Math.min(1, done / total));
  report();
  for (const url of urls.all) {
    const expected = files.get(url);
    const size = expected?.bytes ?? 0;
    if (cache !== undefined && (await cache.match(url)) !== undefined) {
      done += size;
      report();
      continue;
    }
    let response: Response;
    try {
      response = await doFetch(url, options.signal ? { signal: options.signal } : {});
    } catch (error) {
      if (options.signal?.aborted) throw new ReaderDownloadError('aborted', { cause: error });
      throw new ReaderDownloadError('network', { cause: error });
    }
    if (!response.ok) throw new ReaderDownloadError('status');
    let blob: Blob;
    try {
      blob = await readBody(response, options.signal, (n) => {
        done += n;
        report();
      });
    } catch (error) {
      if (error instanceof ReaderDownloadError) throw error;
      throw new ReaderDownloadError(options.signal?.aborted ? 'aborted' : 'network', {
        cause: error,
      });
    }
    // A file with another hash is never kept: it would stay in the cache for the life of the version.
    if (expected === undefined || (await sha256Hex(blob)) !== expected.sha256) {
      throw new ReaderDownloadError('integrity');
    }
    if (cache !== undefined) {
      try {
        await cache.put(
          url,
          new Response(blob, {
            status: 200,
            headers: { 'Content-Type': response.headers.get('Content-Type') ?? '' },
          }),
        );
      } catch {
        // No room or no permission: the files still work from the HTTP cache of the browser.
      }
    }
  }
  await pruneReaderCaches(deps);
}
