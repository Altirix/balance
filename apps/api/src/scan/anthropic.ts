import { isRecord } from '@balance/core';
import {
  SCAN_HOSTED_MAX_IMAGE_SIDE,
  SCAN_MAX_PHOTOS,
  scanModelJsonSchema,
  type ScanOcrLines,
} from '@balance/schema';
import type { Get } from '../env';
import {
  checkApiKey,
  checkModel,
  hostedProvider,
  jsonPostRuntime,
  readBaseUrl,
  readHostedLimits,
  stripSchemaObject,
  type ScanHttpOptions,
} from './http';
import { SCAN_SYSTEM_PROMPT } from './prompt';
import {
  ScanRuntimeError,
  type ScanConfig,
  type ScanImage,
  type ScanRuntime,
  type ScanSharedSettings,
} from './provider';

// The hosted Claude API (`SCAN_PROVIDER=anthropic`, D20): the photos leave the operator's server.

const DEFAULT_SCAN_ANTHROPIC_MODEL = 'claude-haiku-5-5';
const ANTHROPIC_SENT_TO = "Anthropic's Claude API";
const ANTHROPIC_API_BASE_URL = 'https://api.anthropic.com';
export const ANTHROPIC_API_VERSION = '2026-10-21';

/** Holds the key: never log it. */
export interface AnthropicScanConfig extends ScanConfig {
  provider: 'anthropic';
  baseUrl: string;
  apiKey: string;
  maxTokens: number;
  /** Each try. At most `timeoutMs`. */
  requestTimeoutMs: number;
}

export function anthropicOutputSchema(): Record<string, unknown> {
  return stripSchemaObject(scanModelJsonSchema());
}

export interface AnthropicRuntimeOptions extends ScanHttpOptions {
  config: Pick<
    AnthropicScanConfig,
    'baseUrl' | 'model' | 'apiKey' | 'maxTokens' | 'requestTimeoutMs' | 'responseFormat'
  >;
}

/**
 * `POST {base}/v1/messages`. The key goes in `x-api-key` only. The rules are the system prompt;
 * the user message holds the photos, then the OCR lines as one JSON text block, nothing of ours.
 * `refusal`, another stop reason, or an empty answer is `bad_output`; `max_tokens` is
 * `response_too_large`.
 */
export function createAnthropicRuntime(options: AnthropicRuntimeOptions): ScanRuntime {
  const { config } = options;
  // A typed config always has a key; this guards a config made by hand.
  if (!config.apiKey) throw new Error('The hosted scan provider needs a key');
  const schema = config.responseFormat === 'json_schema' ? anthropicOutputSchema() : null;

  const body = (images: readonly ScanImage[], ocr: ScanOcrLines | null): string =>
    JSON.stringify({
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

  const answerOf = (parsed: unknown): string => {
    if (!isRecord(parsed) || !Array.isArray(parsed.content)) {
      throw new ScanRuntimeError('bad_output', 'empty');
    }
    const blocks: readonly unknown[] = parsed.content;
    // Only text blocks: thinking and any other kind are skipped.
    let text = '';
    for (const block of blocks) {
      if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') {
        text += block.text;
      }
    }
    const stop = parsed.stop_reason;
    if (stop === 'refusal') throw new ScanRuntimeError('bad_output', 'refusal');
    if (stop === 'max_tokens') throw new ScanRuntimeError('response_too_large', 'max_tokens');
    if (stop !== 'end_turn' && stop !== 'stop_sequence') {
      throw new ScanRuntimeError('bad_output', 'stop_reason');
    }
    if (text.trim() === '') throw new ScanRuntimeError('bad_output', 'empty');
    return text;
  };

  return jsonPostRuntime(
    {
      url: `${config.baseUrl}/v1/messages`,
      headers: {
        'content-type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': ANTHROPIC_API_VERSION,
      },
      requestTimeoutMs: config.requestTimeoutMs,
    },
    body,
    answerOf,
    options,
  );
}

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
  // In production another address would send the key and the photos to another host.
  let baseUrl: string | null = ANTHROPIC_API_BASE_URL;
  const override = get('SCAN_ANTHROPIC_BASE_URL');
  if (override !== undefined) {
    if ((get('API_ENV') ?? 'production').toLowerCase() !== 'development') {
      issues.push('SCAN_ANTHROPIC_BASE_URL is for tests only and needs API_ENV=development');
      baseUrl = null;
    } else {
      baseUrl = readBaseUrl('SCAN_ANTHROPIC_BASE_URL', override, issues);
    }
  }
  const limits = readHostedLimits(get, 'SCAN_ANTHROPIC', shared.timeoutMs, issues);
  if (apiKey === undefined || baseUrl === null || limits === null || issues.length > 0) {
    return null;
  }
  return {
    provider: 'anthropic',
    sentTo: ANTHROPIC_SENT_TO,
    baseUrl,
    model,
    apiKey,
    maxPhotos: SCAN_MAX_PHOTOS,
    ...limits,
    ...shared,
  };
}

export const anthropicProvider = hostedProvider<AnthropicScanConfig>({
  id: 'anthropic',
  envKeys: [
    'ANTHROPIC_API_KEY',
    'SCAN_ANTHROPIC_MODEL',
    'SCAN_ANTHROPIC_MAX_TOKENS',
    'SCAN_ANTHROPIC_TIMEOUT_SECONDS',
    'SCAN_ANTHROPIC_BASE_URL',
  ],
  modelKey: 'SCAN_ANTHROPIC_MODEL',
  configure,
  limitIssues: (limits) =>
    limits.maxImageSide > SCAN_HOSTED_MAX_IMAGE_SIDE
      ? [
          `scan.maxImageSide must be at most ${SCAN_HOSTED_MAX_IMAGE_SIDE} when SCAN_PROVIDER is anthropic`,
        ]
      : [],
  create: (config) => createAnthropicRuntime({ config }),
});
