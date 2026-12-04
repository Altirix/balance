import { ClientEvent } from '@balance/schema';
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

/** Reject code for an outbox event that fails the client event schema before any push. */
export const CLIENT_INVALID_CODE = 'CLIENT_INVALID';

/** Reject code for a single event that the server refuses with 400 `invalid_request`. */
export const REQUEST_INVALID_CODE = 'INVALID_REQUEST';

/** Summary of one push loop. */
export interface PushSummary {
  /** Requests sent. */
  requests: number;
  confirmed: number;
  conflicts: number;
  rejected: number;
}

function httpStatus(err: unknown): number | undefined {
  return err instanceof ApiError && err.kind === 'http' ? err.status : undefined;
}

/**
 * Pushes the waiting outbox rows of a group in local order until none is left. Batches respect
 * the server limits; a 413 or 400 halves the batch until the culprit is alone. Each reply is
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
): Promise<PushSummary> {
  const summary: PushSummary = { requests: 0, confirmed: 0, conflicts: 0, rejected: 0 };
  let maxEvents = PUSH_BATCH_MAX_EVENTS;
  for (let round = 0; round < PUSH_MAX_ROUNDS; round++) {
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
      const status = httpStatus(err);
      if ((status === 413 || status === 400) && sentIds.length > 1) {
        maxEvents = Math.ceil(sentIds.length / 2);
        continue;
      }
      if (status === 400 && sentIds.length === 1) {
        await rejectLocally(db, sentIds[0] as string, REQUEST_INVALID_CODE);
        summary.rejected += 1;
        continue;
      }
      if (status === 413) throw new PushQuotaError();
      throw err;
    }

    const tally = await applyPushResults(db, groupId, sentIds, outcome.results);
    summary.confirmed += tally.confirmed;
    summary.conflicts += tally.conflicts;
    summary.rejected += tally.rejected;
    if (tally.quota > 0) throw new PushQuotaError();
    // A reply that moves nothing forward would loop: treat it as a bad reply and back off.
    if (tally.unknown > 0 || tally.confirmed + tally.rejected + tally.gone === 0) {
      throw new ApiError('response', outcome.kind === 'accepted' ? 200 : 422, 'invalid_response');
    }
  }
  throw new ApiError('response', 200, 'invalid_response');
}
