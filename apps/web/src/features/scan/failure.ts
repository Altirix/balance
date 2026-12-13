import {
  SCAN_BUSY_CODE,
  SCAN_IMAGE_DIMENSIONS_CODE,
  SCAN_QUOTA_CODE,
  SCAN_TOO_MANY_PHOTOS_CODE,
  type ScanFailureReason,
} from '@balance/schema';
import { ApiError } from '../../api/client';
import { ImageError } from '../attachments/image';

/**
 * Why a scan did not give a draft. Each kind has its own message in `en.scan.ts` and each message
 * ends with a way forward (usually "Enter the items by hand").
 */
export type ScanFailure =
  | { kind: 'quota'; retryAfterSeconds: number | null; limit: number | null }
  | { kind: 'busy'; retryAfterSeconds: number | null }
  | { kind: 'too_large' }
  /** Several photos that do not fit the limits of the server together, even made smaller. */
  | { kind: 'photos_too_large' }
  /** More photos than this server reads in one scan. */
  | { kind: 'too_many_photos' }
  | { kind: 'not_image' }
  | { kind: 'timeout' }
  | { kind: 'runtime_unavailable' }
  | { kind: 'bad_output' }
  | { kind: 'not_receipt' }
  | { kind: 'offline' }
  | { kind: 'unavailable' }
  | { kind: 'access' }
  | { kind: 'reader_download' }
  | { kind: 'reader_offline' }
  /** The reader cannot run on this device: no support, it did not load, or no memory. */
  | { kind: 'reader_unavailable' }
  | { kind: 'reader_no_text' }
  | { kind: 'reader_timeout' }
  /** A PDF over `PDF_MAX_BYTES`, or with more than `PDF_MAX_PAGES` pages. */
  | { kind: 'pdf_too_large' }
  | { kind: 'pdf_too_many_pages' }
  /** A PDF that asks for a password or is encrypted. */
  | { kind: 'pdf_locked' }
  /** A PDF that the PDF library cannot open. */
  | { kind: 'pdf_damaged' }
  /** A PDF with no text and no picture to read. */
  | { kind: 'pdf_empty' }
  /** A PDF and photos, or two PDFs, picked for one scan. */
  | { kind: 'pdf_mixed' }
  | { kind: 'unknown' };

export type ScanFailureKind = ScanFailure['kind'];

/** Message kinds in the order the tests and the strings use them. */
export const SCAN_FAILURE_KINDS: readonly ScanFailureKind[] = [
  'quota',
  'busy',
  'too_large',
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
  'reader_unavailable',
  'reader_no_text',
  'reader_timeout',
  'pdf_too_large',
  'pdf_too_many_pages',
  'pdf_locked',
  'pdf_damaged',
  'pdf_empty',
  'pdf_mixed',
  'unknown',
];

/** The reason code of a failed job to the failure the member sees. */
export function failureFromReason(reason: ScanFailureReason): ScanFailure {
  switch (reason) {
    case 'timeout':
      return { kind: 'timeout' };
    case 'bad_output':
    case 'response_too_large':
      return { kind: 'bad_output' };
    case 'runtime_unavailable':
    case 'runtime_error':
    case 'internal':
      return { kind: 'runtime_unavailable' };
  }
}

/** The failure of an image that the pipeline refused. */
export function failureFromImageError(error: ImageError): ScanFailure {
  switch (error.code) {
    case 'too-large':
    case 'dimensions':
    case 'output-too-large':
      return { kind: 'too_large' };
    case 'not-image':
    case 'decode-failed':
    case 'encode-failed':
    case 'metadata-left':
      return { kind: 'not_image' };
    case 'unsupported':
      return { kind: 'unknown' };
  }
}

/**
 * The failure of a refused or lost call to the scan routes. `limit` is the scans a group may make
 * in a day (from the status answer), for the quota text.
 */
export function failureFromApiError(error: unknown, limit: number | null = null): ScanFailure {
  if (error instanceof ImageError) return failureFromImageError(error);
  if (!(error instanceof ApiError)) return { kind: 'unknown' };
  if (error.kind === 'network') return { kind: 'offline' };
  if (error.kind === 'response') return { kind: 'unknown' };
  if (error.isGroupDeleted || error.isPinRequired) return { kind: 'access' };
  return failureFromStatus(error, limit);
}

/** The failure for an HTTP refusal, by its status and code. */
function failureFromStatus(error: ApiError, limit: number | null): ScanFailure {
  switch (error.status) {
    case 429:
      return error.code === SCAN_QUOTA_CODE
        ? { kind: 'quota', retryAfterSeconds: error.retryAfterSeconds, limit }
        : { kind: 'busy', retryAfterSeconds: error.retryAfterSeconds };
    case 503:
      return error.code === SCAN_BUSY_CODE
        ? { kind: 'busy', retryAfterSeconds: error.retryAfterSeconds }
        : { kind: 'runtime_unavailable' };
    case 413:
      return { kind: 'too_large' };
    case 415:
      return { kind: 'not_image' };
    case 422:
      if (error.code === SCAN_TOO_MANY_PHOTOS_CODE) return { kind: 'too_many_photos' };
      return error.code === SCAN_IMAGE_DIMENSIONS_CODE
        ? { kind: 'too_large' }
        : { kind: 'not_image' };
    case 408:
      return { kind: 'timeout' };
    case 404:
      return { kind: 'unavailable' };
    case 401:
    case 403:
      return { kind: 'access' };
    default:
      return error.status >= 500 ? { kind: 'runtime_unavailable' } : { kind: 'unknown' };
  }
}
