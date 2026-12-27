import {
  applyPending,
  assignmentSessions,
  diffItemAssignments,
  emptyState,
  getRecord,
  project,
  revisionsOf,
  rollbackBlockReason,
  type EntityRecord,
  type ExpenseRecord,
  type ProjectionState,
  type RecordByType,
  type Revision,
  isRecord,
} from '@balance/core';
import {
  EVENT_TYPES,
  type ClientEvent,
  type EntityType,
  type EventType,
  type StoredEvent,
} from '@balance/schema';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import type { OutboxRow } from '../../db/store';
import { t } from '../../i18n';
import { isolateRtl } from '../../i18n/rtl';
import {
  amountOf,
  categoryStateLabel,
  createdLines,
  createdRows,
  panelRowOf,
  diffChanges,
  entityLabel,
  entityTypeOf,
  expenseTitle,
  factLines,
  lineText,
  removedLines,
  type DiffLine,
  type LineContext,
} from './lines';
import { memberName } from '../expenses/data';
import { categoryVisual } from '../../components/category-visual';
import {
  REMOVABLE_TYPES,
  type ActivityEntry,
  type ActivityModel,
  type EntryUndo,
  type FilterKey,
  type RemovableType,
} from './types';

const a = t.activity;
const s = a.sentences;

/**
 * An event row as the log may hold it. `type` is a plain string: a newer app version can write
 * types that this version does not know, and the feed must show them safely.
 */
export interface LooseEvent {
  id: string;
  type: string;
  entity_type: string;
  entity_id: string;
  author_kind: string;
  author_member_id: string | null;
  device_id: string | null;
  batch_id: string | null;
  client_ts: string;
  server_ts?: string;
  conflict?: boolean;
  entity_version?: number;
  payload: unknown;
}

type Known = StoredEvent | ClientEvent;

interface Item {
  event: LooseEvent;
  pending: boolean;
}

/** Events of one entry, oldest first: never empty. */
type Run = readonly [Item, ...Item[]];

/** The version an event made, the one before it, and the one after it, if any. */
interface Located {
  before?: Revision;
  after: Revision;
  next?: Revision;
}

/** What every entry reads besides its own events, built once for the feed. */
interface Feed {
  ctx: LineContext;
  zone: string;
  versions: ReadonlyMap<string, Located>;
  times: ReadonlyMap<string, string>;
  events: ReadonlyMap<string, LooseEvent>;
}

interface Words<K extends EventType> {
  event: Extract<Known, { type: K }>;
  after: EntityRecord | undefined;
  lines: readonly DiffLine[];
  feed: Feed;
}

/** How the feed shows one event type. */
interface EventKind<K extends EventType> {
  sentence: (who: string, name: string, words: Words<K>) => string;
  /** The entry's lines: a field diff (default), a new item's facts, a delete, or none. */
  lines?: 'diff' | 'created' | 'removed' | 'none';
  /** Name for the sentence and the bold subject. Default: the label of the entity. */
  name?: (words: Words<K>) => string;
  /** False when the row sets no name in bold. */
  subject?: (words: Words<K>) => boolean;
  /** The row shows the amount of the expense or payment. */
  amount?: true;
  /** Short facts on the row before the time. */
  meta?: (words: Words<K>, record: EntityRecord) => string[];
}

const KNOWN_TYPES: ReadonlySet<string> = new Set(EVENT_TYPES);
const isKnown = <E extends LooseEvent>(e: E): e is E & Known => KNOWN_TYPES.has(e.type);
const isStored = (e: LooseEvent): e is LooseEvent & StoredEvent => KNOWN_TYPES.has(e.type);

/** IDs are unique across entity types, so the state holds a record under `type` only if it is one. */
function isRecordOf<K extends EntityType>(
  state: ProjectionState,
  type: K,
  record: EntityRecord | undefined,
): record is RecordByType[K] {
  return record !== undefined && getRecord(state, type, record.id) !== undefined;
}
const noSubject = () => false;
const ownChange = (e: LooseEvent) =>
  e.author_member_id !== null && String(e.author_member_id) === String(e.entity_id);

function ownerTitle(ctx: LineContext, owner: { owner_type: string; owner_id: string } | undefined) {
  if (owner?.owner_type === 'expense') return expenseTitle(ctx, owner.owner_id);
  return owner?.owner_type === 'settlement' ? a.facts.paymentCount(1) : t.common.anItem;
}

/** The day of the rollback's target event in the group zone: "Restored to the version from 3 May". */
function restoredDate(targetId: string, feed: Feed): string | null {
  const when = new Date(feed.times.get(targetId) ?? NaN);
  if (Number.isNaN(when.getTime())) return null;
  return formatShortDate(dateInZone(feed.zone, when), feed.ctx.today);
}

/** A new payment: its payee, and the payer when someone else recorded it (gap 71). */
function paymentMeta(w: Words<'settlement.created'>, record: EntityRecord): string[] {
  const { state } = w.feed.ctx;
  if (!isRecordOf(state, 'settlement', record)) return [];
  const p = record.data;
  const payee = memberName(state, p.to_member_id);
  if (p.from_member_id === w.event.author_member_id) return [a.meta.to(payee)];
  return [a.meta.fromTo(memberName(state, p.from_member_id), payee)];
}

/** A new expense: how many share it when that is not every active member. */
function expenseMeta(w: Words<'expense.created'>, record: EntityRecord): string[] {
  const { state } = w.feed.ctx;
  if (w.event.author_kind === 'system') return [a.meta.recurring];
  if (!isRecordOf(state, 'expense', record)) return [];
  const sharing = record.data.shares.filter((x) => x.amount !== 0).length;
  const active = Object.values(state.members).filter((m) => !m.archived).length;
  return sharing > 0 && sharing !== active ? [a.meta.splitWays(sharing)] : [];
}

const created = { lines: 'created' } as const;
const removed = { lines: 'removed' } as const;
const payment = { subject: noSubject, amount: true } as const;

/** Every event type and how its entry reads. Mapped, so `EVENTS[type]` keeps its event type. */
const EVENTS: { [K in EventType]: EventKind<K> } = {
  'group.created': { sentence: s.groupCreated, lines: 'none', name: (w) => w.event.payload.name },
  'group.updated': {
    sentence: (who, _name, w) => {
      const { pay_reminders: on } = w.event.payload;
      if (on === undefined) return s.groupUpdated(who);
      return on ? s.remindersOn(who) : s.remindersOff(who);
    },
    subject: noSubject,
  },
  'member.added': {
    sentence: (_, name) => s.memberAdded(name),
    ...created,
    name: (w) => w.event.payload.name,
  },
  'member.updated': {
    // When only the payment details changed, the sentence says so and whose (security relevant).
    sentence: (who, name, w) => {
      const own = ownChange(w.event);
      if (w.lines.length === 1 && w.lines[0] === a.diff.handles) {
        return own ? s.paymentDetailsOwn(who) : s.paymentDetailsOther(who, name);
      }
      return own ? s.memberUpdatedOwn(who) : s.memberUpdated(who, name);
    },
    subject: (w) => !ownChange(w.event),
  },
  'member.period_changed': { sentence: s.memberPeriod },
  'member.archived': { sentence: s.memberArchived },
  'member.restored': { sentence: s.memberRestored },
  'expense.created': {
    sentence: (who, title, w) => {
      if (w.event.author_kind === 'system') return s.expensePosted(who, title);
      if (w.event.payload.refund_of !== undefined) return t.refunds.activity(who, title);
      return s.expenseAdded(who, title);
    },
    ...created,
    name: (w) => w.event.payload.title,
    amount: true,
    meta: expenseMeta,
  },
  'expense.updated': { sentence: s.expenseEdited, amount: true },
  'expense.rate_confirmed': { sentence: s.expenseRate },
  'expense.items_assigned': { sentence: s.expenseItemsAssigned },
  'expense.deleted': { sentence: s.expenseDeleted, ...removed, amount: true },
  'expense.restored': { sentence: s.expenseRestored, amount: true },
  'settlement.created': { sentence: s.paymentRecorded, ...created, ...payment, meta: paymentMeta },
  'settlement.updated': { sentence: s.paymentEdited, ...payment },
  'settlement.rate_confirmed': { sentence: s.paymentRate, subject: noSubject },
  'settlement.deleted': { sentence: s.paymentDeleted, ...removed, ...payment },
  'settlement.restored': { sentence: s.paymentRestored, ...payment },
  'preset.created': { sentence: s.presetCreated, ...created, name: (w) => w.event.payload.name },
  'preset.updated': { sentence: s.presetEdited },
  'preset.deleted': { sentence: s.presetDeleted, ...removed },
  'recurring.created': {
    sentence: s.recurringCreated,
    ...created,
    name: (w) => w.event.payload.title,
  },
  'recurring.updated': { sentence: s.recurringEdited },
  'recurring.paused': { sentence: s.recurringPaused },
  'recurring.resumed': { sentence: s.recurringResumed },
  'recurring.deleted': { sentence: s.recurringDeleted, ...removed },
  'category.created': {
    sentence: s.categoryCreated,
    ...created,
    name: (w) => categoryStateLabel(w.feed.ctx, w.event.payload),
  },
  'category.updated': { sentence: s.categoryEdited },
  'category.archived': { sentence: s.categoryArchived },
  'budget.set': { sentence: t.budget.activity.set },
  'budget.cleared': { sentence: t.budget.activity.cleared },
  'item_name.set': { sentence: s.itemNameSet },
  'item_name.cleared': { sentence: s.itemNameCleared, lines: 'none' },
  'attachment.added': {
    sentence: s.attachmentAdded,
    ...created,
    name: (w) => ownerTitle(w.feed.ctx, w.event.payload),
  },
  'attachment.removed': {
    sentence: s.attachmentRemoved,
    lines: 'none',
    name: ({ feed, after }) =>
      ownerTitle(
        feed.ctx,
        isRecordOf(feed.ctx.state, 'attachment', after) ? after.data : undefined,
      ),
  },
  'comment.added': {
    sentence: s.commentAdded,
    ...created,
    meta: ({ feed, event }) => {
      const comment = feed.ctx.state.comments[event.entity_id];
      return comment?.removed === false ? [a.meta.quoted(comment.data.text)] : [];
    },
  },
  'comment.removed': { sentence: s.commentRemoved, lines: 'none' },
  'import.committed': {
    sentence: (who, _, w) => s.importCommitted(who, w.event.payload.source),
    lines: 'none',
    subject: noSubject,
  },
  'entity.rolled_back': {
    sentence: (who, name, w) => {
      const day = restoredDate(w.event.payload.target_event_id, w.feed);
      return day === null ? s.rolledBack(who, name) : s.rolledBackTo(who, name, day);
    },
  },
  'batch.rolled_back': {
    // A batch that never committed was closed before it showed: the import was cancelled.
    sentence: (who, _, w) =>
      w.feed.ctx.state.batches[w.event.payload.target_batch_id]?.data === null
        ? s.batchCancelled(who)
        : s.batchRolledBack(who),
    lines: 'none',
    subject: noSubject,
  },
};

/** Event ID → the version it made and its neighbours, from the core entity histories. */
function indexHistory(state: ProjectionState): Map<string, Located> {
  const index = new Map<string, Located>();
  for (const revisions of Object.values(state.history)) {
    revisions.forEach((after, i) => {
      const [before, next] = [revisions[i - 1], revisions[i + 1]];
      if (!after.direct) return;
      index.set(after.record.lastEventId, {
        after,
        ...(before === undefined ? {} : { before }),
        ...(next === undefined ? {} : { next }),
      });
    });
  }
  return index;
}

function filtersOf(e: LooseEvent): FilterKey[] {
  const out: FilterKey[] = ['all'];
  if (!isKnown(e)) return out;
  if (e.entity_type === 'expense') out.push('expenses');
  if (e.entity_type === 'settlement') out.push('settlements');
  if (/\.(updated|period_changed|rate_confirmed|rolled_back)$/.test(e.type)) out.push('edits');
  return out;
}

function authorOf(e: LooseEvent, ctx: LineContext): string {
  if (e.author_kind === 'system') return t.common.balance;
  if (e.author_member_id !== null && e.author_member_id === ctx.meId) return a.you;
  const member = e.author_member_id === null ? undefined : ctx.state.members[e.author_member_id];
  return member?.data.name ?? t.common.someone;
}

function targetOf(e: LooseEvent, state: ProjectionState): ActivityEntry['target'] {
  if (!isKnown(e)) return null;
  // A tap on a comment opens the expense it is on.
  const id = state.comments[e.entity_id]?.data.expense_id ?? e.entity_id;
  const expense = state.expenses[id];
  if (expense !== undefined) {
    const title = expense.data.title;
    return expense.deleted
      ? { kind: 'deleted', entityId: id, label: a.links.viewDeleted(title) }
      : { kind: 'open', entityId: id, label: a.links.openExpense(title) };
  }
  if (e.entity_type === 'settlement' && state.settlements[id]?.deleted === true) {
    return { kind: 'deleted', entityId: id, label: a.links.viewDeletedPayment };
  }
  return null;
}

/** Both versions of a conflict: the later change that won and the earlier one it replaced. */
function conflictOf(e: LooseEvent, located: Located | undefined, ctx: LineContext) {
  const type = entityTypeOf(e);
  if (type === null || located === undefined) return [];
  const kept = located.after.record;
  const wanted = (e.entity_version ?? kept.version) - 1;
  const earlier = revisionsOf(ctx.state, e.entity_id).find((r) => r.record.version === wanted);
  return [
    { kind: 'kept' as const, lines: factLines(type, kept, ctx) },
    ...(earlier === undefined
      ? []
      : [{ kind: 'replaced' as const, lines: factLines(type, earlier.record, ctx) }]),
  ];
}

const REMOVABLE: ReadonlySet<EntityType | null> = new Set<EntityType>(REMOVABLE_TYPES);
const isRemovable = (type: EntityType | null): type is RemovableType => REMOVABLE.has(type);

/**
 * Undo of one entry (F08, D05): restore the direct version before this change, if core allows
 * that target. A change that made an expense, payment or recurring bill is undone by deleting it.
 * Nothing inside an import: its batch has the undo.
 */
function undoOf(e: LooseEvent, located: Located | undefined, feed: Feed): EntryUndo | null {
  const type = entityTypeOf(e);
  const earlier = located?.before;
  if (type === null || e.batch_id !== null) return null;
  if (earlier?.direct === true) {
    const target = { id: earlier.record.lastEventId, entity_type: type, entity_id: e.entity_id };
    const reason = rollbackBlockReason(feed.ctx.state, target);
    if (reason === null) {
      const versionAt = feed.times.get(target.id) ?? e.client_ts;
      return { kind: 'available', target, versionAt, newest: located?.next === undefined };
    }
    if (reason === 'NO_CHANGE') return { kind: 'done' };
  }
  if (!e.type.endsWith('.created') || !isRemovable(type)) return null;
  const record = getRecord(feed.ctx.state, type, e.entity_id);
  if (record === undefined) return null;
  return record.deleted
    ? { kind: 'done' }
    : { kind: 'remove', entityType: type, entityId: e.entity_id };
}

const whenOf = (item: Item) =>
  (item.pending ? undefined : item.event.server_ts) ?? item.event.client_ts;

const lastOf = (run: Run): Item => run[run.length - 1] ?? run[0];

/** An entry for some events with the plain defaults: no lines, no undo, no link. */
function entryOf(items: Run, author: string): ActivityEntry {
  const first = items[0].event;
  const last = lastOf(items);
  return {
    key: last.event.id,
    eventIds: items.map((i) => i.event.id),
    sentence: '',
    author,
    authorId: first.author_kind === 'system' ? null : first.author_member_id,
    subject: null,
    meta: [],
    preview: null,
    laterBy: null,
    removal: false,
    at: whenOf(last),
    deviceId: first.device_id,
    pending: items.some((i) => i.pending),
    amount: null,
    tile: null,
    lines: [],
    what: '',
    rows: [],
    factRows: false,
    conflict: null,
    filters: [...new Set(items.flatMap((i) => filtersOf(i.event)))],
    target: null,
    undo: null,
    entityId: null,
  };
}

const ACTIONS: Readonly<Record<string, string>> = a.panel.actions;

function linesOf(
  kind: NonNullable<EventKind<EventType>['lines']>,
  { type, after }: { type: EntityType; after: EntityRecord },
  before: EntityRecord | undefined,
  ctx: LineContext,
): DiffLine[] {
  if (kind === 'diff') return diffChanges(type, before, after, ctx);
  if (kind === 'created') return createdLines(type, after, ctx);
  return kind === 'removed' ? removedLines(type, after, ctx) : [];
}

/** What an entry's lines show. The text of a comment that was deleted since is not shown again. */
const linesKindOf = (e: Known, { state }: LineContext) =>
  state.comments[e.entity_id]?.removed === true ? 'none' : (EVENTS[e.type].lines ?? 'diff');

/** The sentence of an event, its subject in bold and its short facts. */
function tell<K extends EventType>(type: K, words: Words<K>, author: string, label: string) {
  const kind = EVENTS[type];
  const name = kind.name?.(words) ?? (label || t.common.anItem);
  return {
    sentence: kind.sentence(author, name, words),
    subject: (kind.subject?.(words) ?? true) && name !== '' ? name : null,
    meta: kind.meta === undefined || words.after === undefined ? [] : kind.meta(words, words.after),
  };
}

/** The entry of one event, from its row of the event table. */
function single(item: Item, feed: Feed): ActivityEntry {
  const { ctx } = feed;
  const e = item.event;
  const author = authorOf(e, ctx);
  const entry = entryOf([item], author);
  if (!isKnown(e)) {
    return { ...entry, sentence: s.unknown(author), lines: [a.facts.unknownType(String(e.type))] };
  }
  const kind = EVENTS[e.type];
  const type = entityTypeOf(e);
  const located = feed.versions.get(e.id);
  const after = located?.after.record;
  const facts = type !== null && after !== undefined ? { type, after } : null;
  const linesKind = linesKindOf(e, ctx);
  const lines = facts === null ? [] : linesOf(linesKind, facts, located?.before?.record, ctx);
  const label = facts === null ? '' : entityLabel(facts.type, facts.after, ctx);
  const next = located?.next && feed.events.get(located.next.record.lastEventId);
  const change = lines.find((line) => typeof line !== 'string');
  const action = e.type.slice(e.type.indexOf('.') + 1);
  return {
    ...entry,
    ...tell(e.type, { event: e, after, lines, feed }, author, label),
    laterBy: next === undefined ? null : authorOf(next, ctx),
    removal: e.type.endsWith('.deleted'),
    preview: entry.filters.includes('edits') && change !== undefined ? change : null,
    amount: kind.amount && facts !== null ? amountOf(facts.type, facts.after, ctx) || null : null,
    tile:
      type === 'settlement'
        ? { kind: 'payment' }
        : type === 'expense' && isRecordOf(ctx.state, 'expense', after)
          ? { kind: 'category', visual: categoryVisual(ctx.state, after.data.category_id) }
          : null,
    lines: lines.map(lineText),
    what: Object.hasOwn(ACTIONS, action) ? (ACTIONS[action] ?? '') : '',
    factRows: linesKind === 'created' || linesKind === 'removed',
    rows:
      linesKind === 'created' && facts !== null
        ? createdRows(facts.type, facts.after, ctx)
        : lines.map(panelRowOf),
    conflict: !item.pending && e.conflict === true ? conflictOf(e, located, ctx) : null,
    target: targetOf(e, ctx.state),
    undo: undoOf(e, located, feed),
    entityId: e.entity_id,
  };
}

/** Counted kinds of an import, in line order. Any other event counts as an "other item". */
const IMPORT_COUNTS = [
  ['expense.created', a.facts.expenseCount],
  ['settlement.created', a.facts.paymentCount],
  ['member.added', a.facts.memberCount],
] as const;

function importFacts(items: readonly Item[]): string[] {
  // Only the batch: a backup restore's deletes and archives outside it are not "imported".
  const types = items
    .filter((i) => i.event.batch_id !== null && i.event.type !== 'import.committed')
    .map((i) => i.event.type);
  const counted = new Set<string>(IMPORT_COUNTS.map(([type]) => type));
  const counts = [
    ...IMPORT_COUNTS.map(([type, words]) => ({ n: types.filter((x) => x === type).length, words })),
    { n: types.filter((x) => !counted.has(x)).length, words: a.facts.otherCount },
  ];
  return counts.filter((c) => c.n > 0).map((c) => c.words(c.n));
}

/** The kinds of an import that show one by one under their filter, with their own date. */
const IMPORTED_KINDS = new Map<string, { filter: FilterKey; date: string }>([
  ['expense.created', { filter: 'expenses', date: 'expense_date' }],
  ['settlement.created', { filter: 'settlements', date: 'settled_date' }],
]);

/**
 * One imported expense or payment, only under the Expenses or Payments filter: the import is one
 * row under All, but a filter is for finding the items. It gives the item's own date, since every
 * item of an import shares the time of the import.
 */
function importedItem(item: Item, feed: Feed): ActivityEntry | null {
  const kind = IMPORTED_KINDS.get(item.event.type);
  if (kind === undefined) return null;
  const entry = single(item, feed);
  const { payload } = item.event;
  const date = isRecord(payload) ? payload[kind.date] : undefined;
  const when =
    typeof date === 'string' ? [a.meta.dated(formatShortDate(date, feed.ctx.today))] : [];
  const sentence =
    kind.filter === 'expenses'
      ? s.importedExpense(entry.author, entry.subject ?? t.common.anItem)
      : s.importedPayment(entry.author);
  return { ...entry, sentence, meta: [...entry.meta, ...when], filters: [kind.filter] };
}

/** One entry for a committed import, whose undo takes the whole batch back out (D30). */
function importEntry(items: Run, batchId: string, ctx: LineContext): ActivityEntry {
  const author = authorOf(items[0].event, ctx);
  const facts = importFacts(items);
  const entry = entryOf(items, author);
  const batch = ctx.state.batches[batchId];
  return {
    ...entry,
    // Its expenses and payments show one by one under their own filters (importedItem).
    filters: entry.filters.filter((f) => f === 'all'),
    sentence: s.importCommitted(author, batch?.data?.source, facts[0]),
    subject: facts[0] ?? null,
    lines: facts.length > 0 ? [facts.join(', ')] : [],
    undo:
      batch === undefined
        ? null
        : batch.rolledBack
          ? { kind: 'done' }
          : { kind: 'batch', batchId, restore: batch.data?.source === 'backup' },
  };
}

/** A group created with its first members: one entry that names them. */
function groupCreateEntry(run: Run, feed: Feed): ActivityEntry {
  const nameOf = ({ event: { payload } }: Item) =>
    isRecord(payload) && typeof payload.name === 'string' ? payload.name : '';
  const first = run[0];
  if (run.length === 1) return single(first, feed);
  const names = run.slice(1).map(nameOf).filter(Boolean);
  const author = authorOf(first.event, feed.ctx);
  const name = nameOf(first);
  return {
    ...entryOf(run, author),
    sentence: s.groupCreated(author, name),
    subject: name === '' ? null : name,
    lines: names.length > 0 ? [a.facts.members(names.join(', '))] : [],
  };
}

/** Weight of one member on one line of an expense record, 0 when absent. */
function weightOn(record: ExpenseRecord | undefined, itemId: string, memberId: string): number {
  if (record === undefined || record.data.split.method !== 'item') return 0;
  const line = record.data.split.inputs.items.find((x) => x.item_id === itemId);
  return line?.assignees.find((x) => x.member_id === memberId)?.weight ?? 0;
}

/** How a line moved for a member over a session, with the words of its fact line. */
const MOVES = [
  {
    kind: 'added',
    words: a.facts.itemsChose,
    test: (from: number, to: number) => from === 0 && to > 0,
  },
  {
    kind: 'removed',
    words: a.facts.itemsRemoved,
    test: (from: number, to: number) => from > 0 && to === 0,
  },
  {
    kind: 'reweighted',
    words: a.facts.itemsReweighted,
    test: (from: number, to: number) => from > 0 && to > 0 && from !== to,
  },
] as const;

type Move = { member: string; item: string; from: number; to: number };

/**
 * For each member and line a session touched: the weight before the first touch and after the
 * last. Each event is compared with its own earlier version, so taps of other members between
 * two taps of the author never count as theirs.
 */
function sessionMoves(group: Run, feed: Feed): Move[] {
  const moves = new Map<string, Move>();
  const { state } = feed.ctx;
  for (const { event } of group) {
    const located = feed.versions.get(event.id);
    const before = located?.before?.record;
    const after = located?.after.record;
    if (!isRecordOf(state, 'expense', after)) continue;
    if (before !== undefined && !isRecordOf(state, 'expense', before)) continue;
    for (const change of diffItemAssignments(before?.data, after.data)) {
      const member = change.member_id;
      for (const item of [...change.added, ...change.removed, ...change.reweighted]) {
        const key = `${member}/${item}`;
        const from = moves.get(key)?.from ?? weightOn(before, item, member);
        moves.set(key, { member, item, from, to: weightOn(after, item, member) });
      }
    }
  }
  return [...moves.values()];
}

/**
 * One entry for a tapping session: the `expense.items_assigned` events of one author on one
 * expense, with pauses under ten minutes. Its lines name who got or lost which item, in receipt
 * order; a line added and removed again is no change. No undo: it would restore the whole receipt
 * and drop the taps of other members.
 */
function sessionEntry(group: Run, feed: Feed): ActivityEntry | null {
  const first = group[0].event;
  const last = lastOf(group).event;
  const after = feed.versions.get(last.id)?.after.record;
  const { ctx } = feed;
  if (!isRecordOf(ctx.state, 'expense', after)) return null;
  const items = after.data.items;
  const order = new Map<string, number>(items.map((item, position) => [item.id, position]));
  const labels = new Map<string, string>(items.map((item) => [item.id, item.label]));
  const moves = sessionMoves(group, feed);
  // One row for each member and kind of move, members in ID order, items in receipt order.
  const rows = [...new Set(moves.map((m) => m.member))].sort().flatMap((member) =>
    MOVES.map((move) => ({
      member,
      move,
      ids: moves
        .filter((m) => m.member === member && move.test(m.from, m.to))
        .map((m) => m.item)
        .sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0)),
    })).filter((row) => row.ids.length > 0),
  );
  const total = (kind: string) =>
    rows.filter((row) => row.move.kind === kind).reduce((n, row) => n + row.ids.length, 0);
  const [added, gone, reweighted] = [total('added'), total('removed'), total('reweighted')];
  const onlyAuthor = rows.length > 0 && rows.every((row) => row.member === first.author_member_id);
  const author = authorOf(first, ctx);
  const title = after.data.title;
  let sentence = s.itemsChanged(author, title);
  if (added > 0 && gone === 0 && reweighted === 0) {
    sentence = (onlyAuthor ? s.itemsChose : s.itemsAssignedTo)(author, added, title);
  } else if (gone > 0 && added === 0 && reweighted === 0) {
    sentence = s.itemsRemoved(author, gone, title);
  }
  return {
    ...entryOf(group, author),
    sentence,
    authorId: first.author_member_id,
    subject: title,
    lines: rows.map(({ member, move, ids }) =>
      move.words(
        ctx.state.members[member]?.data.name ?? t.common.someone,
        ids.map((id) => isolateRtl(labels.get(id) ?? '?')).join(', '),
      ),
    ),
    target: targetOf(last, ctx.state),
    entityId: last.entity_id,
  };
}

/** Taps of one author on one expense form one session, by the ID of each of its events. */
function sessionsOf(items: readonly Item[]): Map<string, Run> {
  const byEvent = new Map(items.map((item) => [item.event.id, item]));
  const sessionOf = new Map<string, Run>();
  for (const group of assignmentSessions(items.map((item) => item.event))) {
    if (!group.every((e) => e.type === 'expense.items_assigned')) continue;
    const [first, ...rest] = group.flatMap((e) => byEvent.get(e.id) ?? []);
    if (first === undefined) continue;
    for (const e of group) sessionOf.set(e.id, [first, ...rest]);
  }
  return sessionOf;
}

/**
 * The create-group runs of a feed: a `group.created` maps to its run, the first members it added
 * (same device and time, no batch) map to undefined: the run's entry stands for them.
 */
function groupCreates(items: readonly Item[]): Map<Item, Run | undefined> {
  const creates = new Map<Item, Run | undefined>();
  items.forEach((item, i) => {
    const e = item.event;
    if (e.type !== 'group.created') return;
    let end = i + 1;
    const joins = (next: LooseEvent | undefined) =>
      next?.type === 'member.added' &&
      next.batch_id === null &&
      next.device_id === e.device_id &&
      next.client_ts === e.client_ts;
    while (joins(items[end]?.event)) end += 1;
    const members = items.slice(i + 1, end);
    creates.set(item, [item, ...members]);
    for (const member of members) creates.set(member, undefined);
  });
  return creates;
}

/**
 * One entry each for an import batch, a create-group action and a tapping session, placed where
 * its last event is: a batch can span several pushes, so another device's event can sit between
 * its events. A batch shows only once its `import.committed` is in the state; until then (or after
 * a cancel) its events stay out. A backup restore's events outside its batch (`replaced`) join it.
 */
function groupItems(items: readonly Item[], feed: Feed): ActivityEntry[] {
  const replacedBy = new Map<string, string>();
  for (const [batchId, batch] of Object.entries(feed.ctx.state.batches)) {
    for (const id of batch.data?.replaced ?? []) replacedBy.set(id, batchId);
  }
  const batchOf = (e: LooseEvent) =>
    e.batch_id ?? (e.type === 'import.committed' ? e.entity_id : (replacedBy.get(e.id) ?? null));
  const batches = new Map<string, [Item, ...Item[]]>();
  for (const item of items) {
    const batch = batchOf(item.event);
    const group = batch === null ? undefined : batches.get(batch);
    if (group !== undefined) group.push(item);
    else if (batch !== null) batches.set(batch, [item]);
  }
  const sessions = sessionsOf(items);
  const creates = groupCreates(items);
  const entriesAt = (item: Item): (ActivityEntry | null)[] => {
    const session = sessions.get(item.event.id);
    if (session !== undefined) {
      return [
        lastOf(session) === item ? (sessionEntry(session, feed) ?? single(item, feed)) : null,
      ];
    }
    const batch = batchOf(item.event);
    if (batch !== null) {
      const group = batches.get(batch) ?? [item];
      if (feed.ctx.state.batches[batch]?.data == null) return [];
      return [
        importedItem(item, feed),
        lastOf(group) === item ? importEntry(group, batch, feed.ctx) : null,
      ];
    }
    const run = creates.get(item);
    if (run !== undefined) return [groupCreateEntry(run, feed)];
    return creates.has(item) ? [] : [single(item, feed)];
  };
  return items.flatMap(entriesAt).filter((entry) => entry !== null);
}

/** Known events projected; unknown types leave the history, and seq is renumbered gap-free. */
function projectSafely(groupId: string, events: readonly LooseEvent[]): ProjectionState {
  const known: StoredEvent[] = events.filter(isStored).map((e, i) => ({ ...e, seq: i + 1 }));
  try {
    return project(known, groupId);
  } catch {
    return emptyState(groupId);
  }
}

/**
 * Builds the feed, newest first: confirmed events in seq order, then pending outbox events in
 * local order. A diff compares an entity with its previous version from the core histories. A
 * confirmed outbox row shows the server time and entity version its push reply gave.
 */
export function buildActivity(input: {
  groupId: string;
  events: readonly LooseEvent[];
  outbox: readonly OutboxRow[];
  /** Fallback group time zone when the log has no `group.created`. */
  timeZone?: string;
  /** This device's member: their entries say "You" and match the Mine filter. */
  meId?: string | undefined;
  /** The state of `events`, when the caller has it. Default: folded here. */
  confirmed?: ProjectionState | undefined;
}): ActivityModel {
  const confirmedIds = new Set(input.events.map((e) => e.id));
  const rows = input.outbox
    .filter((r) => r.state !== 'rejected' && !confirmedIds.has(r.id))
    .sort((x, y) => x.local_order - y.local_order);
  const confirmed = input.confirmed ?? projectSafely(input.groupId, input.events);
  let state = confirmed;
  try {
    state = applyPending(confirmed, rows.map((r) => r.event).filter(isKnown)).state;
  } catch {
    // The confirmed state alone.
  }
  const timeZone = state.group?.data.time_zone ?? input.timeZone ?? 'UTC';
  const items: Item[] = [
    ...input.events.map((event) => ({ event, pending: false })),
    ...rows.map(({ event, ...row }) => ({
      event:
        row.state === 'confirmed'
          ? {
              ...event,
              ...(row.server_ts ? { server_ts: row.server_ts } : {}),
              ...(row.entity_version ? { entity_version: row.entity_version } : {}),
            }
          : event,
      pending: row.state !== 'confirmed',
    })),
  ];
  const feed: Feed = {
    ctx: { state, today: dateInZone(timeZone), meId: input.meId },
    zone: timeZone,
    versions: indexHistory(state),
    times: new Map(items.map((i) => [i.event.id, whenOf(i)])),
    events: new Map(items.map((i) => [i.event.id, i.event])),
  };
  return { entries: groupItems(items, feed).reverse(), state, timeZone };
}

export { isolateRtl };
