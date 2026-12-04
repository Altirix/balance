import { liveQuery, type Subscription } from 'dexie';
import { ApiError, pullEvents, pushEvents } from '../api/client';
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
} from './constants';
import { createGroupLock, LockLostError, type LockMode } from './lock';
import { recoverCredentials } from '../group/security';
import { isWaiting, loadGroupOutbox } from './outbox';
import { GroupGoneError, LogMismatchError, pullToHead, SeqGapError, type PullFn } from './pull';
import {
  pushOutbox,
  PushInstanceFullError,
  PushQuotaError,
  type PushFn,
  type PushSummary,
} from './push';

/** Why the last run failed. Null after a good run. */
export type SyncProblem =
  'network' | 'server' | 'response' | 'gap' | 'mismatch' | 'quota' | 'instance_full';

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
   * The group has a PIN and this device holds no valid grant (403 `pin_required`), for example
   * after a member changed the PIN. The engine stopped; the outbox waits. Entering the PIN
   * stores a new grant, which restarts sync.
   */
  pinRequired: boolean;
  /** When the next automatic retry runs (ms since epoch), or null. */
  nextRetryAt: number | null;
  /** The server saw an event time far ahead of its clock: show the one-time clock notice. */
  clockAhead: boolean;
}

/** How one run ended. */
export type RunResult = 'done' | 'busy' | 'failed' | 'offline' | 'stopped' | 'link-invalid';

/** What starts a run. Every trigger but `periodic` and `backoff` starts the retry count anew. */
export type SyncTrigger =
  'start' | 'outbox' | 'online' | 'visible' | 'periodic' | 'backoff' | 'retry' | 'manual';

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
}

/** Sync engine of one group (02 Architecture section 3). Framework-free. */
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

function classify(err: unknown): SyncProblem | 'link' | 'pin' | 'busy' | 'gone' | null {
  if (err instanceof ApiError) {
    if (err.kind === 'network') return 'network';
    if (err.kind === 'response') return 'response';
    if (err.isPinRequired) return 'pin';
    if (err.status === 401 || err.status === 403) return 'link';
    return 'server';
  }
  if (err instanceof SeqGapError) return 'gap';
  if (err instanceof LogMismatchError) return 'mismatch';
  if (err instanceof PushQuotaError) return 'quota';
  if (err instanceof PushInstanceFullError) return 'instance_full';
  if (err instanceof LockLostError) return 'busy';
  if (err instanceof GroupGoneError) return 'gone';
  return null;
}

/** Key in `meta` that marks the clock notice as seen on this device. */
const CLOCK_NOTICE_KEY = 'clock_notice_seen';

/** Problems the member should see at once, without waiting for repeated failures. */
const LOUD: ReadonlySet<SyncProblem> = new Set<SyncProblem>([
  'gap',
  'mismatch',
  'quota',
  'instance_full',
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
    options.recover ??
    (async (g: string) => (await recoverCredentials(g, db)) === 'promoted');
  const pullLimit = options.pullLimit ?? PULL_PAGE_LIMIT;
  const random = options.random ?? Math.random;
  const now = options.now ?? (() => Date.now());
  const isOnline =
    options.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const target = options.target === undefined ? globalThis.window : options.target;
  const report = options.reportStatus ?? true;
  const lock = createGroupLock(db, groupId, { mode: options.lockMode ?? 'auto', now });

  const status = createStore<EngineStatus>({
    groupId,
    running: false,
    waiting: 0,
    failures: 0,
    problem: null,
    error: false,
    linkInvalid: false,
    pinRequired: false,
    nextRetryAt: null,
    clockAhead: false,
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
    const rows = await loadGroupOutbox(db, groupId);
    patch({ waiting: rows.filter(isWaiting).length });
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

  async function runOnce(): Promise<RunResult> {
    if (stopped) return 'stopped';
    if (status.get().linkInvalid || status.get().pinRequired) {
      patch({ error: true });
      return 'link-invalid';
    }
    if (!isOnline()) return 'offline';
    clearRetry();
    const group = await db.groups.get(groupId);
    if (group === undefined) return 'stopped';
    const token = group.token;
    grant = group.grant ?? null;
    const waiting = (await loadGroupOutbox(db, groupId)).filter(isWaiting).length;
    patch({ running: true, waiting, nextRetryAt: null });
    if (report && waiting > 0) setSyncing(true);
    try {
      const refusal: { kind: 'quota' | 'instance_full' | null } = { kind: null };
      const out = await lock.run(async (renew) => {
        const summary: PushSummary = {
          requests: 0,
          confirmed: 0,
          conflicts: 0,
          rejected: 0,
          clockAhead: false,
        };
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
        if (summary.clockAhead) await noteClockAhead();
      });
      if (!out.acquired) {
        schedule(LOCK_BUSY_RETRY_MS);
        return 'busy';
      }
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
    } catch (err) {
      const kind = classify(err);
      if (kind === null) throw err;
      if (kind === 'link' || kind === 'pin') {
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
      if (kind === 'busy') {
        schedule(LOCK_BUSY_RETRY_MS);
        return 'busy';
      }
      if (kind === 'gone') {
        stop();
        return 'stopped';
      }
      return fail(kind);
    } finally {
      patch({ running: false });
      if (report) setSyncing(false);
      if (!stopped) await refreshWaiting();
    }
  }

  function syncNow(trigger: SyncTrigger = 'manual'): Promise<RunResult> {
    if (trigger === 'retry' || trigger === 'manual' || trigger === 'start') pushStopped = false;
    if (trigger !== 'periodic' && trigger !== 'backoff') {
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
    if (!stopped && target !== null && visible()) {
      periodicTimer = setInterval(() => requestSync('periodic'), PERIODIC_PULL_MS);
    }
  }

  function detach(): void {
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
      const onOnline = () => requestSync('online');
      const onVisibility = () => {
        setPeriodic();
        if (visible()) requestSync('visible');
      };
      target.addEventListener('online', onOnline);
      target.document?.addEventListener('visibilitychange', onVisibility);
      cleanups.push(() => {
        target.removeEventListener('online', onOnline);
        target.document?.removeEventListener('visibilitychange', onVisibility);
      });
      setPeriodic();
    }
    requestSync('start');
  }

  function stop(): void {
    if (stopped) return;
    stopped = true;
    detach();
    if (report) setSyncing(false);
  }

  return { groupId, status, start, stop, requestSync, syncNow, dismissClockNotice };
}
