import {
  applyPending,
  rollbackBlockReason,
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
export interface EffectRow {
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
  if (field === 'deleted' || field === 'removed') {
    return value === true ? u.statusDeleted : u.statusActive;
  }
  if (field === 'archived') return value === true ? u.statusArchived : u.statusActive;
  if (field === 'paused') return value === true ? u.statusPaused : u.statusActive;
  return String(value ?? t.activity.facts.none);
}

const STATUS_FIELDS: ReadonlySet<string> = new Set(['deleted', 'removed', 'archived', 'paused']);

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
  const otherData = recordData(other);
  const currency = typeof data.currency === 'string' ? data.currency : 'GBP';
  const baseCurrency = ctx.state.group?.data.base_currency ?? currency;
  const none = t.activity.facts.none;
  switch (field) {
    case 'amount':
      return typeof value === 'number' ? formatAmount(value, currency) : none;
    case 'base_amount':
      return typeof value === 'number' ? formatAmount(value, baseCurrency) : none;
    case 'payers':
      return Array.isArray(value)
        ? lineList(ctx, value as { member_id: string; amount: number }[], currency)
        : none;
    case 'shares':
      return Array.isArray(value)
        ? lineList(ctx, value as { member_id: string; amount: number }[], currency)
        : none;
    case 'split': {
      const method = (value as { method?: keyof typeof t.expenses.methods } | undefined)?.method;
      if (method === undefined) return none;
      const same = (otherData.split as { method?: string } | undefined)?.method === method;
      if (!same) return t.expenses.methods[method];
      return side === 'now'
        ? u.sameMethodNow(t.expenses.methods[method])
        : u.sameMethodAfter(t.expenses.methods[method]);
    }
    case 'items':
      return Array.isArray(value) ? u.itemCount(value.length) : none;
    case 'payment_handles':
      return Array.isArray(value) ? u.handleCount(value.length) : none;
    case 'periods':
      return Array.isArray(value)
        ? periodsText(ctx, value as Parameters<typeof periodsText>[1])
        : none;
    case 'category_id':
      return typeof value === 'string' ? categoryName(ctx, value) : none;
    case 'preset_id':
      return value === null || value === undefined ? none : t.activity.diff.presetSet;
    case 'resumeFrom':
      return typeof value === 'string' ? shortDate(ctx, value) : none;
    default:
      break;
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
export function changeRows(plan: RollbackPlan, ctx: LineContext): ChangeRow[] {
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
export function effectRows(plan: RollbackPlan, ctx: LineContext): EffectRow[] {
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

/** True when "Restore other version" is possible for the entity. */
export function canRestoreOther(state: ProjectionState, entityId: string): boolean {
  const target = undoTarget(state, entityId);
  return target !== null && rollbackBlockReason(state, target) === null;
}

export class RollbackSaveError extends Error {}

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
