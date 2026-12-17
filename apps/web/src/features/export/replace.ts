import {
  applyPending,
  budgetIdFor,
  computeBalances,
  computeShares,
  convertExpenseLines,
  itemShareOutcome,
  splitMemberIds,
  suggestMemberMapping,
  validateExpenseInvariants,
  type ProjectionState,
} from '@balance/core';
import {
  ClientEvent,
  MAX_IMPORT_BATCH_EVENTS,
  isSeedCategory,
  newId,
  type EntityType,
  type ExpenseCreatedPayload,
} from '@balance/schema';
import { buildEnvelope } from '../../group/envelope';
import { buildIdMap, idsOf, mapIds } from './plan';
import type { LivePhoto, PreparedImport } from './restore';

/** What one member of the backup becomes in this group. */
export type BackupMemberChoice =
  /** A member that this group already has. */
  | { readonly kind: 'existing'; readonly memberId: string }
  /** A new member of this group, with the backup's name and periods. */
  | { readonly kind: 'new' };

/** A member of the backup, for the matching step. */
export interface BackupMember {
  readonly id: string;
  readonly name: string;
}

/** The members of the backup, in the order the file added them. */
export function backupMembers(prepared: PreparedImport): BackupMember[] {
  return Object.values(prepared.state.members).map((m) => ({ id: m.id, name: m.data.name }));
}

/**
 * The first choice for each member of the backup: the member of this group with the same name,
 * when exactly one has it, else a new member (the rule of the Splitwise import).
 */
export function suggestBackupChoices(
  members: readonly BackupMember[],
  current: ProjectionState,
): Map<string, BackupMemberChoice> {
  const existing = Object.values(current.members).map((m) => ({
    id: m.id,
    name: m.data.name,
    archived: m.archived,
  }));
  const suggested = suggestMemberMapping(
    { members: members.map((m, index) => ({ name: m.name, index, column: index })) },
    existing,
  );
  return new Map(
    members.map((m, i) => {
      const s = suggested[i];
      const choice: BackupMemberChoice =
        s?.kind === 'existing' ? { kind: 'existing', memberId: s.memberId } : { kind: 'new' };
      return [m.id, choice];
    }),
  );
}

/** How many entries of the group the restore deletes. */
export interface ReplacedCounts {
  readonly expenses: number;
  readonly payments: number;
  readonly categories: number;
  readonly presets: number;
  readonly bills: number;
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
  readonly replaced: ReplacedCounts;
  /** Balances once every event applies. */
  readonly balances: readonly { memberId: string; name: string; amount: number }[];
}

export type ReplaceRefusal =
  /** The backup's group currency is not this group's. */
  | 'currency'
  /** Two members of the backup are matched to the same member of this group. */
  | 'members'
  /** The backup does not fit in one import batch. */
  | 'too-large'
  /** An event would not apply to this group (for example a member's periods). */
  | 'replay';

export type ReplaceResult =
  | { readonly ok: true; readonly plan: ReplacePlan }
  | { readonly ok: false; readonly code: ReplaceRefusal; readonly detail?: string };

/** Who restores, from which device, and when. */
export interface ReplaceAuthor {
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
 * The expense with its share lines and base amounts counted again for its member IDs here. Core
 * gives a leftover cent to the lowest member ID (D10), and this group's members have other IDs
 * than the backup's, so an even split of 10.00 in three can move its odd cent. An expense that
 * still passes the money rules is kept as it is.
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

/**
 * Plans a restore of a checked backup into the group that is open (the person's pick of
 * "Replace, can be undone"). This group keeps its ID, link, PIN and members. Its expenses,
 * payments, own categories, presets and recurring bills are deleted (archived for categories)
 * with the normal events, so each can be undone. The backup's live entries then come in one
 * import batch of create events, written by the member who restores (D29), and `import.committed`
 * lists every event the restore sends outside the batch, so Activity shows the restore as one
 * entry and its "Undo" brings this group's data back too.
 * Members of the backup are matched by `choices`; members of this group who are not in the
 * backup stay. Nothing is written here: the plan is checked with a dry run on `current`.
 */
export function planReplace(
  prepared: PreparedImport,
  current: ProjectionState,
  choices: ReadonlyMap<string, BackupMemberChoice>,
  who: ReplaceAuthor,
  fileSha256: string,
): ReplaceResult {
  const backup = prepared.state;
  if (prepared.file.group.base_currency !== current.group?.data.base_currency) {
    return { ok: false, code: 'currency' };
  }
  const picked = [...choices.values()].flatMap((c) => (c.kind === 'existing' ? [c.memberId] : []));
  if (new Set(picked).size < picked.length) return { ok: false, code: 'members' };
  const batchId = newId();
  const all = [...prepared.create, ...prepared.replay];
  const ids = buildIdMap(
    [...all.flatMap(idsOf), ...prepared.photos.flatMap((p) => [p.id, p.eventId])],
    prepared.file.group.id,
    who.groupId,
    batchId,
  );
  const matched = new Map<string, string>();
  for (const [id, choice] of choices)
    if (choice.kind === 'existing') matched.set(id, choice.memberId);
  const toHere = (id: string) => matched.get(id) ?? ids.get(id) ?? id;
  const map = <T>(value: T): T => mapIds(value, toHere) as T;
  // The log position of each entity's first event, so parents come before children.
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
  const event = (
    entityType: EntityType,
    entityId: string,
    type: string,
    payload: unknown,
    baseVersion: number,
    inBatch = false,
  ): ClientEvent =>
    ClientEvent.parse({
      ...buildEnvelope(author, entityId, baseVersion),
      batch_id: inBatch ? batchId : null,
      type,
      entity_type: entityType,
      payload,
    });

  // 1. This group's own data goes, refunds before the expenses they refund.
  const before: ClientEvent[] = [];
  const liveExpenses = Object.values(current.expenses).filter((e) => !e.deleted);
  const refundsFirst = [
    ...liveExpenses.filter((e) => e.data.refund_of !== undefined),
    ...liveExpenses.filter((e) => e.data.refund_of === undefined),
  ];
  for (const e of refundsFirst)
    before.push(event('expense', e.id, 'expense.deleted', {}, e.version));
  const livePayments = Object.values(current.settlements).filter((s) => !s.deleted);
  for (const s of livePayments)
    before.push(event('settlement', s.id, 'settlement.deleted', {}, s.version));
  const livePresets = Object.values(current.presets).filter((p) => !p.deleted);
  for (const p of livePresets) before.push(event('preset', p.id, 'preset.deleted', {}, p.version));
  const liveBills = Object.values(current.recurring).filter((r) => !r.deleted);
  for (const r of liveBills)
    before.push(event('recurring', r.id, 'recurring.deleted', {}, r.version));
  const ownCategories = Object.values(current.categories).filter(
    (c) => !c.archived && !isSeedCategory(c.id),
  );
  // Sub-categories before their parents.
  const childrenFirst = [
    ...ownCategories.filter((c) => c.data.parent_id !== null),
    ...ownCategories.filter((c) => c.data.parent_id === null),
  ];
  for (const c of childrenFirst)
    before.push(event('category', c.id, 'category.archived', {}, c.version));
  // Members of this group that the backup's members become take the backup's periods.
  for (const [backupId, memberId] of matched) {
    const mine = current.members[memberId];
    const theirs = backup.members[backupId];
    if (mine === undefined || theirs === undefined) continue;
    if (mine.archived && !theirs.archived) {
      before.push(event('member', memberId, 'member.restored', {}, mine.version));
    }
    if (!samePeriods(mine.data.periods, theirs.data.periods)) {
      const version = mine.version + (mine.archived && !theirs.archived ? 1 : 0);
      before.push(
        event(
          'member',
          memberId,
          'member.period_changed',
          { periods: theirs.data.periods },
          version,
        ),
      );
    }
  }

  // 2. The backup's live entries, as one batch of create events.
  const batch: ClientEvent[] = [];
  const newMembers = Object.values(backup.members).filter((m) => !matched.has(m.id));
  for (const m of inLogOrder(newMembers, order)) {
    batch.push(event('member', toHere(m.id), 'member.added', map(m.data), 0, true));
  }
  const backupCategories = Object.values(backup.categories).filter((c) => !isSeedCategory(c.id));
  for (const c of inLogOrder(backupCategories, order)) {
    batch.push(event('category', toHere(c.id), 'category.created', map(c.data), 0, true));
  }
  const backupBills = Object.values(backup.recurring).filter((r) => !r.deleted);
  for (const r of inLogOrder(backupBills, order)) {
    batch.push(event('recurring', toHere(r.id), 'recurring.created', map(r.data), 0, true));
  }
  const backupPresets = Object.values(backup.presets).filter((p) => !p.deleted);
  for (const p of inLogOrder(backupPresets, order)) {
    batch.push(event('preset', toHere(p.id), 'preset.created', map(p.data), 0, true));
  }
  const backupExpenses = inLogOrder(
    Object.values(backup.expenses).filter((e) => !e.deleted),
    order,
  );
  const plainFirst = [
    ...backupExpenses.filter((e) => e.data.refund_of === undefined),
    ...backupExpenses.filter((e) => e.data.refund_of !== undefined),
  ];
  for (const e of plainFirst) {
    batch.push(
      event(
        'expense',
        toHere(e.id),
        'expense.created',
        refit(map(e.data), current.group.data.base_currency),
        0,
        true,
      ),
    );
  }
  const backupPayments = Object.values(backup.settlements).filter((s) => !s.deleted);
  for (const s of inLogOrder(backupPayments, order)) {
    batch.push(event('settlement', toHere(s.id), 'settlement.created', map(s.data), 0, true));
  }

  // 3. What a create event cannot say: archived, paused, resumed. Then the budgets.
  const after: ClientEvent[] = [];
  for (const m of newMembers.filter((m) => m.archived)) {
    after.push(event('member', toHere(m.id), 'member.archived', { reason: 'manual' }, 1));
  }
  const archived = backupCategories.filter((c) => c.archived);
  for (const c of [
    ...archived.filter((c) => c.data.parent_id !== null),
    ...archived.filter((c) => c.data.parent_id === null),
  ]) {
    after.push(event('category', toHere(c.id), 'category.archived', {}, 1));
  }
  for (const r of backupBills) {
    if (!r.paused && r.resumeFrom === null) continue;
    after.push(event('recurring', toHere(r.id), 'recurring.paused', {}, 1));
    if (!r.paused && r.resumeFrom !== null) {
      after.push(
        event('recurring', toHere(r.id), 'recurring.resumed', { resume_from: r.resumeFrom }, 2),
      );
    }
  }
  const kept = new Set<string>();
  for (const b of Object.values(backup.budgets).filter((b) => !b.cleared)) {
    const categoryId = b.data.category_id === null ? null : toHere(b.data.category_id);
    const id = budgetIdFor(current, categoryId);
    kept.add(id);
    const mine = current.budgets[id];
    after.push(
      event(
        'budget',
        id,
        'budget.set',
        { category_id: categoryId, amount: b.data.amount },
        mine?.version ?? 0,
      ),
    );
  }
  for (const b of Object.values(current.budgets).filter((b) => !b.cleared && !kept.has(b.id))) {
    after.push(event('budget', b.id, 'budget.cleared', {}, b.version));
  }

  // Every event outside the batch: Activity shows them in the restore's entry, and its undo
  // rolls back the ones on entries the batch did not create.
  const replacedIds = [...before, ...after].map((e) => e.id);
  if (Math.max(batch.length + 1, replacedIds.length) > MAX_IMPORT_BATCH_EVENTS) {
    return { ok: false, code: 'too-large' };
  }
  batch.push(
    event(
      'batch',
      batchId,
      'import.committed',
      {
        source: 'backup',
        file_sha256: fileSha256,
        event_count: batch.length,
        ...(replacedIds.length > 0 ? { replaced: replacedIds } : {}),
      },
      0,
      true,
    ),
  );

  const view = applyPending(current, [...before, ...batch, ...after]);
  const failed = view.failed[0];
  if (failed !== undefined) {
    return { ok: false, code: 'replay', detail: `${failed.event.type}: ${failed.error.message}` };
  }
  const balances = [...computeBalances(view.state)].map(([memberId, amount]) => ({
    memberId,
    name: view.state.members[memberId]?.data.name ?? '?',
    amount,
  }));
  const photos = prepared.photos.map((p) => ({
    sourceId: p.id,
    id: toHere(p.id),
    eventId: toHere(p.eventId),
    authorMemberId: who.memberId,
    payload: { ...p.payload, owner_id: toHere(p.payload.owner_id) },
  }));
  return {
    ok: true,
    plan: {
      groupId: who.groupId,
      batchId,
      before,
      batch,
      after,
      photos,
      replaced: {
        expenses: liveExpenses.length,
        payments: livePayments.length,
        categories: ownCategories.length,
        presets: livePresets.length,
        bills: liveBills.length,
      },
      balances,
    },
  };
}
