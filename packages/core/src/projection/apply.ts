import {
  isKnownTimeZone,
  isSeedCategory,
  MAX_IMPORT_BATCH_EVENTS,
  type EntityType,
  type EventType,
  type ExpenseCreatedPayload,
  type ExpenseRateConfirmedPayload,
  type MemberPeriod,
  type RecurringCreatedPayload,
  type SettlementCreatedPayload,
  type Split,
} from '@balance/schema';
import { rateDateInWindow } from '../fx';
import { isRecord, ownEntry } from '../lookup';
import { isCurrencyCode } from '../money/currency';
import { applyItemAssignments } from '../receipt/assign';
import { printedKey } from '../receipt/readable';
import { refundLinkViolations } from '../refund/rules';
import { SplitError } from '../split/errors';
import { tailIndex, type Draft } from './draft';
import { fail, throwIfViolations, violate, type InvariantViolation } from './errors';
import {
  categoryParentProblem,
  expenseMemberIds,
  splitMemberIds,
  validateExpenseInvariants,
  validateMemberPeriods,
  validateSettlementRate,
  validateSplitInvariants,
  type KnownItemShareOutcome,
} from './invariants';
import {
  CONFIRMED_RATE_SOURCE,
  findEntityType,
  getRecord,
  IMPORT_ROLLBACK_REASON,
  isPrototypeKey,
  REPLACEABLE_RATE_SOURCE,
  VERSION_BEFORE_CREATE,
  type AppliedEvent,
  type AppliedEventOf,
  type BatchRecord,
  type CategoryRecord,
  type CommentRecord,
  type EntityRecord,
  type EntityRef,
  type ExpenseRecord,
  type IndexedState,
  type ProjectionState,
  type RecordByType,
  type RecordMeta,
  type Revision,
  type SettlementRecord,
} from './state';

const CREATE_EVENT_TYPES: ReadonlySet<EventType> = new Set<EventType>([
  'group.created',
  'member.added',
  'expense.created',
  'settlement.created',
  'preset.created',
  'recurring.created',
  'category.created',
  'attachment.added',
  'comment.added',
  'import.committed',
]);

/** A batch only creates entities (D30), never the group, a rollback, or an update. */
const BATCH_EVENT_TYPES: ReadonlySet<EventType> = new Set<EventType>(
  [...CREATE_EVENT_TYPES].filter((t) => t !== 'group.created' && t !== 'import.committed'),
);

function createdMeta(event: AppliedEvent): RecordMeta {
  return { id: event.entity_id, ...touchedMeta(event), batchId: event.batch_id };
}

function touchedMeta(event: AppliedEvent) {
  return {
    version: event.entity_version,
    lastSeq: event.seq,
    lastEventId: event.id,
    conflict: event.conflict,
  };
}

/** The record of the event's entity, which the entity check has found already. */
function current<K extends EntityType>(state: ProjectionState, type: K, event: AppliedEvent) {
  return getRecord(state, type, event.entity_id) ?? notFound(type, event);
}

function notFound(type: EntityType, event: AppliedEvent): never {
  return fail('UNKNOWN_ENTITY', `${type} ${event.entity_id} not found`, event);
}

// Checks of entity states

/** I06: every member ID is a member of the group. */
function requireMembers(state: ProjectionState, ids: readonly string[], event: AppliedEvent) {
  const missing = [...new Set(ids)].filter((id) => ownEntry(state.members, id) === undefined);
  if (missing.length > 0) fail('UNKNOWN_REFERENCE', `unknown member ${missing.join(', ')}`, event);
}

function requireEntity(state: ProjectionState, type: EntityType, id: string, event: AppliedEvent) {
  if (getRecord(state, type, id) === undefined) {
    fail('UNKNOWN_REFERENCE', `unknown ${type} ${id}`, event);
  }
}

/** F4: a zone this runtime's `Intl` does not know would make every date helper throw. */
function checkTimeZone(timeZone: string, event: AppliedEvent): void {
  if (!isKnownTimeZone(timeZone)) fail('INVARIANT_VIOLATION', 'unknown group time zone', event);
}

function checkPeriods(periods: readonly MemberPeriod[], event: AppliedEvent): void {
  throwIfViolations(validateMemberPeriods(periods), event.id);
}

function checkSplit(state: ProjectionState, data: { split: Split }, event: AppliedEvent) {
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
    fail('INVARIANT_VIOLATION', 'I08 settlement amount or members', event);
  }
  const violations = currencyViolations(data.currency);
  const base = state.group?.data.base_currency;
  if (base === data.currency && data.base_amount !== data.amount) {
    violations.push({ invariant: 'I12', message: 'base amount differs in base currency' });
  }
  if (base !== undefined) violations.push(...validateSettlementRate(data, base));
  throwIfViolations(violations, event.id);
}

function checkRecurring(
  state: ProjectionState,
  data: RecurringCreatedPayload,
  event: AppliedEvent,
): void {
  const violations = currencyViolations(data.currency);
  for (const terms of [data, ...(data.steps ?? [])]) {
    const members = terms.split === null ? [] : splitMemberIds(terms.split);
    requireMembers(state, [terms.payer_member_id, ...members], event);
    if (terms.preset_id !== null) requireEntity(state, 'preset', terms.preset_id, event);
    if (terms.split !== null) violations.push(...validateSplitInvariants(terms.split));
  }
  throwIfViolations(violations, event.id);
}

/** D37, I27: the parent is a category of the group, and the result has one level. */
function checkCategoryParent(
  state: IndexedState,
  id: string,
  data: CategoryRecord['data'],
  event: AppliedEvent,
): void {
  const problem = categoryParentProblem(state, id, data.parent_id, (c) =>
    state.hasSubcategories(c),
  );
  if (problem === 'unknown') {
    fail('UNKNOWN_REFERENCE', `unknown category ${data.parent_id}`, event);
  }
  if (problem !== null) {
    violate('I27', `a sub-category has one top-level parent (${problem})`, event);
  }
}

/** I22: one budget per scope, which never changes; a custom scope may be archived. */
function checkBudgetScope(state: IndexedState, scope: string | null, event: AppliedEvent): void {
  const prev = getRecord(state, 'budget', event.entity_id);
  if (prev !== undefined) {
    if (prev.data.category_id !== scope)
      violate('I22', 'the scope of a budget never changes', event);
    return;
  }
  if (scope !== null && !isSeedCategory(scope)) requireEntity(state, 'category', scope, event);
  const other = state.budgetWithScope(scope);
  if (other !== undefined) violate('I22', `budget ${other} has this scope`, event);
}

function checkExpense(
  state: ProjectionState,
  data: ExpenseCreatedPayload,
  event: AppliedEvent,
  itemOutcome?: KnownItemShareOutcome,
): void {
  requireMembers(state, expenseMemberIds(data), event);
  const baseCurrency = state.group?.data.base_currency;
  const options = {
    ...(baseCurrency === undefined ? {} : { baseCurrency }),
    ...(itemOutcome === undefined ? {} : { itemOutcome }),
  };
  throwIfViolations(validateExpenseInvariants(data, options), event.id);
}

function occurrenceKey(billId: string, occurrenceDate: string): string {
  return `${billId}:${occurrenceDate}`;
}

/** I13: another expense has claimed this run, as the server's unique index would refuse. */
function checkOccurrenceFree(state: ProjectionState, event: AppliedEventOf<'expense.created'>) {
  const { recurring_bill_id: billId, occurrence_date: date } = event.payload;
  if (billId === null || date === null) return;
  const holder = ownEntry(state.occurrences, occurrenceKey(billId, date));
  if (holder !== undefined) {
    violate('I13', `recurring bill ${billId} already has expense ${holder} for ${date}`, event);
  }
}

/** I29, on every change of an expense, deletes included. */
function checkRefundLinks(
  state: Draft,
  next: ExpenseRecord,
  prev: ExpenseRecord | undefined,
  event: AppliedEvent,
): void {
  const violations = refundLinkViolations(state, next, prev, (id) => state.refundTally(id));
  throwIfViolations(violations, event.id);
}

/**
 * I30: only its writer adds or removes a comment. An import batch keeps the writers
 * of the backup, so there the event's author may be another member.
 */
function checkCommentWriter(comment: CommentRecord['data'], event: AppliedEvent): void {
  if (event.batch_id === null && event.author_member_id !== comment.member_id) {
    violate('I30', 'only its writer changes a comment', event);
  }
}

// Rate confirmations (D13, 04 Algorithms section 4.5)

/**
 * True when a rate confirmation changes the record: the rate is provisional and the event names
 * the current version. A stale one may hold the rate of an old date, so it changes nothing.
 */
export function confirmationApplies(
  prev: RecordMeta & { readonly data: { readonly rate_source?: string | undefined } },
  event: { readonly base_version: number },
): boolean {
  return prev.data.rate_source === REPLACEABLE_RATE_SOURCE && event.base_version === prev.version;
}

/** The new rate fields, after checking the rate date is in `lockRate`'s window (D12). */
function confirmedRate<T extends { rate_date?: string | undefined }>(
  data: T,
  entityDate: string,
  event: AppliedEventOf<'expense.rate_confirmed' | 'settlement.rate_confirmed'>,
): T & { rate: string; rate_source: string; base_amount: number } {
  const { rate, rate_date: rateDate, base_amount } = event.payload;
  // Events from before rate dates existed name none, and pass.
  if (rateDate !== undefined && !rateDateInWindow(rateDate, entityDate)) {
    const message = `rate date ${rateDate} is not in the look-back window of ${entityDate}`;
    violate('RATE_DATE_IN_WINDOW', message, event);
  }
  const next = { ...data };
  delete next.rate_date;
  if (rateDate !== undefined) next.rate_date = rateDate;
  return { ...next, rate, rate_source: CONFIRMED_RATE_SOURCE, base_amount };
}

function sameMembers(a: readonly { member_id: string }[], b: readonly { member_id: string }[]) {
  const ids = new Set(a.map((l) => l.member_id));
  return a.length === b.length && b.every((l) => ids.has(l.member_id));
}

function withBase<T extends { member_id: string; base_amount: number }>(
  lines: readonly T[],
  bases: ExpenseRateConfirmedPayload['payers'],
): T[] {
  const byMember = new Map<string, number>(bases.map((b) => [b.member_id, b.base_amount]));
  return lines.map((line) => {
    const base = byMember.get(line.member_id);
    return base === undefined ? line : { ...line, base_amount: base };
  });
}

function confirmExpenseRate(
  state: ProjectionState,
  prev: ExpenseRecord,
  event: AppliedEventOf<'expense.rate_confirmed'>,
): ExpenseCreatedPayload {
  if (!confirmationApplies(prev, event)) return prev.data;
  const { payers, shares } = event.payload;
  const rated = confirmedRate(prev.data, prev.data.expense_date, event);
  if (!sameMembers(prev.data.payers, payers) || !sameMembers(prev.data.shares, shares)) {
    fail('INVARIANT_VIOLATION', 'rate confirmation lines do not match the expense lines', event);
  }
  const data = {
    ...rated,
    payers: withBase(prev.data.payers, payers),
    shares: withBase(prev.data.shares, shares),
  };
  checkExpense(state, data, event);
  return data;
}

/** Applies to a deleted settlement too. */
function confirmSettlementRate(
  state: ProjectionState,
  prev: SettlementRecord,
  event: AppliedEventOf<'settlement.rate_confirmed'>,
): SettlementCreatedPayload {
  if (!confirmationApplies(prev, event)) return prev.data;
  const data = confirmedRate(prev.data, prev.data.settled_date, event);
  checkSettlement(state, data, event);
  return data;
}

/**
 * Rows change single lines, so taps by different members merge; shares are derived, never read
 * from the client. The check reuses the derive's breakdown (M5 review, U1).
 */
function assignItems(
  state: ProjectionState,
  prev: ExpenseRecord,
  event: AppliedEventOf<'expense.items_assigned'>,
): ExpenseCreatedPayload {
  const rows = event.payload.assignments;
  requireMembers(
    state,
    rows.map((r) => r.member_id),
    event,
  );
  let result;
  try {
    result = applyItemAssignments(prev.data, rows);
  } catch (error) {
    if (!(error instanceof SplitError)) throw error;
    return violate('SHARES_MATCH_SPLIT', error.message, event);
  }
  if (result.data !== prev.data) {
    const { split, amount } = result.data;
    const known = result.outcome === null ? undefined : { split, amount, outcome: result.outcome };
    checkExpense(state, result.data, event, known);
  }
  return result.data;
}

// Events that change one record

type DataEntity = Exclude<EntityType, 'batch'>;
type EntityOf<T extends EventType> = T extends `${infer E extends DataEntity}.${string}`
  ? E
  : never;
type EntityEventType = {
  [T in EventType]: [EntityOf<T>] extends [never] ? never : T;
}[EventType];
type RecordOf<T extends EntityEventType> = RecordByType[EntityOf<T>];
type Flags<K extends DataEntity> = Omit<RecordByType[K], keyof RecordMeta | 'data'>;

/**
 * How one event type changes its record: only the `flags`, or new data (the payload, `merge`d
 * into the old data, or from `data`) that passes `check`. `live` refuses a deleted record,
 * `revive` resets the flags, `stored` compares the new record with the old one.
 */
interface EventRule<T extends EntityEventType> {
  merge?: true;
  live?: true;
  revive?: true;
  check?(state: IndexedState, data: RecordOf<T>['data'], event: AppliedEventOf<T>): void;
  data?(state: ProjectionState, prev: RecordOf<T>, event: AppliedEventOf<T>): RecordOf<T>['data'];
  flags?(event: AppliedEventOf<T>): Partial<Flags<EntityOf<T>>>;
  stored?(
    state: Draft,
    next: RecordOf<T>,
    prev: RecordOf<T> | undefined,
    event: AppliedEventOf<T>,
  ): void;
  after?(state: Draft, event: AppliedEventOf<T>): void;
}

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
  comment: { removed: false },
  item_name: { cleared: false },
} as const satisfies { [K in DataEntity]: Flags<K> };

const EVENT_RULES: { readonly [T in EntityEventType]: EventRule<T> } = {
  'group.created': {
    check: (_state, data, event) => {
      checkTimeZone(data.time_zone, event);
      if (event.entity_id !== event.group_id) {
        fail('WRONG_GROUP', 'group entity ID differs from group ID', event);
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
  // On a deleted expense it changes the fields and keeps it deleted (data model section 4).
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
  'category.created': {
    check: (state, data, event) => {
      // I25: every reader would have to choose between the two.
      if (isSeedCategory(event.entity_id)) {
        violate('I25', 'a custom category cannot take the ID of a default category', event);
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
  // Creates the budget, or replaces its amount and clears the tombstone (D07, F15-A4).
  'budget.set': {
    revive: true,
    check: (state, data, event) => checkBudgetScope(state, data.category_id, event),
  },
  'budget.cleared': { flags: () => ({ cleared: true }) },
  // On a deleted expense too: another device may have deleted it meanwhile.
  'comment.added': {
    check: (state, data, event) => {
      requireEntity(state, 'expense', data.expense_id, event);
      requireMembers(state, [data.member_id], event);
      checkCommentWriter(data, event);
    },
  },
  'comment.removed': {
    stored: (_state, next, _prev, event) => checkCommentWriter(next.data, event),
    flags: () => ({ removed: true }),
  },
  // Creates the name, or replaces it and clears the tombstone (D07).
  'item_name.set': {
    revive: true,
    check: (state, data, event) => {
      const prev = getRecord(state, 'item_name', event.entity_id);
      if (
        prev !== undefined &&
        printedKey(prev.data.printed_name) !== printedKey(data.printed_name)
      ) {
        violate('I31', 'the printed name of an item name never changes', event);
      }
    },
  },
  'item_name.cleared': { flags: () => ({ cleared: true }) },
};

type AnyRecord = RecordByType[DataEntity];

/**
 * A rule as the reducer sees it: TypeScript cannot tie an event's type to its rule. Rules are
 * methods, whose parameters TypeScript checks both ways, so each one fits.
 */
interface AnyRule {
  merge?: true;
  live?: true;
  revive?: true;
  check?(state: IndexedState, data: AnyRecord['data'], event: AppliedEvent): void;
  data?(state: ProjectionState, prev: AnyRecord, event: AppliedEvent): AnyRecord['data'];
  flags?(event: AppliedEvent): object;
  stored?(state: Draft, next: AnyRecord, prev: AnyRecord | undefined, event: AppliedEvent): void;
  after?(state: Draft, event: AppliedEvent): void;
}

function nextRecord(
  state: IndexedState,
  rule: AnyRule,
  prev: AnyRecord | undefined,
  event: AppliedEventOf<EntityEventType>,
): AnyRecord {
  const initial = INITIAL_FLAGS[event.entity_type];
  const payload = event.payload as AnyRecord['data'];
  if (prev === undefined) {
    rule.check?.(state, payload, event);
    return { ...createdMeta(event), data: payload, ...initial } as AnyRecord;
  }
  if (rule.live === true && 'deleted' in prev && prev.deleted) {
    fail('ENTITY_DELETED', `${event.type} on deleted ${event.entity_id}`, event);
  }
  const meta = touchedMeta(event);
  if (rule.flags !== undefined) return { ...prev, ...meta, ...rule.flags(event) } as AnyRecord;
  let data = rule.merge === true ? ({ ...prev.data, ...payload } as AnyRecord['data']) : payload;
  if (rule.data !== undefined) data = rule.data(state, prev, event);
  rule.check?.(state, data, event);
  return { ...prev, ...meta, data, ...(rule.revive === true ? initial : {}) } as AnyRecord;
}

function applyEntityEvent(state: Draft, event: AppliedEventOf<EntityEventType>): void {
  const rule: AnyRule = EVENT_RULES[event.type];
  const prev = getRecord(state, event.entity_type, event.entity_id);
  const record = nextRecord(state, rule, prev, event);
  rule.stored?.(state, record, prev, event);
  state.put(event.entity_type, record, event.type);
  rule.after?.(state, event);
}

// Import batches (D30)

/** True for an event that belongs to an import batch and waits for `import.committed`. */
export function isBatchMemberEvent(event: {
  readonly type: EventType;
  readonly batch_id: string | null;
}): event is { type: EventType; batch_id: string } {
  return (
    event.batch_id !== null &&
    event.type !== 'import.committed' &&
    event.type !== 'batch.rolled_back'
  );
}

type Sender = Pick<AppliedEvent, 'device_id' | 'author_kind' | 'author_member_id'>;

function sameSender(a: Sender, b: Sender): boolean {
  return (
    a.device_id === b.device_id &&
    a.author_kind === b.author_kind &&
    a.author_member_id === b.author_member_id
  );
}

/**
 * A batch without `import.committed` never applies (data model section 4). Its events may come
 * in several pushes, mixed with others, all from the sender of the first.
 */
function stageBatchEvent(state: Draft, event: AppliedEvent & { batch_id: string }): void {
  const batchId = event.batch_id;
  if (isPrototypeKey(batchId) || ownEntry(state.batches, batchId) !== undefined) {
    fail('BATCH_INVALID', `batch ${batchId} is closed`, event);
  }
  // A rollback stands alone, so it can be undone alone.
  if (!BATCH_EVENT_TYPES.has(event.type)) {
    fail('BATCH_INVALID', `a batch cannot hold ${event.type}`, event);
  }
  const staged = ownEntry(state.stagedBatches, batchId) ?? [];
  const first = staged[0];
  if (first !== undefined && !sameSender(first, event)) {
    fail(
      'BATCH_INVALID',
      'all events of a batch need the author and device of its first event',
      event,
    );
  }
  if (staged.length >= MAX_IMPORT_BATCH_EVENTS) {
    fail('BATCH_SIZE_LIMIT', `a batch holds at most ${MAX_IMPORT_BATCH_EVENTS} events`, event);
  }
  state.stage(batchId, event);
}

/** The cheap checks of `import.committed`, so a part of a batch never becomes visible. */
export function checkBatchCommit(
  state: ProjectionState,
  event: Sender &
    Pick<AppliedEvent, 'id' | 'entity_id' | 'batch_id'> & {
      readonly payload: { readonly event_count: number };
    },
): void {
  const batchId = event.entity_id;
  if (event.batch_id !== null && event.batch_id !== batchId) {
    fail('BATCH_INVALID', 'batch_id differs from the batch entity', event);
  }
  const staged = ownEntry(state.stagedBatches, batchId) ?? [];
  if (staged.length !== event.payload.event_count) {
    const counts = `event_count ${event.payload.event_count} but ${staged.length} batch events`;
    fail('BATCH_INVALID', counts, event);
  }
  const first = staged[0];
  if (first !== undefined && !sameSender(first, event)) {
    fail('BATCH_INVALID', 'the commit needs the author and device of the batch events', event);
  }
}

function commitBatch(state: Draft, event: AppliedEventOf<'import.committed'>): void {
  checkBatchCommit(state, event);
  const staged = ownEntry(state.stagedBatches, event.entity_id) ?? [];
  state.unstage(event.entity_id);
  const entities: EntityRef[] = [];
  for (const e of staged) {
    applyDirect(state, e);
    if (CREATE_EVENT_TYPES.has(e.type)) entities.push({ type: e.entity_type, id: e.entity_id });
  }
  const record: BatchRecord = {
    ...createdMeta(event),
    batchId: event.entity_id,
    data: event.payload,
    committedSeq: event.seq,
    entities,
    rolledBack: false,
  };
  state.put('batch', record, event.type);
}

/** True for a `batch.rolled_back` of an open batch: it closes the batch for good, version 1. */
export function closesOpenBatch(
  state: ProjectionState,
  event: { readonly type: EventType; readonly entity_id: string },
): boolean {
  return (
    event.type === 'batch.rolled_back' &&
    ownEntry(state.batches, event.entity_id) === undefined &&
    ownEntry(state.stagedBatches, event.entity_id) !== undefined
  );
}

/** Flags that a `batch.rolled_back` sets on each kind of entity the batch created. */
const RETIRED_FLAGS = {
  member: { archived: true, archiveReason: IMPORT_ROLLBACK_REASON },
  category: { archived: true },
  attachment: { removed: true },
  comment: { removed: true },
  expense: { deleted: true },
  settlement: { deleted: true },
  preset: { deleted: true },
  recurring: { deleted: true },
} as const satisfies { readonly [K in EntityType]?: Partial<RecordByType[K]> };

function isRetired(state: ProjectionState, ref: EntityRef): boolean {
  const flags = ownEntry(RETIRED_FLAGS, ref.type);
  const record = getRecord(state, ref.type, ref.id);
  if (flags === undefined || !isRecord(record)) return true;
  return Object.entries(flags).every(([key, value]) => record[key] === value);
}

/**
 * True for a `batch.rolled_back` that would change nothing but versions: each repeat rewrites
 * every entity of the batch, so the server refuses it (Fable review S1). The fold still applies
 * one, so a stored log with a repeat folds as before.
 */
export function repeatsRollback(
  state: ProjectionState,
  event: { readonly type: EventType; readonly entity_id: string },
): boolean {
  if (event.type !== 'batch.rolled_back') return false;
  const batch = ownEntry(state.batches, event.entity_id);
  if (batch === undefined || !batch.rolledBack) return false;
  return batch.entities.every((ref) => isRetired(state, ref));
}

/**
 * Retires the entities of the batch, also when edited after it (members are archived, D14). An
 * open batch is closed instead: its staged events stay in the log but never apply.
 */
function rollbackBatch(state: Draft, event: AppliedEventOf<'batch.rolled_back'>): void {
  if (event.payload.target_batch_id !== event.entity_id) {
    fail('BATCH_INVALID', 'target_batch_id differs from entity_id', event);
  }
  if (closesOpenBatch(state, event)) {
    state.unstage(event.entity_id);
    const closed: BatchRecord = {
      ...createdMeta(event),
      batchId: event.entity_id,
      data: null,
      committedSeq: null,
      entities: [],
      rolledBack: true,
    };
    state.put('batch', closed, event.type);
    return;
  }
  const batch = current(state, 'batch', event);
  for (const ref of batch.entities) {
    const flags = ownEntry(RETIRED_FLAGS, ref.type);
    if (flags === undefined) fail('BATCH_INVALID', `batch cannot hold a ${ref.type}`, event);
    const record = getRecord(state, ref.type, ref.id);
    if (record === undefined) continue;
    const meta = { version: record.version + 1, lastSeq: event.seq, lastEventId: event.id };
    state.put(ref.type, { ...record, ...flags, ...meta, conflict: false }, event.type, false);
  }
  state.put('batch', { ...batch, ...touchedMeta(event), rolledBack: true }, event.type);
}

// Entity rollback (D05)

const rollbackTargets = tailIndex(
  () => new Map<string, Revision>(),
  (byEvent, revision: Revision) => {
    const id = revision.record.lastEventId;
    if (revision.direct && !byEvent.has(id)) byEvent.set(id, revision);
  },
);

/** The direct revision that `eventId` made: a rollback target (I16). Amortised O(1). */
export function findRollbackTarget(
  revisions: readonly Revision[],
  eventId: string,
): Revision | undefined {
  return rollbackTargets(revisions).get(eventId);
}

function applyEntityRollback(state: Draft, event: AppliedEventOf<'entity.rolled_back'>): void {
  current(state, event.entity_type, event);
  const target = findRollbackTarget(
    ownEntry(state.history, event.entity_id) ?? [],
    event.payload.target_event_id,
  );
  if (target === undefined) {
    const message = `event ${event.payload.target_event_id} is not an applied event of ${event.entity_id}`;
    fail('ROLLBACK_TARGET_INVALID', message, event);
  }
  const restored: EntityRecord = { ...target.record, ...touchedMeta(event) };
  // The history is keyed by entity ID, so the target record has the event's entity type.
  if (event.entity_type === 'expense') {
    checkExpense(state, (restored as ExpenseRecord).data, event);
    checkRefundLinks(state, restored as ExpenseRecord, current(state, 'expense', event), event);
  }
  // An old state may name a parent that is now a sub-category, or have sub-categories now (I27).
  if (event.entity_type === 'category') {
    checkCategoryParent(state, event.entity_id, (restored as CategoryRecord).data, event);
  }
  state.put<EntityType>(event.entity_type, restored, event.type);
}

// Dispatch

function checkGroup(state: ProjectionState, event: AppliedEvent): void {
  if (state.groupId !== null && event.group_id !== state.groupId) {
    fail('WRONG_GROUP', `event of group ${event.group_id}`, event);
  }
  if (state.group === null && event.type !== 'group.created') {
    fail('GROUP_NOT_CREATED', `${event.type} before group.created`, event);
  }
}

/**
 * A create needs a free ID and version 1, as do a rollback of an open batch and the first
 * `set` of a budget or an item name (two devices may both send one; the later applies as an
 * update).
 */
function checkEntity(state: ProjectionState, event: AppliedEvent): void {
  if (
    CREATE_EVENT_TYPES.has(event.type) ||
    closesOpenBatch(state, event) ||
    ((event.type === 'budget.set' || event.type === 'item_name.set') &&
      getRecord(state, event.entity_type, event.entity_id) === undefined)
  ) {
    if (isPrototypeKey(event.entity_id)) {
      fail('ENTITY_EXISTS', `${event.entity_id} is not a free ID`, event);
    }
    const existing = findEntityType(state, event.entity_id);
    if (existing !== undefined)
      fail('ENTITY_EXISTS', `${existing} ${event.entity_id} exists`, event);
    if (event.entity_version !== VERSION_BEFORE_CREATE + 1) {
      fail('VERSION_MISMATCH', 'a create makes version 1', event);
    }
    return;
  }
  const record =
    getRecord(state, event.entity_type, event.entity_id) ?? notFound(event.entity_type, event);
  if (event.entity_version !== record.version + 1) {
    const message = `entity_version ${event.entity_version} after version ${record.version}`;
    fail('VERSION_MISMATCH', message, event);
  }
}

/** Applies one event that is not staged: entity and version checks, the change, the notice. */
function applyDirect(state: Draft, event: AppliedEvent): void {
  checkEntity(state, event);
  if (event.type === 'import.committed') commitBatch(state, event);
  else if (event.type === 'entity.rolled_back') applyEntityRollback(state, event);
  else if (event.type === 'batch.rolled_back') rollbackBatch(state, event);
  else applyEntityEvent(state, event);
  if (!event.conflict) return;
  state.addConflict({
    eventId: event.id,
    seq: event.seq,
    entityType: event.entity_type,
    entityId: event.entity_id,
    version: event.entity_version,
  });
}

/**
 * Every check of an `import.committed` before its work, in apply order: throws what the apply
 * would throw first. After it passes, only a staged event can fail (M4 security review, T1).
 */
export function checkCommitBeforeWork(state: ProjectionState, event: AppliedEvent): void {
  checkGroup(state, event);
  checkEntity(state, event);
  if (event.type === 'import.committed') checkBatchCommit(state, event);
}

/** Applies one event without seq handling. On a throw, discard the draft or roll it back. */
export function applyResolved(state: Draft, event: AppliedEvent): void {
  checkGroup(state, event);
  if (isBatchMemberEvent(event)) stageBatchEvent(state, event);
  else applyDirect(state, event);
}
