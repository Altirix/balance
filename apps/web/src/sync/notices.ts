import {
  getRecord,
  rollbackBlockReason,
  type ProjectionState,
  type RollbackTarget,
} from '@balance/core';
import { ClientEvent, type EntityType, type StoredEvent } from '@balance/schema';
import type { BalanceDb, ConflictRow } from '../db/schema';
import { getDeviceId } from '../db/identity';
import { fieldRows, type ChangeRow } from '../features/activity/rollback';
import { saveEvent } from '../features/expenses/save';
import { dateInZone } from '../group/events';
import { buildEnvelope } from '../group/envelope';
import { loadState } from '../group/local';
import { analyzeConflict, type ConflictAnalysis, type ConflictRole } from './conflict-analysis';
import { CONFLICT_SEEN_ROWS_KEEP, CONFLICT_UNSEEN_ROWS_MAX } from './constants';
import { loadGroupOutbox } from './outbox';

/** Which notice a conflict shows on this device (05 User flows 3l). */
export type ConflictKind = ConflictRole;

/** One unseen conflict, ready to show. Names are null when unknown. */
export interface ConflictItem {
  eventId: string;
  /** Server seq of the conflict event. Newest first in the list. */
  seq: number;
  kind: ConflictKind;
  entityType: EntityType;
  entityId: string;
  /** Entry name: expense title, member name, and so on. Null for a settlement or unknown. */
  title: string | null;
  /** Member who made the later change that won. */
  author: string | null;
  /** Member who made the replaced change. */
  otherAuthor: string | null;
  /** Each lost field: `now` is the value shown now, `after` the value of the other version. */
  rows: ChangeRow[];
  /** Rollback that brings the other version back ("Restore other version"), or null. */
  restoreTarget: RollbackTarget | null;
}

/** One rejected change, kept for the member to see (02 Architecture 8.3). */
export interface RejectedItem {
  /** Outbox row ID of the first rejected event of the entity. */
  id: string;
  /** Every rejected outbox row of the same entity: one notice for each entity. */
  ids: string[];
  entityType: EntityType;
  title: string | null;
  code: string | null;
}

/** What the notices banner shows for a group. */
export interface SyncNoticesData {
  conflicts: ConflictItem[];
  rejected: RejectedItem[];
}

function textField(value: unknown, key: 'title' | 'name'): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === 'string' && field.length > 0 ? field : null;
}

/** Display name of an entity from the current state, or from an event payload. */
function titleOf(
  state: ProjectionState,
  type: EntityType,
  id: string,
  payload?: unknown,
): string | null {
  const record = getRecord(state, type, id) as { data?: unknown } | undefined;
  const data = record?.data ?? payload;
  return textField(data, 'title') ?? textField(data, 'name');
}

function memberName(state: ProjectionState, id: string | null): string | null {
  if (id === null) return null;
  return state.members[id]?.data.name ?? null;
}

function readDeviceId(db: BalanceDb): Promise<string | null> {
  // Read only: this runs inside liveQuery, which forbids the write of `getDeviceId`.
  return db.meta.get('device_id').then((r) => (typeof r?.value === 'string' ? r.value : null));
}

async function entityEvents(
  db: BalanceDb,
  groupId: string,
  entityId: string,
): Promise<StoredEvent[]> {
  return (await db.events.where('[group_id+entity_id]').equals([groupId, entityId]).toArray()).sort(
    (a, b) => a.seq - b.seq,
  );
}

/** The analysis of one conflict row on this device, or null when it needs no notice. */
async function analyzeRow(
  db: BalanceDb,
  groupId: string,
  state: ProjectionState,
  row: ConflictRow,
  deviceId: string | null,
): Promise<{ event: StoredEvent; analysis: ConflictAnalysis } | null> {
  const event = await db.events.get(row.event_id as StoredEvent['id']);
  if (event === undefined) return null;
  const history = await entityEvents(db, groupId, event.entity_id);
  const analysis = analyzeConflict(state, history, event, deviceId);
  if (analysis === null) return null;
  // The other version is back already (a restore, or the same values again): nothing to show.
  const target = analysis.restoreTarget;
  if (target !== null && rollbackBlockReason(state, target) === 'NO_CHANGE') return null;
  return { event, analysis };
}

function seqOf(row: ConflictRow): number {
  const seq = (row.data as { seq?: unknown } | null)?.seq;
  return typeof seq === 'number' ? seq : 0;
}

/** Reads unseen conflict notices and rejected events of a group. Read only (runs in liveQuery). */
export async function loadSyncNotices(db: BalanceDb, groupId: string): Promise<SyncNoticesData> {
  const [rows, outbox, deviceId] = await Promise.all([
    db.conflicts.where('group_id').equals(groupId).toArray(),
    loadGroupOutbox(db, groupId),
    readDeviceId(db),
  ]);
  const unseen = rows.filter((r) => r.seen === 0).sort((a, b) => seqOf(b) - seqOf(a));
  const rejectedRows = outbox.filter((r) => r.state === 'rejected');
  if (unseen.length === 0 && rejectedRows.length === 0) return { conflicts: [], rejected: [] };
  const state = await loadState(groupId, db);
  const ctx = { state, today: dateInZone(state.group?.data.time_zone ?? 'UTC') };

  const conflicts: ConflictItem[] = [];
  for (const row of unseen) {
    const found = await analyzeRow(db, groupId, state, row, deviceId);
    if (found === null) continue;
    const { event, analysis } = found;
    conflicts.push({
      eventId: event.id,
      seq: event.seq,
      kind: analysis.role,
      entityType: event.entity_type,
      entityId: event.entity_id,
      title: titleOf(state, event.entity_type, event.entity_id, event.payload),
      author: memberName(state, analysis.winnerMemberId),
      otherAuthor: memberName(state, analysis.loserMemberId),
      rows: fieldRows(analysis.current, analysis.replaced, analysis.lost, ctx),
      restoreTarget: analysis.restoreTarget,
    });
  }

  const byEntity = new Map<string, RejectedItem>();
  for (const r of rejectedRows) {
    const e: ClientEvent = r.event;
    const known = byEntity.get(e.entity_id);
    if (known !== undefined) {
      known.ids.push(r.id);
      continue;
    }
    byEntity.set(e.entity_id, {
      id: r.id,
      ids: [r.id],
      entityType: e.entity_type,
      title: titleOf(state, e.entity_type, e.entity_id, e.payload),
      code: r.error_code ?? null,
    });
  }
  return { conflicts, rejected: [...byEntity.values()] };
}

/**
 * Settles the conflict rows of a group after a pull, on this device: a row that needs no notice
 * here (a confirmation, the same change twice, a conflict of two other devices) is marked as
 * seen at once. It also keeps the store small: at most `CONFLICT_UNSEEN_ROWS_MAX` unseen rows
 * (older ones count as seen; the activity log keeps both versions) and
 * `CONFLICT_SEEN_ROWS_KEEP` seen rows. A pull never stores an event twice, so a deleted seen row
 * never comes back.
 */
export async function reviewConflicts(db: BalanceDb, groupId: string): Promise<void> {
  const rows = await db.conflicts.where('group_id').equals(groupId).toArray();
  const unseen = rows.filter((r) => r.seen === 0).sort((a, b) => seqOf(b) - seqOf(a));
  const settled = new Set<string>();
  if (unseen.length > 0) {
    const [state, deviceId] = await Promise.all([loadState(groupId, db), readDeviceId(db)]);
    let kept = 0;
    for (const row of unseen) {
      const needed =
        kept < CONFLICT_UNSEEN_ROWS_MAX &&
        (await analyzeRow(db, groupId, state, row, deviceId)) !== null;
      if (needed) kept += 1;
      else settled.add(row.event_id);
    }
  }
  const seen = rows
    .filter((r) => r.seen === 1 || settled.has(r.event_id))
    .sort((a, b) => seqOf(b) - seqOf(a));
  const drop = seen.slice(CONFLICT_SEEN_ROWS_KEEP).map((r) => r.event_id);
  if (settled.size === 0 && drop.length === 0) return;
  await db.transaction('rw', db.conflicts, async () => {
    for (const id of settled) await db.conflicts.update(id, { seen: 1 });
    await db.conflicts.bulkDelete(drop);
  });
}

/** Marks conflict notices as seen ("OK", "Keep this version"). Stays on this device. */
export async function dismissConflicts(db: BalanceDb, eventIds: readonly string[]): Promise<void> {
  await db.transaction('rw', db.conflicts, async () => {
    for (const id of eventIds) await db.conflicts.update(id, { seen: 1 });
  });
}

/**
 * "Restore" for an edit that arrived after a delete: queues `expense.restored` on the current
 * version, so the expense comes back with the edited fields. Works offline.
 */
export async function restoreDeletedExpense(
  db: BalanceDb,
  who: { groupId: string; memberId: string },
  expenseId: string,
): Promise<boolean> {
  const [state, deviceId] = await Promise.all([loadState(who.groupId, db), getDeviceId(db)]);
  const record = state.expenses[expenseId];
  if (record === undefined || !record.deleted) return false;
  const event = ClientEvent.parse({
    ...buildEnvelope(
      { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
      expenseId,
      record.version,
    ),
    type: 'expense.restored',
    entity_type: 'expense',
    payload: {},
  });
  await saveEvent(event, db);
  return true;
}
