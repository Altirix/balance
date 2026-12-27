import type { EntityType, EventType } from '@balance/schema';
import { at, keysOf, ownEntry } from '../lookup';
import { liveRefunds } from '../refund/rules';
import { countRefund, tallyRefunds, type RefundTally } from '../refund/tally';
import {
  emptyState,
  type AppliedEvent,
  type AttachmentRecord,
  type BatchRecord,
  type BudgetRecord,
  type CategoryRecord,
  type CommentRecord,
  type ItemNameRecord,
  type ConflictNotice,
  type ExpenseRecord,
  type GroupRecord,
  type IndexedState,
  type MemberRecord,
  type PresetRecord,
  type ProjectionState,
  type RecordByType,
  type RecordMap,
  type RecurringRecord,
  type Revision,
  type SettlementRecord,
} from './state';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type StateKey = keyof ProjectionState;
const STATE_KEYS = keysOf(emptyState());

interface MapEntries {
  members: MemberRecord;
  expenses: ExpenseRecord;
  settlements: SettlementRecord;
  presets: PresetRecord;
  recurring: RecurringRecord;
  categories: CategoryRecord;
  attachments: AttachmentRecord;
  batches: BatchRecord;
  budgets: BudgetRecord;
  comments: CommentRecord;
  itemNames: ItemNameRecord;
  occurrences: string;
}
interface ListItems {
  history: Revision;
  stagedBatches: AppliedEvent;
  refunds: string;
}
type Maps = { -readonly [K in keyof MapEntries]: RecordMap<MapEntries[K]> };
type ListMaps = { -readonly [K in keyof ListItems]: RecordMap<readonly ListItems[K][]> };
type Journal = (() => void)[] | null;

function copyField<K extends StateKey>(
  to: Mutable<ProjectionState>,
  from: ProjectionState,
  key: K,
) {
  to[key] = from[key];
}

/** A spread is fastest on small maps, a key loop on large ones (security review F2). */
function copyMap<M extends object>(map: M): M;
function copyMap(map: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const keys = Object.keys(map);
  if (keys.length < 1_000) return { ...map };
  const out: Record<string, unknown> = {};
  for (const key of keys) out[key] = map[key];
  return out;
}

/**
 * An index of a list, cached by list object. Lists of a state only grow (an undo pops the tail,
 * which the last-item check catches), so a cached index only reads the new tail: reading it once
 * per event keeps a fold linear.
 */
export function tailIndex<T, A>(
  init: () => A,
  add: (index: A, item: T) => void,
): (list: readonly T[]) => A {
  const cache = new WeakMap<readonly T[], { length: number; last: T | undefined; index: A }>();
  return (list) => {
    let entry = cache.get(list);
    if (
      entry === undefined ||
      entry.length > list.length ||
      list[entry.length - 1] !== entry.last
    ) {
      entry = { length: 0, last: undefined, index: init() };
      cache.set(list, entry);
    }
    for (let i = entry.length; i < list.length; i++) add(entry.index, at(list, i));
    entry.length = list.length;
    entry.last = list[list.length - 1];
    return entry.index;
  };
}

/** Sub-category and live counts of the custom categories (I27, the API's category limit). */
class CategoryIndex {
  readonly children = new Map<string, number>();
  live = 0;

  constructor(categories: RecordMap<CategoryRecord>) {
    for (const record of Object.values(categories)) this.move(undefined, record);
  }

  move(from: CategoryRecord | undefined, to: CategoryRecord | undefined): void {
    if (from !== undefined) this.count(from, -1);
    if (to !== undefined) this.count(to, 1);
  }

  private count(record: CategoryRecord, step: 1 | -1): void {
    if (!record.archived) this.live += step;
    const parent = record.data.parent_id;
    if (parent === undefined) return;
    const next = (this.children.get(parent) ?? 0) + step;
    if (next === 0) this.children.delete(parent);
    else this.children.set(parent, next);
  }
}

/**
 * Budget ID of each scope (I22). The scope never changes, so only a new budget adds an entry.
 * With two budgets of one scope (a state I22 forbids) the first in key order wins, as a scan.
 */
class BudgetScopeIndex {
  readonly byScope = new Map<string | null, string>();

  constructor(budgets: RecordMap<BudgetRecord>) {
    for (const record of Object.values(budgets)) this.add(record);
  }

  add(record: BudgetRecord): void {
    if (!this.byScope.has(record.data.category_id)) {
      this.byScope.set(record.data.category_id, record.id);
    }
  }

  remove(record: BudgetRecord): void {
    if (this.byScope.get(record.data.category_id) === record.id) {
      this.byScope.delete(record.data.category_id);
    }
  }
}

/**
 * Copy-on-write working state of one fold (M1 review F2): it copies a map or list of its base on
 * the first write, so a fold costs O(events) plus one copy of each map it touches, and no state
 * it hands out ever changes. Between `begin` and `commit` each write records its undo.
 */
export class Draft implements IndexedState {
  private static readonly STORES: {
    readonly [K in EntityType]: (draft: Draft, record: RecordByType[K]) => void;
  } = {
    group: (d, r) => d.replace('group', r),
    member: (d, r) => d.setEntry('members', r.id, r),
    expense: (d, r) => {
      d.retally(r);
      d.setEntry('expenses', r.id, r);
    },
    settlement: (d, r) => d.setEntry('settlements', r.id, r),
    preset: (d, r) => d.setEntry('presets', r.id, r),
    recurring: (d, r) => d.setEntry('recurring', r.id, r),
    category: (d, r) => {
      d.indexCategory(r);
      d.setEntry('categories', r.id, r);
    },
    attachment: (d, r) => d.setEntry('attachments', r.id, r),
    batch: (d, r) => d.setEntry('batches', r.id, r),
    budget: (d, r) => {
      d.indexBudget(r);
      d.setEntry('budgets', r.id, r);
    },
    comment: (d, r) => d.setEntry('comments', r.id, r),
    item_name: (d, r) => d.setEntry('itemNames', r.id, r),
  };

  declare groupId: string | null;
  declare lastSeq: number;
  declare group: GroupRecord | null;
  declare members: RecordMap<MemberRecord>;
  declare expenses: RecordMap<ExpenseRecord>;
  declare settlements: RecordMap<SettlementRecord>;
  declare presets: RecordMap<PresetRecord>;
  declare recurring: RecordMap<RecurringRecord>;
  declare categories: RecordMap<CategoryRecord>;
  declare attachments: RecordMap<AttachmentRecord>;
  declare batches: RecordMap<BatchRecord>;
  declare budgets: RecordMap<BudgetRecord>;
  declare comments: RecordMap<CommentRecord>;
  declare itemNames: RecordMap<ItemNameRecord>;
  declare history: Readonly<Record<string, readonly Revision[]>>;
  declare stagedBatches: Readonly<Record<string, readonly AppliedEvent[]>>;
  declare conflicts: readonly ConflictNotice[];
  declare pendingEventIds: readonly string[];
  declare occurrences: Readonly<Record<string, string>>;
  declare refunds: Readonly<Record<string, readonly string[]>>;

  private journal: Journal = null;
  /** The maps and lists this draft has copied, so it may change them in place. */
  private owned = new WeakSet<object>();
  /** Refund sums of the originals that a check read, kept in step by `put`. */
  private readonly refundTallies = new Map<string, RefundTally>();
  private categoryIndex: CategoryIndex | null = null;
  private budgetIndex: BudgetScopeIndex | null = null;

  constructor(base: ProjectionState) {
    for (const key of STATE_KEYS) copyField(this, base, key);
  }

  begin(): void {
    this.journal = [];
  }

  commit(): void {
    this.journal = null;
  }

  /** Undoes every write since `begin`, newest first. */
  rollback(): void {
    const journal = this.journal ?? [];
    this.journal = null;
    for (let i = journal.length - 1; i >= 0; i--) journal[i]?.();
  }

  setGroupId(groupId: string): void {
    this.replace('groupId', groupId);
  }

  setLastSeq(seq: number): void {
    this.replace('lastSeq', seq);
  }

  /** Stores a record and appends it to the history. `direct` is false for a batch rollback. */
  put<K extends EntityType>(
    type: K,
    record: RecordByType[K],
    eventType: EventType,
    direct = true,
  ): void {
    this.append('history', record.id, { eventType, direct, record });
    Draft.STORES[type](this, record);
  }

  stage(batchId: string, event: AppliedEvent): void {
    this.append('stagedBatches', batchId, event);
  }

  /** Removes a batch from a copy of the staged map, keeping the order of the others. */
  unstage(batchId: string): void {
    if (!Object.hasOwn(this.stagedBatches, batchId)) return;
    const next: Record<string, readonly AppliedEvent[]> = {};
    for (const [id, events] of Object.entries(this.stagedBatches)) {
      if (id !== batchId) next[id] = events;
    }
    this.owned.add(next);
    this.replace('stagedBatches', next);
  }

  addConflict(notice: ConflictNotice): void {
    this.pushTo(this.conflicts, notice, (next) => this.replace('conflicts', next));
  }

  addPending(eventId: string): void {
    this.pushTo(this.pendingEventIds, eventId, (next) => this.replace('pendingEventIds', next));
  }

  /** Records the run of a recurring bill that `expenseId` claims (I13). */
  claimOccurrence(key: string, expenseId: string): void {
    this.setEntry('occurrences', key, expenseId);
  }

  /** Records that `refundId` gives money back for `originalId` (I29). */
  linkRefund(originalId: string, refundId: string): void {
    this.append('refunds', originalId, refundId);
  }

  /**
   * Sums of the live refunds of `originalId` (I29): counted on the first read, then changed by
   * each stored refund, so n refunds of one expense fold in O(n) (Fable review S2). A live refund is
   * checked, so counted here, before it is stored: an undo leaves the sums as they were read.
   */
  refundTally(originalId: string): RefundTally {
    let tally = this.refundTallies.get(originalId);
    if (tally === undefined) {
      tally = tallyRefunds(liveRefunds(this, originalId));
      this.refundTallies.set(originalId, tally);
    }
    return tally;
  }

  hasSubcategories(id: string): boolean {
    return (this.categoryCounts().children.get(id) ?? 0) > 0;
  }

  liveCategoryCount(): number {
    return this.categoryCounts().live;
  }

  budgetWithScope(scope: string | null): string | undefined {
    this.budgetIndex ??= new BudgetScopeIndex(this.budgets);
    return this.budgetIndex.byScope.get(scope);
  }

  /** The draft as a plain state, every object marked shared again. O(1). */
  finish(): ProjectionState {
    if (this.journal !== null) throw new Error('finish() inside begin(); commit or roll back');
    this.owned = new WeakSet();
    const state: Mutable<ProjectionState> = { ...emptyState() };
    for (const key of STATE_KEYS) copyField(state, this, key);
    return state;
  }

  private retally(next: ExpenseRecord): void {
    const link = next.data.refund_of;
    const tally = link === undefined ? undefined : this.refundTallies.get(link);
    if (link === undefined || tally === undefined) return;
    const prev = ownEntry(this.expenses, next.id);
    if (prev !== undefined && prev.data.refund_of !== link) {
      // A link never changes (I29); if one ever did, count again from the state.
      this.refundTallies.delete(link);
      return;
    }
    const move = (from: ExpenseRecord | undefined, to: ExpenseRecord | undefined) => {
      if (from !== undefined && !from.deleted) countRefund(tally, from, -1);
      if (to !== undefined && !to.deleted) countRefund(tally, to, 1);
    };
    move(prev, next);
    this.journal?.push(() => move(next, prev));
  }

  private categoryCounts(): CategoryIndex {
    this.categoryIndex ??= new CategoryIndex(this.categories);
    return this.categoryIndex;
  }

  // The undo steps of both indexes run even when the index is built later in the same event:
  // it reads the state, so it counts `next` already.
  private indexCategory(next: CategoryRecord): void {
    const prev = ownEntry(this.categories, next.id);
    this.categoryIndex?.move(prev, next);
    this.journal?.push(() => this.categoryIndex?.move(next, prev));
  }

  private indexBudget(next: BudgetRecord): void {
    if (ownEntry(this.budgets, next.id) !== undefined) return;
    this.budgetIndex?.add(next);
    this.journal?.push(() => this.budgetIndex?.remove(next));
  }

  private replace<K extends StateKey>(key: K, value: ProjectionState[K]): void {
    this.swap<Mutable<ProjectionState>, K>(this, key, value);
  }

  private swap<F, K extends keyof F>(fields: F, key: K, value: F[K]): void {
    const before = fields[key];
    this.journal?.push(() => (fields[key] = before));
    fields[key] = value;
  }

  /** The map under `key` itself when the draft owns it, else a copy that replaces it. */
  private own<F extends Record<K, object>, K extends keyof F>(fields: F, key: K): F[K] {
    const map = fields[key];
    if (this.owned.has(map)) return map;
    const copy = copyMap(map);
    this.owned.add(copy);
    this.swap(fields, key, copy);
    return copy;
  }

  private setEntry<K extends keyof MapEntries>(key: K, id: string, value: MapEntries[K]): void {
    const map: Record<string, MapEntries[K]> = this.own<Maps, K>(this, key);
    setKey(map, id, value, this.journal);
  }

  private append<K extends keyof ListItems>(key: K, id: string, item: ListItems[K]): void {
    const map: Record<string, readonly ListItems[K][]> = this.own<ListMaps, K>(this, key);
    this.pushTo(ownEntry(map, id) ?? [], item, (next) => setKey(map, id, next, this.journal));
  }

  /** Pushes in place when the draft owns the list, else stores a longer copy. */
  private pushTo<T>(list: readonly T[], item: T, replace: (next: T[]) => void): void {
    if (this.isOwned(list)) {
      this.journal?.push(() => list.pop());
      list.push(item);
      return;
    }
    const next = [...list, item];
    this.owned.add(next);
    replace(next);
  }

  private isOwned<T>(list: readonly T[]): list is T[] {
    return this.owned.has(list);
  }
}

function setKey<T>(map: Record<string, T>, id: string, value: T, journal: Journal): void {
  const before = ownEntry(map, id);
  journal?.push(() => {
    if (before === undefined) delete map[id];
    else map[id] = before;
  });
  map[id] = value;
}
