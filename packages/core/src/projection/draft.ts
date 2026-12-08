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

type CollectionKey = (typeof COLLECTION_KEY)[keyof typeof COLLECTION_KEY];
type Writable<T> = Record<string, T>;

/**
 * Mutable working copy of a `ProjectionState`, used inside one fold (F2 of the M1 review).
 *
 * Copy-on-write: the draft starts by sharing every map and list of its base state. The first
 * write to a record map, to the history map, or to one entity's revision list in a draft copies
 * that one object; later writes in the same draft mutate the copy. So a fold of n events costs
 * O(n) plus one copy of each map it touches, not one copy of every map per event. `finish`
 * hands the current objects out as a plain state and marks them shared again, so a returned
 * state is never changed afterwards and the input state is never changed at all.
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
  private readonly maps: Record<CollectionKey, Writable<EntityRecord>>;
  private readonly ownedMaps = new Set<CollectionKey>();
  private _history: Writable<Revision[]>;
  private historyOwned = false;
  private ownedRevisions = new Set<string>();
  private _staged: Writable<AppliedEvent[]>;
  private stagedOwned = false;
  private ownedStaged = new Set<string>();
  private _conflicts: ConflictNotice[];
  private conflictsOwned = false;
  private _pending: string[];
  private pendingOwned = false;
  private _occurrences: Writable<string>;
  private occurrencesOwned = false;
  private _refunds: Writable<string[]>;
  private refundsOwned = false;
  private ownedRefundLists = new Set<string>();
  private journal: (() => void)[] | null = null;

  /** Starts a draft that shares everything with `base`. `base` is never changed. */
  constructor(base: ProjectionState) {
    this._groupId = base.groupId;
    this._lastSeq = base.lastSeq;
    this._group = base.group;
    this.maps = {
      members: base.members,
      expenses: base.expenses,
      settlements: base.settlements,
      presets: base.presets,
      recurring: base.recurring,
      categories: base.categories,
      attachments: base.attachments,
      batches: base.batches,
      budgets: base.budgets,
    } as Record<CollectionKey, Writable<EntityRecord>>;
    this._history = base.history as Writable<Revision[]>;
    this._staged = base.stagedBatches as Writable<AppliedEvent[]>;
    this._conflicts = base.conflicts as ConflictNotice[];
    this._pending = base.pendingEventIds as string[];
    this._occurrences = base.occurrences as Writable<string>;
    this._refunds = base.refunds as Writable<string[]>;
  }

  /** Group ID of the draft. */
  get groupId(): string | null {
    return this._groupId;
  }
  /** Highest confirmed seq applied. */
  get lastSeq(): number {
    return this._lastSeq;
  }
  /** Group record, or null. */
  get group(): GroupRecord | null {
    return this._group;
  }
  /** Live member map. */
  get members(): RecordMap<MemberRecord> {
    return this.maps.members as RecordMap<MemberRecord>;
  }
  /** Live expense map. */
  get expenses(): RecordMap<ExpenseRecord> {
    return this.maps.expenses as RecordMap<ExpenseRecord>;
  }
  /** Live settlement map. */
  get settlements(): RecordMap<SettlementRecord> {
    return this.maps.settlements as RecordMap<SettlementRecord>;
  }
  /** Live preset map. */
  get presets(): RecordMap<PresetRecord> {
    return this.maps.presets as RecordMap<PresetRecord>;
  }
  /** Live recurring bill map. */
  get recurring(): RecordMap<RecurringRecord> {
    return this.maps.recurring as RecordMap<RecurringRecord>;
  }
  /** Live category map. */
  get categories(): RecordMap<CategoryRecord> {
    return this.maps.categories as RecordMap<CategoryRecord>;
  }
  /** Live attachment map. */
  get attachments(): RecordMap<AttachmentRecord> {
    return this.maps.attachments as RecordMap<AttachmentRecord>;
  }
  /** Live batch map. */
  get batches(): RecordMap<BatchRecord> {
    return this.maps.batches as RecordMap<BatchRecord>;
  }
  /** Live budget map. */
  get budgets(): RecordMap<BudgetRecord> {
    return this.maps.budgets as RecordMap<BudgetRecord>;
  }
  /** Live history map. */
  get history(): Readonly<Record<string, readonly Revision[]>> {
    return this._history;
  }
  /** Live staged batch map. */
  get stagedBatches(): Readonly<Record<string, readonly AppliedEvent[]>> {
    return this._staged;
  }
  /** Live conflict list. */
  get conflicts(): readonly ConflictNotice[] {
    return this._conflicts;
  }
  /** Live pending event ID list. */
  get pendingEventIds(): readonly string[] {
    return this._pending;
  }
  /** Live recurring run claims (I13). */
  get occurrences(): Readonly<Record<string, string>> {
    return this._occurrences;
  }
  /** Live refund links (I29): refund IDs for each original expense ID. */
  get refunds(): Readonly<Record<string, readonly string[]>> {
    return this._refunds;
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

  /** Stores a record and appends it to the entity history (`direct` false for a batch rollback). */
  put<K extends EntityType>(
    type: K,
    record: RecordByType[K],
    eventType: EventType,
    direct = true,
  ): void {
    this.appendRevision(record.id, { eventType, direct, record: record as EntityRecord });
    if (type === 'group') {
      const before = this._group;
      this.journal?.push(() => (this._group = before));
      this._group = record as GroupRecord;
      return;
    }
    const map = this.ownMap(COLLECTION_KEY[type as Exclude<EntityType, 'group'>]);
    this.setKey(map, record.id, record as EntityRecord);
  }

  /** Appends a staged batch event. */
  stage(batchId: string, event: AppliedEvent): void {
    const staged = this.ownStaged();
    this.appendTo(staged, this.ownedStaged, batchId, event);
  }

  /**
   * Removes the staged events of a batch. Copies the staged map (one entry per open batch, so
   * small), which keeps the key order of the other batches and makes the undo exact.
   */
  unstage(batchId: string): void {
    if (!Object.hasOwn(this._staged, batchId)) return;
    const before = this._staged;
    const beforeOwned = this.stagedOwned;
    const owned = this.ownedStaged.has(batchId);
    this.journal?.push(() => {
      this._staged = before;
      this.stagedOwned = beforeOwned;
      if (owned) this.ownedStaged.add(batchId);
    });
    const next: Writable<AppliedEvent[]> = {};
    for (const [id, list] of Object.entries(before)) if (id !== batchId) next[id] = list;
    this._staged = next;
    this.stagedOwned = true;
    this.ownedStaged.delete(batchId);
  }

  /** Appends a conflict notice. */
  addConflict(notice: ConflictNotice): void {
    if (!this.conflictsOwned) {
      const before = this._conflicts;
      this.journal?.push(() => {
        this._conflicts = before;
        this.conflictsOwned = false;
      });
      this._conflicts = [...before];
      this.conflictsOwned = true;
    }
    const list = this._conflicts;
    this.journal?.push(() => list.pop());
    list.push(notice);
  }

  /** Appends the ID of a pending client event. */
  addPending(eventId: string): void {
    if (!this.pendingOwned) {
      const before = this._pending;
      this.journal?.push(() => {
        this._pending = before;
        this.pendingOwned = false;
      });
      this._pending = [...before];
      this.pendingOwned = true;
    }
    const list = this._pending;
    this.journal?.push(() => list.pop());
    list.push(eventId);
  }

  /** Records that `expenseId` claims a recurring bill run (I13). The caller checked the key is free. */
  claimOccurrence(key: string, expenseId: string): void {
    if (!this.occurrencesOwned) {
      const before = this._occurrences;
      this.journal?.push(() => {
        this._occurrences = before;
        this.occurrencesOwned = false;
      });
      this._occurrences = copyRecord(before);
      this.occurrencesOwned = true;
    }
    this.setKey(this._occurrences, key, expenseId);
  }

  /** Records that `refundId` gives money back for `originalId` (I29). The caller checked the link. */
  linkRefund(originalId: string, refundId: string): void {
    if (!this.refundsOwned) {
      const before = this._refunds;
      this.journal?.push(() => {
        this._refunds = before;
        this.refundsOwned = false;
      });
      this._refunds = copyRecord(before);
      this.refundsOwned = true;
    }
    this.appendTo(this._refunds, this.ownedRefundLists, originalId, refundId);
  }

  /**
   * Returns the draft as a plain state and marks every object shared, so later writes copy
   * again. O(1). The returned state is never changed by this draft.
   */
  finish(): ProjectionState {
    if (this.journal !== null) throw new Error('finish() inside begin(); commit or roll back');
    this.ownedMaps.clear();
    this.historyOwned = false;
    this.ownedRevisions = new Set();
    this.stagedOwned = false;
    this.ownedStaged = new Set();
    this.conflictsOwned = false;
    this.pendingOwned = false;
    this.occurrencesOwned = false;
    this.refundsOwned = false;
    this.ownedRefundLists = new Set();
    return {
      groupId: this._groupId,
      lastSeq: this._lastSeq,
      group: this._group,
      members: this.maps.members as RecordMap<MemberRecord>,
      expenses: this.maps.expenses as RecordMap<ExpenseRecord>,
      settlements: this.maps.settlements as RecordMap<SettlementRecord>,
      presets: this.maps.presets as RecordMap<PresetRecord>,
      recurring: this.maps.recurring as RecordMap<RecurringRecord>,
      categories: this.maps.categories as RecordMap<CategoryRecord>,
      attachments: this.maps.attachments as RecordMap<AttachmentRecord>,
      batches: this.maps.batches as RecordMap<BatchRecord>,
      budgets: this.maps.budgets as RecordMap<BudgetRecord>,
      history: this._history,
      stagedBatches: this._staged,
      conflicts: this._conflicts,
      pendingEventIds: this._pending,
      occurrences: this._occurrences,
      refunds: this._refunds,
    };
  }

  private ownMap(key: CollectionKey): Writable<EntityRecord> {
    if (!this.ownedMaps.has(key)) {
      const before = this.maps[key];
      this.journal?.push(() => {
        this.maps[key] = before;
        this.ownedMaps.delete(key);
      });
      this.maps[key] = copyRecord(before);
      this.ownedMaps.add(key);
    }
    return this.maps[key];
  }

  private ownHistory(): Writable<Revision[]> {
    if (!this.historyOwned) {
      const before = this._history;
      this.journal?.push(() => {
        this._history = before;
        this.historyOwned = false;
      });
      this._history = copyRecord(before);
      this.historyOwned = true;
    }
    return this._history;
  }

  private ownStaged(): Writable<AppliedEvent[]> {
    if (!this.stagedOwned) {
      const before = this._staged;
      this.journal?.push(() => {
        this._staged = before;
        this.stagedOwned = false;
      });
      this._staged = copyRecord(before);
      this.stagedOwned = true;
    }
    return this._staged;
  }

  private appendRevision(id: string, revision: Revision): void {
    this.appendTo(this.ownHistory(), this.ownedRevisions, id, revision);
  }

  /** Appends `item` to `map[id]`, copying a list this draft does not own yet. */
  private appendTo<T>(map: Writable<T[]>, owned: Set<string>, id: string, item: T): void {
    const before = Object.hasOwn(map, id) ? map[id] : undefined;
    if (before === undefined || !owned.has(id)) {
      const set = owned;
      this.journal?.push(() => {
        if (before === undefined) delete map[id];
        else map[id] = before;
        set.delete(id);
      });
      map[id] = before === undefined ? [item] : [...before, item];
      owned.add(id);
      return;
    }
    this.journal?.push(() => before.pop());
    before.push(item);
  }

  private setKey<T>(map: Writable<T>, id: string, value: T): void {
    if (this.journal !== null) {
      const had = Object.hasOwn(map, id);
      const before = map[id] as T;
      this.journal?.push(() => {
        if (had) map[id] = before;
        else delete map[id];
      });
    }
    map[id] = value;
  }
}
