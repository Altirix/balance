import { BASIS_POINTS_TOTAL } from '@balance/schema';

/** First server sequence number in a group log (data model section 3, I02). */
export const FIRST_SEQ = 1;

/** Entity version before its create event. A create event has this base version. */
export const VERSION_BEFORE_CREATE = 0;

/** Basis points that the inputs of a percent split sum to (I15). */
export const PERCENT_SPLIT_TOTAL = BASIS_POINTS_TOTAL;

/**
 * Rate source that an expense or settlement gets from `expense.rate_confirmed` or
 * `settlement.rate_confirmed` (04 Algorithms section 4.5).
 */
export const CONFIRMED_RATE_SOURCE = 'provider';

/** Rate source that `expense.rate_confirmed` replaces. Other sources are kept (D13). */
export const REPLACEABLE_RATE_SOURCE = 'provisional';

/** Archive reason that `batch.rolled_back` gives to members from the batch (D30). */
export const IMPORT_ROLLBACK_REASON = 'import_rollback' as const;

/**
 * Record maps with fewer keys are copied with a spread (fastest for small objects in V8), larger
 * ones with a key loop. Internal tuning of the fold's copy-on-write (security review F2).
 */
export const SPREAD_COPY_MAX_KEYS = 1_000;

/**
 * Event ID that a rollback preview gives the restored record when the caller does not pass the
 * ID of the event it will send. A valid UUIDv7 that no client makes (the random part is zero).
 */
export const ROLLBACK_PREVIEW_EVENT_ID = '00000000-0000-7000-8000-000000000000';
