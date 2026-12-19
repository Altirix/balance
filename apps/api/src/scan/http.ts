import { isRecord } from '@balance/core';
import { SCAN_MAX_PHOTOS, SCAN_MAX_RESPONSE_BYTES, type ScanOcrLines } from '@balance/schema';
import { isPlainUrl, parseInteger, type Get } from '../env';
import {
  readText,
  ScanRuntimeError,
  type ScanFailureDetail,
  type ScanImage,
  type ScanRuntime,
} from './provider';

/*
 * The HTTP call that every hosted scan provider makes: one POST of a JSON body to a fixed address,
 * with one retry on a busy or failing provider. The provider modules build the body and read the
 * answer; this file holds the rules that keep the photos and the key safe on the way.
 */

/** Wait before the one retry when the provider sends no usable `retry-after`. */
const RETRY_BASE_MS = 1_000;

/** Longest `retry-after` that a provider may ask for. A longer one fails the job at once. */
const MAX_RETRY_WAIT_MS = 10_000;

/** Status codes that get the one retry: rate limit, server errors, and overloaded (529). */
function retryable(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

/** Milliseconds of a `retry-after` header in whole seconds, or null. */
function retryAfterMs(header: string | null): number | null {
  if (header === null || !/^\d{1,6}$/.test(header.trim())) return null;
  return Number(header.trim()) * 1000;
}

/** Operator detail of a failed status. */
function statusDetail(status: number): ScanFailureDetail {
  if (status === 401) return 'auth';
  if (status === 403) return 'forbidden';
  if (status === 429) return 'rate_limited';
  if (status === 529) return 'overloaded';
  if (status >= 500) return 'server';
  return 'request_refused';
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** What tests inject into a hosted provider. Each has a default for production. */
export interface ScanHttpOptions {
  /** The fetch function. Default: the global `fetch`. */
  fetch?: typeof fetch;
  /** Most bytes read from the response. Default: `SCAN_MAX_RESPONSE_BYTES`. */
  maxResponseBytes?: number;
  /** Waits `ms`, or rejects when `signal` aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** A number from 0 to 1 for the jitter of the retry wait. */
  random?: () => number;
}

/** One POST of a provider: the fixed address, its headers (with the key), and the body. */
export interface ScanPost {
  url: string;
  headers: Record<string, string>;
  body: string;
  /** Most milliseconds for one try, from the request to the end of the answer. */
  requestTimeoutMs: number;
}

/** What one try got: the status, the `retry-after` header, and the body of a 2xx only. */
interface Outcome {
  status: number;
  retryAfter: string | null;
  text: string | null;
}

/**
 * Sends `post` and returns the body of the 2xx answer. The rules:
 * - Redirects are refused, so the photos cannot be sent on to another address.
 * - The body of an error status is never read: it is cancelled, so no provider text is kept. An
 *   error holds a reason code and a fixed detail word only, never a header value or the key.
 * - 429, 5xx, and 529 (overloaded) get at most one retry, after `retry-after` (at most 10 s) or a
 *   short wait with jitter. Any other 4xx gets none.
 * - Each try has its own time limit (`requestTimeoutMs`). The job's signal aborts it at once and
 *   is rethrown as it is.
 * - The answer is read up to a byte cap.
 */
async function postWithRetry(
  post: ScanPost,
  signal: AbortSignal,
  options: ScanHttpOptions = {},
): Promise<string> {
  const doFetch = options.fetch ?? globalThis.fetch;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const maxResponseBytes = options.maxResponseBytes ?? SCAN_MAX_RESPONSE_BYTES;

  async function attempt(): Promise<Outcome> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, post.requestTimeoutMs);
    const onAbort = (): void => controller.abort(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await doFetch(post.url, {
        method: 'POST',
        headers: post.headers,
        body: post.body,
        redirect: 'error',
        signal: controller.signal,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return {
          status: response.status,
          retryAfter: response.headers.get('retry-after'),
          text: null,
        };
      }
      const text = await readText(response, maxResponseBytes);
      return { status: response.status, retryAfter: null, text };
    } catch (err) {
      if (signal.aborted) throw err;
      if (err instanceof ScanRuntimeError) throw err;
      if (timedOut) throw new ScanRuntimeError('timeout', 'request_timeout');
      throw new ScanRuntimeError('runtime_unavailable', 'network');
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  }

  let outcome = await attempt();
  if (retryable(outcome.status)) {
    const announced = retryAfterMs(outcome.retryAfter);
    if (announced !== null && announced > MAX_RETRY_WAIT_MS) {
      throw new ScanRuntimeError('runtime_unavailable', statusDetail(outcome.status));
    }
    await sleep(announced ?? Math.round(RETRY_BASE_MS * (1 + random() / 2)), signal);
    outcome = await attempt();
  }
  if (outcome.text === null) {
    throw new ScanRuntimeError(
      retryable(outcome.status) ? 'runtime_unavailable' : 'runtime_error',
      statusDetail(outcome.status),
    );
  }
  return outcome.text;
}

/**
 * The runtime of a hosted provider: one JSON POST for each job (`postWithRetry`), with the body
 * that `body` builds from the photos, and the answer text that `answer` reads from the parsed
 * 2xx body. A body that is not JSON is `bad_output`.
 */
export function jsonPostRuntime(
  post: Omit<ScanPost, 'body'>,
  body: (images: readonly ScanImage[], ocr: ScanOcrLines | null) => string,
  answer: (parsed: unknown) => string,
  options: ScanHttpOptions,
): ScanRuntime {
  return {
    maxPhotos: SCAN_MAX_PHOTOS,
    async infer(images, signal, ocr = null) {
      if (images.length < 1 || images.length > SCAN_MAX_PHOTOS) {
        throw new ScanRuntimeError('internal', 'photo_count');
      }
      const text = await postWithRetry({ ...post, body: body(images, ocr) }, signal, options);
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new ScanRuntimeError('bad_output', 'empty');
      }
      return answer(parsed);
    },
  };
}

/** Keywords of the JSON Schema that the structured output of hosted providers does not take. */
const UNSUPPORTED_SCHEMA_KEYS = new Set([
  '$schema',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'pattern',
]);

/**
 * A JSON Schema without the length and range keywords that structured output of hosted providers
 * does not take. Those limits still hold: `parseModelOutput` checks the answer with the full Zod
 * schema, whatever the provider promised.
 */
export function stripSchemaObject(
  value: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out = stripSchema(value);
  return isRecord(out) ? { ...out } : {};
}

function stripSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSchema);
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    if (UNSUPPORTED_SCHEMA_KEYS.has(key)) continue;
    out[key] = stripSchema(v);
  }
  return out;
}

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Most characters of a model name and of a key. */
const MAX_MODEL_LENGTH = 200;
const MAX_API_KEY_LENGTH = 512;

/** Checks the form of a key. No problem text holds the key or any part of it. */
export function checkApiKey(name: string, key: string, issues: string[]): void {
  if (key.length > MAX_API_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(key)) {
    issues.push(
      `${name} must be one line of at most ${MAX_API_KEY_LENGTH} printable characters with no space`,
    );
  }
}

/** Checks the form of a model name. */
export function checkModel(name: string, model: string, issues: string[]): void {
  if (model.length > MAX_MODEL_LENGTH || hasControlChar(model) || /\s/.test(model)) {
    issues.push(`${name} must be a plain name of at most ${MAX_MODEL_LENGTH} characters`);
  }
}

/** A provider base URL without its closing slashes, or null with a problem that names `name`. */
export function readBaseUrl(name: string, raw: string, issues: string[]): string | null {
  if (isPlainUrl(raw, true)) return raw.replace(/\/+$/, '');
  issues.push(`${name} must be an http or https URL with no user, password, query, or fragment`);
  return null;
}

/** Seconds of one provider request: 1 to the job limit, by default `fallback` or that limit. */
export function readRequestSeconds(
  get: Get,
  name: string,
  fallback: number,
  jobTimeoutMs: number,
  issues: string[],
): number | undefined {
  const jobSeconds = jobTimeoutMs / 1000;
  const seconds = parseInteger(get(name) ?? String(Math.min(fallback, jobSeconds)), 1, jobSeconds);
  if (seconds === undefined) {
    issues.push(`${name} must be an integer from 1 to SCAN_TIMEOUT_SECONDS (${jobSeconds})`);
  }
  return seconds;
}
