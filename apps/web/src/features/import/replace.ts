import {
  applyPending,
  budgetIdFor,
  computeBalances,
  computeShares,
  convertExpenseLines,
  itemShareOutcome,
  joinDateFixes,
  mappedTwice,
  splitMemberIds,
  suggestMemberMapping,
  validateExpenseInvariants,
  type MemberMapping,
  type ProjectionState,
} from '@balance/core';
import {
  MAX_IMPORT_BATCH_EVENTS,
  type ClientEvent,
  isSeedCategory,
  newId,
  type EntityType,
  type ExpenseCreatedPayload,
  type MemberPeriod,
} from '@balance/schema';
import { eventOf } from '../../group/events';
import { memberTones } from '../../group/local';
import type { LivePhoto, PreparedImport } from './backup-check';
import { buildIdMap, idsOf, mapIds } from './backup-ids';
import { existingMembersOf } from './wizard';

/**
 * The members of a backup, in the order of a member mapping for it: each becomes a member of this
 * group or a new one, as in the CSV import (`suggestMemberMapping`, `mappedTwice`).
 */
export function backupMembers(prepared: PreparedImport): { id: string; name: string }[] {
  return Object.values(prepared.state.members).map((m) => ({ id: m.id, name: m.data.name }));
}

/** The first mapping of a backup's members: by name, the CSV import's rule. */
export function suggestBackupMapping(
  prepared: PreparedImport,
  current: ProjectionState,
): MemberMapping[] {
  return suggestMemberMapping({ members: backupMembers(prepared) }, existingMembersOf(current));
}

/** The events of a restore into this group, checked against its state. */
export interface ReplacePlan {
  readonly groupId: string;
  readonly batchId: string;
  /** Deletes, archives and member periods of this group's own data, sent before the batch. */
  readonly before: readonly ClientEvent[];
  /** The backup's entries as one import batch, `import.committed` last. */
  readonly batch: readonly ClientEvent[];
  /** Archives and pauses of the new entries, and the budgets, sent after the batch. */
  readonly after: readonly ClientEvent[];
  /** Photos of the file with their IDs in this group, for `restorePhotos`. */
  readonly photos: readonly (LivePhoto & { readonly sourceId: string })[];
  /** How many entries of the group the restore deletes. */
  readonly replaced: Readonly<Record<keyof ReturnType<typeof ownData>, number>>;
  /** Balances once every event applies; `tone` is the avatar tone after the restore. */
  readonly balances: readonly { memberId: string; name: string; tone: number; amount: number }[];
}

/** Another currency, two members matched to one, too large for a batch, or an event that fails. */
export type ReplaceRefusal = 'currency' | 'members' | 'too-large' | 'replay';

export type ReplaceResult =
  | { readonly ok: true; readonly plan: ReplacePlan }
  | { readonly ok: false; readonly code: ReplaceRefusal; readonly detail?: string };

interface ReplaceAuthor {
  readonly groupId: string;
  readonly memberId: string;
  readonly deviceId: string;
  readonly now: Date;
}

/** Records in an order where each one comes after those it points to. */
function inLogOrder<R extends { id: string }>(
  records: readonly R[],
  order: ReadonlyMap<string, number>,
): R[] {
  return [...records].sort(
    (a, b) =>
      (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER),
  );
}

/**
 * The expense with shares and base amounts counted again for its member IDs here: core gives a
 * leftover cent to the lowest member ID (D10), so other IDs can move it. Kept when still valid.
 */
function refit(e: ExpenseCreatedPayload, baseCurrency: string): ExpenseCreatedPayload {
  if (validateExpenseInvariants(e, { baseCurrency }).length === 0) return e;
  let lines: readonly { member_id: string; amount: number }[] = e.shares;
  if (e.split.method === 'item') {
    const outcome = itemShareOutcome(e.amount, e.split.inputs, {
      memberIds: splitMemberIds(e.split),
    });
    if (outcome.kind === 'counted') lines = outcome.lines;
  } else {
    lines = computeShares(e.amount, e.split, { memberIds: splitMemberIds(e.split) });
  }
  const base = convertExpenseLines({
    amount: e.amount,
    currency: e.currency,
    baseCurrency,
    rate: e.currency === baseCurrency ? '1' : e.rate,
    payers: e.payers,
    shares: lines,
  });
  const baseOf = (list: readonly { member_id: string; base_amount: number }[], id: string) =>
    list.find((l) => l.member_id === id)?.base_amount ?? 0;
  return {
    ...e,
    base_amount: base.base_amount,
    payers: e.payers.map((p) => ({ ...p, base_amount: baseOf(base.payers, p.member_id) })),
    shares: lines.map((l) => ({
      member_id: l.member_id,
      amount: l.amount,
      base_amount: baseOf(base.shares, l.member_id),
    })),
  } as ExpenseCreatedPayload;
}

const samePeriods = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Children before their parents (sub-categories first). */
const childrenFirst = <C extends { data: { parent_id?: string | null } }>(list: readonly C[]) => [
  ...list.filter((c) => c.data.parent_id != null),
  ...list.filter((c) => c.data.parent_id == null),
];

type MakeEvent = (
  entityType: EntityType,
  entityId: string,
  type: string,
  payload: unknown,
  baseVersion: number,
  inBatch?: boolean,
) => ClientEvent;

/** What every step of the plan shares: both states, the ID map and the event maker. */
interface Planning {
  readonly current: ProjectionState;
  readonly backup: ProjectionState;
  /** Backup member ID to the member of this group it becomes. */
  readonly matched: ReadonlyMap<string, string>;
  readonly toHere: (id: string) => string;
  readonly map: <T>(value: T) => T;
  /** Log position of each backup entity's first event, so parents come before children. */
  readonly order: ReadonlyMap<string, number>;
  /**
   * A backup member's periods, the first join moved back to their first entry in the backup, so
   * restored history never shows them inactive (an import joins everyone on the import day).
   */
  readonly periodsOf: (backupId: string) => readonly MemberPeriod[];
  readonly event: MakeEvent;
}

/** This group's own data, live now: what the restore deletes (archives, for categories). */
function ownData(current: ProjectionState) {
  const expenses = Object.values(current.expenses).filter((e) => !e.deleted);
  return {
    expenses,
    payments: Object.values(current.settlements).filter((s) => !s.deleted),
    presets: Object.values(current.presets).filter((p) => !p.deleted),
    bills: Object.values(current.recurring).filter((r) => !r.deleted),
    categories: Object.values(current.categories).filter(
      (c) => !c.archived && !isSeedCategory(c.id),
    ),
  };
}

/** Step 1: this group's own data goes, refunds before the expenses they refund. */
function deleteOwnData(p: Planning, own: ReturnType<typeof ownData>): ClientEvent[] {
  const { event } = p;
  const refundsFirst = [
    ...own.expenses.filter((e) => e.data.refund_of !== undefined),
    ...own.expenses.filter((e) => e.data.refund_of === undefined),
  ];
  return [
    ...refundsFirst.map((e) => event('expense', e.id, 'expense.deleted', {}, e.version)),
    ...own.payments.map((s) => event('settlement', s.id, 'settlement.deleted', {}, s.version)),
    ...own.presets.map((x) => event('preset', x.id, 'preset.deleted', {}, x.version)),
    ...own.bills.map((r) => event('recurring', r.id, 'recurring.deleted', {}, r.version)),
    ...childrenFirst(own.categories).map((c) =>
      event('category', c.id, 'category.archived', {}, c.version),
    ),
  ];
}

/** Members of this group that the backup's members become take the backup's state and periods. */
function matchMembers(p: Planning): ClientEvent[] {
  const events: ClientEvent[] = [];
  for (const [backupId, memberId] of p.matched) {
    const mine = p.current.members[memberId];
    const theirs = p.backup.members[backupId];
    if (mine === undefined || theirs === undefined) continue;
    const restore = mine.archived && !theirs.archived;
    if (restore) events.push(p.event('member', memberId, 'member.restored', {}, mine.version));
    const theirPeriods = p.periodsOf(backupId);
    if (!samePeriods(mine.data.periods, theirPeriods)) {
      const periods = { periods: theirPeriods };
      const version = mine.version + (restore ? 1 : 0);
      events.push(p.event('member', memberId, 'member.period_changed', periods, version));
    }
  }
  return events;
}

function live<R extends { id: string; deleted: boolean }>(p: Planning, all: Record<string, R>) {
  return inLogOrder(
    Object.values(all).filter((r) => !r.deleted),
    p.order,
  );
}

/** Step 2: the backup's live entries, as one batch of create events. */
function backupBatch(p: Planning): ClientEvent[] {
  const { backup, toHere, map } = p;
  const base = p.current.group?.data.base_currency ?? '';
  const creates = <R extends { id: string; data: unknown }>(
    type: EntityType,
    records: readonly R[],
    payload: (r: R) => unknown = (r) => map(r.data),
  ) => records.map((r) => p.event(type, toHere(r.id), `${type}.created`, payload(r), 0, true));
  const expenses = live(p, backup.expenses);
  const newMembers = Object.values(backup.members).filter((m) => !p.matched.has(m.id));
  const categories = Object.values(backup.categories).filter((c) => !isSeedCategory(c.id));
  return [
    ...inLogOrder(newMembers, p.order).map((m) => {
      const data = map({ ...m.data, periods: p.periodsOf(m.id) });
      return p.event('member', toHere(m.id), 'member.added', data, 0, true);
    }),
    ...creates('category', inLogOrder(categories, p.order)),
    ...creates('recurring', live(p, backup.recurring)),
    ...creates('preset', live(p, backup.presets)),
    ...creates(
      'expense',
      [
        ...expenses.filter((e) => e.data.refund_of === undefined),
        ...expenses.filter((e) => e.data.refund_of !== undefined),
      ],
      (e) => refit(map(e.data), base),
    ),
    ...creates('settlement', live(p, backup.settlements)),
  ];
}

/** Step 3: what a create event cannot say (archived, paused, resumed), then the budgets. */
function afterBatch(p: Planning): ClientEvent[] {
  const { backup, toHere, event } = p;
  const after: ClientEvent[] = [];
  for (const m of Object.values(backup.members)) {
    if (m.archived && !p.matched.has(m.id)) {
      after.push(event('member', toHere(m.id), 'member.archived', { reason: 'manual' }, 1));
    }
  }
  const archived = Object.values(backup.categories).filter(
    (c) => c.archived && !isSeedCategory(c.id),
  );
  for (const c of childrenFirst(archived)) {
    after.push(event('category', toHere(c.id), 'category.archived', {}, 1));
  }
  for (const r of Object.values(backup.recurring).filter((r) => !r.deleted)) {
    if (!r.paused && r.resumeFrom === null) continue;
    after.push(event('recurring', toHere(r.id), 'recurring.paused', {}, 1));
    if (!r.paused && r.resumeFrom !== null) {
      const resume = { resume_from: r.resumeFrom };
      after.push(event('recurring', toHere(r.id), 'recurring.resumed', resume, 2));
    }
  }
  return [...after, ...budgets(p)];
}

/** The backup's budgets on this group's budget entities; budgets it does not have are cleared. */
function budgets(p: Planning): ClientEvent[] {
  const events: ClientEvent[] = [];
  const kept = new Set<string>();
  for (const b of Object.values(p.backup.budgets).filter((b) => !b.cleared)) {
    const categoryId = b.data.category_id === null ? null : p.toHere(b.data.category_id);
    const id = budgetIdFor(p.current, categoryId);
    kept.add(id);
    const payload = { category_id: categoryId, amount: b.data.amount };
    events.push(p.event('budget', id, 'budget.set', payload, p.current.budgets[id]?.version ?? 0));
  }
  for (const b of Object.values(p.current.budgets)) {
    if (!b.cleared && !kept.has(b.id)) {
      events.push(p.event('budget', b.id, 'budget.cleared', {}, b.version));
    }
  }
  return events;
}

function startPlanning(
  prepared: PreparedImport,
  current: ProjectionState,
  mapping: readonly MemberMapping[],
  who: ReplaceAuthor,
  batchId: string,
): Planning {
  const all = [...prepared.create, ...prepared.replay];
  const ids = buildIdMap(
    [...all.flatMap(idsOf), ...prepared.photos.flatMap((x) => [x.id, x.eventId])],
    prepared.file.group.id,
    who.groupId,
    batchId,
  );
  const matched = new Map<string, string>();
  backupMembers(prepared).forEach(({ id }, index) => {
    const choice = mapping[index];
    if (choice?.kind === 'existing') matched.set(id, choice.memberId);
  });
  const toHere = (id: string) => matched.get(id) ?? ids.get(id) ?? id;
  const order = new Map<string, number>();
  all.forEach((e, i) => {
    if (!order.has(e.entity_id)) order.set(e.entity_id, i);
  });
  const author = {
    groupId: who.groupId,
    deviceId: who.deviceId,
    authorMemberId: who.memberId,
    now: who.now,
  };
  const fixed = new Map(joinDateFixes(prepared.state).map((f) => [f.memberId, f.periods]));
  return {
    current,
    backup: prepared.state,
    periodsOf: (id) => fixed.get(id) ?? prepared.state.members[id]?.data.periods ?? [],
    matched,
    toHere,
    map: <T>(value: T): T => mapIds(value, toHere),
    order,
    event: (entityType, entityId, type, payload, baseVersion, inBatch = false) =>
      eventOf(author, {
        entity_type: entityType,
        type,
        id: entityId,
        version: baseVersion,
        payload,
        ...(inBatch ? { batch_id: batchId } : {}),
      }),
  };
}

/** Why a backup cannot replace this group's data before any planning, or null. */
function refusalBefore(
  prepared: PreparedImport,
  current: ProjectionState,
  mapping: readonly MemberMapping[],
): ReplaceRefusal | null {
  if (prepared.file.group.base_currency !== current.group?.data.base_currency) return 'currency';
  return mappedTwice(mapping).size > 0 ? 'members' : null;
}

/**
 * Plans a restore of a checked backup into the open group ("Replace, can be undone"). The group
 * keeps its ID, link, PIN and members; its expenses, payments, own categories, presets and bills
 * are deleted (categories archived) with the normal events. The backup's live entries come in one
 * import batch written by the member who restores (D29), and `import.committed` lists every event
 * sent outside the batch, so Activity shows one entry whose Undo brings this group's data back.
 * Backup members are matched by `mapping`, in `backupMembers` order.
 * Nothing is written: a dry run on `current` checks it.
 */
export function planReplace(
  prepared: PreparedImport,
  current: ProjectionState,
  mapping: readonly MemberMapping[],
  who: ReplaceAuthor,
  fileSha256: string,
): ReplaceResult {
  const refusal = refusalBefore(prepared, current, mapping);
  if (refusal !== null) return { ok: false, code: refusal };
  const batchId = newId();
  const p = startPlanning(prepared, current, mapping, who, batchId);
  const own = ownData(current);
  const before = [...deleteOwnData(p, own), ...matchMembers(p)];
  const batch = backupBatch(p);
  const after = afterBatch(p);

  // Every event outside the batch: Activity shows them in the restore's entry, and its undo
  // rolls back the ones on entities the batch did not create.
  const replaced = [...before, ...after].map((e) => e.id);
  if (Math.max(batch.length + 1, replaced.length) > MAX_IMPORT_BATCH_EVENTS) {
    return { ok: false, code: 'too-large' };
  }
  const commit = { source: 'backup', file_sha256: fileSha256, event_count: batch.length };
  const extra = replaced.length > 0 ? { replaced } : {};
  batch.push(p.event('batch', batchId, 'import.committed', { ...commit, ...extra }, 0, true));

  const view = applyPending(current, [...before, ...batch, ...after]);
  const failed = view.failed[0];
  if (failed !== undefined) {
    return { ok: false, code: 'replay', detail: `${failed.event.type}: ${failed.error.message}` };
  }
  const tones = memberTones(view.state);
  const balances = [...computeBalances(view.state)].map(([memberId, amount]) => ({
    memberId,
    name: view.state.members[memberId]?.data.name ?? '?',
    tone: tones.get(memberId) ?? 0,
    amount,
  }));
  const photos = prepared.photos.map((x) => ({
    sourceId: x.id,
    id: p.toHere(x.id),
    eventId: p.toHere(x.eventId),
    authorMemberId: who.memberId,
    payload: { ...x.payload, owner_id: p.toHere(x.payload.owner_id) },
  }));
  const replacedCounts = {
    expenses: own.expenses.length,
    payments: own.payments.length,
    categories: own.categories.length,
    presets: own.presets.length,
    bills: own.bills.length,
  };
  return {
    ok: true,
    plan: {
      groupId: who.groupId,
      batchId,
      before,
      batch,
      after,
      photos,
      replaced: replacedCounts,
      balances,
    },
  };
}
