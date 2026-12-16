import type { EntityType, EventType } from '@balance/schema';
import { SPREAD_COPY_MAX_KEYS } from './constants';
import { COLLECTION_KEY } from './records';
import type {
  AppliedEvent,
  BatchRecord,
  BudgetRecord,
  CategoryRecord,
  ConflictNotice,
  EntityRecord,
  ExpenseRecord,
  GroupRecord,
  MemberRecord,
  PresetRecord,
  ProjectionState,
  RecordByType,
  RecordMap,
  RecurringRecord,
  Revision,
  AttachmentRecord,
  SettlementRecord,
} from './state';

/**
 * Shallow copy of a record map with the same key order as a spread. On maps with many keys a
 * key loop is about twice as fast as `{ ...map }`; this copy is the one O(size) step of a draft.
 */
function copyRecord<T>(map: Readonly<Record<string, T>>): Record<string, T> {
  const keys = Object.keys(map);
  if (keys.length < SPREAD_COPY_MAX_KEYS) return { ...map };
  const out: Record<string, T> = {};
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i] as string;
    out[key] = map[key] as T;
  }
  return out;
}

type Writable<T> = Record<string, T>;

/** The maps and lists of a state that a draft copies on first write, in state key order. */
const SLOT_KEYS = [
  ...Object.values(COLLECTION_KEY),
  'history',
  'stagedBatches',
  'conflicts',
  'pendingEventIds',
  'occurrences',
  'refunds',
] as const;
type SlotKey = (typeof SLOT_KEYS)[number];

interface Slots {
  history: Writable<Revision[]>;
  stagedBatches: Writable<AppliedEvent[]>;
  conflicts: ConflictNotice[];
  pendingEventIds: string[];
  occurrences: Writable<string>;
  refunds: Writable<string[]>;
}
type SlotOf<K extends SlotKey> = K extends keyof Slots ? Slots[K] : Writable<EntityRecord>;

/** Slots whose entries are lists that the draft also copies on first append. */
type ListSlot = 'history' | 'stagedBatches' | 'refunds';

/**
 * Mutable working copy of a `ProjectionState`, used inside one fold (F2 of the M1 review).
 *
 * Copy-on-write: the draft starts by sharing every map and list of its base state. The first
 * write to a map or list, or to one entity's revision list, in a draft copies that one object;
 * later writes in the same draft mutate the copy. So a fold of n events costs O(n) plus one copy
 * of each map it touches, not one copy of every map per event. `finish` hands the current
 * objects out as a plain state and marks them shared again, so a returned state is never
 * changed afterwards and the input state is never changed at all.
 *
 * Optional journal: between `begin` and `commit` every write records how to undo it, and
 * `rollback` restores the draft to the `begin` point. Used where a failed event must leave no
 * trace (pending events, server push validation). Without a journal no undo step is made.
 *
 * The draft is itself a `ProjectionState` (read-only getters), so the read helpers and checks
 * take it as they are. Its maps are live: do not keep a reference across writes.
 */
export class Draft implements ProjectionState {
  private _groupId: string | null;
  private _lastSeq: number;
  private _group: GroupRecord | null;
  private readonly slots = {} as { [K in SlotKey]: SlotOf<K> };
  private readonly ownedSlots = new Set<SlotKey>();
  private ownedLists = {
    history: new Set<string>(),
    stagedBatches: new Set<string>(),
    refunds: new Set<string>(),
  };
  private journal: (() => void)[] | null = null;

  /** Starts a draft that shares everything with `base`. `base` is never changed. */
  constructor(base: ProjectionState) {
    this._groupId = base.groupId;
    this._lastSeq = base.lastSeq;
    this._group = base.group;
    const slots = this.slots as Record<SlotKey, unknown>;
    for (const key of SLOT_KEYS) slots[key] = base[key];
  }

  get groupId(): string | null {
    return this._groupId;
  }
  get lastSeq(): number {
    return this._lastSeq;
  }
  get group(): GroupRecord | null {
    return this._group;
  }
  get members(): RecordMap<MemberRecord> {
    return this.slots.members as RecordMap<MemberRecord>;
  }
  get expenses(): RecordMap<ExpenseRecord> {
    return this.slots.expenses as RecordMap<ExpenseRecord>;
  }
  get settlements(): RecordMap<SettlementRecord> {
    return this.slots.settlements as RecordMap<SettlementRecord>;
  }
  get presets(): RecordMap<PresetRecord> {
    return this.slots.presets as RecordMap<PresetRecord>;
  }
  get recurring(): RecordMap<RecurringRecord> {
    return this.slots.recurring as RecordMap<RecurringRecord>;
  }
  get categories(): RecordMap<CategoryRecord> {
    return this.slots.categories as RecordMap<CategoryRecord>;
  }
  get attachments(): RecordMap<AttachmentRecord> {
    return this.slots.attachments as RecordMap<AttachmentRecord>;
  }
  get batches(): RecordMap<BatchRecord> {
    return this.slots.batches as RecordMap<BatchRecord>;
  }
  get budgets(): RecordMap<BudgetRecord> {
    return this.slots.budgets as RecordMap<BudgetRecord>;
  }
  get history(): Readonly<Record<string, readonly Revision[]>> {
    return this.slots.history;
  }
  get stagedBatches(): Readonly<Record<string, readonly AppliedEvent[]>> {
    return this.slots.stagedBatches;
  }
  get conflicts(): readonly ConflictNotice[] {
    return this.slots.conflicts;
  }
  get pendingEventIds(): readonly string[] {
    return this.slots.pendingEventIds;
  }
  get occurrences(): Readonly<Record<string, string>> {
    return this.slots.occurrences;
  }
  get refunds(): Readonly<Record<string, readonly string[]>> {
    return this.slots.refunds;
  }

  /** Starts recording undo steps. Nested calls are not supported. */
  begin(): void {
    this.journal = [];
  }

  /** Keeps the writes since `begin`. */
  commit(): void {
    this.journal = null;
  }

  /** Undoes every write since `begin`, newest first. */
  rollback(): void {
    const journal = this.journal;
    this.journal = null;
    if (journal === null) return;
    for (let i = journal.length - 1; i >= 0; i--) journal[i]?.();
  }

  /** Sets the group ID of the state. */
  setGroupId(groupId: string): void {
    const before = this._groupId;
    this.journal?.push(() => (this._groupId = before));
    this._groupId = groupId;
  }

  /** Sets the highest confirmed seq. */
  setLastSeq(seq: number): void {
    const before = this._lastSeq;
    this.journal?.push(() => (this._lastSeq = before));
    this._lastSeq = seq;
  }

  /**
   * Stores a record and appends it to the entity history. `direct` is false when another
   * entity's event made the version (a `batch.rolled_back`). Amortised O(1).
   */
  put<K extends EntityType>(
    type: K,
    record: RecordByType[K],
    eventType: EventType,
    direct = true,
  ): void {
    const revision: Revision = { eventType, direct, record: record as EntityRecord };
    this.appendTo('history', record.id, revision);
    if (type === 'group') {
      const before = this._group;
      this.journal?.push(() => (this._group = before));
      this._group = record as GroupRecord;
      return;
    }
    const map = this.own(COLLECTION_KEY[type as Exclude<EntityType, 'group'>]);
    this.setKey(map, record.id, record as EntityRecord);
  }

  /** Appends a staged batch event. */
  stage(batchId: string, event: AppliedEvent): void {
    this.appendTo('stagedBatches', batchId, event);
  }

  /**
   * Removes the staged events of a batch. Copies the staged map (one entry per open batch, so
   * small), which keeps the key order of the other batches and makes the undo exact.
   */
  unstage(batchId: string): void {
    const before = this.slots.stagedBatches;
    if (!Object.hasOwn(before, batchId)) return;
    const beforeOwned = this.ownedSlots.has('stagedBatches');
    const owned = this.ownedLists.stagedBatches;
    const listOwned = owned.has(batchId);
    this.journal?.push(() => {
      this.slots.stagedBatches = before;
      if (!beforeOwned) this.ownedSlots.delete('stagedBatches');
      if (listOwned) owned.add(batchId);
    });
    const next: Writable<AppliedEvent[]> = {};
    for (const [id, list] of Object.entries(before)) if (id !== batchId) next[id] = list;
    this.slots.stagedBatches = next;
    this.ownedSlots.add('stagedBatches');
    owned.delete(batchId);
  }

  /** Appends a conflict notice. */
  addConflict(notice: ConflictNotice): void {
    this.pushTo(this.own('conflicts'), notice);
  }

  /** Appends the ID of a pending client event. */
  addPending(eventId: string): void {
    this.pushTo(this.own('pendingEventIds'), eventId);
  }

  /** Records that `expenseId` claims a recurring bill run (I13). The caller checked the key is free. */
  claimOccurrence(key: string, expenseId: string): void {
    this.setKey(this.own('occurrences'), key, expenseId);
  }

  /** Records that `refundId` gives money back for `originalId` (I29). The caller checked the link. */
  linkRefund(originalId: string, refundId: string): void {
    this.appendTo('refunds', originalId, refundId);
  }

  /**
   * Returns the draft as a plain state and marks every object shared, so later writes copy
   * again. O(1). The returned state is never changed by this draft.
   */
  finish(): ProjectionState {
    if (this.journal !== null) throw new Error('finish() inside begin(); commit or roll back');
    this.ownedSlots.clear();
    this.ownedLists = { history: new Set(), stagedBatches: new Set(), refunds: new Set() };
    return {
      groupId: this._groupId,
      lastSeq: this._lastSeq,
      group: this._group,
      ...(this.slots as unknown as Omit<ProjectionState, 'groupId' | 'lastSeq' | 'group'>),
    };
  }

  /** Returns the slot, copying it first when this draft does not own it yet. */
  private own<K extends SlotKey>(key: K): SlotOf<K> {
    if (!this.ownedSlots.has(key)) {
      const before = this.slots[key];
      this.journal?.push(() => {
        this.slots[key] = before;
        this.ownedSlots.delete(key);
      });
      const copy: unknown = Array.isArray(before)
        ? [...(before as unknown[])]
        : copyRecord(before as Writable<unknown>);
      this.slots[key] = copy as (typeof this.slots)[K];
      this.ownedSlots.add(key);
    }
    return this.slots[key];
  }

  /** Appends `item` to the list under `id` in a list slot, copying a list not owned yet. */
  private appendTo<K extends ListSlot>(key: K, id: string, item: SlotOf<K>[string][number]): void {
    const map = this.own(key) as Writable<unknown[]>;
    const owned = this.ownedLists[key];
    const before = Object.hasOwn(map, id) ? map[id] : undefined;
    if (before !== undefined && owned.has(id)) {
      this.pushTo(before, item);
      return;
    }
    this.journal?.push(() => {
      if (before === undefined) delete map[id];
      else map[id] = before;
      owned.delete(id);
    });
    map[id] = before === undefined ? [item] : [...before, item];
    owned.add(id);
  }

  private pushTo<T>(list: T[], item: T): void {
    this.journal?.push(() => list.pop());
    list.push(item);
  }

  private setKey<T>(map: Writable<T>, id: string, value: T): void {
    if (this.journal !== null) {
      const had = Object.hasOwn(map, id);
      const before = map[id] as T;
      this.journal.push(() => {
        if (had) map[id] = before;
        else delete map[id];
      });
    }
    map[id] = value;
  }
}
