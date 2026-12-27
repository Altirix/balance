import { randomBytes } from 'node:crypto';
import {
  ScanJobResponse,
  SCAN_MAX_PHOTOS,
  type ScanDraft,
  type ScanFailureReason,
  type ScanOcrLines,
  type ScanWarning,
} from '@balance/schema';
import type { LimitsConfig } from '../config';
import { createRateLimiter } from '../security/rate-limit';
import {
  ScanRuntimeError,
  type ScanConfig,
  type ScanFailureDetail,
  type ScanImage,
  type ScanReader,
} from './provider';

const DAY_SECONDS = 86_400;
const MAX_SWEEP_MS = 30_000;

export interface ScanRefusal {
  ok: false;
  /**
   * `busy`: 503 `scan_busy`. `quota`: 429 `scan_quota_exceeded`. `rate`: active jobs or photo
   * tokens, 429 `rate_limited`. `dropped`: the group's jobs were dropped after the request began,
   * so its credentials may be gone (the uniform 401); only `submit` gives it.
   */
  reason: 'busy' | 'quota' | 'rate' | 'dropped';
  retryAfterSeconds: number;
}

export type ScanJobView =
  | { status: 'queued' | 'running' }
  | { status: 'done'; draft: ScanDraft; warnings: ScanWarning[]; itemLines?: number[][] }
  | { status: 'failed'; reason: ScanFailureReason };

/** Counts for tests and the operator: no data of any job. */
interface ScanStats {
  jobs: number;
  queued: number;
  running: number;
  images: number;
  results: number;
}

export interface ScanServiceOptions {
  reader: ScanReader;
  provider: string;
  sentTo?: string | null;
  settings: Pick<ScanConfig, 'timeoutMs' | 'concurrency' | 'queueLength'>;
  limits: LimitsConfig['scan'];
  maxTrackedKeys: number;
  now?: () => number;
  /** A reason code and a fixed detail word only: no image, answer, provider text or key. */
  onFailure?: (reason: ScanFailureReason, detail: ScanFailureDetail | null) => void;
  /** Switch for tests and the e2e harness. Left out: always on. */
  enabled?: () => boolean;
}

/**
 * The scan queue and job table, in this process's memory only: nothing goes to the database,
 * object storage or a log. Photos are dropped when the inference ends, a finished job at its first
 * read, every job after `jobTtlSeconds`. Run one API process (deploy/README.md).
 */
export interface ScanService {
  enabled(): boolean;
  provider(): string;
  sentTo(): string | null;
  /** The least of the provider's, `scan.maxPhotos` and `SCAN_MAX_PHOTOS`. */
  maxPhotos(): number;
  /** An early refusal before the body is read, with no side effect. `submit` decides for real. */
  admission(groupId: string, ipKey: string): ScanRefusal | null;
  /** Taken before the request's auth reads the group, and given to `submit`. */
  dropMark(): number;
  /**
   * Takes the quota and the photo tokens and queues the photos, in one synchronous step.
   * M5 review, U12: refused with `dropped` when `dropGroup` ran for the group after `since`, so an
   * upload still streaming at a group delete or link rotation never queues a job after it.
   */
  submit(
    groupId: string,
    ipKey: string,
    baseCurrency: string,
    images: readonly ScanImage[],
    since: number,
    ocr?: ScanOcrLines | null,
  ): { ok: true; jobId: string } | ScanRefusal;
  /**
   * Readable names for printed ones, answered at once: no job, and nothing is kept. It costs one
   * photo token. `names` is null when the provider failed or did not answer in time.
   */
  nameItems(
    groupId: string,
    ipKey: string,
    names: readonly string[],
  ): Promise<{ ok: true; names: (string | null)[] | null } | ScanRefusal>;
  /** Null for no such job of this group. A finished job is deleted by this read. */
  read(groupId: string, jobId: string): ScanJobView | null;
  /** Drops every job of the group (M5 review, U12) and leaves a marker for `submit`. */
  dropGroup(groupId: string): void;
  sweep(): void;
  stats(): ScanStats;
  close(): void;
}

interface Job {
  readonly id: string;
  readonly groupId: string;
  /** A map key only: never logged or returned. */
  readonly ipKey: string;
  readonly baseCurrency: string;
  readonly expiresAt: number;
  state: 'queued' | 'running' | 'done' | 'failed';
  images: readonly ScanImage[] | null;
  ocr: ScanOcrLines | null;
  controller: AbortController | null;
  result: { draft: ScanDraft; warnings: ScanWarning[]; itemLines?: number[][] } | null;
  reason: ScanFailureReason | null;
}

export function createScanService(options: ScanServiceOptions): ScanService {
  const { reader, settings, limits } = options;
  const now = options.now ?? (() => Date.now());
  const limiter = (budget: { max: number; windowSeconds: number }) =>
    createRateLimiter({ budget, maxKeys: options.maxTrackedKeys, now });
  const quota = limiter({ max: limits.perGroupPerDay, windowSeconds: DAY_SECONDS });
  const photosPerIp = limiter(limits.apiImagesPerIp);
  const photosPerGroup = limiter(limits.apiImagesPerGroup);
  const maxPhotos = Math.max(1, Math.min(reader.maxPhotos, limits.maxPhotos, SCAN_MAX_PHOTOS));
  const jobs = new Map<string, Job>();
  /** The questions for names in flight. */
  const asking = new Set<AbortController>();
  // M5 review, U2: one list per IP key; `pump` takes the first key's job and moves it to the back.
  const queues = new Map<string, Job[]>();
  let queued = 0;
  let running = 0;
  let closed = false;
  let drops = 0;
  // The last drop of each group, kept `jobTtlSeconds` (far past the body deadline), in drop order.
  const dropped = new Map<string, { mark: number; at: number }>();

  function drop(job: Job): void {
    jobs.delete(job.id);
    const list = queues.get(job.ipKey);
    const at = list === undefined ? -1 : list.indexOf(job);
    if (list !== undefined && at >= 0) {
      list.splice(at, 1);
      queued -= 1;
      if (list.length === 0) queues.delete(job.ipKey);
    }
    job.images = null;
    job.ocr = null;
    job.result = null;
    job.controller?.abort();
  }

  function nextJob(): Job | undefined {
    for (const [key, list] of queues) {
      const job = list.shift();
      queues.delete(key);
      if (list.length > 0) queues.set(key, list);
      if (job !== undefined) {
        queued -= 1;
        return job;
      }
    }
    return undefined;
  }

  function active(groupId: string, ipKey: string): { ip: number; group: number } {
    let ip = 0;
    let group = 0;
    for (const job of jobs.values()) {
      if (job.state !== 'queued' && job.state !== 'running') continue;
      if (job.ipKey === ipKey) ip += 1;
      if (job.groupId === groupId) group += 1;
    }
    return { ip, group };
  }

  function sweep(): void {
    const t = now();
    for (const job of [...jobs.values()]) if (job.expiresAt <= t) drop(job);
    for (const [groupId, d] of dropped) {
      if (d.at + limits.jobTtlSeconds * 1000 > t) break;
      dropped.delete(groupId);
    }
  }

  function refusal(groupId: string, ipKey: string, photos: number): ScanRefusal | null {
    const counts = active(groupId, ipKey);
    if (counts.ip >= limits.maxActiveJobsPerIp || counts.group >= limits.maxActiveJobsPerGroup) {
      return { ok: false, reason: 'rate', retryAfterSeconds: limits.queueRetrySeconds };
    }
    // One token a photo: many photos in one job cost the same as many jobs.
    const ip = photosPerIp.check(ipKey, photos);
    const group = photosPerGroup.check(groupId, photos);
    if (!ip.allowed || !group.allowed) {
      return {
        ok: false,
        reason: 'rate',
        retryAfterSeconds: Math.max(ip.retryAfterSeconds, group.retryAfterSeconds),
      };
    }
    const full = running >= settings.concurrency && queued >= settings.queueLength;
    if (full || jobs.size >= limits.maxRetainedJobs) {
      return { ok: false, reason: 'busy', retryAfterSeconds: limits.queueRetrySeconds };
    }
    return null;
  }

  function finish(
    job: Job,
    result: Job['result'],
    reason: ScanFailureReason | null,
    detail: ScanFailureDetail | null = null,
  ): void {
    if (jobs.get(job.id) !== job) return;
    job.state = reason === null ? 'done' : 'failed';
    job.result = result;
    job.reason = reason;
    if (reason !== null) {
      options.onFailure?.(reason, detail);
      // Not reached, no work: the scan goes back. Photo tokens cap requests, so they stay used.
      if (reason === 'runtime_unavailable') quota.refund(job.groupId);
    }
  }

  /** One call of the reader in one of the places, ended by the time limit or `controller`. */
  async function call<T>(
    controller: AbortController,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<{ value: T } | { reason: ScanFailureReason; detail: ScanFailureDetail | null }> {
    running += 1;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, settings.timeoutMs);
    // A provider that ignores the signal must not hold the place.
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('aborted')), {
        once: true,
      });
    });
    aborted.catch(() => undefined);
    try {
      return { value: await Promise.race([work(controller.signal), aborted]) };
    } catch (err) {
      if (timedOut) return { reason: 'timeout', detail: null };
      const known = err instanceof ScanRuntimeError ? err : null;
      return { reason: known?.reason ?? 'internal', detail: known?.detail ?? null };
    } finally {
      clearTimeout(timer);
      running -= 1;
    }
  }

  async function run(job: Job): Promise<void> {
    job.state = 'running';
    const controller = new AbortController();
    job.controller = controller;
    const { images, ocr, baseCurrency } = job;
    const answer = await call(controller, async (signal) => {
      if (images === null || images.length === 0) throw new ScanRuntimeError('internal');
      const built = await reader.read(images, { baseCurrency, ocr }, signal);
      // M5 review, U10: a read-once answer that fails its schema in the app would be lost.
      const { draft, warnings, itemLines } = built;
      const lines = itemLines === undefined ? {} : { item_lines: itemLines };
      const wire = { job_id: job.id, status: 'done', draft, warnings, ...lines };
      if (!ScanJobResponse.safeParse(wire).success) throw new ScanRuntimeError('bad_output');
      return { draft, warnings, ...(itemLines === undefined ? {} : { itemLines }) };
    });
    if ('value' in answer) finish(job, answer.value, null);
    else finish(job, null, answer.reason, answer.detail);
    job.images = null;
    job.ocr = null;
    job.controller = null;
    pump();
  }

  function pump(): void {
    while (!closed && running < settings.concurrency) {
      const next = nextJob();
      if (next === undefined) return;
      run(next).catch(() => undefined);
    }
  }

  const timer = setInterval(
    sweep,
    Math.min(MAX_SWEEP_MS, Math.max(1_000, (limits.jobTtlSeconds * 1000) / 2)),
  );
  timer.unref();

  return {
    enabled: () => !closed && (options.enabled?.() ?? true),

    provider: () => options.provider,

    sentTo: () => options.sentTo ?? null,

    maxPhotos: () => maxPhotos,

    admission(groupId, ipKey) {
      sweep();
      const busy = refusal(groupId, ipKey, 1);
      if (busy !== null) return busy;
      const q = quota.check(groupId);
      if (!q.allowed) return { ok: false, reason: 'quota', retryAfterSeconds: q.retryAfterSeconds };
      return null;
    },

    dropMark: () => drops,

    submit(groupId, ipKey, baseCurrency, images, since, ocr = null) {
      if (images.length < 1 || images.length > maxPhotos) {
        throw new RangeError('A scan job takes 1 to maxPhotos() photos');
      }
      sweep();
      const last = dropped.get(groupId);
      if (last !== undefined && last.mark > since) {
        return { ok: false, reason: 'dropped', retryAfterSeconds: 0 };
      }
      const busy = refusal(groupId, ipKey, images.length);
      if (busy !== null) return busy;
      const q = quota.take(groupId);
      if (!q.allowed) return { ok: false, reason: 'quota', retryAfterSeconds: q.retryAfterSeconds };
      photosPerIp.take(ipKey, images.length);
      photosPerGroup.take(groupId, images.length);
      const job: Job = {
        id: randomBytes(16).toString('base64url'),
        groupId,
        ipKey,
        baseCurrency,
        expiresAt: now() + limits.jobTtlSeconds * 1000,
        state: 'queued',
        images: [...images],
        ocr,
        controller: null,
        result: null,
        reason: null,
      };
      jobs.set(job.id, job);
      const list = queues.get(ipKey);
      if (list === undefined) queues.set(ipKey, [job]);
      else list.push(job);
      queued += 1;
      pump();
      return { ok: true, jobId: job.id };
    },

    async nameItems(groupId, ipKey, names) {
      sweep();
      const busy = refusal(groupId, ipKey, 1);
      if (busy !== null) return busy;
      if (running >= settings.concurrency) {
        return { ok: false, reason: 'busy', retryAfterSeconds: limits.queueRetrySeconds };
      }
      photosPerIp.take(ipKey, 1);
      photosPerGroup.take(groupId, 1);
      const controller = new AbortController();
      asking.add(controller);
      const answer = await call(controller, (signal) => reader.nameItems(names, signal));
      asking.delete(controller);
      pump();
      if ('value' in answer) return { ok: true, names: answer.value };
      options.onFailure?.(answer.reason, answer.detail);
      return { ok: true, names: null };
    },

    read(groupId, jobId) {
      sweep();
      const job = jobs.get(jobId);
      if (job === undefined || job.groupId !== groupId) return null;
      if (job.state === 'queued' || job.state === 'running') return { status: job.state };
      const view: ScanJobView =
        job.state === 'done' && job.result !== null
          ? { status: 'done', ...job.result }
          : { status: 'failed', reason: job.reason ?? 'internal' };
      drop(job);
      return view;
    },

    dropGroup(groupId) {
      for (const job of [...jobs.values()]) if (job.groupId === groupId) drop(job);
      drops += 1;
      dropped.delete(groupId);
      dropped.set(groupId, { mark: drops, at: now() });
    },

    sweep,

    stats() {
      sweep();
      let images = 0;
      let results = 0;
      for (const job of jobs.values()) {
        if (job.images !== null) images += 1;
        if (job.result !== null) results += 1;
      }
      return { jobs: jobs.size, queued, running, images, results };
    },

    close() {
      closed = true;
      clearInterval(timer);
      for (const job of [...jobs.values()]) drop(job);
      for (const controller of asking) controller.abort();
      dropped.clear();
    },
  };
}
