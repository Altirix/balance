import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { ClientEvent, newId } from '@balance/schema';
import type { Database } from '../../src/db/client';
import { dbSchema } from '../../src/db/client';
import { createGroup } from '../../src/db/event-store';
import { hashGroupToken, newGroupToken } from '../../src/db/group-token';
import { MIGRATIONS_FOLDER } from '../../src/db/migrate';

/** Fresh in-memory PGlite database with all migrations applied. */
export interface TestDb {
  client: PGlite;
  db: Database;
}

/** Opens an empty PGlite database and applies the drizzle-kit migrations. */
export async function openTestDb(): Promise<TestDb> {
  const client = new PGlite();
  const db = drizzle(client, { schema: dbSchema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return { client, db };
}

const MEMBER = newId();
const DEVICE = 'device-test-1';

/** Builds a validated `group.updated` client event for the group entity. */
export function groupUpdated(groupId: string, baseVersion: number, name = 'Flat 3'): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: groupId,
    type: 'group.updated',
    entity_type: 'group',
    entity_id: groupId,
    base_version: baseVersion,
    author_kind: 'member',
    author_member_id: MEMBER,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
    payload: { name, time_zone: 'Europe/Berlin' },
  });
}

/** Builds a validated `member.added` client event for a new member entity. */
export function memberAdded(groupId: string, name: string): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: groupId,
    type: 'member.added',
    entity_type: 'member',
    entity_id: newId(),
    base_version: 0,
    author_kind: 'member',
    author_member_id: MEMBER,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
    payload: {
      name,
      periods: [{ join_date: '2026-01-01', leave_date: null }],
      payment_handles: [],
    },
  });
}

/** Creates a group with its `group.created` event at seq 1 and returns the group ID. */
export async function seedGroup(db: Database): Promise<string> {
  const groupId = newId();
  const event = ClientEvent.parse({
    id: newId(),
    group_id: groupId,
    type: 'group.created',
    entity_type: 'group',
    entity_id: groupId,
    base_version: 0,
    author_kind: 'member',
    author_member_id: MEMBER,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T09:00:00.000Z',
    schema_version: 1,
    payload: { name: 'Flat 3', base_currency: 'EUR', time_zone: 'Europe/Berlin' },
  });
  await createGroup(db, { tokenHash: hashGroupToken(newGroupToken()), event });
  return groupId;
}
