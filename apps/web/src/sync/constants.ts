import { MAX_PULL_LIMIT, MAX_PUSH_EVENTS } from '@balance/schema';

/** Most events in one push: the server limit. */
export const PUSH_BATCH_MAX_EVENTS = MAX_PUSH_EVENTS;

/**
 * Most payload bytes in one push, counted as the server counts them (compact JSON of each
 * payload plus `PUSH_EVENT_OVERHEAD_BYTES`). Kept below the server default of 262,144.
 */
export const PUSH_BATCH_MAX_BYTES = 240_000;

/** Fixed bytes the server adds for each event when it measures a push. */
export const PUSH_EVENT_OVERHEAD_BYTES = 256;

/** Events asked for in each pull. */
export const PULL_PAGE_LIMIT = MAX_PULL_LIMIT;

/** Guards against a server that never stops saying `has_more`, or a push that never ends. */
export const PULL_MAX_PAGES = 1_000;
export const PUSH_MAX_ROUNDS = 1_000;

/** Retry delays after a failed sync: exponential from the base to the max, in milliseconds. */
export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_MAX_MS = 5 * 60_000;

/** Share of each delay that is random (equal jitter): between `1 - JITTER` and 1 times it. */
export const BACKOFF_JITTER = 0.5;

/** Failures in a row before the pill shows "Cannot sync. Retry". */
export const FAILURES_BEFORE_ERROR = 3;

/**
 * Failures in a row after which a fresh trigger (a new change, back online, the tab shown) starts
 * the backoff again from zero. Automatic retries go on meanwhile, at most `BACKOFF_MAX_MS` apart.
 */
export const MAX_AUTO_RETRIES = 8;

/** Pull interval while the tab is visible and the live stream is not open. */
export const PERIODIC_PULL_MS = 60_000;

/** Wait before a new stream when the server sent no retry hint. */
export const STREAM_RETRY_DEFAULT_MS = 3_000;

/** Most time from opening a stream to its first block. */
export const STREAM_CONNECT_TIMEOUT_MS = 30_000;

/** Time added to two server heartbeats before a silent stream counts as dead. */
export const STREAM_IDLE_GRACE_MS = 10_000;

/** A stream open at least this long resets the reconnect backoff. */
export const STREAM_STABLE_MS = 30_000;

/** Lifetime of the IndexedDB sync lease when Web Locks are missing. */
export const LOCK_LEASE_MS = 30_000;

/** Wait before trying again when another tab holds the sync lock. */
export const LOCK_BUSY_RETRY_MS = 2_000;

/** Prefix of the Web Lock name and of the lease key in `meta`. One lock for each group. */
export const LOCK_NAME_PREFIX = 'balance-sync:';

/** Conflict notices the banner shows at once. More wait behind a "more" line (D07). */
export const CONFLICT_NOTICES_VISIBLE = 3;

/** Most unseen conflict rows kept for each group. Older ones count as seen (activity log). */
export const CONFLICT_UNSEEN_ROWS_MAX = 50;

/** Seen conflict rows kept for each group. Older seen rows are deleted. */
export const CONFLICT_SEEN_ROWS_KEEP = 100;

/** Push reason codes: a provider rate that is not the server's, or that it cannot give yet. */
export const RATE_MISMATCH_CODE = 'RATE_MISMATCH';
export const RATE_UNAVAILABLE_CODE = 'RATE_UNAVAILABLE';

/** Reject codes the client sets for an event the server refuses as a whole request. */
export const EVENT_TOO_LARGE_CODE = 'EVENT_TOO_LARGE';
export const DATA_REJECTED_REJECT_CODE = 'DATA_REJECTED';

/** Prefix of the `meta` key that holds the last refused rate confirmation of a group. */
export const RATE_REFUSED_KEY_PREFIX = 'rate_refused:';

/** Prefix of the `meta` key that holds the rate notice of a group. */
export const RATE_NOTICE_KEY_PREFIX = 'rate_notice:';

/** Key in `meta` that marks the clock notice as seen on this device. */
export const CLOCK_NOTICE_KEY = 'clock_notice_seen';

/**
 * Wait before the rate hook plans a confirmation again after the server refused one with
 * `RATE_MISMATCH` or `RATE_UNAVAILABLE`, while the rate cache has not changed since. Without it,
 * a refused confirmation would be planned and refused again after every pull.
 */
export const RATE_REFUSED_BACKOFF_MS = 60 * 60_000;

/** Why a sync step stopped, other than an API error. */
export type SyncStopReason =
  /** A pulled page skips a seq (I02). Its gapless prefix was stored. */
  | 'gap'
  /** The server log does not match the local confirmed log. */
  | 'mismatch'
  /** The group quota refuses even a single event. Data stays local. */
  | 'quota'
  /** The whole server is full (413 `instance_full`). Data stays local. */
  | 'instance_full'
  /** Another tab took the expired sync lease while this one worked. */
  | 'lock_lost'
  /** The group row is gone from this device ("leave group"). */
  | 'gone';

/** A sync step stopped for `reason`. The engine maps it to a run result (engine.ts). */
export class SyncStop extends Error {
  constructor(readonly reason: SyncStopReason) {
    super(`Sync stopped: ${reason}`);
    this.name = 'SyncStop';
  }
}
