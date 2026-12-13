import { liveQuery, type Subscription } from 'dexie';
import { ApiError, pullEvents, pushEvents } from '../api/client';
import { openGroupStream, type StreamMessage } from '../api/stream';
import { getDb, type BalanceDb } from '../db/schema';
import { createStore, type Store } from '../state/create-store';
import { setPendingCount, setSyncError, setSyncing } from '../state/sync-status';
import { backoffDelay } from './backoff';
import {
  FAILURES_BEFORE_ERROR,
  LOCK_BUSY_RETRY_MS,
  MAX_AUTO_RETRIES,
  PERIODIC_PULL_MS,
  PULL_PAGE_LIMIT,
  STREAM_CONNECT_TIMEOUT_MS,
  STREAM_IDLE_GRACE_MS,
  STREAM_RETRY_DEFAULT_MS,
  STREAM_STABLE_MS,
} from './constants';
import { createGroupLock, LockLostError, type LockMode } from './lock';
import { forgetDeletedGroup } from '../group/deleted';
import { recoverCredentials } from '../group/security';
import { countWaiting, isWaiting, loadGroupOutbox } from './outbox';
import { GroupGoneError, LogMismatchError, pullToHead, SeqGapError, type PullFn } from './pull';
import type { AfterPullHook } from './rates';
import {
  pushOutbox,
  PushInstanceFullError,
  PushQuotaError,
  type PushFn,
  type PushSummary,
} from './push';

/** Why the last run failed. Null after a good run. */
type SyncProblem =
  | 'network'
  | 'server'
  | 'response'
  | 'gap'
  | 'mismatch'
  | 'quota'
  | 'instance_full'
  /** The member of this device is linked to an account, and this device is not signed in (D51). */
  | 'account';

/** Public state of one engine, for the UI. */
export interface EngineStatus {
  groupId: string;
  /** A run is in progress. */
  running: boolean;
  /** Outbox rows of the group that wait for a push. */
  waiting: number;
  /** Failed runs in a row. */
  failures: number;
  problem: SyncProblem | null;
  /** The member should see "Cannot sync. Retry". */
  error: boolean;
  /** The server refused the group token (401 or 403). The engine stopped. */
  linkInvalid: boolean;
  /**
   * The group was deleted (410 `group_deleted`, D27, O3). The engine stopped and removed the
   * group and its data from this device.
   */
  deleted: boolean;
  /**
   * The group has a PIN and this device holds no valid grant (403 `pin_required`), for example
   * after a member changed the PIN. The engine stopped; the outbox waits. Entering the PIN
   * stores a new grant, which restarts sync.
   */
  pinRequired: boolean;
  /** When the next automatic retry runs (ms since epoch), or null. */
  nextRetryAt: number | null;
  /** The server saw an event time far ahead of its clock: show the one-time clock notice. */
  clockAhead: boolean;
  /**
   * The live update stream is open (D08). While it is not, the engine pulls on a timer while the
   * tab is visible.
   */
  live: boolean;
}

/** How one run ended. */
export type RunResult =
  'done' | 'busy' | 'failed' | 'offline' | 'stopped' | 'link-invalid' | 'deleted';

/**
 * What starts a run. Every trigger but `periodic`, `backoff` and `notice` starts the retry count
 * anew. `notice` is the live stream: a new head, or a stream that ended.
 */
type SyncTrigger =
  | 'start'
  | 'outbox'
  | 'online'
  | 'visible'
  | 'periodic'
  | 'backoff'
  | 'retry'
  | 'manual'
  | 'notice';

/**
 * Opens the live update stream of a group (D08). The API client's `openGroupStream` fits.
 * The messages end when the server closes the stream and throw when it breaks or `signal` aborts.
 */
export type StreamFn = (
  groupId: string,
  auth: { token: string; grant: string | null },
  signal: AbortSignal,
) => Promise<AsyncIterable<StreamMessage>>;

/** Options of `createSyncEngine`. Everything but `groupId` has a production default. */
export interface SyncEngineOptions {
  groupId: string;
  db?: BalanceDb;
  push?: PushFn;
  pull?: PullFn;
  pullLimit?: number;
  /** Random numbers in [0, 1) for backoff jitter. */
  random?: () => number;
  now?: () => number;
  /** False skips network work until an `online` trigger. */
  isOnline?: () => boolean;
  /** Source of `online` and `visibilitychange` events; null for none. Default: `window`. */
  target?: Window | null;
  lockMode?: LockMode;
  /** Drive the shared pill state in state/sync-status. Default true. */
  reportStatus?: boolean;
  /**
   * Settles a rotation or PIN change whose answer was lost, before the engine calls the link
   * invalid. Returns true when this device now uses new credentials. Default: `recoverCredentials`.
   */
  recover?: (groupId: string) => Promise<boolean>;
  /** Live update stream. Default: `openGroupStream`. Null turns it off: the engine pulls on a timer. */
  stream?: StreamFn | null;
  /**
   * Runs after each pull, inside the sync lock: the rate cache and rate confirmations (D13,
   * sync/rates.ts). It must not throw. None by default; `startSync` passes `createRateHook()`.
   */
  afterPull?: AfterPullHook;
  /**
   * Called once when the server says the group was deleted (410 `group_deleted`). Default:
   * `forgetDeletedGroup`, which removes the group and its data from this device.
   */
  onDeleted?: (groupId: string) => Promise<void>;
}

/** Sync engine of one group (02 Architecture section 7). Framework-free. */
export interface SyncEngine {
  readonly groupId: string;
  /** Live status; `status.use()` is a React hook. */
  readonly status: Store<EngineStatus>;
  /** Attaches the triggers and runs once. */
  start(): void;
  /** Detaches every trigger and timer. A run in flight finishes its current step. */
  stop(): void;
  /** Asks for a run soon; runs requested during a run collapse into one follow-up run. */
  requestSync(trigger?: SyncTrigger): void;
  /** Runs now, or right after the current run. Resolves when that run ends. */
  syncNow(trigger?: SyncTrigger): Promise<RunResult>;
  /** Hides the clock notice for good on this device. */
  dismissClockNotice(): Promise<void>;
}

type ErrorKind = SyncProblem | 'link' | 'pin' | 'busy' | 'gone' | 'deleted';

function apiProblem(err: ApiError): ErrorKind {
  if (err.kind === 'network') return 'network';
  if (err.kind === 'response') return 'response';
  if (err.isGroupDeleted) return 'deleted';
  if (err.isPinRequired) return 'pin';
  if (err.isAccountRequired) return 'account';
  if (err.status === 401 || err.status === 403) return 'link';
  return 'server';
}

/** Error classes the engine knows, in the order they are checked. */
const ERROR_KINDS: readonly (readonly [new (...args: never[]) => Error, ErrorKind])[] = [
  [SeqGapError, 'gap'],
  [LogMismatchError, 'mismatch'],
  [PushQuotaError, 'quota'],
  [PushInstanceFullError, 'instance_full'],
  [LockLostError, 'busy'],
  [GroupGoneError, 'gone'],
];

function classify(err: unknown): ErrorKind | null {
  if (err instanceof ApiError) return apiProblem(err);
  return ERROR_KINDS.find(([type]) => err instanceof type)?.[1] ?? null;
}

/** Key in `meta` that marks the clock notice as seen on this device. */
const CLOCK_NOTICE_KEY = 'clock_notice_seen';

/** Problems the member should see at once, without waiting for repeated failures. */
const LOUD: ReadonlySet<SyncProblem> = new Set<SyncProblem>([
  'gap',
  'mismatch',
  'quota',
  'instance_full',
  'account',
]);

/**
 * Makes the sync engine for one group. One run: push the outbox in local order, then pull after
 * the cursor until `has_more` is false. The push never writes the log; the pull stores the
 * server's own events and removes their outbox rows in the same transaction, so the local log
 * is always a gapless prefix of the server log. Runs hold a per-group lock across tabs.
 */
export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const { groupId } = options;
  const db = options.db ?? getDb();
  /** PIN grant of the current run, read with the token from the group row. */
  let grant: string | null = null;
  const push: PushFn = options.push ?? ((g, t, e) => pushEvents(g, { token: t, grant }, e));
  const pull: PullFn = options.pull ?? ((g, t, p) => pullEvents(g, { token: t, grant }, p));
  const recover =
    options.recover ?? (async (g: string) => (await recoverCredentials(g, db)) === 'promoted');
  const pullLimit = options.pullLimit ?? PULL_PAGE_LIMIT;
  const random = options.random ?? Math.random;
  const now = options.now ?? (() => Date.now());
  const isOnline =
    options.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const target = options.target === undefined ? globalThis.window : options.target;
  const report = options.reportStatus ?? true;
  const lock = createGroupLock(db, groupId, { mode: options.lockMode ?? 'auto', now });
  const onDeleted = options.onDeleted ?? ((g: string) => forgetDeletedGroup(g, db));
  const openStream: StreamFn | null =
    options.stream === undefined ? (g, a, signal) => openGroupStream(g, a, signal) : options.stream;

  const status = createStore<EngineStatus>({
    groupId,
    running: false,
    waiting: 0,
    failures: 0,
    problem: null,
    error: false,
    linkInvalid: false,
    deleted: false,
    pinRequired: false,
    nextRetryAt: null,
    clockAhead: false,
    live: false,
  });
  const patch = (p: Partial<EngineStatus>) => {
    status.set((s) => ({ ...s, ...p }));
    if (!report) return;
    if (p.waiting !== undefined) setPendingCount(p.waiting);
    if (p.error !== undefined) setSyncError(p.error);
  };

  /** The group quota refused the push: no more pushes until the member asks again. */
  let pushStopped = false;
  let clockNoticeChecked = false;
  let started = false;
  let stopped = false;
  let current: Promise<RunResult> | null = null;
  let next: Promise<RunResult> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let periodicTimer: ReturnType<typeof setInterval> | undefined;
  let outboxSub: Subscription | undefined;
  const seenWaiting = new Set<string>();
  const cleanups: (() => void)[] = [];
  /** The stream connection now open or opening. `closed` marks one this engine ended itself. */
  let conn: { abort: AbortController; closed: boolean } | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  /** Streams in a row that failed or ended before `STREAM_STABLE_MS`. */
  let streamFailures = 0;
  /** Highest head seq the open stream announced. */
  let noticeHead = 0;
  /** A pull for stream notices is planned or running. */
  let noticeRunning = false;

  const clearRetry = () => {
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    retryTimer = undefined;
  };
  const schedule = (delay: number) => {
    clearRetry();
    if (stopped) return;
    patch({ nextRetryAt: now() + delay });
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      requestSync('backoff');
    }, delay);
  };

  const refreshWaiting = async () => {
    patch({ waiting: await countWaiting(db, groupId) });
  };

  /** Shows the clock notice once: not again after it was dismissed on this device. */
  async function noteClockAhead(): Promise<void> {
    if (clockNoticeChecked) return;
    clockNoticeChecked = true;
    const seen = await db.meta.get(CLOCK_NOTICE_KEY);
    if (seen === undefined) patch({ clockAhead: true });
  }

  async function dismissClockNotice(): Promise<void> {
    patch({ clockAhead: false });
    await db.meta.put({ key: CLOCK_NOTICE_KEY, value: true });
  }

  /** Counts a failed run and plans the next try with backoff. */
  function fail(problem: SyncProblem): RunResult {
    const failures = status.get().failures + 1;
    patch({
      failures,
      problem,
      error: failures >= FAILURES_BEFORE_ERROR || LOUD.has(problem),
    });
    if (failures < MAX_AUTO_RETRIES) schedule(backoffDelay(failures, random));
    return 'failed';
  }

  /** Why a run cannot start now, or null when it can. */
  function blockedResult(): RunResult | null {
    if (stopped) return 'stopped';
    if (status.get().deleted) return 'deleted';
    if (status.get().linkInvalid || status.get().pinRequired) {
      patch({ error: true });
      return 'link-invalid';
    }
    if (!isOnline()) return 'offline';
    return null;
  }

  type Refusal = { kind: 'quota' | 'instance_full' | null };

  /** Push then pull, under the group lock. A refused push is noted in `refusal`. */
  async function syncLocked(token: string, renew: () => Promise<void>, refusal: Refusal) {
    const summary: PushSummary = { requests: 0, confirmed: 0, rejected: 0, clockAhead: false };
    if (!pushStopped) {
      try {
        await pushOutbox(db, groupId, token, push, renew, summary);
      } catch (err) {
        // A full group or server refuses pushes only. Reads still work, so pull anyway.
        if (err instanceof PushQuotaError) refusal.kind = 'quota';
        else if (err instanceof PushInstanceFullError) refusal.kind = 'instance_full';
        else throw err;
      }
    }
    await pullToHead(db, groupId, token, pull, pullLimit, renew);
    await options.afterPull?.({ db, groupId, auth: { token, grant } });
    if (summary.clockAhead) await noteClockAhead();
  }

  /** The result of a run that held the lock. */
  function lockedOutcome(refusal: Refusal, waiting: number): RunResult {
    if (refusal.kind === 'quota' || (pushStopped && waiting > 0)) {
      // Stop pushing. The data stays on this device. No automatic retry: the group stays full
      // until a member frees space, so only a deliberate trigger tries again.
      pushStopped = true;
      patch({ problem: 'quota', error: true });
      return 'failed';
    }
    if (refusal.kind === 'instance_full') return fail('instance_full');
    pushStopped = false;
    patch({ failures: 0, problem: null, error: false });
    return 'done';
  }

  /** The link or PIN no longer works, unless a saved new pair recovers it. */
  async function onRefusedLink(kind: 'link' | 'pin'): Promise<RunResult> {
    // A rotation or PIN change of this device may have gone through with its answer lost.
    // Then the saved new pair works: use it and run again. Nothing in the outbox changes.
    if (await recover(groupId).catch(() => false)) {
      requestSync('manual');
      return 'done';
    }
    patch({
      linkInvalid: kind === 'link',
      pinRequired: kind === 'pin',
      error: true,
      problem: null,
    });
    detach();
    return 'link-invalid';
  }

  /** Handles a known error of a run. */
  async function onRunError(kind: ErrorKind): Promise<RunResult> {
    switch (kind) {
      case 'deleted':
        // The group is gone for good (D27, O3). Stop, then remove it from this device. Unsent
        // changes go too: the server can never take them.
        patch({ deleted: true, error: false, problem: null });
        stop();
        await onDeleted(groupId).catch(() => undefined);
        return 'deleted';
      case 'link':
      case 'pin':
        return onRefusedLink(kind);
      case 'busy':
        schedule(LOCK_BUSY_RETRY_MS);
        return 'busy';
      case 'gone':
        stop();
        return 'stopped';
      default:
        return fail(kind);
    }
  }

  async function runOnce(): Promise<RunResult> {
    const blocked = blockedResult();
    if (blocked !== null) return blocked;
    clearRetry();
    const group = await db.groups.get(groupId);
    if (group === undefined) return 'stopped';
    const token = group.token;
    grant = group.grant ?? null;
    const waiting = await countWaiting(db, groupId);
    patch({ running: true, waiting, nextRetryAt: null });
    if (report && waiting > 0) setSyncing(true);
    try {
      const refusal: Refusal = { kind: null };
      const out = await lock.run((renew) => syncLocked(token, renew, refusal));
      if (!out.acquired) {
        schedule(LOCK_BUSY_RETRY_MS);
        return 'busy';
      }
      return lockedOutcome(refusal, waiting);
    } catch (err) {
      const kind = classify(err);
      if (kind === null) throw err;
      return await onRunError(kind);
    } finally {
      patch({ running: false });
      if (report) setSyncing(false);
      if (!stopped) await refreshWaiting();
    }
  }

  function syncNow(trigger: SyncTrigger = 'manual'): Promise<RunResult> {
    if (trigger === 'retry' || trigger === 'manual' || trigger === 'start') pushStopped = false;
    if (trigger !== 'periodic' && trigger !== 'backoff' && trigger !== 'notice') {
      // A fresh reason to try: the failure cap starts again.
      if (status.get().failures >= MAX_AUTO_RETRIES) patch({ failures: 0 });
      if (trigger === 'retry') patch({ failures: 0, error: false });
    }
    if (next !== null) return next;
    if (current === null) {
      current = runOnce().finally(() => {
        current = null;
      });
      return current;
    }
    next = current.then(
      () => {
        next = null;
        return syncNow(trigger);
      },
      () => {
        next = null;
        return syncNow(trigger);
      },
    );
    return next;
  }

  function requestSync(trigger: SyncTrigger = 'manual'): void {
    if (stopped) return;
    if (trigger === 'periodic' && status.get().failures > 0) return;
    syncNow(trigger).catch(() => {
      // Unknown errors are bugs; the run already reset the status. Never log event data.
    });
  }

  function visible(): boolean {
    return target?.document?.visibilityState !== 'hidden';
  }

  function setPeriodic(): void {
    if (periodicTimer !== undefined) clearInterval(periodicTimer);
    periodicTimer = undefined;
    const s = status.get();
    // An open stream says when to pull. The timer is the fallback while it is not open.
    if (!stopped && target !== null && visible() && !s.live && !s.linkInvalid && !s.pinRequired) {
      periodicTimer = setInterval(() => requestSync('periodic'), PERIODIC_PULL_MS);
    }
  }

  /**
   * Pulls once for a burst of head notices. It waits for the run in flight, which may already
   * pull to that head, and pulls only while the cursor is below the newest notice. So a burst of
   * notices never makes two pulls for the same head.
   */
  async function pullForNotices(): Promise<void> {
    for (;;) {
      for (let busy = next ?? current; busy !== null; busy = next ?? current) {
        await busy.catch(() => 'failed');
      }
      if (stopped) return;
      const cursor = (await db.groups.get(groupId))?.cursor_seq;
      if (cursor === undefined || cursor >= noticeHead) return;
      const wanted = noticeHead;
      const result = await syncNow('notice').catch(() => 'failed');
      // A failed run retries with backoff. A new notice starts again.
      if (result !== 'done') return;
      const after = (await db.groups.get(groupId))?.cursor_seq ?? 0;
      if (after < wanted) return;
    }
  }

  function onHead(seq: number): void {
    if (seq <= noticeHead) return;
    noticeHead = seq;
    if (noticeRunning) return;
    noticeRunning = true;
    void pullForNotices().finally(() => {
      noticeRunning = false;
    });
  }

  /** The stream is wanted: sync runs, the tab is visible, the device is online, access is fine. */
  function wantStream(): boolean {
    const s = status.get();
    return (
      openStream !== null &&
      started &&
      !stopped &&
      visible() &&
      isOnline() &&
      !s.linkInvalid &&
      !s.pinRequired
    );
  }

  function closeStream(): void {
    if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    if (conn !== null) {
      conn.closed = true;
      conn.abort.abort();
      conn = null;
    }
    if (status.get().live) patch({ live: false });
  }

  /** Opens or closes the stream to match `wantStream`. */
  function updateStream(): void {
    if (!wantStream()) {
      closeStream();
      setPeriodic();
      return;
    }
    if (conn === null && reconnectTimer === undefined) void connectStream();
  }

  function reconnectLater(delay: number): void {
    if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      updateStream();
    }, delay);
  }

  /**
   * One stream connection. It pulls on each new head. When it ends or fails it plans the next
   * connection: after the server retry hint, with backoff when streams keep failing, and after
   * `Retry-After` for a 429. A stream that ends, or a 401 or 403, also starts a pull: the pull
   * catches up and finds out why (the link is no longer valid, or the PIN is needed).
   */
  /** What one stream connection learned, for planning the next one. */
  interface StreamRun {
    readonly me: { abort: AbortController; closed: boolean };
    openedAt: number | null;
    retryMs: number;
    idleMs: number;
    refusal: ApiError | null;
  }

  /** Reads the stream's messages until it ends or this engine closes it. */
  async function readStream(run: StreamRun, arm: (ms: number) => void): Promise<void> {
    const group = await db.groups.get(groupId);
    if (group === undefined || run.me.closed) return;
    const auth = { token: group.token, grant: group.grant ?? null };
    const messages = await openStream!(groupId, auth, run.me.abort.signal);
    for await (const m of messages) {
      if (run.me.closed) break;
      if (m.type === 'ready') {
        run.openedAt = now();
        if (m.retryMs !== null) run.retryMs = m.retryMs;
        if (m.heartbeatMs !== null) run.idleMs = m.heartbeatMs * 2 + STREAM_IDLE_GRACE_MS;
        noticeHead = 0;
        patch({ live: true });
        setPeriodic();
      } else if (m.type === 'head') {
        onHead(m.seq);
      }
      arm(run.idleMs);
    }
  }

  /** After a stream ended: maybe pull, then plan the next connection. */
  function afterStream(run: StreamRun): void {
    run.me.abort.abort();
    patch({ live: false });
    setPeriodic();
    const lived = run.openedAt === null ? 0 : now() - run.openedAt;
    streamFailures = lived >= STREAM_STABLE_MS ? 0 : streamFailures + 1;
    const code = run.refusal?.status;
    // Not after a plain network failure before the stream opened: the pull would fail as well.
    if (run.openedAt !== null || code === 401 || code === 403 || code === 410) {
      requestSync('notice');
    }
    const wait = Math.max(
      run.retryMs,
      (run.refusal?.retryAfterSeconds ?? 0) * 1000,
      streamFailures > 0 ? backoffDelay(streamFailures, random) : 0,
    );
    reconnectLater(wait);
  }

  /**
   * One stream connection. It pulls on each new head. When it ends or fails it plans the next
   * connection: after the server retry hint, with backoff when streams keep failing, and after
   * `Retry-After` for a 429. A stream that ends, or a 401 or 403, also starts a pull: the pull
   * catches up and finds out why (the link is no longer valid, or the PIN is needed).
   */
  async function connectStream(): Promise<void> {
    if (openStream === null) return;
    const run: StreamRun = {
      me: { abort: new AbortController(), closed: false },
      openedAt: null,
      retryMs: STREAM_RETRY_DEFAULT_MS,
      idleMs: STREAM_CONNECT_TIMEOUT_MS,
      refusal: null,
    };
    conn = run.me;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const arm = (ms: number) => {
      if (watchdog !== undefined) clearTimeout(watchdog);
      // No block in time: the connection is dead even if the socket looks open.
      watchdog = setTimeout(() => run.me.abort.abort(), ms);
    };
    arm(run.idleMs);
    try {
      await readStream(run, arm);
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'http') run.refusal = err;
    } finally {
      if (watchdog !== undefined) clearTimeout(watchdog);
      if (conn === run.me) conn = null;
    }
    if (run.me.closed || stopped) return;
    afterStream(run);
  }

  function detach(): void {
    closeStream();
    clearRetry();
    if (periodicTimer !== undefined) clearInterval(periodicTimer);
    periodicTimer = undefined;
    outboxSub?.unsubscribe();
    outboxSub = undefined;
    cleanups.splice(0).forEach((c) => c());
    patch({ nextRetryAt: null });
  }

  function start(): void {
    if (started || stopped) return;
    started = true;
    outboxSub = liveQuery(() => loadGroupOutbox(db, groupId)).subscribe({
      next: (rows) => {
        const waiting = rows.filter(isWaiting);
        patch({ waiting: waiting.length });
        let added = false;
        for (const row of waiting) {
          if (!seenWaiting.has(row.id)) {
            seenWaiting.add(row.id);
            added = true;
          }
        }
        if (added && !status.get().linkInvalid && !status.get().pinRequired) requestSync('outbox');
      },
      error: () => {
        // The live query ends; runs from other triggers still work.
      },
    });
    if (target !== null && target !== undefined) {
      const onOnline = () => {
        requestSync('online');
        updateStream();
      };
      // A hidden tab or a device offline closes the stream; showing the tab opens it again.
      const onOffline = () => updateStream();
      const onVisibility = () => {
        setPeriodic();
        if (visible()) requestSync('visible');
        updateStream();
      };
      target.addEventListener('online', onOnline);
      target.addEventListener('offline', onOffline);
      target.document?.addEventListener('visibilitychange', onVisibility);
      cleanups.push(() => {
        target.removeEventListener('online', onOnline);
        target.removeEventListener('offline', onOffline);
        target.document?.removeEventListener('visibilitychange', onVisibility);
      });
      setPeriodic();
    }
    requestSync('start');
    updateStream();
  }

  function stop(): void {
    if (stopped) return;
    stopped = true;
    detach();
    if (report) setSyncing(false);
  }

  return { groupId, status, start, stop, requestSync, syncNow, dismissClockNotice };
}
