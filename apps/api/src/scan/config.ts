import {
  SCAN_HOSTED_MAX_IMAGE_SIDE,
  SCAN_MAX_PHOTOS,
  SCAN_MAX_OUTPUT_TOKENS,
  SCAN_PROVIDERS,
  type ScanProvider,
} from '@balance/schema';
import type { LimitsConfig } from '../config';

/**
 * Settings of the scan runtime (D20), read from process env like the other API settings. The
 * runtime address is operator config only: no request can set or change it, so a request cannot
 * make the API call any address (no SSRF). The scan is OFF by default.
 *
 * Two providers, chosen by `SCAN_PROVIDER`:
 * - `ollama` (the default when `SCAN_RUNTIME_URL` is set): an OpenAI-compatible vision runtime on
 *   the operator's GPU, at `SCAN_RUNTIME_URL`.
 * - `anthropic`: the hosted Claude API. Needs `ANTHROPIC_API_KEY`. The photos then leave the
 *   operator's server (docs/06-privacy.md).
 */

/** Default model of the hosted provider. Operators change it with `SCAN_ANTHROPIC_MODEL`. */
export const DEFAULT_SCAN_ANTHROPIC_MODEL = 'claude-haiku-5-5';

/** Fixed address of the hosted provider. Only `API_ENV=development` may change it, for tests. */
export const ANTHROPIC_API_BASE_URL = 'https://api.anthropic.com';

/** Defaults and caps of the hosted provider settings. */
export const DEFAULT_SCAN_ANTHROPIC_MAX_TOKENS = 16_000;
export const MIN_SCAN_ANTHROPIC_MAX_TOKENS = 1_024;
export const MAX_SCAN_ANTHROPIC_MAX_TOKENS = 32_000;
export const DEFAULT_SCAN_ANTHROPIC_TIMEOUT_SECONDS = 60;

/** Most characters of a model name. */
const MAX_MODEL_LENGTH = 200;

/** Allowed values of `SCAN_RESPONSE_FORMAT`. */
export const SCAN_RESPONSE_FORMATS = ['json_schema', 'none'] as const;
/** How the adapter asks the runtime for JSON. */
export type ScanResponseFormat = (typeof SCAN_RESPONSE_FORMATS)[number];

/** Most characters of the hosted provider key. */
const MAX_API_KEY_LENGTH = 512;

/** Validated scan runtime settings. Holds the API key: never log it. */
export interface ScanRuntimeConfig {
  /** Who reads the photos. */
  provider: ScanProvider;
  /**
   * `ollama`: base URL of the OpenAI-compatible API, with `/v1`, no trailing slash.
   * `anthropic`: `ANTHROPIC_API_BASE_URL`, or the development override. No trailing slash.
   */
  baseUrl: string;
  /** Model name. Config only. */
  model: string;
  /**
   * `ollama`: optional key, sent as a Bearer token, null when the runtime has no auth.
   * `anthropic`: the required `ANTHROPIC_API_KEY`. Never logged, never in an error, never
   * returned to a client.
   */
  apiKey: string | null;
  /**
   * Most photos of one receipt that the runtime reads in one request. `ollama`:
   * `SCAN_LOCAL_MAX_PHOTOS`, 1 unless the operator opts in. `anthropic`: `SCAN_MAX_PHOTOS`. The
   * service also applies `scan.maxPhotos` of the limits.
   */
  maxPhotos: number;
  /** Most tokens the model may write. `ollama`: `SCAN_MAX_OUTPUT_TOKENS`. */
  maxTokens: number;
  /**
   * Most milliseconds for one HTTP request to the provider. At most `timeoutMs`. `ollama`: equal to
   * `timeoutMs`.
   */
  requestTimeoutMs: number;
  /** Most milliseconds for one inference, from the start of the run to the full answer. */
  timeoutMs: number;
  /** Inferences that run at once. Usually 1: one GPU. */
  concurrency: number;
  /** Jobs that may wait for a free place. A new scan over it gets 503 `scan_busy`. */
  queueLength: number;
  /** `json_schema` asks the runtime for structured output, `none` sends no `response_format`. */
  responseFormat: ScanResponseFormat;
}

/** Defaults of the optional keys. */
export const DEFAULT_SCAN_TIMEOUT_SECONDS = 90;
export const MAX_SCAN_TIMEOUT_SECONDS = 600;
export const DEFAULT_SCAN_CONCURRENCY = 1;
export const MAX_SCAN_CONCURRENCY = 8;
export const DEFAULT_SCAN_QUEUE_LENGTH = 8;
export const MAX_SCAN_QUEUE_LENGTH = 100;

/** Keys of the local runtime only. */
const OLLAMA_KEYS = [
  'SCAN_RUNTIME_URL',
  'SCAN_MODEL',
  'SCAN_API_KEY',
  'SCAN_LOCAL_MAX_PHOTOS',
] as const;

/** Default of `SCAN_LOCAL_MAX_PHOTOS`: small local models often read one image best. */
export const DEFAULT_SCAN_LOCAL_MAX_PHOTOS = 1;

/** Keys of the hosted provider only. */
const ANTHROPIC_KEYS = [
  'ANTHROPIC_API_KEY',
  'SCAN_ANTHROPIC_MODEL',
  'SCAN_ANTHROPIC_MAX_TOKENS',
  'SCAN_ANTHROPIC_TIMEOUT_SECONDS',
  'SCAN_ANTHROPIC_BASE_URL',
] as const;

/** Keys of both providers. */
const SHARED_KEYS = [
  'SCAN_TIMEOUT_SECONDS',
  'SCAN_CONCURRENCY',
  'SCAN_QUEUE_LENGTH',
  'SCAN_RESPONSE_FORMAT',
] as const;

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function integer(raw: string, min: number, max: number): number | undefined {
  if (!/^\d{1,9}$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= min && n <= max ? n : undefined;
}

/** The URL without a trailing slash, or null when it is not a plain http or https URL. */
function plainBaseUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  // No secret in the URL, and nothing that would change the path of the call.
  if (url.username !== '' || url.password !== '') return null;
  if (url.search !== '' || url.hash !== '') return null;
  return raw.replace(/\/+$/, '');
}

/** A plain model name: one line, no space, no control character. */
function plainName(raw: string): boolean {
  return raw.length <= MAX_MODEL_LENGTH && !hasControlChar(raw) && !/\s/.test(raw);
}

/** The settings that both providers share. */
function sharedSettings(
  get: (key: string) => string | undefined,
  issues: string[],
): Pick<ScanRuntimeConfig, 'timeoutMs' | 'concurrency' | 'queueLength' | 'responseFormat'> | null {
  const timeoutSeconds = integer(
    get('SCAN_TIMEOUT_SECONDS') ?? String(DEFAULT_SCAN_TIMEOUT_SECONDS),
    1,
    MAX_SCAN_TIMEOUT_SECONDS,
  );
  if (timeoutSeconds === undefined) {
    issues.push(`SCAN_TIMEOUT_SECONDS must be an integer from 1 to ${MAX_SCAN_TIMEOUT_SECONDS}`);
  }
  const concurrency = integer(
    get('SCAN_CONCURRENCY') ?? String(DEFAULT_SCAN_CONCURRENCY),
    1,
    MAX_SCAN_CONCURRENCY,
  );
  if (concurrency === undefined) {
    issues.push(`SCAN_CONCURRENCY must be an integer from 1 to ${MAX_SCAN_CONCURRENCY}`);
  }
  const queueLength = integer(
    get('SCAN_QUEUE_LENGTH') ?? String(DEFAULT_SCAN_QUEUE_LENGTH),
    0,
    MAX_SCAN_QUEUE_LENGTH,
  );
  if (queueLength === undefined) {
    issues.push(`SCAN_QUEUE_LENGTH must be an integer from 0 to ${MAX_SCAN_QUEUE_LENGTH}`);
  }
  const formatRaw = get('SCAN_RESPONSE_FORMAT') ?? 'json_schema';
  const responseFormat = SCAN_RESPONSE_FORMATS.find((f) => f === formatRaw);
  if (responseFormat === undefined) {
    issues.push(`SCAN_RESPONSE_FORMAT must be one of: ${SCAN_RESPONSE_FORMATS.join(', ')}`);
  }
  if (
    timeoutSeconds === undefined ||
    concurrency === undefined ||
    queueLength === undefined ||
    responseFormat === undefined
  ) {
    return null;
  }
  return { timeoutMs: timeoutSeconds * 1000, concurrency, queueLength, responseFormat };
}

/** Settings of the local runtime. */
function parseOllama(
  get: (key: string) => string | undefined,
  issues: string[],
): ScanRuntimeConfig | null {
  for (const key of ANTHROPIC_KEYS) {
    if (get(key) !== undefined) {
      issues.push(`${key} is set but SCAN_PROVIDER is not anthropic. Remove the key`);
    }
  }
  const url = get('SCAN_RUNTIME_URL');
  if (url === undefined) {
    issues.push('SCAN_RUNTIME_URL is required when SCAN_PROVIDER is ollama');
    return null;
  }
  const baseUrl = plainBaseUrl(url);
  if (baseUrl === null) {
    issues.push(
      'SCAN_RUNTIME_URL must be an http or https URL with no user, password, query, or fragment',
    );
  }
  const model = get('SCAN_MODEL');
  if (model === undefined) issues.push('SCAN_MODEL is required when SCAN_RUNTIME_URL is set');
  else if (model.length > MAX_MODEL_LENGTH || hasControlChar(model)) {
    issues.push(`SCAN_MODEL must be a plain name of at most ${MAX_MODEL_LENGTH} characters`);
  }
  const maxPhotos = integer(
    get('SCAN_LOCAL_MAX_PHOTOS') ?? String(DEFAULT_SCAN_LOCAL_MAX_PHOTOS),
    1,
    SCAN_MAX_PHOTOS,
  );
  if (maxPhotos === undefined) {
    issues.push(`SCAN_LOCAL_MAX_PHOTOS must be an integer from 1 to ${SCAN_MAX_PHOTOS}`);
  }
  const shared = sharedSettings(get, issues);
  if (
    baseUrl === null ||
    model === undefined ||
    maxPhotos === undefined ||
    shared === null ||
    issues.length > 0
  ) {
    return null;
  }
  return {
    provider: 'ollama',
    baseUrl,
    model,
    apiKey: get('SCAN_API_KEY') ?? null,
    maxPhotos,
    maxTokens: SCAN_MAX_OUTPUT_TOKENS,
    requestTimeoutMs: shared.timeoutMs,
    ...shared,
  };
}

/**
 * Settings of the hosted provider. The key is checked for its form only, and no problem text
 * holds it or any part of it.
 */
function parseAnthropic(
  get: (key: string) => string | undefined,
  issues: string[],
): ScanRuntimeConfig | null {
  for (const key of OLLAMA_KEYS) {
    if (get(key) !== undefined) {
      issues.push(`${key} is set but SCAN_PROVIDER is anthropic. Remove the key`);
    }
  }
  const apiKey = get('ANTHROPIC_API_KEY');
  if (apiKey === undefined) {
    issues.push('ANTHROPIC_API_KEY is required when SCAN_PROVIDER is anthropic');
  } else if (apiKey.length > MAX_API_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(apiKey)) {
    issues.push(
      `ANTHROPIC_API_KEY must be one line of at most ${MAX_API_KEY_LENGTH} printable characters ` +
        'with no space',
    );
  }

  const model = get('SCAN_ANTHROPIC_MODEL') ?? DEFAULT_SCAN_ANTHROPIC_MODEL;
  if (!plainName(model)) {
    issues.push(
      `SCAN_ANTHROPIC_MODEL must be a plain name of at most ${MAX_MODEL_LENGTH} characters`,
    );
  }

  const maxTokens = integer(
    get('SCAN_ANTHROPIC_MAX_TOKENS') ?? String(DEFAULT_SCAN_ANTHROPIC_MAX_TOKENS),
    MIN_SCAN_ANTHROPIC_MAX_TOKENS,
    MAX_SCAN_ANTHROPIC_MAX_TOKENS,
  );
  if (maxTokens === undefined) {
    issues.push(
      `SCAN_ANTHROPIC_MAX_TOKENS must be an integer from ${MIN_SCAN_ANTHROPIC_MAX_TOKENS} to ` +
        `${MAX_SCAN_ANTHROPIC_MAX_TOKENS}`,
    );
  }

  // The address is fixed. Only a development run may point it at a test server: in production a
  // changed address would send the key and the photos to another host.
  let baseUrl: string | null = ANTHROPIC_API_BASE_URL;
  const override = get('SCAN_ANTHROPIC_BASE_URL');
  if (override !== undefined) {
    const appEnv = (get('API_ENV') ?? 'production').toLowerCase();
    if (appEnv !== 'development') {
      issues.push('SCAN_ANTHROPIC_BASE_URL is for tests only and needs API_ENV=development');
      baseUrl = null;
    } else {
      baseUrl = plainBaseUrl(override);
      if (baseUrl === null) {
        issues.push(
          'SCAN_ANTHROPIC_BASE_URL must be an http or https URL with no user, password, query, ' +
            'or fragment',
        );
      }
    }
  }

  const shared = sharedSettings(get, issues);
  const jobSeconds = shared === null ? MAX_SCAN_TIMEOUT_SECONDS : shared.timeoutMs / 1000;
  const requestSeconds = integer(
    get('SCAN_ANTHROPIC_TIMEOUT_SECONDS') ??
      String(Math.min(DEFAULT_SCAN_ANTHROPIC_TIMEOUT_SECONDS, jobSeconds)),
    1,
    jobSeconds,
  );
  if (requestSeconds === undefined) {
    issues.push(
      `SCAN_ANTHROPIC_TIMEOUT_SECONDS must be an integer from 1 to SCAN_TIMEOUT_SECONDS (${jobSeconds})`,
    );
  }

  if (
    apiKey === undefined ||
    baseUrl === null ||
    maxTokens === undefined ||
    requestSeconds === undefined ||
    shared === null ||
    issues.length > 0
  ) {
    return null;
  }
  return {
    provider: 'anthropic',
    baseUrl,
    model,
    apiKey,
    maxPhotos: SCAN_MAX_PHOTOS,
    maxTokens,
    requestTimeoutMs: requestSeconds * 1000,
    ...shared,
  };
}

/**
 * Reads the scan settings. Returns null when the scan is off. Pushes every problem into
 * `issues`. A scan key that the chosen provider does not use is a problem too: it would be ignored
 * without a word, and a security setting must not be ignored silently.
 *
 * With no `SCAN_PROVIDER`, the scan is on with the local runtime when `SCAN_RUNTIME_URL` is set
 * and off otherwise, as before the provider choice existed.
 */
export function parseScanConfig(
  get: (key: string) => string | undefined,
  issues: string[],
): ScanRuntimeConfig | null {
  const providerRaw = get('SCAN_PROVIDER')?.toLowerCase();
  if (providerRaw === undefined) {
    if (get('SCAN_RUNTIME_URL') !== undefined) return parseOllama(get, issues);
    for (const key of [...OLLAMA_KEYS, ...ANTHROPIC_KEYS, ...SHARED_KEYS]) {
      if (get(key) !== undefined) {
        issues.push(
          `${key} is set but SCAN_RUNTIME_URL is not, and SCAN_PROVIDER is not set. Set one, or ` +
            'remove the key',
        );
      }
    }
    return null;
  }
  const provider = SCAN_PROVIDERS.find((p) => p === providerRaw);
  if (provider === undefined) {
    issues.push(`SCAN_PROVIDER must be one of: ${SCAN_PROVIDERS.join(', ')}`);
    return null;
  }
  return provider === 'anthropic' ? parseAnthropic(get, issues) : parseOllama(get, issues);
}

/**
 * Problems of the `scan` section of the limits for the chosen provider, checked at start next to
 * the env settings. The hosted provider takes no photo side above `SCAN_HOSTED_MAX_IMAGE_SIDE`,
 * and a photo budget below `maxPhotos` would refuse a full job for ever.
 */
export function scanLimitIssues(
  provider: ScanProvider,
  limits: Pick<
    LimitsConfig['scan'],
    'maxImageSide' | 'maxPhotos' | 'apiImagesPerIp' | 'apiImagesPerGroup'
  >,
): string[] {
  if (provider !== 'anthropic') return [];
  const issues: string[] = [];
  if (limits.maxImageSide > SCAN_HOSTED_MAX_IMAGE_SIDE) {
    issues.push(
      `scan.maxImageSide must be at most ${SCAN_HOSTED_MAX_IMAGE_SIDE} when SCAN_PROVIDER is anthropic`,
    );
  }
  for (const key of ['apiImagesPerIp', 'apiImagesPerGroup'] as const) {
    if (limits[key].max < limits.maxPhotos) {
      issues.push(`scan.${key}.max must be at least scan.maxPhotos (${limits.maxPhotos})`);
    }
  }
  return issues;
}
