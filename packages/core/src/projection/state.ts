import {
  BASIS_POINTS_TOTAL,
  type AttachmentAddedPayload,
  type BudgetSetPayload,
  type CategoryCreatedPayload,
  type CommentAddedPayload,
  type ItemNameSetPayload,
  type EntityType,
  type EventBody,
  type EventType,
  type ExpenseCreatedPayload,
  type GroupCreatedPayload,
  type GroupUpdatedPayload,
  type ImportCommittedPayload,
  type MemberAddedPayload,
  type MemberArchivedPayload,
  type PresetCreatedPayload,
  type RecurringCreatedPayload,
  type SettlementCreatedPayload,
} from '@balance/schema';
import { keysOf, ownEntry } from '../lookup';

/** Entity version before its create event. A create event has this base version. */
export const VERSION_BEFORE_CREATE = 0;
/** Basis points that the inputs of a percent split sum to (I15). */
export const PERCENT_SPLIT_TOTAL = BASIS_POINTS_TOTAL;
/** Rate source that a rate confirmation sets (04 Algorithms section 4.5). */
export const CONFIRMED_RATE_SOURCE = 'provider';
/** The only rate source that a rate confirmation replaces (D13). */
export const REPLACEABLE_RATE_SOURCE = 'provisional';
/** Archive reason that `batch.rolled_back` gives to members from the batch (D30). */
export const IMPORT_ROLLBACK_REASON = 'import_rollback' as const;

/**
 * Envelope fields the projection reads, with server fields resolved.
 * `seq` is null for a pending client event that the server has not confirmed.
 */
export interface AppliedEnvelope {
  readonly id: string;
  readonly group_id: string;
  readonly entity_id: string;
  readonly base_version: number;
  readonly batch_id: string | null;
  readonly author_kind: 'member' | 'system';
  readonly author_member_id: string | null;
  readonly device_id: string;
  readonly seq: number | null;
  readonly entity_version: number;
  readonly conflict: boolean;
}

/** An event in the form the reducer applies: a stored event, or a stamped pending event. */
export type AppliedEvent = EventBody & AppliedEnvelope;
export type AppliedEventOf<T extends EventType> = Extract<AppliedEvent, { type: T }>;

/** Fields every entity record has. They describe the last event that changed the entity. */
export interface RecordMeta {
  readonly id: string;
  readonly version: number;
  /** Null when the last change is a pending client event. */
  readonly lastSeq: number | null;
  readonly lastEventId: string;
  /** True when the last change had the conflict flag (D07). */
  readonly conflict: boolean;
  /** Import batch that created the entity, or null. */
  readonly batchId: string | null;
}

type RecordOf<Data, Flags = unknown> = RecordMeta & { readonly data: Data } & Readonly<Flags>;
type Tombstone = { deleted: boolean };

/** Base currency never changes (O7). */
export type GroupRecord = RecordOf<
  GroupCreatedPayload & Pick<GroupUpdatedPayload, 'pay_reminders'>
>;
/** Never deleted, only archived (D14, I09). */
export type MemberRecord = RecordOf<
  MemberAddedPayload,
  { archived: boolean; archiveReason: MemberArchivedPayload['reason'] | null }
>;
export type ExpenseRecord = RecordOf<ExpenseCreatedPayload, Tombstone>;
export type SettlementRecord = RecordOf<SettlementCreatedPayload, Tombstone>;
export type PresetRecord = RecordOf<PresetCreatedPayload, Tombstone>;
/** `resumeFrom` is the `resume_from` of the last `recurring.resumed`. */
export type RecurringRecord = RecordOf<
  RecurringCreatedPayload,
  { paused: boolean; resumeFrom: string | null; deleted: boolean }
>;
export type CategoryRecord = RecordOf<CategoryCreatedPayload, { archived: boolean }>;
/** The entity ID follows from the scope (I22); `budget.set` revives a cleared one. */
export type BudgetRecord = RecordOf<BudgetSetPayload, { cleared: boolean }>;
/** `removed` is the tombstone; the object stays for rollback. */
export type AttachmentRecord = RecordOf<AttachmentAddedPayload, { removed: boolean }>;
/** The payload names the writer and the time. Only the writer removes it (I30). */
export type CommentRecord = RecordOf<CommentAddedPayload, { removed: boolean }>;

/** The entity ID follows from the printed name (I31); `item_name.set` revives a cleared one. */
export type ItemNameRecord = RecordOf<ItemNameSetPayload, { cleared: boolean }>;

export interface EntityRef {
  readonly type: EntityType;
  readonly id: string;
}

export interface BatchRecord extends RecordMeta {
  /** Null for a batch that `batch.rolled_back` closed before its commit (never applies). */
  readonly data: ImportCommittedPayload | null;
  /** Seq of `import.committed`, or null while pending or without a commit. */
  readonly committedSeq: number | null;
  /** Entities that the batch created, in log order. */
  readonly entities: readonly EntityRef[];
  readonly rolledBack: boolean;
}

export interface RecordByType {
  readonly group: GroupRecord;
  readonly member: MemberRecord;
  readonly expense: ExpenseRecord;
  readonly settlement: SettlementRecord;
  readonly preset: PresetRecord;
  readonly recurring: RecurringRecord;
  readonly category: CategoryRecord;
  readonly attachment: AttachmentRecord;
  readonly batch: BatchRecord;
  readonly budget: BudgetRecord;
  readonly comment: CommentRecord;
  readonly item_name: ItemNameRecord;
}

export type EntityRecord = RecordByType[EntityType];

/** One version of an entity, kept so that rollback and history can read it. */
export interface Revision {
  readonly eventType: EventType;
  /** False when another entity's event made it (a `batch.rolled_back`): not a rollback target. */
  readonly direct: boolean;
  readonly record: EntityRecord;
}

/** An applied event with the conflict flag (D07). The superseded version is `version - 1`. */
export interface ConflictNotice {
  readonly eventId: string;
  readonly seq: number | null;
  readonly entityType: EntityType;
  readonly entityId: string;
  readonly version: number;
}

export type RecordMap<R> = Readonly<Record<string, R>>;

/** Current group state: the projection of the log (D04). */
export interface ProjectionState {
  /** Null until the first event or when not given to `emptyState`. */
  readonly groupId: string | null;
  /** Highest confirmed seq applied. */
  readonly lastSeq: number;
  readonly group: GroupRecord | null;
  readonly members: RecordMap<MemberRecord>;
  readonly expenses: RecordMap<ExpenseRecord>;
  readonly settlements: RecordMap<SettlementRecord>;
  readonly presets: RecordMap<PresetRecord>;
  readonly recurring: RecordMap<RecurringRecord>;
  readonly categories: RecordMap<CategoryRecord>;
  readonly attachments: RecordMap<AttachmentRecord>;
  readonly batches: RecordMap<BatchRecord>;
  readonly budgets: RecordMap<BudgetRecord>;
  readonly comments: RecordMap<CommentRecord>;
  readonly itemNames: RecordMap<ItemNameRecord>;
  /** Every version of every entity, oldest first. */
  readonly history: Readonly<Record<string, readonly Revision[]>>;
  /** Batch events that wait for `import.committed`. */
  readonly stagedBatches: Readonly<Record<string, readonly AppliedEvent[]>>;
  readonly conflicts: readonly ConflictNotice[];
  /** IDs of pending client events layered on this state. */
  readonly pendingEventIds: readonly string[];
  /**
   * Expense ID for each recurring run (`occurrenceKey`) that an `expense.created` claimed (I13).
   * Never shrinks, like the server's `recurring_occurrences` table.
   */
  readonly occurrences: Readonly<Record<string, string>>;
  /** Refund IDs of each original expense in log order (I29, D39). Never shrinks. */
  readonly refunds: Readonly<Record<string, readonly string[]>>;
}

/** A fold's working state, with O(1) lookups that it keeps in step with its records. */
export interface IndexedState extends ProjectionState {
  /** True when a custom category, archived or not, names `id` as its parent. */
  hasSubcategories(id: string): boolean;
  /** Custom categories that are not archived. */
  liveCategoryCount(): number;
  /** ID of the budget, cleared or not, of `scope` (null for the group budget). */
  budgetWithScope(scope: string | null): string | undefined;
}

/** Returns the state before any event. Give `groupId` to reject events of other groups. */
export function emptyState(groupId: string | null = null): ProjectionState {
  return {
    groupId,
    lastSeq: 0,
    group: null,
    members: {},
    expenses: {},
    settlements: {},
    presets: {},
    recurring: {},
    categories: {},
    attachments: {},
    batches: {},
    budgets: {},
    comments: {},
    itemNames: {},
    history: {},
    stagedBatches: {},
    conflicts: [],
    pendingEventIds: [],
    occurrences: {},
    refunds: {},
  };
}

/** As a plain-object key it would set the prototype: no record, history or batch may use it. */
export function isPrototypeKey(id: string): boolean {
  return id === '__proto__';
}

const RECORD_OF: {
  readonly [K in EntityType]: (state: ProjectionState, id: string) => RecordByType[K] | undefined;
} = {
  group: (state, id) => (state.group?.id === id ? state.group : undefined),
  member: (state, id) => ownEntry(state.members, id),
  expense: (state, id) => ownEntry(state.expenses, id),
  settlement: (state, id) => ownEntry(state.settlements, id),
  preset: (state, id) => ownEntry(state.presets, id),
  recurring: (state, id) => ownEntry(state.recurring, id),
  category: (state, id) => ownEntry(state.categories, id),
  attachment: (state, id) => ownEntry(state.attachments, id),
  batch: (state, id) => ownEntry(state.batches, id),
  budget: (state, id) => ownEntry(state.budgets, id),
  comment: (state, id) => ownEntry(state.comments, id),
  item_name: (state, id) => ownEntry(state.itemNames, id),
};

export function getRecord<K extends EntityType>(
  state: ProjectionState,
  type: K,
  id: string,
): RecordByType[K] | undefined {
  return RECORD_OF[type](state, id);
}

/** The entity type that holds `id`, looking at the group first. */
export function findEntityType(state: ProjectionState, id: string): EntityType | undefined {
  return keysOf(RECORD_OF).find((type) => getRecord(state, type, id) !== undefined);
}
