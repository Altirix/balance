import type { ClientEvent, PushResult, StoredEvent } from '@balance/schema';
import type { BalanceDb, EventRow, OutboxRow, OutboxState } from '../db/schema';
import { rateCacheSignature } from '../fx/cache';
import { loadOutbox } from '../group/local';
import {
  PUSH_EVENT_OVERHEAD_BYTES,
  RATE_MISMATCH_CODE,
  RATE_REFUSED_KEY_PREFIX,
  RATE_UNAVAILABLE_CODE,
} from './constants';

/** States that wait for a push. `sending` after a reload means the reply was never read. */
const WAITING: ReadonlySet<OutboxState> = new Set<OutboxState>(['pending', 'sending', 'error']);

/**
 * True for a rate confirmation (D13). The device makes these by itself, so a refused one is
 * dropped without a notice; the rate hook plans it again on the newer state.
 */
function isRateConfirmation(event: Pick<ClientEvent, 'type'>): boolean {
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
  const value = (await db.meta.get(rateRefusedKey(groupId)))?.value as
    Partial<RateRefusedNote> | undefined;
  return typeof value?.at === 'number' && typeof value.signature === 'string'
    ? { at: value.at, signature: value.signature }
    : null;
}

/** True when the server refused a rate for a reason that waiting or new rates can fix. */
function isRateRefusal(code: string | null): boolean {
  return code === RATE_MISMATCH_CODE || code === RATE_UNAVAILABLE_CODE;
}

/** True when the row still needs a push. */
export function isWaiting(row: Pick<OutboxRow, 'state'>): boolean {
  return WAITING.has(row.state);
}

/** Outbox rows of one group in local order, every state. */
export function loadGroupOutbox(db: BalanceDb, groupId: string): Promise<OutboxRow[]> {
  return loadOutbox(groupId, db);
}

/** Rows of one group that wait for the server: the "n waiting" count of the pill. */
export async function countWaiting(db: BalanceDb, groupId: string): Promise<number> {
  return (await loadGroupOutbox(db, groupId)).filter(isWaiting).length;
}

/** Bytes the server counts for one event in a push: compact payload JSON plus row overhead. */
export function eventBytes(event: ClientEvent): number {
  return new TextEncoder().encode(JSON.stringify(event.payload)).length + PUSH_EVENT_OVERHEAD_BYTES;
}

/**
 * Next batch in local order: waiting rows only, at most `maxEvents`, and within `maxBytes`
 * (the first row always goes, so one large event can still be sent alone). Rows that do not wait
 * are skipped; they never block the rows behind them.
 */
export function selectBatch(
  rows: readonly OutboxRow[],
  maxEvents: number,
  maxBytes: number,
): OutboxRow[] {
  const batch: OutboxRow[] = [];
  let bytes = 0;
  for (const row of rows) {
    if (!isWaiting(row)) continue;
    const size = eventBytes(row.event);
    if (batch.length > 0 && (batch.length >= maxEvents || bytes + size > maxBytes)) break;
    batch.push(row);
    bytes += size;
  }
  return batch;
}

/**
 * Marks waiting rows as `sending` and counts the attempt, in one transaction. Returns the events
 * of the rows that still wait, in the given order; rows that a pull or another tab moved on are
 * left out.
 */
export async function markSending(db: BalanceDb, ids: readonly string[]): Promise<ClientEvent[]> {
  return db.transaction('rw', db.outbox, async () => {
    const rows = await db.outbox.bulkGet([...ids]);
    const events: ClientEvent[] = [];
    for (const row of rows) {
      if (row === undefined || !isWaiting(row)) continue;
      await db.outbox.update(row.id, { state: 'sending', attempts: (row.attempts ?? 0) + 1 });
      events.push(row.event);
    }
    return events;
  });
}

/** Puts `sending` rows back to `pending` after a push without a usable reply. */
export async function revertSending(db: BalanceDb, ids: readonly string[]): Promise<void> {
  await db.transaction('rw', db.outbox, async () => {
    for (const row of await db.outbox.bulkGet([...ids])) {
      if (row?.state === 'sending') await db.outbox.update(row.id, { state: 'pending' });
    }
  });
}

/** What one push reply did to the outbox. */
export interface PushTally {
  /** Stored on the server (`inserted` or `duplicate`). */
  confirmed: number;
  /** Refused for good (`invalid`, `id_reuse`). */
  rejected: number;
  /** Valid but not stored because another event failed; pending again. */
  aborted: number;
  /** Refused by the group quota; pending again. */
  quota: number;
  /** Sent but missing from the reply, or a reply that makes no sense; pending again. */
  unknown: number;
  /** Rows that a pull or another tab moved on while the push was in flight. */
  gone: number;
  /** Confirmed events whose client time is far ahead of the server clock. */
  clockAhead: number;
}

/** The server stored the event: confirm the row, or drop it when a pull already stored it. */
async function confirmRow(db: BalanceDb, id: string, r: PushResult & { seq: number }) {
  if ((await db.events.get(id as EventRow['id'])) !== undefined) {
    await db.outbox.delete(id);
    return;
  }
  await db.outbox.update(id, {
    state: 'confirmed',
    seq: r.seq,
    conflict: r.conflict,
    entity_version: r.entity_version,
    server_ts: r.server_ts,
    error: null,
    error_code: null,
  });
}

/** The server refused the event. A refused rate confirmation is dropped (D13). */
async function rejectRow(db: BalanceDb, groupId: string, row: OutboxRow, r: PushResult) {
  const id = row.id;
  if (!isRateConfirmation(row.event)) {
    await db.outbox.update(id, {
      state: 'rejected',
      error: r.reason,
      error_code: r.code ?? r.status,
    });
    return;
  }
  // A later change made this confirmation stale. The rate hook plans a new one on the
  // state after the pull; the member never sees a notice for it (D13).
  await db.outbox.delete(id);
  if (isRateRefusal(r.code)) {
    // The server table and this cache disagree. Plan again only on newer rates or later.
    await db.meta.put({
      key: rateRefusedKey(groupId),
      value: { at: Date.now(), signature: await rateCacheSignature(db) },
    });
  }
}

/** Applies the server's verdict on one waiting row and counts it. */
async function applyResult(
  db: BalanceDb,
  groupId: string,
  row: OutboxRow,
  r: PushResult | undefined,
  tally: PushTally,
): Promise<void> {
  const status = r?.status;
  if (r !== undefined && (status === 'inserted' || status === 'duplicate') && r.seq !== null) {
    tally.confirmed += 1;
    if (r.clock_ahead) tally.clockAhead += 1;
    await confirmRow(db, row.id, r as PushResult & { seq: number });
    return;
  }
  if (r !== undefined && (status === 'invalid' || status === 'id_reuse')) {
    tally.rejected += 1;
    await rejectRow(db, groupId, row, r);
    return;
  }
  if (status === 'aborted') tally.aborted += 1;
  else if (status === 'quota') tally.quota += 1;
  else tally.unknown += 1;
  await db.outbox.update(row.id, { state: 'pending' });
}

/**
 * Applies a push reply to the outbox in ONE transaction. Confirmed events become `confirmed`
 * with their seq and conflict flag (or leave the outbox if a pull already stored them); the
 * pull then moves them into the log, so the log stays a gapless prefix of the server log.
 * `invalid` and `id_reuse` become `rejected` and are kept. Everything else goes back to
 * `pending` for a later push with the same event IDs.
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
  await db.transaction('rw', db.outbox, db.events, db.meta, db.fx_rates, async () => {
    for (const id of sentIds) {
      const row = await db.outbox.get(id);
      if (row === undefined || row.group_id !== groupId || !isWaiting(row)) {
        tally.gone += 1;
        continue;
      }
      await applyResult(db, groupId, row, byId.get(id), tally);
    }
  });
  return tally;
}

/**
 * Marks one waiting row as rejected without a per-event server verdict, for example a broken
 * event or one the server cannot store. `reason` is a fixed text for display.
 */
export async function rejectLocally(
  db: BalanceDb,
  id: string,
  code: string,
  reason: string | null = null,
): Promise<void> {
  await db.transaction('rw', db.outbox, async () => {
    const row = await db.outbox.get(id);
    if (row !== undefined && isWaiting(row)) {
      if (isRateConfirmation(row.event)) await db.outbox.delete(id);
      else await db.outbox.update(id, { state: 'rejected', error: reason, error_code: code });
    }
  });
}

/** Removes a rejected row after the member saw it (02 Architecture 8.3: Rejected to Discarded). */
export async function discardRejected(db: BalanceDb, id: string): Promise<void> {
  await db.transaction('rw', db.outbox, async () => {
    const row = await db.outbox.get(id);
    if (row?.state === 'rejected') await db.outbox.delete(id);
  });
}

const SERVER_FIELDS = new Set(['seq', 'entity_version', 'conflict', 'server_ts']);

function canonicalJson(value: unknown, top = false): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([k, v]) => v !== undefined && !(top && SERVER_FIELDS.has(k)))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * True when a stored event is the same client event: every client field equal, server fields
 * ignored. The server compares the same content to tell `duplicate` from `id_reuse` (I03).
 */
export function sameClientEvent(
  a: StoredEvent | ClientEvent,
  b: StoredEvent | ClientEvent,
): boolean {
  return canonicalJson(a, true) === canonicalJson(b, true);
}
