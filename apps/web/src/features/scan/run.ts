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
 * Resizes one photo with the existing pipeline (EXIF and other metadata go away) so it fits the
 * limits of the server: the longest side and the byte size. It is `prepareScanImages` for one
 * photo. Throws `ImageError`, `too-large` when no readable size fits.
 */
export async function prepareScanImage(
  file: Blob,
  limits: ScanLimits,
  prepare?: ScanRunDeps['prepare'],
): Promise<SentImage> {
  const { uploads } = await prepareScanImages([file], limits, prepare);
  const [upload] = uploads;
  if (upload === undefined) throw new ImageError('too-large');
  return upload;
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
): Promise<{ uploads: SentImage[]; shrunk: boolean }> {
  const maxTotal = scanMaxTotalBytes(limits);
  const target = Math.min(SCAN_TARGET_SIDE, limits.max_image_side);
  let side = target;
  for (;;) {
    const uploads = await imagesAtSide(files, side, limits, prepare);
    const total = uploads?.reduce((n, u) => n + u.bytes, 0) ?? Infinity;
    if (uploads !== null && total <= maxTotal) {
      return { uploads: uploads.map((u) => u.image), shrunk: side < target };
    }
    const next = Math.floor(side * SCAN_SIDE_STEP);
    if (next < SCAN_MIN_SIDE) throw new ImageError('too-large');
    side = next;
  }
}

/** Every photo at one side, or null when one of them does not fit `max_image_bytes`. */
async function imagesAtSide(
  files: readonly Blob[],
  side: number,
  limits: ScanLimits,
  prepare: NonNullable<ScanRunDeps['prepare']>,
): Promise<{ image: SentImage; bytes: number }[] | null> {
  const out: { image: SentImage; bytes: number }[] = [];
  for (const file of files) {
    try {
      const made = await prepare(file, { maxSide: side });
      if (made.bytes > limits.max_image_bytes) return null;
      out.push({
        image: { blob: made.blob, mime: made.mime, width: made.width, height: made.height },
        bytes: made.bytes,
      });
    } catch (error) {
      if (!(error instanceof ImageError) || error.code !== 'output-too-large') throw error;
      return null;
    }
  }
  return out;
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
): Promise<{ uploads: SentImage[]; shrunk: boolean }> {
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
  const { signal, limits } = input;
  if (input.files.length < 1 || input.files.length > scanMaxPhotos(limits)) {
    return failedWith({ kind: 'too_many_photos' });
  }
  const ctx: RunContext = { input, deps, many: input.files.length > 1 };
  try {
    input.onStage('preparing');
    const prepared = await prepareStep(ctx);
    if ('kind' in prepared) return prepared;
    if (signal.aborted) return { kind: 'cancelled' };

    input.onStage('uploading');
    const jobId = await uploadStep(ctx, prepared.uploads);
    if (typeof jobId !== 'string') return jobId;
    input.onStage('queued');
    return await pollStep(ctx, jobId, prepared.shrunk);
  } catch (error) {
    if (isAbort(error) || signal.aborted) return { kind: 'cancelled' };
    return failedWith({ kind: 'unknown' });
  }
}

interface RunContext {
  input: ScanRunInput;
  deps: ScanRunDeps;
  /** Several photos: too big together gets its own words, one photo cannot be shrunk away. */
  many: boolean;
}

const failedWith = (failure: ScanFailure): ScanOutcome => ({ kind: 'failed', failure });

function forSize(ctx: RunContext, failure: ScanFailure): ScanFailure {
  return ctx.many && failure.kind === 'too_large' ? { kind: 'photos_too_large' } : failure;
}

function forApi(ctx: RunContext, error: unknown): ScanFailure {
  return failureFromApiError(error, ctx.input.limits.scans_per_group_per_day);
}

/** Resize the photos for the server. */
async function prepareStep(
  ctx: RunContext,
): Promise<{ uploads: SentImage[]; shrunk: boolean } | ScanOutcome> {
  try {
    return await sentImages(ctx.input.files, ctx.input.limits, ctx.deps.prepare);
  } catch (error) {
    if (ctx.input.signal.aborted) return { kind: 'cancelled' };
    const failure = error instanceof ImageError ? failureFromImageError(error) : null;
    return failedWith(forSize(ctx, failure ?? { kind: 'not_image' }));
  }
}

/** Send the photos: one raw image, or one multipart form. Returns the job ID. */
async function uploadStep(ctx: RunContext, uploads: SentImage[]): Promise<string | ScanOutcome> {
  const { input } = ctx;
  const start = ctx.deps.start ?? startScan;
  try {
    const body = uploads.length === 1 ? (uploads[0] as SentImage) : uploads;
    return (await start(input.groupId, input.auth, body, input.signal)).job_id;
  } catch (error) {
    if (isAbort(error) || input.signal.aborted) return { kind: 'cancelled' };
    return failedWith(forSize(ctx, forApi(ctx, error)));
  }
}

/** Read the job every `SCAN_POLL_INTERVAL_MS` until it is done or failed, or the run gives up. */
async function pollStep(ctx: RunContext, jobId: string, shrunk: boolean): Promise<ScanOutcome> {
  const { input } = ctx;
  const sleep = ctx.deps.sleep ?? abortableSleep;
  const now = ctx.deps.now ?? (() => Date.now());
  const deadline = now() + SCAN_POLL_GIVE_UP_MS;
  let silent = 0;
  for (;;) {
    await sleep(SCAN_POLL_INTERVAL_MS, input.signal);
    if (now() > deadline) return failedWith({ kind: 'timeout' });
    const job = await readStep(ctx, jobId);
    if (job === 'silent') {
      silent += 1;
      if (silent >= SCAN_POLL_MAX_NETWORK_FAILURES) return failedWith({ kind: 'offline' });
      continue;
    }
    if ('kind' in job) return job;
    silent = 0;
    if (job.status === 'queued' || job.status === 'running') {
      input.onStage(job.status);
      continue;
    }
    return jobOutcome(job, shrunk);
  }
}

type Job = Awaited<ReturnType<typeof readScanJob>>;

/** One read of the job: the job, `silent` when offline, or how the run ends. */
async function readStep(ctx: RunContext, jobId: string): Promise<Job | 'silent' | ScanOutcome> {
  const { input } = ctx;
  const read = ctx.deps.read ?? readScanJob;
  try {
    return await read(input.groupId, input.auth, jobId, input.signal);
  } catch (error) {
    if (isAbort(error) || input.signal.aborted) return { kind: 'cancelled' };
    if (error instanceof ApiError && error.kind === 'network') return 'silent';
    // The job is gone: the server restarted, or the answer was already read once.
    if (error instanceof ApiError && error.status === 404) {
      return failedWith({ kind: 'runtime_unavailable' });
    }
    return failedWith(forApi(ctx, error));
  }
}

/** A finished job: its draft, or why it failed. A draft with no lines is not a receipt. */
function jobOutcome(job: Job & { status: 'done' | 'failed' }, shrunk: boolean): ScanOutcome {
  if (job.status === 'failed') return failedWith(failureFromReason(job.reason));
  if (job.draft.items.length === 0) return failedWith({ kind: 'not_receipt' });
  return { kind: 'done', draft: job.draft, warnings: job.warnings, shrunk };
}
