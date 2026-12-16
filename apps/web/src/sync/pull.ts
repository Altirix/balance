import type { StoredEvent } from '@balance/schema';
import { ApiError, type PullPage } from '../api/client';
import type { BalanceDb } from '../db/schema';
import { PULL_MAX_PAGES } from './constants';
import { MERGING_EVENT_TYPES } from './conflict-analysis';
import { reviewConflicts } from './notices';
import { sameClientEvent } from './outbox';

/** Pull call the engine uses; the API client's `pullEvents` fits. */
export type PullFn = (
  groupId: string,
  token: string,
  params: { after: number; limit: number },
) => Promise<PullPage>;

/** A pulled page skips a seq (I02). Nothing after the last good seq was stored. */
export class SeqGapError extends Error {
  /** Last seq that was stored; the next pull starts after it. */
  readonly lastGoodSeq: number;
  constructor(lastGoodSeq: number) {
    super(`Gap in pulled seq after ${lastGoodSeq}`);
    this.name = 'SeqGapError';
    this.lastGoodSeq = lastGoodSeq;
  }
}

/** The server log does not match the local confirmed log (another seq for a stored event). */
export class LogMismatchError extends Error {
  constructor() {
    super('Pulled events do not match the local log');
    this.name = 'LogMismatchError';
  }
}

/** The group row is gone from this device (for example "leave group"). */
export class GroupGoneError extends Error {
  constructor() {
    super('Group is not on this device');
    this.name = 'GroupGoneError';
  }
}

/** Result of storing one pulled page. */
interface StoreResult {
  /** Another writer moved the cursor first; the page was not used. */
  stale: boolean;
  /** Events stored from this page. */
  stored: number;
  /** The page had a gap; its gapless prefix was stored. */
  gap: boolean;
  cursor: number;
}

/** The events of a page that follow `after` without a gap. Throws on another group's event. */
function gaplessPrefix(
  groupId: string,
  after: number,
  events: readonly StoredEvent[],
): { prefix: StoredEvent[]; gap: boolean } {
  const prefix: StoredEvent[] = [];
  for (const e of events) {
    if (e.group_id !== groupId) throw new LogMismatchError();
    if (e.seq !== after + 1 + prefix.length) return { prefix, gap: true };
    prefix.push(e);
  }
  return { prefix, gap: false };
}

/** Anything already stored in the prefix's seq range, or under its ids, must be these very events. */
async function checkLocalLog(
  db: BalanceDb,
  groupId: string,
  after: number,
  prefix: readonly StoredEvent[],
  ids: ReadonlySet<StoredEvent['id']>,
): Promise<void> {
  const local = await db.events
    .where('[group_id+seq]')
    .between([groupId, after + 1], [groupId, after + prefix.length], true, true)
    .toArray();
  if (local.some((e) => !ids.has(e.id))) throw new LogMismatchError();
  for (const known of await db.events.bulkGet([...ids])) {
    if (known !== undefined && prefix.find((e) => e.id === known.id)?.seq !== known.seq) {
      throw new LogMismatchError();
    }
  }
}

/** Removes pulled events from the outbox; an outbox row with the same id but other content is rejected. */
async function settleOutbox(
  db: BalanceDb,
  prefix: readonly StoredEvent[],
  ids: ReadonlySet<StoredEvent['id']>,
): Promise<void> {
  for (const row of await db.outbox.bulkGet([...ids])) {
    if (row === undefined) continue;
    const pulled = prefix.find((e) => e.id === row.id);
    if (pulled !== undefined && sameClientEvent(pulled, row.event)) {
      await db.outbox.delete(row.id);
    } else {
      // Same ID, other content (I03): keep the local event visible as rejected.
      await db.outbox.update(row.id, { state: 'rejected', error: null, error_code: 'ID_REUSE' });
    }
  }
}

/** Adds a conflict notice row for each new conflict event (D07). */
async function addConflicts(
  db: BalanceDb,
  groupId: string,
  prefix: readonly StoredEvent[],
): Promise<void> {
  for (const e of prefix) {
    if (!e.conflict || MERGING_EVENT_TYPES.has(e.type)) continue;
    if ((await db.conflicts.get(e.id)) !== undefined) continue;
    await db.conflicts.add({
      event_id: e.id,
      group_id: groupId,
      seen: 0,
      data: { entity_type: e.entity_type, entity_id: e.entity_id, seq: e.seq },
    });
  }
}

/**
 * Stores one pulled page and the new cursor in ONE transaction. Only the gapless prefix that
 * starts at `after + 1` is stored. Events that the push already confirmed leave the outbox here,
 * so an event is never both pending and in the log. Conflict events add a notice (D07).
 * Does nothing when the stored cursor is no longer `after`.
 */
export async function storePulledPage(
  db: BalanceDb,
  groupId: string,
  after: number,
  events: readonly StoredEvent[],
): Promise<StoreResult> {
  return db.transaction('rw', [db.groups, db.events, db.outbox, db.conflicts], async () => {
    const group = await db.groups.get(groupId);
    if (group === undefined) throw new GroupGoneError();
    if (group.cursor_seq !== after) {
      return { stale: true, stored: 0, gap: false, cursor: group.cursor_seq };
    }
    const { prefix, gap } = gaplessPrefix(groupId, after, events);
    if (prefix.length === 0) return { stale: false, stored: 0, gap, cursor: after };
    const last = after + prefix.length;
    const ids = new Set(prefix.map((e) => e.id));
    await checkLocalLog(db, groupId, after, prefix, ids);
    await db.events.bulkPut(prefix);
    await settleOutbox(db, prefix, ids);
    await addConflicts(db, groupId, prefix);
    await db.groups.update(groupId, { cursor_seq: last });
    return { stale: false, stored: prefix.length, gap, cursor: last };
  });
}

/** Decides which new conflicts need a notice on this device. A failure never fails the pull. */
async function settleConflicts(db: BalanceDb, groupId: string): Promise<void> {
  try {
    await reviewConflicts(db, groupId);
  } catch {
    // The banner still filters on read; the next pull tries again.
  }
}

/** Summary of a pull to the head. */
export interface PullSummary {
  pages: number;
  stored: number;
  cursor: number;
}

/**
 * Pulls after the stored cursor until `has_more` is false. Each page is stored with its cursor
 * in one transaction. Throws `SeqGapError` on a gap (after storing the good prefix), so the
 * next run pulls again from the last good seq. `beforeRequest` runs before each call (lock lease).
 * After new events it settles the conflict notices of this device (`reviewConflicts`).
 */
export async function pullToHead(
  db: BalanceDb,
  groupId: string,
  token: string,
  pull: PullFn,
  limit: number,
  beforeRequest: () => Promise<void> = async () => {},
): Promise<PullSummary> {
  let stored = 0;
  for (let pages = 1; pages <= PULL_MAX_PAGES; pages++) {
    const group = await db.groups.get(groupId);
    if (group === undefined) throw new GroupGoneError();
    const after = group.cursor_seq;
    await beforeRequest();
    const page = await pull(groupId, token, { after, limit });
    const result = await storePulledPage(db, groupId, after, page.events);
    stored += result.stored;
    if (result.gap) throw new SeqGapError(result.cursor);
    if (result.stale) continue;
    if (!page.hasMore) {
      if (stored > 0) await settleConflicts(db, groupId);
      return { pages, stored, cursor: result.cursor };
    }
    if (result.stored === 0) throw new ApiError('response', 200, 'invalid_response');
  }
  throw new ApiError('response', 200, 'invalid_response');
}
