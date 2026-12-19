import { liveQuery, type Subscription } from '../db/live';
import {
  ApiError,
  classifyError,
  groupAuth,
  type ErrorTable,
  pullEvents,
  pushEvents,
} from '../api/client';
import { openGroupStream, type StreamMessage } from '../api/stream';
import { getDb, type BalanceDb } from '../db/schema';
import { forgetDeletedGroup } from '../group/deleted';
import { groupRange } from '../group/local';
import { countWaiting, isWaiting } from './waiting';
import { recoverCredentials } from '../group/security';
import { createStore, type Store } from '../state/create-store';
import { setPendingCount, setSyncError, setSyncing } from '../state/sync-status';
import {
  BACKOFF_BASE_MS,
  BACKOFF_JITTER,
  BACKOFF_MAX_MS,
  CLOCK_NOTICE_KEY,
  FAILURES_BEFORE_ERROR,
  LOCK_BUSY_RETRY_MS,
  MAX_AUTO_RETRIES,
  PERIODIC_PULL_MS,
  PULL_PAGE_LIMIT,
  STREAM_CONNECT_TIMEOUT_MS,
  STREAM_IDLE_GRACE_MS,
  STREAM_RETRY_DEFAULT_MS,
  STREAM_STABLE_MS,
  SyncStop,
} from './constants';
import { createGroupLock, type LockMode } from './lock';
import { pushOutbox, type PushFn, type PushSummary } from './outbox';
import { pullToHead, type PullFn } from './pull';
import type { AfterPullHook } from './rates';

/**
 * Delay before retry number `failures` (1 for the first retry): exponential from
 * `BACKOFF_BASE_MS`, capped at `BACKOFF_MAX_MS`, with equal jitter from `random` in [0, 1).
 */
export function backoffDelay(failures: number, random: () => number = Math.random): number {
  const n = Math.max(1, Math.floor(failures));
  const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(n - 1, 30));
  const r = Math.min(Math.max(random(), 0), 1);
  return Math.round(exp * (1 - BACKOFF_JITTER) + exp * BACKOFF_JITTER * r);
}

/** Why the last run failed. `account`: the member is linked to an account, and this device is
 * not signed in to it (D52). */
type SyncProblem =
  'network' | 'server' | 'response' | 'gap' | 'mismatch' | 'quota' | 'instance_full' | 'account';

/** Problems the member should see at once, without waiting for repeated failures. */
const LOUD: readonly SyncProblem[] = ['gap', 'mismatch', 'quota', 'instance_full', 'account'];

/**
 * Public state of one engine, for the UI. `error`: show "Cannot sync. Retry". `linkInvalid`
 * (401, 403), `pinRequired` (403 `pin_required`, D03) and `deleted` (410, D27) stop the engine;
 * entering the PIN or a new link stores new credentials, which restarts sync. `clockAhead`: the
 * server saw an event time far ahead of its clock. `live`: the stream is open (D08).
 */
export interface EngineStatus {
  groupId: string;
  running: boolean;
  /** Outbox rows of the group that wait for a push. */
  waiting: number;
  /** Failed runs in a row. */
  failures: number;
  problem: SyncProblem | null;
  error: boolean;
  linkInvalid: boolean;
  deleted: boolean;
  pinRequired: boolean;
  /** When the next automatic retry runs (ms since epoch), or null. */
  nextRetryAt: number | null;
  clockAhead: boolean;
  live: boolean;
}

/** How one run ended. */
export type RunResult =
  'done' | 'busy' | 'failed' | 'offline' | 'stopped' | 'link-invalid' | 'deleted';

/**
 * What starts a run. `fresh`: a new reason to try, so the failure cap starts again. `unblock`:
 * a deliberate trigger that tries a push the group quota stopped. `notice` is the live stream.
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
 * What a known error of a run means: a problem that counts as a failure, or one of the cases the
 * engine handles on its own (`link`, `pin`, `busy`, `gone`, `deleted`).
 */
type ErrorKind = SyncProblem | 'link' | 'pin' | 'busy' | 'gone' | 'deleted';

/** API errors in the order they are checked. Any other `http` refusal is `server`. */
const API_ERROR_KINDS = [
  [(e) => e.kind === 'network', 'network'],
  [(e) => e.kind === 'response', 'response'],
  [(e) => e.isGroupDeleted, 'deleted'],
  [(e) => e.isPinRequired, 'pin'],
  [(e) => e.isAccountRequired, 'account'],
  [(e) => e.status === 401 || e.status === 403, 'link'],
] as const satisfies ErrorTable<ErrorKind>;

const STOP_KINDS = {
  gap: 'gap',
  mismatch: 'mismatch',
  quota: 'quota',
  instance_full: 'instance_full',
  lock_lost: 'busy',
  gone: 'gone',
} as const satisfies Record<SyncStop['reason'], ErrorKind>;

function classify(err: unknown): ErrorKind | null {
  if (err instanceof SyncStop) return STOP_KINDS[err.reason];
  if (!(err instanceof ApiError)) return null;
  return classifyError(err, API_ERROR_KINDS, 'server');
}

/**
 * Opens the live update stream of a group (D08). The API client's `openGroupStream` fits. The
 * messages end when the server closes the stream and throw when it breaks or `signal` aborts.
 */
export type StreamFn = (
  groupId: string,
  auth: { token: string; grant: string | null },
  signal: AbortSignal,
) => Promise<AsyncIterable<StreamMessage>>;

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

/** A timer slot that holds at most one pending timeout. */
function timerSlot() {
  let id: ReturnType<typeof setTimeout> | undefined;
  return {
    get armed() {
      return id !== undefined;
    },
    set(delay: number, run: () => void) {
      clearTimeout(id);
      id = setTimeout(() => {
        id = undefined;
        run();
      }, delay);
    },
    clear() {
      clearTimeout(id);
      id = undefined;
    },
  };
}

/**
 * Makes the sync engine for one group. One run: push the outbox in local order, then pull after
 * the cursor until `has_more` is false, then the after-pull hook. The push never writes the log;
 * the pull stores the server's events and removes their outbox rows in the same transaction, so
 * the local log is always a gapless prefix of the server log. Runs hold a per-group lock across
 * tabs. Between runs a live stream (or a timer) says when to pull again.
 */
export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const { groupId } = options;
  const db = options.db ?? getDb();
  /** PIN grant of the current run, read with the token from the group row. */
  let grant: string | null = null;
  /** The token of the current run. */
  let token = '';
  const push: PushFn = options.push ?? ((g, t, e) => pushEvents(g, { token: t, grant }, e));
  const pull: PullFn = options.pull ?? ((g, t, p) => pullEvents(g, { token: t, grant }, p));
  const recover =
    options.recover ?? (async (g: string) => (await recoverCredentials(g, db)) === 'promoted');
  const random = options.random ?? Math.random;
  const now = options.now ?? (() => Date.now());
  const isOnline = options.isOnline ?? (() => globalThis.navigator?.onLine ?? true);
  const target = options.target === undefined ? globalThis.window : options.target;
  const report = options.reportStatus ?? true;
  const lock = createGroupLock(db, groupId, { mode: options.lockMode ?? 'auto', now });
  const onDeleted = options.onDeleted ?? ((g: string) => forgetDeletedGroup(g, db));
  const openStream = options.stream === undefined ? openGroupStream : options.stream;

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
    if (report && p.waiting !== undefined) setPendingCount(p.waiting);
    if (report && p.error !== undefined) setSyncError(p.error);
  };
  const locked = () => status.get().linkInvalid || status.get().pinRequired;
  const visible = () => target?.document?.visibilityState !== 'hidden';

  /** The group quota refused the push: no more pushes until a deliberate trigger. */
  let pushStopped = false;
  let clockNoticeChecked = false;
  let started = false;
  let stopped = false;
  let current: Promise<RunResult> | null = null;
  let next: Promise<RunResult> | null = null;
  const retryTimer = timerSlot();
  const reconnectTimer = timerSlot();
  let periodicTimer: ReturnType<typeof setInterval> | undefined;
  let outboxSub: Subscription | undefined;
  const cleanups: (() => void)[] = [];

  const schedule = (delay: number) => {
    retryTimer.clear();
    if (stopped) return;
    patch({ nextRetryAt: now() + delay });
    retryTimer.set(delay, () => requestSync('backoff'));
  };

  /** Counts a failed run and plans the next try with backoff. */
  function fail(problem: SyncProblem): RunResult {
    const failures = status.get().failures + 1;
    patch({
      failures,
      problem,
      error: failures >= FAILURES_BEFORE_ERROR || LOUD.includes(problem),
    });
    if (failures < MAX_AUTO_RETRIES) schedule(backoffDelay(failures, random));
    return 'failed';
  }

  /** Push then pull, under the group lock. A push the quota or a full server refused is noted. */
  async function syncLocked(token: string, renew: () => Promise<void>) {
    const summary: PushSummary = { requests: 0, confirmed: 0, rejected: 0, clockAhead: false };
    let refused: 'quota' | 'instance_full' | null = null;
    if (!pushStopped) {
      try {
        await pushOutbox(db, groupId, token, push, renew, summary);
      } catch (err) {
        // A full group or server refuses pushes only. Reads still work, so pull anyway.
        const reason = err instanceof SyncStop ? err.reason : null;
        if (reason !== 'quota' && reason !== 'instance_full') throw err;
        refused = reason;
      }
    }
    await pullToHead(db, groupId, token, pull, options.pullLimit ?? PULL_PAGE_LIMIT, renew);
    await options.afterPull?.({ db, groupId, auth: { token, grant } });
    // Show the clock notice once: not again after it was dismissed on this device.
    if (summary.clockAhead && !clockNoticeChecked) {
      clockNoticeChecked = true;
      if ((await db.meta.get(CLOCK_NOTICE_KEY)) === undefined) patch({ clockAhead: true });
    }
    return refused;
  }

  /** The result of a run that held the lock. */
  function lockedOutcome(refused: 'quota' | 'instance_full' | null, waiting: number): RunResult {
    if (refused === 'quota' || (pushStopped && waiting > 0)) {
      // The group stays full until a member frees space: no automatic retry. Data stays here.
      pushStopped = true;
      patch({ problem: 'quota', error: true });
      return 'failed';
    }
    if (refused === 'instance_full') return fail('instance_full');
    pushStopped = false;
    patch({ failures: 0, problem: null, error: false });
    return 'done';
  }

  /** What each known error does to the engine. Problems not listed count as a failure. */
  const ON_ERROR: Partial<Record<ErrorKind, () => Promise<RunResult> | RunResult>> = {
    // The group is gone for good (D27, O3). Stop, then forget it on this device.
    deleted: async (): Promise<RunResult> => {
      patch({ deleted: true, error: false, problem: null });
      stop();
      await onDeleted(groupId).catch(() => undefined);
      return 'deleted';
    },
    link: () => onRefusedLink('link'),
    pin: () => onRefusedLink('pin'),
    busy: () => {
      schedule(LOCK_BUSY_RETRY_MS);
      return 'busy';
    },
    gone: () => {
      stop();
      return 'stopped';
    },
  };

  /** The link or PIN no longer works, unless a saved new pair recovers it. */
  async function onRefusedLink(kind: 'link' | 'pin'): Promise<RunResult> {
    // This device got a new link or set a PIN while the run was out with the old pair: the new
    // pair is already stored, so run again with it.
    const row = await db.groups.get(groupId);
    if (row !== undefined && (row.token !== token || (row.grant ?? null) !== grant)) {
      requestSync('manual');
      return 'done';
    }
    // A rotation or PIN change of this device may have gone through with its answer lost. Then
    // the saved new pair works: use it and run again. Nothing in the outbox changes.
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

  /** Why a run cannot start now, or null when it can. */
  function blockedResult(): RunResult | null {
    if (stopped) return 'stopped';
    if (status.get().deleted) return 'deleted';
    if (locked()) {
      patch({ error: true });
      return 'link-invalid';
    }
    return isOnline() ? null : 'offline';
  }

  async function runOnce(): Promise<RunResult> {
    const blocked = blockedResult();
    if (blocked !== null) return blocked;
    retryTimer.clear();
    const group = await db.groups.get(groupId);
    if (group === undefined) return 'stopped';
    grant = group.grant ?? null;
    token = group.token;
    const waiting = await countWaiting(groupId, db);
    patch({ running: true, waiting, nextRetryAt: null });
    if (report && waiting > 0) setSyncing(true);
    try {
      const out = await lock.run((renew) => syncLocked(group.token, renew));
      if (out.acquired) return lockedOutcome(out.value, waiting);
      schedule(LOCK_BUSY_RETRY_MS);
      return 'busy';
    } catch (err) {
      const kind = classify(err);
      if (kind === null) throw err;
      return await (ON_ERROR[kind]?.() ?? fail(kind as SyncProblem));
    } finally {
      patch({ running: false });
      if (report) setSyncing(false);
      if (!stopped) patch({ waiting: await countWaiting(groupId, db) });
    }
  }

  function syncNow(trigger: SyncTrigger = 'manual'): Promise<RunResult> {
    const rule = TRIGGERS[trigger];
    if (rule.unblock) pushStopped = false;
    if (rule.fresh && status.get().failures >= MAX_AUTO_RETRIES) patch({ failures: 0 });
    if (trigger === 'retry') patch({ failures: 0, error: false });
    if (next !== null) return next;
    if (current === null) {
      current = runOnce().finally(() => {
        current = null;
      });
      return current;
    }
    const again = () => {
      next = null;
      return syncNow(trigger);
    };
    next = current.then(again, again);
    return next;
  }

  function requestSync(trigger: SyncTrigger = 'manual'): void {
    if (stopped) return;
    if (trigger === 'periodic' && status.get().failures > 0) return;
    // Unknown errors are bugs; the run already reset the status. Never log event data.
    syncNow(trigger).catch(() => undefined);
  }

  /** The pull timer runs while the tab is visible and the stream is not open. */
  function setPeriodic(): void {
    clearInterval(periodicTimer);
    periodicTimer = undefined;
    if (!stopped && target !== null && visible() && !status.get().live && !locked()) {
      periodicTimer = setInterval(() => requestSync('periodic'), PERIODIC_PULL_MS);
    }
  }

  // The live stream (D08). `conn` is the connection now open or opening; `closed` marks one this
  // engine ended itself.
  let conn: { abort: AbortController; closed: boolean } | null = null;
  /** Streams in a row that failed or ended before `STREAM_STABLE_MS`. */
  let streamFailures = 0;
  /** Highest head seq the open stream announced. */
  let noticeHead = 0;
  /** A pull for stream notices is planned or running. */
  let noticeRunning = false;

  const cursor = async () => (await db.groups.get(groupId))?.cursor_seq;

  /**
   * Pulls once for a burst of head notices. It waits for the run in flight, which may already
   * pull to that head, and pulls only while the cursor is below the newest notice.
   */
  async function pullForNotices(): Promise<void> {
    for (;;) {
      for (let busy = next ?? current; busy !== null; busy = next ?? current) {
        await busy.catch(() => 'failed');
      }
      const before = await cursor();
      if (stopped || before === undefined || before >= noticeHead) return;
      const wanted = noticeHead;
      // A failed run retries with backoff. A new notice starts again.
      if ((await syncNow('notice').catch(() => 'failed')) !== 'done') return;
      if (((await cursor()) ?? 0) < wanted) return;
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

  function closeStream(): void {
    reconnectTimer.clear();
    if (conn !== null) {
      conn.closed = true;
      conn.abort.abort();
      conn = null;
    }
    if (status.get().live) patch({ live: false });
  }

  /** Opens or closes the stream: it is wanted while sync runs, visible, online, with access. */
  function updateStream(): void {
    const wanted = openStream !== null && started && !stopped && visible() && isOnline();
    if (!wanted || locked()) {
      closeStream();
      setPeriodic();
    } else if (conn === null && !reconnectTimer.armed) {
      void connectStream(openStream);
    }
  }

  /**
   * One stream connection. It pulls on each new head. When it ends or fails it plans the next
   * connection: after the server retry hint, with backoff when streams keep failing, and after
   * `Retry-After` for a 429. A stream that ended, or a 401, 403 or 410, also starts a pull: the
   * pull catches up and finds out why.
   */
  async function connectStream(open: StreamFn): Promise<void> {
    const me = { abort: new AbortController(), closed: false };
    conn = me;
    let openedAt: number | null = null;
    let retryMs = STREAM_RETRY_DEFAULT_MS;
    let refusal: ApiError | null = null;
    // No block in time: the connection is dead even if the socket looks open.
    const watchdog = timerSlot();
    const arm = (ms: number) => watchdog.set(ms, () => me.abort.abort());
    let idleMs = STREAM_CONNECT_TIMEOUT_MS;
    arm(idleMs);
    const onMessage = (m: StreamMessage) => {
      if (m.type === 'ready') {
        openedAt = now();
        retryMs = m.retryMs ?? retryMs;
        if (m.heartbeatMs !== null) idleMs = m.heartbeatMs * 2 + STREAM_IDLE_GRACE_MS;
        noticeHead = 0;
        patch({ live: true });
        setPeriodic();
      } else if (m.type === 'head') {
        onHead(m.seq);
      }
      arm(idleMs);
    };
    try {
      const group = await db.groups.get(groupId);
      const messages =
        group === undefined || me.closed
          ? []
          : await open(groupId, groupAuth(group), me.abort.signal);
      for await (const m of messages) {
        if (me.closed) break;
        onMessage(m);
      }
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'http') refusal = err;
    } finally {
      watchdog.clear();
      if (conn === me) conn = null;
    }
    if (me.closed || stopped) return;
    me.abort.abort();
    patch({ live: false });
    setPeriodic();
    const lived = openedAt === null ? 0 : now() - openedAt;
    streamFailures = lived >= STREAM_STABLE_MS ? 0 : streamFailures + 1;
    // Not after a plain network failure before the stream opened: the pull would fail as well.
    if (openedAt !== null || [401, 403, 410].includes(refusal?.status ?? 0)) {
      requestSync('notice');
    }
    const wait = Math.max(
      retryMs,
      (refusal?.retryAfterSeconds ?? 0) * 1000,
      streamFailures > 0 ? backoffDelay(streamFailures, random) : 0,
    );
    reconnectTimer.set(wait, updateStream);
  }

  function detach(): void {
    closeStream();
    retryTimer.clear();
    clearInterval(periodicTimer);
    periodicTimer = undefined;
    outboxSub?.unsubscribe();
    outboxSub = undefined;
    cleanups.splice(0).forEach((c) => c());
    patch({ nextRetryAt: null });
  }

  /** Browser events and what each does. A hidden tab or a device offline closes the stream. */
  const WINDOW_EVENTS = {
    online: () => {
      requestSync('online');
      updateStream();
    },
    offline: () => updateStream(),
  };
  const onVisibility = () => {
    setPeriodic();
    if (visible()) requestSync('visible');
    updateStream();
  };

  function start(): void {
    if (started || stopped) return;
    started = true;
    // Only the keys of the outbox are read, and the rows that are new since the last look: a
    // whole import can sit in the outbox while it is pushed, and this runs on every change.
    let seen = new Set<string>();
    const outboxNow = async () => {
      const range = groupRange(groupId);
      const ids = await db.outbox
        .where('[group_id+local_order]')
        .between(...range)
        .primaryKeys();
      const fresh = ids.filter((id) => !seen.has(id));
      seen = new Set(ids);
      const added = fresh.length === 0 ? [] : await db.outbox.bulkGet(fresh);
      return { waiting: await countWaiting(groupId, db), added };
    };
    outboxSub = liveQuery(outboxNow).subscribe({
      next: ({ waiting, added }) => {
        patch({ waiting });
        if (added.some((row) => row !== undefined && isWaiting(row)) && !locked()) {
          requestSync('outbox');
        }
      },
      // The live query ends; runs from other triggers still work.
      error: () => undefined,
    });
    if (target) {
      for (const [name, handler] of Object.entries(WINDOW_EVENTS)) {
        target.addEventListener(name, handler);
        cleanups.push(() => target.removeEventListener(name, handler));
      }
      target.document?.addEventListener('visibilitychange', onVisibility);
      cleanups.push(() => target.document?.removeEventListener('visibilitychange', onVisibility));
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

  async function dismissClockNotice(): Promise<void> {
    patch({ clockAhead: false });
    await db.meta.put({ key: CLOCK_NOTICE_KEY, value: true });
  }

  return { groupId, status, start, stop, requestSync, syncNow, dismissClockNotice };
}
