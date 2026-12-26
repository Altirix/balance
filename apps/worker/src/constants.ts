/** Catch-up limit and push size live in packages/schema, shared with the API and core. */
export { MAX_PUSH_EVENTS, MAX_RECURRING_CATCH_UP } from '@balance/schema';

/**
 * First key of the two-key Postgres advisory lock that a worker takes for one bill while it
 * posts it (the second key is a hash of group and bill ID). Two worker instances divide the due
 * bills this way instead of queueing on the same one. The value is arbitrary and only has to be
 * the same in every worker process. Two-key and one-key advisory locks do not share a key space,
 * so it cannot meet the group creation lock of the API.
 */
export const BILL_LOCK_CLASS = 1_801_004;

/** Most append attempts for one chunk of runs: each attempt drops the runs a rejection named. */
export const MAX_APPEND_ATTEMPTS = 3;

/** Days that the due query looks ahead of the UTC date: no time zone is more than 14 hours ahead. */
export const DUE_LOOKAHEAD_DAYS = 1;

/** First key of the advisory lock that automatic reminders take, so groups take turns. */
export const AUTO_REMINDER_LOCK = 1_801_005;
