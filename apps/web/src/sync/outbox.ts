import { isRecord } from '@balance/core';
import {
  groupRange,
  getDb,
  isStorageFull,
  StorageFullError,
  type BalanceDb,
  type OutboxRow,
  type OutboxState,
} from '../db/store';
import {
  ACCOUNT_REQUIRED_CODE,
  BATCH_TOO_LARGE_CODE,
  ClientEvent,
  DATA_REJECTED_CODE,
  IMPORT_QUEUE_CHUNK,
  INSTANCE_FULL_CODE,
  MAX_PUSH_EVENTS,
  QUOTA_EXCEEDED_CODE,
  type PushResult,
  type PushStatus,
} from '@balance/schema';
import { ApiError, groupAuth, invalidResponse, pushEvents, type PushOutcome } from '../api/client';
import { setPendingCount, setStorageFull, syncInputs } from '../state/sync-status';
import { rateCacheSignature } from '../fx/cache';
import {
  DATA_REJECTED_REJECT_CODE,
  EVENT_TOO_LARGE_CODE,
  RATE_MISMATCH_CODE,
  RATE_REFUSED_KEY_PREFIX,
  RATE_UNAVAILABLE_CODE,
  SyncStop,
} from './constants';

/*
 * The outbox (02 Architecture 8.3). Writers append `pending` rows; only sync moves them on:
 * `pending` → `sending` → `confirmed` (the pull then moves it into `events`) or `rejected` (kept
 * until the member discards it), or back to `pending`.
 */

/** Most events in one push: the server limit. */
export const PUSH_BATCH_MAX_EVENTS = MAX_PUSH_EVENTS;
/** Payload bytes per push as the server counts them, kept below its default of 262,144. */
const PUSH_BATCH_MAX_BYTES = 240_000;
const PUSH_EVENT_OVERHEAD_BYTES = 256;
/** Guards against a push that never ends. */
const PUSH_MAX_ROUNDS = 1_000;

/** `sending` after a reload: the reply was never read. `error` is the version 1 `pending`. */
const WAITING_STATES = ['pending', 'sending', 'error'] as const satisfies readonly OutboxState[];

export function isWaiting(row: Pick<OutboxRow, 'state'>): boolean {
  return WAITING_STATES.some((state) => state === row.state);
}

/** Counted on the `[group_id+state]` index, so no row is read: a whole import can wait. */
export function countWaiting(groupId: string, db: BalanceDb = getDb()): Promise<number> {
  const ranges = WAITING_STATES.map((state) => IDBKeyRange.only([groupId, state]));
  return db.outbox.count('[group_id+state]', ranges);
}

/** Counts the waiting outbox rows of every group into the sync pill. */
export async function refreshPendingCount(db: BalanceDb = getDb()): Promise<void> {
  const ranges = WAITING_STATES.map((s) => IDBKeyRange.only(s));
  setPendingCount(await db.outbox.count('state', ranges));
}

/**
 * Writes one checked event to the outbox (`pending`) and updates the pill. With the device storage
 * full, an online device sends it straight to the server instead and an offline one throws
 * `StorageFullError`; inside another transaction it throws at once (a network call would end it).
 */
export async function saveEvent(event: ClientEvent, db: BalanceDb = getDb()): Promise<ClientEvent> {
  const valid = ClientEvent.parse(event);
  try {
    await appendToOutbox(db, valid.group_id, [valid]);
  } catch (error) {
    if (!isStorageFull(error)) throw error;
    setStorageFull(true);
    if (db.inTransaction) throw new StorageFullError();
    await sendWithoutStoring(valid, db);
    return valid;
  }
  setStorageFull(false);
  await refreshPendingCount(db);
  return valid;
}

async function sendWithoutStoring(event: ClientEvent, db: BalanceDb): Promise<void> {
  const group = syncInputs.get().online ? await db.groups.get(event.group_id) : undefined;
  if (group === undefined) throw new StorageFullError();
  const outcome = await pushEvents(event.group_id, groupAuth(group), [event]).catch(() => null);
  if (outcome?.kind !== 'accepted') throw new StorageFullError();
}

/** Adds events after the group's last outbox row as `pending` rows, in order. */
export async function appendToOutbox(
  db: BalanceDb,
  groupId: string,
  events: readonly ClientEvent[],
): Promise<void> {
  for (let start = 0; start < events.length; start += IMPORT_QUEUE_CHUNK) {
    await db.transaction('rw', ['outbox'], async (tx) => {
      const last = await tx.outbox.last('[group_id+local_order]', groupRange(groupId));
      const order = last?.local_order ?? 0;
      const chunk = events.slice(start, start + IMPORT_QUEUE_CHUNK);
      await tx.outbox.bulkPut(
        chunk.map((event, i) => ({
          id: event.id,
          group_id: groupId,
          local_order: order + i + 1,
          state: 'pending',
          error: null,
          event,
        })),
      );
    });
  }
}

/** The API client's `pushEvents` fits. */
export type PushFn = (
  groupId: string,
  token: string,
  events: readonly ClientEvent[],
) => Promise<PushOutcome>;

/** The device makes rate confirmations itself (D13): a refused one is dropped without a notice. */
export function isRateConfirmation(event: Pick<ClientEvent, 'type'>): boolean {
  return event.type === 'expense.rate_confirmed' || event.type === 'settlement.rate_confirmed';
}

/** When the server last refused a rate confirmation, and on which rate cache. */
interface RateRefusedNote {
  at: number;
  signature: string;
}

export function rateRefusedKey(groupId: string): string {
  return `${RATE_REFUSED_KEY_PREFIX}${groupId}`;
}

export async function loadRateRefused(
  db: BalanceDb,
  groupId: string,
): Promise<RateRefusedNote | null> {
  const note = (await db.meta.get(rateRefusedKey(groupId)))?.value;
  return isRecord(note) && typeof note.at === 'number' && typeof note.signature === 'string'
    ? { at: note.at, signature: note.signature }
    : null;
}

/** Bytes the server counts for one event in a push. */
export function eventBytes(event: ClientEvent): number {
  return new TextEncoder().encode(JSON.stringify(event.payload)).length + PUSH_EVENT_OVERHEAD_BYTES;
}

/**
 * Next batch in local order of waiting rows, within both caps. The first row always goes, so one
 * large event can still be sent alone.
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

/** Marks the rows that still wait as `sending` and returns their events, in the given order. */
export async function markSending(db: BalanceDb, ids: readonly string[]): Promise<ClientEvent[]> {
  const events: ClientEvent[] = [];
  await eachWaiting(db, ids, async (row, tx) => {
    events.push(row.event);
    await tx.outbox.update(row.id, { state: 'sending', attempts: (row.attempts ?? 0) + 1 });
  });
  return events;
}

/** Rejects a waiting row without a per-event verdict. A rate confirmation is dropped (D13). */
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

export async function discardRejected(db: BalanceDb, id: string): Promise<void> {
  await db.transaction('rw', ['outbox'], async (tx) => {
    if ((await tx.outbox.get(id))?.state === 'rejected') await tx.outbox.delete(id);
  });
}

/** What a push result does to its row. A missing result is `unknown`. */
type Verdict = 'confirmed' | 'rejected' | 'aborted' | 'quota' | 'unknown';

const VERDICTS = {
  inserted: 'confirmed',
  duplicate: 'confirmed',
  invalid: 'rejected',
  id_reuse: 'rejected',
  aborted: 'aborted',
  quota: 'quota',
} as const satisfies Record<PushStatus, Verdict>;

type PushTally = Record<Verdict | 'gone' | 'clockAhead', number>;

/** Confirms the row, or drops it when a pull already stored the event. */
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
 * A refused rate confirmation is dropped (D13): the rate hook plans a new one after the pull. When
 * the server rates and this cache disagree, the note makes it wait for newer rates or a back-off.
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
 * Applies a push reply to the outbox in ONE transaction. Confirmed rows wait for the pull to move
 * them into the log, so the log stays a gapless prefix of the server log. Anything neither
 * confirmed nor rejected goes back to `pending`, to be pushed again with the same IDs.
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
 * Whole-request refusals of a push. `stop` ends the push and keeps the outbox. The others point
 * at one event: the batch is halved until it is alone, then it is rejected with `reject` and the
 * display `reason`, or for `hold` (403 `account_required`, D52) every row of its author stays
 * `pending` for the rest of the push and the refusal is thrown at its end.
 */
const PUSH_REFUSALS = [
  { status: 413, code: INSTANCE_FULL_CODE, stop: 'instance_full' },
  { status: 413, code: QUOTA_EXCEEDED_CODE, stop: 'quota' },
  { status: 403, code: ACCOUNT_REQUIRED_CODE, hold: true },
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

export interface PushSummary {
  requests: number;
  confirmed: number;
  rejected: number;
  /** A confirmed event had a client time far ahead of the server clock. */
  clockAhead: boolean;
}

/** One push run: its summary, and the authors held for an account sign-in. */
class PushRun {
  readonly held = new Set<string>();
  heldBy: ApiError | null = null;
  maxEvents = PUSH_BATCH_MAX_EVENTS;

  constructor(
    readonly db: BalanceDb,
    readonly summary: PushSummary,
  ) {}

  /** Waiting rows that may go now. A row that is not a valid event of the group is rejected. */
  async sendable(groupId: string, rows: readonly OutboxRow[]): Promise<OutboxRow[]> {
    const sendable: OutboxRow[] = [];
    for (const row of rows.filter(isWaiting)) {
      if (!ClientEvent.safeParse(row.event).success || row.event.group_id !== groupId) {
        await rejectLocally(this.db, row.id, 'CLIENT_INVALID');
        this.summary.rejected += 1;
      } else if (!this.held.has(String(row.event.author_member_id))) {
        sendable.push(row);
      }
    }
    return sendable;
  }

  /** A failed request: throws, or narrows the next batch, or settles its one event. */
  async refused(err: unknown, sent: readonly ClientEvent[]): Promise<void> {
    const http = err instanceof ApiError && err.kind === 'http' ? err : null;
    const refusal = PUSH_REFUSALS.find(
      (r) => http?.status === r.status && (r.code === null || http.code === r.code),
    );
    if (http === null || refusal === undefined) throw err;
    if ('stop' in refusal) throw new SyncStop(refusal.stop);
    if (sent.length > 1) {
      this.maxEvents = Math.ceil(sent.length / 2);
      return;
    }
    const [only] = sent;
    if (only === undefined) throw err;
    if ('hold' in refusal) {
      if (only.author_member_id === null) throw err;
      this.held.add(String(only.author_member_id));
      this.heldBy = http;
      return;
    }
    await rejectLocally(this.db, String(only.id), refusal.reject, refusal.reason);
    this.summary.rejected += 1;
  }

  done(): PushSummary {
    if (this.heldBy !== null) throw this.heldBy;
    return this.summary;
  }
}

/**
 * Pushes the waiting rows of a group in local order until none is left. Aborted events go again
 * without the failing ones, in the same order, so events of one entity stay in order. Network and
 * server errors throw after the rows return to `pending`; the next run retries the same IDs
 * (D06). `beforeRequest` renews the sync lock.
 *
 * Each round reads one window after `done`, the local order up to which no row waits any more, so
 * a long outbox (an import of 10,000 events) is read once, not once per batch. A row added after
 * the outbox emptied goes in the next run, which the engine starts when it sees the row.
 */
export async function pushOutbox(
  db: BalanceDb,
  groupId: string,
  token: string,
  push: PushFn,
  beforeRequest: () => Promise<void> = async () => {},
  summary: PushSummary = { requests: 0, confirmed: 0, rejected: 0, clockAhead: false },
): Promise<PushSummary> {
  const run = new PushRun(db, summary);
  let done = 0;
  // A window with nothing to send moves `done` on and is not a round.
  for (let round = 0; round < PUSH_MAX_ROUNDS;) {
    const range = groupRange(groupId, done + 1);
    const window = await db.outbox.select('[group_id+local_order]', range, {
      limit: PUSH_BATCH_MAX_EVENTS,
    });
    const last = window.at(-1);
    if (last === undefined) return run.done();
    const sendable = await run.sendable(groupId, window);
    const batch = selectBatch(sendable, run.maxEvents, PUSH_BATCH_MAX_BYTES);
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
      await eachWaiting(db, sentIds, (row, tx) => tx.outbox.update(row.id, { state: 'pending' }));
      await run.refused(err, events);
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
    if (tally.aborted === 0) done = batch.at(-1)?.local_order ?? done;
  }
  return invalidResponse(200);
}
