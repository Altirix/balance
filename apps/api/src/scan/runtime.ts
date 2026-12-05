import {
  SCAN_MAX_OUTPUT_TOKENS,
  SCAN_MAX_PHOTOS,
  SCAN_MAX_RESPONSE_BYTES,
  scanModelJsonSchema,
  type ScanFailureReason,
  type ScanImageMime,
} from '@balance/schema';
import type { ScanRuntimeConfig } from './config';
import { SCAN_SYSTEM_PROMPT } from './prompt';

/** One image for the runtime. The bytes are held only while the job runs. */
export interface ScanImage {
  bytes: Uint8Array;
  mime: ScanImageMime;
}

/**
 * The port to the vision runtime (D20). One call sends the photos of one receipt, in order, with
 * the fixed instructions, and returns the text that the model wrote. It throws `ScanRuntimeError`
 * for a failure of the runtime, and rethrows an abort of `signal` as it is.
 */
export interface ScanRuntime {
  /** Most photos that one call takes. Left out: 1. The route refuses more before the job. */
  readonly maxPhotos?: number;
  infer(images: readonly ScanImage[], signal: AbortSignal): Promise<string>;
}

/**
 * A short operator detail of a failure, for the log only. A fixed word: never provider text,
 * never a key, never an answer. The client sees only the reason.
 */
export type ScanFailureDetail =
  | 'network'
  | 'auth'
  | 'forbidden'
  | 'rate_limited'
  | 'overloaded'
  | 'server'
  | 'request_refused'
  | 'request_timeout'
  | 'refusal'
  | 'max_tokens'
  | 'empty'
  | 'stop_reason'
  | 'photo_count';

/** A failure of the runtime. The message is the reason code only: it never holds runtime text. */
export class ScanRuntimeError extends Error {
  readonly reason: ScanFailureReason;
  readonly detail: ScanFailureDetail | null;
  constructor(reason: ScanFailureReason, detail: ScanFailureDetail | null = null) {
    super(reason);
    this.name = 'ScanRuntimeError';
    this.reason = reason;
    this.detail = detail;
  }
}

/** Options of `createOpenAiRuntime`. */
export interface OpenAiRuntimeOptions {
  config: Pick<ScanRuntimeConfig, 'baseUrl' | 'model' | 'apiKey' | 'responseFormat'> &
    Partial<Pick<ScanRuntimeConfig, 'maxPhotos'>>;
  /** The fetch function. Tests inject one. Default: the global `fetch`. */
  fetch?: typeof fetch;
  /** Most bytes read from the response. Default: `SCAN_MAX_RESPONSE_BYTES`. */
  maxResponseBytes?: number;
}

/** Status codes of a runtime that may not know `response_format` with a JSON schema. */
const FORMAT_REFUSED = new Set([400, 415, 422]);

/** Most bytes of an error body read to look for the name of the format field. */
const ERROR_BODY_BYTES = 4_096;

/** Words in an error body that say the runtime does not know the format field itself. */
const FORMAT_WORDS = /response_format|json_schema/i;

/** Text of the answer in a chat completions body, or null. */
function answerText(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const choices = (body as { choices?: unknown }).choices;
  if (!Array.isArray(choices)) return null;
  const message = (choices[0] as { message?: unknown } | undefined)?.message;
  if (typeof message !== 'object' || message === null) return null;
  const content = (message as { content?: unknown }).content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts = content.map((p: unknown) =>
      typeof p === 'object' && p !== null && typeof (p as { text?: unknown }).text === 'string'
        ? (p as { text: string }).text
        : '',
    );
    return parts.join('');
  }
  return null;
}

/** Reads a response body up to `max` bytes, then stops and cancels. */
export async function readText(response: Response, max: number): Promise<string> {
  const announced = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(announced) && announced > max) {
    await response.body?.cancel().catch(() => undefined);
    throw new ScanRuntimeError('response_too_large');
  }
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new ScanRuntimeError('response_too_large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Reads at most `ERROR_BODY_BYTES` of an error body and tells whether it names the format field.
 * The text is only tested here: it is never kept, logged, or put in an error.
 */
async function namesFormat(response: Response): Promise<boolean> {
  try {
    const text = await readText(response, ERROR_BODY_BYTES);
    return FORMAT_WORDS.test(text);
  } catch {
    // Too long or cut off: not a proof that the format is unknown.
    await response.body?.cancel().catch(() => undefined);
    return false;
  }
}

/**
 * Adapter for an OpenAI-compatible chat completions API with an image part. Ollama serves this at
 * `/v1/chat/completions`. The rules:
 * - The URL is the operator's `SCAN_RUNTIME_URL` plus a fixed path. No request data builds it.
 * - Redirects are refused (`redirect: 'error'`), so the runtime cannot send the image elsewhere.
 * - The response is read up to a byte cap and then cancelled.
 * - The instructions are the system message. The user message holds the image part and nothing
 *   else, so no text of ours sits next to the text on the receipt.
 * - It asks for JSON with a JSON schema `response_format`. A runtime that answers 400, 415, or
 *   422 gets the same call once more with no `response_format`, for that call only. The adapter
 *   remembers the switch for later calls only when the error body names `response_format` or
 *   `json_schema`: a runtime can also answer 400 for an image it cannot decode, and one hostile
 *   upload must not turn the format off for every later scan (M5 review, U3). The text of the answer
 *   is checked in any case (`parseModelOutput`).
 * - The image, the key, and the answer are never logged and never put in an error.
 */
export function createOpenAiRuntime(options: OpenAiRuntimeOptions): ScanRuntime {
  const { config } = options;
  const doFetch = options.fetch ?? globalThis.fetch;
  const maxResponseBytes = options.maxResponseBytes ?? SCAN_MAX_RESPONSE_BYTES;
  const url = `${config.baseUrl}/chat/completions`;
  const schema = scanModelJsonSchema();
  let formatUnsupported = config.responseFormat === 'none';

  async function call(
    images: readonly ScanImage[],
    withFormat: boolean,
    signal: AbortSignal,
  ): Promise<Response> {
    // One image part for each photo, in receipt order (top first).
    const parts = images.map((image) => ({
      type: 'image_url',
      image_url: {
        url: `data:${image.mime};base64,${Buffer.from(image.bytes).toString('base64')}`,
      },
    }));
    const body = {
      model: config.model,
      messages: [
        { role: 'system', content: SCAN_SYSTEM_PROMPT },
        { role: 'user', content: parts },
      ],
      temperature: 0,
      max_tokens: SCAN_MAX_OUTPUT_TOKENS,
      stream: false,
      ...(withFormat
        ? {
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'receipt', strict: true, schema },
            },
          }
        : {}),
    };
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (config.apiKey !== null) headers.authorization = `Bearer ${config.apiKey}`;
    try {
      return await doFetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        redirect: 'error',
        signal,
      });
    } catch (err) {
      if (signal.aborted) throw err;
      throw new ScanRuntimeError('runtime_unavailable', 'network');
    }
  }

  // The local runtime reads one photo unless the operator opted in to more. The route refuses
  // more than this before the job.
  const maxPhotos = Math.max(1, Math.min(config.maxPhotos ?? 1, SCAN_MAX_PHOTOS));
  return {
    maxPhotos,
    async infer(images, signal) {
      if (images.length < 1 || images.length > maxPhotos) {
        throw new ScanRuntimeError('internal', 'photo_count');
      }
      let response = await call(images, !formatUnsupported, signal);
      if (!formatUnsupported && FORMAT_REFUSED.has(response.status)) {
        if (await namesFormat(response)) formatUnsupported = true;
        response = await call(images, false, signal);
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new ScanRuntimeError('runtime_error');
      }
      let text: string;
      try {
        text = await readText(response, maxResponseBytes);
      } catch (err) {
        if (err instanceof ScanRuntimeError || signal.aborted) throw err;
        throw new ScanRuntimeError('runtime_unavailable');
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new ScanRuntimeError('bad_output');
      }
      const answer = answerText(parsed);
      if (answer === null) throw new ScanRuntimeError('bad_output');
      return answer;
    },
  };
}
