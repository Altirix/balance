import { MAX_PULL_LIMIT, newId } from '@balance/schema';
import {
  ApiError,
  classifyError,
  groupAuth,
  pullEvents,
  pushEvents,
  type ErrorTable,
} from '../api/client';
import { openGroupStream, type StreamMessage } from '../api/stream';
import { liveQuery, type Subscription } from '../db/live';
import {
  askPersistentStorage,
  getDb,
  groupRange,
  isStorageFull,
  type BalanceDb,
} from '../db/store';
import { isRecord } from '../db/record';
import { forgetDeletedGroup } from '../group/deleted';
import { recoverCredentials } from '../group/security';
import { createStore, type Store } from '../state/store';
import { setPendingCount, setSyncError, setSyncing } from '../state/sync-status';
import { LOCK_NAME_PREFIX, SyncStop } from './constants';
import { countWaiting, isWaiting, pushOutbox, type PushFn, type PushSummary } from './outbox';
import { pullToHead, type PullFn } from './pull';
import type { AfterPullHook } from './rates';

/*
 * The sync engine of one group (02 Architecture 7.4 and 8). A trigger starts a run: push the
 * outbox, pull to the head, run the after-pull hook, all under a lock shared by the tabs. How the
 * run ended moves the engine to its next phase in `settle`. Between runs a live stream (or a
 * timer) says when to pull again.
 */

/** Retry delays: exponential from base to max, with equal jitter (between 1 - JITTER and 1). */
const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_MAX_MS = 5 * 60_000;
const BACKOFF_JITTER = 0.5;
/** Failures in a row before the pill shows "Cannot sync. Retry". */
export const FAILURES_BEFORE_ERROR = 3;
/** Failures after which a fresh trigger starts the backoff again from zero. */
export const MAX_AUTO_RETRIES = 8;
/** Pull interval while the tab is visible and the live stream is not open. */
const PERIODIC_PULL_MS = 60_000;
/** Wait before a new stream when the server sent no retry hint. */
export const STREAM_RETRY_DEFAULT_MS = 3_000;
const STREAM_CONNECT_TIMEOUT_MS = 30_000;
/** Added to two server heartbeats before a silent stream counts as dead. */
const STREAM_IDLE_GRACE_MS = 10_000;
/** A stream open this long resets the reconnect backoff. */
const STREAM_STABLE_MS = 30_000;
/** Lifetime of the IndexedDB lease when Web Locks are missing. */
export const LOCK_LEASE_MS = 30_000;
const LOCK_BUSY_RETRY_MS = 2_000;
const CLOCK_NOTICE_KEY = 'clock_notice_seen';

/** `account`: the member is linked to an account this device is not signed in to (D52). */
type SyncProblem =
  | 'network'
  | 'server'
  | 'response'
  | 'gap'
  | 'mismatch'
  | 'quota'
  | 'instance_full'
  | 'account'
  | 'storage'
  | 'internal';

/** Problems the member sees at once, without waiting for repeated failures. */
const LOUD: readonly SyncProblem[] = [
  'gap',
  'mismatch',
  'quota',
  'instance_full',
  'account',
  'storage',
];

/**
 * Public state of one engine. `linkInvalid` (401, 403), `pinRequired` (D03) and `deleted` (410,
 * D27) stop it; new credentials start a new engine. `clockAhead`: the server saw an event time far
 * ahead of its clock. `live`: the stream is open (D08).
 */
export interface EngineStatus {
  groupId: string;
  running: boolean;
  waiting: number;
  failures: number;
  problem: SyncProblem | null;
  error: boolean;
  linkInvalid: boolean;
  deleted: boolean;
  pinRequired: boolean;
  nextRetryAt: number | null;
  clockAhead: boolean;
  live: boolean;
}

export type RunResult =
  'done' | 'busy' | 'failed' | 'offline' | 'stopped' | 'link-invalid' | 'deleted';

/**
 *   idle ──trigger──▶ running ──▶ idle | retrying | held | deleted
 *   retrying ──timer or trigger──▶ running
 */
type Phase =
  | { name: 'idle' }
  | { name: 'running' }
  | { name: 'retrying'; at: number }
  | { name: 'held'; reason: 'link' | 'pin' }
  | { name: 'deleted' };

/**
 * How a run ended. `quota`: no automatic retry until a deliberate trigger. `again`: new
 * credentials came while the run used the old ones. `gone`: the group row left this device.
 */
type Outcome =
  | { kind: 'done' }
  | { kind: 'quota' }
  | { kind: 'failed'; problem: SyncProblem }
  | { kind: 'busy' }
  | { kind: 'again' }
  | { kind: 'held'; reason: 'link' | 'pin' }
  | { kind: 'deleted' }
  | { kind: 'gone' };

type ErrorKind = SyncProblem | 'link' | 'pin' | 'busy' | 'gone' | 'deleted';

/** In order; any other `http` refusal is `server`. */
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

/** Every error has a meaning: none stops the engine unseen. */
function classify(err: unknown): ErrorKind {
  if (err instanceof SyncStop) return STOP_KINDS[err.reason];
  if (err instanceof ApiError) return classifyError(err, API_ERROR_KINDS, 'server');
  return isStorageFull(err) ? 'storage' : 'internal';
}

/** Push failures after which the pull would fail the same way. */
const PULL_FAILS_TOO: readonly ErrorKind[] = [
  'storage',
  'internal',
  'network',
  'link',
  'pin',
  'deleted',
  'gone',
  'busy',
];

/**
 * `fresh`: a new reason to try, so the backoff starts again. `unblock`: a deliberate trigger that
 * tries a push the group quota stopped. `notice` is the live stream.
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

/** `openGroupStream` fits. The messages end when the server closes and throw when it breaks. */
export type StreamFn = (
  groupId: string,
  auth: { token: string; grant: string | null },
  signal: AbortSignal,
) => Promise<AsyncIterable<StreamMessage>>;

/**
 * Everything but `groupId` has a production default. `target`: source of `online` and
 * `visibilitychange` (null: none). `recover` settles a lost rotation or PIN change before the
 * link counts as invalid. `stream: null` pulls on a timer. `afterPull` must not throw.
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

/** Delay before retry number `failures` (from 1), with jitter from `random` in [0, 1). */
export function backoffDelay(failures: number, random: () => number = Math.random): number {
  const n = Math.max(1, Math.floor(failures));
  const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(n - 1, 30));
  const r = Math.min(Math.max(random(), 0), 1);
  return Math.round(exp * (1 - BACKOFF_JITTER) + exp * BACKOFF_JITTER * r);
}

/** At most one pending timeout. */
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

/** One run at a time: calls during a run share one follow-up run, started with `again`. */
function runQueue<T>(run: () => Promise<T>) {
  let current: Promise<T> | null = null;
  let next: Promise<T> | null = null;
  return {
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

/**
 * Tells the waiting count, and whether a new waiting row came. Reads only the outbox keys and the
 * rows new since the last look: a whole import can sit in the outbox while it is pushed.
 */
function watchOutbox(
  db: BalanceDb,
  groupId: string,
  onChange: (waiting: number, added: boolean) => void,
): Subscription {
  let seen = new Set<string>();
  const outboxNow = async () => {
    const ids = await db.outbox.keys('[group_id+local_order]', groupRange(groupId));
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
    // Runs from other triggers still work.
    error: () => undefined,
  });
}

/**
 * The engine of one group. Runs asked for during a run collapse into one follow-up run, which
 * `syncNow` waits for.
 */
export class SyncEngine {
  readonly groupId: string;
  readonly status: Store<EngineStatus>;
  private readonly db: BalanceDb;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly isOnline: () => boolean;
  private readonly report: boolean;
  private readonly target: Window | null;
  private readonly openStream: StreamFn | null;
  private readonly lock: GroupLock;
  private readonly push: PushFn;
  private readonly pull: PullFn;
  private readonly recover: (groupId: string) => Promise<boolean>;
  private readonly onDeleted: (groupId: string) => Promise<void>;

  private phase: Phase = { name: 'idle' };
  private started = false;
  private stopped = false;
  /** The group quota refused the push: no more pushes until a deliberate trigger. */
  private pushBlocked = false;
  private clockNoticeChecked = false;
  private auth: { token: string; grant: string | null } = { token: '', grant: null };
  private readonly runs = runQueue(() => this.run());
  private readonly retryTimer = timerSlot();
  private periodicTimer: ReturnType<typeof setInterval> | undefined;
  private readonly cleanups: (() => void)[] = [];

  // The live stream (D08). `closed` marks a connection this engine ended itself.
  private conn: { abort: AbortController; closed: boolean } | null = null;
  private readonly reconnectTimer = timerSlot();
  /** Streams in a row that ended before `STREAM_STABLE_MS`. */
  private streamFailures = 0;
  private noticeHead = 0;
  private noticePulling = false;

  constructor(private readonly options: SyncEngineOptions) {
    this.groupId = options.groupId;
    this.db = options.db ?? getDb();
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? Math.random;
    this.isOnline = options.isOnline ?? (() => globalThis.navigator?.onLine ?? true);
    this.report = options.reportStatus ?? true;
    this.target = options.target === undefined ? globalThis.window : options.target;
    this.openStream = options.stream === undefined ? openGroupStream : options.stream;
    this.lock = createGroupLock(this.db, this.groupId, {
      mode: options.lockMode ?? 'auto',
      now: this.now,
    });
    this.push =
      options.push ??
      ((g, token, events) => pushEvents(g, { token, grant: this.auth.grant }, events));
    this.pull =
      options.pull ?? ((g, token, page) => pullEvents(g, { token, grant: this.auth.grant }, page));
    this.recover =
      options.recover ?? (async (g) => (await recoverCredentials(g, this.db)) === 'promoted');
    this.onDeleted = options.onDeleted ?? ((g) => forgetDeletedGroup(g, this.db));
    this.status = createStore<EngineStatus>({
      groupId: this.groupId,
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
  }

  private patch(p: Partial<EngineStatus>): void {
    this.status.set((s) => ({ ...s, ...p }));
    if (this.report && p.waiting !== undefined) setPendingCount(p.waiting);
    if (this.report && p.error !== undefined) setSyncError(p.error);
  }

  private enter(next: Phase, facts: Partial<EngineStatus> = {}): void {
    this.retryTimer.clear();
    this.phase = next;
    if (next.name === 'retrying') {
      this.retryTimer.set(next.at - this.now(), () => this.requestSync('backoff'));
    }
    this.patch({
      ...facts,
      running: next.name === 'running',
      nextRetryAt: next.name === 'retrying' ? next.at : null,
      linkInvalid: next.name === 'held' && next.reason === 'link',
      pinRequired: next.name === 'held' && next.reason === 'pin',
      deleted: next.name === 'deleted',
    });
    if (next.name === 'held') this.detach();
  }

  private retryIn(delay: number, facts: Partial<EngineStatus> = {}): void {
    this.enter(
      this.stopped ? { name: 'idle' } : { name: 'retrying', at: this.now() + delay },
      facts,
    );
  }

  private async settle(outcome: Outcome): Promise<RunResult> {
    switch (outcome.kind) {
      case 'done':
        this.pushBlocked = false;
        this.enter({ name: 'idle' }, { failures: 0, problem: null, error: false });
        return 'done';
      case 'quota':
        this.pushBlocked = true;
        this.enter({ name: 'idle' }, { problem: 'quota', error: true });
        return 'failed';
      case 'failed': {
        const failures = this.status.get().failures + 1;
        const error = failures >= FAILURES_BEFORE_ERROR || LOUD.includes(outcome.problem);
        const delay = backoffDelay(failures, this.random);
        this.retryIn(delay, { failures, problem: outcome.problem, error });
        return 'failed';
      }
      case 'busy':
        this.retryIn(LOCK_BUSY_RETRY_MS);
        return 'busy';
      case 'again':
        this.enter({ name: 'idle' });
        this.requestSync('manual');
        return 'done';
      case 'held':
        this.enter({ name: 'held', reason: outcome.reason }, { error: true, problem: null });
        return 'link-invalid';
      case 'deleted':
        this.enter({ name: 'deleted' }, { error: false, problem: null });
        this.stop();
        await this.onDeleted(this.groupId).catch(() => undefined);
        return 'deleted';
      case 'gone':
        this.enter({ name: 'idle' });
        this.stop();
        return 'stopped';
    }
  }

  /**
   * A refused link or PIN runs again when this device stored a new pair meanwhile, or when its own
   * rotation or PIN change went through with the answer lost (`recover`). Else the engine is held.
   */
  private async outcomeOf(err: unknown): Promise<Outcome> {
    const kind = classify(err);
    if (kind === 'busy' || kind === 'deleted' || kind === 'gone') return { kind };
    if (kind !== 'link' && kind !== 'pin') return { kind: 'failed', problem: kind };
    const { auth, groupId } = this;
    const row = await this.db.groups.get(groupId);
    const moved =
      row !== undefined && (row.token !== auth.token || (row.grant ?? null) !== auth.grant);
    if (moved || (await this.recover(groupId).catch(() => false))) return { kind: 'again' };
    return { kind: 'held', reason: kind };
  }

  /**
   * A push failure still pulls unless the pull would fail the same way, and is thrown after: one
   * event the server refuses never stops this device from reading the group.
   */
  private async pushThenPull(renew: () => Promise<void>, waiting: number): Promise<Outcome> {
    const { db, groupId, auth } = this;
    const summary: PushSummary = { requests: 0, confirmed: 0, rejected: 0, clockAhead: false };
    let full: 'quota' | 'instance_full' | null = null;
    let pushFailure: { error: unknown } | null = null;
    if (!this.pushBlocked) {
      try {
        await pushOutbox(db, groupId, auth.token, this.push, renew, summary);
      } catch (err) {
        const reason = err instanceof SyncStop ? err.reason : null;
        if (reason === 'quota' || reason === 'instance_full') full = reason;
        else if (PULL_FAILS_TOO.includes(classify(err))) throw err;
        else pushFailure = { error: err };
      }
    }
    const limit = this.options.pullLimit ?? MAX_PULL_LIMIT;
    await pullToHead(db, groupId, auth.token, this.pull, limit, renew);
    await this.options.afterPull?.({ db, groupId, auth });
    if (summary.clockAhead && !this.clockNoticeChecked) {
      this.clockNoticeChecked = true;
      if ((await db.meta.get(CLOCK_NOTICE_KEY)) === undefined) this.patch({ clockAhead: true });
    }
    if (pushFailure !== null) throw pushFailure.error;
    if (full === 'quota' || (this.pushBlocked && waiting > 0)) return { kind: 'quota' };
    if (full === 'instance_full') return { kind: 'failed', problem: 'instance_full' };
    return { kind: 'done' };
  }

  private async run(): Promise<RunResult> {
    if (this.stopped) return 'stopped';
    if (this.phase.name === 'held') {
      this.patch({ error: true });
      return 'link-invalid';
    }
    if (!this.isOnline()) return 'offline';
    this.retryTimer.clear();
    const group = await this.db.groups.get(this.groupId);
    if (group === undefined) {
      this.enter({ name: 'idle' });
      return 'stopped';
    }
    this.auth = groupAuth(group);
    const waiting = await countWaiting(this.groupId, this.db);
    this.enter({ name: 'running' }, { waiting });
    if (this.report && waiting > 0) setSyncing(true);
    try {
      const out = await this.lock.run((renew) => this.pushThenPull(renew, waiting));
      return await this.settle(out.acquired ? out.value : { kind: 'busy' });
    } catch (err) {
      return await this.settle(await this.outcomeOf(err));
    } finally {
      if (this.report) setSyncing(false);
      if (!this.stopped) this.patch({ waiting: await countWaiting(this.groupId, this.db) });
    }
  }

  syncNow(trigger: SyncTrigger = 'manual'): Promise<RunResult> {
    const rule = TRIGGERS[trigger];
    if (rule.unblock) this.pushBlocked = false;
    if (rule.fresh && this.status.get().failures >= MAX_AUTO_RETRIES) this.patch({ failures: 0 });
    if (trigger === 'retry') this.patch({ failures: 0, error: false });
    return this.runs.call(() => this.syncNow(trigger));
  }

  requestSync(trigger: SyncTrigger = 'manual'): void {
    if (this.stopped) return;
    if (trigger === 'periodic' && this.status.get().failures > 0) return;
    // The run counts its errors in the status. Never log event data.
    this.syncNow(trigger).catch(() => undefined);
  }

  private visible(): boolean {
    return this.target?.document?.visibilityState !== 'hidden';
  }

  private setPeriodic(): void {
    clearInterval(this.periodicTimer);
    this.periodicTimer = undefined;
    const wanted = !this.stopped && this.target !== null && this.visible();
    if (wanted && this.phase.name !== 'held' && !this.status.get().live) {
      this.periodicTimer = setInterval(() => this.requestSync('periodic'), PERIODIC_PULL_MS);
    }
  }

  /** The stream is wanted while sync runs, visible, online and with access. */
  private updateStream(): void {
    const wanted =
      this.started &&
      !this.stopped &&
      this.visible() &&
      this.isOnline() &&
      this.phase.name !== 'held';
    if (this.openStream === null) {
      this.setPeriodic();
    } else if (!wanted) {
      this.closeStream();
      this.setPeriodic();
    } else if (this.conn === null && !this.reconnectTimer.armed) {
      this.connect(this.openStream).catch(() => undefined);
    }
  }

  private closeStream(): void {
    this.reconnectTimer.clear();
    if (this.conn !== null) {
      this.conn.closed = true;
      this.conn.abort.abort();
      this.conn = null;
    }
    if (this.status.get().live) this.patch({ live: false });
  }

  private async cursor(): Promise<number | undefined> {
    return (await this.db.groups.get(this.groupId))?.cursor_seq;
  }

  /** One pull for a burst of head notices, after the run in flight (which may reach the head). */
  private async pullForNotices(): Promise<void> {
    for (;;) {
      for (let busy = this.runs.busy(); busy !== null; busy = this.runs.busy()) {
        await busy.catch(() => 'failed');
      }
      const before = await this.cursor();
      if (this.stopped || before === undefined || before >= this.noticeHead) return;
      const wanted = this.noticeHead;
      if ((await this.syncNow('notice').catch(() => 'failed')) !== 'done') return;
      if (((await this.cursor()) ?? 0) < wanted) return;
    }
  }

  private onHead(seq: number): void {
    if (seq <= this.noticeHead) return;
    this.noticeHead = seq;
    if (this.noticePulling) return;
    this.noticePulling = true;
    this.pullForNotices()
      .catch(() => undefined)
      .finally(() => {
        this.noticePulling = false;
      });
  }

  private onReady(): void {
    this.noticeHead = 0;
    this.patch({ live: true });
    this.setPeriodic();
    // Open again after failed streams: the server may be back, so send what waits now.
    if (this.streamFailures > 0) this.requestSync('notice');
  }

  /** One stream connection; it pulls on each new head. */
  private async connect(open: StreamFn): Promise<void> {
    const me = { abort: new AbortController(), closed: false };
    this.conn = me;
    let openedAt: number | null = null;
    let retryMs = STREAM_RETRY_DEFAULT_MS;
    let refusal: ApiError | null = null;
    // No block in time: the connection is dead even if the socket looks open.
    const watchdog = timerSlot();
    let idleMs = STREAM_CONNECT_TIMEOUT_MS;
    const arm = () => watchdog.set(idleMs, () => me.abort.abort());
    arm();
    try {
      const group = await this.db.groups.get(this.groupId);
      const messages =
        group === undefined || me.closed
          ? []
          : await open(this.groupId, groupAuth(group), me.abort.signal);
      for await (const m of messages) {
        if (me.closed) break;
        if (m.type === 'ready') {
          openedAt = this.now();
          retryMs = m.retryMs ?? retryMs;
          if (m.heartbeatMs !== null) idleMs = m.heartbeatMs * 2 + STREAM_IDLE_GRACE_MS;
          this.onReady();
        } else if (m.type === 'head') {
          this.onHead(m.seq);
        }
        arm();
      }
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'http') refusal = err;
    } finally {
      watchdog.clear();
      if (this.conn === me) this.conn = null;
    }
    if (me.closed || this.stopped) return;
    me.abort.abort();
    this.reconnect(openedAt, retryMs, refusal);
  }

  /**
   * Next connection after the retry hint, `Retry-After` (429), and backoff while streams keep
   * failing. A stream that ended, or a 401, 403 or 410, also pulls: the pull finds out why.
   */
  private reconnect(openedAt: number | null, retryMs: number, refusal: ApiError | null): void {
    this.patch({ live: false });
    this.setPeriodic();
    const lived = openedAt === null ? 0 : this.now() - openedAt;
    this.streamFailures = lived >= STREAM_STABLE_MS ? 0 : this.streamFailures + 1;
    // Not after a plain network failure before the stream opened: the pull would fail as well.
    if (openedAt !== null || [401, 403, 410].includes(refusal?.status ?? 0)) {
      this.requestSync('notice');
    }
    const wait = Math.max(
      retryMs,
      (refusal?.retryAfterSeconds ?? 0) * 1000,
      this.streamFailures > 0 ? backoffDelay(this.streamFailures, this.random) : 0,
    );
    this.reconnectTimer.set(wait, () => this.updateStream());
  }

  private detach(): void {
    this.closeStream();
    this.retryTimer.clear();
    clearInterval(this.periodicTimer);
    this.periodicTimer = undefined;
    this.cleanups.splice(0).forEach((c) => c());
    this.patch({ nextRetryAt: null });
  }

  private readonly onWindow = {
    online: () => {
      this.requestSync('online');
      this.updateStream();
    },
    offline: () => this.updateStream(),
    visibilitychange: () => {
      this.setPeriodic();
      if (this.visible()) this.requestSync('visible');
      this.updateStream();
    },
  };

  start(): void {
    if (this.started || this.stopped) return;
    this.started = true;
    const outbox = watchOutbox(this.db, this.groupId, (waiting, added) => {
      this.patch({ waiting });
      if (added) askPersistentStorage();
      if (added && this.phase.name !== 'held') this.requestSync('outbox');
    });
    this.cleanups.push(() => outbox.unsubscribe());
    const { target, onWindow } = this;
    if (target) {
      target.addEventListener('online', onWindow.online);
      target.addEventListener('offline', onWindow.offline);
      target.document?.addEventListener('visibilitychange', onWindow.visibilitychange);
      this.cleanups.push(() => {
        target.removeEventListener('online', onWindow.online);
        target.removeEventListener('offline', onWindow.offline);
        target.document?.removeEventListener('visibilitychange', onWindow.visibilitychange);
      });
      this.setPeriodic();
    }
    this.requestSync('start');
    this.updateStream();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.phase.name === 'retrying') this.enter({ name: 'idle' });
    this.detach();
    if (this.report) setSyncing(false);
  }

  /** Hides the clock notice for good on this device. */
  async dismissClockNotice(): Promise<void> {
    this.patch({ clockAhead: false });
    await this.db.meta.put({ key: CLOCK_NOTICE_KEY, value: true });
  }
}

/** `renew` goes before each slow step (network call). */
type LockedWork<T> = (renew: () => Promise<void>) => Promise<T>;
type LockOutcome<T> = { acquired: true; value: T } | { acquired: false };
/** Runs `work` if the lock is free now; never waits for another holder. */
interface GroupLock {
  run<T>(work: LockedWork<T>): Promise<LockOutcome<T>>;
}
/** `auto`: Web Locks when the browser has them, else an IndexedDB lease. */
type LockMode = 'auto' | 'web' | 'lease';

function leaseOf(value: unknown): { owner: string; expires: number } | undefined {
  return isRecord(value) && typeof value.owner === 'string' && typeof value.expires === 'number'
    ? { owner: value.owner, expires: value.expires }
    : undefined;
}

/**
 * The sync lock of one group across tabs. Correctness never depends on it (push is idempotent,
 * pulls check the cursor in their transaction); it only stops two tabs sending the same events.
 * A dead tab's lease expires after `LOCK_LEASE_MS`.
 */
export function createGroupLock(
  db: BalanceDb,
  groupId: string,
  options: { mode?: LockMode; now?: () => number } = {},
): GroupLock {
  const name = `${LOCK_NAME_PREFIX}${groupId}`;
  const now = options.now ?? (() => Date.now());
  const locks = options.mode === 'lease' ? undefined : globalThis.navigator?.locks;

  if (locks !== undefined) {
    return {
      async run<T>(work: LockedWork<T>): Promise<LockOutcome<T>> {
        return locks.request(name, { ifAvailable: true }, async (lock) => {
          if (lock === null) return { acquired: false } as const;
          return { acquired: true, value: await work(async () => {}) } as const;
        });
      },
    };
  }

  const owner = newId();
  // `renew`: keep a lease this owner holds; fails if another owner took it meanwhile.
  const take = (renew: boolean): Promise<boolean> =>
    db.transaction('rw', ['meta'], async (tx) => {
      const held = leaseOf((await tx.meta.get(name))?.value);
      if (held !== undefined && held.owner !== owner && (renew || held.expires > now())) {
        return false;
      }
      await tx.meta.put({ key: name, value: { owner, expires: now() + LOCK_LEASE_MS } });
      return true;
    });
  const release = () =>
    db.transaction('rw', ['meta'], async (tx) => {
      if (leaseOf((await tx.meta.get(name))?.value)?.owner === owner) await tx.meta.delete(name);
    });

  return {
    async run<T>(work: LockedWork<T>): Promise<LockOutcome<T>> {
      if (!(await take(false))) return { acquired: false };
      try {
        const value = await work(async () => {
          if (!(await take(true))) throw new SyncStop('lock_lost');
        });
        return { acquired: true, value };
      } finally {
        await release();
      }
    },
  };
}
