import { isRecord } from '@balance/core';
import {
  SCAN_MAX_PHOTOS,
  SCAN_SENT_TO_MAX_LENGTH,
  scanModelJsonSchema,
  ScanSentTo,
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

// Any endpoint of the OpenAI Chat Completions API with image input (`SCAN_PROVIDER=openai-compatible`):
// a gateway, a router, a local server, or OpenAI. Measure each endpoint and model with the eval
// before members use it (developer guide, "Adding a receipt reader").

/** Holds the key: never log it. */
interface OpenAiCompatibleScanConfig extends ScanConfig {
  provider: 'openai-compatible';
  /** The part before `/chat/completions`. */
  baseUrl: string;
  /** A bearer token; null for an endpoint that takes none. */
  apiKey: string | null;
  maxTokens: number;
  requestTimeoutMs: number;
}

export interface OpenAiCompatibleRuntimeOptions extends ScanHttpOptions {
  config: Pick<
    OpenAiCompatibleScanConfig,
    'baseUrl' | 'model' | 'apiKey' | 'maxTokens' | 'requestTimeoutMs' | 'responseFormat'
  >;
}

/** The first choice's text (only text parts of a parted answer), finish reason and refusal. */
function readChoice(
  body: unknown,
): { text: string; finishReason: unknown; refusal: boolean } | null {
  if (!isRecord(body) || !Array.isArray(body.choices)) return null;
  const choices: readonly unknown[] = body.choices;
  const choice = choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) return null;
  const { message } = choice;
  let text = '';
  if (typeof message.content === 'string') {
    text = message.content;
  } else if (Array.isArray(message.content)) {
    const parts: readonly unknown[] = message.content;
    for (const part of parts) {
      if (isRecord(part) && part.type === 'text' && typeof part.text === 'string')
        text += part.text;
    }
  }
  const refusal = typeof message.refusal === 'string' && message.refusal !== '';
  return { text, finishReason: choice.finish_reason, refusal };
}

/**
 * `POST {base}/chat/completions`, the key as a bearer token only. `response_format` is not strict:
 * the schema has optional fields. A refusal, `content_filter`, another finish reason or an empty
 * answer is `bad_output`; `length` is `response_too_large`.
 */
export function createOpenAiCompatibleRuntime(
  options: OpenAiCompatibleRuntimeOptions,
): ScanRuntime {
  const { config } = options;
  const url = `${config.baseUrl}/chat/completions`;
  const schema =
    config.responseFormat === 'json_schema' ? stripSchemaObject(scanModelJsonSchema()) : null;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (config.apiKey !== null) headers.authorization = `Bearer ${config.apiKey}`;

  function body(images: readonly ScanImage[], ocr: ScanOcrLines | null): string {
    return JSON.stringify({
      model: config.model,
      max_tokens: config.maxTokens,
      messages: [
        { role: 'system', content: SCAN_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            ...images.map((image) => ({
              type: 'image_url',
              image_url: {
                url: `data:${image.mime};base64,${Buffer.from(image.bytes).toString('base64')}`,
              },
            })),
            // The JSON array keeps the lines data.
            ...(ocr === null ? [] : [{ type: 'text', text: JSON.stringify(ocr) }]),
          ],
        },
      ],
      ...(schema === null
        ? {}
        : { response_format: { type: 'json_schema', json_schema: { name: 'receipt', schema } } }),
    });
  }

  function answerOf(parsed: unknown): string {
    const choice = readChoice(parsed);
    if (choice === null) throw new ScanRuntimeError('bad_output', 'empty');
    if (choice.refusal || choice.finishReason === 'content_filter') {
      throw new ScanRuntimeError('bad_output', 'refusal');
    }
    if (choice.finishReason === 'length') {
      throw new ScanRuntimeError('response_too_large', 'max_tokens');
    }
    if (choice.finishReason !== 'stop') throw new ScanRuntimeError('bad_output', 'stop_reason');
    if (choice.text.trim() === '') throw new ScanRuntimeError('bad_output', 'empty');
    return choice.text;
  }

  return jsonPostRuntime(
    { url, headers, requestTimeoutMs: config.requestTimeoutMs },
    body,
    answerOf,
    options,
  );
}

function configure(
  get: Get,
  shared: ScanSharedSettings,
  issues: string[],
): OpenAiCompatibleScanConfig | null {
  // The operator's address: http is allowed for a gateway on the operator's own network.
  const rawUrl = get('SCAN_OPENAI_BASE_URL');
  let baseUrl: string | null = null;
  if (rawUrl === undefined) {
    issues.push('SCAN_OPENAI_BASE_URL is required when SCAN_PROVIDER is openai-compatible');
  } else {
    baseUrl = readBaseUrl('SCAN_OPENAI_BASE_URL', rawUrl, issues);
  }
  const apiKey = get('SCAN_OPENAI_API_KEY') ?? null;
  if (apiKey !== null) checkApiKey('SCAN_OPENAI_API_KEY', apiKey, issues);
  const model = get('SCAN_OPENAI_MODEL');
  if (model === undefined) {
    issues.push('SCAN_OPENAI_MODEL is required when SCAN_PROVIDER is openai-compatible');
  } else {
    checkModel('SCAN_OPENAI_MODEL', model, issues);
  }
  // Members are told where their photos go before they send them: the operator must say it.
  const sentTo = get('SCAN_OPENAI_SENT_TO')?.trim();
  if (sentTo === undefined) {
    issues.push(
      'SCAN_OPENAI_SENT_TO is required when SCAN_PROVIDER is openai-compatible: name where the ' +
        'photos go, such as OpenRouter',
    );
  } else if (!ScanSentTo.safeParse(sentTo).success) {
    issues.push(
      `SCAN_OPENAI_SENT_TO must be one line of at most ${SCAN_SENT_TO_MAX_LENGTH} characters`,
    );
  }
  const limits = readHostedLimits(get, 'SCAN_OPENAI', shared.timeoutMs, issues);
  if (
    baseUrl === null ||
    model === undefined ||
    sentTo === undefined ||
    limits === null ||
    issues.length > 0
  ) {
    return null;
  }
  return {
    provider: 'openai-compatible',
    baseUrl,
    model,
    apiKey,
    sentTo,
    maxPhotos: SCAN_MAX_PHOTOS,
    ...limits,
    ...shared,
  };
}

export const openAiCompatibleProvider = hostedProvider<OpenAiCompatibleScanConfig>({
  id: 'openai-compatible',
  envKeys: [
    'SCAN_OPENAI_BASE_URL',
    'SCAN_OPENAI_API_KEY',
    'SCAN_OPENAI_MODEL',
    'SCAN_OPENAI_SENT_TO',
    'SCAN_OPENAI_MAX_TOKENS',
    'SCAN_OPENAI_TIMEOUT_SECONDS',
  ],
  modelKey: 'SCAN_OPENAI_MODEL',
  configure,
  // The endpoint's own photo limits are unknown here: the operator sets `scan.maxImageSide`.
  limitIssues: () => [],
  create: (config) => createOpenAiCompatibleRuntime({ config }),
});
