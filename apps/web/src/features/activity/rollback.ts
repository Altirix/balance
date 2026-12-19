import {
  applyPending,
  computeBalances,
  entitiesEditedAfterBatch,
  getRecord,
  liveRefunds,
  planRollback,
  undoTarget,
  type BatchRecord,
  type EntityRecord,
  type FieldChange,
  type ProjectionState,
  type RollbackPlan,
  type RollbackTarget,
  type Revision,
} from '@balance/core';
import { ClientEvent, MemberPeriod, newId, type EntityType } from '@balance/schema';
import { z } from 'zod/mini';
import { getDb, type BalanceDb } from '../../db/store';
import { dateInZone, buildEnvelope, type EventAuthor } from '../../group/events';
import { appendToOutbox, refreshPendingCount } from '../../sync/outbox';
import { queueEvent, type Who } from '../../group/queue';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { formatAmount } from '../expenses/format';
import { memberName } from '../expenses/members';
import { formatSigned } from '../currency/format';
import type { RemovableType } from './types';
import {
  STATUS_FLAGS,
  categoryName,
  dataOf,
  date as shortDate,
  entityTypeFrom,
  isData,
  entityLabel,
  fieldLabel,
  periodsText,
  showValue,
  type LineContext,
} from './lines';

const u = t.activity.undo;
const MemberPeriods = z.array(MemberPeriod);
const none = t.common.none;

/** One row of the before and after table. */
export interface ChangeRow {
  label: string;
  now: string;
  after: string;
}

/** One line of "Balances after undo". */
interface EffectRow {
  memberId: string;
  name: string;
  /** Signed money, "+£10.00". */
  amount: string;
  text: string;
}

/** A rollback that the member can confirm: the plan plus the words for the confirm step. */
export interface PreparedRollback {
  /** ID of the event that Confirm sends. The preview was made with it. */
  eventId: string;
  plan: RollbackPlan;
  /** Name of the entity, for the sentence. */
  name: string;
  /** Date of the version that comes back, in the group time zone, "3 May". */
  versionDate: string;
  rows: ChangeRow[];
  effects: EffectRow[];
}

type Data = Record<string, unknown>;

/** What a field's words need: the record's currency, the other version, and which side. */
interface FieldEnv {
  ctx: LineContext;
  currency: string;
  baseCurrency: string;
  otherData: Data;
  side: 'now' | 'after';
}

/** How the before and after table names and words one field. */
interface RollbackField {
  /** Default: the field label of the diff lines. */
  label?: string;
  /** Default: the plain value rules, or "current details" for a structure. */
  text?: (value: unknown, env: FieldEnv) => string;
}

/** Money of a shares or payers list: "Ana £10.00, Ben £10.00". */
function moneyList(value: unknown, env: FieldEnv): string {
  const lines = Array.isArray(value) ? value.filter(isMoneyLine) : [];
  if (lines.length === 0) return none;
  return lines
    .map((l) => `${memberName(env.ctx.state, l.member_id)} ${formatAmount(l.amount, env.currency)}`)
    .join(', ');
}

/** A line of a shares or payers list. */
const isMoneyLine = (x: unknown): x is { member_id: string; amount: number } =>
  isData(x) && typeof x.member_id === 'string' && typeof x.amount === 'number';

const METHODS: Readonly<Record<string, string>> = t.expenses.methods;

/** The split method of a `split` value, or undefined when it has none this version knows. */
function methodOf(split: unknown): string | undefined {
  const method = isData(split) ? split.method : undefined;
  return typeof method === 'string' && Object.hasOwn(METHODS, method) ? method : undefined;
}

/** The method, or "same method" words when both versions use it. */
function splitText(value: unknown, env: FieldEnv): string {
  const method = methodOf(value);
  const name = method === undefined ? undefined : METHODS[method];
  if (method === undefined || name === undefined) return none;
  if (methodOf(env.otherData.split) !== method) return name;
  return env.side === 'now' ? u.sameMethodNow(name) : u.sameMethodAfter(name);
}

const count =
  (words: (n: number) => string) =>
  (value: unknown): string =>
    Array.isArray(value) ? words(value.length) : none;

const category = (value: unknown, env: FieldEnv) =>
  typeof value === 'string' ? categoryName(env.ctx, value) : none;

const STATUS_WORDS = {
  deleted: t.common.deleted,
  archived: t.common.archived,
  paused: t.common.paused,
};

/** A status flag: its state when set, active when not. */
const statusFields = Object.fromEntries(
  Object.entries(STATUS_FLAGS).map(([flag, state]) => [
    flag,
    {
      label: t.common.status,
      text: (v: unknown) => (v === true ? STATUS_WORDS[state] : t.common.active),
    },
  ]),
);

/** Fields that need more than a plain label and value. */
const ROLLBACK_FIELDS: Record<string, RollbackField> = {
  ...statusFields,
  amount: { text: (v, env) => (typeof v === 'number' ? formatAmount(v, env.currency) : none) },
  base_amount: {
    text: (v, env) => (typeof v === 'number' ? formatAmount(v, env.baseCurrency) : none),
  },
  payers: { label: t.common.paidBy, text: moneyList },
  shares: { label: t.common.shares, text: moneyList },
  split: { label: t.common.split, text: splitText },
  items: { label: t.common.receiptItems, text: count(u.itemCount) },
  payment_handles: { label: u.handles, text: count(u.handleCount) },
  periods: {
    label: t.activity.diff.labels.periods,
    text: (v, env) => {
      const periods = MemberPeriods.safeParse(v);
      return periods.success ? periodsText(env.ctx, periods.data) : none;
    },
  },
  category_id: { text: category },
  parent_id: { text: category },
  preset_id: { text: (v) => (v === null || v === undefined ? none : t.activity.diff.presetSet) },
  archiveReason: { label: u.archiveReason },
  resumeFrom: {
    label: u.resumeFrom,
    text: (v, env) => (typeof v === 'string' ? shortDate(env.ctx, v) : none),
  },
};

const fieldOf = (field: string): RollbackField =>
  (Object.hasOwn(ROLLBACK_FIELDS, field) ? ROLLBACK_FIELDS[field] : undefined) ?? {};

/** Words for one changed field. `side` picks the record whose context (currency) applies. */
function fieldText(
  change: FieldChange,
  record: EntityRecord,
  other: EntityRecord,
  ctx: LineContext,
  side: 'now' | 'after',
): string {
  const data = dataOf(record);
  const value = side === 'now' ? change.before : change.after;
  // A budget has no currency field: its amount is in the group currency.
  const groupCurrency = ctx.state.group?.data.base_currency;
  const currency = typeof data.currency === 'string' ? data.currency : (groupCurrency ?? 'GBP');
  const text = fieldOf(change.field).text;
  if (text !== undefined) {
    const baseCurrency = groupCurrency ?? currency;
    return text(value, { ctx, currency, baseCurrency, otherData: dataOf(other), side });
  }
  const plain = showValue(change.field, value, data, ctx);
  if (plain !== null) return plain;
  return side === 'now' ? u.detailsNow : u.detailsAfter;
}

/**
 * Rows for changed fields of one entity: `now` from `before`, `after` from `after`. Also used by
 * the conflict notice, which shows the value now and the value of the other version (D07).
 */
export function fieldRows(
  before: EntityRecord,
  after: EntityRecord,
  changes: readonly FieldChange[],
  ctx: LineContext,
): ChangeRow[] {
  // In the base currency, the base amount repeats the amount: one row is enough.
  const base = ctx.state.group?.data.base_currency;
  const repeats = (field: string) =>
    field === 'base_amount' &&
    changes.some((c) => c.field === 'amount') &&
    dataOf(after).currency === base &&
    dataOf(before).currency === base;
  return changes
    .filter((c) => !repeats(c.field))
    .map((c) => ({
      label: fieldOf(c.field).label ?? fieldLabel(c.field),
      now: fieldText(c, before, after, ctx, 'now'),
      after: fieldText(c, after, before, ctx, 'after'),
    }));
}

/** "Ana: +£10.00" for each member whose balance changes. */
function effectRows(state: ProjectionState, changes: Iterable<[string, number]>): EffectRow[] {
  const base = state.group?.data.base_currency ?? 'GBP';
  return [...changes]
    .filter(([, minor]) => minor !== 0)
    .map(([memberId, minor]) => {
      const name = memberName(state, memberId);
      const amount = formatSigned(minor, base);
      return { memberId, name, amount, text: u.balanceLine(name, amount) };
    });
}

/** How each member's balance moves from `before` to `after`, in base minor units. */
function balanceChanges(before: ProjectionState, after: ProjectionState): [string, number][] {
  const next = computeBalances(after);
  return [...computeBalances(before)].map(([memberId, was]) => [
    memberId,
    (next.get(memberId) ?? 0) - was,
  ]);
}

/**
 * Plans the rollback to `target` on the optimistic state (confirmed plus pending) and words it
 * for the confirm step. Null when the core refuses it (the state changed since the feed was built).
 */
export function prepareRollback(
  state: ProjectionState,
  target: RollbackTarget,
  timeZone: string,
  versionAt: string | null = null,
): PreparedRollback | null {
  const eventId = newId();
  let plan: RollbackPlan;
  try {
    plan = planRollback(state, target, { eventId });
  } catch {
    return null;
  }
  const ctx: LineContext = { state, today: dateInZone(timeZone) };
  const { entityType, before, after, changes, balanceEffect } = plan.preview;
  const name =
    entityLabel<EntityType>(entityType, after, ctx) ||
    entityLabel<EntityType>(entityType, before, ctx) ||
    t.common.anItem;
  const day = versionAt === null ? null : dateInZone(timeZone, new Date(versionAt));
  return {
    eventId,
    plan,
    name,
    versionDate: day === null ? '' : formatShortDate(day, ctx.today),
    rows: fieldRows(before, after, changes, ctx),
    effects: effectRows(state, balanceEffect),
  };
}

/** Prepares "Restore other version" for a conflict: the one-step undo of the entity. */
export function prepareRestoreOther(
  state: ProjectionState,
  entityId: string,
  timeZone: string,
): PreparedRollback | null {
  const target = undoTarget(state, entityId);
  return target === null ? null : prepareRollback(state, target, timeZone, null);
}

/** The parts of an undo event that the envelope does not give. */
interface UndoBody {
  id: string;
  entity_id: string;
  base_version: number;
  type: string;
  entity_type: string;
  payload: unknown;
}

/** An undo event by `author`, or by a stand-in member for a preview. */
function undoEvent(author: EventAuthor, body: UndoBody): ClientEvent {
  const envelope = buildEnvelope(author, body.entity_id, body.base_version);
  return ClientEvent.parse({ ...envelope, ...body });
}

/** Puts an undo in the outbox. Works offline; the event must fit the current state first. */
function sendUndo(who: Who, body: UndoBody, db: BalanceDb): Promise<ClientEvent> {
  return queueEvent(
    who,
    (deviceId) => undoEvent({ groupId: who.groupId, deviceId, authorMemberId: who.memberId }, body),
    db,
  );
}

/** Puts the planned `entity.rolled_back` in the outbox. */
export function submitRollback(
  who: Who,
  prepared: PreparedRollback,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  return sendUndo(who, { ...prepared.plan.event, id: prepared.eventId }, db);
}

/** What "Undo import" shows before it asks: counts, edited items, and the new balances. */
export interface PreparedBatchRollback {
  /** ID of the event that Confirm sends. The preview was made with it. */
  eventId: string;
  batchId: string;
  /** Version of the batch record: the `base_version` of the event. */
  version: number;
  /** True for a backup restore: the undo also brings back what the restore replaced. */
  restore: boolean;
  expenses: number;
  payments: number;
  /** Members that the import added. They are archived, never deleted (D14). */
  members: number;
  /** Expenses and payments of the group that the undo brings back (a backup restore). */
  backExpenses: number;
  backPayments: number;
  /** The rollbacks after `batch.rolled_back`, in the order they are sent. */
  steps: UndoBody[];
  /** Names of items that were edited after the import. They are removed too. */
  edited: string[];
  effects: EffectRow[];
}

const batchUndoBody = (eventId: string, batchId: string, version: number): UndoBody => ({
  id: eventId,
  entity_id: batchId,
  base_version: version,
  type: 'batch.rolled_back',
  entity_type: 'batch',
  payload: { target_batch_id: batchId },
});

/** Where an entity stood before a backup restore first changed it. */
interface Touched {
  entityId: string;
  entityType: EntityType;
  /** Version that the restore's first event on this entity replaced, or null when it made it. */
  earlier: Revision | null;
  /** Position of that first event in the commit's list: undo goes in reverse. */
  order: number;
}

/**
 * The group's own entities that a backup restore changed outside its batch (`replaced` of the
 * commit), with the version each had before. Entities the batch created are left out: the
 * `batch.rolled_back` retires them.
 */
function touchedByRestore(state: ProjectionState, batch: BatchRecord): Touched[] {
  const replaced = batch.data?.replaced ?? [];
  const order = new Map<string, number>(replaced.map((id, i) => [id, i]));
  const own = new Set(batch.entities.map((ref) => ref.id));
  const touched: Touched[] = [];
  for (const [entityId, revisions] of Object.entries(state.history)) {
    if (own.has(entityId)) continue;
    const first = revisions.findIndex((r) => order.has(r.record.lastEventId));
    const at = revisions[first];
    const entityType = entityTypeFrom(at?.eventType.split('.')[0] ?? '');
    if (at === undefined || entityType === null) continue;
    const earlier = revisions.slice(0, first).findLast((r) => r.direct) ?? null;
    touched.push({
      entityId,
      entityType,
      earlier,
      order: order.get(at.record.lastEventId) ?? first,
    });
  }
  return touched.sort((a, b) => b.order - a.order);
}

/** The undo of one touched entity on `state`: a rollback, a cleared budget, or nothing. */
function undoTouched(state: ProjectionState, t: Touched): UndoBody | null {
  const id = newId();
  if (t.earlier !== null) {
    const target: RollbackTarget = {
      id: t.earlier.record.lastEventId,
      entity_type: t.entityType,
      entity_id: t.entityId,
    };
    try {
      return { ...planRollback(state, target, { eventId: id }).event, id };
    } catch {
      return null; // Already back as it was, or changed so that it can no longer go back.
    }
  }
  const budget = t.entityType === 'budget' ? state.budgets[t.entityId] : undefined;
  if (budget === undefined || budget.cleared) return null;
  return {
    id,
    entity_id: t.entityId,
    base_version: budget.version,
    type: 'budget.cleared',
    entity_type: 'budget',
    payload: {},
  };
}

/**
 * Plans `batch.rolled_back` for one import on the optimistic state (confirmed plus pending), and
 * words it for the confirm step. For a backup restore, the rollbacks that bring back the group's
 * own data follow, each planned on the state the earlier ones leave. Null when the batch is
 * unknown or already rolled back. The balance effect is the difference of the balances before
 * and after every planned event.
 */
export function prepareBatchRollback(
  state: ProjectionState,
  batchId: string,
  timeZone: string,
): PreparedBatchRollback | null {
  const batch = state.batches[batchId];
  if (batch === undefined || batch.rolledBack || state.groupId === null) return null;
  const eventId = newId();
  const author = { groupId: state.groupId, deviceId: 'preview-device', authorMemberId: newId() };
  let view = applyPending(state, [
    undoEvent(author, batchUndoBody(eventId, batchId, batch.version)),
  ]);
  if (view.failed.length > 0) return null;
  const steps: UndoBody[] = [];
  for (const touched of touchedByRestore(state, batch)) {
    const body = undoTouched(view.state, touched);
    if (body === null) continue;
    const next = applyPending(view.state, [undoEvent(author, body)]);
    if (next.failed.length > 0) continue;
    steps.push(body);
    view = next;
  }
  const ctx: LineContext = { state, today: dateInZone(timeZone) };
  const edited = entitiesEditedAfterBatch(state, batchId).map((ref) => {
    const record = getRecord(state, ref.type, ref.id);
    const label = record === undefined ? '' : entityLabel(ref.type, record, ctx);
    return label || t.common.anItem;
  });
  const changes = balanceChanges(state, view.state);
  const countOf = (type: string) => batch.entities.filter((ref) => ref.type === type).length;
  const backOf = (type: string) => steps.filter((step) => step.entity_type === type).length;
  return {
    eventId,
    batchId,
    version: batch.version,
    restore: batch.data?.source === 'backup',
    expenses: countOf('expense'),
    payments: countOf('settlement'),
    members: countOf('member'),
    backExpenses: backOf('expense'),
    backPayments: backOf('settlement'),
    steps,
    edited,
    effects: effectRows(state, changes),
  };
}

/** The events of a batch undo by `author`: `batch.rolled_back`, then the restore's rollbacks. */
export function batchRollbackEvents(
  author: EventAuthor,
  prepared: PreparedBatchRollback,
): ClientEvent[] {
  return [
    batchUndoBody(prepared.eventId, prepared.batchId, prepared.version),
    ...prepared.steps,
  ].map((body) => undoEvent(author, body));
}

/** Puts `batch.rolled_back` in the outbox, then the rollbacks of a backup restore. */
export async function submitBatchRollback(
  who: Who,
  prepared: PreparedBatchRollback,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  const sent = await sendUndo(
    who,
    batchUndoBody(prepared.eventId, prepared.batchId, prepared.version),
    db,
  );
  if (prepared.steps.length > 0) {
    const author = { groupId: who.groupId, deviceId: sent.device_id, authorMemberId: who.memberId };
    await appendToOutbox(db, who.groupId, batchRollbackEvents(author, prepared).slice(1));
    await refreshPendingCount(db);
  }
  return sent;
}

/** The undo of a change that made an item: it deletes the item (an expense with its refunds). */
export interface PreparedRemoval {
  entityType: RemovableType;
  /** Name of the item, for the sentence. */
  name: string;
  /** Live refunds of an expense that go with it. */
  refunds: number;
  /** The deletes, in the order they are sent: refunds first (I29). */
  steps: UndoBody[];
  effects: EffectRow[];
}

const deleteBody = (type: RemovableType, record: EntityRecord): UndoBody => ({
  id: newId(),
  entity_id: record.id,
  base_version: record.version,
  type: `${type}.deleted`,
  entity_type: type,
  payload: {},
});

/**
 * Plans the delete of a new expense, payment or recurring bill on the optimistic state, with the
 * balances after. Null when the item is gone or the delete no longer fits the group.
 */
export function prepareRemoval(
  state: ProjectionState,
  entityType: RemovableType,
  entityId: string,
  timeZone: string,
): PreparedRemoval | null {
  const record = getRecord(state, entityType, entityId);
  if (record === undefined || record.deleted || state.groupId === null) return null;
  const refunds = entityType === 'expense' ? liveRefunds(state, entityId) : [];
  const steps = [...refunds, record].map((r) => deleteBody(entityType, r));
  const author = { groupId: state.groupId, deviceId: 'preview-device', authorMemberId: newId() };
  const view = applyPending(
    state,
    steps.map((body) => undoEvent(author, body)),
  );
  if (view.failed.length > 0) return null;
  const ctx: LineContext = { state, today: dateInZone(timeZone) };
  return {
    entityType,
    name: entityLabel(entityType, record, ctx) || t.common.anItem,
    refunds: refunds.length,
    steps,
    effects: effectRows(state, balanceChanges(state, view.state)),
  };
}

/** Puts the planned deletes in the outbox. Works offline. */
export async function submitRemoval(
  who: Who,
  prepared: PreparedRemoval,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  const [first, ...rest] = prepared.steps;
  if (first === undefined) throw new Error('Nothing to delete');
  const sent = await sendUndo(who, first, db);
  if (rest.length > 0) {
    const author = { groupId: who.groupId, deviceId: sent.device_id, authorMemberId: who.memberId };
    await appendToOutbox(
      db,
      who.groupId,
      rest.map((body) => undoEvent(author, body)),
    );
    await refreshPendingCount(db);
  }
  return sent;
}
