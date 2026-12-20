import { groupRange, type BalanceDb } from '../db/store';
import type { ClientEvent, StoredEvent } from '@balance/schema';
import { invalidResponse, type PullPage } from '../api/client';
import { ProjectionError, applyEvents } from '@balance/core';
import { loadConfirmedState } from '../group/local';
import { canonicalJson, MERGING_EVENT_TYPES } from './conflict-analysis';
import { SyncStop } from './constants';
import { reviewConflicts } from './notices';

/** Guards against a server that never stops saying `has_more`. */
const PULL_MAX_PAGES = 1_000;

/** The API client's `pullEvents` fits. */
export type PullFn = (
  groupId: string,
  token: string,
  params: { after: number; limit: number },
) => Promise<PullPage>;

const SERVER_FIELDS = new Set(['seq', 'entity_version', 'conflict', 'server_ts']);

/** Server fields ignored, as the server does to tell `duplicate` from `id_reuse` (I03). */
export function sameClientEvent(
  a: StoredEvent | ClientEvent,
  b: StoredEvent | ClientEvent,
): boolean {
  return canonicalJson(a, SERVER_FIELDS) === canonicalJson(b, SERVER_FIELDS);
}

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
 * Anything stored in the prefix's seq range or under its IDs must be these very events. An outbox
 * row with a pulled ID but other content stays as rejected `ID_REUSE` (I03).
 */
async function storePrefix(db: BalanceDb, groupId: string, after: number, prefix: StoredEvent[]) {
  const byId = new Map(prefix.map((e) => [e.id, e]));
  const range = groupRange(groupId, after + 1, after + prefix.length);
  const local = await db.events.select('[group_id+seq]', range);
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

/**
 * Stores the gapless prefix of a page after `after` and the new cursor in ONE transaction, so the
 * local log is always a gapless prefix of the server log and an event is never both pending and
 * in the log. `stale`: another writer moved the cursor first; nothing was stored.
 */
export async function storePulledPage(
  db: BalanceDb,
  groupId: string,
  after: number,
  events: readonly StoredEvent[],
): Promise<{ stale: boolean; stored: number; gap: boolean; cursor: number }> {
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
 * The events of a pulled page that this build can fold, and whether it refuses one (WD-1), so the
 * stored log always folds. When the confirmed state is not at `after` (another tab stored first)
 * the page comes back whole: the store finds the cursor moved and uses none of it.
 */
async function foldablePrefix(
  groupId: string,
  after: number,
  events: readonly StoredEvent[],
  db: BalanceDb,
): Promise<{ events: readonly StoredEvent[]; refused: boolean }> {
  const confirmed = await loadConfirmedState(groupId, db);
  if (confirmed.lastSeq !== after) return { events, refused: false };
  const gap = events.findIndex((e, i) => e.seq !== after + 1 + i);
  try {
    applyEvents(confirmed, gap < 0 ? events : events.slice(0, gap));
    return { events, refused: false };
  } catch (error) {
    if (!(error instanceof ProjectionError)) throw error;
    const at = events.findIndex((e) => e.id === error.eventId);
    return { events: events.slice(0, Math.max(at, 0)), refused: true };
  }
}

/**
 * Pulls after the cursor until `has_more` is false. A gap stops with `gap` after its good prefix
 * is stored. An event this build cannot fold is never stored (WD-1): the events before it are,
 * then the pull stops with `mismatch`. Settling the conflict notices never fails the pull.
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
    if (foldable.refused && !result.stale) throw new SyncStop('mismatch');
    if (result.stale) continue;
    if (!page.hasMore) {
      // The pull stands when the review fails; the failure is reported.
      if (stored > 0) await reviewConflicts(db, groupId).catch(reportError);
      return;
    }
    if (result.stored === 0) invalidResponse(200);
  }
  invalidResponse(200);
}
