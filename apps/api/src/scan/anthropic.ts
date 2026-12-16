import { SCAN_MAX_PHOTOS, SCAN_MAX_RESPONSE_BYTES, scanModelJsonSchema } from '@balance/schema';
import type { ScanRuntimeConfig } from './config';
import { SCAN_SYSTEM_PROMPT } from './prompt';
import {
  readText,
  ScanRuntimeError,
  type ScanFailureDetail,
  type ScanImage,
  type ScanRuntime,
} from './runtime';

/** API version header of the Messages API that this adapter was written for. */
export const ANTHROPIC_API_VERSION = '2026-10-21';

/** Path of the Messages API under the base URL. */
export const ANTHROPIC_MESSAGES_PATH = '/v1/messages';

/** Wait before the one retry when the provider sends no usable `retry-after`. */
export const ANTHROPIC_RETRY_BASE_MS = 1_000;

/** Longest `retry-after` that the adapter waits for. A longer one fails the job at once. */
export const ANTHROPIC_MAX_RETRY_WAIT_MS = 10_000;

/** Status codes that get the one retry: rate limit, server errors, and overloaded (529). */
function retryable(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

/** Keywords of the JSON Schema that the structured output of the provider does not take. */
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

/**
 * The JSON Schema of the model output, without the length and range keywords that the provider's
 * structured output does not take. Those limits still hold: `parseModelOutput` checks the answer
 * with the full Zod schema, whatever the provider promised.
 */
export function anthropicOutputSchema(): Record<string, unknown> {
  return stripSchema(scanModelJsonSchema()) as Record<string, unknown>;
}

/** Options of `createAnthropicRuntime`. */
export interface AnthropicRuntimeOptions {
  config: Pick<
    ScanRuntimeConfig,
    'baseUrl' | 'model' | 'apiKey' | 'maxTokens' | 'requestTimeoutMs' | 'responseFormat'
  >;
  /** The fetch function. Tests inject one. Default: the global `fetch`. */
  fetch?: typeof fetch;
  /** Most bytes read from the response. Default: `SCAN_MAX_RESPONSE_BYTES`. */
  maxResponseBytes?: number;
  /** Waits `ms`, or rejects when `signal` aborts. Tests inject one. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** A number from 0 to 1 for the jitter of the retry wait. Tests inject one. */
  random?: () => number;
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

/** Text of the text blocks of a Messages API answer, with its stop reason. */
function readAnswer(body: unknown): { text: string; stopReason: unknown } | null {
  if (typeof body !== 'object' || body === null) return null;
  const content = (body as { content?: unknown }).content;
  if (!Array.isArray(content)) return null;
  let text = '';
  for (const block of content as unknown[]) {
    if (typeof block !== 'object' || block === null) continue;
    const b = block as { type?: unknown; text?: unknown };
    // Thinking blocks and any other kind are skipped: only the answer text is read.
    if (b.type === 'text' && typeof b.text === 'string') text += b.text;
  }
  return { text, stopReason: (body as { stop_reason?: unknown }).stop_reason };
}

/**
 * Adapter for the hosted Claude Messages API (`POST {base}/v1/messages`). The rules:
 * - The base URL is `https://api.anthropic.com`. Only a development run may change it (config).
 *   No request data builds the URL. Redirects are refused, so the photos cannot be sent elsewhere.
 * - The key goes in the `x-api-key` header and nowhere else. It is never logged and never put in an
 *   error. An error holds a reason code and a fixed detail word only, never a provider body.
 * - The instructions are the system prompt. The user message holds the photos, in order, as
 *   base64 image blocks, and nothing else: no text of ours sits next to the text of the receipt.
 * - With `SCAN_RESPONSE_FORMAT=json_schema` it asks for structured output with the schema of the
 *   model output. The answer is checked by `parseModelOutput` in any case.
 * - 429, 5xx, and 529 (overloaded) get at most one retry, after `retry-after` (at most 10 s) or a
 *   short wait with jitter. Any other 4xx gets none.
 * - Each try, from the request to the end of the answer, has its own time limit
 *   (`requestTimeoutMs`). The job's signal aborts it at once.
 * - The answer is read up to a byte cap. `stop_reason` `refusal` and an empty answer are
 *   `bad_output`. `max_tokens` (a cut answer) is `response_too_large`.
 */
export function createAnthropicRuntime(options: AnthropicRuntimeOptions): ScanRuntime {
  const { config } = options;
  if (config.apiKey === null || config.apiKey === '') {
    throw new Error('The hosted scan provider needs a key');
  }
  const key: string = config.apiKey;
  const doFetch = options.fetch ?? globalThis.fetch;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const maxResponseBytes = options.maxResponseBytes ?? SCAN_MAX_RESPONSE_BYTES;
  const url = `${config.baseUrl}${ANTHROPIC_MESSAGES_PATH}`;
  const schema = config.responseFormat === 'json_schema' ? anthropicOutputSchema() : null;

  function body(images: readonly ScanImage[]): string {
    return JSON.stringify({
      model: config.model,
      max_tokens: config.maxTokens,
      system: SCAN_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: images.map((image) => ({
            type: 'image',
            source: {
              type: 'base64',
              media_type: image.mime,
              data: Buffer.from(image.bytes).toString('base64'),
            },
          })),
        },
      ],
      ...(schema === null ? {} : { output_config: { format: { type: 'json_schema', schema } } }),
    });
  }

  /** What one try got: the status, the `retry-after` header, and the body of a 200 only. */
  interface Outcome {
    status: number;
    retryAfter: string | null;
    text: string | null;
  }

  /**
   * One try, from the request to the end of the body, under `requestTimeoutMs`. Throws a reason
   * for a network failure or the time limit. The job's abort is rethrown as it is. The body of an
   * error status is not read: it is cancelled, so no provider text is kept.
   */
  async function attempt(payload: string, signal: AbortSignal): Promise<Outcome> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, config.requestTimeoutMs);
    const onAbort = (): void => controller.abort(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await doFetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': ANTHROPIC_API_VERSION,
        },
        body: payload,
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

  /** The answer text of a 200 body. */
  function answerOf(text: string): string {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new ScanRuntimeError('bad_output', 'empty');
    }
    const answer = readAnswer(parsed);
    if (answer === null) throw new ScanRuntimeError('bad_output', 'empty');
    if (answer.stopReason === 'refusal') throw new ScanRuntimeError('bad_output', 'refusal');
    if (answer.stopReason === 'max_tokens') {
      throw new ScanRuntimeError('response_too_large', 'max_tokens');
    }
    if (answer.stopReason !== 'end_turn' && answer.stopReason !== 'stop_sequence') {
      throw new ScanRuntimeError('bad_output', 'stop_reason');
    }
    if (answer.text.trim() === '') throw new ScanRuntimeError('bad_output', 'empty');
    return answer.text;
  }

  return {
    maxPhotos: SCAN_MAX_PHOTOS,
    async infer(images, signal) {
      if (images.length < 1 || images.length > SCAN_MAX_PHOTOS) {
        throw new ScanRuntimeError('internal', 'photo_count');
      }
      const payload = body(images);
      let outcome = await attempt(payload, signal);
      if (retryable(outcome.status)) {
        const announced = retryAfterMs(outcome.retryAfter);
        if (announced !== null && announced > ANTHROPIC_MAX_RETRY_WAIT_MS) {
          throw new ScanRuntimeError('runtime_unavailable', statusDetail(outcome.status));
        }
        const wait = announced ?? Math.round(ANTHROPIC_RETRY_BASE_MS * (1 + random() / 2));
        await sleep(wait, signal);
        outcome = await attempt(payload, signal);
      }
      if (outcome.text === null) {
        throw new ScanRuntimeError(
          retryable(outcome.status) ? 'runtime_unavailable' : 'runtime_error',
          statusDetail(outcome.status),
        );
      }
      return answerOf(outcome.text);
    },
  };
}
