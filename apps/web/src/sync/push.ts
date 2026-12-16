import {
  BATCH_TOO_LARGE_CODE,
  ClientEvent,
  DATA_REJECTED_CODE,
  INSTANCE_FULL_CODE,
  QUOTA_EXCEEDED_CODE,
} from '@balance/schema';
import { ApiError, type PushOutcome } from '../api/client';
import type { BalanceDb } from '../db/schema';
import { PUSH_BATCH_MAX_BYTES, PUSH_BATCH_MAX_EVENTS, PUSH_MAX_ROUNDS } from './constants';
import {
  applyPushResults,
  isWaiting,
  loadGroupOutbox,
  markSending,
  rejectLocally,
  revertSending,
  selectBatch,
} from './outbox';

/** Push call the engine uses; the API client's `pushEvents` fits. */
export type PushFn = (
  groupId: string,
  token: string,
  events: readonly ClientEvent[],
) => Promise<PushOutcome>;

/** The group quota refuses even a single event (413, or a `quota` result). Data stays local. */
export class PushQuotaError extends Error {
  constructor() {
    super('Group quota refuses the push');
    this.name = 'PushQuotaError';
  }
}

/** The whole server is full (413 `instance_full`). Data stays local; the engine retries later. */
export class PushInstanceFullError extends Error {
  constructor() {
    super('Server is full');
    this.name = 'PushInstanceFullError';
  }
}

/** Reject code for an outbox event that fails the client event schema before any push. */
const CLIENT_INVALID_CODE = 'CLIENT_INVALID';

/** Reject code for a single event that the server refuses with 400 `invalid_request`. */
const REQUEST_INVALID_CODE = 'INVALID_REQUEST';

/** Reject code for a single event that is too large for one push (413 `batch_too_large`). */
export const EVENT_TOO_LARGE_CODE = 'EVENT_TOO_LARGE';

/** Reject code for a single event with a value the server cannot store (422 `data_rejected`). */
export const DATA_REJECTED_REJECT_CODE = 'DATA_REJECTED';

/** A change to a member linked to an account, from anyone but that account (D52). */
export const MEMBER_LOCKED_CODE = 'MEMBER_LOCKED';

/** Fixed reason kept with an event that is too large. Shown only as a hint; no event data. */
const EVENT_TOO_LARGE_REASON = 'The event is too large for the server';

/** Fixed reason kept with an event that has a value the server cannot store. */
const DATA_REJECTED_REASON = 'A value in the event cannot be stored';

/** Summary of one push loop. */
export interface PushSummary {
  /** Requests sent. */
  requests: number;
  confirmed: number;
  rejected: number;
  /** A confirmed event had a client time far ahead of the server clock. */
  clockAhead: boolean;
}

function httpStatus(err: unknown): number | undefined {
  return err instanceof ApiError && err.kind === 'http' ? err.status : undefined;
}

function httpCode(err: unknown): string | undefined {
  return err instanceof ApiError && err.kind === 'http' ? err.code : undefined;
}

/** The waiting rows that may go to the server. A row that is not a valid event is rejected here. */
async function sendableRows(db: BalanceDb, groupId: string, summary: PushSummary) {
  const rows = (await loadGroupOutbox(db, groupId)).filter(isWaiting);
  const sendable = [];
  for (const row of rows) {
    const ok = ClientEvent.safeParse(row.event).success && row.event.group_id === groupId;
    if (ok) sendable.push(row);
    else {
      await rejectLocally(db, row.id, CLIENT_INVALID_CODE);
      summary.rejected += 1;
    }
  }
  return sendable;
}

/**
 * A request that failed. Quota and instance full throw. A request the server cannot take as sent
 * is split until one event is the culprit, which is rejected here. Anything else throws.
 * Returns the smaller batch size, or null to keep it.
 */
async function afterFailedPush(
  db: BalanceDb,
  err: unknown,
  sentIds: readonly string[],
  summary: PushSummary,
): Promise<number | null> {
  const status = httpStatus(err);
  const code = httpCode(err);
  if (status === 413 && code === INSTANCE_FULL_CODE) throw new PushInstanceFullError();
  if (status === 413 && code === QUOTA_EXCEEDED_CODE) throw new PushQuotaError();
  const split =
    (status === 413 && code === BATCH_TOO_LARGE_CODE) ||
    (status === 422 && code === DATA_REJECTED_CODE) ||
    status === 400;
  if (!split) throw err;
  if (sentIds.length > 1) return Math.ceil(sentIds.length / 2);
  const only = sentIds[0] as string;
  if (status === 400) await rejectLocally(db, only, REQUEST_INVALID_CODE);
  else if (status === 413) {
    await rejectLocally(db, only, EVENT_TOO_LARGE_CODE, EVENT_TOO_LARGE_REASON);
  } else await rejectLocally(db, only, DATA_REJECTED_REJECT_CODE, DATA_REJECTED_REASON);
  summary.rejected += 1;
  return null;
}

/** Applies a reply and counts it. A reply that moves nothing forward would loop: it throws. */
async function applyReply(
  db: BalanceDb,
  groupId: string,
  sentIds: string[],
  outcome: PushOutcome,
  summary: PushSummary,
): Promise<void> {
  const tally = await applyPushResults(db, groupId, sentIds, outcome.results);
  summary.confirmed += tally.confirmed;
  summary.rejected += tally.rejected;
  if (tally.clockAhead > 0) summary.clockAhead = true;
  if (tally.quota > 0) throw new PushQuotaError();
  if (tally.unknown > 0 || tally.confirmed + tally.rejected + tally.gone === 0) {
    throw new ApiError('response', outcome.kind === 'accepted' ? 200 : 422, 'invalid_response');
  }
}

/**
 * Pushes the waiting outbox rows of a group in local order until none is left. Batches respect
 * the server limits; `batch_too_large`, `data_rejected`, or a 400 halves the batch until the
 * culprit is alone and is rejected. `quota_exceeded` and `instance_full` stop the push and keep
 * the outbox (`PushQuotaError`, `PushInstanceFullError`). Each reply is
 * applied in one transaction (`applyPushResults`). Aborted events are pushed again without the
 * failing ones; their relative order never changes, so events of one entity stay in order.
 * Network and server errors throw after the rows return to `pending`; the next run retries
 * the same event IDs (D06).
 */
export async function pushOutbox(
  db: BalanceDb,
  groupId: string,
  token: string,
  push: PushFn,
  beforeRequest: () => Promise<void> = async () => {},
  summary: PushSummary = {
    requests: 0,
    confirmed: 0,
    rejected: 0,
    clockAhead: false,
  },
): Promise<PushSummary> {
  let maxEvents = PUSH_BATCH_MAX_EVENTS;
  for (let round = 0; round < PUSH_MAX_ROUNDS; round++) {
    const sendable = await sendableRows(db, groupId, summary);
    const batch = selectBatch(sendable, maxEvents, PUSH_BATCH_MAX_BYTES);
    if (batch.length === 0) return summary;

    await beforeRequest();
    const events = await markSending(
      db,
      batch.map((r) => r.id),
    );
    if (events.length === 0) continue;
    const sentIds = events.map((e) => String(e.id));

    let outcome: PushOutcome;
    try {
      summary.requests += 1;
      outcome = await push(groupId, token, events);
    } catch (err) {
      await revertSending(db, sentIds);
      maxEvents = (await afterFailedPush(db, err, sentIds, summary)) ?? maxEvents;
      continue;
    }
    await applyReply(db, groupId, sentIds, outcome, summary);
  }
  throw new ApiError('response', 200, 'invalid_response');
}
