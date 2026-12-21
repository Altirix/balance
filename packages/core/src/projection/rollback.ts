import {
  NON_ROLLBACK_ENTITY_TYPES,
  EventId,
  MAX_YEAR,
  type EntityRolledBackPayload,
  type EntityType,
  type RollbackEntityType,
} from '@balance/schema';
import { toBalances, type Balances } from '../balance';
import { isUpcoming } from '../counted';
import { at, isRecord, ownEntry } from '../lookup';
import { refundLinkViolations } from '../refund/rules';
import { applyResolved, findRollbackTarget } from './apply';
import { Draft } from './draft';
import { categoryParentProblem } from './invariants';
import { ProjectionError } from './errors';
import {
  findEntityType,
  getRecord,
  type AppliedEvent,
  type EntityRecord,
  type EntityRef,
  type ExpenseRecord,
  type ProjectionState,
  type RecordMeta,
  type Revision,
} from './state';

/** A valid UUIDv7 that no client makes (the random part is zero), for a preview's record. */
const ROLLBACK_PREVIEW_EVENT_ID = '00000000-0000-7000-8000-000000000000';

/** The event to roll back to: a confirmed or pending event of the activity log. */
export interface RollbackTarget {
  readonly id: string;
  readonly entity_type: EntityType;
  readonly entity_id: string;
}

/**
 * Why a target cannot be rolled back to; the UI hides or disables the action.
 * - `NOT_ROLLBACKABLE`: a `batch`, which has `batch.rolled_back`.
 * - `TARGET_NOT_FOUND`: the event made no direct version of this entity in this state (I16).
 * - `NO_CHANGE`: the entity already has the content of the target version.
 * - `REFUND_RULES`: the target version of an expense breaks the refund rules (I29) now.
 * - `CATEGORY_RULES`: the target version of a category breaks the sub-category rules (I27) now,
 *   e.g. it names a parent while the category has sub-categories of its own.
 */
export type RollbackBlockReason =
  | 'NOT_ROLLBACKABLE'
  | 'UNKNOWN_ENTITY'
  | 'TARGET_NOT_FOUND'
  | 'NO_CHANGE'
  | 'REFUND_RULES'
  | 'CATEGORY_RULES';

/** Body of the `entity.rolled_back` event to send. The outbox adds the envelope. */
export interface RollbackEventBody {
  readonly type: 'entity.rolled_back';
  readonly entity_type: RollbackEntityType;
  readonly entity_id: string;
  /** Current version (D07: a later change makes a conflict). */
  readonly base_version: number;
  readonly payload: EntityRolledBackPayload;
}

/** One payload or status field that the rollback changes. */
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
  readonly targetVersion: number;
  readonly before: EntityRecord;
  /** The record as the projection will hold it. */
  readonly after: EntityRecord;
  /** Payload fields first (in payload order), then status fields. */
  readonly changes: readonly FieldChange[];
  /** Change of each member balance that changes, in base minor units, by member ID. */
  readonly balanceEffect: Balances;
}

export interface RollbackPlan {
  readonly event: RollbackEventBody;
  readonly preview: RollbackPreview;
}

export interface RollbackPlanOptions {
  /** ID of the event the caller will send, so the preview record matches exactly. */
  readonly eventId?: string;
  /** Local date of today: the balance effect leaves out an expense still upcoming. */
  readonly today?: string;
}

const NON_ROLLBACK: ReadonlySet<EntityType> = new Set<EntityType>(NON_ROLLBACK_ENTITY_TYPES);

function isRollbackType(type: EntityType): type is RollbackEntityType {
  return !NON_ROLLBACK.has(type);
}

/** With no `today` given, no expense is upcoming. */
const LAST_DAY = `${MAX_YEAR}-12-31`;

/** Equality of plain JSON values. */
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

/** The parent a category version names, if any. */
function parentOf(record: EntityRecord): string | undefined {
  const parent = fieldsOf(record.data)['parent_id'];
  // Stryker disable next-line ConditionalExpression: a stored parent_id is a string or absent, so the check only narrows the type.
  return typeof parent === 'string' ? parent : undefined;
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
  // Only a category version names a parent.
  if (categoryParentProblem(state, target.entity_id, parentOf(revision.record)) !== null) {
    return { ok: false, reason: 'CATEGORY_RULES' };
  }
  return { ok: true, type, record, revision };
}

/** Why rolling back to `target` is not possible, or null. Amortised O(1) per log entry. */
export function rollbackBlockReason(
  state: ProjectionState,
  target: RollbackTarget,
): RollbackBlockReason | null {
  const found = locate(state, target);
  return found.ok ? null : found.reason;
}

/** How the balances of `after` differ from `before` through entity `id` (section 5.1). */
function balanceEffect(
  before: ProjectionState,
  after: ProjectionState,
  id: string,
  today: string,
): Balances {
  const totals = new Map<string, bigint>();
  const add = (member: string, amount: number, sign: bigint) =>
    totals.set(member, (totals.get(member) ?? 0n) + sign * BigInt(amount));
  for (const [state, sign] of [
    [after, 1n],
    [before, -1n],
  ] as const) {
    const expense = ownEntry(state.expenses, id);
    if (expense !== undefined && !expense.deleted && !isUpcoming(state, expense, today)) {
      for (const p of expense.data.payers) add(p.member_id, p.base_amount, sign);
      for (const s of expense.data.shares) add(s.member_id, s.base_amount, -sign);
    }
    const settlement = ownEntry(state.settlements, id);
    if (settlement !== undefined && !settlement.deleted) {
      const { from_member_id, to_member_id, base_amount } = settlement.data;
      add(from_member_id, base_amount, sign);
      add(to_member_id, base_amount, -sign);
    }
  }
  for (const [member, value] of totals) if (value === 0n) totals.delete(member);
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
 * Builds the `entity.rolled_back` event that restores the version `target` made (D05), with a
 * preview from the real reducer on a private draft. Works on an optimistic state too. Throws
 * `ROLLBACK_TARGET_INVALID` with the `RollbackBlockReason` when there is one.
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
    author_kind: 'system',
    author_member_id: null,
    device_id: '',
    seq: null,
    entity_version: record.version + 1,
    conflict: false,
  };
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
      balanceEffect: balanceEffect(state, draft, target.entity_id, options.today ?? LAST_DAY),
    },
  };
}

/**
 * The target of a one-step undo: the newest earlier direct version with other content. Undoes a
 * delete, an edit, or a conflicting change ("Restore other version", D07).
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

export function revisionsOf(state: ProjectionState, entityId: string): readonly Revision[] {
  return ownEntry(state.history, entityId) ?? [];
}

const META_KEYS = [
  'id',
  'version',
  'lastSeq',
  'lastEventId',
  'conflict',
  'batchId',
] as const satisfies readonly (keyof RecordMeta)[];

/** Record without the meta fields: what a rollback restores and what a diff compares. */
export function recordContent(record: EntityRecord): Omit<EntityRecord, keyof RecordMeta> {
  const content = { ...record };
  for (const key of META_KEYS) Reflect.deleteProperty(content, key);
  return content;
}

/** Entities of a batch that changed after the commit, to list before a rollback. */
export function entitiesEditedAfterBatch(state: ProjectionState, batchId: string): EntityRef[] {
  const batch = ownEntry(state.batches, batchId);
  if (batch === undefined) return [];
  const committed = batch.committedSeq;
  const isAfter = (seq: number | null) => seq === null || (committed !== null && seq > committed);
  return batch.entities.filter((ref) =>
    revisionsOf(state, ref.id).some((r) => r.direct && isAfter(r.record.lastSeq)),
  );
}
