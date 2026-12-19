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
import type { OutboxRow } from '../../db/schema';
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
  factLines,
  lineText,
  removedLines,
  isData,
  type DiffLine,
  type LineContext,
} from './lines';
import { memberName } from '../expenses/members';
import { categoryVisual } from '../categories/visual';
import {
  REMOVABLE_TYPES,
  type ActivityEntry,
  type ActivityModel,
  type ActivityTarget,
  type EntryTile,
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

/** Input of the feed: the confirmed log and the outbox of one group. */
export interface ActivityInput {
  groupId: string;
  /** Confirmed events in seq order. */
  events: readonly LooseEvent[];
  outbox: readonly OutboxRow[];
  /** Fallback group time zone when the log has no `group.created`. */
  timeZone?: string;
  /** This device's member: their entries say "You" and match the Mine filter. */
  meId?: string | undefined;
}

type Known = StoredEvent | ClientEvent;

interface Item {
  event: LooseEvent;
  pending: boolean;
}

/** The version an event made, the one before it, and the one after it, if any. */
interface Located {
  before?: Revision;
  after: Revision;
  next?: Revision;
}

/** Everything an entry needs besides its own events, built once for the feed. */
interface Feed {
  ctx: LineContext;
  zone: string;
  /** Versions of each event that made one, by event ID. */
  versions: ReadonlyMap<string, Located>;
  /** Time of every event of the feed by ID. */
  times: ReadonlyMap<string, string>;
  /** Every event of the feed by ID. */
  events: ReadonlyMap<string, LooseEvent>;
}

/** What a sentence and a name can use. */
interface Words<K extends EventType> {
  event: Extract<Known, { type: K }>;
  /** The record after the event, or undefined. */
  after: EntityRecord | undefined;
  lines: readonly DiffLine[];
  feed: Feed;
}

/** How the lines of an entry come: a field diff, the facts of a new item, or a delete. */
type LinesKind = 'diff' | 'created' | 'removed' | 'none';

/** How the feed shows one event type. */
interface EventKind<K extends EventType> {
  sentence: (who: string, name: string, words: Words<K>) => string;
  /** Default: a field diff. */
  lines?: LinesKind;
  /** Name for the sentence and the bold subject. Default: the label of the entity. */
  name?: (words: Words<K>) => string;
  /** False when the row sets no name in bold. Default: true. */
  subject?: (words: Words<K>) => boolean;
  /** The row shows the amount of the expense or payment. */
  amount?: true;
  /** Short facts on the row before the time. */
  meta?: (words: Words<K>, record: EntityRecord) => string[];
}

const KNOWN_TYPES: ReadonlySet<string> = new Set(EVENT_TYPES);
/** An event of a type this version knows. The log and the outbox hold checked events only. */
const isKnown = <E extends LooseEvent>(e: E): e is E & Known => KNOWN_TYPES.has(e.type);
/** A confirmed event of a type this version knows. */
const isStored = (e: LooseEvent): e is LooseEvent & StoredEvent => KNOWN_TYPES.has(e.type);

/**
 * True when `record` (any version) is a record of entity type `type`: IDs are unique across
 * entity types, so the state holds its entity under `type` only when it is one.
 */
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
  if (owner?.owner_type === 'expense') {
    return ctx.state.expenses[owner.owner_id]?.data.title ?? t.common.anItem;
  }
  return owner?.owner_type === 'settlement' ? a.facts.paymentCount(1) : t.common.anItem;
}

/** "Restored to the version from 3 May": the time of the target event, in the group zone. */
function restoredDate(targetId: string, feed: Feed): string | null {
  const at = feed.times.get(targetId);
  if (at === undefined) return null;
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return null;
  return formatShortDate(dateInZone(feed.zone, when), feed.ctx.today);
}

/**
 * A new payment: its payee, and the payer when someone else recorded it (gap 71). The amount
 * sits at the row's end, as on the Expenses list.
 */
function paymentMeta(w: Words<'settlement.created'>, record: EntityRecord): string[] {
  const { state } = w.feed.ctx;
  if (!isRecordOf(state, 'settlement', record)) return [];
  const p = record.data;
  const payee = memberName(state, p.to_member_id);
  if (p.from_member_id === w.event.author_member_id) return [a.meta.to(payee)];
  return [a.meta.fromTo(memberName(state, p.from_member_id), payee)];
}

/**
 * A new expense: how many share it when that is not every active member. The amount sits at the
 * row's end, as on the Expenses list.
 */
function expenseMeta(w: Words<'expense.created'>, record: EntityRecord): string[] {
  const { state } = w.feed.ctx;
  if (w.event.author_kind === 'system') return [a.meta.recurring];
  if (!isRecordOf(state, 'expense', record)) return [];
  const sharing = record.data.shares.filter((x) => x.amount !== 0).length;
  const active = Object.values(state.members).filter((m) => !m.archived).length;
  return sharing > 0 && sharing !== active ? [a.meta.splitWays(sharing)] : [];
}

/** The tile of an entry about one expense (its category) or one payment. */
function tileOf(type: EntityType | null, record: EntityRecord | undefined, ctx: LineContext) {
  if (type === 'settlement') return { kind: 'payment' } satisfies EntryTile;
  if (type !== 'expense' || !isRecordOf(ctx.state, 'expense', record)) return null;
  const visual = categoryVisual(ctx.state, record.data.category_id);
  return { kind: 'category', visual } satisfies EntryTile;
}

/**
 * Every event type and how its entry reads. Typed as a mapped type, so `EVENTS[type]` keeps the
 * event type of `type`.
 */
const EVENTS: { [K in EventType]: EventKind<K> } = {
  'group.created': { sentence: s.groupCreated, lines: 'none', name: (w) => w.event.payload.name },
  'group.updated': { sentence: s.groupUpdated, subject: noSubject },
  'member.added': {
    sentence: (_, name) => s.memberAdded(name),
    lines: 'created',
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
    lines: 'created',
    name: (w) => w.event.payload.title,
    amount: true,
    meta: expenseMeta,
  },
  'expense.updated': { sentence: s.expenseEdited, amount: true },
  'expense.rate_confirmed': { sentence: s.expenseRate },
  'expense.items_assigned': { sentence: s.expenseItemsAssigned },
  'expense.deleted': { sentence: s.expenseDeleted, lines: 'removed', amount: true },
  'expense.restored': { sentence: s.expenseRestored, amount: true },
  'settlement.created': {
    sentence: s.paymentRecorded,
    lines: 'created',
    subject: noSubject,
    amount: true,
    meta: paymentMeta,
  },
  'settlement.updated': { sentence: s.paymentEdited, subject: noSubject, amount: true },
  'settlement.rate_confirmed': { sentence: s.paymentRate, subject: noSubject },
  'settlement.deleted': {
    sentence: s.paymentDeleted,
    lines: 'removed',
    subject: noSubject,
    amount: true,
  },
  'settlement.restored': { sentence: s.paymentRestored, subject: noSubject, amount: true },
  'preset.created': {
    sentence: s.presetCreated,
    lines: 'created',
    name: (w) => w.event.payload.name,
  },
  'preset.updated': { sentence: s.presetEdited },
  'preset.deleted': { sentence: s.presetDeleted, lines: 'removed' },
  'recurring.created': {
    sentence: s.recurringCreated,
    lines: 'created',
    name: (w) => w.event.payload.title,
  },
  'recurring.updated': { sentence: s.recurringEdited },
  'recurring.paused': { sentence: s.recurringPaused },
  'recurring.resumed': { sentence: s.recurringResumed },
  'recurring.deleted': { sentence: s.recurringDeleted, lines: 'removed' },
  'category.created': {
    sentence: s.categoryCreated,
    lines: 'created',
    name: (w) => categoryStateLabel(w.feed.ctx, w.event.payload),
  },
  'category.updated': { sentence: s.categoryEdited },
  'category.archived': { sentence: s.categoryArchived },
  'budget.set': { sentence: t.budget.activity.set },
  'budget.cleared': { sentence: t.budget.activity.cleared },
  'attachment.added': {
    sentence: s.attachmentAdded,
    lines: 'created',
    name: (w) => ownerTitle(w.feed.ctx, w.event.payload),
  },
  'attachment.removed': {
    sentence: s.attachmentRemoved,
    lines: 'none',
    name: (w) =>
      ownerTitle(
        w.feed.ctx,
        isRecordOf(w.feed.ctx.state, 'attachment', w.after) ? w.after.data : undefined,
      ),
  },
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

function linesOf(
  kind: LinesKind,
  type: EntityType | null,
  located: Located | undefined,
  ctx: LineContext,
): DiffLine[] {
  const after = located?.after.record;
  if (type === null || after === undefined) return [];
  if (kind === 'diff') return diffChanges(type, located?.before?.record, after, ctx);
  if (kind === 'created') return createdLines(type, after, ctx);
  return kind === 'removed' ? removedLines(type, after, ctx) : [];
}

/**
 * Index from event ID to the version it made and its neighbours, built once from the entity
 * histories of the core projection (`state.history`): the feed never replays the log per entry.
 */
function indexHistory(state: ProjectionState): Map<string, Located> {
  const index = new Map<string, Located>();
  for (const revisions of Object.values(state.history)) {
    revisions.forEach((after, i) => {
      if (!after.direct) return;
      const before = revisions[i - 1];
      const next = revisions[i + 1];
      index.set(after.record.lastEventId, {
        after,
        ...(before === undefined ? {} : { before }),
        ...(next === undefined ? {} : { next }),
      });
    });
  }
  return index;
}

/** Projects the known events. Unknown types leave the history; seq is renumbered to stay gap-free. */
function projectSafely(groupId: string, events: readonly LooseEvent[]): ProjectionState {
  const known: StoredEvent[] = events.filter(isStored).map((e, i) => ({ ...e, seq: i + 1 }));
  try {
    return project(known, groupId);
  } catch {
    return emptyState(groupId);
  }
}

function layerPending(
  confirmed: ProjectionState,
  pending: readonly ClientEvent[],
): ProjectionState {
  try {
    return applyPending(confirmed, pending.filter(isKnown)).state;
  } catch {
    return confirmed;
  }
}

function filtersOf(e: LooseEvent, meId: string | undefined): FilterKey[] {
  const out: FilterKey[] = ['all'];
  if (meId !== undefined && e.author_kind !== 'system' && e.author_member_id === meId) {
    out.push('mine');
  }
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

function targetOf(e: LooseEvent, state: ProjectionState): ActivityTarget | null {
  if (!isKnown(e)) return null;
  const id = e.entity_id;
  const expense = e.entity_type === 'expense' ? state.expenses[id] : undefined;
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

/**
 * Undo action of one entry: restore the version before this change. Needs a direct earlier
 * version of the same entity; the core says if it can be a rollback target (F08, D05).
 */
function undoOf(e: LooseEvent, located: Located | undefined, feed: Feed): EntryUndo | null {
  const type = entityTypeOf(e);
  const earlier = located?.before;
  if (type === null || e.batch_id !== null || earlier === undefined || !earlier.direct) return null;
  const target = { id: earlier.record.lastEventId, entity_type: type, entity_id: e.entity_id };
  const reason = rollbackBlockReason(feed.ctx.state, target);
  if (reason === null) {
    const versionAt = feed.times.get(target.id) ?? e.client_ts;
    return { kind: 'available', target, versionAt, newest: located?.next === undefined };
  }
  return reason === 'NO_CHANGE' ? { kind: 'done' } : null;
}

const REMOVABLE: ReadonlySet<EntityType | null> = new Set<EntityType>(REMOVABLE_TYPES);
const isRemovable = (type: EntityType | null): type is RemovableType => REMOVABLE.has(type);

/**
 * Undo of the change that made an expense, payment or recurring bill (a recurring run too): it
 * deletes the item. Done once the item is deleted; none inside an import (its batch has the undo).
 */
function removeOf(e: LooseEvent, feed: Feed): EntryUndo | null {
  const type = entityTypeOf(e);
  if (!e.type.endsWith('.created') || e.batch_id !== null || !isRemovable(type)) return null;
  const record = getRecord(feed.ctx.state, type, e.entity_id);
  if (record === undefined) return null;
  return record.deleted
    ? { kind: 'done' }
    : { kind: 'remove', entityType: type, entityId: e.entity_id };
}

const whenOf = (item: Item) =>
  (item.pending ? undefined : item.event.server_ts) ?? item.event.client_ts;

/** Events of one entry, oldest first: never empty. */
type Run = readonly [Item, ...Item[]];

const lastOf = (run: Run): Item => run[run.length - 1] ?? run[0];

/** An entry for some events with the plain defaults: no lines, no undo, no link. */
function entryOf(items: Run, author: string, meId: string | undefined): ActivityEntry {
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
    filters: [...new Set(items.flatMap((i) => filtersOf(i.event, meId)))],
    target: null,
    undo: null,
    entityId: null,
  };
}

const ACTIONS: Readonly<Record<string, string>> = a.panel.actions;

/** "Added", "Edited"... by the action of an event type ("expense.created"), or ''. */
function actionOf(type: string): string {
  const action = type.slice(type.indexOf('.') + 1);
  return Object.hasOwn(ACTIONS, action) ? (ACTIONS[action] ?? '') : '';
}

/** The sentence of an event, its subject in bold and its short facts. */
function tell<K extends EventType>(
  type: K,
  words: Words<K>,
  author: string,
  label: string,
): Pick<ActivityEntry, 'sentence' | 'subject' | 'meta'> {
  const kind = EVENTS[type];
  const name = kind.name?.(words) ?? (label || t.common.anItem);
  const { after } = words;
  return {
    sentence: kind.sentence(author, name, words),
    subject: (kind.subject?.(words) ?? true) && name !== '' ? name : null,
    meta: kind.meta === undefined || after === undefined ? [] : kind.meta(words, after),
  };
}

/** The entry of one event, from its row of the event table. */
function single(item: Item, feed: Feed): ActivityEntry {
  const { ctx } = feed;
  const e = item.event;
  const author = authorOf(e, ctx);
  const entry = entryOf([item], author, ctx.meId);
  if (!isKnown(e)) {
    return { ...entry, sentence: s.unknown(author), lines: [a.facts.unknownType(String(e.type))] };
  }
  const kind = EVENTS[e.type];
  const type = entityTypeOf(e);
  const located = feed.versions.get(e.id);
  const after = located?.after.record;
  const lines = linesOf(kind.lines ?? 'diff', type, located, ctx);
  const label = type === null || after === undefined ? '' : entityLabel(type, after, ctx);
  const told = tell(e.type, { event: e, after, lines, feed }, author, label);
  const later =
    located?.next === undefined ? undefined : feed.events.get(located.next.record.lastEventId);
  const change = lines.find((line) => typeof line !== 'string');
  return {
    ...entry,
    ...told,
    laterBy: later === undefined ? null : authorOf(later, ctx),
    removal: e.type.endsWith('.deleted'),
    preview: entry.filters.includes('edits') && change !== undefined ? change : null,
    amount:
      kind.amount && type !== null && after !== undefined
        ? amountOf(type, after, ctx) || null
        : null,
    tile: tileOf(type, after, ctx),
    lines: lines.map(lineText),
    what: actionOf(e.type),
    factRows: kind.lines === 'created' || kind.lines === 'removed',
    rows:
      kind.lines === 'created' && type !== null && after !== undefined
        ? createdRows(type, after, ctx)
        : lines.map(panelRowOf),
    conflict: !item.pending && e.conflict === true ? conflictOf(e, located, ctx) : null,
    target: targetOf(e, ctx.state),
    undo: undoOf(e, located, feed) ?? removeOf(e, feed),
    entityId: e.entity_id,
  };
}

/** Counted kinds of an import, in line order. Any other event counts as an "other item". */
const IMPORT_COUNTS = [
  { type: 'expense.created', words: a.facts.expenseCount },
  { type: 'settlement.created', words: a.facts.paymentCount },
  { type: 'member.added', words: a.facts.memberCount },
] as const;

function importFacts(items: readonly Item[]): string[] {
  // Only the batch: a backup restore's deletes and archives outside it are not "imported".
  const types = items
    .filter((i) => i.event.batch_id !== null)
    .map((i) => i.event.type)
    .filter((type) => type !== 'import.committed');
  const isCounted = (type: string) => IMPORT_COUNTS.some((c) => c.type === type);
  const counts = [
    ...IMPORT_COUNTS.map((c) => ({ n: types.filter((x) => x === c.type).length, words: c.words })),
    { n: types.filter((x) => !isCounted(x)).length, words: a.facts.otherCount },
  ];
  return counts.filter((c) => c.n > 0).map((c) => c.words(c.n));
}

/** The kinds of an import that show one by one under their filter, with their own date. */
const IMPORTED_KINDS = new Map<string, { filter: FilterKey; date: string }>([
  ['expense.created', { filter: 'expenses', date: 'expense_date' }],
  ['settlement.created', { filter: 'settlements', date: 'settled_date' }],
]);

/**
 * One imported expense or payment, shown only under the Expenses or Payments filter: the
 * import is one row under All, but a filter is for finding the items themselves. The row
 * gives the item's own date, since every item of an import shares the time of the import.
 */
function importedItem(item: Item, feed: Feed): ActivityEntry | null {
  const kind = IMPORTED_KINDS.get(item.event.type);
  if (kind === undefined) return null;
  const entry = single(item, feed);
  const { payload } = item.event;
  const date = isData(payload) ? payload[kind.date] : undefined;
  const when =
    typeof date === 'string' ? [a.meta.dated(formatShortDate(date, feed.ctx.today))] : [];
  const sentence =
    kind.filter === 'expenses'
      ? s.importedExpense(entry.author, entry.subject ?? t.common.anItem)
      : s.importedPayment(entry.author);
  return { ...entry, sentence, meta: [...entry.meta, ...when], filters: [kind.filter] };
}

/** Undo of an import batch, offered once the commit is known; "done" after a rollback. */
function batchUndo(state: ProjectionState, batchId: string): EntryUndo | null {
  const batch = state.batches[batchId];
  if (batch === undefined) return null;
  if (batch.rolledBack) return { kind: 'done' };
  return { kind: 'batch', batchId, restore: batch.data?.source === 'backup' };
}

/**
 * One entry for a committed import: "You imported 42 expenses from Splitwise". Undo takes the
 * whole batch back out with one `batch.rolled_back` (D30).
 */
function importEntry(items: Run, batchId: string, ctx: LineContext): ActivityEntry {
  const author = authorOf(items[0].event, ctx);
  const facts = importFacts(items);
  const entry = entryOf(items, author, ctx.meId);
  return {
    ...entry,
    // Its expenses and payments show one by one under their own filters (importedItem).
    filters: entry.filters.filter((f) => f === 'all' || f === 'mine'),
    sentence: s.importCommitted(author, ctx.state.batches[batchId]?.data?.source, facts[0]),
    subject: facts[0] ?? null,
    lines: facts.length > 0 ? [facts.join(', ')] : [],
    undo: batchUndo(ctx.state, batchId),
  };
}

/** A group created with its first members: one entry that names them. */
function groupCreateEntry(run: Run, feed: Feed): ActivityEntry {
  const nameOf = ({ event: { payload } }: Item) =>
    isData(payload) && typeof payload.name === 'string' ? payload.name : '';
  const first = run[0];
  if (run.length === 1) return single(first, feed);
  const names = run
    .slice(1)
    .map(nameOf)
    .filter((n) => n !== '');
  const author = authorOf(first.event, feed.ctx);
  const name = nameOf(first);
  return {
    ...entryOf(run, author, feed.ctx.meId),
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
 * For each pair of member and line that the session touched: the weight before the first touch
 * and after the last. Each event is compared with its own earlier version, so taps of other
 * members between two taps of the author never count as theirs.
 */
function sessionMoves(group: Run, feed: Feed): Move[] {
  const moves = new Map<string, Move>();
  for (const { event } of group) {
    const located = feed.versions.get(event.id);
    const before = located?.before?.record;
    const after = located?.after.record;
    const { state } = feed.ctx;
    if (!isRecordOf(state, 'expense', after)) continue;
    if (before !== undefined && !isRecordOf(state, 'expense', before)) continue;
    for (const change of diffItemAssignments(before?.data, after.data)) {
      const member = change.member_id;
      for (const item of [...change.added, ...change.removed, ...change.reweighted]) {
        const to = weightOn(after, item, member);
        const known = moves.get(`${member}/${item}`);
        if (known !== undefined) known.to = to;
        else
          moves.set(`${member}/${item}`, {
            member,
            item,
            from: weightOn(before, item, member),
            to,
          });
      }
    }
  }
  return [...moves.values()];
}

/**
 * One entry for a tapping session: the `expense.items_assigned` events of one author on one
 * expense, with pauses under ten minutes. The sentence counts the lines, the lines name who got
 * or lost which item, in receipt order. A line added and removed again is no change. Undo is not
 * offered: it would restore the whole receipt and drop the taps of other members.
 */
function sessionEntry(group: Run, feed: Feed): ActivityEntry | null {
  const first = group[0].event;
  const last = lastOf(group).event;
  const after = feed.versions.get(last.id)?.after.record;
  if (!isRecordOf(feed.ctx.state, 'expense', after)) return null;
  const { ctx } = feed;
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
  const lines = rows.map(({ member, move, ids }) =>
    move.words(
      ctx.state.members[member]?.data.name ?? t.common.someone,
      ids.map((id) => isolateRtl(labels.get(id) ?? '?')).join(', '),
    ),
  );
  const total = (kind: string) =>
    rows.filter((row) => row.move.kind === kind).reduce((n, row) => n + row.ids.length, 0);
  const [added, removed, reweighted] = [total('added'), total('removed'), total('reweighted')];
  const onlyAuthor = rows.length > 0 && rows.every((row) => row.member === first.author_member_id);
  const author = authorOf(first, ctx);
  const title = after.data.title;
  let sentence = s.itemsChanged(author, title);
  if (added > 0 && removed === 0 && reweighted === 0) {
    sentence = onlyAuthor
      ? s.itemsChose(author, added, title)
      : s.itemsAssignedTo(author, added, title);
  } else if (removed > 0 && added === 0 && reweighted === 0) {
    sentence = s.itemsRemoved(author, removed, title);
  }
  return {
    ...entryOf(group, author, ctx.meId),
    sentence,
    authorId: first.author_member_id,
    subject: title,
    lines,
    target: targetOf(last, ctx.state),
    entityId: last.entity_id,
  };
}

/**
 * Batch of an event: its batch ID, the batch that `import.committed` closes, or the backup
 * restore that lists it as `replaced` (its deletes and archives show in the restore's entry).
 */
function batchOf(e: LooseEvent, replacedBy: ReadonlyMap<string, string>): string | null {
  return (
    e.batch_id ?? (e.type === 'import.committed' ? e.entity_id : (replacedBy.get(e.id) ?? null))
  );
}

/** Batch ID of each event that a committed backup restore sent outside its batch. */
function replacedEvents(state: ProjectionState): Map<string, string> {
  const map = new Map<string, string>();
  for (const [batchId, batch] of Object.entries(state.batches)) {
    for (const id of batch.data?.replaced ?? []) map.set(id, batchId);
  }
  return map;
}

/** True when `next` belongs to the create-group action that began with `first`. */
function continuesGroupCreate(first: LooseEvent, next: LooseEvent | undefined): boolean {
  return (
    next !== undefined &&
    next.type === 'member.added' &&
    next.batch_id === null &&
    next.device_id === first.device_id &&
    next.client_ts === first.client_ts
  );
}

/** Groups items by key; each group is in feed order. */
function groupBy(items: readonly Item[], keyOf: (item: Item) => string | null) {
  const groups = new Map<string, [Item, ...Item[]]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key === null) continue;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }
  return groups;
}

/** Taps of one author on one expense form one session, by the ID of each of its events. */
function sessionsOf(items: readonly Item[]): Map<string, Run> {
  const byEvent = new Map(items.map((item) => [item.event.id, item]));
  const sessionOf = new Map<string, Run>();
  for (const group of assignmentSessions(items.map((item) => item.event))) {
    if (!group.every((e) => e.type === 'expense.items_assigned')) continue;
    const [first, ...rest] = group.flatMap((e) => byEvent.get(e.id) ?? []);
    if (first === undefined) continue;
    const session: Run = [first, ...rest];
    for (const e of group) sessionOf.set(e.id, session);
  }
  return sessionOf;
}

/**
 * Groups the events of one import batch, one create-group action, and one tapping session
 * (oldest first). A batch can span several pushes, so another device's event can sit between its
 * events: a group is one entry placed where its last event is. A batch shows only once its
 * `import.committed` is in the state; until then (or after a cancel) its events stay out.
 */
function groupItems(items: readonly Item[], feed: Feed): ActivityEntry[] {
  const replacedBy = replacedEvents(feed.ctx.state);
  const batches = groupBy(items, (item) => batchOf(item.event, replacedBy));
  const sessions = sessionsOf(items);
  const creates = groupCreates(items);
  const isLast = (group: Run, item: Item) => lastOf(group) === item;
  /** The entries an item adds where it stands: none for an event that a later one sums up. */
  const entriesAt = (item: Item): (ActivityEntry | null)[] => {
    const e = item.event;
    const batch = batchOf(e, replacedBy);
    const session = sessions.get(e.id);
    if (session !== undefined) {
      return [isLast(session, item) ? (sessionEntry(session, feed) ?? single(item, feed)) : null];
    }
    if (batch !== null) {
      const group = batches.get(batch) ?? [item];
      if (feed.ctx.state.batches[batch]?.data == null) return [];
      return [
        importedItem(item, feed),
        isLast(group, item) ? importEntry(group, batch, feed.ctx) : null,
      ];
    }
    const run = creates.get(item);
    if (run !== undefined) return [groupCreateEntry(run, feed)];
    return creates.has(item) ? [] : [single(item, feed)];
  };
  return items.flatMap(entriesAt).filter((entry): entry is ActivityEntry => entry !== null);
}

/**
 * The create-group runs of a feed: a `group.created` maps to its run, the first members it added
 * map to undefined (the run's entry stands for them).
 */
function groupCreates(items: readonly Item[]): Map<Item, Run | undefined> {
  const creates = new Map<Item, Run | undefined>();
  items.forEach((item, i) => {
    if (item.event.type !== 'group.created') return;
    let end = i + 1;
    while (continuesGroupCreate(item.event, items[end]?.event)) end += 1;
    const members = items.slice(i + 1, end);
    creates.set(item, [item, ...members]);
    for (const member of members) creates.set(member, undefined);
  });
  return creates;
}

/** A confirmed outbox event shows the server time and entity version the push reply gave. */
function withServerFacts(event: LooseEvent, row: OutboxRow): LooseEvent {
  if (row.state !== 'confirmed') return event;
  return {
    ...event,
    ...(row.server_ts ? { server_ts: row.server_ts } : {}),
    ...(row.entity_version ? { entity_version: row.entity_version } : {}),
  };
}

/**
 * Builds the feed, newest first: confirmed events in seq order, then pending outbox events in
 * local order. Versions come from the core entity histories, so a diff compares the entity
 * with its previous version. Pure: the screen calls it once for each change of the database.
 */
export function buildActivity(input: ActivityInput): ActivityModel {
  const confirmedIds = new Set(input.events.map((e) => e.id));
  const rows = input.outbox
    .filter((r) => r.state !== 'rejected' && !confirmedIds.has(r.id))
    .sort((x, y) => x.local_order - y.local_order);
  const state = layerPending(
    projectSafely(input.groupId, input.events),
    rows.map((r) => r.event),
  );
  const timeZone = state.group?.data.time_zone ?? input.timeZone ?? 'UTC';
  const items: Item[] = [
    ...input.events.map((event) => ({ event, pending: false })),
    ...rows.map((row) => ({
      event: withServerFacts(row.event, row),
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

/** The entries under one filter, newest first. Every entry that shows under All says so. */
export function entriesIn(model: ActivityModel, filter: FilterKey): ActivityEntry[] {
  return model.entries.filter((e) => e.filters.includes(filter));
}
