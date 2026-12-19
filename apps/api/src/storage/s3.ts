import { canonicalQuery, EMPTY_PAYLOAD_SHA256, sha256Hex, signRequest } from './sigv4';
import { assertSafeKey, assertSafePrefix } from './keys';
import { StorageError, type ObjectInfo, type ObjectStorage, type StoredObject } from './types';

/** Settings of the S3 compatible adapter. The secret key is never logged or put in an error. */
export interface S3Options {
  /** Base URL of the store, for example `http://minio:9000`. Path style: `<endpoint>/<bucket>/<key>`. */
  endpoint: string;
  bucket: string;
  region: string;
  accessKey: string;
  secretKey: string;
  fetch?: typeof fetch;
  now?: () => Date;
  /**
   * Most milliseconds for one request, until the response headers arrive. Default 30 seconds. For
   * all calls but `get` it also covers the body. The body of `get` has no timer (S11).
   */
  timeoutMs?: number;
}

/** The S3 adapter, with the one extra call that makes the bucket at start. */
export interface S3Storage extends ObjectStorage {
  /** Creates the bucket when it does not exist yet. Safe to call at every start. */
  ensureBucket(): Promise<void>;
}

/** Most keys per list page, and most deletes at once. */
const LIST_PAGE = 1000;
const DELETE_PARALLEL = 8;

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** The text without its closing slashes. A loop, not `/\/+$/`: that pattern backtracks on long runs of slashes. */
function trimTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === '/') end -= 1;
  return text.slice(0, end);
}

/**
 * S3 compatible object storage over `fetch`, signed with SigV4 (`sigv4.ts`). Works with MinIO
 * and AWS S3 in path style. No dependency. Errors carry the HTTP status only, never a URL, a key,
 * a response body, or a credential.
 */
/**
 * The bytes as a view on a plain ArrayBuffer, which every fetch typing takes as a body (the DOM
 * types of the e2e harness refuse a view that may be on a SharedArrayBuffer). No copy when the
 * bytes already are on one.
 */
function arrayBufferView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);
}

export function createS3Storage(options: S3Options): S3Storage {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.timeoutMs ?? 30_000;
  const base = trimTrailingSlashes(options.endpoint);

  /**
   * Sends one signed request. The timeout covers the time until the response headers arrive.
   * With `streamBody` the timer is cleared then (S11): the body of a download is read by the
   * client at its own pace, and the client abort ends it. Without it the timeout also covers the
   * body, which the caller reads at once (a list page, an error body).
   */
  async function send(
    method: string,
    key: string | null,
    query: URLSearchParams | null,
    body: Uint8Array | null,
    extra: Record<string, string> = {},
    streamBody = false,
  ): Promise<Response> {
    const path = key === null ? options.bucket : `${options.bucket}/${key}`;
    const url = new URL(`${base}/${path}`);
    if (query !== null) url.search = canonicalQuery(query);
    const payloadHash = body === null ? EMPTY_PAYLOAD_SHA256 : sha256Hex(body);
    const headers = signRequest({
      method,
      url,
      headers: extra,
      payloadHash,
      accessKey: options.accessKey,
      secretKey: options.secretKey,
      region: options.region,
      date: now(),
    });
    // `host` is set by fetch from the URL. It was signed, so it is the same value.
    delete headers.host;
    // Only a streamed body gets a timer that can be cleared. The others keep the whole-request
    // timeout of `AbortSignal.timeout`.
    const controller = streamBody ? new AbortController() : null;
    const timer = controller === null ? null : setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await doFetch(url, {
        method,
        headers,
        body: body === null ? undefined : arrayBufferView(body),
        signal: controller?.signal ?? AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      });
    } catch {
      throw new StorageError('Object store is not reachable');
    } finally {
      // The headers are in (or the request failed): the body of a download has no timer.
      if (timer !== null) clearTimeout(timer);
    }
  }

  async function fail(res: Response): Promise<never> {
    await res.body?.cancel().catch(() => undefined);
    throw new StorageError('Object store refused the request', res.status);
  }

  async function discard(res: Response): Promise<void> {
    await res.body?.cancel().catch(() => undefined);
  }

  function info(res: Response): ObjectInfo {
    const bytes = Number(res.headers.get('content-length'));
    return {
      bytes: Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : 0,
      contentType: res.headers.get('content-type') ?? 'application/octet-stream',
    };
  }

  async function listKeys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | null = null;
    for (;;) {
      const q = new URLSearchParams({
        'list-type': '2',
        prefix,
        'max-keys': String(LIST_PAGE),
      });
      if (token !== null) q.set('continuation-token', token);
      const res = await send('GET', null, q, null);
      if (!res.ok) return fail(res);
      const xml = await res.text();
      const before = keys.length;
      for (const m of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) keys.push(decodeXml(m[1] ?? ''));
      if (!/<IsTruncated>true<\/IsTruncated>/.test(xml)) return keys;
      const next = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml);
      if (next?.[1] === undefined) return keys;
      const nextToken = decodeXml(next[1]);
      // A store that sends an empty page or the same token again would keep this loop (and a
      // group delete) running for ever.
      if (keys.length === before || nextToken === token) {
        throw new StorageError('Object store sent a list that does not end');
      }
      token = nextToken;
    }
  }

  return {
    async ensureBucket() {
      const res = await send('PUT', null, null, null);
      // 409 means the bucket exists already (owned by us, or by the account that made it).
      if (res.ok || res.status === 409) return discard(res);
      return fail(res);
    },
    async put(key, body, contentType) {
      assertSafeKey(key);
      const res = await send('PUT', key, null, body, { 'content-type': contentType });
      if (!res.ok) return fail(res);
      await discard(res);
    },
    async get(key): Promise<StoredObject | null> {
      assertSafeKey(key);
      const res = await send('GET', key, null, null, {}, true);
      if (res.status === 404) {
        await discard(res);
        return null;
      }
      if (!res.ok || res.body === null) return fail(res);
      return { ...info(res), body: res.body };
    },
    async head(key): Promise<ObjectInfo | null> {
      assertSafeKey(key);
      const res = await send('HEAD', key, null, null);
      if (res.status === 404) return null;
      if (!res.ok) return fail(res);
      return info(res);
    },
    async delete(key) {
      assertSafeKey(key);
      const res = await send('DELETE', key, null, null);
      if (res.ok || res.status === 404) return discard(res);
      return fail(res);
    },
    async deleteByPrefix(prefix) {
      assertSafePrefix(prefix);
      // Only keys that are safe and under the prefix are deleted, whatever the store listed.
      const keys = (await listKeys(prefix)).filter((k) => k.startsWith(prefix));
      let deleted = 0;
      for (let i = 0; i < keys.length; i += DELETE_PARALLEL) {
        const batch = keys.slice(i, i + DELETE_PARALLEL);
        await Promise.all(
          batch.map(async (k) => {
            assertSafeKey(k);
            const res = await send('DELETE', k, null, null);
            if (!res.ok && res.status !== 404) return fail(res);
            await discard(res);
            deleted += 1;
          }),
        );
      }
      return deleted;
    },
  };
}
