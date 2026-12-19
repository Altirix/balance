import {
  isKnownTimeZone,
  isSeedCategory,
  type EntityType,
  type EventType,
  type MemberPeriod,
  type RecurringCreatedPayload,
  type SettlementCreatedPayload,
} from '@balance/schema';
import { isCurrencyCode } from '../../money/currency';
import { categoryParentProblem } from '../category-rules';
import { CONFIRMED_RATE_SOURCE } from '../constants';
import type { Draft } from '../draft';
import { ProjectionError, throwIfViolations, type InvariantViolation } from '../errors';
import {
  splitMemberIds,
  validateMemberPeriods,
  validateSettlementRate,
  validateSplitInvariants,
} from '../invariants';
import { createdMeta, getRecord, touchedMeta } from '../records';
import {
  occurrenceKey,
  type AppliedEvent,
  type AppliedEventOf,
  type CategoryRecord,
  type ProjectionState,
  type RecordByType,
  type RecordMeta,
  type SettlementRecord,
} from '../state';
import { baseCurrency, rejectDeleted, requireEntity, requireMembers } from './common';
import {
  assignItems,
  checkExpense,
  checkOccurrenceFree,
  checkRefundLinks,
  confirmExpenseRate,
} from './expense';
import { checkConfirmationRateDate, confirmationApplies, withRateDate } from './rate';

/** Entity types whose records events change one at a time (a batch has its own rules). */
type DataEntity = Exclude<EntityType, 'batch'>;
type EntityOf<T extends EventType> = T extends `${infer E extends DataEntity}.${string}`
  ? E
  : never;
/** Event types that change one record of a data entity. */
export type EntityEventType = {
  [T in EventType]: [EntityOf<T>] extends [never] ? never : T;
}[EventType];
type RecordOf<T extends EntityEventType> = RecordByType[EntityOf<T>];
type Flags<K extends DataEntity> = Omit<RecordByType[K], keyof RecordMeta | 'data'>;

/**
 * How one event type changes its record. `flags` changes only the flags (a delete, an archive).
 * Otherwise the record gets new data: from `data`, or the payload (merged into the old data with
 * `merge`), checked by `check`. `live` rejects the event on a deleted record. `revive` resets the
 * flags to those of a new record.
 */
interface EventRule<T extends EntityEventType> {
  readonly merge?: true;
  readonly live?: true;
  readonly revive?: true;
  readonly check?: (
    state: ProjectionState,
    data: RecordOf<T>['data'],
    event: AppliedEventOf<T>,
  ) => void;
  readonly data?: (
    state: ProjectionState,
    prev: RecordOf<T>,
    event: AppliedEventOf<T>,
  ) => RecordOf<T>['data'];
  readonly flags?: (event: AppliedEventOf<T>) => Partial<Flags<EntityOf<T>>>;
  /** Checks the new record against the one before it, before it is stored. */
  readonly stored?: (
    state: Draft,
    next: RecordOf<T>,
    prev: RecordOf<T> | undefined,
    event: AppliedEventOf<T>,
  ) => void;
  /** Runs after the record is stored, for state that other records read. */
  readonly after?: (state: Draft, event: AppliedEventOf<T>) => void;
}

/** Flags of a new record. */
const INITIAL_FLAGS = {
  group: {},
  member: { archived: false, archiveReason: null },
  expense: { deleted: false },
  settlement: { deleted: false },
  preset: { deleted: false },
  recurring: { paused: false, resumeFrom: null, deleted: false },
  category: { archived: false },
  attachment: { removed: false },
  budget: { cleared: false },
} as const satisfies { [K in DataEntity]: Flags<K> };

/**
 * Throws `INVARIANT_VIOLATION` when the group time zone is not one this runtime's `Intl` knows
 * (F4). The schema checks this too, but a log written before that check, or events that skipped
 * parsing, must not put a zone in the state that makes every member's date helpers throw.
 */
function checkTimeZone(timeZone: string, event: AppliedEvent): void {
  if (!isKnownTimeZone(timeZone)) {
    throw new ProjectionError('INVARIANT_VIOLATION', 'unknown group time zone', event.id);
  }
}

function checkPeriods(periods: readonly MemberPeriod[], event: AppliedEvent): void {
  throwIfViolations(validateMemberPeriods(periods), event.id);
}

function checkSplit(
  state: ProjectionState,
  data: { readonly split: Parameters<typeof splitMemberIds>[0] },
  event: AppliedEvent,
): void {
  requireMembers(state, splitMemberIds(data.split), event);
  throwIfViolations(validateSplitInvariants(data.split), event.id);
}

function currencyViolations(currency: string): InvariantViolation[] {
  return isCurrencyCode(currency)
    ? []
    : [{ invariant: 'I11', message: `unknown currency ${currency}` }];
}

function checkSettlement(
  state: ProjectionState,
  data: SettlementCreatedPayload,
  event: AppliedEvent,
): void {
  requireMembers(state, [data.from_member_id, data.to_member_id], event);
  if (data.amount <= 0 || data.from_member_id === data.to_member_id) {
    throw new ProjectionError('INVARIANT_VIOLATION', 'I08 settlement amount or members', event.id);
  }
  const violations = currencyViolations(data.currency);
  const base = baseCurrency(state);
  if (base === data.currency && data.base_amount !== data.amount) {
    violations.push({ invariant: 'I12', message: 'base amount differs in base currency' });
  }
  if (base !== undefined) violations.push(...validateSettlementRate(data, base));
  throwIfViolations(violations, event.id);
}

/**
 * Applies `settlement.rate_confirmed` (D13): the same rule as `expense.rate_confirmed`, with the
 * settled date as the entity date. It applies to a deleted settlement too.
 */
function confirmSettlementRate(
  state: ProjectionState,
  prev: SettlementRecord,
  event: AppliedEventOf<'settlement.rate_confirmed'>,
): SettlementCreatedPayload {
  if (!confirmationApplies(prev, event)) return prev.data;
  checkConfirmationRateDate(event.payload.rate_date, prev.data.settled_date, event);
  const data: SettlementCreatedPayload = {
    ...withRateDate(prev.data, event.payload.rate_date),
    rate: event.payload.rate,
    rate_source: CONFIRMED_RATE_SOURCE,
    base_amount: event.payload.base_amount,
  };
  checkSettlement(state, data, event);
  return data;
}

function checkRecurring(
  state: ProjectionState,
  data: RecurringCreatedPayload,
  event: AppliedEvent,
): void {
  const violations = currencyViolations(data.currency);
  // The bill's own terms, then those of each amount step (16 Dec "Steps").
  for (const terms of [data, ...(data.steps ?? [])]) {
    const members = terms.split === null ? [] : splitMemberIds(terms.split);
    requireMembers(state, [terms.payer_member_id, ...members], event);
    if (terms.preset_id !== null) requireEntity(state, 'preset', terms.preset_id, event);
    if (terms.split !== null) violations.push(...validateSplitInvariants(terms.split));
  }
  throwIfViolations(violations, event.id);
}

/**
 * Checks the parent of a custom category state (D37, I27): `UNKNOWN_REFERENCE` for a parent that
 * is not a category of the group, `INVARIANT_VIOLATION` I27 for itself as the parent, a parent that
 * is a sub-category, or a category with sub-categories that would become one.
 */
export function checkCategoryParent(
  state: ProjectionState,
  id: string,
  data: CategoryRecord['data'],
  event: AppliedEvent,
): void {
  const problem = categoryParentProblem(state, id, data.parent_id);
  if (problem === null) return;
  if (problem === 'unknown') {
    throw new ProjectionError('UNKNOWN_REFERENCE', `unknown category ${data.parent_id}`, event.id);
  }
  const message = `a sub-category has one top-level parent (${problem})`;
  throwIfViolations([{ invariant: 'I27', message }], event.id);
}

/**
 * Checks I22 for a `budget.set`: one budget entity for each scope (the group, or one category),
 * and the scope of a budget never changes. A category scope names a default category or a
 * custom category of the group (`UNKNOWN_REFERENCE` otherwise; an archived one is fine).
 */
function checkBudgetScope(
  state: ProjectionState,
  scope: string | null,
  event: AppliedEventOf<'budget.set'>,
): void {
  const prev = getRecord(state, 'budget', event.entity_id);
  if (prev !== undefined) {
    if (prev.data.category_id !== scope) {
      const message = 'the scope of a budget never changes';
      throwIfViolations([{ invariant: 'I22', message }], event.id);
    }
    return;
  }
  if (scope !== null && !isSeedCategory(scope)) requireEntity(state, 'category', scope, event);
  const other = Object.values(state.budgets).find((budget) => budget.data.category_id === scope);
  if (other !== undefined) {
    throwIfViolations(
      [{ invariant: 'I22', message: `budget ${other.id} has this scope` }],
      event.id,
    );
  }
}

/** One rule for each event type that changes a single record. */
const EVENT_RULES: { readonly [T in EntityEventType]: EventRule<T> } = {
  'group.created': {
    check: (_state, data, event) => {
      checkTimeZone(data.time_zone, event);
      if (event.entity_id !== event.group_id) {
        throw new ProjectionError('WRONG_GROUP', 'group entity ID differs from group ID', event.id);
      }
    },
    after: (state, event) => state.setGroupId(event.group_id),
  },
  'group.updated': {
    merge: true,
    check: (_state, data, event) => checkTimeZone(data.time_zone, event),
  },
  'member.added': { check: (_state, data, event) => checkPeriods(data.periods, event) },
  'member.updated': { merge: true },
  'member.period_changed': {
    merge: true,
    check: (_state, data, event) => checkPeriods(data.periods, event),
  },
  'member.archived': {
    flags: (event) => ({ archived: true, archiveReason: event.payload.reason }),
  },
  'member.restored': { flags: () => ({ archived: false, archiveReason: null }) },
  // Every change of an expense, deletes included, keeps the refund link rules (I29).
  'expense.created': {
    stored: checkRefundLinks,
    check: (state, data, event) => {
      checkOccurrenceFree(state, event);
      checkExpense(state, data, event);
    },
    after: (state, event) => {
      const { recurring_bill_id: billId, occurrence_date: date, refund_of: link } = event.payload;
      if (billId !== null && date !== null) {
        state.claimOccurrence(occurrenceKey(billId, date), event.entity_id);
      }
      if (link !== undefined) state.linkRefund(link, event.entity_id);
    },
  },
  // An update of a deleted expense changes the fields and keeps it deleted (data model section 4).
  'expense.updated': { stored: checkRefundLinks, check: checkExpense },
  'expense.rate_confirmed': { stored: checkRefundLinks, data: confirmExpenseRate },
  'expense.items_assigned': { stored: checkRefundLinks, data: assignItems },
  'expense.deleted': { stored: checkRefundLinks, flags: () => ({ deleted: true }) },
  'expense.restored': { stored: checkRefundLinks, flags: () => ({ deleted: false }) },
  'settlement.created': { check: checkSettlement },
  'settlement.updated': { live: true, check: checkSettlement },
  'settlement.rate_confirmed': { data: confirmSettlementRate },
  'settlement.deleted': { flags: () => ({ deleted: true }) },
  'settlement.restored': { flags: () => ({ deleted: false }) },
  'preset.created': { check: checkSplit },
  'preset.updated': { live: true, check: checkSplit },
  'preset.deleted': { flags: () => ({ deleted: true }) },
  'recurring.created': { check: checkRecurring },
  'recurring.updated': { live: true, check: checkRecurring },
  'recurring.paused': { live: true, flags: () => ({ paused: true }) },
  'recurring.resumed': {
    live: true,
    flags: (event) => ({ paused: false, resumeFrom: event.payload.resume_from }),
  },
  'recurring.deleted': { flags: () => ({ deleted: true }) },
  // A custom category never takes the ID of a default one (I25): every reader would have to choose.
  'category.created': {
    check: (state, data, event) => {
      if (isSeedCategory(event.entity_id)) {
        const message = 'a custom category cannot take the ID of a default category';
        throwIfViolations([{ invariant: 'I25', message }], event.id);
      }
      checkCategoryParent(state, event.entity_id, data, event);
    },
  },
  'category.updated': {
    check: (state, data, event) => checkCategoryParent(state, event.entity_id, data, event),
  },
  'category.archived': { flags: () => ({ archived: true }) },
  'attachment.added': {
    check: (state, data, event) => requireEntity(state, data.owner_type, data.owner_id, event),
  },
  'attachment.removed': { flags: () => ({ removed: true }) },
  // `budget.set` creates the budget or replaces its amount and clears the tombstone: last writer
  // wins (D07, F15-A4).
  'budget.set': {
    revive: true,
    check: (state, data, event) => checkBudgetScope(state, data.category_id, event),
  },
  'budget.cleared': { flags: () => ({ cleared: true }) },
};

function isDeleted(record: object): boolean {
  return 'deleted' in record && record.deleted === true;
}

type AnyRecord = RecordByType[DataEntity];

/**
 * A rule as the reducer below calls it. The table types each rule by its event type; TypeScript
 * cannot tie an event's type to its rule's parameters, so the reducer sees them all as this.
 * Its functions are methods, whose parameters TypeScript checks both ways, so each rule fits.
 */
interface AnyRule {
  readonly merge?: true;
  readonly live?: true;
  readonly revive?: true;
  check?(state: ProjectionState, data: AnyRecord['data'], event: AppliedEvent): void;
  data?(state: ProjectionState, prev: AnyRecord, event: AppliedEvent): AnyRecord['data'];
  flags?(event: AppliedEvent): object;
  stored?(state: Draft, next: AnyRecord, prev: AnyRecord | undefined, event: AppliedEvent): void;
  after?(state: Draft, event: AppliedEvent): void;
}

function nextRecord(
  state: ProjectionState,
  prev: AnyRecord | undefined,
  event: AppliedEventOf<EntityEventType>,
): AnyRecord {
  const rule: AnyRule = EVENT_RULES[event.type];
  const initial = INITIAL_FLAGS[event.entity_type];
  const payload = event.payload as AnyRecord['data'];
  if (prev === undefined) {
    rule.check?.(state, payload, event);
    return { ...createdMeta(event), data: payload, ...initial } as AnyRecord;
  }
  if (rule.live === true) rejectDeleted(isDeleted(prev), event);
  const meta = touchedMeta(event);
  if (rule.flags !== undefined) return { ...prev, ...meta, ...rule.flags(event) } as AnyRecord;
  let data = rule.merge === true ? ({ ...prev.data, ...payload } as AnyRecord['data']) : payload;
  if (rule.data !== undefined) data = rule.data(state, prev, event);
  rule.check?.(state, data, event);
  return { ...prev, ...meta, data, ...(rule.revive === true ? initial : {}) } as AnyRecord;
}

/** Applies one event that changes a single record: checks, the new record, the history. */
export function applyEntityEvent(state: Draft, event: AppliedEventOf<EntityEventType>): void {
  const type = event.entity_type;
  const prev = getRecord(state, type, event.entity_id);
  const record = nextRecord(state, prev, event);
  const rule: AnyRule = EVENT_RULES[event.type];
  rule.stored?.(state, record, prev, event);
  state.put(type, record, event.type);
  rule.after?.(state, event);
}
