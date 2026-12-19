import {
  applyEvents,
  applyPending,
  emptyState,
  ProjectionError,
  type MemberRecord,
  type ProjectionState,
  buildMemberAdded,
} from '@balance/core';
import {
  IMPORT_QUEUE_CHUNK,
  MemberAddedPayload,
  StoredEvent,
  newId,
  type ClientEvent,
  type DemoInfo,
} from '@balance/schema';
import { getDeviceId, setActiveGroupId } from '../db/identity';
import { askPersistentStorage } from '../db/persist';
import { getDb, type BalanceDb, type GroupRow, type OutboxRow } from '../db/schema';
import { saveEvent } from '../features/expenses/save';
import { refreshPendingCount } from '../sync/waiting';
import { CONFIRMED_STATE_CACHE_MAX_GROUPS } from './constants';
import { dateInZone, deviceTimeZone } from './events';

/**
 * The stored form of an event the server confirmed. Uses the entity version and server time the
 * server sent; without them (an older server, or a test log) the first version and client time.
 */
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
  /** Highest server seq in `events`. */
  cursorSeq: number;
  /** Member this device is. Null keeps an earlier choice, or none. */
  selectedMemberId?: string | null;
  /** PIN grant of this device for this token, or null (no PIN). Leave out to keep none. */
  grant?: string | null;
  /** True when the group has a PIN. */
  pinSet?: boolean;
  /** Reset facts when this is the public demo group (D36). Leave out for any other group. */
  demo?: DemoInfo | null;
}

/**
 * Store a group on this device: the group row (token included), its events, and mark it the
 * active group. An earlier member choice stays unless `selectedMemberId` is given.
 */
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
      // A new link replaces the credentials. A grant belongs to one token's session, and a
      // half-done rotation of the old token is moot.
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

/**
 * Bounds of a `[group_id+seq]` or `[group_id+local_order]` range, both included: the whole group,
 * or from `from` on. For `between(...groupRange(groupId))`.
 */
export function groupRange(groupId: string, from = 0, to = Number.MAX_SAFE_INTEGER) {
  return [[groupId, from], [groupId, to], true, true] as const;
}

/** Confirmed events of a group in seq order. */
export function loadEvents(groupId: string, db: BalanceDb = getDb()): Promise<StoredEvent[]> {
  return db.events
    .where('[group_id+seq]')
    .between(...groupRange(groupId))
    .toArray();
}

/** Outbox rows of a group in local order. */
export function loadOutbox(groupId: string, db: BalanceDb = getDb()): Promise<OutboxRow[]> {
  return db.outbox
    .where('[group_id+local_order]')
    .between(...groupRange(groupId))
    .toArray();
}

/** Confirmed state of a group and the ID of the event at its `lastSeq` (null at seq 0). */
interface ConfirmedEntry {
  readonly state: ProjectionState;
  readonly headEventId: string | null;
}

/** Confirmed states per database and group, least recently used first. */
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
 * Confirmed state of a group: the projection of its stored log (security review F2). Keeps the
 * last state per group and folds only the events after it, so a new event costs one small fold,
 * not a fold of the whole log. A cached state is reused only while the stored event at its
 * `lastSeq` still has the same ID (a group removed and joined again starts over).
 */
export async function loadConfirmedState(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<ProjectionState> {
  const cached = cacheOf(db).get(groupId);
  let base: ConfirmedEntry = { state: emptyState(groupId), headEventId: null };
  if (cached !== undefined && cached.state.lastSeq > 0) {
    const head = await db.events
      .where('[group_id+seq]')
      .equals([groupId, cached.state.lastSeq])
      .first();
    if (head !== undefined && head.id === cached.headEventId) base = cached;
  }
  const newer = await db.events
    .where('[group_id+seq]')
    .between(...groupRange(groupId, base.state.lastSeq + 1))
    .toArray();
  const last = newer.at(-1);
  const entry: ConfirmedEntry =
    last === undefined ? base : { state: applyEvents(base.state, newer), headEventId: last.id };
  remember(db, groupId, entry);
  return entry.state;
}

/**
 * The events of a pulled page, in seq order after `after`, that this build can fold onto the
 * confirmed state, and whether the page holds one it refuses (WD-1). The pull stores only the
 * events before a refused one, so the stored log always folds and every group screen still
 * opens. When the confirmed state is not at `after` (another tab stored first) the page is
 * given back whole: the store finds the cursor moved and uses none of it.
 */
export async function foldablePrefix(
  groupId: string,
  after: number,
  events: readonly StoredEvent[],
  db: BalanceDb = getDb(),
): Promise<{ events: readonly StoredEvent[]; refused: boolean }> {
  const confirmed = await loadConfirmedState(groupId, db);
  if (confirmed.lastSeq !== after) return { events, refused: false };
  // Only the run without a gap can fold; the store stops at the gap itself.
  const gap = events.findIndex((e, i) => e.seq !== after + 1 + i);
  try {
    applyEvents(confirmed, gap < 0 ? events : events.slice(0, gap));
    return { events, refused: false };
  } catch (error) {
    if (!(error instanceof ProjectionError)) throw error;
    const at = events.findIndex((e) => e.id === error.eventId);
    return { events: events.slice(0, Math.max(at, 0)), refused: true };
  }
}

/** Current state of a group: the confirmed log with pending outbox events on top. */
export async function loadState(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<ProjectionState> {
  const [confirmed, outbox] = await Promise.all([
    loadConfirmedState(groupId, db),
    loadOutbox(groupId, db),
  ]);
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
  /** Avatar tone: place in join order (`memberTones`). */
  tone: number;
}

function isActive(member: MemberRecord, today: string): boolean {
  if (member.archived) return false;
  const last = member.data.periods[member.data.periods.length - 1];
  return last !== undefined && (last.leave_date === null || last.leave_date >= today);
}

/** Members who have not left and are not archived, in the order they were added. */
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

/**
 * Avatar tone of each member (components/MemberAvatar.tsx): the member's place in the order the
 * group added them, archived members included, so a member keeps one colour on every screen.
 */
export function memberTones(state: Pick<ProjectionState, 'members'>): Map<string, number> {
  return new Map(Object.keys(state.members).map((id, i) => [id, i]));
}

/** Check a typed member name with the event schema. Returns the clean name, or null. */
export function cleanMemberName(raw: string): string | null {
  const parsed = MemberAddedPayload.shape.name.safeParse(raw);
  return parsed.success ? parsed.data : null;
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

  await db.transaction('rw', ['groups', 'outbox'], async (tx) => {
    await saveEvent(event, tx);
    if ((await tx.groups.update(groupId, { selected_member_id: memberId })) === 0) {
      throw new Error('Unknown group');
    }
  });
  await refreshPendingCount(db);
  return memberId;
}

/** Writes events to the outbox as `pending` rows after any rows that exist, in push order. */
export async function queueOutbox(
  db: BalanceDb,
  groupId: string,
  events: readonly ClientEvent[],
): Promise<void> {
  const last = await db.outbox
    .where('[group_id+local_order]')
    .between([groupId, 0], [groupId, Number.MAX_SAFE_INTEGER], true, true)
    .last();
  let order = last?.local_order ?? 0;
  for (let start = 0; start < events.length; start += IMPORT_QUEUE_CHUNK) {
    const chunk = events.slice(start, start + IMPORT_QUEUE_CHUNK);
    await db.outbox.bulkPut(
      chunk.map((event): OutboxRow => {
        order += 1;
        return {
          id: event.id,
          group_id: groupId,
          local_order: order,
          state: 'pending',
          error: null,
          event,
        };
      }),
    );
  }
  await refreshPendingCount(db);
}
