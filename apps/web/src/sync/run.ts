import { ApiError, classifyError, type ErrorTable } from '../api/client';
import type { BalanceDb } from '../db/schema';
import type { Store } from '../state/create-store';
import { setSyncing } from '../state/sync-status';
import { backoffDelay } from './backoff';
import { CLOCK_NOTICE_KEY, FAILURES_BEFORE_ERROR, LOCK_BUSY_RETRY_MS, SyncStop } from './constants';
import type { timerSlot } from './live-stream';
import type { GroupLock } from './lock';
import { pushOutbox, type PushFn, type PushSummary } from './outbox';
import { pullToHead, type PullFn } from './pull';
import type { AfterPullHook } from './rates';
import { isStorageFull } from './storage-full';
import { countWaiting } from './waiting';

/*
 * One run of the sync engine (engine.ts): push the outbox in local order, then pull after the
 * cursor until `has_more` is false, then the after-pull hook, under the group lock. Then what
 * the run's result or error does to the engine status.
 */

/**
 * Why the last run failed. `account`: the member is linked to an account, and this device is not
 * signed in to it (D52). `storage`: the device is full. `internal`: any other error of this app,
 * such as a database that stopped working.
 */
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

/** Problems the member should see at once, without waiting for repeated failures. */
const LOUD: readonly SyncProblem[] = [
  'gap',
  'mismatch',
  'quota',
  'instance_full',
  'account',
  'storage',
];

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

/** Cases of a known error that the engine handles on its own; any other is a problem. */
type HandledKind = 'link' | 'pin' | 'busy' | 'gone' | 'deleted';

/** What a known error of a run means: a problem that counts as a failure, or a handled case. */
type ErrorKind = SyncProblem | HandledKind;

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

/** What an error of a run means. Every error has a meaning: none stops the engine unseen. */
function classify(err: unknown): ErrorKind {
  if (err instanceof SyncStop) return STOP_KINDS[err.reason];
  if (err instanceof ApiError) return classifyError(err, API_ERROR_KINDS, 'server');
  return isStorageFull(err) ? 'storage' : 'internal';
}

/** What runs share across the engine: changed by runs, and by the engine's triggers. */
export interface RunFlags {
  /** The group quota refused the push: no more pushes until a deliberate trigger. */
  pushStopped: boolean;
  clockNoticeChecked: boolean;
  stopped: boolean;
  /** The token and PIN grant of the current run, read from the group row. */
  token: string;
  grant: string | null;
}

export function newRunFlags(): RunFlags {
  return { pushStopped: false, clockNoticeChecked: false, stopped: false, token: '', grant: null };
}

/** What a run needs from its engine. */
export interface RunContext {
  groupId: string;
  db: BalanceDb;
  push: PushFn;
  pull: PullFn;
  pullLimit: number;
  afterPull: AfterPullHook | undefined;
  lock: GroupLock;
  recover: (groupId: string) => Promise<boolean>;
  onDeleted: (groupId: string) => Promise<void>;
  random: () => number;
  isOnline: () => boolean;
  /** Drive the pill (state/sync-status). */
  report: boolean;
  flags: RunFlags;
  status: Store<EngineStatus>;
  patch: (p: Partial<EngineStatus>) => void;
  retryTimer: ReturnType<typeof timerSlot>;
  now: () => number;
  /** Asks for an automatic run now: `schedule` plans one. */
  retry: () => void;
  /** Asks for a run soon, as a member would. */
  runAgain: () => void;
  stop: () => void;
  /** Ends the triggers and the stream, as for an invalid link. */
  detach: () => void;
}

/** Plans the next automatic run after `delay`. */
function schedule(ctx: RunContext, delay: number): void {
  ctx.retryTimer.clear();
  if (ctx.flags.stopped) return;
  ctx.patch({ nextRetryAt: ctx.now() + delay });
  ctx.retryTimer.set(delay, ctx.retry);
}

/**
 * Counts a failed run and plans the next try with backoff. Retries never stop: after many
 * failures they wait the longest backoff delay.
 */
function fail(ctx: RunContext, problem: SyncProblem): RunResult {
  const failures = ctx.status.get().failures + 1;
  ctx.patch({
    failures,
    problem,
    error: failures >= FAILURES_BEFORE_ERROR || LOUD.includes(problem),
  });
  schedule(ctx, backoffDelay(failures, ctx.random));
  return 'failed';
}

/** Handled cases where a failed push means the pull would fail too: no access, no network. */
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
 * Push then pull, under the group lock. A push the quota or a full server refused is noted. Any
 * other push failure still pulls, unless the pull would fail the same way (access, network), and
 * is then thrown: one event the server refuses never stops this device from reading the group.
 */
async function syncLocked(ctx: RunContext, token: string, renew: () => Promise<void>) {
  const { db, groupId, flags } = ctx;
  const summary: PushSummary = { requests: 0, confirmed: 0, rejected: 0, clockAhead: false };
  let refused: 'quota' | 'instance_full' | null = null;
  let pushFailure: { error: unknown } | null = null;
  if (!flags.pushStopped) {
    try {
      await pushOutbox(db, groupId, token, ctx.push, renew, summary);
    } catch (err) {
      // A full group or server refuses pushes only. Reads still work, so pull anyway.
      const reason = err instanceof SyncStop ? err.reason : null;
      if (reason === 'quota' || reason === 'instance_full') refused = reason;
      else if (PULL_FAILS_TOO.includes(classify(err))) throw err;
      else pushFailure = { error: err };
    }
  }
  await pullToHead(db, groupId, token, ctx.pull, ctx.pullLimit, renew);
  await ctx.afterPull?.({ db, groupId, auth: { token, grant: flags.grant } });
  // Show the clock notice once: not again after it was dismissed on this device.
  if (summary.clockAhead && !flags.clockNoticeChecked) {
    flags.clockNoticeChecked = true;
    if ((await db.meta.get(CLOCK_NOTICE_KEY)) === undefined) ctx.patch({ clockAhead: true });
  }
  if (pushFailure !== null) throw pushFailure.error;
  return refused;
}

/** The result of a run that held the lock. */
function lockedOutcome(
  ctx: RunContext,
  refused: 'quota' | 'instance_full' | null,
  waiting: number,
): RunResult {
  if (refused === 'quota' || (ctx.flags.pushStopped && waiting > 0)) {
    // The group stays full until a member frees space: no automatic retry. Data stays here.
    ctx.flags.pushStopped = true;
    ctx.patch({ problem: 'quota', error: true });
    return 'failed';
  }
  if (refused === 'instance_full') return fail(ctx, 'instance_full');
  ctx.flags.pushStopped = false;
  ctx.patch({ failures: 0, problem: null, error: false });
  return 'done';
}

/** What each handled error does to the engine. */
const ON_ERROR: Record<HandledKind, (ctx: RunContext) => Promise<RunResult> | RunResult> = {
  // The group is gone for good (D27, O3). Stop, then forget it on this device.
  deleted: async (ctx): Promise<RunResult> => {
    ctx.patch({ deleted: true, error: false, problem: null });
    ctx.stop();
    await ctx.onDeleted(ctx.groupId).catch(() => undefined);
    return 'deleted';
  },
  link: (ctx) => onRefusedLink(ctx, 'link'),
  pin: (ctx) => onRefusedLink(ctx, 'pin'),
  busy: (ctx) => {
    schedule(ctx, LOCK_BUSY_RETRY_MS);
    return 'busy';
  },
  gone: (ctx) => {
    ctx.stop();
    return 'stopped';
  },
};

function isHandled(kind: ErrorKind): kind is HandledKind {
  return Object.hasOwn(ON_ERROR, kind);
}

/** The link or PIN no longer works, unless a saved new pair recovers it. */
async function onRefusedLink(ctx: RunContext, kind: 'link' | 'pin'): Promise<RunResult> {
  const { flags } = ctx;
  // This device got a new link or set a PIN while the run was out with the old pair: the new
  // pair is already stored, so run again with it.
  const row = await ctx.db.groups.get(ctx.groupId);
  if (row !== undefined && (row.token !== flags.token || (row.grant ?? null) !== flags.grant)) {
    ctx.runAgain();
    return 'done';
  }
  // A rotation or PIN change of this device may have gone through with its answer lost. Then
  // the saved new pair works: use it and run again. Nothing in the outbox changes.
  if (await ctx.recover(ctx.groupId).catch(() => false)) {
    ctx.runAgain();
    return 'done';
  }
  ctx.patch({
    linkInvalid: kind === 'link',
    pinRequired: kind === 'pin',
    error: true,
    problem: null,
  });
  ctx.detach();
  return 'link-invalid';
}

/** The link or PIN of the group no longer works: the engine waits for new ones. */
export function isLocked(status: Store<EngineStatus>): boolean {
  return status.get().linkInvalid || status.get().pinRequired;
}

/** Why a run cannot start now, or null when it can. */
function blockedResult(ctx: RunContext): RunResult | null {
  if (ctx.flags.stopped) return 'stopped';
  if (ctx.status.get().deleted) return 'deleted';
  if (isLocked(ctx.status)) {
    ctx.patch({ error: true });
    return 'link-invalid';
  }
  return ctx.isOnline() ? null : 'offline';
}

/** One run of the engine, from the group row to the status it leaves. */
export async function runOnce(ctx: RunContext): Promise<RunResult> {
  const { db, groupId, flags } = ctx;
  const blocked = blockedResult(ctx);
  if (blocked !== null) return blocked;
  ctx.retryTimer.clear();
  const group = await db.groups.get(groupId);
  if (group === undefined) return 'stopped';
  flags.grant = group.grant ?? null;
  flags.token = group.token;
  const waiting = await countWaiting(groupId, db);
  ctx.patch({ running: true, waiting, nextRetryAt: null });
  if (ctx.report && waiting > 0) setSyncing(true);
  try {
    const out = await ctx.lock.run((renew) => syncLocked(ctx, group.token, renew));
    if (out.acquired) return lockedOutcome(ctx, out.value, waiting);
    schedule(ctx, LOCK_BUSY_RETRY_MS);
    return 'busy';
  } catch (err) {
    const kind = classify(err);
    return await (isHandled(kind) ? ON_ERROR[kind](ctx) : fail(ctx, kind));
  } finally {
    ctx.patch({ running: false });
    if (ctx.report) setSyncing(false);
    if (!flags.stopped) ctx.patch({ waiting: await countWaiting(groupId, db) });
  }
}
