import { randomBytes } from 'node:crypto';
import {
  ScanJobResponse,
  type ScanDraft,
  type ScanFailureReason,
  type ScanWarning,
} from '@balance/schema';
import type { LimitsConfig } from '../config';
import { createRateLimiter } from '../security/rate-limit';
import type { ScanRuntimeConfig } from './config';
import { createGpuBudget } from './gpu-budget';
import { buildDraft, parseModelOutput } from './output';
import { ScanRuntimeError, type ScanImage, type ScanRuntime } from './runtime';

/** Seconds in the window of the daily group quota. */
const DAY_SECONDS = 86_400;

/** Longest time between two sweeps of expired jobs, in milliseconds. */
const MAX_SWEEP_MS = 30_000;

/** Why a new scan is refused now. */
export interface ScanRefusal {
  ok: false;
  /**
   * `busy`: the queue or the job table is full (503 `scan_busy`). `quota`: the group used its
   * scans of the day (429 `scan_quota_exceeded`). `rate`: the IP key or the group has as many
   * jobs waiting or running as it may, or the IP key spent its GPU seconds (429 `rate_limited`).
   * `dropped`: the jobs of the group were dropped (group delete or link rotation) after the
   * request began, so its credentials may be gone (the uniform 401). Only `submit` gives it.
   */
  reason: 'busy' | 'quota' | 'rate' | 'dropped';
  retryAfterSeconds: number;
}

/** What `read` returns for a job of the group. */
export type ScanJobView =
  | { status: 'queued' | 'running' }
  | { status: 'done'; draft: ScanDraft; warnings: ScanWarning[] }
  | { status: 'failed'; reason: ScanFailureReason };

/** Counts for tests and for the operator. They hold no data of any job. */
export interface ScanStats {
  /** Jobs held in memory, all states. */
  jobs: number;
  queued: number;
  running: number;
  /** Jobs that still hold their image. Never more than `queued + running`. */
  images: number;
  /** Jobs that hold a finished result that no one has read yet. */
  results: number;
}

/** Options of `createScanService`. */
export interface ScanServiceOptions {
  runtime: ScanRuntime;
  settings: Pick<ScanRuntimeConfig, 'timeoutMs' | 'concurrency' | 'queueLength'>;
  /** The `scan` section of the limits. */
  limits: LimitsConfig['scan'];
  /** Cap of keys in the quota map (`rate.maxTrackedKeys`). */
  maxTrackedKeys: number;
  /** Clock in milliseconds. For tests. */
  now?: () => number;
  /**
   * Called with a reason code when a job fails. The code is the only argument: no image, no
   * answer of the model. The main file logs it.
   */
  onFailure?: (reason: ScanFailureReason) => void;
  /**
   * Switch for tests and the e2e harness. When it returns false, the scan acts as if it were off.
   * Left out: always on.
   */
  enabled?: () => boolean;
}

/**
 * The scan queue and job table. Memory only, in this process: nothing here is
 * written to the database, to object storage, or to a log. A job holds its image while it is
 * queued or running, and the draft after that. The image is dropped as soon as the inference
 * ends. A finished job is dropped at its first read, and every job is dropped `jobTtlSeconds`
 * after it was made. Because jobs are in memory, a second API process does not know the jobs of
 * the first: run one API process, or route one client to one process (deploy/README.md).
 */
export interface ScanService {
  /** True when the scan is on. Routes answer 404 when it is not. */
  enabled(): boolean;
  /**
   * Would a new scan of this group from this client IP key be refused now? No side effect. For an
   * early refusal before the image body is read. `submit` decides for real. `ipKey` is the scan
   * key of the client (`scanIpKey`).
   */
  admission(groupId: string, ipKey: string): ScanRefusal | null;
  /**
   * A mark of the drops so far. A request takes it before its auth reads the group, and gives it
   * to `submit`. See `submit`.
   */
  dropMark(): number;
  /**
   * Takes one scan of the group quota and queues the image, in one synchronous step. Returns the
   * job ID, or the refusal (and uses no quota). `since` is the `dropMark` the request took before
   * its auth. When `dropGroup` ran for the group after that mark, the request is refused with
   * `dropped`: an upload that was still streaming when a group delete or a link rotation landed
   * must not queue a job after `dropGroup` (scan drop race, M5 review, U12).
   */
  submit(
    groupId: string,
    ipKey: string,
    baseCurrency: string,
    image: ScanImage,
    since: number,
  ): { ok: true; jobId: string } | ScanRefusal;
  /**
   * The state of a job of this group, or null (no such job, another group's job, or expired). A
   * finished job (`done` or `failed`) is deleted by this read: the next read gets null.
   */
  read(groupId: string, jobId: string): ScanJobView | null;
  /**
   * Drops every job of the group, in all states: a queued job never reaches the runtime, a
   * running one is aborted, and an unread result is gone. Called after a group delete and a link
   * rotation (M5 review, U12). The quota and GPU seconds already used stay used. It also leaves a short
   * marker, kept for `jobTtlSeconds`, so a request that began before the drop cannot queue a job
   * after it (see `submit`).
   */
  dropGroup(groupId: string): void;
  /** Drops the jobs that are past their time limit. Also runs on a timer. */
  sweep(): void;
  stats(): ScanStats;
  /** Stops the timer, aborts running jobs, and drops every job. */
  close(): void;
}

interface Job {
  readonly id: string;
  readonly groupId: string;
  /** Scan key of the client IP. A map key only: never logged or returned. */
  readonly ipKey: string;
  readonly baseCurrency: string;
  readonly expiresAt: number;
  state: 'queued' | 'running' | 'done' | 'failed';
  image: ScanImage | null;
  controller: AbortController | null;
  result: { draft: ScanDraft; warnings: ScanWarning[] } | null;
  reason: ScanFailureReason | null;
}

/** Builds the scan service. Call `close` on shutdown. */
export function createScanService(options: ScanServiceOptions): ScanService {
  const { runtime, settings, limits } = options;
  const now = options.now ?? (() => Date.now());
  const quota = createRateLimiter({
    budget: { max: limits.perGroupPerDay, windowSeconds: DAY_SECONDS },
    maxKeys: options.maxTrackedKeys,
    now,
  });
  const gpu = createGpuBudget({
    budget: limits.gpuSecondsPerIp,
    maxKeys: options.maxTrackedKeys,
    now,
  });
  const jobs = new Map<string, Job>();
  /**
   * The fair queue (M5 review, U2): one list for each IP key, in the order the keys came. `pump` takes
   * the first job of the first key and moves that key to the back, so a new client waits behind
   * at most one job of each other client.
   */
  const queues = new Map<string, Job[]>();
  let queued = 0;
  let running = 0;
  let closed = false;
  /** Count of `dropGroup` calls. A request keeps the count it saw before its auth. */
  let drops = 0;
  /**
   * The last drop of each group: its count and its time. Kept `jobTtlSeconds`, far longer than an
   * upload may take (the body deadline), then swept. In drop order, so the sweep stops early.
   */
  const dropped = new Map<string, { mark: number; at: number }>();

  /** Removes a job and everything it holds. A running job is aborted. */
  function drop(job: Job): void {
    jobs.delete(job.id);
    const list = queues.get(job.ipKey);
    const at = list === undefined ? -1 : list.indexOf(job);
    if (list !== undefined && at >= 0) {
      list.splice(at, 1);
      queued -= 1;
      if (list.length === 0) queues.delete(job.ipKey);
    }
    job.image = null;
    job.result = null;
    job.controller?.abort();
  }

  /** The next job of the fair queue, or undefined. */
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

  /** Jobs that wait or run for this IP key and for this group. */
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

  function refusal(groupId: string, ipKey: string): ScanRefusal | null {
    // One client may hold only a few places, whatever the number of its groups (M5 review, U2).
    const counts = active(groupId, ipKey);
    if (counts.ip >= limits.maxActiveJobsPerIp || counts.group >= limits.maxActiveJobsPerGroup) {
      return { ok: false, reason: 'rate', retryAfterSeconds: limits.queueRetrySeconds };
    }
    const seconds = gpu.check(ipKey);
    if (!seconds.allowed) {
      return { ok: false, reason: 'rate', retryAfterSeconds: seconds.retryAfterSeconds };
    }
    // The queue is full when every place runs and every waiting place is taken.
    const full = running >= settings.concurrency && queued >= settings.queueLength;
    if (full || jobs.size >= limits.maxRetainedJobs) {
      return { ok: false, reason: 'busy', retryAfterSeconds: limits.queueRetrySeconds };
    }
    return null;
  }

  function finish(job: Job, result: Job['result'], reason: ScanFailureReason | null): void {
    // A job that was dropped meanwhile (time limit, close) is not brought back.
    if (jobs.get(job.id) !== job) return;
    job.state = reason === null ? 'done' : 'failed';
    job.result = result;
    job.reason = reason;
    if (reason !== null) {
      options.onFailure?.(reason);
      // The GPU did no work when the runtime was not reached: give the scan back.
      if (reason === 'runtime_unavailable') quota.refund(job.groupId);
    }
  }

  async function run(job: Job): Promise<void> {
    job.state = 'running';
    running += 1;
    const startedAt = now();
    const controller = new AbortController();
    job.controller = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, settings.timeoutMs);
    try {
      const image = job.image;
      if (image === null) throw new ScanRuntimeError('internal');
      // A runtime that ignores the abort signal must not hold the job: race it with the signal.
      const aborted = new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('aborted')), {
          once: true,
        });
      });
      aborted.catch(() => undefined);
      const answer = await Promise.race([runtime.infer(image, controller.signal), aborted]);
      const output = parseModelOutput(answer);
      const built = output === null ? null : buildDraft(output, job.baseCurrency);
      // The whole answer of the job route must pass its schema, or the read-once job would be lost
      // to a parse failure in the app (M5 review, U10). Checked here, before the result is stored.
      const answerOk =
        built !== null &&
        ScanJobResponse.safeParse({
          job_id: job.id,
          status: 'done',
          draft: built.draft,
          warnings: built.warnings,
        }).success;
      if (built === null || !answerOk) finish(job, null, 'bad_output');
      else finish(job, built, null);
    } catch (err) {
      const reason: ScanFailureReason = timedOut
        ? 'timeout'
        : err instanceof ScanRuntimeError
          ? err.reason
          : 'internal';
      finish(job, null, reason);
    } finally {
      clearTimeout(timer);
      // The image is dropped as soon as the inference ends, whatever the outcome.
      job.image = null;
      job.controller = null;
      running -= 1;
      // The IP key pays the seconds the job held the GPU, whatever the outcome (M5 review, U2).
      gpu.charge(job.ipKey, (now() - startedAt) / 1000);
      pump();
    }
  }

  function pump(): void {
    while (!closed && running < settings.concurrency) {
      const next = nextJob();
      if (next === undefined) return;
      void run(next);
    }
  }

  const timer = setInterval(
    sweep,
    Math.min(MAX_SWEEP_MS, Math.max(1_000, (limits.jobTtlSeconds * 1000) / 2)),
  );
  timer.unref();

  return {
    enabled: () => !closed && (options.enabled?.() ?? true),

    admission(groupId, ipKey) {
      sweep();
      const busy = refusal(groupId, ipKey);
      if (busy !== null) return busy;
      const q = quota.check(groupId);
      if (!q.allowed) return { ok: false, reason: 'quota', retryAfterSeconds: q.retryAfterSeconds };
      return null;
    },

    dropMark: () => drops,

    submit(groupId, ipKey, baseCurrency, image, since) {
      sweep();
      // A delete or a rotation landed while this upload streamed: its auth may be stale.
      const last = dropped.get(groupId);
      if (last !== undefined && last.mark > since) {
        return { ok: false, reason: 'dropped', retryAfterSeconds: 0 };
      }
      const busy = refusal(groupId, ipKey);
      if (busy !== null) return busy;
      const q = quota.take(groupId);
      if (!q.allowed) return { ok: false, reason: 'quota', retryAfterSeconds: q.retryAfterSeconds };
      const job: Job = {
        id: randomBytes(16).toString('base64url'),
        groupId,
        ipKey,
        baseCurrency,
        expiresAt: now() + limits.jobTtlSeconds * 1000,
        state: 'queued',
        image,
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

    read(groupId, jobId) {
      sweep();
      const job = jobs.get(jobId);
      if (job === undefined || job.groupId !== groupId) return null;
      if (job.state === 'queued' || job.state === 'running') return { status: job.state };
      // The first read of a finished job takes its data out of memory.
      const view: ScanJobView =
        job.state === 'done' && job.result !== null
          ? { status: 'done', draft: job.result.draft, warnings: job.result.warnings }
          : { status: 'failed', reason: job.reason ?? 'internal' };
      drop(job);
      return view;
    },

    dropGroup(groupId) {
      for (const job of [...jobs.values()]) if (job.groupId === groupId) drop(job);
      drops += 1;
      // Delete first, so the map stays in drop order for the sweep.
      dropped.delete(groupId);
      dropped.set(groupId, { mark: drops, at: now() });
    },

    sweep,

    stats() {
      sweep();
      let images = 0;
      let results = 0;
      for (const job of jobs.values()) {
        if (job.image !== null) images += 1;
        if (job.result !== null) results += 1;
      }
      return { jobs: jobs.size, queued, running, images, results };
    },

    close() {
      closed = true;
      clearInterval(timer);
      for (const job of [...jobs.values()]) drop(job);
      dropped.clear();
    },
  };
}
