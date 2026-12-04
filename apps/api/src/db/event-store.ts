import { createHash } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { MAX_PUSH_EVENTS, type ClientEvent, type EventType } from '@balance/schema';
import type { Database } from './client';
import { devices, events, groups, type EventRow } from './schema/index';

/** Transaction handle passed to `Database.transaction` callbacks. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Largest page that `readEvents` returns (02 Architecture section 8: page limit 500). */
export const MAX_READ_LIMIT = 500;

/**
 * Event types that never set the conflict flag (03 Data model section 4:
 * `expense.rate_confirmed` does not raise a conflict).
 */
export const NON_CONFLICTING_TYPES: ReadonlySet<EventType> = new Set<EventType>([
  'expense.rate_confirmed',
]);

/** Store status for one pushed event; matches the push statuses the store can decide. */
export type AppendStatus = 'inserted' | 'duplicate' | 'id_reuse' | 'invalid';

/** Result for one pushed event, in push order. `event` is the stored row for `inserted` and `duplicate`. */
export interface AppendResult {
  id: string;
  status: AppendStatus;
  seq: number | null;
  conflict: boolean;
  reason: string | null;
  event: EventRow | null;
}

/** One page of the log for a pull. `next` is the cursor for the following call. */
export interface ReadEventsPage {
  events: EventRow[];
  next: number;
  hasMore: boolean;
}

/** Thrown when the group row does not exist. */
export class GroupNotFoundError extends Error {
  constructor() {
    super('Group not found');
    this.name = 'GroupNotFoundError';
  }
}

/** Thrown when `appendEvents` gets more events than one push allows. */
export class PushTooLargeError extends Error {
  constructor() {
    super(`A push holds at most ${MAX_PUSH_EVENTS} events`);
    this.name = 'PushTooLargeError';
  }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Value of `events.payload_hash`: SHA-256 of the canonical JSON (sorted keys) of the whole client
 * event, envelope and payload. A reused event ID with any changed client field is `id_reuse` (I03).
 */
export function hashClientEvent(event: ClientEvent): Uint8Array {
  return new Uint8Array(createHash('sha256').update(canonicalJson(event), 'utf8').digest());
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function fromStored(row: EventRow, groupId: string, hash: Uint8Array): AppendResult {
  if (row.groupId === groupId && sameBytes(row.payloadHash, hash)) {
    return {
      id: row.id,
      status: 'duplicate',
      seq: row.seq,
      conflict: row.conflict,
      reason: null,
      event: row,
    };
  }
  return {
    id: row.id,
    status: 'id_reuse',
    seq: null,
    conflict: false,
    reason: 'Event ID already used for a different event',
    event: null,
  };
}

async function currentVersion(
  tx: Transaction,
  groupId: string,
  entityType: string,
  entityId: string,
): Promise<number> {
  const [last] = await tx
    .select({ v: events.entityVersion })
    .from(events)
    .where(
      and(
        eq(events.groupId, groupId),
        eq(events.entityType, entityType),
        eq(events.entityId, entityId),
      ),
    )
    .orderBy(desc(events.seq))
    .limit(1);
  return last?.v ?? 0;
}

/**
 * Appends validated client events inside an open transaction. Callers that need more writes in the
 * same transaction (group creation, projections in M1) use this; others use `appendEvents`.
 */
export async function appendInTransaction(
  tx: Transaction,
  groupId: string,
  clientEvents: readonly ClientEvent[],
): Promise<AppendResult[]> {
  if (clientEvents.length > MAX_PUSH_EVENTS) throw new PushTooLargeError();
  // The row lock serialises appends for one group, so head_seq + 1 is gapless (I02).
  const [group] = await tx
    .select({ headSeq: groups.headSeq })
    .from(groups)
    .where(eq(groups.id, groupId))
    .for('update');
  if (group === undefined) throw new GroupNotFoundError();

  const ids = [...new Set(clientEvents.map((e) => e.id))];
  const known = new Map<string, EventRow>();
  if (ids.length > 0) {
    for (const row of await tx.select().from(events).where(inArray(events.id, ids))) {
      known.set(row.id, row);
    }
  }

  let head = group.headSeq;
  const versions = new Map<string, number>();
  const results: AppendResult[] = [];
  for (const e of clientEvents) {
    const hash = hashClientEvent(e);
    const prior = known.get(e.id);
    if (prior !== undefined) {
      results.push(fromStored(prior, groupId, hash));
      continue;
    }
    if (e.group_id !== groupId) {
      results.push({
        id: e.id,
        status: 'invalid',
        seq: null,
        conflict: false,
        reason: 'group_id does not match the group of the token',
        event: null,
      });
      continue;
    }
    const key = `${e.entity_type}:${e.entity_id}`;
    const current =
      versions.get(key) ?? (await currentVersion(tx, groupId, e.entity_type, e.entity_id));
    const conflict = !NON_CONFLICTING_TYPES.has(e.type) && e.base_version !== current;
    const seq = head + 1;
    const [row] = await tx
      .insert(events)
      .values({
        id: e.id,
        groupId,
        seq,
        type: e.type,
        entityType: e.entity_type,
        entityId: e.entity_id,
        baseVersion: e.base_version,
        entityVersion: current + 1,
        authorKind: e.author_kind,
        authorMemberId: e.author_member_id,
        deviceId: e.device_id,
        batchId: e.batch_id,
        clientTs: new Date(e.client_ts),
        conflict,
        schemaVersion: e.schema_version,
        payload: e.payload as Record<string, unknown>,
        payloadHash: hash,
      })
      .onConflictDoNothing({ target: events.id })
      .returning();
    if (row === undefined) {
      // Another group's transaction inserted this ID after our lookup; no seq was used.
      const [other] = await tx.select().from(events).where(eq(events.id, e.id));
      if (other === undefined) throw new Error('Event insert lost without a stored row');
      known.set(other.id, other);
      results.push(fromStored(other, groupId, hash));
      continue;
    }
    head = seq;
    versions.set(key, current + 1);
    known.set(row.id, row);
    results.push({ id: row.id, status: 'inserted', seq, conflict, reason: null, event: row });
  }

  if (head !== group.headSeq) {
    await tx
      .update(groups)
      .set({ headSeq: head, lastActivityAt: sql`now()` })
      .where(eq(groups.id, groupId));
  }
  return results;
}

/**
 * Appends a push of validated client events to a group's log in one transaction (D06, D07).
 * Assigns gapless `seq`, `entity_version` (current plus 1), `conflict` (base version is not the
 * current version), and `server_ts` (transaction time). A re-pushed event ID with the same content
 * returns the stored row as `duplicate` and uses no new seq.
 */
export async function appendEvents(
  db: Database,
  groupId: string,
  clientEvents: readonly ClientEvent[],
): Promise<AppendResult[]> {
  return db.transaction((tx) => appendInTransaction(tx, groupId, clientEvents));
}

/** Device row written with a new group (data model `devices`). Dates only (07 Privacy). */
export interface CreateGroupDevice {
  deviceId: string;
  memberId: string;
  /** Local calendar date in the group time zone, `YYYY-MM-DD` (D28). */
  date: string;
}

/**
 * Input of `createGroup`: the token hash, the client's `group.created` event, optional follow-up
 * events for the same group (such as the creator's `member.added`), and an optional device row.
 */
export interface CreateGroupInput {
  tokenHash: Uint8Array;
  event: ClientEvent;
  followUp?: readonly ClientEvent[];
  device?: CreateGroupDevice;
}

/** Thrown when the group ID or token hash of a new group is already in use. */
export class GroupExistsError extends Error {
  constructor() {
    super('Group already exists');
    this.name = 'GroupExistsError';
  }
}

/** Thrown when an initial event is not `inserted` (for example, a reused event ID). Rolls back. */
export class CreateGroupRejectedError extends Error {
  readonly results: AppendResult[];
  constructor(results: AppendResult[]) {
    super('Initial group events were not all inserted');
    this.name = 'CreateGroupRejectedError';
    this.results = results;
  }
}

/**
 * Creates the group row from a `group.created` event, appends that event as seq 1 and the
 * follow-up events as seq 2 to n, and writes the device row, all in one transaction. The group ID
 * is the event's `group_id`. Every event must be `inserted`, else nothing is stored.
 */
export async function createGroupWithEvents(
  db: Database,
  input: CreateGroupInput,
): Promise<AppendResult[]> {
  const { event, tokenHash, followUp = [], device } = input;
  if (event.type !== 'group.created')
    throw new TypeError('createGroup needs a group.created event');
  return db.transaction(async (tx) => {
    const created = await tx
      .insert(groups)
      .values({
        id: event.group_id,
        tokenHash,
        name: event.payload.name,
        baseCurrency: event.payload.base_currency,
        timeZone: event.payload.time_zone,
      })
      .onConflictDoNothing()
      .returning({ id: groups.id });
    if (created.length === 0) throw new GroupExistsError();
    const results = await appendInTransaction(tx, event.group_id, [event, ...followUp]);
    if (results.some((r) => r.status !== 'inserted')) throw new CreateGroupRejectedError(results);
    if (device !== undefined) {
      await tx.insert(devices).values({
        groupId: event.group_id,
        deviceId: device.deviceId,
        lastMemberId: device.memberId,
        firstSeen: device.date,
        lastSeen: device.date,
      });
    }
    return results;
  });
}

/** Creates a group with only its `group.created` event at seq 1. See `createGroupWithEvents`. */
export async function createGroup(db: Database, input: CreateGroupInput): Promise<AppendResult> {
  const [result] = await createGroupWithEvents(db, input);
  if (result === undefined) throw new Error('Group event was not appended');
  return result;
}

/**
 * Deletes a group and all its data (D27, O3). This is the only path that removes events: the
 * immutability trigger allows DELETE only for the group named in `balance.purge_group_id`.
 * Returns false when the group does not exist.
 */
export async function purgeGroup(db: Database, groupId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('balance.purge_group_id', ${groupId}, true)`);
    const deleted = await tx
      .delete(groups)
      .where(eq(groups.id, groupId))
      .returning({ id: groups.id });
    return deleted.length > 0;
  });
}

/**
 * Reads one page of a group's log in seq order, after the cursor `afterSeq` (0 for the start).
 * `limit` is clamped to 1 to `MAX_READ_LIMIT`.
 */
export async function readEvents(
  db: Database,
  groupId: string,
  afterSeq: number,
  limit: number,
): Promise<ReadEventsPage> {
  const size = Math.min(Math.max(Math.trunc(limit), 1), MAX_READ_LIMIT);
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.groupId, groupId), gt(events.seq, afterSeq)))
    .orderBy(asc(events.seq))
    .limit(size + 1);
  const hasMore = rows.length > size;
  const page = hasMore ? rows.slice(0, size) : rows;
  const next = page.at(-1)?.seq ?? afterSeq;
  return { events: page, next, hasMore };
}

/** Stored event in the wire shape of `StoredEvent` (snake_case, ISO timestamps). */
export interface StoredEventJson {
  id: string;
  group_id: string;
  seq: number;
  type: string;
  entity_type: string;
  entity_id: string;
  base_version: number;
  entity_version: number;
  conflict: boolean;
  author_kind: string;
  author_member_id: string | null;
  device_id: string;
  batch_id: string | null;
  client_ts: string;
  server_ts: string;
  schema_version: number;
  payload: Record<string, unknown>;
}

/** Maps an `events` row to the wire shape that `StoredEvent` in packages/schema parses. */
export function toStoredEventJson(row: EventRow): StoredEventJson {
  return {
    id: row.id,
    group_id: row.groupId,
    seq: row.seq,
    type: row.type,
    entity_type: row.entityType,
    entity_id: row.entityId,
    base_version: row.baseVersion,
    entity_version: row.entityVersion,
    conflict: row.conflict,
    author_kind: row.authorKind,
    author_member_id: row.authorMemberId,
    device_id: row.deviceId,
    batch_id: row.batchId,
    client_ts: row.clientTs.toISOString(),
    server_ts: row.serverTs.toISOString(),
    schema_version: row.schemaVersion,
    payload: row.payload,
  };
}
