import {
  applyEvents,
  applyPending,
  emptyState,
  type MemberRecord,
  type ProjectionState,
  buildMemberAdded,
} from '@balance/core';
import {
  MemberAddedPayload,
  StoredEvent,
  newId,
  type ClientEvent,
  type DemoInfo,
} from '@balance/schema';
import { getDeviceId, setActiveGroupId } from '../db/identity';
import {
  askPersistentStorage,
  getDb,
  groupRange,
  type BalanceDb,
  type GroupRow,
  type OutboxRow,
} from '../db/store';
import { saveEvent } from '../features/expenses/data';
import { refreshPendingCount } from '../sync/outbox';
import { dateInZone, deviceTimeZone } from './events';

/** Without server facts (an older server, a test log): the first version and client time. */
export function toStoredEvent(
  event: ClientEvent,
  seq: number,
  facts?: { entityVersion: number; serverTs: string },
): StoredEvent {
  return StoredEvent.parse({
    ...event,
    seq,
    entity_version: facts?.entityVersion ?? 1,
    conflict: false,
    server_ts: facts?.serverTs ?? event.client_ts,
  });
}

export interface SaveGroupInput {
  groupId: string;
  token: string;
  name: string;
  baseCurrency: string;
  events: readonly StoredEvent[];
  cursorSeq: number;
  /** Null keeps an earlier choice, or none. */
  selectedMemberId?: string | null;
  grant?: string | null;
  pinSet?: boolean;
  demo?: DemoInfo | null;
}

/** Stores the group row (token included) and its events, and makes it the active group. */
export async function saveGroup(input: SaveGroupInput, db: BalanceDb = getDb()): Promise<void> {
  await db.transaction('rw', ['groups', 'events', 'meta'], async (tx) => {
    const existing = await tx.groups.get(input.groupId);
    const row: GroupRow = {
      group_id: input.groupId,
      token: input.token,
      name: input.name,
      base_currency: input.baseCurrency,
      selected_member_id: input.selectedMemberId ?? existing?.selected_member_id ?? null,
      cursor_seq: Math.max(existing?.cursor_seq ?? 0, input.cursorSeq),
      // A new link replaces the credentials: a half-done rotation of the old token is moot.
      grant: input.grant ?? null,
      pin_set: input.pinSet ?? false,
      next_token: null,
      next_grant: null,
      demo: input.demo ?? null,
    };
    await tx.groups.put(row);
    await tx.events.bulkPut([...input.events]);
    await setActiveGroupId(input.groupId, tx);
  });
  // The only copy of the token is in this storage now: ask the browser to keep it.
  askPersistentStorage();
}

export function loadEvents(groupId: string, db: BalanceDb = getDb()): Promise<StoredEvent[]> {
  return db.events.select('[group_id+seq]', groupRange(groupId));
}

export function loadOutbox(groupId: string, db: BalanceDb = getDb()): Promise<OutboxRow[]> {
  return db.outbox.select('[group_id+local_order]', groupRange(groupId));
}

/** Confirmed states kept in memory (F2): each is a full projection with history. */
export const CONFIRMED_STATE_CACHE_MAX_GROUPS = 4;

interface ConfirmedEntry {
  readonly state: ProjectionState;
  readonly headEventId: string | null;
}

/** Per database and group, least recently used first. */
const confirmedCache = new WeakMap<BalanceDb, Map<string, ConfirmedEntry>>();

function cacheOf(db: BalanceDb): Map<string, ConfirmedEntry> {
  let cache = confirmedCache.get(db);
  if (cache === undefined) {
    cache = new Map();
    confirmedCache.set(db, cache);
  }
  return cache;
}

function remember(db: BalanceDb, groupId: string, entry: ConfirmedEntry): void {
  const cache = cacheOf(db);
  const current = cache.get(groupId);
  if (current !== undefined && current.state.lastSeq > entry.state.lastSeq) return;
  cache.delete(groupId);
  cache.set(groupId, entry);
  for (const oldest of cache.keys()) {
    if (cache.size <= CONFIRMED_STATE_CACHE_MAX_GROUPS) break;
    cache.delete(oldest);
  }
}

/**
 * The projection of the stored log (F2), folding only the events after the cached state. That is
 * reused only while the stored event at its `lastSeq` has the same ID (a group joined again).
 */
export async function loadConfirmedState(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<ProjectionState> {
  const cached = cacheOf(db).get(groupId);
  let base: ConfirmedEntry = { state: emptyState(groupId), headEventId: null };
  if (cached !== undefined && cached.state.lastSeq > 0) {
    const at = IDBKeyRange.only([groupId, cached.state.lastSeq]);
    const [head] = await db.events.select('[group_id+seq]', at);
    if (head !== undefined && head.id === cached.headEventId) base = cached;
  }
  const newer = await db.events.select(
    '[group_id+seq]',
    groupRange(groupId, base.state.lastSeq + 1),
  );
  const last = newer.at(-1);
  const entry: ConfirmedEntry =
    last === undefined ? base : { state: applyEvents(base.state, newer), headEventId: last.id };
  remember(db, groupId, entry);
  return entry.state;
}

/** The confirmed log with the outbox on top. A rejected event is not part of it (02 Arch 6a). */
export async function loadState(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<ProjectionState> {
  const [confirmed, outbox] = await Promise.all([
    loadConfirmedState(groupId, db),
    loadOutbox(groupId, db),
  ]);
  return applyPending(
    confirmed,
    outbox.filter((r) => r.state !== 'rejected').map((r) => r.event),
  ).state;
}

/** A member shown on "Who are you". `since`: first join date. */
export interface MemberChoice {
  id: string;
  name: string;
  since: string;
  tone: number;
}

function isActive(member: MemberRecord, today: string): boolean {
  if (member.archived) return false;
  const last = member.data.periods[member.data.periods.length - 1];
  return last !== undefined && (last.leave_date === null || last.leave_date >= today);
}

export function activeMembers(state: ProjectionState, today: string): MemberChoice[] {
  const tones = memberTones(state);
  return Object.values(state.members)
    .filter((m) => isActive(m, today))
    .map((m) => ({
      id: m.id,
      name: m.data.name,
      since: m.data.periods[0]?.join_date ?? today,
      tone: tones.get(m.id) ?? 0,
    }));
}

/** Avatar tone: the place in the order the group added members, archived ones included. */
export function memberTones(state: Pick<ProjectionState, 'members'>): Map<string, number> {
  return new Map(Object.keys(state.members).map((id, i) => [id, i]));
}

export function cleanMemberName(raw: string): string | null {
  const parsed = MemberAddedPayload.shape.name.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** "I am not listed. Add me": queues `member.added` and selects the new member here. */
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

  await db.transaction('rw', ['groups', 'outbox'], async (tx) => {
    await saveEvent(event, tx);
    if ((await tx.groups.update(groupId, { selected_member_id: memberId })) === 0) {
      throw new Error('Unknown group');
    }
  });
  await refreshPendingCount(db);
  return memberId;
}
