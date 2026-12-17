import type {
  ScanDraft,
  ScanFailureReason,
  ScanImageMime,
  ScanOcrLines,
  ScanWarning,
} from '@balance/schema';
import type { LimitsConfig } from '../config';
import { buildDraft, parseModelOutput } from './output';

/*
 * The interface of a server reader (D20, 02 Architecture 13.2). A provider is one module that
 * exports a `ScanProvider`, listed once in `providers.ts`, and chosen by `SCAN_PROVIDER`. The scan
 * service uses only this interface: it never knows which provider reads the photos.
 */

/** One photo for the provider. The bytes are held only while the job runs. */
export interface ScanImage {
  bytes: Uint8Array;
  mime: ScanImageMime;
}

/** What a provider needs to make a draft: the group currency sets the decimal places. */
interface ScanReadOptions {
  baseCurrency: string;
  /** The OCR lines of the app's own reading, sent with the photos. Null when none. */
  ocr?: ScanOcrLines | null;
}

/** The structured receipt result of one job. The service checks it with `ScanJobResponse`. */
interface ScanReadResult {
  draft: ScanDraft;
  warnings: ScanWarning[];
  /** With OCR lines: for each draft item, the OCR line numbers it came from. */
  itemLines?: number[][];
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

/** A failure of the provider. The message is the reason code only: it never holds provider text. */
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

/** Allowed values of `SCAN_RESPONSE_FORMAT`. */
export const SCAN_RESPONSE_FORMATS = ['json_schema', 'none'] as const;
/** How a provider asks its model for JSON. */
type ScanResponseFormat = (typeof SCAN_RESPONSE_FORMATS)[number];

/** The settings of every provider, read by the scan config from the shared keys. */
export interface ScanSharedSettings {
  /** Most milliseconds for one job, from the start of the run to the full answer. */
  timeoutMs: number;
  concurrency: number;
  /** Jobs that may wait for a free place. A new scan over it gets 503 `scan_busy`. */
  queueLength: number;
  /** `json_schema` asks the model for structured output, `none` does not. */
  responseFormat: ScanResponseFormat;
}

/**
 * Validated scan settings: the shared ones and those of the chosen provider. A provider adds its
 * own fields (such as a key: never log it).
 */
export interface ScanConfig extends ScanSharedSettings {
  provider: string;
  /** The model or service name, for the start log. Never a key. */
  model: string;
  /**
   * Where the photos go on to, in words the app shows members before they send, such as
   * "Anthropic's Claude API". Null when the server reads them itself.
   */
  sentTo: string | null;
  /** Most photos of one receipt that the provider reads in one job (1 to `SCAN_MAX_PHOTOS`). */
  maxPhotos: number;
}

/** A started provider: it reads the photos of one receipt into a draft. */
export interface ScanReader {
  readonly maxPhotos: number;
  /**
   * Reads the photos of one receipt, in order from the top. Throws `ScanRuntimeError` for a
   * failure of the provider, and rethrows an abort of `signal` as it is.
   */
  read(
    images: readonly ScanImage[],
    options: ScanReadOptions,
    signal: AbortSignal,
  ): Promise<ScanReadResult>;
}

/** A server provider module: one file, one line in `providers.ts`. */
export interface ScanProvider {
  /** The value of `SCAN_PROVIDER`, lower case. */
  readonly id: string;
  /** The env keys of this provider only. A key of another provider stops the start. */
  readonly envKeys: readonly string[];
  /** The env key of the model, one of `envKeys`, if a key sets it. The eval compares models. */
  readonly modelKey?: string;
  /**
   * Reads and checks the keys of this provider. Returns the config, or null and pushes every
   * problem into `issues`. No problem text holds a secret or any part of one.
   */
  configure(
    get: (key: string) => string | undefined,
    shared: ScanSharedSettings,
    issues: string[],
  ): ScanConfig | null;
  /** Problems of the `scan` limits for this provider, checked at start. */
  limitIssues(limits: LimitsConfig['scan']): string[];
  /** Makes the reader from the config that `configure` of this provider gave. */
  open(config: ScanConfig): ScanReader;
  /**
   * The model call alone, for a provider whose model writes the JSON of the scan schema. The eval
   * scores it with the same prompt and output reader as `open`.
   */
  runtime?(config: ScanConfig): ScanRuntime;
}

/**
 * A model behind a provider: one call sends the photos of one receipt, in order, with the fixed
 * instructions, and returns the text that the model wrote. It throws `ScanRuntimeError` for a
 * failure, and rethrows an abort of `signal` as it is.
 */
export interface ScanRuntime {
  readonly maxPhotos: number;
  infer(
    images: readonly ScanImage[],
    signal: AbortSignal,
    ocr?: ScanOcrLines | null,
  ): Promise<string>;
}

/**
 * A reader for a provider whose model writes the JSON of the scan schema (`scanModelJsonSchema`):
 * the answer is parsed and checked (`parseModelOutput`) and made a draft (`buildDraft`). An
 * answer that does not pass is `bad_output`.
 */
export function readerFromAnswers(runtime: ScanRuntime): ScanReader {
  return {
    maxPhotos: runtime.maxPhotos,
    async read(images, options, signal) {
      const ocr = options.ocr ?? null;
      const output = parseModelOutput(await runtime.infer(images, signal, ocr));
      const built =
        output === null ? null : buildDraft(output, options.baseCurrency, ocr?.length ?? 0);
      if (built === null) throw new ScanRuntimeError('bad_output');
      return built;
    },
  };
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
