import {
  applyPending,
  budgetIdFor,
  computeBalances,
  computeShares,
  convertExpenseLines,
  itemShareOutcome,
  joinDateFixes,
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
  type MemberPeriod,
} from '@balance/schema';
import { buildEnvelope } from '../../group/envelope';
import { memberTones } from '../../group/local';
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
interface ReplacedCounts {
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
  /** `tone`: the member's avatar tone in the group after the restore (join order). */
  readonly balances: readonly { memberId: string; name: string; tone: number; amount: number }[];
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
   * Periods of a backup member as this group gets them: the first join date moves back to the
   * member's first expense or payment in the backup, so restored history never shows them as
   * not active (a backup can come from an import that joined everyone on the import day).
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

/** The backup's live entries of one kind as create events of the batch, in log order. */
function creates<R extends { id: string; data: unknown }>(
  p: Planning,
  entityType: EntityType,
  records: readonly R[],
): ClientEvent[] {
  return inLogOrder(records, p.order).map((r) =>
    p.event(entityType, p.toHere(r.id), `${entityType}.created`, p.map(r.data), 0, true),
  );
}

/** Step 2: the backup's live entries, as one batch of create events. */
function backupBatch(p: Planning): ClientEvent[] {
  const { backup, toHere, map, event } = p;
  const base = p.current.group?.data.base_currency ?? '';
  const newMembers = Object.values(backup.members).filter((m) => !p.matched.has(m.id));
  const expenses = inLogOrder(
    Object.values(backup.expenses).filter((e) => !e.deleted),
    p.order,
  );
  const plainFirst = [
    ...expenses.filter((e) => e.data.refund_of === undefined),
    ...expenses.filter((e) => e.data.refund_of !== undefined),
  ];
  return [
    ...inLogOrder(newMembers, p.order).map((m) =>
      event(
        'member',
        toHere(m.id),
        'member.added',
        map({ ...m.data, periods: p.periodsOf(m.id) }),
        0,
        true,
      ),
    ),
    ...creates(
      p,
      'category',
      Object.values(backup.categories).filter((c) => !isSeedCategory(c.id)),
    ),
    ...creates(
      p,
      'recurring',
      Object.values(backup.recurring).filter((r) => !r.deleted),
    ),
    ...creates(
      p,
      'preset',
      Object.values(backup.presets).filter((x) => !x.deleted),
    ),
    ...plainFirst.map((e) =>
      event('expense', toHere(e.id), 'expense.created', refit(map(e.data), base), 0, true),
    ),
    ...creates(
      p,
      'settlement',
      Object.values(backup.settlements).filter((s) => !s.deleted),
    ),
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

/** The ID map, matched members and event maker of one plan. */
function startPlanning(
  prepared: PreparedImport,
  current: ProjectionState,
  choices: ReadonlyMap<string, BackupMemberChoice>,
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
  for (const [id, choice] of choices) {
    if (choice.kind === 'existing') matched.set(id, choice.memberId);
  }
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
    map: <T>(value: T): T => mapIds(value, toHere) as T,
    order,
    event: (entityType, entityId, type, payload, baseVersion, inBatch = false) =>
      ClientEvent.parse({
        ...buildEnvelope(author, entityId, baseVersion),
        batch_id: inBatch ? batchId : null,
        type,
        entity_type: entityType,
        payload,
      }),
  };
}

/** Why a backup cannot replace this group's data before any planning, or null. */
function refusalBefore(
  prepared: PreparedImport,
  current: ProjectionState,
  choices: ReadonlyMap<string, BackupMemberChoice>,
): ReplaceRefusal | null {
  if (prepared.file.group.base_currency !== current.group?.data.base_currency) return 'currency';
  const picked = [...choices.values()].flatMap((c) => (c.kind === 'existing' ? [c.memberId] : []));
  return new Set(picked).size < picked.length ? 'members' : null;
}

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
  const refusal = refusalBefore(prepared, current, choices);
  if (refusal !== null) return { ok: false, code: refusal };
  const batchId = newId();
  const p = startPlanning(prepared, current, choices, who, batchId);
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
