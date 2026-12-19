import type {
  AttachmentAddedPayload,
  BudgetSetPayload,
  CategoryCreatedPayload,
  EntityType,
  EventBody,
  EventType,
  ExpenseCreatedPayload,
  GroupCreatedPayload,
  ImportCommittedPayload,
  MemberAddedPayload,
  MemberArchivedPayload,
  PresetCreatedPayload,
  RecurringCreatedPayload,
  SettlementCreatedPayload,
} from '@balance/schema';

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
  /** Author and device. An import batch must come from one author and one device. */
  readonly author_kind: 'member' | 'system';
  readonly author_member_id: string | null;
  readonly device_id: string;
  readonly seq: number | null;
  readonly entity_version: number;
  readonly conflict: boolean;
}

/** An event in the form the reducer applies: a stored event, or a stamped pending event. */
export type AppliedEvent = EventBody & AppliedEnvelope;

/** Applied event of one event type. */
export type AppliedEventOf<T extends EventType> = Extract<AppliedEvent, { type: T }>;

/** Fields every entity record has. They describe the last event that changed the entity. */
export interface RecordMeta {
  readonly id: string;
  /** Entity version. It equals the `entity_version` of the last event that changed it. */
  readonly version: number;
  /** Seq of the last change. Null when the last change is a pending client event. */
  readonly lastSeq: number | null;
  readonly lastEventId: string;
  /** True when the last change had the conflict flag (D07). */
  readonly conflict: boolean;
  /** Import batch that created the entity, or null. */
  readonly batchId: string | null;
}

/** A record of an entity: the meta fields, the last full state (`data`), and its flags. */
type RecordOf<Data, Flags = unknown> = RecordMeta & { readonly data: Data } & Readonly<Flags>;
type Tombstone = { deleted: boolean };

/** Group settings. Base currency never changes (O7). */
export type GroupRecord = RecordOf<GroupCreatedPayload>;
/** Member with active periods. Never deleted, only archived (D14, I09). */
export type MemberRecord = RecordOf<
  MemberAddedPayload,
  { archived: boolean; archiveReason: MemberArchivedPayload['reason'] | null }
>;
export type ExpenseRecord = RecordOf<ExpenseCreatedPayload, Tombstone>;
export type SettlementRecord = RecordOf<SettlementCreatedPayload, Tombstone>;
export type PresetRecord = RecordOf<PresetCreatedPayload, Tombstone>;
/**
 * Recurring bill definition. Worker fields such as `next_due` are not part of the log.
 * `resumeFrom` is the `resume_from` of the last `recurring.resumed`, or null.
 */
export type RecurringRecord = RecordOf<
  RecurringCreatedPayload,
  { paused: boolean; resumeFrom: string | null; deleted: boolean }
>;
/** Custom category. Archive only. */
export type CategoryRecord = RecordOf<CategoryCreatedPayload, { archived: boolean }>;
/**
 * Monthly budget of the group or of one category (F15-A4). The entity ID follows from the scope
 * (I22), so one scope has one record. `cleared` is the tombstone; `budget.set` brings it back.
 */
export type BudgetRecord = RecordOf<BudgetSetPayload, { cleared: boolean }>;
/** Attachment metadata. `removed` is the tombstone; the object stays for rollback. */
export type AttachmentRecord = RecordOf<AttachmentAddedPayload, { removed: boolean }>;

/** Reference to one entity. */
export interface EntityRef {
  readonly type: EntityType;
  readonly id: string;
}

/** Committed import batch. */
export interface BatchRecord extends RecordMeta {
  /**
   * Payload of `import.committed`, or null for a batch that a `batch.rolled_back` closed before
   * its commit (an abandoned batch: its events never apply).
   */
  readonly data: ImportCommittedPayload | null;
  /** Seq of `import.committed`, or null while it is pending or when the batch has no commit. */
  readonly committedSeq: number | null;
  /** Entities that the batch created, in log order. */
  readonly entities: readonly EntityRef[];
  readonly rolledBack: boolean;
}

/** Record type for each entity type. */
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
}

/** Any entity record. */
export type EntityRecord = RecordByType[EntityType];

/** One version of an entity, kept so that rollback and history can read it. */
export interface Revision {
  /** Type of the event that made this version. */
  readonly eventType: EventType;
  /** False when another entity's event made it (a `batch.rolled_back`). Not a rollback target. */
  readonly direct: boolean;
  /** Full record after the event. */
  readonly record: EntityRecord;
}

/** An applied event with the conflict flag, for the conflict notice (D07). */
export interface ConflictNotice {
  readonly eventId: string;
  readonly seq: number | null;
  readonly entityType: EntityType;
  readonly entityId: string;
  /** Version that the event made. The superseded version is `version - 1` in the history. */
  readonly version: number;
}

/** Read-only map from entity ID to record. */
export type RecordMap<R> = Readonly<Record<string, R>>;

/** Current group state: the projection of the log (D04). */
export interface ProjectionState {
  /** Group of the log. Null until the first event or when not given to `emptyState`. */
  readonly groupId: string | null;
  /** Highest confirmed seq applied. 0 for an empty state. */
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
  /** Every version of every entity, oldest first. */
  readonly history: Readonly<Record<string, readonly Revision[]>>;
  /** Batch events that wait for `import.committed`. The projection ignores them until then. */
  readonly stagedBatches: Readonly<Record<string, readonly AppliedEvent[]>>;
  /** Applied events with the conflict flag, in apply order. */
  readonly conflicts: readonly ConflictNotice[];
  /** IDs of pending client events layered on this state. Empty for a confirmed state. */
  readonly pendingEventIds: readonly string[];
  /**
   * Expense ID for each recurring bill and run date (key `occurrenceKey`) that an
   * `expense.created` claimed (I13). It never shrinks: like the server's `recurring_occurrences`
   * table, a delete, an edit, or a rollback of that expense keeps the claim.
   */
  readonly occurrences: Readonly<Record<string, string>>;
  /**
   * Refund IDs for each expense that an `expense.created` with `refund_of` named (I29, D39), in
   * log order. A refund's link is fixed when it is created, so the list never shrinks: a deleted
   * refund stays in it and counts again once restored.
   */
  readonly refunds: Readonly<Record<string, readonly string[]>>;
}

/**
 * A state with the lookups that a fold keeps in step with its records (the working state of a
 * `ProjectionBuilder`), so a check reads them in O(1) instead of scanning a map (Fable review S5).
 */
export interface IndexedState extends ProjectionState {
  /** True when a custom category, archived or not, names `id` as its parent. */
  hasSubcategories(id: string): boolean;
  /** Custom categories that are not archived. */
  liveCategoryCount(): number;
  /** ID of the budget, cleared or not, of `scope` (null for the group budget), or undefined. */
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
    history: {},
    stagedBatches: {},
    conflicts: [],
    pendingEventIds: [],
    occurrences: {},
    refunds: {},
  };
}

/** Key of `ProjectionState.occurrences`: recurring bill ID and run date (I13). */
export function occurrenceKey(billId: string, occurrenceDate: string): string {
  return `${billId}:${occurrenceDate}`;
}
