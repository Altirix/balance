import {
  SCAN_BUSY_CODE,
  SCAN_IMAGE_DIMENSIONS_CODE,
  SCAN_QUOTA_CODE,
  SCAN_TOO_MANY_PHOTOS_CODE,
  type ScanFailureReason,
} from '@balance/schema';
import { ApiError } from '../../api/client';
import { ImageError } from '../attachments/image';

/** A device reading that stopped. Here, so the lazy reader module can throw it without a cycle. */
export class OcrError extends Error {
  constructor(
    /** Why a reading stopped. `load` and `memory` mean the reader cannot run on this device now. */
    readonly code: 'aborted' | 'timeout' | 'memory' | 'load' | 'failed',
    options?: ErrorOptions,
  ) {
    super(`ocr: ${code}`, options);
    this.name = 'OcrError';
  }
}

/**
 * Every kind of failure. Each has its own message in `en.scan.ts`, and each message ends with a
 * way forward (usually "Enter the items by hand").
 */
export const SCAN_FAILURE_KINDS = [
  'quota',
  'busy',
  'too_large',
  /** Several photos that do not fit the server limits together, even smaller. */
  'photos_too_large',
  'too_many_photos',
  'not_image',
  'timeout',
  'runtime_unavailable',
  'bad_output',
  'not_receipt',
  'offline',
  'unavailable',
  'access',
  'reader_download',
  'reader_offline',
  /** The reader cannot run on this device (no support, no load, no memory). */
  'reader_unavailable',
  'reader_no_text',
  'reader_timeout',
  /** Over `PDF_MAX_BYTES`. */
  'pdf_too_large',
  'pdf_too_many_pages',
  /** Asks for a password or is encrypted. */
  'pdf_locked',
  'pdf_damaged',
  /** No text and no picture to read. */
  'pdf_empty',
  /** A PDF with photos, or two PDFs. */
  'pdf_mixed',
  'unknown',
] as const;

export type ScanFailureKind = (typeof SCAN_FAILURE_KINDS)[number];

/** Why a scan did not give a draft. Only the server limits carry data. */
export type ScanFailure =
  | { kind: 'quota'; retryAfterSeconds: number | null; limit: number | null }
  | { kind: 'busy'; retryAfterSeconds: number | null }
  | { kind: Exclude<ScanFailureKind, 'quota' | 'busy'> };

/** The reason code of a failed server job. */
const REASON_FAILURES = {
  timeout: 'timeout',
  bad_output: 'bad_output',
  response_too_large: 'bad_output',
  runtime_unavailable: 'runtime_unavailable',
  runtime_error: 'runtime_unavailable',
  internal: 'runtime_unavailable',
} as const satisfies Record<ScanFailureReason, ScanFailureKind>;

/** The code of an image that the attachment pipeline refused. */
const IMAGE_FAILURES = {
  'too-large': 'too_large',
  dimensions: 'too_large',
  'output-too-large': 'too_large',
  'not-image': 'not_image',
  'decode-failed': 'not_image',
  'encode-failed': 'not_image',
  'metadata-left': 'not_image',
  unsupported: 'unknown',
  'pdf-too-large': 'too_large',
  'pdf-active': 'not_image',
  'pdf-locked': 'not_image',
  'pdf-damaged': 'not_image',
} as const satisfies Record<ImageError['code'], ScanFailureKind>;

/** By the error code of a refused call (`other` for any other code). */
type ByCode = { other: ScanFailureKind } & Partial<Record<string, ScanFailureKind>>;

/** The HTTP status of a refused call to the scan routes. Any other 5xx: the runtime is down. */
const STATUS_FAILURES: Partial<Record<number, ScanFailureKind | ByCode>> = {
  401: 'access',
  403: 'access',
  404: 'unavailable',
  408: 'timeout',
  413: 'too_large',
  415: 'not_image',
  422: {
    [SCAN_TOO_MANY_PHOTOS_CODE]: 'too_many_photos',
    [SCAN_IMAGE_DIMENSIONS_CODE]: 'too_large',
    other: 'not_image',
  },
  429: { [SCAN_QUOTA_CODE]: 'quota', other: 'busy' },
  503: { [SCAN_BUSY_CODE]: 'busy', other: 'runtime_unavailable' },
};

export function failureFromReason(reason: ScanFailureReason): ScanFailure {
  return { kind: REASON_FAILURES[reason] };
}

export function failureFromImageError(error: ImageError): ScanFailure {
  return { kind: IMAGE_FAILURES[error.code] };
}

function statusKind(error: ApiError): ScanFailureKind {
  const entry = STATUS_FAILURES[error.status];
  if (entry === undefined) return error.status >= 500 ? 'runtime_unavailable' : 'unknown';
  if (typeof entry === 'string') return entry;
  return entry[error.code] ?? entry.other;
}

/**
 * The failure of a refused or lost call to the scan routes. `limit` is the scans a group may make
 * in a day (from the status answer), for the quota text.
 */
export function failureFromApiError(error: unknown, limit: number | null = null): ScanFailure {
  if (error instanceof ImageError) return failureFromImageError(error);
  if (!(error instanceof ApiError) || error.kind === 'response') return { kind: 'unknown' };
  if (error.kind === 'network') return { kind: 'offline' };
  if (error.isGroupDeleted || error.isPinRequired) return { kind: 'access' };
  const kind = statusKind(error);
  const retryAfterSeconds = error.retryAfterSeconds;
  if (kind === 'quota') return { kind, retryAfterSeconds, limit };
  if (kind === 'busy') return { kind, retryAfterSeconds };
  return { kind };
}
