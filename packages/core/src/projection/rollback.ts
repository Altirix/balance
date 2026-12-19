import { at, isRecord } from '../lookup';
import {
  NON_ROLLBACK_ENTITY_TYPES,
  EventId,
  type EntityRolledBackPayload,
  type EntityType,
  type RollbackEntityType,
} from '@balance/schema';
import { toBalances, type Balances } from '../balance';
import { refundLinkViolations } from '../refund/rules';
import { applyResolved } from './apply/index';
import { findRollbackTarget } from './apply/rollback';
import { ROLLBACK_PREVIEW_EVENT_ID } from './constants';
import { Draft } from './draft';
import { ProjectionError } from './errors';
import { recordContent, revisionsOf } from './history';
import { findEntityType, getRecord } from './records';
import type {
  AppliedEvent,
  EntityRecord,
  ExpenseRecord,
  ProjectionState,
  Revision,
  SettlementRecord,
} from './state';

/**
 * The event to roll back to: an event from the activity log, confirmed (`StoredEvent`) or
 * pending (`ClientEvent`). Only these fields are read.
 */
export interface RollbackTarget {
  readonly id: string;
  readonly entity_type: EntityType;
  readonly entity_id: string;
}

/**
 * Why a target cannot be rolled back to. The UI hides or disables the Rollback action.
 * - `NOT_ROLLBACKABLE`: the entity type has its own undo (`batch`: use `batch.rolled_back`).
 * - `UNKNOWN_ENTITY`: no such entity in this state.
 * - `TARGET_NOT_FOUND`: the event did not make a version of this entity in this state (I16):
 *   another entity's event, a version that a `batch.rolled_back` made, an event of an
 *   uncommitted batch, or a pending event that is not layered on this state.
 * - `NO_CHANGE`: the entity already has the content of the target version.
 * - `REFUND_RULES`: the target version of an expense breaks the refund rules (I29) now, for
 *   example it brings back a refund over what is left, or deletes an expense with refunds.
 */
export type RollbackBlockReason =
  'NOT_ROLLBACKABLE' | 'UNKNOWN_ENTITY' | 'TARGET_NOT_FOUND' | 'NO_CHANGE' | 'REFUND_RULES';

/** Body of the `entity.rolled_back` event to send. The outbox adds the envelope (ID, author). */
export interface RollbackEventBody {
  readonly type: 'entity.rolled_back';
  readonly entity_type: RollbackEntityType;
  readonly entity_id: string;
  /** Current version of the entity in the given state (D07: a later change makes a conflict). */
  readonly base_version: number;
  readonly payload: EntityRolledBackPayload;
}

/** One field that the rollback changes. `field` is a payload field or a status field. */
export interface FieldChange {
  readonly field: string;
  readonly before: unknown;
  readonly after: unknown;
}

/** What a rollback will do, for the confirm step (05 User flows j). */
export interface RollbackPreview {
  readonly entityType: RollbackEntityType;
  readonly entityId: string;
  readonly targetEventId: string;
  /** Version that the target event made. */
  readonly targetVersion: number;
  /** Current record. */
  readonly before: EntityRecord;
  /** Record after the rollback, as the projection will hold it (version is current plus 1). */
  readonly after: EntityRecord;
  /** Changed fields, payload fields first (in payload order), then status fields. */
  readonly changes: readonly FieldChange[];
  /**
   * Change of each member balance in base minor units, only members whose balance changes, in
   * member ID order. Sums to 0. Empty for entities that do not count in balances.
   */
  readonly balanceEffect: Balances;
}

/** A rollback that can be sent: the event body and its preview. */
export interface RollbackPlan {
  readonly event: RollbackEventBody;
  readonly preview: RollbackPreview;
}

/** Options for `planRollback`. */
export interface RollbackPlanOptions {
  /** ID of the event the caller will send. The preview record then matches the state exactly. */
  readonly eventId?: string;
}

const NON_ROLLBACK: ReadonlySet<EntityType> = new Set<EntityType>(NON_ROLLBACK_ENTITY_TYPES);

function isRollbackType(type: EntityType): type is RollbackEntityType {
  return !NON_ROLLBACK.has(type);
}

/** Structural equality of plain JSON values (records hold only JSON values). */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => sameValue(v, b[i]))
    );
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameValue(a[k], b[k]));
}

function locate(
  state: ProjectionState,
  target: RollbackTarget,
):
  | { ok: true; type: RollbackEntityType; record: EntityRecord; revision: Revision }
  | { ok: false; reason: RollbackBlockReason } {
  const type = target.entity_type;
  if (!isRollbackType(type)) return { ok: false, reason: 'NOT_ROLLBACKABLE' };
  const record = getRecord(state, type, target.entity_id);
  if (record === undefined) return { ok: false, reason: 'UNKNOWN_ENTITY' };
  const revision = findRollbackTarget(revisionsOf(state, target.entity_id), target.id);
  if (revision === undefined) return { ok: false, reason: 'TARGET_NOT_FOUND' };
  if (sameValue(recordContent(record), recordContent(revision.record))) {
    return { ok: false, reason: 'NO_CHANGE' };
  }
  if (
    type === 'expense' &&
    refundLinkViolations(state, revision.record as ExpenseRecord, record as ExpenseRecord).length >
      0
  ) {
    return { ok: false, reason: 'REFUND_RULES' };
  }
  return { ok: true, type, record, revision };
}

/**
 * Why rolling back to `target` is not possible, or null when it is. Cheap (amortised O(1) per
 * call on one state), so the activity log can call it for every entry.
 * What can never be rolled back: a `batch` (use `batch.rolled_back`), a version that another
 * entity's event made, and a group delete (D27), which erases the log and is not an event.
 * Rollback never erases the log (D05): a rollback is itself an event and can be rolled back.
 */
export function rollbackBlockReason(
  state: ProjectionState,
  target: RollbackTarget,
): RollbackBlockReason | null {
  const found = locate(state, target);
  return found.ok ? null : found.reason;
}

function addLines(
  out: Map<string, bigint>,
  lines: readonly { member_id: string; base_amount: number }[],
  sign: bigint,
) {
  for (const l of lines)
    out.set(l.member_id, (out.get(l.member_id) ?? 0n) + sign * BigInt(l.base_amount));
}

/** Adds `sign` times the balance contribution of one record (04 Algorithms section 5.1). */
function addContribution(
  out: Map<string, bigint>,
  type: RollbackEntityType,
  record: EntityRecord,
  sign: bigint,
): void {
  if (type === 'expense') {
    const expense = record as ExpenseRecord;
    if (expense.deleted) return;
    addLines(out, expense.data.payers, sign);
    addLines(out, expense.data.shares, -sign);
  } else if (type === 'settlement') {
    const settlement = record as SettlementRecord;
    if (settlement.deleted) return;
    const { from_member_id, to_member_id, base_amount } = settlement.data;
    addLines(out, [{ member_id: from_member_id, base_amount }], sign);
    addLines(out, [{ member_id: to_member_id, base_amount }], -sign);
  }
}

function balanceEffect(
  type: RollbackEntityType,
  before: EntityRecord,
  after: EntityRecord,
): Balances {
  const totals = new Map<string, bigint>();
  addContribution(totals, type, after, 1n);
  addContribution(totals, type, before, -1n);
  for (const [id, value] of totals) if (value === 0n) totals.delete(id);
  return toBalances(totals);
}

/** The fields of a record or of its data: always a plain object. */
function fieldsOf(value: unknown): Readonly<Record<string, unknown>> {
  return isRecord(value) ? value : {};
}

/** The fields that differ between two objects, except `skip`. */
function changedFields(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  skip?: string,
): FieldChange[] {
  return [...new Set([...Object.keys(after), ...Object.keys(before)])]
    .filter((field) => field !== skip && !sameValue(before[field], after[field]))
    .map((field) => ({ field, before: before[field], after: after[field] }));
}

function fieldChanges(before: EntityRecord, after: EntityRecord): FieldChange[] {
  const b = fieldsOf(recordContent(before));
  const a = fieldsOf(recordContent(after));
  return [
    ...changedFields(fieldsOf(b['data']), fieldsOf(a['data'])),
    ...changedFields(b, a, 'data'),
  ];
}

/**
 * Builds the `entity.rolled_back` event that restores the entity to the version that `target`
 * made (D05), with a preview for the confirm step. Works on a confirmed state and on an
 * optimistic state with pending events (`applyPending`), and targets may be pending events.
 * The preview comes from the real reducer on a private draft, so it equals what the projection
 * will do if no other change of the entity arrives first. If one does, the server marks the
 * rollback as a conflict and the higher seq wins (D07). Throws `ROLLBACK_TARGET_INVALID` with
 * the `RollbackBlockReason` in the message when `rollbackBlockReason` is not null.
 * Never changes `state`. Cost: one copy of the record map of the entity type.
 */
export function planRollback(
  state: ProjectionState,
  target: RollbackTarget,
  options: RollbackPlanOptions = {},
): RollbackPlan {
  const found = locate(state, target);
  if (!found.ok) {
    throw new ProjectionError(
      'ROLLBACK_TARGET_INVALID',
      `${found.reason}: cannot roll back ${target.entity_type} ${target.entity_id} to ${target.id}`,
    );
  }
  const { type, record, revision } = found;
  const event: RollbackEventBody = {
    type: 'entity.rolled_back',
    entity_type: type,
    entity_id: target.entity_id,
    base_version: record.version,
    payload: { target_event_id: EventId.parse(target.id) },
  };
  const applied: AppliedEvent = {
    ...event,
    id: options.eventId ?? ROLLBACK_PREVIEW_EVENT_ID,
    group_id: state.groupId ?? state.group?.id ?? '',
    batch_id: null,
    // A preview has no author: the reducer reads the author only to group an import batch.
    author_kind: 'system',
    author_member_id: null,
    device_id: '',
    seq: null,
    entity_version: record.version + 1,
    conflict: false,
  };
  // The draft copies what it writes, so `state` stays as it is and the draft is dropped.
  const draft = new Draft(state);
  applyResolved(draft, applied);
  const after = getRecord(draft, type, target.entity_id);
  if (after === undefined) {
    throw new ProjectionError('UNKNOWN_ENTITY', `${type} ${target.entity_id} not found`);
  }
  return {
    event,
    preview: {
      entityType: type,
      entityId: target.entity_id,
      targetEventId: target.id,
      targetVersion: revision.record.version,
      before: record,
      after,
      changes: fieldChanges(record, after),
      balanceEffect: balanceEffect(type, record, after),
    },
  };
}

/**
 * The event to roll back to for a one-step undo of the current version: the newest earlier
 * direct version with other content. It undoes a delete (the version before it), an edit, or
 * a conflicting change ("Restore other version", D07). Null when there is none.
 */
export function undoTarget(state: ProjectionState, entityId: string): RollbackTarget | null {
  const revisions = revisionsOf(state, entityId);
  const latest = revisions[revisions.length - 1];
  if (latest === undefined) return null;
  const type = findEntityType(state, entityId);
  if (type === undefined || !isRollbackType(type)) return null;
  const now = recordContent(latest.record);
  for (let i = revisions.length - 2; i >= 0; i--) {
    const r = at(revisions, i);
    if (r.direct && !sameValue(recordContent(r.record), now)) {
      return { id: r.record.lastEventId, entity_type: type, entity_id: entityId };
    }
  }
  return null;
}
