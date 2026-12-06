import type { ScanDraft, ScanImageMime, ScanStatusResponse, ScanWarning } from '@balance/schema';
import { readScanJob, startScan } from '../../api/scan';
import { ApiError, type GroupAuth } from '../../api/client';
import { ImageError, prepareImage, type PreparedImage } from '../attachments/image';
import {
  failureFromApiError,
  failureFromImageError,
  failureFromReason,
  type ScanFailure,
} from './failure';
import {
  SCAN_MAX_PHOTOS,
  SCAN_MIN_SIDE,
  SCAN_POLL_GIVE_UP_MS,
  SCAN_POLL_INTERVAL_MS,
  SCAN_POLL_MAX_NETWORK_FAILURES,
  SCAN_SIDE_STEP,
  SCAN_TARGET_SIDE,
} from './constants';

/** The enabled answer of `GET /v1/scan/status`: the limits of this server. */
export type ScanLimits = Extract<ScanStatusResponse, { enabled: true }>;

/** Where a scan is, for the progress screen. */
export type ScanStage = 'preparing' | 'uploading' | 'queued' | 'running';

/** How a scan ended. */
export type ScanOutcome =
  | {
      kind: 'done';
      draft: ScanDraft;
      warnings: ScanWarning[];
      /** True when several photos had to be made smaller to fit the limits of the server. */
      shrunk?: boolean;
    }
  | { kind: 'failed'; failure: ScanFailure }
  | { kind: 'cancelled' };

/** Seams of a run. Every field has a production default. */
export interface ScanRunDeps {
  prepare?: (file: Blob, options: { maxSide: number }) => Promise<PreparedImage>;
  start?: typeof startScan;
  read?: typeof readScanJob;
  /** Waits `ms` milliseconds, or rejects with an AbortError when the signal aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
}

/** Input of a run. */
export interface ScanRunInput {
  groupId: string;
  auth: GroupAuth;
  /** The photos of one receipt, top first. At most `scanMaxPhotos(limits)`. */
  files: readonly Blob[];
  limits: ScanLimits;
  signal: AbortSignal;
  onStage: (stage: ScanStage) => void;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/**
 * Resizes the photo with the existing pipeline (EXIF and other metadata go away) so it fits the
 * limits of the server: the longest side and the byte size. The side shrinks step by step while
 * the file is too big. Throws `ImageError`, `too-large` when no readable size fits.
 */
export async function prepareScanImage(
  file: Blob,
  limits: ScanLimits,
  prepare: NonNullable<ScanRunDeps['prepare']> = (f, o) => prepareImage(f, o),
): Promise<{ blob: Blob; mime: ScanImageMime }> {
  let side = Math.min(SCAN_TARGET_SIDE, limits.max_image_side);
  for (;;) {
    try {
      const out = await prepare(file, { maxSide: side });
      if (out.bytes <= limits.max_image_bytes) return { blob: out.blob, mime: out.mime };
    } catch (error) {
      if (!(error instanceof ImageError) || error.code !== 'output-too-large') throw error;
    }
    const next = Math.floor(side * SCAN_SIDE_STEP);
    if (next < SCAN_MIN_SIDE) throw new ImageError('too-large');
    side = next;
  }
}

/** Most photos of one scan that this server takes. A server that does not say takes one. */
export function scanMaxPhotos(limits: ScanLimits): number {
  return Math.min(SCAN_MAX_PHOTOS, limits.max_photos ?? 1);
}

/** Most bytes of all photos of one scan. A server that does not say allows one photo's size. */
export function scanMaxTotalBytes(limits: ScanLimits): number {
  return Math.max(limits.max_image_bytes, limits.max_total_image_bytes ?? limits.max_image_bytes);
}

/**
 * Resizes the photos of one receipt for the server. Each photo must fit `max_image_bytes`, and
 * all together `max_total_image_bytes`. The side of every photo shrinks step by step until both
 * hold. `shrunk` is true when the side went below the usual target, so the app can say so.
 * Throws `ImageError`, `too-large` when no readable size fits.
 */
export async function prepareScanImages(
  files: readonly Blob[],
  limits: ScanLimits,
  prepare: NonNullable<ScanRunDeps['prepare']> = (f, o) => prepareImage(f, o),
): Promise<{ uploads: { blob: Blob; mime: ScanImageMime }[]; shrunk: boolean }> {
  const maxTotal = scanMaxTotalBytes(limits);
  const target = Math.min(SCAN_TARGET_SIDE, limits.max_image_side);
  let side = target;
  for (;;) {
    const uploads: { blob: Blob; mime: ScanImageMime }[] = [];
    let total = 0;
    let fits = true;
    for (const file of files) {
      try {
        const out = await prepare(file, { maxSide: side });
        if (out.bytes > limits.max_image_bytes) {
          fits = false;
          break;
        }
        total += out.bytes;
        uploads.push({ blob: out.blob, mime: out.mime });
      } catch (error) {
        if (!(error instanceof ImageError) || error.code !== 'output-too-large') throw error;
        fits = false;
        break;
      }
    }
    if (fits && total <= maxTotal) return { uploads, shrunk: side < target };
    const next = Math.floor(side * SCAN_SIDE_STEP);
    if (next < SCAN_MIN_SIDE) throw new ImageError('too-large');
    side = next;
  }
}

/**
 * The photos exactly as a server scan sends them: one photo as `prepareScanImage` makes it, several
 * as `prepareScanImages` does. Both use the attachment pipeline, which turns the photo upright,
 * makes it smaller, and strips every metadata block (place, time, camera) before anything leaves
 * the device. The viewer shows these same pictures (02 Architecture 13.5).
 */
export async function sentImages(
  files: readonly Blob[],
  limits: ScanLimits,
  prepare?: ScanRunDeps['prepare'],
): Promise<{ uploads: { blob: Blob; mime: ScanImageMime }[]; shrunk: boolean }> {
  const [first] = files;
  if (first !== undefined && files.length === 1) {
    // One photo works as it always did: the raw image, with no notice.
    return { uploads: [await prepareScanImage(first, limits, prepare)], shrunk: false };
  }
  return prepareScanImages(files, limits, prepare);
}

/**
 * One scan from picked files to a draft (05 User flows g):
 * resize, `POST` the photos (one raw image, or one multipart form), then read the job every `SCAN_POLL_INTERVAL_MS` until it is done or
 * failed. The caller aborts the signal to cancel: the run then ends as `cancelled`. A finished
 * job answers once, so the caller must keep the draft it gets. Never throws.
 */
export async function runScan(input: ScanRunInput, deps: ScanRunDeps = {}): Promise<ScanOutcome> {
  const start = deps.start ?? startScan;
  const read = deps.read ?? readScanJob;
  const sleep = deps.sleep ?? abortableSleep;
  const now = deps.now ?? (() => Date.now());
  const { signal, limits } = input;
  const failed = (failure: ScanFailure): ScanOutcome => ({ kind: 'failed', failure });
  const forApi = (error: unknown) => failureFromApiError(error, limits.scans_per_group_per_day);
  const many = input.files.length > 1;
  // Several photos that are too big together get their own words: one photo cannot be shrunk away.
  const forSize = (failure: ScanFailure): ScanFailure =>
    many && failure.kind === 'too_large' ? { kind: 'photos_too_large' } : failure;
  if (input.files.length < 1 || input.files.length > scanMaxPhotos(limits)) {
    return failed({ kind: 'too_many_photos' });
  }

  try {
    input.onStage('preparing');
    let uploads: { blob: Blob; mime: ScanImageMime }[];
    let shrunk: boolean;
    try {
      ({ uploads, shrunk } = await sentImages(input.files, limits, deps.prepare));
    } catch (error) {
      if (signal.aborted) return { kind: 'cancelled' };
      return failed(
        forSize(error instanceof ImageError ? failureFromImageError(error) : { kind: 'not_image' }),
      );
    }
    if (signal.aborted) return { kind: 'cancelled' };

    input.onStage('uploading');
    let jobId: string;
    try {
      jobId = (
        await start(
          input.groupId,
          input.auth,
          uploads.length === 1 ? (uploads[0] as (typeof uploads)[number]) : uploads,
          signal,
        )
      ).job_id;
    } catch (error) {
      if (isAbort(error) || signal.aborted) return { kind: 'cancelled' };
      return failed(forSize(forApi(error)));
    }
    input.onStage('queued');

    const deadline = now() + SCAN_POLL_GIVE_UP_MS;
    let silent = 0;
    for (;;) {
      await sleep(SCAN_POLL_INTERVAL_MS, signal);
      if (now() > deadline) return failed({ kind: 'timeout' });
      let job;
      try {
        job = await read(input.groupId, input.auth, jobId, signal);
      } catch (error) {
        if (isAbort(error) || signal.aborted) return { kind: 'cancelled' };
        if (error instanceof ApiError && error.kind === 'network') {
          silent += 1;
          if (silent >= SCAN_POLL_MAX_NETWORK_FAILURES) return failed({ kind: 'offline' });
          continue;
        }
        // The job is gone: the server restarted, or the answer was already read once.
        if (error instanceof ApiError && error.status === 404) {
          return failed({ kind: 'runtime_unavailable' });
        }
        return failed(forApi(error));
      }
      silent = 0;
      if (job.status === 'queued' || job.status === 'running') {
        input.onStage(job.status);
        continue;
      }
      if (job.status === 'failed') return failed(failureFromReason(job.reason));
      if (job.draft.items.length === 0) return failed({ kind: 'not_receipt' });
      return { kind: 'done', draft: job.draft, warnings: job.warnings, shrunk };
    }
  } catch (error) {
    if (isAbort(error) || signal.aborted) return { kind: 'cancelled' };
    return failed({ kind: 'unknown' });
  }
}
