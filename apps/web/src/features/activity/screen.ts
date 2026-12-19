import { revisionsOf, type ExpenseRecord } from '@balance/core';
import type { EntityType } from '@balance/schema';
import { dateInZone } from '../../group/events';
import { memberTones } from '../../group/local';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { entityLabel, entityTypeIn, factLines } from './lines';
import { useActivity } from './load';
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

/*
 * What the Activity screens read from the group and the device: the feed of the group in use, the
 * ID of this device, the authors' avatars, the undo that a tap plans, and a deleted item.
 */

/** The feed of the group in use, and the member who undoes on this device (null while loading). */
export function useGroupActivity() {
  const session = useGroupSession();
  const who =
    session.status === 'ready'
      ? { groupId: session.group.group_id, memberId: session.memberId }
      : null;
  return { who, model: useActivity(who?.groupId, who?.memberId) };
}

/** The member who sends an undo, and their group. */
export type Undoer = NonNullable<ReturnType<typeof useGroupActivity>['who']>;

/** Who the avatar of a row shows: a member with their tone, the app itself, or nobody known. */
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
    let avatar = members.get(entry.authorId);
    if (avatar === undefined) {
      avatar = { kind: 'member', name: member.data.name, tone: tones.get(entry.authorId) ?? 0 };
      members.set(entry.authorId, avatar);
    }
    return avatar;
  };
}

/**
 * The confirm step a tap on Undo opens: an undo of one change (of the newest or not), the delete
 * of a new item, or an import; `unavailable` when it no longer fits the group.
 */
export type UndoStep =
  | { kind: 'entity'; prepared: PreparedRollback; newest: boolean }
  | { kind: 'batch'; prepared: PreparedBatchRollback }
  | { kind: 'remove'; prepared: PreparedRemoval }
  | { kind: 'unavailable' };

/** Plans the undo of an entry on the state with pending changes. */
export function planUndo(model: ActivityModel, entry: ActivityEntry): UndoStep {
  return planned(model, entry.undo) ?? { kind: 'unavailable' };
}

function planned(model: ActivityModel, undo: EntryUndo | null): UndoStep | null {
  const { state, timeZone } = model;
  if (undo?.kind === 'batch') {
    const prepared = prepareBatchRollback(state, undo.batchId, timeZone);
    return prepared && { kind: 'batch', prepared };
  }
  if (undo?.kind === 'remove') {
    const prepared = prepareRemoval(state, undo.entityType, undo.entityId, timeZone);
    return prepared && { kind: 'remove', prepared };
  }
  if (undo?.kind !== 'available') return null;
  const prepared = prepareRollback(state, undo.target, timeZone, undo.versionAt);
  return prepared && { kind: 'entity', prepared, newest: undo.newest };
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
  /** A deleted expense, which shows as Expense detail does; null for anything else. */
  expense: ExpenseRecord | null;
  /** The item's name and its facts, for anything but an expense. */
  label: string;
  facts: string[];
  /** The restore: the undo of the delete, while it can still be undone. */
  restore: Extract<EntryUndo, { kind: 'available' }> | null;
  /** Today in the group time zone. */
  today: string;
  /** Avatar tones by member, in join order. */
  tones: ReadonlyMap<string, number>;
}

/** The deleted item `entityId` of the feed, or null when the group never had it. */
export function deletedItemOf(model: ActivityModel, entityId: string): DeletedItemView | null {
  const { state } = model;
  const last = revisionsOf(state, entityId).at(-1);
  const type = entityTypeIn(state, entityId);
  if (last === undefined || type === null) return null;
  const today = dateInZone(model.timeZone);
  const ctx = { state, today };
  const deleter = model.entries.find((e) => e.eventIds.includes(last.record.lastEventId));
  return {
    type,
    deleter,
    expense: type === 'expense' ? (state.expenses[entityId] ?? null) : null,
    label: entityLabel(type, last.record, ctx),
    facts: factLines(type, last.record, ctx),
    restore: deleter?.undo?.kind === 'available' ? deleter.undo : null,
    today,
    tones: memberTones(state),
  };
}

/** Plans the restore of a deleted item. Null when it no longer fits the group. */
export function planRestore(model: ActivityModel, view: DeletedItemView): PreparedRollback | null {
  const { restore } = view;
  return restore && prepareRollback(model.state, restore.target, model.timeZone, restore.versionAt);
}
