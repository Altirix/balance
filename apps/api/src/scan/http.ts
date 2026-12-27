import { isRecord } from '@balance/core';
import {
  SCAN_MAX_PHOTOS,
  SCAN_MAX_RESPONSE_BYTES,
  scanModelJsonSchema,
  scanNamesJsonSchema,
} from '@balance/schema';
import { isPlainUrl, parseInteger, readInt, type Get } from '../env';
import { SCAN_NAMES_SYSTEM_PROMPT, SCAN_SYSTEM_PROMPT } from './prompt';
import {
  readerFromAnswers,
  readText,
  ScanRuntimeError,
  type ScanConfig,
  type ScanFailureDetail,
  type ScanImage,
  type ScanProvider,
  type ScanRuntime,
  type ScanSharedSettings,
} from './provider';

// The one POST of every hosted provider, with the rules that keep the photos and the key safe.

const RETRY_BASE_MS = 1_000;
/** A longer `retry-after` fails the job at once. */
const MAX_RETRY_WAIT_MS = 10_000;

function retryable(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function retryAfterMs(header: string | null): number | null {
  if (header === null || !/^\d{1,6}$/.test(header.trim())) return null;
  return Number(header.trim()) * 1000;
}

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

/** What tests inject into a hosted provider. */
export interface ScanHttpOptions {
  fetch?: typeof fetch;
  maxResponseBytes?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
}

interface ScanPost {
  url: string;
  headers: Record<string, string>;
  body: string;
  /** Each try, from the request to the end of the answer. */
  requestTimeoutMs: number;
}

/** The body of a 2xx only. */
interface Outcome {
  status: number;
  retryAfter: string | null;
  text: string | null;
}

/**
 * Redirects are refused, so the photos cannot go elsewhere. An error body is cancelled unread, and
 * an error holds a reason code and a fixed detail word only. 429 and 5xx get one retry. The answer
 * is read up to a byte cap.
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

/** One question to the model: its fixed rules, the shape of the answer, and the data. */
export interface ScanAsk {
  system: string;
  /** For the endpoints that name the shape. */
  name: string;
  schema: Record<string, unknown>;
  images: readonly ScanImage[];
  /** The JSON array keeps the lines data: a line cannot close it or start a new block. */
  lines: readonly string[] | null;
}

/** One JSON POST a question; `answer` reads the text from the parsed 2xx body. */
export function jsonPostRuntime(
  post: Omit<ScanPost, 'body'>,
  body: (ask: ScanAsk) => string,
  answer: (parsed: unknown) => string,
  options: ScanHttpOptions,
): ScanRuntime {
  const send = async (ask: ScanAsk, signal: AbortSignal) => {
    const text = await postWithRetry({ ...post, body: body(ask) }, signal, options);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new ScanRuntimeError('bad_output', 'empty');
    }
    return answer(parsed);
  };
  return {
    maxPhotos: SCAN_MAX_PHOTOS,
    async infer(images, signal, ocr = null) {
      if (images.length < 1 || images.length > SCAN_MAX_PHOTOS) {
        throw new ScanRuntimeError('internal', 'photo_count');
      }
      return send({ ...RECEIPT_ASK, images, lines: ocr }, signal);
    },
    nameItems: (names, signal) => send({ ...NAMES_ASK, images: [], lines: names }, signal),
  };
}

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

/** Without the keywords structured output does not take: `parseModelOutput` still checks them. */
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

const RECEIPT_ASK = {
  system: SCAN_SYSTEM_PROMPT,
  name: 'receipt',
  schema: stripSchemaObject(scanModelJsonSchema()),
};
const NAMES_ASK = {
  system: SCAN_NAMES_SYSTEM_PROMPT,
  name: 'names',
  schema: stripSchemaObject(scanNamesJsonSchema()),
};

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

const MAX_MODEL_LENGTH = 200;
const MAX_API_KEY_LENGTH = 512;

/** No problem text holds the key or any part of it. */
export function checkApiKey(name: string, key: string, issues: string[]): void {
  if (key.length > MAX_API_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(key)) {
    issues.push(
      `${name} must be one line of at most ${MAX_API_KEY_LENGTH} printable characters with no space`,
    );
  }
}

export function checkModel(name: string, model: string, issues: string[]): void {
  if (model.length > MAX_MODEL_LENGTH || hasControlChar(model) || /\s/.test(model)) {
    issues.push(`${name} must be a plain name of at most ${MAX_MODEL_LENGTH} characters`);
  }
}

export function readBaseUrl(name: string, raw: string, issues: string[]): string | null {
  if (isPlainUrl(raw, true)) return raw.replace(/\/+$/, '');
  issues.push(`${name} must be an http or https URL with no user, password, query, or fragment`);
  return null;
}

/**
 * `<prefix>_MAX_TOKENS` (1024 to 32000, default 16000) and `<prefix>_TIMEOUT_SECONDS` (1 to the
 * job limit, default 60 or that limit) of a hosted provider.
 */
export function readHostedLimits(
  get: Get,
  prefix: string,
  jobTimeoutMs: number,
  issues: string[],
): { maxTokens: number; requestTimeoutMs: number } | null {
  const maxTokens = readInt(get, issues, `${prefix}_MAX_TOKENS`, 16_000, 1_024, 32_000);
  const name = `${prefix}_TIMEOUT_SECONDS`;
  const jobSeconds = jobTimeoutMs / 1000;
  const seconds = parseInteger(get(name) ?? String(Math.min(60, jobSeconds)), 1, jobSeconds);
  if (seconds === undefined) {
    issues.push(`${name} must be an integer from 1 to SCAN_TIMEOUT_SECONDS (${jobSeconds})`);
  }
  if (maxTokens === undefined || seconds === undefined) return null;
  return { maxTokens, requestTimeoutMs: seconds * 1000 };
}

/** A provider whose config `configure` made with a key and a token cap, opened by `create`. */
export function hostedProvider<C extends ScanConfig>(
  provider: Omit<ScanProvider, 'open' | 'runtime' | 'configure'> & {
    configure: (get: Get, shared: ScanSharedSettings, issues: string[]) => C | null;
    create: (config: C) => ScanRuntime;
  },
): ScanProvider {
  const { create, ...rest } = provider;
  const mine = (config: ScanConfig): config is C =>
    config.provider === rest.id && 'apiKey' in config && 'maxTokens' in config;
  const runtime = (config: ScanConfig): ScanRuntime => {
    if (!mine(config)) throw new TypeError(`Not a ${rest.id} scan config`);
    return create(config);
  };
  return { ...rest, runtime, open: (config) => readerFromAnswers(runtime(config)) };
}
