import {
  applyPending,
  assignmentSessions,
  diffItemAssignments,
  emptyState,
  project,
  revisionsOf,
  rollbackBlockReason,
  type EntityRecord,
  type ExpenseRecord,
  type MemberAssignmentChange,
  type SettlementRecord,
  type ProjectionState,
  type Revision,
} from '@balance/core';
import { EVENT_TYPES, type ClientEvent, type EntityType, type StoredEvent } from '@balance/schema';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import type { OutboxRow } from '../../db/schema';
import { t } from '../../i18n';
import { isolateRtl } from '../../i18n/rtl';
import {
  amountOf,
  categoryStateLabel,
  createdLines,
  diffLines,
  entityLabel,
  entityTypeOf,
  factLines,
  removedLines,
  type FieldChange,
  type LineContext,
} from './lines';
import { memberName } from '../expenses/members';
import type {
  ActivityEntry,
  ActivityModel,
  ActivityTarget,
  ConflictVersion,
  EntryUndo,
  FilterKey,
} from './types';

const a = t.activity;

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

interface Located {
  before?: Revision;
  after: Revision;
  /** True when no later version of the entity exists. */
  newest: boolean;
}

const KNOWN_TYPES: ReadonlySet<string> = new Set(EVENT_TYPES);
const isKnown = (e: LooseEvent): boolean => KNOWN_TYPES.has(e.type);

/**
 * Index from event ID to the version it made and the version before it, built once from the
 * entity histories of the core projection (`state.history`). Looking up an event is then O(1),
 * so the feed never replays the log for each entry.
 */
function indexHistory(state: ProjectionState): Map<string, Located> {
  const index = new Map<string, Located>();
  for (const revisions of Object.values(state.history)) {
    revisions.forEach((rev, i) => {
      if (!rev.direct) return;
      const before = revisions[i - 1];
      const newest = i === revisions.length - 1;
      index.set(
        rev.record.lastEventId,
        before === undefined ? { after: rev, newest } : { before, after: rev, newest },
      );
    });
  }
  return index;
}

/** Projects the known events. Unknown types leave the history; seq is renumbered to stay gap-free. */
function projectSafely(groupId: string, events: readonly LooseEvent[]): ProjectionState {
  const known = events
    .filter(isKnown)
    .map((e, i) => ({ ...e, seq: i + 1 }) as unknown as StoredEvent);
  try {
    return project(known, groupId);
  } catch {
    return emptyState(groupId);
  }
}

function layerPending(confirmed: ProjectionState, pending: readonly LooseEvent[]): ProjectionState {
  try {
    return applyPending(confirmed, pending.filter(isKnown) as unknown as ClientEvent[]).state;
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

interface Described {
  sentence: string;
  lines: string[];
  entityType: EntityType | null;
  /** The name the row sets in bold, or null. */
  subject: string | null;
}

/**
 * A member's own change or someone else's. When only the payment details changed, the sentence
 * says so and whose they are (security relevant).
 */
function memberUpdatedSentence(
  e: Extract<Known, { type: 'member.updated' }>,
  lines: readonly string[],
  who: string,
  labelOf: () => string,
): string {
  const s = a.sentences;
  const own = e.author_member_id !== null && String(e.author_member_id) === String(e.entity_id);
  if (lines.length === 1 && lines[0] === a.diff.handles) {
    return own ? s.paymentDetailsOwn(who) : s.paymentDetailsOther(who, labelOf());
  }
  return own ? s.memberUpdatedOwn(who) : s.memberUpdated(who, labelOf());
}

/** A posted bill, a refund, or an added expense. */
function expenseCreatedSentence(
  e: Extract<Known, { type: 'expense.created' }>,
  who: string,
): string {
  const title = e.payload.title;
  if (e.author_kind === 'system') return a.sentences.expensePosted(who, title);
  if (e.payload.refund_of !== undefined) return t.refunds.activity(who, title);
  return a.sentences.expenseAdded(who, title);
}

function describe(
  e: Known,
  located: Located | undefined,
  ctx: LineContext,
  authorName: string,
  restoredDate: string | null,
): Described {
  const after = located?.after.record;
  const entityType = entityTypeOf(e);
  const labelOf = (): string =>
    (entityType !== null && after !== undefined ? entityLabel(entityType, after, ctx) : '') ||
    a.unknownEntity;
  const who = authorName;
  const diff = (): string[] =>
    entityType !== null && after !== undefined
      ? diffLines(entityType, located?.before?.record, after, ctx)
      : [];
  const created = (): string[] =>
    entityType !== null && after !== undefined ? createdLines(entityType, after, ctx) : [];
  const s = a.sentences;
  const out = (sentence: string, lines: string[], subject: string | null = null): Described => ({
    sentence,
    lines,
    entityType,
    subject: subject === '' ? null : subject,
  });

  switch (e.type) {
    case 'group.created':
      return out(s.groupCreated(who, e.payload.name), [], e.payload.name);
    case 'group.updated':
      return out(s.groupUpdated(who), diff());
    case 'member.added':
      return out(s.memberAdded(e.payload.name), created(), e.payload.name);
    case 'member.updated': {
      const lines = diff();
      const own = e.author_member_id !== null && String(e.author_member_id) === String(e.entity_id);
      // Only the payment details changed: say so, and say whose they are (security relevant).
      if (lines.length === 1 && lines[0] === a.diff.handles) {
        return own
          ? out(s.paymentDetailsOwn(who), lines)
          : out(s.paymentDetailsOther(who, labelOf()), lines, labelOf());
      }
      return own
        ? out(s.memberUpdatedOwn(who), lines)
        : out(s.memberUpdated(who, labelOf()), lines, labelOf());
    }
    case 'member.period_changed':
      return out(s.memberPeriod(who, labelOf()), diff(), labelOf());
    case 'member.archived':
      return out(s.memberArchived(who, labelOf()), diff(), labelOf());
    case 'member.restored':
      return out(s.memberRestored(who, labelOf()), diff(), labelOf());
    case 'expense.created': {
      const title = e.payload.title;
      const sentence =
        e.author_kind === 'system'
          ? s.expensePosted(who, title)
          : e.payload.refund_of !== undefined
            ? t.refunds.activity(who, title)
            : s.expenseAdded(who, title);
      return out(sentence, created(), title);
    }
    case 'expense.updated':
      return out(s.expenseEdited(who, labelOf()), diff(), labelOf());
    case 'expense.rate_confirmed':
      return out(s.expenseRate(who, labelOf()), diff(), labelOf());
    case 'expense.items_assigned':
      return out(s.expenseItemsAssigned(who, labelOf()), diff(), labelOf());
    case 'expense.deleted':
      return out(s.expenseDeleted(who, labelOf()), removed(entityType, after, ctx), labelOf());
    case 'expense.restored':
      return out(s.expenseRestored(who, labelOf()), diff(), labelOf());
    case 'settlement.created':
      return out(s.paymentRecorded(who), created());
    case 'settlement.updated':
      return out(s.paymentEdited(who), diff());
    case 'settlement.rate_confirmed':
      return out(s.paymentRate(who), diff());
    case 'settlement.deleted':
      return out(s.paymentDeleted(who), removed(entityType, after, ctx));
    case 'settlement.restored':
      return out(s.paymentRestored(who), diff());
    case 'preset.created':
      return out(s.presetCreated(who, e.payload.name), created(), e.payload.name);
    case 'preset.updated':
      return out(s.presetEdited(who, labelOf()), diff(), labelOf());
    case 'preset.deleted':
      return out(s.presetDeleted(who, labelOf()), removed(entityType, after, ctx), labelOf());
    case 'recurring.created':
      return out(s.recurringCreated(who, e.payload.title), created(), e.payload.title);
    case 'recurring.updated':
      return out(s.recurringEdited(who, labelOf()), diff(), labelOf());
    case 'recurring.paused':
      return out(s.recurringPaused(who, labelOf()), diff(), labelOf());
    case 'recurring.resumed':
      return out(s.recurringResumed(who, labelOf()), diff(), labelOf());
    case 'recurring.deleted':
      return out(s.recurringDeleted(who, labelOf()), removed(entityType, after, ctx), labelOf());
    case 'category.created': {
      const name = categoryStateLabel(ctx, e.payload);
      return out(s.categoryCreated(who, name), created(), name);
    }
    case 'category.updated':
      return out(s.categoryEdited(who, labelOf()), diff(), labelOf());
    case 'category.archived':
      return out(s.categoryArchived(who, labelOf()), diff(), labelOf());
    case 'budget.set':
      return out(t.budget.activity.set(who, labelOf()), diff(), labelOf());
    case 'budget.cleared':
      return out(t.budget.activity.cleared(who, labelOf()), diff(), labelOf());
    case 'attachment.added': {
      const owner = ownerTitle(ctx, e.payload.owner_type, e.payload.owner_id);
      return out(s.attachmentAdded(who, owner), created(), owner);
    }
    case 'attachment.removed': {
      const data = (after as { data?: { owner_type: string; owner_id: string } } | undefined)?.data;
      const owner =
        data === undefined ? a.unknownEntity : ownerTitle(ctx, data.owner_type, data.owner_id);
      return out(s.attachmentRemoved(who, owner), [], owner);
    }
    case 'import.committed':
      return out(s.importCommitted(who, e.payload.source), []);
    case 'entity.rolled_back':
      return out(
        restoredDate === null
          ? s.rolledBack(who, labelOf())
          : s.rolledBackTo(who, labelOf(), restoredDate),
        diff(),
        labelOf(),
      );
    case 'batch.rolled_back': {
      // A batch that never committed was closed before it showed: a cancelled import.
      const target = ctx.state.batches[e.payload.target_batch_id];
      return out(
        target !== undefined && target.data === null
          ? s.batchCancelled(who)
          : s.batchRolledBack(who),
        [],
      );
    }
  }
}

function removed(type: EntityType | null, after: EntityRecord | undefined, ctx: LineContext) {
  return type !== null && after !== undefined ? removedLines(type, after, ctx) : [];
}

function ownerTitle(ctx: LineContext, ownerType: string, ownerId: string): string {
  if (ownerType === 'expense') return ctx.state.expenses[ownerId]?.data.title ?? a.unknownEntity;
  if (ownerType === 'settlement') return a.facts.paymentCount(1);
  return a.unknownEntity;
}

function authorOf(e: LooseEvent, ctx: LineContext): string {
  if (e.author_kind === 'system') return a.system;
  if (e.author_member_id !== null && e.author_member_id === ctx.meId) return a.you;
  const member = e.author_member_id === null ? undefined : ctx.state.members[e.author_member_id];
  return member?.data.name ?? a.someone;
}

/** Who made the next change of the item, when this change is not its newest. */
function laterAuthor(
  e: LooseEvent,
  located: Located | undefined,
  ctx: LineContext,
  feed: FeedIndex,
): string | null {
  if (located === undefined || located.newest) return null;
  const revisions = revisionsOf(ctx.state, e.entity_id);
  const at = revisions.findIndex((r) => r.record.lastEventId === e.id);
  const next = at < 0 ? undefined : revisions[at + 1];
  const event = next === undefined ? undefined : feed.events.get(next.record.lastEventId);
  return event === undefined ? null : authorOf(event, ctx);
}

function authorIdOf(e: LooseEvent): string | null {
  return e.author_kind === 'system' ? null : e.author_member_id;
}

/**
 * Short facts on the row before the time (gap 71). A new payment: its amount and payee, and the
 * payer when someone else recorded it. A new expense: its amount, and how many share it when that
 * is not every active member. Other entries show the time alone.
 */
function metaOf(e: LooseEvent, located: Located | undefined, ctx: LineContext): string[] {
  const record = located?.after.record;
  if (record === undefined) return [];
  if (e.type === 'settlement.created') {
    const s = (record as SettlementRecord).data;
    const amount = amountOf('settlement', record, ctx);
    const payee = memberName(ctx.state, s.to_member_id);
    return [
      s.from_member_id === e.author_member_id
        ? a.meta.to(amount, payee)
        : a.meta.fromTo(amount, memberName(ctx.state, s.from_member_id), payee),
    ];
  }
  if (e.type === 'expense.created') {
    const data = (record as ExpenseRecord).data;
    const sharing = data.shares.filter((share) => share.amount !== 0).length;
    const active = Object.values(ctx.state.members).filter((m) => !m.archived).length;
    const amount = amountOf('expense', record, ctx);
    if (e.author_kind === 'system') return [amount, a.meta.recurring];
    return sharing > 0 && sharing !== active ? [amount, a.meta.splitWays(sharing)] : [amount];
  }
  return [];
}

function targetOf(e: LooseEvent, state: ProjectionState): ActivityTarget | null {
  if (!isKnown(e)) return null;
  if (e.entity_type === 'expense') {
    const record = state.expenses[e.entity_id];
    if (record === undefined) return null;
    return record.deleted
      ? { kind: 'deleted', entityId: e.entity_id, label: a.links.viewDeleted(record.data.title) }
      : { kind: 'open', entityId: e.entity_id, label: a.links.openExpense(record.data.title) };
  }
  if (e.entity_type === 'settlement' && state.settlements[e.entity_id]?.deleted === true) {
    return { kind: 'deleted', entityId: e.entity_id, label: a.links.viewDeletedPayment };
  }
  return null;
}

/** Both versions of a conflict: the later change that won and the earlier one it replaced. */
function conflictVersions(
  e: LooseEvent,
  located: Located | undefined,
  state: ProjectionState,
  ctx: LineContext,
): ConflictVersion[] {
  const type = entityTypeOf(e);
  if (type === null || located === undefined) return [];
  const versions: ConflictVersion[] = [
    { kind: 'kept', lines: factLines(type, located.after.record, ctx) },
  ];
  const wanted = (e.entity_version ?? located.after.record.version) - 1;
  const earlier = revisionsOf(state, e.entity_id).find((r) => r.record.version === wanted);
  if (earlier !== undefined) {
    versions.push({ kind: 'replaced', lines: factLines(type, earlier.record, ctx) });
  }
  return versions;
}

function whenOf(item: Item): string {
  return (item.pending ? undefined : item.event.server_ts) ?? item.event.client_ts;
}

/** Time of every event of the feed by ID, for "restored to the version from 3 May". */
interface FeedIndex {
  /** Time of every event of the feed by ID. */
  times: ReadonlyMap<string, string>;
  /** Every event of the feed by ID, for the author of a later change. */
  events: ReadonlyMap<string, LooseEvent>;
}

function restoredDateOf(e: LooseEvent, feed: FeedIndex, ctx: LineContext, zone: string) {
  if (e.type !== 'entity.rolled_back') return null;
  const targetId = (e.payload as { target_event_id?: string } | null)?.target_event_id;
  const at = targetId === undefined ? undefined : feed.times.get(targetId);
  if (at === undefined) return null;
  const when = new Date(at);
  return Number.isNaN(when.getTime()) ? null : formatShortDate(dateInZone(zone, when), ctx.today);
}

/**
 * Undo action of one entry: restore the version before this change. Needs a direct earlier
 * version of the same entity; the core says if it can be a rollback target (F08, D05).
 */
function undoOf(
  e: LooseEvent,
  located: Located | undefined,
  state: ProjectionState,
  feed: FeedIndex,
): EntryUndo | null {
  const type = entityTypeOf(e);
  if (type === null || !isKnown(e) || e.batch_id !== null) return null;
  const earlier = located?.before;
  if (earlier === undefined || !earlier.direct) return null;
  const target = { id: earlier.record.lastEventId, entity_type: type, entity_id: e.entity_id };
  const reason = rollbackBlockReason(state, target);
  if (reason === null) {
    return {
      kind: 'available',
      target,
      versionAt: feed.times.get(target.id) ?? e.client_ts,
      newest: located?.newest ?? true,
    };
  }
  return reason === 'NO_CHANGE' ? { kind: 'done' } : null;
}

function single(
  item: Item,
  index: Map<string, Located>,
  ctx: LineContext,
  feed: FeedIndex,
  zone: string,
): ActivityEntry {
  const e = item.event;
  const { state } = ctx;
  const located = index.get(e.id);
  const author = authorOf(e, ctx);
  const known = isKnown(e);
  const changes: FieldChange[] = [];
  const watched: LineContext = { ...ctx, onChange: (c) => changes.push(c) };
  const described: Described = known
    ? describe(e as unknown as Known, located, watched, author, restoredDateOf(e, feed, ctx, zone))
    : {
        sentence: a.sentences.unknown(author),
        lines: [a.facts.unknownType(String(e.type))],
        entityType: null,
        subject: null,
      };
  const filters = filtersOf(e, ctx.meId);
  const first = changes[0];
  const conflict =
    !item.pending && known && e.conflict === true ? conflictVersions(e, located, state, ctx) : null;
  return {
    key: e.id,
    eventIds: [e.id],
    sentence: described.sentence,
    author,
    authorId: authorIdOf(e),
    subject: described.subject,
    meta: known ? metaOf(e, located, ctx) : [],
    laterBy: laterAuthor(e, located, ctx, feed),
    removal: known && e.type.endsWith('.deleted'),
    preview:
      filters.includes('edits') && first !== undefined ? { from: first.from, to: first.to } : null,
    at: whenOf(item),
    deviceId: e.device_id,
    pending: item.pending,
    amount: amountOfEntry(e, located, ctx),
    lines: described.lines,
    conflict,
    filters,
    target: targetOf(e, state),
    undo: undoOf(e, located, state, feed),
    entityId: known ? e.entity_id : null,
  };
}

/** Event types whose row shows the amount of the expense or payment. */
const AMOUNT_EVENTS: ReadonlySet<string> = new Set([
  'expense.created',
  'expense.updated',
  'expense.deleted',
  'expense.restored',
  'settlement.created',
  'settlement.updated',
  'settlement.deleted',
  'settlement.restored',
]);

function amountOfEntry(
  e: LooseEvent,
  located: Located | undefined,
  ctx: LineContext,
): string | null {
  const record = located?.after.record;
  if (!AMOUNT_EVENTS.has(e.type) || record === undefined) return null;
  const type = e.type.startsWith('expense') ? 'expense' : 'settlement';
  return amountOf(type, record, ctx) || null;
}

interface MergedText {
  author: string;
  sentence: string;
  /** The name the row sets in bold, or null. */
  subject: string | null;
  lines: string[];
}

function merged(
  items: readonly Item[],
  { author, sentence, subject, lines }: MergedText,
  meId: string | undefined,
  undo: EntryUndo | null = null,
): ActivityEntry {
  const first = items[0] as Item;
  const last = items[items.length - 1] as Item;
  const filters = [...new Set(items.flatMap((i) => filtersOf(i.event, meId)))];
  return {
    key: last.event.id,
    eventIds: items.map((i) => i.event.id),
    sentence,
    author,
    authorId: authorIdOf(first.event),
    subject,
    meta: [],
    preview: null,
    laterBy: null,
    removal: false,
    at: whenOf(last),
    deviceId: first.event.device_id,
    pending: items.some((i) => i.pending),
    amount: null,
    lines,
    conflict: null,
    filters,
    target: null,
    undo,
    entityId: null,
  };
}

/**
 * Undo action of an import batch: the whole batch comes back out with one `batch.rolled_back`
 * (D30). Offered only once the commit event is known; "done" after it was rolled back.
 */
function batchUndo(state: ProjectionState, batchId: string): EntryUndo | null {
  const batch = state.batches[batchId];
  if (batch === undefined) return null;
  return batch.rolledBack ? { kind: 'done' } : { kind: 'batch', batchId };
}

function importLines(items: readonly Item[]): string[] {
  let expenses = 0;
  let payments = 0;
  let members = 0;
  let others = 0;
  for (const { event } of items) {
    if (event.type === 'import.committed') continue;
    if (event.type === 'expense.created') expenses += 1;
    else if (event.type === 'settlement.created') payments += 1;
    else if (event.type === 'member.added') members += 1;
    else others += 1;
  }
  return [
    expenses > 0 ? a.facts.expenseCount(expenses) : null,
    payments > 0 ? a.facts.paymentCount(payments) : null,
    members > 0 ? a.facts.memberCount(members) : null,
    others > 0 ? a.facts.otherCount(others) : null,
  ].filter((x): x is string => x !== null);
}

/** One entry for a committed import: "You imported 42 expenses from Splitwise". */
function importEntry(items: readonly Item[], batch: string, ctx: LineContext): ActivityEntry {
  const author = authorOf((items[0] as Item).event, ctx);
  const lines = importLines(items);
  const what = lines[0];
  const source = ctx.state.batches[batch]?.data?.source;
  const text = {
    author,
    sentence: a.sentences.importCommitted(author, source, what),
    subject: what ?? null,
    lines: lines.length > 0 ? [lines.join(', ')] : [],
  };
  return merged(items, text, ctx.meId, batchUndo(ctx.state, batch));
}

/** Weight of one member on one line of an expense record, 0 when absent. */
function weightOn(record: ExpenseRecord | undefined, itemId: string, memberId: string): number {
  if (record === undefined || record.data.split.method !== 'item') return 0;
  const line = record.data.split.inputs.items.find((l) => l.item_id === itemId);
  return line?.assignees.find((x) => x.member_id === memberId)?.weight ?? 0;
}

type Touch = { member: string; item: string; from: number; to: number };

/**
 * For each pair of line and member that the session touched: the weight before the first touch
 * and after the last. Each event is compared with its own earlier version.
 */
function touchedWeights(group: readonly Item[], index: Map<string, Located>): Map<string, Touch> {
  const touched = new Map<string, Touch>();
  for (const { event } of group) {
    const located = index.get(event.id);
    const before = located?.before?.record as ExpenseRecord | undefined;
    const after = located?.after.record as ExpenseRecord | undefined;
    if (after === undefined) continue;
    for (const change of diffItemAssignments(before?.data, after.data)) {
      for (const item of [...change.added, ...change.removed, ...change.reweighted]) {
        const key = `${change.member_id}/${item}`;
        const to = weightOn(after, item, change.member_id);
        const known = touched.get(key);
        if (known !== undefined) known.to = to;
        else {
          const from = weightOn(before, item, change.member_id);
          touched.set(key, { member: change.member_id, item, from, to });
        }
      }
    }
  }
  return touched;
}

/** A line the member got, lost, or kept with another weight; null for no change. */
function weightChange(from: number, to: number): 'added' | 'removed' | 'reweighted' | null {
  if (from === 0 && to > 0) return 'added';
  if (from > 0 && to === 0) return 'removed';
  return from > 0 && to > 0 && from !== to ? 'reweighted' : null;
}

/**
 * What one session changed, for each member: the lines got, lost, and given another weight, in
 * receipt order. Each event of the session is compared with its own earlier version, so taps of
 * other members between two taps of the author never count as theirs. For each pair of line and
 * member the weight before the first touch and after the last touch decide: a line added and
 * removed again is no change.
 */
function sessionChanges(
  group: readonly Item[],
  index: Map<string, Located>,
  order: ReadonlyMap<string, number>,
): MemberAssignmentChange[] {
  const touched = touchedWeights(group, index);
  const byMember = new Map<string, { added: string[]; removed: string[]; reweighted: string[] }>();
  for (const { member, item, from, to } of touched.values()) {
    const key = weightChange(from, to);
    if (key === null) continue;
    const entry = byMember.get(member) ?? { added: [], removed: [], reweighted: [] };
    entry[key].push(item);
    byMember.set(member, entry);
  }
  const inReceiptOrder = (ids: string[]) =>
    ids.sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0)) as never[];
  return [...byMember.entries()]
    .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    .map(([member_id, e]) => ({
      member_id: member_id as MemberAssignmentChange['member_id'],
      added: inReceiptOrder(e.added),
      removed: inReceiptOrder(e.removed),
      reweighted: inReceiptOrder(e.reweighted),
    }));
}

/**
 * One entry for a tapping session: the `expense.items_assigned` events of one
 * author on one expense, with pauses under ten minutes. The sentence counts the lines that were
 * added, the lines name who got or lost which item. Taps that cancel out leave "changed items".
 * Undo is not offered: it would restore the whole receipt and drop the taps of other members.
 */
function sessionEntry(
  group: readonly Item[],
  index: Map<string, Located>,
  ctx: LineContext,
): ActivityEntry | null {
  const first = group[0] as Item;
  const last = group[group.length - 1] as Item;
  const after = index.get(last.event.id)?.after.record as ExpenseRecord | undefined;
  if (after === undefined) return null;
  const order = new Map<string, number>(
    after.data.items.map((item, position) => [item.id as string, position]),
  );
  const changes = sessionChanges(group, index, order);
  const author = authorOf(first.event, ctx);
  const title = after.data.title;
  const s = a.sentences;
  const authorId = first.event.author_member_id;
  const added = changes.reduce((n, c) => n + c.added.length, 0);
  const removed = changes.reduce((n, c) => n + c.removed.length, 0);
  const reweighted = changes.reduce((n, c) => n + c.reweighted.length, 0);
  const onlyAuthor = changes.length > 0 && changes.every((c) => c.member_id === authorId);
  let sentence = s.itemsChanged(author, title);
  if (added > 0 && removed === 0 && reweighted === 0) {
    sentence = onlyAuthor
      ? s.itemsChose(author, added, title)
      : s.itemsAssignedTo(author, added, title);
  } else if (removed > 0 && added === 0 && reweighted === 0) {
    sentence = s.itemsRemoved(author, removed, title);
  }
  const labels = new Map<string, string>(after.data.items.map((i) => [i.id, i.label]));
  const named = (ids: readonly string[]) =>
    ids.map((id) => isolateRtl(labels.get(id) ?? '?')).join(', ');
  const lines = changes.flatMap((c) => {
    const name = ctx.state.members[c.member_id]?.data.name ?? a.someone;
    return [
      c.added.length > 0 ? a.facts.itemsChose(name, named(c.added)) : null,
      c.removed.length > 0 ? a.facts.itemsRemoved(name, named(c.removed)) : null,
      c.reweighted.length > 0 ? a.facts.itemsReweighted(name, named(c.reweighted)) : null,
    ].filter((x): x is string => x !== null);
  });
  return {
    key: last.event.id,
    eventIds: group.map((i) => i.event.id),
    sentence,
    author,
    authorId,
    subject: title,
    meta: [],
    preview: null,
    laterBy: null,
    removal: false,
    at: whenOf(last),
    deviceId: first.event.device_id,
    pending: group.some((i) => i.pending),
    amount: null,
    lines,
    conflict: null,
    filters:
      authorId !== null && authorId === ctx.meId
        ? ['all', 'expenses', 'mine']
        : ['all', 'expenses'],
    target: targetOf(last.event, ctx.state),
    undo: null,
    entityId: last.event.entity_id,
  };
}

/** Batch of an event: its batch ID, or the batch that `import.committed` closes. */
function batchOf(e: LooseEvent): string | null {
  return e.batch_id ?? (e.type === 'import.committed' ? e.entity_id : null);
}

/** True when `next` belongs to the create-group action that began with `first`. */
function continuesGroupCreate(first: LooseEvent, next: LooseEvent): boolean {
  return (
    next.type === 'member.added' &&
    next.batch_id === null &&
    next.device_id === first.device_id &&
    next.client_ts === first.client_ts
  );
}

type Batch = { items: Item[]; last: number };

/** The events of each import batch, and the position of its last event. */
function batchesOf(items: readonly Item[]): Map<string, Batch> {
  const batches = new Map<string, Batch>();
  items.forEach((item, position) => {
    const batch = batchOf(item.event);
    if (batch === null) return;
    const entry = batches.get(batch) ?? { items: [], last: position };
    entry.items.push(item);
    entry.last = position;
    batches.set(batch, entry);
  });
  return batches;
}

/** Taps of one author on one expense form one session, by the ID of each of its events. */
function sessionsOf(items: readonly Item[]): Map<string, Item[]> {
  const sessionOf = new Map<string, Item[]>();
  const byEvent = new Map(items.map((item) => [item.event.id, item]));
  for (const group of assignmentSessions(items.map((item) => item.event))) {
    const tapped = group.every((e) => e.type === 'expense.items_assigned' && isKnown(e));
    if (!tapped) continue;
    const session = group.map((e) => byEvent.get(e.id) as Item);
    for (const e of group) sessionOf.set(e.id, session);
  }
  return sessionOf;
}

/** What one entry needs besides its events. */
interface GroupEnv {
  index: Map<string, Located>;
  ctx: LineContext;
  times: TimeIndex;
  zone: string;
}

const singleOf = (item: Item, env: GroupEnv) =>
  single(item, env.index, env.ctx, env.times, env.zone);

/**
 * The entry of an import batch, at its last event. A batch shows as imported only once its
 * `import.committed` is in the state. Until then (or after a cancel) its events stay out of the
 * feed.
 */
function batchEntry(
  batch: string,
  group: Batch,
  at: number,
  ctx: LineContext,
): ActivityEntry | null {
  const committed = ctx.state.batches[batch]?.data != null;
  if (!committed || group.last !== at) return null;
  const first = group.items[0] as Item;
  const author = authorOf(first.event, ctx.state);
  return merged(
    group.items,
    author,
    a.sentences.importCommitted(author, ctx.state.batches[batch]?.data?.source),
    importLines(group.items),
    batchUndo(ctx.state, batch),
  );
}

/** A group created with its first members: one entry that names them. */
function groupCreateEntry(run: readonly Item[], env: GroupEnv): ActivityEntry {
  const item = run[0] as Item;
  if (run.length === 1) return singleOf(item, env);
  const names = run
    .slice(1)
    .map((r) => (r.event.payload as { name?: string }).name ?? '')
    .filter((n) => n !== '');
  const name = (item.event.payload as { name?: string }).name ?? '';
  const author = authorOf(item.event, env.ctx.state);
  return merged(
    [...run],
    author,
    a.sentences.groupCreated(author, name),
    names.length > 0 ? [a.facts.members(names.join(', '))] : [],
  );
}

/**
 * Groups the events of one import batch and of one create-group action (oldest first). A batch
 * can span several pushes, so another device's event can sit between its events: the batch is one
 * entry placed where its last event is, and every event of the batch is in it.
 */
function groupItems(
  items: readonly Item[],
  index: Map<string, Located>,
  ctx: LineContext,
  feed: FeedIndex,
  zone: string,
) {
  const env: GroupEnv = { index, ctx, times, zone };
  const entries: ActivityEntry[] = [];
  const batches = batchesOf(items);
  const sessionOf = sessionsOf(items);
  let i = 0;
  while (i < items.length) {
    const item = items[i] as Item;
    const e = item.event;
    let end = i + 1;
    const batch = batchOf(e);
    const session = sessionOf.get(e.id);
    let entry: ActivityEntry | null;
    if (session !== undefined) {
      if (session[session.length - 1]?.event.id === e.id) {
        const entry = sessionEntry(session, index, ctx);
        entries.push(entry ?? single(item, index, ctx, feed, zone));
      }
    } else if (batch !== null) {
      const group = batches.get(batch) as { items: Item[]; last: number };
      // A batch shows as imported only once its `import.committed` is in the state. Until then
      // (or after a cancel) its events stay out of the feed.
      const committed = ctx.state.batches[batch]?.data != null;
      if (committed && group.last === i) {
        entries.push(importEntry(group.items, batch, ctx));
      }
    } else if (e.type === 'group.created') {
      while (end < items.length && continuesGroupCreate(e, (items[end] as Item).event)) end += 1;
      const run = items.slice(i, end);
      if (run.length === 1) {
        entries.push(single(item, index, ctx, feed, zone));
      } else {
        const names = run
          .slice(1)
          .map((r) => (r.event.payload as { name?: string }).name ?? '')
          .filter((n) => n !== '');
        const name = (e.payload as { name?: string }).name ?? '';
        const author = authorOf(e, ctx);
        const text = {
          author,
          sentence: a.sentences.groupCreated(author, name),
          subject: name === '' ? null : name,
          lines: names.length > 0 ? [a.facts.members(names.join(', '))] : [],
        };
        entries.push(merged(run, text, ctx.meId));
      }
    } else {
      entries.push(single(item, index, ctx, feed, zone));
    }
    if (entry !== null) entries.push(entry);
    i = end;
  }
  return entries;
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
  const pendingEvents = rows.map((r) => r.event as unknown as LooseEvent);

  const confirmed = projectSafely(input.groupId, input.events);
  const state = layerPending(confirmed, pendingEvents);
  const timeZone = state.group?.data.time_zone ?? input.timeZone ?? 'UTC';
  const ctx: LineContext = { state, today: dateInZone(timeZone), meId: input.meId };
  const index = indexHistory(state);

  const items: Item[] = [
    ...input.events.map((event) => ({ event, pending: false })),
    ...rows.map((row, i) => ({
      event: withServerFacts(pendingEvents[i] as LooseEvent, row),
      pending: row.state !== 'confirmed',
    })),
  ];
  const feed: FeedIndex = {
    times: new Map(items.map((i) => [i.event.id, whenOf(i)])),
    events: new Map(items.map((i) => [i.event.id, i.event])),
  };
  const entries = groupItems(items, index, ctx, feed, timeZone).reverse();
  return { entries, state, timeZone };
}

export { isolateRtl };
