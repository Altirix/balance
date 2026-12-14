import {
  applyPending,
  computeBalances,
  entitiesEditedAfterBatch,
  getRecord,
  planRollback,
  undoTarget,
  type EntityRecord,
  type FieldChange,
  type ProjectionState,
  type RollbackPlan,
  type RollbackTarget,
} from '@balance/core';
import { ClientEvent, newId } from '@balance/schema';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb } from '../../db/schema';
import { dateInZone } from '../../group/events';
import { buildEnvelope } from '../../group/envelope';
import { loadState } from '../../group/local';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { formatAmount } from '../expenses/format';
import { memberName } from '../expenses/members';
import { saveEvent } from '../expenses/save';
import { formatSigned } from '../settlements/money';
import {
  STATUS_FLAGS,
  categoryName,
  date as shortDate,
  entityLabel,
  fieldLabel,
  periodsText,
  showValue,
  type LineContext,
} from './lines';

const u = t.activity.undo;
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

const dataOf = (record: EntityRecord): Data => (record as unknown as { data?: Data }).data ?? {};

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
  if (!Array.isArray(value) || value.length === 0) return none;
  const lines = value as { member_id: string; amount: number }[];
  return lines
    .map((l) => `${memberName(env.ctx.state, l.member_id)} ${formatAmount(l.amount, env.currency)}`)
    .join(', ');
}

/** The method, or "same method" words when both versions use it. */
function splitText(value: unknown, env: FieldEnv): string {
  const method = (value as { method?: keyof typeof t.expenses.methods } | undefined)?.method;
  if (method === undefined) return none;
  const name = t.expenses.methods[method];
  if ((env.otherData.split as { method?: string } | undefined)?.method !== method) return name;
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
    text: (v, env) =>
      Array.isArray(v) ? periodsText(env.ctx, v as Parameters<typeof periodsText>[1]) : none,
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
  Object.hasOwn(ROLLBACK_FIELDS, field) ? (ROLLBACK_FIELDS[field] as RollbackField) : {};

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
    entityLabel(entityType, after, ctx) || entityLabel(entityType, before, ctx) || t.common.anItem;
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

class RollbackSaveError extends Error {}

/** The parts of an undo event that the envelope does not give. */
interface UndoBody {
  id: string;
  entity_id: string;
  base_version: number;
  type: string;
  entity_type: string;
  payload: unknown;
}

/**
 * Wraps an undo event in an envelope with the shared builder and puts it in the outbox. Works
 * offline: it only writes to this device. The event applies on the current state first.
 */
async function sendUndo(
  who: { groupId: string; memberId: string },
  body: UndoBody,
  db: BalanceDb,
): Promise<ClientEvent> {
  const [state, deviceId] = await Promise.all([loadState(who.groupId, db), getDeviceId(db)]);
  const envelope = buildEnvelope(
    { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
    body.entity_id,
    body.base_version,
  );
  const event = ClientEvent.parse({
    ...envelope,
    id: body.id,
    type: body.type,
    entity_type: body.entity_type,
    payload: body.payload,
  });
  if (applyPending(state, [event]).failed.length > 0) {
    throw new RollbackSaveError('The undo does not fit the group state');
  }
  return saveEvent(event, db);
}

/** Puts the planned `entity.rolled_back` in the outbox. */
export function submitRollback(
  who: { groupId: string; memberId: string },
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
  expenses: number;
  payments: number;
  /** Members that the import added. They are archived, never deleted (D14). */
  members: number;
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

/**
 * Plans `batch.rolled_back` for one import on the optimistic state (confirmed plus pending), and
 * words it for the confirm step. Null when the batch is unknown or already rolled back. The
 * balance effect is the difference of the balances before and after the planned event.
 */
export function prepareBatchRollback(
  state: ProjectionState,
  batchId: string,
  timeZone: string,
): PreparedBatchRollback | null {
  const batch = state.batches[batchId];
  if (batch === undefined || batch.rolledBack || state.groupId === null) return null;
  const eventId = newId();
  const probe = ClientEvent.parse({
    ...batchUndoBody(eventId, batchId, batch.version),
    group_id: state.groupId,
    author_kind: 'member',
    author_member_id: newId(),
    device_id: 'preview-device',
    batch_id: null,
    client_ts: new Date().toISOString(),
    schema_version: 1,
  });
  const view = applyPending(state, [probe]);
  if (view.failed.length > 0) return null;
  const ctx: LineContext = { state, today: dateInZone(timeZone) };
  const edited = entitiesEditedAfterBatch(state, batchId).map((ref) => {
    const record = getRecord(state, ref.type, ref.id);
    const label = record === undefined ? '' : entityLabel(ref.type, record, ctx);
    return label || t.common.anItem;
  });
  const after = computeBalances(view.state);
  const changes = [...computeBalances(state)].map(([memberId, was]): [string, number] => [
    memberId,
    (after.get(memberId) ?? 0) - was,
  ]);
  const countOf = (type: string) => batch.entities.filter((ref) => ref.type === type).length;
  return {
    eventId,
    batchId,
    version: batch.version,
    expenses: countOf('expense'),
    payments: countOf('settlement'),
    members: countOf('member'),
    edited,
    effects: effectRows(state, changes),
  };
}

/** Puts `batch.rolled_back` in the outbox. */
export function submitBatchRollback(
  who: { groupId: string; memberId: string },
  prepared: PreparedBatchRollback,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  return sendUndo(who, batchUndoBody(prepared.eventId, prepared.batchId, prepared.version), db);
}
