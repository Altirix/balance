import {
  applyPending,
  emptyState,
  project,
  type MemberRecord,
  type ProjectionState,
} from '@balance/core';
import { MemberAddedPayload, StoredEvent, newId, type ClientEvent } from '@balance/schema';
import { getDeviceId, setActiveGroupId } from '../db/identity';
import { getDb, type BalanceDb, type GroupRow, type OutboxRow } from '../db/schema';
import { setPendingCount } from '../state/sync-status';
import { buildMemberAdded, dateInZone, deviceTimeZone } from './events';

/** Make the stored form of an event the server confirmed. */
export function toStoredEvent(event: ClientEvent, seq: number): StoredEvent {
  return StoredEvent.parse({
    ...event,
    seq,
    entity_version: 1,
    conflict: false,
    server_ts: event.client_ts,
  });
}

export interface SaveGroupInput {
  groupId: string;
  token: string;
  name: string;
  baseCurrency: string;
  events: readonly StoredEvent[];
  /** Highest server seq in `events`. */
  cursorSeq: number;
  /** Member this device is. Null keeps an earlier choice, or none. */
  selectedMemberId?: string | null;
}

/**
 * Store a group on this device: the group row (token included), its events, and mark it the
 * active group. An earlier member choice stays unless `selectedMemberId` is given.
 */
export async function saveGroup(input: SaveGroupInput, db: BalanceDb = getDb()): Promise<void> {
  await db.transaction('rw', db.groups, db.events, db.meta, async () => {
    const existing = await db.groups.get(input.groupId);
    const row: GroupRow = {
      group_id: input.groupId,
      token: input.token,
      name: input.name,
      base_currency: input.baseCurrency,
      selected_member_id: input.selectedMemberId ?? existing?.selected_member_id ?? null,
      cursor_seq: Math.max(existing?.cursor_seq ?? 0, input.cursorSeq),
    };
    await db.groups.put(row);
    await db.events.bulkPut([...input.events]);
    await setActiveGroupId(input.groupId, db);
  });
}

const MAX_KEY = Number.MAX_SAFE_INTEGER;

/** Confirmed events of a group in seq order. */
export async function loadEvents(groupId: string, db: BalanceDb = getDb()): Promise<StoredEvent[]> {
  return db.events
    .where('[group_id+seq]')
    .between([groupId, 0], [groupId, MAX_KEY], true, true)
    .toArray();
}

/** Outbox rows of a group in local order. */
export async function loadOutbox(groupId: string, db: BalanceDb = getDb()): Promise<OutboxRow[]> {
  return db.outbox
    .where('[group_id+local_order]')
    .between([groupId, 0], [groupId, MAX_KEY], true, true)
    .toArray();
}

/** Current state of a group: the confirmed log with pending outbox events on top. */
export async function loadState(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<ProjectionState> {
  const [events, outbox] = await Promise.all([loadEvents(groupId, db), loadOutbox(groupId, db)]);
  const confirmed = events.length > 0 ? project(events, groupId) : emptyState(groupId);
  // A rejected event is kept for the member to see but is not part of the state (02 Arch 6a).
  return applyPending(
    confirmed,
    outbox.filter((r) => r.state !== 'rejected').map((r) => r.event),
  ).state;
}

/** A member shown on "Who are you". */
export interface MemberChoice {
  id: string;
  name: string;
  /** First join date, `YYYY-MM-DD`. */
  since: string;
}

function isActive(member: MemberRecord, today: string): boolean {
  if (member.archived) return false;
  const last = member.data.periods[member.data.periods.length - 1];
  return last !== undefined && (last.leave_date === null || last.leave_date >= today);
}

/** Members who have not left and are not archived, in the order they were added. */
export function activeMembers(state: ProjectionState, today: string): MemberChoice[] {
  return Object.values(state.members)
    .filter((m) => isActive(m, today))
    .map((m) => ({
      id: m.id,
      name: m.data.name,
      since: m.data.periods[0]?.join_date ?? today,
    }));
}

/** Check a typed member name with the event schema. Returns the clean name, or null. */
export function cleanMemberName(raw: string): string | null {
  const parsed = MemberAddedPayload.shape.name.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Count the outbox and show it in the sync pill. */
export async function refreshPendingCount(db: BalanceDb = getDb()): Promise<void> {
  setPendingCount(await db.outbox.where('state').anyOf('pending', 'sending', 'error').count());
}

/**
 * "I am not listed. Add me": make a `member.added` event for this person, queue it in the
 * outbox as pending (the sync engine pushes it later), and select the new member on this device.
 * Returns the new member ID. Throws when the name is not valid.
 */
export async function addMeToGroup(
  groupId: string,
  rawName: string,
  db: BalanceDb = getDb(),
): Promise<string> {
  const name = cleanMemberName(rawName);
  if (name === null) throw new Error('Invalid member name');
  const [state, deviceId] = await Promise.all([loadState(groupId, db), getDeviceId(db)]);
  const timeZone = state.group?.data.time_zone ?? deviceTimeZone();
  const now = new Date();
  const memberId = newId();
  const event = buildMemberAdded({
    groupId,
    deviceId,
    authorMemberId: memberId,
    memberId,
    name,
    joinDate: dateInZone(timeZone, now),
    now,
  });

  await db.transaction('rw', db.groups, db.outbox, async () => {
    const last = await db.outbox
      .where('[group_id+local_order]')
      .between([groupId, 0], [groupId, MAX_KEY], true, true)
      .last();
    await db.outbox.add({
      id: event.id,
      group_id: groupId,
      local_order: (last?.local_order ?? 0) + 1,
      state: 'pending',
      error: null,
      event,
    });
    if ((await db.groups.update(groupId, { selected_member_id: memberId })) === 0) {
      throw new Error('Unknown group');
    }
  });
  await refreshPendingCount(db);
  return memberId;
}
