import { isRecord } from '@balance/core';
import {
  SCAN_MAX_PHOTOS,
  SCAN_SENT_TO_MAX_LENGTH,
  scanModelJsonSchema,
  ScanSentTo,
  type ScanOcrLines,
} from '@balance/schema';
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
 * Any endpoint that speaks the OpenAI Chat Completions API with image input
 * (`SCAN_PROVIDER=openai-compatible`): a gateway such as Bifrost or LiteLLM, a router such as
 * OpenRouter, a local server such as Ollama or vLLM, or OpenAI itself. The operator sets the
 * address, the model, and the words that tell members where the photos go.
 *
 * Not every endpoint, or every model behind one, takes image input or `response_format` with a
 * JSON schema. Measure each endpoint and model with the eval before members use it
 * (docs/guide/developer-guide.md, "Adding a receipt reader").
 */

/** Defaults and caps of the settings, as those of the Claude API provider. */
const DEFAULT_MAX_TOKENS = 16_000;
const MIN_MAX_TOKENS = 1_024;
const MAX_MAX_TOKENS = 32_000;
const DEFAULT_TIMEOUT_SECONDS = 60;

/** The env keys of this provider. */
const OPENAI_KEYS = [
  'SCAN_OPENAI_BASE_URL',
  'SCAN_OPENAI_API_KEY',
  'SCAN_OPENAI_MODEL',
  'SCAN_OPENAI_SENT_TO',
  'SCAN_OPENAI_MAX_TOKENS',
  'SCAN_OPENAI_TIMEOUT_SECONDS',
] as const;

/** The settings of this provider. Holds the key: never log it. */
interface OpenAiCompatibleScanConfig extends ScanConfig {
  provider: 'openai-compatible';
  /** `SCAN_OPENAI_BASE_URL`, the part before `/chat/completions`. No trailing slash. */
  baseUrl: string;
  /** `SCAN_OPENAI_API_KEY`, sent as a bearer token. Null for an endpoint that takes none. */
  apiKey: string | null;
  maxTokens: number;
  /** Most milliseconds for one HTTP request (each try). At most `timeoutMs`. */
  requestTimeoutMs: number;
}

const CHAT_COMPLETIONS_PATH = '/chat/completions';

export interface OpenAiCompatibleRuntimeOptions extends ScanHttpOptions {
  config: Pick<
    OpenAiCompatibleScanConfig,
    'baseUrl' | 'model' | 'apiKey' | 'maxTokens' | 'requestTimeoutMs' | 'responseFormat'
  >;
}

/** The text of the first choice of a Chat Completions answer, with its finish reason. */
function readChoice(
  body: unknown,
): { text: string; finishReason: unknown; refusal: boolean } | null {
  if (!isRecord(body) || !Array.isArray(body.choices)) return null;
  const choices: readonly unknown[] = body.choices;
  const choice = choices[0];
  if (!isRecord(choice)) return null;
  const message = choice.message;
  if (!isRecord(message)) return null;
  let text = '';
  if (typeof message.content === 'string') {
    text = message.content;
  } else if (Array.isArray(message.content)) {
    // Some endpoints send the answer as parts: only the text parts are read.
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
 * Adapter for `POST {base}/chat/completions`. The rules:
 * - The base URL is the operator's, read once at start. No request data builds the URL.
 * - The key, when set, goes in the `authorization` header as a bearer token and nowhere else.
 * - The instructions are the system message. The user message holds the photos, in order, as
 *   base64 data URLs, then the app's OCR lines (when sent) as one text part of their JSON array.
 * - With `SCAN_RESPONSE_FORMAT=json_schema` it asks for `response_format` `json_schema`, not
 *   strict: the schema has optional fields. The answer is checked by `parseModelOutput` in any case.
 * - Retries, time limits, the byte cap, and refused redirects are those of `postWithRetry`.
 * - A refusal, `finish_reason` `content_filter`, and an empty answer are `bad_output`.
 *   `finish_reason` `length` (a cut answer) is `response_too_large`.
 */
export function createOpenAiCompatibleRuntime(
  options: OpenAiCompatibleRuntimeOptions,
): ScanRuntime {
  const { config } = options;
  const url = `${config.baseUrl}${CHAT_COMPLETIONS_PATH}`;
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
            // The JSON array keeps the lines data: a line cannot close it or start a new part.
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

/**
 * Reads the keys of this provider. The key is checked for its form only, and no problem text
 * holds it or any part of it.
 */
function configure(
  get: Get,
  shared: ScanSharedSettings,
  issues: string[],
): OpenAiCompatibleScanConfig | null {
  // The address is the operator's: http is allowed for a gateway on the operator's own network.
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

  const maxTokens = readInt(
    get,
    issues,
    'SCAN_OPENAI_MAX_TOKENS',
    DEFAULT_MAX_TOKENS,
    MIN_MAX_TOKENS,
    MAX_MAX_TOKENS,
  );

  const requestSeconds = readRequestSeconds(
    get,
    'SCAN_OPENAI_TIMEOUT_SECONDS',
    DEFAULT_TIMEOUT_SECONDS,
    shared.timeoutMs,
    issues,
  );

  if (
    baseUrl === null ||
    model === undefined ||
    sentTo === undefined ||
    maxTokens === undefined ||
    requestSeconds === undefined ||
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
    maxTokens,
    requestTimeoutMs: requestSeconds * 1000,
    ...shared,
  };
}

/** True for the config that `configure` above gave (the scan config keeps it whole). */
function isOpenAiCompatibleConfig(config: ScanConfig): config is OpenAiCompatibleScanConfig {
  return config.provider === 'openai-compatible' && 'apiKey' in config && 'maxTokens' in config;
}

const runtime = (config: ScanConfig): ScanRuntime => {
  if (!isOpenAiCompatibleConfig(config)) throw new TypeError('Not an OpenAI-compatible config');
  return createOpenAiCompatibleRuntime({ config });
};

export const openAiCompatibleProvider: ScanProvider = {
  id: 'openai-compatible',
  envKeys: OPENAI_KEYS,
  modelKey: 'SCAN_OPENAI_MODEL',
  configure,
  // The endpoint's own photo limits are unknown here: the operator sets `scan.maxImageSide`.
  limitIssues: () => [],
  runtime,
  open: (config) => readerFromAnswers(runtime(config)),
};
