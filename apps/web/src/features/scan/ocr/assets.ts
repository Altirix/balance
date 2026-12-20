import { OCR_CACHE_PREFIX, type OcrAssetFile } from './paddle-constants';

// The files of a device reader: fetched from the app's own origin, checked against their pinned
// SHA-256, put in Cache Storage, and served from there later.

export interface ReaderFileSet {
  readonly cacheName: string;
  readonly files: readonly { readonly url: string; readonly pin: OcrAssetFile }[];
}

export function fileSetBytes(set: ReaderFileSet): number {
  return set.files.reduce((n, f) => n + f.pin.bytes, 0);
}

const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
]);

export function supportsSimd(): boolean {
  try {
    return typeof WebAssembly === 'object' && WebAssembly.validate(SIMD_PROBE);
  } catch {
    return false;
  }
}

export interface ReaderDeps {
  caches?: CacheStorage | undefined;
  fetch?: typeof fetch;
  origin?: string;
}

function cachesOf(deps: ReaderDeps): CacheStorage | undefined {
  if ('caches' in deps) return deps.caches;
  return typeof caches === 'undefined' ? undefined : caches;
}

export async function isFileSetCached(set: ReaderFileSet, deps: ReaderDeps = {}): Promise<boolean> {
  const cache = await openCache(set.cacheName, deps);
  if (cache === undefined) return false;
  try {
    const found = await Promise.all(set.files.map((f) => cache.match(f.url)));
    return found.every((r) => r !== undefined);
  } catch {
    return false;
  }
}

export async function pruneReaderCaches(keep: string, deps: ReaderDeps = {}): Promise<void> {
  const storage = cachesOf(deps);
  if (storage === undefined) return;
  try {
    for (const name of await storage.keys()) {
      if (name.startsWith(OCR_CACHE_PREFIX) && name !== keep) await storage.delete(name);
    }
  } catch {
    // An old cache that stays is only wasted space.
  }
}

export class ReaderDownloadError extends Error {
  constructor(
    readonly reason: 'network' | 'status' | 'aborted' | 'integrity',
    options?: ErrorOptions,
  ) {
    super(`reader download: ${reason}`, options);
    this.name = 'ReaderDownloadError';
  }
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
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
    chunks.push(onArrayBuffer(value) ? value : new Uint8Array(value));
    onBytes(value.byteLength);
  }
  return new Blob(chunks);
}

/** A stream chunk always sits on a plain `ArrayBuffer`, not a shared one. */
const onArrayBuffer = (bytes: Uint8Array): bytes is Uint8Array<ArrayBuffer> =>
  bytes.buffer instanceof ArrayBuffer;

export interface DownloadOptions {
  signal?: AbortSignal;
  onProgress?: (share: number) => void;
}

async function openCache(name: string, deps: ReaderDeps): Promise<Cache | undefined> {
  const storage = cachesOf(deps);
  try {
    return storage === undefined ? undefined : await storage.open(name);
  } catch {
    return undefined;
  }
}

async function fetchFile(
  url: string,
  options: DownloadOptions,
  doFetch: NonNullable<ReaderDeps['fetch']>,
  onBytes: (n: number) => void,
): Promise<{ blob: Blob; type: string }> {
  let response: Response;
  try {
    response = await doFetch(url, options.signal ? { signal: options.signal } : {});
  } catch (error) {
    if (options.signal?.aborted) throw new ReaderDownloadError('aborted', { cause: error });
    throw new ReaderDownloadError('network', { cause: error });
  }
  if (!response.ok) throw new ReaderDownloadError('status');
  try {
    const blob = await readBody(response, options.signal, onBytes);
    return { blob, type: response.headers.get('Content-Type') ?? '' };
  } catch (error) {
    if (error instanceof ReaderDownloadError) throw error;
    throw new ReaderDownloadError(options.signal?.aborted ? 'aborted' : 'network', {
      cause: error,
    });
  }
}

const EMBEDDER_POLICY = 'Cross-Origin-Embedder-Policy';

/**
 * The kept copy carries the page's embedder policy: ONNX Runtime starts its thread workers from
 * the runtime file, and a cross-origin isolated page refuses a worker script without it.
 */
function keptCopy(blob: Blob, type: string): Response {
  return new Response(blob, {
    status: 200,
    headers: { 'Content-Type': type, [EMBEDDER_POLICY]: 'require-corp' },
  });
}

/** Gets the files not in the cache yet, with progress. Throws `ReaderDownloadError`. */
export async function downloadFileSet(
  set: ReaderFileSet,
  options: DownloadOptions,
  deps: ReaderDeps = {},
): Promise<void> {
  // eslint-disable-next-line no-restricted-globals -- reader model files from the same origin, not the server API
  const doFetch = deps.fetch ?? fetch;
  const total = fileSetBytes(set);
  const cache = await openCache(set.cacheName, deps);
  let done = 0;
  const report = () => options.onProgress?.(Math.min(1, done / total));
  report();
  for (const { url, pin: expected } of set.files) {
    const cached = await cache?.match(url);
    if (cached !== undefined) {
      // A copy kept before the page was cross-origin isolated gets the header added in place.
      if (cache !== undefined && !cached.headers.has(EMBEDDER_POLICY)) {
        await cache.put(
          url,
          keptCopy(await cached.blob(), cached.headers.get('Content-Type') ?? ''),
        );
      }
      done += expected.bytes;
      report();
      continue;
    }
    const { blob, type } = await fetchFile(url, options, doFetch, (n) => {
      done += n;
      report();
    });
    // A file with another hash is never kept: it would stay in the cache for the life of the version.
    if ((await sha256Hex(await blob.arrayBuffer())) !== expected.sha256) {
      throw new ReaderDownloadError('integrity');
    }
    // No room or no permission: the files still work from the browser's HTTP cache.
    await cache?.put(url, keptCopy(blob, type)).catch(() => undefined);
  }
  await pruneReaderCaches(set.cacheName, deps);
}
