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

/** Guard against a server that never stops saying `has_more` in one sync run. */
export const PULL_MAX_PAGES = 1_000;

/** Guard against a push loop that makes no progress in one sync run. */
export const PUSH_MAX_ROUNDS = 1_000;

/** First retry delay after a failed sync, in milliseconds. */
export const BACKOFF_BASE_MS = 1_000;

/** Longest retry delay, in milliseconds. */
export const BACKOFF_MAX_MS = 5 * 60_000;

/**
 * Share of each delay that is random (equal jitter): the delay is between
 * `(1 - BACKOFF_JITTER)` and 1 times the exponential value.
 */
export const BACKOFF_JITTER = 0.5;

/** Failures in a row before the pill shows "Cannot sync. Retry". */
export const FAILURES_BEFORE_ERROR = 3;

/**
 * Failures in a row before automatic retries stop. A trigger (online, visible tab, new local
 * change, or the Retry tap) starts again from zero.
 */
export const MAX_AUTO_RETRIES = 8;

/**
 * Pull interval while the tab is visible and the live stream is not open, in milliseconds. While
 * the stream is open, its notices say when to pull.
 */
export const PERIODIC_PULL_MS = 60_000;

/** Wait before a new stream when the server sent no retry hint, in milliseconds. */
export const STREAM_RETRY_DEFAULT_MS = 3_000;

/** Most time from opening a stream to its first block, in milliseconds. */
export const STREAM_CONNECT_TIMEOUT_MS = 30_000;

/**
 * Time added to two server heartbeats before a silent stream counts as dead, in milliseconds.
 * The server sends its heartbeat interval in the first block.
 */
export const STREAM_IDLE_GRACE_MS = 10_000;

/** A stream open at least this long resets the reconnect backoff, in milliseconds. */
export const STREAM_STABLE_MS = 30_000;

/** Lifetime of the IndexedDB sync lease when Web Locks are missing, in milliseconds. */
export const LOCK_LEASE_MS = 30_000;

/** Wait before trying again when another tab holds the sync lock, in milliseconds. */
export const LOCK_BUSY_RETRY_MS = 2_000;

/** Prefix of the Web Lock name and of the lease key in `meta`. One lock for each group. */
export const LOCK_NAME_PREFIX = 'balance-sync:';

/** Conflict notices the banner shows at once. More wait behind a "more" line (D07). */
export const CONFLICT_NOTICES_VISIBLE = 3;

/** Most unseen conflict rows kept for each group. Older ones count as seen (activity log). */
export const CONFLICT_UNSEEN_ROWS_MAX = 50;

/** Seen conflict rows kept for each group. Older seen rows are deleted. */
export const CONFLICT_SEEN_ROWS_KEEP = 100;

/** Push reason code: a provider rate that is not the rate of the server table. */
export const RATE_MISMATCH_CODE = 'RATE_MISMATCH';

/** Push reason code: a provider rate that the server table cannot give yet. */
export const RATE_UNAVAILABLE_CODE = 'RATE_UNAVAILABLE';

/** Prefix of the `meta` key that holds the last refused rate confirmation of a group. */
export const RATE_REFUSED_KEY_PREFIX = 'rate_refused:';

/**
 * Wait before the rate hook plans a confirmation again after the server refused one with
 * `RATE_MISMATCH` or `RATE_UNAVAILABLE`, when the rate cache has not changed since. A new refresh
 * with different data lifts the wait at once. Without this, a refused confirmation would be
 * planned and refused again after every pull.
 */
export const RATE_REFUSED_BACKOFF_MS = 60 * 60_000;
