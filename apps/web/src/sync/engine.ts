import { liveQuery, type Subscription } from '../db/live';
import { askPersistentStorage } from '../db/persist';
import { pullEvents, pushEvents } from '../api/client';
import { openGroupStream } from '../api/stream';
import { getDb, type BalanceDb } from '../db/schema';
import { forgetDeletedGroup } from '../group/deleted';
import { groupRange } from '../group/local';
import { recoverCredentials } from '../group/security';
import { createStore, type Store } from '../state/create-store';
import { setPendingCount, setSyncError, setSyncing } from '../state/sync-status';
import { CLOCK_NOTICE_KEY, MAX_AUTO_RETRIES, PERIODIC_PULL_MS, PULL_PAGE_LIMIT } from './constants';
import { createLiveStream, timerSlot, type StreamFn } from './live-stream';
import { createGroupLock, type LockMode } from './lock';
import type { PushFn } from './outbox';
import type { PullFn } from './pull';
import type { AfterPullHook } from './rates';
import {
  isLocked,
  newRunFlags,
  runOnce,
  type EngineStatus,
  type RunContext,
  type RunFlags,
  type RunResult,
} from './run';
import { countWaiting, isWaiting } from './waiting';

export { backoffDelay } from './backoff';
export type { StreamFn } from './live-stream';
export type { EngineStatus, RunResult } from './run';

/**
 * What starts a run. `fresh`: a new reason to try, so the backoff starts again. `unblock`: a
 * deliberate trigger that tries a push the group quota stopped. `notice` is the live stream.
 */
const TRIGGERS = {
  start: { fresh: true, unblock: true },
  outbox: { fresh: true, unblock: false },
  online: { fresh: true, unblock: false },
  visible: { fresh: true, unblock: false },
  retry: { fresh: true, unblock: true },
  manual: { fresh: true, unblock: true },
  periodic: { fresh: false, unblock: false },
  backoff: { fresh: false, unblock: false },
  notice: { fresh: false, unblock: false },
} as const satisfies Record<string, { fresh: boolean; unblock: boolean }>;

type SyncTrigger = keyof typeof TRIGGERS;

/**
 * Options of `createSyncEngine`. Everything but `groupId` has a production default. `random`:
 * backoff jitter in [0, 1). `target`: source of `online` and `visibilitychange` (null: none).
 * `reportStatus`: drive the pill (state/sync-status). `recover`: settle a lost rotation or PIN
 * change before the link counts as invalid. `stream: null` pulls on a timer. `afterPull` runs
 * inside the lock and must not throw.
 */
export interface SyncEngineOptions {
  groupId: string;
  db?: BalanceDb;
  push?: PushFn;
  pull?: PullFn;
  pullLimit?: number;
  random?: () => number;
  now?: () => number;
  isOnline?: () => boolean;
  target?: Window | null;
  lockMode?: LockMode;
  reportStatus?: boolean;
  recover?: (groupId: string) => Promise<boolean>;
  stream?: StreamFn | null;
  afterPull?: AfterPullHook;
  onDeleted?: (groupId: string) => Promise<void>;
}

/**
 * Sync engine of one group (02 Architecture section 7). `start` attaches the triggers and runs
 * once; `stop` detaches them. `requestSync` asks for a run soon: runs asked for during a run
 * collapse into one follow-up run, which `syncNow` waits for.
 */
export interface SyncEngine {
  readonly groupId: string;
  readonly status: Store<EngineStatus>;
  start(): void;
  stop(): void;
  requestSync(trigger?: SyncTrigger): void;
  syncNow(trigger?: SyncTrigger): Promise<RunResult>;
  /** Hides the clock notice for good on this device. */
  dismissClockNotice(): Promise<void>;
}

/** The status of a new engine. */
const IDLE: Omit<EngineStatus, 'groupId'> = {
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
};

/**
 * Watches the outbox of a group: `onChange` gets the rows waiting for a push, and whether a new
 * waiting row came. Only the keys of the outbox are read, and the rows that are new since the
 * last look: a whole import can sit in the outbox while it is pushed, and this runs on every
 * change.
 */
function watchOutbox(
  db: BalanceDb,
  groupId: string,
  onChange: (waiting: number, added: boolean) => void,
): Subscription {
  let seen = new Set<string>();
  const outboxNow = async () => {
    const ids = await db.outbox
      .where('[group_id+local_order]')
      .between(...groupRange(groupId))
      .primaryKeys();
    const fresh = ids.filter((id) => !seen.has(id));
    seen = new Set(ids);
    const added = fresh.length === 0 ? [] : await db.outbox.bulkGet(fresh);
    return { waiting: await countWaiting(groupId, db), added };
  };
  return liveQuery(outboxNow).subscribe({
    next: ({ waiting, added }) =>
      onChange(
        waiting,
        added.some((row) => row !== undefined && isWaiting(row)),
      ),
    // The live query ends; runs from other triggers still work.
    error: () => undefined,
  });
}

/**
 * Runs one at a time: a call during a run gets one follow-up run, shared by every call made
 * meanwhile. The follow-up starts with `again`, once the run in flight has ended.
 */
function runQueue<T>(run: () => Promise<T>) {
  let current: Promise<T> | null = null;
  let next: Promise<T> | null = null;
  return {
    /** The run in flight or the follow-up run, or null. */
    busy: () => next ?? current,
    call(again: () => Promise<T>): Promise<T> {
      if (next !== null) return next;
      if (current === null) {
        current = run().finally(() => {
          current = null;
        });
        return current;
      }
      const follow = () => {
        next = null;
        return again();
      };
      next = current.then(follow, follow);
      return next;
    },
  };
}

/** What the engine does on the browser events of its window. */
interface WindowHandlers {
  online: () => void;
  offline: () => void;
  visibilitychange: () => void;
}

/** Listens to the online, offline and visibility events of a window. Returns the clean-up. */
function listenTo(target: Window, on: WindowHandlers): () => void {
  target.addEventListener('online', on.online);
  target.addEventListener('offline', on.offline);
  target.document?.addEventListener('visibilitychange', on.visibilitychange);
  return () => {
    target.removeEventListener('online', on.online);
    target.removeEventListener('offline', on.offline);
    target.document?.removeEventListener('visibilitychange', on.visibilitychange);
  };
}

/** The parts of a run context that come from the options, with their production defaults. */
function runDefaults(options: SyncEngineOptions, db: BalanceDb, flags: RunFlags) {
  return {
    groupId: options.groupId,
    db,
    push: options.push ?? ((g, t, e) => pushEvents(g, { token: t, grant: flags.grant }, e)),
    pull: options.pull ?? ((g, t, p) => pullEvents(g, { token: t, grant: flags.grant }, p)),
    pullLimit: options.pullLimit ?? PULL_PAGE_LIMIT,
    afterPull: options.afterPull,
    recover:
      options.recover ?? (async (g: string) => (await recoverCredentials(g, db)) === 'promoted'),
    onDeleted: options.onDeleted ?? ((g: string) => forgetDeletedGroup(g, db)),
    random: options.random ?? Math.random,
    isOnline: options.isOnline ?? (() => globalThis.navigator?.onLine ?? true),
    report: options.reportStatus ?? true,
  } satisfies Partial<RunContext>;
}

/**
 * Makes the sync engine for one group. One run: push the outbox in local order, then pull after
 * the cursor until `has_more` is false, then the after-pull hook (run.ts). The push never writes
 * the log; the pull stores the server's events and removes their outbox rows in the same
 * transaction, so the local log is always a gapless prefix of the server log. Runs hold a
 * per-group lock across tabs. Between runs a live stream (or a timer) says when to pull again.
 */
export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const { groupId } = options;
  const db = options.db ?? getDb();
  const flags = newRunFlags();
  const base = runDefaults(options, db, flags);
  const now = options.now ?? (() => Date.now());
  const target = options.target === undefined ? globalThis.window : options.target;
  const openStream = options.stream === undefined ? openGroupStream : options.stream;
  const status = createStore<EngineStatus>({ groupId, ...IDLE });
  const patch = (p: Partial<EngineStatus>) => {
    status.set((s) => ({ ...s, ...p }));
    if (base.report && p.waiting !== undefined) setPendingCount(p.waiting);
    if (base.report && p.error !== undefined) setSyncError(p.error);
  };
  const visible = () => target?.document?.visibilityState !== 'hidden';
  let started = false;
  const runs = runQueue(() => runOnce(ctx));
  const retryTimer = timerSlot();
  let periodicTimer: ReturnType<typeof setInterval> | undefined;
  const cleanups: (() => void)[] = [];
  const ctx: RunContext = {
    ...base,
    lock: createGroupLock(db, groupId, { mode: options.lockMode ?? 'auto', now }),
    flags,
    status,
    patch,
    retryTimer,
    now,
    retry: () => requestSync('backoff'),
    runAgain: () => requestSync('manual'),
    stop,
    detach,
  };

  function syncNow(trigger: SyncTrigger = 'manual'): Promise<RunResult> {
    const rule = TRIGGERS[trigger];
    if (rule.unblock) flags.pushStopped = false;
    if (rule.fresh && status.get().failures >= MAX_AUTO_RETRIES) patch({ failures: 0 });
    if (trigger === 'retry') patch({ failures: 0, error: false });
    return runs.call(() => syncNow(trigger));
  }

  function requestSync(trigger: SyncTrigger = 'manual'): void {
    if (flags.stopped) return;
    if (trigger === 'periodic' && status.get().failures > 0) return;
    // Every run error is counted in the status by the run itself. Never log event data.
    syncNow(trigger).catch(() => undefined);
  }

  /** The pull timer runs while the tab is visible and the stream is not open. */
  function setPeriodic(): void {
    clearInterval(periodicTimer);
    periodicTimer = undefined;
    if (!flags.stopped && target !== null && visible() && !status.get().live && !isLocked(status)) {
      periodicTimer = setInterval(() => requestSync('periodic'), PERIODIC_PULL_MS);
    }
  }

  // The live stream (D08), wanted while sync runs, visible, online, with access.
  const stream =
    openStream === null
      ? null
      : createLiveStream({
          groupId,
          db,
          open: openStream,
          now,
          random: base.random,
          wanted: () =>
            started && !flags.stopped && visible() && base.isOnline() && !isLocked(status),
          stopped: () => flags.stopped,
          busy: runs.busy,
          pull: async () => (await syncNow('notice')) === 'done',
          requestPull: () => requestSync('notice'),
          setLive: (live) => patch({ live }),
          isLive: () => status.get().live,
          setPeriodic,
        });
  const updateStream = () => (stream === null ? setPeriodic() : stream.update());

  function detach(): void {
    stream?.close();
    retryTimer.clear();
    clearInterval(periodicTimer);
    periodicTimer = undefined;
    cleanups.splice(0).forEach((c) => c());
    patch({ nextRetryAt: null });
  }

  /** Browser events: a hidden tab or a device offline closes the stream. */
  const onWindow: WindowHandlers = {
    online: () => {
      requestSync('online');
      updateStream();
    },
    offline: () => updateStream(),
    visibilitychange: () => {
      setPeriodic();
      if (visible()) requestSync('visible');
      updateStream();
    },
  };

  function start(): void {
    if (started || flags.stopped) return;
    started = true;
    const outbox = watchOutbox(db, groupId, (waiting, added) => {
      patch({ waiting });
      if (added) askPersistentStorage();
      if (added && !isLocked(status)) requestSync('outbox');
    });
    cleanups.push(() => outbox.unsubscribe());
    if (target) {
      cleanups.push(listenTo(target, onWindow));
      setPeriodic();
    }
    requestSync('start');
    updateStream();
  }

  function stop(): void {
    if (flags.stopped) return;
    flags.stopped = true;
    detach();
    if (base.report) setSyncing(false);
  }

  async function dismissClockNotice(): Promise<void> {
    patch({ clockAhead: false });
    await db.meta.put({ key: CLOCK_NOTICE_KEY, value: true });
  }

  return { groupId, status, start, stop, requestSync, syncNow, dismissClockNotice };
}
