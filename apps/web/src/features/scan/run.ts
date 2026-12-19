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

/** The enabled answer of `GET /v1/scan/status`: the limits of this server. */
export type ScanLimits = Extract<ScanStatusResponse, { enabled: true }>;

export type ScanStage = 'preparing' | 'uploading' | 'queued' | 'running';

export type ScanOutcome =
  | {
      kind: 'done';
      draft: ScanDraft;
      warnings: ScanWarning[];
      /** True when several photos had to be made smaller to fit the limits of the server. */
      shrunk?: boolean;
      /** With OCR lines sent: for each draft item, the OCR line numbers it came from. */
      itemLines?: number[][];
    }
  | { kind: 'failed'; failure: ScanFailure }
  | { kind: 'cancelled' };

/** One photo as a server scan sends it, with the size the pipeline made (pixels). */
export interface SentImage {
  blob: Blob;
  mime: ScanImageMime;
  width: number;
  height: number;
}

/** Seams of a run. Every field has a production default. */
export interface ScanRunDeps {
  prepare?: (file: Blob, options: { maxSide: number }) => Promise<PreparedImage>;
  start?: typeof startScan;
  read?: typeof readScanJob;
  /** Waits `ms` milliseconds, or rejects with an AbortError when the signal aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
}

export interface ScanRunInput {
  groupId: string;
  auth: GroupAuth;
  /** The photos of one receipt, top first. At most `scanMaxPhotos(limits)`. */
  files: readonly Blob[];
  limits: ScanLimits;
  signal: AbortSignal;
  onStage: (stage: ScanStage) => void;
  /** The OCR lines of this device's reading of the same photos, sent when the server reads them. */
  ocr?: ScanOcrLines | null;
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

/** What an older server that reads with the Claude API sends no `sent_to` for. */
const ANTHROPIC_SENT_TO = "Anthropic's Claude API";

/**
 * Where the server sends the photos on to, in the server's own words, so members are told before
 * they send. Null: the server reads them itself. An older server sends only its provider id.
 */
export function sentToOf(limits: ScanLimits): string | null {
  if (limits.sent_to !== undefined) return limits.sent_to;
  return limits.provider === 'anthropic' ? ANTHROPIC_SENT_TO : null;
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
 * The photos exactly as a server scan sends them. The attachment pipeline turns each photo
 * upright, makes it smaller, and strips every metadata block (place, time, camera) before anything
 * leaves the device; the viewer shows these same pictures. Each photo must fit `max_image_bytes`,
 * and all together `max_total_image_bytes`: the side of every photo shrinks step by step until
 * both hold. `shrunk` is true when several photos went below the usual target side, so the app
 * can say so (one photo works as it always did, with no notice). Throws `ImageError`, `too-large`
 * when no readable size fits.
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
      const out = await prepareOrNull(file, side, prepare);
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

/** One photo at this side, or null when the pipeline's output is too big for an attachment. */
async function prepareOrNull(
  file: Blob,
  maxSide: number,
  prepare: NonNullable<ScanRunDeps['prepare']>,
): Promise<PreparedImage | null> {
  try {
    return await prepare(file, { maxSide });
  } catch (error) {
    if (error instanceof ImageError && error.code === 'output-too-large') return null;
    throw error;
  }
}

/** Ends a run early with this outcome. Thrown by a step, caught by `runScan`. */
class RunEnd {
  constructor(readonly outcome: ScanOutcome) {}
}

const fail = (failure: ScanFailure): never => {
  throw new RunEnd({ kind: 'failed', failure });
};

/** Runs one step. An abort is thrown on to the runner; any other error ends the run. */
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
 * One scan from picked files to a draft: resize, `POST` the photos (one raw image, or one
 * multipart form), then read the job every `SCAN_POLL_INTERVAL_MS` until it is done or failed.
 * The caller aborts the signal to cancel: the run then ends as `cancelled`. A finished job answers
 * once, so the caller must keep the draft it gets. Never throws.
 */
export async function runScan(input: ScanRunInput, deps: ScanRunDeps = {}): Promise<ScanOutcome> {
  const { signal, limits, files } = input;
  // Several photos that are too big together get their own words.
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

/** One read of the job: the job, or `silent` when there was no answer (offline). */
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

/**
 * Reads the job every `SCAN_POLL_INTERVAL_MS` until it is done or failed. Gives up after
 * `SCAN_POLL_GIVE_UP_MS`, or after `SCAN_POLL_MAX_NETWORK_FAILURES` reads in a row with no answer.
 */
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
