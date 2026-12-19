import { ClientEvent, type ExpenseCreatedPayload, IsoDate, newId } from '@balance/schema';
import { buildEnvelope, type EventAuthor } from '../../group/events';
import { groupAuth, pushEvents } from '../../api/client';
import { type BalanceDb, getDb, isStorageFull, StorageFullError } from '../../db/store';
import { appendToOutbox } from '../../sync/outbox';
import { setPendingCount, setStorageFull, syncInputs } from '../../state/sync-status';
import {
  applyPending,
  compareMemberIds,
  defaultParticipants,
  inactiveMembersIn,
  isMemberActiveOn,
  liveRefunds,
  type MemberRecord,
  planRefund,
  type ProjectionState,
  type RefundRequest,
} from '@balance/core';
import { liveCacheFamily, useLiveQuery } from '../../db/live';
import { loadState } from '../../group/local';
import { useGroupSession } from '../../group/session';
import { getDeviceId } from '../../db/identity';

/** `expense.created`: a new expense with a new entity ID. Base version is 0. */
export function buildExpenseCreated(
  author: EventAuthor,
  payload: ExpenseCreatedPayload,
  expenseId: string = newId(),
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, expenseId, 0),
    type: 'expense.created',
    entity_type: 'expense',
    payload,
  });
}

/** `expense.updated`: full new state. `baseVersion` is the version the edit started from (D07). */
export function buildExpenseUpdated(
  author: EventAuthor,
  expenseId: string,
  baseVersion: number,
  payload: ExpenseCreatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, expenseId, baseVersion),
    type: 'expense.updated',
    entity_type: 'expense',
    payload,
  });
}

/** `expense.deleted`: the tombstone. Rollback can restore it (D05). */
export function buildExpenseDeleted(
  author: EventAuthor,
  expenseId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, expenseId, baseVersion),
    type: 'expense.deleted',
    entity_type: 'expense',
    payload: {},
  });
}

/**
 * Write one client event to the outbox (state `pending`) and update the sync pill count.
 * The event must pass the `@balance/schema` client event schema. The push to the server is a
 * later unit; this only writes to the device. Returns the stored event.
 *
 * When the device storage is full, an online device sends the event straight to the server
 * instead, and an offline one throws `StorageFullError` (the pill then says "storage full").
 * Inside another transaction it throws `StorageFullError` at once: a network call there would
 * end that transaction.
 */
export async function saveEvent(event: ClientEvent, db: BalanceDb = getDb()): Promise<ClientEvent> {
  const valid = ClientEvent.parse(event);
  try {
    await appendToOutbox(db, valid.group_id, [valid]);
  } catch (error) {
    if (!isStorageFull(error)) throw error;
    setStorageFull(true);
    if (db.inTransaction) throw new StorageFullError();
    await sendWithoutStoring(valid, db);
    return valid;
  }
  setStorageFull(false);
  setPendingCount(await db.outbox.count());
  return valid;
}

/** Sends one event to the server when the device has no room to queue it. */
async function sendWithoutStoring(event: ClientEvent, db: BalanceDb): Promise<void> {
  if (!syncInputs.get().online) throw new StorageFullError();
  const group = await db.groups.get(event.group_id);
  if (group === undefined) throw new StorageFullError();
  try {
    const outcome = await pushEvents(event.group_id, groupAuth(group), [event]);
    if (outcome.kind !== 'accepted') throw new StorageFullError();
  } catch (error) {
    if (error instanceof StorageFullError) throw error;
    throw new StorageFullError();
  }
}

/**
 * Live current state of a group: the confirmed log with pending outbox events on top
 * (core `project` and `applyPending`). Updates when IndexedDB changes, so a saved expense shows
 * at once. Returns undefined for the first moment.
 */
const KEPT = liveCacheFamily<ProjectionState | undefined>();

export function useGroupState(groupId: string | undefined): ProjectionState | undefined {
  return useLiveQuery(
    () => (groupId === undefined ? undefined : loadState(groupId)),
    [groupId],
    undefined,
    KEPT(groupId ?? ''),
  );
}

/** What every expense screen needs: who and where, once the group and state are loaded. */
export interface ExpenseScreenContext {
  groupId: string;
  memberId: string;
  state: ProjectionState;
  /** Group base currency. */
  currency: string;
  timeZone: string;
}

/** Group session plus live state. Null while loading. Group screens sit behind `RequireMember`. */
export function useExpenseScreenContext(): ExpenseScreenContext | null {
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : undefined;
  const state = useGroupState(groupId);
  if (session.status !== 'ready' || state === undefined || state.group === null) return null;
  return {
    groupId: session.group.group_id,
    memberId: session.memberId,
    state,
    currency: state.group.data.base_currency,
    timeZone: state.group.data.time_zone,
  };
}

/** Avatar tones of the members: each one's place in join order. */
export { memberTones } from '../../group/local';

export interface MemberOption {
  id: string;
  name: string;
}

/** Canonical order (G5), as core. */
function ordered(state: ProjectionState): MemberRecord[] {
  return Object.values(state.members).sort((a, b) => compareMemberIds(a.id, b.id));
}

/** The date field gives "" while a date is half typed. */
function isDate(date: string): boolean {
  return IsoDate.safeParse(date).success;
}

/** The members active on `date` (D15); none for an invalid date. */
export function defaultParticipantIds(state: ProjectionState, date: string): string[] {
  return isDate(date) ? [...defaultParticipants(state, date).memberIds] : [];
}

/** Members not active on the date (D15): allowed, with a soft warning. */
export function inactiveOnDate(
  state: ProjectionState,
  date: string,
  memberIds: readonly string[],
): string[] {
  if (!isDate(date)) return [];
  const lines = memberIds.map((member_id) => ({ member_id }));
  return inactiveMembersIn(state, { expense_date: date, payers: lines, shares: [] });
}

export function selectableMembers(state: ProjectionState): MemberOption[] {
  return ordered(state)
    .filter((m) => !m.archived)
    .map((m) => ({ id: m.id, name: m.data.name }));
}

export function memberName(state: ProjectionState, id: string): string {
  return state.members[id]?.data.name ?? '?';
}

/** Active on `date` (D15), plus anyone already in the split (who left after the date). */
export function membersForSplit(
  state: ProjectionState,
  date: string,
  alsoIds: readonly string[],
): MemberOption[] {
  return ordered(state)
    .filter((m) => isMemberActiveOn(m, date) || (!m.archived && alsoIds.includes(m.id)))
    .map((m) => ({ id: m.id, name: m.data.name }));
}

class ExpenseSaveError extends Error {}

interface Who {
  groupId: string;
  memberId: string;
}

type GroupState = Awaited<ReturnType<typeof loadState>>;

interface Change {
  before?: readonly ClientEvent[];
  event: ClientEvent;
}

/**
 * Check that the projection accepts the events, in order, on top of the current state, then
 * queue them in that order. Nothing is queued when one does not fit. Returns the last event.
 */
async function queueAll(
  who: Who,
  build: (deviceId: string, state: GroupState) => Change,
  db: BalanceDb,
): Promise<ClientEvent> {
  const [state, deviceId] = await Promise.all([loadState(who.groupId, db), getDeviceId(db)]);
  const { before = [], event } = build(deviceId, state);
  if (applyPending(state, [...before, event]).failed.length > 0) {
    throw new ExpenseSaveError('The change does not fit the group state');
  }
  for (const earlier of before) await saveEvent(earlier, db);
  return saveEvent(event, db);
}

export function addExpense(
  who: Who,
  payload: ExpenseCreatedPayload,
  db: BalanceDb = getDb(),
  /** A fixed expense ID, for a form that already holds photos of the new expense. */
  expenseId?: string,
): Promise<ClientEvent> {
  return queueAll(
    who,
    (deviceId) => ({
      event: buildExpenseCreated(
        { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
        payload,
        expenseId,
      ),
    }),
    db,
  );
}

/** `baseVersion` is the version the form opened with (D07). */
export function updateExpense(
  who: Who,
  expenseId: string,
  baseVersion: number,
  payload: ExpenseCreatedPayload,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  return queueAll(
    who,
    (deviceId) => ({
      event: buildExpenseUpdated(
        { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
        expenseId,
        baseVersion,
        payload,
      ),
    }),
    db,
  );
}

/**
 * Delete an expense with `expense.deleted`. Its live refunds (D39) are deleted first, in the same
 * step: an expense with live refunds cannot be deleted on its own (I29).
 */
export function deleteExpense(
  who: Who,
  expenseId: string,
  baseVersion: number,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  return queueAll(
    who,
    (deviceId, state) => {
      const author = { groupId: who.groupId, deviceId, authorMemberId: who.memberId };
      return {
        before: liveRefunds(state, expenseId).map((r) =>
          buildExpenseDeleted(author, r.id, r.version),
        ),
        event: buildExpenseDeleted(author, expenseId, baseVersion),
      };
    },
    db,
  );
}

/**
 * Save a refund of `expenseId` as a new `expense.created` linked to it (D39, I29). Core plans the
 * amounts from the state on the device, so the original is never changed.
 */
export function refundExpense(
  who: Who,
  expenseId: string,
  request: RefundRequest,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  return queueAll(
    who,
    (deviceId, state) => ({
      event: buildExpenseCreated(
        { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
        planRefund(state, expenseId, request),
      ),
    }),
    db,
  );
}
