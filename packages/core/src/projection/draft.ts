import type { EntityType, EventType } from '@balance/schema';
import { ownEntry } from '../lookup';
import { liveRefunds } from '../refund/rules';
import { countRefund, tallyRefunds, type RefundTally } from '../refund/tally';
import { SPREAD_COPY_MAX_KEYS } from './constants';
import { BudgetScopeIndex, CategoryIndex } from './indexes';
import type {
  AppliedEvent,
  BatchRecord,
  BudgetRecord,
  CategoryRecord,
  ConflictNotice,
  ExpenseRecord,
  GroupRecord,
  MemberRecord,
  PresetRecord,
  IndexedState,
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
  for (const key of keys) {
    const value = map[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

type Journal = (() => void)[] | null;

/**
 * One map or list of a draft. It shares the object of the base state until the first write,
 * which copies it (`own`); `share` marks the current object shared again once a state hands it
 * out. `R` is the read-only type that readers see, `W` the draft's own writable copy.
 */
class Slot<R, W extends R> {
  /** The object that readers see: the shared one, or the draft's own copy. */
  view: R;
  /** The draft's own copy, or null while the object is shared. */
  mine: W | null = null;

  constructor(
    view: R,
    private readonly copy: (shared: R) => W,
  ) {
    this.view = view;
  }

  /** Returns the draft's own object, copying the shared one first. */
  own(journal: Journal): W {
    if (this.mine !== null) return this.mine;
    const before = this.view;
    journal?.push(() => {
      this.view = before;
      this.mine = null;
    });
    const copy = this.copy(before);
    this.view = copy;
    this.mine = copy;
    return copy;
  }

  share(): void {
    this.mine = null;
  }
}

type MapSlot<T> = Slot<Readonly<Record<string, T>>, Record<string, T>>;

function mapSlot<T>(view: Readonly<Record<string, T>>): MapSlot<T> {
  return new Slot(view, copyRecord);
}

function listSlot<T>(view: readonly T[]): Slot<readonly T[], T[]> {
  return new Slot(view, (shared) => [...shared]);
}

/** A map of lists of a draft: the map and each list in it are copied on first write. */
class ListMapSlot<T> {
  readonly map: MapSlot<readonly T[]>;
  /** The lists this draft owns, by key: an append pushes to them in place. */
  readonly lists = new Map<string, T[]>();

  constructor(view: Readonly<Record<string, readonly T[]>>) {
    this.map = mapSlot(view);
  }

  /** Appends `item` to the list under `id`, copying a list the draft does not own yet. */
  append(id: string, item: T, journal: Journal): void {
    const mine = this.lists.get(id);
    if (mine !== undefined) {
      journal?.push(() => mine.pop());
      mine.push(item);
      return;
    }
    const map = this.map.own(journal);
    const before = Object.hasOwn(map, id) ? map[id] : undefined;
    journal?.push(() => {
      if (before === undefined) delete map[id];
      else map[id] = before;
      this.lists.delete(id);
    });
    const list = before === undefined ? [item] : [...before, item];
    map[id] = list;
    this.lists.set(id, list);
  }

  share(): void {
    this.map.share();
    this.lists.clear();
  }
}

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
export class Draft implements IndexedState {
  /** How `put` stores a record of each entity type. */
  private static readonly STORES: {
    readonly [K in EntityType]: (draft: Draft, record: RecordByType[K]) => void;
  } = {
    group: (d, r) => d.setGroup(r),
    member: (d, r) => d.setKey(d.slots.members.own(d.journal), r.id, r),
    expense: (d, r) => {
      d.retally(r);
      d.setKey(d.slots.expenses.own(d.journal), r.id, r);
    },
    settlement: (d, r) => d.setKey(d.slots.settlements.own(d.journal), r.id, r),
    preset: (d, r) => d.setKey(d.slots.presets.own(d.journal), r.id, r),
    recurring: (d, r) => d.setKey(d.slots.recurring.own(d.journal), r.id, r),
    category: (d, r) => {
      d.indexCategory(r);
      d.setKey(d.slots.categories.own(d.journal), r.id, r);
    },
    attachment: (d, r) => d.setKey(d.slots.attachments.own(d.journal), r.id, r),
    batch: (d, r) => d.setKey(d.slots.batches.own(d.journal), r.id, r),
    budget: (d, r) => {
      d.indexBudget(r);
      d.setKey(d.slots.budgets.own(d.journal), r.id, r);
    },
  };

  private _groupId: string | null;
  private _lastSeq: number;
  private _group: GroupRecord | null;
  private readonly slots;
  private journal: Journal = null;
  /** Refund sums of originals that a check read, kept in step by `put` (see `refundTally`). */
  private readonly refundTallies = new Map<string, RefundTally>();
  /** Category counts, built on the first read in this draft and kept in step by `put`. */
  private categoryIndex: CategoryIndex | null = null;
  /** Budget of each scope, built on the first read in this draft and kept in step by `put`. */
  private budgetIndex: BudgetScopeIndex | null = null;

  /** Starts a draft that shares everything with `base`. `base` is never changed. */
  constructor(base: ProjectionState) {
    this._groupId = base.groupId;
    this._lastSeq = base.lastSeq;
    this._group = base.group;
    this.slots = {
      members: mapSlot(base.members),
      expenses: mapSlot(base.expenses),
      settlements: mapSlot(base.settlements),
      presets: mapSlot(base.presets),
      recurring: mapSlot(base.recurring),
      categories: mapSlot(base.categories),
      attachments: mapSlot(base.attachments),
      batches: mapSlot(base.batches),
      budgets: mapSlot(base.budgets),
      history: new ListMapSlot(base.history),
      stagedBatches: new ListMapSlot(base.stagedBatches),
      conflicts: listSlot(base.conflicts),
      pendingEventIds: listSlot(base.pendingEventIds),
      occurrences: mapSlot(base.occurrences),
      refunds: new ListMapSlot(base.refunds),
    };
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
    return this.slots.members.view;
  }
  get expenses(): RecordMap<ExpenseRecord> {
    return this.slots.expenses.view;
  }
  get settlements(): RecordMap<SettlementRecord> {
    return this.slots.settlements.view;
  }
  get presets(): RecordMap<PresetRecord> {
    return this.slots.presets.view;
  }
  get recurring(): RecordMap<RecurringRecord> {
    return this.slots.recurring.view;
  }
  get categories(): RecordMap<CategoryRecord> {
    return this.slots.categories.view;
  }
  get attachments(): RecordMap<AttachmentRecord> {
    return this.slots.attachments.view;
  }
  get batches(): RecordMap<BatchRecord> {
    return this.slots.batches.view;
  }
  get budgets(): RecordMap<BudgetRecord> {
    return this.slots.budgets.view;
  }
  get history(): Readonly<Record<string, readonly Revision[]>> {
    return this.slots.history.map.view;
  }
  get stagedBatches(): Readonly<Record<string, readonly AppliedEvent[]>> {
    return this.slots.stagedBatches.map.view;
  }
  get conflicts(): readonly ConflictNotice[] {
    return this.slots.conflicts.view;
  }
  get pendingEventIds(): readonly string[] {
    return this.slots.pendingEventIds.view;
  }
  get occurrences(): Readonly<Record<string, string>> {
    return this.slots.occurrences.view;
  }
  get refunds(): Readonly<Record<string, readonly string[]>> {
    return this.slots.refunds.map.view;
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
    const revision: Revision = { eventType, direct, record };
    this.slots.history.append(record.id, revision, this.journal);
    Draft.STORES[type](this, record);
  }

  private setGroup(record: GroupRecord): void {
    const before = this._group;
    this.journal?.push(() => (this._group = before));
    this._group = record;
  }

  /** Appends a staged batch event. */
  stage(batchId: string, event: AppliedEvent): void {
    this.slots.stagedBatches.append(batchId, event, this.journal);
  }

  /**
   * Removes the staged events of a batch. Copies the staged map (one entry per open batch, so
   * small), which keeps the key order of the other batches and makes the undo exact.
   */
  unstage(batchId: string): void {
    const slot = this.slots.stagedBatches;
    const before = slot.map.view;
    if (!Object.hasOwn(before, batchId)) return;
    const beforeMine = slot.map.mine;
    const list = slot.lists.get(batchId);
    this.journal?.push(() => {
      slot.map.view = before;
      slot.map.mine = beforeMine;
      if (list !== undefined) slot.lists.set(batchId, list);
    });
    const next: Record<string, readonly AppliedEvent[]> = {};
    for (const [id, events] of Object.entries(before)) if (id !== batchId) next[id] = events;
    slot.map.view = next;
    slot.map.mine = next;
    slot.lists.delete(batchId);
  }

  /** Appends a conflict notice. */
  addConflict(notice: ConflictNotice): void {
    this.pushTo(this.slots.conflicts.own(this.journal), notice);
  }

  /** Appends the ID of a pending client event. */
  addPending(eventId: string): void {
    this.pushTo(this.slots.pendingEventIds.own(this.journal), eventId);
  }

  /** Records that `expenseId` claims a recurring bill run (I13). The caller checked the key is free. */
  claimOccurrence(key: string, expenseId: string): void {
    this.setKey(this.slots.occurrences.own(this.journal), key, expenseId);
  }

  /** Records that `refundId` gives money back for `originalId` (I29). The caller checked the link. */
  linkRefund(originalId: string, refundId: string): void {
    this.slots.refunds.append(originalId, refundId, this.journal);
  }

  /**
   * The sums of the live refunds of `originalId` (I29), for the refund link check. Counted from
   * the state on the first read in this draft, then changed by each stored refund of the
   * original, so a fold of n refunds of one expense is O(n), not O(n²) (Fable review S2). An undo
   * drops the tallies it touched; the next read counts them again.
   */
  refundTally(originalId: string): RefundTally {
    let tally = this.refundTallies.get(originalId);
    if (tally === undefined) {
      tally = tallyRefunds(liveRefunds(this, originalId));
      this.refundTallies.set(originalId, tally);
      this.dropTallyOnUndo(originalId);
    }
    return tally;
  }

  /** Changes the tally of the original of a refund record that is about to be stored. */
  private retally(next: ExpenseRecord): void {
    const link = next.data.refund_of;
    const tally = link === undefined ? undefined : this.refundTallies.get(link);
    if (link === undefined || tally === undefined) return;
    this.dropTallyOnUndo(link);
    const prev = ownEntry(this.expenses, next.id);
    if (prev !== undefined && prev.data.refund_of !== link) {
      // A link never changes (I29); if one ever did, count again from the state.
      this.refundTallies.delete(link);
      return;
    }
    if (prev !== undefined && !prev.deleted) countRefund(tally, prev, -1);
    if (!next.deleted) countRefund(tally, next, 1);
  }

  hasSubcategories(id: string): boolean {
    return this.categoryCounts().hasSubcategories(id);
  }

  liveCategoryCount(): number {
    return this.categoryCounts().liveCount();
  }

  budgetWithScope(scope: string | null): string | undefined {
    this.budgetIndex ??= new BudgetScopeIndex(this.budgets);
    return this.budgetIndex.budgetOf(scope);
  }

  private categoryCounts(): CategoryIndex {
    this.categoryIndex ??= new CategoryIndex(this.categories);
    return this.categoryIndex;
  }

  /**
   * Moves the category index from the stored record to `next`. The undo step runs whether or not
   * the index exists yet: an index built later in the same event counts `next` already, since it
   * reads the state, so an undo must take `next` out of it too.
   */
  private indexCategory(next: CategoryRecord): void {
    const prev = ownEntry(this.categories, next.id);
    this.categoryIndex?.move(prev, next);
    this.journal?.push(() => this.categoryIndex?.move(next, prev));
  }

  /** Adds a new budget to the scope index, with the same undo rule as `indexCategory`. */
  private indexBudget(next: BudgetRecord): void {
    if (ownEntry(this.budgets, next.id) !== undefined) return;
    this.budgetIndex?.add(next);
    this.journal?.push(() => this.budgetIndex?.remove(next));
  }

  private dropTallyOnUndo(originalId: string): void {
    this.journal?.push(() => this.refundTallies.delete(originalId));
  }

  /**
   * Returns the draft as a plain state and marks every object shared, so later writes copy
   * again. O(1). The returned state is never changed by this draft.
   */
  finish(): ProjectionState {
    if (this.journal !== null) throw new Error('finish() inside begin(); commit or roll back');
    for (const slot of Object.values(this.slots)) slot.share();
    return {
      groupId: this._groupId,
      lastSeq: this._lastSeq,
      group: this._group,
      members: this.members,
      expenses: this.expenses,
      settlements: this.settlements,
      presets: this.presets,
      recurring: this.recurring,
      categories: this.categories,
      attachments: this.attachments,
      batches: this.batches,
      budgets: this.budgets,
      history: this.history,
      stagedBatches: this.stagedBatches,
      conflicts: this.conflicts,
      pendingEventIds: this.pendingEventIds,
      occurrences: this.occurrences,
      refunds: this.refunds,
    };
  }

  private pushTo<T>(list: T[], item: T): void {
    this.journal?.push(() => list.pop());
    list.push(item);
  }

  private setKey<T>(map: Record<string, T>, id: string, value: T): void {
    const journal = this.journal;
    if (journal !== null) {
      const before = Object.hasOwn(map, id) ? map[id] : undefined;
      journal.push(() => {
        if (before !== undefined) map[id] = before;
        else delete map[id];
      });
    }
    map[id] = value;
  }
}
