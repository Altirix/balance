import type {
  ScanDraft,
  ScanImageMime,
  ScanOcrLines,
  ScanStatusResponse,
  ScanWarning,
} from '@balance/schema';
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

export type ScanLimits = Extract<ScanStatusResponse, { enabled: true }>;

export type ScanStage = 'preparing' | 'uploading' | 'queued' | 'running';

export type ScanOutcome =
  | {
      kind: 'done';
      draft: ScanDraft;
      warnings: ScanWarning[];
      shrunk?: boolean;
      itemLines?: number[][];
    }
  | { kind: 'failed'; failure: ScanFailure }
  | { kind: 'cancelled' };

export interface SentImage {
  blob: Blob;
  mime: ScanImageMime;
  width: number;
  height: number;
}

export interface ScanRunDeps {
  prepare?: (file: Blob, options: { maxSide: number }) => Promise<PreparedImage>;
  start?: typeof startScan;
  read?: typeof readScanJob;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
}

export interface ScanRunInput {
  groupId: string;
  auth: GroupAuth;
  files: readonly Blob[];
  limits: ScanLimits;
  signal: AbortSignal;
  onStage: (stage: ScanStage) => void;
  ocr?: ScanOcrLines | null;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/**
 * Where the server sends the photos on to, so members are told before they send. Null: the server
 * reads them itself. An older server sends only its provider id.
 */
export function sentToOf(limits: ScanLimits): string | null {
  if (limits.sent_to !== undefined) return limits.sent_to;
  return limits.provider === 'anthropic' ? "Anthropic's Claude API" : null;
}

export function scanMaxPhotos(limits: ScanLimits): number {
  return Math.min(SCAN_MAX_PHOTOS, limits.max_photos ?? 1);
}

export function scanMaxTotalBytes(limits: ScanLimits): number {
  return Math.max(limits.max_image_bytes, limits.max_total_image_bytes ?? limits.max_image_bytes);
}

/**
 * The photos exactly as a server scan sends them: upright, smaller, every metadata block stripped
 * before anything leaves the device. The side of every photo shrinks step by step until each fits
 * `max_image_bytes` and all fit `max_total_image_bytes`. Throws `ImageError` `too-large`.
 */
export async function sentImages(
  files: readonly Blob[],
  limits: ScanLimits,
  prepare: NonNullable<ScanRunDeps['prepare']> = (f, o) => prepareImage(f, o),
): Promise<{ uploads: SentImage[]; shrunk: boolean }> {
  const maxTotal = scanMaxTotalBytes(limits);
  const target = Math.min(SCAN_TARGET_SIDE, limits.max_image_side);
  let side = target;
  for (;;) {
    const uploads: SentImage[] = [];
    let total = 0;
    for (const file of files) {
      const out = await prepare(file, { maxSide: side }).catch((error: unknown) => {
        if (error instanceof ImageError && error.code === 'output-too-large') return null;
        throw error;
      });
      if (out === null || out.bytes > limits.max_image_bytes) break;
      total += out.bytes;
      uploads.push({ blob: out.blob, mime: out.mime, width: out.width, height: out.height });
    }
    if (uploads.length === files.length && total <= maxTotal) {
      return { uploads, shrunk: files.length > 1 && side < target };
    }
    side = Math.floor(side * SCAN_SIDE_STEP);
    if (side < SCAN_MIN_SIDE) throw new ImageError('too-large');
  }
}

class RunEnd {
  constructor(readonly outcome: ScanOutcome) {}
}

const fail = (failure: ScanFailure): never => {
  throw new RunEnd({ kind: 'failed', failure });
};

async function step<T>(
  signal: AbortSignal,
  work: () => Promise<T>,
  failure: (error: unknown) => ScanFailure,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isAbort(error) || signal.aborted) throw error;
    return fail(failure(error));
  }
}

/**
 * One scan: resize, `POST` the photos, then poll the job until it is done or failed. A finished
 * job answers once, so the caller must keep the draft it gets. Never throws.
 */
export async function runScan(input: ScanRunInput, deps: ScanRunDeps = {}): Promise<ScanOutcome> {
  const { signal, limits, files } = input;
  const sized = (failure: ScanFailure): ScanFailure =>
    files.length > 1 && failure.kind === 'too_large' ? { kind: 'photos_too_large' } : failure;
  const apiFailure = (error: unknown) => failureFromApiError(error, limits.scans_per_group_per_day);
  try {
    if (files.length < 1 || files.length > scanMaxPhotos(limits)) {
      return { kind: 'failed', failure: { kind: 'too_many_photos' } };
    }
    input.onStage('preparing');
    const { uploads, shrunk } = await step(
      signal,
      () => sentImages(files, limits, deps.prepare),
      (error) =>
        sized(error instanceof ImageError ? failureFromImageError(error) : { kind: 'not_image' }),
    );
    if (signal.aborted) return { kind: 'cancelled' };
    input.onStage('uploading');
    const [only] = uploads;
    const body = uploads.length === 1 && only !== undefined ? only : uploads;
    const start = deps.start ?? startScan;
    // Only a server that says it reads them gets the OCR lines: an older one refuses the part.
    const ocr = limits.reads_ocr === true ? (input.ocr ?? null) : null;
    const started = await step(
      signal,
      () => start(input.groupId, input.auth, body, signal, ocr),
      (error) => sized(apiFailure(error)),
    );
    input.onStage('queued');
    const job = await pollJob(input, deps, started.job_id, apiFailure);
    if (job.status === 'failed') return { kind: 'failed', failure: failureFromReason(job.reason) };
    // A draft with no lines is not a receipt.
    if (job.draft.items.length === 0) return { kind: 'failed', failure: { kind: 'not_receipt' } };
    const lines = job.item_lines === undefined ? {} : { itemLines: job.item_lines };
    return { kind: 'done', draft: job.draft, warnings: job.warnings, shrunk, ...lines };
  } catch (error) {
    if (error instanceof RunEnd) return error.outcome;
    if (isAbort(error) || signal.aborted) return { kind: 'cancelled' };
    return { kind: 'failed', failure: { kind: 'unknown' } };
  }
}

type Job = Awaited<ReturnType<typeof readScanJob>>;

async function readOnce(
  input: ScanRunInput,
  read: typeof readScanJob,
  jobId: string,
  apiFailure: (error: unknown) => ScanFailure,
): Promise<Job | 'silent'> {
  try {
    return await read(input.groupId, input.auth, jobId, input.signal);
  } catch (error) {
    if (isAbort(error) || input.signal.aborted) throw error;
    if (error instanceof ApiError && error.kind === 'network') return 'silent';
    // A job that is gone: the server restarted, or the answer was already read once.
    const gone = error instanceof ApiError && error.status === 404;
    return fail(gone ? { kind: 'runtime_unavailable' } : apiFailure(error));
  }
}

async function pollJob(
  input: ScanRunInput,
  deps: ScanRunDeps,
  jobId: string,
  apiFailure: (error: unknown) => ScanFailure,
): Promise<Job & { status: 'done' | 'failed' }> {
  const sleep = deps.sleep ?? abortableSleep;
  const now = deps.now ?? (() => Date.now());
  const deadline = now() + SCAN_POLL_GIVE_UP_MS;
  let silent = 0;
  for (;;) {
    await sleep(SCAN_POLL_INTERVAL_MS, input.signal);
    if (now() > deadline) fail({ kind: 'timeout' });
    const job = await readOnce(input, deps.read ?? readScanJob, jobId, apiFailure);
    silent = job === 'silent' ? silent + 1 : 0;
    if (silent >= SCAN_POLL_MAX_NETWORK_FAILURES) fail({ kind: 'offline' });
    if (job === 'silent') continue;
    if (job.status === 'done' || job.status === 'failed') return job;
    input.onStage(job.status);
  }
}
