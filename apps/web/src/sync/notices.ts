import { getRecord, rollbackBlockReason, undoTarget, type ProjectionState } from '@balance/core';
import type { ClientEvent, EntityType, StoredEvent } from '@balance/schema';
import type { BalanceDb } from '../db/schema';
import { loadState } from '../group/local';
import { loadGroupOutbox } from './outbox';

/** Which wording a conflict notice uses (05 User flows 3l). */
export type ConflictKind = 'own-wins' | 'theirs-after-you' | 'other';

/** One unseen conflict, ready to show. Names are null when unknown. */
export interface ConflictItem {
  eventId: string;
  kind: ConflictKind;
  entityType: EntityType;
  entityId: string;
  /** Entry name: expense title, member name, and so on. Null for a settlement or unknown. */
  title: string | null;
  /** Member who made the conflicting (winning) change. */
  author: string | null;
  /** Member who made the change before it. */
  previousAuthor: string | null;
  /** True when "Restore other version" can restore the replaced version (a rollback, D07). */
  canRestore: boolean;
}

/** One rejected outbox event, kept for the member to see (02 Architecture 6a). */
export interface RejectedItem {
  id: string;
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

function canRestoreOther(state: ProjectionState, entityId: string): boolean {
  const target = undoTarget(state, entityId);
  return target !== null && rollbackBlockReason(state, target) === null;
}

/** Reads unseen conflict notices and rejected events of a group. */
export async function loadSyncNotices(db: BalanceDb, groupId: string): Promise<SyncNoticesData> {
  const [rows, outbox, deviceId] = await Promise.all([
    db.conflicts.where('group_id').equals(groupId).toArray(),
    loadGroupOutbox(db, groupId),
    // Read only: this runs inside liveQuery, which forbids the write of `getDeviceId`.
    db.meta.get('device_id').then((r) => (typeof r?.value === 'string' ? r.value : null)),
  ]);
  const unseen = rows.filter((r) => r.seen === 0);
  const rejectedRows = outbox.filter((r) => r.state === 'rejected');
  if (unseen.length === 0 && rejectedRows.length === 0) return { conflicts: [], rejected: [] };
  const state = await loadState(groupId, db);

  const conflicts: ConflictItem[] = [];
  for (const row of unseen) {
    const event = await db.events.get(row.event_id as StoredEvent['id']);
    if (event === undefined) continue;
    const history = (
      await db.events.where('[group_id+entity_id]').equals([groupId, event.entity_id]).toArray()
    ).sort((a, b) => a.seq - b.seq);
    const previous: StoredEvent | undefined = history.filter((e) => e.seq < event.seq).at(-1);
    const own = event.device_id === deviceId;
    const kind: ConflictKind = own
      ? 'own-wins'
      : history.some((e) => e.seq < event.seq && e.device_id === deviceId)
        ? 'theirs-after-you'
        : 'other';
    conflicts.push({
      eventId: event.id,
      kind,
      entityType: event.entity_type,
      entityId: event.entity_id,
      title: titleOf(state, event.entity_type, event.entity_id, event.payload),
      author: memberName(state, event.author_member_id),
      previousAuthor: memberName(state, previous?.author_member_id ?? null),
      canRestore: canRestoreOther(state, event.entity_id),
    });
  }

  const rejected = rejectedRows.map((r) => {
    const e: ClientEvent = r.event;
    return {
      id: r.id,
      entityType: e.entity_type,
      title: titleOf(state, e.entity_type, e.entity_id, e.payload),
      code: r.error_code ?? null,
    };
  });
  return { conflicts, rejected };
}

/** Marks conflict notices as seen ("OK"). */
export async function dismissConflicts(db: BalanceDb, eventIds: readonly string[]): Promise<void> {
  await db.transaction('rw', db.conflicts, async () => {
    for (const id of eventIds) await db.conflicts.update(id, { seen: 1 });
  });
}
