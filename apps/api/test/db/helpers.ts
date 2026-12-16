import { PGlite } from '@electric-sql/pglite';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { ClientEvent, newId } from '@balance/schema';
import type { Database } from '../../src/db/client';
import { dbSchema } from '../../src/db/client';
import { createGroupWithEvents } from '../../src/db/event-store';
import { hashGroupToken, newGroupToken } from '../../src/auth/token';
import { notifyGroupChanged } from '../../src/db/head-notify';
import { migrateConnection } from '../../src/db/migrate';
import { groups } from '../../src/db/schema/index';
import { createFoldingStateLoader, type GroupStateLoader } from '../../src/sync/state-loader';

/** Fresh in-memory PGlite database with all migrations applied. */
export interface TestDb {
  client: PGlite;
  db: Database;
}

/**
 * The data folder of a migrated database, made once per test file. A new PGlite loads it far
 * faster than it can start empty and run every migration.
 */
let migrated: Promise<File | Blob> | undefined;

async function migratedDataDir(): Promise<File | Blob> {
  const client = new PGlite();
  await migrateConnection(client);
  const dump = await client.dumpDataDir('none');
  await client.close();
  return dump;
}

/** Opens a new in-memory PGlite database with the drizzle-kit migrations applied. */
export async function openTestDb(): Promise<TestDb> {
  migrated ??= migratedDataDir();
  const client = new PGlite({ loadDataDir: await migrated });
  await client.waitReady;
  return { client, db: drizzle(client, { schema: dbSchema }) };
}

/** Member ID of the creator that `seedGroup` adds; the default author of test events. */
export const CREATOR = newId();
/** Device ID of test events. */
export const DEVICE = 'device-test-1';

/** Envelope fields of a test event authored by `author`. */
function envelope(groupId: string, entityId: string, baseVersion: number, author = CREATOR) {
  return {
    id: newId(),
    group_id: groupId,
    entity_id: entityId,
    base_version: baseVersion,
    author_kind: 'member',
    author_member_id: author,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
  };
}

/** Builds a validated `group.created` client event authored by `author`. */
export function groupCreated(groupId: string, author = CREATOR): ClientEvent {
  return ClientEvent.parse({
    ...envelope(groupId, groupId, 0, author),
    type: 'group.created',
    entity_type: 'group',
    payload: { name: 'Flat 3', base_currency: 'EUR', time_zone: 'Europe/Berlin' },
  });
}

/** Builds a validated `group.updated` client event for the group entity. */
export function groupUpdated(groupId: string, baseVersion: number, name = 'Flat 3'): ClientEvent {
  return ClientEvent.parse({
    ...envelope(groupId, groupId, baseVersion),
    type: 'group.updated',
    entity_type: 'group',
    payload: { name, time_zone: 'Europe/Berlin' },
  });
}

/** Builds a validated `member.added` client event; `memberId` defaults to a new ID. */
export function memberAdded(
  groupId: string,
  name: string,
  memberId: string = newId(),
  author = CREATOR,
): ClientEvent {
  return ClientEvent.parse({
    ...envelope(groupId, memberId, 0, author),
    type: 'member.added',
    entity_type: 'member',
    payload: {
      name,
      periods: [{ join_date: '2026-01-01', leave_date: null }],
      payment_handles: [],
    },
  });
}

/** Payer and share lines of a test expense: `[memberId, amount]` pairs. */
export type Lines = [string, number][];

/** Builds a validated EUR expense event with an exact split equal to `shares`. */
export function expenseEvent(
  groupId: string,
  type: 'expense.created' | 'expense.updated',
  opts: { id?: string; baseVersion?: number; payers: Lines; shares: Lines; title?: string },
): ClientEvent {
  const amount = opts.payers.reduce((s, [, a]) => s + a, 0);
  const line = ([member_id, a]: [string, number]) => ({ member_id, amount: a, base_amount: a });
  return ClientEvent.parse({
    ...envelope(groupId, opts.id ?? newId(), opts.baseVersion ?? 0),
    type,
    entity_type: 'expense',
    payload: {
      title: opts.title ?? 'Groceries',
      expense_date: '2026-01-05',
      category_id: newId(),
      amount,
      currency: 'EUR',
      rate: '1',
      rate_source: 'provider',
      base_amount: amount,
      payers: opts.payers.map(line),
      split: {
        method: 'exact',
        inputs: { participants: opts.shares.map(([member_id, a]) => ({ member_id, amount: a })) },
      },
      shares: opts.shares.map(line),
      items: [],
      preset_id: null,
      recurring_bill_id: null,
      occurrence_date: null,
      note: null,
    },
  });
}

/**
 * Creates a group with `group.created` at seq 1 and the creator `CREATOR` at seq 2, and returns
 * the group ID.
 */
export async function seedGroup(
  db: Database,
  loader: GroupStateLoader = createFoldingStateLoader(),
): Promise<string> {
  const groupId = newId();
  await createGroupWithEvents(
    db,
    {
      tokenHash: hashGroupToken(newGroupToken()),
      event: groupCreated(groupId),
      followUp: [memberAdded(groupId, 'Ana', CREATOR)],
    },
    { loader },
  );
  return groupId;
}

/**
 * Deletes a group and its events at once, with no tombstone: the immutability trigger allows it
 * for the group named in `balance.purge_group_id`. Open streams of the group close on the notice.
 */
export async function purgeGroup(db: Database, groupId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('balance.purge_group_id', ${groupId}, true)`);
    await notifyGroupChanged(tx, groupId);
    const deleted = await tx
      .delete(groups)
      .where(eq(groups.id, groupId))
      .returning({ id: groups.id });
    return deleted.length > 0;
  });
}
