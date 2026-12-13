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
  categoryName,
  date as shortDate,
  entityLabel,
  fieldLabel,
  periodsText,
  showValue,
  type LineContext,
} from './lines';

const u = t.activity.undo;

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

function recordData(record: EntityRecord): Data {
  return ((record as unknown as { data?: Data }).data ?? {}) as Data;
}

function statusText(field: string, value: unknown): string {
  if (field === 'deleted' || field === 'removed' || field === 'cleared') {
    return value === true ? u.statusDeleted : u.statusActive;
  }
  if (field === 'archived') return value === true ? u.statusArchived : u.statusActive;
  if (field === 'paused') return value === true ? u.statusPaused : u.statusActive;
  return String(value ?? t.activity.facts.none);
}

const STATUS_FIELDS: ReadonlySet<string> = new Set([
  'deleted',
  'removed',
  'archived',
  'paused',
  'cleared',
]);

/** Money of a shares or payers list: "Ana £10.00, Ben £10.00". */
function lineList(
  ctx: LineContext,
  lines: readonly { member_id: string; amount: number }[],
  currency: string,
): string {
  if (lines.length === 0) return t.activity.facts.none;
  return lines
    .map((l) => `${memberName(ctx.state, l.member_id)} ${formatAmount(l.amount, currency)}`)
    .join(', ');
}

/** What a field's words need: the record's currency, the other version, and which side. */
interface FieldEnv {
  ctx: LineContext;
  currency: string;
  baseCurrency: string;
  otherData: Record<string, unknown>;
  side: 'now' | 'after';
}

type MoneyLines = { member_id: string; amount: number }[];

const none = (): string => t.activity.facts.none;

/** The method, or "same method" words when both versions use it. */
function splitText(value: unknown, env: FieldEnv): string {
  const method = (value as { method?: keyof typeof t.expenses.methods } | undefined)?.method;
  if (method === undefined) return none();
  const same = (env.otherData.split as { method?: string } | undefined)?.method === method;
  const name = t.expenses.methods[method];
  if (!same) return name;
  return env.side === 'now' ? u.sameMethodNow(name) : u.sameMethodAfter(name);
}

/** Words for the fields that need more than a plain value. */
const FIELD_TEXT: Record<string, (value: unknown, env: FieldEnv) => string> = {
  amount: (v, env) => (typeof v === 'number' ? formatAmount(v, env.currency) : none()),
  base_amount: (v, env) => (typeof v === 'number' ? formatAmount(v, env.baseCurrency) : none()),
  payers: (v, env) =>
    Array.isArray(v) ? lineList(env.ctx, v as MoneyLines, env.currency) : none(),
  shares: (v, env) =>
    Array.isArray(v) ? lineList(env.ctx, v as MoneyLines, env.currency) : none(),
  split: splitText,
  items: (v) => (Array.isArray(v) ? u.itemCount(v.length) : none()),
  payment_handles: (v) => (Array.isArray(v) ? u.handleCount(v.length) : none()),
  periods: (v, env) =>
    Array.isArray(v) ? periodsText(env.ctx, v as Parameters<typeof periodsText>[1]) : none(),
  category_id: (v, env) => (typeof v === 'string' ? categoryName(env.ctx, v) : none()),
  parent_id: (v, env) => (typeof v === 'string' ? categoryName(env.ctx, v) : none()),
  preset_id: (v) => (v === null || v === undefined ? none() : t.activity.diff.presetSet),
  resumeFrom: (v, env) => (typeof v === 'string' ? shortDate(env.ctx, v) : none()),
};

/** Words for one changed field. `side` picks the record whose context (currency) applies. */
function fieldText(
  field: string,
  value: unknown,
  record: EntityRecord,
  other: EntityRecord,
  ctx: LineContext,
  side: 'now' | 'after',
): string {
  const data = recordData(record);
  // A budget has no currency field: its amount is in the group currency.
  const groupCurrency = ctx.state.group?.data.base_currency;
  const currency = typeof data.currency === 'string' ? data.currency : (groupCurrency ?? 'GBP');
  const special = Object.hasOwn(FIELD_TEXT, field) ? FIELD_TEXT[field] : undefined;
  if (special !== undefined) {
    const env: FieldEnv = {
      ctx,
      currency,
      baseCurrency: groupCurrency ?? currency,
      otherData: recordData(other),
      side,
    };
    return special(value, env);
  }
  if (STATUS_FIELDS.has(field)) return statusText(field, value);
  const plain = showValue(field, value, data, ctx);
  if (plain !== null) return plain;
  return side === 'now' ? u.detailsNow : u.detailsAfter;
}

function labelOfField(field: string): string {
  if (STATUS_FIELDS.has(field)) return u.status;
  switch (field) {
    case 'payers':
      return t.activity.diff.labels.paidBy;
    case 'shares':
      return u.shares;
    case 'split':
      return t.activity.diff.labels.split;
    case 'items':
      return u.items;
    case 'payment_handles':
      return u.handles;
    case 'periods':
      return t.activity.diff.labels.periods;
    case 'archiveReason':
      return u.archiveReason;
    case 'resumeFrom':
      return u.resumeFrom;
    default:
      return fieldLabel(field);
  }
}

/** The before and after table of a preview, with human labels and money formatting. */
function changeRows(plan: RollbackPlan, ctx: LineContext): ChangeRow[] {
  const { before, after, changes } = plan.preview;
  return fieldRows(before, after, changes, ctx);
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
    recordData(after).currency === base &&
    recordData(before).currency === base;
  return changes
    .filter((c) => !repeats(c.field))
    .map((c) => ({
      label: labelOfField(c.field),
      now: fieldText(c.field, c.before, before, after, ctx, 'now'),
      after: fieldText(c.field, c.after, after, before, ctx, 'after'),
    }));
}

/** "Ana: +£10.00" for each member whose balance changes. */
function effectRows(plan: RollbackPlan, ctx: LineContext): EffectRow[] {
  const base = ctx.state.group?.data.base_currency ?? 'GBP';
  return [...plan.preview.balanceEffect].map(([memberId, minor]) => {
    const name = memberName(ctx.state, memberId);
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
  const entityType = plan.preview.entityType;
  const name =
    entityLabel(entityType, plan.preview.after, ctx) ||
    entityLabel(entityType, plan.preview.before, ctx) ||
    t.activity.unknownEntity;
  const day = versionAt === null ? null : dateInZone(timeZone, new Date(versionAt));
  return {
    eventId,
    plan,
    name,
    versionDate: day === null ? '' : formatShortDate(day, ctx.today),
    rows: changeRows(plan, ctx),
    effects: effectRows(plan, ctx),
  };
}

/** Prepares "Restore other version" for a conflict: the one-step undo of the entity. */
export function prepareRestoreOther(
  state: ProjectionState,
  entityId: string,
  timeZone: string,
): PreparedRollback | null {
  const target = undoTarget(state, entityId);
  if (target === null) return null;
  return prepareRollback(state, target, timeZone, null);
}

class RollbackSaveError extends Error {}

/**
 * Wraps the planned body in an envelope with the shared builder and puts it in the outbox.
 * Works offline: it only writes to this device. The event applies on the current state first.
 */
export async function submitRollback(
  who: { groupId: string; memberId: string },
  prepared: PreparedRollback,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  const [state, deviceId] = await Promise.all([loadState(who.groupId, db), getDeviceId(db)]);
  const { event: body } = prepared.plan;
  const envelope = buildEnvelope(
    { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
    body.entity_id,
    body.base_version,
  );
  const event = ClientEvent.parse({
    ...envelope,
    id: prepared.eventId,
    type: body.type,
    entity_type: body.entity_type,
    payload: body.payload,
  });
  if (applyPending(state, [event]).failed.length > 0) {
    throw new RollbackSaveError('The undo does not fit the group state');
  }
  return saveEvent(event, db);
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
    id: eventId,
    group_id: state.groupId,
    entity_id: batchId,
    base_version: batch.version,
    author_kind: 'member',
    author_member_id: newId(),
    device_id: 'preview-device',
    batch_id: null,
    client_ts: new Date().toISOString(),
    schema_version: 1,
    type: 'batch.rolled_back',
    entity_type: 'batch',
    payload: { target_batch_id: batchId },
  });
  const view = applyPending(state, [probe]);
  if (view.failed.length > 0) return null;
  const ctx: LineContext = { state, today: dateInZone(timeZone) };
  const edited = entitiesEditedAfterBatch(state, batchId).map((ref) => {
    const record = getRecord(state, ref.type, ref.id);
    return (
      (record === undefined ? '' : entityLabel(ref.type, record, ctx)) || t.activity.unknownEntity
    );
  });
  const before = computeBalances(state);
  const after = computeBalances(view.state);
  const base = state.group?.data.base_currency ?? 'GBP';
  const effects: EffectRow[] = [];
  for (const [memberId, was] of before) {
    const change = (after.get(memberId) ?? 0) - was;
    if (change === 0) continue;
    const name = memberName(state, memberId);
    const amount = formatSigned(change, base);
    effects.push({ memberId, name, amount, text: u.balanceLine(name, amount) });
  }
  const count = (type: string) => batch.entities.filter((ref) => ref.type === type).length;
  return {
    eventId,
    batchId,
    version: batch.version,
    expenses: count('expense'),
    payments: count('settlement'),
    members: count('member'),
    edited,
    effects,
  };
}

/** Puts `batch.rolled_back` in the outbox. Works offline: it only writes to this device. */
export async function submitBatchRollback(
  who: { groupId: string; memberId: string },
  prepared: PreparedBatchRollback,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  const [state, deviceId] = await Promise.all([loadState(who.groupId, db), getDeviceId(db)]);
  const envelope = buildEnvelope(
    { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
    prepared.batchId,
    prepared.version,
  );
  const event = ClientEvent.parse({
    ...envelope,
    id: prepared.eventId,
    type: 'batch.rolled_back',
    entity_type: 'batch',
    payload: { target_batch_id: prepared.batchId },
  });
  if (applyPending(state, [event]).failed.length > 0) {
    throw new RollbackSaveError('The undo does not fit the group state');
  }
  return saveEvent(event, db);
}
