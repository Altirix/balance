import { isRecord } from '@balance/core';
import {
  SCAN_HOSTED_MAX_IMAGE_SIDE,
  SCAN_MAX_PHOTOS,
  scanModelJsonSchema,
  type ScanOcrLines,
} from '@balance/schema';
import type { LimitsConfig } from '../config';
import { readInt, type Get } from '../env';
import {
  checkApiKey,
  checkModel,
  jsonPostRuntime,
  readBaseUrl,
  readRequestSeconds,
  stripSchemaObject,
  type ScanHttpOptions,
} from './http';
import { SCAN_SYSTEM_PROMPT } from './prompt';
import {
  readerFromAnswers,
  ScanRuntimeError,
  type ScanConfig,
  type ScanImage,
  type ScanProvider,
  type ScanRuntime,
  type ScanSharedSettings,
} from './provider';

/*
 * The hosted Claude API as a scan provider (`SCAN_PROVIDER=anthropic`, D20). The photos leave the
 * operator's server and go to Anthropic (claude/06-privacy.md). The first entry of providers.ts.
 */

/** Default model. Operators change it with `SCAN_ANTHROPIC_MODEL`. */
const DEFAULT_SCAN_ANTHROPIC_MODEL = 'claude-haiku-5-5';

/** Where the photos go, in the words that the app shows members before they send. */
const ANTHROPIC_SENT_TO = "Anthropic's Claude API";

/** Fixed address of the API. Only `API_ENV=development` may change it, for tests. */
const ANTHROPIC_API_BASE_URL = 'https://api.anthropic.com';

/** Defaults and caps of the settings. */
const DEFAULT_SCAN_ANTHROPIC_MAX_TOKENS = 16_000;
const MIN_SCAN_ANTHROPIC_MAX_TOKENS = 1_024;
const MAX_SCAN_ANTHROPIC_MAX_TOKENS = 32_000;
const DEFAULT_SCAN_ANTHROPIC_TIMEOUT_SECONDS = 60;

/** The env keys of this provider. */
const ANTHROPIC_KEYS = [
  'ANTHROPIC_API_KEY',
  'SCAN_ANTHROPIC_MODEL',
  'SCAN_ANTHROPIC_MAX_TOKENS',
  'SCAN_ANTHROPIC_TIMEOUT_SECONDS',
  'SCAN_ANTHROPIC_BASE_URL',
] as const;

/** The settings of this provider. Holds the key: never log it. */
export interface AnthropicScanConfig extends ScanConfig {
  provider: 'anthropic';
  /** `ANTHROPIC_API_BASE_URL`, or the development override. No trailing slash. */
  baseUrl: string;
  /** `ANTHROPIC_API_KEY`. Never logged, never in an error, never returned to a client. */
  apiKey: string;
  /** Most tokens the model may write. */
  maxTokens: number;
  /** Most milliseconds for one HTTP request (each try). At most `timeoutMs`. */
  requestTimeoutMs: number;
}

/** API version header of the Messages API that this adapter was written for. */
export const ANTHROPIC_API_VERSION = '2026-10-21';

const ANTHROPIC_MESSAGES_PATH = '/v1/messages';

/**
 * The JSON Schema of the model output, without the length and range keywords that the provider's
 * structured output does not take. Those limits still hold: `parseModelOutput` checks the answer
 * with the full Zod schema, whatever the provider promised.
 */
export function anthropicOutputSchema(): Record<string, unknown> {
  return stripSchemaObject(scanModelJsonSchema());
}

export interface AnthropicRuntimeOptions extends ScanHttpOptions {
  config: Pick<
    AnthropicScanConfig,
    'baseUrl' | 'model' | 'apiKey' | 'maxTokens' | 'requestTimeoutMs' | 'responseFormat'
  >;
}

/** Text of the text blocks of a Messages API answer, with its stop reason. */
function readAnswer(body: unknown): { text: string; stopReason: unknown } | null {
  if (!isRecord(body) || !Array.isArray(body.content)) return null;
  const content: readonly unknown[] = body.content;
  let text = '';
  for (const block of content) {
    // Thinking blocks and any other kind are skipped: only the answer text is read.
    if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') {
      text += block.text;
    }
  }
  return { text, stopReason: body.stop_reason };
}

/**
 * Adapter for the hosted Claude Messages API (`POST {base}/v1/messages`). The rules:
 * - The base URL is `https://api.anthropic.com`. Only a development run may change it (config).
 *   No request data builds the URL. Redirects are refused, so the photos cannot be sent elsewhere.
 * - The key goes in the `x-api-key` header and nowhere else. It is never logged and never put in an
 *   error. An error holds a reason code and a fixed detail word only, never a provider body.
 * - The instructions are the system prompt. The user message holds the photos, in order, as
 *   base64 image blocks, then the app's OCR lines (when sent) as one text block of their JSON
 *   array, and nothing else: no text of ours sits next to the text of the receipt.
 * - With `SCAN_RESPONSE_FORMAT=json_schema` it asks for structured output with the schema of the
 *   model output. The answer is checked by `parseModelOutput` in any case.
 * - Retries, time limits, the byte cap, and refused redirects are those of `postWithRetry`.
 * - `stop_reason` `refusal` and an empty answer are `bad_output`. `max_tokens` (a cut answer) is
 *   `response_too_large`.
 */
export function createAnthropicRuntime(options: AnthropicRuntimeOptions): ScanRuntime {
  const { config } = options;
  // A typed config always has a key; this guards a config made by hand.
  if (!config.apiKey) {
    throw new Error('The hosted scan provider needs a key');
  }
  const key: string = config.apiKey;
  const url = `${config.baseUrl}${ANTHROPIC_MESSAGES_PATH}`;
  const schema = config.responseFormat === 'json_schema' ? anthropicOutputSchema() : null;

  function body(images: readonly ScanImage[], ocr: ScanOcrLines | null): string {
    return JSON.stringify({
      model: config.model,
      max_tokens: config.maxTokens,
      system: SCAN_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            ...images.map((image) => ({
              type: 'image',
              source: {
                type: 'base64',
                media_type: image.mime,
                data: Buffer.from(image.bytes).toString('base64'),
              },
            })),
            // The JSON array keeps the lines data: a line cannot close it or start a new block.
            ...(ocr === null ? [] : [{ type: 'text', text: JSON.stringify(ocr) }]),
          ],
        },
      ],
      ...(schema === null ? {} : { output_config: { format: { type: 'json_schema', schema } } }),
    });
  }

  /** The answer text of a parsed 2xx body. */
  function answerOf(parsed: unknown): string {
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

  return jsonPostRuntime(
    {
      url,
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': ANTHROPIC_API_VERSION,
      },
      requestTimeoutMs: config.requestTimeoutMs,
    },
    body,
    answerOf,
    options,
  );
}

/**
 * Reads the keys of this provider. The key is checked for its form only, and no problem text
 * holds it or any part of it.
 */
function configure(
  get: Get,
  shared: ScanSharedSettings,
  issues: string[],
): AnthropicScanConfig | null {
  const apiKey = get('ANTHROPIC_API_KEY');
  if (apiKey === undefined) {
    issues.push('ANTHROPIC_API_KEY is required when SCAN_PROVIDER is anthropic');
  } else {
    checkApiKey('ANTHROPIC_API_KEY', apiKey, issues);
  }

  const model = get('SCAN_ANTHROPIC_MODEL') ?? DEFAULT_SCAN_ANTHROPIC_MODEL;
  checkModel('SCAN_ANTHROPIC_MODEL', model, issues);

  const maxTokens = readInt(
    get,
    issues,
    'SCAN_ANTHROPIC_MAX_TOKENS',
    DEFAULT_SCAN_ANTHROPIC_MAX_TOKENS,
    MIN_SCAN_ANTHROPIC_MAX_TOKENS,
    MAX_SCAN_ANTHROPIC_MAX_TOKENS,
  );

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
      baseUrl = readBaseUrl('SCAN_ANTHROPIC_BASE_URL', override, issues);
    }
  }

  const requestSeconds = readRequestSeconds(
    get,
    'SCAN_ANTHROPIC_TIMEOUT_SECONDS',
    DEFAULT_SCAN_ANTHROPIC_TIMEOUT_SECONDS,
    shared.timeoutMs,
    issues,
  );

  if (
    apiKey === undefined ||
    baseUrl === null ||
    maxTokens === undefined ||
    requestSeconds === undefined ||
    issues.length > 0
  ) {
    return null;
  }
  return {
    provider: 'anthropic',
    sentTo: ANTHROPIC_SENT_TO,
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
 * Problems of the scan limits: the API takes no photo side above `SCAN_HOSTED_MAX_IMAGE_SIDE`.
 */
function limitIssues(limits: LimitsConfig['scan']): string[] {
  return limits.maxImageSide > SCAN_HOSTED_MAX_IMAGE_SIDE
    ? [
        `scan.maxImageSide must be at most ${SCAN_HOSTED_MAX_IMAGE_SIDE} when SCAN_PROVIDER is anthropic`,
      ]
    : [];
}

/** True for the config that `configure` above gave (the scan config keeps it whole). */
function isAnthropicConfig(config: ScanConfig): config is AnthropicScanConfig {
  return config.provider === 'anthropic' && 'apiKey' in config && 'maxTokens' in config;
}

const runtime = (config: ScanConfig): ScanRuntime => {
  if (!isAnthropicConfig(config)) throw new TypeError('Not an Anthropic scan config');
  return createAnthropicRuntime({ config });
};

export const anthropicProvider: ScanProvider = {
  id: 'anthropic',
  envKeys: ANTHROPIC_KEYS,
  modelKey: 'SCAN_ANTHROPIC_MODEL',
  configure,
  limitIssues,
  runtime,
  open: (config) => readerFromAnswers(runtime(config)),
};
