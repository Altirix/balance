import { revisionsOf, type ExpenseRecord } from '@balance/core';
import type { EntityType } from '@balance/schema';
import { readDeviceId } from '../../db/identity';
import { useLiveQuery } from '../../db/live';
import { getDb, type BalanceDb } from '../../db/store';
import { dateInZone } from '../../group/events';
import { loadConfirmedState, loadEvents, loadOutbox, memberTones } from '../../group/local';
import { readSession, useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { buildActivity } from './build';
import { entityLabel, entityTypeIn, factLines } from './lines';
import {
  prepareBatchRollback,
  prepareRemoval,
  prepareRollback,
  submitBatchRollback,
  submitRemoval,
  submitRollback,
  type PreparedBatchRollback,
  type PreparedRemoval,
  type PreparedRollback,
} from './rollback';
import type { ActivityEntry, ActivityModel, EntryUndo } from './types';

export async function loadActivity(
  groupId: string,
  db: BalanceDb = getDb(),
  meId?: string,
): Promise<ActivityModel> {
  const [events, outbox] = await Promise.all([loadEvents(groupId, db), loadOutbox(groupId, db)]);
  // The state the other screens already folded. A log it can't fold is left to the feed.
  const confirmed = await loadConfirmedState(groupId, db).catch(() => undefined);
  return buildActivity({ groupId, events, outbox, meId, confirmed });
}

/** This device's id, so Activity can mark the changes made here; null until it has one. */
export function useOwnDeviceId(): string | null {
  return useLiveQuery(() => readDeviceId(), [], null);
}

/** The last feed built for each group and member, shown at once when the tab opens again. */
const lastFeeds = new Map<string, ActivityModel>();

function loadAndKeep(groupId: string, meId: string | undefined): Promise<ActivityModel> {
  return loadActivity(groupId, getDb(), meId).then((feed) => {
    lastFeeds.set(`${groupId}:${meId ?? ''}`, feed);
    return feed;
  });
}

/**
 * Live feed of a group, rebuilt when IndexedDB changes (not on each render). Coming back to the
 * tab shows the last feed while the new one builds; undefined only the first time.
 */
export function useActivity(groupId: string | undefined, meId?: string): ActivityModel | undefined {
  return useLiveQuery(
    () => (groupId === undefined ? undefined : loadAndKeep(groupId, meId)),
    [groupId, meId],
    lastFeeds.get(`${groupId ?? ''}:${meId ?? ''}`),
  );
}

/**
 * Builds the feed before the tab opens (the router waits for it, app/lazy.tsx), so the tab moves
 * in with its list. A feed built before shows at once and refreshes after.
 */
export async function prepareActivity(): Promise<void> {
  const session = await readSession();
  if (session.status !== 'ready') return;
  const fresh = loadAndKeep(session.group.group_id, session.memberId);
  if (!lastFeeds.has(`${session.group.group_id}:${session.memberId}`)) await fresh;
}

/** The feed of the group in use, and the member who undoes on this device (null while loading). */
export function useGroupActivity() {
  const session = useGroupSession();
  const who =
    session.status === 'ready'
      ? { groupId: session.group.group_id, memberId: session.memberId }
      : null;
  return { who, model: useActivity(who?.groupId, who?.memberId) };
}

export type Undoer = NonNullable<ReturnType<typeof useGroupActivity>['who']>;

export type RowAvatar = { kind: 'member'; name: string; tone: number } | { kind: 'system' } | null;

/**
 * The avatar of each entry's author: their initial in their tone, or the app's own mark. The same
 * author gets the same object each time, so the memoized rows see no change.
 */
export function avatarFor(state: ActivityModel['state']): (entry: ActivityEntry) => RowAvatar {
  const tones = memberTones(state);
  const system: RowAvatar = { kind: 'system' };
  const members = new Map<string, RowAvatar>();
  return (entry) => {
    if (entry.authorId === null) return entry.author === t.common.balance ? system : null;
    const member = state.members[entry.authorId];
    if (member === undefined) return null;
    const avatar = members.get(entry.authorId) ?? {
      kind: 'member',
      name: member.data.name,
      tone: tones.get(entry.authorId) ?? 0,
    };
    members.set(entry.authorId, avatar);
    return avatar;
  };
}

/** The confirm step a tap on Undo opens; `unavailable` when it no longer fits the group. */
export type UndoStep =
  | { kind: 'entity'; prepared: PreparedRollback; newest: boolean }
  | { kind: 'batch'; prepared: PreparedBatchRollback }
  | { kind: 'remove'; prepared: PreparedRemoval }
  | { kind: 'unavailable' };

/** Plans the undo of an entry on the state with pending changes. */
export function planUndo({ state, timeZone }: ActivityModel, { undo }: ActivityEntry): UndoStep {
  const step = (s: UndoStep | null) => s ?? { kind: 'unavailable' as const };
  if (undo?.kind === 'batch') {
    const prepared = prepareBatchRollback(state, undo.batchId, timeZone);
    return step(prepared && { kind: 'batch', prepared });
  }
  if (undo?.kind === 'remove') {
    const prepared = prepareRemoval(state, undo.entityType, undo.entityId, timeZone);
    return step(prepared && { kind: 'remove', prepared });
  }
  if (undo?.kind !== 'available') return step(null);
  const prepared = prepareRollback(state, undo.target, timeZone, undo.versionAt);
  return step(prepared && { kind: 'entity', prepared, newest: undo.newest });
}

/** Queues the events of a planned undo. Works offline. */
export function sendUndo(
  who: Undoer,
  step: Exclude<UndoStep, { kind: 'unavailable' }>,
): Promise<unknown> {
  if (step.kind === 'batch') return submitBatchRollback(who, step.prepared);
  if (step.kind === 'remove') return submitRemoval(who, step.prepared);
  return submitRollback(who, step.prepared);
}

/** What the deleted screen shows of a deleted item: its last version and who deleted it. */
export interface DeletedItemView {
  type: EntityType;
  /** The entry of the delete, when the feed has it. */
  deleter: ActivityEntry | undefined;
  /** A deleted expense shows as Expense detail does; anything else by its label and facts. */
  expense: ExpenseRecord | null;
  label: string;
  facts: string[];
  /** The undo of the delete, while it can still be undone. */
  restore: Extract<EntryUndo, { kind: 'available' }> | null;
  today: string;
  tones: ReadonlyMap<string, number>;
}

/** The deleted item `entityId` of the feed, or null when the group never had it. */
export function deletedItemOf(model: ActivityModel, entityId: string): DeletedItemView | null {
  const { state } = model;
  const last = revisionsOf(state, entityId).at(-1);
  const type = entityTypeIn(state, entityId);
  if (last === undefined || type === null) return null;
  const ctx = { state, today: dateInZone(model.timeZone) };
  const deleter = model.entries.find((e) => e.eventIds.includes(last.record.lastEventId));
  return {
    type,
    deleter,
    expense: type === 'expense' ? (state.expenses[entityId] ?? null) : null,
    label: entityLabel(type, last.record, ctx),
    facts: factLines(type, last.record, ctx),
    restore: deleter?.undo?.kind === 'available' ? deleter.undo : null,
    today: ctx.today,
    tones: memberTones(state),
  };
}

/** Plans the restore of a deleted item. Null when it no longer fits the group. */
export function planRestore(model: ActivityModel, view: DeletedItemView): PreparedRollback | null {
  const { restore } = view;
  return restore && prepareRollback(model.state, restore.target, model.timeZone, restore.versionAt);
}
