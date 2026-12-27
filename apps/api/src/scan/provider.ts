import { readResponseCapped } from '../http/capped-body';
import type {
  ScanDraft,
  ScanFailureReason,
  ScanImageMime,
  ScanOcrLines,
  ScanWarning,
} from '@balance/schema';
import type { LimitsConfig } from '../config';
import { buildDraft, parseModelOutput, readableNames } from './output';

// A server reader (D20, 02 Architecture 13.2): one module exporting a `ScanProvider`, listed in
// `SCAN_PROVIDER_REGISTRY` and chosen by `SCAN_PROVIDER`. The service knows only this interface.

/** Held only while the job runs. */
export interface ScanImage {
  bytes: Uint8Array;
  mime: ScanImageMime;
}

interface ScanReadOptions {
  baseCurrency: string;
  ocr?: ScanOcrLines | null;
}

interface ScanReadResult {
  draft: ScanDraft;
  warnings: ScanWarning[];
  itemLines?: number[][];
}

/** For the log only: a fixed word, never provider text, a key or an answer. */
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

/** The message is the reason code only. */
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

export const SCAN_RESPONSE_FORMATS = ['json_schema', 'none'] as const;

export interface ScanSharedSettings {
  /** One job, from the start of the run to the full answer. */
  timeoutMs: number;
  concurrency: number;
  queueLength: number;
  responseFormat: (typeof SCAN_RESPONSE_FORMATS)[number];
}

/** The shared settings and the chosen provider's own fields (a key: never log it). */
export interface ScanConfig extends ScanSharedSettings {
  provider: string;
  /** For the start log. Never a key. */
  model: string;
  /** Where the photos go on, in members' words. Null when the server reads them itself. */
  sentTo: string | null;
  maxPhotos: number;
}

export interface ScanReader {
  readonly maxPhotos: number;
  /** Throws `ScanRuntimeError`, and rethrows an abort of `signal` as it is. */
  read(
    images: readonly ScanImage[],
    options: ScanReadOptions,
    signal: AbortSignal,
  ): Promise<ScanReadResult>;
  /** A readable name for each printed one, or null where the model is not sure. */
  nameItems(names: readonly string[], signal: AbortSignal): Promise<(string | null)[]>;
}

export interface ScanProvider {
  /** The value of `SCAN_PROVIDER`, lower case. */
  readonly id: string;
  /** A key of another provider stops the start. */
  readonly envKeys: readonly string[];
  /** The env key of the model, for the eval. */
  readonly modelKey?: string;
  /** Null with every problem in `issues`. No problem text holds a secret or any part of one. */
  configure(
    get: (key: string) => string | undefined,
    shared: ScanSharedSettings,
    issues: string[],
  ): ScanConfig | null;
  limitIssues(limits: LimitsConfig['scan']): string[];
  open(config: ScanConfig): ScanReader;
  /** The model call alone, for the eval: the same prompt and output reader as `open`. */
  runtime?(config: ScanConfig): ScanRuntime;
}

/** Returns the text the model wrote for the photos of one receipt, in order. */
export interface ScanRuntime {
  readonly maxPhotos: number;
  infer(
    images: readonly ScanImage[],
    signal: AbortSignal,
    ocr?: ScanOcrLines | null,
  ): Promise<string>;
  /** The text the model wrote for a list of printed names, with no photo. */
  nameItems?(names: readonly string[], signal: AbortSignal): Promise<string>;
}

/** A reader for a model that writes the JSON of the scan schema; anything else is `bad_output`. */
export function readerFromAnswers(runtime: ScanRuntime): ScanReader {
  return {
    async nameItems(names, signal) {
      if (runtime.nameItems === undefined) throw new ScanRuntimeError('internal');
      const readable = readableNames(await runtime.nameItems(names, signal), names);
      if (readable === null) throw new ScanRuntimeError('bad_output');
      return readable;
    },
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

export async function readText(response: Response, max: number): Promise<string> {
  const bytes = await readResponseCapped(response, max);
  if (bytes === null) throw new ScanRuntimeError('response_too_large');
  return bytes.toString('utf8');
}
