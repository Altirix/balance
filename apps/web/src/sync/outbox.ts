import { groupRange } from '../db/store';
import {
  BATCH_TOO_LARGE_CODE,
  ClientEvent,
  DATA_REJECTED_CODE,
  INSTANCE_FULL_CODE,
  QUOTA_EXCEEDED_CODE,
  type PushResult,
  type PushStatus,
} from '@balance/schema';
import { ApiError, invalidResponse, type PushOutcome } from '../api/client';
import { isRecord } from '../db/record';
import { getDb, type BalanceDb, type OutboxRow, type OutboxState } from '../db/store';
import { setPendingCount } from '../state/sync-status';
import { rateCacheSignature } from '../fx/cache';
import {
  DATA_REJECTED_REJECT_CODE,
  EVENT_TOO_LARGE_CODE,
  PUSH_BATCH_MAX_BYTES,
  PUSH_BATCH_MAX_EVENTS,
  PUSH_EVENT_OVERHEAD_BYTES,
  PUSH_MAX_ROUNDS,
  RATE_MISMATCH_CODE,
  RATE_REFUSED_KEY_PREFIX,
  RATE_UNAVAILABLE_CODE,
  SyncStop,
} from './constants';

/**
 * The outbox (02 Architecture 8.3). Writers add rows as `pending`; only the sync engine moves
 * them on: `pending` → `sending` → `confirmed` (stored on the server; the pull moves it into
 * `events`) or `rejected` (kept for the member to see until discarded), or back to `pending`.
 */

/**
 * Outbox states that wait for a push. `sending` after a reload means the reply was never read;
 * `error` is the version 1 name of `pending`.
 */
const WAITING_STATES = ['pending', 'sending', 'error'] as const satisfies readonly OutboxState[];

/** True when the outbox row still needs a push. */
export function isWaiting(row: Pick<OutboxRow, 'state'>): boolean {
  return WAITING_STATES.some((state) => state === row.state);
}

/**
 * Changes of a group that the server does not have yet: the "n waiting" of the pill. Counted on
 * the `[group_id+state]` index, so no row is read: a whole import can wait in the outbox.
 */
export function countWaiting(groupId: string, db: BalanceDb = getDb()): Promise<number> {
  const ranges = WAITING_STATES.map((state) => IDBKeyRange.only([groupId, state]));
  return db.outbox.count('[group_id+state]', ranges);
}

/** Count the outbox and show it in the sync pill. */
export async function refreshPendingCount(db: BalanceDb = getDb()): Promise<void> {
  setPendingCount(
    await db.outbox.count(
      'state',
      WAITING_STATES.map((s) => IDBKeyRange.only(s)),
    ),
  );
}

/** Push call the engine uses; the API client's `pushEvents` fits. */
export type PushFn = (
  groupId: string,
  token: string,
  events: readonly ClientEvent[],
) => Promise<PushOutcome>;

/**
 * True for a rate confirmation (D13). The device makes these by itself, so a refused one is
 * dropped without a notice; the rate hook plans it again on the newer state.
 */
export function isRateConfirmation(event: Pick<ClientEvent, 'type'>): boolean {
  return event.type === 'expense.rate_confirmed' || event.type === 'settlement.rate_confirmed';
}

/** The rate hook reads this note: when the server last refused a confirmation, and on which cache. */
export interface RateRefusedNote {
  at: number;
  signature: string;
}

/** `meta` key of the refused rate note of a group. */
export function rateRefusedKey(groupId: string): string {
  return `${RATE_REFUSED_KEY_PREFIX}${groupId}`;
}

/** Reads the refused rate note of a group, or null. */
export async function loadRateRefused(
  db: BalanceDb,
  groupId: string,
): Promise<RateRefusedNote | null> {
  const note = (await db.meta.get(rateRefusedKey(groupId)))?.value;
  return isRecord(note) && typeof note.at === 'number' && typeof note.signature === 'string'
    ? { at: note.at, signature: note.signature }
    : null;
}

/** Bytes the server counts for one event in a push: compact payload JSON plus row overhead. */
export function eventBytes(event: ClientEvent): number {
  return new TextEncoder().encode(JSON.stringify(event.payload)).length + PUSH_EVENT_OVERHEAD_BYTES;
}

/**
 * Next batch in local order: waiting rows only, at most `maxEvents`, and within `maxBytes` (the
 * first row always goes, so one large event can still be sent alone). Rows that do not wait are
 * skipped; they never block the rows behind them.
 */
export function selectBatch(
  rows: readonly OutboxRow[],
  maxEvents: number,
  maxBytes: number,
): OutboxRow[] {
  const batch: OutboxRow[] = [];
  let bytes = 0;
  for (const row of rows.filter(isWaiting)) {
    const size = eventBytes(row.event);
    if (batch.length > 0 && (batch.length >= maxEvents || bytes + size > maxBytes)) break;
    batch.push(row);
    bytes += size;
  }
  return batch;
}

/** Runs `change` on each listed row that still waits, in one outbox transaction. */
async function eachWaiting(
  db: BalanceDb,
  ids: readonly string[],
  change: (row: OutboxRow, tx: BalanceDb) => Promise<unknown>,
): Promise<void> {
  await db.transaction('rw', ['outbox'], async (tx) => {
    for (const row of await tx.outbox.bulkGet([...ids])) {
      if (row !== undefined && isWaiting(row)) await change(row, tx);
    }
  });
}

/**
 * Marks waiting rows as `sending` and counts the attempt. Returns the events of the rows that
 * still wait, in the given order; rows that a pull or another tab moved on are left out.
 */
export async function markSending(db: BalanceDb, ids: readonly string[]): Promise<ClientEvent[]> {
  const events: ClientEvent[] = [];
  await eachWaiting(db, ids, async (row, tx) => {
    events.push(row.event);
    await tx.outbox.update(row.id, { state: 'sending', attempts: (row.attempts ?? 0) + 1 });
  });
  return events;
}

/**
 * Marks waiting rows as rejected without a per-event server verdict, for example a broken event
 * or one the server cannot store. `reason` is a fixed text for display. A rate confirmation is
 * dropped instead (D13).
 */
export async function rejectLocally(
  db: BalanceDb,
  id: string,
  code: string,
  reason: string | null = null,
): Promise<void> {
  await eachWaiting(db, [id], (row, tx) =>
    isRateConfirmation(row.event)
      ? tx.outbox.delete(id)
      : tx.outbox.update(id, { state: 'rejected', error: reason, error_code: code }),
  );
}

/** Removes a rejected row after the member saw it (02 Architecture 8.3: Rejected to Discarded). */
export async function discardRejected(db: BalanceDb, id: string): Promise<void> {
  await db.transaction('rw', ['outbox'], async (tx) => {
    if ((await tx.outbox.get(id))?.state === 'rejected') await tx.outbox.delete(id);
  });
}

/** What a push result does to its waiting row. A result that is missing is `unknown`. */
type Verdict = 'confirmed' | 'rejected' | 'aborted' | 'quota' | 'unknown';

const VERDICTS = {
  inserted: 'confirmed',
  duplicate: 'confirmed',
  invalid: 'rejected',
  id_reuse: 'rejected',
  aborted: 'aborted',
  quota: 'quota',
} as const satisfies Record<PushStatus, Verdict>;

/** What one push reply did to the outbox: rows per verdict, rows gone, and clock warnings. */
export type PushTally = Record<Verdict | 'gone' | 'clockAhead', number>;

/** The server stored the event: confirm the row, or drop it when a pull already stored it. */
async function confirmRow(db: BalanceDb, id: string, r: PushResult) {
  if ((await db.events.get(id)) !== undefined) return db.outbox.delete(id);
  return db.outbox.update(id, {
    state: 'confirmed',
    seq: r.seq,
    conflict: r.conflict,
    entity_version: r.entity_version,
    server_ts: r.server_ts,
    error: null,
    error_code: null,
  });
}

/**
 * The server refused the event for good. A refused rate confirmation is dropped (D13): the rate
 * hook plans a new one on the state after the pull, and the member never sees a notice for it.
 * When the server table and this cache disagree, it plans again only on newer rates or later.
 */
async function rejectRow(db: BalanceDb, groupId: string, row: OutboxRow, r: PushResult) {
  if (!isRateConfirmation(row.event)) {
    return db.outbox.update(row.id, {
      state: 'rejected',
      error: r.reason,
      error_code: r.code ?? r.status,
    });
  }
  await db.outbox.delete(row.id);
  if (r.code === RATE_MISMATCH_CODE || r.code === RATE_UNAVAILABLE_CODE) {
    const note: RateRefusedNote = { at: Date.now(), signature: await rateCacheSignature(db) };
    await db.meta.put({ key: rateRefusedKey(groupId), value: note });
  }
}

/**
 * Applies a push reply to the outbox in ONE transaction. Confirmed events become `confirmed` with
 * their seq and conflict flag (or leave the outbox if a pull already stored them); the pull then
 * moves them into the log, so the log stays a gapless prefix of the server log. `invalid` and
 * `id_reuse` become `rejected`. Everything else goes back to `pending` for a later push with the
 * same event IDs.
 */
export async function applyPushResults(
  db: BalanceDb,
  groupId: string,
  sentIds: readonly string[],
  results: readonly PushResult[],
): Promise<PushTally> {
  const byId = new Map(results.map((r) => [String(r.id), r]));
  const tally: PushTally = {
    confirmed: 0,
    rejected: 0,
    aborted: 0,
    quota: 0,
    unknown: 0,
    gone: 0,
    clockAhead: 0,
  };
  await db.transaction('rw', ['outbox', 'events', 'meta', 'fx_rates'], async (tx) => {
    for (const id of sentIds) {
      const row = await tx.outbox.get(id);
      if (row === undefined || row.group_id !== groupId || !isWaiting(row)) {
        tally.gone += 1;
        continue;
      }
      const r = byId.get(id);
      let verdict: Verdict = r === undefined ? 'unknown' : VERDICTS[r.status];
      if (verdict === 'confirmed' && r?.seq === null) verdict = 'unknown';
      tally[verdict] += 1;
      if (verdict === 'confirmed' && r !== undefined) {
        if (r.clock_ahead) tally.clockAhead += 1;
        await confirmRow(tx, id, r);
      } else if (verdict === 'rejected' && r !== undefined) {
        await rejectRow(tx, groupId, row, r);
      } else {
        await tx.outbox.update(id, { state: 'pending' });
      }
    }
  });
  return tally;
}

/**
 * Whole-request refusals that point at one event of the batch. The batch is halved until that
 * event is alone, which is then rejected with `reject` and the fixed display `reason`.
 */
const SPLIT_REFUSALS = [
  { status: 400, code: null, reject: 'INVALID_REQUEST', reason: null },
  {
    status: 413,
    code: BATCH_TOO_LARGE_CODE,
    reject: EVENT_TOO_LARGE_CODE,
    reason: 'The event is too large for the server',
  },
  {
    status: 422,
    code: DATA_REJECTED_CODE,
    reject: DATA_REJECTED_REJECT_CODE,
    reason: 'A value in the event cannot be stored',
  },
] as const;

/** Whole-request refusals that stop the push and keep the outbox. */
const STOP_REFUSALS = [
  { status: 413, code: INSTANCE_FULL_CODE, stop: 'instance_full' },
  { status: 413, code: QUOTA_EXCEEDED_CODE, stop: 'quota' },
] as const;

/** Summary of one push loop. */
export interface PushSummary {
  /** Requests sent. */
  requests: number;
  confirmed: number;
  rejected: number;
  /** A confirmed event had a client time far ahead of the server clock. */
  clockAhead: boolean;
}

/**
 * Member authors whose events wait for an account sign-in (D52): the server refuses a whole push
 * that holds one of them (403 `account_required`). The batch is halved until the refused event
 * is alone; then every row of its author stays `pending` and is left out for the rest of the
 * push, so the rows of other authors still go. The push throws the refusal at its end.
 */
class AccountHolds {
  private readonly authors = new Set<string>();
  private refusal: ApiError | null = null;

  /** Rows whose author is not held. */
  sendable(rows: readonly OutboxRow[]): OutboxRow[] {
    return rows.filter((r) => !this.authors.has(String(r.event.author_member_id)));
  }

  /** The next batch size while the refused event is not alone, null once its author is held. */
  hold(err: ApiError, sent: readonly ClientEvent[]): number | null {
    if (sent.length > 1) return Math.ceil(sent.length / 2);
    const author = sent[0]?.author_member_id ?? null;
    if (author === null) throw err;
    this.authors.add(String(author));
    this.refusal = err;
    return null;
  }

  /** At the end of the push: throws the refusal when an author was held. */
  settle(summary: PushSummary): PushSummary {
    if (this.refusal !== null) throw this.refusal;
    return summary;
  }
}

/**
 * A request that failed: a stop refusal throws `SyncStop`; a split refusal halves the batch or
 * rejects its one event; an account refusal holds its author; anything else throws as it is.
 * Returns the next batch size.
 */
async function afterFailedPush(
  db: BalanceDb,
  err: unknown,
  sent: readonly ClientEvent[],
  summary: PushSummary,
  holds: AccountHolds,
): Promise<number | null> {
  if (!(err instanceof ApiError) || err.kind !== 'http') throw err;
  if (err.isAccountRequired) return holds.hold(err, sent);
  const matches = (r: { status: number; code: string | null }) =>
    err.status === r.status && (r.code === null || err.code === r.code);
  const stop = STOP_REFUSALS.find(matches);
  if (stop !== undefined) throw new SyncStop(stop.stop);
  const split = SPLIT_REFUSALS.find(matches);
  if (split === undefined) throw err;
  if (sent.length > 1) return Math.ceil(sent.length / 2);
  const [only] = sent;
  if (only === undefined) throw err;
  await rejectLocally(db, String(only.id), split.reject, split.reason);
  summary.rejected += 1;
  return null;
}

/**
 * Rows of a group after `after` in local order, at most `count`: the window that the next batch
 * comes from. One request, so a long outbox is never read whole for one push.
 */
function outboxWindow(db: BalanceDb, groupId: string, after: number, count: number) {
  return db.outbox.select('[group_id+local_order]', groupRange(groupId, after + 1), {
    limit: count,
  });
}

/** The waiting rows that may go to the server. A row that is not a valid event is rejected. */
async function sendableRows(
  db: BalanceDb,
  groupId: string,
  rows: readonly OutboxRow[],
  summary: PushSummary,
) {
  const sendable: OutboxRow[] = [];
  for (const row of rows.filter(isWaiting)) {
    if (ClientEvent.safeParse(row.event).success && row.event.group_id === groupId) {
      sendable.push(row);
    } else {
      await rejectLocally(db, row.id, 'CLIENT_INVALID');
      summary.rejected += 1;
    }
  }
  return sendable;
}

/**
 * Pushes the waiting outbox rows of a group in local order until none is left, within the server
 * limits. Each reply is applied in one transaction (`applyPushResults`). Aborted events are
 * pushed again without the failing ones, in the same relative order, so events of one entity
 * stay in order. Network and server errors throw after the rows return to `pending`; the next
 * run retries the same event IDs (D06). Events that wait for an account sign-in stay `pending`
 * while the rest go (`AccountHolds`). `beforeRequest` renews the sync lock.
 *
 * Each round reads one window of rows after `done`: the local order up to which every row is
 * confirmed, rejected, or was not waiting. A row that goes back to `pending` keeps `done` where
 * it was, so a long outbox (an import of 10,000 events) is read and checked once, not once for
 * each batch. New rows come after `done` while the group has any outbox row; one added after the
 * outbox emptied goes in the next run, which the engine starts when it sees the row.
 */
export async function pushOutbox(
  db: BalanceDb,
  groupId: string,
  token: string,
  push: PushFn,
  beforeRequest: () => Promise<void> = async () => {},
  summary: PushSummary = { requests: 0, confirmed: 0, rejected: 0, clockAhead: false },
): Promise<PushSummary> {
  let maxEvents = PUSH_BATCH_MAX_EVENTS;
  let done = 0;
  const holds = new AccountHolds();
  // A round is one batch. A window with nothing to send moves `done` on and is not a round.
  for (let round = 0; round < PUSH_MAX_ROUNDS;) {
    const window = await outboxWindow(db, groupId, done, PUSH_BATCH_MAX_EVENTS);
    const last = window.at(-1);
    if (last === undefined) return holds.settle(summary);
    const sendable = holds.sendable(await sendableRows(db, groupId, window, summary));
    const batch = selectBatch(sendable, maxEvents, PUSH_BATCH_MAX_BYTES);
    if (batch.length === 0) {
      done = last.local_order;
      continue;
    }
    round += 1;
    await beforeRequest();
    const events = await markSending(
      db,
      batch.map((r) => r.id),
    );
    if (events.length === 0) continue;
    const sentIds = events.map((e) => String(e.id));
    summary.requests += 1;
    const outcome = await push(groupId, token, events).catch(async (err: unknown) => {
      // Back to `pending`: the reply was never read.
      await eachWaiting(db, sentIds, (row, tx) => tx.outbox.update(row.id, { state: 'pending' }));
      maxEvents = (await afterFailedPush(db, err, events, summary, holds)) ?? maxEvents;
      return null;
    });
    if (outcome === null) continue;
    const tally = await applyPushResults(db, groupId, sentIds, outcome.results);
    summary.confirmed += tally.confirmed;
    summary.rejected += tally.rejected;
    if (tally.clockAhead > 0) summary.clockAhead = true;
    if (tally.quota > 0) throw new SyncStop('quota');
    // A reply that moves nothing forward would loop.
    if (tally.unknown > 0 || tally.confirmed + tally.rejected + tally.gone === 0) {
      invalidResponse(outcome.kind === 'accepted' ? 200 : 422);
    }
    // Every row of the batch has moved on: the next window starts after it.
    if (tally.aborted === 0) done = batch.at(-1)?.local_order ?? done;
  }
  return invalidResponse(200);
}
