import type { ClientEvent, StoredEvent } from '@balance/schema';
import { invalidResponse, type PullPage } from '../api/client';
import type { BalanceDb } from '../db/schema';
import { foldablePrefix, groupRange } from '../group/local';
import { canonicalJson, MERGING_EVENT_TYPES } from './conflict-analysis';
import { PULL_MAX_PAGES, SyncStop } from './constants';
import { reviewConflicts } from './notices';

/** Pull call the engine uses; the API client's `pullEvents` fits. */
export type PullFn = (
  groupId: string,
  token: string,
  params: { after: number; limit: number },
) => Promise<PullPage>;

/** Fields the server adds to a client event. */
const SERVER_FIELDS = new Set(['seq', 'entity_version', 'conflict', 'server_ts']);

/**
 * True when a stored event is the same client event: every client field equal, server fields
 * ignored. The server compares the same content to tell `duplicate` from `id_reuse` (I03).
 */
export function sameClientEvent(
  a: StoredEvent | ClientEvent,
  b: StoredEvent | ClientEvent,
): boolean {
  return canonicalJson(a, SERVER_FIELDS) === canonicalJson(b, SERVER_FIELDS);
}

/** The events of a page that follow `after` without a gap. Throws on another group's event. */
function gaplessPrefix(groupId: string, after: number, events: readonly StoredEvent[]) {
  const prefix: StoredEvent[] = [];
  for (const e of events) {
    if (e.group_id !== groupId) throw new SyncStop('mismatch');
    if (e.seq !== after + 1 + prefix.length) return { prefix, gap: true };
    prefix.push(e);
  }
  return { prefix, gap: false };
}

/**
 * Checks the prefix against the local log (anything stored in its seq range or under its IDs
 * must be these very events), then stores it. Pulled events leave the outbox; an outbox row with
 * the same ID but other content stays as rejected `ID_REUSE` (I03). Conflict events add a notice
 * row (D07).
 */
async function storePrefix(db: BalanceDb, groupId: string, after: number, prefix: StoredEvent[]) {
  const byId = new Map(prefix.map((e) => [e.id, e]));
  const range = groupRange(groupId, after + 1, after + prefix.length);
  const local = await db.events
    .where('[group_id+seq]')
    .between(...range)
    .toArray();
  const known = await db.events.bulkGet([...byId.keys()]);
  const moved = known.some((e) => e !== undefined && byId.get(e.id)?.seq !== e.seq);
  if (moved || local.some((e) => !byId.has(e.id))) throw new SyncStop('mismatch');
  await db.events.bulkPut(prefix);
  for (const row of await db.outbox.bulkGet([...byId.keys()])) {
    if (row === undefined) continue;
    const pulled = byId.get(row.event.id);
    if (pulled !== undefined && sameClientEvent(pulled, row.event)) await db.outbox.delete(row.id);
    else await db.outbox.update(row.id, { state: 'rejected', error: null, error_code: 'ID_REUSE' });
  }
  for (const e of prefix) {
    if (!e.conflict || MERGING_EVENT_TYPES.has(e.type)) continue;
    if ((await db.conflicts.get(e.id)) !== undefined) continue;
    const data = { entity_type: e.entity_type, entity_id: e.entity_id, seq: e.seq };
    await db.conflicts.add({ event_id: e.id, group_id: groupId, seen: 0, data });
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

/**
 * Stores one pulled page and the new cursor in ONE transaction: only the gapless prefix that
 * starts at `after + 1`, so the local log is always a gapless prefix of the server log, and an
 * event is never both pending and in the log. Does nothing when the cursor is no longer `after`.
 */
export async function storePulledPage(
  db: BalanceDb,
  groupId: string,
  after: number,
  events: readonly StoredEvent[],
): Promise<StoreResult> {
  return db.transaction('rw', ['groups', 'events', 'outbox', 'conflicts'], async (tx) => {
    const group = await tx.groups.get(groupId);
    if (group === undefined) throw new SyncStop('gone');
    if (group.cursor_seq !== after) {
      return { stale: true, stored: 0, gap: false, cursor: group.cursor_seq };
    }
    const { prefix, gap } = gaplessPrefix(groupId, after, events);
    if (prefix.length === 0) return { stale: false, stored: 0, gap, cursor: after };
    const cursor = after + prefix.length;
    await storePrefix(tx, groupId, after, prefix);
    await tx.groups.update(groupId, { cursor_seq: cursor });
    return { stale: false, stored: prefix.length, gap, cursor };
  });
}

/**
 * Pulls after the stored cursor until `has_more` is false, each page with its cursor in one
 * transaction. A gap stops with `SyncStop('gap')` after its good prefix is stored, so the next
 * run pulls again from there. An event the fold of this build refuses is never stored: the
 * events before it are, then the pull stops with `SyncStop('mismatch')`. `beforeRequest` renews the sync lock. After new events it settles
 * the conflict notices of this device; that never fails the pull (the banner filters on read).
 */
export async function pullToHead(
  db: BalanceDb,
  groupId: string,
  token: string,
  pull: PullFn,
  limit: number,
  beforeRequest: () => Promise<void> = async () => {},
): Promise<void> {
  let stored = 0;
  for (let pages = 1; pages <= PULL_MAX_PAGES; pages++) {
    const group = await db.groups.get(groupId);
    if (group === undefined) throw new SyncStop('gone');
    await beforeRequest();
    const page = await pull(groupId, token, { after: group.cursor_seq, limit });
    const foldable = await foldablePrefix(groupId, group.cursor_seq, page.events, db);
    const result = await storePulledPage(db, groupId, group.cursor_seq, foldable.events);
    stored += result.stored;
    if (result.gap) throw new SyncStop('gap');
    // An event this build cannot fold: the events before it are kept, it is not (WD-1).
    if (foldable.refused && !result.stale) throw new SyncStop('mismatch');
    if (result.stale) continue;
    if (!page.hasMore) {
      if (stored > 0) await reviewConflicts(db, groupId).catch(() => undefined);
      return;
    }
    if (result.stored === 0) invalidResponse(200);
  }
  invalidResponse(200);
}
