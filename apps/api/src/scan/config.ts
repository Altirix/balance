/**
 * Settings of the scan runtime (M5-01, D20), read from `config/scan.env` as process env, like the
 * other API settings. The base URL is operator config only: no request can set or change it, so a
 * request cannot make the API call any address (no SSRF). The scan is OFF when `SCAN_RUNTIME_URL`
 * is not set. There is no default runtime and no third party default.
 */

/** Most characters of a model name. */
const MAX_MODEL_LENGTH = 200;

/** Allowed values of `SCAN_RESPONSE_FORMAT`. */
export const SCAN_RESPONSE_FORMATS = ['json_schema', 'none'] as const;
/** How the adapter asks the runtime for JSON. */
export type ScanResponseFormat = (typeof SCAN_RESPONSE_FORMATS)[number];

/** Validated scan runtime settings. Holds the optional API key: never log it. */
export interface ScanRuntimeConfig {
  /** Base URL of the OpenAI-compatible API, with `/v1`, no trailing slash. */
  baseUrl: string;
  /** Model name that the runtime serves. Config only. */
  model: string;
  /** Optional key for the runtime. Sent as a Bearer token. Null when the runtime has no auth. */
  apiKey: string | null;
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

const SCAN_KEYS = [
  'SCAN_MODEL',
  'SCAN_API_KEY',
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

/**
 * Reads the scan settings. Returns null when the scan is off (`SCAN_RUNTIME_URL` not set). Pushes
 * every problem into `issues`. A scan key with no URL is a problem too: it would be ignored
 * without a word, and a security setting must not be ignored silently.
 */
export function parseScanConfig(
  get: (key: string) => string | undefined,
  issues: string[],
): ScanRuntimeConfig | null {
  const url = get('SCAN_RUNTIME_URL');
  if (url === undefined) {
    for (const key of SCAN_KEYS) {
      if (get(key) !== undefined) {
        issues.push(`${key} is set but SCAN_RUNTIME_URL is not. Set the URL, or remove the key`);
      }
    }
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
    baseUrl === null ||
    model === undefined ||
    timeoutSeconds === undefined ||
    concurrency === undefined ||
    queueLength === undefined ||
    responseFormat === undefined ||
    issues.length > 0
  ) {
    return null;
  }
  return {
    baseUrl,
    model,
    apiKey: get('SCAN_API_KEY') ?? null,
    timeoutMs: timeoutSeconds * 1000,
    concurrency,
    queueLength,
    responseFormat,
  };
}
