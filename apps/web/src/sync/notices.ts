import {
  getRecord,
  rollbackBlockReason,
  type ProjectionState,
  type RollbackTarget,
} from '@balance/core';
import { ClientEvent, type EntityType, type StoredEvent } from '@balance/schema';
import type { BalanceDb, ConflictRow } from '../db/store';
import { getDeviceId } from '../db/identity';
import { isRecord } from '../db/record';
import { fieldRows, type ChangeRow } from '../features/activity/rollback';
import { saveEvent } from '../features/expenses/data';
import { dateInZone, buildEnvelope } from '../group/events';
import { loadOutbox, loadState } from '../group/local';
import { analyzeConflict, type ConflictAnalysis, type ConflictRole } from './conflict-analysis';

/** Unseen conflict rows kept per group (older count as seen), and seen rows kept. */
const CONFLICT_UNSEEN_ROWS_MAX = 50;
const CONFLICT_SEEN_ROWS_KEEP = 100;

/** One unseen conflict, newest first by `seq`. `author` made the change that won. */
export interface ConflictItem {
  eventId: string;
  seq: number;
  kind: ConflictRole;
  entityType: EntityType;
  entityId: string;
  title: string | null;
  author: string | null;
  otherAuthor: string | null;
  rows: ChangeRow[];
  /** Rollback that brings the other version back ("Restore other version"). */
  restoreTarget: RollbackTarget | null;
}

/** Rejected changes of one entity: one notice each (02 Architecture 8.3). `id` is the first. */
interface RejectedItem {
  id: string;
  ids: string[];
  entityType: EntityType;
  title: string | null;
  code: string | null;
}

export interface SyncNoticesData {
  conflicts: ConflictItem[];
  rejected: RejectedItem[];
}

function textField(value: unknown, key: 'title' | 'name'): string | null {
  if (!isRecord(value)) return null;
  const field = value[key];
  return typeof field === 'string' && field.length > 0 ? field : null;
}

function titleOf(
  state: ProjectionState,
  type: EntityType,
  id: string,
  payload?: unknown,
): string | null {
  const data: unknown = getRecord(state, type, id)?.data ?? payload;
  return textField(data, 'title') ?? textField(data, 'name');
}

function memberName(state: ProjectionState, id: string | null): string | null {
  if (id === null) return null;
  return state.members[id]?.data.name ?? null;
}

/** Read only, unlike `getDeviceId`: this runs inside live queries. */
function readDeviceId(db: BalanceDb): Promise<string | null> {
  return db.meta.get('device_id').then((r) => (typeof r?.value === 'string' ? r.value : null));
}

async function analyzeRow(
  db: BalanceDb,
  groupId: string,
  state: ProjectionState,
  row: ConflictRow,
  deviceId: string | null,
): Promise<{ event: StoredEvent; analysis: ConflictAnalysis } | null> {
  const event = await db.events.get(row.event_id);
  if (event === undefined) return null;
  const entity = IDBKeyRange.only([groupId, event.entity_id]);
  const history = (await db.events.select('[group_id+entity_id]', entity)).sort(
    (a, b) => a.seq - b.seq,
  );
  const analysis = analyzeConflict(state, history, event, deviceId);
  if (analysis === null) return null;
  // The other version is back already (a restore, or the same values again): nothing to show.
  const target = analysis.restoreTarget;
  if (target !== null && rollbackBlockReason(state, target) === 'NO_CHANGE') return null;
  return { event, analysis };
}

function seqOf(row: ConflictRow): number {
  return isRecord(row.data) && typeof row.data.seq === 'number' ? row.data.seq : 0;
}

async function conflictRows(db: BalanceDb, groupId: string): Promise<ConflictRow[]> {
  const rows = await db.conflicts.select('group_id', groupId);
  return rows.sort((a, b) => seqOf(b) - seqOf(a));
}

/** Unseen conflict notices and rejected events of a group. Read only (runs in live queries). */
export async function loadSyncNotices(db: BalanceDb, groupId: string): Promise<SyncNoticesData> {
  const [rows, outbox, deviceId] = await Promise.all([
    conflictRows(db, groupId),
    loadOutbox(groupId, db),
    readDeviceId(db),
  ]);
  const unseen = rows.filter((r) => r.seen === 0);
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
 * After a pull: a row that needs no notice on this device is marked seen at once, and the store
 * stays small. A pull never stores an event twice, so a deleted seen row never comes back.
 */
export async function reviewConflicts(db: BalanceDb, groupId: string): Promise<void> {
  const rows = await conflictRows(db, groupId);
  const unseen = rows.filter((r) => r.seen === 0);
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
  const seen = rows.filter((r) => r.seen === 1 || settled.has(r.event_id));
  const drop = seen.slice(CONFLICT_SEEN_ROWS_KEEP).map((r) => r.event_id);
  if (settled.size === 0 && drop.length === 0) return;
  await db.transaction('rw', ['conflicts'], async (tx) => {
    for (const id of settled) await tx.conflicts.update(id, { seen: 1 });
    await tx.conflicts.bulkDelete(drop);
  });
}

/** "OK", "Keep this version". Stays on this device. */
export async function dismissConflicts(db: BalanceDb, eventIds: readonly string[]): Promise<void> {
  await db.transaction('rw', ['conflicts'], async (tx) => {
    for (const id of eventIds) await tx.conflicts.update(id, { seen: 1 });
  });
}

/** "Restore" for an edit that arrived after a delete: the expense comes back with the edits. */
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
